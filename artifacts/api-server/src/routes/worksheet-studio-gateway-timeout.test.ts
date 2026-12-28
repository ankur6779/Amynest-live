import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

function readSrc(rel: string): string {
  return readFileSync(join(here, rel), "utf8");
}

/**
 * Regression: POST /api/worksheet-studio/generate uses aiUsageGate (charge-then-refund
 * on non-2xx). An explicit waitMs longer than the request gateway timeout causes 504
 * while worksheet.generate OpenAI continues; client fetchWithRetry retries 5xx and
 * remints FREE daily ai_query.
 */
describe("worksheet-studio generate gateway timeout remint guard", () => {
  it("lists /api/worksheet-studio/ as a long-running path (not default 5s)", () => {
    const timeoutMw = readSrc("../middlewares/request-timeout.ts");
    assert.match(timeoutMw, /LONG_RUNNING_PATH_PREFIXES/);
    assert.match(timeoutMw, /"\/api\/worksheet-studio\/"/);
  });

  it("generate does not sync-wait past gateway (waitMs 0 → 202 + client poll)", () => {
    const route = readSrc("./worksheet-studio.ts");
    assert.match(route, /\/worksheet-studio\/generate/);
    assert.match(route, /aiUsageGate/);
    assert.match(route, /type:\s*"worksheet\.generate"/);
    assert.match(route, /waitMs:\s*0/);
    assert.doesNotMatch(route, /waitMs:\s*90_000/);
  });

  it("client generate path polls async job results after 2xx/202", () => {
    const client = readSrc(
      "../../../kidschedule/src/features/worksheet-studio/use-worksheet-ai.ts",
    );
    assert.match(client, /\/api\/worksheet-studio\/generate/);
    assert.match(client, /readResolvedApiJson/);
    assert.match(client, /fetchWithRetry/);
  });
});
