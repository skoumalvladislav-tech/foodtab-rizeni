-- Scénář pro krok 119 — Finance Fáze 0, krok 9: úklid starých faktur.
--
-- Migrace: 20261210180000_uklid_faktur_suchy_beh.sql.
-- Čtecí dotaz: docs/hlaseni/finance-sucha-uhrada.sql.
-- Zadání: docs/finance-faze0-zadani.md, oddíl Krok 9, zkoušky 10 a 11.
--
-- Pokrývá:
--   1. katalog: suchý běh je STABLE, vnitřní funkce přihlášený nezavolá,
--      anon nic;
--   2. suchý běh jen majitel — správce financí a faktur za celou firmu
--      ani majitel cizí firmy ho nepustí (42501); cizí majitel vidí jen
--      svou firmu; druhá linie místo RLS: s pozastaveným modulem Finance
--      a během převodu Faktur ho nepustí ani majitelka (a hromadné
--      označení taky ne);
--   3. roztřídění (bez okna 180 dní — faktury jsou 300 dní staré):
--      * jisté: VS s úvodní nulou, celá částka, účet v jiném zápisu,
--        z banky na FIREMNÍ účet bez pobočky; EUR na účet pobočky;
--        řádek výpisu potvrzený bankou;
--      * pravděpodobné s důvodem: dvě platby se stejným VS a částkou,
--        dvě faktury se stejným VS a částkou, prázdná měna, platba mimo
--        okno, nepotvrzený výpis, částka + účet dodavatele bez VS,
--        částka + jméno dodavatele bez VS a účtu, zčásti zaplacená
--        (zbývá jen zbytek), platba v jiné měně se stejným VS, platba
--        BEZ měny se stejným VS a částkou u faktury v Kč;
--      * nezaplaceno (platba se stejným VS a částkou u CIZÍ firmy se
--        nepočítá);
--      * zvlášť duplicita, upomínka, mimo schválený stav, částka 0,
--        dobropis; bez splatnosti (otázka 107); archivované, zaplacené
--        a neschválené vůbec ne;
--   4. čtecí dotaz z docs (kopie mezi značkami — shodu s docs hlídá
--      scripts/finance-sucha-uhrada.test.mjs): kontrola schématu hlásí
--      PŘIPRAVENO / CHYBÍ, suchý běh dá nad týmiž daty totéž co
--      databázová funkce, vždy jen vybraná firma — bez ní nebo s firmou,
--      která není, žádná data, jen hláška; soubor docs projde i celý
--      přes \ir;
--   5. zkouška 10: suchý běh (funkce majitele, kopie dotazu i soubor
--      docs) nezmění žádný řádek faktury, platby_faktury, transakce,
--      faktury_rucni_uhrady ani audit_log — otisk md5 celých tabulek;
--   6. hromadné označení: bez práva, cizí firma, nesouhlasící nebo
--      chybějící počet, prázdný seznam, opakované id, přes 200 faktur,
--      faktura, která jistá není, i cizí faktura → odmítnuto a nic se
--      nezmění; majitel s potvrzeným počtem → páruje přes
--      sparovat_platbu_s_fakturou, stav „Uhrazeno" spočítá přepočet,
--      jeden záznam o dávce v auditu; podruhé už ne;
--   7. zkouška 11: živé tvary faktur (prázdná měna, částka 0, bez
--      splatnosti, ruční kontrola, duplicita, upomínka, dobropis) po
--      hromadném označení beze změny;
--   8. zkouška 11, postup docs/hlaseni/finance-faze0-zkouska-11.sql:
--      otisk faktur (kopie mezi značkami) má všechny sloupce z 88935dc —
--      přesně 28, pořadí 1 až 28, žádný nevynechá ani poslední —, nový
--      sloupec ho nezmění, změna starého sloupce i posun prázdné hodnoty
--      ano; celý soubor projde přes \ir a nastaví si pásmo UTC sám.
--
-- Co tu NEJDE rozbít: opakované hledání jisté platby pod zámky
-- a advisory zámky v hromadném označení chrání proti souběhu dvou
-- sezení — scénář má jedno spojení, takže by tu prošly i bez nich.
--
-- POZOR: PGlite běží jako superuživatel — granty rozhoduje až workflow
-- Databáze proti PostgreSQL 16; katalog grantů ověří i PGlite.
--
-- Vlastní firmy a vlastní id — CI pouští všechny scénáře v jedné
-- databázi; otisk zkoušky 10 je ale přes CELÉ tabulky (nic jiného
-- souběžně neběží).

\set ON_ERROR_STOP on

create or replace function pg_temp.check(p_name text, p_ok boolean)
returns void language plpgsql as $$
begin
  if p_ok then raise notice '  OK    %', p_name;
  else raise exception 'SELHALO: %', p_name; end if;
end $$;

create or replace function pg_temp.spadne_hlaskou(p_sql text, p_stav text, p_hlaska text)
returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  if not (sqlstate = p_stav and sqlerrm like '%' || p_hlaska || '%') then
    raise notice '  (spadlo jinak: % %)', sqlstate, sqlerrm;
  end if;
  return sqlstate = p_stav and sqlerrm like '%' || p_hlaska || '%';
end $$;

-- Faktura (superuživatel = služba). Vystavena 300 dní zpátky, splatnost
-- o 14 dní později.
create or replace function pg_temp.faktura(
  p_tenant uuid, p_cislo text, p_vs text, p_castka integer,
  p_mena text default 'CZK', p_ucet text default '19-2000145399/0800', p_stav text default 'Ke kontrole úhrady',
  p_dodavatel text default 'Dodavatel 119 s.r.o.', p_splatnost boolean default true,
  p_duplicita boolean default false, p_archiv boolean default false)
returns uuid language plpgsql as $$
declare
  v uuid;
  d date := current_date - 300;
begin
  insert into public.faktury (tenant_id, dodavatel, cislo_faktury, variabilni_symbol, castka_haleru, mena,
                              datum_vystaveni, duzp, splatnost, ucet_dodavatele, stav, duplicita, archivovano)
  values (p_tenant, p_dodavatel, p_cislo, p_vs, p_castka, p_mena, d, d,
          case when p_splatnost then d + 14 end, p_ucet, p_stav, p_duplicita, p_archiv)
  returning id into v;
  return v;
exception when others then
  raise notice '  (faktura nezapsána: % %)', sqlstate, sqlerrm;
  return null;
end $$;

-- Pohyb (superuživatel). Den = počet dní po vystavení faktur. Z banky
-- dostane vlastní id. Při chybě NULL — proměnná se nezaloží a scénář
-- spadne na prvním použití.
create or replace function pg_temp.pohyb(
  p_tenant uuid, p_ucet uuid, p_castka integer, p_vs text, p_den integer,
  p_protiucet text default 'CZ65 0800 0000 1920 0014 5399', p_zdroj text default 'banka_api',
  p_mena text default 'CZK', p_protistrana text default 'Dodavatel 119 s.r.o.')
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.transakce (tenant_id, ucet_id, smer, castka_haleru, mena, datum, protistrana, protiucet, vs,
                                zdroj, externi_id)
  values (p_tenant, p_ucet, 'vydaj', p_castka, p_mena, current_date - 300 + p_den, p_protistrana, p_protiucet, p_vs,
          p_zdroj, case when p_zdroj = 'banka_api' then 'k119-' || gen_random_uuid()::text end)
  returning id into v;
  return v;
exception when others then
  raise notice '  (pohyb nezapsán: % %)', sqlstate, sqlerrm;
  return null;
end $$;

-- Import výpisu / stažení z banky (superuživatel = služba), vrací dávku.
create or replace function pg_temp.nahrat(p_tenant uuid, p_ucet uuid, p_zdroj text, p_hash text, p_radky jsonb)
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  select x.davka_id into v
    from public.importovat_vypis(p_tenant, p_ucet, p_zdroj, 'krok119.csv', p_hash, p_radky) x;
  return v;
exception when others then
  raise notice '  (import spadl: % %)', sqlstate, sqlerrm;
  return null;
end $$;

create or replace function pg_temp.radek_vypisu(p_castka integer, p_vs text, p_den integer, p_id text default null)
returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'datum', to_char(current_date - 300 + p_den, 'YYYY-MM-DD'), 'smer', 'vydaj',
    'castka_haleru', p_castka, 'mena', 'CZK', 'protistrana', 'Dodavatel 119 s.r.o.',
    'protiucet', 'CZ65 0800 0000 1920 0014 5399', 'vs', p_vs, 'poznamka', '',
    'externi_id', p_id))
$$;

-- Hromadné označení v roli, která právě platí: počet, nebo chyba.
create or replace function pg_temp.oznac(p_tenant uuid, p_faktury uuid[], p_pocet integer)
returns text language plpgsql as $$
begin
  return public.uklid_faktur_oznacit_uhrazene(p_tenant, p_faktury, p_pocet)::text;
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

-- Řádek suchého běhu jako 'skupina/důvod/platba/počet kandidátů';
-- '(není)', když faktura ve výsledku chybí.
create or replace function pg_temp.radek_behu(p_beh jsonb, p_f text)
returns text language sql as $$
  select coalesce((select concat_ws('/', x.r ->> 'skupina', coalesce(x.r ->> 'duvod', '-'),
                                    coalesce(x.r ->> 'transakce', '-'), x.r ->> 'pocet')
                     from (select p_beh -> p_f as r) x
                    where x.r is not null), '(není)')
$$;

create or replace function pg_temp.stav(p_f uuid)
returns text language sql as $$
  select coalesce((select f.stav from public.faktury f where f.id = p_f), '(žádná)')
$$;

-- Zkouška 10: otisk CELÝCH tabulek (volá se jako vlastník databáze, bez
-- RLS). Řádek jako text včetně všech sloupců, seřazeno podle id.
create or replace function pg_temp.otisk()
returns text language sql as $$
  select md5(concat_ws('#',
    (select md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.faktury x),
    (select md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.platby_faktury x),
    (select md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.transakce x),
    (select md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.faktury_rucni_uhrady x),
    (select md5(coalesce(string_agg(x::text, '|' order by x.id), '')) from public.audit_log x)))
