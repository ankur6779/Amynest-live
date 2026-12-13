/**
 * Validates and persists product analytics events into the unified
 * analytics_events spine. Every event is checked against
 * @workspace/analytics-taxonomy; malformed events are dropped and counted
 * for data-quality monitoring.
 *
 * Pure measurement — this path never influences routine generation.
 */
import { db, analyticsEventsTable, type InsertAnalyticsEvent } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import {
  validateAnalyticsEvent,
  ANALYTICS_MAX_PROPS_BYTES,
} from "@workspace/analytics-taxonomy";
import { logger } from "../lib/logger";
import {
  normalizeAnalyticsEventId,
  rememberAnalyticsEventId,
  wasAnalyticsEventIdClaimed,
} from "../lib/analytics-event-id.js";
import { readPgCode } from "../lib/pg-error.js";

export type RawAnalyticsEvent = {
  name: string;
  props?: Record<string, unknown>;
  sessionId?: string;
  clientTs?: string;
  platform?: string;
  appVersion?: string;
  eventId?: string;
};

export type AnalyticsIngestContext = {
  userId: string;
  platform?: string;
  appVersion?: string;
};

export type AnalyticsRejectionIssue = {
  name: string;
  reason: "unknown_event" | "invalid_props" | "too_large";
  paths: string[];
};

export type AnalyticsIngestSummary = {
  received: number;
  accepted: number;
  rejected: number;
  byReason: { unknown_event: number; invalid_props: number; too_large: number };
  /** Paths and codes only. Property values are not returned. */
  issues: AnalyticsRejectionIssue[];
};

/**
 * In-memory data-quality tally. Cheap, process-local, and good enough for
 * launch-stage monitoring (mirrors the client-logs buffer pattern). Surfaced
 * via the admin analytics readout.
 */
const quality = {
  since: Date.now(),
  accepted: 0,
  rejectedUnknownEvent: 0,
  rejectedInvalidProps: 0,
  rejectedTooLarge: 0,
  unknownEventNames: new Map<string, number>(),
  recentInvalidProps: [] as AnalyticsRejectionIssue[],
};

/** unknown until the first insert tells us whether migration 0052 is applied. */
let eventIdColumn: "unknown" | "present" | "absent" = "unknown";

