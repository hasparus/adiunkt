import { mkdirSync } from "node:fs";
import { defineWranglerConfig } from "wrangler/experimental-config";

const assetsDirectory = "./dist/gallery";
mkdirSync(assetsDirectory, { recursive: true });

export default defineWranglerConfig(({ mode }) =>
  !mode || mode === "poppy"
    ? {
        build: {
          command:
            "node_modules/.bin/esbuild src/gallery.tsx --bundle --jsx=automatic --minify --outfile=dist/gallery/gallery.js",
        },
        assetsDirectory,
      }
    : {},
);
