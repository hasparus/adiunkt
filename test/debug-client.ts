import type { Miniflare } from "miniflare";

import { Effect } from "effect";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { z } from "zod";

import { run, recorded } from "../src/replay/runner.ts";
import { page as sessionPage, segment, thread } from "../src/replay/trace.ts";

type Session = {
  mf: Miniflare;
  dashboard: string;
  agent: string;
  cookie: string;
  editor: string;
};

async function connect({ mf, dashboard, agent, cookie, editor }: Session) {
  const root = new URL(dashboard).origin;
  const resource = root + "/mcp";
  const access = dashboard + "?mcp=access";
  const get = async (url: string, session = cookie) =>
    mf.dispatchFetch(url, { headers: { cookie: session } });
  const post = async (url: string, params: Record<string, string>, session = "", origin = root) =>
    mf.dispatchFetch(url, {
      method: "POST",
      redirect: "manual",
      headers: { origin, cookie: session, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
    });
  const forbidden = await get(access, editor);
  assert.equal(forbidden.status, 403, await forbidden.text());
  assert.equal(
    (await mf.dispatchFetch(resource, { method: "POST", body: "x".repeat(65_537) })).status,
    413,
  );
  const challenge = await mf.dispatchFetch(resource, { method: "POST", body: "{}" });
  assert.equal(challenge.status, 401);
  const discovery = /resource_metadata="([^"]+)"/.exec(
    challenge.headers.get("WWW-Authenticate") ?? "",
  )?.[1];
  assert.ok(discovery);
  const metadata = z
    .object({ resource: z.string(), authorization_servers: z.array(z.string()) })
    .parse(await (await get(discovery, "")).json());
  assert.equal(metadata.resource, resource);
  assert.deepEqual(metadata.authorization_servers, [root]);
  const server = z
    .object({
      authorization_endpoint: z.url(),
      token_endpoint: z.url(),
      registration_endpoint: z.url(),
    })
    .parse(await (await get(root + "/.well-known/oauth-authorization-server", "")).json());
  const redirect_uri = "http://127.0.0.1:4123/callback";
  const register = async () =>
    mf.dispatchFetch(server.registration_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Test Client",
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
      }),
    });
  const registered = await register();
  assert.equal(registered.status, 201, registered.ok ? "" : await registered.text());
  const { client_id } = z.object({ client_id: z.string() }).parse(await registered.json());
  {
    const attempts = await Promise.all(Array.from({ length: 10 }, register));
    assert.deepEqual(
      attempts.map((r) => r.status).sort((a, b) => a - b),
      [...Array.from({ length: 9 }, () => 201), 429],
    );
  }
  const code_verifier = "x".repeat(48);
  const query = new URLSearchParams({
    client_id,
    redirect_uri,
    resource,
    response_type: "code",
    scope: "traces:read",
    state: "login",
    code_challenge: createHash("sha256").update(code_verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  const authorize = server.authorization_endpoint + "?" + query.toString();
  assert.equal((await get(authorize, editor)).status, 403);
  assert.match(await (await get(authorize, "")).text(), /\/auth\//);
  assert.equal((await get(authorize.replace("S256", "plain"))).status, 400);
  const begin = async () => {
    const page = await get(authorize);
    const html = await page.text();
    assert.equal(page.status, 200, html.slice(0, 200));
    assert.ok(html.includes(redirect_uri));
    const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1];
    assert.ok(handle);
    const binding = page.headers.get("set-cookie")?.split(";")[0];
    assert.ok(binding);
    return { handle, bound: cookie + "; " + binding };
  };
  const cancel = await begin();
  const declined = await post(
    server.authorization_endpoint,
    { handle: cancel.handle, decision: "deny" },
    cancel.bound,
  );
  assert.match(declined.headers.get("Location") ?? "", /error=access_denied/);
  const { handle, bound } = await begin();
  const approve = { handle, agent, decision: "allow" };
  assert.equal(
    (await post(server.authorization_endpoint, approve, bound, "https://other.invalid")).status,
    403,
  );
  assert.equal(
    (await post(server.authorization_endpoint, { ...approve, agent: "not-active" }, bound)).status,
    403,
  );
  assert.equal((await post(server.authorization_endpoint, approve, cookie)).status, 400);
  const accepted = await post(server.authorization_endpoint, approve, bound);
  assert.equal(accepted.status, 303, await accepted.text());
  const redirect = new URL(accepted.headers.get("Location") ?? "");
  assert.equal(redirect.origin + redirect.pathname, redirect_uri);
  assert.equal(redirect.searchParams.get("state"), "login");
  const code = redirect.searchParams.get("code");
  assert.ok(code);
  assert.equal((await post(server.authorization_endpoint, approve, bound)).status, 400);
  const tokenRequest = async (params: Record<string, string>) =>
    post(server.token_endpoint, { client_id, resource, ...params });
  const tokens = z.object({
    access_token: z.string(),
    refresh_token: z.string(),
    expires_in: z.literal(900),
  });
  const exchange = { grant_type: "authorization_code", code, code_verifier, redirect_uri };
  const attempts = await Promise.all([tokenRequest(exchange), tokenRequest(exchange)]);
  assert.deepEqual(
    attempts.map((r) => r.status).sort((a, b) => a - b),
    [200, 400],
  );
  const fresh = await begin();
  const authorized = await post(
    server.authorization_endpoint,
    { ...approve, handle: fresh.handle },
    fresh.bound,
  );
  const freshCode = new URL(authorized.headers.get("Location") ?? "").searchParams.get("code");
  assert.ok(freshCode);
  const initial = await tokenRequest({ ...exchange, code: freshCode });
  assert.equal(initial.status, 200, initial.ok ? "" : await initial.text());
  const initialTokens = tokens.parse(await initial.json());
  const refresh = async (refresh_token: string) =>
    tokenRequest({ grant_type: "refresh_token", refresh_token });
  const renewed = tokens.parse(await (await refresh(initialTokens.refresh_token)).json());
  assert.notEqual(renewed.refresh_token, initialTokens.refresh_token);
  return {
    token: renewed.access_token,
    revoke: async () => {
      const html = await (await get(access)).text();
      assert.ok(html.includes("Test Client"));
      assert.ok(!html.includes(renewed.access_token));
      const revoke = /value="([^"]+)" name="revoke"/.exec(html)?.[1];
      assert.ok(revoke, html.slice(-340));
      assert.equal((await post(access, { revoke }, editor)).status, 403);
      assert.equal((await post(access, { revoke }, cookie)).status, 303);
      assert.equal((await refresh(renewed.refresh_token)).status, 400);
    },
  };
}

