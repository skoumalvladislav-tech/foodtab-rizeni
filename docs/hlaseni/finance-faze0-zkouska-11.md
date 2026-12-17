# Finance Fáze 0 — zkouška 11: migrace nanečisto na kopii ostrých dat

> **Nic z tohohle zatím neběželo.** Je to postup pro majitele. Připravil
> krok 9 (26. 11. 2026, větev `finance-faze0-k9`). Ostrá databáze se
> nemění: sahá na ni jen čtecí výpis dat (`supabase db dump`), který pustí
> majitel sám. Žádné `db push` proti napojenému projektu.

Zadání, oddíl 5, zkouška 11: *Migrace proběhne nanečisto na kopii ostrých
dat bez ztráty faktur.*

Postup má tři části:

1. kopie ostrých dat (lokálně, nebo Supabase branch);
2. migrace Fáze 0 na kopii, s čtecími dotazy **PŘED** a **PO**;
3. porovnání: co musí vyjít stejně a co se smí změnit.

---

## 1. Kopie ostrých dat

### Možnost A (doporučená): výpis do lokální kopie

Potřeba: přihlášené Supabase CLI na PROVOZ_PC a Docker Desktop. V terminálu
s Avastem napřed `set NODE_USE_SYSTEM_CA=1` (jinak TransportError).

```bat
rem 1) Výpis z ostré databáze — JEN ČTE. Soubory obsahují ostrá data
rem    (faktury, platby): neukládat do repozitáře, po zkoušce smazat.
cd /d C:\Users\vladi\foodtab
supabase db dump --linked --role-only -f C:\kopie\roles.sql
supabase db dump --linked -f C:\kopie\schema.sql
supabase db dump --linked --data-only --use-copy -f C:\kopie\data.sql

rem 2) Prázdná lokální instance MIMO repozitář — `supabase start`
rem    v repozitáři by do ní pustil migrace ze supabase/migrations.
mkdir C:\kopie\projekt
cd /d C:\kopie\projekt
supabase init
supabase start

rem 3) Obnova (port 54322, heslo postgres; spouště při načítání dat vypnuté).
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" --single-transaction -v ON_ERROR_STOP=1 ^
  -f C:\kopie\roles.sql -f C:\kopie\schema.sql ^
  -c "set session_replication_role = replica" -f C:\kopie\data.sql
```

Je to postup Supabase pro obnovu z výpisu CLI. Kdyby obnova spadla na
roli nebo rozšíření, které lokální instance už má, zapsat hlášku do
hlášení — neobcházet to úpravou výpisu.

### Možnost B: Supabase branch

Branch v Supabase se zakládá z MIGRACÍ, ne z dat — sám o sobě kopie
ostrých dat není. Postup by byl: založit branch na stavu `main`, nahrát do
něj `data.sql` z možnosti A (připojovací řetězec branche, ne ostrého
projektu) a teprve pak na branch poslat migrace Fáze 0 přes
`supabase db push --db-url "<řetězec branche>"`. Branch se platí podle
doby běhu a do Dashboardu dnes přístup není (tikety SU-493559/498659),
proto doporučuju A.

**Nikdy** `supabase db push --linked` ani `supabase migration up --linked`
— to je ostrý projekt.

---

## 2. Pořadí migrací Fáze 0

> **Bez kopie:** čtecí předpověď `db push` nad ostrou databází je
> v [`finance-faze0-predpoved-db-push.sql`](finance-faze0-predpoved-db-push.sql)
> (45 dotazů, jen `select`; 17. 12. 2026 všech 45 podmínek splněno). Zodpoví,
> jestli migrace na dnešních datech projdou a co změní; otisk PŘED = PO ani
> rychlost úklidu nenahrazuje.

Ostrá databáze má (k 8. 12. 2026) všechny migrace z `main` až po
`20261208100000_lide_archiv.sql`. Otevřená PR #202 čeká
s `20261209100000_zaloha_z_karty.sql`. Migrace Fáze 0 se proto 8. 12. při
sloučení s `main` **přerazítkovaly** na 10. 12. Na kopii se pustí po všech
dnešních migracích, v tomhle pořadí:

