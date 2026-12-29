import { z } from "zod";

import { dependencies, type Dependencies } from "../sandbox/protocol.ts";
import { deploymentOrigin, trustedDeployment } from "./deployments.ts";
import {
  applyChange,
  allowedPath,
  canPublish,
  type Change,
  type PullRequest,
  pullRequest,
} from "./project.ts";
import { selectedRepository } from "./repositories.ts";
import { alreadyApplied } from "./review-policy.ts";

const sha = z.string().regex(/^[0-9a-f]{40}$/);
const ref = z.object({ sha });
const branch = z.object({ object: ref });
const creator = z.object({ login: z.string() }).nullable();
const comparison = z.object({
  truncated: z.literal(false).optional(),
  status: z.literal("ahead"),
  base_commit: ref,
  merge_base_commit: ref,
  total_commits: z.int().positive().max(250),
  commits: z.array(ref),
  files: z
    .array(
      z.object({
        filename: z.string(),
        truncated: z.literal(false).optional(),
        status: z.enum(["added", "modified", "removed"]),
        additions: z.int().nonnegative(),
        deletions: z.int().nonnegative(),
        changes: z.int().positive(),
        patch: z.string().startsWith("@@ ").max(32_768),
      }),
    )
    .min(1)
    .max(50),
});
const failures = new Set([
  "error",
  "failure",
  "cancelled",
  "timed_out",
  "startup_failure",
  "action_required",
  "stale",
]);

function branchName(agent: string, id: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid task");
  return agent + "/" + id;
}

function formatDiff(
  diff: z.infer<typeof comparison>,
  from: string,
  to: string,
  permits: (path: string) => boolean,
) {
  if (
    diff.base_commit.sha !== from ||
    diff.merge_base_commit.sha !== from ||
    diff.commits.length !== diff.total_commits ||
    diff.commits.at(-1)?.sha !== to
  )
    throw new Error("Incomplete comparison");
  const text = diff.files
    .map(({ filename, status, additions, deletions, changes, patch }) => {
      if (
        !permits(filename) ||
        additions + deletions !== changes ||
        (patch.match(/^\+/gm)?.length ?? 0) !== additions ||
        (patch.match(/^-/gm)?.length ?? 0) !== deletions
      )
        throw new Error("Incomplete patch");
      return status + " " + filename + "\n" + patch;
    })
    .join("\n");
  if (new TextEncoder().encode(text).length > 32_768) throw new Error("Comparison too large");
  return text;
}

