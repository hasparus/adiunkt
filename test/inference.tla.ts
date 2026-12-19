import { monthlyNanoUsd, reservation, reserve, settle } from "../src/budget.ts";

const initial = monthlyNanoUsd - reservation * 2;
let ledger = initial;
let billed = initial;
let pending = 0;
let starts = 0;

export function start() {
  const next = reserve(ledger);
  if (starts < 4 && next !== null) {
    ledger = next;
    starts += 1;
    pending += 1;
  }
}

function finish(cost: number) {
  if (pending > 0) {
    ledger = settle(ledger, cost);
    billed += cost;
    pending -= 1;
  }
}

export function smallCall() {
  finish(1206);
}
export function fullCost() {
  finish(reservation);
}

export const acceptsAffordableCall = () =>
  reserve(ledger) !== null || billed + (pending + 1) * reservation > monthlyNanoUsd;
export const coversOutstandingCalls = () => ledger === billed + pending * reservation;
export const staysWithinBudget = () => billed + pending * reservation <= monthlyNanoUsd;
