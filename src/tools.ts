import { createRegistry, type ToolRegistration } from "@earendil-works/pi-durable";
import { arr, bool, int, nullable, obj, opt, str } from "@earendil-works/pi-schema";

import type { Entry } from "./journal.ts";

import { askUser } from "./conversation.ts";
import { inspection, tooling, type Inspect } from "./preview.ts";

type Project = {
  read: (base: string, path: string) => Promise<string | null>;
  task: () => string | undefined;
  record: (id: string, event: Entry) => void;
  local: boolean;
  preview: (scope: string) => Inspect;
  instructions: string;
};

export function tools(store: DurableObjectStorage, project: Project) {
  const registry = createRegistry();
  const parameters = obj({ path: str() });
  const read: ToolRegistration<typeof parameters> = {
    name: "read_file",
    description: "Read a text file from the current project snapshot by path.",
    parameters,
    replay: "safe",
    execute: async ({ path }, { conversationId }) => {
      const base = await store.get<string>("snapshot:" + conversationId);
      if (!base) throw new Error("No snapshot for this session");
      const id = project.task();
      if (id) project.record(id, { kind: "read", session: String(conversationId), base, path });
      const content = await project.read(base, path);
      const key = "read:" + conversationId;
      const files = store.kv.get<string[]>(key) ?? [];
      if (!files.includes(path)) store.kv.put(key, [...files, path]);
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
      const values = await store.get<string>([
        "snapshot:" + conversationId,
        "scope:" + conversationId,
      ]);
      const base = values.get("snapshot:" + conversationId);
      const scope = values.get("scope:" + conversationId);
      if (!base || !scope) throw new Error("Missing session");
      const run = project.preview(scope);
      const { jpeg, ...metrics } = await run(base, inspection.parse(input));
      const id = project.task();
      if (id)
        project.record(id, {
          kind: "inspect",
          session: String(conversationId),
          request: JSON.stringify(input),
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
      store.kv.put("ask:" + conversationId, request);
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
