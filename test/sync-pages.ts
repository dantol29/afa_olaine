// Builders of invented LFF pages for the sync pipeline tests. The markup copies test/fixtures/sync/lff/*.html (the
// shape of the real pages); every club, person, number and venue is made up. Each scenario changes one value of a
// page instead of keeping a copy of the whole page per case.
import { lffTeamUrl } from "./sync-builders";

/** `logo`: the address of the club's logo in the games list (a sample LFF address when omitted). */
export type PageClub = { name: string; clubId: string; slug?: string; logo?: string };
export type PageGame = {
  id: string | null; date: string; time: string | null; home: PageClub; away: PageClub;
  venue?: string | null; score?: [number, number] | null; round?: string | null;
  /** Path of the protocol page, e.g. "/speles/game-9001/"; null — no link. */
  protocol?: string | null;
  /** A result mark written on both clubs instead of a score («Pārcelts»). */
  mark?: string;
};
export type PageRosterRow = { personId: string; name: string; birthDate: string; group?: string; goals?: number };
export type PagePerson = { name: string; id?: string };
/** A line-up row of the protocol tab: shirt number, name, and the «(C)» / «(G)» marks. */
export type PageLineupRow = { number: number; name: string; captain?: boolean; goalkeeper?: boolean };
/** The protocol tab of a game page: starting line-ups and the head coach of each side. */
export type PageReport = {
  home: readonly PageLineupRow[]; away: readonly PageLineupRow[]; homeCoach?: string; awayCoach?: string; homeName?: string; awayName?: string;
};
/** A missed penalty carries no side in the feed: LFF finds it in the line-ups, so without them the side is unknown. */
export type PageEvent = {
  side: "home" | "away"; kind: "goal" | "ownGoal" | "yellow" | "missedPenalty"; minute: number | null; player: PagePerson;
  /** An own goal only: the running score as written, when it is to disagree with the row's club. */
  running?: string;
};

const MONTHS = ["jan", "feb", "mar", "apr", "mai", "jūn", "jūl", "aug", "sep", "okt", "nov", "dec"];
const LOGO = "https://lff.lv/files/images_comet/xx/0/_resized/sample_110_110_wg.png";

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const slugOf = (club: PageClub) => club.slug ?? club.name.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const clubHref = (club: PageClub, cid: string) => `/klubi/${slugOf(club)}-${club.clubId}/?cid=${cid}`;

function dateParts(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return { year, month: MONTHS[month - 1], day };
}

/** "DD.MM.YYYY." as the roster tab writes a birth date. */
const dottedDate = (iso: string) => {
  const [year, month, day] = iso.split("-");
  return `${day}.${month}.${year}.`;
};

function fixtureRow(game: PageGame, cid: string): string {
  const { year, month, day } = dateParts(game.date);
  const score = game.score ?? null;
  const club = (club: PageClub, result: number | undefined, at: 1 | 2) => `<div class="club"><div class="title"><span><a href="${clubHref(club, cid)}">${escape(club.name)}</a></span></div><div class="logo"><img alt="" src="${club.logo ?? LOGO}" /></div><div class="result">${game.mark ? `<span class="res${at}">${game.mark}</span>` : result === undefined ? "" : `<span class="res${at}">${result}</span>`}</div></div>`;
  const round = game.round === undefined ? "1. kārta" : game.round;
  return `<div class="tr match "${game.id === null ? "" : ` data-id="${game.id}"`}><div><div class="date"><h4>sestdiena</h4><h5>${day}</h5><h6>${month}</h6><div class="h7">${game.time ?? ""}</div><div class="h8">${year}</div></div></div><div><div class="competition">Parauga līga 2026 1. posms${round === null ? "" : `, ${round}`}</div><div class="clubs">${club(game.home, score?.[0], 1)}${club(game.away, score?.[1], 2)}</div><div class="stadium">${escape(game.venue === undefined ? "Parauga stadions" : game.venue ?? "")}</div></div><div>${game.protocol ? `<a href="${game.protocol}">&nbsp;</a>` : ""}</div></div>`;
}

