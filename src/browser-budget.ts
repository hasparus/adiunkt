import { z } from "zod";

const windowMs = 32 * 86_400_000;
const hourlyCents = 9;
const budgetCents = 500;
const reservedMinutes = 3;
const maxStarts = (Math.floor(budgetCents / hourlyCents) * 60) / reservedMinutes;
const timestamps = z.array(z.int().nonnegative());

type Ledger = {
  get: (key: string) => number[] | undefined;
  put: (key: string, value: number[]) => void;
};

export function reserveBrowser(ledger: Ledger, now = Date.now()) {
  return reserve(ledger, "browser:reservations", maxStarts, now);
}

export function reserveContainer(ledger: Ledger, now = Date.now()) {
  return reserve(ledger, "container:reservations", 200, now);
}

function reserve(ledger: Ledger, key: string, limit: number, now: number) {
  const stored = ledger.get(key);
  const recent =
    stored === undefined ? [] : timestamps.parse(stored).filter((time) => time > now - windowMs);
  if (recent.length >= limit) return false;
  recent.push(now);
  ledger.put(key, recent);
  return true;
}

type Session = { close: () => Promise<void>; disconnect: () => Promise<void> };

async function close(browser: Session, deadline: Promise<never>) {
  try {
    await Promise.race([browser.close(), deadline]);
  } catch (error) {
    await browser.disconnect();
    throw error;
  }
}

export async function withBrowser<B extends Session, T>(
  open: () => Promise<B>,
  inspect: (browser: B) => Promise<T>,
) {
  const timeout = new Error("Browser time limit reached");
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(timeout);
    }, 60_000);
  });
  const session = async () => {
    const browser = await open();
    try {
      if (expired) throw timeout;
      return await Promise.race([inspect(browser), deadline]);
    } finally {
      await close(browser, deadline);
    }
  };
  try {
    return await Promise.race([session(), deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
