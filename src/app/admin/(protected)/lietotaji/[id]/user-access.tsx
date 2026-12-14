"use client";

import { unstable_rethrow } from "next/navigation";
import { type ReactNode, startTransition, useActionState } from "react";

import { AdminLink } from "@/components/admin/admin-link";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { NO_ANSWER_TEXT, useConfirmStep } from "@/components/admin/confirmed-action";
import { announceSaved } from "@/components/admin/saved-notice";
import { PASSWORD_PATH } from "@/lib/auth";

import { disableAdminUser, enableAdminUser, resetAdminUserPassword } from "../actions";
import { TemporaryPassword } from "./temporary-password";

const BUTTON = "rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-club-red transition hover:bg-club-red/10";

type Answer = { error?: string; temporaryPassword?: string } | undefined;

/** One button that asks first; the answer stays here, where a new temporary password is read from. */
function useAskedAction(action: () => Promise<Answer>, done: string) {
  const [state, run, pending] = useActionState(async (): Promise<Answer> => {
    try {
      const answer = await action();
      if (!answer?.error) announceSaved(done);
      return answer;
    } catch (error) {
      unstable_rethrow(error); // A session that has ended meanwhile redirects.
      return { error: NO_ANSWER_TEXT };
    }
  }, undefined);
  const step = useConfirmStep<true>(pending, state?.error);
  return { state, step, confirm: () => startTransition(run) };
}

function AskedButton({ asked, label, title, confirmLabel, discards = true, children }: {
  asked: ReturnType<typeof useAskedAction>;
  label: string;
  title: string;
  confirmLabel: string;
  /** False where the action only gives something back. */
  discards?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <button type="button" onClick={() => asked.step.ask(true)} className={BUTTON}>{label}</button>
      <ConfirmDialog {...asked.step.dialogState} title={title} confirmLabel={confirmLabel} onConfirm={asked.confirm} discards={discards}>
        {children}
      </ConfirmDialog>
    </>
  );
}

export function UserAccess({ userId, login, isActive, mustChangePassword, isSelf }: {
  userId: number;
  login: string;
  isActive: boolean;
  mustChangePassword: boolean;
  isSelf: boolean;
}) {
  const reset = useAskedAction(() => resetAdminUserPassword(userId), "Parole atiestatīta.");
  const disable = useAskedAction(() => disableAdminUser(userId), "Piekļuve atslēgta.");
  const enable = useAskedAction(() => enableAdminUser(userId), "Piekļuve ieslēgta.");

  return (
    <section className="mt-10 max-w-md border-t border-slate-200 pt-6">
      <h2 className="mb-2 text-lg font-bold text-club-navy">Piekļuve un parole</h2>
      <p className="mb-4 text-sm text-slate-500">
        Piekļuve: {isActive ? "ieslēgta" : "atslēgta"}. Parole: {mustChangePassword ? "pagaidu (vēl nav nomainīta)" : "sava"}.
      </p>
      {isSelf ? (
        <div className="space-y-2 text-sm text-slate-500">
          <p>
            Savu paroli maina sadaļā <AdminLink href={PASSWORD_PATH} className="font-semibold text-club-red">Mans konts</AdminLink>.
          </p>
          <p>Sevi atslēgt nevar: jūs esat vienīgais aktīvais galvenais administrators.</p>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <AskedButton asked={reset} label="Atiestatīt paroli" title={`Atiestatīt paroli lietotājam „${login}”?`} confirmLabel="Atiestatīt">
            <p>Pašreizējā parole vairs nederēs, un cilvēks tiks izrakstīts visās ierīcēs. Parādīsies jauna pagaidu parole.</p>
          </AskedButton>
          {isActive ? (
            <AskedButton asked={disable} label="Atslēgt piekļuvi" title={`Atslēgt piekļuvi lietotājam „${login}”?`} confirmLabel="Atslēgt">
              <p>Cilvēks uzreiz tiks izrakstīts visās ierīcēs un vairs nevarēs ienākt. Vēlāk piekļuvi var ieslēgt atkal.</p>
            </AskedButton>
          ) : (
            <AskedButton discards={false} asked={enable} label="Ieslēgt piekļuvi" title={`Ieslēgt piekļuvi lietotājam „${login}”?`} confirmLabel="Ieslēgt">
              <p>Cilvēks atkal varēs ienākt ar savu paroli.</p>
            </AskedButton>
          )}
        </div>
      )}
      {reset.state?.temporaryPassword && (
        <div className="mt-4">
          <TemporaryPassword login={login} password={reset.state.temporaryPassword} />
        </div>
      )}
    </section>
  );
}
