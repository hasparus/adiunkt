import { sign } from "node:crypto";
import { z } from "zod";

export const repository = "hasparus/iramako";
type Credentials = { GITHUB_APP_ID: string; GITHUB_APP_PRIVATE_KEY: string };
const installation = z.object({
  id: z.int().positive(),
  account: z.object({ login: z.literal("hasparus") }),
  repository_selection: z.literal("selected"),
  suspended_at: z.null(),
});
const access = z.object({ token: z.string().min(1), expires_at: z.iso.datetime() });
const encode = (value: z.core.util.JSONType) =>
  btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

async function issue(env: Credentials) {
  const now = Math.floor(Date.now() / 1000);
  const iss = z
    .string()
    .regex(/^[1-9]\d*$/)
    .parse(env.GITHUB_APP_ID);
  const claims =
    encode({ alg: "RS256", typ: "JWT" }) + "." + encode({ iss, iat: now - 60, exp: now + 540 });
  const signature = sign(
    "RSA-SHA256",
    new TextEncoder().encode(claims),
    env.GITHUB_APP_PRIVATE_KEY,
  ).toString("base64url");
  async function request(path: string, body?: z.core.util.JSONType) {
    const response = await fetch("https://api.github.com" + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      headers: {
        "User-Agent": "Adiunkt",
        Authorization: "Bearer " + claims + "." + signature,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : null,
    });
    if (!response.ok) throw new Error("GitHub App " + response.status);
    return response.json();
  }
  const { id } = installation.parse(await request("/repos/" + repository + "/installation"));
  const result = access.parse(
    await request("/app/installations/" + id + "/access_tokens", {
      repositories: ["iramako"],
      permissions: {
        contents: "write",
        pull_requests: "write",
        checks: "read",
        statuses: "read",
        deployments: "read",
      },
    }),
  );
  const refreshAt = Date.parse(result.expires_at) - 60_000;
  if (!Number.isFinite(refreshAt) || refreshAt <= Date.now())
    throw new Error("Expired GitHub credential");
  return { token: result.token, refreshAt };
}

export function installationToken(env: Credentials) {
  let cached: Awaited<ReturnType<typeof issue>> | undefined;
  let pending: ReturnType<typeof issue> | undefined;
  return async (invalid?: string) => {
    if (cached && cached.token !== invalid && Date.now() < cached.refreshAt) return cached.token;
    cached = undefined;
    pending ??= issue(env);
    try {
      cached = await pending;
      return cached.token;
    } finally {
      pending = undefined;
    }
  };
}