function rosterRows(rows: readonly PageRosterRow[]): string {
  const out: string[] = [];
  let group: string | null = null;
  for (const row of rows) {
    const rowGroup = row.group ?? "Spēlētāji";
    if (rowGroup !== group) {
      out.push(`<div class="tr th2"><div><span>${rowGroup}</span></div><div></div><div></div><div></div><div></div><div></div><div></div><div></div></div>`);
      group = rowGroup;
    }
    out.push(`<div class="tr player " data-id="${row.personId}" data-reg-id="9${row.personId}"><div class="photo" data-id=""></div><div class="playerData"><span class="name">${escape(row.name)}</span><span class="description"><span>Dzimšanas datums: ${dottedDate(row.birthDate)}</span><span class="sep"></span><span>Spēlētāja statuss: Amatieris</span></span></div><div></div><div><i></i><span class="nodata">-</span></div><div><i></i><span class="nodata">-</span></div><div><i></i>${row.goals === undefined ? '<span class="nodata">-</span>' : `<span>${row.goals}</span>`}</div><div><i></i><span class="nodata">-</span></div><div><i></i><span class="nodata">-</span></div></div>`);
  }
  return out.join("\n");
}

/** A team page: roster tab and games tab; `paging` adds the paging block of a list spread over several pages. */
export function lffTeamPage(input: {
  cid: string; club: PageClub; games: readonly PageGame[]; roster?: readonly PageRosterRow[];
  paging?: { page: number; pages: number };
}): string {
  const { cid, club } = input;
  const base = `/klubi/${slugOf(club)}-${club.clubId}/?cid=${cid}`;
  const paging = input.paging && input.paging.pages > 1
    ? `<div class="paging centered"><div class="links">${Array.from({ length: input.paging.pages }, (_, index) => index + 1)
      .map((page) => (page === input.paging!.page ? `<span class="selectedPage">${page}</span>` : `<a href="${base}&amp;pg=${page}&amp;tab=fixtures">${page}</a>`)).join("&nbsp;")}</div></div>`
    : "";
  return `<!DOCTYPE html>
<html lang="lv"><head><meta charset="utf-8"><title>Sample page</title></head>
<body><main>
<div class="content  competition_${cid}">
<div class="clubHeader club"><div class="wrapInner"><h1>${escape(club.name)}</h1>
<h3>Parauga līga 2026 1. posms</h3></div></div>
<div class="pageClassic pageCompetition pageClub"><div class="pageContainer"><div class="st1 wide">
<div class="tabbedContent"><div class="tabs"><ul><li class="" data-content="tabContent_1_1"><span>Sastāvs</span></li><li class="" data-content="tabContent_1_2" data-customid="fixtures"><span>Spēles</span></li></ul></div>
<div class="tabsContent">
<div id="tabContent_1_1" class="">
<div class="competitionContent playerslist autoScroll" data-id="stats_playerslist_${cid}__${club.clubId}_"><div class="playerslist list style1">
<div class="tr th1"><div></div><div></div><div></div><div><i title="Spēļu skaits"></i></div><div><i title="Minūtes"></i></div><div><i title="Vārti"></i></div><div><i title="Dzeltenā"></i></div><div><i title="Sarkanā"></i></div></div>
${rosterRows(input.roster ?? [])}
</div></div>
</div>
<div id="tabContent_1_2" class="">
<div class="competitionContent fixtures fixtures_club autoScroll"><div class="fixtures style4" data-genid="stats_competition_${cid}_-_-_-_0123456789ABCDEF_-_style4_1_14_CLUB__lv">
${input.games.map((game) => fixtureRow(game, cid)).join("\n")}
</div></div>
${paging}
</div>
</div></div>
</div></div></div>
</div>
</main></body></html>`;
}

