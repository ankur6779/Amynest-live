/**
 * BullMQ retries must not publish a terminal Redis job status until the final
 * attempt. Otherwise HTTP waiters treat the first fail as done (502 → featureGate
 * refund) while later attempts can still complete — reminting freemium quotas.
 */
export type AiJobAttemptContext = {
  /** 1-based attempt currently running (BullMQ attemptsMade + 1). */
  attempt: number;
  /** Max attempts from job opts (queue default is 3). */
  maxAttempts: number;
};

export function resolveAiJobAttemptContext(
  attemptsMade: number | undefined,
  maxAttempts: number | undefined,
): AiJobAttemptContext {
  const max = Number.isFinite(maxAttempts) && (maxAttempts as number) > 0
    ? Math.floor(maxAttempts as number)
    : 3;
  const made = Number.isFinite(attemptsMade) && (attemptsMade as number) >= 0
    ? Math.floor(attemptsMade as number)
    : 0;
  return {
    attempt: made + 1,
    maxAttempts: max,
  };
}

export function isFinalAiJobAttempt(ctx: AiJobAttemptContext): boolean {
  return ctx.attempt >= ctx.maxAttempts;
}
