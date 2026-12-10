/** Why the button beside it is grey, in plain text (a tooltip alone is not seen). Nothing when it is not. */
export function DisabledReason({ text }: { text: string | null | undefined | false }) {
  return text ? <span className="max-w-xs text-xs font-normal text-slate-500">{text}</span> : null;
}
