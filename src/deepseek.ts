import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";

import { meter } from "./meter.ts";

type Ledger = {
  get: (key: string) => number | undefined;
  put: (key: string, value: number) => void;
};

const monthlyNanoUsd = 5_000_000_000;
const maxTokens = 16_384;
const reservation = 1_048_576 * 300 + maxTokens * 1200;

function spent(ledger: Ledger, key: string) {
  const value = ledger.get(key);
  if (value === undefined) return 0;
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid inference budget");
  return value;
}

export function budgetedFlash(ledger?: Ledger) {
  const provider = deepseekProvider();
  const stream = provider.streamSimple.bind(provider);
  provider.stream = () => {
    throw new Error("Use metered inference");
  };
  provider.streamSimple = (model, context, options) => {
    if (!ledger || model.id !== "deepseek-flash" || model.baseUrl !== provider.baseUrl)
      throw new Error("Unconfigured DeepSeek");
    const key = "deepseek:" + new Date().toISOString().slice(0, 7);
    const total = spent(ledger, key) + reservation;
    if (total > monthlyNanoUsd) throw new Error("Monthly inference budget reached");
    ledger.put(key, total);
    const trace = meter.getStore();
    if (trace) {
      trace.calls++;
      trace.missing++;
    }
    const output = stream(model, context, {
      ...options,
      maxTokens,
      maxRetries: 0,
      reasoning: "high",
    });
    void output
      .result()
      .then(({ usage, stopReason }) => {
        if (stopReason === "error" || stopReason === "aborted") return;
        const { input, cacheRead, cacheWrite, output: generated } = usage;
        if (
          ![input, cacheRead, cacheWrite, generated].every(
            (n) => Number.isSafeInteger(n) && n >= 0,
          ) ||
          input + cacheRead + cacheWrite === 0 ||
          generated === 0
        )
          return;
        const cost = (input + cacheWrite) * 300 + cacheRead * 6 + generated * 1200;
        if (trace) {
          trace.input += input + cacheWrite;
          trace.cached += cacheRead;
          trace.output += generated;
          trace.nano += cost;
          trace.missing--;
        }
        const current = spent(ledger, key);
        if (current >= reservation) ledger.put(key, current - reservation + cost);
      })
      .catch(() => null);
    return output;
  };
  return provider;
}
