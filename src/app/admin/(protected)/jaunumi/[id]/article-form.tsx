"use client";

import Image from "next/image";
import { useState } from "react";

import { useConfirmedForm } from "@/components/admin/confirmed-form";
import { SaveButton } from "@/components/admin/save-button";
import { RichTextEditor } from "@/components/admin/rich-text-editor";
import { articleBodyToEditorHtml } from "@/lib/article-body";
import { handleImageInputChange } from "@/lib/client-image-resize";
import { MAX_BODY_LENGTH } from "@/lib/content-limits";
import { NEW_RECORD_EFFECTS, siteEffectLines } from "@/lib/admin-site-effects";
import { createArticle, updateArticle } from "../actions";
import { DateField } from "@/components/admin/date-field";
import { HelpTip } from "@/components/admin/help-tip";

const CATEGORIES = ["Klubs", "Komandas", "Spēles", "Treniņi", "Pasākumi"] as const;

type Article = {
  id: number;
  title: string;
  excerpt: string;
  date: string;
  category: (typeof CATEGORIES)[number];
  /** Empty for a club-wide article. */
  teamIds: number[];
  authorStaffId: number | null;
  /** Cover photo address. */
  image: string;
  body: string;
  /** Gallery photo addresses, in order. */
  gallery: string[];
};
type TeamGroup = { sport: string; options: { id: number; name: string }[] };
type AuthorOption = { id: number; name: string; isVisible: boolean };

