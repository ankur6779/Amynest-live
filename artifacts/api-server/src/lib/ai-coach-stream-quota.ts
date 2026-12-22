/**
 * Stream SSE opens with HTTP 200 before OpenAI work finishes, so featureGate
 * never refunds on abort. Only refund ai_query when the client disconnects
 * *before* we enqueue/start paid AI work. Refunding after enqueue remints the
 * FREE daily cap while the worker still burns OpenAI tokens.
 */
export function shouldRefundStreamAiQuota(opts: {
  planDelivered: boolean;
  aiWorkStarted: boolean;
}): boolean {
  return !opts.planDelivered && !opts.aiWorkStarted;
}
