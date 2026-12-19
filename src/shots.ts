import type { Browser, BrowserWorker } from "@cloudflare/puppeteer";

import { launch } from "@cloudflare/puppeteer";
import { z } from "zod";

import { withBrowser } from "./browser-budget.ts";
import { deploymentOrigin } from "./deployments.ts";

const viewport = { width: 390, height: 844, isMobile: true, deviceScaleFactor: 1 };
export const desktop = { width: 1280, height: 900, isMobile: false, deviceScaleFactor: 1 };
export const geometry = z.object({
  focused: z.boolean(),
  width: z.number().positive(),
  text: z.string().max(3500),
  ogDescription: z.string().max(1000).nullable(),
  brokenImages: z.number().int().nonnegative(),
});

export function captureUrl(origin: string, route: string) {
  if (!deploymentOrigin(origin) || !/^\/[\w/-]*$/.test(route) || route.startsWith("//"))
    throw new Error("Invalid capture URL");
  return new URL(route, origin).href;
}

export function matchesCapture(expected: string, actual: string) {
  const target = new URL(expected);
  const loaded = new URL(actual);
  return (
    target.origin === loaded.origin &&
    target.pathname.replace(/\/$/, "") === loaded.pathname.replace(/\/$/, "") &&
    target.search === loaded.search
  );
}

export function shotKey(head: string, side: "before" | "after") {
  if (!/^[a-f0-9]{40}$/.test(head)) throw new Error("Invalid version");
  return "verified/" + head + "/" + side + ".jpg";
}

export async function picture(
  bucket: { get(key: string): Promise<{ body: BodyInit } | null> },
  head: string,
  side: "before" | "after",
) {
  const saved = await bucket.get(shotKey(head, side));
  return saved
    ? new Response(saved.body, {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      })
    : new Response("Brak podglądu", { status: 404 });
}

function measure(focus: string) {
  return `(async () => {
    const focus = ${JSON.stringify(focus)}
    const target = focus && Array.from(document.querySelectorAll("body *")).find(
      e => e.childElementCount === 0 && e.innerText?.toLowerCase().includes(focus.toLowerCase()) && e.getClientRects().length
    )
    if (target) target.scrollIntoView({block:"center",behavior:"instant"})
    const visible = Array.from(document.images).filter(image => {
      const rect = image.getBoundingClientRect()
      return rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight
    })
    await Promise.race([
      Promise.all([document.fonts.ready, ...visible.map(image => image.decode().catch(() => null))]),
      new Promise(resolve => setTimeout(resolve,3000))
    ])
    return {
      focused: Boolean(target),
      width: document.documentElement.scrollWidth,
      ogDescription: document.head.querySelector('meta[property="og:description"]')?.content.trim().slice(0,1000) || null,
      text: document.body.innerText.slice(0,3500),
      brokenImages: visible.filter(image => !image.naturalWidth).length
    }
  })()`;
}

export async function inspect(
  browser: Browser,
  origin: string,
  route: string,
  focus: string,
  screen = viewport,
) {
  const url = captureUrl(origin, route);
  const prefix = new URL(url).origin + "/";
  const page = await browser.newPage();
  try {
    const errors = new Set<string>();
    page.on("pageerror", () => {
      errors.add("JavaScript error");
    });
    page.on("response", (response) => {
      if (response.status() < 400 || !response.url().startsWith(prefix)) return;
      const type = response.request().resourceType();
      if (
        type === "stylesheet" ||
        (type === "script" && response.url().startsWith(prefix + "_astro/"))
      )
        errors.add(type + " HTTP " + response.status());
    });
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const href = req.url();
      const ok = req.method() === "GET" && (href.startsWith(prefix) || href.startsWith("data:"));
      void (ok ? req.continue() : req.abort()).catch(() => {
        errors.add("Request interception failed");
      });
    });
    await page.setViewport(screen);
    const response = await page.goto(url, { waitUntil: "networkidle2", timeout: 25_000 });
    const status = response?.status() ?? 0;
    const metrics = geometry.parse(await page.evaluate(measure(focus)));
    const jpeg = await page.screenshot({ type: "jpeg", quality: 85, encoding: "base64" });
    if (metrics.brokenImages > 0) errors.add("Missing visible images");
    const redirected = !matchesCapture(url, page.url());
    if (redirected) errors.add("Unexpected redirect");
    return { jpeg, metrics: { ...metrics, status, redirected, errors: [...errors] } };
  } finally {
    await page.close();
  }
}

export async function capturePair(
  binding: BrowserWorker,
  before: string,
  after: string,
  route: string,
  focus: string,
  reserve: () => boolean | Promise<boolean>,
) {
  const allowedDomains = [before, after].map(
    (origin) => new URL(captureUrl(origin, route)).hostname,
  );
  if (!(await reserve())) return null;
  return withBrowser(
    async () => launch(binding, { guardrails: { allowedDomains } }),
    async (browser) => {
      const [baseline, candidate, wide] = await Promise.all([
        inspect(browser, before, route, focus),
        inspect(browser, after, route, focus),
        inspect(browser, after, route, focus, desktop),
      ]);
      return { before: baseline, after: candidate, wide };
    },
  );
}

type PageMetrics = { width: number; text: string; status: number; errors: string[] };
export function passed(
  metrics: PageMetrics,
  agentPassed: boolean,
  screen = viewport,
  original?: PageMetrics,
) {
  const unchanged =
    original?.status === 200 &&
    original.errors.length === 0 &&
    original.text.trim().length > 0 &&
    metrics.width === original.width;
  return (
    agentPassed &&
    metrics.width <= screen.width + (unchanged ? 4 : 1) &&
    metrics.text.trim().length > 0 &&
    metrics.status === 200 &&
    metrics.errors.length === 0
  );
}