$$;

-- BLOK 1 čtecího dotazu z docs — kopie mezi značkami (shodu hlídá
-- scripts/finance-sucha-uhrada.test.mjs).
create or replace function pg_temp.k119_kontrola()
returns text language sql as $f$
select k.zprava from (
-- SUCHA_UHRADA_KONTROLA_ZACATEK
select case when count(*) filter (where c.column_name is null) = 0
            then 'PŘIPRAVENO: schéma má vše, co suchý běh potřebuje — pusťte BLOK 2.'
            else 'CHYBÍ: ' || string_agg(p.tabulka || '.' || p.sloupec, ', ' order by p.tabulka, p.sloupec)
                   filter (where c.column_name is null)
                 || ' — databáze ještě nemá nasazenou Fázi 0 (migrace 20261210100000 a 20261210110000). BLOK 2 NEPOUŠTĚJTE.'
       end as zprava
  from (values ('transakce', 'protiucet'),
               ('transakce', 'zdroj'),
               ('transakce', 'storno_of'),
               ('transakce_potvrzeni_banky', 'transakce_id'),
               ('faktury_rucni_uhrady', 'transakce_id'),
               ('faktury_rucni_uhrady', 'zruseno_kdy'),
               ('platby_faktury', 'faktura'),
               ('jine_platby', 'uhrada_transakce_id'),
               ('faktury', 'duplicita'),
               ('faktury', 'archivovano')) as p(tabulka, sloupec)
  left join information_schema.columns c
    on c.table_schema = 'public' and c.table_name = p.tabulka and c.column_name = p.sloupec
-- SUCHA_UHRADA_KONTROLA_KONEC
) k
$f$;

-- BLOK 2 čtecího dotazu z docs — kopie mezi značkami.
create or replace function pg_temp.k119_export()
returns jsonb language sql stable as $f$
-- SUCHA_UHRADA_DOTAZ_ZACATEK
with
parametr as (
  select nullif(current_setting('foodtab.uklid_faktur_firma', true), '')::uuid as firma
),
-- Otevřené faktury a skupiny, které se posuzují předem.
fak as (
  select f.id, f.tenant_id, f.dodavatel, f.cislo_faktury, f.variabilni_symbol, f.castka_haleru, f.mena,
         f.datum_vystaveni, f.duzp, f.splatnost, f.stav, f.duplicita, f.archivovano, f.ucet_dodavatele,
         nullif(ltrim(regexp_replace(coalesce(f.variabilni_symbol, ''), '[^0-9]', '', 'g'), '0'), '') as vs_n,
         lower(regexp_replace(coalesce(f.dodavatel, ''), '[^[:alnum:]]+', '', 'g')) as jmeno_n,
         coalesce(nullif(upper(btrim(coalesce(f.mena, ''))), ''), 'CZK') as mena_k,
         case
           when f.duplicita or f.stav ilike 'Duplicitní%' or f.stav ilike 'Duplicitni%' then 'duplicita'
           when f.stav ilike 'Upomínka%' then 'upominka'
           when f.stav not in ('Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno') then 'mimo_schvalene'
           when f.castka_haleru = 0 then 'castka_0'
           when f.castka_haleru < 0 then 'dobropis'
         end as predem
    from public.faktury f
    cross join parametr pa
   where f.tenant_id = pa.firma
     and not f.archivovano
     and f.stav not in ('Uhrazeno', 'Ke schválení', 'Odmítnuto')
),
-- Zaplaceno: potvrzená párování v měně faktury + nezrušené ruční úhrady.
uhrazeno as (
  select x.faktura, sum(x.castka)::bigint as castka
    from (
      select p.faktura, p.castka_haleru::bigint as castka
        from public.platby_faktury p
        join public.transakce t on t.id = p.transakce_id
        join fak f on f.id = p.faktura
       where p.tenant_id = f.tenant_id and p.stav = 'potvrzeno'
         and coalesce(nullif(upper(btrim(coalesce(t.mena, ''))), ''), 'CZK') = f.mena_k
      union all
      select r.faktura, r.castka_haleru::bigint
        from public.faktury_rucni_uhrady r
        join fak f on f.id = r.faktura
       where r.tenant_id = f.tenant_id and r.zruseno_kdy is null
    ) x
   group by x.faktura
),
fak2 as (
  select f.*, abs(f.castka_haleru)::bigint - coalesce(u.castka, 0) as zbyva
    from fak f
    left join uhrazeno u on u.faktura = f.id
),
-- Pohyby firem, které mají otevřené faktury.
plat0 as (
  select t.id, t.tenant_id, t.smer, t.castka_haleru, t.mena, t.datum, t.protiucet, t.protistrana, t.zdroj, t.storno_of,
         nullif(ltrim(regexp_replace(coalesce(t.vs, ''), '[^0-9]', '', 'g'), '0'), '') as vs_n,
         lower(regexp_replace(coalesce(t.protistrana, ''), '[^[:alnum:]]+', '', 'g')) as jmeno_n,
         coalesce(nullif(upper(btrim(coalesce(t.mena, ''))), ''), 'CZK') as mena_k
    from public.transakce t
   where t.tenant_id in (select distinct f.tenant_id from fak f)
),
-- Účty jako platný IBAN, jinak NULL (stejně jako app.normalizovat_ucet:
-- IBAN modulem 97; český zápis předčíslí-číslo/kód modulem 11 podle ČNB,
-- třímístný kód banky doplněný nulou zleva).
ucty_vstup as (
  select x.vstup, upper(regexp_replace(x.vstup, '[[:space:]' || chr(160) || ']+', '', 'g')) as bez
    from (select f.ucet_dodavatele as vstup from fak f
          union
          select t.protiucet from plat0 t) x
   where x.vstup is not null
),
ucty as (
  select v.vstup,
         case
           when v.bez ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$' then
             case when (select string_agg(case when ascii(z.c) between 65 and 90 then (ascii(z.c) - 55)::text else z.c end,
                                          '' order by z.n)
                          from regexp_split_to_table(substr(v.bez, 5) || substr(v.bez, 1, 4), '') with ordinality as z(c, n)
                       )::numeric % 97 = 1
                  then v.bez end
           when cz.pred is not null
                and (select sum(substr(cz.pred, i, 1)::integer * (array[10, 5, 8, 4, 2, 1])[i])
                       from generate_series(1, 6) as i) % 11 = 0
                and (select sum(substr(cz.cislo, i, 1)::integer * (array[6, 3, 7, 9, 10, 5, 8, 4, 2, 1])[i])
                       from generate_series(1, 10) as i) % 11 = 0
                and length(replace(cz.cislo, '0', '')) >= 2
             then 'CZ' || lpad((98 - ((cz.kod || cz.pred || cz.cislo || '123500')::numeric % 97))::integer::text, 2, '0')
                  || cz.kod || cz.pred || cz.cislo
         end as iban
    from ucty_vstup v
    left join lateral (
      select lpad(coalesce(m.m[1], ''), 6, '0') as pred,
             lpad(m.m[2], 10, '0') as cislo,
             case when length(m.m[3]) = 3 then '0' || m.m[3] else m.m[3] end as kod
        from (select regexp_match(v.bez, '^(?:([0-9]{1,6})-)?([0-9]{2,10})/([0-9]{3,4})$') as m) m
       where m.m is not null
    ) cz on true
),
fak3 as (
  select f.*, u.iban as iban_n
    from fak2 f
    left join ucty u on u.vstup = f.ucet_dodavatele
),
plat as (
  select t.*, u.iban as iban_n,
         (t.storno_of is not null or exists (select 1 from public.transakce s where s.storno_of = t.id)) as storno,
         (t.zdroj = 'banka_api'
          or (t.zdroj = 'csv_banka'
              and exists (select 1 from public.transakce_potvrzeni_banky b
                           where b.transakce_id = t.id and b.tenant_id = t.tenant_id))) as z_banky,
         (exists (select 1 from public.platby_faktury p where p.transakce_id = t.id and p.stav = 'potvrzeno')
          or exists (select 1 from public.faktury_rucni_uhrady r where r.transakce_id = t.id and r.zruseno_kdy is null)
          or exists (select 1 from public.jine_platby z where z.uhrada_transakce_id = t.id)) as pouzita
    from plat0 t
    left join ucty u on u.vstup = t.protiucet
),
-- Dvojice k posouzení: (J) výdaj se stejnou částkou a VS (jistá shoda
-- se hledá mezi nimi), (A) a (B) kandidáti „pravděpodobně".
kand as (
  select f.id as faktura, t.id as transakce, true as podle_vs,
         abs(t.datum - coalesce(f.splatnost, f.datum_vystaveni)) as odstup
    from fak3 f
    join plat t on t.tenant_id = f.tenant_id and t.vs_n = f.vs_n
   where f.predem is null
     and t.smer = 'vydaj' and t.zdroj in ('banka_api', 'csv_banka') and not t.storno and not t.pouzita
     and (t.mena_k <> f.mena_k or t.castka_haleru = f.zbyva)
  union all
  select f.id, t.id, false,
         abs(t.datum - coalesce(f.splatnost, f.datum_vystaveni))
    from fak3 f
    join plat t on t.tenant_id = f.tenant_id and t.castka_haleru = f.zbyva
   where f.predem is null
     and t.smer = 'vydaj' and t.zdroj in ('banka_api', 'csv_banka') and not t.storno and not t.pouzita
     and t.mena_k = f.mena_k
     and (f.vs_n is null or t.vs_n is distinct from f.vs_n)
     and ((t.iban_n is not null and t.iban_n = f.iban_n) or (t.jmeno_n <> '' and t.jmeno_n = f.jmeno_n))
     and coalesce(f.datum_vystaveni, f.splatnost) is not null
     and t.datum >= coalesce(f.datum_vystaveni, f.splatnost) - 3
     and t.datum <= coalesce(f.splatnost, f.datum_vystaveni) + 30
),
pary as (
  select f.id as faktura, t.id as transakce
    from fak3 f
    join plat t on t.tenant_id = f.tenant_id and t.smer = 'vydaj'
               and t.castka_haleru = f.castka_haleru and t.vs_n = f.vs_n
   where f.predem is null
  union
  select k.faktura, k.transakce from kand k where k.podle_vs
),
-- Proč dvojice NENÍ jistá shoda (NULL = je) — pořadí podmínek jako
-- app.posoudit_jistou_shodu bez dávky výpisu.
posouzeni as (
  select pr.faktura, pr.transakce,
    case
      when t.smer <> 'vydaj' then 'smer'
      when t.storno then 'storno'
      when not t.z_banky then 'zdroj'
      when f.archivovano or f.duplicita or f.stav is null
           or f.stav not in ('Ke kontrole úhrady', 'Neuhrazeno') then 'stav'
      when coalesce(f.castka_haleru, 0) <= 0 then 'castka'
      when btrim(coalesce(t.mena, '')) = '' or btrim(coalesce(f.mena, '')) = '' then 'mena_prazdna'
      when upper(btrim(t.mena)) <> upper(btrim(f.mena)) then 'mena'
      when t.castka_haleru <> f.castka_haleru then 'castka'
      when t.vs_n is null or t.vs_n is distinct from f.vs_n then 'vs'
      when t.iban_n is null or t.iban_n is distinct from f.iban_n then 'ucet'
      when coalesce(f.datum_vystaveni, f.duzp) is null
           or t.datum < coalesce(f.datum_vystaveni, f.duzp) - 30
           or t.datum > coalesce(f.datum_vystaveni, f.duzp) + 90 then 'okno'
      when exists (select 1 from public.platby_faktury p
                    where p.stav = 'potvrzeno' and (p.transakce_id = t.id or p.faktura = f.id))
           or exists (select 1 from public.faktury_rucni_uhrady r
                       where r.zruseno_kdy is null and (r.faktura = f.id or r.transakce_id = t.id)) then 'sparovano'
      when exists (select 1 from public.platby_faktury p
                    where p.transakce_id = t.id and p.faktura = f.id and p.stav = 'zamitnuto') then 'zamitnuto'
      when exists (select 1 from public.jine_platby z where z.uhrada_transakce_id = t.id) then 'jine_platby'
      when exists (select 1 from public.faktury g
                    where g.tenant_id = f.tenant_id and g.id <> f.id
                      and nullif(ltrim(regexp_replace(coalesce(g.variabilni_symbol, ''), '[^0-9]', '', 'g'), '0'), '') = t.vs_n
                      and (abs(coalesce(g.castka_haleru, 0)) = t.castka_haleru or coalesce(g.castka_haleru, 0) = 0)) then 'souper_faktura'
      when exists (select 1 from public.transakce s
                    where s.tenant_id = t.tenant_id and s.id <> t.id and s.smer = 'vydaj'
                      and s.castka_haleru = t.castka_haleru
                      and nullif(ltrim(regexp_replace(coalesce(s.vs, ''), '[^0-9]', '', 'g'), '0'), '') = t.vs_n
                      and s.storno_of is null
                      and not exists (select 1 from public.transakce x where x.storno_of = s.id)) then 'souper_platba'
      when exists (select 1 from public.transakce s
                    where s.tenant_id = t.tenant_id and s.smer = 'prijem'
                      and s.datum between t.datum and t.datum + 30
                      and s.castka_haleru between floor(t.castka_haleru * 0.97) and t.castka_haleru
                      and nullif(ltrim(regexp_replace(coalesce(s.vs, ''), '[^0-9]', '', 'g'), '0'), '') = t.vs_n) then 'vracena'
    end as kod
    from pary pr
    join fak3 f on f.id = pr.faktura
    join plat t on t.id = pr.transakce
),
jiste as (
  select p.faktura, (array_agg(p.transakce order by p.transakce))[1] as transakce
    from posouzeni p
   where p.kod is null
   group by p.faktura
),
nejlepsi as (
  select distinct on (k.faktura) k.faktura, k.transakce, k.podle_vs,
         (count(*) over (partition by k.faktura))::integer as pocet
    from kand k
   order by k.faktura, k.podle_vs desc, k.odstup nulls last, k.transakce
),
radky as (
  select f.tenant_id, f.id as faktura, f.dodavatel, f.cislo_faktury, f.variabilni_symbol, f.castka_haleru,
         f.zbyva as zbyva_haleru, f.mena, f.datum_vystaveni, f.splatnost, f.stav,
         case
           when f.predem is not null then f.predem
           when j.faktura is not null then 'jiste'
           when n.faktura is not null then 'pravdepodobne'
           else 'nezaplaceno'
         end as skupina,
         case
           when f.predem is not null then null
           when j.faktura is not null then 'vs+castka+ucet'
           when n.faktura is not null then
             case when n.podle_vs then (select ps.kod from posouzeni ps
                                         where ps.faktura = f.id and ps.transakce = n.transakce)
                  else 'castka+dodavatel+okno' end
           else 'bez_platby'
         end as duvod,
         case when f.predem is not null then null
              when j.faktura is not null then j.transakce
              else n.transakce end as transakce,
         coalesce(n.pocet, 0) as pocet_kandidatu,
         f.splatnost is null as bez_splatnosti
    from fak3 f
    left join jiste j on j.faktura = f.id and f.predem is null
    left join nejlepsi n on n.faktura = f.id
),
radky2 as (
  select r.*, t.datum as transakce_datum, t.castka_haleru as transakce_castka_haleru, t.mena as transakce_mena
    from radky r
    left join public.transakce t on t.id = r.transakce
)
select case
  when pa.firma is null then jsonb_build_object(
         'druh', 'finance-sucha-uhrada',
         'verze', 1,
         'chyba', 'Není vybraná firma — nastavte foodtab.uklid_faktur_firma v téže transakci (viz hlavička souboru). Bez firmy dotaz nic nevrací.')
  when not exists (select 1 from public.tenants tn where tn.id = pa.firma) then jsonb_build_object(
         'druh', 'finance-sucha-uhrada',
         'verze', 1,
         'chyba', 'Vybraná firma ' || pa.firma::text || ' v databázi není.')
  else jsonb_build_object(
         'druh', 'finance-sucha-uhrada',
         'verze', 1,
         'vytvoreno', now(),
         'firmy', coalesce((
           select jsonb_agg(jsonb_build_object(
                    'tenant_id', tn.id,
                    'nazev', tn.name,
                    'casove_pasmo', tn.timezone,
                    'faktur_celkem', (select count(*) from public.faktury x where x.tenant_id = tn.id),
                    'pohybu_celkem', (select count(*) from public.transakce x where x.tenant_id = tn.id),
                    'radky', (
                      select jsonb_agg(jsonb_build_object(
                               'faktura', r.faktura, 'dodavatel', r.dodavatel, 'cislo_faktury', r.cislo_faktury,
                               'variabilni_symbol', r.variabilni_symbol, 'castka_haleru', r.castka_haleru,
                               'zbyva_haleru', r.zbyva_haleru, 'mena', r.mena, 'datum_vystaveni', r.datum_vystaveni,
                               'splatnost', r.splatnost, 'stav', r.stav, 'skupina', r.skupina, 'duvod', r.duvod,
                               'transakce', r.transakce, 'transakce_datum', r.transakce_datum,
                               'transakce_castka_haleru', r.transakce_castka_haleru, 'transakce_mena', r.transakce_mena,
                               'pocet_kandidatu', r.pocet_kandidatu, 'bez_splatnosti', r.bez_splatnosti)
                             order by array_position(array['jiste', 'pravdepodobne', 'nezaplaceno', 'dobropis', 'castka_0',
                                                           'duplicita', 'upominka', 'mimo_schvalene'], r.skupina),
                                      r.splatnost nulls last, r.faktura)
                        from radky2 r
                       where r.tenant_id = tn.id))
                  order by tn.name, tn.id)
             from public.tenants tn
            where tn.id = pa.firma), '[]'::jsonb))
