/**
 * Startup failure classification.
 *
 * A hung boot is a timeout. A blank screen is an empty document.
 * A JavaScript exception counts as a startup failure only while AppCore
 * has not become ready. Later exceptions stay on the crash logger.
 */

export function isStartupSurfaceBlank(visibleText: string): boolean {
  return visibleText.replace(/\s+/g, " ").trim().length === 0;
}

export function shouldRecordStartupJavascriptException(appCoreReady: boolean): boolean {
  return appCoreReady !== true;
}

export type StartupRouteMilestone =
  | "login_screen_visible"
  | "signup_screen_visible"
  | "first_experience_visible";

/**
 * Route coverage for the startup funnel.
 * Unsigned first run lands on /begin. That is not the login screen.
 * Opening /sign-up is not the same as starting signup.
 */
export function startupFunnelEventsForRoute(location: string): StartupRouteMilestone[] {
  const path = (location.split("?")[0] || "/").replace(/\/+$/, "") || "/";
  if (path === "/sign-in" || path === "/login") return ["login_screen_visible"];
  if (path === "/sign-up") return ["signup_screen_visible"];
  if (path === "/begin") return ["first_experience_visible"];
  return [];
}
