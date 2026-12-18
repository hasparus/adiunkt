import { bindings, defineConfig, exports, triggers } from "cf/config";

const common = {
  compatibilityDate: "2026-04-01",
  compatibilityFlags: ["nodejs_compat"],
  workersDev: false,
  previewUrls: false,
};

const broker = "adiunkt-github";

export default defineConfig(({ mode }) => {
  if (mode === "github")
    return { worker: { ...common, name: broker, entrypoint: "src/github-service.ts" } };
  if (mode !== undefined && mode !== "poppy" && mode !== "muminek" && mode !== "mussel")
    throw new Error("Unknown Worker mode");
  const poppy = !mode || mode === "poppy";
  const name = poppy ? "adiunkt" : "adiunkt-" + mode;
  const jobs = name + "-jobs";
  const live = process.env.ADIUNKT_LIVE === "yes";
  const githubExport = poppy
    ? "PoppyGitHub"
    : mode === "muminek"
      ? "MuminekGitHub"
      : "MusselGitHub";
  const env = {
    LIVE: bindings.text(live ? "yes" : "no"),
    EMAIL: bindings.sendEmail({}),
    JOBS: bindings.queue({ name: jobs }),
    GITHUB: bindings.worker({ worker: broker, exportName: githubExport }),
  };
  const queue = {
    name: jobs,
    deadLetterQueue: name + "-failed",
    maxBatchSize: 1,
    retryDelay: 30,
  };
  if (mode === "muminek" || mode === "mussel")
    return {
      worker: {
        ...common,
        name,
        entrypoint: "src/assistant.ts",
        triggers: [triggers.queue({ ...queue, maxRetries: 5, maxConcurrency: 1 })],
        env: {
          ...env,
          AGENT_NAME: bindings.text(mode),
          Tasks: bindings.durableObject({ worker: name, exportName: "Task" }),
          AI: bindings.worker({ worker: "adiunkt", exportName: "Drafting" }),
        },
        exports: { Task: exports.durableObject({ storage: "sqlite" }) },
      },
    };
  const { INBOX, ORIGIN, AGENT_NAME } = process.env;
  if (live && (!INBOX || !ORIGIN)) throw new Error("Set INBOX and ORIGIN for Poppy");
  return {
    worker: {
      ...common,
      name,
      entrypoint: "src/worker.ts",
      triggers: [
        triggers.scheduled({ schedule: "17 7 * * *" }),
        triggers.queue({ ...queue, maxRetries: 18 }),
      ],
      env: {
        ...env,
        ...(INBOX && { INBOX: bindings.text(INBOX) }),
        ...(ORIGIN && { ORIGIN: bindings.text(ORIGIN) }),
        ...(AGENT_NAME && { AGENT_NAME: bindings.text(AGENT_NAME) }),
        REPOSITORY: bindings.text("hasparus/iramako"),
        MODEL: bindings.text("gpt-5.6-sol"),
        SHOTS: bindings.r2({ name: "adiunkt-previews" }),
        Poppy: bindings.durableObject({ worker: name, exportName: "Poppy" }),
        BROWSER: bindings.browser({}),
      },
      exports: { Poppy: exports.durableObject({ storage: "sqlite" }) },
    },
  };
});
