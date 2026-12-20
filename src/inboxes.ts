import { z } from "zod";

import { selectedRepository } from "./repositories.ts";

export const name = z.string().regex(/^[a-z][a-z0-9-]{0,14}$/);
export const enrollment = z.strictObject({
  name,
  repository: z
    .string()
    .trim()
    .refine((value) => {
      try {
        selectedRepository(value, value);
        return true;
      } catch {
        return false;
      }
    }),
  senders: z.array(z.email().toLowerCase()).min(1).max(50),
  policy: z.enum(["pull-request", "review"]),
  instructions: z.string().trim().max(2000),
  active: z.boolean(),
  sandbox: z.boolean(),
  revision: z.int().nonnegative(),
});
export type Enrollment = z.infer<typeof enrollment>;
export type Inbox = Enrollment & { legacy: boolean } & (
    | { installation: number }
    | { installation: null; active: false }
  );
export function directory(kv: SyncKvStorage) {
  const lookup = (slug?: string) => {
    const key = slug ?? kv.get<string>("legacy");
    if (!name.safeParse(key).success) return undefined;
    return kv.get<Inbox>("inbox:" + key);
  };
  function save(input: Enrollment, installation: number | null, legacy = false) {
    const data = enrollment.parse(input);
    const current = lookup(data.name);
    if ((current?.revision ?? 0) !== data.revision) throw new Error("Stale settings");
    if (
      current &&
      (current.repository !== data.repository ||
        (current.installation !== null && current.installation !== installation) ||
        current.policy !== data.policy ||
        current.sandbox !== data.sandbox)
    )
      throw new Error("Cannot reassign an inbox");
    if (legacy && !current && lookup()) throw new Error("Already migrated");
    const row: Inbox = {
      ...data,
      ...(installation === null ? { active: false, installation } : { installation }),
      legacy: current?.legacy ?? legacy,
      revision: data.revision + 1,
    };
    kv.put("inbox:" + row.name, row);
    if (row.legacy) kv.put("legacy", row.name);
    return row;
  }
  return {
    save,
    lookup,
    list: () => Array.from(kv.list<Inbox>({ prefix: "inbox:" }), ([, inbox]) => inbox),
  };
}

export function parseEnrollment(form: URLSearchParams, member?: Inbox) {
  const changes = {
    instructions: form.get("instructions"),
    revision: Number(form.get("revision")),
  };
  if (member) {
    return enrollment.safeParse({
      name: member.name,
      repository: member.repository,
      senders: member.senders,
      policy: member.policy,
      sandbox: member.sandbox,
      active: member.active,
      ...changes,
    });
  }
  return enrollment.safeParse({
    name: form.get("name"),
    repository: form.get("repository"),
    senders: [
      ...new Set(
        (form.get("senders") ?? "")
          .trim()
          .toLowerCase()
          .split(/[\s,]+/),
      ),
    ],
    policy: form.get("policy"),
    ...changes,
    active: form.has("active"),
    sandbox: form.has("sandbox"),
  });
}
