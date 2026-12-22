import type { Checkpoint, Outcome } from "./checkpoint.ts";
import type { Usage } from "./meter.ts";

export type Entry =
  | { kind: "received"; subject: string; text: string | null; message: string }
  | { kind: "sent"; text: string; messageId?: string | undefined }
  | {
      kind: "stage";
      stage: string;
      pr?: number | undefined;
      elapsed: number;
      attempts: number;
      usage: Usage;
    }
  | {
      kind: "turn";
      model: string;
      system: string;
      session?: string;
      input: string;
      images: number;
      answer: string | null;
      ms: number;
      usage: Usage;
    }
  | {
      kind: "checkpoint";
      version: 1;
      review: Checkpoint;
      repository: string;
      local: boolean;
      prOnly: boolean;
    }
  | {
      kind: "verification";
      head: string;
      attempt: number;
      result: Outcome;
    }
  | {
      kind: "read";
      session: string;
      base: string;
      path: string;
      result: "found" | "missing" | "failed";
    }
  | { kind: "inspect_failed"; session: string; base: string; request: string; category: string }
  | {
      kind: "inspect";
      session: string;
      base: string;
      scope: string;
      request: string;
      metrics: string;
    }
  | { kind: "error"; category: string }
  | { kind: "receipt"; sent: boolean; messageId?: string | undefined };

type SQL = Pick<SqlStorage, "exec">;
export function journal(sql: SQL, table: "events" | "trials" = "events") {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS " +
      table +
      "(seq INTEGER PRIMARY KEY, task TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)",
  );
  sql.exec(
    table === "events"
      ? "CREATE INDEX IF NOT EXISTS by_task ON events(task,seq)"
      : "CREATE INDEX IF NOT EXISTS by_run ON trials(task,seq)",
  );
  function record(id: string, entry: Entry) {
    try {
      const data = serialize(entry);
      sql.exec("INSERT INTO " + table + "(task,at,body) VALUES(?,?,?)", id, Date.now(), data);
    } catch {
      console.error({ status: "journal_error", task: id.slice(0, 16) });
    }
  }
  function read(agent: string, url: URL) {
    const task = url.searchParams.get("task");
    const after = Number(url.searchParams.get("after") || 0);
    if (!Number.isSafeInteger(after) || after < 0 || (task && !/^[a-f0-9]{64}$/.test(task)))
      return new Response(null, { status: 400 });
    const rows = sql.exec<{ seq: number; task: string; at: number; body: string }>(
      "SELECT seq,task,at,body FROM " +
        table +
        " WHERE seq>?" +
        (task ? " AND task=?" : "") +
        " ORDER BY seq LIMIT 101",
      after,
      ...(task ? [task] : []),
    );
    const events = [];
    let size = 0;
    let next: number | null = null;
    for (const { seq, task, at, body } of rows) {
      if (events.length === 100 || size > 1_000_000) {
        next = events.at(-1)?.seq ?? null;
        break;
      }
      const event: unknown = JSON.parse(body);
      events.push({ seq, task, at, event });
      size += body.length;
    }
    return Response.json(
      { version: 1, agent, events, next },
      {
        headers: {
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Disposition": "attachment; filename=" + agent + ".json",
        },
      },
    );
  }
  return { record, read };
}

export function serialize(entry: Entry) {
  return JSON.stringify(entry)
    .replaceAll(/(#|\+)[a-f0-9]{48}\b/gi, "$1[redacted]")
    .replaceAll(/(?:Bearer |sk-)[\w.-]{16,}/gi, "[redacted]");
}
