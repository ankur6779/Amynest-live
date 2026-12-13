import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { crashHeatmapWindowStart } from "../crash-intelligence/heatmap-window.js";

describe("crash heatmap windows", () => {
  const now = Date.parse("2026-12-06T12:00:00.000Z");

  it("uses a distinct UTC start for 24h, 7d, and 30d", () => {
    const h24 = crashHeatmapWindowStart("24h", now);
    const d7 = crashHeatmapWindowStart("7d", now);
    const d30 = crashHeatmapWindowStart("30d", now);
    assert.equal(h24.toISOString(), "2026-12-05T12:00:00.000Z");
    assert.equal(d7.toISOString(), "2026-11-29T12:00:00.000Z");
    assert.equal(d30.toISOString(), "2026-11-06T12:00:00.000Z");
    assert.ok(d30.getTime() < d7.getTime());
    assert.ok(d7.getTime() < h24.getTime());
  });

  it("excludes a 25-hour-old event from 24h and includes it in 7d", () => {
    const event = Date.parse("2026-12-05T10:00:00.000Z");
    assert.ok(event < crashHeatmapWindowStart("24h", now).getTime());
    assert.ok(event >= crashHeatmapWindowStart("7d", now).getTime());
    assert.ok(event >= crashHeatmapWindowStart("30d", now).getTime());
  });

  it("keeps an 8-day-old event outside the 7d window and inside 30d", () => {
    const later = Date.parse("2026-12-13T01:25:00.000Z");
    const aged = Date.parse("2026-12-05T01:00:00.000Z");
    assert.ok(aged < crashHeatmapWindowStart("7d", later).getTime());
    assert.ok(aged >= crashHeatmapWindowStart("30d", later).getTime());
    assert.ok(aged < crashHeatmapWindowStart("24h", later).getTime());
  });
});
