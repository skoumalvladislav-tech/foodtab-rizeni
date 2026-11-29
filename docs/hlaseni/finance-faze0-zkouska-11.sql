-- =====================================================================
-- Finance Fáze 0 — zkouška 11: čtecí dotazy PŘED a PO migracích
-- =====================================================================
--
-- Postup: docs/hlaseni/finance-faze0-zkouska-11.md (oddíl 3). Pouští se
-- JEN NA KOPII ostrých dat — dvakrát: před migracemi Fáze 0 (PŘED)
-- a po nich (PO); výstupy se porovnají (`fc /n pred.txt po.txt`).
--
--   psql "%KOPIE%" -X -A -F "|" -v ON_ERROR_STOP=1 ^
--     -f docs\hlaseni\finance-faze0-zkouska-11.sql -o C:\kopie\pred.txt
--
-- JEN ČTENÍ: žádný zápis, žádná funkce Fáze 0 — běží nad schématem
-- 88935dc (PŘED) i nad schématem po Fázi 0 (PO). Jediný příkaz mimo
-- select je `set timezone` hned na začátku: platí jen pro toto sezení.
--
-- ČASOVÉ PÁSMO: časové sloupce (prijato_kdy, zmeneno_kdy, created_at…)
-- vypíše to_jsonb v pásmu sezení. PŘED puštěné z okna s jiným pásmem než
-- PO (proměnná PGTZ, klient, který si pásmo nastaví podle Windows) by
-- dalo jiný md5, i když se nic nezměnilo. Proto soubor pásmo nastaví
-- sám, pevně na UTC — PŘED i PO pak počítají stejně, ať se pustí odkudkoli.
--
-- Seznamy sloupců (3.2, 3.4, 3.6, 3.7) hlídá scripts/finance-sucha-uhrada.test.mjs
-- proti migracím před Fází 0: žádný sloupec z 88935dc nesmí chybět ani
-- přebývat.
--
-- Otisky (md5) se počítají ze SLOUPCŮ, KTERÉ EXISTOVALY V 88935dc —
-- vyjmenovaných jménem. Každý řádek jako JSON {sloupec: hodnota}: prázdná
-- hodnota je `null` na svém místě, takže posun hodnoty mezi dvěma sloupci,
-- které smějí být prázdné (duzp a splatnost, priloha_cesta a odkaz_pdf…),
-- otisk změní. Sloupec, který Fáze 0 PŘIDÁ, se do otisku nepočítá (PO by
-- se jinak lišil vždycky); nové sloupce hlídá dotaz 3.8 v postupu.
-- U každého otisku dva sloupce navíc:
--   chybi_sloupcu — kolik sloupců z 88935dc v tabulce není. PŘED i PO
--                   musí být 0 (jinak je seznam tady špatně, nebo migrace
--                   sloupec smazala či přejmenovala — obojí = nenasazovat);
--   navic         — sloupce mimo seznam 88935dc. PŘED musí být prázdné
--                   (jinak seznam tady něco vynechal — doplnit, zkoušku
--                   zopakovat); PO jsou tu sloupce, které Fáze 0 přidala.
--
-- Otisk faktur (3.2) je ve scénáři supabase/tests/krok119_scenar.sql
-- zkopírovaný mezi značkami a ověřený: nový sloupec ho nezmění, změna
-- starého sloupce i posun prázdné hodnoty ano. Shodu kopie hlídá
-- scripts/finance-sucha-uhrada.test.mjs. Celý soubor scénář pouští přes
-- \ir, takže každý dotaz tady aspoň jednou proběhl.


-- Pásmo pro otisky (viz ČASOVÉ PÁSMO výš) — musí být první příkaz.
set timezone to 'UTC';

-- 3.1 Faktury po firmě, stavu a měně (počet, součet, archiv, duplicity)
select f.tenant_id, f.stav, f.mena, count(*) as pocet, sum(f.castka_haleru) as castka_haleru,
       count(*) filter (where f.archivovano) as archivovano,
       count(*) filter (where f.duplicita) as duplicita,
       count(*) filter (where f.splatnost is null) as bez_splatnosti,
       count(*) filter (where f.castka_haleru = 0) as castka_0
  from public.faktury f
 group by f.tenant_id, f.stav, f.mena
 order by f.tenant_id, f.stav, f.mena;

-- 3.2 Otisk všech faktur (28 sloupců z 88935dc)
-- ZKOUSKA11_OTISK_FAKTUR_ZACATEK
with s(sloupce) as (
  select array['id', 'tenant_id', 'prijato_kdy', 'email_odesilatel', 'email_predmet', 'dodavatel', 'dodavatel_ico',
               'cislo_faktury', 'variabilni_symbol', 'castka_haleru', 'mena', 'datum_vystaveni', 'duzp', 'splatnost',
               'ucet_dodavatele', 'stav', 'ke_kontrole', 'duplicita', 'archivovano', 'poznamka_kontroly',
               'upominka_odeslana_kdy', 'vytah_textu', 'odkaz_pdf', 'odkaz_onedrive', 'priloha_cesta', 'prevedeno_kdy',
               'vytvoreno_kdy', 'zmeneno_kdy']::text[]
)
select (select count(*) from public.faktury) as faktur,
       (select count(*) from unnest(s.sloupce) x
         where not exists (select 1 from information_schema.columns c
                            where c.table_schema = 'public' and c.table_name = 'faktury' and c.column_name = x)) as chybi_sloupcu,
       (select coalesce(string_agg(c.column_name::text, ', ' order by c.column_name), '')
          from information_schema.columns c
         where c.table_schema = 'public' and c.table_name = 'faktury' and c.column_name <> all(s.sloupce)) as navic,
       (select md5(coalesce(string_agg(x.r::text, E'\n' order by x.id), ''))
          from (select f.id, (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(f)) e
                               where e.key = any(s.sloupce)) as r
                  from public.faktury f) x) as otisk
  from s
