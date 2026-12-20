import { z } from "zod";

export const deployments = z.object({
  deployments: z.array(
    z.object({
      versions: z.array(z.object({ version_id: z.string(), percentage: z.number() })),
    }),
  ),
});

const original = {
  "adiunkt-github": "6ab98f51-706e-4498-8c7a-55db06c3de2e",
  adiunkt: "053f1363-3998-4188-aae2-c245129ca52e",
};

export function adoptionFlags(worker: keyof typeof original, history: z.infer<typeof deployments>) {
  const versions = history.deployments[0]?.versions;
  if (versions?.length !== 1 || versions[0]?.percentage !== 100)
    throw new Error("Expected one active version of " + worker);
  return versions[0].version_id === original[worker] ? ["--force"] : [];
}
