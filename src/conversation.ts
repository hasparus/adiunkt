import { z } from "zod";

export function modelReply(text: string) {
  const block = /^```json\r?\n([\s\S]*)\r?\n```$/i.exec(text.trim());
  return z.looseObject({}).parse(JSON.parse(block?.[1] ?? text));
}

export const askUser = z.strictObject({
  ask_user: z.array(z.string().trim().min(1).max(500)).min(1).max(6),
});

export function questions(items: string[]) {
  return items
    .map((item, index) => (items.length === 1 ? item : index + 1 + ". " + item))
    .join("\n");
}

export function lowercase(text: string) {
  return text
    .split(/(https?:\/\/[^\s<>"']+|```[\s\S]*?```|`[^`\n]+`|[\w.+-]+@[\w.-]+)/gi)
    .map((part, i) => (i % 2 ? part : part.toLowerCase()))
    .join("");
}

export function outgoing(
  text: string,
  fallback = "nie udało mi się przygotować odpowiedzi. odpisz „ponów”, a spróbuję jeszcze raz.",
) {
  const internal =
    /<\/?(?:think|thinking|analysis|reasoning|tool_call)\b|(?:^|\n)\s*(?:test feedback|analysis|internal notes|system prompt|chain of thought|rozumowanie|uwagi wewnętrzne|debug)\s*:|\b(?:harness|ask_user|read_file)\b/i;
  return internal.test(text) ? fallback : text;
}

export const retry = "odpowiedz na tę wiadomość, żeby wznowić pracę. możesz też dopisać szczegóły.";

export function failure(error: Error) {
  const message = error.message;
  if (/GitHub App 404|GitHub (401|403)/.test(message))
    return "brakuje dostępu do repozytorium. właściciel musi sprawdzić uprawnienia aplikacji adiunkt.";
  if (/GitHub|Branch changed|PR changed|pull request/.test(message))
    return "nie udało się potwierdzić aktualnej wersji zmian na githubie.";
  if (/budget|limit/i.test(message))
    return "wyczerpał się limit pracy. spróbuj po odnowieniu limitu.";
  if (/preview|inspection|capture|screenshot|sandbox|browser/i.test(message))
    return "nie udało się uruchomić lub sprawdzić podglądu strony.";
  if (/Ambiguous edit|Existing file|Unread file|Missing file|Invalid edit|No changes/.test(message))
    return "nie udało się dopasować poprawki do bieżącej wersji pliku.";
  if (
    error instanceof SyntaxError ||
    error instanceof z.ZodError ||
    /Incomplete|Model request/.test(message)
  )
    return "model nie zwrócił kompletnej, poprawnej odpowiedzi.";
  return "przetwarzanie zadania zostało przerwane. nie udało się ustalić przyczyny.";
}
