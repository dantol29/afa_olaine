import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

import { CONTROL_SIZES, DISPLAY_SIZES } from "./sizes"

// Without these names the merger takes "text-display-20" for a colour (and drops one of "text-fg" and it) and does not
// know that "h-control-md" replaces "h-9".
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: { "font-size": [{ text: DISPLAY_SIZES.map((size) => `display-${size}`) }] },
    theme: { spacing: CONTROL_SIZES.map((name) => `control-${name}`) },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
