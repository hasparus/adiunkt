import type { Message } from "./inspect.ts";
import type { Step } from "./trace.ts";

import { askUser, modelReply } from "../conversation.ts";
import { answer } from "../project.ts";
import { page, segment } from "./trace.ts";

const request = "Update the example page.";
const feedback = "Retry verification.";
const summary = "Updated the page.";
const task = "0".repeat(64);

function syntheticAnswer(text: string | null) {
  if (text === null) return null;
  try {
    const value = modelReply(text);
    const question = askUser.safeParse(value);
    if (question.success)
      return JSON.stringify({
        ask_user: question.data.ask_user.map((_, i) => "Question " + (i + 1) + "?"),
      });
    const plan = answer.parse(value);
    return JSON.stringify({
      message: summary,
      changes: plan.changes.map((edit, i) => ({
        path: "src/item" + i + ".ts",
        before: edit.before === null ? null : "old",
        after: edit.after === null ? null : "new",
      })),
      ...(plan.pullRequest && {
        pullRequest: {
          branch: "update-page",
          title: "Update example page",
          description: "Update example text.",
          testPlan: "Check example page.",
        },
      }),
      ...(plan.attachments && {
        attachments: plan.attachments.map(({ id }) => ({ id, label: "Preview" })),
      }),
    });
  } catch {
    return "invalid response";
  }
}
function outcome(step: Extract<Step, { kind: "check" }>) {
  const { result } = step;
  return {
    ...result,
    ...("reason" in result && result.reason && { reason: "Verification required." }),
    ...(result.status === "repair" && { feedback }),
  };
}

export function fixture(message: Message) {
  const trace = segment(message);
  const versions = new Map<string, string>();
  function revision(value: string) {
    if (!versions.has(value))
      versions.set(value, (versions.size + 1).toString(16).padStart(40, "0"));
    return versions.get(value);
  }
  const steps = new Map(trace.steps.map((step) => [step.seq, step]));
  const points = new Map(trace.points.map((point) => [point.seq, point]));
  const events: Message["events"] = [];
  for (const { seq, event } of message.events) {
    const add = (value: Message["events"][number]["event"]) =>
      events.push({ seq, task, event: value });
    const step = steps.get(seq);
    const point = points.get(seq);
    if (event.kind === "received")
      add({ kind: "received", subject: "Example", text: request, message: task });
    else if (point) {
      const { head, base, attempt, media } = point.review;
      add({
        kind: "checkpoint",
        version: 1,
        repository: "example/site",
        local: point.local,
        prOnly: point.prOnly,
        review: {
          number: 1,
          subject: "Example",
          request,
          summary,
          report: "",
          route: "/",
          focus: "",
          attempt,
          head: revision(head),
          base: revision(base),
          ...(media && {
            media: { scope: task, items: media.items.map(({ id }) => ({ id, label: "Preview" })) },
          }),
        },
      });
    } else if (step?.kind === "plan") {
      const { mode, base } = step.input;
      add({
        kind: "turn",
        input: JSON.stringify({
          mode,
          text: mode === "repair" ? request + "\nTest feedback: " + feedback : request,
          base: base && revision(base),
          paths: ["src/item0.ts"],
        }),
        answer: syntheticAnswer(step.answer),
      });
    } else if (step?.kind === "check") {
      add({
        kind: "verification",
        head: revision(step.head),
        attempt: step.attempt,
        result: outcome(step),
      });
    } else if (event.kind === "receipt") add({ kind: "receipt", sent: event.sent === true });
    else if (event.kind === "inspect_failed" || event.kind === "error")
      add({ kind: event.kind, category: "failure" });
    else if (event.kind === "inspect") add({ kind: "inspect", metrics: "{}" });
  }
  return page.parse({ version: 1, next: null, agent: "example", events });
}
