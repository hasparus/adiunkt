import { z } from "zod";
import { applyChange, allowedPath, canPublish, type Change } from "./poppy.ts";
const sha = z.string().regex(/^[0-9a-f]{40}$/);
const ref = z.object({ sha });
const prSchema = z.object({
  number: z.number(),
  state: z.string(),
  base: z.object({ ref: z.literal("main") }),
  head: ref.extend({
    ref: z.string(),
    repo: z.object({ full_name: z.literal("hasparus/iramako") }),
  }),
});
const repo = "https://api.github.com/repos/hasparus/iramako";
export function github(token: string) {
  async function api(
    route: string,
    body?: unknown,
    method = "POST",
    missing = false,
  ): Promise<unknown> {
    const r = await fetch(repo + route, {
      headers: {
        Authorization: "Bearer " + token,
        "User-Agent": "Adiunkt",
        "Content-Type": "application/json",
      },
      method: body ? method : "GET",
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (missing && r.status === 404) return null;
    if (!r.ok) throw Error("GitHub " + r.status);
    return r.json();
  }
  async function read(base: string, path: string) {
    if (!allowedPath(path)) throw Error("Outside workspace");
    const result = await api(
      "/contents/" +
        path.split("/").map(encodeURIComponent).join("/") +
        "?ref=" +
        sha.parse(base),
      undefined,
      "GET",
      true,
    );
    if (result === null) return null;
    const file = z
      .object({
        type: z.literal("file"),
        encoding: z.literal("base64"),
        content: z.string().max(500000),
      })
      .parse(result);
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Buffer.from(file.content, "base64"),
    );
  }
  async function deploymentUrl(
    expected: string,
    environment: "preview" | "production",
  ) {
    const deployments = z
      .array(
        z.object({
          id: z.number(),
          sha,
          environment: z.string(),
          creator: z.object({ login: z.string() }).nullable(),
        }),
      )
      .parse(await api("/deployments?sha=" + expected + "&per_page=100"));
    const deployment = deployments.find(
      (d) =>
        d.sha === expected &&
        d.environment.toLowerCase() === environment &&
        d.creator?.login === "vercel[bot]",
    );
    let preview: string | null = null;
    if (deployment) {
      const [status] = z
        .array(
          z.object({
            state: z.string(),
            environment_url: z.string().nullish(),
          }),
        )
        .parse(
          await api("/deployments/" + deployment.id + "/statuses?per_page=1"),
        );
      if (
        status?.state === "success" &&
        status.environment_url &&
        /^https:\/\/[a-z0-9-]+\.vercel\.app\/?$/.test(status.environment_url)
      )
        preview = status.environment_url;
    }
    return preview;
  }
  async function review(id: string, number: number, expected: string) {
    const pr = prSchema.parse(await api("/pulls/" + number));
    if (pr.head.ref !== "poppy/" + id || pr.head.sha !== expected)
      throw Error("PR changed");
    const statuses = z
      .object({
        state: z.string(),
        statuses: z.array(
          z.object({ context: z.string(), target_url: z.string().nullish() }),
        ),
      })
      .parse(await api("/commits/" + expected + "/status"));
    const runs = z
      .object({
        total_count: z.number(),
        check_runs: z.array(z.object({ conclusion: z.string().nullable() })),
      })
      .parse(await api("/commits/" + expected + "/check-runs?per_page=100"));
    const checks = runs.check_runs.map((c) => c.conclusion ?? "pending");
    if (statuses.statuses.length) checks.push(statuses.state);
    const preview = await deploymentUrl(expected, "preview");
    return {
      number,
      head: expected,
      preview,
      ready:
        preview !== null &&
        runs.total_count === runs.check_runs.length &&
        canPublish(pr.state, pr.head.sha, expected, checks),
    };
  }
  return {
    read,
    deploymentUrl,
    review,
    async snapshot() {
      const commit = z
        .object({ sha, commit: z.object({ tree: ref }) })
        .parse(await api("/commits/main"));
      const tree = z
        .object({
          truncated: z.literal(false),
          tree: z.array(z.object({ path: z.string(), mode: z.string() })),
        })
        .parse(
          await api("/git/trees/" + commit.commit.tree.sha + "?recursive=1"),
        );
      return {
        base: commit.sha,
        tree: commit.commit.tree.sha,
        paths: tree.tree
          .filter((e) => e.mode === "100644" && allowedPath(e.path))
          .map((e) => e.path),
      };
    },
    async propose(id: string, base: string, tree: string, changes: Change[]) {
      const files = new Map<string, string | null>();
      for (const c of changes) {
        const old = files.has(c.path)
          ? (files.get(c.path) ?? null)
          : await read(base, c.path);
        files.set(c.path, applyChange(old, c));
      }
      const next = ref.parse(
        await api("/git/trees", {
          base_tree: tree,
          tree: [...files].map(([path, content]) => ({
            path,
            type: "blob",
            mode: "100644",
            ...(content === null ? { sha: null } : { content }),
          })),
        }),
      );
      const title = "Poppy · zmiany w witrynie Iramako";
      const commit = ref.parse(
        await api("/git/commits", {
          tree: next.sha,
          parents: [base],
          message: title,
        }),
      );
      const head = "poppy/" + id;
      await api("/git/refs", { ref: "refs/heads/" + head, sha: commit.sha });
      const pr = prSchema.parse(
        await api("/pulls", { base: "main", head, title }),
      );
      return { number: pr.number, head: commit.sha };
    },
    async publish(id: string, number: number, expected: string) {
      if (!(await review(id, number, expected)).ready)
        throw Error("Checks pending");
      z.object({ merged: z.literal(true) }).parse(
        await api(
          "/pulls/" + number + "/merge",
          { sha: expected, merge_method: "squash" },
          "PUT",
        ),
      );
    },
  };
}
