import type { Dependencies } from "../sandbox/protocol.ts";

import { digest } from "./auth.ts";
import { install, registry } from "./registry.ts";

export type CachedDependencies = {
  key: string;
  snapshot: ContainerSnapshot;
  used: number;
};

export type PreviewProject = {
  repository: string;
  dependencies: Dependencies;
  cached: CachedDependencies | undefined;
};

type Runtime = Pick<
  Container,
  | "start"
  | "running"
  | "destroy"
  | "exec"
  | "interceptOutboundHttps"
  | "snapshotContainer"
  | "setInactivityTimeout"
>;
const lifetime = 30 * 86_400_000;

export async function startPreview(
  container: Runtime,
  image: string,
  project: PreviewProject,
  handlers: { packages: Fetcher; deny: Fetcher },
  reserve: () => Promise<void>,
  signal: AbortSignal,
) {
  const started = Date.now();
  const { repository, dependencies, cached } = project;
  const key = await digest(
    JSON.stringify([
      repository,
      image,
      dependencies.manifest,
      dependencies.lockfile,
      dependencies.lock,
    ]),
  );
  const options = {
    instance: "standard-2",
    enableInternet: false,
    entrypoint: ["sleep", "180"],
  } satisfies ContainerStartupOptions;
  const result = (
    cache: "hit" | "miss" | "rebuild" | "unavailable",
    entry?: CachedDependencies,
    saveMs = 0,
  ) => ({
    cached: entry,
    metrics: { cache, startupMs: Date.now() - started, saveMs, bytes: entry?.snapshot.size },
  });
  let retry = false;
  await reserve();
  if (cached?.key === key && started - cached.used < lifetime) {
    try {
      container.start({ ...options, containerSnapshot: cached.snapshot });
      await container.setInactivityTimeout(180_000);
      const ready = await container.exec(["true"], { user: "node", signal });
      if ((await ready.exitCode) !== 0) throw new Error("Snapshot unavailable");
      return result("hit", { ...cached, used: Date.now() });
    } catch {
      signal.throwIfAborted();
      if (container.running) await container.destroy();
      retry = true;
      await reserve();
    }
  }

  await container.interceptOutboundHttps(registry, handlers.deny);
  container.start({ ...options, image });
  await container.setInactivityTimeout(180_000);
  await install(container, handlers.packages, handlers.deny, signal, dependencies);
  const installed = Date.now();
  try {
    const snapshot = await container.snapshotContainer();
    return result(
      retry ? "rebuild" : "miss",
      { key, snapshot, used: Date.now() },
      Date.now() - installed,
    );
  } catch {
    return result("unavailable", undefined, Date.now() - installed);
  }
}
