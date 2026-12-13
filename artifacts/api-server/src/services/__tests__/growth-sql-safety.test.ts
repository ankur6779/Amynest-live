import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SAFE_DURATION_MS_SQL, analyticsCoverageStart, classifyGrowthQueryError } from "../growth-dashboard/sqlHelpers.js";

describe("growth dashboard read safety", () => {
  it("casts duration_ms only after a numeric check", () => {
    assert.match(SAFE_DURATION_MS_SQL, /^CASE WHEN/);
    assert.match(SAFE_DURATION_MS_SQL, /ELSE NULL END$/);
    assert.doesNotMatch(SAFE_DURATION_MS_SQL, /^\(props->>'duration_ms'\)::numeric$/);
  });

  it("covers the 30-day MAU lookback when the previous window is shorter", () => {
    const end = new Date("2026-12-06T00:00:00.000Z");
    const start = analyticsCoverageStart({
      previousStart: new Date("2026-11-29T00:00:00.000Z"),
      end,
    });
    assert.equal(start.toISOString(), "2026-11-06T00:00:00.000Z");
  });

  it("keeps an older previous window when it starts before the MAU lookback", () => {
    const end = new Date("2026-12-06T00:00:00.000Z");
    const previousStart = new Date("2026-10-01T00:00:00.000Z");
    const start = analyticsCoverageStart({ previousStart, end });
    assert.equal(start.toISOString(), previousStart.toISOString());
  });

  it("names a numeric cast failure without returning the query", () => {
    const err = Object.assign(new Error("Failed query: select secret"), {
      cause: { code: "22P02", message: "invalid input syntax for type numeric: \"slow\"" },
    });
    const classified = classifyGrowthQueryError(err);
    assert.equal(classified.kind, "invalid_numeric");
    assert.equal(classified.pgCode, "22P02");
    assert.equal(JSON.stringify(classified).includes("secret"), false);
    assert.equal(JSON.stringify(classified).includes("slow"), false);
  });

  it("keeps an unknown query failure generic", () => {
    const classified = classifyGrowthQueryError(Object.assign(new Error("connection reset"), { code: "08006" }));
    assert.equal(classified.kind, "query_failed");
    assert.equal(classified.pgCode, "08006");
  });
});
