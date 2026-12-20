import { WorkerEntrypoint } from "cloudflare:workers";

import { issue } from "../github-app.ts";
import { Directory as Registry } from "../github-service.ts";
import { directory } from "../inboxes.ts";
import { selectedRepository } from "../repositories.ts";
import { allowlists, grants, type Grants } from "./import.ts";

export { GitHub } from "../github-service.ts";

export class PoppyGitHub extends WorkerEntrypoint<Grants> {
  async issueToken(requested?: string) {
    return issue(this.env, selectedRepository(this.env.POPPY_REPOSITORIES, requested));
  }
}
export class MuminekGitHub extends WorkerEntrypoint<Grants> {
  async issueToken(requested?: string) {
    return issue(this.env, selectedRepository(this.env.MUMINEK_REPOSITORIES, requested));
  }
}
export class MusselGitHub extends WorkerEntrypoint<Grants> {
  async issueToken(requested?: string) {
    return issue(this.env, selectedRepository(this.env.MUSSEL_REPOSITORIES, requested));
  }
}

export class Directory extends Registry<Grants> {
  async migrate() {
    const { sql, kv } = this.ctx.storage;
    sql.exec(`CREATE TABLE IF NOT EXISTS cutover (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      senders TEXT,
      ready INTEGER NOT NULL DEFAULT 0,
      CHECK (
        (ready = 0 AND senders IS NOT NULL AND json_valid(senders)) OR
        (ready = 1 AND senders IS NULL)
      )
    )`);
    const pending = sql
      .exec<{ senders: string }>("SELECT senders FROM cutover WHERE ready = 0")
      .toArray()[0];
    if (!pending) return;
    const parsed = allowlists.safeParse(JSON.parse(pending.senders));
    if (!parsed.success) throw new Error("Invalid inbox allowlists");
    const inputs = await grants(this.env, parsed.data);
    this.ctx.storage.transactionSync(() => {
      const updated = sql.exec(
        "UPDATE cutover SET ready = 1, senders = NULL WHERE ready = 0 AND senders = ?",
        pending.senders,
      );
      if (!updated.rowsWritten) return;
      const records = directory(kv);
      if (records.list().length > 0) throw new Error("Directory already populated");
      for (const { input, legacy, installation } of inputs)
        records.save(input, installation, legacy);
    });
  }
}

const handler = {
  async scheduled(_event, env) {
    await env.Directory.getByName("inboxes").migrate();
  },
} satisfies ExportedHandler<{ Directory: DurableObjectNamespace<Directory> }>;

export { handler as default };
