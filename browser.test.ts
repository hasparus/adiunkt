import assert from "node:assert/strict";
import { test } from "node:test";

import { capturePair, geometry, picture, shotKey } from "./shots.ts";

test("only the two validated deployments reach Browser Rendering", async () => {
  const launches: RequestInit["body"][] = [];
  const binding = {
    async fetch(_url: Request | string | URL, init?: RequestInit) {
      launches.push(init?.body);
      return new Response("", { status: 403 });
    },
  };
  const before = "https://before.vercel.app";
  const after = "https://after.vercel.app";
  await assert.rejects(
    capturePair(binding, before, after, "//other.site", ""),
    /Invalid capture URL/,
  );
  await assert.rejects(
    capturePair(binding, before, "https://other.site", "/", ""),
    /Invalid capture URL/,
  );
  assert.equal(launches.length, 0);
  await assert.rejects(
    capturePair(binding, before, after, "/", ""),
    /Unable to create new browser/,
  );
  assert.deepEqual(launches, [
    JSON.stringify({ guardrails: { allowedDomains: ["before.vercel.app", "after.vercel.app"] } }),
  ]);
});

test("missing pictures never fall back to another revision or side", async () => {
  const head = "b".repeat(40);
  const keys: string[] = [];
  const bucket = {
    async get(key: string) {
      keys.push(key);
      return null;
    },
  };
  await assert.rejects(picture(bucket, "../other", "before"), /Invalid version/);
  assert.equal((await picture(bucket, head, "after")).status, 404);
  assert.deepEqual(keys, [shotKey(head, "after")]);
  assert.notEqual(shotKey(head, "before"), shotKey(head, "after"));
});

test("captures distinguish missing and updated Open Graph descriptions", () => {
  const page = { focused: true, width: 390, text: "UNO", brokenImages: 0 };
  for (const ogDescription of [null, "Botaniczna woda toaletowa"]) {
    assert.equal(geometry.parse({ ...page, ogDescription }).ogDescription, ogDescription);
  }
});
