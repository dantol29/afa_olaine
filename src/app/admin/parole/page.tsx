import { ArrowLeft, LogOut } from "lucide-react";

import { logout } from "@/app/admin/login/actions";
import { AdminLink } from "@/components/admin/admin-link";
import { requirePasswordAccess } from "@/lib/admin-session";

import { PasswordForm } from "./password-form";

// «Mans konts», and the only screen open while a password is temporary. Outside the (protected) group so that it has no
// admin menu, whose screens are closed at that moment.

export const dynamic = "force-dynamic";

export default async function AdminPasswordPage() {
  const user = await requirePasswordAccess();
  return (
    <main className="admin-theme min-h-screen bg-[#050505] text-white">
      <div className="admin-main mx-auto w-full max-w-xl px-6 py-8 sm:py-12">
        <h1 className="mb-2 text-2xl font-extrabold text-club-navy">Mans konts</h1>
        <p className="mb-6 text-sm text-slate-600">{user.displayName} ({user.login})</p>
        <section className="rounded-xl bg-white p-6 shadow-sm">
          {user.mustChangePassword && (
            <p className="mb-5 rounded-lg bg-club-gray-light p-3 text-sm font-semibold text-club-red">
              Parole ir pagaidu. Nomainiet to, lai turpinātu.
            </p>
          )}
          <PasswordForm login={user.login} />
        </section>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 text-sm">
          {user.mustChangePassword ? <span /> : (
            <AdminLink href="/admin" className="inline-flex items-center gap-2 font-semibold text-club-red">
              <ArrowLeft className="size-4" aria-hidden="true" />
              Uz administrāciju
            </AdminLink>
          )}
          <form action={logout}>
            <button type="submit" className="inline-flex items-center gap-2 font-semibold text-club-red">
              <LogOut className="size-4" aria-hidden="true" />
              Iziet
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
