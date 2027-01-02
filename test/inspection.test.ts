import assert from "node:assert/strict";
import test from "node:test";

import {
  InspectionError,
  nextCapture,
  recoverPreview,
  reserveStart,
  reusable,
  stderr,
} from "../src/inspection.ts";
import { verifyCaptures } from "../src/preview.ts";

test("only the same checkout and edits can reuse a recent server", () => {
  const warm = { base: "first", patch: "edit", started: 100 };
  assert.ok(reusable(warm, "first", "edit", 120099));
  assert.ok(!reusable(warm, "first", "edit", 120100));
  assert.ok(!reusable(warm, "second", "edit", 101));
  assert.ok(!reusable(warm, "first", null, 101));
  assert.ok(!reusable(undefined, "first", "edit", 101));
});

test("capture ids survive failed starts and count a video and screenshot together", () => {
  const history = [{ files: [] }, { files: ["1.jpg", "1.webm"] }, { files: ["3.jpg"] }];
  assert.equal(nextCapture(history), 2);
  assert.throws(
    () => nextCapture(Array.from({ length: 6 }, (_, i) => ({ files: [i + 1 + ".jpg"] }))),
    { fault: "task-limit" },
  );
  reserveStart(5);
  assert.throws(() => reserveStart(6), { fault: "task-limit" });
});

test("one clean retry for infrastructure failures, none for application errors or limits", async () => {
  for (const fault of ["infra", "application", "task-limit", "shared-limit"] as const) {
    const attempts: boolean[] = [];
    const reasons: string[] = [];
    await assert.rejects(
      recoverPreview(
        async (fresh) => {
          attempts.push(fresh);
          throw new InspectionError(fault, "failure at https://private.test/?signed=yes");
        },
        (reason) => {
          reasons.push(reason);
        },
      ),
      { fault },
    );
    assert.deepEqual(attempts, fault === "infra" ? [false, true] : [false]);
    assert.deepEqual(reasons, fault === "infra" ? ["failure at [url]"] : []);
  }
  assert.equal(
    await recoverPreview(
      async (fresh) => {
        if (!fresh) throw new Error("Connection reset");
        return "ready";
      },
      () => {},
    ),
    "ready",
  );
});

test("admin diagnostics retain a bounded stderr tail and redact common credentials", async () => {
  const tail = await stderr(
    new Response(
      "x ".repeat(6000) +
        "\nAuthorization: Bearer abc\nme@example.org https://example.org/a?token=abc\nstartup failed",
    ).body,
  );
  assert.ok(tail.length <= 1200);
  assert.doesNotMatch(tail, /abc|example.org/);
  assert.match(tail, /startup failed$/);
});

test("the sixth screenshot can confirm a proposal but cannot trigger another repair for stale edits", () => {
  const history = Array.from({ length: 6 }, (_, i) => ({
    files: [i + 1 + ".jpg"],
    base: "base",
    patch: "final",
    healthy: true,
  }));
  verifyCaptures(history, "base", "final", ["6.jpg"]);
  assert.throws(() => verifyCaptures(history, "base", "different", []), { fault: "task-limit" });
});
