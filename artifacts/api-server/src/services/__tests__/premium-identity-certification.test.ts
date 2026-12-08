import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "../../../../..");

function readRepoFile(path: string): string {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("premium identity certification guardrails", () => {
  it("A/B/F/G/J: recovery requires verified email, exact normalization, advisory lock, and unique UID alias", () => {
    const service = readRepoFile("artifacts/api-server/src/services/userIdentityService.ts");
    const schema = readRepoFile("lib/db/src/schema/user_identity_aliases.ts");

    assert.match(service, /auth\.emailVerified === true/);
    assert.match(service, /email\?\.trim\(\)\.toLowerCase\(\)/);
    assert.match(service, /pg_advisory_xact_lock\(hashtext\(\$\{normalizedEmail\}\)\)/);
    assert.match(service, /findPremiumOwnerByVerifiedEmail/);
    assert.match(service, /findPremiumOwnerByFirebaseEmailLookup/);
    assert.match(schema, /uniqueIndex\("user_identity_aliases_firebase_uid_uq"\)\.on\(t\.firebaseUid\)/);
  });

  it("C/H: RevenueCat webhook canonicalizes app_user_id before sync or fallback entitlement writes", () => {
    const route = readRepoFile("artifacts/api-server/src/routes/subscription.ts");
    const rawIdx = route.indexOf("const rawRevenueCatUserId = preferredRevenueCatUserId");
    const canonicalIdx = route.indexOf("const userId = await resolveSubscriptionOwnerUserId(rawRevenueCatUserId)");
    const syncIdx = route.indexOf("syncRevenueCatSubscription(userId");
    const fallbackIdx = route.indexOf("applyRevenueCatSnapshot(userId");

    assert.ok(rawIdx >= 0, "webhook should capture raw RevenueCat app user id");
    assert.ok(canonicalIdx > rawIdx, "webhook should resolve canonical owner after raw id capture");
    assert.ok(syncIdx > canonicalIdx, "webhook sync should use canonical owner");
    assert.ok(fallbackIdx > canonicalIdx, "webhook fallback apply should use canonical owner");
    assert.doesNotMatch(route, /syncRevenueCatSubscription\(rawRevenueCatUserId/);
    assert.doesNotMatch(route, /applyRevenueCatSnapshot\(rawRevenueCatUserId/);
  });

  it("D/E/I: native billing never configures, purchases, or restores with raw Firebase uid fallback", () => {
    const hook = readRepoFile("artifacts/kidschedule/src/hooks/use-native-billing.ts");

    assert.match(hook, /requireRevenueCatAppUserId/);
    assert.match(hook, /Loading your billing account/);
    assert.doesNotMatch(hook, /initIOSBilling\(revenueCatAppUserId \?\? user\.id\)/);
    assert.doesNotMatch(hook, /const appUserId = revenueCatAppUserId \?\? user/);
    assert.doesNotMatch(hook, /androidBridge\.setUserId\(user\.id\)/);
  });

  it("legacy premium alias backfill is idempotent and dry-run capable", () => {
    const script = readRepoFile("artifacts/api-server/scripts/backfill-premium-identity-aliases.ts");

    assert.match(script, /dryRun = process\.argv\.includes\("--dry-run"\) \|\| !write/);
    assert.match(script, /isPremiumNow\(sub\)/);
    assert.match(script, /adminAuth\(\)\.getUser\(sub\.userId\)/);
    assert.match(script, /user\.emailVerified !== true/);
    assert.match(script, /onConflictDoNothing/);
    assert.match(script, /scannedSubscriptions/);
    assert.match(script, /aliasesCreated/);
    assert.match(script, /aliasesSkipped/);
    assert.match(script, /failures/);
  });

  it("Champion6779 Play-certification reset runs on boot and subscription read, and blocks stale RC restore", () => {
    const reset = readRepoFile("artifacts/api-server/src/services/certificationPremiumReset.ts");
    const grant = readRepoFile("artifacts/api-server/src/services/subscriptionService.ts");
    const apply = readRepoFile("artifacts/api-server/src/services/subscriptionStateService.ts");
    const boot = readRepoFile("artifacts/api-server/src/index.ts");

    assert.match(reset, /champion6779@gmail\.com/);
    assert.match(reset, /CERTIFICATION_RESET_JOB_ID/);
    assert.match(grant, /isCertificationForceFreeEmail\(email\)/);
    assert.match(grant, /applyCertificationPremiumReset\(\{ userId, email \}\)/);
    assert.match(apply, /shouldBlockStaleCertificationRevenueCatWriteForUser/);
    assert.match(apply, /reason: "certification_reset"/);
    assert.match(boot, /applyCertificationPremiumReset/);
  });

  it("maybeAutoGrantPremium ignores unverified email claims for allowlist / grant matching", () => {
    const grant = readRepoFile("artifacts/api-server/src/services/subscriptionService.ts");
    const subscriptionRoute = readRepoFile("artifacts/api-server/src/routes/subscription.ts");
    const learningRoute = readRepoFile("artifacts/api-server/src/routes/learning-progress.ts");

    assert.match(grant, /opts:\s*\{\s*emailVerified\?:\s*boolean\s*\}\s*=\s*\{\s*\}/);
    assert.match(
      grant,
      /const trustedEmail = opts\.emailVerified === true \? email : null/,
    );
    assert.match(grant, /isEnvGranted\(userId, trustedEmail, phoneNumber\)/);
    assert.doesNotMatch(grant, /isEnvGranted\(userId, email, phoneNumber\)/);
    assert.match(
      subscriptionRoute,
      /maybeAutoGrantPremium\(userId, email, phoneNumber, \{\s*emailVerified\s*\}\)/,
    );
    assert.match(
      learningRoute,
      /maybeAutoGrantPremium\(userId, email, phoneNumber, \{\s*emailVerified\s*\}\)/,
    );
  });
});
