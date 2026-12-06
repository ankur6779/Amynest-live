/**
 * RevenueCat webhook claim decisions after an event_id conflict.
 *
 * The webhook INSERT claim commits *before* subscription apply (unlike Razorpay,
 * which claims + mutates in one TX). A failed or crashed first attempt leaves
 * processing_status = failed|pending; a blind "duplicate → 200" ACK then stops
 * RevenueCat retries and permanently drops INITIAL_PURCHASE / EXPIRATION / etc.
 */

export const RC_WEBHOOK_STALE_PENDING_MS = 2 * 60 * 1000;

export type RevenueCatWebhookDuplicateDecision =
  | "duplicate"
  | "reprocess"
  | "retry_later";

export function decideDuplicateRevenueCatWebhook(args: {
  processingStatus: string;
  receivedAtMs: number;
  nowMs: number;
  stalePendingMs?: number;
}): RevenueCatWebhookDuplicateDecision {
  const status = args.processingStatus.trim().toLowerCase();
  if (status === "processed" || status === "ignored") {
    return "duplicate";
  }
  if (status === "failed") {
    return "reprocess";
  }
  const staleMs = args.stalePendingMs ?? RC_WEBHOOK_STALE_PENDING_MS;
  if (status === "pending" && args.nowMs - args.receivedAtMs >= staleMs) {
    return "reprocess";
  }
  // Fresh pending: another worker is likely still applying — do not ACK.
  return "retry_later";
}
