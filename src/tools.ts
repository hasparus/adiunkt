import {
  createRegistry,
  defineTask,
  hookTask,
  hook,
  GenerationTask,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { arr, bool, int, nullable, obj, opt, str } from "@earendil-works/pi-schema";

import type { Entry } from "./journal.ts";

import { askUser } from "./conversation.ts";
import { diagnostic, InspectionError, type Stop } from "./inspection.ts";
import { inspection, tooling, type Inspect } from "./preview.ts";

type Project = {
  session: (id: string) => Promise<{ base: string; scope: string; task?: string | undefined }>;
  opened: (id: string, path: string) => void;
  question: (id: string, request: { ask_user: string[] }) => void;
  read: (base: string, path: string) => Promise<string | null>;
  task: () => string | undefined;
  record: (id: string, event: Entry) => void;
  local: boolean;
  stopped: (session: string) => Stop | undefined;
  stop: (session: string, reason: Stop) => void;
  preview: (scope: string, retry: (reason: string) => void) => Inspect;
};

const stopPreview = defineTask<null, { phase: "stop" }, { terminate: true }>({
  name: "adiunkt.stopPreview",
  version: 1,
  initial: () => ({ phase: "stop" }),
  phases: {
    stop: (_task, runtime, context) =>
      runtime.commit(
        () => ({
          status: "terminal",
          outcome: { status: "completed", result: { terminate: true } },
        }),
        context,
      ),
  },
  abort: (_task, runtime, context) =>
    runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

function category(error: Error) {
  if (/archive|checkout/i.test(error.message)) return "checkout";
  if (/budget/i.test(error.message)) return "budget";
  if (/dev server|browser output/i.test(error.message)) return "browser";
  if (/preview unavailable/i.test(error.message)) return "sandbox";
  return error.name;
}
export function tools(project: Project) {
  const registry = createRegistry();
  const parameters = obj({ path: str() });
  const read: ToolRegistration<typeof parameters> = {
    name: "read_file",
    description: "Read a text file from the current project snapshot by path.",
    parameters,
    replay: "safe",
    execute: async ({ path }, { conversationId }) => {
      const session = String(conversationId);
      const { base, task } = await project.session(session);
      const id = task ?? project.task();
      let content;
      try {
        content = await project.read(base, path);
      } catch (error) {
        if (id) project.record(id, { kind: "read", session, base, path, result: "failed" });
        throw error;
      }
      if (id)
        project.record(id, {
          kind: "read",
          session,
          base,
          path,
          result: content === null ? "missing" : "found",
        });
      project.opened(session, path);
      return {
        output: [{ type: "text", text: content ?? "Missing file" }],
      };
    },
  };
  const options = obj({
    route: opt(str()),
    selector: opt(str()),
    width: opt(int()),
    height: opt(int()),
    video: opt(bool()),
    steps: opt(arr(obj({ action: str(), selector: str(), value: opt(str()) }))),
    changes: opt(arr(obj({ path: str(), before: nullable(str()), after: nullable(str()) }))),
  });
  const inspect: ToolRegistration<typeof options> = {
    name: "inspect",
    description: tooling,
    executionMode: "sequential",
    parameters: options,
    replay: "safe",
    execute: async (input, { conversationId }) => {
      const session = String(conversationId);
      const { base, scope, task } = await project.session(session);
      const id = task ?? project.task();
      const request = JSON.stringify(input);
      const failed = (reason: string, detail: string) => {
        if (id)
          project.record(id, {
            kind: "inspect_failed",
            session,
            base,
            request,
            category: reason,
            detail: diagnostic(detail),
          });
      };
      const halt = {
        control: { terminate: true },
        output: [{ type: "text" as const, text: "Preview stopped." }],
      };
      if (project.stopped(session)) return halt;
      let result;
      try {
        result = await project.preview(scope, (reason) => failed("retry", reason))(
          base,
          inspection.parse(input),
        );
      } catch (error) {
        if (error instanceof InspectionError) {
          failed(error.fault, error.message);
          if (error.fault === "application")
            return {
              output: [
                {
                  type: "text",
                  text: "Inspection failed. Check the application startup and requested selectors before trying again.",
                },
              ],
            };
          project.stop(session, error.fault);
          return halt;
        }
        if (id)
          project.record(id, {
            kind: "inspect_failed",
            session,
            base,
            request,
            category: error instanceof Error ? category(error) : "unknown",
          });
        throw error;
      }
      const { jpeg, ...metrics } = result;
      if (id)
        project.record(id, {
          kind: "inspect",
          base,
          scope,
          session,
          request,
          metrics: JSON.stringify(metrics),
        });
      return {
        output: [
          { type: "text", text: JSON.stringify(metrics) },
          { type: "image", data: jpeg, mimeType: "image/jpeg" },
        ],
      };
    },
  };
  const params = obj({ questions: arr(str()) });
  const ask: ToolRegistration<typeof params> = {
    name: "ask_user",
    description:
      "Pause the task and email one or more concise questions together. Call alone, only for information you cannot find yourself.",
    parameters: params,
    replay: "safe",
    execute: async ({ questions }, { conversationId }) => {
      const request = askUser.parse({ ask_user: questions });
      project.question(String(conversationId), request);
      return {
        control: { terminate: true },
        output: [{ type: "text", text: "Waiting for the requester." }],
      };
    },
  };
  registry.install({
    name: "adiunkt",
    tasks: [stopPreview],
    hooks: [
      hook(GenerationTask, {
        afterTools: (_assistant, results, api) =>
          results.length > 1 && project.stopped(String(api.conversationId))
            ? { tasks: [hookTask(stopPreview, null)] }
            : undefined,
      }),
    ],
    tools: project.local ? [read, inspect, ask] : [read, ask],
  });
  return registry;
}