end as export
  from parametr pa
-- SUCHA_UHRADA_DOTAZ_KONEC
$f$;

-- Otisk faktur ze zkoušky 11 — kopie mezi značkami z docs/hlaseni/
-- finance-faze0-zkouska-11.sql (shodu hlídá scripts/finance-sucha-uhrada.test.mjs).
create or replace function pg_temp.k119_z11_faktury()
returns table (faktur bigint, chybi_sloupcu bigint, navic text, otisk text)
language sql as $f$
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
$f$;

reset role;
select set_config('test.user_id', '', false);
select set_config('foodtab.uklid_faktur_firma', '', false);


-- =====================================================================
-- PŘÍPRAVA
--
-- Firma A (Finance, Faktury otevřené):
--   Marie — majitelka;
--   Simona — finance.read + finance.manage + faktury.read + faktury.manage
--            za celou firmu, NE majitelka.
--   Účty: firemní bez pobočky (CZK) a účet pobočky Krok119 Alfa (EUR
--   platby). Dodavatel: 19-2000145399/0800 = CZ65 0800 0000 1920 0014 5399.
-- Firma B (cizí): Bohdan — majitel; otevřená faktura se stejným VS
--   a částkou jako jistá faktura A a platba, která sedí na fakturu
--   „nezaplaceno" firmy A.
-- Všechny faktury jsou vystavené 300 dní zpátky (mimo okno automatiky
-- 180 dní), splatnost o 14 dní později.
-- =====================================================================

\set maj  11190000-0000-0000-0000-000000000001
\set spr  11190000-0000-0000-0000-000000000002
\set cizi 11190000-0000-0000-0000-000000000003

insert into auth.users (id, email, raw_user_meta_data) values
  (:'maj',  'marie119@foodtab.cz',  '{"full_name":"Marie Stodevatenáctá"}'),
  (:'spr',  'simona119@foodtab.cz', '{"full_name":"Simona Stodevatenáctá"}'),
  (:'cizi', 'bohdan119@foodtab.cz', '{"full_name":"Bohdan Stodevatenáctý"}');

