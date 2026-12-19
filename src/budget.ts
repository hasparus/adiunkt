const monthlyNanoUsd = 5_000_000_000;
export const maxTokens = 16_384;

export function inferenceCost(input: number, cached: number, output: number) {
  return input * 300 + cached * 6 + output * 1200;
}

const reservation = inferenceCost(1_048_576, 0, maxTokens);

export function reserve(current: number) {
  const total = current + reservation;
  if (total > monthlyNanoUsd) return null;
  return total;
}

export function settle(current: number, cost: number) {
  return current >= reservation ? current - reservation + cost : current;
}

const windowMs = 32 * 86_400_000;

export function reserveSlot(stored: number[], limit: number, now: number) {
  const recent = stored.filter((time) => time > now - windowMs);
  if (recent.length >= limit) return null;
  recent.push(now);
  return recent;
}
