import { WorkerEntrypoint } from "cloudflare:workers";

import { issue, type Credentials } from "./github-app.ts";
import { iramako, selectedRepository } from "./repositories.ts";

export class PoppyGitHub extends WorkerEntrypoint<Credentials> {
  async issueToken() {
    return issue(this.env, iramako);
  }
}

export class MuminekGitHub extends WorkerEntrypoint<Credentials & { MUMINEK_REPOSITORY: string }> {
  async issueToken() {
    return issue(this.env, selectedRepository(this.env.MUMINEK_REPOSITORY));
  }
}

export class MusselGitHub extends WorkerEntrypoint<Credentials & { MUSSEL_REPOSITORIES: string }> {
  async issueToken(requested?: string) {
    return issue(this.env, selectedRepository(this.env.MUSSEL_REPOSITORIES, requested));
  }
}
