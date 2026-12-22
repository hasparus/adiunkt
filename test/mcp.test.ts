import assert from "node:assert/strict";
import { test } from "node:test";

import { debugMcp } from "../src/replay/mcp.ts";

test("MCP reads only the capture identified by the selected event and message", async () => {
  const task = "b".repeat(64);
  const scope = "agent:" + task;
  const metrics = JSON.stringify({ screenshot: "1.jpg", video: "2.webm" });
  const history = {
    read: () =>
      Response.json({
        agent: "agent",
        version: 1,
        next: null,
        events: [
          {
            seq: 1,
            task,
            event: { kind: "received", message: task, subject: "Demo", text: "Preview" },
          },
          { seq: 2, task, event: { kind: "inspect", metrics, scope } },
          { seq: 3, task, event: { kind: "inspect", metrics, scope: "elsewhere:" + task } },
        ],
      }),
  };
  const calls: string[] = [];
  async function get(event: number, file: string) {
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
        params: { name: "get_artifact", arguments: { task, event, file } },
      }),
    });
    const res = await debugMcp(req, {
      agent: "agent",
      cards: () => [],
      history,
      trials: { list: () => [], history },
      trialScope: (id) => "agent:replay:" + id,
      capture: async (source, id) => {
        calls.push(source + "/" + id);
        return "dGVzdA==";
      },
    });
    assert.equal(res.status, 200);
    return res.text();
  }
  assert.match(await get(2, "1.jpg"), /"mimeType":"image\/jpeg"/);
  assert.match(await get(2, "2.webm"), /"mimeType":"video\/webm"/);
  assert.match(await get(2, "3.jpg"), /"isError":true/);
  assert.match(await get(3, "1.jpg"), /"isError":true/);
  assert.deepEqual(calls, [scope + "/1.jpg", scope + "/2.webm"]);
});