/** The address of page `page` of a paged list (as the paging block links it). */
export function lffListPageUrl(club: PageClub, cid: string, page: number): string {
  return `https://lff.lv/klubi/${slugOf(club)}-${club.clubId}/?cid=${cid}&pg=${page}&tab=fixtures`;
}

/** The team page address the connection's link names (test/sync-builders.ts). */
export const teamUrlOf = (clubId: string, cid: string) => lffTeamUrl(clubId, cid);

function personHtml(person: PagePerson): string {
  return person.id ? `<a href="/speletaji/${slugOf({ name: person.name, clubId: "" })}-${person.id}/">${escape(person.name)}</a>` : escape(person.name);
}

/** A game protocol page: header, referees and the game feed (goals and yellow cards). No lineups table. */
export function lffProtocolPage(input: {
  cid: string; date: string; time: string; home: PageClub; away: PageClub; venue?: string; score: [number, number] | null;
  events: readonly PageEvent[]; referees?: readonly string[]; report?: PageReport;
  /** An awarded result: the only tab holds this committee decision instead of a feed and lineups. */
  decision?: string;
}): string {
  const { year, month, day } = dateParts(input.date);
  const running = { home: 0, away: 0 };
  const feed = input.events.map((event) => {
    const minute = event.minute === null ? "-" : `${event.minute}’`;
    const sideClass = event.side === "home" ? "club1event" : "club2event";
    if (event.kind === "missedPenalty") {
      return `<div class="tr event missed_penalty"><div class="minute"><h4 class="">${minute}</h4></div><div class="penalty_failed"><h3 class="big">Nerealizēts soda sitiens!</h3> <span><b>${personHtml(event.player)}</b></span></div><div class="background"></div></div>`;
    }
    if (event.kind === "yellow") {
      return `<div class="tr event ${sideClass}"><div class="minute"><h4 class="">${minute}</h4></div><div class="yellow"><h3>Dzeltenā kartīte</h3> <div><div class="icon"></div><span><b>${personHtml(event.player)}</b></span></div></div><div class="background"></div></div>`;
    }
    if (event.kind === "ownGoal") {
      // The row stands on the scorer's own club; the goal counts for the other side.
      running[event.side === "home" ? "away" : "home"] += 1;
      return `<div class="tr event ${sideClass} own_goal"><div class="minute"><h4 class="">${minute}</h4></div><div class="own_goal"><h3 class="big">Savi vārti &nbsp;${event.running ?? `${running.home}:${running.away}`}</h3> <span><b>${personHtml(event.player)}</b></span></div><div class="background"></div></div>`;
    }
    running[event.side] += 1;
    return `<div class="tr event ${sideClass} goal"><div class="minute"><h4 class="">${minute}</h4></div><div class="goal"><h3 class="big">Vāāāārti! &nbsp;${running.home}:${running.away}</h3> <span>Vārtus guva <b>${personHtml(event.player)}</b></span></div><div class="background"></div></div>`;
  }).join("\n");
  const referees = (input.referees ?? ["Gunārs Spriedums"]).map((name, index) => `<li>${index === 0 ? "Galvenais tiesnesis" : `${index} tiesneša asistents`}: <b>${escape(name)}</b></li>`).join("");
  const clubLink = (club: PageClub) => clubHref(club, input.cid);
  const report = input.report ? reportTab(input.report, input.home, input.away) : "";
  const reportTabTitle = input.report ? `<li class="" data-content="tabContent_1_2" data-customid="protokols"><span>Spēles protokols</span></li>` : "";
  const score = input.score;
  const decisionTabs = `<div class="pageClassic pageCompetition pageMatch"><div class="pageContainer"><div class="st1"><div class="tabbedContent"><div class="tabs"><ul><li class="" data-content="tabContent_1_1" data-customid="protokols"><span>Spēles protokols</span></li></ul></div>
<div class="tabsContent">
<div id="tabContent_1_1" class="">
<div class="competitionContent matchreport autoScroll nomargin"><div class="teams clubs statusPLAYED supplement">${escape(input.decision ?? "")}</div></div>
</div></div></div></div></div>`;
  return `<!DOCTYPE html>
<html lang="lv"><head><meta charset="utf-8"><title>Sample page</title></head>
<body><main>
<div class="content  competition_${input.cid}">
<div class="matchHeader"><div class="wrapInner"><div class="matchData"><ul><li class="date"><b>${day} ${month}</b> ${year} <b>${input.time}</b></li><li class="venue"><span class="stadium">${escape(input.venue ?? "Parauga stadions")}</span></li><li class="competition"><span>Parauga līga 2026 1. posms</span><span>1. kārta</span></li></ul></div><div class="resultContainer"><div class="line1"><div class="clubs"><div class="club1"><a href="${clubLink(input.home)}"><span>${escape(input.home.name)}</span><div class="logo"><img src="${LOGO}" alt="" /></div></a><div class="result"><div class="res">${score?.[0] ?? ""}</div></div></div><div class="separator"></div><div class="club2"><a href="${clubLink(input.away)}"><div class="logo"><img src="${LOGO}" alt="" /></div><span>${escape(input.away.name)}</span></a><div class="result"><div class="res">${score?.[1] ?? ""}</div></div></div></div></div><div class="line2"><div class="res1">${score?.[0] ?? ""}</div><div class="res2">${score?.[1] ?? ""}</div></div></div>
<div class="officials"><div><ul>${referees}</ul></div></div></div></div>
${input.decision !== undefined ? decisionTabs : `<div class="pageClassic pageCompetition pageMatch"><div class="pageContainer"><div class="st1"><div class="tabbedContent"><div class="tabs"><ul><li class="" data-content="tabContent_1_1" data-customid="gaita"><span>Spēles gaita</span></li>${reportTabTitle}</ul></div>
<div class="tabsContent">
<div id="tabContent_1_1" class="">
<div class="competitionContent matchprogress autoScroll nomargin"><div class="matchprogress reverse"><div class="tr separator"><h3>Spēle sākusies!</h3></div>
${feed}
<div class="tr separator"><h3>Spēle beigusies!</h3></div></div></div>
</div>
${report}</div></div></div></div></div>`}
</div>
</main></body></html>`;
}

