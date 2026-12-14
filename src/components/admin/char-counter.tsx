import { charsLeftText, textLength } from "@/lib/record-limits";
import { cn } from "@/lib/utils";

/** The line under a field with a length limit: how much room is left, in red once the text is too long (the save then
 *  refuses it). The field has no `maxLength`, so a longer text stored earlier stays whole and can be shortened. */
export function CharCounter({ value, max, id }: { value: string; max: number; id?: string }) {
  return (
    <p id={id} className={cn("mt-1 text-xs font-normal tabular-nums", textLength(value) > max ? "font-semibold text-club-red" : "text-slate-500")}>
      {charsLeftText(value, max)}
    </p>
  );
}
