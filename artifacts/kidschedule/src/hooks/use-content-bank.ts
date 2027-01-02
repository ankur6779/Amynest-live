import { parseApiJson, safeJsonResponse } from "@/lib/safe-json-response";
import { useCallback, useEffect, useState } from "react";
import { useAuthFetch } from "@/hooks/use-auth-fetch";
import type { ContentBankCategory } from "@workspace/content-bank";

export type ContentBankFeedResponse<T = unknown> = {
  ok: true;
  category: ContentBankCategory;
  manifestVersion: string;
  items: T[];
  totalUnlocked: number;
  totalEligible: number;
  offset: number;
  limit: number;
  hasMore: boolean;
};

export type ContentBankStatusResponse = {
  ok: true;
  manifestVersion: string;
  generatedAt: string;
  childAgeBand: string;
  learningLevel: number;
  masteryScore: number;
  categories: Record<
    string,
    { eligible: number; unlocked: number; ageBand: string }
  >;
};

export function useContentBankFeed<T = unknown>(
  category: ContentBankCategory,
  childId: number | undefined,
  opts?: { limit?: number; enabled?: boolean },
) {
  const authFetch = useAuthFetch();
  const [data, setData] = useState<ContentBankFeedResponse<T> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opts?.enabled === false) return;
    if (!childId || childId <= 0) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    // Drop the previous child's feed before the new fetch settles so
    // callers that gate on `loading && !data` cannot leave stale cards
    // interactive (and POST progress under the live childId).
    setData(null);

    const limit = opts?.limit ?? 8;
    void authFetch(
      `/api/content-bank/${category}/feed?childId=${childId}&limit=${limit}`,
    )
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          const body = ((await safeJsonResponse(res).then((p) => (p.ok ? p.data : {})))) as { error?: string };
          if (!cancelled) {
            setError(body.error ?? `feed_${res.status}`);
            setData(null);
          }
          return;
        }
        const json = (await parseApiJson<ContentBankFeedResponse<T>>(res));
        if (!cancelled) setData(json);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "feed_failed");
          setData(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authFetch, category, childId, opts?.enabled, opts?.limit]);

  const refresh = useCallback(async () => {
    if (!childId || childId <= 0) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setData(null);
    try {
      const limit = opts?.limit ?? 8;
      const res = await authFetch(
        `/api/content-bank/${category}/feed?childId=${childId}&limit=${limit}`,
      );
      if (!res.ok) {
        const body = ((await safeJsonResponse(res).then((p) => (p.ok ? p.data : {})))) as { error?: string };
        setError(body.error ?? `feed_${res.status}`);
        setData(null);
        return;
      }
      const json = (await parseApiJson<ContentBankFeedResponse<T>>(res));
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : "feed_failed");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [authFetch, category, childId, opts?.limit]);

  return { data, loading, error, refresh };
}

export function useContentBankItem<T = unknown>(
  category: ContentBankCategory,
  itemId: string | null,
  childId: number | undefined,
) {
  const authFetch = useAuthFetch();
  const [data, setData] = useState<{ item: T; progressActivityId: string } | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!itemId || !childId || childId <= 0) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void authFetch(
      `/api/content-bank/${category}/${encodeURIComponent(itemId)}?childId=${childId}`,
    )
      .then(async (res) => {
        if (!res.ok) {
          const body = ((await safeJsonResponse(res).then((p) => (p.ok ? p.data : {})))) as { error?: string };
          throw new Error(body.error ?? `item_${res.status}`);
        }
        return parseApiJson(res) as Promise<{
          ok: true;
          item: T;
          progressActivityId: string;
        }>;
      })
      .then((json) => {
        if (!cancelled) {
          setData({ item: json.item, progressActivityId: json.progressActivityId });
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "item_failed");
          setData(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authFetch, category, itemId, childId]);

  return { data, loading, error };
}
