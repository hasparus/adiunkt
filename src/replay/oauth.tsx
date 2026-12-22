import type { RpcStub } from "cloudflare:workers";

import {
  AuthorizationError,
  OAuthProvider,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { renderToStaticMarkup } from "react-dom/server.edge";
import { z } from "zod";

import type { Viewer } from "../access.ts";
import type { OAuthStore } from "./oauth-store.ts";

import { digest, loginPage } from "../auth.ts";
import { name } from "../inboxes.ts";
import { dashboardCss } from "./style.ts";

const scope = ["traces:read"];
const idle = 30 * 86_400;
const deny = () => new Response(null, { status: 403 });
const subject = async (admin: string, agent: string) => digest(admin + ":" + agent);
const grant = z.object({ agent: name, subject: z.string() });

function page(content: React.ReactNode, headers = new Headers()) {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "private, no-store");
  headers.set("Referrer-Policy", "same-origin");
  headers.set(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  );
  const html = renderToStaticMarkup(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>MCP access · adiunkt</title>
        <style>{dashboardCss}</style>
      </head>
      <body>
        <section data-slot="access">{content}</section>
      </body>
    </html>,
  );
  return new Response("<!doctype html>" + html, { headers });
}

async function consent(req: Request, api: OAuthHelpers, viewer: Viewer) {
  if (req.method === "GET") {
    const request = await api.parseAuthRequest(req);
    if (
      !request.codeChallenge ||
      request.codeChallengeMethod !== "S256" ||
      request.scope.some((s) => !scope.includes(s))
    )
      return new Response("Request traces:read with S256 PKCE.", { status: 400 });
    const client = await api.describeConsent(request);
    const { handle, headers } = await api.beginConsent(request);
    return page(
      <>
        <h2>Allow access to private traces?</h2>
        <p>
          The client calls itself <bdi>{client.clientName}</bdi>. Check its return address before
          allowing access.
        </p>
        <code dir="ltr">
          <bdi>{client.redirectUri}</bdi>
        </code>
        <p>
          This client can read all mail, model calls, code and recordings in one inbox and replay
          recorded responses. It cannot change tasks or send mail.
        </p>
        <form method="post" action="/authorize">
          <input type="hidden" name="handle" value={handle} />
          <label>
            Inbox{" "}
            <select
              name="agent"
              required
              defaultValue={viewer.names.length === 1 ? viewer.names[0] : ""}
            >
              <option value="" disabled>
                Choose…
              </option>
              {viewer.names.map((agent) => (
                <option key={agent} value={agent}>
                  {agent}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" name="decision" value="deny" formNoValidate>
            Deny
          </button>
          <button type="submit" name="decision" value="allow">
            Allow read access
          </button>
        </form>
      </>,
      headers,
    );
  }
  const form = new URLSearchParams(await req.text());
  const handle = form.get("handle") ?? "";
  if (form.get("decision") === "deny") {
    const { headers } = await api.denyConsent(req, handle);
    return new Response(null, { status: 303, headers });
  }
  const agent = form.get("agent");
  if (form.get("decision") !== "allow" || !agent || !viewer.names.includes(agent)) return deny();
  const [{ request, headers }, userId] = await Promise.all([
    api.approveConsent(req, handle, { scope }),
    subject(viewer.email, agent),
  ]);
  const { redirectTo } = await api.completeAuthorization({
    request,
    userId,
    scope,
    props: { agent, subject: userId },
    metadata: (await api.describeConsent(request)).clientName,
  });
  headers.set("Location", redirectTo);
  return new Response(null, { status: 303, headers });
}

async function connections(req: Request, api: OAuthHelpers, admin: string, agent: string) {
  const userId = await subject(admin, agent);
  const { items } = await api.listUserGrants(userId);
  if (req.method === "POST") {
    const id = new URLSearchParams(await req.text()).get("revoke");
    if (!id || !items.some((g) => g.id === id)) return deny();
    await api.revokeGrant(id, userId);
    return Response.redirect(req.url, 303);
  }
  const { origin } = new URL(req.url);
  return page(
    <>
      <a href={"/traces/" + agent}>← Traces</a>
      <h2>MCP access · {agent}</h2>
      <p>Connect a trusted client, sign in with your passkey and select {agent}.</p>
      <code>
        codex mcp add adiunkt-{agent} --url {origin}/mcp
      </code>
      <code>codex mcp login adiunkt-{agent}</code>
      <h2>Authorized clients</h2>
      {items.length === 0 && <p>No clients connected.</p>}
      {items.map((g) => (
        <form method="post" key={g.id}>
          <bdi>{z.string().parse(g.metadata)}</bdi>
          <time>{new Date(g.createdAt * 1000).toISOString().slice(0, 10)}</time>
          <button type="submit" name="revoke" value={g.id}>
            Revoke
          </button>
        </form>
      ))}
    </>,
  );
}

const paths = new Set([
  "/mcp",
  "/authorize",
  "/token",
  "/register",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
]);
export function oauthRoute(url: URL) {
  if (paths.has(url.pathname)) return "protocol";
  if (url.pathname.startsWith("/traces/") && url.searchParams.get("mcp") === "access")
    return "connections";
  return null;
}

async function buffered(req: Request) {
  if (!req.body) return req;
  const bytes = new Uint8Array(65_536);
  let length = 0;
  for await (const chunk of req.body) {
    if (!(chunk instanceof Uint8Array) || length + chunk.length > bytes.length) return null;
    bytes.set(chunk, length);
    length += chunk.length;
  }
  return new Request(req, { method: "POST", body: bytes.subarray(0, length) });
}

type Access = {
  admin: string;
  store: (write: boolean) => Promise<RpcStub<OAuthStore>>;
  viewer: () => Promise<Viewer | null | Response>;
  serve: (agent: string, request: Request) => Promise<Response>;
};

export async function oauth(input: Request, ctx: ExecutionContext, access: Access) {
  const { origin, pathname } = new URL(input.url);
  const source = input.headers.get("Origin");
  if (!access.admin) return deny();
  if (pathname === "/mcp") {
    if (source !== null && source !== origin) return deny();
    if (input.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  const req = await buffered(input);
  if (!req) return new Response(null, { status: 413 });
  using store = await access.store(req.method === "POST" && pathname !== "/mcp");
  const provider = new OAuthProvider<{
    OAUTH_PROVIDER?: OAuthHelpers;
    OAUTH_KV: RpcStub<OAuthStore>;
  }>({
    apiRoute: "/mcp",
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/register",
    async clientRegistrationCallback() {
      const ip = req.headers.get("CF-Connecting-IP") ?? "local";
      if (await store.allowRegistration(await digest(ip))) return;
      return {
        status: 429,
        code: "slow_down",
        description: "Try registering again in a minute.",
      };
    },
    accessTokenTTL: 900,
    refreshTokenTTL: idle,
    refreshTokenIdleTTL: idle,
    scopesSupported: scope,
    requiredScopes: scope,
    resourceMetadata: {
      resource: origin + "/mcp",
      authorization_servers: [origin],
    },
    apiHandler: {
      async fetch(_req, _env, context) {
        const token = grant.safeParse(context.props);
        if (
          !token.success ||
          token.data.subject !== (await subject(access.admin, token.data.agent))
        )
          return deny();
        const clean = new Request(req);
        clean.headers.delete("Authorization");
        clean.headers.delete("Cookie");
        return access.serve(token.data.agent, clean);
      },
    },
    defaultHandler: {
      async fetch(_req, { OAUTH_PROVIDER: api }) {
        if (!api || (req.method === "POST" && source !== origin)) return deny();
        const viewer = await access.viewer();
        if (!viewer && req.method === "GET") return loginPage(false);
        if (!viewer || viewer instanceof Response || viewer.email !== access.admin) return deny();
        if (pathname === "/authorize") {
          try {
            return await consent(req, api, viewer);
          } catch (error) {
            if (error instanceof AuthorizationError)
              return new Response("Invalid or expired request. Restart sign-in.", { status: 400 });
            throw error;
          }
        }
        const agent = pathname.slice("/traces/".length);
        if (!viewer.names.includes(agent)) return deny();
        return connections(req, api, viewer.email, agent);
      },
    },
  });
  return await provider.fetch(req, { OAUTH_KV: store }, ctx);
}
