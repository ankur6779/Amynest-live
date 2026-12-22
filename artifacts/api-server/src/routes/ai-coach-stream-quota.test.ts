/**
 * Regression: POST /ai-coach/stream opens SSE with 200 before the worker finishes,
 * so featureGate never refunds on client abort. Refunding ai_query after enqueue
 * remints FREE daily caps while OpenAI still runs.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { shouldRefundStreamAiQuota } from "../lib/ai-coach-stream-quota.js";

const __dir = dirname(fileURLToPath(import.meta.url));

describe("ai-coach stream ai_query refund policy", () => {
  it("refunds only when the plan was not delivered and AI work never started", () => {
    assert.equal(
      shouldRefundStreamAiQuota({ planDelivered: false, aiWorkStarted: false }),
      true,
    );
    assert.equal(
      shouldRefundStreamAiQuota({ planDelivered: false, aiWorkStarted: true }),
      false,
    );
    assert.equal(
      shouldRefundStreamAiQuota({ planDelivered: true, aiWorkStarted: false }),
      false,
    );
    assert.equal(
      shouldRefundStreamAiQuota({ planDelivered: true, aiWorkStarted: true }),
      false,
    );
  });

  it("stream handler marks aiWorkStarted before waiting on the job and gates refunds", () => {
    const src = readFileSync(join(__dir, "ai-coach.ts"), "utf8");
    assert.match(src, /router\.post\("\/ai-coach\/stream", infantCoachPreviewGate\(\), aiUsageGate/);
    assert.match(src, /import \{ shouldRefundStreamAiQuota \} from "\.\.\/lib\/ai-coach-stream-quota\.js"/);
    assert.match(src, /let aiWorkStarted = false/);
    assert.match(src, /aiWorkStarted = true/);
    assert.match(
      src,
      /shouldRefundStreamAiQuota\(\{\s*planDelivered,\s*aiWorkStarted\s*\}\)/,
    );
    // Must not refund on bare !planDelivered (the remint bug).
    assert.doesNotMatch(
      src,
      /if\s*\(\s*!planDelivered\s*&&\s*userId\s*\)\s*\{\s*void incrementAiUsage\(userId,\s*-1\)/,
    );
  });
});
