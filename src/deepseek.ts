import type { EntryRecord } from "@earendil-works/pi-durable";

import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";

import { inferenceCost, maxTokens, reserve, settle } from "./budget.ts";
import { meter, usage } from "./meter.ts";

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

export function budget(ledger: Ledger) {
  return {
    reserve() {
      const key = "deepseek:" + new Date().toISOString().slice(0, 7);
      const total = reserve(spent(ledger, key));
      if (total === null) throw new Error("Monthly inference budget reached");
      ledger.put(key, total);
      return key;
    },
    settle(key: string, cost: number) {
      if (!/^deepseek:\d{4}-\d{2}$/.test(key) || !Number.isSafeInteger(cost) || cost < 0)
        throw new Error("Invalid settlement");
      ledger.put(key, settle(spent(ledger, key), cost));
    },
  };
}
type Budget = {
  reserve(): Promise<string> | string;
  settle(key: string, cost: number): Promise<void> | void;
};
export function budgetedFlash(account?: Budget) {
  const provider = deepseekProvider();
  const stream = provider.streamSimple.bind(provider);
  provider.stream = () => {
    throw new Error("Use metered inference");
  };
  provider.streamSimple = (model, context, options) => {
    if (!account || model.id !== "deepseek-flash" || model.baseUrl !== provider.baseUrl)
      throw new Error("Unconfigured DeepSeek");
    const result = createAssistantMessageEventStream();
    const trace = meter.getStore();
    async function run(ledger: Budget) {
      const key = await ledger.reserve();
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
      for await (const event of output) {
        if (event.type === "done") {
          const { input, cacheRead, cacheWrite, output: generated } = event.message.usage;
          if (
            [input, cacheRead, cacheWrite, generated].every(
              (n) => Number.isSafeInteger(n) && n >= 0,
            ) &&
            input + cacheRead + cacheWrite > 0 &&
            generated > 0
          ) {
            const cost = inferenceCost(input + cacheWrite, cacheRead, generated);
            await ledger.settle(key, cost);
            if (trace) {
              trace.input += input + cacheWrite;
              trace.cached += cacheRead;
              trace.output += generated;
              trace.nano += cost;
              trace.missing--;
            }
          }
        }
        result.push(event);
      }
    }
    void run(account).catch((error) => {
      result.push({
        type: "error",
        reason: "error",
        error: {
          role: "assistant",
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [],
          stopReason: "error",
          errorMessage: error instanceof Error ? error.message : "Inference failed",
          timestamp: Date.now(),
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        },
      });
    });
    return result;
  };
  return provider;
}

export function sessionUsage(entries: readonly EntryRecord[]) {
  const total = usage();
  for (const entry of entries) {
    for (const message of entry.model ?? []) {
      if (message.role !== "assistant") continue;
      total.calls++;
      const { input, cacheRead, cacheWrite, output } = message.usage;
      if (input + cacheRead + cacheWrite === 0 || output === 0) {
        total.missing++;
        continue;
      }
      total.input += input + cacheWrite;
      total.cached += cacheRead;
      total.output += output;
      total.nano += inferenceCost(input + cacheWrite, cacheRead, output);
    }
  }
  return total;
}
