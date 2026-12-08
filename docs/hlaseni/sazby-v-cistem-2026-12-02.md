# Stav k 2. 12. 2026 — hodinové sazby v čistém, nebo v hrubém (volba firmy)

## Nejdřív to podstatné

- **Zadání (1. 12., po nasazení osobní karty):** „taxy u zaměstnanců
  jsou v čistém, oprav to“. Na otázku, jak to udělat i pro další firmy,
  padla volba **„Volba ve firmě“**: v Nastavení → Firma „Sazby
  zadáváme v čistém / v hrubém“, Šéfíkova firma v čistém.
- **Jak to vypadá:** v **Nastavení → Firma** je nový oddíl
  **„Hodinové sazby“** se dvěma volbami:
  - **V čistém (na ruku)** — Výdělky ukazují čistou mzdu, osobní karta
    dopočítá hrubou a náklady firmy.
  - **V hrubém** — jako dosud: Výdělky ukazují hrubou, karta dopočítá
    čistou.

  Mění to `settings.manage`, změna se zapíše do auditu. Šéfíkova firma
  se migrací přepne **na „v čistém“**, nové firmy začínají „v hrubém“
  (otázka 311).
- **Samotné částky se nemění ani o haléř.** Výdělek je pořád minuty ×
  sazba, v databázi i ve Výdělcích. Volba mění jen, **jak se částka
  jmenuje** a **co z ní osobní karta dopočítá**. Žádná funkce s penězi
  se nemění, takže přepnutí nic zpětně nepřepočítá.
- **Co se při „v čistém“ přejmenuje:**
  - **Výdělky:** sloupec „Mzdy (čistě)“ a vysvětlivka „Všechny částky
    jsou čistá mzda podle hodinových sazeb, orientačně — na ruku; daně
    a odvody k ní platí firma navíc.“
  - **Moje docházka → Výdělek:** karta Vyděláno „čistá mzda,
    orientačně“ a Zbývá k výplatě „čistá mzda minus zálohy, na ruku“.
  - **Docházka člověka:** „čistá mzda za celý měsíc, jako Výdělky“.
  - **Osobní karta „Měsíc v číslech“:** blok **„Čistá mzda“**
    (Vyděláno „z odpracovaných hodin, na ruku“) a pod ním orientačně
    **Hrubá mzda „dopočítaná z čisté“**, Zálohy, Na výplatu po zálohách
    a **Náklady zaměstnavatele**. V „Počítáno jako“ stojí, že sazby jsou
    v čistém a hrubá je dopočítaná.
  - Nápisy, které o hrubé/čisté nic neříkají (Dnes, Přehled, Zálohy),
    jsou teď neutrální („výdělek“), aby nelhaly v žádném režimu.
- **Hrubá z čisté se hledá po korunách, ne vzorcem.** Čistá z hrubé
  neroste plynule: základ daně se zaokrouhluje na stokoruny a na limitu
  DPP (12 000 Kč) a DPČ (4 500 Kč) naskočí pojištění. Karta proto
  hledá **nejmenší hrubou, ze které zbude aspoň čistá podle sazeb**.
  U DPP to znamená zůstat pod limitem, kde to jde.
- **Opatrné předpoklady jsou stejné jako u hrubých sazeb** (bez
  prohlášení poplatníka, s doplatkem zdravotního). Z čisté z nich vyjde
  **nejvyšší** hrubá a **nejvyšší** náklady. Karta řekne, o kolik by
  firmu člověk stál méně s prohlášením a bez doplatku. U čistých sazeb
  je rozdíl velký (otázka 312).
- **Finance (Náklady na lidi) se nemění.** Berou výdělek podle sazeb
  jako mzdový náklad, u sazeb v čistém je skutečný náklad vyšší. Finance
  se přestavují ve vlastní větvi, sem nepatří (otázka 313). Oddíl
  v Nastavení to říká nahlas.
- **Mzdy do AI nejdou.** Výpočet je čistá funkce na serveru stránky.
- **Sloučeno a nasazeno 2. 12. 2026.** PR #195 sloučen na „sluč 195“
  (merge `b1512ff`, Vercel produkce v pořádku). Migrace
  `20261205100000_sazby_v_cistem.sql` nasazena na „db push 195“
  a ověřena čtením: Šéfíkova firma má **„v čistém“** (viz „Nasazení“).
  Kdyby migrace chyběla, aplikace čte výchozí „v hrubém“ a oddíl
  v Nastavení se neukáže. Chybějící sloupec (Postgres 42703) se
  promíjí, jiná chyba stránku shodí.

