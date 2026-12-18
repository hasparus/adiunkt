import baseConfig, { ignorePatterns } from "@hasparus/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [baseConfig],
  ignorePatterns: [...ignorePatterns, ".wrangler", ".cloudflare"],
  overrides: [
    {
      files: ["src/gallery.tsx", "client/**/*.tsx"],
      rules: {
        "better-tailwindcss/enforce-canonical-classes": "off",
        "better-tailwindcss/no-conflicting-classes": "off",
        "better-tailwindcss/no-deprecated-classes": "off",
        "better-tailwindcss/no-duplicate-classes": "off",
        "better-tailwindcss/no-unknown-classes": "off",
        "better-tailwindcss/no-unnecessary-whitespace": "off",
      },
    },
  ],
  rules: { "landmines-style/no-comments": "error" },
});
