# Stav k 2. 12. 2026 — Lidé → Archiv: smazaný člověk zmizí z Lidí a jde vrátit

## Nejdřív to podstatné

- **Zadání:** „potřebuji aby při vymazání zaměstnance z registru se
  člověk odebral i ze seznamu lidé, přesunul bych ho do archivu“.
- **Proč tam zůstával:** „Smazat“ v Nastavení → Lidé nikdy nic
  nemazalo — jen označilo záznam (`deleted_at`) a pozastavilo přístup do
  firmy. Obrazovka Lidé ale načítala **všechny** záznamy a smazané
  kreslila jen zašedle, s tlačítkem Obnovit. V živé databázi to 2. 12.
  bylo **9 takových lidí vedle 26 živých** (podrobně v „Čísla“).
- **Co je nově:**
  - V Lidech je místo „Smazat“ **„Do archivu“** (v nabídce „•••“ řádku,
    pořád se dvěma kroky). Člověk zmizí z Lidí a objeví se v **Nastavení
    → Lidé → Archiv** (odkaz nad tabulkou, s počtem). Odtud **„Vrátit
    zpět“** — se stejným zařazením a právy.
  - **Nic se nemaže.** Docházka, směny, zálohy, mzdová karta,
    upozornění, PIN i výběr lidí u rezervací zůstávají a po vrácení
    platí zase.
  - Kdo má účet, **přestane do firmy vidět** (pozastavené členství —
    tak to fungovalo i dosud).
  - **Pojistka v databázi:** do Archivu **nejde** člověk, který má
    v Rozpisu naplánovanou směnu, která ještě nezačala, ani člověk
    s neukončeným příchodem. Hláška řekne kolik směn a od kdy (nebo
    který den chybí odchod) a co udělat dřív. Snímek
    `lide-odmitnuto` dole.
- **Sloučeno a nasazeno 3. 12. 2026.** PR #199 sloučena na „sluč 199“
  (merge `8ae6046`), migrace `20261208100000_lide_archiv.sql` nasazena na
  „db push 199“ a ověřena čtením (viz „Nasazení“). Data lidí se
  nezměnila.
- **Do Archivu jde hned přesunout nejvýš 7 z 28 lidí** (3. 12. večer). 21 má
  naplánovanou budoucí směnu, takže je pojistka odmítne, dokud se směny
  nepřeřadí nebo nezruší. Jestli to tak má být, je otázka 321 a).
- **Otázka 321** (`docs/hlaseni/otazky.md`): budoucí směny a otevřený
  příchod — odmítnout (zvoleno), nebo vyřešit samo? A mají lidé
  v Archivu zůstat ve **Výdělcích** za měsíce, kdy pracovali? **Dnes
  z nich zmizí i zpětně** — platilo to i pro staré „Smazat“; obrazovky
  to teď říkají nahlas.

## Co je hotové

| co | commit | databáze |
|---|---|---|
| Lidé jen živí, odkaz do Archivu s počtem, „Do archivu“, hlášky po přesunu/vrácení; obrazovka Archiv s „Vrátit zpět“; akce poznají, když se nic nezměnilo; `lib/lide-archiv.ts` | `4586343` | — |
| Migrace `20261208100000_lide_archiv.sql` — spoušť `app.hlida_archivaci` (budoucí směny, otevřený příchod) | `4586343` | **nasazeno 3. 12.** |
| Scénář `krok145`, testy `prava-osob` (oddíly 10–11) a `lide-archiv` | `4586343`, `a049f9c`, `3ef9fe3` | — |
| Otázka 321 | `39b940f`, `830f777` | — |
| Hlášení a snímky | `df55e24` | — |
| Opravy dvou cizích scénářů, které shodily CI (3. 12.): `krok140` a `krok9` | `88afad0`, `a88e79f`, `d9f9beb` | — |

Větev `zamestnanci-archiv` vycházela z `main` po PR #197 (`ca35ef8`),
v `main` je od `8ae6046`.

## Čísla — a z čeho jsou

### Živá databáze (2. 12. 2026, jen čtecí SELECT)

Zadání chtělo spočítat lidi „smazané z registru, ale pořád v Lidech“.
Jsou to záznamy `employees` s vyplněným `deleted_at` — přesně ty, které
stará obrazovka kreslila zašedle.

