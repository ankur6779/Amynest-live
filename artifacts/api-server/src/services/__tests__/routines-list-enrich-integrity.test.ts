import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "../../../../..");

function readRepoFile(path: string): string {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

/**
 * Regression: list backfill must not clobber parent-edited routines or stale snapshots.
 */
describe("GET /routines list-enrich integrity", () => {
  it("does not enqueue enrich for customized routines", () => {
    const src = readRepoFile("artifacts/api-server/src/routes/routines.ts");
    const loop = src.slice(src.indexOf("for (const r of results)"), src.indexOf("res.json(", src.indexOf("for (const r of results)")));
    const customizedIdx = loop.indexOf("customized");
    const enqueueIdx = loop.indexOf("enqueueAiJob");
    assert.ok(customizedIdx >= 0 && enqueueIdx > customizedIdx, "customized guard must precede enqueue");
    assert.match(loop, /\.customized\)\s*continue/);
  });

  it("worker reloads DB row and refuses customized overwrite", () => {
    const handler = readRepoFile("artifacts/api-server/src/services/ai-handlers/index.ts");
    const block = handler.slice(
      handler.indexOf('case "routines.enrich_meals"'),
      handler.indexOf('case "spelling.ai_generate"'),
    );
    assert.match(block, /row\.customized/);
    assert.match(block, /currentItems/);
    assert.match(block, /eq\(routinesTable\.customized, false\)/);
    assert.doesNotMatch(block, /enrichMealOptionsWithAi\(p\.items/);
  });
});