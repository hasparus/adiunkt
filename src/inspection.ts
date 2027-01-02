export type Stop = "task-limit" | "shared-limit" | "infra";
export type Fault = Stop | "application";

export class InspectionError extends Error {
  constructor(
    readonly fault: Fault,
    message: string,
  ) {
    super(message);
    this.name = "InspectionError";
  }
}

export function diagnostic(text: string) {
  return text
    .slice(-4096)
    .replaceAll(String.fromCharCode(27), "")
    .replaceAll(/https?:\/\/[^\s]+/gi, "[url]")
    .replaceAll(/(?:authorization|cookie|secret|password|token|key|bearer)\b[^\n]*/gi, "[redacted]")
    .replaceAll(/[\w.+-]+@[\w.-]+\.[a-z]+/gi, "[email]")
    .replaceAll(/[\w+/=-]{36,}/g, "[redacted]")
    .trim()
    .slice(-1200);
}

export async function stderr(stream: ReadableStream<Uint8Array> | null) {
  if (!stream) return "";
  const decoder = new TextDecoder();
  let tail = "";
  for await (const chunk of stream)
    tail = (tail + decoder.decode(chunk, { stream: true })).slice(-4096);
  return diagnostic(tail + decoder.decode());
}

export async function completed(
  step: string,
  process: { stderr: ReadableStream<Uint8Array> | null; exitCode: Promise<number> },
) {
  const [code, detail] = await Promise.all([process.exitCode, stderr(process.stderr)]);
  if (code !== 0) throw new InspectionError("infra", step + " (exit " + code + "): " + detail);
}

export const stopReason = {
  "task-limit":
    "wykorzystałam limit podglądów dla tego zadania. nie udało mi się potwierdzić wyglądu strony.",
  "shared-limit":
    "wyczerpał się wspólny limit podglądów. sprawdzenie wyglądu strony będzie możliwe po odnowieniu limitu.",
  infra: "środowisko podglądu nie działało mimo ponownej próby. nie mogłam sprawdzić strony.",
};

export const maxStarts = 6;
export const maxCaptures = 6;

export function nextCapture(history: { files: string[] }[]) {
  const used = new Set(history.flatMap((entry) => entry.files));
  for (let id = 1; id <= maxCaptures; id++) if (!used.has(id + ".jpg")) return id;
  throw new InspectionError("task-limit", "Inspection capture budget exhausted");
}

export function reserveStart(starts: number) {
  if (starts >= maxStarts) throw new InspectionError("task-limit", "Inspection budget exhausted");
}

export type WarmServer = { base: string; patch: string | null; started: number };
export function reusable(
  warm: WarmServer | undefined,
  base: string,
  patch: string | null,
  now: number,
) {
  return warm?.base === base && warm.patch === patch && now - warm.started < 120_000;
}

export async function recoverPreview<T>(
  inspect: (fresh: boolean) => Promise<T>,
  retry?: (reason: string) => void,
) {
  let fresh = false;
  for (;;) {
    try {
      return await inspect(fresh);
    } catch (error) {
      if (error instanceof InspectionError && error.fault !== "infra") throw error;
      const message = diagnostic(error instanceof Error ? error.message : "Preview unavailable");
      if (fresh) throw new InspectionError("infra", message);
      retry?.(message);
      fresh = true;
    }
  }
}
