export type Repository = { readonly owner: string; readonly name: string };
export const iramako = { owner: "hasparus", name: "iramako" } as const;

export function selectedRepository(selection: string, requested?: string): Repository {
  const entries = selection.split(",").map((entry) => entry.trim());
  const target = requested ?? entries[0];
  if (!target || !entries.includes(target)) throw new Error("Repository unavailable");
  const [owner, name, ...extra] = target.split("/");
  if (
    !owner ||
    !name ||
    extra.length ||
    !/^[a-zA-Z0-9-]{1,39}$/.test(owner) ||
    !/^[a-zA-Z0-9_.-]{1,100}$/.test(name) ||
    name === "." ||
    name === ".."
  )
    throw new Error("Invalid repository");
  return { owner, name };
}
