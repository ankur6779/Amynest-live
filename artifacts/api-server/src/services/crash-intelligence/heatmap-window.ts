export type CrashHeatmapWindow = "24h" | "7d" | "30d";

/** UTC instant `now` minus the window length. Each window has its own start. */
export function crashHeatmapWindowStart(window: CrashHeatmapWindow, now = Date.now()): Date {
  const hours = window === "24h" ? 24 : window === "7d" ? 24 * 7 : 24 * 30;
  return new Date(now - hours * 60 * 60 * 1000);
}

export function crashTimestampIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
