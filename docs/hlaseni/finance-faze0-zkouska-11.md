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

Ostrá databáze je na `88935dc`; poslední nasazená migrace je
`20261108100000_rezervace_choice_vypadek.sql`. Na kopii se pustí
v pořadí razítek **všechny novější**:

| # | Migrace | Krok | Mění data? |
|---|---|---|---|
| 1 | `20261119100000_banka_neutralni_vrstva.sql` | 1 — neutrální vrstva banky | ano: `transakce.zdroj`, `bankovni_zustatky.zdroj` a `import_davky.typ` z `fio_api`/`bankovni_agregator` na `banka_api`; `transakce.otisk` u importovaných pohybů |
| 2 | `20261120100000_parovani_pravidla.sql` | 2 — pravidla párování | ne (nové sloupce prázdné, nová tabulka `faktury_rucni_uhrady`) |
| 3 | `20261121100000_pobocky_ucty.sql` | 3 — pobočky a účty | ne |
| 4 | `20261122…` | 4 — právo schvalovat (větev `finance-faze0-k4`, 26. 11. zatím bez migrace v gitu) | podle kroku 4 |
| 5 | `20261123100000_nakladove_kategorie.sql` a další `20261123…–20261126…` | 5–8 (větev `finance-faze0-k5678`) | podle kroků 5–8 |
| 6 | `20261127100000_uklid_faktur_suchy_beh.sql` | 9 — suchý běh a hromadné označení | ne (jen funkce) |

Přesné pořadí řádků 4 a 5 rozhodnou razítka po sloučení do
`finance-faze0`. Každý soubor zvlášť, v jedné transakci (`-1`), a na
první chybě konec — kopie pak zůstane ve stavu před tím souborem:

```bat
set KOPIE=postgresql://postgres:postgres@127.0.0.1:54322/postgres
cd /d C:\Users\vladi\foodtab
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261119100000_banka_neutralni_vrstva.sql || goto :konec
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261120100000_parovani_pravidla.sql || goto :konec
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261121100000_pobocky_ucty.sql || goto :konec
rem … migrace kroků 4–8 v pořadí razítek …
psql "%KOPIE%" -v ON_ERROR_STOP=1 -1 -f supabase\migrations\20261127100000_uklid_faktur_suchy_beh.sql || goto :konec
:konec
```

(Jako dávkový soubor `.bat`; v okně příkazového řádku místo `goto`
kontrolovat výstup po každém řádku.)

---

## 3. Dotazy PŘED a PO

Všechny jen čtou. Pustit **na kopii** před migracemi (PŘED) a po nich
(PO), výstup uložit do dvou souborů a porovnat (`fc /n pred.txt po.txt`):

```bat
psql "%KOPIE%" -X -A -F "|" -f C:\kopie\dotazy.sql -o C:\kopie\pred.txt
rem … migrace …
psql "%KOPIE%" -X -A -F "|" -f C:\kopie\dotazy.sql -o C:\kopie\po.txt
fc /n C:\kopie\pred.txt C:\kopie\po.txt
```

Dotazy (`C:\kopie\dotazy.sql`) používají jen sloupce, které jsou v obou
stavech schématu.

