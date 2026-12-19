import assert from "node:assert/strict";
import test from "node:test";

import { budget } from "../src/deepseek.ts";
import { meter, usage } from "../src/meter.ts";
import { enabled, inference } from "../src/model.ts";

const env = { LIVE: "yes", BILLING: "openai", MODEL: "gpt-5.6-sol", OPENAI_API_KEY: "fake-key" };

test("billing, a live mailbox and the selected API secret are all required", async () => {
  for (const settings of [
    { ...env, LIVE: "no" },
    { ...env, BILLING: "off" },
    { ...env, OPENAI_API_KEY: " ", PI_LOGIN: "legacy" },
    { ...env, MODEL: "claude-sonnet-5-5", BILLING: "anthropic" },
  ]) {
    assert.equal(enabled(settings), false);
    const { models, model } = inference(settings);
    assert.equal(await models.getAuth(model.provider), undefined);
  }
  assert.throws(() => inference({ ...env, MODEL: "unknown" }));
});

for (const [settings, url, header, value] of [
  [env, "https://api.openai.com/v1/responses", "authorization", "Bearer fake-key"],
  [
    { ...env, MODEL: "claude-sonnet-5-5", BILLING: "anthropic", ANTHROPIC_API_KEY: "other-key" },
    "https://api.anthropic.com/v1/messages",
    "x-api-key",
    "other-key",
  ],
] as const) {
  test(settings.BILLING + " sends images only to the selected API", async (t) => {
    const requests: Request[] = [];
    t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(new Request(input, init));
      return Response.json({ error: { message: "test" } }, { status: 400 });
    });
    const { models, model } = inference(settings);
    await models.completeSimple(
      model,
      {
        messages: [
          {
            role: "user",
            timestamp: 1,
            content: [
              { type: "text", text: "inspect" },
              { type: "image", mimeType: "image/jpeg", data: "/9j/" },
            ],
          },
        ],
      },
      { transport: "sse" },
    );
    assert.equal(requests.length, 1);
    const request = requests[0];
    assert.ok(request);
    assert.equal(request.url.split("?")[0], url);
    assert.equal(request.headers.get(header), value);
    const body = await request.text();
    assert.match(body, /image\/jpeg/);
    assert.doesNotMatch(body, /fake-key|other-key/);
  });
}

const flash = {
  LIVE: "yes",
  BILLING: "deepseek",
  MODEL: "deepseek-flash",
  DEEPSEEK_API_KEY: "fake-key",
};
const input = {
  messages: [
    {
      role: "user" as const,
      timestamp: 1,
      content: [{ type: "image" as const, mimeType: "image/jpeg", data: "/9j/" }],
    },
  ],
};

test("Flash charges peak rates for images and reasoning across concurrent calls", async (t) => {
  const ledger = new Map<string, number>();
  const { models, model } = inference(
    flash,
    budget({
      get: ledger.get.bind(ledger),
      put: (key, value) => {
        ledger.set(key, value);
      },
    }),
  );
  assert.equal(enabled({ ...flash, DEEPSEEK_API_KEY: "" }), false);
  const requests: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(url, init));
    const chunk = {
      choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 10, prompt_cache_hit_tokens: 80 },
    };
    return new Response("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n", {
      headers: { "content-type": "text/event-stream" },
    });
  });
  const costs = usage();
  const results = await meter.run(costs, async () =>
    Promise.all([models.completeSimple(model, input), models.completeSimple(model, input)]),
  );
  assert.deepEqual(costs, {
    calls: 2,
    nano: 36960,
    input: 40,
    cached: 160,
    output: 20,
    missing: 0,
  });
  assert.equal(results[0].stopReason, "stop", results[0].errorMessage);
  assert.deepEqual([...ledger.values()], [36_960]);
  const request = requests[0];
  assert.ok(request);
  assert.equal(request.url, "https://api.deepseek.com/chat/completions");
  assert.equal(request.headers.get("authorization"), "Bearer fake-key");
  const body = await request.text();
  assert.match(body, /image\/jpeg/);
  assert.match(body, /"thinking":\s*\{\s*"type":\s*"enabled"/);
  assert.match(body, /"max_tokens":\s*16384/);
});

test("incomplete Flash calls keep their reservations and cannot exhaust the prepaid balance", async (t) => {
  const ledger = new Map<string, number>();
  const { models, model } = inference(
    flash,
    budget({
      get: ledger.get.bind(ledger),
      put: (key, value) => {
        ledger.set(key, value);
      },
    }),
  );
  const transport = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("", { status: 500 }),
  );
  await Promise.all(Array.from({ length: 18 }, async () => models.completeSimple(model, input)));
  assert.equal(transport.mock.callCount(), 14);
  assert.deepEqual([...ledger.values()], [14 * (1_048_576 * 300 + 16_384 * 1200)]);
});
