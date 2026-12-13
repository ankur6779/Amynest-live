/**
 * Process-local idempotency for analytics retries.
 *
 * A lost HTTP response makes the client send the same event id again.
 * Remembering accepted ids stops that retry from inserting a second row
 * while this API process stays up. Durable uniqueness still requires
 * migration 0052 (analytics_events.event_id) on the database. This module
 * does not write that column by itself.
 */

const claimedIds: string[] = [];
const claimedSet = new Set<string>();
const MAX_CLAIMED = 5000;

export function normalizeAnalyticsEventId(value: string | undefined): string | null {
  const id = value?.trim() ?? "";
  if (id.length < 8 || id.length > 128) return null;
  if (!/^[A-Za-z0-9:_-]+$/.test(id)) return null;
  return id;
}

export function wasAnalyticsEventIdClaimed(eventId: string | null): boolean {
  if (!eventId) return false;
  return claimedSet.has(eventId);
}

export function rememberAnalyticsEventId(eventId: string | null): void {
  if (!eventId || claimedSet.has(eventId)) return;
  claimedSet.add(eventId);
  claimedIds.push(eventId);
  if (claimedIds.length > MAX_CLAIMED) {
    const oldest = claimedIds.shift();
    if (oldest) claimedSet.delete(oldest);
  }
}

export function resetAnalyticsEventIdClaims(): void {
  claimedIds.length = 0;
  claimedSet.clear();
}