export function ArticleForm(
  props:
    | { mode: "create"; teamGroups: TeamGroup[]; authorOptions: AuthorOption[] }
    | { mode: "edit"; article: Article; teamGroups: TeamGroup[]; authorOptions: AuthorOption[] },
) {
  const action =
    props.mode === "create" ? createArticle : updateArticle.bind(null, props.article.id);
  const article = props.mode === "edit" ? props.article : null;
  const { formRef, onSubmit, saveButton, state, dialog } = useConfirmedForm(action, {
    mode: article ? "edit" : "create",
    title: article ? `Saglabāt rakstu „${article.title}”?` : "Izveidot rakstu?",
    effects: article ? (changes) => siteEffectLines("article", changes) : NEW_RECORD_EFFECTS.article,
  });
  const [date, setDate] = useState(article?.date ?? "");
  const [teamIds, setTeamIds] = useState<number[]>(article?.teamIds ?? []);

  const highlightUrls = article?.gallery ?? [];

  return (
    <form ref={formRef} onSubmit={onSubmit} className="max-w-2xl">
      {props.mode === "create" && <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Jauns raksts</h1>}

      <label className="block text-sm font-semibold text-club-navy">
        <span className="whitespace-nowrap">Virsraksts <HelpTip topic="article.address" label="Virsraksts" /></span>
        <input
          type="text"
          name="title"
          required
          defaultValue={article?.title ?? ""}
          className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red"
        />
      </label>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        <span className="whitespace-nowrap">Ievads <HelpTip topic="article.excerpt" label="Ievads" /></span>
        <textarea
          name="excerpt"
          required
          rows={2}
          defaultValue={article?.excerpt ?? ""}
          className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red"
        />
      </label>

      <div className="mt-4 flex gap-4">
        <DateField name="date" label="Datums" help={<HelpTip topic="article.date" label="Datums" />} required value={date} onChange={setDate} className="flex-1" />

        <label className="block flex-1 text-sm font-semibold text-club-navy">
          <span className="whitespace-nowrap">Kategorija <HelpTip topic="article.category" label="Kategorija" /></span>
          <select
            name="category"
            required
            defaultValue={article?.category ?? ""}
            className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red"
          >
            <option value="" disabled>
              Izvēlies...
            </option>
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset className="mt-4">
        <legend className="text-sm font-semibold text-club-navy"><span className="whitespace-nowrap">Komandas <HelpTip topic="article.teams" label="Komandas" /></span></legend>
        <p className="text-xs text-slate-500">Nav obligātas. Raksts bez komandām attiecas uz visu klubu un komandu filtrā netiek rādīts.</p>
        {props.teamGroups.map((group) => (
          <div key={group.sport} role="group" aria-label={group.sport} className="mt-2">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-400">{group.sport}</span>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5">
              {group.options.map((team) => (
                <label key={team.id} className="flex items-center gap-2 text-sm text-club-navy">
                  <input
                    type="checkbox"
                    name="teamIds"
                    value={team.id}
                    checked={teamIds.includes(team.id)}
                    onChange={(changeEvent) =>
                      setTeamIds((current) => (changeEvent.target.checked ? [...current, team.id] : current.filter((id) => id !== team.id)))
                    }
                  />
                  {team.name}
                </label>
              ))}
            </div>
          </div>
        ))}
      </fieldset>

      <label className="mt-4 block text-sm font-semibold text-club-navy">
        Autors (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="article.author" label="Autors" /></span>
        <select
          name="authorStaffId"
          defaultValue={article?.authorStaffId ?? ""}
          className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red"
        >
          <option value="">—</option>
          {props.authorOptions.map((author) => (
            // A hidden person can still sign an article; greyed so the admin notices the name is not on the site.
            <option key={author.id} value={author.id} className={author.isVisible ? undefined : "text-slate-400"}>
              {author.isVisible ? author.name : `${author.name} (slēpts)`}
            </option>
          ))}
        </select>
        <p className="mt-1.5 text-xs text-slate-400">
          Rakstā rāda autora vārdu un galveno lomu no cilvēka kartītes sadaļā Vadība; foto nerāda.
        </p>
      </label>

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy"><span className="whitespace-nowrap">Attēls <HelpTip topic="article.image" label="Attēls" /></span></span>
        {article?.image && (
          <Image
            src={article.image}
            alt={article.title}
            width={120}
            height={80}
            className="mt-1.5 h-20 w-32 rounded-lg object-cover"
          />
        )}
        <input
          type="file"
          onChange={handleImageInputChange}
          name="image"
          data-change-label="Attēls"
          accept="image/*"
          required={props.mode === "create"}
          className="mt-1.5 block w-full text-sm text-club-navy file:mr-3 file:rounded-lg file:border-0 file:bg-club-gray-light file:px-3 file:py-2 file:text-sm file:font-semibold file:text-club-navy hover:file:bg-slate-200"
        />
      </div>

      <div className="mt-4 text-sm font-semibold text-club-navy">
        Raksta teksts
        <RichTextEditor
          name="body"
          label="Raksta teksts"
          placeholder="Raksti ziņas tekstu…"
          defaultValue={articleBodyToEditorHtml(article?.body ?? "")}
          maxLength={MAX_BODY_LENGTH}
          requiredMessage="Raksta teksts ir obligāts."
        />
        <span className="mt-1 block text-xs font-normal text-slate-400">Jauna rindkopa: Enter. Jauna rinda tajā pašā rindkopā: Shift + Enter.</span>
      </div>

      <div className="mt-4">
        <span className="block text-sm font-semibold text-club-navy">
          Galerija (nav <span className="whitespace-nowrap">obligāts) <HelpTip topic="content.gallery" label="Galerija" /></span>
        </span>
        {highlightUrls.length > 0 && (
          <div className="mt-1.5 flex gap-2">
            {highlightUrls.map((url) => (
              <Image
                key={url}
                src={url}
                alt=""
                width={60}
                height={60}
                className="h-14 w-14 rounded-lg object-cover"
              />
            ))}
          </div>
        )}
        <input
          type="file"
          onChange={handleImageInputChange}
          name="highlights"
          data-change-label="Galerija"
          accept="image/*"
          multiple
          className="mt-1.5 block w-full text-sm text-club-navy file:mr-3 file:rounded-lg file:border-0 file:bg-club-gray-light file:px-3 file:py-2 file:text-sm file:font-semibold file:text-club-navy hover:file:bg-slate-200"
        />
        <p className="mt-1 text-xs text-slate-400">Jaunu attēlu augšupielāde aizstās esošos.</p>
        {highlightUrls.length > 0 && (
          <label className="mt-2 flex items-center gap-2 text-sm text-club-navy">
            <input type="checkbox" name="removeHighlights" />
            Noņemt esošos attēlus
          </label>
        )}
      </div>

      {state?.error && <p className="mt-3 text-sm font-semibold text-club-red">{state.error}</p>}

      <SaveButton label={article ? "Saglabāt" : "Izveidot rakstu"} {...saveButton} className="mt-6" />
      {dialog}
    </form>
  );
}