## Co je hotové

| co | kde |
|---|---|
| `tenant_settings.sazby_jsou` (`hruba` / `cista`, výchozí `hruba`, omezení), číst smí člen firmy, přímo zapsat nikdo; Šéfíkova firma `cista` | migrace `20261205100000` |
| `public.nastavit_sazby_jsou(p_tenant, p_sazby)` — `settings.manage`, kontrola hodnoty, založí chybějící řádek nastavení, audit „před → po“ | tamtéž |
| Volba a slova | `lib/sazby-mzdy.ts`, `app/[rozsah]/dochazka/nacti-sazby.ts` |
| Hrubá z čisté (`hrubaZCiste`), `orientacniMzda({ …, sazby })` | `lib/mzda-orientacne.ts` |
| Osobní karta | `app/[rozsah]/dochazka/karta.tsx` |
| Stránky: Můj výdělek, Výdělky (i po dnech), Docházka člověka | `dochazka/ucet/*`, `dochazka/vydelky/*`, `dochazka/clovek/*` |
| Nastavení → Firma: oddíl „Hodinové sazby“ a akce `ulozitSazby` | `nastaveni/firma/page.tsx`, `akce.ts` |
| Neutrální nápisy | `dnes/page.tsx`, `prehled/detail.tsx`, `zalohy/page.tsx` |
| Testy: nový `scripts/sazby-mzdy.test.mjs` (v TESTY), rozšířené `mzdova-karta`, `ucet`, `vydelky`, `dochazka-cloveka`; scénář `krok143` (v `run.sh` i `databaze.yml`) | |
| Otázky 311–313, tohle hlášení | `docs/hlaseni/` |

## Příklady: čistá podle sazeb → hrubá → náklady

Opatrně (bez prohlášení, s doplatkem zdravotního), Kč za měsíc 2026.
Všechny jsou kontrolami v `mzdova-karta.test.mjs`.

| případ | **čistá** (podle sazeb) | **hrubá** (dopočítaná) | **náklady firmy** |
|---|---|---|---|
| DPP, pod limitem | 3 000 | 3 529 (srážková 529) | 3 529 |
| DPP, pod limitem | 10 000 | 11 764 | 11 764 |
| DPP, poslední čistá pod limitem | 10 200 | 11 999 | 11 999 |
| DPP, o 100 Kč víc → skok přes limit | 10 300 | 15 344 | **20 531** |
| … totéž s prohlášením | 10 300 | 10 300 | 10 300 |
| HPP | 15 000 | 20 751 | 27 766 |
| HPP | 25 000 | 34 068 | 45 583 |
| HPP, čistá vyjde o 1 Kč víc (zaokrouhlení daně) | 15 011 | 20 763 (čistá 15 012) | 27 782 |

U HPP 15 000 by s prohlášením firma platila o 3 966 Kč méně, bez
doplatku o 406 Kč méně. Karta to v „Počítáno jako“ napíše.

U HPP 15 011 vyjde z nejmenší možné hrubé čistá 15 012. „Na výplatu
po zálohách“ se počítá z čisté podle sazeb (15 011), ne z 15 012,
a rozpis „Z čeho to je“ řekne „o 1 Kč víc než podle sazeb —
zaokrouhlení daně“.

## Čísla — a z čeho jsou

