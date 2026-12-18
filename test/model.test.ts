import assert from "node:assert/strict";
import test from "node:test";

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
