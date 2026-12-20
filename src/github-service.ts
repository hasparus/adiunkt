import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

import { initialInstallation, installationFor, issue, type Credentials } from "./github-app.ts";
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
    if (!data.active || current?.active)
      return this.records.save(data, current?.installation ?? null, legacy);
    const repo = selectedRepository(data.repository);
    const installation = current
      ? await installationFor(this.env, repo)
      : await initialInstallation(this.env, repo);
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
