import { z } from "zod";

import type { Media } from "./media.ts";

export const impact = z.enum(["routine", "site", "catalog", "data", "security"]);
const reasons = {
  site: "Zmiana może wyłączyć całą stronę.",
  catalog: "Zmiana może usunąć cały katalog lub prawie wszystkie produkty.",
  data: "Zmiana grozi nieodwracalną utratą danych.",
  security: "Zmiana może narazić prywatne dane lub bezpieczeństwo użytkowników.",
};

export const impactReason = (impact: keyof typeof reasons) => reasons[impact];
const count = (file: string | null) => file?.match(/\bslug\s*:\s*["'`]/g)?.length ?? 0;
export function escalationReason(
  result: z.infer<typeof impact>,
  before: string | null,
  after: string | null,
  homepage: string | null,
  products: string | null,
) {
  if (!homepage?.trim()) return reasons.site;
  const total = count(before);
  if (!products?.trim() || (total >= 5 && count(after) <= total / 5) || (before && !after?.trim()))
    return reasons.catalog;
  return result === "routine" ? undefined : reasons[result];
}

export type Notice = {
  notice: "review" | "outcome" | "login";
  id: string;
  sender: string;
  subject: string;
  text: string;
  token?: string;
  media?: Media;
};