export async function testDebugClient(
  session: Session,
  {
    id,
    message,
    checkpoint,
    lastTrial,
  }: { id: string; message: string; checkpoint: number; lastTrial: string },
) {
  const { mf, dashboard, cookie } = session;
  const root = new URL(dashboard).origin;
  const task = dashboard + "?task=" + id;
  const read = async (url: string, session: string) =>
    mf.dispatchFetch(url, { headers: { cookie: session } });
  const { token, revoke } = await connect(session);
  const rpc = async (
    method: string,
    params: Record<string, string | Record<string, string | number>>,
    credential = token,
    origin?: string,
  ) =>
    mf.dispatchFetch(root + "/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-11-25",
        Authorization: "Bearer " + credential,
        ...(origin && { origin }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  assert.equal((await rpc("tools/list", {}, "wrong")).status, 401);
  assert.equal((await rpc("tools/list", {}, token, "https://wrong.example.org")).status, 403);
  const init = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "adiunkt-test", version: "1" },
  });
  assert.equal(init.status, 200, init.ok ? "" : await init.text());
  assert.match(await init.text(), /serverInfo/);
  const list = await rpc("tools/list", {});
  const text = await list.text();
  assert.equal(list.status, 200, text.slice(0, 200));
  for (const name of [
    "list_runs",
    "get_trace",
    "get_artifact",
    "replay",
    "compare_runs",
    "export_fixture",
  ])
    assert.ok(text.includes(name), text.slice(0, 250));
  const reference = { task: id, message: Number(message) };
  const call = async (name: string, args: Record<string, string | number>) => {
    const response = await rpc("tools/call", { name, arguments: args });
    const content = await response.text();
    assert.equal(response.status, 200, content.slice(0, 200));
    const { result } = z
      .object({
        result: z.object({
          content: z.array(z.object({ text: z.string() })),
          isError: z.boolean().optional(),
        }),
      })
      .parse(JSON.parse(/^data: (.+)$/m.exec(content)?.[1] ?? content));
    assert.ok(!result.isError, result.content[0]?.text);
    return result.content[0]?.text ?? "";
  };
  assert.ok((await call("list_runs", {})).includes(id));
  assert.match(await call("get_trace", reference), /UNO/);
  assert.match(await call("replay", { ...reference, checkpoint }), /"matches":true/);
  const example = await call("export_fixture", reference);
  assert.doesNotMatch(example, /Udostępnij|UNO|owner\/website|Pisz krótko/);
  const sample = thread([sessionPage.parse(JSON.parse(example))])[0];
  assert.ok(sample);
  const source = segment(sample);
  const replay = await Effect.runPromise(run(source).pipe(Effect.provide(recorded(source))));
  assert.equal(replay.stage, "ready");
  const fork = { ...reference, trial: lastTrial };
  const trialData = sessionPage.parse(JSON.parse(await call("export_fixture", fork)));
  const start = trialData.events.find((row) => row.event.kind === "checkpoint")?.seq;
  assert.ok(start);
  assert.equal(
    z.object({ from: z.number() }).parse(JSON.parse(await call("replay", fork))).from,
    start,
  );
  const forkPage = await (
    await read(task + "&message=" + message + "&trial=" + lastTrial, cookie)
  ).text();
  assert.ok(forkPage.includes("case.json --from " + start + "."));
  assert.match(await call("compare_runs", { ...reference, trial: lastTrial }), /"trial"/);
  assert.match(
    await (
      await rpc("tools/call", {
        name: "get_trace",
        arguments: { task: id, message: 999_999, trial: lastTrial },
      })
    ).text(),
    /"isError":true/,
  );
  assert.match(
    await (
      await rpc("tools/call", {
        name: "get_artifact",
        arguments: { ...reference, event: checkpoint, file: "1.jpg" },
      })
    ).text(),
    /"isError":true/,
  );
  await revoke();
  assert.equal((await rpc("tools/list", {})).status, 401);
}