| # | Migrace | Krok | Mění data? |
|---|---|---|---|
| 1 | `20261210100000_banka_neutralni_vrstva.sql` | 1 — neutrální vrstva banky | ano: `transakce.zdroj`, `bankovni_zustatky.zdroj` a `import_davky.typ` z `fio_api`/`bankovni_agregator` na `banka_api`; `transakce.otisk` u importovaných pohybů |
| 2 | `20261210110000_parovani_pravidla.sql` | 2 — pravidla párování | ne (nové sloupce prázdné, nová tabulka `faktury_rucni_uhrady`) |
| 3 | `20261210120000_pobocky_ucty.sql` | 3 — pobočky a účty | ne |
| 4 | `20261210130000_pravo_schvalovat_platby.sql` | 4 — právo schvalovat platby, připojení banky | ne: nové právo v katalogu (nikomu se samo nepřidělí), nové tabulky limitů a záznamů schválení |
| 5 | `20261210140000_nakladove_kategorie.sql` | 5 — nákladové kategorie | ne: nové tabulky, nové sloupce faktur prázdné |
| 6 | `20261210150000_registr_dodavatelu.sql` | 6 — registr dodavatelů | ne, ale unikátní IČO dodavatelů v Kontaktech může na ostrých datech spadnout — čtecí dotaz z DO-bloku migrace pustit předem (otázka 200) |
| 7 | `20261210160000_duplicity_rozhodnuti.sql` | 7 — duplicity faktur | ne: nové sloupce prázdné, staré řádky s předponou se nepřepisují (otázka 222) |
| 8 | `20261210170000_precteni_znovu.sql` | 8 — přečtení faktur AI | ne: nové tabulky |
| 9 | `20261210180000_uklid_faktur_suchy_beh.sql` | 9 — suchý běh a hromadné označení | ne (jen funkce) |

Když do `main` mezitím přibude migrace s razítkem 10. 12. nebo pozdějším,
Fáze 0 se před sloučením přerazítkuje znovu za ni (pořadí mezi sebou drží).

Pořadí s nesloučenými migracemi Docházky (stav 14. 12.; Supabase CLI páruje
migrace jen podle čísla, ne podle jména):

- PR #202 nese `20261209100000_zaloha_z_karty.sql`, rozpracovaná větev
  „záloha z odpracovaných dnů" `20261211100000_zaloha_odpis.sql`. Ani jedna
  razítko Fáze 0 nesdílí.
