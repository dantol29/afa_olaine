"use client";

import Image from "next/image";
import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { HelpTip } from "@/components/admin/help-tip";
import type { ReactNode } from "react";
import { handleImageInputChange } from "@/lib/client-image-resize";

import { siteEffectLines } from "@/lib/admin-site-effects";
import type { SiteSettings } from "@/lib/site-settings";

import { updateSiteSettings } from "./actions";

const FIELD_CLASS =
  "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

function Field({
  label,
  help,
  name,
  defaultValue,
  type = "text",
}: {
  label: string;
  help?: ReactNode;
  name: keyof SiteSettings;
  defaultValue: string;
  type?: string;
}) {
  return (
    <label className="block text-sm font-semibold text-club-navy">
      {label} {help}
      <input
        type={type}
        name={name}
        required
        defaultValue={defaultValue}
        className={FIELD_CLASS}
      />
    </label>
  );
}

export function SiteSettingsForm({ settings, homepagePhoto }: { settings: SiteSettings; homepagePhoto: string | null }) {
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(updateSiteSettings, {
    mode: "edit",
    title: "Saglabāt iestatījumus?",
    effects: (changes) => siteEffectLines("siteSettings", changes),
  });

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-lg">
      <div className="flex flex-col gap-4">
        <Field
          label="Biedrības nosaukums" help={<HelpTip topic="settings.company" label="Biedrības nosaukums" />}
          name="legalName"
          defaultValue={settings.legalName}
        />
        <Field
          label="Juridiskā adrese" help={<HelpTip topic="settings.legalAddress" label="Juridiskā adrese" />}
          name="legalAddress"
          defaultValue={settings.legalAddress}
        />
        <Field
          label="Reģistrācijas numurs"
          name="regNr"
          defaultValue={settings.regNr}
        />

        <div className="mt-2 border-t border-slate-200 pt-4">
          <p className="text-xs font-bold tracking-[0.15em] text-slate-400 uppercase">
            Bankas rekvizīti
          </p>
        </div>
        <Field
          label="Bankas nosaukums"
          name="bankName"
          defaultValue={settings.bankName}
        />
        <Field
          label="Konta numurs"
          name="bankAccount"
          defaultValue={settings.bankAccount}
        />
        <Field label="Kods" name="bankCode" defaultValue={settings.bankCode} />

        <div className="mt-2 border-t border-slate-200 pt-4">
          <p className="text-xs font-bold tracking-[0.15em] text-slate-400 uppercase">
            Kontakti
          </p>
        </div>
        <Field
          label="Stadiona adrese" help={<HelpTip topic="settings.stadiumAddress" label="Stadiona adrese" />}
          name="stadiumAddress"
          defaultValue={settings.stadiumAddress}
        />
        <Field label="Tālrunis" help={<HelpTip topic="settings.phone" label="Tālrunis" />} name="phone" defaultValue={settings.phone} />
        <Field
          label="E-pasts" help={<HelpTip topic="settings.email" label="E-pasts" />}
          name="email"
          type="email"
          defaultValue={settings.email}
        />
      </div>

      {state?.error && (
        <p className="mt-4 text-sm font-semibold text-club-red">
          {state.error}
        </p>
      )}

      <section aria-labelledby="homepage-photo-title" className="mt-8 border-t border-slate-200 pt-6">
        <div className="mb-4 flex items-center gap-1">
          <h2 id="homepage-photo-title" className="text-lg font-bold text-club-navy">Sākumlapas attēls</h2>
          <HelpTip topic="settings.homepagePhoto" label="Sākumlapas attēls" />
        </div>
        <Image src={homepagePhoto || "/info-akademija.jpg"} alt="Pašreizējais sākumlapas attēls" width={640} height={360} className="mb-4 aspect-video w-full object-cover" />
        <label className="block text-sm font-semibold text-club-navy">
          Augšupielādēt attēlu (JPEG, PNG vai WebP, līdz 5 MB)
          <input key={homepagePhoto ?? ""} type="file" name="homepagePhoto" data-change-label="Sākumlapas attēls" accept="image/jpeg,image/png,image/webp" onChange={handleImageInputChange} className={FIELD_CLASS} />
        </label>
        {homepagePhoto && (
          <label className="mt-3 flex items-center gap-2 text-sm text-club-navy">
            <input key={homepagePhoto} type="checkbox" name="resetHomepagePhoto" />
            Atjaunot noklusējuma attēlu
          </label>
        )}
      </section>

      <SaveButton label="Saglabāt" {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