| co | počet |
|---|---|
| živí lidé (`deleted_at` prázdné) | 26 |
| **smazaní, a přitom pořád vidět v Lidech** | **9** |
| … z nich s aktivním členstvím (vidí do firmy) | 0 |
| … z nich s uloženým PINem | 3 |
| … z nich s naplánovanou směnou dopředu | 0 |
| … z nich s docházkou tento měsíc | 0 |
| … z nich vybraní pro upozornění k rezervacím | 0 |

Od sloučení těch 9 patří do Archivu (od nejnověji smazaného) a v Lidech
se nekreslí. Do databáze se kvůli tomu nic nezapisovalo. Čísla ze dne
nasazení jsou v oddílu „Nasazení“.

### Testy

**Rozhodující běh: workflow Databáze proti PostgreSQL 16 (3. 12., commit
`d9f9beb`) — 4 975 kontrol, všechny prošly**, z toho 27 v `krok145`.
Zelené jsou i Testy aplikace, „Migrace jen přibývají“ a Vercel.

Tabulka je z 2. 12. z tohohle počítače (`830f777`), postupně.

| sada | výsledek | z čeho to číslo je |
|---|---|---|
| scénář `krok145` (nový) | **27 kontrol** | hlášky `pg_temp.check`, PGlite |
| celý řetěz scénářů | **4 931 kontrol** | PGlite, všechny kroky v jedné databázi jako na CI; spadl jen `krok101` — známá chyba runneru PGlite (`\set` v uvozovkách), na `main` stejně |
| `prava-osob` | 115 OK | z toho **48 nových** v oddílech 10–11 (Lidé → Archiv, Do archivu) |
| `lide-archiv` (nový) | 15 OK | rozdělení Lidé/Archiv, řazení, počet v odkazu, adresy |
| `ceka-na-opravneni` | 105 OK | „Je v Archivu“ místo „smazaný“ |
| node testy ze seznamu `TESTY` | **113 souborů, žádný nespadl** | dotčené testy navíc i s `TZ=UTC` |
| nezařazené testy | žádné | každý `*.test.mjs` je v `TESTY`, nebo ve `VYNECHANE` |
| `scenare.test` (čitelnost) | OK, 204 migrací | |
| `scenare-poradi.test` | 3 chyby | `krok33`, stejně na čisté kopii `main`; test je ve `VYNECHANE` |
| `tsc --noEmit` | 0 chyb | |

**PGlite neověří RLS ani granty** — běží jako superuživatel. Že
přihlášený nesmaže člověka napřímo (`DELETE`) a že obě nové funkce
nezavolá přihlášený ani anon, potvrdil až PostgreSQL 16 na CI.

### Schválná rozbití

**26 rozbití, každé shodilo kontrolu, na kterou mířilo** (skript
rozbitou věc vrátil zapsáním původního obsahu, ne `git checkout`;
`git status` po něm čistý). Jedno z nich napoprvé neshodilo nic — viz
„Na co jsem narazil“; po zpřísnění kontroly shodí.

