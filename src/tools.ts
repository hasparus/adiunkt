import { createRegistry, type ToolRegistration } from "@earendil-works/pi-durable";
import { arr, bool, int, nullable, obj, opt, str } from "@earendil-works/pi-schema";

import type { Entry } from "./journal.ts";

import { askUser } from "./conversation.ts";
import { inspection, tooling, type Inspect } from "./preview.ts";

type Project = {
  session: (id: string) => Promise<{ base: string; scope: string }>;
  opened: (id: string, path: string) => void;
  question: (id: string, request: { ask_user: string[] }) => void;
  read: (base: string, path: string) => Promise<string | null>;
  task: () => string | undefined;
  record: (id: string, event: Entry) => void;
  local: boolean;
  preview: (scope: string) => Inspect;
  instructions: string;
};

function category(error: unknown) {
  if (!(error instanceof Error)) return "unknown";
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
      const { base } = await project.session(session);
      const id = project.task();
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
    parameters: options,
    replay: "safe",
    execute: async (input, { conversationId }) => {
      const session = String(conversationId);
      const { base, scope } = await project.session(session);
      const id = project.task();
      const request = JSON.stringify(input);
      let result;
      try {
        result = await project.preview(scope)(base, inspection.parse(input));
      } catch (error) {
        if (id)
          project.record(id, {
            kind: "inspect_failed",
            session,
            base,
            request,
            category: category(error),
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
    tools: project.local ? [read, inspect, ask] : [read, ask],
    sections: [
      {
        key: "preamble",
        tag: false,
        render: () => project.instructions,
      },
    ],
  });
  return registry;
}
