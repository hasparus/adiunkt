import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readSync, fstatSync } from "node:fs";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { json } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Browser } from "playwright-core";

import { launch, run } from "./protocol.ts";

const { keepAlive, reuse, route, files, selector, width, height, settings, steps, video } =
  run.parse(await json(process.stdin));
const origin = "http://127.0.0.1:" + settings.port;
const {
  setup,
  command: [program, ...args],
} = launch(settings, await readFile("package.json", "utf8"), existsSync("bun.lock"));
assert.equal(new URL(route, origin).origin, origin);

function launchServer(log: number) {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(settings.env))
    env[key] =
      value === "$TEMP"
        ? "/tmp/" + randomUUID()
        : value === "$ORIGIN"
          ? origin
          : value === "$RANDOM"
            ? randomUUID()
            : value;
  const environment = {
    PATH: process.env.PATH,
    HOME: "/tmp",
    PORT: String(settings.port),
    HOST: "127.0.0.1",
    CI: "1",
    EXPO_OFFLINE: "1",
    ...env,
  };
  if (setup) {
    const [tool, ...params] = setup;
    execFileSync(tool, params, {
      env: environment,
      timeout: 30_000,
      stdio: ["ignore", "ignore", "inherit"],
    });
  }
  const server = spawn(program, args, {
    detached: true,
    stdio: ["ignore", log, log],
    env: environment,
  });
  server.unref();
  return server;
}

async function inspect(browser: Browser) {
  if (
    !reuse &&
    (await fetch(origin, { signal: AbortSignal.timeout(1000) }).then(
      () => true,
      () => false,
    ))
  )
    throw new Error("Dev port already in use");
  const path = "/tmp/preview-" + randomUUID();
  const log = reuse ? null : openSync(path, "wx+", 0o600);
  if (log !== null) await unlink(path);
  const server = log === null ? null : launchServer(log);
  const page = await browser.newPage({
    viewport: { width, height },
    locale: "pl-PL",
    ...(video && { recordVideo: { dir: "/tmp", size: { width, height } } }),
  });
  page.setDefaultTimeout(5000);
  try {
    let ready = false;
    for (let i = 0; i < (reuse ? 2 : 80); i++) {
      if (server && server.exitCode !== null) break;
      try {
        const response = await fetch(origin + route, { signal: AbortSignal.timeout(35_000) });
        await response.body?.cancel();
        ready = true;
        break;
      } catch {
        await delay(250);
      }
    }
    if (!ready && server && server.exitCode !== null)
      throw new Error("Application exited before startup: " + server.exitCode);
    assert.ok(ready, "Dev server unavailable");
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.name));
    const response = await page.goto(origin + route, { waitUntil: "networkidle", timeout: 40_000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    for (const step of steps) {
      const target = page.locator(step.selector).first();
      if (step.action === "click") await target.click();
      if (step.action === "press") await target.press(step.value);
      if (step.action === "fill") await target.fill(step.value);
      if (step.action === "hover") await target.hover();
      if (step.action === "scroll") await target.scrollIntoViewIfNeeded();
    }
    await delay(video ? 900 : 200);
    const elements = await page.evaluate((query) => {
      const matches = [...document.querySelectorAll(query)].slice(0, 12);
      if (query !== "body") matches[0]?.scrollIntoView({ block: "center", behavior: "instant" });
      return matches.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const { fontSize, lineHeight, padding, margin, gap, display, alignItems } =
          getComputedStyle(el);
        return {
          tag: el.tagName,
          x,
          y,
          width,
          height,
          fontSize,
          lineHeight,
          padding,
          margin,
          gap,
          display,
          alignItems,
        };
      });
    }, selector || "body");
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      blank: !document.body.textContent.trim(),
      broken: [...document.images].filter((image) => image.complete && !image.naturalWidth).length,
      viteError: Boolean(document.querySelector("vite-error-overlay")),
    }));
    const jpeg = await page.screenshot({ type: "jpeg", quality: 80, animations: "disabled" });
    const recording = page.video();
    const { pathname } = new URL(page.url());
    await page.close();
    const clip = recording
      ? (await readFile(await recording.path())).toString("base64")
      : undefined;
    return {
      elements,
      clip,
      pathname,
      jpeg: jpeg.toString("base64"),
      status: response?.status(),
      errors: errors.length,
      ...metrics,
    };
  } catch (error) {
    if (log !== null) {
      const tail = Buffer.alloc(2048);
      const size = readSync(
        log,
        tail,
        0,
        tail.length,
        Math.max(0, fstatSync(log).size - tail.length),
      );
      process.stderr.write(tail.subarray(0, size));
    }
    throw error;
  } finally {
    if (log !== null) closeSync(log);
    if (!keepAlive && server?.pid && server.exitCode === null) process.kill(-server.pid, "SIGKILL");
    if (!page.isClosed()) await page.close();
  }
}

const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
try {
  for (const [path, content] of Object.entries(files)) {
    assert.ok(!path.startsWith("/") && !path.split("/").includes(".."));
    await mkdir(dirname(path), { recursive: true });
    await (content === null ? unlink(path) : writeFile(path, content));
  }
  process.stdout.write(JSON.stringify(await inspect(browser)));
} catch (error) {
  if (
    error instanceof Error &&
    (error.message.startsWith("Application exited") ||
      error.message.startsWith("locator.") ||
      error.message.startsWith("Command failed:"))
  ) {
    process.stderr.write(error.message + "\n");
    process.exitCode = 2;
  } else throw error;
} finally {
  await browser.close();
}
