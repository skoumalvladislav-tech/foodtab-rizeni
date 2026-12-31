# Stav k 2. 12. 2026 — místo konání akce (catering, stánek, jinde)

## Nejdřív to podstatné

- **Zadání (2. 12.):** „přidej možnost do rezervací při přidání akce
  pobočku catering, stánek nebo napsat možnost“.
- **Jak to vypadá:** ve formuláři **akce** (nové i při úpravě) je nové
  pole **Místo konání**: *Na pobočce* (výchozí), *Catering*, *Stánek*,
  *Jiné…*. U cateringu a stánku jde dopsat nepovinné upřesnění („Kde“),
  u *Jiné…* je text povinný (do 120 znaků). Mimo pobočku se výběr
  pobočky jmenuje **„Zajišťuje pobočka“**. Rezervace hostů místo nemají.
- **Akce dál patří pobočce.** Pobočka u akce dál rozhoduje, kdo ji vidí
  a mění, komu chodí upozornění, kam se počítá v Rozpisu a v ranním
  souhrnu. Místo konání je údaj navíc (otázka 318). Hosté cateringu se
  dál počítají k pobočce, která ho zajišťuje (otázka 319). Seznam míst
  je pevný, vlastní za firmu by byla nová tabulka (otázka 320).
- **Kde je místo vidět:** kalendář (týden, měsíc, den se štítkem
  Catering / Stánek / Jinde), detail akce („Místo konání“, „Zajišťuje
  pobočka“), tisk přehledu akcí (sloupec „Stůl / prostor“), věta
  upozornění v aplikaci a ranní souhrn. **Push na telefon místo nenese**
  — upřesnění bývá jméno objednatele, stejné pravidlo jako u názvu akce.
- **Import, příjmové API a Choice místo nečtou ani nemění.** Do Choice
  se nic nezapisuje.
- **Sloučeno a nasazeno 2. 12. 2026.** PR #197 sloučen na „sluč 197“
  (merge `ca35ef8`), migrace `20261206100000_rezervace_misto_konani.sql`
  nasazena na „db push 20261206100000“ a ověřena čtením (viz
  „Nasazení“). Akce na pobočce posílají upozornění přesně stejná jako
  dřív — otisk těl upozornění se nezměnil.

## Co je hotové

| co | kde |
|---|---|
| `rezervace.misto_konani` (`pobocka` / `catering` / `stanek` / `jine`, výchozí `pobocka`) a `misto_konani_text` (do 120 znaků); pět pojmenovaných omezení; zapisuje jen funkce | migrace `20261206100000` |
| `rezervace_ulozit` — nové klíče, česká hláška dřív než omezení, klíč, který nepřišel, se při úpravě nemění, z akce na rezervaci se místo vrátí na pobočku | tamtéž |
| Upozornění na změnu místa i upřesnění („Změna: místo konání.“), tělo a ranní souhrn nesou místo jen mimo pobočku | tamtéž |
| Formulář, kalendář, den, detail | `app/[rozsah]/rezervace/formular.tsx`, `prvky.tsx`, `obsah.tsx`, `data.ts`, `akce.ts` |
| Popisy místa | `lib/rezervace-misto-konani.ts` |
| Tisk a texty upozornění | `lib/rezervace-tisk.ts`, `lib/upozorneni-text.ts` |
| Testy: nový `scripts/rezervace-misto-konani.test.mjs` (59 kontrol, v TESTY), scénář `krok144` (47 kontrol, v `run.sh` i `databaze.yml`); upravené `rezervace-pobocky`, `rezervace-choice`, `upozorneni` | |
| Otázky 318–320, tohle hlášení | `docs/hlaseni/` |

## Čísla — a z čeho jsou

- `npx tsc --noEmit`: 0 chyb.
- Celý seznam `TESTY` z `aplikace.yml`, každý test zvlášť, v `TZ=UTC`
  i `TZ=Europe/Prague`: 111 z 112, spadlý `upozorneni` (počítá migrace,
  které definují ranní souhrn: 3 → 4) opravený a sám prošel. CI na PR:
  5 z 5 zelených.
- PGlite, celý řetěz: 4 904 kontrol (z `NOTICE` výpisu
  `pg_temp.check`), krok 106: 47, krok 107: 94, krok 144: 47. Spadl jen
  `krok101` — v PGlite padá vždy (`\set` s uvozovkami), v CI prochází.
