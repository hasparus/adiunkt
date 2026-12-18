import { WorkerEntrypoint } from "cloudflare:workers";

import { issue, type Credentials } from "./github-app.ts";
import { selectedRepository } from "./repositories.ts";

export class PoppyGitHub extends WorkerEntrypoint<Credentials & { POPPY_REPOSITORIES: string }> {
  async issueToken(requested?: string) {
    return issue(this.env, selectedRepository(this.env.POPPY_REPOSITORIES, requested));
  }
}

export class MuminekGitHub extends WorkerEntrypoint<
  Credentials & { MUMINEK_REPOSITORIES: string }
> {
  async issueToken(requested?: string) {
    return issue(this.env, selectedRepository(this.env.MUMINEK_REPOSITORIES, requested));
  }
}

export class MusselGitHub extends WorkerEntrypoint<Credentials & { MUSSEL_REPOSITORIES: string }> {
  async issueToken(requested?: string) {
    return issue(this.env, selectedRepository(this.env.MUSSEL_REPOSITORIES, requested));
  }
}