set role authenticated;
select set_config('test.user_id', :'maj', false);
select app.create_tenant('Krok119 Alfa s.r.o.', 'Marie Stodevatenáctá') as firma \gset
select set_config('test.user_id', :'cizi', false);
select app.create_tenant('Krok119 Beta s.r.o.', 'Bohdan Stodevatenáctý') as firma_b \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.tenant_modules (tenant_id, module_key)
values (:'firma', 'finance'), (:'firma_b', 'finance')
on conflict (tenant_id, module_key) do nothing;
insert into public.faktury_prevod (tenant_id, stav, zdroj, dokonceno_kdy)
values (:'firma', 'dokonceno', 'krok119.test', now()), (:'firma_b', 'dokonceno', 'krok119.test', now());

insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok119_sprava', 'Krok119 — správa financí a faktur', 'provoz', true) returning id as z_spr \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_spr', 'finance.read'),
  (:'firma', :'z_spr', 'finance.manage'),
  (:'firma', :'z_spr', 'faktury.read'),
  (:'firma', :'z_spr', 'faktury.manage');
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type)
values (:'firma', :'spr', :'z_spr', 'Simona Stodevatenáctá', 'hpp');
insert into public.memberships (tenant_id, user_id, role_id, scope, status)
values (:'firma', :'spr', null, 'tenant', 'active');

-- Krok 4 (sloučení 8. 12.): schvalovatelka bez limitu, která není
-- majitelka, s Fakturami i Financemi za celou firmu. Suchý běh
-- i hromadné označení zůstávají jen majiteli (otázka 264) — její
-- odmítnutí měří právě app.is_owner, nic jiného ji nezastaví
-- (app.smi_schvalit by ji pustil).
\set sch  11190000-0000-0000-0000-000000000004
insert into auth.users (id, email, raw_user_meta_data)
values (:'sch', 'sona119@foodtab.cz', '{"full_name":"Soňa Stodevatenáctá"}');
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok119_schvalovani', 'Krok119 — schvalování bez limitu', 'provoz', true) returning id as z_sch \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_sch', 'finance.read'),
  (:'firma', :'z_sch', 'finance.manage'),
  (:'firma', :'z_sch', 'finance.approve'),
  (:'firma', :'z_sch', 'faktury.read'),
  (:'firma', :'z_sch', 'faktury.manage');
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type)
values (:'firma', :'sch', :'z_sch', 'Soňa Stodevatenáctá', 'hpp');
insert into public.memberships (tenant_id, user_id, role_id, scope, status)
values (:'firma', :'sch', null, 'tenant', 'active');
select set_config('test.user_id', :'sch', false);
select pg_temp.check('příprava: schvalovatelka podle app.smi_schvalit schvaluje bez limitu a majitelka není (odmítnutí níž měří jen bránu majitele)',
  coalesce(app.smi_schvalit(:'firma', null, 'CZK', null), false) and not coalesce(app.is_owner(:'firma'), false));
select set_config('test.user_id', '', false);

insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok119 Alfa', 'krok119-alfa') returning id as pob \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok119 firemní účet', 'banka') returning id as u_firma \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pob', 'Krok119 účet pobočky', 'banka') returning id as u_pob \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma_b', null, 'Krok119 cizí účet', 'banka') returning id as u_b \gset

-- Jisté.
select pg_temp.faktura(:'firma', 'K119-JISTA', '119001', 1000000) as f_jista \gset
select pg_temp.pohyb(:'firma', :'u_firma', 1000000, '0119001', 20) as t_jista \gset
select pg_temp.faktura(:'firma', 'K119-EUR', '119002', 25000, 'EUR', 'DE89370400440532013000') as f_jista_eur \gset
select pg_temp.pohyb(:'firma', :'u_pob', 25000, '119002', 10, 'DE89 3704 0044 0532 0130 00', 'banka_api', 'EUR') as t_eur \gset
select pg_temp.faktura(:'firma', 'K119-CSV', '119010', 210000) as f_jista_csv \gset
select pg_temp.nahrat(:'firma', :'u_firma', 'csv_banka', 'k119-csv-vypis',
                      jsonb_build_array(pg_temp.radek_vypisu(210000, '119010', 5))) as davka_csv \gset
select pg_temp.nahrat(:'firma', :'u_firma', 'banka_api', 'k119-csv-stazeni',
                      jsonb_build_array(pg_temp.radek_vypisu(210000, '119010', 5, 'k119-csv'))) as davka_api \gset
select coalesce((select t.id::text from public.transakce t
                  where t.ucet_id = :'u_firma' and t.zdroj = 'csv_banka' and t.vs = '119010'), 'žádný') as t_csv \gset

-- Pravděpodobné.
select pg_temp.faktura(:'firma', 'K119-SP', '119003', 300000) as f_souper_platba \gset
select pg_temp.pohyb(:'firma', :'u_firma', 300000, '119003', 20) as t_sp_a \gset
select pg_temp.pohyb(:'firma', :'u_firma', 300000, '119003', 25, '2000145399/0800') as t_sp_b \gset
select pg_temp.faktura(:'firma', 'K119-SF1', '119004', 440000) as f_souper_fa1 \gset
select pg_temp.faktura(:'firma', 'K119-SF2', '119004', 440000) as f_souper_fa2 \gset
select pg_temp.pohyb(:'firma', :'u_firma', 440000, '119004', 20) as t_sf \gset
select pg_temp.faktura(:'firma', 'K119-PRA', '119007', 770000, '') as f_prazdna \gset
select pg_temp.pohyb(:'firma', :'u_firma', 770000, '119007', 20) as t_pra \gset
select pg_temp.faktura(:'firma', 'K119-OKN', '119012', 120000) as f_okno \gset
select pg_temp.pohyb(:'firma', :'u_firma', 120000, '119012', 150) as t_okn \gset
select pg_temp.faktura(:'firma', 'K119-VYP', '119013', 130000) as f_vypis \gset
select pg_temp.pohyb(:'firma', :'u_firma', 130000, '119013', 20, 'CZ65 0800 0000 1920 0014 5399', 'csv_banka') as t_vyp \gset
select pg_temp.faktura(:'firma', 'K119-DOD', null, 77700) as f_dodav \gset
select pg_temp.pohyb(:'firma', :'u_firma', 77700, '', 10) as t_dod \gset
select pg_temp.faktura(:'firma', 'K119-JME', null, 88800, 'CZK', null, 'Ke kontrole úhrady', 'Pekarna 119 s.r.o.') as f_jmeno \gset
select pg_temp.pohyb(:'firma', :'u_firma', 88800, '', 12, '', 'banka_api', 'CZK', 'PEKARNA 119, S.R.O.') as t_jme \gset
select pg_temp.faktura(:'firma', 'K119-CAS', '119014', 460000) as f_cast \gset
select pg_temp.pohyb(:'firma', :'u_firma', 100000, '119014', 15) as t_cast1 \gset
select pg_temp.pohyb(:'firma', :'u_firma', 360000, '119014', 30) as t_cast2 \gset
-- Měna (otázka 111): platba v EUR se stejným VS u faktury v Kč, jiná částka;
-- platba BEZ měny se stejným VS a celou částkou u faktury v Kč.
select pg_temp.faktura(:'firma', 'K119-MEN', '119020', 345600) as f_jina_mena \gset
select pg_temp.pohyb(:'firma', :'u_pob', 12000, '119020', 20, 'CZ65 0800 0000 1920 0014 5399', 'banka_api', 'EUR') as t_jina_mena \gset
select pg_temp.faktura(:'firma', 'K119-PBM', '119021', 310000) as f_platba_bez_meny \gset
select pg_temp.pohyb(:'firma', :'u_firma', 310000, '119021', 20, 'CZ65 0800 0000 1920 0014 5399', 'banka_api', '') as t_bez_meny \gset

-- Nezaplaceno: sedící platba je jen u cizí firmy.
select pg_temp.faktura(:'firma', 'K119-NEZ', '119008', 880000) as f_nezapl \gset
select pg_temp.pohyb(:'firma_b', :'u_b', 880000, '119008', 20) as t_b_nez \gset

-- Zvlášť (s platbou, která by jinak seděla).
select pg_temp.faktura(:'firma', 'K119-DUP', '119005', 550000, 'CZK', '19-2000145399/0800',
                       'Duplicitní - zkontrolovat (Ke kontrole úhrady)', 'Dodavatel 119 s.r.o.', true, true) as f_dupl \gset
select pg_temp.pohyb(:'firma', :'u_firma', 550000, '119005', 20) as t_dup \gset
-- Předpona bez čárky nad i a BEZ příznaku duplicity (živý tvar ze staré
-- databáze, otázka 285): skupinu tu určí jen předpona, ne příznak.
select pg_temp.faktura(:'firma', 'K119-DUB', '119022', 570000, 'CZK', '19-2000145399/0800',
                       'Duplicitni - zkontrolovat (Ke kontrole úhrady)', 'Dodavatel 119 s.r.o.', true, false) as f_dupl_bez \gset
select pg_temp.faktura(:'firma', 'K119-UPO', '119006', 660000, 'CZK', '19-2000145399/0800',
                       'Upomínka - zkontrolovat') as f_upom \gset
select pg_temp.pohyb(:'firma', :'u_firma', 660000, '119006', 20) as t_upo \gset
select pg_temp.faktura(:'firma', 'K119-NUL', null, 0, 'CZK', null, 'Ke kontrole úhrady', 'Dodavatel 119 s.r.o.', false) as f_nula \gset
select pg_temp.faktura(:'firma', 'K119-DOB', '119015', -50000) as f_dobropis \gset
-- Živý tvar „Nutná ruční kontrola": bez částky a bez jediného data.
insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, mena, stav)
values (:'firma', 'Neznámý dodavatel', 'K119-RUC', 0, 'CZK', 'Nutná ruční kontrola (nečitelné)') returning id as f_rucni \gset

