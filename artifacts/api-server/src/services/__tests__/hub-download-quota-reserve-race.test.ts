import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Keep in sync with HUB_CONTENT_QUOTAS free daily caps. */
const FREE_DAILY_LIMIT = 2;

function readService(): string {
  return readFileSync(join(__dirname, "../hubDownloadQuotaService.ts"), "utf8");
}

function readRoute(name: "coloring" | "funsheets" | "worksheets"): string {
  return readFileSync(join(__dirname, `../../routes/${name}.ts`), "utf8");
}

/**
 * In-memory stand-in for ledger count-then-insert vs lock+count+insert.
 * Models concurrent FREE downloads of *different* fileIds near the daily cap.
 */
class SimulatedHubDownloadQuota {
  count = 0;
  limit: number;
  mode: "racy" | "atomic";
  private chain: Promise<void> = Promise.resolve();

  constructor(limit: number, mode: "racy" | "atomic") {
    this.limit = limit;
    this.mode = mode;
  }

  async reserve(): Promise<boolean> {
    if (this.mode === "racy") {
      const used = this.count;
      await new Promise((r) => setTimeout(r, 5));
      if (used >= this.limit) return false;
      this.count += 1;
      return true;
    }
    // Atomic: serialize then check (mirrors pg_advisory_xact_lock + recount).
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.chain;
    this.chain = prev.then(() => gate);
    await prev;
    try {
      if (this.count >= this.limit) return false;
      this.count += 1;
      return true;
    } finally {
      release();
    }
  }
}

describe("hub FREE download quota reserve race", () => {
  it("service uses advisory lock before count/insert", () => {
    const src = readService();
    assert.match(src, /pg_advisory_xact_lock/);
    assert.match(src, /reserveHubDownloadLedgerSlot/);
    const lockAt = src.indexOf("pg_advisory_xact_lock");
    const insertAt = src.indexOf(".insert(table)");
    assert.ok(lockAt >= 0 && insertAt > lockAt, "lock must precede insert");
  });

  it("coloring/funsheets/worksheets FREE path calls reserveHubDownloadLedgerSlot", () => {
    for (const name of ["coloring", "funsheets", "worksheets"] as const) {
      const src = readRoute(name);
      assert.match(
        src,
        /reserveHubDownloadLedgerSlot/,
        `${name} must reserve via hubDownloadQuotaService`,
      );
      assert.match(src, /if\s*\(\s*!paidWalletEnabled\s*\)/);
      // FREE branch must not check-then-act on a stale used >= dailyLimit.
      const freeBranch = src.slice(
        src.indexOf("if (!paidWalletEnabled)"),
        src.indexOf("const [existing]"),
      );
      assert.doesNotMatch(
        freeBranch,
        /used\s*>=\s*dailyLimit/,
        `${name} FREE branch must not use stale used >= dailyLimit`,
      );
    }
  });

  it("racy check-then-act remints FREE daily-2 under concurrency", async () => {
    const q = new SimulatedHubDownloadQuota(FREE_DAILY_LIMIT, "racy");
    q.count = FREE_DAILY_LIMIT - 1;
    const results = await Promise.all(
      Array.from({ length: 4 }, () => q.reserve()),
    );
    assert.equal(results.filter(Boolean).length, 4);
    assert.equal(q.count, FREE_DAILY_LIMIT - 1 + 4);
  });

  it("atomic lock+count+insert admits only remaining FREE daily slots", async () => {
    const q = new SimulatedHubDownloadQuota(FREE_DAILY_LIMIT, "atomic");
    q.count = FREE_DAILY_LIMIT - 1;
    const results = await Promise.all(
      Array.from({ length: 4 }, () => q.reserve()),
    );
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(q.count, FREE_DAILY_LIMIT);
  });
});
