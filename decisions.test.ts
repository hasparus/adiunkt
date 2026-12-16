import { test } from "node:test";
import assert from "node:assert/strict";
import { decision, incoming, replyAddress, validTicket } from "./decisions.ts";
import { receive } from "./poppy.ts";
import { renderReview } from "./review.ts";
import { picture } from "./shots.ts";
import { auth, digest, random } from "./auth.ts";
const sender = "irena@example.net",
  inbox = "poppy@example.org",
  token = random();
test("only explicit decisions count, never a quote, qualification, or model output", () => {
  for (const phrase of [
    "Zatwierdzam",
    "zatwierdzam!",
    "Approve",
    "Opublikuj.",
    "Zatwierdzam\n\n> Raport",
    "Approved\n\nOn Monday Poppy wrote:\n> x",
  ])
    assert.equal(decision(phrase), "approve");
  assert.equal(decision("Odrzucam"), "reject");
  for (const phrase of [
    null,
    "",
    "> Zatwierdzam",
    "Zatwierdzam?",
    "Nie zatwierdzam",
    "Zatwierdzam\npo zmianach",
    "Approved but wait",
    "Tak",
    "OK",
    "Odrzucam lub zatwierdzam",
  ])
    assert.equal(decision(phrase), undefined);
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
  assert.equal(decision(job?.text ?? null), "approve");
  assert.equal(
    (await receive(msg, sender, inbox, inbox, [sender]))?.token,
    undefined,
  );
  assert.equal(
    await receive(msg.replace("dkim=pass", "dkim=fail"), sender, to, inbox, [
      sender,
    ]),
    undefined,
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
      number: 1,
      head: "b".repeat(40),
      ready: true,
      preview: "https://demo.vercel.app",
    })
  ).text();
  assert.match(page, /<h2>Zmiany<\/h2>/);
  assert.match(page, /<strong>UNO<\/strong>/);
  assert.doesNotMatch(page, /<script|href="https:\/\/bad|<form>/);
  for (const part of [
    "before?id=abc",
    "after?id=abc",
    'value="approve"',
    'value="reject"',
  ])
    assert.ok(page.includes(part));
});
test("screenshots use verified origins and private cache", async (t) => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
  const mock = {
    get: async () => null,
    put: async () => {},
  } as unknown as R2Bucket;
  const config = { SHOTS: mock, CF_ACCOUNT: "a", RENDER_TOKEN: "fake" };
  const head = "f".repeat(40);
  const resolve = async () => "https://demo.vercel.app";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.match(url, /api.cloudflare.com/);
    assert.equal(
      JSON.parse(String(init.body)).url,
      "https://demo.vercel.app/produkty/uno",
    );
    return new Response(bytes, { headers: { "Content-Type": "image/jpeg" } });
  });
  await assert.rejects(picture(config, head, "//evil.example", resolve));
  await assert.rejects(
    picture(config, head, "/", async () => "https://evil.example"),
  );
  const image = await picture(config, head, "/produkty/uno", resolve);
  assert.match(image.headers.get("Cache-Control") ?? "", /private/);
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), bytes);
});
test("multiple sessions, revocation and expiry are checked on each request", async () => {
  const storage = new Map<string, unknown>();
  const env = {
    ORIGIN: "https://example.org",
    DEVICES: JSON.stringify({
      a: { email: sender, expires: 1 },
      b: { email: sender, expires: 1 },
    }),
  };
  const login = auth(storage as unknown as DurableObjectStorage, env, [sender]);
  const devices = [random(), random()];
  const req = (token: string) =>
    new Request(env.ORIGIN, { headers: { cookie: "__Host-poppy=" + token } });
  for (const [i, key] of ["a", "b"].entries()) {
    storage.set(key, { invite: key, email: sender });
    storage.set("session:" + (await digest(devices[i]!)), {
      key,
      expires: Date.now() + 60000,
    });
    assert.equal(await login.user(req(devices[i]!)), sender);
  }
  const rotated = auth(
    storage as unknown as DurableObjectStorage,
    { ...env, DEVICES: JSON.stringify({ b: { email: sender, expires: 1 } }) },
    [sender],
  );
  assert.equal(await rotated.user(req(devices[0]!)), undefined);
  assert.equal(await rotated.user(req(devices[1]!)), sender);
  storage.set("session:" + (await digest(devices[1]!)), {
    key: "b",
    expires: 1,
  });
  assert.equal(await rotated.user(req(devices[1]!)), undefined);
});
