# Stav k 30. 11. 2026 — změna rezervace z Choice: úkol pro obsluhu u tabletu

## Nejdřív to podstatné

- **Zadání:** „když něco změním v naší apce u rezervace, ať se to
  propíše do Choice“. **To nejde:** Choice přes své rozhraní dovolí jen
  potvrdit a zrušit, změnit rezervaci ne. Proto jinak:
  > **ROZHODNUTÍ ŠÉFÍKA (30. 11.):** „dát notifikaci obsluze, která je
  > v práci na pobočce, aby udělal změnu na tabletu v Choice“ — a „při
  > rozkliknutí notifikace otevřít apku, kde bude vidět zpráva se
  > změnou, která se má udělat“.
- **Jak to funguje:** v detailu rezervace z Choice je **„Změnit
  v Choice“**. Co se vyplní, Foodtab **nepřepíše u sebe** (čeká na
  Choice), ale pošle jako úkol každému, kdo má nové právo **„Dostávat
  úkoly změnit rezervaci v Choice“** a je na té pobočce **píchnutý**.
  Když nikdo v práci není, dostane úkol první, kdo si píchne příchod.
  Klepnutí na upozornění (zvoneček i telefon) otevře stránku s číslem
  rezervace v Choice, jménem, kdy, kolik a tabulkou **„v Choice teď →
  změnit na“**. Úkol se uzavře **sám**, až Foodtab v Choice uvidí, že
  to sedí, nebo tlačítkem **„Hotovo v Choice“**.
