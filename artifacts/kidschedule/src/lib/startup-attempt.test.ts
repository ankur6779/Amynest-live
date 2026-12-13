import { describe, it, beforeEach } from "vitest";
import assert from "node:assert/strict";
import {
  getStartupAttemptState,
  getStartupBootId,
  noteStartupAttemptState,
  noteStartupFailure,
  resetStartupAttemptForTests,
} from "./startup-attempt";

describe("startup attempt", () => {
  beforeEach(() => {
    resetStartupAttemptForTests();
  });

  it("keeps one boot id for the attempt and advances only forward", () => {
    const bootId = getStartupBootId();
    noteStartupAttemptState("react_initializing");
    noteStartupAttemptState("webview_initializing");
    noteStartupAttemptState("auth_restoring");
    assert.equal(getStartupAttemptState(), "auth_restoring");
    assert.equal(getStartupBootId(), bootId);
  });

  it("counts the first failure as primary and keeps a later one diagnostic", () => {
    noteStartupAttemptState("assets_loading");
    const timeout = noteStartupFailure("startup_timeout");
    const blank = noteStartupFailure("blank_screen_detected");
    assert.equal(timeout.primary, true);
    assert.equal(timeout.state, "recoverable_failure");
    assert.equal(blank.primary, false);
    assert.equal(blank.bootId, timeout.bootId);
    assert.equal(getStartupAttemptState(), "recoverable_failure");
  });

  it("lets a recovered boot reach the router", () => {
    noteStartupFailure("startup_timeout");
    noteStartupAttemptState("router_ready");
    assert.equal(getStartupAttemptState(), "router_ready");
    const late = noteStartupFailure("network_lost");
    assert.equal(late.primary, false);
    assert.equal(late.state, "router_ready");
  });

  it("does not leave a fatal failure", () => {
    noteStartupFailure("webview_renderer_terminated", true);
    noteStartupAttemptState("router_ready");
    assert.equal(getStartupAttemptState(), "fatal_failure");
  });

  it("gives the next attempt a different boot id", () => {
    const first = getStartupBootId();
    resetStartupAttemptForTests();
    assert.notEqual(getStartupBootId(), first);
    assert.equal(getStartupAttemptState(), "native_initializing");
  });
});
