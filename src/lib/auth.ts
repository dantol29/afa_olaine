// The admin session cookie: its name and its signed token. Used by src/proxy.ts, so nothing here may import the
// database; whether the person behind a token may still do anything is decided in src/lib/admin-session.ts.

export const SESSION_COOKIE_NAME = "afa_admin_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days
/** Marks the payload's layout; a token of another layout (the shared-password one had only an expiry) is rejected. */
const TOKEN_VERSION = "v2";
const TOKEN_NUMBER = /^\d{1,15}$/;

/** The password screen: the forced change of a temporary password and «Mans konts». */
export const PASSWORD_PATH = "/admin/parole";
/** Clears the cookie of a session that no longer counts, then shows the login page. */
export const SESSION_END_PATH = "/admin/beigt-sesiju";

export type SessionData = { userId: number; sessionVersion: number; expiresAt: number };

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  } as const;
}

function getSecretKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error("SESSION_SECRET environment variable is not set");
  }
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function toBase64Url(bytes: ArrayBuffer): string {
  const binary = String.fromCharCode(...new Uint8Array(bytes));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): ArrayBuffer {
  const padLength = (4 - (value.length % 4)) % 4;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLength);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** A signed session token: "v2.<user id>.<session version>.<expiry ms>.<base64url signature>". */
export async function createSessionToken(userId: number, sessionVersion: number): Promise<string> {
  const key = await getSecretKey();
  const payload = [TOKEN_VERSION, userId, sessionVersion, Date.now() + SESSION_MAX_AGE_SECONDS * 1000].join(".");
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload),
  );
  return `${payload}.${toBase64Url(signature)}`;
}

/** What a token says, when its signature is right and it hasn't expired; otherwise null. */
export async function verifySessionToken(token: string | undefined): Promise<SessionData | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 5 || parts[0] !== TOKEN_VERSION) return null;
  const numbers = parts.slice(1, 4);
  if (!numbers.every((part) => TOKEN_NUMBER.test(part)) || !parts[4]) return null;
  const [userId, sessionVersion, expiresAt] = numbers.map(Number);
  if (Date.now() > expiresAt) return null;

  try {
    const key = await getSecretKey();
    const isSigned = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(parts[4]),
      new TextEncoder().encode(parts.slice(0, 4).join(".")),
    );
    return isSigned ? { userId, sessionVersion, expiresAt } : null;
  } catch {
    return null;
  }
}
