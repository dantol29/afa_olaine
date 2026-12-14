import { queryParam, trailingIdFromPath } from "../html";

const LFF_HOST = /(^|\.)lff\.lv$/i;
const TEAM_PATH = /^\/klubi\/[^/]+-\d+\/?$/;

/** '/klubi/<slug>-<clubId>/?cid=<cid>' on lff.lv -> both numbers; anything else is not a link to a team page. */
export function parseLffTeamLink(url: string): { cid: string; clubId: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || !LFF_HOST.test(parsed.hostname) || !TEAM_PATH.test(parsed.pathname)) return null;
  const clubId = trailingIdFromPath(parsed.pathname);
  const cid = queryParam(parsed.href, "cid");
  return clubId && cid && /^\d+$/.test(cid) ? { cid, clubId } : null;
}