-- Mimo suchý běh.
select pg_temp.faktura(:'firma', 'K119-ARC', '119016', 90000, 'CZK', '19-2000145399/0800', 'Ke kontrole úhrady',
                       'Dodavatel 119 s.r.o.', true, false, true) as f_archiv \gset
select pg_temp.faktura(:'firma', 'K119-UHR', '119017', 91000, 'CZK', '19-2000145399/0800', 'Uhrazeno') as f_uhrazena \gset
select pg_temp.faktura(:'firma', 'K119-KSC', '119018', 92000, 'CZK', '19-2000145399/0800', 'Ke schválení') as f_ke_schvaleni \gset
select pg_temp.faktura(:'firma', 'K119-ODM', '119019', 93000, 'CZK', '19-2000145399/0800', 'Odmítnuto') as f_odmitnuta \gset

-- Firma B: stejný VS a částka jako jistá faktura A.
select pg_temp.faktura(:'firma_b', 'K119-B1', '119001', 1000000) as f_b \gset

select pg_temp.check('příprava: řádek výpisu potvrzený bankou je jeden a potvrzení ho drží',
  :'t_csv' <> 'žádný'
  and (select count(*) from public.transakce where ucet_id = :'u_firma' and vs = '119010') = 1
  and exists (select 1 from public.transakce_potvrzeni_banky where transakce_id::text = :'t_csv' and externi_id = 'k119-csv'));

-- Zčásti zaplacená: majitelka spáruje první platbu ručně.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select x.stav_faktury as v from public.sparovat_platbu_s_fakturou(:'firma', :'t_cast1', :'f_cast', 100000, null) x \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('příprava: faktura K119-CAS je zčásti zaplacená — naměřeno: ' || :'v',
  :'v' = 'Částečně uhrazeno');

select pg_temp.check('příprava: firemní účet bez pobočky, účet pobočky s pobočkou',
  (select branch_id from public.platebni_ucty where id = :'u_firma') is null
  and (select branch_id from public.platebni_ucty where id = :'u_pob') = :'pob');


\echo ''
\echo '== 1. Katalog: jen čtení a kdo co zavolá ================================='

select pg_temp.check('katalog: funkce suchého běhu jsou STABLE',
  (select bool_and(p.provolatile = 's') and count(*) = 4
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname, p.proname) in (('app', 'uklid_faktur_suchy_beh'), ('app', 'uklid_faktur_suchy_beh_radky'),
                                     ('public', 'uklid_faktur_suchy_beh'), ('app', 'uklid_faktur_jista_platba'))));
select pg_temp.check('katalog: vnitřní funkce úklidu přihlášený ani služba nezavolá',
  not has_function_privilege('authenticated', 'app.uklid_faktur_suchy_beh_radky(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.uklid_faktur_jista_platba(uuid, uuid)', 'execute')
  and not has_function_privilege('service_role', 'app.uklid_faktur_suchy_beh_radky(uuid)', 'execute')
  and not has_function_privilege('service_role', 'app.uklid_faktur_jista_platba(uuid, uuid)', 'execute'));
select pg_temp.check('katalog: anon suchý běh ani hromadné označení nezavolá, přihlášený ano',
  not has_function_privilege('anon', 'public.uklid_faktur_suchy_beh(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.uklid_faktur_oznacit_uhrazene(uuid, uuid[], integer)', 'execute')
  and not has_function_privilege('anon', 'app.uklid_faktur_oznacit_uhrazene(uuid, uuid[], integer)', 'execute')
  and has_function_privilege('authenticated', 'public.uklid_faktur_suchy_beh(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.uklid_faktur_oznacit_uhrazene(uuid, uuid[], integer)', 'execute'));
select pg_temp.check('katalog: app.* úklidu jsou SECURITY DEFINER, public obálky INVOKER, všude prázdná search_path',
  (select bool_and(p.prosecdef = (n.nspname = 'app')) and bool_and(p.proconfig @> array['search_path=""'])
          and count(*) = 6
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('app', 'public') and p.proname like 'uklid\_faktur\_%'));

-- Brána Faktur i Financí za celou firmu, viz komentář v migraci u
-- app.uklid_faktur_suchy_beh: polovinu finance.read dnes chováním shodit
-- nejde, majitel má v aktivním modulu všechna práva. Proto aspoň text
-- SKUTEČNÉ definice v databázi — po všech migracích, takže i po
-- pozdějším create or replace jinou migrací, třeba přepnutí na
-- app.smi_schvalit po kroku 4. Komentáře se nepočítají, mezery se slijí.
-- Jen text: chování po kroku 4 musí ověřit kontrola schvalovatele, který
-- není majitel a má finance.read jen na pobočce.
select coalesce(string_agg(p.proname || '=' || (
         regexp_replace(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g')
           ~ 'if not \(coalesce\(app\.has_access\(p_tenant, ''faktury\.read'', null\), false\) and coalesce\(app\.has_access\(p_tenant, ''finance\.read'', null\), false\)\) then raise exception ''[^'']+'' using errcode = ''insufficient_privilege'''
       )::text, ', ' order by p.proname), 'nic') as v
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and p.proname in ('uklid_faktur_suchy_beh', 'uklid_faktur_oznacit_uhrazene') \gset
select pg_temp.check('katalog: skutečná definice suchého běhu i hromadného označení má v bráně faktury.read i finance.read za celou firmu, jen text — naměřeno: ' || :'v',
  :'v' = 'uklid_faktur_oznacit_uhrazene=true, uklid_faktur_suchy_beh=true');


\echo ''
\echo '== 2. Suchý běh jen majitel =============================================='

-- Zkouška 10: otisk celých tabulek PŘED suchým během.
select pg_temp.otisk() as otisk_pred \gset

set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.check('suchý běh: správce financí a faktur za celou firmu, který není majitel, ho nepustí — 42501',
  pg_temp.spadne_hlaskou(format('select * from public.uklid_faktur_suchy_beh(%L)', :'firma'),
                         '42501', 'Suchý běh úklidu faktur smí pustit jen majitel firmy.'));
select set_config('test.user_id', :'sch', false);
select pg_temp.check('suchý běh: schvalovatelka bez limitu za celou firmu, která není majitelka (krok 4), ho nepustí — 42501 (otázka 264)',
  pg_temp.spadne_hlaskou(format('select * from public.uklid_faktur_suchy_beh(%L)', :'firma'),
                         '42501', 'Suchý běh úklidu faktur smí pustit jen majitel firmy.'));
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('suchý běh: majitel cizí firmy ho na naší firmě nepustí — 42501',
  pg_temp.spadne_hlaskou(format('select * from public.uklid_faktur_suchy_beh(%L)', :'firma'),
                         '42501', 'Suchý běh úklidu faktur smí pustit jen majitel firmy.'));
select coalesce(string_agg(b.cislo_faktury || '=' || b.skupina, ', ' order by b.cislo_faktury), '(nic)') as v
  from public.uklid_faktur_suchy_beh(:'firma_b') b \gset
select pg_temp.check('suchý běh: cizí majitel na své firmě vidí jen její fakturu — naměřeno: ' || :'v',
  :'v' = 'K119-B1=nezaplaceno');
reset role;
select set_config('test.user_id', '', false);

-- Druhá linie místo RLS: modul Finance pozastavený (neuhrazené
-- předplatné) a Faktury, které se stěhují. Majitelka je pořád majitelka
-- (is_owner), RLS by jí ale faktury ani pohyby neukázala.
begin;
update public.tenant_modules set status = 'suspended' where tenant_id = :'firma' and module_key = 'finance';
set role authenticated;
select set_config('test.user_id', :'maj', false);
select app.is_owner(:'firma')::text || '/' || coalesce(app.has_access(:'firma', 'faktury.read', null), false)::text as v_modul_prava,
       pg_temp.spadne_hlaskou(format('select * from public.uklid_faktur_suchy_beh(%L)', :'firma'),
                              '42501', 'Finance nebo Faktury teď pro tuto firmu nejsou dostupné')::text as v_modul_beh,
       pg_temp.oznac(:'firma', array[:'f_jista']::uuid[], 1) as v_modul_ozn \gset
reset role;
rollback;
select set_config('test.user_id', '', false);
select pg_temp.check('suchý běh: modul Finance pozastavený — majitelka je majitelka, ale nic neuvidí — 42501 — naměřeno: ' || :'v_modul_prava' || ' ' || :'v_modul_beh',
  :'v_modul_prava' = 'true/false' and :'v_modul_beh' = 'true');
select pg_temp.check('hromadné označení: modul Finance pozastavený — 42501 s vlastní hláškou — naměřeno: ' || :'v_modul_ozn',
  :'v_modul_ozn' = 'chyba 42501: Finance nebo Faktury teď pro tuto firmu nejsou dostupné (modul vypnutý nebo bez práva za celou firmu) — nic se neoznačilo.');

begin;
update public.faktury_prevod set stav = 'probiha' where tenant_id = :'firma';
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format('select * from public.uklid_faktur_suchy_beh(%L)', :'firma'),
                              '42501', 'Faktury pro tuto firmu nejsou otevřené — suchý běh nejde pustit.')::text as v_prevod_beh,
       pg_temp.oznac(:'firma', array[:'f_jista']::uuid[], 1) as v_prevod_ozn \gset
reset role;
rollback;
select set_config('test.user_id', '', false);
select pg_temp.check('suchý běh: Faktury se stěhují, převod neskončil — 42501 — naměřeno: ' || :'v_prevod_beh',
  :'v_prevod_beh' = 'true');
select pg_temp.check('hromadné označení: Faktury se stěhují — 42501 s vlastní hláškou, ne až z párování — naměřeno: ' || :'v_prevod_ozn',
  :'v_prevod_ozn' = 'chyba 42501: Faktury pro tuto firmu nejsou otevřené (převod neskončil) — nic se neoznačilo.');
