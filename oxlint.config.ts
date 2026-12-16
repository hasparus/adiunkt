import baseConfig, { ignorePatterns } from "@hasparus/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [baseConfig],
  ignorePatterns: [...ignorePatterns, ".wrangler"],
  rules: { "landmines-style/no-comments": "error" },
});
