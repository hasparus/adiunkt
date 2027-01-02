import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

import type { github } from "./github.ts";

import { webSettings } from "../sandbox/protocol.ts";
import { event } from "./board.ts";
import { reserveContainer } from "./browser-budget.ts";
import { startPreview, type CachedDependencies, type PreviewProject } from "./dependencies.ts";
import {
  completed,
  diagnostic,
  InspectionError,
  nextCapture,
  recoverPreview,
  reserveStart,
  reusable,
  type WarmServer,
  stderr,
} from "./inspection.ts";
import {
  archive,
  readCapture,
  overlayHash,
  type Observation,
  overlay,
  type Inspection,
  type Inspect,
} from "./preview.ts";
import { tarball } from "./registry.ts";

export class Packages extends WorkerEntrypoint<{}, { enabled: boolean }> {
  override async fetch(request: Request) {
    return this.ctx.props.enabled ? tarball(request) : new Response(null, { status: 403 });
  }
}

export interface PreviewEnv {
  WEB?: string;
  DevServer: DurableObjectNamespace<DevServer>;
  REPOSITORY: string;
}

export function previewTool(
  env: PreviewEnv,
  id: string,
  git: Pick<ReturnType<typeof github>, "read" | "dependencies">,
  storage: Pick<SyncKvStorage, "get" | "put">,
  token: () => Promise<string>,
  onRetry?: (reason: string) => void,
) {
  const inspect: Inspect = async (base, query) => {
    const started = Date.now();
    const files = await overlay(git, base, query);
    const server = env.DevServer.getByName(id);
    const { capture, cached, metrics } = await recoverPreview(async (fresh) => {
      const probe = await server.inspect(base, query, files, null);
      if (probe.status === "failed") throw new InspectionError(probe.failure, probe.detail);
      if (probe.status === "captured") return probe;
      const dependencies = await git.dependencies(base);
      const source = await archive(env.REPOSITORY, base, await token());
      const result = await server.inspect(base, query, files, {
        source,
        project: {
          repository: env.REPOSITORY,
          dependencies,
          cached: fresh ? undefined : storage.get<CachedDependencies>("preview:dependencies"),
        },
      });
      if (result.status === "failed") throw new InspectionError(result.failure, result.detail);
      if (result.status !== "captured") throw new Error("Missing preview checkout");
      return result;
    }, onRetry);
    if (cached) storage.put("preview:dependencies", cached);
    const [agent = "adiunkt", task] = id.split(":");
    event(agent, "preview", task, { elapsedMs: Date.now() - started, ...metrics });
    return capture;
  };
  return inspect;
}