- **Je to na větvi `rezervace-choice-zmeny`, pushnuté jako PR #186
  (https://github.com/skoumalvladislav-tech/foodtab-rizeni/pull/186),
  nic není nasazené.** Migrace `20261202100000_rezervace_zmeny_zdroje.sql`
  je jen napsaná, `db push` neproběhl.
- **CI: Aplikace po opravě testu `svatky` (viz níž), Databáze padá jen
  na `krok64`** — ten padá i na čistém `main`, není to tahle změna.
- **Po nasazení je potřeba jednou zaškrtnout nové právo** u obsluhy
  v Nastavení → Zařazení. Bez toho úkol nedostane nikdo (zapisovatel
  ho uvidí v detailu rezervace jako „Čeká na obsluhu“).

## Co je hotové

| co | commit | čeká na db push |
|---|---|---|
| Databáze: tabulka změn, komu doručit, spoušť po příchodu, samo uzavření po načtení z Choice, nové právo; scénář `krok140` | `53f55aa` | ano |
| Aplikace: formulář a rámeček v detailu, stránka úkolu, odkaz ze zvonečku i z push, service worker, nové právo v `lib/authz.ts` a `krok3`, testy | `2a39bb4` | ne (bez migrace se nic nového neukáže) |
| Dokumentace (`docs/rezervace-choice.md`), otázky 296–297, tohle hlášení | (commit s hlášením) | — |

## Čísla — a z čeho jsou

- **Scénář `krok140`: 93 kontrol, PGlite** (běh `etapa0` + `krok140`,
  dohromady 132). PGlite běží jako superuživatel — **neověří RLS ani
  granty**.
- **Workflow Databáze proti PostgreSQL (běh 46474342151, PR #186):
  `krok140` i `krok3` (katalog oprávnění s novým právem) prošly.**
  Spadl jediný scénář, `krok64` — viz další bod.
- **Celá řada scénářů v PGlite: 4 661 kontrol prošlo, 126 scénářů,
  2 spadly** — `krok64` a `krok101`. **Ani jeden nezpůsobila tahle
  změna**, ověřeno srovnáním:
  - `krok64` („vydání ohlásí jednu zprávu“) padá **stejně na čistém
    `main`** (řada až po `krok64`: 2 410 kontrol na obou, tatáž chyba).
    Sám s `etapa0` prochází. Kontrola má napevno okno 1.–8. 12. 2026
    a dnes je 30. 11. — nejspíš se do něj trefí směny, které dřívější
    scénáře zakládají „ode dneška“. Je to třída „pevné datum
    v posuvném okně“ z CLAUDE.md, **neověřil jsem to ale do konce**.
    **Ve workflow Databáze to opravdu spadlo** (PR #186, 30. 11.), na
    téže kontrole „vydání ohlásí jednu zprávu (Petra — obě její směny
    v jedné)“. `main` přitom 29. 11. prošel — sedí to na závislost na
    datu, ale v PostgreSQL jsem `main` dnes nepouštěl, srovnání je jen
    z PGlite. **Spadne to dnes u každého PR**, dokud se scénář neopraví.
    Neopravoval jsem to, je to rozpis směn, mimo tuhle práci — navrhl
    jsem na to samostatnou relaci.
  - `krok101` padá stejně i bez mé migrace — místní běh nepřečte
    hodnotu v uvozovkách (`invalid input syntax for type uuid`). Proti
    PostgreSQL to rozhodne workflow Databáze.
  - `krok3` (katalog oprávnění s novým právem) v řadě prošel.
- **Aplikační testy (Node, bez databáze):** `upozorneni` 255 (z toho
  27 nových v oddílu „Změna v Choice“), `rezervace-zmena` 55 (nový
  soubor), `rezervace` 391 (z toho 5 nových a 2 nové akce v kontrole
  „přístup dřív než databáze“), `rezervace-pobocky` 142,
  `rezervace-choice` 553, `nabidka` 239, `svatky` 90. Všechny prošly
  místně. `tsc` a `eslint` čisté. **V CI napoprvé „Prošlo 106 ze 107,
  spadlo: svatky“** — opraveno, viz „Na co jsem narazil“.
- **Schválná rozbití: 34 v aplikačních testech, všechna chycena** a
  každé na té kontrole, na kterou mířilo: 16 u upozornění a push
  (jméno hosta v nadpisu, podvržená adresa, push na úvod, service
  worker bez přesměrování, priorita v migraci, jméno v těle
  upozornění…), 11 u výpočtů stránky (skrytý kontakt jako prázdný,
  předvyplnění, které by smazalo telefon, pořadí řádků…), 7 u přístupu
  a vzhledu (bez vstupní kontroly, bez ověření pobočky změny, odvolat
  smí obsluha, dotaz na šířku jinde). U `krok140` jsem rozbíjel při
  psaní — tím se mimo jiné ukázalo, že pravidlo „den už proběhl“ bylo
  na dvou místech a jedno z nich kontrola nemohla chytit; teď je na
  jednom.

## Co čeká na Šéfíka

1. **Rozhodnout otázky 296 a 297** (`docs/hlaseni/otazky.md`):
   - 296 — kdo má nové právo, vidí na stránce úkolu i telefon a e-mail
     hosta, když se mění. Právo jsem nedal jako „citlivé“.
   - 297 — úkol k rezervaci, jejíž den už proběhl, se nikomu nepošle,
     ale ten, který už odešel, zůstane otevřený, dokud ho někdo
     nepotvrdí nebo neodvolá.
2. **Sloučení PR #186** do `main`, pak počkat na workflow Databáze
   a Aplikace na `main`. Databáze bude červená kvůli `krok64`, dokud
   se neopraví (viz Čísla) — to není tahle změna, ale před `db push`
   je dobré mít `krok64` opravený, ať je vidět celý obrázek.
3. **`db push` až po „Ready“ na Vercelu.** Kód bez migrace ukáže
   detail jako dřív (formulář se nenabídne, stránka úkolu řekne „ještě
   není spuštěné“). Obráceně by to nešlo: s migrací a starým kódem by
   upozornění odcházela, ale klepnutí by vedlo jen na obecný seznam.
4. **Zaškrtnout právo** „Dostávat úkoly změnit rezervaci v Choice“
   u zařazení obsluhy (Nastavení → Zařazení), na obou pobočkách.

## Otázky

Dvě nové, 296 a 297, v `docs/hlaseni/otazky.md`. U obou jsem vybral
opatrnější variantu a napsal, co se změní, když to má být jinak.

## Na co jsem narazil a nešlo to

- **Zapsat změnu do Choice nejde vůbec** — rozhraní Choice to nemá.
  Proto celé řešení přes obsluhu. Kdyby Choice jednou změnu přidal,
  stačí na místě „pošli obsluze“ volat Choice; tabulka změn i stránka
  zůstanou.
- **Nové právo jsem zapomněl dát do seznamu v aplikaci**
  (`lib/authz.ts`) a do kontroly katalogu (`krok3`). Projekt výslovně
  říká, že musí být na obou místech. Přišel jsem na to až při úpravě
  aplikace, ne v databázovém scénáři — ten jsem pouštěl jen s
  `etapa0`. Opraveno v `2a39bb4`.
- **Aplikační změny shodily tři existující testy**, které jsem nejdřív
  nepustil: `rezervace` (Hotovo/Odvolat nešly přes vstupní kontrolu
  aplikace — byla tam jen databáze, tedy jedna linie místo dvou; a
  kontrola vzhledu neznala nový dotaz na šířku), `rezervace-pobocky`
  a `rezervace-choice` (podstrčené moduly neznaly nové funkce).
  První jsem opravil v kódu, ne v testu: stránka úkolu i Hotovo/Odvolat
  mají teď vlastní vstupní kontrolu (obsluha rezervace vidět nemusí)
  a právo se ověřuje na pobočce změny, ne podle adresy. V testu
  `rezervace` jsem jen připustil tuhle druhou vstupní funkci.
- **Čtvrtý takový test jsem přehlédl: `svatky`.** Taky vykresluje detail
  rezervace a podstrkuje mu `./akce` s pevným seznamem funkcí — novou
  `uzavritZmenuVeZdroji` neznal a spadl hned při načtení. Místně jsem ho
  předtím nepustil, chytilo to až CI po pushi. Oprava je jen v testu
  (doplněné dvě funkce do podstrčeného modulu), aplikace se neměnila.
  Poučení: po přidání funkce do `akce.ts` hledat všechna místa, kde se
  `./akce` podstrkuje (`grep "ulozitRezervaci = a" scripts/`), ne jen
  testy rezervací.
- **Obrazovku jsem neviděl vykreslenou v prohlížeči.** Bez migrace
  v testovací databázi by stránka úkolu ukázala jen „ještě není
  spuštěné“. Ověřeno je jen to, co ověří testy: texty, odkazy, push,
  výpočty, přístup podle zdrojáku, vykreslení detailu bez změny.
- **`krok64` padá i na `main`** (viz Čísla) — nahlásil jsem, neopravoval.
- **Push po příchodu může přijít až za 15 minut.** Kdo je v práci, když
  se změna pošle, dostane push hned. Kdo si píchne až potom, má úkol
  ve zvonečku hned, ale push odešle až pravidelná úloha. Spoušť
  v databázi push poslat neumí.

## Kde jsem skončil a co zbývá

Krok je celý: databáze, aplikace, testy, dokumentace, PR #186. Workflow
Databáze proti PostgreSQL proběhl — `krok140` a `krok3` prošly, padá jen
cizí `krok64`. Zbývá to, co je výš u Šéfíka (otázky, sloučení,
`db push`, zaškrtnout právo).

## Nenasazoval jsem

Nic. Větev je pushnutá a otevřená jako PR #186 (na pokyn Šéfíka), ale
žádné sloučení do `main`, žádný `db push`, žádný zásah do databáze
`foodtab-test`.
