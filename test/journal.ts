import { DatabaseSync } from "node:sqlite";

import { journal } from "../src/journal.ts";

export function database() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec: (query: string, ...params: (number | string)[]) => db.prepare(query).all(...params),
  };
  return {
    history: journal(sql),
    trials: journal(sql, "trials"),
    [Symbol.dispose]() {
      db.close();
    },
  };
}
