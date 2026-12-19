import { activeGrant, decisionEffect } from "../src/review-policy.ts";

const grant = {
  from: "original",
  message: "Publish after editing",
  conditions: "Change price",
  expires: 1,
};
let head = "original";
let now = 0;
let interrupted = false;
let verified = false;
let publishing = false;

export function revise() {
  if (!verified) head = "revision";
}
export function expire() {
  now = 1;
}
export function followUp() {
  interrupted = true;
}
export function conditionsMet() {
  verified = true;
}
export function recordIntent() {
  if (verified && activeGrant(grant, head, now, interrupted)) publishing = true;
}

export const canStartPublication = () =>
  !verified ||
  activeGrant(grant, head, now, interrupted) === (head === "revision" && now === 0 && !interrupted);
export const retryAuthority = () =>
  !publishing ||
  (activeGrant(grant, head, now, interrupted) &&
    decisionEffect("publishing", "approve") === "publish") === (now === 0 && !interrupted);