function withoutEventId(row: InsertAnalyticsEvent): InsertAnalyticsEvent {
  if (!row.eventId) return row;
  const { eventId: _eventId, ...rest } = row;
  return rest;
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function toDateOrNull(iso: string | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** first_open is one row per user. A stored row makes a later copy a duplicate. */
export function shouldPersistFirstOpen(eventName: string, alreadyStored: boolean): boolean {
  return !(eventName === "first_open" && alreadyStored);
}

export async function ingestAnalyticsEvents(
  events: RawAnalyticsEvent[],
  ctx: AnalyticsIngestContext,
): Promise<AnalyticsIngestSummary> {
  const summary: AnalyticsIngestSummary = {
    received: events.length,
    accepted: 0,
    rejected: 0,
    byReason: { unknown_event: 0, invalid_props: 0, too_large: 0 },
    issues: [],
  };

  const rows: InsertAnalyticsEvent[] = [];
  let skipFirstOpen = false;
  if (events.some((ev) => ev.name === "first_open")) {
    const existing = await db
      .select({ id: analyticsEventsTable.id })
      .from(analyticsEventsTable)
      .where(
        and(
          eq(analyticsEventsTable.userId, ctx.userId),
          eq(analyticsEventsTable.eventName, "first_open"),
        ),
      )
      .limit(1);
    skipFirstOpen = existing.length > 0;
  }

  for (const ev of events) {
    if (!shouldPersistFirstOpen(ev.name, skipFirstOpen)) {
      continue;
    }
    const rawProps = ev.props ?? {};

    // Guard against oversized payloads before schema validation.
    let serializedSize = 0;
    try {
      serializedSize = JSON.stringify(rawProps).length;
    } catch {
      serializedSize = ANALYTICS_MAX_PROPS_BYTES + 1;
    }
    if (serializedSize > ANALYTICS_MAX_PROPS_BYTES) {
      summary.rejected++;
      summary.byReason.too_large++;
      quality.rejectedTooLarge++;
      continue;
    }

    const result = validateAnalyticsEvent(ev.name, rawProps);
    if (!result.valid) {
      summary.rejected++;
      if (result.reason === "unknown_event") {
        summary.byReason.unknown_event++;
        quality.rejectedUnknownEvent++;
        bump(quality.unknownEventNames, String(ev.name).slice(0, 64));
      } else {
        summary.byReason.invalid_props++;
        quality.rejectedInvalidProps++;
        const issue: AnalyticsRejectionIssue = {
          name: String(ev.name).slice(0, 64),
          reason: "invalid_props",
          paths: (result.errors ?? []).slice(0, 8),
        };
        summary.issues.push(issue);
        quality.recentInvalidProps.push(issue);
        if (quality.recentInvalidProps.length > 20) {
          quality.recentInvalidProps.splice(0, quality.recentInvalidProps.length - 20);
        }
        logger.warn(
          { evt: "analytics.invalid_props", eventName: issue.name, paths: issue.paths },
          "analytics event rejected for invalid props",
        );
      }
      continue;
    }

    const eventId = normalizeAnalyticsEventId(ev.eventId);
    if (eventId && wasAnalyticsEventIdClaimed(eventId)) {
      summary.accepted++;
      continue;
    }

    const row: InsertAnalyticsEvent = {
      userId: ctx.userId,
      childId: null,
      eventName: result.name,
      eventCategory: result.category,
      sessionId: ev.sessionId?.slice(0, 128) ?? null,
      props: result.props,
      platform: (ev.platform ?? ctx.platform)?.slice(0, 32) ?? null,
      appVersion: (ev.appVersion ?? ctx.appVersion)?.slice(0, 32) ?? null,
      clientTs: toDateOrNull(ev.clientTs),
    };
    if (eventId && eventIdColumn !== "absent") row.eventId = eventId;
    rows.push(row);
    if (result.name === "first_open") {
      skipFirstOpen = true;
    }
  }

  if (rows.length > 0) {
    const CHUNK = 50;
    let insertError: unknown = null;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const source = rows.slice(i, i + CHUNK);
      const chunk = source.map((row) =>
        eventIdColumn === "absent" ? withoutEventId(row) : row,
      );
      try {
        await db.insert(analyticsEventsTable).values(chunk);
        if (eventIdColumn === "unknown" && source.some((row) => row.eventId)) {
          eventIdColumn = "present";
        }
        for (const row of source) rememberAnalyticsEventId(row.eventId ?? null);
        summary.accepted += chunk.length;
        quality.accepted += chunk.length;
      } catch (err) {
        insertError = err;
        if (readPgCode(err) === "42703") eventIdColumn = "absent";
        for (const row of source) {
          const payload = eventIdColumn === "absent" ? withoutEventId(row) : row;
          try {
            await db.insert(analyticsEventsTable).values(payload);
            rememberAnalyticsEventId(row.eventId ?? null);
            summary.accepted += 1;
            quality.accepted += 1;
          } catch (rowErr) {
            const code = readPgCode(rowErr);
            if (code === "23505") {
              rememberAnalyticsEventId(row.eventId ?? null);
              summary.accepted += 1;
              quality.accepted += 1;
              continue;
            }
            if (code === "42703" && row.eventId) {
              eventIdColumn = "absent";
              try {
                await db.insert(analyticsEventsTable).values(withoutEventId(row));
                rememberAnalyticsEventId(row.eventId);
                summary.accepted += 1;
                quality.accepted += 1;
                continue;
              } catch (retryErr) {
                summary.rejected += 1;
                logger.warn(
                  { err: retryErr, evt: "analytics.row_insert_failed", eventName: row.eventName, userId: ctx.userId },
                  "analytics single-row insert failed",
                );
                continue;
              }
            }
            summary.rejected += 1;
            logger.warn(
              { err: rowErr, evt: "analytics.row_insert_failed", eventName: row.eventName, userId: ctx.userId },
              "analytics single-row insert failed",
            );
          }
        }
      }
    }
    if (summary.accepted === 0 && insertError) {
      logger.error(
        { err: insertError, evt: "analytics.ingest_failed", userId: ctx.userId, batchSize: rows.length },
        "analytics ingest insert failed for entire batch",
      );
      throw insertError;
    }
  }

  return summary;
}

export type AnalyticsQualitySnapshot = {
  sinceIso: string;
  accepted: number;
  rejected: { unknownEvent: number; invalidProps: number; tooLarge: number };
  invalidRate: number;
  topUnknownEventNames: Array<{ name: string; count: number }>;
  recentInvalidProps: AnalyticsRejectionIssue[];
};

export function getAnalyticsQuality(): AnalyticsQualitySnapshot {
  const rejected =
    quality.rejectedUnknownEvent +
    quality.rejectedInvalidProps +
    quality.rejectedTooLarge;
  const total = quality.accepted + rejected;
  const topUnknownEventNames = [...quality.unknownEventNames.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([name, count]) => ({ name, count }));

  return {
    sinceIso: new Date(quality.since).toISOString(),
    accepted: quality.accepted,
    rejected: {
      unknownEvent: quality.rejectedUnknownEvent,
      invalidProps: quality.rejectedInvalidProps,
      tooLarge: quality.rejectedTooLarge,
    },
    invalidRate: total === 0 ? 0 : Math.round((rejected / total) * 1000) / 1000,
    topUnknownEventNames,
    recentInvalidProps: quality.recentInvalidProps.slice(-20),
  };
}

/** Test/maintenance helper: reset the in-memory data-quality tally. */
export function resetAnalyticsQuality(): void {
  quality.since = Date.now();
  quality.accepted = 0;
  quality.rejectedUnknownEvent = 0;
  quality.rejectedInvalidProps = 0;
  quality.rejectedTooLarge = 0;
  quality.unknownEventNames.clear();
  quality.recentInvalidProps = [];
}
