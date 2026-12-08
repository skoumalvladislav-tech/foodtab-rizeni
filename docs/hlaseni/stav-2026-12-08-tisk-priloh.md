# Stav k 8. 12. 2026 — Tisk akcí: přílohy (Word, PDF, fotky) se tisknou za přehledem

## Nejdřív to podstatné

- **Zadání (3. 12.):** „když je u akce příloha tzn. nahraný word nebo pdf
  s podrobnostmi, tak aby se tato příloha také vytiskla jako příloha
  k akci“.
- **Co je nově:** Vytisknout v Rezervacích (i Tisk akcí v Rozpisu)
  vytiskne za přehledem i přílohy akcí, rezervací a dnů, které v přehledu
  jsou.
  - **Každá příloha začíná na novém listu.** Nahoře má „Příloha“, akci,
    její den, čas a pobočku a název souboru (u PDF i „strana 2 z 3“).
  - **Word** jde jako text a tabulky — týž převod jako náhled dokumentu.
    Na listu je napsané, že přesné rozvržení má jen originál.
  - **PDF** jde stránka po stránce, každá na svůj list. Stránka na šířku
    se otočí. **Fotka** jde na celý list.
  - V přehledu je u akce „Přílohy: …“ a v záhlaví „7 příloh“.
  - **Nic se nevynechá potichu.** Co se nevytiskne (zrušená akce, PDF
    zamčené heslem, poškozený soubor, strop), je na konci přehledu
    v rámečku „Tyhle přílohy se netisknou — otevřete je ve Foodtabu
    a vytiskněte zvlášť“, i s důvodem.
  - Zaškrtávátko **„Bez příloh“** vytiskne jen přehled (názvy příloh
    u akcí zůstanou).
  - **Tlačítko počká:** dokud prohlížeč PDF a fotky nepřipraví, je
    šedé a píše „Připravují se přílohy (2 z 6)…“.
- **Proč za přehledem, ne za každou akcí:** přehled zůstane vcelku na
  prvních listech (na zeď kuchyně) a přílohy se od něj dají oddělit.
  Za každou akcí by ho roztrhaly stránky smluv a menu. Vazba je vidět
  z obou stran: u akce název přílohy, na listu přílohy akce.
- **Bez migrace.** Do databáze ani úložiště nic nepíše, čte jen to, co
  člověk smí otevřít i v aplikaci.
- **Nesloučeno.** PR čeká na „sluč N“. **Po sloučení `npm ci`
  v `foodtab-nasazeni`** (přibyl balíček `pdfjs-dist`; ostatní
  worktree mají `node_modules` odkazem na tamní).
- **Otázka 323** (`docs/hlaseni/otazky.md`): výchozí s přílohami (zvoleno),
  pořadí za přehledem, Word jen text a tabulky, zrušené akce, stropy.

## Proč PDF jako obrázky

Chrome do tisku stránky **nevloží PDF z `<iframe>` ani `<embed>`** —
na papíře zůstane prázdný rámeček. Spojit přehled a PDF do jednoho PDF
na serveru by znamenalo překreslit do PDF i celý přehled. Proto si
prohlížeč PDF vykreslí sám (knihovna pdf.js od Mozilly, táž, co je
ve Firefoxu) do obrázků, každá stránka na list A4 (delší strana 2 200
bodů ≈ 190 DPI).

- **pdf.js 4.10.38**, starší sestavení (`legacy`) kvůli telefonům.
  Novější 5.x potřebuje k některým skenům (JBIG2, JPEG 2000) zvlášť
  nahrané WebAssembly; 4.10 je má v sobě. Známá díra v pdf.js
  (spuštění kódu z fontu, CVE-2024-4367) se týká verzí do 4.1.392;
  navíc je spouštění kódu ze souboru vypnuté (`isEvalSupported: false`)
  a test to hlídá.
- Knihovna se stahuje **jen když je co tisknout** (dynamický import);
  přehled bez PDF ji nenačte. Velikost: 0,8 MB knihovna + 1,4 MB worker.
- Soubor si prohlížeč bere **z téže adresy jako tlačítko „Otevřít“**
  (`/api/rezervace/soubor/[id]`): ta ověří právo a přesměruje na
  podepsaný odkaz na 120 s. Tisk vlastní cestu k úložišti nemá — test
  hlídá, že v `prilohy.tsx` je jediné `fetch`, a to na tuhle adresu.
- Word převádí server uživatelským klientem (politika kbelíku), jeden
  dokument po druhém. Cesta v úložišti do prohlížeče neodchází.

## Kdo co vytiskne

Jen přílohy, které by dotyčný mohl otevřít i v aplikaci.

- Popis příloh čte stránka uživatelským klientem s filtrem firmy
  a poboček s právem; druhá linie je RLS `rezervace_prilohy_cist`.
