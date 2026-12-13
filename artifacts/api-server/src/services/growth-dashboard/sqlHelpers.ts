import { sql } from "drizzle-orm";
import { readErrorText, readPgCode } from "../../lib/pg-error.js";
import type { GrowthTimeRange } from "./types.js";

/** Exclude server-side device header noise from user-centric metrics. */
export const ANALYTICS_NOISE_FILTER = sql`event_name != 'device_header_missing'`;

/**
 * Numeric cast that ignores non-numeric duration_ms values.
 * A bare ::numeric throws and turns the whole dashboard request into a 500.
 */
export const SAFE_DURATION_MS_SQL =
  "CASE WHEN (props->>'duration_ms') ~ '^[0-9]+([.][0-9]+)?$' THEN (props->>'duration_ms')::numeric ELSE NULL END";

/**
 * Earliest timestamp a dashboard query must read to keep DAU, previous-period,
 * WAU, and MAU filters identical. Does not apply to first-ever-event queries.
 */
export function analyticsCoverageStart(range: {
  previousStart: Date;
  end: Date;
}): Date {
  const mauStart = new Date(range.end.getTime() - 30 * 24 * 60 * 60 * 1000);
  return range.previousStart.getTime() <= mauStart.getTime()
    ? range.previousStart
    : mauStart;
}

export function rangeFilter(column: ReturnType<typeof sql>, range: GrowthTimeRange) {
  return sql`${column} >= ${range.start.toISOString()}::timestamptz AND ${column} <= ${range.end.toISOString()}::timestamptz`;
}

export function previousRangeFilter(column: ReturnType<typeof sql>, range: GrowthTimeRange) {
  return sql`${column} >= ${range.previousStart.toISOString()}::timestamptz AND ${column} <= ${range.previousEnd.toISOString()}::timestamptz`;
}

export function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : 100;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export function pctRate(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export type GrowthQueryFailureKind = "invalid_numeric" | "query_failed";

/**
 * Classify a dashboard query failure without returning SQL or row values.
 * 22P02 is the fast numeric-cast failure. Other SQLSTATE codes stay generic.
 */
export function classifyGrowthQueryError(err: unknown): {
  kind: GrowthQueryFailureKind;
  pgCode?: string;
} {
  const pgCode = readPgCode(err);
  const message = readErrorText(err);
  if (pgCode === "22P02" || /invalid input syntax for type numeric/i.test(message)) {
    return { kind: "invalid_numeric", pgCode };
  }
  return { kind: "query_failed", pgCode };
}

export function toNum(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function rowNum(row: Record<string, unknown>, key: string): number {
  return toNum(row[key]);
}
