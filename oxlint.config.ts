import baseConfig, { ignorePatterns } from "@hasparus/oxlint-config";
import { join } from "node:path";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [baseConfig],
  ignorePatterns: [...ignorePatterns, ".wrangler", ".cloudflare"],
  settings: {
    "better-tailwindcss": {
      detectComponentClasses: true,
      entryPoint: join(import.meta.dirname, "client/app.css"),
    },
  },
  rules: { "landmines-style/no-comments": "error" },
});
