import { z } from "zod";

import type { Checkpoint, Outcome } from "./checkpoint.ts";
import type { MailImage } from "./mail-images.ts";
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
      references?: MailImage[];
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
  | {
      kind: "inspect_failed";
      detail?: string;
      session: string;
      base: string;
      request: string;
      category: string;
    }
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

export const eventSchema = z.looseObject({ kind: z.string() });
const key = z.object({ seq: z.int() });
const entry = key
  .extend({ task: z.string(), at: z.int(), body: z.string() })
  .transform(({ seq, task, at, body }) => ({
    seq,
    task,
    at,
    event: eventSchema.parse(JSON.parse(body)),
  }));
const sized = key.extend({ bytes: z.int() });
const pageSize = 100;
const maxBytes = 1_000_000;
const received = "json_extract(body,'$.kind') = 'received'";

type SQL = { exec(query: string, ...params: (number | string)[]): Iterable<unknown> };

function full(count: number, size: number, bytes: number, limit: number) {
  return count >= limit || (count > 0 && size + bytes > maxBytes);
}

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
  sql.exec(`CREATE INDEX IF NOT EXISTS ${table}_received ON ${table}(task,seq) WHERE ${received}`);
  function record(id: string, entry: Entry) {
    try {
      const data = serialize(entry);
      sql.exec("INSERT INTO " + table + "(task,at,body) VALUES(?,?,?)", id, Date.now(), data);
    } catch {
      console.error({ status: "journal_error", task: id.slice(0, 16) });
    }
  }
  function page(
    task: string | null,
    after: number,
    limit = pageSize,
    end = Number.MAX_SAFE_INTEGER,
  ) {
    const rows = sql.exec(
      `SELECT seq,task,at,body,length(CAST(body AS BLOB)) AS bytes FROM ${table}
       WHERE seq > ? AND seq < ? ${task ? "AND task=?" : ""} ORDER BY seq LIMIT ?`,
      after,
      end,
      ...(task ? [task] : []),
      limit + 1,
    );
    const events = [];
    let size = 0;
    for (const row of rows) {
      const { bytes } = sized.parse(row);
      if (full(events.length, size, bytes, limit))
        return { events, next: events.at(-1)?.seq ?? null };
      events.push(entry.parse(row));
      size += bytes;
    }
    return { events, next: null };
  }

  function downloads(task: string) {
    const cursors = [0];
    let count = 0,
      size = 0,
      previous = 0;
    for (const row of sql.exec(
      `SELECT seq,length(CAST(body AS BLOB)) AS bytes FROM ${table} WHERE task=? ORDER BY seq`,
      task,
    )) {
      const { seq, bytes } = sized.parse(row);
      if (full(count, size, bytes, pageSize)) {
        cursors.push(previous);
        count = 0;
        size = 0;
      }
      previous = seq;
      count++;
      size += bytes;
    }
    return cursors;
  }

  function message(task: string, start?: number) {
    const first = Array.from(
      sql.exec(`SELECT seq FROM ${table} WHERE task=? ORDER BY seq LIMIT 1`, task),
      (row) => key.parse(row).seq,
    )[0];
    if (first === undefined) return null;
    const incoming = Array.from(
      sql.exec(`SELECT seq FROM ${table} WHERE task=? AND ${received} ORDER BY seq`, task),
      (row) => key.parse(row).seq,
    );
    const starts = [first, ...incoming.slice(1)];
    const index = start === undefined ? starts.length - 1 : starts.indexOf(start);
    const seq = starts[index];
    if (seq === undefined) return null;
    const end = starts[index + 1] ?? Number.MAX_SAFE_INTEGER;
    return {
      task,
      starts,
      seq,
      received: incoming[index],
      page: (after: number, limit = pageSize) => page(task, Math.max(seq - 1, after), limit, end),
      event(id: number) {
        if (id < seq || id >= end) return null;
        for (const row of sql.exec(
          `SELECT seq,task,at,body FROM ${table} WHERE task=? AND seq=?`,
          task,
          id,
        ))
          return entry.parse(row);
        return null;
      },
    };
  }

  function read(agent: string, url: URL) {
    const task = url.searchParams.get("task");
    const after = Number(url.searchParams.get("after") || 0);
    if (!Number.isSafeInteger(after) || after < 0 || (task && !/^[a-f0-9]{64}$/.test(task)))
      return new Response(null, { status: 400 });
    const { events, next } = page(task, after);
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
  return { record, read, message, downloads };
}

export function serialize(entry: Entry) {
  return JSON.stringify(entry)
    .replaceAll(/(#|\+)[a-f0-9]{48}\b/gi, "$1[redacted]")
    .replaceAll(/(?:Bearer |sk-)[\w.-]{16,}/gi, "[redacted]");
}