- Word stahuje server uživatelským klientem (politika úložiště), PDF
  a fotky prohlížeč přes `/api/rezervace/soubor/[id]` (znovu ověří
  právo).
- Kdo smí jen Perlu, dostane jen přílohy Perly — z Bernardu se nestáhne
  nic (test). Bez práva se nestáhne žádný soubor (test).

## Stropy na jeden tisk

| strop | kolik | proč |
|---|---|---|
| příloh | 40 | měsíc plný akcí by zahltil telefon |
| velikost všech příloh | 80 MB | totéž |
| stránek PDF (přes všechna PDF dohromady) | 100 | paměť telefonu: vykreslená stránka zabere v prohlížeči ~14 MB |
| text z Wordu | 300 000 znaků (~120 stran) | server |
| čekání na jednu přílohu | 90 s | poškozené PDF umí pdf.js zaseknout |

Co se nevejde, **netiskne se celé** (ne půlka smlouvy, která by na
papíře vypadala jako celá) a je v rámečku netištěných s radou
„vytiskněte kratší období“.

## Co je hotové

| co | commit |
|---|---|
| Přílohy v tisku: výběr a pořadí (`lib/rezervace-tisk-prilohy.ts`), PDF na obrázky (`lib/pdf-stranky.ts`), Word na serveru (`tisk/word.ts`), listy příloh a seznam netištěných (`tisk/prilohy.tsx`), tlačítko čeká, CSS papíru, data (přílohy rezervací i dnů), „Bez příloh“ | `e0bfb94` |
| Obnovení stránky přílohy nepřipravuje znovu | `893b6c1` |
| Typy (`tsc`), otázka 323 | `42451b7` |
| Příprava v prohlížeči jako čistá funkce s testy (`lib/rezervace-tisk-priprava.ts`) | `1044d5a` |
| Kontrola výšky listu zpřísněná | `1b3829a` |
| Odchod ze stránky hlídaný jednou; „právo jen na Perlu“ chce filtr pobočky | `31f91bd` |
| Hlášení a snímky | (tento commit) |

## Čísla — a z čeho jsou

### Skutečný tisk v Chromu

Headless Chrome 7.–8. 12., dev server (webpack), náhledová stránka
`app/nahled/tisk-priloh` (není v Gitu) s vlastními vzorovými soubory
(vymyšlené akce a jména, žádná skutečná příloha). „Úložiště“ simuluje
místní server na jiné adrese s CORS jako Supabase; prohlížeč na něj
přesměruje `/api/rezervace/soubor/…` jako ostrá adresa. `window.print`
je podvržené (počítá volání), PDF dělá `Page.printToPDF` s médiem
`print`. Stránky výsledného PDF spočítala a vykreslila pdf.js.

| tisk | stránek PDF | z toho | tlačítko / tisk |
|---|---|---|---|
| a) týden, jedna pobočka, 7 příloh | **10** | přehled 1 + příloha dne (PDF) 1 + Word 2 + smlouva PDF 3 + plán sálu na šířku 1 + fotka 1 + sken 1; zamčené PDF v rámečku netištěných | „Připravují se přílohy (0 z 6)…“, okno tisku 1× až po přípravě |
| b) obě pobočky | **12** | přehled 2 + totéž + příloha druhé pobočky 1 | (0 z 7), 1× |
| c) Bez příloh | **1** | jen přehled, nic se nestáhlo | hned, 1× |
| d) tmavý režim, Word + PDF | **6** | přehled 1 + Word 2 + smlouva 3; papír černobílý | (0 z 1), 1× |
| e) telefon 390 px, plán + fotka | **3** | přehled 1 + 2 | (0 z 2), 1× |

Výjimky v konzoli: žádné. Chyby a varování v konzoli: žádné.

### Testy

Z tohohle počítače, 8. 12.

| sada | výsledek | z čeho to číslo je |
|---|---|---|
| `rezervace-tisk-prilohy` (nový) | **29 kontrol OK** | 1. co se tiskne (pořadí, stropy, důvody), 2. skutečná pdf.js na skutečném plátně (`@napi-rs/canvas`) nad vlastními vzorovými PDF, 3. příprava v prohlížeči |
| `rezervace-tisk` | **105 kontrol OK** | z toho 15 nových v oddíle 6 (Word za přehledem, tlačítko čeká, práva po pobočkách, cizí firma, „Bez příloh“, netištěné, CSS papíru, jediná adresa ke stažení) a nové kontroly dotazů a stropu u příloh ke dnům |
| node testy ze seznamu `TESTY` | **114 ze 114**, `TZ=UTC` | každý soubor zvlášť jako na CI (commit `1b3829a`); nezařazené testy žádné |
| dotčené testy v pražském čase | **525 kontrol OK, 0 chyb** (29 + 105 + 391 v `rezervace`), `Europe/Prague` | po posledních úpravách (`31f91bd`) |
| `tsc --noEmit` | **0 chyb** | |
| eslint nad změněnými soubory | **čistý** | |

