import { z } from "zod";

export type Repository = { readonly owner: string; readonly name: string };

export function selectedRepository(selection: string, requested?: string) {
  const entries = selection.split(",").map((entry) => entry.trim());
  const target = z.string().optional().parse(requested) ?? entries[0];
  if (!target || !entries.includes(target)) throw new Error("Repository unavailable");
  const [owner, name, ...extra] = target.split("/");
  if (
    !owner ||
    !name ||
    extra.length > 0 ||
    !/^[a-zA-Z0-9-]{1,39}$/.test(owner) ||
    !/^[a-zA-Z0-9_.-]{1,100}$/.test(name) ||
    name === "." ||
    name === ".."
  )
    throw new Error("Invalid repository");
  return { owner, name };
}
