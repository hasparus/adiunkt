import { z } from "zod";

import { initialInstallation, type Credentials } from "../github-app.ts";
import { enrollment } from "../inboxes.ts";
import { selectedRepository } from "../repositories.ts";

const editors = z.array(z.email()).min(1).max(50);
export const allowlists = z.strictObject({ poppy: editors, muminek: editors, mussel: editors });
export type Grants = Credentials & {
  POPPY_REPOSITORIES: string;
  MUMINEK_REPOSITORIES: string;
  MUSSEL_REPOSITORIES: string;
};

export async function grants(env: Grants, senders: z.infer<typeof allowlists>) {
  const sources = [
    ["poppy", env.POPPY_REPOSITORIES],
    ["muminek", env.MUMINEK_REPOSITORIES],
    ["mussel", env.MUSSEL_REPOSITORIES],
  ] as const;
  return Promise.all(
    sources.map(async ([name, selection]) => {
      const repo = selectedRepository(selection, selection);
      const legacy = name === "poppy";
      const input = enrollment.parse({
        name,
        repository: repo.owner + "/" + repo.name,
        senders: senders[name],
        policy: legacy ? "review" : "pull-request",
        instructions: "",
        active: true,
        sandbox: true,
        revision: 0,
      });
      return { input, legacy, installation: await initialInstallation(env, repo) };
    }),
  );
}
