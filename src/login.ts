import { createModels } from "@earendil-works/pi-ai/models";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";

if (!process.stdin.isTTY) throw new Error("Use an interactive terminal on your own machine.");
const cli = createInterface({ input: process.stdin, output: process.stdout });
try {
  const models = createModels();
  models.setProvider(openaiCodexProvider());
  const login = await models.login("openai-codex", "oauth", {
    async prompt(p) {
      if (p.type === "select") return "device_code";
      throw new Error("Unexpected login prompt");
    },
    notify(e) {
      if (e.type === "device_code")
        process.stdout.write(`Open ${e.verificationUri} and enter ${e.userCode}\n`);
      if (e.type === "info") process.stdout.write(e.message + "\n");
    },
  });
  if (login.type !== "oauth") throw new Error("Subscription login required");
  const consent = await cli.question(
    "Store this session in the adiunkt Cloudflare Worker secret PI_LOGIN? Type adiunkt to confirm: ",
  );
  if (consent.trim() === "adiunkt") {
    const result = spawnSync(
      "cf",
      ["workers", "secrets", "update", "PI_LOGIN", "--worker", "adiunkt", "--type", "secret_text"],
      {
        input: JSON.stringify({ ...login, version: randomUUID() }),
        stdio: ["pipe", "inherit", "inherit"],
      },
    );
    if (result.status !== 0) throw new Error("Secret upload failed");
  } else process.stdout.write("Login discarded.\n");
} finally {
  cli.close();
}
