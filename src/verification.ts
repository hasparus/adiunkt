import type { BrowserWorker } from "@cloudflare/puppeteer";

import { z } from "zod";

import type { Interpret } from "./decisions.ts";
import type { github } from "./github.ts";
import type { Stop } from "./inspection.ts";
import type { Media } from "./media.ts";

import { escalationReason, impact, impactReason } from "./admin.ts";
import { activeGrant, type Grant, type Stage } from "./review-policy.ts";
import { capturePair, desktop, passed, shotKey } from "./shots.ts";

export type Review = {
  previewStop?: Stop;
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
  blocker?: string;
  issue?: "verification" | "checks" | "administrator" | "preview" | "timeout";
  questions?: string;
  stage: Stage;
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
  reason: "nie przeszły testy lub wdrożenie podglądu.",
  feedback: "CI or preview deployment failed. Inspect the edited files for build and type errors.",
} as const;
function pageFailure(
  page: { width: number; status: number; text: string; errors: string[]; brokenImages: number },
  width: number,
) {
  if (page.status !== 200) return "podgląd zwrócił kod " + page.status + ".";
  if (page.brokenImages) return "na podglądzie nie wczytują się wszystkie zdjęcia.";
  if (page.errors.length > 0) return "przeglądarka zgłosiła błędy podczas otwierania strony.";
  if (!page.text.trim()) return "w podglądzie nie ma widocznej treści.";
  return "strona jest o " + (page.width - width) + " px za szeroka dla ekranu " + width + " px.";
}
export const assessment = z.strictObject({
  pass: z.boolean(),
  impact,
  feedback: z.string().max(2500),
  missingPreview: z.boolean().optional(),
});

export async function inspectReview(
  r: Review,
  git: Git,
  env: { BROWSER: BrowserWorker; SHOTS: R2Bucket },
  reserve: () => boolean | Promise<boolean>,
  audit: Audit,
  evidence?: (media: Media) => Promise<string[]>,
  prOnly = false,
) {
  const checks = await git.review(r.id, r.number, r.head);
  if (checks.failed)
    return {
      ...failedChecks,
      reason: checks.failure,
      feedback: [checks.failure, failedChecks.feedback, checks.details].join("\n"),
    };
  if (!checks.ready && !(prOnly && checks.noChecks)) return { status: "pending" } as const;

  const origin = !r.media && checks.preview ? await git.deploymentUrl(r.base, "production") : null;
  if (r.media || !origin || !checks.preview) {
    return inspectEvidence(r, git, audit, evidence, prOnly, checks.noChecks);
  }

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
  const verdict = assessment.parse(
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
  if (
    after.metrics.brokenImages > 0 ||
    wide.metrics.brokenImages > 0 ||
    !passed(after.metrics, verdict.pass, undefined, before.metrics) ||
    !passed(wide.metrics, true, desktop)
  )
    return {
      status: "repair",
      preview: true,
      reason:
        after.metrics.brokenImages > 0 || !passed(after.metrics, true, undefined, before.metrics)
          ? pageFailure(after.metrics, 390)
          : wide.metrics.brokenImages > 0 || !passed(wide.metrics, true, desktop)
            ? pageFailure(wide.metrics, 1280)
            : verdict.feedback,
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

  return passedReview(r, git, verdict, prOnly, checks.noChecks);
}

export async function inspectEvidence(
  r: Review,
  git: Pick<Git, "read" | "diff">,
  audit: Audit,
  evidence: ((media: Media) => Promise<string[]>) | undefined,
  prOnly: boolean,
  noChecks: boolean,
) {
  r.media ??= { scope: r.id, items: [] };
  const diff = await git.diff(r.base, r.head);
  const images = (await evidence?.(r.media)) ?? [];
  const verdict = assessment.parse(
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
  if (!verdict.pass)
    return {
      status: "repair",
      feedback: verdict.feedback,
      ...(verdict.missingPreview && { preview: true as const }),
    } as const;

  return passedReview(r, git, verdict, prOnly, noChecks);
}

async function passedReview(
  r: Review,
  git: Pick<Git, "read">,
  verdict: z.infer<typeof assessment>,
  prOnly: boolean,
  noChecks: boolean,
) {
  if (prOnly) return { status: "passed", reason: undefined, noChecks } as const;
  const beforeCatalog = await git.read(r.base, "src/data/products.ts");
  if (!beforeCatalog)
    return {
      status: "passed",
      reason: verdict.impact === "routine" ? undefined : impactReason(verdict.impact),
    } as const;
  const [afterCatalog, homepage, products] = await Promise.all([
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
  if (!grant || r.stage !== "ready" || !activeGrant(grant, r.head, Date.now())) return false;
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
