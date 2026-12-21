import { eq } from "drizzle-orm";
import { db, routineJourneyTable, type RoutineJourney } from "@workspace/db";
import {
  ROUTINE_JOURNEY_FREE_DAYS,
  ROUTINE_JOURNEY_FREE_GENERATIONS,
  canGenerateRoutine,
  computeRoutineJourneyAccess,
  migrateLegacyRoutineUsage,
  normaliseRoutineCompletedDays,
  normaliseRoutineGenerations,
  type RoutineGenerationRecord,
  type RoutineJourneyAccess,
} from "@workspace/routine-journey";
import {
  getFeatureUsage,
  getOrCreateSubscription,
  isPremiumNow,
} from "./subscriptionService.js";
import { logger } from "../lib/logger.js";

export {
  ROUTINE_JOURNEY_FREE_DAYS,
  ROUTINE_JOURNEY_FREE_GENERATIONS,
  canGenerateRoutine,
} from "@workspace/routine-journey";

export interface RoutineJourneyStatusResponse {
  access: RoutineJourneyAccess;
  journeyDay: number;
  generationsCompleted: RoutineGenerationRecord[];
  generationsRemaining: number;
}

export async function ensureRoutineJourney(userId: string): Promise<RoutineJourney> {
  const [existing] = await db
    .select()
    .from(routineJourneyTable)
    .where(eq(routineJourneyTable.userId, userId))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(routineJourneyTable)
    .values({ userId })
    .returning();

  logger.info({ evt: "routine_journey.started", userId }, "Routine journey started");
  return created!;
}

function buildStatus(
  row: RoutineJourney,
  premium: boolean,
): RoutineJourneyStatusResponse {
  const completedDays = normaliseRoutineCompletedDays(row.completedDays);
  const generationsCompleted = normaliseRoutineGenerations(row.generationsCompleted);
  const access = computeRoutineJourneyAccess({
    isPremium: premium,
    completedDays,
    startedAt: row.startedAt,
  });
  const journeyDay = premium
    ? Math.min(completedDays.length + 1, ROUTINE_JOURNEY_FREE_DAYS)
    : access.currentDay;

  return {
    access,
    journeyDay,
    generationsCompleted,
    generationsRemaining: premium
      ? ROUTINE_JOURNEY_FREE_GENERATIONS
      : Math.max(0, ROUTINE_JOURNEY_FREE_GENERATIONS - access.generationsUsed),
  };
}

export async function getRoutineJourneyStatus(
  userId: string,
): Promise<RoutineJourneyStatusResponse> {
  const sub = await getOrCreateSubscription(userId);
  const premium = isPremiumNow(sub);
  const row = await ensureRoutineJourney(userId);
  const generations = normaliseRoutineGenerations(row.generationsCompleted);
  if (!premium && generations.length === 0) {
    const legacyCount = await getFeatureUsage(userId, "routine_generate");
    if (legacyCount > 0) {
      return syncLegacyRoutineUsage(userId);
    }
  }
  return buildStatus(row, premium);
}

/** Entitlements helper — maps journey state into feature usage counters. */
export async function getRoutineGenerateEntitlement(
  userId: string,
  premium: boolean,
): Promise<{ used: number; limit: number; locked: boolean }> {
  if (premium) {
    return {
      used: 0,
      limit: ROUTINE_JOURNEY_FREE_GENERATIONS,
      locked: false,
    };
  }
  const status = await getRoutineJourneyStatus(userId);
  const used = status.access.generationsUsed;
  return {
    used,
    limit: ROUTINE_JOURNEY_FREE_GENERATIONS,
    locked: status.access.isLocked || used >= ROUTINE_JOURNEY_FREE_GENERATIONS,
  };
}