-- ZKOUSKA11_OTISK_FAKTUR_KONEC
;

-- 3.3 Párování po firmě, stavu a způsobu
select p.tenant_id, p.stav, p.zpusob, count(*) as pocet, sum(p.castka_haleru) as castka_haleru,
       count(*) filter (where p.faktura is null) as bez_faktury_uuid
  from public.platby_faktury p
 group by p.tenant_id, p.stav, p.zpusob
 order by p.tenant_id, p.stav, p.zpusob;

-- 3.4 Otisk párování (12 sloupců z 88935dc)
with s(sloupce) as (
  select array['id', 'tenant_id', 'transakce_id', 'faktura_id', 'castka_haleru', 'jistota', 'stav', 'potvrdil',
               'potvrzeno_kdy', 'created_at', 'zpusob', 'faktura']::text[]
)
select (select count(*) from public.platby_faktury) as parovani,
       (select count(*) from unnest(s.sloupce) x
         where not exists (select 1 from information_schema.columns c
                            where c.table_schema = 'public' and c.table_name = 'platby_faktury' and c.column_name = x)) as chybi_sloupcu,
       (select coalesce(string_agg(c.column_name::text, ', ' order by c.column_name), '')
          from information_schema.columns c
         where c.table_schema = 'public' and c.table_name = 'platby_faktury' and c.column_name <> all(s.sloupce)) as navic,
       (select md5(coalesce(string_agg(x.r::text, E'\n' order by x.id), ''))
          from (select p.id, (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(p)) e
                               where e.key = any(s.sloupce)) as r
                  from public.platby_faktury p) x) as otisk
  from s;

-- 3.5 Pohyby po firmě, zdroji, směru a měně. Zdroj sjednocený tak, jak ho
--     přepíše migrace kroku 1 (fio_api / bankovni_agregator → banka_api).
select t.tenant_id,
       case when t.zdroj in ('fio_api', 'bankovni_agregator') then 'banka_api' else t.zdroj end as zdroj,
       t.smer, t.mena, count(*) as pocet, sum(t.castka_haleru) as castka_haleru,
       count(*) filter (where t.storno_of is not null) as storna
  from public.transakce t
 group by 1, 2, 3, 4
 order by 1, 2, 3, 4;

-- 3.6 Otisk pohybů (18 sloupců z 88935dc; zdroj sjednocený jako v 3.5 —
--     to je jediná změna starého sloupce, kterou Fáze 0 smí udělat)
with s(sloupce) as (
  select array['id', 'tenant_id', 'ucet_id', 'smer', 'castka_haleru', 'mena', 'datum', 'protistrana', 'vs', 'poznamka',
               'zdroj', 'externi_id', 'import_davka_id', 'storno_of', 'created_by', 'created_at', 'kategorie',
               'zakazka_id']::text[]
)
select (select count(*) from public.transakce) as pohybu,
       (select count(*) from unnest(s.sloupce) x
         where not exists (select 1 from information_schema.columns c
                            where c.table_schema = 'public' and c.table_name = 'transakce' and c.column_name = x)) as chybi_sloupcu,
       (select coalesce(string_agg(c.column_name::text, ', ' order by c.column_name), '')
          from information_schema.columns c
         where c.table_schema = 'public' and c.table_name = 'transakce' and c.column_name <> all(s.sloupce)) as navic,
       (select md5(coalesce(string_agg(x.r::text, E'\n' order by x.id), ''))
          from (select t.id, (select jsonb_object_agg(e.key, e.value)
                                from jsonb_each(to_jsonb(t) || jsonb_build_object('zdroj',
                                       case when t.zdroj in ('fio_api', 'bankovni_agregator') then 'banka_api' else t.zdroj end)) e
                               where e.key = any(s.sloupce)) as r
                  from public.transakce t) x) as otisk
  from s;

-- 3.7 Kontakty (15 sloupců z 88935dc) a platební účty
with s(sloupce) as (
  select array['id', 'tenant_id', 'nazev', 'ico', 'dic', 'je_dodavatel', 'je_odberatel', 'je_partner', 'adresa',
               'platebni_podminky_dni', 'poznamka', 'created_by', 'created_at', 'updated_at', 'deleted_at']::text[]
)
select (select count(*) from public.kontakty) as kontaktu,
       (select count(*) from unnest(s.sloupce) x
         where not exists (select 1 from information_schema.columns c
                            where c.table_schema = 'public' and c.table_name = 'kontakty' and c.column_name = x)) as chybi_sloupcu,
       (select coalesce(string_agg(c.column_name::text, ', ' order by c.column_name), '')
          from information_schema.columns c
         where c.table_schema = 'public' and c.table_name = 'kontakty' and c.column_name <> all(s.sloupce)) as navic,
       (select md5(coalesce(string_agg(x.r::text, E'\n' order by x.id), ''))
          from (select k.id, (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(k)) e
                               where e.key = any(s.sloupce)) as r
                  from public.kontakty k) x) as otisk,
       (select count(*) from public.platebni_ucty) as uctu,
       (select count(*) from public.platebni_ucty where aktivni) as aktivnich_uctu
  from s;
