import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { HELP_TEXTS } from "@/lib/admin-help-texts";
import { emptyHistoryText } from "@/lib/admin-journal-format";
import { mainChampionshipWarning } from "@/lib/admin-site-effects";
import { inactiveTeamsNote } from "@/lib/admin-season-warning";
import { teamNamesWithSport } from "@/lib/article-teams";

describe("help texts follow what the site does", () => {
  test("a renamed club page leads from its old address to the new one", () => {
    assert.doesNotMatch(HELP_TEXTS["clubPage.slug"], /vairs neatveras/);
    assert.match(HELP_TEXTS["clubPage.slug"], /vedīs uz jauno/);
  });

  test("a merged player's address leads to the remaining profile", () => {
    assert.doesNotMatch(HELP_TEXTS["player.merge"], /nav atrasts/);
    assert.match(HELP_TEXTS["player.merge"], /vedīs uz šo spēlētāju/);
  });

  test("the white-logo tick works on the home page's strip too", () => {
    assert.doesNotMatch(HELP_TEXTS["partner.needsWhite"], /neko nemaina|tikai blokā/);
    assert.match(HELP_TEXTS["partner.needsWhite"], /slīdošajā joslā/);
  });

  test("the league table also knows our club by the team link's number", () => {
    assert.doesNotMatch(HELP_TEXTS["entry.aliases"], /tikai šeit ierakstīto/);
    assert.match(HELP_TEXTS["entry.aliases"], /Komandas lapa/);
  });

  test("the main championship: on the site only the homepage's table and logo; a former main one only by the button", () => {
    const table = HELP_TEXTS["championships.table"];
    assert.match(table, /mājaslapā tikai sākumlapā: līgas tabula un logo joslā/);
    assert.match(table, /bijušais galvenais pats par galveno nekļūst/i);
    assert.match(table, /logs pirms saglabāšanas brīdina un nosauc jauno/);
    assert.doesNotMatch(table, /atzīme vienmēr rāda/);
    const current = HELP_TEXTS["championship.current"];
    assert.match(current, /Mājaslapā atzīme nozīmē tikai to, vai čempionāts var būt galvenais/);
    assert.match(current, /spēļu filtrā/, "the admin's default list of games still follows it");
  });
});

test("the season wizard says that inactive teams are skipped, naming them", () => {
  assert.equal(inactiveTeamsNote([]), "Neaktīvās komandas vednis izlaiž.");
  assert.equal(inactiveTeamsNote(["U9", "U11"]), "Neaktīvās komandas vednis izlaiž: U9, U11.");
});

test("an empty history says since when changes are kept", () => {
  assert.equal(emptyHistoryText(null), "Izmaiņu vēl nav.");
  assert.equal(
    emptyHistoryText(Date.UTC(2026, 11, 12, 22, 30)),
    "Izmaiņu vēl nav. Vēsturi krāj kopš pārejas uz jauno datubāzi 13.12.2026; agrāku ierakstu nav.",
  );
});

test("admin lists name each team's sport", () => {
  assert.equal(teamNamesWithSport([{ name: "U15", sport: "Futbols" }, { name: "U9", sport: "Futzāls" }]), "U15 (Futbols), U9 (Futzāls)");
  assert.equal(teamNamesWithSport([]), "");
});

describe("the window names the new main championship", () => {
  test("another one, none, a first one", () => {
    assert.equal(mainChampionshipWarning({ from: "Līga (2026)", to: "Kauss (2026)" }),
      "Sākumlapas galvenais čempionāts būs „Kauss (2026)” (tagad „Līga (2026)”): mainīsies līgas tabula un logotips joslā.");
    assert.match(mainChampionshipWarning({ from: "Līga (2026)", to: null }), /vairs nebūs galvenā čempionāta \(tagad „Līga \(2026\)”\): pazudīs/);
    assert.match(mainChampionshipWarning({ from: null, to: "Kauss (2026)" }), /kļūs „Kauss \(2026\)”/);
  });
});
