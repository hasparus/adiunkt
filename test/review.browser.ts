import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import { chromium, devices } from "playwright-core";
import { z } from "zod";

import { boardPage } from "../src/board-page.tsx";
import { usage } from "../src/meter.ts";
import { debuggerPage } from "../src/replay/dashboard.tsx";
import { renderReview } from "../src/review.tsx";
import { settings } from "../src/settings.ts";
import { database } from "./journal.ts";

const gallery = await readFile("dist/gallery/gallery.js");
const image = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  ),
  (char) => char.codePointAt(0) ?? 0,
);
const executablePath = process.env.CHROME_PATH;

for (const device of ["Desktop Chrome", "iPhone 13"] as const) {
  test("review in Chromium with the " + device + " profile", async (t) => {
    const browser = await chromium.launch(
      executablePath ? { executablePath } : { channel: "chrome" },
    );
    t.after(async () => browser.close());
    const page = await browser.newPage(devices[device]);
    const errors: string[] = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
    });
    page.setDefaultTimeout(10_000);
    const review = await renderReview({
      id: "demo",
      head: "a".repeat(40),
      subject: "Ulotki zapachów",
      report: "Obie ulotki są w katalogu.",
      preview: "https://demo.vercel.app",
      replyTo: "poppy@example.org",
      ready: true,
    });
    let html = await review.text();
    const server = createServer((request, response) => {
      switch (request.url?.split("?")[0] ?? "") {
        case "/":
          response.writeHead(200, Object.fromEntries(review.headers)).end(html);
          break;
        case "/gallery.js":
          response.writeHead(200, { "Content-Type": "text/javascript" }).end(gallery);
          break;
        case "/media":
        case "/before":
        case "/after":
          if (request.url?.startsWith("/media")) {
            response
              .writeHead(200, { "Content-Type": "image/svg+xml" })
              .end(
                '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><rect width="100%" height="100%" fill="white"/></svg>',
              );
          } else response.writeHead(200, { "Content-Type": "image/png" }).end(image);
          break;
        default:
          response.writeHead(404).end();
      }
    });
    t.after(() => {
      server.close();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = z.object({ port: z.int().positive() }).parse(server.address());
    const url = "http://127.0.0.1:" + address.port;
    const actions = page.locator("footer .action");
    const trigger = page.locator("footer > button");
    const dialog = page.getByRole("dialog", { name: "Odrzucić propozycję?" });
    const cancel = dialog.getByRole("button", { name: "Anuluj" });
    const waitForMotion = async () =>
      page.evaluate(
        'Promise.allSettled(document.querySelector("footer").getAnimations({subtree:true}).map(a => a.finished))',
      );
    const waitForClose = async () => {
      await page.locator("#discard").waitFor({ state: "hidden" });
      await waitForMotion();
    };
    await page.route("**/gallery.js", async (route) => route.abort(), { times: 1 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(url);
    assert.equal(await actions.count(), 4);
    assert.equal(await actions.first().isVisible(), false);
    await page.getByRole("button", { name: "Opublikuj" }).waitFor();
    assert.equal(await page.locator("[data-liquid-glass]").count(), 0);
    await trigger.click();
    await cancel.click();
    await waitForClose();
    const background = async () => page.evaluate("getComputedStyle(document.body).backgroundColor");
    const ink = async () =>
      page.evaluate("getComputedStyle(document.querySelector('footer .action')).color");
    const darkPage = await background();
    const darkInk = await ink();
    await page.reload();
    await page.locator('[data-glass-strategy="webgl"]').nth(3).waitFor();
    const waitForTint = async (color: string) =>
      actions
        .first()
        .locator('[data-liquid-glass] [style*="' + color + '"]')
        .waitFor();
    await waitForTint("rgba(42, 46, 44, 0.7)");
    await page.emulateMedia({ colorScheme: "light" });
    await waitForTint("rgba(255, 255, 255, 0.49)");
    assert.notEqual(await background(), darkPage);
    assert.notEqual(await ink(), darkInk);
    await page.emulateMedia({ colorScheme: "dark" });
    await waitForTint("rgba(42, 46, 44, 0.7)");
    assert.equal(await background(), darkPage);
    assert.equal(await ink(), darkInk);
    assert.equal(await page.locator("article").textContent(), "Obie ulotki są w katalogu.");
    await page.getByRole("button", { name: "Powiększ: Po" }).click();
    await page.getByRole("button", { name: "Zamknij" }).click();
    await page.locator("figure button:focus").waitFor();
    await trigger.focus();
    assert.equal(await page.locator(":focus").getAttribute("aria-label"), "Odrzuć");
    await page.keyboard.press("Enter");
    await cancel.waitFor();
    await waitForMotion();
    assert.equal(await page.locator(":focus").textContent(), "Anuluj");
    await page.keyboard.press("Escape");
    await waitForClose();
    assert.equal(await page.locator(":focus").getAttribute("aria-label"), "Odrzuć");
    const photo = await page.locator("figure button").first().boundingBox();
    assert.ok(photo);
    await trigger.click();
    await cancel.waitFor();
    const x = photo.x + photo.width / 2;
    const y = photo.y + photo.height / 2;
    await (devices[device].hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await waitForClose();
    assert.equal(await page.locator(".elb-content").count(), 0);
    assert.ok(await page.getByRole("button", { name: "Opublikuj" }).isEnabled());
    const centers = async () =>
      Promise.all(
        (await actions.all()).map(async (action) => {
          const box = await action.boundingBox();
          assert.ok(box);
          assert.equal(box.width, box.height);
          return { x: box.x + box.width / 2, y: box.y + box.height / 2, size: box.width };
        }),
      );
    const boxes = await centers();
    assert.deepEqual(
      boxes.map((box) => box.size),
      [55, 55, 55, 63],
    );
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= (a.size + b.size) / 2 + 12);
      }
    }
    if (!devices[device].hasTouch) {
      await trigger.hover();
      await waitForMotion();
      const scale = async () =>
        page.evaluate('Number(getComputedStyle(document.querySelector("footer > button")).scale)');
      assert.equal(await scale(), 1.018);
      await page.mouse.down();
      await waitForMotion();
      assert.equal(await scale(), 0.965);
      await page.mouse.move(1, 1);
      await page.mouse.up();
      await waitForMotion();
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await trigger.click();
    const submission = page.waitForRequest((request) => request.method() === "POST");
    await dialog.getByRole("button", { name: "Odrzuć" }).click();
    const form = new URLSearchParams((await submission).postData() ?? "");
    assert.equal(form.get("choice"), "reject");
    assert.equal(form.get("head"), "a".repeat(40));
    for (const media of [[], [{ id: "1.jpg", label: "Widok" }]]) {
      html = await (
        await renderReview({
          id: "demo",
          head: "b".repeat(40),
          subject: "Wynik",
          preview: null,
          media,
          replyTo: "poppy@example.org",
          ready: true,
        })
      ).text();
      await page.goto(url);
      await page.getByRole("button", { name: "Opublikuj" }).waitFor();
      assert.equal(await actions.count(), 3);
      assert.equal(await page.locator("footer a[target]").count(), 0);
      const [reject, reply, approve] = await centers();
      assert.ok(reject && reply && approve);
      assert.equal(approve.x - reject.x, approve.y - reply.y);
      assert.equal(approve.y - reject.y, approve.x - reply.x);
      assert.ok(reject.x < reply.x && reply.x < approve.x);
      assert.ok(Math.hypot(reject.x - reply.x, reject.y - reply.y) >= 88);
      if (media.length > 0) {
        await page.emulateMedia({ reducedMotion: "no-preference" });
        const thumbnail = page.locator("figure img");
        const bounds = await thumbnail.boundingBox();
        const label = await page.locator("figcaption").boundingBox();
        assert.ok(bounds && label && label.y >= bounds.y + bounds.height);
        await page.getByRole("button", { name: "Powiększ: Widok" }).click();
        await page.locator(".elb-media img").waitFor();
        await page.evaluate("Promise.allSettled(document.getAnimations().map(a => a.finished))");
        const photo = await page.locator(".elb-media img").boundingBox();
        const caption = await page.locator(".elb-caption").boundingBox();
        const viewport = page.viewportSize();
        assert.ok(photo && caption && viewport);
        assert.ok(photo.x >= 0 && photo.x + photo.width <= viewport.width);
        assert.ok(photo.y >= 0 && photo.y + photo.height <= caption.y);
        assert.ok(Math.abs(photo.width / photo.height - 1.6) < 0.01);
        assert.equal(await page.locator(".elb-caption").textContent(), "Widok");
        assert.equal(await page.locator(".elb-nav").count(), 0);
        await page.getByRole("button", { name: "Zamknij" }).click();
        await page.locator("figure button:focus").waitFor();
        assert.deepEqual(await thumbnail.boundingBox(), bounds);
      }
      await trigger.click();
      await cancel.click();
      await waitForClose();
    }
    html = html.replace(
      "</style>",
      `
      .proposal{background:linear-gradient(white calc(100svh - 159px),black 0)}
      .proposal>*{visibility:hidden}
    </style>`,
    );
    await page.reload();
    await page.locator('footer.ready [data-glass-strategy="webgl"]').first().waitFor();
    await waitForMotion();
    const lens = await page
      .locator("footer>a")
      .screenshot({ scale: "css", animations: "disabled" });
    const contrast = await page.evaluate<number>(`(async () => {
      const image = new Image();
      image.src = "data:image/png;base64,${lens.toString("base64")}";
      await image.decode();
      const context = document.createElement("canvas").getContext("2d");
      context.drawImage(image, 0, 0);
      const brightness = x => context.getImageData(x, 13, 1, 1).data[1];
      return brightness(27) - brightness(9);
    })()`);
    assert.ok(contrast > 20, "The lens should bend a horizontal edge at the rim: " + contrast);
    assert.deepEqual(errors, []);
  });
}

test("the board moves cards by drag and keyboard and restores a refused move", async (t) => {
  const browser = await chromium.launch(
    executablePath ? { executablePath } : { channel: "chrome" },
  );
  t.after(async () => browser.close());
  const page = await browser.newPage(devices["Desktop Chrome"]);
  const id = "a".repeat(64);
  const view = await boardPage(
    "poppy",
    [
      {
        id,
        subject: "Ulotki",
        stage: "working",
        created: 1,
        updated: 1,
        attempts: 1,
        usage: usage(),
        elapsed: 30,
      },
    ],
    "example/site",
  );
  const html = await view.text();
  const moves: string[] = [];
  await page.route("https://example.org/**", async (route) => {
    const req = route.request();
    if (req.url().endsWith("/gallery.js"))
      return route.fulfill({ contentType: "text/javascript", body: gallery });
    if (req.method() === "POST") {
      moves.push(req.postData() ?? "");
      return route.fulfill({ status: moves.length === 3 ? 403 : 204 });
    }
    return route.fulfill({ headers: Object.fromEntries(view.headers), body: html });
  });
  await page.goto("https://example.org/tasks/poppy");
  await page.locator(".handle").dragTo(page.locator(".lane").first(), { steps: 10 });
  await page.getByText(/Zapisano układ/).waitFor();
  await page.locator("select").selectOption("2");
  await page.locator("select:enabled").waitFor();
  await page.locator("select").selectOption("3");
  await page.getByText(/Nie udało się zapisać/).waitFor();
  assert.equal(
    await page.locator(".lane").nth(2).locator("article").getAttribute("data-state"),
    "working",
  );
  assert.deepEqual(moves, ["0," + id, "2," + id, "3," + id]);
  const phone = await browser.newPage(devices["iPhone 13"]);
  await phone.route("https://example.org/**", async (route) => {
    if (route.request().method() === "POST") {
      moves.push(route.request().postData() ?? "");
      return route.fulfill({ status: 204 });
    }
    if (route.request().url().endsWith("/gallery.js"))
      return route.fulfill({ contentType: "text/javascript", body: gallery });
    return route.fulfill({ headers: Object.fromEntries(view.headers), body: html });
  });
  await phone.goto("https://example.org/tasks/poppy");
  await phone.locator(".handle").waitFor();
  await phone.evaluate('document.body.style.minHeight = "200vh"');
  const session = await phone.context().newCDPSession(phone);
  async function swipe(selector: string, target: number) {
    const box = await phone.locator(selector).boundingBox();
    assert.ok(box);
    const x = box.x + box.width / 2;
    const start = box.y + box.height / 2;
    for (let i = 0; i <= 12; i++) {
      await session.send("Input.dispatchTouchEvent", {
        type: i === 0 ? "touchStart" : "touchMove",
        touchPoints: [{ x, y: start + ((target - start) * i) / 12 }],
      });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  const lane = await phone.locator(".lane").nth(2).boundingBox();
  assert.ok(lane);
  await swipe(".handle", lane.y + lane.height / 2);
  await phone.locator(".lane").nth(2).locator(".handle").waitFor({ timeout: 3000 });
  assert.equal(await phone.evaluate("scrollY"), 0);
  await swipe("article:not(.overlay) h3", 120);
  assert.ok(
    await phone.evaluate(`scrollY > 0 || new Promise(resolve => {
    addEventListener("scroll", () => resolve(scrollY > 0), {once:true});
    setTimeout(() => resolve(false), 3000);
  })`),
  );
  assert.deepEqual(moves.slice(3), ["2," + id]);
});

test("the private link exchanges its fragment before loading the board", async (t) => {
  const browser = await chromium.launch(
    executablePath ? { executablePath } : { channel: "chrome" },
  );
  t.after(async () => browser.close());
  const page = await browser.newPage(devices["iPhone 13"]);
  await page.clock.install();
  const token = "a".repeat(48);
  const origin = "https://example.org/tasks/poppy";
  let exchanged = false;
  await page.route("https://example.org/**", async (route) => {
    const req = route.request();
    if (req.url().endsWith("/gallery.js"))
      return route.fulfill({ contentType: "text/javascript", body: gallery });
    if (req.method() === "POST") {
      exchanged = req.postData() === token && req.url() === origin;
      return route.fulfill({ status: exchanged ? 204 : 403 });
    }
    const view = await boardPage("poppy", exchanged ? [] : null, "example/site");
    return route.fulfill({ body: await view.text(), headers: Object.fromEntries(view.headers) });
  });
  await page.goto(origin + "#" + token);
  await page.locator("[data-slot=kanban-board]").waitFor({ timeout: 8000 });
  assert.equal(page.url(), origin);
  assert.equal(exchanged, true);
  assert.equal(await page.locator("#identity").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Odśwież" }).count(), 0);
  const refresh = page.waitForRequest(origin, { timeout: 5000 });
  await page.clock.fastForward(30_100);
  await refresh;
});

test("the agent picker appears only for multiple inboxes and opens the selected board", async (t) => {
  const browser = await chromium.launch(
    executablePath ? { executablePath } : { channel: "chrome" },
  );
  t.after(async () => browser.close());
  const page = await browser.newPage(devices["iPhone 13"]);
  const names = ["ivy", "orchid", "rose", "iris", "poppy"];
  await page.route("https://example.org/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/gallery.js")
      return route.fulfill({ contentType: "text/javascript", body: gallery });
    const current = url.pathname.slice(7);
    const response = await boardPage(
      current,
      [],
      "example/site",
      "🌺",
      true,
      null,
      true,
      current === "single" ? ["single"] : names,
    );
    return route.fulfill({
      headers: Object.fromEntries(response.headers),
      body: await response.text(),
    });
  });
  await page.goto("https://example.org/tasks/single");
  const picker = page.getByRole("combobox", { name: "Agent" });
  assert.equal(await picker.count(), 0);
  assert.match(await page.locator("header").innerText(), /single/);
  await page.goto("https://example.org/tasks/ivy");
  assert.equal(await picker.locator("option").count(), 5);
  await picker.selectOption("rose");
  await page.waitForURL("https://example.org/tasks/rose", { timeout: 3000 });
  assert.equal(await picker.inputValue(), "rose");
  assert.ok(await page.evaluate("document.documentElement.scrollWidth<=innerWidth"));
});

test("the rendered decision forms work without JavaScript", async (t) => {
  const browser = await chromium.launch(
    executablePath ? { executablePath } : { channel: "chrome" },
  );
  t.after(async () => browser.close());
  const page = await browser.newPage({ javaScriptEnabled: false });
  const head = "a".repeat(40);
  const review = await renderReview({
    head,
    subject: "Test",
    replyTo: "example@example.org",
    ready: true,
    media: [],
    preview: null,
  });
  const html = await review.text();
  await page.route("https://example.org/**", async (route) =>
    route.fulfill({ contentType: "text/html", body: html }),
  );
  for (const choice of ["approve", "reject"]) {
    await page.goto("https://example.org/");
    if (choice === "reject") await page.locator("footer>button").click();
    const sent = page.waitForRequest((req) => req.method() === "POST");
    await page.locator('button[value="' + choice + '"]').click();
    assert.equal((await sent).postData(), "head=" + head + "&choice=" + choice);
  }
});

test("the debugger submits the selected message with a same-origin POST", async (t) => {
  const browser = await chromium.launch(
    executablePath ? { executablePath } : { channel: "chrome" },
  );
  t.after(async () => browser.close());
  const page = await browser.newPage(devices["iPhone 13"]);
  const url = new URL("https://example.org/traces/agent");
  const task = "b".repeat(64);
  const card = {
    id: task,
    subject: "Sharing",
    created: 1,
    updated: 1,
    stage: "failed" as const,
    elapsed: 100,
    usage: usage(),
    attempts: 1,
  };
  using db = database();
  const { history } = db;
  history.record(task, {
    kind: "received",
    message: task,
    subject: card.subject,
    text: "Add share button.",
  });
  history.record(task, {
    kind: "turn",
    input: JSON.stringify({ mode: "task", base: "a".repeat(40) }),
    answer: null,
    model: "test",
    images: 0,
    ms: 0,
    system: "",
    usage: usage(),
  });
  const response = await debuggerPage(url, "agent", ["agent"], [card], history, {
    enabled: true,
    local: true,
    list: () => [],
    history,
  });
  const body = await response.text();
  await page.route(url.href, async (route) => {
    if (route.request().method() === "POST") await route.fulfill({ status: 204 });
    else await route.fulfill({ headers: Object.fromEntries(response.headers), body });
  });
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: url.origin });
  await page.goto(url.href);
  await page.getByLabel("Feedback").fill("Recover without asking me to retry.");
  await page.getByRole("button", { name: "Copy debugging prompt" }).click();
  await page.getByText("Copied", { exact: true }).waitFor({ timeout: 3000 });
  const prompt = z.string().parse(await page.evaluate("navigator.clipboard.readText()"));
  assert.ok(prompt.includes(task));
  assert.match(prompt, /"message":1/);
  assert.match(prompt, /Recover without asking me/);
  assert.doesNotMatch(prompt, /Add share button|Sharing|Bearer/);
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.method() === "POST"),
    page.getByRole("button", { name: "Run live" }).click(),
  ]);
  assert.equal(request.headers().origin, url.origin);
  const form = new URLSearchParams(request.postData() ?? "");
  assert.equal(form.get("task"), task);
  assert.equal(form.get("from"), "email");
  assert.equal(form.get("message"), "1");
  assert.ok(z.uuid().safeParse(form.get("nonce")).success);
});

