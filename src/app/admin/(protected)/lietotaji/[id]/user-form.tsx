"use client";

import { AdminLink } from "@/components/admin/admin-link";
import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";

import { createAdminUser, type CreateUserState, updateAdminUser } from "../actions";
import { TemporaryPassword } from "./temporary-password";

type User = { id: number; displayName: string; email: string | null };

const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export function UserForm(props: { mode: "create" } | { mode: "edit"; user: User }) {
  const user = props.mode === "edit" ? props.user : null;
  const action = props.mode === "create" ? createAdminUser : updateAdminUser.bind(null, props.user.id);
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm<NonNullable<CreateUserState>>(action, {
    mode: user ? "edit" : "create",
    title: user ? `Saglabāt lietotāju „${user.displayName}”?` : "Izveidot lietotāju?",
  });

  if (state?.created) {
    return (
      <div>
        <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Lietotājs izveidots</h1>
        <TemporaryPassword login={state.created.login} password={state.created.temporaryPassword} />
        <p className="mt-6 flex gap-6 text-sm font-semibold text-club-red">
          <AdminLink href="/admin/lietotaji">Uz lietotāju sarakstu</AdminLink>
          <AdminLink href={`/admin/lietotaji/${state.created.id}`}>Atvērt lietotāju</AdminLink>
        </p>
        {dialog}
      </div>
    );
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-md">
      {!user && (
        <>
          <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauns lietotājs</h1>
          <label className="mb-4 block text-sm font-semibold text-club-navy">
            Lietotājvārds
            <input type="text" name="login" required autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="vards.uzvards" className={FIELD_CLASS} />
            <span className="mt-1 block text-xs font-normal text-slate-400">Mazie latīņu burti bez garumzīmēm, cipari, punkts, _ vai -. Vēlāk to nevar mainīt.</span>
          </label>
        </>
      )}

      <label className="block text-sm font-semibold text-club-navy">
        Vārds
        <input type="text" name="displayName" required autoComplete="off" defaultValue={user?.displayName ?? ""} className={FIELD_CLASS} />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        E-pasts (nav obligāts)
        <input type="email" name="email" autoComplete="off" defaultValue={user?.email ?? ""} className={FIELD_CLASS} />
      </label>

      {state?.error && <p role="alert" className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={user ? "Saglabāt" : "Izveidot lietotāju"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
