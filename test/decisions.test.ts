import assert from "node:assert/strict";
import { test } from "node:test";

import { sessions, digest, random } from "../src/auth.ts";
import { interpretReply, incoming, replyAddress, validTicket } from "../src/decisions.ts";
import { receive } from "../src/project.ts";
import { renderReview } from "../src/review.tsx";
import { captureUrl, passed, picture } from "../src/shots.ts";
const sender = "irena@example.net",
  inbox = "poppy@example.org",
  token = random();
test("advance approval requires explicit authorization and concrete conditions", async () => {
  const text = "Zatwierdzam, ale zmień cenę na 70 zł";
  for (const permission of ["conditional", "hold", "approve"]) {
    const intent = await interpretReply("UNO", text, "", async ({ mode }) =>
      mode === "interpret"
        ? { intent: "conditional", conditions: ["Cena 70 zł"], request: "Zmień cenę" }
        : { permission },
    );
    assert.deepEqual(intent, {
      kind: "revise",
      request: "Zmień cenę\nCena 70 zł",
      authorized: permission === "conditional",
    });
  }
});
test("disagreement or unresolved conditions cannot authorize a merge", async () => {
  for (const conditions of [[], ["poczekaj"]]) {
    const intent = await interpretReply("UNO", "Poczekaj", "", async ({ mode }) =>
      mode === "interpret"
        ? { intent: "approve", conditions, request: "" }
        : { permission: "hold" },
    );
    assert.equal(intent.kind, "clarify");
  }
});
test("natural replies can authorize a PR without keywords", async () => {
  const intent = await interpretReply(
    "UNO",
    "Możesz już wrzucić na stronę.",
    "",
    async ({ mode }) =>
      mode === "interpret"
        ? { intent: "approve", conditions: [], request: "" }
        : { permission: "approve" },
  );
  assert.deepEqual(intent, { kind: "decide", choice: "approve" });
});
test("only the exact authenticated reply address identifies a ticket", async () => {
  const to = replyAddress(inbox, token);
  assert.equal(incoming("other+" + token + "@example.org", inbox), undefined);
  assert.equal(incoming(to + ".attacker", inbox), undefined);
  const msg = [
    "From: " + sender,
    "Authentication-Results: mx.cloudflare.net; dkim=pass; dmarc=pass",
    "Message-ID: <xyz@example.net>",
    "",
    "Zatwierdzam",
  ].join("\r\n");
  const job = await receive(msg, sender, to, inbox, [sender]);
  assert.equal(job?.token, token);
  assert.equal(job.text, "Zatwierdzam");
  assert.equal((await receive(msg, sender, inbox, inbox, [sender]))?.token, undefined);
  assert.equal(
    await receive(msg.replace("dkim=pass", "dkim=fail"), sender, to, inbox, [sender]),
    null,
  );
});
test("email approvals expire and are bound to sender and version", () => {
  const ticket = { id: "a", sender, head: "v1", expires: 123 };
  assert.ok(validTicket(ticket, sender, "v1", 122));
  assert.ok(!validTicket(ticket, sender, "v2", 122));
  assert.ok(!validTicket(ticket, "other@example.net", "v1", 122));
  assert.ok(!validTicket(ticket, sender, "v1", 123));
});
test("Markdown stays inert beside the real decision controls", async () => {
  const page = await (
    await renderReview({
      id: "abc",
      summary: "test",
      subject: "Nowy produkt",
      report:
        "## Zmiany\n- **UNO**\n\n<form><script>alert(1)</script></form>\n\n[Kliknij](https://bad.example)",
      replyTo: replyAddress(inbox, token),
      head: "b".repeat(40),
      ready: true,
      preview: "https://demo.vercel.app",
    })
  ).text();
  assert.ok(
    page.includes(
      'href="mailto:' + replyAddress(inbox, token) + '?subject=Re%3A%20Nowy%20produkt"',
    ),
  );
  assert.match(page, /<h2>Zmiany<\/h2>/);
  assert.match(page, /<strong>UNO<\/strong>/);
  assert.doesNotMatch(
    page.replace('<script defer src="/gallery.js"></script>', ""),
    /<script|href="https:\/\/bad|<form>/,
  );
  const query = "?id=abc&amp;v=" + "b".repeat(40);
  for (const part of ["before" + query, "after" + query, 'value="approve"', 'value="reject"'])
    assert.ok(page.includes(part));
});
test("review images come only from the verified artifact store", async () => {
  const bytes = new Uint8Array([255, 216, 255]);
  const mock = { get: async () => ({ body: bytes }) };
  assert.throws(() => captureUrl("https://test.vercel.app", "//evil.example"));
  assert.throws(() => captureUrl("https://evil.example", "/"));
  const image = await picture(mock, "f".repeat(40), "after");
  assert.match(image.headers.get("Cache-Control") ?? "", /private/);
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), bytes);
});
test("visual signoff requires a working mobile page", () => {
  const metrics = { width: 390, text: "UNO", status: 200, errors: [] };
  assert.ok(passed(metrics, true));
  assert.ok(!passed(metrics, false));
  for (const change of [{ width: 800 }, { text: "" }, { status: 500 }, { errors: ["exception"] }])
    assert.ok(!passed({ ...metrics, ...change }, true));
});
test("a small existing mobile overflow cannot trigger a repair by itself", () => {
  const original = { width: 393, text: "UNO", status: 200, errors: [] };
  const page = { ...original, text: "UNO · Udostępnij" };
  assert.ok(passed(page, true, undefined, original));
  assert.ok(!passed(page, false, undefined, original));
  assert.ok(!passed(page, true, undefined, { ...original, width: 390 }));
  assert.ok(!passed(page, true, undefined, { ...original, status: 404 }));
  assert.ok(!passed({ ...page, width: 394 }, true, undefined, original));
  assert.ok(!passed({ ...page, errors: ["broken"] }, true, undefined, original));
  const wide = { ...page, width: 480 };
  assert.ok(!passed(wide, true, undefined, wide));
});
const req = (token: string) =>
  new Request("https://example.org", { headers: { cookie: "__Host-adiunkt=" + token } });
