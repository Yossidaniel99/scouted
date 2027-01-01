import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { validateUsername } = await import("../src/lib/username.ts");
const {
  hashPassword,
  passwordHashLooksLikeArgon2id,
  validatePassword,
  verifyPassword,
  verifyPasswordOrDummy,
} = await import("../src/lib/password.ts");
const {
  LOGIN_FAILURE_LIMIT,
  assertLoginAllowed,
  clearLoginFailures,
  recordLoginFailure,
} = await import("../src/lib/login-guard.ts");
const {
  authenticatePasswordAccount,
  changePassword,
  createPasswordSession,
  GENERIC_LOGIN_ERROR,
  registerPasswordAccount,
  setUsernamePassword,
} = await import("../src/lib/password-accounts.ts");
const { hashToken } = await import("../src/lib/session-token.ts");
const { clientIp, verifyAuthCsrf } = await import("../src/lib/auth-csrf.ts");
const { createHash } = await import("node:crypto");

async function createGuest(nickname) {
  const rows = await sql(
    `insert into users (
       nickname, nickname_normalized, display_name, display_name_normalized,
       cash, is_house, is_guest
     ) values ($1, $2, $1, $2, 10000, false, true)
     returning id, nickname, cash`,
    [nickname, nickname.toLowerCase()],
  );
  return {
    id: Number(rows[0].id),
    nickname: rows[0].nickname,
    cash: Number(rows[0].cash),
  };
}

test("username validation enforces length, charset, reserved names, and case-insensitive keys", () => {
  assert.equal(validateUsername("ab").ok, false);
  assert.equal(validateUsername("this_username_is_too_long").ok, false);
  assert.equal(validateUsername("bad-name").ok, false);
  assert.equal(validateUsername("admin").ok, false);
  assert.equal(validateUsername("Support").ok, false);
  assert.equal(validateUsername("ExchangeXI").ok, false);
  const ok = validateUsername(" NightScout_1 ");
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.username, "NightScout_1");
    assert.equal(ok.normalized, "nightscout_1");
  }
});

test("password validation rejects short and common passwords", () => {
  assert.equal(validatePassword("short").ok, false);
  assert.equal(validatePassword("password").ok, false);
  assert.equal(validatePassword("12345678").ok, false);
  assert.equal(validatePassword("nightscout", "nightscout").ok, false);
  assert.equal(validatePassword("correct horse").ok, true);
});

test("argon2id hashes verify in constant-style checks and never store plaintext", async () => {
  const hashed = await hashPassword("correct horse");
  assert.equal(passwordHashLooksLikeArgon2id(hashed), true);
  assert.equal(hashed.includes("correct horse"), false);
  assert.equal(await verifyPassword(hashed, "correct horse"), true);
  assert.equal(await verifyPassword(hashed, "wrong horse"), false);
  assert.equal(await verifyPasswordOrDummy(null, "anything-here"), false);
});

test("login guard locks a username and IP after 10 failures in the window", async () => {
  const username = "lockscout";
  const ip = "203.0.113.10";
  for (let i = 0; i < LOGIN_FAILURE_LIMIT; i += 1) {
    const before = await assertLoginAllowed(username, ip);
    assert.equal(before.locked, false);
    await recordLoginFailure(username, ip);
  }
  const locked = await assertLoginAllowed(username, ip);
  assert.equal(locked.locked, true);
  assert.ok(locked.retryAfterMs > 0);
  await clearLoginFailures(username, ip);
  const cleared = await assertLoginAllowed(username, ip);
  assert.equal(cleared.locked, false);
});

test("guest portfolio carries over when that guest creates a username account", async () => {
  const guest = await createGuest("carryguest");
  await sql(
    `insert into holdings (user_id, player_id, shares, avg_cost)
     values ($1, 'yamal', 2, 10)`,
    [guest.id],
  );
  const created = await registerPasswordAccount({
    username: "CarryScout",
    password: "correct horse",
    guestUserId: guest.id,
  });
  assert.equal(created.linkedGuest, true);
  assert.equal(created.user.id, guest.id);
  assert.equal(created.user.username, "CarryScout");
  assert.equal(created.user.displayName, "CarryScout");

  const rows = await sql(
    `select u.is_guest, u.cash, h.shares
     from users u
     join holdings h on h.user_id = u.id
     where u.id = $1`,
    [guest.id],
  );
  assert.equal(rows[0].is_guest, false);
  assert.equal(Number(rows[0].cash), 10000);
  assert.equal(Number(rows[0].shares), 2);

  const again = await registerPasswordAccount({
    username: "carryscout",
    password: "another horse",
  }).catch((error) => error);
  assert.equal(again.status, 409);
});

