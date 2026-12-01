# Stav k 1. 12. 2026 — záloha patří k měsíci

Větev `zalohy-mesic` (worktree `foodtab-zalohy-mesic`, z `main` ff4eeb9),
otázky 298–301 v `docs/hlaseni/otazky.md`.

Zadání Šéfíka 1. 12. 2026: „u vyplácení záloh přidej možnost aby se
vydaná záloha vztahovala k určitému měsíci“.

## Nejdřív to podstatné

- **Hotové ve větvi a v PR, nic sloučeno, bez `db push`, nenasazeno.**
- Jedna migrace čeká na `db push`:
  `20261203100000_zalohy_mesic.sql`. **Do té doby aplikace funguje jako
  dnes:** záloha k měsíci výplaty se zapíše normálně; záloha k jinému
  měsíci se odmítne větou „Zálohu k jinému měsíci, než ve kterém ji
  vyplácíte, půjde zapsat až po nasazení databáze. Zatím ji zapište
  k měsíci výplaty.“ (nic se tiše nezapíše jinam) a tlačítko „Změnit
  měsíc“ se nekreslí. Obrazovky bez migrace nespadnou.
- **Stará data se nezmění ani o korunu.** Každá dnešní záloha dostane
  měsíc svého dne výplaty — přesně ten, do kterého se dosud počítala.
  Migrace to sama přepočítá nad všemi zálohami a když by jediná
  vyšla jinak, celá se odmítne (nic se nezapíše).
- **Práva beze změny.** Měsíc u zálohy mění jen ten, kdo smí zálohy
  vyplácet a stornovat (`advances.manage` na pobočce, kde se záloha
  vydala), kontroluje to databáze a každá změna jde do auditu se starým
  i novým měsícem.
- Čtyři provozní volby jsem vybral nejopatrněji a zapsal jako otázky
  298–301 (rozepsané níž).

## Co je hotové

| Co | Čeká na `db push` |
|---|---|
| Formulář výplaty: pole „Patří k měsíci“ — předchozí měsíc, měsíc výplaty (výchozí, není potřeba nic vybírat), následující | ano |
| Výdělky, Náklady na lidi, Můj výdělek a Moje zálohy počítají zálohu v měsíci, ke kterému patří (záloha za listopad vyplacená 2. 12. sníží „zbývá k výplatě“ za listopad) | ano |
| Po dnech: záloha stojí v tabulce svého měsíce na dni výplaty s poznámkou „vyplaceno v jiném měsíci“; součet dnů = součet po lidech | ano |
| Stránka Zálohy: sloupec „Za měsíc“, součet „za prosinec“ jen ze záloh, které k prosinci patří (stejné číslo jako ve Výdělcích), vyplacené teď za jiný měsíc zvlášť | ano |
| Tlačítko „Změnit měsíc“ u zálohy (jen s právem, jen do konce měsíce po výplatě — otázka 299) | ano |
| Moje zálohy jdou o měsíc dopředu; upozornění a karta k potvrzení řeknou „Počítá se za listopad 2026.“ | ano |
| Před `db push`: měsíc výplaty se zapíše, jiný měsíc se odmítne větou, „Změnit měsíc“ se nekreslí | ne |

## Čísla — a z čeho jsou

- **Testy aplikace:** všech 108 souborů ze seznamu CI
  (`.github/workflows/aplikace.yml`) prošlo, včetně nového
  `scripts/zalohy-mesic.test.mjs` (95 kontrol). Další, na které práce
  sahá: zalohy 138, vydelky 138, ucet 161, upozorneni 255, nabidka 239
  (řádky „OK“ ve výstupu).
- **Kontrola typů** (`tsc --noEmit`) čistá.
- **Databáze, PGlite:** celý řetěz scénářů 4 796 kontrol, z toho nový
  `krok141` 65 a upravené `krok57` a `krok101` (jen nový podpis funkce
  výplaty). Spadl jediný scénář, `krok101`, na známé vadě spouštěče
  PGlite (proměnná `\set` v uvozovkách — padá stejně na `main`). Pustil
  jsem ho zvlášť s proměnnými bez uvozovek a prošel.
  **PGlite neověří RLS ani sloupcové granty — rozhoduje workflow
  Databáze proti PostgreSQL 16, který poběží v PR.** Všechno, co se
  v `krok141` měří, je uvnitř funkcí databáze a granty se čtou
  katalogem, takže to měří i PGlite.