Migrace žádná, scénáře PGlite se netýkají.

### Schválná rozbití

**43 rozbití, každé shodilo kontrolu, na kterou mířilo.** Skript
rozbitou věc vrátil zapsáním původního obsahu, ne `git checkout`;
`git status` po něm čistý. Tři napoprvé neprošla — viz „Na co jsem
narazil“; po opravě shodí.

| rozbití | spadlo na |
|---|---|
| **Právo a pobočka** | |
| přílohy ke dnům bez filtru pobočky | „právo jen na Perlu (firma)“, „pobočkový rozsah (Perla)“, „?pobocky=Bernard … jen Bernard“ |
| příloha dne přiřazená jen podle dne (bez pobočky) | „názvy u akce i u dne pobočky“ |
| Word stahuje se služebním klíčem / jiným klientem (2×) | „tisk čte jen uživatelským klientem“ |
| PDF a fotky z jiné adresy / druhým `fetch` (2×) | „PDF a fotky jdou jen přes /api/rezervace/soubor“ |
| **Cizí firma** | |
| přílohy ke dnům bez filtru firmy | „přílohy ke dni cizí firmy se netisknou“, „plné právo na firmě … vždy firma“ |
| **Stropy** | |
| strop přílohy ke dnům v dotazu nepočítá / chyba dotazu se spolkne (2×) | „víc příloh ke dnům než strop“, „chyba dotazu na přílohy ke dnům se nespolkne“ |
| strop počtu o jednu víc / nepočítá (2×) | „strop počtu“ |
| strop velikosti bez přidávané / nepočítá (2×) | „strop velikosti“ |
| PDF přes strop stránek se vykreslí / kontrola vypnutá (2×) | „víc stránek, než se vejde: nevykreslí se ŽÁDNÁ“ |
| strop stránek pro každé PDF zvlášť / fotky ho ubírají (2×) | „strop stránek platí pro celý tisk“ |
| strop znaků Wordu bez přidávaného / nepočítá (2×) | „Word, kde je dohromady moc textu“ |
| délka Wordu bez tabulek | „délka Wordu počítá i text v tabulkách“ |
| **Nic potichu** | |
| zrušená akce bez důvodu / zrušení se nepředá (2×) | „zrušená akce: příloha se netiskne“ |
| každý soubor jako fotka | „jiný typ (xlsx)“ |
| seznam netištěných chybí / bez důvodů ze serveru / nečitelný Word prázdný (3×) | „Word, který nejde stáhnout nebo přečíst“ |
| chyba jedné přílohy zastaví zbytek | „chyba jedné přílohy tisk nezastaví“ |
| **Cesta v úložišti** | |
| cesta do prohlížeče / do záhlaví listu (2×) | „cesta v úložišti do prohlížeče neodejde“, „… se do stránky nedostane“ |
| **Tisk čeká** | |
| tlačítko nečeká / prohlížeč nepřipraví fotky (2×) | „PDF a fotka čekají na prohlížeč“ |
| prohlížeč stahuje i Word | „prohlížeč stahuje jen PDF a fotky“ |
| po odchodu ze stránky hlásí a stahuje dál | „odchod ze stránky během stahování“ |
| **Papír** | |
| příloha bez nového listu / `min-height` místo výšky (2×) | „každá příloha na novém papíře“ |
| tabulka z Wordu s posuvníkem | „tabulka z Wordu se na papíře neuřízne“ |
| **Pořadí, záhlaví, volby** | |
| přílohy od nejnovější / přílohy dne až za akcemi (2×) | „pořadí jako v přehledu“ |
| list bez akce / bez času akce (2×) | „Word se vytiskne za přehledem“, „na listu je akce, den, čas a pobočka“ |
| „Bez příloh“ se nebere / tiskne se i tak (2×) | „?prilohy=0“, „bez příloh: netiskne se nic“ |
| den jen s přílohou vypadne z měsíce | „den, kde je jen příloha, zůstane i v měsíčním přehledu“ |

## Na co jsem narazil

- **Chrome netiskne PDF z `<iframe>`** — odtud vykreslení pdf.js do
  obrázků (viz výš).
- **pdf.js „odpojí“ předaná data** (předá je workeru). Druhé vykreslení
  téhož souboru pak spadlo; v testu se proto předává kopie. V aplikaci
  se každý soubor vykresluje jednou.
- **Klientská smyčka bez kontroly:** příprava příloh v prohlížeči (jedna
  po druhé, strop stránek přes všechna PDF, odchod ze stránky) žila jen
  v komponentě a žádný test na ni nesahal — rozbití by prošlo. Je teď
  v `lib/rezervace-tisk-priprava.ts` se šesti kontrolami.
