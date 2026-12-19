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
