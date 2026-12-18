import { ModelsError } from "@earendil-works/pi-ai/models";
import { z } from "zod";

export const impact = z.enum(["routine", "site", "catalog", "data", "security"]);
const reasons = {
  site: "Zmiana może wyłączyć całą stronę.",
  catalog: "Zmiana może usunąć cały katalog lub prawie wszystkie produkty.",
  data: "Zmiana grozi nieodwracalną utratą danych.",
  security: "Zmiana może narazić prywatne dane lub bezpieczeństwo użytkowników.",
};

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
};

export async function checkSession(
  resolve: () => Promise<object | undefined>,
  admin: string,
  version: string,
  notify: (notice: Notice) => Promise<void>,
) {
  try {
    if (await resolve()) return true;
  } catch (error) {
    if (
      admin &&
      error instanceof ModelsError &&
      error.code === "oauth" &&
      error.cause instanceof Error &&
      /^OpenAI Codex token refresh failed \((400|401|403)\)/.test(error.cause.message)
    ) {
      await notify({
        notice: "login",
        id: "login:" + version,
        sender: admin,
        subject: "Adiunkt · zaloguj się ponownie",
        text: "Nie udało się odnowić sesji ChatGPT. W katalogu adiunkt uruchom nub run login i potwierdź zapis w Cloudflare.",
      });
    }
  }
  return false;
}
