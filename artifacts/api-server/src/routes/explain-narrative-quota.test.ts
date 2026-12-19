/**
 * FREE ai_query must gate explain withNarrative before OpenAI enqueue.
 * Rule-based explain (withNarrative:false) stays ungated.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import {
  db,
  childrenTable,
  subscriptionsTable,
  usageDailyTable,
} from "@workspace/db";
import { isDbIntegrationAvailable } from "../test/db-integration.js";
import { FREE_FEATURE_LIMITS } from "../services/subscriptionService.js";

const dbIntegrationOk = await isDbIntegrationAvailable();

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

async function seedFreeUser(userId: string): Promise<void> {
  await db.insert(subscriptionsTable).values({
    userId,
    plan: "free",
    status: "free",
    provider: "none",
  });
}

async function clearUser(userId: string): Promise<void> {
  await db.delete(usageDailyTable).where(eq(usageDailyTable.userId, userId));
  await db.delete(subscriptionsTable).where(eq(subscriptionsTable.userId, userId));
  await db.delete(childrenTable).where(eq(childrenTable.userId, userId));
}

async function setAiQueryUsage(userId: string, used: number): Promise<void> {
  await db.insert(usageDailyTable).values({
    userId,
    feature: "ai_query",
    day: todayUtc(),
    count: used,
  });
}

async function readAiQueryUsage(userId: string): Promise<number> {
  const rows = await db
    .select({ count: usageDailyTable.count })
    .from(usageDailyTable)
    .where(
      and(
        eq(usageDailyTable.userId, userId),
        eq(usageDailyTable.feature, "ai_query"),
        eq(usageDailyTable.day, todayUtc()),
      ),
    )
    .limit(1);
  return rows[0]?.count ?? 0;
}

describe("explain narrative ai_query gate", { skip: !dbIntegrationOk }, () => {
  const FREE_USER = `explain-quota-${randomUUID()}`;
  let baseUrl: string;
  let server: ReturnType<express.Express["listen"]>;

  before(async () => {
    await seedFreeUser(FREE_USER);

    const noopLog = {
      info: () => {},
      warn: () => {},
      error: () => {},
      debug: () => {},
      trace: () => {},
      fatal: () => {},
      child: () => noopLog,
    };

    const app = express();
    app.use(express.json());
    app.use((req: Request, _res: Response, next: NextFunction) => {
      req.firebaseAuth = {
        userId: FREE_USER,
        email: null,
        emailVerified: false,
        phoneNumber: null,
        name: null,
        picture: null,
      };
      (req as unknown as { log: typeof noopLog }).log = noopLog;
      next();
    });

    const { default: explainRouter } = await import("./explain.js");
    app.use(explainRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await clearUser(FREE_USER);
  });

  it("withNarrative:false still works when ai_query exhausted", async () => {
    await db.delete(usageDailyTable).where(eq(usageDailyTable.userId, FREE_USER));
    await setAiQueryUsage(FREE_USER, FREE_FEATURE_LIMITS.ai_query);

    const res = await fetch(`${baseUrl}/explain/routine`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: { mood: "happy" },
        withNarrative: false,
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { summary?: string; factors?: unknown[] };
    assert.ok(body.summary);
    assert.ok(Array.isArray(body.factors) && body.factors.length > 0);
    assert.equal(await readAiQueryUsage(FREE_USER), FREE_FEATURE_LIMITS.ai_query);
  });

  it("withNarrative:true 402s when ai_query exhausted (no remint)", async () => {
    await db.delete(usageDailyTable).where(eq(usageDailyTable.userId, FREE_USER));
    await setAiQueryUsage(FREE_USER, FREE_FEATURE_LIMITS.ai_query);

    const res = await fetch(`${baseUrl}/explain/routine`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: { mood: "happy" },
        withNarrative: true,
      }),
    });
    assert.equal(res.status, 402);
    const body = (await res.json()) as { error: string; feature: string };
    assert.equal(body.error, "feature_locked");
    assert.equal(body.feature, "ai_query");
    // Gate reserves then refunds on lock — usage must not climb past the free cap.
    assert.equal(await readAiQueryUsage(FREE_USER), FREE_FEATURE_LIMITS.ai_query);

    const meal = await fetch(`${baseUrl}/explain/meal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: { mealType: "lunch", dietType: "veg" },
        withNarrative: true,
      }),
    });
    assert.equal(meal.status, 402);
    assert.equal(await readAiQueryUsage(FREE_USER), FREE_FEATURE_LIMITS.ai_query);
  });
});