| co | výsledek | z čeho je číslo |
|---|---|---|
| `scripts/sazby-mzdy.test.mjs` (nový) | **43 kontrol OK** | řádky `OK`. Hodnota z databáze a slova, skutečné čtení volby (`nacti-sazby.ts` se skutečným `dotaz.ts`), stránka Nastavení → Firma vykreslená s podstrčenou databází, akce `ulozitSazby`, text migrace |
| `scripts/mzdova-karta.test.mjs` | **107 kontrol OK** | hrubá z čisté nad konkrétními částkami (tabulka výš), vlastnost „nejmenší hrubá, která čistou dá“ přes DPP, DPČ i HPP, s prohlášením i bez, karta v čistém vykreslená do HTML |
| `ucet`, `vydelky`, `dochazka-cloveka` | **179, 143 a 239 kontrol OK** (celé sady) | vykreslené stránky v čistém i v hrubém; stránka čte volbu pro TUHLE firmu, Docházka člověka bez `payroll.read` se na volbu ani neptá |
| PGlite, všechny scénáře | **4 857 kontrol**, krok143: **28** | `NOTICE` z `pg_temp.check`, jako `run.sh`. Spadl jen krok101, a to na známé vadě runneru PGlite (uvozovky v `\set`, v psql projde); s touhle změnou nesouvisí. PGlite běží jako superuživatel, **rozhoduje workflow Databáze proti PostgreSQL 16.** |
| Rozbití aplikace | **40 ze 40** shodilo svou jmenovanou kontrolu | výpočet hrubé z čisté (9), karta (8), volba a její čtení (5), Nastavení a akce (7), stránky (11). U souhrnné vlastnosti „nejmenší hrubá“ dvě rozbití; druhé (půlení jen u DPČ) chytí jen ona. Soubory se vrací z paměti, `git status` na konci shodný s HEAD |
| Rozbití migrace | **23 ze 23** | 22 shodí scénář krok143, 1 (`revoke` bez `anon`) kontrola textu migrace v `sazby-mzdy`; viz „Na co jsem narazil“ |
| `tsc --noEmit` | exit 0 | |
| Celá sada TESTY (jako workflow Aplikace) | **111 ze 111** | každý soubor ze seznamu TESTY v `aplikace.yml` |

## Snímky (headless Chrome, náhled s vymyšlenými daty)

Náhledová stránka s vymyšlenými daty a bez databáze (do repa nejde).
Karta je skutečná komponenta. Oddíl Nastavení → Firma je skutečná
stránka vykreslená s podstrčenou databází (jako v testu) a vložená do
rámu aplikace, aby měla její styly. 10 scén:

- **Karta v čistém, telefon 390 px:** DPP 10 000 Kč na ruku (hrubá
  11 764, srážková daň 1 764, náklady 11 764), HPP 25 000 Kč na ruku
  (hrubá 34 068, náklady 45 583; celé okno, rozbalený rozpis, tmavý
  režim) a OSVČ (nic se nedopočítává, karta řekne proč).
- **Karta v čistém, počítač 1280 px:** HPP 25 000 Kč.
- **Pro srovnání stejná data v hrubém:** čistá 18 350, náklady 33 450.
- **Nastavení → Firma:** „V čistém“ na telefonu a na počítači,
  „V hrubém“ v tmavém režimu.

Na každé scéně se měřilo:

- přesah stránky 0 px,
- žádný řádek mimo kartu,
- název a číslo se nepřekrývají,
- žádné oříznuté číslo,
- v Nastavení zaškrtnutá právě uložená volba a žádný popisek mimo
  rámeček.

Snímky nic nového nenašly.

## Na co jsem narazil

- **Patch skripty a `String.replace`.** Při úpravách souborů skriptem
  udělal JavaScriptový `replace` s textem náhrady z `$'` kus zbytku
  souboru (rozbitý `databaze.yml`) a z `$$` jediné `$` (dvě místa ve
  scénáři krok143). Obojí se chytilo před během: `databaze.yml` vrácen
  z gitu a upraven znovu vkládáním po kusech, krok143 opraven ručně.
  Ostatní upravené soubory jsem prošel, nic dalšího.
- **Test „chybějící hodnota“ zkoušel výchozí hodnotu parametru**, ne
  chybějící pole: `undefined` vzalo výchozí `'cista'` a formulář pak
  hodnotu měl. Teď posílá formulář bez pole a kontroluje i adresu
  s chybou.
- **Test Záloh spadl celý** („Cannot find package '@/lib'“). Stránka
  Mého účtu nově čte volbu sazeb a test Záloh ji načítá s podstrčenými
  moduly. Přibyla náhrada čtení volby (výchozí hrubá), čtení samo hlídá
  `sazby-mzdy.test.mjs`.