export class DevServer extends DurableObject<Omit<PreviewEnv, "REPOSITORY">> {
  private busy = false;
  async reserve() {
    return reserveContainer(this.ctx.storage.kv);
  }
  override async alarm() {
    await this.ctx.storage.deleteAll();
  }
  async observations() {
    return this.ctx.storage.kv.get<Observation[]>("history") ?? [];
  }
  async encoded(id: string) {
    if (!/^[1-6]\.(jpg|webm)$/.test(id)) return null;
    const total = this.ctx.storage.kv.get<number>(id);
    if (!total) return null;
    let data = "";
    for (let i = 0; i < total; i += 96_000) {
      const part = this.ctx.storage.kv.get<string>(id + ":" + i);
      if (!part) return null;
      data += part;
    }
    return data;
  }
  async file(id: string) {
    const data = await this.encoded(id);
    return data ? Uint8Array.from(atob(data), (c) => c.codePointAt(0) ?? 0).buffer : null;
  }
  private save(id: string, data: string) {
    for (let i = 0; i < data.length; i += 96_000)
      this.ctx.storage.kv.put(id + ":" + i, data.slice(i, i + 96_000));
    this.ctx.storage.kv.put(id, data.length);
  }
  private warm: WarmServer | undefined;
  async inspect(
    base: string,
    query: Inspection,
    files: Record<string, string | null>,
    checkout: { source: ReadableStream; project: PreviewProject } | null,
  ) {
    if (this.busy) await scheduler.wait(1000);
    if (this.busy) throw new Error("Preview unavailable");
    this.busy = true;
    try {
      return await this.run(base, query, files, checkout);
    } catch (error) {
      this.warm = undefined;
      const { container } = this.ctx;
      if (container?.running) await container.destroy();
      return {
        status: "failed" as const,
        failure: error instanceof InspectionError ? error.fault : ("infra" as const),
        detail: diagnostic(error instanceof Error ? error.message : "Preview unavailable"),
      };
    } finally {
      this.busy = false;
    }
  }
  private async run(
    base: string,
    query: Inspection,
    files: Record<string, string | null>,
    checkout: { source: ReadableStream; project: PreviewProject } | null,
  ) {
    const settings = webSettings.parse(JSON.parse(this.env.WEB ?? "null"));
    const { container, storage } = this.ctx;
    const image = container?.images.web;
    if (!container || !image) throw new Error("Preview unavailable");
    const history = await this.observations();
    const index = nextCapture(history);
    const patch = await overlayHash(files);
    const reuse = container.running && reusable(this.warm, base, patch, Date.now());
    const reserve = async () => {
      const starts = storage.kv.get<number>("starts") ?? 0;
      reserveStart(starts);
      if (!(await this.env.DevServer.getByName("budget").reserve()))
        throw new InspectionError("shared-limit", "Shared inspection budget exhausted");
      storage.kv.put("starts", starts + 1);
    };
    const signal = AbortSignal.timeout(150_000);
    let cached: CachedDependencies | undefined;
    let metrics: { cache: string; startupMs: number; saveMs: number; bytes: number | undefined } = {
      cache: "warm",
      startupMs: 0,
      saveMs: 0,
      bytes: undefined,
    };
    if (!reuse) {
      reserveStart(storage.kv.get<number>("starts") ?? 0);
      if (!checkout) return { status: "cold" } as const;
      await storage.setAlarm(Date.now() + 14 * 86_400_000);
      if (container.running) await container.destroy();
      const started = Date.now();
      const packages = this.ctx.exports.Packages;
      ({ cached, metrics } = await startPreview(
        container,
        image,
        checkout.project,
        {
          packages: packages({ props: { enabled: true } }),
          deny: packages({ props: { enabled: false } }),
        },
        reserve,
        signal,
      ));
      const unpack = await container.exec(
        [
          "tar",
          "-xzf",
          "-",
          "--strip-components=1",
          "--no-same-owner",
          "--exclude=.env*",
          "--exclude=.npmrc",
          "--exclude=.git",
          "--exclude=node_modules",
        ],
        {
          cwd: "/app",
          user: "node",
          stdin: checkout.source,
          signal,
          stderr: "pipe",
          stdout: "ignore",
        },
      );
      await completed("Preview checkout failed", unpack);
      this.warm = { base, patch, started };
    } else if (checkout) await checkout.source.cancel();
    const stdin = Response.json({
      ...query,
      changes: undefined,
      settings,
      reuse,
      keepAlive: true,
      files: reuse ? {} : files,
    }).body;
    if (!stdin) throw new Error("No inspection request");
    const task = await container.exec(["node", "/runner/check.ts"], {
      cwd: "/app",
      user: "node",
      stdin,
      signal,
      stderr: "pipe",
      env: { PLAYWRIGHT_BROWSERS_PATH: "/runner/browsers" },
    });
    const [result, detail, code] = await Promise.all([
      readCapture(task.stdout).catch(() => null),
      stderr(task.stderr),
      task.exitCode,
    ]);
    if (!result || code !== 0) {
      const application = code === 2;
      if (application && !history.some((entry) => entry.base === base)) {
        history.push({ base, patch, files: [], healthy: false });
        storage.kv.put("history", history);
      }
      throw new InspectionError(
        application ? "application" : "infra",
        "Inspection failed (exit " + code + "): " + (detail || "No browser output"),
      );
    }
    const { clip, ...shot } = result;
    const screenshot = index + ".jpg";
    const video = index + ".webm";
    this.save(screenshot, shot.jpeg);
    if (clip) this.save(video, clip);
    history.push({
      base,
      patch,
      files: clip ? [screenshot, video] : [screenshot],
      healthy:
        shot.status >= 200 && shot.status < 400 && !shot.viteError && !shot.blank && !shot.errors,
    });
    storage.kv.put("history", history);
    return {
      status: "captured" as const,
      capture: { ...shot, screenshot, ...(clip && { video }) },
      cached,
      metrics,
    };
  }
}
