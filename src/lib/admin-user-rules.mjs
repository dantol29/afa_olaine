// The rules about admin users that need no database: one copy for the screen «Lietotāji» and for the server command
// scripts/admin-user.mjs, which runs under bare Node on the host (hence plain JavaScript). Each side words a refusal
// itself, so a problem is returned as a code.

export const DISPLAY_NAME_MAX_LENGTH = 100;
export const EMAIL_MAX_LENGTH = 254;
/** Something@something.something: whether the address exists only a letter could tell, and the site sends none. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeDisplayName(raw) {
  // Control and invisible characters (they come along with pasted text) would leave a name that shows as nothing.
  return String(raw ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
}

/** For a normalized name: "empty", "too-long" or null. */
export function displayNameProblem(name) {
  if (!name) return "empty";
  return [...name].length > DISPLAY_NAME_MAX_LENGTH ? "too-long" : null;
}

/** An address is optional; an empty field is stored as no address. */
export function normalizeEmail(raw) {
  return String(raw ?? "").trim() || null;
}

/** For a normalized address: "invalid" or null. */
export function emailProblem(email) {
  if (email === null) return null;
  return email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email) ? "invalid" : null;
}

/** Whether switching this person off would leave no owner who can sign in. */
export function isLastEnabledOwner({ role, isActive }, otherEnabledOwners) {
  return role === "owner" && Boolean(isActive) && Number(otherEnabledOwners) === 0;
}
