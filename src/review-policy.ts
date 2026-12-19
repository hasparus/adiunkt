export type Ticket = {
  id: string;
  head: string;
  sender: string;
  expires: number;
};
export function validTicket(ticket: Ticket | undefined, sender: string, head: string, now: number) {
  return !!ticket && ticket.sender === sender && ticket.head === head && ticket.expires > now;
}

export type Grant = { from: string; message: string; conditions: string; expires: number };

export function activeGrant(grant: Grant, head: string, now: number, interrupted = false) {
  return !interrupted && grant.from !== head && grant.expires > now;
}

export type Decision = "approve" | "reject";
export type Stage = "publishing" | "testing" | "ready" | "blocked" | Decision;

export function decisionEffect(stage: Stage, choice: Decision) {
  if (stage === choice) return "done";
  if (choice === "approve") return stage === "ready" || stage === "publishing" ? "publish" : "deny";
  return stage === "ready" || stage === "testing" || stage === "blocked" ? "close" : "deny";
}

type Assignment = {
  head: string;
  sender: string;
  escalation?: { requester: string };
};

export function canReview(review: Assignment, user: string, admin: string) {
  return review.sender === user && (!review.escalation || user === admin);
}

export function resume(review: Assignment, expected: string, sender: string, admin: string) {
  if (review.head !== expected) return "ignore";
  if (review.escalation?.requester === sender) return "handoff";
  return canReview(review, sender, admin) ? "finish" : "ignore";
}
