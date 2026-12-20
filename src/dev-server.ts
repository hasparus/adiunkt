import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

import type { github } from "./github.ts";
import type { Change } from "./project.ts";

import { webSettings } from "../sandbox/protocol.ts";
import { digest } from "./auth.ts";
import { event } from "./board.ts";
import { reserveContainer } from "./browser-budget.ts";
import { startPreview, type CachedDependencies, type PreviewProject } from "./dependencies.ts";
import {
  archive,
  readCapture,
  verifyCaptures,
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
) {
  const inspect: Inspect = async (base, query) => {
    const started = Date.now();
    const [files, dependencies] = await Promise.all([
      overlay(git, base, query),
      git.dependencies(base),
    ]);
    const source = await archive(env.REPOSITORY, base, await token());
    const { capture, cached, metrics } = await env.DevServer.getByName(id).inspect(
      source,
      base,
      query,
      files,
      {
        repository: env.REPOSITORY,
        dependencies,
        cached: storage.get<CachedDependencies>("preview:dependencies"),
      },
    );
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
  async confirm(base: string, changes: Change[], ids: string[]) {
    const history = this.ctx.storage.kv.get<Observation[]>("history") ?? [];
    verifyCaptures(
      history,
      base,
      changes.length > 0 ? await digest(JSON.stringify(changes)) : null,
      ids,
    );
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
  async inspect(
    source: ReadableStream,
    base: string,
    query: Inspection,
    files: Record<string, string | null>,
    project: PreviewProject,
  ) {
    const settings = webSettings.parse(JSON.parse(this.env.WEB ?? "null"));
    const { container } = this.ctx;
    const image = container?.images.web;
    if (!container || !image || this.busy) throw new Error("Preview unavailable");
    const count = this.ctx.storage.kv.get<number>("starts") ?? 0;
    if (count >= 6) throw new Error("Inspection budget exhausted");
    let starts = count;
    const reserve = async () => {
      if (starts >= 6) throw new Error("Inspection budget exhausted");
      if (!(await this.env.DevServer.getByName("budget").reserve()))
        throw new Error("Shared inspection budget exhausted");
      this.ctx.storage.kv.put("starts", ++starts);
    };
    this.busy = true;
    const signal = AbortSignal.timeout(150_000);
    try {
      await this.ctx.storage.setAlarm(Date.now() + 14 * 86_400_000);
      const history = this.ctx.storage.kv.get<Observation[]>("history") ?? [];
      const record: Observation = {
        base,
        patch: query.changes.length > 0 ? await digest(JSON.stringify(query.changes)) : null,
        files: [],
        healthy: false,
      };
      history.push(record);
      this.ctx.storage.kv.put("history", history);
      if (container.running) await container.destroy();
      const packages = this.ctx.exports.Packages;
      const { cached, metrics } = await startPreview(
        container,
        image,
        project,
        {
          packages: packages({ props: { enabled: true } }),
          deny: packages({ props: { enabled: false } }),
        },
        reserve,
        signal,
      );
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
        { cwd: "/app", user: "node", stdin: source, signal, stderr: "ignore", stdout: "ignore" },
      );
      if ((await unpack.exitCode) !== 0) throw new Error("Preview checkout failed");
      const stdin = Response.json({ ...query, changes: undefined, settings, files }).body;
      if (!stdin) throw new Error("No inspection request");
      const task = await container.exec(["node", "/runner/check.ts"], {
        cwd: "/app",
        user: "node",
        stdin,
        signal,
        stderr: "ignore",
        env: { PLAYWRIGHT_BROWSERS_PATH: "/runner/browsers" },
      });
      const { clip, ...result } = await readCapture(task.stdout);
      if ((await task.exitCode) !== 0) throw new Error("Dev server inspection failed");

      const screenshot = count + 1 + ".jpg";
      this.save(screenshot, result.jpeg);
      record.files.push(screenshot);
      const video = count + 1 + ".webm";
      if (clip) {
        this.save(video, clip);
        record.files.push(video);
      }
      record.healthy =
        result.status >= 200 &&
        result.status < 400 &&
        !result.viteError &&
        !result.blank &&
        result.errors === 0;
      this.ctx.storage.kv.put("history", history);
      return { capture: { ...result, screenshot, ...(clip && { video }) }, cached, metrics };
    } finally {
      try {
        if (container.running) await container.destroy();
      } finally {
        this.busy = false;
      }
    }
  }
}
