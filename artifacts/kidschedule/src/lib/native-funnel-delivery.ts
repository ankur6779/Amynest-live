/**
 * Contract for the Android WebView funnel inject.
 *
 * MainActivity.injectStartupFunnelEvent and NativeAnalyticsSpine's
 * document-start stub must follow this function. evaluateJavascript that
 * only calls window.__amynestFunnelTrack drops the event when that function
 * does not exist yet. The early queue is drained when the React tracker
 * starts, including events pushed before index.html runs.
 */

export type NativeFunnelWindow = {
  __amynestFunnelTrack?: (name: string, opts: { meta: Record<string, unknown> }) => void;
  __amynestFunnelQueueEarly?: Array<{
    name: string;
    opts: { meta: Record<string, unknown> };
    ts: number;
  }>;
};

export function deliverNativeFunnelEvent(
  win: NativeFunnelWindow,
  name: string,
  meta: Record<string, unknown>,
  now = Date.now(),
): "tracked" | "queued" {
  const opts = { meta };
  win.__amynestFunnelQueueEarly = win.__amynestFunnelQueueEarly ?? [];
  if (typeof win.__amynestFunnelTrack === "function") {
    win.__amynestFunnelTrack(name, opts);
    return "tracked";
  }
  win.__amynestFunnelQueueEarly.push({ name, opts, ts: now });
  return "queued";
}