test("multiple sessions, revocation and expiry are checked on each request", async () => {
  const storage = new Map<
    string,
    { key: string; expires: number } | { invite: string; email: string }
  >();
  const slots = { a: { email: sender, expires: 1 }, b: { email: sender, expires: 1 } };
  const lookup = { get: async (key: string) => storage.get(key) };
  const user = sessions(lookup, slots, [sender]);
  const devices = { a: random(), b: random() };
  for (const [key, device] of Object.entries(devices)) {
    storage.set(key, { invite: key, email: sender });
    storage.set("session:" + (await digest(device)), { key, expires: Date.now() + 60_000 });
    assert.equal(await user(req(device)), sender);
  }
  const rotated = sessions(lookup, { b: slots.b }, [sender]);
  assert.equal(await rotated(req(devices.a)), null);
  assert.equal(await rotated(req(devices.b)), sender);
  storage.set("session:" + (await digest(devices.b)), { key: "b", expires: 1 });
  assert.equal(await rotated(req(devices.b)), null);
});
test("review header identifies the configured agent and escapes its name", async () => {
  const state = { signedIn: true } as const;
  assert.match(
    await (await renderReview(state)).text(),
    /<header><a href="\/tasks\/adiunkt">adiunkt<\/a><form/,
  );
  assert.match(
    await (await renderReview(state, "Adiunkt & Co", "agency")).text(),
    /<header><a href="\/tasks\/agency">Adiunkt &amp; Co<\/a><form/,
  );
});

test("the report is visible once, with only the headings its author supplied", async () => {
  const state = {
    subject: "Ulotki zapachów",
    replyTo: "poppy@example.org",
    head: "a".repeat(40),
    preview: "https://demo.vercel.app",
    ready: true,
  };
  const page = async (report: string) => (await renderReview({ ...state, report })).text();
  const plain = await page("W katalogu są obie ulotki.");
  assert.match(plain, /<article><p>W katalogu są obie ulotki\.<\/p><\/article>/);
  assert.doesNotMatch(plain, /Szczegóły|data-report|<details|<h2>/);
  assert.match(await page("## Szczegóły\n\nObie ulotki"), /<article><h2>Szczegóły<\/h2>/);
  assert.doesNotMatch(await page("   "), /<article>/);
});
