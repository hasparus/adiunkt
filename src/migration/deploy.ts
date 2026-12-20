import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

import { adoptionFlags, deployments } from "./adoption.ts";

const account = z
  .string()
  .regex(/^[a-f0-9]{32}$/)
  .parse(process.env.CLOUDFLARE_ACCOUNT_ID);
const sha = z
  .string()
  .regex(/^[a-f0-9]{40}$/)
  .parse(process.env.GITHUB_SHA);
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) throw new Error("Set CLOUDFLARE_API_TOKEN in GitHub Actions");

class CloudflareUnavailable extends Error {}

async function api<T>(
  path: string,
  schema: z.ZodType<T>,
  body?: z.core.util.JSONType,
  method = body ? "POST" : "GET",
) {
  const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account + path, {
    method,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
    redirect: "error",
  });
  if (!response.ok) {
    const message = "Cloudflare " + response.status + " at " + path;
    if (response.status >= 500) throw new CloudflareUnavailable(message);
    throw new Error(message);
  }
  const data = z
    .object({ success: z.literal(true), result: schema })
    .safeParse(await response.json());
  if (!data.success) throw new Error("Unexpected Cloudflare response at " + path);
  return data.data.result;
}

function deploy(...args: string[]) {
  execFileSync(
    "node_modules/.bin/cf",
    ["deploy", "--tag", sha.slice(0, 12), "--message", sha, ...args],
    { stdio: "inherit" },
  );
}

const binding = z.object({
  name: z.string(),
  entrypoint: z.string().optional(),
  namespace_id: z.string().optional(),
});
async function bindings(worker: string) {
  const settings = await api(
    "/workers/scripts/" + worker + "/settings",
    z.object({ bindings: z.array(binding) }),
  );
  return new Map(settings.bindings.map((b) => [b.name, b]));
}

async function drained() {
  const queues = await api(
    "/queues?per_page=100",
    z.array(z.object({ queue_name: z.string(), queue_id: z.string() })),
  );
  const existing = queues.filter((q) =>
    /^adiunkt(-muminek|-mussel)?-(jobs|failed)$/.test(q.queue_name),
  );
  if (existing.length !== 6) throw new Error("Missing legacy queues");
  for (const q of existing) {
    const metrics = await api(
      "/queues/" + q.queue_id + "/metrics",
      z.object({ backlog_count: z.number() }),
    );
    if (metrics.backlog_count !== 0) throw new Error("Drain " + q.queue_name + " before migration");
  }
}

async function ready() {
  const ns = (await bindings("adiunkt-github")).get("Directory")?.namespace_id;
  if (!ns) throw new Error("Missing Directory");
  async function query(sql: string) {
    const status = await api(
      "/workers/durable_objects/namespaces/" + ns + "/query/v2",
      z.object({ results: z.array(z.object({ rows: z.array(z.array(z.number())) })) }),
      {
        durable_object_name: "inboxes",
        jurisdiction: "none",
        queries: [{ sql }],
      },
    );
    return status.results[0]?.rows[0]?.[0];
  }
  let initialized = false;
  for (let i = 0; i < 108; i++) {
    await delay(10_000);
    try {
      initialized ||=
        (await query(
          "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'cutover'",
        )) === 1;
      if (!initialized) continue;
      const state = await query("SELECT coalesce(max(ready), -1) FROM cutover");
      if (state === 1) return;
      if (state === -1)
        throw new Error(
          "Add sender lists to Directory/inboxes in SQLite and rerun CI. See docs/deployment.md#migration.",
        );
    } catch (error) {
      if (!(error instanceof CloudflareUnavailable)) throw error;
    }
  }
  throw new Error("Import incomplete. Check the broker schedule and logs.");
}

async function adopt(worker: "adiunkt" | "adiunkt-github") {
  return adoptionFlags(
    worker,
    await api("/workers/scripts/" + worker + "/deployments", deployments),
  );
}

async function migrate() {
  await drained();
  const { schedules } = await api(
    "/workers/scripts/adiunkt-github/schedules",
    z.object({ schedules: z.array(z.object({ cron: z.string() })) }),
  );
  if (schedules.some((s) => s.cron !== "* * * * *")) throw new Error("Unexpected broker schedule");
  deploy("--mode", "migration", ...(await adopt("adiunkt-github")));
  try {
    await ready();
  } finally {
    await api(
      "/workers/scripts/adiunkt-github/schedules",
      z.object({ schedules: z.array(z.object({ cron: z.string() })).length(0) }),
      [],
      "PUT",
    );
  }
  await drained();
}

const current = await bindings("adiunkt");
for (const key of ["ADMIN_EMAIL", "DEEPSEEK_API_KEY"]) {
  if (!current.has(key)) throw new Error("Missing " + key);
}
const broker = current.get("GITHUB")?.entrypoint;
if (broker === "PoppyGitHub") {
  await migrate();
  deploy(...(await adopt("adiunkt")));
} else if (broker === "GitHub") {
  deploy("--mode", "github");
  deploy();
} else throw new Error("Unexpected GitHub broker");