- Schválná rozbití: 32 (16 v SQL, 16 v aplikaci) + 2 na upravené
  kontrole v `upozorneni.test.mjs`. Každé shodilo kontrolu, na kterou
  mířilo; hlavní chování rozbité dvěma způsoby (tabulka v PR #197).

## Na co jsem narazil

- **Oprava ve funkci, kterou jistí i omezení tabulky, nejde shodit „na
  jméno“.** Když funkce přestala vracet rezervaci na pobočku (nebo
  zahazovat text u pobočky), uložení spadlo na omezení tabulky dřív,
  než scénář došel ke kontrole, která to hlídá. Tato dvě uložení teď
  ve scénáři jdou přes `pg_temp.ulozeno` (prázdné id místo výjimky)
  a padá jmenovaná kontrola.
- **`upozorneni.test.mjs` počítá migrace, které přepisují ranní
  souhrn.** Každý další přepis souhrnu to číslo zvedne — a kontrola
  stejných vyloučených stavů pak běží i nad ním.
- **Vercel založil produkční nasazení `ca35ef8` se zpožděním** (asi
  40 minut po sloučení, bez zásahu). Stav READY, za běhu bez chyb.

## Nasazení (2. 12. 2026)

Na Šéfíkovy pokyny „sluč 197“ a „db push 20261206100000“:

- **Sloučení:** merge `ca35ef8`, kontroly PR 5/5 zelené (včetně
  workflow Databáze proti PostgreSQL 16). Vercel produkce pro `ca35ef8`
  READY, za poslední hodinu žádná chyba za běhu.
- **Odkud:** nasazovací worktree `foodtab-nasazeni` posunutý na
  `ca35ef8`. CLI napojené na `spekntcsuroqhehmjssv` / `foodtab-test`.
- **`migration list` před nasazením:** nenasazená jediná migrace
  `20261206100000`, všechny starší v databázi.

**Měření před nasazením** (jen čtení, jen počty, otisky a práva):

- 395 rezervací (3 akce, 392 ostatních),
- otisk těl upozornění přes všechny rezervace (`md5` výstupů
  `app.rezervace_upozorneni_telo`): `4d96fdf93d3933978a883fbf6e61aa42`,
- sloupce místa ještě nebyly, na tabulce 7 spouští,
- `rezervace_ulozit`: security definer, `authenticated` ano, `anon` ne;
  `rezervace_souhrn_dne` pro `authenticated` ne,
- 9 upozornění za poslední hodinu.

**Výpis `db push`:**

```
Initialising login role...
Connecting to remote database...
Do you want to push these migrations to the remote database?
 • 20261206100000_rezervace_misto_konani.sql
 [Y/n] y
Applying migration 20261206100000_rezervace_misto_konani.sql...
{"upToDate":false,"dryRun":false,"migrations":["20261206100000_rezervace_misto_konani.sql"],"seeds":[],"roles":[],"message":"Finished supabase db push."}
```

**Ověření po nasazení** (jen čtení):

| co | výsledek |
|---|---|
| rezervace / akce / ostatní | **395 / 3 / 392** (beze změny) |
| na pobočce bez textu / jinak | **395 / 0** |
| otisk těl upozornění | `4d96fdf93d3933978a883fbf6e61aa42` — **shodný** s měřením před |
| sloupce | `misto_konani` NOT NULL výchozí `'pobocka'`, `misto_konani_text` NOT NULL výchozí `''` |
| omezení | `hodnota`, `text_delka`, `pobocka_bez_textu`, `jine_s_textem`, `jen_akce` — všech pět |
| spouště | stejných 7; `trg_rezervace_upozornit_zmena` hlídá i sloupce místa |
| sloupec `misto_konani` | čtení `authenticated` ano, zápis ne; `anon` nečte |
| `rezervace_ulozit` | nová verze (česká hláška místa), security definer, `search_path=""`; `anon` ne, `authenticated` ano |
| `rezervace_souhrn_dne` | nová verze (nese místo), `authenticated` ne |
| upozornění za hodinu | 9 (migrace nic neposlala) |
| `schema_migrations` | `20261206100000` zapsaná |

Čísla sedí s předpovědí: žádný řádek se nezměnil, všechny akce jsou
„na pobočce“ a jejich upozornění vypadají jako dřív.

## Co NENÍ hotové / čeká

- **Šéfík:** založit nebo upravit akci s *Catering* a *Jiné…* pod svým
  účtem a podívat se na ni v kalendáři, v detailu a v tisku.
- Otázky 318–320 (model, počty hostů cateringu, vlastní seznam míst).

## Otázky

318, 319, 320 — v `docs/hlaseni/otazky.md`.