- **Kontrola výšky listu by prošla i s `min-height`** (obsahuje
  „height: 262mm“). List by pak přetekl na další papír. Kontrola teď
  chce přesnou výšku a `overflow: hidden`.
- **Tři rozbití napoprvé neprošla:**
  - *Filtr pobočky u příloh ke dnům* shodil dvě kontroly pobočkového
    rozsahu, ale ne „právo jen na Perlu (firma)“: ta brala dotaz **bez**
    filtru pobočky jako „bez Bernardu“ (`?? []`). Teď chce filtr vidět.
  - *Služební klient ve `word.ts`*: test spadl na načtení modulu dřív,
    než se na cokoli zeptal — rozbití nic neměřilo. Nahrazeno dvěma,
    která modul nechají načíst (klíč z prostředí, cizí klient).
  - *Kontrola odchodu na začátku smyčky* nešla shodit — odchod chytí už
    kontrola po předchozí příloze. Byla nadbytečná, je pryč.
- **Vercel build na `1b3829a` spadl** na stažení písma Caveat
  z Google (`next/font`). S touhle změnou nesouvisí, stalo se už
  10. 11. Opakování přes MCP nešlo, protože nástroj nebral tělo
  požadavku. Build na `31f91bd` prošel.
- **Pád aplikace a restart počítače** uprostřed kontroly typů (7. 12.
  večer). Nic se neztratilo, vše bylo commitnuté.

## Co NEŠLO / co zbývá

- **Worker pdf.js pod Turbopackem je za běhu neověřený.** Produkce
  se staví `next build` (Turbopack), já tiskl pod webpackem (dev).
  Ověřené je jen tohle: náhledový build Vercelu na `31f91bd` prošel
  pod Turbopackem bez chyby i bez varování
  (`dpl_2LUEtGyegz1cTu1Loit9fsEv1jui`). Že adresa
  `new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url)`
  (`prilohy.tsx:59`) vede na vydaný soubor, ověřit nešlo:
  - strom souborů buildu z Gitu Vercel nevydá,
  - stránka tisku chce přihlášení a do náhledu napojeného na ostrou
    databázi se nepřihlašuji,
  - lokální Turbopack build potřebuje několik GB paměti a volných jich
    bylo 280 MB,
  - sdílené `.claude/launch.json` tahle relace měnit nesmí.

  **Když worker nenaběhne:** pdf.js odmítne soubor otevřít (nejpozději
  za 90 s) a každé PDF skončí v rámečku „Tyhle přílohy se netisknou“
  s důvodem. Přehled, Word i fotky se vytisknou. Nic se neztratí
  potichu, ale PDF na papír nedojdou.

  **Po sloučení:** jednou vytisknout akci s PDF přílohou. Kdyby
  PDF skončilo v rámečku, náhrada nezávislá na bundleru je
  `globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs')`
  místo `workerSrc`. pdf.js pak běží v hlavním vlákně, pro tisk to stačí.
- **Skutečná tiskárna a telefon:** ověřeno tiskem do PDF v Chromu, ne
  na papíře ani v Safari na iPhonu. Safari má menší strop paměti plátna;
  proto stránky jdou po jedné a plátno se hned uvolní.
- **Word jen text a tabulky** — obrázky, záhlaví, zápatí a písma
  z dokumentu se netisknou (otázka 323 c).
- **Automatický tisk (`?hned=1`) čeká na přílohy** — ověřeno jen
  v Chromu (okno tisku se otevřelo jednou, až po přípravě). Efekt
  v Reactu node test nespustí.

## Po sloučení

1. `npm ci` v `foodtab-nasazeni` (nový balíček `pdfjs-dist` 4.10.38
   a s ním volitelný `@napi-rs/canvas`, ten jen pro testy v Node).
2. Migrace žádná, `db push` není potřeba.
3. Zkusit na Perle: akce s Word a PDF přílohou → Vytisknout → náhled
   tisku má za přehledem listy příloh.

## Snímky

Ve složce `docs/hlaseni/snimky-tisk-priloh/`.

| soubor | co ukazuje |
|---|---|
| `2026-12-08-a-strany.png` | všech 10 stránek tisku a) zmenšeně — přehled, příloha dne, Word (2 listy), smlouva (3), plán sálu otočený, fotka, sken |
| `2026-12-08-a-ceka.png` | obrazovka tisku, než jsou přílohy připravené: „Připravují se přílohy (0 z 6)…“, u akcí „Přílohy: …“ |
| `2026-12-08-d-tmavy-strany.png` | tisk z tmavého režimu — papír zůstane černobílý |
| `2026-12-08-c-bez-priloh.png` | „Bez příloh“: jen přehled, v záhlaví „bez příloh (7 vynechaných)“ |
