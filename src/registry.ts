import type { Dependencies } from "../sandbox/protocol.ts";

export const registry = "registry.npmjs.org";

export async function tarball(request: Request) {
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== "https://" + registry ||
    url.search ||
    !/^\/(?:@[\w.-]+\/)?[\w.-]+\/-\/[\w.+-]+\.tgz$/.test(url.pathname)
  )
    return new Response(null, { status: 403 });
  return fetch(url.href, { redirect: "error", signal: AbortSignal.timeout(30_000) });
}

export async function install(
  container: Pick<Container, "interceptOutboundHttps" | "exec">,
  packages: Fetcher,
  deny: Fetcher,
  signal: AbortSignal,
  dependencies: Dependencies,
) {
  const stdin = Response.json(dependencies).body;
  if (!stdin) throw new Error("Missing preview dependencies");
  await container.interceptOutboundHttps(registry, packages);
  try {
    const process = await container.exec(["node", "/runner/prepare.ts"], {
      cwd: "/deps",
      user: "node",
      signal,
      stdin,
      stdout: "ignore",
      stderr: "ignore",
      env: {
        NODE_EXTRA_CA_CERTS: "/etc/cloudflare/certs/cloudflare-containers-ca.crt",
        NPM_CONFIG_UPDATE_NOTIFIER: "false",
      },
    });
    const status = await process.exitCode;
    if (status !== 0) throw new Error("Could not install frozen preview dependencies from npm");
  } finally {
    await container.interceptOutboundHttps(registry, deny);
  }
}