export function github(
  repository: string,
  getToken: (invalid?: string) => Promise<string>,
  agent = "adiunkt",
  discoverPreview = true,
  branches?: Pick<SyncKvStorage, "get" | "put">,
) {
  const permits = allowedPath;
  const branchFor = (id: string) => branches?.get<string>("branch:" + id) ?? branchName(agent, id);
  const { owner } = selectedRepository(repository, repository);
  const pull = z.object({
    number: z.int().positive(),
    state: z.literal("open"),
    draft: z.boolean().optional(),
    mergeable: z.boolean().nullable().optional(),
    base: z.object({ ref: z.literal("main") }),
    head: ref.extend({ ref: z.string(), repo: z.object({ full_name: z.literal(repository) }) }),
  });
  const pullState = pull.extend({
    state: z.enum(["open", "closed"]),
    merged: z.boolean().optional(),
  });

  async function api(route: string, body?: z.core.util.JSONType, method = "POST", missing = false) {
    const send = async (token: string) =>
      fetch("https://api.github.com/repos/" + repository + route, {
        headers: {
          Authorization: "Bearer " + token,
          "User-Agent": "Adiunkt",
          "Content-Type": "application/json",
        },
        method: body ? method : "GET",
        body: body ? JSON.stringify(body) : null,
        redirect: "manual",
        signal: AbortSignal.timeout(route === "" ? 3000 : 20_000),
      });
    const token = await getToken();
    const first = await send(token);
    const response = first.status === 401 ? await send(await getToken(token)) : first;
    if (missing && response.status === 404) return null;
    if (!response.ok) throw new Error("GitHub " + response.status);
    return response.json();
  }
  async function read(base: string, path: string) {
    if (!permits(path)) throw new Error("Outside workspace");
    return contents(base, path, 500_000);
  }
  async function contents(base: string, path: string, max: number) {
    const result = await api(
      "/contents/" + path.split("/").map(encodeURIComponent).join("/") + "?ref=" + sha.parse(base),
      undefined,
      "GET",
      true,
    );
    if (result === null) return null;
    const file = z
      .object({
        type: z.literal("file"),
        encoding: z.literal("base64"),
        content: z.string().max(max),
      })
      .parse(result);
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Uint8Array.from(atob(file.content), (character) => character.codePointAt(0) ?? 0),
    );
  }

  async function deployment(expected: string, environment: "preview" | "production") {
    const deployments = z
      .array(
        z.object({
          id: z.int(),
          sha,
          environment: z.string(),
          creator,
        }),
      )
      .parse(await api("/deployments?sha=" + sha.parse(expected) + "&per_page=100"));
    const match = deployments.find(
      (d) =>
        d.sha === expected &&
        (d.environment.toLowerCase() === environment ||
          (environment === "preview" && /^preview[-/ ]/i.test(d.environment))) &&
        trustedDeployment(d.creator?.login),
    );
    if (!match) return { url: null, failed: false, pending: false };
    const [status] = z
      .array(z.object({ creator, state: z.string(), environment_url: z.string().nullish() }))
      .parse(await api("/deployments/" + match.id + "/statuses?per_page=1"));
    if (!status || !status.creator || status.creator.login !== match.creator?.login)
      return { url: null, failed: false, pending: true };
    const url = status.environment_url;
    return {
      url:
        status.state === "success" && url && deploymentOrigin(url, status.creator.login)
          ? url
          : null,
      failed: failures.has(status.state),
      pending: ["pending", "queued", "in_progress"].includes(status.state),
    };
  }

  async function scopedPull(id: string, number: number, expected?: string, close = false) {
    const route = "/pulls/" + z.int().positive().parse(number);
    const pr = pullState.parse(
      close ? await api(route, { state: "closed" }, "PATCH") : await api(route),
    );
    if (expected !== undefined && pr.head.sha !== expected) throw new Error("PR changed");
    if (pr.number !== number || pr.head.ref !== branchFor(id))
      throw new Error("Unexpected pull request");
    return pr;
  }

  async function review(id: string, number: number, expected: string) {
    return checksFor(pull.parse(await scopedPull(id, number, expected)));
  }

  async function checksFor(pr: z.infer<typeof pull>) {
    const {
      number,
      head: { sha: expected },
    } = pr;
    const [statusData, runData, preview] = await Promise.all([
      api("/commits/" + expected + "/status"),
      api("/commits/" + expected + "/check-runs?per_page=100"),
      discoverPreview
        ? deployment(expected, "preview")
        : { url: null, failed: false, pending: false },
    ]);
    const statuses = z
      .object({ state: z.string(), statuses: z.array(z.unknown()) })
      .parse(statusData);
    const runs = z
      .object({
        total_count: z.int(),
        check_runs: z.array(
          z.object({
            conclusion: z.string().nullable(),
            name: z.string().optional(),
            output: z
              .object({ title: z.string().nullish(), summary: z.string().nullish() })
              .nullish(),
          }),
        ),
      })
      .parse(runData);
    const failedRuns = runs.check_runs.filter((run) => failures.has(run.conclusion ?? ""));
    const details = failedRuns
      .slice(0, 3)
      .map((run) =>
        [run.name, run.output?.title, run.output?.summary].filter(Boolean).join(" ").slice(0, 1000),
      )
      .join("\n");
    const names = failedRuns
      .map((run) => run.name)
      .filter((name) => name && /^[\p{L}\d ._()/-]{1,60}$/u.test(name))
      .slice(0, 3);
    const checks = runs.check_runs.map((c) => c.conclusion ?? "pending");
    if (statuses.statuses.length > 0) checks.push(statuses.state);
    return {
      number,
      head: expected,
      preview: preview.url,
      failed: preview.failed || checks.some((c) => failures.has(c)),
      details,
      failure: preview.failed
        ? "nie udało się wdrożyć podglądu strony."
        : names.length
          ? "nie przeszły kontrole na githubie: " + names.join(", ") + "."
          : "nie przeszły kontrole na githubie.",
      noChecks:
        checks.length === 0 &&
        runs.total_count === 0 &&
        !preview.pending &&
        !pr.draft &&
        pr.mergeable !== false &&
        pr.mergeable !== null,
      ready:
        !pr.draft &&
        pr.mergeable !== false &&
        pr.mergeable !== null &&
        !preview.pending &&
        !preview.failed &&
        runs.total_count === runs.check_runs.length &&
        canPublish(pr.state, pr.head.sha, expected, checks),
    };
  }

  async function buildTree(base: string, tree: string, changes: Change[]) {
    const groups = new Map<string, Change[]>();
    for (const edit of changes) groups.set(edit.path, [...(groups.get(edit.path) ?? []), edit]);
    const entries = await Promise.all(
      Array.from(groups, async ([path, edits]) => {
        let content = await read(base, path);
        for (const edit of edits) content = applyChange(content, edit, permits);
        return {
          path,
          type: "blob",
          mode: "100644",
          ...(content === null ? { sha: null } : { content }),
        };
      }),
    );
    const next = ref.parse(await api("/git/trees", { base_tree: sha.parse(tree), tree: entries }));
    if (next.sha === tree) throw new Error("No changes");
    return next.sha;
  }

  async function recover(head: string, base: string, tree: string) {
    const commit = z
      .object({ sha, parents: z.array(ref).length(1), tree: ref })
      .parse(await api("/git/commits/" + head));
    if (commit.sha !== head || commit.tree.sha !== tree || commit.parents[0]?.sha !== base)
      throw new Error("Branch changed");
    return head;
  }

  async function chooseBranch(id: string, slug: string) {
    if (!branches) throw new Error("Missing branch storage");
    for (let n = 1; n <= 30; n++) {
      const name = branchName(agent, slug + (n === 1 ? "" : "-" + n));
      if (branches.get("owner:" + name)) continue;
      const ref = await api("/git/ref/heads/" + name, undefined, "GET", true);
      if (ref) continue;
      const existing = z
        .array(z.unknown())
        .parse(
          await api(
            "/pulls?state=all&head=" + encodeURIComponent(owner + ":" + name) + "&per_page=2",
          ),
        );
      if (existing.length || branches.get("owner:" + name)) continue;
      const assigned = branches.get<string>("branch:" + id);
      if (assigned) return assigned;
      branches.put("owner:" + name, id);
      branches.put("branch:" + id, name);
      return name;
    }
    throw new Error("No available branch name");
  }
  async function propose(
    id: string,
    base: string,
    tree: string,
    changes: Change[],
    existing?: number,
    details?: PullRequest,
  ) {
    const meta = branches ? pullRequest.parse(details) : details;
    const title = meta?.title ?? "Update " + changes[0]?.path;
    const body = meta ? meta.description + "\n\n## Test plan\n\n" + meta.testPlan : "";
    const head =
      branches && meta && existing === undefined && !branches.get("branch:" + id)
        ? await chooseBranch(id, meta.branch)
        : branchFor(id);
    const pr =
      existing === undefined
        ? z
            .array(pull)
            .max(1)
            .parse(
              await api(
                "/pulls?state=all&head=" + encodeURIComponent(owner + ":" + head) + "&per_page=2",
              ),
            )[0]
        : pull.parse(await scopedPull(id, existing));
    if (pr && pr.head.ref !== head) throw new Error("Unexpected branch");

    const next = await buildTree(sha.parse(base), tree, changes);
    if (pr && (existing === undefined || pr.head.sha !== base)) {
      const recovered = await recover(pr.head.sha, base, next);
      if (existing && meta) await api("/pulls/" + pr.number, { title, body }, "PATCH");
      return { number: pr.number, head: recovered };
    }
    const previous = pr
      ? null
      : branch.nullable().parse(await api("/git/ref/heads/" + head, undefined, "GET", true));
    let revision: string;
    if (previous) {
      revision = await recover(previous.object.sha, base, next);
    } else {
      const commit = ref.parse(
        await api("/git/commits", { tree: next, parents: [base], message: title }),
      );
      revision = commit.sha;
      if (pr) {
        const pushed = branch.parse(
          await api("/git/refs/heads/" + head, { sha: revision, force: false }, "PATCH"),
        );
        if (pushed.object.sha !== revision) throw new Error("Branch changed");
        if (meta) await api("/pulls/" + pr.number, { title, body }, "PATCH");
        return { number: pr.number, head: revision };
      }
      await api("/git/refs", { ref: "refs/heads/" + head, sha: revision });
    }
    const created = pull.parse(await api("/pulls", { base: "main", head, title, body }));
    if (created.head.ref !== head || created.head.sha !== revision)
      throw new Error("Unexpected pull request");
    return { number: created.number, head: revision };
  }

  let previous: { base: string; files: Dependencies } | undefined;
  let homepage: URL | null = null;
  let refreshAt = 0;
  return {
    async website() {
      if (Date.now() < refreshAt) return homepage;
      refreshAt = Date.now() + 60_000;
      try {
        const { homepage: raw } = z.object({ homepage: z.string().nullish() }).parse(await api(""));
        const url = raw ? URL.parse(raw) : null;
        homepage =
          url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password
            ? url
            : null;
        refreshAt = Date.now() + 900_000;
      } catch {
        return homepage;
      }
      return homepage;
    },
    read,
    async dependencies(base: string) {
      if (previous?.base === base) return previous.files;
      const [manifest, bun, npm] = await Promise.all([
        contents(base, "package.json", 1_500_000),
        contents(base, "bun.lock", 1_500_000),
        contents(base, "package-lock.json", 1_500_000),
      ]);
      if (!manifest || (bun === null) === (npm === null))
        throw new Error("Preview requires package.json and one bun.lock or package-lock.json");
      const files = dependencies.parse({
        manifest,
        lockfile: bun === null ? "package-lock.json" : "bun.lock",
        lock: bun ?? npm,
      });
      previous = { base, files };
      return files;
    },
    review,
    async disposition(id: string, number: number, expected: string) {
      const pr = await scopedPull(id, number, expected);
      if (pr.state === "open") return "open" as const;
      if (pr.merged === undefined) throw new Error("Missing merge status");
      return pr.merged ? ("approve" as const) : ("reject" as const);
    },
    propose,
    async diff(from: string, to: string) {
      const data = await api("/compare/" + sha.parse(from) + "..." + sha.parse(to));
      return formatDiff(comparison.parse(data), from, to, permits);
    },
    async deploymentUrl(expected: string, environment: "preview" | "production") {
      return (await deployment(expected, environment)).url;
    },
    async snapshot(version?: string) {
      const commit = z
        .object({ sha, commit: z.object({ tree: ref }) })
        .parse(await api("/commits/" + (version === undefined ? "main" : sha.parse(version))));
      if (version && commit.sha !== version) throw new Error("Unexpected snapshot");
      const tree = z
        .object({
          truncated: z.literal(false),
          tree: z.array(z.object({ path: z.string(), mode: z.string() })),
        })
        .parse(await api("/git/trees/" + commit.commit.tree.sha + "?recursive=1"));
      return {
        base: commit.sha,
        tree: commit.commit.tree.sha,
        paths: tree.tree.filter((e) => e.mode === "100644" && permits(e.path)).map((e) => e.path),
      };
    },
    async close(id: string, number: number, expected: string) {
      const pr = await scopedPull(id, number, expected);
      if (alreadyApplied(pr, "close")) return;
      const closed = await scopedPull(id, number, expected, true);
      if (closed.state !== "closed" || closed.merged !== false) throw new Error("PR not closed");
    },
    async publish(id: string, number: number, expected: string) {
      const pr = await scopedPull(id, number, expected);
      if (alreadyApplied(pr, "publish")) return;
      if (!(await checksFor(pull.parse(pr))).ready) throw new Error("Checks pending");
      z.object({ merged: z.literal(true) }).parse(
        await api("/pulls/" + number + "/merge", { sha: expected, merge_method: "squash" }, "PUT"),
      );
    },
  };
}

export function installationToken(issue: () => Promise<{ token: string; refreshAt: number }>) {
  let cached: Awaited<ReturnType<typeof issue>> | undefined;
  let pending: ReturnType<typeof issue> | undefined;
  return async (invalid?: string) => {
    if (cached && cached.token !== invalid && Date.now() < cached.refreshAt) return cached.token;
    cached = undefined;
    pending ??= issue();
    try {
      cached = await pending;
      return cached.token;
    } finally {
      pending = undefined;
    }
  };
}