- **Nasazovat v pořadí razítek:** #202 → Fáze 0 → záloha z odpracovaných
  dnů. Co se nasadí mimo pořadí, `db push` odmítne („inserted before the
  last migration"). Pak se musí přerazítkovat to, co přichází pozdě. Když
  #202 přijde do `main` až po Fázi 0, přerazítkuje se #202. Když záloha
  z odpracovaných dnů přijde před Fází 0, přerazítkuje se Fáze 0 za ni.
- Nová migrace kdekoli jinde nesmí dostat razítko `20261210100000` až
  `20261210180000`. Shoda čísla by v `db push` tiše přeskočila jeden
  z kroků Fáze 0 (vypadal by jako nasazený).
Každý soubor zvlášť, v jedné transakci (`-1`), a na první chybě konec —
kopie pak zůstane ve stavu před tím souborem:

```bat
set KOPIE=postgresql://postgres:postgres@127.0.0.1:54322/postgres
cd /d C:\Users\vladi\foodtab
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261210100000_banka_neutralni_vrstva.sql || goto :konec
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261210110000_parovani_pravidla.sql || goto :konec
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261210120000_pobocky_ucty.sql || goto :konec
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261210130000_pravo_schvalovat_platby.sql || goto :konec
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261210140000_nakladove_kategorie.sql || goto :konec
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261210150000_registr_dodavatelu.sql || goto :konec
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261210160000_duplicity_rozhodnuti.sql || goto :konec
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261210170000_precteni_znovu.sql || goto :konec
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261210180000_uklid_faktur_suchy_beh.sql || goto :konec
:konec
```

(Jako dávkový soubor `.bat`; v okně příkazového řádku místo `goto`
kontrolovat výstup po každém řádku.)

---

## 3. Dotazy PŘED a PO

Všechny jen čtou a jsou v souboru
[`docs/hlaseni/finance-faze0-zkouska-11.sql`](finance-faze0-zkouska-11.sql)
(dotazy 3.1–3.7). Pustit **na kopii** před migracemi (PŘED) a po nich
(PO), výstup uložit do dvou souborů a porovnat. PŘED i PO pustit
**týmž příkazem** níž (ne jednou z psql a podruhé z jiného programu):

```bat
cd /d C:\Users\vladi\foodtab
psql "%KOPIE%" -X -A -F "|" -v ON_ERROR_STOP=1 -f docs\hlaseni\finance-faze0-zkouska-11.sql -o C:\kopie\pred.txt
rem … migrace (oddíl 2) …
psql "%KOPIE%" -X -A -F "|" -v ON_ERROR_STOP=1 -f docs\hlaseni\finance-faze0-zkouska-11.sql -o C:\kopie\po.txt
fc /n C:\kopie\pred.txt C:\kopie\po.txt
```

**Časové pásmo.** Otisky obsahují i časy (`prijato_kdy`, `zmeneno_kdy`,
`created_at`…) a ty se vypisují v pásmu sezení — PŘED z okna nastaveného
na Prahu a PO z okna v UTC by daly jiný otisk, i když se nic nezměnilo.
Soubor si proto prvním příkazem nastaví pásmo sám (`set timezone to
'UTC'`; platí jen pro to jedno sezení a nic nezapisuje). Řádek `SET`,
který k tomu psql vypíše, je v obou výstupech stejný.

Co dotazy dělají:

* **3.1, 3.3, 3.5** — počty a součty faktur (po firmě, stavu a měně),
  párování (po stavu a způsobu) a pohybů (po zdroji, směru a měně).
* **3.2, 3.4, 3.6, 3.7** — otisk (md5) VŠECH řádků faktur, párování,
  pohybů a kontaktů. Počítá se jen ze sloupců, které tabulka měla
  v `88935dc` (migrace z `main` od té doby až po 20261208100000 na tyhle
  čtyři tabulky nesahají, ověřeno 8. 12.) — **jménem**: faktury 28 sloupců,
  párování 12, pohyby 18, kontakty 15. Každý řádek jako JSON
  `{sloupec: hodnota}`, takže i prázdná hodnota má své místo: kdyby
  migrace přesunula hodnotu mezi dvěma sloupci, které smějí být prázdné
  (např. `duzp` → `splatnost`), otisk se změní. Sloupec, který Fáze 0
  **přidá**, se do otisku nepočítá — jinak by se PO lišil vždycky.
  Pohyby mají zdroj sjednocený (`fio_api` / `bankovni_agregator` →
  `banka_api`): to je jediná změna starého sloupce, kterou Fáze 0 smí
  udělat (migrace kroku 1).
* U každého otisku navíc `chybi_sloupcu` (kolik sloupců z `88935dc`
  v tabulce není) a `navic` (sloupce mimo ten seznam).

Že otisk faktur opravdu pozná změnu starého sloupce i posun prázdné
hodnoty a nový sloupec ho nezmění, ověřuje scénář
`supabase/tests/krok119_scenar.sql` (oddíl 8) nad kopií dotazu 3.2.

Jen **PO** (tabulky a sloupce, které vznikají ve Fázi 0 — kroky 1 a 2;
co přidají kroky 4–8, se doplní po jejich sloučení podle sloupce
`navic` z dotazů výš):

```sql
-- 3.8 Nové tabulky prázdné, nové sloupce bez hodnot — všude 0
select (select count(*) from public.transakce_potvrzeni_banky) as potvrzeni_banky,
       (select count(*) from public.faktury_rucni_uhrady) as rucnich_uhrad,
       (select count(*) from public.transakce where protiucet <> '') as s_protiuctem,
       (select count(*) from public.faktury where stav_pred_uhradou is not null) as s_predchozim_stavem,
       (select count(*) from public.platby_faktury where duvod is not null) as parovani_s_duvodem,
       (select count(*) from public.transakce
         where otisk is not null
           and not (import_davka_id is not null and zdroj in ('banka_api', 'csv_banka', 'csv_pokladna'))) as otisk_mimo_import;
```

Jen **PŘED** (kontrola oprav 14. 12., otázka 283), čtecí dotaz na stavy
faktur, které appka nezná. Přehledy (Náklady podle kategorie, Otevřeno
k úhradě) počítají každý stav, který nevyřazují jménem, jako schválený.
Fáze 0 zakazuje takový stav nově zapsat, staré řádky ale nemění:

```sql
-- 3.9 Nestandardní stavy (i uvnitř staré předpony „Duplicitní…") — čeká se prázdný výsledek
select stav, archivovano, count(*) as faktur
  from public.faktury
 where coalesce(stav, '') not in ('Ke schválení', 'Odmítnuto', 'Ke kontrole úhrady', 'Neuhrazeno',
                                  'Částečně uhrazeno', 'Uhrazeno')
   and coalesce(stav, '') not like 'Upomínka%'
   and coalesce(stav, '') not like 'Nutná ruční kontrola%'
   and coalesce(stav, '') not similar to 'Duplicitn(í|i) - zkontrolovat \((Ke schválení|Odmítnuto|Ke kontrole úhrady|Neuhrazeno|Částečně uhrazeno|Uhrazeno|Upomínka%|Nutná ruční kontrola%)\)'
 group by stav, archivovano
 order by faktur desc;
```

Když něco vrátí, je to otázka pro majitele: takové faktury se dnes
počítají jako schválený náklad a obnova z archivu je hlídá jen u
vyjmenovaných schválených stavů. Předpona bez diakritiky „Duplicitni…"
(stará databáze Faktur, 215 řádků 16. 12.) je standardní — kód ji bere
jako „Duplicitní…" (otázka 285), proto ji dotaz nevrací.

Po migracích jde na kopii pustit i suchý běh kroku 9
(`docs/hlaseni/finance-sucha-uhrada.sql`, BLOK 1 a BLOK 2 — s vybranou
firmou, viz hlavička souboru) a zkoušku 10 zopakovat nad skutečnými daty:
otisky 3.2, 3.4 a 3.6 před suchým během a po něm musí dát totéž. I tady
otisky brát z celého souboru `finance-faze0-zkouska-11.sql` puštěného
příkazem výš (ne jednotlivé dotazy zkopírované do jiného programu —
přišly by o nastavení pásma).

---

## 4. Co musí vyjít stejně

| Dotaz | PŘED = PO? | Smí se lišit |
|---|---|---|
| 3.1 faktury po stavu a měně | **stejně**, řádek po řádku | nic |
| 3.2 otisk faktur | **stejně** (počet i md5), `chybi_sloupcu` = 0 | jen `navic`: PO tam jsou sloupce, které Fáze 0 přidala — krok 2: `stav_pred_uhradou`; krok 5: `kategorie`, `kategorie_navrh`; krok 6: `dodavatel_id`, `dodavatel_slouceni`; krok 7: `duplicita_rozhodnuti`, `duplicita_original`, `duplicita_shoda`, `duplicita_vysvetleni`, `duplicita_rozhodl`, `duplicita_rozhodnuto_kdy` (doplněno po sloučení 8. 12.; kroky 4, 8 a 9 do `faktury` sloupce nepřidávají). Jiný rozdíl = ztráta nebo změna faktury, zkouška NEPROŠLA |
| 3.3 párování po stavu a způsobu | **stejně** | nic |
| 3.4 otisk párování | **stejně**, `chybi_sloupcu` = 0 | jen `navic` (krok 2: `duvod`) |
| 3.5 pohyby po zdroji | **stejně** (zdroj už sjednocený v dotazu) | nic |
| 3.6 otisk pohybů | **stejně**, `chybi_sloupcu` = 0 | jen `navic` (krok 1: `otisk`, `protiucet`) |
| 3.7 kontakty a účty | **stejně**, `chybi_sloupcu` = 0 | nic: kroky 4–9 do `kontakty` ani `platebni_ucty` sloupce nepřidávají (ověřeno po sloučení 8. 12.). Krok 6 přidává jen jedinečný index `kontakty_dodavatel_ico` a omezení `kontakty_firma_id`; když index na kopii spadne na duplicitním IČO, je to otázka 200, ne rozdíl dat |
| 3.8 (jen PO) | všechno **0** | — |

**PŘED** musí být u všech otisků `chybi_sloupcu` = 0 a `navic` prázdné.
Kdyby nebylo, seznam sloupců v dotazu nesedí na ostrou databázi —
zkoušku zastavit, seznam opravit a pustit znovu od PŘED. **PO** se smí
lišit jen `navic`; sloupec, který existoval před Fází 0, se změnit nesmí
(ani hodnotou, ani zmizet).

Kdyby migrace na kopii spadla, zapsat soubor a hlášku do hlášení
a NEnasazovat. Kdyby se lišil některý otisk, najít konkrétní řádky
(stejný dotaz bez `md5(...)`, porovnat) — rozdíl je důvod nenasazovat.

---

## 5. Rychlost úklidu na kopii (před nasazením kroku 9)

Hromadné označení je celé nebo nic a na Supabase má přihlášený limit
dotazu 8 s. Strop jednoho volání (200 faktur, otázka 262) zatím stojí jen
na měření v PGlite nad vymyšlenými daty (hlášení kroku 9). Na kopii se
změří se skutečnými daty — **pod rolí přihlášeného majitele**, ne jako
`postgres` (ten obchází RLS a měří jinak):

```sql
-- Na KOPII, po migracích. <uuid majitele> = auth.users.id majitele firmy.
-- Limit 8 s se přihlášenému nastavuje při přihlášení; `set role` ho
-- nepřevezme, proto ho tu nastavit ručně.
begin;
set local role authenticated;
set local statement_timeout = '8s';
select set_config('request.jwt.claims', '{"sub":"<uuid majitele>","role":"authenticated"}', true);
\timing on
select skupina, count(*) from public.uklid_faktur_suchy_beh('<uuid firmy>') group by 1;
rollback;

-- Hromadné označení prvních (nejvýš) 200 jistých — JEN NA KOPII a v transakci,
-- která se na konci vrátí (rollback): nic nezůstane zapsané. Bez jistých
-- faktur spadne hláškou „Seznam faktur je prázdný" — pak není co měřit.
begin;
set local role authenticated;
set local statement_timeout = '8s';
select set_config('request.jwt.claims', '{"sub":"<uuid majitele>","role":"authenticated"}', true);
\timing on
with d as (select array(select b.faktura from public.uklid_faktur_suchy_beh('<uuid firmy>') b
                         where b.skupina = 'jiste' order by b.faktura limit 200) as id)
select public.uklid_faktur_oznacit_uhrazene('<uuid firmy>', d.id, cardinality(d.id)) from d;
rollback;
```

Banka v ostré databázi zatím nemá žádný pohyb, takže výsledek dnes bude
jen „nezaplaceno" a rychlost bude nízká. Měřit znovu, až banka načte
historii (KB přes ADAA). Když suchý běh nebo označení dávky trvá přes
4 s, snížit strop (číslo v `app.uklid_faktur_oznacit_uhrazene`
a `NEJVIC_NAJEDNOU` v `lib/finance-uklid-faktur.ts` — test hlídá, že se
shodují) a zapsat to do hlášení.

Po zkoušce: zastavit a smazat kopii (`supabase stop --no-backup`
v `C:\kopie\projekt`) a smazat `C:\kopie\*.sql` a `C:\kopie\*.txt` —
jsou v nich ostrá data.
