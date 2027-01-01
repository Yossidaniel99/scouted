import { hash, verify } from "@node-rs/argon2";

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

const ARGON2_OPTIONS = {
  algorithm: 2, // Argon2id; numeric because the package exports a const enum
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const;

const COMMON_PASSWORDS = new Set(
  [
    "password",
    "password1",
    "password12",
    "password123",
    "password1234",
    "12345678",
    "123456789",
    "1234567890",
    "12345678910",
    "qwerty123",
    "qwertyui",
    "qwertyuiop",
    "iloveyou",
    "princess",
    "football",
    "baseball",
    "welcome",
    "welcome1",
    "abc12345",
    "abcd1234",
    "letmein1",
    "letmein12",
    "monkey123",
    "dragon123",
    "sunshine",
    "sunshine1",
    "master123",
    "login123",
    "admin123",
    "admin1234",
    "passw0rd",
    "passw0rd1",
    "starwars",
    "whatever",
    "trustno1",
    "freedom1",
    "hello123",
    "charlie1",
    "donald12",
    "mustang1",
    "access14",
    "michael1",
    "jennifer",
    "jordan23",
    "harley12",
    "ranger12",
    "thomas12",
    "robert12",
    "soccer12",
    "hockey12",
    "killer12",
    "george12",
    "andrew12",
    "tigger12",
    "joshua12",
    "pepper12",
    "zaq12wsx",
    "1q2w3e4r",
    "1qaz2wsx",
    "qazwsxed",
    "asdfghjk",
    "asdf1234",
    "zxcvbnm1",
    "11111111",
    "00000000",
    "12121212",
    "11223344",
    "87654321",
    "qwerty12",
    "password!",
    "p@ssw0rd",
    "p@ssword",
    "changeme",
    "changeme1",
    "secret12",
    "secret123",
    "football1",
    "football12",
    "liverpool",
    "arsenal1",
    "chelsea1",
    "barcelona",
    "realmadrid",
    "exchangexi",
  ].map((value) => value.toLowerCase()),
);

let dummyHashPromise: Promise<string> | null = null;

export type PasswordResult =
  | { ok: true; password: string }
  | { ok: false; error: string };

export function validatePassword(
  raw: unknown,
  username?: string,
): PasswordResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "Enter a password" };
  }
  if (raw.length < PASSWORD_MIN) {
    return { ok: false, error: "Use at least 8 characters" };
  }
  if (raw.length > PASSWORD_MAX) {
    return { ok: false, error: "Use at most 128 characters" };
  }
  const lowered = raw.toLowerCase();
  if (COMMON_PASSWORDS.has(lowered)) {
    return { ok: false, error: "Choose a less common password" };
  }
  if (username && lowered === username.trim().toLowerCase()) {
    return { ok: false, error: "Password cannot match the username" };
  }
  return { ok: true, password: raw };
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(
  passwordHash: string,
  password: string,
): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

async function dummyPasswordHash(): Promise<string> {
  dummyHashPromise ??= hashPassword("exchange-xi-dummy-password");
  return dummyHashPromise;
}

export async function verifyPasswordOrDummy(
  passwordHash: string | null | undefined,
  password: string,
): Promise<boolean> {
  if (passwordHash) {
    return verifyPassword(passwordHash, password);
  }
  await verifyPassword(await dummyPasswordHash(), password);
  return false;
}

export function passwordHashLooksLikeArgon2id(passwordHash: string): boolean {
  return passwordHash.startsWith("$argon2id$");
}
