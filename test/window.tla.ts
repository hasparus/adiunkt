import { reserveSlot } from "../src/budget.ts";

const day = 86_400_000;
let today = 0;
let log: number[] = [];
let oldest = -32;
let newest = -32;

export function advance() {
  if (today === 0) today = 1;
  else if (today === 1) today = 31;
  else if (today < 33) today += 1;
}

export function start() {
  const next = reserveSlot(log, 2, today * day);
  if (next !== null) {
    log = next;
    oldest = newest;
    newest = today;
  }
}
export const rollingQuota = () => {
  const available = reserveSlot(log, 2, today * day) !== null;
  return available === today - oldest >= 32;
};
