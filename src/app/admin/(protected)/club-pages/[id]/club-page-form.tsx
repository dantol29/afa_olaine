"use client";

import { useState } from "react";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { RichTextEditor } from "@/components/admin/rich-text-editor";
import { MAX_BODY_LENGTH } from "@/lib/content-limits";
import { NEW_RECORD_EFFECTS, siteEffectLines } from "@/lib/admin-site-effects";
import { createClubPage, updateClubPage } from "../actions";
import type { ClubPageMedia } from "@/lib/club-page-media";
import { PageActionsEditor } from "@/components/admin/page-actions-editor";
import { PagePhotosEditor } from "@/components/admin/page-photos-editor";
import { ClubPagePreviewButton } from "@/components/admin/club-page-preview";
import { HelpTip } from "@/components/admin/help-tip";

type ClubPage = {
  id: number;
  title: string;
  slug: string;
  description: string;
  body: string;
  /** Layout, photos and buttons, edited together below the text. */
  media: ClubPageMedia;
  displayOrder: number;
  isPublished: boolean;
};

const FIELD = "mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

function slugify(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function ClubPageForm(props: { mode: "create" } | { mode: "edit"; page: ClubPage }) {
  const page = props.mode === "edit" ? props.page : null;
  const action = props.mode === "create" ? createClubPage : updateClubPage.bind(null, props.page.id);
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    mode: page ? "edit" : "create",
    title: page ? `Saglabāt lapu „${page.title}”?` : "Izveidot lapu?",
    effects: page ? (changes) => siteEffectLines("clubPage", changes) : NEW_RECORD_EFFECTS.clubPage,
  });
  const [slug, setSlug] = useState(page?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(props.mode === "edit");
  const media: ClubPageMedia = page?.media ?? { layout: "gallery", photos: [], actions: [] };

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-2xl">
      {props.mode === "create" && (
        <>
          <h1 className="mb-1 text-2xl font-extrabold text-club-navy">Jauna kluba lapa</h1>
          <p className="mb-6 text-sm text-slate-500">Jauna lapa ir melnraksts, kamēr to neatzīmē kā publicētu; publicēta lapa parādās galvenajā navigācijā.</p>
        </>
      )}

      <label className="block text-sm font-semibold text-club-navy">
        Virsraksts
        <input name="title" required maxLength={120} defaultValue={page?.title ?? ""}
          onChange={(event) => { if (!slugTouched) setSlug(slugify(event.target.value)); }} className={FIELD} />
      </label>
      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Lapas <span className="whitespace-nowrap">saite <HelpTip topic="clubPage.slug" label="Lapas saite" /></span>
        <div className="mt-1.5 flex items-center rounded-lg border border-slate-200 bg-white focus-within:border-club-red">
          <span className="shrink-0 pl-3 text-sm text-slate-400">/klubs/</span>
          <input name="slug" required maxLength={100} value={slug}
            onChange={(event) => { setSlugTouched(true); setSlug(slugify(event.target.value)); }}
            className="min-w-0 flex-1 rounded-lg px-1 py-2 text-sm text-club-navy outline-none" />
        </div>
      </label>
      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Īsais <span className="whitespace-nowrap">apraksts <HelpTip topic="clubPage.description" label="Īsais apraksts" /></span>
        <textarea name="description" required maxLength={240} rows={2} defaultValue={page?.description ?? ""} className={FIELD} />
        <span className="mt-1 block text-xs font-normal text-slate-400">Redzams zem lapas virsraksta un meklētāju rezultātos.</span>
      </label>
      <div className="mt-4 text-sm font-semibold text-club-navy">
        Lapas teksts
        <RichTextEditor name="body" label="Lapas teksts" defaultValue={page?.body ?? ""} enableTables maxLength={MAX_BODY_LENGTH} requiredMessage="Lapas teksts ir obligāts." />
      </div>
      <PageActionsEditor initialActions={media.actions} />
      <PagePhotosEditor media={media} />
      <label className="mt-4 block max-w-40 text-sm font-semibold text-club-navy">
        Secība <span className="whitespace-nowrap">izvēlnē <HelpTip topic="clubPage.order" label="Secība izvēlnē" /></span>
        <input type="number" name="displayOrder" step={1} defaultValue={page?.displayOrder ?? 0} className={FIELD} />
      </label>
      <label className="mt-4 flex items-center gap-3 text-sm font-semibold text-club-navy">
        <input type="checkbox" name="isPublished" defaultChecked={page?.isPublished ?? false} className="h-4 w-4 accent-club-red" />
        <span>Publicēta un redzama <span className="whitespace-nowrap">izvēlnē <HelpTip topic="clubPage.published" label="Publicēta un redzama izvēlnē" /></span></span>
      </label>
      {state?.error && <p className="mt-4 text-sm font-semibold text-club-red">{state.error}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <SaveButton label={page ? "Saglabāt" : "Izveidot lapu"} {...saveButton} />
        <ClubPagePreviewButton formRef={formRef} photos={media.photos} />
      </div>
      {dialog}
    </form>
  );
}
