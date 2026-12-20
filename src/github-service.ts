import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

import { installationFor, issue, type Credentials } from "./github-app.ts";
import { directory, enrollment, type Inbox, type Enrollment } from "./inboxes.ts";
import { selectedRepository } from "./repositories.ts";

export class Directory<Env extends Credentials = Credentials> extends DurableObject<Env> {
  private readonly records = directory(this.ctx.storage.kv);
  async list() {
    return this.records.list();
  }
  async lookup(slug?: string) {
    return this.records.lookup(slug);
  }
  async save(input: Enrollment, legacy: boolean) {
    const data = enrollment.parse(input);
    const current = this.records.lookup(data.name);
    const installation =
      current && (current.active || !data.active)
        ? current.installation
        : await installationFor(this.env, selectedRepository(data.repository));
    return this.records.save(data, installation, legacy);
  }
  async issueToken(slug: string) {
    const inbox = this.records.lookup(slug);
    if (!inbox?.active) throw new Error("Inactive inbox");
    return issue(this.env, selectedRepository(inbox.repository), inbox.installation);
  }
}
export class GitHub extends WorkerEntrypoint<{ Directory: DurableObjectNamespace<Directory> }> {
  private get registry() {
    return this.env.Directory.getByName("inboxes");
  }
  async list(): Promise<Inbox[]> {
    return this.registry.list();
  }
  async lookup(slug?: string): Promise<Inbox | undefined> {
    return this.registry.lookup(slug);
  }
  async save(input: Enrollment, legacy: boolean): Promise<Inbox> {
    return this.registry.save(input, legacy);
  }
  async issueToken(slug: string): ReturnType<typeof issue> {
    return this.registry.issueToken(slug);
  }
}
