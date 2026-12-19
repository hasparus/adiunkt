import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";

import { inferenceCost, maxTokens, reserve, settle } from "./budget.ts";
import { meter } from "./meter.ts";

type Ledger = {
  get: (key: string) => number | undefined;
  put: (key: string, value: number) => void;
};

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
    const total = reserve(spent(ledger, key));
    if (total === null) throw new Error("Monthly inference budget reached");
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
        const cost = inferenceCost(input + cacheWrite, cacheRead, generated);
        if (trace) {
          trace.input += input + cacheWrite;
          trace.cached += cacheRead;
          trace.output += generated;
          trace.nano += cost;
          trace.missing--;
        }
        ledger.put(key, settle(spent(ledger, key), cost));
      })
      .catch(() => null);
    return output;
  };
  return provider;
}
