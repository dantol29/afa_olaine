import { UserRound } from "lucide-react";
import Image from "next/image";

import { cn } from "@/lib/utils";

// A person's photo in the admin. Photos are upright (3:4), so they are shown whole in an upright box: cropping them
// into a square cut the head off.

const SIZES = {
  /** A row of a people list. */
  list: { width: 36, height: 48, box: "h-12 w-9", icon: "size-5" },
  /** A low row of a roster: no taller than its fields. */
  low: { width: 30, height: 40, box: "h-10 w-[30px]", icon: "size-4" },
  /** A row that compares photos. */
  row: { width: 48, height: 64, box: "h-16 w-12", icon: "size-6" },
  /** The person's own form. */
  card: { width: 90, height: 120, box: "h-30 w-[90px]", icon: "size-8" },
} as const;

export function PersonPhoto({ src, name, size = "list", className }: {
  src: string | null;
  /** Alternative text of the photo. */
  name: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const { width, height, box, icon } = SIZES[size];
  if (!src) {
    return (
      <div className={cn("flex shrink-0 items-center justify-center rounded-lg bg-club-gray-light", box, className)}>
        <UserRound aria-hidden="true" className={cn("text-club-muted", icon)} strokeWidth={1.5} />
      </div>
    );
  }
  return <Image src={src} alt={name} width={width} height={height} className={cn("shrink-0 rounded-lg bg-club-gray-light object-contain object-bottom", box, className)} />;
}
