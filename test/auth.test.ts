import assert from "node:assert/strict";
import test from "node:test";

import { digest, loginPage, random, sessions } from "../src/auth.ts";
import { receive } from "../src/project.ts";

const sender = "irena@example.net";
const inbox = "poppy@example.org";
test("the login page renders the agent name as text", async () => {
  const page = loginPage(false, "<b>Paul & Co</b>");
  assert.match(await page.text(), /<strong>&lt;b&gt;Paul &amp; Co&lt;\/b&gt;<\/strong>/);
  assert.equal(page.headers.get("Cache-Control"), "no-store");
});

const message = async (results: string, auto = "no") =>
  receive(
    [
      "From: " + sender,
      "Authentication-Results: mx.cloudflare.net; " + results,
      "Message-ID: <xyz@example.net>",
      "Auto-Submitted: " + auto,
      "",
      "Dziękuję",
    ].join("\r\n"),
    sender,
    inbox,
    inbox,
    [sender],
  );

test("manual replies with folded authentication results are accepted", async () => {
  const job = await message(
    "dkim=pass (key verified) header.d=example.net;\r\n dmarc=pass header.from=example.net",
  );
  assert.equal(job?.text, "Dziękuję");
  assert.equal(await message("dkim=pass; dmarc=pass", "auto-generated"), null);
});

test("only unambiguous authentication results count", async () => {
  for (const results of [
    "dkim=pass; dmarc=fail; dmarc=pass",
    "dkim=pass; dmarc=fail (reason; dmarc=pass )",
    'dkim=fail reason="example; dkim=pass "; dmarc=pass',
    "dkim=pass; dmarc=pass-invalid",
    "dkim=pass; dmarc=pass (unfinished",
  ])
    assert.equal(await message(results), null);
});

test("sessions expire on sender removal or invitation reassignment", async () => {
  const token = random();
  const id = "session:" + (await digest(token));
  const req = new Request("https://example.org", {
    headers: { cookie: "__Host-adiunkt=" + token },
  });
  const storage = {
    async get(name: string) {
      if (name === id) return { key: "passkey:1", expires: Date.now() + 60_000 };
      if (name === "passkey:1") return { invite: "a", email: sender };
      throw new Error("Unexpected session lookup");
    },
  };
  const original = { a: { email: sender, expires: 1 } };
  const reassigned = { a: { email: "other@example.net", expires: 1 } };
  assert.equal(await sessions(storage, original, [sender])(req), sender);
  assert.equal(await sessions(storage, original, [])(req), null);
  assert.equal(await sessions(storage, reassigned, [sender])(req), null);
});

test("Cloudflare return paths require an explicitly enrolled, aligned sender on a PR-only inbox", async () => {
  const mailbox = "demo@mail.example.org";
  const tester = "tester@mail.example.org";
  const envelope = "b1test@cf-bounce.mail.example.org";
  const raw = [
    "From: Tester <" + tester + ">",
    "Message-ID: <test-1@mail.example.org>",
    "Authentication-Results: mx.cloudflare.net; dkim=pass header.d=example.net;",
    " dkim=pass header.d=mail.example.org header.s=cf;",
    " dmarc=pass header.from=mail.example.org;",
    " spf=pass smtp.helo=example.net; spf=pass smtp.mailfrom=" + envelope,
    "",
    "Ile kosztuje kawa?",
  ].join("\r\n");
  const submit = (data: string, from = envelope) =>
    receive(data, from, mailbox, mailbox, [tester, sender], [tester]);
  const job = await submit(raw);
  assert.equal(job?.sender, tester);
  assert.equal(job?.text, "Ile kosztuje kawa?");
  assert.equal(await submit(raw.replace("b1test@", "")), null);
  assert.equal(
    (await submit(raw.replace("b1test@", "b2test@"), "b2test@cf-bounce.mail.example.org"))?.id,
    job?.id,
  );
  assert.equal(await receive(raw, envelope, mailbox, mailbox, [tester]), null);
  assert.equal(await receive(raw, envelope, mailbox, mailbox, [], [tester]), null);
  assert.equal(await submit(raw, "different@example.org"), null);
  assert.equal(await submit(raw, "bad@cf-bounce.mail.example.org.evil"), null);
  assert.equal(await submit(raw.replace(tester, sender)), null);
  for (const bad of [
    raw.replace("header.d=mail.", "header.d=other."),
    raw.replace("header.from=mail.", "header.from=other."),
    raw.replace("header.d=mail.example.org", "(header.d=mail.example.org)"),
    raw.replace("spf=pass smtp.mailfrom", "spf=fail smtp.mailfrom"),
    raw.replace("smtp.mailfrom=b1test", "smtp.mailfrom=other"),
    raw.replace(
      "header.from=mail.example.org",
      "header.from=mail.example.org header.from=other.org",
    ),
    "Auto-Submitted: auto-replied\r\n" + raw,
    "From: " + tester + "\r\n" + raw,
  ])
    assert.equal(await submit(bad), null);
});