| rozbití | spadlo na |
|---|---|
| **Pojistka — budoucí směny** | |
| bez bloku, který směny odmítá | „naplánovaná směna za 3 dny brání přesunu“ |
| zrušené směny se počítají | „zrušená budoucí směna nebrání“ |
| bez pásma (čas v pásmu sezení) | „v Honolulu začíná za 2 h → brání“ |
| pásmo firmy místo pobočky | „v Honolulu začíná za 2 h → brání“ |
| **Pojistka — otevřený příchod** | |
| bez bloku, který příchod odmítá | „včerejší příchod bez odchodu brání“ |
| stornovaný odchod příchod „uzavře“ | „STORNOVANÝ odchod příchod neuzavře“ |
| stornovaný příchod se počítá | „stornovaný příchod nebrání“ |
| bez okna 31 dní | „příchod starší než okno Neukončených nebrání“ |
| **Spoušť a práva funkcí** | |
| hlídá i vrácení z Archivu | „majitel vrátí člověka z Archivu“ |
| spoušť chybí | katalog: „spoušť … je BEFORE UPDATE OF deleted_at“ |
| spoušť AFTER místo BEFORE | totéž |
| funkce bez `security definer` | „obě funkce: security definer …“ |
| funkce bez `revoke` | „nevolá je přihlášený ani anon“ |
| **Kdo je v Lidech a kdo v Archivu** | |
| Lidé kreslí všechny záznamy | „Lidé: Jana (v Archivu) v tabulce NENÍ“ |
| rozdělení obráceně | „živí: jen bez deleted_at“ |
| Archiv neřazený | „Archiv: … poslední přesun nahoře“ |
| Archiv kreslí všechny | „Archiv: živí tam nejsou“ |
| odkaz do Archivu bez počtu | „odkaz nese počet lidí v Archivu (1)“ |
| **Přístup do Archivu** | |
| Archiv se ptá na „Vidět docházku“ | „Věra (celá firma, docházku vidí, people.manage odebrané)“ |
| Archiv se ptá na „Vidět rozpis“ | totéž |
| Archiv bez odmítnutí | „10 přístup do Archivu“ (stránka spadne) |
| **Akce** | |
| přesun: nula změněných řádků = „přesunuto“ | „nula změněných řádků → nepřesunulo se“ |
| vrácení: nula řádků = „vráceno“ | „vrácení bez změněného řádku → neprovedeno“ |
| přesun bez filtru na `deleted_at` | „Do archivu u člověka, který už v Archivu je“ |
| vrácení bez filtru na `deleted_at` | „Vrátit zpět u člověka, který v Lidech je“ |
| přesun spolkne chybu spouště | „spoušť odmítne → Lidé s textem z databáze“ |

Proč dvakrát u pásma a u spouště: „bez pásma“ a „pásmo firmy“ jsou
dvě různé chyby, kterou by chytila jen jedna z kontrol Honolulu/Tokio
— proto pobočky schválně daleko od UTC na obě strany. Spoušť AFTER
by zápis zastavila taky (chyba v ní vrátí celý příkaz), jen zbytečně
později; chováním se to rozlišit nedá, chytí to jen kontrola katalogu.

## Snímky

Ve složce `docs/hlaseni/snimky-lide-archiv/`. Jak vznikly, je dole
v „Na co jsem narazil“ — nejsou z přihlášené aplikace.

| soubor | co na něm je |
|---|---|
| `2026-12-02-lide-do-archivu-1440.png` | Lidé, u prvního člověka otevřená nabídka „•••“ a druhý krok „Opravdu přesunout … do archivu“ s vysvětlením; nad tabulkou „Archiv · 2 lidé“ |
| `2026-12-02-lide-odmitnuto-1440.png` | databáze přesun odmítla: „má naplánované směny, které ještě neproběhly (2, první 5. 12. 2026)“ |
| `2026-12-02-lide-po-presunu-1440.png` | po přesunu: hláška nad tabulkou, člověk z Lidí zmizel, odkaz ukazuje „Archiv · 3 lidé“ |
| `2026-12-02-archiv-1440.png` | Archiv, tři lidé od nejnověji přesunutého, u prvního druhý krok „Opravdu vrátit … do Lidí“ |
| `2026-12-02-archiv-390.png` | Archiv na telefonu |
| `2026-12-02-archiv-390-tmavy.png` | totéž v tmavém režimu |

## Co čeká na Šéfíka

- **Otázka 321** — a) až e).
- **Vyzkoušet v aplikaci:** přesunout do Archivu a vrátit jednoho člověka
  bez směn. Při nasazení se ověřovalo jen čtením databáze.

## Otázky

- **321** — Archiv: budoucí směny a otevřený příchod (zvoleno:
  odmítnout), Výdělky a Docházka po dnech za minulé měsíce (zvoleno:
  beze změny, ale nahlas), ranní souhrn rezervací, PIN.
  **Nové číslo k a) a b), 3. 12. večer:** z 28 živých lidí má **21
  naplánovanou budoucí směnu** a **6 neukončený příchod** (měřeno večer,
  část z nich je právě v práci). Pojistka by je teď do Archivu nepustila.
  Když někdo odchází, musí se tedy většinou nejdřív vyřešit jeho směny
  v Rozpisu.

## Na co jsem narazil a nešlo to

