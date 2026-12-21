import { bindings, defineConfig, defineContainer, exports, triggers } from "cf/config";

export const runtime = {
  compatibilityDate: "2026-04-01",
  compatibilityFlags: ["nodejs_compat", "fetch_redirect_error"],
};

const common = {
  ...runtime,
  observability: {
    enabled: true,
    redactQueryString: true,
    logs: { enabled: true, invocationLogs: false },
    traces: { enabled: true, headSamplingRate: 1 },
  },
  workersDev: false,
  previewUrls: false,
};

const broker = "adiunkt-github";

export default defineConfig(({ mode }) => {
  if (mode === "github" || mode === "migration")
    return {
      worker: {
        ...common,
        name: broker,
        entrypoint: mode === "migration" ? "src/migration/broker.ts" : "src/github-service.ts",
        triggers: mode === "migration" ? [triggers.scheduled({ schedule: "* * * * *" })] : [],
        env: { Directory: bindings.durableObject({ worker: broker, exportName: "Directory" }) },
        exports: { Directory: exports.durableObject({ storage: "sqlite" }) },
      },
    };
  if (mode !== undefined) throw new Error("Unknown Worker mode");
  const name = "adiunkt";
  const jobs = name + "-jobs";
  const live = process.env.ADIUNKT_LIVE === "yes";
  const billing = process.env.ADIUNKT_BILLING;
  if (billing && billing !== "openai" && billing !== "anthropic" && billing !== "deepseek")
    throw new Error("Unknown API provider");
  const web = process.env.ADIUNKT_WEB === "yes" ? "{}" : process.env.ADIUNKT_WEB;
  const container = defineContainer({
    name: name + "-web",
    schedulingPolicy: "durable-object",
    images: { web: { dockerfile: "./sandbox/Dockerfile" } },
  });
  const containers = web ? [container] : [];
  const DevServer = web
    ? exports.durableObject({ storage: "sqlite", container })
    : exports.durableObject({ storage: "sqlite" });
  const env = {
    DevServer: bindings.durableObject({ worker: name, exportName: "DevServer" }),
    ...(web && { WEB: bindings.text(web) }),
    LIVE: bindings.text(live ? "yes" : "no"),
    EMAIL: bindings.sendEmail({}),
    JOBS: bindings.queue({ name: jobs }),
    GITHUB: bindings.worker({ worker: broker, exportName: "GitHub" }),
  };
  const queue = {
    name: jobs,
    deadLetterQueue: name + "-failed",
    maxBatchSize: 1,
    retryDelay: 30,
  };
  const { ORIGIN, MIGRATE_INBOX, MIGRATE_REPOSITORY } = process.env;
  if (live && !ORIGIN) throw new Error("Set ORIGIN");
  return {
    containers,
    worker: {
      ...common,
      name,
      entrypoint: "src/worker.ts",
      triggers: [triggers.queue({ ...queue, maxRetries: 18 })],
      env: {
        ...env,
        ...(ORIGIN && { ORIGIN: bindings.text(ORIGIN) }),
        ...(MIGRATE_INBOX &&
          MIGRATE_REPOSITORY && {
            MIGRATE_INBOX: bindings.text(MIGRATE_INBOX),
            MIGRATE_REPOSITORY: bindings.text(MIGRATE_REPOSITORY),
          }),
        BILLING: bindings.text(billing || "off"),
        MODEL: bindings.text(
          billing === "deepseek"
            ? "deepseek-flash"
            : billing === "anthropic"
              ? "claude-sonnet-5-5"
              : "gpt-5.6-sol",
        ),
        SHOTS: bindings.r2({ name: "adiunkt-previews" }),
        Inboxes: bindings.durableObject({ worker: name, exportName: "Poppy" }),
        BROWSER: bindings.browser({}),
      },
      exports: { DevServer, Poppy: exports.durableObject({ storage: "sqlite" }) },
    },
  };
});
