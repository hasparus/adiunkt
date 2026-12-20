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

export class Directory extends Registry<Grants & { MIGRATION_SENDERS: string }> {
  async migrate() {
    const { sql, kv } = this.ctx.storage;
    sql.exec("CREATE TABLE IF NOT EXISTS cutover (ready INTEGER PRIMARY KEY)");
    if (sql.exec("SELECT ready FROM cutover").toArray().length > 0) return;
    const inputs = await grants(this.env, allowlists.parse(JSON.parse(this.env.MIGRATION_SENDERS)));
    this.ctx.storage.transactionSync(() => {
      const records = directory(kv);
      if (records.list().length > 0) throw new Error("Directory already populated");
      for (const { input, legacy, installation } of inputs)
        records.save(input, installation, legacy);
      sql.exec("INSERT INTO cutover VALUES (1)");
    });
  }
}

const handler = {
  async scheduled(_event, env) {
    await env.Directory.getByName("inboxes").migrate();
  },
} satisfies ExportedHandler<{ Directory: DurableObjectNamespace<Directory> }>;

export { handler as default };
