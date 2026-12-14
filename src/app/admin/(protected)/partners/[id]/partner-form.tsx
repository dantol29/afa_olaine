"use client";

import Image from "next/image";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { HelpTip } from "@/components/admin/help-tip";
import { handleImageInputChange } from "@/lib/client-image-resize";

import { NEW_RECORD_EFFECTS, siteEffectLines } from "@/lib/admin-site-effects";
import { createPartner, updatePartner } from "../actions";

type Partner = {
  id: number;
  name: string;
  logoUrl: string;
  size: "lg" | "sm";
  needsWhite: boolean;
  websiteUrl: string | null;
};

export function PartnerForm(
  props: { mode: "create" } | { mode: "edit"; partner: Partner },
) {
  const action =
    props.mode === "create" ? createPartner : updatePartner.bind(null, props.partner.id);
  const partner = props.mode === "edit" ? props.partner : null;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    mode: partner ? "edit" : "create",
    title: partner ? `Saglabāt partneri „${partner.name}”?` : "Izveidot partneri?",
    effects: partner ? (changes) => siteEffectLines("partner", changes) : NEW_RECORD_EFFECTS.partner,
  });

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-md">
      {props.mode === "create" && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauns partneris</h1>}

      <label className="block text-sm font-semibold text-club-navy">
        Nosaukums
        <input
          type="text"
          name="name"
          required
          placeholder="Latvijas Futbola Federācija"
          defaultValue={partner?.name ?? ""}
          className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red"
        />
      </label>

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy"><span className="whitespace-nowrap">Logotips <HelpTip topic="partner.logo" label="Logotips" /></span></span>
        {partner?.logoUrl && (
          <Image
            src={partner.logoUrl}
            alt={partner.name}
            width={120}
            height={80}
            className="mt-1.5 h-16 w-28 rounded-lg bg-club-gray-light object-contain p-1"
          />
        )}
        <input
          type="file"
          onChange={handleImageInputChange}
          name="logo"
          data-change-label="Logotips"
          accept="image/*"
          required={props.mode === "create"}
          className="mt-1.5 block w-full text-sm text-club-navy file:mr-3 file:rounded-lg file:border-0 file:bg-club-gray-light file:px-3 file:py-2 file:text-sm file:font-semibold file:text-club-navy hover:file:bg-slate-200"
        />
        <p className="mt-1.5 text-xs text-slate-400">
          Šis pats logotips tiek rādīts arī kājenē (tumšā fonā) — vajadzības gadījumā to var
          invertēt uz baltu ar zemāk esošo opciju.
        </p>
      </div>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        <span className="whitespace-nowrap">Izmērs <HelpTip topic="partner.size" label="Izmērs" /></span>
        <select
          name="size"
          required
          defaultValue={partner?.size ?? "lg"}
          className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red"
        >
          <option value="lg">Liels</option>
          <option value="sm">Mazs</option>
        </select>
      </label>

      <label className="mt-4 flex items-center gap-2 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="needsWhite" data-change-label="Balts uz tumša fona" defaultChecked={partner?.needsWhite ?? false} />
        <span>Balts uz tumša fona (invertē logotipu <span className="whitespace-nowrap">kājenē) <HelpTip topic="partner.needsWhite" label="Balts uz tumša fona" /></span></span>
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Saite (nav <span className="whitespace-nowrap">obligāta) <HelpTip topic="partner.website" label="Saite" /></span>
        <input
          type="url"
          name="websiteUrl"
          placeholder="https://example.com"
          defaultValue={partner?.websiteUrl ?? ""}
          className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red"
        />
        <p className="mt-1.5 text-xs text-slate-400">
          Ja aizpildīts, logotips būs klikšķināms un atvērs šo saiti jaunā cilnē.
        </p>
      </label>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={partner ? "Saglabāt" : "Izveidot partneri"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
