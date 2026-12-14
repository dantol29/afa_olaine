// When the public header turns dark. It lies over the page, so it has to before the page's big title reaches it.

/** From this width the header is the desktop one, with the menu written out. */
const DESKTOP_WIDTH = 1024;
/** The header's own height, and the room its hanging logo takes: a title higher than that would lie under it. */
const DESKTOP = { height: 80, logoBottom: 104 };
const PHONE = { height: 76, logoBottom: 96 };
/** How far a page without a top part is scrolled before the header turns dark. */
const PLAIN_PAGE_SCROLL = 24;

export function isHeaderSolid({ width, scrollY, hash, heroBottom, titleTop }: {
  width: number;
  scrollY: number;
  hash: string;
  /** Where the page's top part (photo or painted band) ends on the screen; null on a page without one. */
  heroBottom: number | null;
  /** Where the page's title starts on the screen; null when the page has none. */
  titleTop: number | null;
}): boolean {
  if (heroBottom === null) return scrollY > PLAIN_PAGE_SCROLL || hash.length > 0;
  const { height, logoBottom } = width >= DESKTOP_WIDTH ? DESKTOP : PHONE;
  return heroBottom <= height || (scrollY > 0 && titleTop !== null && titleTop <= logoBottom);
}
