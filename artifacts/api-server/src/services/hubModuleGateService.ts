import {
  getUserFeatureStatus,
  isTrackedFeature,
  type ParentHubFeatureId,
} from "./featureUsageService.js";
import {
  isPremiumAuthorized,
  resolveEntitlementDecision,
} from "./entitlement-authorization.js";
import {
  ensureHubJourney,
  getExistingHubJourneyForAuth,
  isHubJourneyFeatureLocked,
} from "./parentHubJourneyService.js";

/** Mirrors client `MAX_FREE_HUB_TILE_OPENS` in kidschedule feature-usage-limits.ts */
const MAX_FREE_HUB_TILE_OPENS = 2;

export type HubModuleGateResult =
  | { ok: true }
  | {
      ok: false;
      status: 402 | 403;
      error: "hub_feature_locked" | "premium_required";
      feature: string;
      reason: "journey_locked" | "quota_exhausted" | "entitlement_unknown";
      limit?: number;
      used?: number;
      message: string;
    };

function maxFreeOpens(featureId: string): number {
  return featureId.startsWith("hub_") ? MAX_FREE_HUB_TILE_OPENS : 1;
}

function evaluateExistingJourney(
  featureId: ParentHubFeatureId,
  journey: NonNullable<
    Awaited<ReturnType<typeof getExistingHubJourneyForAuth>>
  >,
): HubModuleGateResult {
  if (journey.access.isFreePeriod) return { ok: true };
  if (
    !isHubJourneyFeatureLocked(
      featureId,
      journey.access,
      journey.bonusUnlocks,
    )
  ) {
    return { ok: true };
  }
  return {
    ok: false,
    status: 402,
    error: "hub_feature_locked",
    feature: featureId,
    reason: "journey_locked",
    message: "Upgrade to continue using this learning module.",
  };
}

/**
 * Server-side mirror of kidschedule `useHubModuleGate` + Parent Hub `isHubLocked`.
 * Premium bypass → hub journey free period → bonus unlock → legacy tile quota.
 *
 * Missing journey rows are created on first gated access so direct API callers
 * cannot keep the legacy tile-quota fallthrough forever by skipping
 * GET /hub-journey/status and POST /feature-usage/track.
 */
export async function assertHubModuleAccess(
  userId: string,
  featureId: ParentHubFeatureId,
  childId?: number | null,
): Promise<HubModuleGateResult> {
  if (!isTrackedFeature(featureId)) {
    return {
      ok: false,
      status: 402,
      error: "hub_feature_locked",
      feature: featureId,
      reason: "quota_exhausted",
      message: "Unknown hub feature.",
    };
  }

  const entitlement = await resolveEntitlementDecision(userId);
  if (entitlement.decision === "UNKNOWN") {
    return {
      ok: false,
      status: 403,
      error: "premium_required",
      feature: featureId,
      reason: "entitlement_unknown",
      message: "Entitlement could not be verified. Premium access is denied.",
    };
  }
  if (isPremiumAuthorized(entitlement)) return { ok: true };

  // Journey is per-user. Never skip this check when childId is omitted —
  // that was an expired-trial API bypass.
  let existingJourney = await getExistingHubJourneyForAuth(userId, false);
  if (!existingJourney) {
    // Start the 3-day / 7-day clock on first gated hub API use. Only falls
    // through to legacy tile quota when the user still has no journey row
    // (typically: no child yet, so ensureHubJourney returns null).
    await ensureHubJourney(
      userId,
      typeof childId === "number" && Number.isFinite(childId)
        ? childId
        : undefined,
    );
    existingJourney = await getExistingHubJourneyForAuth(userId, false);
  }
  if (existingJourney) {
    return evaluateExistingJourney(featureId, existingJourney);
  }

  const statuses = await getUserFeatureStatus(userId);
  const row = statuses.find((f) => f.featureId === featureId);
  const used = row?.useCount ?? 0;
  const limit = maxFreeOpens(featureId);
  if (used >= limit) {
    return {
      ok: false,
      status: 402,
      error: "hub_feature_locked",
      feature: featureId,
      reason: "quota_exhausted",
      limit,
      used,
      message: "Free trial used. Upgrade to unlock unlimited access.",
    };
  }

  return { ok: true };
}

export function hubModuleGateFailureBody(
  gate: Extract<HubModuleGateResult, { ok: false }>,
): Record<string, unknown> {
  return {
    error: gate.error,
    feature: gate.feature,
    reason: gate.reason,
    message: gate.message,
    ...(gate.limit != null ? { limit: gate.limit, used: gate.used } : {}),
  };
}
