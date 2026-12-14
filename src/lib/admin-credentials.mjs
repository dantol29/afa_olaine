// Logins, passwords and their hashes: the one place for the site (login, password change) and for the server command
// scripts/admin-user.mjs, which runs under bare Node on the host. Plain JavaScript with node: modules only, for that
// reason; server side only.

import { createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";

export const LOGIN_MAX_LENGTH = 64;
const LOGIN_PATTERN = /^[a-z0-9._-]+$/;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
/** Words anyone would guess first for this club; a password may not contain them, whatever the letter case. */
export const FORBIDDEN_PASSWORD_PARTS = ["olain", "stadion", "afa", "futbol", "football", "олайн", "стадион", "афа", "футбол"];

/** 32 MiB and about 0.1 s per hash: the two sites share the account's memory. Stored in each hash, so it can be raised. */
const HASH_PARAMETERS = { N: 2 ** 15, r: 8, p: 1 };
const SALT_BYTES = 16;
const KEY_BYTES = 32;
/** Bounds on the parameters read back from a stored hash. */
const MAX_N = 2 ** 20;
const MAX_R = 32;
const MAX_P = 16;

/** The stored form of a typed login. Cut just past the limit, so an oversized value stays invalid and stays small. */
export function normalizeLogin(raw) {
  return String(raw).trim().slice(0, LOGIN_MAX_LENGTH + 1).toLowerCase();
}

/** Whether a normalized login may be stored (the database checks the same characters). */
export function isValidLogin(login) {
  return login.length <= LOGIN_MAX_LENGTH && LOGIN_PATTERN.test(login);
}

/** One form for the same letters typed on different devices (composed or decomposed accents). */
export function canonicalPassword(password) {
  return String(password).normalize("NFC");
}

export function isPasswordTooLong(password) {
  // A character is at most two code units: the first test spares splitting a huge input.
  return password.length > PASSWORD_MAX_LENGTH * 2 || [...canonicalPassword(password)].length > PASSWORD_MAX_LENGTH;
}

/** What is wrong with a new password, in Latvian for the person choosing it; null when it may be used. */
export function passwordProblem(password, login) {
  const text = canonicalPassword(password);
  if (isPasswordTooLong(password) || [...text].length < PASSWORD_MIN_LENGTH) {
    return `Parolei jābūt no ${PASSWORD_MIN_LENGTH} līdz ${PASSWORD_MAX_LENGTH} rakstzīmēm.`;
  }
  if (!/\p{Lu}/u.test(text)) return "Parolē jābūt vismaz vienam lielajam burtam.";
  if (!/\p{Nd}/u.test(text)) return "Parolē jābūt vismaz vienam ciparam.";
  // Not a letter (or an accent of one), not a number, not a space or an invisible character.
  if (!/[^\p{L}\p{M}\p{N}\p{Z}\p{C}\s]/u.test(text)) return "Parolē jābūt vismaz vienam simbolam (ne burts, ne cipars, ne atstarpe).";
  const lower = text.toLowerCase();
  if (lower === login.toLowerCase()) return "Parole nedrīkst sakrist ar lietotājvārdu.";
  // Wide forms of letters and invisible characters would otherwise hide a forbidden word.
  const plain = text.normalize("NFKC").replace(/\p{Cf}/gu, "").toLowerCase();
  if (FORBIDDEN_PASSWORD_PARTS.some((part) => plain.includes(part))) {
    return "Parole nedrīkst saturēt kluba, stadiona un futbola vārdus (piemēram, Olaine, AFA, stadions, futbols).";
  }
  return null;
}

// Without i, l, o, 0 and 1, which are mistaken for one another when read aloud or copied from paper.
const SMALL = "abcdefghjkmnpqrstuvwxyz";
const CAPITALS = "ABCDEFGHJKMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const GROUPS = 3;
const GROUP_LENGTH = 4;

const pick = (alphabet) => alphabet[randomInt(alphabet.length)];

/** A temporary password that satisfies the rules: one capital, then small letters and digits in groups with hyphens. */
export function generateTemporaryPassword(login) {
  for (;;) {
    const characters = Array.from({ length: GROUPS * GROUP_LENGTH }, (_, index) => pick(index === 0 ? CAPITALS : SMALL + DIGITS));
    const password = Array.from({ length: GROUPS }, (_, group) =>
      characters.slice(group * GROUP_LENGTH, (group + 1) * GROUP_LENGTH).join("")).join("-");
    // Chance can leave out a digit or spell a forbidden word: then draw again.
    if (passwordProblem(password, login) === null) return password;
  }
}

function derive(password, salt, { N, r, p }, length) {
  return new Promise((resolve, reject) => {
    // Node's default memory limit is just under what these parameters need.
    scrypt(canonicalPassword(password), salt, length, { N, r, p, maxmem: 256 * N * r }, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

function formatHash({ N, r, p }, salt, key) {
  return ["scrypt", N, r, p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

function parseHash(stored) {
  const parts = String(stored).split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (!Number.isInteger(Math.log2(N)) || N < 2 || N > MAX_N) return null;
  if (!Number.isInteger(r) || r < 1 || r > MAX_R || !Number.isInteger(p) || p < 1 || p > MAX_P) return null;
  const salt = Buffer.from(parts[4], "base64url");
  const key = Buffer.from(parts[5], "base64url");
  if (salt.length === 0 || key.length < KEY_BYTES) return null;
  return { parameters: { N, r, p }, salt, key };
}

export async function hashPassword(password) {
  if (isPasswordTooLong(password)) throw new Error("The password is too long to hash.");
  const salt = randomBytes(SALT_BYTES);
  return formatHash(HASH_PARAMETERS, salt, await derive(password, salt, HASH_PARAMETERS, KEY_BYTES));
}

/** An oversized password or an unreadable hash is refused without hashing. */
export async function verifyPassword(password, stored) {
  const parsed = parseHash(stored);
  if (!parsed || isPasswordTooLong(password)) return false;
  const key = await derive(password, parsed.salt, parsed.parameters, parsed.key.length);
  return timingSafeEqual(key, parsed.key);
}

/** Compared against when there is no account to compare with, so that case costs the same. No password matches it. */
export const DUMMY_PASSWORD_HASH = formatHash(HASH_PARAMETERS, randomBytes(SALT_BYTES), randomBytes(KEY_BYTES));

/**
 * The key of a login-attempt counter (table admin_login_limits): a fingerprint of the address or the typed login that
 * cannot be turned back without SESSION_SECRET. `kind` is "ip" or "login".
 */
export function loginLimitKey(kind, value, secret) {
  if (!secret) throw new Error("SESSION_SECRET environment variable is not set");
  return `${kind}:${createHmac("sha256", secret).update(`login-limit\0${kind}\0${value}`).digest("base64url")}`;
}
