import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";

import { usage } from "../src/meter.ts";
import { debugMcp } from "../src/replay/mcp.ts";
import { database } from "./journal.ts";

const task = "b".repeat(64);
const other = "a".repeat(64);
const received = { kind: "received", message: task, subject: "Demo", text: "Preview" } as const;

function client(db: ReturnType<typeof database>) {
  const calls: string[] = [];
  const runs: Parameters<typeof debugMcp>[1]["trials"]["list"] = () => [
    {
      id: other,
      message: 1,
      from: "email",
      created: 1,
      status: "finished",
      elapsed: 1,
      usage: usage(),
      files: [],
    },
  ];
  async function call(name: string, params: Record<string, string | number>) {
    const req = new Request("https://example.org/mcp", {
      method: "POST",
      headers: {
        host: "example.org",
        accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: { task, ...params } },
      }),
    });
    const res = await debugMcp(req, {
      agent: "agent",
      cards: () => [],
      history: db.history,
      trials: { list: runs, history: db.trials },
      trialScope: (id) => "agent:replay:" + id,
      capture: async (source, id) => {
        calls.push(source + "/" + id);
        return "dGVzdA==";
      },
    });
    assert.equal(res.status, 200);
    return res.text();
  }
  async function trace(params: Record<string, string | number>) {
    const content = await call("get_trace", params);
    const { result } = z
      .object({
        result: z.object({
          content: z.tuple([z.object({ text: z.string() })]),
          isError: z.literal(false).optional(),
        }),
      })
      .parse(JSON.parse(/^data: (.+)$/m.exec(content)?.[1] ?? content));
    return z
      .object({
        message: z.number(),
        starts: z.array(z.number()),
        events: z.array(z.object({ seq: z.number() })),
        next: z.number().nullable(),
      })
      .parse(JSON.parse(result.content[0].text));
  }
  return { calls, call, trace };
}

test("MCP pages past 500 events and pins the original message across new replies", async () => {
  using db = database();
  const { history, trials } = db;
  const { trace, call } = client(db);
  history.record(task, received);
  trials.record(other, received);
  for (let i = 0; i < 500; i++) {
    history.record(task, { kind: "sent", text: "answer " + i });
    trials.record(other, { kind: "sent", text: "trial " + i });
  }
  const first = await trace({});
  assert.equal(first.next, 20);
  history.record(other, received);
  history.record(task, { ...received, text: "follow-up" });
  const last = await trace({ message: first.message, after: 500 });
  assert.deepEqual(last, { message: 1, starts: [1, 503], events: [{ seq: 501 }], next: null });
  assert.equal((await trace({})).message, 503);
  assert.match(await call("get_trace", { message: 1, event: 501 }), /answer 499/);
  assert.match(await call("get_trace", { message: 1, event: 501, trial: other }), /trial 499/);
  assert.deepEqual((await trace({ message: 1, trial: other, after: 500 })).events, last.events);
  for (const params of [
    { message: 1, event: 502 },
    { message: 1, event: 503 },
    { message: 503, event: 501 },
    { message: 503, trial: other },
    { message: 502 },
  ]) {
    assert.match(await call("get_trace", params), /"isError":true/);
  }
  assert.deepEqual((await trace({ message: 1, after: 501 })).events, []);
});

test("MCP reads only the capture identified by the selected event and message", async () => {
  const scope = "agent:" + task;
  const metrics = JSON.stringify({ screenshot: "1.jpg", video: "2.webm" });
  using db = database();
  const { history } = db;
  history.record(task, received);
  for (const name of [scope, "elsewhere:" + task])
    history.record(task, {
      kind: "inspect",
      metrics,
      scope: name,
      session: "test",
      base: "a".repeat(40),
      request: "{}",
    });
  const { call, calls } = client(db);
  const get = async (event: number, file: string) => call("get_artifact", { event, file });
  assert.match(await get(2, "1.jpg"), /"mimeType":"image\/jpeg"/);
  assert.match(await get(2, "2.webm"), /"mimeType":"video\/webm"/);
  assert.match(await get(2, "3.jpg"), /"isError":true/);
  assert.match(await get(3, "1.jpg"), /"isError":true/);
  assert.deepEqual(calls, [scope + "/1.jpg", scope + "/2.webm"]);
});
