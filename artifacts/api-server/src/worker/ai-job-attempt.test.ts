import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isFinalAiJobAttempt,
  resolveAiJobAttemptContext,
} from "./ai-job-attempt.js";

const here = dirname(fileURLToPath(import.meta.url));

describe("ai-job-attempt — BullMQ retry terminal status", () => {
  it("treats BullMQ attemptsMade 0 as first of maxAttempts", () => {
    const ctx = resolveAiJobAttemptContext(0, 3);
    assert.equal(ctx.attempt, 1);
    assert.equal(ctx.maxAttempts, 3);
    assert.equal(isFinalAiJobAttempt(ctx), false);
  });

  it("marks only the last attempt as final", () => {
    assert.equal(isFinalAiJobAttempt(resolveAiJobAttemptContext(1, 3)), false);
    assert.equal(isFinalAiJobAttempt(resolveAiJobAttemptContext(2, 3)), true);
    assert.equal(isFinalAiJobAttempt(resolveAiJobAttemptContext(0, 1)), true);
  });

  it("defaults invalid maxAttempts to 3 and clamps made >= 0", () => {
    assert.deepEqual(resolveAiJobAttemptContext(undefined, undefined), {
      attempt: 1,
      maxAttempts: 3,
    });
    assert.deepEqual(resolveAiJobAttemptContext(-2, 0), {
      attempt: 1,
      maxAttempts: 3,
    });
  });

  it("worker wires attempt context into processAiJob (source contract)", () => {
    const workerSrc = readFileSync(join(here, "bullmq-worker.ts"), "utf8");
    assert.match(workerSrc, /resolveAiJobAttemptContext\(job\.attemptsMade/);
    assert.match(workerSrc, /processAiJob\(\s*job\.data,\s*resolveAiJobAttemptContext/);

    const serviceSrc = readFileSync(join(here, "ai-service.ts"), "utf8");
    assert.match(serviceSrc, /isFinalAiJobAttempt/);
    assert.match(serviceSrc, /ai_worker\.job_failed_retrying/);
    assert.match(serviceSrc, /ai_worker\.job_timeout_retrying/);
    assert.match(
      serviceSrc,
      /keeping non-terminal status for BullMQ retry/,
    );
  });
});
