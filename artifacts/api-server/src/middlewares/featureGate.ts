import type { Request, Response, NextFunction } from "express";
import { and, eq } from "drizzle-orm";
import { getAuth } from "../lib/auth";
import { logger } from "../lib/logger.js";
import { db, routinesTable } from "@workspace/db";
import {
  getOrCreateSubscription,
  isPremiumNow,
  incrementFeatureUsage,
  FREE_FEATURE_LIMITS,
  nextResetAtFor,
  type FeatureKey,
} from "../services/subscriptionService.js";

/**
 * Generic per-feature lifetime gate. Same atomic reserve-then-check
 * strategy as `aiUsageGate`, but parameterised so the same middleware
 * powers the Global Paywall: routine generation, behavior log, Amy AI,
 * etc. Premium users bypass entirely.
 *
 * On exceed: returns 402 with a structured payload the frontend can use
 * to open the paywall modal:
 *   { error: "feature_locked", feature, message, limit, used }
 */
/**
 * Routine generation gate — premium bypass; regenerating a saved child+date
 * does not burn a free slot; otherwise atomically reserves one of the 3 free
 * journey slots before the handler runs (reserve-before-act). Failed generates
 * release the reservation so quota is not burned on 4xx/5xx.
 */
export function routineGenerateGate() {
  return async function routineGenerateGateMw(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const userId = getAuth(req).userId;
      if (!userId) {
        res.status(401).json({ error: "unauthorized" });
        return;
      }
      const sub = await getOrCreateSubscription(userId);
      if (isPremiumNow(sub)) {
        next();
        return;
      }

      const body = req.body as { childId?: number; date?: string } | undefined;
      if (typeof body?.childId === "number" && typeof body?.date === "string") {
        const existing = await db
          .select({ id: routinesTable.id })
          .from(routinesTable)
          .where(
            and(
              eq(routinesTable.childId, body.childId),
              eq(routinesTable.date, body.date),
            ),
          )
          .limit(1);
        if (existing.length > 0) {
          next();
          return;
        }
      }

      if (typeof body?.childId !== "number" || typeof body?.date !== "string") {
        res.status(400).json({
          error: "invalid_body",
          message: "childId and date are required for free routine generation.",
        });
        return;
      }

      const { reserveRoutineGeneration, releaseRoutineGeneration } = await import(
        "../services/routineJourneyService.js"
      );
      const reserve = await reserveRoutineGeneration(
        userId,
        body.childId,
        body.date,
      );
      if (!reserve.ok) {
        res.status(402).json({
          error: "routine_locked",
          feature: "routine_generate",
          message:
            "You've used all 3 free routine generations. Upgrade for unlimited routines.",
          limit: reserve.status.access.generationsTotal,
          used: reserve.status.access.generationsUsed,
          access: reserve.status.access,
        });
        return;
      }

      const reserved = reserve.reserved;
      const reservedChildId = body.childId;
      const reservedDate = body.date;
      const origEnd = res.end.bind(res);
      let settled = false;
      res.end = function (...args: unknown[]) {
        if (!settled) {
          settled = true;
          if (
            reserved &&
            (res.statusCode < 200 || res.statusCode >= 300)
          ) {
            void releaseRoutineGeneration(
              userId,
              reservedChildId,
              reservedDate,
            ).catch(() => undefined);
          }
        }
        // @ts-expect-error - express.end has multiple overloads
        return origEnd(...args);
      };
      next();
      return;
    } catch (err) {
      const body = req.body as { childId?: number; date?: string } | undefined;
      logger.error(
        {
          evt: "routine.generate_gate_failed_closed",
          userId: getAuth(req).userId,
          childId: body?.childId,
          date: body?.date,
          message: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? err.stack : undefined,
        },
        "Routine generation gate failed; denying generation",
      );
      res.status(503).json({
        error: "routine_locked",
        feature: "routine_generate",
        decision: "UNKNOWN",
        message: "Entitlement could not be verified. Routine generation is denied.",
      });
    }
  };
}

export async function applyFeatureGate(
  req: Request,
  res: Response,
  feature: FeatureKey,
  next: NextFunction,
): Promise<void> {
  const userId = getAuth(req).userId;
  if (!userId) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const sub = await getOrCreateSubscription(userId);
  if (isPremiumNow(sub)) {
    next();
    return;
  }

  const limit = FREE_FEATURE_LIMITS[feature];
  const newCount = await incrementFeatureUsage(userId, feature, 1);
  if (newCount === 1) {
    const auth = getAuth(req);
    void import("../services/referralService.js")
      .then(({ tryMarkReferralValidForUser }) =>
        tryMarkReferralValidForUser(userId, {
          emailVerified: auth.emailVerified,
          phoneNumber: auth.phoneNumber,
        }),
      )
      .catch(() => undefined);
  }
  if (newCount > limit) {
    await incrementFeatureUsage(userId, feature, -1).catch(() => undefined);
    if (feature === "infant_ai_query") {
      void import("../services/infantAnalyticsIngestService.js")
        .then(({ persistInfantProductAnalyticsEvent }) =>
          persistInfantProductAnalyticsEvent({
            userId,
            event: "infant_ai_quota_reached",
            properties: { limit, used: limit },
          }),
        )
        .catch(() => undefined);
    }
    const resetsAt = nextResetAtFor(feature);
    res.status(402).json({
      error: "feature_locked",
      feature,
      message: resetsAt
        ? "Daily limit reached. Upgrade for unlimited access."
        : "Free trial used. Upgrade to unlock unlimited access.",
      limit,
      used: limit,
      resetsAt,
    });
    return;
  }

  const origEnd = res.end.bind(res);
  let settled = false;
  res.end = function (...args: unknown[]) {
    if (!settled) {
      settled = true;
      if (res.statusCode < 200 || res.statusCode >= 300) {
        void incrementFeatureUsage(userId, feature, -1).catch(() => undefined);
      }
    }
    // @ts-expect-error - express.end has multiple overloads
    return origEnd(...args);
  };
  next();
}

export function featureGate(feature: FeatureKey) {
  return async function featureGateMw(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      await applyFeatureGate(req, res, feature, next);
    } catch (err) {
      logger.error(
        {
          evt: "feature.gate_failed_closed",
          feature,
          userId: getAuth(req).userId,
          message: err instanceof Error ? err.message : String(err),
        },
        "Feature gate failed; denying premium/quota bypass",
      );
      if (!res.headersSent) {
        res.status(503).json({
          error: "feature_locked",
          feature,
          decision: "UNKNOWN",
          message: "Entitlement could not be verified. Access is denied.",
        });
      }
    }
  };
}
