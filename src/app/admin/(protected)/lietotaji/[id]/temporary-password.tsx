import { HelpTip } from "@/components/admin/help-tip";

/** The one showing of a temporary password: it lives only in the answer the form holds, and is gone with the page. */
export function TemporaryPassword({ login, password }: { login: string; password: string }) {
  return (
    <div role="status" className="max-w-md rounded-xl border-2 border-club-red bg-white p-4 text-sm text-club-navy">
      <p className="font-semibold">
        <span className="whitespace-nowrap">Pagaidu parole <HelpTip topic="users.temporaryPassword" label="Pagaidu parole" /></span>{" "}
        lietotājam „{login}”:
      </p>
      <p className="mt-2 select-all break-all font-mono text-lg font-bold">{password}</p>
      <p className="mt-2 text-slate-500">Pierakstiet to tagad: otrreiz tā netiks parādīta.</p>
    </div>
  );
}
