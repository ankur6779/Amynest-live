import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  isStartupSurfaceBlank,
  shouldRecordStartupJavascriptException,
  startupFunnelEventsForRoute,
} from "./startup-failure-classification";

describe("startup failure classification", () => {
  it("does not call a loading shell a blank screen", () => {
    assert.equal(isStartupSurfaceBlank("Loading AmyNest…"), false);
    assert.equal(isStartupSurfaceBlank(""), true);
    assert.equal(isStartupSurfaceBlank("   \n"), true);
  });

  it("counts javascript exceptions as startup failures only before AppCore is ready", () => {
    assert.equal(shouldRecordStartupJavascriptException(false), true);
    assert.equal(shouldRecordStartupJavascriptException(true), false);
  });

  it("keeps login, first experience, and signup view as different events", () => {
    assert.deepEqual(startupFunnelEventsForRoute("/begin"), ["first_experience_visible"]);
    assert.deepEqual(startupFunnelEventsForRoute("/sign-in"), ["login_screen_visible"]);
    assert.deepEqual(startupFunnelEventsForRoute("/login?next=/dashboard"), ["login_screen_visible"]);
    assert.deepEqual(startupFunnelEventsForRoute("/sign-up"), ["signup_screen_visible"]);
    assert.equal(startupFunnelEventsForRoute("/sign-up").includes("signup_started" as never), false);
    assert.deepEqual(startupFunnelEventsForRoute("/dashboard"), []);
  });
});
