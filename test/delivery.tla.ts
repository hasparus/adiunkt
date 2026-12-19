import type { Decision } from "../src/decisions.ts";

import { alreadyApplied, decisionEffect, resume, type Stage } from "../src/review-policy.ts";

let head = "first";
let stage: Stage = "testing";
let escalated = false;
let remote = "";
let writes = 0;

export function repair() {
  if (stage === "testing") head = "repair";
}

export function pass() {
  if (stage === "testing") stage = "ready";
}

export function exhaust() {
  if (stage === "testing") stage = "blocked";
}

export function escalate() {
  if (stage === "testing") {
    stage = "ready";
    escalated = true;
  }
}

function delivery(expected: string, user: string) {
  const review = escalated
    ? { head, sender: "admin", escalation: { requester: "editor" } }
    : { head, sender: "editor" };
  return resume(review, expected, user, "admin");
}

export function approve() {
  if (stage === "ready" && decisionEffect(stage, "approve") === "publish") stage = "publishing";
}

function deliver(choice: Decision, save: boolean) {
  if (delivery(head, escalated ? "admin" : "editor") !== "finish") return;
  const effect = decisionEffect(stage, choice);
  if (effect === "deny" || effect === "done") return;
  const state = remote ? "closed" : "open";
  if (!alreadyApplied({ state, merged: remote === "publish" }, effect)) {
    remote = effect;
    writes += 1;
  }
  if (save) stage = choice;
}

export function mergeThenCrash() {
  if (stage === "publishing") deliver("approve", false);
}
export function retry() {
  if (stage === "publishing" || stage === "approve") deliver("approve", true);
}
export function reject() {
  if (!remote || remote === "close") deliver("reject", true);
}

export const oneWrite = () => writes <= 1;
export const matchesDecision = () => {
  if (stage === "approve") return remote === "publish";
  if (stage === "reject") return remote === "close";
  return remote === "" || (stage === "publishing" && remote === "publish");
};
export const canFinish = () => {
  if (stage === "approve" || stage === "reject") {
    const opposite = stage === "approve" ? "reject" : "approve";
    return decisionEffect(stage, stage) === "done" && decisionEffect(stage, opposite) === "deny";
  }
  if (stage === "publishing")
    return (
      decisionEffect(stage, "approve") === "publish" && decisionEffect(stage, "reject") === "deny"
    );
  if (decisionEffect(stage, "reject") !== "close") return false;
  return decisionEffect(stage, "approve") === (stage === "ready" ? "publish" : "deny");
};
export const obsoleteJobIgnored = () =>
  head === "first" || delivery("first", "editor") === "ignore";
export const assignedReviewerResumes = () =>
  delivery(head, escalated ? "admin" : "editor") === "finish";
export const editorHandsOff = () => !escalated || delivery(head, "editor") === "handoff";
export const otherSendersIgnored = () => delivery(head, "other") === "ignore";
