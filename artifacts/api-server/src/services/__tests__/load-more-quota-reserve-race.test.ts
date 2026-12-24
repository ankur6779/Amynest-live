import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Keep in sync with learningLoadMoreService FREE_LOAD_MORE_LIFETIME / PREMIUM_LOAD_MORE_DAILY_CAP. */
const FREE_LOAD_MORE_LIFETIME = 1;
const PREMIUM_LOAD_MORE_DAILY_CAP = 20;

function readSrc(): string {
  return readFileSync(join(__dirname, "../learningLoadMoreService.ts"), "utf8");
}

/**
 * In-memory stand-in for usage_daily ON CONFLICT increment + refund.
 * Models the pre-fix check-then-act vs atomic reserve-then-check.
 */
class SimulatedLoadMoreQuota {
  count = 0;

  constructor(
    private readonly limit: number,
    private readonly mode: "racy" | "atomic",
  ) {}

  async reserve(): Promise<boolean> {
    if (this.mode === "racy") {
      const used = this.count;
      await new Promise((r) => setTimeout(r, 5));
      if (used >= this.limit) return false;
      this.count += 1;
      return true;
    }
    this.count += 1;
    if (this.count > this.limit) {
      this.count = Math.max(0, this.count - 1);
      return false;
    }
    return true;
  }
}

describe("learning load-more quota reserve race", () => {
  it("service still declares FREE lifetime-1 and PREMIUM daily-20 caps", () => {
    const src = readSrc();
    assert.match(src, /FREE_LOAD_MORE_LIFETIME\s*=\s*1/);
    assert.match(src, /PREMIUM_LOAD_MORE_DAILY_CAP\s*=\s*20/);
  });

  it("reserveLoadMoreQuota increments before comparing against limit", () => {
    const src = readSrc();
    const fnStart = src.indexOf("async function reserveLoadMoreQuota");
    assert.ok(fnStart >= 0);
    const fnBody = src.slice(fnStart, fnStart + 1200);
    const incAt = fnBody.indexOf("incrementLoadMoreUsage");
    const cmpAt = fnBody.indexOf("newCount > limit");
    assert.ok(incAt >= 0, "must call incrementLoadMoreUsage");
    assert.ok(cmpAt >= 0, "must compare newCount > limit");
    assert.ok(incAt < cmpAt, "increment must happen before overshoot check");
    assert.match(fnBody, /refundLoadMoreQuota/);
    assert.doesNotMatch(
      fnBody.slice(0, incAt),
      /await getLoadMoreUsage\(/,
      "must not check-then-act on a stale getLoadMoreUsage read",
    );
  });

  it("racy check-then-act remints FREE lifetime-1 under concurrency", async () => {
    const q = new SimulatedLoadMoreQuota(FREE_LOAD_MORE_LIFETIME, "racy");
    const results = await Promise.all(
      Array.from({ length: 4 }, () => q.reserve()),
    );
    assert.equal(results.filter(Boolean).length, 4);
    assert.equal(q.count, 4);
  });

  it("atomic reserve-then-check admits only FREE lifetime-1 under concurrency", async () => {
    const q = new SimulatedLoadMoreQuota(FREE_LOAD_MORE_LIFETIME, "atomic");
    const results = await Promise.all(
      Array.from({ length: 4 }, () => q.reserve()),
    );
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(q.count, 1);
  });

  it("atomic reserve-then-check admits only PREMIUM daily cap under concurrency", async () => {
    const q = new SimulatedLoadMoreQuota(PREMIUM_LOAD_MORE_DAILY_CAP, "atomic");
    q.count = PREMIUM_LOAD_MORE_DAILY_CAP - 1;
    const results = await Promise.all(
      Array.from({ length: 8 }, () => q.reserve()),
    );
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(q.count, PREMIUM_LOAD_MORE_DAILY_CAP);
  });
});
