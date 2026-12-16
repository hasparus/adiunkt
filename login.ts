import { createModels } from "@earendil-works/pi-ai/models";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";

if (!process.stdin.isTTY)
  throw Error("Use an interactive terminal on your own machine.");
const cli = createInterface({ input: process.stdin, output: process.stdout });
try {
  const models = createModels();
  models.setProvider(openaiCodexProvider());
  const login = await models.login("openai-codex", "oauth", {
    async prompt(p) {
      if (p.type === "select") return "device_code";
      throw Error("Unexpected login prompt");
    },
    notify(e) {
      if (e.type === "device_code")
        console.log("Open", e.verificationUri, "and enter", e.userCode);
      if (e.type === "info") console.log(e.message);
    },
  });
  if (login.type !== "oauth") throw Error("Subscription login required");
  const consent = await cli.question(
    "Store this session in the adiunkt Cloudflare Worker secret PI_LOGIN? Type adiunkt to confirm: ",
  );
  if (consent.trim() === "adiunkt") {
    const result = spawnSync("wrangler", ["secret", "put", "PI_LOGIN"], {
      input: JSON.stringify({ ...login, version: randomUUID() }),
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (result.status !== 0) throw Error("Secret upload failed");
  } else console.log("Login discarded.");
} finally {
  cli.close();
}
