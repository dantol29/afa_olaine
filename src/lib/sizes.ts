/** The big and in-between text sizes of the site, in pixels: the one list. Each is the class `text-display-<N>`, defined
 *  once in globals.css (`--text-display-<N>`), shown on /admin/stils and known to the class merger in utils.ts. Sizes up
 *  to 24px that come with Tailwind's own line height keep its names (text-xs, text-sm, text-base, text-lg, text-xl, text-2xl). */
export const DISPLAY_SIZES = [12, 14, 16, 18, 20, 24, 30, 36, 42, 48, 60, 76, 96, 132, 210];

/** The heights of buttons, fields and round buttons: the class is `h-control-<name>`, `min-h-control-<name>` or
 *  `size-control-<name>`; the values are `--control-<name>` in globals.css (28, 36, 40 and 48 px). */
export const CONTROL_SIZES = ["sm", "md", "lg", "xl"];
