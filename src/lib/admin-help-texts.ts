// Every «?» help popup of the admin, by its stable key. One key used in several places is one text, never a copy.
// The markup is small and fixed: blank line between paragraphs, "- " list items, **bold**, `monospace`
// (drawn by components/admin/help-tip.tsx).

export const HELP_TEXTS = {
  "users.temporaryPassword":
    "Pagaidu paroli izdomā mājaslapa un parāda **tikai vienu reizi** — nodojiet to cilvēkam uzreiz. Pirmajā ieiešanā viņam tā jānomaina uz savu.\n" +
    "\n" +
    "Ja parole pazaudēta, nospiediet «Atiestatīt paroli»: būs jauna pagaidu parole, un cilvēks tiks izrakstīts visās ierīcēs.",
  "ielade.questionsAndSuggestions":
    "Ko ielāde (spēļu lasīšana no LFF un Viola) nevar izlemt pati.\n" +
    "\n" +
    "- **Jautājumi** — ielāde nezina, kas tas ir: pretinieks, vieta, cilvēks, puse, «Tā ir šī spēle?». Kamēr neatbildat, šī spēle vai protokola daļa netiek ierakstīta.\n" +
    "- **Ieteikumi** — ielāde grib mainīt jau esošu vērtību, bet pati to nedara: avotā cita vērtība nekā jūsu labojumā, avots to mainīja vēlu, avoti nesaskan, mainījies protokols, spēle pazudusi no avota, jauns pretinieka logo.",
  "ielade.runResult":
    "Ko ielāde izdarīja. Tiek teikts tikai tas, kas ir svarīgi.\n" +
    "\n" +
    "- **bez izmaiņām** — viss nolasīts, nekas jauns netika ierakstīts;\n" +
    "- **pievienota / mainīta … spēle, sastāvā pievienots … spēlētājs, … logo** — kas ierakstīts (pēc žurnāla); **citas izmaiņas** — sīkas, piemēram, spēles saite uz avotu;\n" +
    "- **neizdevās** — avotu nevarēja nolasīt vai ierakstīt;\n" +
    "- **daļēji** — kaut kas nav izdarīts līdz galam (iemesls turpat);\n" +
    "- **pārtraukta** — nepabeidza stundas laikā; **notiek** — vēl strādā.\n" +
    "- **Brīdinājums: gads neatbilst sezonai** — avotā ir spēle, kuras gads nesakrīt ar gadu sezonas nosaukumā («2026/27» der abi). Ielāde neapstājas, statusu tas nemaina un vēstuli par to nesūta.\n" +
    "\n" +
    "**jauni jautājumi un ieteikumi** — šīs ielādes jaunie, kas gaida jūsu atbildi (skaitīti kopā). **jautājums gaida atbildi** — visi šobrīd atvērtie šim pieslēgumam.\n" +
    "\n" +
    "Laiks virs pieslēgumiem ir pēdējās ielādes; pie pieslēguma laiks ir tikai tad, ja to tā neielādēja.",
  "ielade.runAll":
    "Sāk to pašu ielādi, ko grafiks, negaidot nākamo reizi.\n" +
    "\n" +
    "Lasa **tikai** avotus ar atzīmi «Ielādēt automātiski» — to saraksts redzams logā pirms sākšanas.\n" +
    "\n" +
    "Ielāde **ieraksta** datubāzē: jaunas spēles, laika, vietas un rezultāta izmaiņas, protokolus, pieteikumu sastāvus, pretinieku logo. Ko nevar izlemt pati, atstāj kā jautājumu vai ieteikumu.\n" +
    "\n" +
    "Ja ielāde jau notiek, otru nesāk. Pēc ielādes var tikt nosūtīta vēstule.",
  "home.loading":
    "Vai spēļu ielāde no LFF un Viola strādā. **pēdējā** — kad sākta jaunākā ielāde.\n" +
    "\n" +
    "Zem rindas parādās tikai tas, kam vajag uzmanību. Avots ar «Ielādēt automātiski»: pēdējā ielāde ar kļūdu, daļēja vai pārtraukta, neveiksmes pēc kārtas, vēl nav bijusi sekmīga ielāde vai tās nav ilgāk par 48 stundām. Avots «tikai ar roku»: pēdējā ielāde ar kļūdu, daļēja vai pārtraukta. Jebkuram avotam: nepabeigta pieslēgšana, atvērti jautājumi. **Visa ielāde** — pati ielāde beidzās ar kļūdu vai tika pārtraukta.\n" +
    "\n" +
    "Visi pieslēgumi, pēdējā ielāde pa avotiem un **Ielādes skaitļi** (pieslēgumu stāvoklis, pēdējās 7 dienas) — **Ielāde → Pārbaude** («Skatīt»).",
  "home.gamesWithoutScore":
    "Saraksts ar jau sākušām spēlēm, kurām vēl nav rezultāta, lai to var ātri ierakstīt.\n" +
    "\n" +
    "Šeit ir **aktuālo čempionātu** spēles ar stāvokli «Normāla» vai «Tehniskais rezultāts». Nav atcelto un pārcelto spēļu, kā arī čempionātu ar atzīmi «Rezultātu neuzskaita».\n" +
    "\n" +
    "Saglabātais rezultāts parādās spēles kartītē mājaslapā, un spēle no saraksta pazūd. Ielāde ar roku ierakstītu rezultātu nepārraksta; ja LFF rezultāts būs cits, parādīsies ieteikums.",
  "home.warnGoals":
    "Pārbauda, vai protokols atbilst rezultātam.\n" +
    "\n" +
    "Skaita protokola vārtus (Vārti, no 11 m, no 10 m, Pašgols — tai pusei, pie kuras ierakstīts). Pēcspēles sitieni neskaitās. Nepārbauda spēles ar «Tehniskais rezultāts» un spēles bez rezultāta. Tikai aktuālie čempionāti. Saglabāt netraucē.",
  "home.warnLineup":
    "Atrod protokola kļūdas: notikumā izvēlēts kluba spēlētājs (arī kā piespēlētājs vai nomainītais), bet cilnē «Sastāvs» viņa nav. Pārbauda tikai spēles ar aizpildītu sastāvu; tekstā rakstītus vārdus nepārbauda.",
  "home.warnSide":
    "Atrod protokola kļūdas: notikums ierakstīts pie vienas puses, bet spēlētājs sastāvā ir pie otras. Pašgolu nepārbauda: tas vienmēr ir pie pretējās puses.",
  "home.warnVenue":
    "Brīdina, ka vienā vietā laiks ir aizņemts divreiz.\n" +
    "\n" +
    "Vēl nesāktas spēles un pasākumi **vienā vietā**, kas pārklājas vai starp kuriem ir mazāk par 30 min; vismaz vienam jābūt spēlei. **Viena čempionāta** spēlēm pārtraukums nav vajadzīgs — brīdina tikai par pārklāšanos. Atceltas un pārceltas spēles vietu neaizņem. Vietas ar līdzīgu nosaukumu ir **dažādas** vietas. Skatās visus čempionātus.",
  "player.withoutTeam":
    "Palīdz atrast mūsu spēlētājus, kas aizmirsti ārpus sastāviem.\n" +
    "\n" +
    "**Bez komandas** — spēlētāji ar statusu «aktīvs», kuri **mājaslapas sezonā** nav nevienā komandā (rindas ar «aizgājis» neskaitās). «Bijušos» un «nav no kluba» šeit nerāda.\n" +
    "\n" +
    "Kolonnā «Šīs sezonas komandas» ir arī neaktīvās komandas, kuras mājaslapa nerāda.",
  "player.namesake":
    "Vēl kādam spēlētājam ir tāds pats vārds (vārdu secība, lielie burti un garumzīmes neskaitās).\n" +
    "\n" +
    "Ja tas ir viens cilvēks — apvienojiet. Ja dažādi — piezīmē ierakstiet, kā viņus atšķirt. Kamēr vārdi vienādi, ielāde un imports pēc vārda vien neizvēlas, bet jautā.",
  "home.warnTeamClash":
    "Brīdina, ka mūsu komanda ierakstīta divās spēlēs vienā laikā.\n" +
    "\n" +
    "- **viens pieteikums** divās spēlēs, kas pārklājas;\n" +
    "- vai **dažādu čempionātu** pieteikumi ar kopīgu komandu (piemēram, U17 līga un kauss).\n" +
    "\n" +
    "Divi dažādi pieteikumi **vienā čempionātā** drīkst spēlēt vienlaikus — par tiem nebrīdina. Atceltas un pārceltas spēles neskaitās. Spēles vienā vietā rāda blokā «Vietu pārklāšanās». Saglabāt netraucē.",
  "home.warnStale":
    "Automātiskai ielādei atzīmēts avots **48 stundas** nav nolasīts pilnībā (vai vēl nekad). Tā var būt kļūda avotā, mainīta lapas adrese vai neieslēgts grafiks.\n" +
    "\n" +
    "Atveriet pieteikuma avotus, apskatiet pēdējās ielādes kļūdu un nospiediet «Ielādēt…». Avotus «tikai ar roku» un jaunākus par 48 stundām nerāda.",
  "home.warnStandings":
    "Sākumlapā jābūt galvenā čempionāta tabulai, bet to nevar parādīt: LFF lapu neizdevās nolasīt vai tajā nav mūsu komandas. Apmeklētāji redz sākumlapu **bez tabulas**.\n" +
    "\n" +
    "«Testēt tabulu» parāda, kas tieši nolasīts. Šis brīdinājums izvēlnes skaitlī pie «Sākums» neietilpst.",
  "home.tooOld":
    "Mājaslapas sezonas sastāvā ir spēlētājs, kurš ir par vecu komandas vecumam. Vecumu ņem no komandas nosaukuma sākuma («U12», «WU12», «U15 A»), gadu — no sezonas nosaukuma: U12 sezonā 2026 — 2014. gadā dzimušie un jaunāki. Izņēmums — **U17**: tajā atļauts vēl viens gads (sezonā 2027 — no 2009. gada).\n" +
    "\n" +
    "Jaunākus par komandas vecumu nerāda: viņi drīkst spēlēt vecākā komandā. Tas ir tikai ieteikums, saglabāt tas netraucē.",
  "home.unlinkedTeam":
    "Aktuāla čempionāta pieteikuma sastāvā ir spēlētāji no komandas, kas nav atzīmēta pieteikuma komandās: šīs spēles nav tās filtrā un kalendārā. Atzīmējiet komandu pieteikuma cilnē **Pamati**.\n" +
    "\n" +
    "Pamatkomandas pieteikumus nerāda: jaunieši tajos spēlē kā viesi. Tas ir tikai ieteikums.",
  "home.noLogo":
    "Pretinieki, ar kuriem spēlēsim tuvākajās **30 dienās** un kuriem nav logo: spēles kartītē mājaslapā būs tikai aplis ar burtiem. Katru pretinieku rāda vienreiz, ar viņa pirmo spēli. Ja spēle ir no ielādes, saite uz tās lapu avotā atveras jaunā cilnē: tur redzami komandu logo.",
  "home.draftSeason":
    "Atgādina, ka jaunā sezona sagatavota, bet nav ieslēgta: sastāvi jau aizpildīti, mājaslapa vēl rāda veco. Pārslēdziet vednī «Jauna sezona» → «Rādīt mājaslapā».",
  "home.finishedChampionship":
    "Atgādina, ka čempionāts varbūt jau beidzies: tas atzīmēts kā aktuāls, bet spēļu priekšā vairs nav (atceltās neskaitās, pārceltās skaitās kā vēl priekšā). Tādā gadījumā čempionāta kartītē noņemiet «Aktuāls».",
  "teams.search":
    "Atlasa sarakstā redzamās komandas pēc nosaukuma, sporta veida vai dzimuma. Neaktīvās meklē tikai tad, kad tās parādītas ar «Rādīt visus».",
  "opponents.search":
    "Atlasa pretiniekus **atvērtajā sporta veida cilnē** pēc nosaukuma un visiem nosaukuma variantiem — tā var atrast arī pēc tā, kā raksta LFF.",
  "championships.search":
    "Atlasa čempionātus pēc nosaukuma, sezonas, sporta veida vai pieteikuma nosaukuma.",
  "games.search":
    "Atlasa **sarakstā redzamās** spēles pēc pusēm, čempionāta, vietas vai datuma (DD.MM.GGGG). Sarakstu nosaka filtri augstāk un tajā ir ne vairāk par 300 spēlēm; vecākas vispirms atrodiet ar filtriem.",
  "source.testTable":
    "Nolasa **saglabāto** tabulas adresi un parāda, kas tajā atrasts un kura rinda ir mūsu — tāpat, kā to dara sākumlapa. Neko nemaina un nesaglabā.\n" +
    "\n" +
    "Sākumlapā rāda tikai viena pieteikuma tabulu: galvenā čempionāta, kur spēlē pamatkomanda.",
  "game.copy":
    "Pārvērš šo formu par **jaunu spēli**: paliek čempionāts, puses, datums, laiks, vieta, kārta, formāts un piezīme. Rezultāts, pēcspēles sitieni, skatītāji, faktiskās beigas un stāvoklis sākas no nulles; protokols, sastāvi un avoti netiek kopēti. Oriģināls nemainās.",
  "game.newOpponent":
    "Izveido pretinieku šī čempionāta sporta veidā, neizejot no spēles formas, un uzreiz izvēlas to šajā pusē. Pretinieks saglabājas **uzreiz**, arī ja spēli nesaglabāsiet.\n" +
    "\n" +
    "Ja šāds nosaukums (vai tā variants) jau ir, jaunu neveido — piedāvā izvēlēties esošo.",
  "game.preview":
    "Spēles kartīte, kādu to rādīs mājaslapa, no tā, kas pašlaik ierakstīts formā. Nesaglabātais mājaslapā vēl nav redzams.",
  "game.weekSchedule":
    "Kluba spēles un pasākumi pa nedēļām, lai redzētu, kas jau aizņemts. Izvēloties datumu formā, kalendārs pāriet uz to un rāda šo spēli ar **raustītu apmali** — tā vēl nav saglabāta.\n" +
    "\n" +
    "Atceltās spēles kalendārā nav. Sarkana zīme — pārklāšanās vienā vietā.",
  "game.swapSides":
    "Ja saimnieki un viesi ierakstīti otrādi: apmaina puses, rezultātu, pēcspēles sitienus un visu protokola rindu puses vienā reizē. Tiesneši paliek.\n" +
    "\n" +
    "Spēlei no avota šīs izmaiņas skaitās labotas ar roku: ielāde tās pati neatgriezīs.",
  "games.filterTeam":
    "Atlasa vienas kluba komandas spēles: tās, kurās vismaz viena puse ir pieteikums ar šo komandu. Ja pieteikumam komanda nav atzīmēta, filtrs spēli neatradīs.",
  "games.showAll":
    "Ieslēdz arī vēsturi.\n" +
    "\n" +
    "Bez atzīmes sarakstā ir tikai **aktuālo** čempionātu spēles, filtros — aktuālie čempionāti un aktīvās komandas. Ar atzīmi — visas. Mājaslapu tas neietekmē.\n" +
    "\n" +
    "Sarakstā ir ne vairāk par 300 jaunākajām spēlēm; vecākas meklējiet ar filtriem (čempionāts, datumi).",
  "games.sourceColumn":
    "Rāda, no kurienes spēle nāk un vai to var mainīt ielāde.\n" +
    "\n" +
    "- **LFF, Viola** — avots šo spēli redz un atjauno.\n" +
    "- **ar roku** — spēli neviens avots neredz: ielāde to nemaina un nedzēš.\n" +
    "- **labota ar roku** — avota spēlē kaut ko mainījis administrators. Mainītās vērtības ielāde pati nepārraksta, tikai iesaka. Ja mainīts protokols, sastāvs vai vadība, ielāde protokolu vairs neaizstāj.",
  "games.delete":
    "Izdzēš spēli, kuras nemaz nevajadzēja būt (kļūda, dublikāts). Ja spēle nenotika, labāk iestatiet stāvokli «Atcelta».\n" +
    "\n" +
    "Dzēšot pazūd protokols, sastāvs, vadība un saites ar avotiem; spēle pazūd no mājaslapas un kalendāriem.\n" +
    "\n" +
    "- Spēli ar **numuru avotā** (LFF) ielāde vairs neveidos; atgriezt var: Ielāde → Ieteikumi → «Dzēstās spēles».\n" +
    "- Spēli, ko avots rāda **bez numura**, nākamā ielāde **izveidos atkal**.",
  "game.warnings":
    "Šīs spēles pārbaudes: vārti protokolā nesakrīt ar rezultātu, notikuma spēlētājs nav sastāvā, puse nesakrīt, vieta tajā laikā aizņemta, komandai tajā pašā laikā ir cita spēle. Tie ir atgādinājumi pārbaudīt datus; saglabāt tie netraucē.",
  "game.championship":
    "Turnīrs, kurā spēle notiek. Tas nosaka, kurus pieteikumus un pretiniekus var izvēlēties.\n" +
    "\n" +
    "- Spēles kartītē mājaslapā rāda čempionāta logo vai nosaukumu; **draudzības** čempionātā — «Draudzības spēle», un vārti neskaitās spēlētāja profilā.\n" +
    "- Ja spēlei nav sava reglamenta, ņem čempionāta.\n" +
    "- Mainot čempionātu, puses jāizvēlas no jauna.\n" +
    "\n" +
    "**Rādīt visus čempionātus** — arī neaktuālie (vēstures ievadei).",
  "game.sides":
    "Kas spēlē mājās un kas viesos.\n" +
    "\n" +
    "- **mūsu pieteikums** — spēle ir visu pieteikumam atzīmēto komandu filtros (Spēles, Kalendārs) un .ics kalendāros; kartītē ir kluba ģerbonis un pieteikuma nosaukums. Ja pieteikumam komandu nav, spēle redzama tikai kopējā sarakstā.\n" +
    "- **pretinieks** — kartītē pretinieka nosaukums un logo.\n" +
    "\n" +
    "Vismaz vienai pusei jābūt mūsu. Pusi nevar pārvērst par pretinieku, kamēr tajā ir mūsu spēlētāji, vadība vai notikumi.",
  "game.newEntry":
    "Lai draudzības spēlei nav jāiet uz Čempionātiem: izveido pieteikumu ar izvēlētām komandām un ieliek to brīvajā «mūsu» pusē. Pieteikums tiek saglabāts, arī ja spēli nesaglabāsiet.",
  "game.dateTime":
    "Kad spēle sākas. Redzams spēles kartītē, kalendārā un .ics; no sākuma brīža spēle skaitās aizvadīta (pārcelta — ne).\n" +
    "\n" +
    "Līdz sākumam ielāde datumu un laiku atjauno pati. Ja maināt ar roku, tā vairs nemaina, tikai iesaka.",
  "game.round":
    "Kārta vai posms, kā raksta avots («5. kārta», «Fināls»). **Tikai uzziņai administrācijā** — mājaslapā nerāda. Ielāde to aizpilda; pēc jūsu labojuma tikai iesaka.",
  "game.venue":
    "Kur spēle notiek. Nosaukumu rāda spēles kartītē un .ics, un pēc vietas pārbauda, vai laiks nav aizņemts.\n" +
    "\n" +
    "Ja ierakstāt nosaukumu, ko nezina neviena vieta (arī pēc variantiem), saglabājot **tiks izveidota jauna vieta** — pārbaudiet, vai nav jāizvēlas esošā.\n" +
    "\n" +
    "Līdz sākumam ielāde vietu maina pati; pēc jūsu labojuma tikai iesaka.",
  "game.venueLoad":
    "Visas šīs vietas spēles un pasākumi tajā dienā, lai redzētu, vai laiks brīvs. Sarkans — pārklājas vai starpa mazāka par 30 min (viena čempionāta spēlēm — tikai pārklājas). Atceltas un pārceltas spēles neskaitās.\n" +
    "\n" +
    "Ja laiks aizņemts, saglabāšana apstājas, un logā var izvēlēties **«Saglabāt tik un tā»**.",
  "game.endTime":
    "Cikos spēle tiešām beidzās.\n" +
    "\n" +
    "Aizpildiet tikai tad, ja beigas tiešām zināt. Tukšas beigas aprēķina: puslaiki × minūtes + 15 min starpbrīdis (ja reglaments nav zināms — 90 min).\n" +
    "\n" +
    "Beigas izmanto **.ics kalendārā** un vietas pārklāšanās pārbaudē; mājaslapas kartītē rāda tikai sākumu. Ja beigas ir agrāk par sākumu, tās skaitās nākamajā dienā.",
  "game.status":
    "Kas ar spēli noticis. No tā atkarīgs, ko redz apmeklētāji.\n" +
    "\n" +
    "- **Normāla** — redzama visur; vārti skaitās spēlētāju profilos; aizņem vietu.\n" +
    "- **Atcelta** — **pazūd** no mājaslapas, kalendāriem un .ics; vietu neaizņem; vārti neskaitās.\n" +
    "- **Tehniskais rezultāts** — redzama ar rezultātu un atzīmi «tehn.»; profilos skaitās tikai protokolā ierakstītie vārti.\n" +
    "- **Pārcelta** — **paliek** mājaslapā un kalendāros ar lielu atzīmi «Pārcelta» un to datumu, kas ierakstīts. Vietu neaizņem. Ja datums jau pagājis, tā stāv nākamo spēļu saraksta beigās un sākumlapā to nerāda. Kad zināms jaunais laiks, ierakstiet to un izvēlieties «Normāla».\n" +
    "\n" +
    "Ielāde «Pārcelta» un «Normāla» var iestatīt pati; «Atcelta» un «Tehniskais» tikai iesaka. Pēc jūsu labojuma — tikai iesaka.",
  "game.attendance":
    "Skatītāju skaits, **tikai uzziņai administrācijā**. Ielāde to ņem no LFF protokola; pēc jūsu labojuma tikai iesaka.",
  "game.result":
    "Spēles iznākums.\n" +
    "\n" +
    "- **Rezultāts** — galīgais, **ar papildlaiku**, bez pēcspēles sitieniem. Redzams spēles kartītē mājaslapā. Tukšs — spēle bez rezultāta (piem., bērnu spēle). Sākumlapas līgas tabula ir no LFF, **ne no šī rezultāta**.\n" +
    "- **Pēcspēles sitieni** — spēles kartītē zem rezultāta, piemēram, «2:2 (4:3 pen.)»; vispirms saimnieku sitieni.\n" +
    "- **Bija papildlaiks** — tikai uzziņai; mājaslapā nerāda.\n" +
    "\n" +
    "Tukšu rezultātu ielāde ieraksta vienmēr, mainītu — līdz 48 h pēc sākuma. Ja maināt ar roku, tā tikai iesaka.",
  "game.format":
    "Cik spēlētāju laukumā un cik ilga spēle, ja tā atšķiras no čempionāta.\n" +
    "\n" +
    "- **Spēlētāju skaits** — tikai uzziņai.\n" +
    "- **Puslaiki, Minūtes puslaikā** — aizpildiet abus vai nevienu; tukši — kā čempionātam. No tiem aprēķina beigas (ja nav «Faktiskās beigas») .ics kalendāram un vietas noslodzei. Piemērs: 2 × 25 → 65 min.",
  "game.notes":
    "Iekšēja piezīme sev un kolēģiem. Mājaslapā un kalendāros nerāda; ielāde to nemaina.",
  "game.protocol":
    "Spēles notikumi: vārti, kartītes, maiņas. Redzams tikai administrācijā; mājaslapā no tā izmanto vārtus spēlētāju profilos.\n" +
    "\n" +
    "Labojumi, jaunas rindas, dzēšanas un bultas krājas, līdz nospiežat «Saglabāt izmaiņas».\n" +
    "\n" +
    "**Pēc jebkura saglabāta labojuma** šeit, cilnē «Sastāvs» vai «Vadība un tiesneši» (arī rindu secības) ielāde šīs spēles protokolu vairs neaizstāj. Ja avotā tas atšķirsies, būs ieteikums.",
  "game.eventKind":
    "Kas notika. No veida atkarīgs, ko ieskaita.\n" +
    "\n" +
    "- **Vārti, no 11 m, no 10 m** — skaitās rezultāta pārbaudē un **spēlētāja profilā** (ja spēlētājs izvēlēts no saraksta, spēle «Normāla» vai «Tehniskais rezultāts» un nav draudzības). Profilā skaita tikai **mājaslapas sezonas** vārtus, futbolu un futzālu atsevišķi; bijušam spēlētājam vārtu nerāda.\n" +
    "- **Pašgols** — skaitās tās puses rezultātā, pie kuras ierakstīts; profilā neskaitās.\n" +
    "- **Neizdevies soda sitiens, kartītes, Maiņa** — tikai protokolā.",
  "game.eventSide":
    "Komanda, kurai notikums pieder. **Pašgolam** — komanda, kurai vārti ieskaitīti. Piemērs: mūsu spēlētājs iesit savos vārtos → puse ir pretinieks, spēlētājs — mūsējais.",
  "game.eventTime":
    "Notikuma laiks: 90+3 → minūte 90, pievienotās 3. Sekunde — futzāla laikam «MM:SS». Mājaslapā nerāda.",
  "game.eventPlayer":
    "Kurš to izdarīja.\n" +
    "\n" +
    "Mūsu spēlētāju izvēlieties **no saraksta**: tikai tad vārti ieskaitās viņa profilā un darbojas pārbaudes. Tekstā rakstiet pretinieku vai nezināmu cilvēku — šādi vārti nevienam profilā neskaitās, **arī ja vārds sakrīt** ar mūsu spēlētāju.",
  "game.eventSecond":
    "Vārtiem — piespēlētājs. Maiņai — kurš **izgāja** («Spēlētājs» ir tas, kurš ienāca). Piespēles nekur netiek skaitītas.",
  "game.lineupAdd":
    "Kas šajā spēlē bija sastāvā.\n" +
    "\n" +
    "- **no pieteikuma sastāva** — numuru ņem no pieteikuma;\n" +
    "- **cits kluba spēlētājs** — pieteikuma sastāvs nemainās;\n" +
    "- **jauns spēlētājs** — izveido **slēptu** spēlētāju ar statusu «nav no kluba»; vēlāk to var labot sadaļā Spēlētāji. Ja precīzs dzimšanas datums nav zināms, ierakstiet aptuvenu un atzīmējiet **«Datums aptuvens»** — ielāde pēc tāda datuma spēlētāju pati neizvēlēsies.\n" +
    "\n" +
    "Pievienotais saglabājas tikai ar «Saglabāt izmaiņas».",
  "game.lineupColumns":
    "**K** — kapteinis, **V** — vārtsargs. Ziņas tikai par šo spēli un tikai uzziņai: mājaslapā nerāda, pieteikumu un spēlētāja kartīti nemaina. Arī labojums šeit nozīmē, ka ielāde protokolu vairs neaizstāj.",
  "game.staffReferees":
    "Mūsu puses vadība un tiesneši šajā spēlē, uzziņai; mājaslapā nerāda.\n" +
    "\n" +
    "**Loma** — brīvs teksts, kā protokolā; amatus klubā tā nemaina. **jauns cilvēks (slēpts)** izveido slēptu vadības ierakstu. Arī labojums šeit nozīmē, ka ielāde protokolu vairs neaizstāj.",
  "game.sourcesTable":
    "No kuriem avotiem ielāde pazīst šo spēli.\n" +
    "\n" +
    "- **tikai ar roku** — avotu nelasa automātiski;\n" +
    "- **Numurs avotā** — ja tāds ir, izdzēstu spēli ielāde atceras un neveido no jauna; «—» — izdzēsta spēle atgriezīsies;\n" +
    "- **Protokols** — saite uz protokolu avota lapā;\n" +
    "- **Pēdējoreiz redzēta** — kad ielāde spēli pēdējo reizi redzēja avotā.",
  "championships.table":
    "Visi turnīri pa sporta veidiem un sezonām, zem katra — mūsu pieteikumi. Iepriekšējās sezonas ir sakļautas.\n" +
    "\n" +
    "- Pie čempionāta: **aktuāls**, **draudzības**. Pelēks nosaukums — nav aktuāls.\n" +
    "- **galvenais** — tāds ir viens; tas darbojas mājaslapā tikai sākumlapā: līgas tabula un logo joslā. Par galveno var būt futbola čempionāts, kas ir aktuāls, nav draudzības un kurā ir pieteikums ar pamatkomandu.\n" +
    "- **«Padarīt par galveno»** pārceļ atzīmi uz citu; tas darbojas starp **visām sezonām**. Bijušais galvenais pats par galveno nekļūst, arī kad atkal atbilst, — tikai ar šo pogu.\n" +
    "- Ja galvenais vairs neatbilst (noņemts «Aktuāls», atzīmēts «Draudzības», nav pieteikuma ar pamatkomandu, cita pamatkomanda), par galveno kļūst nākamais atbilstošais; logs pirms saglabāšanas brīdina un nosauc jauno.\n" +
    "- Sezonā galvenais ir pirmais, pārējie pēc nosaukuma.\n" +
    "- Pieteikuma rindā katra vērtība atver savu cilni: komandas, spēlētāji, avots, spēles.\n" +
    "- **Avots**: «automātiski» — ielāde lasa pati; «ar roku» — tikai pēc pogas; «izslēgts» — neraksta.\n" +
    "- Dzeltens — trūkst: nav komandas, pieteikumā neviena spēlētāja vai nav avota.\n" +
    "\n" +
    "Zīme **«Sezona mājaslapā»** nosaka, kuras sezonas komandu sastāvus rāda mājaslapā (izvēlas sadaļā Sezonas). Čempionātiem tā neko nemaina.",
  "championship.season":
    "Sezona, kurai čempionāts pieder; tā nosaka arī **sporta veidu**.\n" +
    "\n" +
    "No sporta veida atkarīgs, kurus pretiniekus piedāvā ielāde un spēles forma un vai čempionāts var būt sākumlapas galvenais (tikai futbols). Kad čempionātam ir spēles, sezonu mainīt nevar.",
  "championship.playersPerSide":
    "Cik spēlētāju laukumā (5, 7, 9, 11). **Tikai uzziņai**: mājaslapa un ielāde to neizmanto.",
  "championship.regulation":
    "Cik ilgi šajā turnīrā spēlē. No tā aprēķina spēles beigas: puslaiki × minūtes + 15 min; abi tukši — 90 min. Aizpildiet abus vai nevienu.\n" +
    "\n" +
    "Beigas izmanto .ics kalendārā un vietas pārklāšanās brīdinājumos; mājaslapas kartītē tās nerāda.",
  "championship.current":
    "Atzīme turnīriem, kas notiek šobrīd, lai tie būtu pa rokai.\n" +
    "\n" +
    "**Ar atzīmi:** čempionāts ir spēles formas izvēlē, spēļu filtrā un sarakstā «Spēles» pēc noklusējuma; tā spēles pārbauda Sākumā; futbola čempionāts var kļūt par sākumlapas **galveno**, ja tas nav draudzības un tajā ir pieteikums ar pamatkomandu. Galveno starp **visiem aktuālajiem** čempionātiem, arī iepriekšējo sezonu, izvēlas sadaļā Čempionāti ar **«Padarīt par galveno»**.\n" +
    "\n" +
    "Mājaslapā atzīme nozīmē tikai to, vai čempionāts var būt galvenais: sākumlapas līgas tabula un logo joslā.\n" +
    "\n" +
    "**Bez atzīmes** tas viss pazūd. Spēles mājaslapā **paliek**, un **ielāde turpinās** — to aptur, avotiem noņemot «Ielādēt automātiski».",
  "championship.friendly":
    "Atzīme turnīram, kura rezultāti neskaitās statistikā.\n" +
    "\n" +
    "- Spēļu kartītēs čempionāta vietā ir **«Draudzības spēle»**;\n" +
    "- vārti **neskaitās** spēlētāja profilā;\n" +
    "- čempionāts nevar būt sākumlapas galvenais.\n" +
    "\n" +
    "Spēles formā var uzreiz izveidot jaunu pieteikumu.",
  "championship.scoreless":
    "Atzīme turnīram, kur rezultātu neraksta (piem., mazāko bērnu spēles).\n" +
    "\n" +
    "**Ar atzīmi** aizvadītās spēles bez rezultāta nav sarakstā «Spēles bez rezultāta» Sākumā un izvēlnes skaitlī. Mājaslapa nemainās; rezultātu ierakstīt joprojām var.",
  "championship.logo":
    "Turnīra zīme. Spēļu kartītēs mājaslapā rāda **logo**; ja tā nav — nosaukumu (draudzības — «Draudzības spēle»). Galvenā čempionāta logo ir arī logotipu joslā sākumlapā.",
  "championship.entriesTable":
    "Pieteikums ir mūsu komanda šajā čempionātā; tam ir sastāvs, spēles un avoti.\n" +
    "\n" +
    "- **Kluba komandas** — kuru komandu filtros un kalendāros ir tā spēles («—» — nevienā);\n" +
    "- **Sastāvā** — spēlētāju skaits pieteikumā;\n" +
    "- **Avoti** — no kurienes ielāde ņem spēles; «(tikai ar roku)» — grafiks avotu nelasa.",
  "entry.name":
    "Kā organizators sauc mūsu komandu šajā turnīrā (piem., «AFA Olaine-2»).\n" +
    "\n" +
    "- Tas ir **mūsu puses vārds mājaslapā** spēļu kartītēs un kalendārā;\n" +
    "- pēc tā (un variantiem) ielāde atpazīst mūsu komandu avotā;\n" +
    "- pēc tā meklē mūsu rindu sākumlapas līgas tabulā.\n" +
    "\n" +
    "Citas rakstības pievienojiet cilnē «Varianti».",
  "entry.teams":
    "Kurām kluba komandām pieder pieteikuma spēles. Mājaslapā:\n" +
    "\n" +
    "- **Spēles** un **Kalendārs** — spēle ir šīs komandas filtrā;\n" +
    "- spēle ir komandas **.ics kalendārā**;\n" +
    "- ja atzīmēta **pamatkomanda**, tās tuvākā spēle sākumlapā ir pirmā, un tikai šāds pieteikums dod sākumlapas tabulu.\n" +
    "\n" +
    "**Divas komandas** — spēle ir abu filtros. **Neviena** — spēles redzamas tikai kopējā sarakstā. **Cita sporta veida komanda** (piem., futbola U15 futzāla čempionātā) — saglabāt var; pie izvēles par to atgādina.\n" +
    "\n" +
    "Komandu lapās spēles nerāda; ielādei šī izvēle nav svarīga.",
  "entry.aliases":
    "Kā avoti raksta šo pieteikumu, lai ielāde to atpazītu.\n" +
    "\n" +
    "- **vārds** — cita rakstība. Ielāde neņem vērā burtu lielumu, garumzīmes un vārdu secību. Sākumlapas tabulai rakstībai jāsakrīt precīzi (atšķirties drīkst tikai burtu lielums un atstarpes).\n" +
    "- **avota numurs** — kluba numurs avotā. LFF ielāde to ņem no saites pati; **sākumlapas tabula** meklē pēc šeit ierakstītā LFF numura un pēc numura saitē «Komandas lapa».\n" +
    "- **Viola** mūsu komandu atpazīst tikai pēc nosaukuma un variantiem.\n" +
    "\n" +
    "Ja tabula sākumlapā nerādās, pievienojiet LFF numuru vai precīzu nosaukumu no tabulas. Kļūdainu variantu izdzēsiet.",
  "entry.move":
    "Labo kļūdu, ja pieteikums izveidots ne tajā čempionātā: pārceļ to ar komandām, sastāvu, variantiem un **avotiem**. Var, tikai kamēr nav spēļu. Uzmanību: sarakstā ir arī cita sporta veida čempionāti.",
  "entry.rosterTable":
    "Spēlētāji, kas pieteikti šim turnīram. **Mājaslapā šo sarakstu nerāda** (tur ir komandas sastāvs).\n" +
    "\n" +
    "- **Numurs** — to iesaka, pievienojot spēlētāju spēles sastāvam. **Pozīciju** LFF ielāde ieraksta pati. Labotas vērtības ielāde vairs nemaina, tikai iesaka.\n" +
    "- **viesis** — spēlētāja nav nevienas atzīmētās komandas sastāvā šajā sezonā; tikai atgādinājums.\n" +
    "- **bijušais**, **(slēpts)** — no spēlētāja kartītes; mainiet tur.\n" +
    "\n" +
    "Sarakstu atver labošanai ar «Labot»; labojumi krājas līdz «Saglabāt izmaiņas», «Atcelt» tos atmet.",
  "entry.addToTeam":
    "Pieteikuma spēlētāji vēl nav komandas sastāvā šai sezonai, tāpēc ir atzīmēti „viesis”. Šeit atzīmētos pievieno izvēlētās komandas sastāvam (cilne Komandas → Sastāvs, šī pieteikuma sezona).\n" +
    "\n" +
    "- **Spēles pieteikumā** — cik spēļu šim spēlētājam ir šajā pieteikumā; sarakstā visvairāk spēlējušie ir augšā. Kas spēlējis maz, bieži ir ielūgts spēlētājs.\n" +
    "- **jau komandā** — spēlētājs jau ir kādas kluba komandas sastāvā kādā sezonā.\n" +
    "- **Atzīmēt, ja spēles ≥** — kā sākumā tiek atzīmēti spēlētāji; skaitli var mainīt, atzīmes tad pārrēķinās (jūsu roku atzīmes pazūd). Ar atzīmi «arī tos, kas jau ir kādas komandas sastāvā» tie paliek atzīmēti arī ar mazāk spēlēm.\n" +
    "- **slēpts** — spēlētājs vēl nav rādīts mājaslapā (parasti izveidots ielādē un nepārbaudīts).\n" +
    "- **Vecuma robeža** — komandām ar vecumu nosaukumā (U17, U15…) to rēķina pēc kluba noteikuma: sezonas gads mīnus vecums (U17 vēl gadu vairāk). Vecākus spēlētājus („vecāks par …”) neatzīmē ne slieksnis, ne «jau komandā», ne «atzīmēt visus»; ar roku atzīmēt var. Komandām bez vecuma robežas nav.\n" +
    "- Spēlētājus ar atzīmi «nav no kluba» sākumā neatzīmē, bet «atzīmēt visus» atzīmē arī tos.\n" +
    "- Komandu izvēlas no šim pieteikumam atzīmētajām; ja to ir divas, sadaliet spēlētājus pa divām reizēm.\n" +
    "- Jaunajām rindām nav numura, pozīcijas un foto; esošās rindas netiek mainītas, tāpēc darbību var atkārtot.",
  "entry.rosterAdd":
    "Ātri pievieno spēlētājus **tikai šim pieteikumam**; komandas sastāvs nemainās. Vispirms «Pārbaudīt» un atbildiet «Kas tas ir?».\n" +
    "\n" +
    "**Jauni spēlētāji tiek izveidoti slēpti** un ar statusu «aktīvs» — mājaslapā tie parādās tikai, kad spēlētāja kartītē ieslēdz «Rādīt mājaslapā». Viesim sarakstā izvēlieties «nav no kluba».\n" +
    "\n" +
    "- **Uzvārds pirmais:** ja sarakstā uzvārds ir pirms vārda (divus uzvārdus rakstiet ar domuzīmi).\n" +
    "- **Pozīcija ar vienu burtu:** V, A, P, U — vārtsargs, aizsargs, pussargs, uzbrucējs.\n" +
    "- **Jelgavas dokuments:** pirmais skaitlis rindā ir rindas numurs, nevis spēlētāja numurs.",
  "source.type":
    "No kuras vietnes ielāde ņems spēles.\n" +
    "\n" +
    "- **LFF** — spēles, sastāvs un protokoli no mūsu komandas lapas lff.lv; mūsu komandu atpazīst pēc kluba numura saitē.\n" +
    "- **Viola** — turnīra spēles un protokoli, bez sastāva; mūsu komandu atpazīst tikai pēc nosaukuma.",
  "source.linkTeam":
    "Adrese, no kuras LFF ielāde lasa spēles, sastāvu un protokolus: **mūsu komandas** lapa šajā čempionātā lff.lv (`…/klubi/<nosaukums>-<numurs>/?cid=<numurs>`).\n" +
    "\n" +
    "Citādas formas saiti forma pieņems, bet ielāde to nenolasīs («nav derīgas saites»).",
  "source.linkTable":
    "Saite tikai sākumlapas **līgas tabulai**; spēļu ielāde to nelasa.\n" +
    "\n" +
    "Tabulu rāda, ja šis ir galvenā čempionāta pieteikums ar pamatkomandu (to izvēlas sadaļā Čempionāti ar «Padarīt par galveno»). Darbojas arī bez «Ielādēt automātiski»; datus no LFF atjauno vismaz reizi stundā.",
  "source.linkTournament":
    "Viola turnīra kalendāra lapa, no kuras lasa spēles. Der tikai adrese `https://jelgavascempionats.jfcviola.lv/…` ar `?season=<numurs>`; citu nepieņem.",
  "source.scheduled":
    "Vai ielāde lasa šo avotu pati.\n" +
    "\n" +
    "- **Ar atzīmi (automātiski):** avotu lasa grafiks (ik pēc ~6 h) un «Palaist ielādi tagad». Ielāde pati pievieno un maina spēles, jautā par neskaidro un var atsūtīt vēstuli.\n" +
    "- **Bez atzīmes (tikai ar roku):** tikai «Ielādēt…» → «Saglabāt».\n" +
    "\n" +
    "Noņemot atzīmi, **atvērtie jautājumi un ieteikumi tiek aizvērti** kā novecojuši. Spēles un sākumlapas tabula paliek. Jaunu avotu vispirms pārbaudiet.",
  "source.checkNow":
    "Parauga lasīšana: nolasa avotu tagad un parāda, kas mainītos. **Neko neieraksta** — ieraksta tikai «Saglabāt» pārbaudes lapā.\n" +
    "\n" +
    "Protokolus pārbaude nelasa (tos nolasa saglabājot). Pārbauda saglabāto adresi, tāpēc mainītu saiti vispirms saglabājiet. Katra atvēršana ir īsts pieprasījums uz LFF vai Viola.",
  "source.status":
    "Kā šim avotam iet: **Pēdējā ielāde** — kad un kas notika (bez izmaiņām / kas pievienots vai mainīts / neizdevās / daļēji / notiek, jaunie jautājumi). **Spēles no šī avota** — cik spēļu tam piesaistītas.",
  "opponents.gamesColumn":
    "Visas spēles ar šo pretinieku, arī atceltās, kuras mājaslapā nerāda.",
  "opponent.name":
    "Kā pretinieku sauc mājaslapā spēļu kartītēs un kalendārā. Ielāde to atpazīst **tikai pēc nosaukuma un variantiem** sava sporta veidā.\n" +
    "\n" +
    "Pārdēvējot veco nosaukumu **automātiski saglabā variantos**, tāpēc avots, kas raksta pa vecam, joprojām tiek atpazīts.",
  "opponent.sport":
    "Futbola un futzāla komandas ir dažādi pretinieki. Sporta veids vēlāk nemainās.",
  "opponent.logo":
    "Pretinieka zīme spēļu kartītēs mājaslapā.\n" +
    "\n" +
    "- **Logo ielicis admins** — ielāde to nemaina, tikai iesaka citu.\n" +
    "- **Logo ielikusi ielāde** — LFF ielāde to var nomainīt pati.",
  "opponent.merge":
    "Sakārto dublikātu: ja tas ir tas pats pretinieks, spēles un varianti pāriet uz izvēlēto, **šī nosaukums kļūst par variantu**, atvērtie ielādes jautājumi par to aizveras, un šis ieraksts tiek dzēsts. Mājaslapā būs izvēlētā nosaukums. Atsaukt nevar.",
  "opponent.aliases":
    "Citas rakstības, pēc kurām ielāde pazīst šo pretinieku.\n" +
    "\n" +
    "- **vārds** — kā raksta avots (piem., «FK Paraugs-2» un «Paraugs 2»). Pēc tā ielāde piesaista spēles, nevis jautā. Kļūdainu izdzēsiet, citādi ielāde turpinās kļūdīties.\n" +
    "- **avota numurs** — pretiniekam ielāde to **neizmanto** (viena kluba komandām numurs ir viens). Noder tikai, ja izrādās «Tā ir mūsu komanda».",
  "opponent.ourEntry":
    "Labo kļūdu, kad mūsu pašu komanda ierakstīta kā pretinieks.\n" +
    "\n" +
    "Mainās tikai izvēlētā čempionāta spēles: mājaslapā **pretinieka vietā būs mūsu pieteikums**. Pieteikums saņem pretinieka nosaukumus un numurus. **Jaunam pieteikumam komandas netiek atzīmētas** — atzīmējiet tās pieteikuma kartītē, citādi spēles nebūs komandu filtros un kalendāros. Ja citu spēļu pretiniekam nav, to dzēš. Atgriezt praktiski nevar.\n" +
    "\n" +
    "Plānā pie spēles:\n" +
    "\n" +
    "- **tiks nolasīta vēlreiz** — nākamā ielāde pārlasīs protokolu ar mūsu pusi;\n" +
    "- **protokols labots manuāli — tikai ieteikums**;\n" +
    "- **protokols paliek tekstā** — spēlētājus piesaista ar roku;\n" +
    "- **protokolu nolasīs kā parasti** — spēle vēl nav notikusi vai protokola nav.",
  "venue.name":
    "Kā vietu sauc mājaslapā: spēļu un pasākumu kartītēs un .ics. Mainot — mainās visur.\n" +
    "\n" +
    "Ielāde vietu atpazīst pēc nosaukuma vai varianta. Pārdēvējot veco nosaukumu **automātiski saglabā variantos**.",
  "venue.address":
    "Adresi rāda mājaslapā zem vietas nosaukuma spēļu kartītēs un pasākuma lapā, ar kartes zīmi, kas atver Google Maps. Komandas .ics kalendārā tā ir aiz nosaukuma.\n" +
    "\n" +
    "Bez adreses rāda tikai nosaukumu.",
  "venues.usageColumns":
    "Cik reižu vieta izmantota par visu laiku, arī atceltās spēlēs. Izmantotu vietu nevar dzēst — tikai apvienot.",
  "venue.aliases":
    "Citas rakstības, pēc kurām ielāde un spēles forma pazīst vietu.\n" +
    "\n" +
    "- **vārds** — piem., «Olaines stadions». Izdzēšot variantu, ielāde šo rakstību vairs nepazīs un jautās.\n" +
    "- **avota numurs** — vietām **neko neietekmē**: avoti vietām numurus nedod.",
  "venue.merge":
    "Sakārto dublikātu: spēles, pasākumi un varianti pāriet uz izvēlēto vietu, šīs nosaukums kļūst par variantu, šī vieta tiek dzēsta. Mājaslapā būs izvēlētās vietas nosaukums. Atsaukt nevar.",
  "team.gender":
    "Vīriešu vai sieviešu komanda. **Tikai uzziņai** administrācijas sarakstā: mājaslapa, filtri un ielāde to neizmanto.",
  "teams.order":
    "Kārtība, kādā komandas rāda: Akadēmijas un Futzāla lapā, jaunumu un kalendāra filtros, administrācijas sarakstos. Maina ar bultiņām rindas labajā malā, pirms «Dzēst», pēc tam «Saglabāt izmaiņas».\n" +
    "\n" +
    "Bultiņas pārvieto tikai starp redzamajām šī sporta veida komandām: neaktīvās maina vietu skatā «Rādīt visus». Ja komanda sarakstā ir viena vai notiek meklēšana, bultiņu nav. Jauna komanda stāv beigās.",
  "team.active":
    "Vai komanda pašlaik darbojas.\n" +
    "\n" +
    "Ja atzīmi noņem:\n" +
    "\n" +
    "- Akadēmijas un Futzāla lapā pazūd komandas bloks un filtra poga; meklēšana komandu neatrod;\n" +
    "- Spēļu un Kalendāra filtrā komandas nav, bet **spēles paliek**; .ics kalendārs darbojas;\n" +
    "- jaunumu filtrā komandas nav, bet **raksti paliek** kopējā sarakstā;\n" +
    "- trenera profilā šīs komandas amata nav, un spēlētāja profilā to nerāda pie «Komanda»;\n" +
    "- vednis «Jauna sezona» tās spēlētājus nepārnes.\n" +
    "\n" +
    "Sastāvi un vēsture paliek. Pamatkomandu nevar padarīt neaktīvu.",
  "team.photo":
    "Kopbilde komandas blokā Akadēmijas un Futzāla lapā (bez foto — «Komandas foto tiks pievienots»). **Futbola pamatkomandai šo foto mājaslapā nerāda.**",
  "team.main":
    "Sporta veida galvenā komanda; to izvēlas Sezonas → sporta veida kartītē.\n" +
    "\n" +
    "Futbolā tā nosaka lapu «Komanda», bloku sākumlapā, pirmo spēli sākumlapā un galvenā čempionāta tabulu. Futzālā mājaslapā neko nemaina. Pamatkomandu nevar padarīt neaktīvu vai dzēst.",
  "teamRoster.seasons":
    "Komandas sastāvs pa sezonām — tas, ko rāda komandas lapa mājaslapā. Ielāde to nemaina (tā aizpilda čempionātu pieteikumus).\n" +
    "\n" +
    "- **mājaslapā** — šo sastāvu rāda mājaslapā;\n" +
    "- **melnraksts** — jaunāka sezona; to var aizpildīt jau tagad, mājaslapa to rādīs pēc «Rādīt mājaslapā».",
  "teamRoster.rowFields":
    "Ko komandas lapa rāda par katru spēlētāju. Sastāvu atver labošanai ar «Labot»; labojumi krājas līdz «Saglabāt izmaiņas», «Atcelt» tos atmet.\n" +
    "\n" +
    "- **Numurs** — lapā rāda **tikai šo**; tukšs — numura nav, arī ja profilā ir. «Ņemt no profila» ieraksta to šeit.\n" +
    "- **Pozīcija** — lapā «Komanda» pēc tās grupē spēlētājus; bez pozīcijas — grupa «Spēlētāji» beigās.\n" +
    "- **Foto šajā komandā** — lapā «Komanda» un sākumlapā; ja tā nav, rāda galveno foto. Akadēmijā un Futzālā spēlētāju foto sarakstā nav.\n" +
    "- **Aizgājis** — spēlētājs pazūd no komandas lapas (mājaslapas sezonā) un komandas meklēšanā; profils un vēsture paliek. Kļūdaini pievienotu rindu labāk dzēsiet.",
  "teamRoster.move":
    "Atzīmējiet spēlētājus tabulā un izvēlieties:\n" +
    "\n" +
    "- **Pārcelt** — uz citu tā paša sporta veida komandu šajā sezonā; šeit rindas kļūst «aizgājis»;\n" +
    "- **Pievienot** — spēlētāji paliek arī šeit. Var pievienot arī cita sporta veida komandai (piemēram, futzālam) — tā sporta veida **mājaslapas** sezonā.\n" +
    "\n" +
    "Jaunā rinda sākas **bez numura, pozīcijas un foto**, līdz tos aizpilda.",
  "teamRoster.copy":
    "Pievieno citas komandas spēlētājus bez numura, pozīcijas un foto. Avota komanda nemainās: spēlētājs mājaslapā būs **abās** komandās. Savas komandas sastāvu nākamajai sezonai pārnes vednis «Jauna sezona».",
  "teamRoster.import":
    "Ātri aizpilda sastāvu no ielīmēta saraksta. Jauni spēlētāji tiek izveidoti **slēpti** un ar statusu «aktīvs» (viesim izvēlieties «nav no kluba») — komandas lapā tos nerāda, kamēr kartītē neieslēdz «Rādīt mājaslapā». Atrasto spēlētāju kartītes nemainās. Spēlētāju atpazīst pēc vārda un precīza dzimšanas datuma; neskaidros gadījumus jautā. Ja sarakstā uzvārds ir pirms vārda, atzīmējiet «Uzvārds pirmais» (divus uzvārdus rakstiet ar domuzīmi).",
  "teamStaff.tab":
    "Treneri un citi cilvēki ar amatu šajā komandā. Mājaslapā tos rāda komandas blokā «Treneri», ja cilvēks ir redzams, nav «bijušais» un komanda ir aktīva. «(slēpts)» — nerāda. Amatus maina cilvēka kartītē.",
  "player.visible":
    "Vai apmeklētāji šo spēlētāju vispār redz.\n" +
    "\n" +
    "Ja atzīmes nav:\n" +
    "\n" +
    "- profila adrese rāda «nav atrasts»; meklēšanā un vietnes kartē viņa nav;\n" +
    "- **viņa nav nevienas komandas lapā**, arī ja ir sastāvā;\n" +
    "- ielāde viņu joprojām atpazīst un ieraksta protokolos.\n" +
    "\n" +
    "Ar roku pievienotam spēlētājam atzīme ir ieslēgta; ielādes un importa izveidotie ir slēpti.",
  "player.status":
    "Kas šis cilvēks ir klubam.\n" +
    "\n" +
    "- **aktīvs** — mūsu spēlētājs; ja viņš nav nevienā komandā, administrācija atgādinās.\n" +
    "- **bijušais** — aizgājis no kluba; no komandu lapām pazūd, profils paliek ar atzīmi.\n" +
    "- **nav no kluba** — viesis vai vēl nepārbaudīts cilvēks, piemēram, no protokola; atgādinājumu par viņu nav; ja tas ir jūsu spēlētājs, uzlieciet «aktīvs».\n" +
    "\n" +
    "Jaunam spēlētājam no mūsu komandas sastāva (ielīmēts saraksts, pieteikuma sastāvs no avota) jau ir «aktīvs»; no protokola un spēles sastāva — «nav no kluba».\n" +
    "\n" +
    "Vai cilvēku rādīt mājaslapā, nosaka atzīme «Rādīt mājaslapā».",
  "player.birthdate":
    "Pēc vārda un datuma spēlētājus atšķir. Datumu **rāda profilā mājaslapā** pilnā formā. Pēc tā ielāde un imports spēlētāju atpazīst paši; ar kļūdainu datumu tie sāks jautāt «Kas tas ir?».",
  "player.adminNote":
    "Piezīme tikai administrācijai, mājaslapā nerāda.\n" +
    "\n" +
    "Vārdi **«datums aptuvens»** nozīmē, ka dzimšanas datums nav drošs: tad ielāde un imports šo spēlētāju paši neizvēlas, bet jautā. Kad datums pārbaudīts, šos vārdus izdzēsiet.",
  "player.nationality":
    "Spēlētāja valsts. **Tikai administrācijai**: mājaslapā to nerāda.",
  "player.mainNumber":
    "Spēlētāja paša numurs un pozīcija.\n" +
    "\n" +
    "Vērtības **profilam**. Komandu lapās rāda numuru un pozīciju no komandas sastāva; no profila tās pašas netiek ņemtas.",
  "player.photo":
    "Foto profilā, meklēšanā un administrācijas sarakstā; komandas lapā — tikai, ja sastāvā nav cita. Bez galvenā foto profils ņem foto no sastāva, bet meklēšanā foto nebūs.",
  "player.aliases":
    "Tikai ielādei un importam, lai atpazītu spēlētāju; mājaslapā nerāda.\n" +
    "\n" +
    "- **avota numurs** — drošākā pazīme, pēc tā ielāde izvēlas pati;\n" +
    "- **vārds** — vēl viena vārda rakstība.\n" +
    "\n" +
    "Kļūdains variants nozīmē kļūdainu piesaisti — izdzēsiet to.",
  "player.merge":
    "Ja vienam cilvēkam ir divi ieraksti, apvieno tos vienā.\n" +
    "\n" +
    "Pāriet sastāvi, pieteikumi, protokoli un vārti; otra vārds kļūst par variantu. Kartītes vērtības (arī statuss un redzamība) paliek šim spēlētājam, ja neizvēlaties otra. Otrais ieraksts tiek dzēsts, un **tā profila adrese vedīs uz šo spēlētāju**. Atsaukt nevar.",
  "staff.visible":
    "Vai apmeklētāji redz šī cilvēka profilu.\n" +
    "\n" +
    "Ja atzīmes nav: profils rāda «nav atrasts», meklēšanā un vietnes kartē viņa nav, blokos «Treneri» nav. **Viņa rakstus mājaslapā paraksta «AFA Olaine»**; administrācijā autors paliek.",
  "staff.status":
    "Kas šis cilvēks ir klubam.\n" +
    "\n" +
    "- **aktīvs** — mūsu cilvēks.\n" +
    "- **bijušais** — aizgājis no kluba; no blokiem «Treneri» pazūd, bet profils un meklēšana **paliek**, ar visiem amatiem un atzīmi: «Bijušais treneris», ja kāds amats ir trenera, citādi «Vairs nav klubā». Lai amatus noņemtu, dzēsiet tos.\n" +
    "- **nav no kluba** — viesis vai vēl nepārbaudīts cilvēks; mājaslapā viņu rāda tāpat kā aktīvu. Ja tas ir jūsu cilvēks, uzlieciet «aktīvs».\n" +
    "\n" +
    "Vai cilvēku rādīt mājaslapā, nosaka atzīme «Rādīt mājaslapā».",
  "staff.birthdate":
    "Uzziņai. Mājaslapā nerāda, ielāde neizmanto. Salīdzina tikai ar saistītā spēlētāja datumu: ja atšķiras, būs atgādinājums.",
  "staff.samePlayer":
    "Atzīmē, ka šis cilvēks ir arī mūsu spēlētājs. Saite ir tikai administrācijai: mājaslapā profili nav saistīti.\n" +
    "\n" +
    "Ja vārds vai dzimšanas datums abās kartītēs atšķiras, parādās atgādinājums; nekas netiek labots automātiski. Saistītu spēlētāju nevar dzēst.",
  "staff.positions":
    "Ko cilvēks dara klubā: loma komandā vai visā klubā.\n" +
    "\n" +
    "- **Komanda** — cilvēks ir tās blokā «Treneri» ar šo lomu (ja redzams, nav «bijušais», komanda aktīva). Vienā komandā — **viena loma**; to maina turpat rindā.\n" +
    "- **Klubs** — nevienā komandas lapā nav; profilā «Klubs — loma». Šādu amatu var būt vairāki.\n" +
    "\n" +
    "Izmaiņas krājas līdz «Saglabāt izmaiņas».",
  "roles.table":
    "Lomu saraksts, no kura veido amatus.\n" +
    "\n" +
    "- **Secība** — augstāk sarakstā ir svarīgāka; maina ar bultiņām rindas labajā malā, pirms «Dzēst». Nosaka cilvēka **galveno lomu** (to rāda profilā, meklēšanā un pie raksta autora), treneru secību blokā un amatu secību profilā. Piemērs: «Prezidents» stāv augstāk par «Galvenais treneris» → zem vārda «Prezidents».\n" +
    "- **Amati** — cik amatos loma izmantota; izmantotu nevar dzēst.\n" +
    "\n" +
    "Izmaiņas krājas līdz «Saglabāt izmaiņas».",
  "staff.aliases":
    "Tikai ielādei: protokolā treneri atpazīst pēc avota numura vai vārda, ja tāds ir tieši vienam cilvēkam (arī slēptam vai bijušajam).",
  "sport.currentSeason":
    "Nosaka, **kuras sezonas sastāvus rāda mājaslapā**. Tā nav «sezona, kas notiek tagad»: spēles, čempionāti un kalendārs no tās nav atkarīgi.\n" +
    "\n" +
    "- **sezona** — komandu lapas rāda tās sastāvus; pēc tās skaita «Bez komandas»; no tās pārnes vednis;\n" +
    "- **—** — **visās šī sporta veida komandu lapās nav spēlētāju**; futbolā pazūd sākumlapas bloks «Komanda»;\n" +
    "- **vecāka sezona** — mājaslapa atkal rāda veco sastāvu.\n" +
    "\n" +
    "Pirms saglabāšanas logs brīdina. Jaunu sezonu ērtāk pārslēgt ar vedni.",
  "sport.mainTeam":
    "Sporta veida galvenā komanda.\n" +
    "\n" +
    "**Futbolā:** tās lapa ir «Komanda» un bloks sākumlapā; tās nākamā spēle sākumlapā ir pirmā; no tās pieteikuma — galvenais čempionāts un tabula; Akadēmijā tās nav. «—» — lapa «Komanda» tukša, sākumlapā nav bloka un tabulas.\n" +
    "\n" +
    "**Futzālā** mājaslapā nekas nemainās.",
  "sport.description":
    "Ievadteksts sporta veida lapai.\n" +
    "\n" +
    "- **Futzālam** — teksts lapas «Futzāls» augšā; tukšs — bloka nav.\n" +
    "- **Futbolam** — mājaslapā **nekur nerāda**.",
  "sport.key":
    "Tehnisks vārds, pēc kura mājaslapa atrod sporta veidu: **football** — lapas «Komanda» un «Akadēmija»; **futsal** — «Futzāls». Citu atslēgu komandas mājaslapā nerāda. Pēc izveides mainīt nevar.",
  "seasons.order":
    "Sezonas stāv laikā: **augšā jaunākā**. Secību maina ar bultiņām rindas labajā malā, pirms «Dzēst», pēc tam «Saglabāt izmaiņas».\n" +
    "\n" +
    "No secības atkarīgs, kuras sezonas ir «melnraksts» (tās, kas augstāk par mājaslapas sezonu; tikai tās vednis var parādīt mājaslapā), un no kura sastāva profils ņem foto. Jauna sezona (arī vednī) parādās augšā.",
  "seasons.newButtons":
    "Divi veidi, kā pievienot sezonu.\n" +
    "\n" +
    "- **Jauna sezona** — vednis: izveido sezonu, pārnes sastāvus un pārslēdz mājaslapu. Parasti vajag šo.\n" +
    "- **+ Sezona** — tikai tukša sezona (piem., vēsturei). Tā parādās saraksta augšā kā jaunākā; vēsturei pārvietojiet to ar bultiņām uz leju.",
  "wizard.season":
    "Sezona, kurā liks jaunos sastāvus. «Jauna sezona…» to izveido; «(melnraksts)» turpina aizpildīt esošo. Atkārtots palaidiens rindas nedublē un aizgājušos neatgriež.",
  "wizard.targets":
    "Izvēlaties, kurā komandā katrs spēlētājs spēlēs jaunajā sezonā.\n" +
    "\n" +
    "Ņem **aktīvo** komandu sastāvus bez «aizgājis». «tā pati komanda» pārnes numuru, pozīciju un foto; cita komanda — tukša rinda; «nekur» — nepārnes. Bijušo vai slēpto pārnest var, bet mājaslapa viņu nerādīs. Pie vārda ir dzimšanas gads; **«par vecu»** — izvēlētajā komandā (piem., U15) šajā sezonā spēlētājs būtu par vecu. Tas ir tikai brīdinājums. Poga **«Nepārnest visus par vecu»** visiem atzīmētajiem uzreiz izvēlas «nekur»; izvēli pēc tam var mainīt. Līdz 5. solim mājaslapā nekas nemainās.",
  "wizard.makeCurrent":
    "Pēdējais solis: mājaslapa sāk rādīt šīs sezonas sastāvus visām sporta veida komandām. Komandām ar tukšu sastāvu spēlētāju nebūs; ja futbola pamatkomandas sastāvs tukšs, sākumlapas bloks pazūd. Vecās rindas paliek vēsturē. Spēlētāju profilos vārtu skaits sākas no jauna.",
  "connect.steps":
    "Jauna avota pieslēgšana pa soļiem:\n" +
    "- **Saite** — pārbaude un «Saglabāt»;\n" +
    "- **Pretinieki** un **Vietas** — nepazīstamie nosaukumi, bez kuriem spēles neizveidojas;\n" +
    "- **Spēles** — ielāde, kas izveido gaidošās spēles;\n" +
    "- **Cilvēki** — jautājumi, kas spēles neaiztur.\n" +
    "\n" +
    "Josla rāda pašreizējo soli un piecus punktus: zaļš — gatavs, dzeltens — tagad, tukšs — vēl slēgts. Pārējo soļu nosaukumus rāda, uzvedot peli uz punkta.\n" +
    "\n" +
    "Solis, kurā jautājumu nav, ir uzreiz gatavs. Tālākie ir slēgti, kamēr nav pabeigts iepriekšējais. Lapu var aizvērt un atvērt vēlāk.",
  "connect.createGames":
    "Nolasa tikai šo avotu un izveido spēles, kas gaidīja jūsu atbildes. Ielāde ieraksta datubāzē; ja kas neizdodas, to var palaist vēlreiz.",
  "check.save":
    "Ieraksta to, ko pārbaude parādīja; logā redzams, cik.\n" +
    "\n" +
    "Avotu nolasa vēlreiz: ja kopš pārbaudes kas mainījies, **nekas netiek ierakstīts**, un parādās jaunais stāvoklis. Saglabājot nolasa arī protokolus. Darbojas arī avotam «tikai ar roku». Kamēr notiek cita ielāde, saglabāt nevar. Vēstuli nesūta.",
  "check.stateColumn":
    "Kas notiks ar katru spēli, ja nospiedīsiet «Saglabāt».\n" +
    "\n" +
    "- **Jauna** — tiks izveidota;\n" +
    "- **Atšķiras** — esošā tiks mainīta;\n" +
    "- **Jau ir** — tā ir datubāzē; to tikai piesaistīs šim avotam;\n" +
    "- **Gaida atbildi** — vispirms jautājums;\n" +
    "- **Varbūt dublikāts** — jautās «Tā ir šī spēle?»;\n" +
    "- **Tikai ieteikums** — pati nemainīsies;\n" +
    "- **Nav avotā** — avotā tās vairs nav; būs ieteikums;\n" +
    "- **Dzēsta — netiks izveidota** — jūs to izdzēsāt;\n" +
    "- **Jau ir datubāzē** — nekas nemainīsies.",
  "check.compareGoals":
    "Pārbaude, vai mūsu protokoli sakrīt ar LFF: nolasa komandas lapu un salīdzina katra spēlētāja vārtus. **Neko nemaina.** Skaita tikai šim avotam piesaistītās spēles un mūsu pusi.\n" +
    "\n" +
    "**sakrīt**, **atšķiras**, **tikai avotā** (pie mums nav atrasts), **tikai pie mums** (LFF lapā nav).",
  "stats.connections":
    "Vai automātiskie avoti strādā. Rāda tikai avotus ar «Ielādēt automātiski».\n" +
    "\n" +
    "- **pēdējā sekmīgā ielāde** — pēdējā ar «izdevās»;\n" +
    "- **neveiksmes pēc kārtas** — cik pēdējās ielādes beidzās ar «kļūda» **vai «daļēji»**;\n" +
    "- **atvērti jautājumi** — bez ieteikumiem.",
  "stats.week":
    "Cik darba ielāde paveikusi nedēļā (grafiks, poga un saglabāšana pēc pārbaudes).\n" +
    "\n" +
    "- **pieprasījumi avotiem** — bez pārbaudēm un vārtu salīdzināšanas;\n" +
    "- **pievienotas, mainītas spēles** — skaita ierakstus, ne tikai spēles;\n" +
    "- **jautājumi** — arī ieteikumi; aizvērtie — arī tie, ko slēdza ielāde.",
  "run.mail":
    "Paziņojums par ielādi. Iet uz vietnes tehnisko adresi, **ne** uz kluba e-pastu no Iestatījumiem. Sūta, ja radās jauni jautājumi vai ieteikumi, sākās jauna kļūdu sērija vai avots nolasīts daļēji ar jaunu iemeslu; pēc «Saglabāt» pārbaudē nesūta.\n" +
    "\n" +
    "**nav** — nebija iemesla; **tiek sūtīts**; **nosūtīts**; **kļūda** — neizdevās vai adrese nav iestatīta (iemesls Vēsturē); **nezināms** — ielāde pārtrūka sūtīšanas laikā.",
  "run.changes":
    "Ko šī ielāde ierakstīja datubāzē (pirmās 500, pārējās žurnālā). Jūsu atbildes uz jautājumiem šeit neparādās — tās ir žurnālā pie spēles. Atvērtie ieteikumi, uz kuriem ved saite, ir no visām ielādēm.",
  "run.progress":
    "Ielādes gaita: vispirms nolasa visus avotus, tad raksta.\n" +
    "\n" +
    "Trīs soļi: **saraksti** (spēļu saraksts katram avotam), **protokoli** (pa vienai lapai spēlei; tikai šajā solī rāda procentus, jo tikai tad zināms, cik lapu būs) un **ierakstīšana**. «Atlicis vismaz» — lapa, kas neatbild, aizņem ilgāk.\n" +
    "\n" +
    "Pie avota: **gaida**, **lasa sarakstu**, **lasa protokolus**, **nolasīts, gaida ierakstīšanu**, **gatavs / gatavs daļēji / kļūda** — iznākums, **netika lasīts** — bija paredzēts, bet netika sākts. «Gaita nav zināma» — serveris, iespējams, pārstartēts. «Ielāde pārtraukta» — tā vairs neko neieraksta.",
  "proposals.saveAnswers":
    "Atbild uz vairākiem jautājumiem uzreiz: saglabā visus, kuros izvēle pabeigta, **arī citās cilnēs**; logā redzams, kas tiks izveidots un kādas ir pārējās atbildes. **Viss vai nekas**: ja kaut viena nav derīga vai dati mainījušies, nesaglabā nevienu.",
  "proposals.createAll":
    "Ātra atbilde uz daudziem jautājumiem par nezināmiem pretiniekiem un vietām.\n" +
    "\n" +
    "Visiem neatbildētajiem **atvērtās cilnes** «Nezināms pretinieks» vai «Nezināma vieta» izveido jaunu pretinieku vai vietu ar nosaukumu **tieši kā avotā**. Logā redzams saraksts.\n" +
    "\n" +
    "Rindas, kurām datubāzē ir ieraksts ar kopīgu vārdu (laukā rakstīts «līdzīgi»), šī poga neaiztiek. Kad palikušas tikai tādas, parādās «Izveidot arī līdzīgos»: apstiprinājuma logā pie katra nosaukuma redzams, kam tas līdzīgs.\n" +
    "\n" +
    "**Pārskatiet to:** ja kāds no tiem jau ir datubāzē ar pavisam citu rakstību, radīsies dublikāts, un mājaslapā būs divi. Cilvēkus šādi neveido. Spēles izveido nākamā ielāde.",
  "proposals.markAllNew":
    "Atzīmē «jauns» visiem cilvēkiem, **kuriem datubāzē nav līdzīga ieraksta**. Nekas vēl netiek saglabāts: noņemiet atzīmi izņēmumiem un spiediet «Saglabāt atbildes».\n" +
    "\n" +
    "Neatzīmē:\n" +
    "\n" +
    "- cilvēkus ar līdzīgiem ierakstiem — izvēlieties paši;\n" +
    "- spēlētājus, kuru vārds jau ir «Vadībā» (avots bieži rāda treneri arī spēlētāju sarakstā);\n" +
    "- cilvēkus, kuru vārds no mūsu spēlētāja atšķiras tikai ar vienu burtu — rinda parāda, ar ko salīdzināt;\n" +
    "- spēlētājus bez dzimšanas datuma avotā;\n" +
    "- otru rindu ar to pašu vārdu, lai cilvēks netiktu izveidots divreiz.\n" +
    "\n" +
    "«Vadībā jau ir» ir tikai ziņa: treneris var būt arī spēlētāju sarakstā.",
  "proposals.answering":
    "Kā atbildēt. «Piemērot» un «Noraidīt» vispirms parāda logu.\n" +
    "\n" +
    "- **Piemērot** — izpilda izvēlēto atbildi un jautājumu aizver. Jūsu lēmumi (jauns cilvēks, atcelšana, ierakstīts laiks vai vieta) skaitās jūsu labojums; avota dati — ielādes darbs.\n" +
    "- **Noraidīt** — aizver, **neko nemainot**; to pašu ar tādu pašu saturu vairs nejautās. Ja uz atbildi gaida jaunas spēles, **tās netiks izveidotas**; logā tās ir nosauktas. Atvērt no jauna var Ieteikumi → «Slēgtie».\n" +
    "- **novecojis** — kamēr skatījāties, jautājums mainījās; nekas nav saglabāts, atbildiet vēlreiz.\n" +
    "- **arī N spēlēs** — viens cilvēks, par kuru jautāts vairākās vietās: atbilde vai noraidījums attiecas **uz visām**, jaunu ierakstu izveido **vienu reizi**.",
  "question.person":
    "Avotā ir vārds, ko nevar droši sasaistīt ar cilvēku.\n" +
    "\n" +
    "- **cilvēks no saraksta** — notikumu vai rindu piesaista viņam; vārdu un avota numuru atceras. Vārti parādās viņa profilā, ja tas ir redzams.\n" +
    "- **jauns spēlētājs / cilvēks** — jauna kartīte, **mājaslapā slēpta**. Spēlētājam no mūsu pieteikuma sastāva statuss sākumā ir «aktīvs», no protokola — «nav no kluba»; to var mainīt.",
  "question.newPersonDate":
    "Jaunam spēlētājam datums obligāts. Ja nav zināms (protokolos tā nav), ierakstiet aptuvenu un atzīmējiet **«Datums aptuvens»** — tas nonāk piezīmē, un ielāde turpmāk par viņu jautās.",
  "question.side":
    "Avots deva notikumu bez komandas; kamēr neatbildat, to neieraksta. Mūsu pusē var izvēlēties spēlētāju — vārti būs viņa profilā. Pretinieka pusē vārds paliek teksts.",
  "question.opponent":
    "Ielāde nepazīst komandu; kamēr neatbildat, spēles ar to neveido.\n" +
    "\n" +
    "- **esošs pretinieks** — nosaukums kļūst par viņa variantu;\n" +
    "- **jauns pretinieks** — izveido ar nosaukumu kā avotā, redzams mājaslapā pie spēlēm;\n" +
    "- **mūsu pieteikums** — nosaukums kļūst par pieteikuma variantu.\n" +
    "\n" +
    "Spēles izveido nākamā ielāde.",
  "question.idConflict":
    "Avota numurs norāda uz mūsu pieteikumu, bet nosaukums — uz citu ierakstu. Var atbildēt tikai «tas ir mūsu pieteikums»; jau esošās pretinieka spēles pārceliet ar «Tā ir mūsu komanda». Citādi — «Noraidīt».",
  "question.venue":
    "Ielāde nepazīst vietu; kamēr neatbildat, jaunās spēles tur neveido. **esoša vieta** — nosaukums kļūst par variantu. **jauna vieta** — bez adreses, redzama mājaslapā pie spēlēm.",
  "question.ourTeam":
    "Viola turnīrā mūsu komandu pēc nosaukuma neatrada. Izvēlētās komandas numuru un nosaukumu atceras pie pieteikuma. Kamēr neatbildat, no šī avota spēles neveido un ielāde beidzas ar «daļēji».",
  "question.sameGame":
    "Avota spēle līdzinās jau esošai. **jā** — avotu piesaista esošajai (ja laiku neesat labojuši, ieliek avota laiku). **nē** — izveido jaunu spēli, kas parādīsies mājaslapā; rezultātu un protokolu atnes nākamā ielāde.",
  "question.newGameData":
    "Jaunai spēlei avotā trūkst ziņu, tāpēc tā vēl nav izveidota. Ierakstiet laiku, vietu vai izvēlieties, kura avota variantu ņemt. «Piemērot» izveido spēli; jūsu ierakstīto avots nepārraksta.",
  "question.sameTime":
    "Avota sarakstā divas mūsu spēles vienā dienā un laikā, abas bez numura, tāpēc ielāde tās neveido un nemaina. **Tā ir viena spēle** (tikai, ja rindas ir pilnīgi vienādas) — turpmāk ielāde tās lasa kā vienu spēli, kamēr tās ir vienādas. **Noraidīt** — nekas netiek mainīts.",
  "question.rejectOnly":
    "Ziņojumi, uz kuriem var atbildēt tikai ar «Noraidīt»; tas neko nemaina.\n" +
    "\n" +
    "- **Spēlētājs pazudis no avota sastāva** — ielāde viņu no pieteikuma neizņem; ja vajag, izņemiet ar roku.\n" +
    "- **Jāpārlasa** — ielāde protokolu pārlasīs pati; pēc 14 dienām kartīte aizveras.",
  "suggestion.manualDiffers":
    "Šo vērtību labojāt ar roku, bet avotā tagad cita. **Piemērot** — ņem avota vērtību, un lauks atkal seko avotam. **Noraidīt** — paliek jūsu; par šo pašu avota vērtību vairs nejautās.",
  "suggestion.lateChange":
    "Vēlas vai nopietnas izmaiņas ielāde pati neieraksta: vērtība mainīta vairāk nekā 48 h pēc sākuma, vai tā ir atcelšana vai tehniskais rezultāts. **Piemērot** — ieraksta jauno; **Noraidīt** — paliek esošā.",
  "suggestion.sourcesDisagree":
    "Divi avoti rāda dažādas vērtības. Izvēlieties un **Piemērot**: pārējo avotu vērtības **tiek noraidītas** un vairs netiek jautātas. **Noraidīt** noraida tikai izvēlēto.",
  "suggestion.protocol":
    "Avotā protokols tagad cits nekā mūsējais. **Piemērot** — protokolu **pilnībā aizstāj** ar avota; jūsu labojumi tajā pazūd, vārti profilos pārrēķinās. **Noraidīt** — paliek pašreizējais.",
  "suggestion.gameMissing":
    "Avots spēli vairs nerāda; ielāde pati to nemaina un nedzēš.\n" +
    "\n" +
    "- **atcelt spēli** — stāvoklis «Atcelta», mājaslapā vairs nav;\n" +
    "- **atsaistīt avotu «…» no spēles** — spēle paliek, šis avots par to vairs neatbild; ja spēle pazuda no vairākiem avotiem, par katru ir sava kartīte;\n" +
    "- **Noraidīt** — nekas nemainās.",
  "suggestion.logo":
    "Logo ielikāt jūs, bet avotā ir cits. **Piemērot** — ielikt avota logo (redzams mājaslapā pie spēlēm); **Noraidīt** — paliek jūsu.",
  "suggestions.closed":
    "Atbildēto un novecojušo jautājumu un ieteikumu vēsture: vispirms jaunākie 200, **«Rādīt vēl»** pievieno vēl 200. Ar **Stāvoklis** var atstāt tikai vienu (piemēram, noraidītos).\n" +
    "\n" +
    "- **piemērots** — atbildēts vai ielāde izpildīja pati;\n" +
    "- **noraidīts** — jūs noraidījāt (arī pārējās vērtības «Avoti nesaskan»); vairs nejautās. **«Atvērt no jauna»** atgriež to atvērto sarakstā;\n" +
    "- **novecojis** — vairs nav aktuāls.",
  "suggestions.deletedGames":
    "Spēles, kuras izdzēsāt un ielāde vairs neveido. **Atgriezt** — nākamā ielāde, kas lasa šo avotu, izveidos spēli no jauna (avotam «tikai ar roku» — pēc «Ielādēt…» → «Saglabāt»). Spēle bez numura avotā šeit nenonāk: to ielāde izveido atkal pati.",
  "history.list":
    "Pēdējo 7 dienu ielādes: no grafika, no pogas un saglabāšanas pēc pārbaudes; **«Rādīt vecākas»** pievieno vēl vismaz 7 dienas. Vairākas ielādes pēc kārtas bez izmaiņām ir viena rinda, ko var atvērt; citādi redzami tikai avoti ar izmaiņām vai kļūdām. **«Ielāžu nebija»** — vairāk nekā 12 stundas nesākās neviena ielāde. Vēstule pieminēta tikai tad, ja to neizdevās nosūtīt. Vienādas kļūdas pēc kārtas ir vienā rindā («no … līdz …, N reizes»). «Izmaiņas» atver šīs ielādes lapu.",
  "requests.filters":
    "Kā ielādes pieprasīja lapas no LFF un Viola — tehniska uzziņa, neko nemaina. **Periods** — 7, 30 vai 90 dienas (vecāki ieraksti tiek dzēsti). Pārbaudes bez saglabāšanas un vārtu salīdzināšana šeit nav.",
  "requests.figures":
    "Skaitļi par to, vai LFF un Viola lapas izdevās saņemt.\n" +
    "\n" +
    "- **Ar kļūdu** — kļūdas atbilde, tīkla kļūda, taimauts, par lielu lapa (virs 5 MB) vai novirzīšana;\n" +
    "- **Atteikti** — adrese ārpus avota vietnes, netika sūtīta;\n" +
    "- **Atbilde** — 200 labi; 404, 500 u. c. — kļūda;\n" +
    "- **ms** — ilgums milisekundēs;\n" +
    "- **bez pieslēguma** — nav viena avota vārdā.",
  "preview.roster":
    "Parāda, kas notiks ar katru ielīmēto rindu, pirms kaut ko saglabā.\n" +
    "\n" +
    "- **tiks saglabāts**; **gaida atbildi** (atbildiet «Kas tas ir?»); **bez izmaiņām**; **netiks importēts**; **novecojis** — atbildiet vēlreiz; **jāpapildina** — jaunam spēlētājam trūkst datu; **nav atpazīts** — rinda neizskatās pēc spēlētāja.\n" +
    "- Rindas, kur spēlētājs atrasts pēc vārda un datuma, ir sakļautas zem **«Atrasti pēc vārda un datuma»**; atveriet, lai pārbaudītu vai mainītu.\n" +
    "- **Apstiprināt ieteiktos** — tikai izvēlas ieteikto, vēl nesaglabā.\n" +
    "- **Saglabāt** — ieraksta sastāvu un jaunos spēlētājus (slēptus, ar rindā izvēlēto statusu); pieejams, kad atbildētas visas rindas.",
  "event.dates":
    "Kad pasākums notiek.\n" +
    "\n" +
    "- Vairāku dienu pasākumam sākuma laiks ir pirmajā dienā, beigu laiks — pēdējā; kalendārā tas redzams **katru** dienu.\n" +
    "- Pēc beigu laika pasākums ir aizvadīts: paliek lapā Kalendārs. Sākumlapā un lapā Spēles pasākumus nerāda.",
  "event.venue":
    "Kur notiek; rāda kartītē, pasākuma lapā un .ics. Cits vietas nosaukuma variants piesaista **to pašu vietu**, un mājaslapā rāda tās galveno nosaukumu. Nezināms nosaukums saglabājot izveido **jaunu vietu**.",
  "event.teams":
    "Kam pasākums domāts.\n" +
    "\n" +
    "- **Ar komandām** — tikai šo komandu filtros (Spēles, Kalendārs) un .ics kalendāros.\n" +
    "- **Bez komandām** — visam klubam: redzams **visu komandu** filtros un kalendāros.",
  "event.notes":
    "Piezīmes tikai administrācijai; mājaslapā nekur nerāda.",
  "event.description":
    "Stāsts par pasākumu dalībniekiem un vecākiem. Redzams tikai pasākuma lapā (/pasakumi/…); kartītēs un kalendārā tā nav.",
  "event.image":
    "Liels attēls pasākuma lapas augšā; to rāda arī, kad saiti dalās sociālajos tīklos. Kartītēs to nerāda.",
  "content.gallery":
    "Bloks «Foto galerija» lapas apakšā, tādā secībā kā sarakstā. Foto var pievienot (arī vairākus uzreiz), izgriezt, noņemt, pārvietot ar bultiņām (pirms noņemšanas pogas) un katram ierakstīt aprakstu, ko rāda zem foto. Nekas nemainās, kamēr nesaglabā. Noņemtais foto netiek dzēsts — to var izmantot citur.",
  "events.list":
    "Kluba pasākumi, kas nav spēles.\n" +
    "\n" +
    "- **Komanda** — visas pasākuma komandas; «—» — visam klubam.\n" +
    "- **Kopēt** — atver jauna pasākuma formu ar šī datiem, **bez attēliem**; oriģināls nemainās.\n" +
    "- Aizvadītos pēc noklusējuma rāda par pēdējām 30 dienām, pārējos — ar saiti zem saraksta.",
  "clubPage.slug":
    "Lapas adrese: /klubs/**saite**. Mainot saiti, **vecā adrese vedīs uz jauno** — arī saites un pogas citās lapās, kas ved uz veco.",
  "clubPage.description":
    "Īss ievads: redzams zem lapas virsraksta, meklētājos un dalīšanās priekšskatījumā. Līdz 240 rakstzīmēm.",
  "editor.tables":
    "Ieliek tabulu tekstā: «Tabula» — tukša, «Līgas tabula» — ar gatavām kolonnām. Vērtības jāievada pašam: tā **nav** automātiska tabula no LFF.",
  "clubPage.buttons":
    "Līdz 6 pogām zem lapas teksta, piemēram, «Pieteikties». **Zelta poga** — galvenajai darbībai, **Kontūra** — mazāk svarīgai. **Atvērt jaunā cilnē** — ieteicams ārējām vietnēm. Saite: `https://…`, `/klubs/…`, `mailto:…` vai `tel:…`.",
  "clubPage.photos":
    "Lapas attēli, līdz 6; jaunos **pievieno** beigās.\n" +
    "\n" +
    "- **Foto galerija zem teksta** — attēli vienādā formā; **Attēli labajā kolonnā** — blakus tekstam, neapgriezti.\n" +
    "- **Apraksts** redzams zem attēla; **Alternatīvais teksts** nav redzams — to nolasa ekrānlasītāji.\n" +
    "- Pirmo attēlu rāda dalīšanās priekšskatījumā.",
  "clubPage.published":
    "Vai lapa jau ir mājaslapā.\n" +
    "\n" +
    "- **Atzīmēts** — lapa ir izvēlnē un atveras.\n" +
    "- **Nav atzīmēts** — melnraksts: mājaslapā tās nav vispār.\n" +
    "\n" +
    "Jauna lapa ir melnraksts. Pirms publicēšanas apskatiet to ar **«Priekšskatīt»** — tas rāda arī vēl nesaglabātās izmaiņas.",
  "clubPages.order":
    "Vieta galvenajā izvēlnē starp «Kalendārs» un «Kontakti»: **augšā — pa kreisi**. Maina ar bultiņām rindas labajā malā, pirms «Dzēst», pēc tam «Saglabāt izmaiņas». Jauna lapa stāv beigās.",
  "clubPages.list":
    "Vai lapa jau ir mājaslapā.\n" +
    "\n" +
    "**Publicēta** — lapa ir mājaslapā un izvēlnē, «Atvērt» to parāda. **Melnraksts** — apmeklētāji to neredz.",
  "partner.logo":
    "Logotips redzams sākumlapas slīdošajā joslā un gandrīz visu lapu apakšā blokā «Sponsori». Jauns fails aizstāj veco. Sponsori ir pievienošanas secībā (vecākie pirmie).",
  "partner.size":
    "Cik augsts ir logotips: **Liels** — augstāks, **Mazs** — zemāks (platiem logotipiem). Secību nemaina.",
  "partner.needsWhite":
    "Tumšam logotipam, ko tumšā fonā nevar saskatīt. Darbojas blokā «Sponsori» lapu apakšā un sākumlapas slīdošajā joslā: **atzīmēts — logotips pilnīgi balts, nav — pelēks.**",
  "partner.website":
    "Sponsora vietne. Ja aizpildīta, logotips abās vietās atver to jaunā cilnē; tukša — logotips nav saite.",
  "article.excerpt":
    "Īss ievads: redzams raksta lapā pirms teksta, meklētājos, dalīšanās priekšskatījumā un RSS. **Ziņu kartītēs to nerāda.**",
  "article.date":
    "Datums pie raksta un **vieta sarakstā**: jaunākais pirmais (sākumlapā 3 jaunākie). **Ieplānotas publicēšanas nav**: raksts ar nākotnes datumu ir redzams uzreiz pēc saglabāšanas un stāv saraksta augšā.",
  "article.category":
    "Tēma. Redzama kartītē un raksta lapā; pēc tās filtrē lapā Jaunumi. Citu ietekmi neatstāj: «Spēles» rakstu ar spēlēm nesaista.",
  "article.teams":
    "Par kurām komandām raksts. Ietekmē **tikai filtru «Komanda» lapā Jaunumi**. Raksts bez komandām ir par visu klubu un **pazūd, kad filtrā izvēlas komandu**. Komandu lapās jaunumus nerāda.",
  "article.author":
    "Raksta lapā parādās «Autors: vārds — galvenā loma», vārds ir saite uz profilu. Ja cilvēks ir **slēpts** vai izvēlēts «—», rakstā ir «Autors: AFA Olaine». Autora foto rakstā nerāda.",
  "article.image":
    "Vāka attēls, obligāts: ziņu kartītē, raksta augšā, blokā «citi jaunumi» un dalīšanās priekšskatījumā.",
  "article.address":
    "Raksta adrese veidojas no virsraksta **pirmajā saglabāšanā** un vairs nemainās, tāpēc vecās saites darbojas arī pēc virsraksta maiņas.",
  "settings.company":
    "Kluba rekvizīti. Redzami tikai lapā Kontakti, blokā «Kluba rekvizīti».",
  "settings.legalAddress":
    "Biedrības oficiālā adrese. **Apmeklētāji to neredz** — tā ir tikai neredzamajos datos meklētājiem.",
  "settings.stadiumAddress":
    "Redzama lapā Kontakti un **kājenē** (sadaļā «Stadions») kā saite uz Google kartēm. Rakstiet tā, lai kartes to atrastu.",
  "settings.phone":
    "Kluba tālrunis apmeklētājiem: lapā Kontakti un **kājenē** (visās lapās).",
  "settings.email":
    "Kluba publiskais e-pasts: lapā Kontakti, **kājenē** un pogā **«Sazināties»**. Ielādes vēstules uz šo adresi **nesūta**.",
  "settings.homepagePhoto":
    "Liels fona attēls sākumlapas augšā. Jauns aizstāj esošo; «Atjaunot noklusējuma attēlu» atgriež standarta attēlu.",
  "editor.link":
    "Ievadiet pilnu adresi. Ārējās saites mājaslapā atveras jaunā cilnē, iekšējās (`/…`) — tajā pašā. Der arī `mailto:` un `tel:`; citas saites noņem, paliek teksts.",
  "editor.counter":
    "Teksta garums pret atļauto. Skaitītājs ieskaita arī formatējumu (treknrakstu, sarakstus, saites), tāpēc tas ir lielāks par redzamo burtu skaitu.",
  "journal.table":
    "Visu datu izmaiņu vēsture pa dienām, jaunākās augšā.\n" +
    "\n" +
    "- **Kas** — cilvēks, kurš mainīja vai nospieda pogu. **atbilde ielādei** — viņa atbilde, kas ieraksta avota datus; **fons** — ielāde pati; **sistēma** — datubāzes pārcelšana.\n" +
    "- **izveidots** vai **pievienots** — jaunais ieraksts ar aizpildītajiem laukiem; **mainīts** — kas bija → kas kļuva; **dzēsts** vai **noņemts** — ieraksts, kāds tas bija.\n" +
    "- Tehniskos laukus nerāda.\n" +
    "\n" +
    "Šeit ir arī ielādes jautājuma noraidīšana un atvēršana no jauna, ielādes palaišana ar roku un «Atgriezt». Paši jautājumi un ielāžu gaita ir sadaļā Ielāde.",
  "journal.filters":
    "Filtri, lai atrastu vajadzīgo izmaiņu.\n" +
    "\n" +
    "**Tabula** — datu veids (spēle, spēlētājs…). **Viena ieraksta** izmaiņas — ierakstā noklikšķiniet tā nosaukumu; «Rādīt visus ierakstus» atceļ. Ieraksta vēsture kopā ar tā daļām (piemēram, spēles sastāvu) ir arī tā kartītes cilnē «Vēsture». **Līdz** — ieskaitot visu dienu.",
  "diagnostics.download":
    "Datubāzes kopija tehnisku problēmu meklēšanai; neko nemaina. Failā ir **personas dati** (arī bērnu vārdi un dzimšanas datumi). Glabājiet drošā vietā un nesūtiet nejaušiem cilvēkiem.",
} as const;

export type HelpKey = keyof typeof HELP_TEXTS;