select pg_temp.check('po vrácení: modul aktivní a převod dokončený',
  (select status from public.tenant_modules where tenant_id = :'firma' and module_key = 'finance') = 'active'
  and (select stav from public.faktury_prevod where tenant_id = :'firma') = 'dokonceno');

set role authenticated;

-- Majitelka A: výsledek do proměnné (faktura → skupina, důvod, platba…).
select set_config('test.user_id', :'maj', false);
select coalesce(jsonb_object_agg(b.faktura::text, jsonb_build_object(
         'skupina', b.skupina, 'duvod', b.duvod, 'transakce', b.transakce, 'pocet', b.pocet_kandidatu,
         'zbyva', b.zbyva_haleru, 'bez_splatnosti', b.bez_splatnosti)), '{}'::jsonb) as beh,
       count(*) as beh_pocet
  from public.uklid_faktur_suchy_beh(:'firma') b \gset
-- Podpis pro srovnání s dotazem z docs (seřazený podle id faktury).
select coalesce(string_agg(concat_ws('|', b.faktura, b.skupina, coalesce(b.duvod, '-'), coalesce(b.transakce::text, '-'),
                                     b.castka_haleru, b.zbyva_haleru, b.mena, coalesce(b.splatnost::text, '-'),
                                     b.pocet_kandidatu, b.bez_splatnosti::text,
                                     coalesce(b.transakce_datum::text, '-'), coalesce(b.transakce_castka_haleru::text, '-'),
                                     coalesce(b.transakce_mena, '-')),
                           ';' order by b.faktura::text collate "C"), '') as podpis_funkce
  from public.uklid_faktur_suchy_beh(:'firma') b \gset
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 3. Roztřídění ========================================================='

-- Konkrétní kontroly před souhrnnými: rozbití jednoho pravidla má shodit
-- tu svou.
select pg_temp.radek_behu(:'beh', :'f_jista') as v \gset
select pg_temp.check('jisté: VS s úvodní nulou, celá částka, účet v jiném zápisu, z banky na firemní účet bez pobočky — naměřeno: ' || :'v',
  :'v' = 'jiste/vs+castka+ucet/' || :'t_jista' || '/1');
select pg_temp.radek_behu(:'beh', :'f_jista_eur') as v \gset
select pg_temp.check('jisté: EUR faktura a EUR platba na účet pobočky — naměřeno: ' || :'v',
  :'v' = 'jiste/vs+castka+ucet/' || :'t_eur' || '/1');
select pg_temp.radek_behu(:'beh', :'f_jista_csv') as v \gset
select pg_temp.check('jisté: řádek výpisu potvrzený bankou — naměřeno: ' || :'v',
  :'v' = 'jiste/vs+castka+ucet/' || :'t_csv' || '/1');

select pg_temp.radek_behu(:'beh', :'f_souper_platba') as v \gset
select pg_temp.check('pravděpodobné: dvě platby se stejným VS a částkou — jistá není, návrh je bližší ke splatnosti — naměřeno: ' || :'v',
  :'v' = 'pravdepodobne/souper_platba/' || :'t_sp_a' || '/2');
select pg_temp.radek_behu(:'beh', :'f_souper_fa1') || ' + ' || pg_temp.radek_behu(:'beh', :'f_souper_fa2') as v \gset
select pg_temp.check('pravděpodobné: dvě faktury se stejným VS a částkou na jednu platbu — naměřeno: ' || :'v',
  :'v' = 'pravdepodobne/souper_faktura/' || :'t_sf' || '/1 + pravdepodobne/souper_faktura/' || :'t_sf' || '/1');
select pg_temp.radek_behu(:'beh', :'f_prazdna') as v \gset
select pg_temp.check('pravděpodobné: faktura bez měny nikdy jistě — naměřeno: ' || :'v',
  :'v' = 'pravdepodobne/mena_prazdna/' || :'t_pra' || '/1');
select pg_temp.radek_behu(:'beh', :'f_okno') as v \gset
select pg_temp.check('pravděpodobné: platba víc než 90 dní po vystavení — naměřeno: ' || :'v',
  :'v' = 'pravdepodobne/okno/' || :'t_okn' || '/1');
select pg_temp.radek_behu(:'beh', :'f_vypis') as v \gset
select pg_temp.check('pravděpodobné: řádek výpisu bez potvrzení banky — naměřeno: ' || :'v',
  :'v' = 'pravdepodobne/zdroj/' || :'t_vyp' || '/1');
select pg_temp.radek_behu(:'beh', :'f_dodav') as v \gset
select pg_temp.check('pravděpodobné: bez VS — částka a účet dodavatele v okně — naměřeno: ' || :'v',
  :'v' = 'pravdepodobne/castka+dodavatel+okno/' || :'t_dod' || '/1');
select pg_temp.radek_behu(:'beh', :'f_jmeno') as v \gset
select pg_temp.check('pravděpodobné: bez VS a účtu — částka a jméno dodavatele v jiném zápisu — naměřeno: ' || :'v',
  :'v' = 'pravdepodobne/castka+dodavatel+okno/' || :'t_jme' || '/1');
select pg_temp.radek_behu(:'beh', :'f_cast') || ' zbývá ' || coalesce(:'beh'::jsonb -> :'f_cast' ->> 'zbyva', '-') as v \gset
select pg_temp.check('pravděpodobné: zčásti zaplacená — zbývá zbytek a návrh je platba na zbytek — naměřeno: ' || :'v',
  :'v' = 'pravdepodobne/stav/' || :'t_cast2' || '/1 zbývá 360000');
select pg_temp.radek_behu(:'beh', :'f_jina_mena') as v \gset
select pg_temp.check('pravděpodobné: platba v jiné měně se stejným VS, jiná částka — jen návrh — naměřeno: ' || :'v',
  :'v' = 'pravdepodobne/mena/' || :'t_jina_mena' || '/1');
select pg_temp.radek_behu(:'beh', :'f_platba_bez_meny') as v \gset
select pg_temp.check('pravděpodobné: platba bez měny se stejným VS a celou částkou u faktury v Kč nikdy jistě — naměřeno: ' || :'v',
  :'v' = 'pravdepodobne/mena_prazdna/' || :'t_bez_meny' || '/1');

select pg_temp.radek_behu(:'beh', :'f_nezapl') as v \gset
select pg_temp.check('nezaplaceno: platba se stejným VS a částkou u cizí firmy se nepočítá — naměřeno: ' || :'v',
  :'v' = 'nezaplaceno/bez_platby/-/0');

select pg_temp.radek_behu(:'beh', :'f_dupl') as v \gset
select pg_temp.check('zvlášť: duplicita, i když platba sedí — naměřeno: ' || :'v', :'v' = 'duplicita/-/-/0');
select pg_temp.radek_behu(:'beh', :'f_dupl_bez') as v \gset
select pg_temp.check('zvlášť: předpona „Duplicitni…" bez čárky a bez příznaku je duplicita, ne mimo schválené (otázka 285) — naměřeno: ' || :'v',
  :'v' = 'duplicita/-/-/0');
select pg_temp.radek_behu(:'beh', :'f_upom') as v \gset
select pg_temp.check('zvlášť: upomínka, i když platba sedí — naměřeno: ' || :'v', :'v' = 'upominka/-/-/0');
select pg_temp.radek_behu(:'beh', :'f_rucni') as v \gset
select pg_temp.check('zvlášť: „Nutná ruční kontrola" je mimo schválený stav — naměřeno: ' || :'v', :'v' = 'mimo_schvalene/-/-/0');
select pg_temp.radek_behu(:'beh', :'f_nula') as v \gset
select pg_temp.check('zvlášť: částka 0 — naměřeno: ' || :'v', :'v' = 'castka_0/-/-/0');
select pg_temp.radek_behu(:'beh', :'f_dobropis') as v \gset
select pg_temp.check('zvlášť: dobropis — naměřeno: ' || :'v', :'v' = 'dobropis/-/-/0');

select concat_ws(' ', pg_temp.radek_behu(:'beh', :'f_archiv'), pg_temp.radek_behu(:'beh', :'f_uhrazena'),
                 pg_temp.radek_behu(:'beh', :'f_ke_schvaleni'), pg_temp.radek_behu(:'beh', :'f_odmitnuta'),
                 pg_temp.radek_behu(:'beh', :'f_b')) as v \gset
select pg_temp.check('mimo: archivovaná, Uhrazeno, Ke schválení, Odmítnuto ani cizí faktura v suchém běhu nejsou — naměřeno: ' || :'v',
  :'v' = '(není) (není) (není) (není) (není)');

select (select string_agg(k, ',' order by k) from jsonb_object_keys(:'beh'::jsonb) k
         where (:'beh'::jsonb -> k ->> 'bez_splatnosti')::boolean) as v \gset
select pg_temp.check('bez splatnosti (otázka 107): jen ruční kontrola a částka 0',
  :'v' = (select string_agg(x, ',' order by x) from unnest(array[:'f_rucni', :'f_nula']) x));

select (select string_agg(k, ',' order by k) from jsonb_object_keys(:'beh'::jsonb) k
         where :'beh'::jsonb -> k ->> 'skupina' = 'jiste') as v \gset
select pg_temp.check('souhrn: jisté jsou právě tři jisté platby — ne nejednoznačná, duplicita, upomínka ani prázdná měna',
  :'v' = (select string_agg(x, ',' order by x) from unnest(array[:'f_jista', :'f_jista_eur', :'f_jista_csv']) x));
select (select string_agg(s || '=' || n, ' ' order by s)
          from (select v2 ->> 'skupina' as s, count(*) as n
                  from jsonb_each(:'beh'::jsonb) e(k2, v2) group by 1) x) as v \gset
select pg_temp.check('souhrn: 21 otevřených faktur ve všech skupinách — naměřeno: ' || :'v' || ' (' || :'beh_pocet' || ' řádků)',
  :'v' = 'castka_0=1 dobropis=1 duplicita=2 jiste=3 mimo_schvalene=1 nezaplaceno=1 pravdepodobne=11 upominka=1'
  and :'beh_pocet' = '21');


\echo ''
\echo '== 4. Čtecí dotaz z docs ================================================='