test("saving inbox settings preserves the origin and separate sender addresses", async (t) => {
  const browser = await chromium.launch(
    executablePath ? { executablePath } : { channel: "chrome" },
  );
  t.after(async () => browser.close());
  const page = await browser.newPage({ javaScriptEnabled: false });
  const url = new URL("https://example.org/admin?edit=agent");
  const inbox = {
    name: "agent",
    repository: "owner/repo",
    senders: ["first@example.org"],
    policy: "review" as const,
    instructions: "",
    active: true,
    sandbox: false,
    revision: 1,
    legacy: false,
    installation: 42,
  };
  const response = await settings(
    new Request(url),
    { ORIGIN: url.origin, ADMIN_EMAIL: "admin@example.org", GITHUB: { save: async () => inbox } },
    [inbox],
    async () => "",
    true,
  );
  const body = await response.text();
  await page.route(url.href, async (route) => {
    if (route.request().method() === "POST") await route.fulfill({ status: 204 });
    else await route.fulfill({ headers: Object.fromEntries(response.headers), body });
  });
  await page.goto(url.href);
  await page.getByLabel("Dozwolone adresy e-mail").fill("first@example.org\nsecond@example.org");
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.method() === "POST"),
    page.getByRole("button", { name: "Zapisz" }).click(),
  ]);
  assert.equal(request.headers().origin, url.origin);
  const fields = new URLSearchParams(request.postData() ?? "");
  assert.equal(fields.get("policy"), "review");
  assert.equal(fields.get("senders"), "first@example.org\r\nsecond@example.org");
});