```sql
-- 3.1 Faktury po firmě, stavu a měně (počet, součet, archiv, duplicity)
select f.tenant_id, f.stav, f.mena, count(*) as pocet, sum(f.castka_haleru) as castka_haleru,
       count(*) filter (where f.archivovano) as archivovano,
       count(*) filter (where f.duplicita) as duplicita,
       count(*) filter (where f.splatnost is null) as bez_splatnosti,
       count(*) filter (where f.castka_haleru = 0) as castka_0
  from public.faktury f
 group by f.tenant_id, f.stav, f.mena
 order by f.tenant_id, f.stav, f.mena;

-- 3.2 Otisk všech faktur (sloupce, které existují před i po Fázi 0)
select count(*) as faktur,
       md5(string_agg(concat_ws('|', f.id, f.tenant_id, f.dodavatel, f.dodavatel_ico, f.cislo_faktury,
                                f.variabilni_symbol, f.castka_haleru, f.mena, f.datum_vystaveni, f.duzp,
                                f.splatnost, f.ucet_dodavatele, f.stav, f.ke_kontrole, f.duplicita,
                                f.archivovano, f.prevedeno_kdy, f.vytvoreno_kdy, f.zmeneno_kdy,
                                f.priloha_cesta, f.odkaz_pdf),
                      E'\n' order by f.id)) as otisk
  from public.faktury f;

-- 3.3 Párování po firmě, stavu a způsobu
select p.tenant_id, p.stav, p.zpusob, count(*) as pocet, sum(p.castka_haleru) as castka_haleru,
       count(*) filter (where p.faktura is null) as bez_faktury_uuid
  from public.platby_faktury p
 group by p.tenant_id, p.stav, p.zpusob
 order by p.tenant_id, p.stav, p.zpusob;

-- 3.4 Otisk párování
select count(*) as parovani,
       md5(string_agg(concat_ws('|', p.id, p.tenant_id, p.transakce_id, p.faktura_id, p.faktura,
                                p.castka_haleru, p.jistota, p.stav, p.potvrdil, p.potvrzeno_kdy,
                                p.zpusob, p.created_at),
                      E'\n' order by p.id)) as otisk
  from public.platby_faktury p;

-- 3.5 Pohyby po firmě, zdroji, směru a měně. Zdroj sjednocený tak, jak ho
--     přepíše migrace 1 (fio_api / bankovni_agregator → banka_api).
select t.tenant_id,
       case when t.zdroj in ('fio_api', 'bankovni_agregator') then 'banka_api' else t.zdroj end as zdroj,
       t.smer, t.mena, count(*) as pocet, sum(t.castka_haleru) as castka_haleru,
       count(*) filter (where t.storno_of is not null) as storna
  from public.transakce t
 group by 1, 2, 3, 4
 order by 1, 2, 3, 4;

-- 3.6 Otisk pohybů (bez nových sloupců protiucet a otisk)
select count(*) as pohybu,
       md5(string_agg(concat_ws('|', t.id, t.tenant_id, t.ucet_id, t.smer, t.castka_haleru, t.mena, t.datum,
                                t.protistrana, t.vs, t.poznamka,
                                case when t.zdroj in ('fio_api', 'bankovni_agregator') then 'banka_api' else t.zdroj end,
                                t.externi_id, t.import_davka_id, t.storno_of),
                      E'\n' order by t.id)) as otisk
  from public.transakce t;

-- 3.7 Kontakty a platební účty (zkouška 11 hlídá i je)
select (select count(*) from public.kontakty) as kontaktu,
       (select md5(string_agg(k::text, E'\n' order by k.id)) from public.kontakty k) as otisk_kontaktu,
       (select count(*) from public.platebni_ucty) as uctu,
       (select count(*) from public.platebni_ucty where aktivni) as aktivnich_uctu;
```

Jen **PO** (tabulky a sloupce, které vznikají ve Fázi 0):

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

Po migracích jde na kopii pustit i suchý běh kroku 9
(`docs/hlaseni/finance-sucha-uhrada.sql`, BLOK 1 a BLOK 2) a zkoušku 10
zopakovat nad skutečnými daty: dotazy 3.2, 3.4 a 3.6 před suchým během
a po něm musí dát totéž.

---

## 4. Co musí vyjít stejně

| Dotaz | PŘED = PO? | Smí se lišit |
|---|---|---|
| 3.1 faktury po stavu a měně | **stejně**, řádek po řádku | nic |
| 3.2 otisk faktur | **stejně** (počet i md5) | nic — Fáze 0 faktury nepřepisuje; jakýkoli rozdíl = ztráta nebo změna faktury, zkouška NEPROŠLA |
| 3.3 párování po stavu a způsobu | **stejně** | nic |
| 3.4 otisk párování | **stejně** | nic |
| 3.5 pohyby po zdroji | **stejně** (zdroj už sjednocený v dotazu) | nic |
| 3.6 otisk pohybů | **stejně** | nic — nové sloupce `protiucet` a `otisk` v otisku nejsou |
| 3.7 kontakty a účty | **stejně** | nic |
| 3.8 (jen PO) | všechno **0** | — |

Kdyby migrace na kopii spadla, zapsat soubor a hlášku do hlášení
a NEnasazovat. Kdyby se lišil některý otisk, najít konkrétní řádky
(stejný dotaz bez `md5(...)`, porovnat) — rozdíl je důvod nenasazovat.

Po zkoušce: zastavit a smazat kopii (`supabase stop --no-backup`
v `C:\kopie\projekt`) a smazat `C:\kopie\*.sql` a `C:\kopie\*.txt` —
jsou v nich ostrá data.
