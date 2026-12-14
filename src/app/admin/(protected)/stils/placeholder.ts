// Pictures for the examples: drawn here, so the page shows no real photo and needs no file.

const svg = (from: string, to: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400"><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient><rect width="600" height="400" fill="url(#g)"/><circle cx="390" cy="130" r="45" fill="#fff" opacity=".25"/><path d="M60 330l150-170 100 110 70-60 160 120z" fill="#fff" opacity=".25"/></svg>`)}`;

export const PLACEHOLDER_PHOTOS = [svg("#4b5563", "#1f2937"), svg("#7c5a2a", "#2b1f10"), svg("#31465a", "#16202a")];
