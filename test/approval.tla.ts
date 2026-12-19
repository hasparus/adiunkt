import { activeGrant, validTicket, decisionEffect } from "../src/review-policy.ts";

const ticket = { id: "task", head: "original", sender: "editor", expires: 1 };
const grant = {
  from: ticket.head,
  message: "Publish after editing",
  conditions: "Change price",
  expires: 1,
};
let head = "original";
let reviewer = "editor";
let now = 0;
let interrupted = false;
let verified = "";

export function revise() {
  if (head === "original") head = "revision";
}

export function escalate() {
  if (!verified) reviewer = "admin";
}

export function expire() {
  now = 1;
}
export function followUp() {
  interrupted = true;
}

export function verifyConditions() {
  if (reviewer === "editor" && activeGrant(grant, head, now, interrupted)) verified = head;
}

export const emailAuthority = () =>
  validTicket(ticket, reviewer, head, now) ===
  (head === "original" && reviewer === "editor" && now === 0);

export const retryAuthority = () => {
  if (!verified) return true;
  const allowed =
    activeGrant(grant, head, now, interrupted) &&
    decisionEffect("publishing", "approve") === "publish";
  return allowed === (verified === "revision" && now === 0 && !interrupted);
};
