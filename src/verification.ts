import type { BrowserWorker } from "@cloudflare/puppeteer";

import { z } from "zod";

import type { Decision, Interpret } from "./decisions.ts";
import type { github } from "./github.ts";
import type { Media } from "./media.ts";

import { escalationReason, impact } from "./admin.ts";
import { capturePair, desktop, passed, shotKey } from "./shots.ts";

export type Grant = { from: string; message: string; conditions: string; expires: number };
export type Review = {
  id: string;
  number: number;
  sender: string;
  subject: string;
  request: string;
  token: string;
  base: string;
  head: string;
  route: string;
  focus: string;
  summary: string;
  report: string;
  attempt: number;
  media?: Media;
  context?: string;
  grant?: Grant;
  escalation?: { requester: string; reason: string };
  source?: string;
  browserLimit?: boolean;
  checksFailed?: boolean;
  stage: "publishing" | "testing" | "ready" | "blocked" | Decision;
};
export type CheckInput = {
  mode: "audit";
  request: string;
  summary: string;
  diff: string | null;
  before: object;
  after: object;
};
export type Audit = (input: CheckInput, ...images: string[]) => Promise<object>;
type Git = ReturnType<typeof github>;
export const failedChecks = {
  status: "repair",
  checksFailed: true,
  feedback: "CI or preview deployment failed. Inspect the edited files for build and type errors.",
} as const;
export async function inspectReview(
  r: Review,
  git: Git,
  env: { BROWSER: BrowserWorker; SHOTS: R2Bucket },
  reserve: () => boolean,
  audit: Audit,
  evidence?: (media: Media) => Promise<string[]>,
) {
  const checks = await git.review(r.id, r.number, r.head);
  if (checks.failed) return failedChecks;
  if (!checks.ready) return { status: "pending" } as const;
  const assessment = z.strictObject({ pass: z.boolean(), impact, feedback: z.string().max(2500) });
  let verdict: z.infer<typeof assessment>;
  if (r.media) {
    const diff = await git.diff(r.base, r.head);
    const images = (await evidence?.(r.media)) ?? [];
    verdict = assessment.parse(
      await audit(
        {
          mode: "audit",
          request: r.request,
          summary: r.summary,
          diff,
          before: {},
          after: { attachments: r.media.items },
        },
        ...images,
      ),
    );
    if (!verdict.pass) return { status: "repair", feedback: verdict.feedback } as const;
  } else {
    if (!checks.preview) return { status: "pending" } as const;
    const origin = await git.deploymentUrl(r.base, "production");
    if (!origin) return { status: "pending" } as const;
    const pair = await capturePair(env.BROWSER, origin, checks.preview, r.route, r.focus, reserve);
    if (!pair) return { status: "budget" } as const;
    const { before, after, wide } = pair;
    if (
      [before.metrics, after.metrics, wide.metrics].some(
        ({ status }) => status === 401 || status === 403 || status === 429 || status >= 500,
      ) ||
      before.metrics.redirected
    )
      return { status: "pending" } as const;
    verdict = assessment.parse(
      await audit(
        {
          mode: "audit",
          request: r.request,
          summary: r.summary,
          diff: await git.diff(r.base, r.head).catch(() => null),
          before: before.metrics,
          after: { ...after.metrics, desktop: wide.metrics },
        },
        before.jpeg,
        after.jpeg,
        wide.jpeg,
      ),
    );
    if (!passed(after.metrics, verdict.pass) || !passed(wide.metrics, true, desktop))
      return {
        status: "repair",
        feedback:
          verdict.feedback +
          " " +
          JSON.stringify({
            mobile390: after.metrics,
            originalWidth: before.metrics.width,
            desktop1280: wide.metrics,
          }),
      } as const;
    await Promise.all(
      (["before", "after"] as const).map(async (side) =>
        env.SHOTS.put(
          shotKey(r.head, side),
          Uint8Array.from(
            atob(side === "before" ? before.jpeg : after.jpeg),
            (c) => c.codePointAt(0) ?? 0,
          ),
        ),
      ),
    );
  }
  const [beforeCatalog, afterCatalog, homepage, products] = await Promise.all([
    git.read(r.base, "src/data/products.ts"),
    git.read(r.head, "src/data/products.ts"),
    git.read(r.head, "src/pages/index.astro"),
    git.read(r.head, "src/pages/produkty/[slug].astro"),
  ]);
  return {
    status: "passed",
    reason: escalationReason(verdict.impact, beforeCatalog, afterCatalog, homepage, products),
  } as const;
}
export async function authorized(r: Review, git: Pick<Git, "diff">, ask: Interpret) {
  const { grant } = r;
  if (!grant || r.stage !== "ready" || grant.expires <= Date.now() || r.head === grant.from)
    return false;
  const diff = await git.diff(grant.from, r.head);
  if (!diff) return false;
  const result = await ask({
    mode: "verify",
    authorization: grant.message,
    conditions: grant.conditions,
    diff,
  });
  return (
    z.strictObject({ fulfilled: z.boolean() }).parse(result).fulfilled && grant.expires > Date.now()
  );
}
