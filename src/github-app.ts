import { sign } from "node:crypto";
import { z } from "zod";

import type { Repository } from "./repositories.ts";
export type Credentials = { GITHUB_APP_ID: string; GITHUB_APP_PRIVATE_KEY: string };
const installation = z.object({
  id: z.int().positive(),
  account: z.object({ login: z.string() }),
  repository_selection: z.literal("selected"),
  suspended_at: z.null(),
});
const access = z.object({ token: z.string().min(1), expires_at: z.iso.datetime() });
const encode = (value: z.core.util.JSONType) =>
  btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

function client(env: Credentials) {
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
      redirect: "manual",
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
  return request;
}
export async function installationFor(env: Credentials, repo: Repository) {
  const request = client(env);
  const repository = repo.owner + "/" + repo.name;
  const { id, account } = installation.parse(
    await request("/repos/" + repository + "/installation"),
  );
  if (account.login !== repo.owner) throw new Error("Unexpected installation owner");
  return id;
}
export async function initialInstallation(env: Credentials, repo: Repository) {
  try {
    return await installationFor(env, repo);
  } catch {
    return null;
  }
}

export async function issue(env: Credentials, repo: Repository, expected?: number) {
  const id = await installationFor(env, repo);
  if (expected !== undefined && id !== expected) throw new Error("Installation changed");
  const request = client(env);
  const result = access.parse(
    await request("/app/installations/" + id + "/access_tokens", {
      repositories: [repo.name],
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
