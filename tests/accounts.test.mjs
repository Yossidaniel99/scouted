import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { resolveOAuthSignIn, getLinkedUserByAccount } = await import(
  "../src/lib/accounts.ts"
);

async function createGuest(nickname) {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, cash, is_house, is_guest)
     values ($1, $2, 10000, false, true)
     returning id, nickname`,
    [nickname, nickname.toLowerCase()],
  );
  return { user: { id: Number(rows[0].id), nickname: rows[0].nickname } };
}
const { validateDisplayName } = await import("../src/lib/display-name.ts");
const { validateAvatarUpload, processAvatarUpload } = await import(
  "../src/lib/avatar-image.ts"
);
const { parseFacebookSignedRequest } = await import(
  "../src/lib/facebook-deletion.ts"
);
const { createHmac } = await import("node:crypto");
const sharp = (await import("sharp")).default;

test("display name validation enforces length, charset, uniqueness rules, and profanity", () => {
  assert.equal(validateDisplayName("Jo").ok, false);
  assert.equal(validateDisplayName("Maya Cohen").ok, true);
  assert.equal(validateDisplayName("bad!name").ok, false);
  assert.equal(validateDisplayName("this name is far too long").ok, false);
  assert.equal(validateDisplayName("shithead").ok, false);
  assert.equal(validateDisplayName("Wonderkid").ok, false);
  assert.equal(validateDisplayName("Amber Scout").ok, false);
  assert.equal(validateDisplayName("Night BOT").ok, false);
  assert.equal(validateDisplayName("BOT desk").ok, false);
  assert.equal(validateDisplayName("Abbott").ok, true);
  assert.equal(validateDisplayName("Night Scout").ok, true);
  const ok = validateDisplayName("  Night   Scout ");
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.displayName, "Night Scout");
    assert.equal(ok.normalized, "night scout");
  }
});

test("avatar upload validation rejects bad type and size, then writes a 256px webp", async () => {
  const png = await sharp({
    create: { width: 32, height: 32, channels: 3, background: "#c8f542" },
  })
    .png()
    .toBuffer();

  assert.equal(
    validateAvatarUpload({ bytes: Buffer.from("not-an-image"), declaredType: "image/png" }).ok,
    false,
  );
  assert.equal(
    validateAvatarUpload({
      bytes: png,
      declaredType: "image/gif",
    }).ok,
    false,
  );
  const huge = Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024)]);
  assert.equal(validateAvatarUpload({ bytes: huge, declaredType: "image/png" }).ok, false);

  const processed = await processAvatarUpload({ bytes: png, declaredType: "image/png" });
  assert.equal(processed.ok, true);
  if (processed.ok) {
    assert.equal(processed.contentType, "image/webp");
    assert.equal(processed.width, 256);
    assert.equal(processed.height, 256);
    const meta = await sharp(processed.bytes).metadata();
    assert.equal(meta.format, "webp");
    assert.equal(meta.width, 256);
    assert.equal(meta.exif, undefined);
  }
});

test("guest nickname progress links to the first social sign-in on that device", async () => {
  const guest = await createGuest("linkguest");
  const first = await resolveOAuthSignIn({
    guestUserId: guest.user.id,
    profile: {
      provider: "google",
      providerAccountId: "google-1",
      email: "maya@example.com",
      name: "Maya Cohen",
      image: "https://example.com/maya.png",
    },
  });
  assert.equal(first.linkedGuest, true);
  assert.equal(first.user.id, guest.user.id);
  assert.equal(first.user.nickname, "linkguest");
  assert.equal(first.user.displayName, "Maya Cohen");

  const restored = await resolveOAuthSignIn({
    guestUserId: null,
    profile: {
      provider: "google",
      providerAccountId: "google-1",
      email: "maya@example.com",
      name: "Maya Cohen",
    },
  });
  assert.equal(restored.restoredExisting, true);
  assert.equal(restored.user.id, guest.user.id);

  const otherGuest = await createGuest("otherguest");
  const conflict = await resolveOAuthSignIn({
    guestUserId: otherGuest.user.id,
    profile: {
      provider: "google",
      providerAccountId: "google-1",
      name: "Maya Cohen",
    },
  });
  assert.equal(conflict.switchedFromGuest, true);
  assert.equal(conflict.user.id, guest.user.id);
  assert.notEqual(conflict.user.id, otherGuest.user.id);

  const linked = await getLinkedUserByAccount("google", "google-1");
  assert.equal(linked?.id, guest.user.id);
});

test("facebook signed deletion requests must match the app secret", () => {
  const secret = "facebook-secret";
  const payload = Buffer.from(JSON.stringify({ user_id: "fb-99" }))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  const sig = createHmac("sha256", secret)
    .update(payload)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  const parsed = parseFacebookSignedRequest(`${sig}.${payload}`, secret);
  assert.equal(parsed?.user_id, "fb-99");
  assert.equal(parseFacebookSignedRequest(`${sig}.${payload}`, "wrong"), null);
});
