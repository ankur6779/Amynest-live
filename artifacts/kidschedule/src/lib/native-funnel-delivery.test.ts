import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { deliverNativeFunnelEvent, type NativeFunnelWindow } from "./native-funnel-delivery";

describe("native funnel delivery", () => {
  it("queues the event when the page tracker does not exist yet", () => {
    const win: NativeFunnelWindow = {};
    const result = deliverNativeFunnelEvent(win, "webview_page_finished", { url: "https://www.amynest.in" }, 10);
    assert.equal(result, "queued");
    assert.equal(win.__amynestFunnelQueueEarly?.length, 1);
    assert.equal(win.__amynestFunnelQueueEarly?.[0]?.name, "webview_page_finished");
  });

  it("calls the tracker once it exists and does not also queue", () => {
    const seen: string[] = [];
    const win: NativeFunnelWindow = {
      __amynestFunnelTrack: (name) => {
        seen.push(name);
      },
      __amynestFunnelQueueEarly: [],
    };
    const result = deliverNativeFunnelEvent(win, "native_bridge_ready", {}, 11);
    assert.equal(result, "tracked");
    assert.deepEqual(seen, ["native_bridge_ready"]);
    assert.equal(win.__amynestFunnelQueueEarly?.length, 0);
  });

  it("keeps events already queued by document-start", () => {
    const win: NativeFunnelWindow = {
      __amynestFunnelQueueEarly: [{ name: "webview_created", opts: { meta: {} }, ts: 1 }],
    };
    deliverNativeFunnelEvent(win, "webview_page_started", {}, 2);
    assert.deepEqual(
      win.__amynestFunnelQueueEarly?.map((item) => item.name),
      ["webview_created", "webview_page_started"],
    );
  });
});
