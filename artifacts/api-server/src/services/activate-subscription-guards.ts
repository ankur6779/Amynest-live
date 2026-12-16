/**
 * Guards for activateSubscription period writes.
 *
 * Open #241 refuses same-providerSubscriptionId period regression.
 * A second live Razorpay subscription id (upgrade without canceling the old
 * sub, double checkout, delayed charged for an abandoned id) can still arrive
 * with a shorter future periodEnd and, on main, unconditionally overwrite the
 * longer paid window. This guard closes that cross-id hole.
 */

export type ActivatePeriodGuardRow = {
  status: string | null | undefined;
  providerSubscriptionId: string | null | undefined;
  currentPeriodEnd: Date | null | undefined;
};

/**
 * True when an activate write would bind a *different* provider subscription
 * id while shrinking an already-active paid currentPeriodEnd.
 */
export function shouldRefuseCrossIdActivatePeriodRegression(
  existing: ActivatePeriodGuardRow,
  opts: {
    providerSubscriptionId?: string | null;
    periodEnd?: Date | null;
  },
): boolean {
  if (existing.status !== "active") return false;
  const incomingId = opts.providerSubscriptionId ?? null;
  const existingId = existing.providerSubscriptionId ?? null;
  if (!incomingId || !existingId || incomingId === existingId) return false;
  const incomingEnd = opts.periodEnd ?? null;
  const existingEnd = existing.currentPeriodEnd ?? null;
  if (!incomingEnd || !existingEnd) return false;
  return incomingEnd.getTime() < existingEnd.getTime();
}
