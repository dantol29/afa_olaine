// What a click on a link does inside «Priekšskatīt». The frame itself never leaves the preview, and the form behind
// it keeps what is typed.

/** "tab": open it in a new tab; "browser": leave it to the browser (a jump inside the page, the mail or phone app,
 *  a click the person already aimed at a new tab). */
export function previewLinkAction(href: string, click: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): "tab" | "browser" {
  if (href.startsWith("#") || /^(mailto:|tel:)/i.test(href)) return "browser";
  return click.ctrlKey || click.metaKey || click.shiftKey ? "browser" : "tab";
}
