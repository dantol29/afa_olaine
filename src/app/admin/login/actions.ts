"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { db } from "@/db/client";
import { LOGIN_PATH } from "@/lib/admin-only";
import { endSessions, signIn } from "@/lib/admin-sign-in";
import {
  PASSWORD_PATH,
  SESSION_COOKIE_NAME,
  createSessionToken,
  sessionCookieOptions,
  verifySessionToken,
} from "@/lib/auth";
import { clientIpFromForwardedFor } from "@/lib/client-ip";

const REFUSALS = {
  invalid: "Nepareizs lietotājvārds vai parole.",
  limited: "Pārāk daudz mēģinājumu. Mēģini vēlreiz pēc 10 minūtēm.",
  busy: "Serveris šobrīd ir aizņemts. Mēģini vēlreiz pēc brīža.",
} as const;

export async function login(
  _prevState: { error?: string; login?: string } | undefined,
  formData: FormData,
) {
  const headersList = await headers();
  const address = clientIpFromForwardedFor(headersList.get("x-forwarded-for"));
  const typedLogin = String(formData.get("login") ?? "");

  const result = await signIn(db, { login: typedLogin, password: String(formData.get("password") ?? ""), address });
  // The login goes back to the form, which React empties after its action.
  if (!result.ok) return { error: REFUSALS[result.reason], login: typedLogin };

  const token = await createSessionToken(result.user.id, result.user.sessionVersion);
  (await cookies()).set(SESSION_COOKIE_NAME, token, sessionCookieOptions());

  redirect(result.user.mustChangePassword ? PASSWORD_PATH : "/admin");
}

export async function logout() {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  // A busy database must not keep the person signed in on this device: the cookie goes either way.
  if (session) await endSessions(db, session).catch((error) => console.error("Could not end the sessions at sign-out", error));
  cookieStore.delete(SESSION_COOKIE_NAME);
  redirect(LOGIN_PATH);
}