-- Jako vlastník databáze (orchestrátor čte bez RLS).
select pg_temp.k119_kontrola() as kontrola \gset
select pg_temp.check('kontrola schématu z docs: po Fázi 0 hlásí PŘIPRAVENO — naměřeno: ' || :'kontrola',
  :'kontrola' like 'PŘIPRAVENO:%');

begin;
alter table public.transakce rename column protiucet to protiucet_k119;
alter table public.transakce_potvrzeni_banky rename to transakce_potvrzeni_banky_k119;
select pg_temp.k119_kontrola() as kontrola_bez \gset
rollback;
select pg_temp.check('kontrola schématu z docs: bez transakce.protiucet a potvrzení banky hlásí CHYBÍ a BLOK 2 nepouštět — naměřeno: ' || :'kontrola_bez',
  :'kontrola_bez' like 'CHYBÍ: transakce.protiucet, transakce_potvrzeni_banky.transakce_id — %'
  and :'kontrola_bez' like '%BLOK 2 NEPOUŠTĚJTE.');
select pg_temp.check('kontrola schématu z docs: po vrácení je sloupec zase na místě',
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'transakce' and column_name = 'protiucet'));

-- Jedna firma.
select set_config('foodtab.uklid_faktur_firma', :'firma', false);
select pg_temp.k119_export() ->> 'druh' as ex_druh,
       pg_temp.k119_export() ->> 'verze' as ex_verze,
       (select string_agg(fi ->> 'tenant_id', ',') from jsonb_array_elements(pg_temp.k119_export() -> 'firmy') fi) as ex_firmy \gset
select coalesce(string_agg(concat_ws('|', r ->> 'faktura', r ->> 'skupina', coalesce(r ->> 'duvod', '-'), coalesce(r ->> 'transakce', '-'),
                                     r ->> 'castka_haleru', r ->> 'zbyva_haleru', r ->> 'mena', coalesce(r ->> 'splatnost', '-'),
                                     r ->> 'pocet_kandidatu', r ->> 'bez_splatnosti',
                                     coalesce(r ->> 'transakce_datum', '-'), coalesce(r ->> 'transakce_castka_haleru', '-'),
                                     coalesce(r ->> 'transakce_mena', '-')),
                           ';' order by (r ->> 'faktura') collate "C"), '') as podpis_docs
  from jsonb_array_elements(pg_temp.k119_export() -> 'firmy') fi
 cross join jsonb_array_elements(fi -> 'radky') r
 where fi ->> 'tenant_id' = :'firma' \gset
select coalesce((select r ->> 'skupina'
                   from jsonb_array_elements(pg_temp.k119_export() -> 'firmy') fi
                  cross join jsonb_array_elements(fi -> 'radky') r
                  where r ->> 'faktura' = :'f_dupl_bez'), '(není)') as docs_dupl_bez \gset
select set_config('foodtab.uklid_faktur_firma', '', false);
select pg_temp.check('čtecí dotaz z docs: předpona „Duplicitni…" bez čárky a bez příznaku je duplicita, ne mimo schválené — naměřeno: ' || :'docs_dupl_bez',
  :'docs_dupl_bez' = 'duplicita');

select pg_temp.check('čtecí dotaz z docs: export druh finance-sucha-uhrada, verze 1 — naměřeno: ' || :'ex_druh' || ' ' || :'ex_verze',
  :'ex_druh' = 'finance-sucha-uhrada' and :'ex_verze' = '1');
select pg_temp.check('čtecí dotaz z docs: s filtrem firmy je v exportu jen ta firma',
  :'ex_firmy' = :'firma');
select pg_temp.check('čtecí dotaz z docs dává nad testovacími daty totéž co app.uklid_faktur_suchy_beh — skupina, důvod, platba, částky, zbývá, kandidáti, splatnost',
  :'podpis_docs' = :'podpis_funkce' and :'podpis_docs' <> '');

-- Bez firmy: žádná data, jen hláška — ne export všech firem.
select pg_temp.k119_export()::text as ex_bez \gset
select pg_temp.check('čtecí dotaz z docs: bez vybrané firmy žádná data, jen hláška — naměřeno: ' || left(:'ex_bez', 160),
  (:'ex_bez'::jsonb ->> 'chyba') like 'Není vybraná firma%'
  and not (:'ex_bez'::jsonb ? 'firmy') and :'ex_bez' not like '%' || :'f_jista' || '%');
select set_config('foodtab.uklid_faktur_firma', '11190000-0000-0000-0000-0000000000ff', false);
select pg_temp.k119_export()::text as ex_neni \gset
select set_config('foodtab.uklid_faktur_firma', '', false);
select pg_temp.check('čtecí dotaz z docs: firma, která v databázi není — žádná data, jen hláška — naměřeno: ' || left(:'ex_neni', 160),
  (:'ex_neni'::jsonb ->> 'chyba') = 'Vybraná firma 11190000-0000-0000-0000-0000000000ff v databázi není.'
  and not (:'ex_neni'::jsonb ? 'firmy'));

-- Soubor docs celý, jak ho pustí orchestrátor (oba bloky, jen čtení).
begin;
select set_config('foodtab.uklid_faktur_firma', :'firma', true);
\ir ../../docs/hlaseni/finance-sucha-uhrada.sql
commit;

select pg_temp.otisk() as otisk_po \gset
select pg_temp.check('zkouška 10: suchý běh — funkce majitele, čtecí dotaz i soubor docs — nezměnil žádný řádek faktury, platby_faktury, transakce, faktury_rucni_uhrady ani audit_log',
  :'otisk_pred' = :'otisk_po');


\echo ''
\echo '== 5. Hromadné označení: odmítnutí ======================================='

-- Živé tvary faktur pro zkoušku 11 (před jakýmkoli označením).
select md5(string_agg(f::text, '|' order by f.id)) as tvary_pred
  from public.faktury f
 where f.id in (:'f_prazdna', :'f_nula', :'f_rucni', :'f_dupl', :'f_upom', :'f_dobropis', :'f_souper_fa1') \gset

set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.oznac(:'firma', array[:'f_jista']::uuid[], 1) as v \gset
select pg_temp.check('hromadné označení: správce financí a faktur, který není majitel — 42501 — naměřeno: ' || :'v',
  :'v' = 'chyba 42501: Hromadně označit faktury jako zaplacené podle banky smí jen majitel firmy.');
select set_config('test.user_id', :'sch', false);
select pg_temp.oznac(:'firma', array[:'f_jista']::uuid[], 1) as v \gset
select pg_temp.check('hromadné označení: schvalovatelka bez limitu za celou firmu, která není majitelka (krok 4) — 42501 (otázka 264) — naměřeno: ' || :'v',
  :'v' = 'chyba 42501: Hromadně označit faktury jako zaplacené podle banky smí jen majitel firmy.');
select set_config('test.user_id', :'cizi', false);
select pg_temp.oznac(:'firma', array[:'f_jista']::uuid[], 1) as v \gset
select pg_temp.check('hromadné označení: majitel cizí firmy na naší firmě — 42501 — naměřeno: ' || :'v',
  :'v' = 'chyba 42501: Hromadně označit faktury jako zaplacené podle banky smí jen majitel firmy.');

select set_config('test.user_id', :'maj', false);
select pg_temp.oznac(:'firma', array[:'f_jista', :'f_jista_eur']::uuid[], 3) as v \gset
select pg_temp.check('hromadné označení: potvrzený počet nesouhlasí — nic — naměřeno: ' || :'v',
  :'v' like 'chyba 23514: Potvrzený počet (3) nesouhlasí s počtem faktur v seznamu (2)%');
-- Menší počet než faktur v seznamu (1 za 2 jisté faktury) se odmítne taky — člověk potvrdil
-- méně, než by se označilo. Bez téhle kontroly by prošla podmínka „jen větší počet je chyba".
select pg_temp.oznac(:'firma', array[:'f_jista', :'f_jista_eur']::uuid[], 1) as v \gset
select pg_temp.check('hromadné označení: potvrzený počet MENŠÍ než faktur v seznamu — nic — naměřeno: ' || :'v',
  :'v' like 'chyba 23514: Potvrzený počet (1) nesouhlasí s počtem faktur v seznamu (2)%');
select pg_temp.oznac(:'firma', array[:'f_jista']::uuid[], null) as v \gset
select pg_temp.check('hromadné označení: bez potvrzeného počtu — nic — naměřeno: ' || :'v',
  :'v' like 'chyba 23514: Potvrzený počet (žádný) nesouhlasí%');
select pg_temp.oznac(:'firma', array[]::uuid[], 0) as v \gset
select pg_temp.check('hromadné označení: prázdný seznam — naměřeno: ' || :'v',
  :'v' like 'chyba 23514: Seznam faktur je prázdný%');
select pg_temp.oznac(:'firma', array[:'f_jista', :'f_jista']::uuid[], 2) || ' + '
       || pg_temp.oznac(:'firma', array[:'f_jista', null]::uuid[], 2) as v \gset
select pg_temp.check('hromadné označení: opakované i prázdné id — nic — naměřeno: ' || :'v',
  :'v' = 'chyba 23514: Seznam faktur obsahuje prázdné nebo opakované id — nic se neoznačilo.'
         || ' + chyba 23514: Seznam faktur obsahuje prázdné nebo opakované id — nic se neoznačilo.');
select pg_temp.oznac(:'firma', (select array_agg(gen_random_uuid()) from generate_series(1, 201)), 201) as v \gset
select pg_temp.check('hromadné označení: víc než 200 faktur najednou — naměřeno: ' || :'v',
  :'v' like 'chyba 23514: Najednou jde označit nejvýš 200 faktur (v seznamu je 201)%');
select string_agg(pg_temp.oznac(:'firma', array[:'f_jista', x]::uuid[], 2), ' | ' order by o) as v
  from unnest(array[:'f_souper_platba', :'f_souper_fa1', :'f_prazdna', :'f_dupl', :'f_upom', :'f_nezapl', :'f_cast', :'f_b', :'f_jina_mena', :'f_platba_bez_meny']::uuid[])
       with ordinality as u(x, o) \gset
