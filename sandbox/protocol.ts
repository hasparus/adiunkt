import { z } from "zod";

export const webSettings = z.strictObject({
  command: z
    .tuple([z.string().min(1)], z.string())
    .refine((args) => args.length <= 32)
    .optional(),
  port: z.int().min(1024).max(65_535).default(6174),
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
  keepAlive: z.boolean().default(false),
  reuse: z.boolean().default(false),
  settings: webSettings,
  files: z.record(z.string(), z.string().nullable()),
});

const manifest = z.object({ scripts: z.record(z.string(), z.string()).default({}) });
export function launch(settings: z.output<typeof webSettings>, source: string, bun: boolean) {
  const { scripts } = manifest.parse(JSON.parse(source));
  const script = (name: string) =>
    [bun ? "bun" : "npm", "run", name] satisfies [string, ...string[]];
  const start = () => {
    if (scripts["adiunkt:preview"]) return script("adiunkt:preview");
    const web = !scripts.dev && scripts["start-web"];
    if (!web && !scripts.dev) throw new Error("Missing preview script");
    const command = script(web ? "start-web" : "dev");
    if (!bun) command.push("--");
    if (!web) command.push("--host", "127.0.0.1");
    command.push("--port", String(settings.port));
    return command;
  };
  return {
    setup: scripts["adiunkt:setup"] ? script("adiunkt:setup") : null,
    command: settings.command ?? start(),
  };
}

export const dependencies = z.strictObject({
  manifest: z.string().min(1),
  lockfile: z.enum(["bun.lock", "package-lock.json"]),
  lock: z.string().min(1),
});
export type Dependencies = z.infer<typeof dependencies>;
