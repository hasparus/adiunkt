import { createModels } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";

import { budgetedFlash } from "./deepseek.ts";

type Settings = {
  DEEPSEEK_API_KEY?: string;
  LIVE: string;
  BILLING: string;
  MODEL: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
};

function key(env: Settings) {
  if (env.BILLING === "deepseek") return env.DEEPSEEK_API_KEY?.trim();
  if (env.BILLING === "openai") return env.OPENAI_API_KEY?.trim();
  return env.BILLING === "anthropic" ? env.ANTHROPIC_API_KEY?.trim() : undefined;
}

export function enabled(env: Settings) {
  return env.LIVE === "yes" && Boolean(key(env));
}

export function inference(env: Settings, ledger?: Parameters<typeof budgetedFlash>[0]) {
  const flash = env.BILLING === "deepseek";
  const claude = env.BILLING === "anthropic";
  const name = flash ? "DEEPSEEK_API_KEY" : claude ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY";
  const provider = flash ? budgetedFlash(ledger) : claude ? anthropicProvider() : openaiProvider();
  const models = createModels({
    authContext: {
      env: async (variable) => (variable === name && enabled(env) ? key(env) : undefined),
      fileExists: async () => false,
    },
  });
  models.setProvider(provider);
  const model = models.getModel(provider.id, env.MODEL);
  if (!model || !model.input.includes("image")) throw new Error("Expected a vision model");
  return { models, model };
}
