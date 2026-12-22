import { RpcTarget } from "cloudflare:workers";
import { z } from "zod";

export class OAuthDatabase {
  #writer: Promise<void> | undefined;
  constructor(private readonly sql: SqlStorage) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS oauth (name TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER)",
    );
    sql.exec("CREATE INDEX IF NOT EXISTS oauth_expiry ON oauth(expires)");
  }

  async open(write: boolean) {
    if (!write) return new OAuthStore(this.sql);
    while (this.#writer) await this.#writer;
    this.sql.exec("DELETE FROM oauth WHERE expires <= ?", Date.now());
    const { promise, resolve }: PromiseWithResolvers<void> = Promise.withResolvers();
    this.#writer = promise;
    return new OAuthStore(this.sql, () => {
      this.#writer = undefined;
      resolve();
    });
  }
}

export class OAuthStore extends RpcTarget {
  readonly #sql: SqlStorage;
  readonly #release: (() => void) | undefined;

  constructor(sql: SqlStorage, release?: () => void) {
    super();
    this.#sql = sql;
    this.#release = release;
  }

  [Symbol.dispose]() {
    this.#release?.();
  }

  allowRegistration(source: string) {
    const result = this.#sql.exec(
      `INSERT INTO oauth VALUES (?, '1', ?)
       ON CONFLICT(name) DO UPDATE SET value = value + 1
       WHERE CAST(value AS INTEGER) < 10`,
      "registrations:" + source,
      Date.now() + 60_000,
    );
    return result.rowsWritten > 0;
  }

  get(name: string, options?: { type: "json" }) {
    const row = this.#sql
      .exec<{ value: string }>(
        "SELECT value FROM oauth WHERE name = ? AND (expires IS NULL OR expires > ?)",
        name,
        Date.now(),
      )
      .toArray()[0];
    if (!row) return null;
    return options?.type === "json" ? z.json().parse(JSON.parse(row.value)) : row.value;
  }

  put(name: string, value: string, options?: { expiration?: number; expirationTtl?: number }) {
    const expires = options?.expiration
      ? options.expiration * 1000
      : options?.expirationTtl
        ? Date.now() + options.expirationTtl * 1000
        : null;
    this.#sql.exec("INSERT OR REPLACE INTO oauth VALUES (?, ?, ?)", name, value, expires);
  }

  delete(name: string) {
    this.#sql.exec("DELETE FROM oauth WHERE name = ?", name);
  }

  list({ prefix, cursor = "", limit = 1000 }: { prefix: string; cursor?: string; limit?: number }) {
    const keys = this.#sql
      .exec<{ name: string }>(
        "SELECT name FROM oauth WHERE name >= ? AND name < ? AND name > ? AND (expires IS NULL OR expires > ?) ORDER BY name LIMIT ?",
        prefix,
        prefix + "\uFFFF",
        cursor,
        Date.now(),
        limit + 1,
      )
      .toArray();
    if (keys.length <= limit) return { keys, list_complete: true };
    keys.pop();
    return { keys, list_complete: false, cursor: keys.at(-1)?.name };
  }
}