select pg_temp.check('hromadné označení: s fakturou, která jistá není, nebo s cizí fakturou — nic — naměřeno: ' || :'v',
  (select bool_and(c like 'chyba 23514: Faktura % už banka jistě nepotvrzuje%') and count(*) = 10
     from unnest(string_to_array(:'v', ' | ')) c));
reset role;
select set_config('test.user_id', '', false);

select pg_temp.otisk() as otisk_odmitnuto \gset
select pg_temp.check('hromadné označení: odmítnutá volání nezměnila žádný řádek',
  :'otisk_odmitnuto' = :'otisk_pred');


\echo ''
\echo '== 6. Hromadné označení majitelkou ======================================='

select count(*) as audit_alok_pred from public.audit_log
 where tenant_id = :'firma' and action = 'finance.platba_alokovana' \gset

set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.oznac(:'firma', array[:'f_jista_eur', :'f_jista']::uuid[], 2) as v \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('hromadné označení: majitelka s potvrzeným počtem označí 2 — naměřeno: ' || :'v', :'v' = '2');

select pg_temp.stav(:'f_jista') || ' / ' || pg_temp.stav(:'f_jista_eur') || ' / ' || pg_temp.stav(:'f_jista_csv') as v \gset
select pg_temp.check('hromadné označení: obě faktury Uhrazeno, jistá faktura mimo seznam beze změny — naměřeno: ' || :'v',
  :'v' = 'Uhrazeno / Uhrazeno / Ke kontrole úhrady');
select pg_temp.check('hromadné označení: přes párování — potvrzené, ručně, potvrdila majitelka, celá částka, jistota 1',
  (select count(*) from public.platby_faktury p
    where p.tenant_id = :'firma' and p.stav = 'potvrzeno' and p.zpusob = 'rucne' and p.potvrdil = :'maj'
      and p.jistota = 1
      and ((p.transakce_id = :'t_jista' and p.faktura = :'f_jista' and p.castka_haleru = 1000000)
           or (p.transakce_id = :'t_eur' and p.faktura = :'f_jista_eur' and p.castka_haleru = 25000))) = 2);
select pg_temp.check('hromadné označení: každé párování má svůj záznam finance.platba_alokovana',
  (select count(*) from public.audit_log
    where tenant_id = :'firma' and action = 'finance.platba_alokovana') = :'audit_alok_pred'::bigint + 2);
select (select concat_ws(';', count(*), max(a.actor_id), max(a.after ->> 'pocet'),
                         max(((a.after -> 'faktury') @> to_jsonb(array[:'f_jista', :'f_jista_eur']))::text),
                         max(((a.after -> 'platby') @> to_jsonb(array[:'t_jista', :'t_eur']))::text))
          from public.audit_log a
         where a.tenant_id = :'firma' and a.action = 'finance.uklid_faktur_uhrazeno') as v \gset
select pg_temp.check('hromadné označení: jeden záznam o dávce — kdo, kolik, faktury a platby — naměřeno: ' || :'v',
  :'v' = '1;' || :'maj' || ';2;true;true');

set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.oznac(:'firma', array[:'f_jista']::uuid[], 1) as v \gset
select pg_temp.check('hromadné označení: podruhé už ne — faktura je spárovaná — naměřeno: ' || :'v',
  :'v' like 'chyba 23514: Faktura % už banka jistě nepotvrzuje%');
select coalesce(string_agg(b.cislo_faktury, ',' order by b.cislo_faktury), '(nic)') as v,
       count(*) as po_pocet
  from public.uklid_faktur_suchy_beh(:'firma') b
 where b.skupina = 'jiste' \gset
select count(*) as po_vse from public.uklid_faktur_suchy_beh(:'firma') \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('suchý běh po označení: zbyla jen nespárovaná jistá faktura, celkem 19 — naměřeno: ' || :'v' || ' / ' || :'po_vse',
  :'v' = 'K119-CSV' and :'po_vse' = '19');


\echo ''
\echo '== 7. Zkouška 11: živé tvary beze změny ================================='

select md5(string_agg(f::text, '|' order by f.id)) as tvary_po
  from public.faktury f
 where f.id in (:'f_prazdna', :'f_nula', :'f_rucni', :'f_dupl', :'f_upom', :'f_dobropis', :'f_souper_fa1') \gset
select pg_temp.check('zkouška 11: živé tvary faktur — prázdná měna, částka 0, bez splatnosti, ruční kontrola, duplicita, upomínka, dobropis — beze změny',
  :'tvary_pred' = :'tvary_po');

\echo ''
\echo '== 8. Zkouška 11: otisk faktur z postupu ================================'

-- Otisk z docs/hlaseni/finance-faze0-zkouska-11.sql (3.2) musí poznat
-- změnu STARÉHO sloupce i posun prázdné hodnoty mezi dvěma sloupci
-- a nesmí se změnit jen proto, že Fáze 0 přidala sloupec. Spouště faktur
-- se při zkoušce vypnou (session_replication_role): jinak by úprava
-- přepsala i zmeneno_kdy a otisk by se změnil, ať počítá cokoli.
-- Seznam sloupců je pevně podle 88935dc: faktury tehdy měly přesně 28
-- sloupců a byly to sloupce 1–28 tabulky (create table v 20261018100000,
-- do 88935dc žádný add ani drop column). Sloupce Fáze 0 mají pořadí
-- (attnum) nad 28 — krok 2 stav_pred_uhradou a cokoli, co přidají další
-- kroky; jejich jména tu schválně nejsou, ať kontrola nezávisí na
-- souběžných větvích. Seznam tedy musí mít 28 sloupců a mezi sloupci
-- mimo seznam (navic) nesmí být žádný s pořadím 1–28 — to chytí
-- vynechaný sloupec kdekoli, i POSLEDNÍ (zmeneno_kdy). Seznam se počítá
-- z výstupu kopie: sloupce tabulky bez navic (chybí-li 0, je to právě
-- seznam). Totéž pro párování, pohyby a kontakty hlídá proti migracím
-- před Fází 0 scripts/finance-sucha-uhrada.test.mjs.
select z.chybi_sloupcu as z11_chybi, z.navic as z11_navic, z.otisk as z11_zaklad from pg_temp.k119_z11_faktury() z \gset
select (select count(*) from pg_attribute a
         where a.attrelid = 'public.faktury'::regclass and a.attnum > 0 and not a.attisdropped)
       - coalesce(cardinality(string_to_array(nullif(:'z11_navic', ''), ', ')), 0) as z11_v_seznamu,
       coalesce((select string_agg(a.attname::text, ', ' order by a.attnum) from pg_attribute a
                  where a.attrelid = 'public.faktury'::regclass and a.attnum between 1 and 28 and not a.attisdropped
                    and a.attname::text = any(string_to_array(:'z11_navic', ', '))), '') as z11_vynechane \gset
select pg_temp.check('zkouška 11, otisk faktur: všechny sloupce z 88935dc jsou na místě a seznam žádný nevynechal — naměřeno: chybí ' || :'z11_chybi' || ', v seznamu ' || :'z11_v_seznamu' || ' sloupců, vynechané z pořadí 1 až 28: ' || coalesce(nullif(:'z11_vynechane', ''), 'žádný') || ', navíc: ' || :'z11_navic',
  :'z11_chybi' = '0' and :'z11_v_seznamu' = '28' and :'z11_vynechane' = '' and :'z11_navic' like '%stav_pred_uhradou%');

begin;
alter table public.faktury add column k119_novy_sloupec text not null default 'nový';
select z.otisk as z11_novy from pg_temp.k119_z11_faktury() z \gset
rollback;
begin;
set local session_replication_role = replica;
update public.faktury set poznamka_kontroly = 'krok119 změna' where id = :'f_jista';
select z.otisk as z11_poznamka from pg_temp.k119_z11_faktury() z \gset
rollback;
begin;
set local session_replication_role = replica;
select (duzp is not null and splatnost is null)::text as z11_posun_pred from public.faktury where id = :'f_nula' \gset
update public.faktury set duzp = null, splatnost = duzp where id = :'f_nula';
select z.otisk as z11_posun from pg_temp.k119_z11_faktury() z \gset
rollback;
select z.otisk as z11_po_vraceni from pg_temp.k119_z11_faktury() z \gset

select pg_temp.check('zkouška 11, otisk faktur: nový sloupec ho nezmění',
  :'z11_novy' = :'z11_zaklad' and :'z11_po_vraceni' = :'z11_zaklad');
select pg_temp.check('zkouška 11, otisk faktur: změna starého sloupce poznámka kontroly ho změní',
  :'z11_poznamka' <> :'z11_zaklad');
select pg_temp.check('zkouška 11, otisk faktur: posun hodnoty z duzp do prázdné splatnosti ho změní',
  :'z11_posun_pred' = 'true' and :'z11_posun' <> :'z11_zaklad');

-- Celý soubor zkoušky 11, jak ho pustí majitel na kopii (jen čtení).
-- Soubor si pásmo nastaví sám na UTC (otisky časových sloupců by jinak
-- závisely na pásmu sezení), proto se pouští ze sezení s JINÝM pásmem.
-- Po něm se pásmo vrátí, jak bylo: runner PGlite jede všechny scénáře
-- jedním spojením a pásmo by se přeneslo do dalších.
select current_setting('TimeZone', true) as z11_pasmo_pred \gset
set timezone = 'Europe/Prague';
\ir ../../docs/hlaseni/finance-faze0-zkouska-11.sql
select current_setting('TimeZone', true) as z11_pasmo_po \gset
set timezone = :'z11_pasmo_pred';
select pg_temp.check('zkouška 11: soubor si sám nastaví pásmo UTC, i ze sezení s jiným pásmem — naměřeno: ' || :'z11_pasmo_po',
  :'z11_pasmo_po' = 'UTC');

\echo ''
\echo '== KROK 119 HOTOV ========================================'
