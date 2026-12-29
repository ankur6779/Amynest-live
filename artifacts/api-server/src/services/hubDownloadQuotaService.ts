import { and, eq, sql } from "drizzle-orm";
import {
  db,
  coloringDownloadsTable,
  funsheetDownloadsTable,
  worksheetDownloadsTable,
} from "@workspace/db";

/**
 * FREE (and non-wallet) hub PDF downloads used to check daily/lifetime counts
 * then insert in a separate round-trip. Concurrent POSTs for *different*
 * fileIds all saw used < limit and reminted past the paywall.
 *
 * This helper serializes per (hub, user, child) with a transaction advisory
 * lock, then re-counts and inserts atomically.
 */

export type HubDownloadKind = "coloring" | "funsheet" | "worksheet";

type HubDownloadTable =
  | typeof coloringDownloadsTable
  | typeof funsheetDownloadsTable
  | typeof worksheetDownloadsTable;

const TABLES: Record<HubDownloadKind, HubDownloadTable> = {
  coloring: coloringDownloadsTable,
  funsheet: funsheetDownloadsTable,
  worksheet: worksheetDownloadsTable,
};

export type HubDownloadReserveResult =
  | { status: "existing"; dailyUsed: number; lifetimeUsed: number }
  | {
      status: "lifetime_limit";
      dailyUsed: number;
      lifetimeUsed: number;
    }
  | { status: "daily_limit"; dailyUsed: number; lifetimeUsed: number }
  | {
      status: "inserted";
      id: number;
      dailyUsed: number;
      lifetimeUsed: number;
    };

export async function reserveHubDownloadLedgerSlot(opts: {
  kind: HubDownloadKind;
  userId: string;
  childId: number;
  fileId: string;
  fileName: string;
  dailyLimit: number;
  /** null = premium / no lifetime cap */
  lifetimeLimit: number | null;
}): Promise<HubDownloadReserveResult> {
  const table = TABLES[opts.kind];
  const lockKey = `hubdl:${opts.kind}:${opts.userId}:${opts.childId}`;

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const [dailyRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(table)
      .where(
        and(
          eq(table.userId, opts.userId),
          eq(table.childId, opts.childId),
          sql`(${table.downloadedAt} AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
        ),
      );
    const dailyUsed = dailyRow?.count ?? 0;

    const [lifeRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(table)
      .where(
        and(eq(table.userId, opts.userId), eq(table.childId, opts.childId)),
      );
    const lifetimeUsed = lifeRow?.count ?? 0;

    const [existing] = await tx
      .select({ id: table.id })
      .from(table)
      .where(
        and(
          eq(table.userId, opts.userId),
          eq(table.childId, opts.childId),
          eq(table.fileId, opts.fileId),
        ),
      )
      .limit(1);

    if (existing) {
      return { status: "existing", dailyUsed, lifetimeUsed };
    }

    if (
      opts.lifetimeLimit != null &&
      lifetimeUsed >= opts.lifetimeLimit
    ) {
      return { status: "lifetime_limit", dailyUsed, lifetimeUsed };
    }

    if (dailyUsed >= opts.dailyLimit) {
      return { status: "daily_limit", dailyUsed, lifetimeUsed };
    }

    try {
      const [row] = await tx
        .insert(table)
        .values({
          userId: opts.userId,
          childId: opts.childId,
          fileId: opts.fileId,
          fileName: opts.fileName,
        })
        .returning({ id: table.id });

      return {
        status: "inserted",
        id: row!.id,
        dailyUsed: dailyUsed + 1,
        lifetimeUsed: lifetimeUsed + 1,
      };
    } catch (insertErr) {
      const pgCode = (insertErr as { code?: string }).code;
      // Concurrent same-file insert lost the unique race — treat as re-download.
      if (pgCode === "23505") {
        return { status: "existing", dailyUsed, lifetimeUsed };
      }
      throw insertErr;
    }
  });
}