- **Převod starých dat (zvláštní zkouška, mimo CI):** databáze se
  všemi migracemi PŘED touhle, 331 záloh přes sedm měsíců — na hranách
  měsíce, přes Silvestra, stornované, potvrzené, vydané na cizí
  pobočce — a časové pásmo daleko od Prahy. Snímek Výdělků, Po dnech,
  Záloh, Můj výdělek a nepotvrzených záloh před migrací a po ní:
  191 snímků, 1 657 řádků, **0 rozdílů**. A dvě schválná rozbití
  převodu: posun o den → migrace se sama odmítla („Převod záloh
  nesedí“); totéž s vypnutou pojistkou → porovnání našlo 139 rozdílů.
  Pojistka i porovnání tedy umějí spadnout.
- **Schválná rozbití databáze: 43**, každé v čisté databázi a každé
  shodilo jmenovanou kontrolu (migrace se vracela z paměti a po
  každém běhu se porovnala s gitem). Mezi nimi: měsíc bez omezení
  (dva způsoby — na tabulce i ve funkci), součty podle dne výplaty
  místo měsíce (Výdělky, Po dnech, Můj účet, dlaždice), změna měsíce
  bez práva, z cizí firmy, u stornované, po termínu, bez auditu,
  granty pro anonyma, funkce bez „definer“.
- **Schválná rozbití aplikace: 41 + 4 smluvní** (názvy parametrů
  a sloupců mezi aplikací a migrací), každé shodilo jmenovanou
  kontrolu.

## Co čeká na Šéfíka

1. Prohlédnout PR, odpovědět na otázky 298–301 (nebo nechat, jak jsou).
2. „sluč N“ a potom „db push N“ pro `20261203100000_zalohy_mesic.sql`.
3. Po `db push`: na jedné pobočce vyplatit zkušební zálohu „za minulý
   měsíc“ a podívat se do Výdělků — ověřím to v produkci.

## Otázky

298–301 v `docs/hlaseni/otazky.md`:

- **298** K jakým měsícům: předchozí, měsíc výplaty, následující.
- **299** Do kdy jde měsíc změnit: do konce měsíce po výplatě.
- **300** Kde se záloha za jiný měsíc ukáže (Výdělky, Po dnech, seznam
  Záloh, Moje zálohy, ranní přehled zůstává podle dne výplaty).
- **301** Zaměstnanec o změně měsíce upozornění nedostane;
  pozastavení záloh změnu nebrzdí.

## Na co jsem narazil a nešlo to

- **Dvě kontroly se nejdřív nedaly shodit.** „Celkem nemá poznámku
  ‚vyplaceno v jiném měsíci‘“ hlídala jen patičku tabulky na počítači,
  ale řádek Celkem se na telefonu kreslí jako karta — rozbití v kartě
  prošlo. Kontrola teď hlídá obojí a navíc, že se karta vůbec
  vykreslila. A u kontroly katalogu „funkce je definer“ spadla dřív
  jiná kontrola (chování), takže ta jmenovaná se nedočkala — katalogové
  kontroly jsou teď ve scénáři první.
- **Jedno chování nehlídala žádná kontrola:** Moje zálohy o měsíc
  dopředu mají popis „příští měsíc — zálohy, které k němu už patří“.
  Doplněná kontrola a rozbití ji shodí.
- **Prázdná databáze v CI převod starých dat nezkouší** (nemá žádné
  zálohy). Proto zvláštní zkouška převodu výš; v PR není, je to
  jednorázový důkaz pro `db push`.
- **Sloučení s Finance Fáze 0** jsem zkusil jen naprázdno
  (`git merge-tree`), nic neslučoval. Konflikty jsou jen v seznamech,
  kam obě větve připisují: seznam testů v `aplikace.yml`, kroky
  v `databaze.yml`, pořadí scénářů v `run.sh` a konec `otazky.md`. Kdo
  slučuje druhý, nechá oba zápisy. Totéž platí pro souběžnou větev
  spodní lišty (otázky 302–303 na konci `otazky.md`).
- **Obrazovky jsem v prohlížeči neviděl s ostrými daty.** Komponenty
  jsou vykreslené v testech a kontroly čtou hotové HTML.

## Kde jsem skončil a co zbývá

Hotové celé. Zbývá jen to, co patří Šéfíkovi (výš).

## Nenasazoval jsem

Nic nesloučeno do `main`, žádný `db push`, žádné nasazení, žádný zápis
do ostré databáze. Mzdy, docházka ani zálohy nikam do AI nešly.
