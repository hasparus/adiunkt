import { decisionEffect, resume, type Stage, type Decision } from "../src/review-policy.ts";

let head = "first";
let stage: Stage = "testing";
let escalated = false;
let effects = 0;
let published = false;
let checked = false;

export function repair() {
  if (stage === "testing") head = "repair";
}

export function pass() {
  if (stage === "testing") {
    stage = "ready";
    checked = true;
  }
}

export function exhaust() {
  if (stage === "testing") stage = "blocked";
}

export function escalate() {
  if (stage === "testing") {
    stage = "ready";
    checked = true;
    escalated = true;
  }
}

function decide(choice: Decision) {
  const effect = decisionEffect(stage, choice);
  if (effect === "publish" || effect === "close") {
    effects += 1;
    published = effect === "publish";
    stage = choice;
  }
}

export function approve() {
  decide("approve");
}
export function reject() {
  decide("reject");
}

function delivery(expected: string) {
  const review = escalated
    ? { head, sender: "admin", escalation: { requester: "editor" } }
    : { head, sender: "editor" };
  return resume(review, expected, "editor", "admin");
}

export const oneDecision = () => effects <= 1;
export const checkedBeforePublishing = () => !published || checked;
export const obsoleteJobIgnored = () => head === "first" || delivery("first") === "ignore";
export const routesCurrentJob = () => delivery(head) === (escalated ? "handoff" : "finish");
