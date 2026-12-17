import { DiagnosticsRefusal, type DiagnosticsBundle } from "@/lib/diagnostics/export";

const NO_STORE = "no-store";
const TEXT_HEADERS = { "content-type": "text/plain; charset=utf-8", "cache-control": NO_STORE };
export const FAILURE_TEXT = "Kopiju neizdevās izveidot. Mēģiniet vēlreiz vai skatiet servera žurnālu.";

/** The answer of the download address: the zip as an attachment, or a refusal in plain text with its status. */
export async function respondWithBundle(create: () => Promise<DiagnosticsBundle>): Promise<Response> {
  try {
    const { fileName, zip } = await create();
    // A view of the same memory: no second copy of the bundle.
    return new Response(new Uint8Array(zip.buffer as ArrayBuffer, zip.byteOffset, zip.length), {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${fileName}"`,
        "content-length": String(zip.length),
        "cache-control": NO_STORE,
      },
    });
  } catch (error) {
    if (error instanceof DiagnosticsRefusal) return new Response(error.message, { status: error.status, headers: TEXT_HEADERS });
    console.error("Diagnostics export failed", error);
    return new Response(FAILURE_TEXT, { status: 500, headers: TEXT_HEADERS });
  }
}

export const CROSS_SITE_TEXT = "Kopiju var lejupielādēt tikai no administrācijas lapas.";

/**
 * Refuses a request a browser marks as coming from another site (`Sec-Fetch-Site` anything but same-origin / none:
 * a typed address or a bookmark is "none"), so a page of another site cannot make the admin's browser start a heavy
 * export. A client that sends no such header (curl, older browsers) is let through: it still needs the session.
 */
export function crossSiteRefusal(headers: Headers, text: string = CROSS_SITE_TEXT): Response | null {
  const site = headers.get("sec-fetch-site");
  if (site === null || site === "same-origin" || site === "none") return null;
  return new Response(text, { status: 403, headers: TEXT_HEADERS });
}
