/**
 * One page load is one startup attempt.
 *
 * boot_id changes when the JavaScript realm is created again (reload, retry,
 * activity recreation). It does not change across SPA navigations.
 * session_id can outlive a boot because WebView sessionStorage survives a
 * reload. Aggregations that need unique boots must use boot_id.
 */

export const STARTUP_ATTEMPT_STATES = [
  "native_initializing",
  "webview_initializing",
  "assets_loading",
  "react_initializing",
  "firebase_initializing",
  "auth_restoring",
  "router_ready",
  "recoverable_failure",
  "fatal_failure",
] as const;

export type StartupAttemptState = (typeof STARTUP_ATTEMPT_STATES)[number];

const PROGRESS: StartupAttemptState[] = [
  "native_initializing",
  "webview_initializing",
  "assets_loading",
  "react_initializing",
  "firebase_initializing",
  "auth_restoring",
  "router_ready",
];

export type StartupFailureNote = {
  primary: boolean;
  state: StartupAttemptState;
  bootId: string;
  category: string;
};

function randomBootId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `boot_${crypto.randomUUID()}`;
  }
  return `boot_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

let bootId = randomBootId();
let state: StartupAttemptState = "native_initializing";
let primaryFailure: string | null = null;

export function getStartupBootId(): string {
  return bootId;
}

export function getStartupAttemptState(): StartupAttemptState {
  return state;
}

export function noteStartupAttemptState(next: StartupAttemptState): StartupAttemptState {
  if (state === "fatal_failure") return state;
  if (next === "router_ready") {
    state = "router_ready";
    return state;
  }
  if (state === "recoverable_failure" || state === "router_ready") return state;
  const current = PROGRESS.indexOf(state);
  const incoming = PROGRESS.indexOf(next);
  if (incoming > current) state = next;
  return state;
}

/**
 * The first failure in a boot is the primary failure. Later failures in the
 * same boot stay on the wire as diagnostics and are marked primary: false.
 * A boot that already reached the router does not get reclassified.
 */
export function noteStartupFailure(category: string, fatal = false): StartupFailureNote {
  if (state === "router_ready" || state === "fatal_failure") {
    return { primary: false, state, bootId, category };
  }
  const primary = primaryFailure === null;
  if (primary) {
    primaryFailure = category;
    state = fatal ? "fatal_failure" : "recoverable_failure";
  }
  return { primary, state, bootId, category };
}

export function resetStartupAttemptForTests(): void {
  bootId = randomBootId();
  state = "native_initializing";
  primaryFailure = null;
}
