import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const dir = dirname(fileURLToPath(import.meta.url));

function read(relative: string): string {
  return readFileSync(join(dir, relative), "utf8");
}

describe("sign-out and account-switch device wiring", () => {
  it("releases the active device session before Firebase sign-out", () => {
    const src = read("./firebase-auth.tsx");
    const releaseIdx = src.indexOf("releaseCurrentDeviceSession");
    const signOutIdx = src.indexOf("await fbSignOut");
    expect(releaseIdx).toBeGreaterThan(0);
    expect(signOutIdx).toBeGreaterThan(releaseIdx);
    expect(src).toMatch(/resetNativeBillingIdentity/);
    expect(src).toMatch(/clearUserSessionCaches/);
  });

  it("clears Android AuthBridge Google/Facebook sessions on AmyNest sign-out", () => {
    const src = read("./firebase-auth.tsx");
    expect(src).toMatch(/signOutGoogleViaNativeBridge/);
    expect(src).toMatch(/signOutFacebookViaNativeBridge/);
    expect(src).toMatch(/clearPendingNativeGoogleAuth/);
    expect(src).toMatch(/clearPendingNativeFacebookAuth/);
    const native = read("./native-auth.ts");
    expect(native).toMatch(/action:\s*"signOutGoogle"/);
    expect(native).toMatch(/action:\s*"signOutFacebook"/);
  });

  it("AuthBridge clears sticky Google account before launching signInIntent", () => {
    const kotlin = readFileSync(
      join(dir, "../../../../android/app/src/main/kotlin/com/amynest/app/AuthBridge.kt"),
      "utf8",
    );
    const signInFn = kotlin.indexOf("private fun signInWithGoogle");
    expect(signInFn).toBeGreaterThan(0);
    const nextFn = kotlin.indexOf("private fun signOutGoogle", signInFn);
    const body = kotlin.slice(signInFn, nextFn > 0 ? nextFn : undefined);
    expect(body).toMatch(/client\.signOut\(\)/);
    expect(body).toMatch(/signInIntent/);
    expect(body.indexOf("client.signOut()")).toBeLessThan(body.indexOf("signInIntent"));
    expect(body).toMatch(/clearPendingGoogleAuth/);
    // clearPendingGoogleAuth removes KEY_PENDING_SIGN_IN_CB_ID — must run
    // before persistPendingSignInCbId or picker process-death loses the cb.
    expect(body.indexOf("clearPendingGoogleAuth")).toBeLessThan(
      body.indexOf("persistPendingSignInCbId"),
    );
  });

  it("re-registers the installation when the authenticated uid changes", () => {
    const src = read("../contexts/device-registration-context.tsx");
    expect(src).toMatch(/const \{ isSignedIn, userId \} = useAuth\(\)/);
    expect(src).toMatch(/\[isSignedIn, userId, runRegistration\]/);
    expect(src).toMatch(/lastUserRef\.current === userId/);
  });

  it("keeps the burger Sign Out confirmation above the drawer overlay", () => {
    const src = read("../components/nav/amynest-home-nav.tsx");
    expect(src).toMatch(/overlayClassName="z-\[300\]"/);
    expect(src).toMatch(/nav\.sign_out/);
    expect(src).toMatch(/AlertDialog/);
  });

  it("binds Firebase Analytics to the signed-in user id for purchase attribution", () => {
    const auth = read("./firebase-auth.tsx");
    expect(auth).toMatch(/setFirebaseAnalyticsUserId/);
    const purchase = read("./firebase-subscription-attribution.ts");
    expect(purchase).toMatch(/currentAuthUserId/);
    expect(purchase).toMatch(/setFirebaseAnalyticsUserId\(uid\)/);
    const funnel = read("./subscription-analytics.ts");
    expect(funnel).toMatch(/upgrade_completed/);
  });
});