function lineupCells(row: PageLineupRow | undefined): string {
  if (!row) return "<td></td><td></td>";
  const marks = `${row.captain ? " (C)" : ""}${row.goalkeeper ? " (G)" : ""}`;
  return `<td>${row.number}</td><td><img class="nationality" src="/static/images/flags/Latvia.png" alt="" /><span>${escape(row.name)}${marks}</span></td>`;
}

/** The «Spēles protokols» tab: line-ups side by side, then the head coaches. */
function reportTab(report: PageReport, home: PageClub, away: PageClub): string {
  const rows = Array.from({ length: Math.max(report.home.length, report.away.length) }, (_, index) =>
    `<tr class="firstteam${index % 2 === 0 ? " odd" : ""}">${lineupCells(report.home[index])}<td></td>${lineupCells(report.away[index])}</tr>`).join("\n");
  const coaches = report.homeCoach || report.awayCoach
    ? `<tr class="subtitle"><td></td><td>Galvenais treneris</td><td></td><td></td><td>Galvenais treneris</td></tr>
<tr class="coaches odd"><td></td><td>${escape(report.homeCoach ?? "")}</td><td></td><td></td><td>${escape(report.awayCoach ?? "")}</td></tr>`
    : "";
  return `<div id="tabContent_1_2" class="">
<div class="competitionContent matchreport autoScroll nomargin"><table class="teams"><tr class="clubs"><th></th><th>${escape(report.homeName ?? home.name)}</th><th></th><th></th><th>${escape(report.awayName ?? away.name)}</th></tr>
${rows}
${coaches}</table></div>
</div>
`;
}
