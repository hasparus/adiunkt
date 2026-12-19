import { inferenceCost, reserve, settle } from "../src/budget.ts";

const monthlyNanoUsd = 5_000_000_000;
const reservation = 1_048_576 * 300 + 16_384 * 1200;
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

function finish(cost: number, expected: number) {
  if (pending > 0) {
    ledger = settle(ledger, cost);
    billed += expected;
    pending -= 1;
  }
}

export function smallCall() {
  finish(inferenceCost(0, 1, 1), 1206);
}
export function fullCost() {
  finish(inferenceCost(1_048_576, 0, 16_384), reservation);
}

export const acceptsAffordableCall = () =>
  reserve(ledger) !== null || billed + (pending + 1) * reservation > monthlyNanoUsd;
export const coversOutstandingCalls = () => ledger === billed + pending * reservation;
export const staysWithinBudget = () => billed + pending * reservation <= monthlyNanoUsd;
