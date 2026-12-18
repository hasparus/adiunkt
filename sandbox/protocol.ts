import { z } from "zod";

export const webSettings = z.strictObject({
  command: z.tuple([z.string().min(1)], z.string()).refine((args) => args.length <= 32),
  port: z.int().min(1024).max(65_535),
  env: z.record(z.string(), z.string()).default({}),
});

const selector = z.string().trim().min(1).max(300);
export const browserInput = z.strictObject({
  route: z
    .string()
    .max(500)
    .regex(/^\/(?![\\/])[^\\\s]*$/)
    .default("/"),
  selector: selector.default("body"),
  width: z.int().min(280).max(1920).default(390),
  height: z.int().min(240).max(1280).default(844),
  steps: z
    .array(
      z.strictObject({
        action: z.enum(["hover", "click", "press", "fill", "scroll"]),
        selector,
        value: z.string().max(250).default(""),
      }),
    )
    .max(12)
    .default([]),
  video: z.boolean().default(false),
});
export const run = browserInput.extend({
  settings: webSettings,
  files: z.record(z.string(), z.string().nullable()),
});
