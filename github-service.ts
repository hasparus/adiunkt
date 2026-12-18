import { WorkerEntrypoint } from "cloudflare:workers";

import { issue, type Credentials } from "./github-app.ts";
import { iramako } from "./repositories.ts";

export class PoppyGitHub extends WorkerEntrypoint<Credentials> {
  async issueToken() {
    return issue(this.env, iramako);
  }
}
