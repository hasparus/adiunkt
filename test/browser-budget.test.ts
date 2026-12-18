import assert from "node:assert/strict";
import { test } from "node:test";

import { reserveBrowser, reserveContainer, withBrowser } from "../src/browser-budget.ts";

test("the 55-hour budget survives restarts, retries and calendar boundaries", () => {
  const data = new Map<string, number[]>();
  const ledger = { get: data.get.bind(data), put: data.set.bind(data) };
  const start = Date.UTC(2026, 11, 31, 23, 59);
  const end = start + 32 * 86_400_000;
  assert.ok(reserveBrowser(ledger, start));
  for (let i = 1; i < 1100; i++) assert.ok(reserveBrowser(ledger, start + 120_000));
  assert.equal(reserveBrowser({ ...ledger }, end - 1), false);
  assert.ok(reserveBrowser(ledger, end));
  assert.equal(reserveBrowser(ledger, end), false);
});

test("invalid or unwritable accounting fails closed", () => {
  const failure = new Error("storage failure");
  const put = () => {
    throw failure;
  };
  assert.throws(() => reserveBrowser({ get: () => [-1], put }), /Too small/);
  assert.throws(() => reserveBrowser({ get: () => [], put }), /storage failure/);
});

test("a hung inspection closes its session at the deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let closed = false;
  const capture = withBrowser(
    async () => ({
      async close() {
        closed = true;
      },
      async disconnect() {
        assert.fail();
      },
    }),
    async () =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, 90_000);
      }),
  );
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  t.mock.timers.tick(60_000);
  await assert.rejects(capture, /time limit/);
  assert.ok(closed);
});

test("a late launch is closed without inspecting the site", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let inspected = false;
  let closed = false;
  const capture = withBrowser(
    async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 61_000);
      });
      return {
        async close() {
          closed = true;
        },
        async disconnect() {
          assert.fail();
        },
      };
    },
    async () => {
      inspected = true;
    },
  );
  t.mock.timers.tick(60_000);
  await assert.rejects(capture, /time limit/);
  t.mock.timers.tick(1000);
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  assert.ok(closed);
  assert.equal(inspected, false);
});

test("a mailbox shares container reservations across tasks for 32 days", () => {
  const data = new Map<string, number[]>();
  const ledger = { get: data.get.bind(data), put: data.set.bind(data) };
  for (let i = 0; i < 200; i++) assert.ok(reserveContainer(ledger, i));
  assert.equal(reserveContainer({ ...ledger }, 32 * 86_400_000 - 1), false);
  assert.ok(reserveContainer(ledger, 32 * 86_400_000));
  assert.ok(reserveBrowser(ledger, 1000));
});