export async function syncLegacyRoutineUsage(
  userId: string,
): Promise<RoutineJourneyStatusResponse> {
  const sub = await getOrCreateSubscription(userId);
  if (isPremiumNow(sub)) {
    return getRoutineJourneyStatus(userId);
  }

  const row = await ensureRoutineJourney(userId);
  const existingGenerations = normaliseRoutineGenerations(row.generationsCompleted);
  if (existingGenerations.length > 0) {
    return buildStatus(row, false);
  }

  const legacyCount = await getFeatureUsage(userId, "routine_generate");
  const migrated = migrateLegacyRoutineUsage(legacyCount);
  if (migrated.generationsCompleted.length === 0) {
    return buildStatus(row, false);
  }

  const journeyFinished =
    migrated.completedDays.length >= ROUTINE_JOURNEY_FREE_DAYS;
  const now = new Date();

  await db
    .update(routineJourneyTable)
    .set({
      completedDays: migrated.completedDays,
      currentDay: journeyFinished
        ? ROUTINE_JOURNEY_FREE_DAYS + 1
        : migrated.completedDays.length + 1,
      generationsCompleted: migrated.generationsCompleted,
      completedAt: journeyFinished ? now : null,
      updatedAt: now,
    })
    .where(eq(routineJourneyTable.userId, userId));

  logger.info(
    {
      evt: "routine_journey.legacy_sync",
      userId,
      generations: migrated.generationsCompleted.length,
    },
    "Migrated legacy routine generation usage",
  );

  const [updated] = await db
    .select()
    .from(routineJourneyTable)
    .where(eq(routineJourneyTable.userId, userId))
    .limit(1);
  return buildStatus(updated ?? row, false);
}

export async function assertRoutineCanGenerate(
  userId: string,
): Promise<
  | { ok: true; status: RoutineJourneyStatusResponse }
  | { ok: false; status: RoutineJourneyStatusResponse }
> {
  const status = await getRoutineJourneyStatus(userId);
  if (
    canGenerateRoutine({
      isPremium: status.access.isPremium,
      access: status.access,
    })
  ) {
    return { ok: true, status };
  }
  return { ok: false, status };
}

export type ReserveRoutineGenerationResult =
  | { ok: true; reserved: boolean; status: RoutineJourneyStatusResponse }
  | { ok: false; reserved: false; status: RoutineJourneyStatusResponse };

async function lockRoutineJourneyRow(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: string,
): Promise<RoutineJourney> {
  let [row] = await tx
    .select()
    .from(routineJourneyTable)
    .where(eq(routineJourneyTable.userId, userId))
    .limit(1)
    .for("update");
  if (row) return row;

  await tx
    .insert(routineJourneyTable)
    .values({ userId })
    .onConflictDoNothing({ target: routineJourneyTable.userId });

  [row] = await tx
    .select()
    .from(routineJourneyTable)
    .where(eq(routineJourneyTable.userId, userId))
    .limit(1)
    .for("update");
  if (!row) {
    throw new Error("routine_journey_lock_failed");
  }
  logger.info({ evt: "routine_journey.started", userId }, "Routine journey started");
  return row;
}

function rebuildCompletedDaysFromGenerations(
  generations: RoutineGenerationRecord[],
): number[] {
  const days = new Set<number>();
  for (const gen of generations) {
    if (
      typeof gen.journeyDay === "number" &&
      gen.journeyDay >= 1 &&
      gen.journeyDay <= ROUTINE_JOURNEY_FREE_DAYS
    ) {
      days.add(gen.journeyDay);
    }
  }
  return [...days].sort((a, b) => a - b);
}

/**
 * Atomically check + consume one free journey slot under row lock.
 * Call before generation starts (reserve-before-act). `reserved:true`
 * must be released on non-2xx so failed generates do not burn quota.
 */