test("username login creates a hashed database session and rejects a wrong password", async () => {
  const created = await registerPasswordAccount({
    username: "SessionScout",
    password: "correct horse",
  });
  const user = await authenticatePasswordAccount({
    username: "sessionscout",
    password: "correct horse",
  });
  assert.equal(user.id, created.user.id);

  const failed = await authenticatePasswordAccount({
    username: "sessionscout",
    password: "wrong horse",
  }).catch((error) => error);
  assert.equal(failed.message, GENERIC_LOGIN_ERROR);

  const missing = await authenticatePasswordAccount({
    username: "nobodyhere",
    password: "correct horse",
  }).catch((error) => error);
  assert.equal(missing.message, GENERIC_LOGIN_ERROR);

  const token = await createPasswordSession(user.id);
  const sessions = await sql(
    `select user_id, session_kind, token_hash
     from sessions where token_hash = $1`,
    [hashToken(token)],
  );
  assert.equal(Number(sessions[0].user_id), user.id);
  assert.equal(sessions[0].session_kind, "password");
  assert.notEqual(sessions[0].token_hash, token);
});

test("google users can set a username password and then change it with the current password", async () => {
  const rows = await sql(
    `insert into users (
       nickname, nickname_normalized, display_name, display_name_normalized,
       cash, is_house, is_guest
     ) values ('googlescout', 'googlescout', 'Google Scout', 'google scout', 10000, false, false)
     returning id`,
  );
  const userId = Number(rows[0].id);
  await sql(
    `insert into oauth_accounts (user_id, provider, provider_account_id)
     values ($1, 'google', 'google-password-1')`,
    [userId],
  );
  const updated = await setUsernamePassword({
    userId,
    username: "GoogleScout",
    password: "correct horse",
  });
  assert.equal(updated.username, "GoogleScout");
  await changePassword({
    userId,
    currentPassword: "correct horse",
    newPassword: "battery staple",
  });
  const signedIn = await authenticatePasswordAccount({
    username: "googlescout",
    password: "battery staple",
  });
  assert.equal(signedIn.id, userId);
});

test("next-auth CSRF double-submit tokens must match the signed cookie", () => {
  const secret = "dev-only-exchange-xi-auth-secret";
  const token = "a".repeat(64);
  const hash = createHash("sha256").update(`${token}${secret}`).digest("hex");
  const request = new Request("http://localhost/api/auth/password/login", {
    method: "POST",
    headers: { cookie: `authjs.csrf-token=${token}|${hash}` },
  });
  assert.equal(verifyAuthCsrf(request, token), true);
  assert.equal(verifyAuthCsrf(request, "b".repeat(64)), false);
});

test("client IP uses the rightmost X-Forwarded-For hop so a spoofed prefix cannot bypass lockout", () => {
  const spoofed = new Request("http://localhost/api/auth/password/login", {
    method: "POST",
    headers: {
      "x-forwarded-for": "198.51.100.1, 203.0.113.10, 192.0.2.44",
      "x-real-ip": "192.0.2.99",
    },
  });
  assert.equal(clientIp(spoofed), "192.0.2.44");

  const trailingEmpty = new Request("http://localhost/api/auth/password/login", {
    method: "POST",
    headers: { "x-forwarded-for": "198.51.100.9, 203.0.113.77,  " },
  });
  assert.equal(clientIp(trailingEmpty), "203.0.113.77");

  const realIpOnly = new Request("http://localhost/api/auth/password/login", {
    method: "POST",
    headers: { "x-real-ip": "203.0.113.8" },
  });
  assert.equal(clientIp(realIpOnly), "203.0.113.8");

  const missing = new Request("http://localhost/api/auth/password/login", {
    method: "POST",
  });
  assert.equal(clientIp(missing), "unknown");
});
