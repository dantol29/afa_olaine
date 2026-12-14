"use client";

import { useAdminForm } from "@/components/admin/admin-form";
import { SaveButton } from "@/components/admin/save-button";

import { changePassword } from "./actions";

const FIELD = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

const FIELDS = [
  { name: "currentPassword", label: "Pašreizējā parole", autoComplete: "current-password" },
  { name: "newPassword", label: "Jaunā parole", autoComplete: "new-password" },
  { name: "repeatedPassword", label: "Jaunā parole vēlreiz", autoComplete: "new-password" },
];

export function PasswordForm({ login }: { login: string }) {
  const { state, submit, pending } = useAdminForm(changePassword);

  return (
    <form onSubmit={submit} className="space-y-4">
      {/* Lets a password manager file the new password under the right account. */}
      <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
      {FIELDS.map((field) => (
        <label key={field.name} className="block text-sm font-semibold text-club-navy">
          {field.label}
          <input type="password" name={field.name} autoComplete={field.autoComplete} required className={FIELD} />
        </label>
      ))}
      <p className="text-xs text-slate-500">
        No 12 līdz 128 rakstzīmēm; vismaz viens lielais burts, cipars un simbols. Nedrīkst
        sakrist ar lietotājvārdu vai saturēt kluba, stadiona un futbola vārdus.
      </p>
      {state?.error && <p role="alert" className="text-sm font-semibold text-club-red">{state.error}</p>}
      <SaveButton label="Mainīt paroli" pending={pending} />
    </form>
  );
}
