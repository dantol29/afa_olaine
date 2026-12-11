"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import type { FormResult } from "@/components/admin/admin-form";
import { db } from "@/db/client";
import { savedHref } from "@/lib/admin-saved";
import { requirePasswordAccess } from "@/lib/admin-session";
import { changeOwnPassword } from "@/lib/admin-sign-in";
import { createSessionToken, SESSION_COOKIE_NAME, SESSION_END_PATH, sessionCookieOptions } from "@/lib/auth";
import { clientIpFromForwardedFor } from "@/lib/client-ip";

const REFUSALS = {
  "wrong-current": "Pašreizējā parole nav pareiza.",
  limited: "Pārāk daudz mēģinājumu. Mēģini vēlreiz pēc 10 minūtēm.",
  busy: "Serveris šobrīd ir aizņemts. Mēģini vēlreiz pēc brīža.",
} as const;

export async function changePassword(_prevState: FormResult, formData: FormData): Promise<FormResult> {
  const user = await requirePasswordAccess();
  const newPassword = String(formData.get("newPassword") ?? "");
  if (newPassword !== String(formData.get("repeatedPassword") ?? "")) return { error: "Jaunā parole abos laukos nesakrīt." };

  const result = await changeOwnPassword(db, {
    userId: user.id,
    sessionVersion: user.sessionVersion,
    currentPassword: String(formData.get("currentPassword") ?? ""),
    newPassword,
    address: clientIpFromForwardedFor((await headers()).get("x-forwarded-for")),
  });
  if (!result.ok) {
    if (result.reason === "stale") redirect(SESSION_END_PATH);
    return { error: result.reason === "rejected" ? result.message : REFUSALS[result.reason] };
  }

  // Every older session of this person has just ended, this one too: it gets the new one.
  (await cookies()).set(SESSION_COOKIE_NAME, await createSessionToken(user.id, result.sessionVersion), sessionCookieOptions());
  redirect(savedHref("/admin"));
}