- **CI bylo třikrát červené (2.–3. 12.). Chyba v Archivu to nebyla ani
  jednou, ale jednou ji nová pojistka způsobila nepřímo.**
  1. **`krok140` (rezervace) padal náhodou.** Hledal začátek telefonu
     „777“ v celém textu upozornění, a ten obsahuje i náhodná čísla
     záznamů, ve kterých „777“ občas vyjde samo. Podle výpočtu asi jeden
     běh ze 36, na kterékoli větvi. `krok144` pak spadl jen na datech,
     která po něm zůstala. Oprava ta náhodná pole vynechá. Ověřeno na
     čtyřech variantách: pád jde zopakovat, oprava s týmiž čísly projde
     a skutečný únik telefonu shodí kontrolu na obou místech.
  2. **`krok9` (poslední majitel) spadl jen ráno.** Přesouval do Archivu
     člověka, kterému jiný scénář založil směnu na dnešek v 8:00. CI
     běželo v 7:57, směna ještě nezačala a pojistka ho odmítla — právem.
     Můj večerní běh 2. 12. to nemohl ukázat. Pojistku jsem neměnil,
     scénář dostal vlastního člověka bez směn. Ověřeno s posunutými
     hodinami databáze: starý scénář v 7:30 spadne stejnou hláškou, nový
     projde v 7:30, 0:30 i 23:15.
     **Žádný další scénář na hodině nezávisí:** celý řetěz prošel i se
     spouští zpřísněnou tak, že každá směna a příchod od včerejška „visí“
     v kteroukoli hodinu (4 912 kontrol, PGlite; spadl jen známý
     `krok101` a podle očekávání `krok145`, který měří spoušť samotnou).
     Že by to závislost chytlo, potvrdil starý `krok9` — s ní spadl.
     V aplikaci `deleted_at` u lidí zapisuje jen „Do archivu“ a „Vrátit
     zpět“; jiná cesta, která by pojistku potkala nečekaně, není.
  3. **Třetí pád byl můj úklid v `krok9`** — účet uživatele nejde smazat
     kvůli tabulce sazeb, která je jen na přidávání. Účet teď zůstává
     jako v ostatních scénářích.
- **Jednou spadl i Vercel** (`a88e79f`): nestáhlo se písmo z Google
  Fonts. Stejná náhodná chyba jako 10. 11., další build prošel.
- **Po sloučení #197 se na `main` nespustily Databáze ani Testy
  aplikace** (`ca35ef8`), proč, nevím. Tentýž kód prověřil běh na téhle
  PR, která z `ca35ef8` vychází. Po sloučení #199 už na `main` běžely
  a jsou zelené.
- **Jedno rozbití napoprvé prošlo — kontrola byla slabá.** Když Archiv
  místo práva „Spravovat lidi“ kontroloval „Vidět docházku“, test to
  nepoznal. Měřil to na číšníkovi, který má jen pobočku, a na úrovni
  celé firmy ho odmítne **každé** právo — kontrola tak hlídala „bez
  přístupu nic“, ne „správné právo“. Opraveno (`3ef9fe3`): teď to měří
  člověk s přístupem k celé firmě, který docházku vidí, ale správu lidí
  mu výjimka odebrala, a číšník na své pobočce. Obě rozbití (docházka
  i rozpis místo správy lidí) pak kontrolu shodí.
- **Výdělky a Docházka po dnech — nedodal jsem, schválně.** Člověk
  v Archivu z nich zmizí i za minulé měsíce. Bylo to tak i se starým
  „Smazat“; změnit to znamená přepsat výpočty mezd
  (`app.worked_minutes`, výdělky, mzdová karta, docházka po dnech),
  a to je rozhodnutí o penězích, ne o obrazovce — otázka 321 c.
  Proto **na Archivu není odkaz na docházku člověka**: vedl by na „Takový
  člověk tu není“. Jeho docházka v databázi je, v aplikaci ji uvidíte
  po vrácení.
- **Kiosek a PIN člověka v Archivu (dosavadní chování, neměnil jsem).**
  Kiosek ho nepřijme. Když to zkouší dál, každý nepovedený pokus se
  počítá všem na pobočce (nepozná se, komu patřil) a po pěti se PINy
  pobočky na 5 minut zamknou. Platilo to i pro smazané dosud; smazání
  PINu by tomu nezabránilo — špatný PIN je špatný PIN.