export async function reserveRoutineGeneration(
  userId: string,
  childId: number,
  date: string,
): Promise<ReserveRoutineGenerationResult> {
  const sub = await getOrCreateSubscription(userId);
  if (isPremiumNow(sub)) {
    const status = await getRoutineJourneyStatus(userId);
    return { ok: true, reserved: false, status };
  }

  return db.transaction(async (tx) => {
    const row = await lockRoutineJourneyRow(tx, userId);
    const completedDays = normaliseRoutineCompletedDays(row.completedDays);
    const generationsCompleted = normaliseRoutineGenerations(row.generationsCompleted);
    const access = computeRoutineJourneyAccess({
      isPremium: false,
      completedDays,
      startedAt: row.startedAt,
    });

    const alreadyRecorded = generationsCompleted.some(
      (g) => g.childId === childId && g.date === date,
    );
    if (alreadyRecorded) {
      return { ok: true, reserved: false, status: buildStatus(row, false) };
    }

    if (access.isLocked) {
      return { ok: false, reserved: false, status: buildStatus(row, false) };
    }

    const journeyDay = access.currentDay;
    const now = new Date();
    const nextGeneration: RoutineGenerationRecord = {
      childId,
      date,
      journeyDay,
      completedAt: now.toISOString(),
    };
    const nextGenerations = [...generationsCompleted, nextGeneration];

    let nextCompletedDays = completedDays;
    if (!completedDays.includes(journeyDay)) {
      nextCompletedDays = [...completedDays, journeyDay].sort((a, b) => a - b);
    }

    const journeyFinished =
      nextCompletedDays.length >= ROUTINE_JOURNEY_FREE_DAYS;

    const [updated] = await tx
      .update(routineJourneyTable)
      .set({
        completedDays: nextCompletedDays,
        currentDay: journeyFinished ? ROUTINE_JOURNEY_FREE_DAYS + 1 : journeyDay + 1,
        generationsCompleted: nextGenerations,
        dayCompletedAt: {
          ...(typeof row.dayCompletedAt === "object" && row.dayCompletedAt
            ? row.dayCompletedAt
            : {}),
          [String(journeyDay)]: now.toISOString(),
        },
        completedAt: journeyFinished ? now : null,
        updatedAt: now,
      })
      .where(eq(routineJourneyTable.userId, userId))
      .returning();

    logger.info(
      {
        evt: journeyFinished
          ? "routine_journey.finished"
          : "routine_journey.generation_reserved",
        userId,
        day: journeyDay,
        childId,
        date,
      },
      journeyFinished
        ? "Routine free journey finished"
        : "Routine generation reserved",
    );

    return {
      ok: true,
      reserved: true,
      status: buildStatus(updated ?? row, false),
    };
  });
}

/** Undo a prior reserve after a failed generate (non-2xx). */
export async function releaseRoutineGeneration(
  userId: string,
  childId: number,
  date: string,
): Promise<void> {
  const sub = await getOrCreateSubscription(userId);
  if (isPremiumNow(sub)) return;

  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(routineJourneyTable)
      .where(eq(routineJourneyTable.userId, userId))
      .limit(1)
      .for("update");
    if (!row) return;

    const generationsCompleted = normaliseRoutineGenerations(row.generationsCompleted);
    const nextGenerations = generationsCompleted.filter(
      (g) => !(g.childId === childId && g.date === date),
    );
    if (nextGenerations.length === generationsCompleted.length) return;

    const nextCompletedDays = rebuildCompletedDaysFromGenerations(nextGenerations);
    const journeyFinished =
      nextCompletedDays.length >= ROUTINE_JOURNEY_FREE_DAYS;
    const now = new Date();
    const nextCurrentDay = journeyFinished
      ? ROUTINE_JOURNEY_FREE_DAYS + 1
      : Math.min(nextCompletedDays.length + 1, ROUTINE_JOURNEY_FREE_DAYS);

    const nextDayCompletedAt: Record<string, string> = {};
    const prev =
      typeof row.dayCompletedAt === "object" && row.dayCompletedAt
        ? row.dayCompletedAt
        : {};
    for (const day of nextCompletedDays) {
      const key = String(day);
      if (typeof prev[key] === "string") nextDayCompletedAt[key] = prev[key];
    }

    await tx
      .update(routineJourneyTable)
      .set({
        completedDays: nextCompletedDays,
        currentDay: nextCurrentDay,
        generationsCompleted: nextGenerations,
        dayCompletedAt: nextDayCompletedAt,
        completedAt: journeyFinished ? row.completedAt ?? now : null,
        updatedAt: now,
      })
      .where(eq(routineJourneyTable.userId, userId));

    logger.info(
      {
        evt: "routine_journey.generation_released",
        userId,
        childId,
        date,
      },
      "Routine generation reservation released after failed generate",
    );
  });
}

/** @deprecated Prefer reserveRoutineGeneration — kept for call-site clarity. */
export async function recordRoutineGeneration(
  userId: string,
  childId: number,
  date: string,
): Promise<RoutineJourneyStatusResponse> {
  const result = await reserveRoutineGeneration(userId, childId, date);
  return result.status;
}
