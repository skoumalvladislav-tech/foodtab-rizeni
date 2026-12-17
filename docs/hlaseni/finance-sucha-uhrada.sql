-- =====================================================================
-- Finance Fáze 0, krok 9 — SUCHÝ BĚH úklidu starých faktur (jen čtení)
-- =====================================================================
--
-- !!! CÍLÍ NA SCHÉMA PO NASAZENÍ FÁZE 0 !!!
-- Ostrá databáze je dnes (25. 11. 2026) na 88935dc: NEMÁ sloupec
-- transakce.protiucet ani tabulky transakce_potvrzeni_banky
-- a faktury_rucni_uhrady (kroky 1 a 2 Fáze 0) a banka v ní nemá žádný
-- pohyb. Proto má soubor DVA bloky:
--
--   BLOK 1 — kontrola schématu. Vrátí jeden řádek: „PŘIPRAVENO", nebo
--            „CHYBÍ: …" se seznamem toho, co v databázi není. Když hlásí
--            CHYBÍ, BLOK 2 NEPOUŠTĚJ — spadl by na neexistujícím sloupci.
--   BLOK 2 — suchý běh. Vrátí jeden řádek se sloupcem `export` (JSON).
--            Ten se uloží do souboru a převede na hlášení:
--              node scripts/finance-sucha-uhrada.mjs export.json
--            → docs/hlaseni/finance-sucha-uhrada-RRRR-MM-DD.md
--
-- Co dotaz dělá: rozdělí OTEVŘENÉ faktury (nearchivované, ne Uhrazeno /
-- Ke schválení / Odmítnuto — jako „Otevřeno k úhradě" ve Fakturách) na
--   jiste          — banka potvrzuje úhradu: jistá shoda kroku 2 (VS bez
--                    úvodních nul + přesná částka v téže VYPLNĚNÉ měně +
--                    stejný platný IBAN dodavatele + pohyb z banky nebo
--                    řádek výpisu potvrzený bankou + platba 30 dní před
--                    až 90 dní po vystavení + jednoznačně: žádná jiná
--                    faktura ani platba se stejným VS a částkou, platba
--                    nevrácená, dvojice nezamítnutá);
--   pravdepodobne  — návrh ke kontrole člověkem (důvod = proč to není
--                    jistá shoda), nebo stejná částka a dodavatel v okně
--                    kolem splatnosti;
--   nezaplaceno    — banka žádnou odpovídající platbu nemá;
-- a zvlášť duplicita, upominka, mimo_schvalene (např. „Nutná ruční
-- kontrola (…)"), castka_0 a dobropis. U každé faktury i bez_splatnosti.
--
-- Pravidla jsou PŘESNĚ jako v databázových funkcích Fáze 0
-- (app.posoudit_jistou_shodu, app.normalizovat_ucet, app.uhrazeno_faktury,
-- app.uklid_faktur_suchy_beh_radky), jen napsaná přímo v SQL — dotaz
-- žádnou funkci Fáze 0 nepotřebuje. Že dávají totéž, ověřuje scénář
-- supabase/tests/krok119_scenar.sql nad testovacími daty (BLOK 2 je tam
-- zkopírovaný mezi značkami; shodu kopie s tímhle souborem hlídá
-- scripts/finance-sucha-uhrada.test.mjs). Když se pravidla v migracích
-- změní, musí se změnit i tady.
--
-- JEN ČTENÍ: žádný zápis, žádná funkce, žádná dočasná tabulka. Bez okna
-- 180 dní automatiky (staré faktury taky).
--
-- FIRMA JE POVINNÁ. Dotaz vždy vezme JEDNU firmu, vybranou proměnnou
-- foodtab.uklid_faktur_firma. Bez ní (nebo s firmou, která v databázi
-- není) BLOK 2 nevrátí žádná data, jen export s polem „chyba" — a skript
-- hlášení ho odmítne. Proměnnou nastavit V TÉŽE TRANSAKCI jako BLOK 2
-- (set_config(…, true) platí jen do konce transakce):
--   * psql — vše jako jedna transakce (-1):
--       psql "<připojení>" -1 -v ON_ERROR_STOP=1 -X -A -t ^
--         -c "select set_config('foodtab.uklid_faktur_firma', '<uuid firmy>', true)" ^
--         -f docs/hlaseni/finance-sucha-uhrada.sql
--   * SQL editor nebo jiný nástroj, který pošle celý text najednou: na
--     začátek dát
--       select set_config('foodtab.uklid_faktur_firma', '<uuid firmy>', true);
--     a pustit všechno jedním během.
-- Nikdy ne `set …` na celé spojení — přes sdílený pooler by zůstalo
-- viset pro dalšího.
--
-- Hlášení (.md) z exportu obsahuje ostrá data té jedné firmy (dodavatelé,
-- čísla faktur, VS, částky, platby) — patří jen do soukromého repozitáře
-- a jen té firmy, nikam dál.
--
-- Jak se pouští (ostrá DB, jen čtení): pustí orchestrátor sám. NE z appky,
-- NE jako součást migrace.


-- ---------------------------------------------------------------------
-- BLOK 1 — kontrola schématu (Fáze 0 nasazená?)
-- ---------------------------------------------------------------------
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
;


-- ---------------------------------------------------------------------
-- BLOK 2 — suchý běh (jeden řádek, sloupec `export` = JSON)
-- ---------------------------------------------------------------------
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
;