- **Dvě rozbití migrace napoprvé nezabrala:**
  - **Druhá funkce stejného jména** shodila scénář, ale o kontrolu
    dřív, než měla. První kontrola katalogu se ptala podle jména,
    a když dostala dva řádky, spadla chybou místo výsledku. Teď se ptá
    na přesnou signaturu a rozbití shodí kontrolu „je jen jedna“.
  - **`revoke` bez `anon`** scénář nepoznal vůbec. Na Supabase dostane
    každá nová funkce `EXECUTE` pro `anon` z výchozích práv projektu,
    ale PGlite ani CI tahle výchozí práva nemají. Proto `anon` funkci
    nemá i bez `revoke`. Hlídá to kontrola textu migrace
    v `sazby-mzdy` a rozbití ji shodí. Funkce sama `anon` stejně
    odmítne (`has_access` bez přihlášení vrátí ne), takže jde o druhou
    linii.
- **Otevřené PR na stejné soubory:** #189 mění jinou část
  `docs/hlaseni/otazky.md` (296, 297); tahle změna jen přidala 311–313
  na konec. #153 přidává krok101 do `run.sh` a `databaze.yml`. Teď, když
  je #195 v `main`, dostane #153 při sloučení drobný konflikt v řádku
  se seznamem scénářů.

## Nasazení (2. 12. 2026)

Na Šéfíkovy pokyny „sluč 195“ a „db push 195“:

- **Sloučení:** merge `b1512ff`, Vercel produkce v pořádku. Kontroly
  PR byly 5/5 zelené. Patří k nim i workflow Databáze, které pouští
  migraci a scénáře proti PostgreSQL 16.
- **Odkud:** nasazovací worktree `foodtab-nasazeni` posunutý na
  `b1512ff`. CLI napojené na `spekntcsuroqhehmjssv` / `foodtab-test`.
- **`migration list` před nasazením:** nenasazená jediná migrace
  `20261205100000`, všechny starší v databázi.

**Měření před nasazením** (jen čtení, jen počty a práva):

- 1 firma, 1 řádek nastavení, 0 firem bez řádku,
- sloupec `sazby_jsou` ani funkce `nastavit_sazby_jsou` ještě nebyly,
- `authenticated` tabulku nastavení čte (výchozí práva Supabase), ale
  měnit ani vkládat nesmí; `anon` ji nečte,
- v auditu 0 záznamů `settings.sazby_jsou`.

**Výpis `db push`:**

```
Initialising login role...
Connecting to remote database...
Do you want to push these migrations to the remote database?
 • 20261205100000_sazby_v_cistem.sql
 [Y/n] y
Applying migration 20261205100000_sazby_v_cistem.sql...
{"upToDate":false,"dryRun":false,"migrations":["20261205100000_sazby_v_cistem.sql"],"seeds":[],"roles":[],"message":"Finished supabase db push."}
```

**Ověření po nasazení** (jen čtení):

| co | výsledek |
|---|---|
| řádky nastavení | 1 |
| v čistém / v hrubém / jinak | **1 / 0 / 0** |
| sloupec | výchozí `'hruba'`, NOT NULL, omezení na dvě hodnoty je |
| sloupec `sazby_jsou` | čtení `authenticated` ano; zápis ani vložení ne; `anon` nečte |
| `nastavit_sazby_jsou` | jediná verze, security definer, `search_path=""`; `anon` ne, `authenticated` ano |
| audit `settings.sazby_jsou` | 0 (migrace nezapisuje, zapisuje až přepnutí v Nastavení) |
| `schema_migrations` | `20261205100000` zapsaná |

Čísla sedí s předpovědí. Jediná firma má „v čistém“ a žádný řádek nemá
jinou hodnotu.

## Co NENÍ hotové / čeká

- **Prohlédnout pod skutečným účtem** (Šéfík):
  - Nastavení → Firma → Hodinové sazby ukazuje zaškrtnuté „V čistém“,
  - Výdělky mají sloupec „Mzdy (čistě)“,
  - osobní karta má blok „Čistá mzda“ a hrubou „dopočítanou z čisté“.

  Za Šéfíka se nepřihlašuju a volbu za něj nepřepínám.
- Odpovědi na 311–313.

## Otázky

- **311** — Výchozí volba pro nové firmy: „v hrubém“.
- **312** — Opatrné předpoklady nafouknou hrubou a náklady (DPP 10 300
  na ruku: náklady 20 531, s prohlášením 10 300).
- **313** — Finance: Náklady na lidi u sazeb v čistém (zatím beze
  změny).