- **Snímky nejsou z přihlášené aplikace.** Za nikoho jsem se
  nepřihlašoval a do ostré databáze nesahal. Snímky jsou SKUTEČNÉ
  stránky Lidé a Archiv vykreslené s podstrčenou databází (stejnou jako
  v testu `prava-osob`), vložené do skutečného rámu aplikace na lokálním
  vývojovém serveru. Jména na nich jsou vymyšlená. Tlačítka na nich
  nejsou živá (stav „Opravdu přesunout…“ je vykreslený napevno).
- **Nabídka „•••“ se u spodních řádků ořízne — a můj text to
  zhoršil.** Tabulka Lidé je v obalu, který se dá posouvat do strany,
  a ten ořízne i nabídku, která přeteče pod poslední řádek. Bylo to
  tak i dřív; vysvětlení u „Do archivu“ je teď ale o dva řádky delší
  (přidal jsem pojistku a varování o Výdělcích), takže u posledních
  dvou tří lidí v seznamu ho uvidíte useknuté. Mělo by se dát dojet
  posunem uvnitř tabulky — v živém prohlížeči jsem to nezkoušel.
  Text jsem nezkracoval: varování o Výdělcích je to, co nesmí chybět.
  Kdyby to vadilo, je to samostatná úprava nabídky (otevírat se nahoru).
- **Na telefonu je „Vrátit zpět“ až za posunem tabulky do strany**
  (snímek `archiv-390`) — stejně jako ostatní sloupce tabulky Lidé.
- **Přeskládání na `main`.** Mezitím se sloučila PR #197 (místo konání
  akce) — srážka jen v seznamech scénářů (`run.sh`, `databaze.yml`)
  a na konci `otazky.md` (318–320 a 321). Vyřešeno oboje ponecháním,
  razítko `20261208100000` je za `20261206100000` z #197 a nic jiného
  otevřeného ani v jiných pracovních kopiích za ním nebylo. Finance
  Fáze 0 (`20261119–20261127`) se bude přerazítkovávat — nové razítko
  teď musí být vyšší než `20261208100000`.

## Kde jsem skončil a co zbývá

- Hotové celé zadání: obrazovky, pojistka, scénář, testy, rozbití,
  počty z živé databáze, otázka, snímky. Krok nikde nezůstal napůl.
- Sloučeno a nasazeno, spoušť `trg_hlida_archivaci` v databázi je.
- Zbývá to, co patří Šéfíkovi: odpovědět na 321 a v aplikaci jednou
  přesunout a vrátit někoho bez směn — v Archivu se má objevit a zase
  zmizet.
- Až se rozhodne 321 c (Výdělky za minulé měsíce), je to samostatné
  zadání pro výpočty mezd.

## Nasazení (3. 12. 2026)

Na Šéfíkovy pokyny „sluč 199“ a „db push 199“. Sloučení, nasazení
i měření databáze dělala nasazovací relace, ne ta, která psala kód; stav
kontrol na GitHubu a Vercelu jsem si přečetl i sám.

- **Sloučení:** merge `8ae6046`, kontroly PR všechny zelené. Na `main`
  pak prošly Aplikace, Databáze i „Migrace jen přibývají“ a Vercel
  produkce pro `8ae6046` je v pořádku.
- **Odkud:** nasazovací worktree `foodtab-nasazeni` na `main` `8ae6046`,
  projekt `spekntcsuroqhehmjssv` / `foodtab-test`.
- **`migration list` před nasazením:** nenasazená jediná migrace
  `20261208100000`.

**Z výpisu `db push`:**

```
Applying migration 20261208100000_lide_archiv.sql...
{"upToDate":false,"dryRun":false,"migrations":["20261208100000_lide_archiv.sql"],"seeds":[],"roles":[],"message":"Finished supabase db push."}
```

**Ověření** (jen čtení):

| co | před | po |
|---|---|---|
| živí lidé / v Archivu | 28 / 9 | **28 / 9** |
| otisk `deleted_at` všech lidí | `f3098eaeae74ac5e2a474d14a7a5e31f` | **shodný** |
| spouště na `employees` | 8 | **9**, přibyla `trg_hlida_archivaci` |
| obě nové funkce | — | security definer, prázdná `search_path`, `authenticated` ani `anon` je nespustí |
| `schema_migrations` | — | migrace zapsaná |

Živých lidí je o dva víc než 2. 12. (26); nasazení na tom nic nezměnilo,
28 jich bylo už před ním.
