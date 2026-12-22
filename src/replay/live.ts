import type { Entry } from "../journal.ts";
import type { Trace } from "./trace.ts";

import { fresh } from "./fresh.ts";
import { workspace } from "./workspace.ts";

export { allowance } from "./fresh.ts";

export function live(
  t: Trace,
  options: Omit<Parameters<typeof fresh>[1], "workspace" | "record"> & {
    directory: string;
    events: Entry[];
  },
) {
  return fresh(t, {
    ...options,
    record: (event) => {
      options.events.push(event);
    },
    workspace: (start, base) => workspace(options.directory, start, base),
  });
}
