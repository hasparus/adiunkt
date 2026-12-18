import assert from "node:assert/strict";
import test from "node:test";

import { escalationReason } from "../src/admin.ts";

const items = (n: number) => 'slug: "sku",'.repeat(n);

test("ordinary edits and category removals stay local, catastrophic losses escalate", () => {
  const before = items(10);
  for (const n of [12, 10, 9, 7, 3])
    assert.equal(escalationReason("routine", before, items(n), "home", "product"), undefined);
  for (const after of [items(2), "", null])
    assert.ok(escalationReason("routine", before, after, "home", "product"));
  assert.ok(escalationReason("routine", before, before, null, "product"));
  assert.ok(escalationReason("routine", before, before, "home", " "));
  for (const risk of ["data", "security", "catalog", "site"] as const)
    assert.ok(escalationReason(risk, before, before, "home", "product"));
});
