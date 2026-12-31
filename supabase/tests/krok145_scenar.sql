-- Scénář pro krok 145 — Lidé → Archiv: přesun nesmí rozbít, co běží.
--
-- Pokrývá 20261208100000_lide_archiv.sql (zadání majitele 2. 12. 2026:
-- „při vymazání zaměstnance z registru se člověk odebral i ze seznamu
-- lidé, přesunul bych ho do archivu"). Archiv je `employees.deleted_at`;
-- migrace přidává jen spoušť `app.hlida_archivaci`, která přesun
-- odmítne, dokud má člověk naplánovanou směnu, která ještě nezačala,
-- nebo otevřený příchod. Co se z toho ukáže v Lidech a v Archivu,
-- hlídá scripts/lide-archiv.test.mjs.
--
-- Číslo 145: 144 má otevřená PR #197 (místo konání akce). Vlastní
-- firmy, na datech předchozích scénářů nezávisí:
--   node scripts/scenare-pglite.mjs krok145_scenar
--
-- ---------------------------------------------------------------------
-- CO SE TU HLÍDÁ
--
--  0. Katalog: spoušť BEFORE UPDATE OF deleted_at, obě funkce definer
--     s prázdnou search_path, nevolá je přihlášený ani anon.
--  1. Budoucí směny: brání; zrušená ani minulá ne; počet a první den
--     v hlášce; pásmo POBOČKY (Honolulu: za 2 h brání, Tokio: před 2 h
--     ne — v UTC by obojí vyšlo naopak).
--  2. Otevřený příchod: brání; uzavřený ne; stornovaný odchod příchod
--     NEuzavře; stornovaný příchod nebrání; starší než okno Neukončených
--     (31 dní) nebrání.
--  3. Odmítá se i majiteli přímým zápisem (PATCH přes API) a i bez
--     přihlášeného (servisní klíč) — a nic se nezmění: záznam živý,
--     členství aktivní.
--  4. Povolený přesun: záznam v Archivu, členství pozastavené, směny,
--     docházka, PIN a výběr u rezervací NEDOTČENÉ (nic se nesmaže).
--  5. Vrácení z Archivu (deleted_at zpět na NULL) spouští nehlídá:
--     člověk je zpátky, členství aktivní, výběr u rezervací pořád jeho.
--  6. Po vyřešení (směna zrušená) přesun projde.
--  7. Tvrdé smazání záznamu přihlášený neudělá (grant) — Archiv je
--     jediná cesta ven z Lidí.
--
-- POZOR NA PGLITE: superuživatel, RLS se z velké části neuplatní.
-- Spoušť je ale nad tabulkou a běží pod kýmkoli, takže se tu měří
-- i pod `set role authenticated`. Rozhoduje běh proti PostgreSQL 16.

\set ON_ERROR_STOP on

create or replace function pg_temp.check(p_name text, p_ok boolean)
returns void language plpgsql as $$
begin
  if p_ok then raise notice '  OK    %', p_name;
  else raise exception 'SELHALO: %', p_name; end if;
end $$;

-- Příkaz, který MÁ spadnout s daným stavem a kusem hlášky.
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

-- Příkaz, který MÁ projít — jako kontrola, ne holý příkaz: rozbití
-- jinak shodí scénář uprostřed a z výpisu není poznat, co přestalo platit.
create or replace function pg_temp.projde(p_sql text)
returns boolean language plpgsql as $$
begin
  execute p_sql;
  return true;
exception when others then
  raise notice '  (neprošlo: % %)', sqlstate, sqlerrm;
  return false;
end $$;

-- Jen chyba GRANTU, ne jakákoli 42501 (tentýž kód hlásí RLS i spouště).
create or replace function pg_temp.spadne_pravem(p_sql text)
returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when insufficient_privilege then
  return sqlerrm like 'permission denied%';
end $$;

-- Přesun do Archivu jako jeden příkaz (v textu, ať ho jde poslat do
-- kontrol výš). Hodnota je skutečný okamžik, jako z aplikace.
create or replace function pg_temp.do_archivu(p_employee uuid)
returns text language sql as $$
  select format('update public.employees set deleted_at = now() where id = %L', p_employee)
$$;

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== Příprava ================================================='
-- =====================================================================

insert into auth.users (id, email, raw_user_meta_data) values
  ('14514500-0000-4000-8000-000000000001', 'majitel145@foodtab.cz', '{"full_name":"Majitel Stočtyřicetpět"}'),
  ('14514500-0000-4000-8000-000000000002', 'volny145@foodtab.cz',   '{"full_name":"Volný Stočtyřicetpět"}');

\set u_majitel 14514500-0000-4000-8000-000000000001
\set u_volny 14514500-0000-4000-8000-000000000002

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select app.create_tenant('Krok145 Archiv s.r.o.', 'Majitel Stočtyřicetpět') as firma \gset
reset role;
select set_config('test.user_id', '', false);

-- Pobočky: domácí (pásmo firmy), Honolulu (UTC−10) a Tokio (UTC+9).
-- Daleko od UTC schválně: pojistka, která by pásmo pobočky přehlédla,
-- tu vyjde opačně, ne jen o hodinu vedle.
insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok145 Doma', 'krok145-doma') returning id as pob \gset
insert into public.branches (tenant_id, name, slug, timezone)
values (:'firma', 'Krok145 Honolulu', 'krok145-honolulu', 'Pacific/Honolulu') returning id as pob_hnl \gset
insert into public.branches (tenant_id, name, slug, timezone)
values (:'firma', 'Krok145 Tokio', 'krok145-tokio', 'Asia/Tokyo') returning id as pob_tyo \gset

insert into public.employees (tenant_id, branch_id, user_id, full_name) values
  (:'firma', :'pob',     :'u_volny', 'Volný Stočtyřicetpět'),
  (:'firma', :'pob',     null,       'Směna Stočtyřicetpět'),
  (:'firma', :'pob',     null,       'Dvě Směny Stočtyřicetpět'),
  (:'firma', :'pob',     null,       'Zrušená Stočtyřicetpět'),
  (:'firma', :'pob',     null,       'Minulá Stočtyřicetpět'),
  (:'firma', :'pob_hnl', null,       'Honolulu Stočtyřicetpět'),
  (:'firma', :'pob_tyo', null,       'Tokio Stočtyřicetpět'),
  (:'firma', :'pob',     null,       'Příchod Stočtyřicetpět'),
  (:'firma', :'pob',     null,       'Uzavřený Stočtyřicetpět'),
  (:'firma', :'pob',     null,       'Storno Odchodu Stočtyřicetpět'),
  (:'firma', :'pob',     null,       'Storno Příchodu Stočtyřicetpět'),
  (:'firma', :'pob',     null,       'Starý Příchod Stočtyřicetpět');

select max(id::text) filter (where full_name = 'Volný Stočtyřicetpět')           as volny,
       max(id::text) filter (where full_name = 'Směna Stočtyřicetpět')           as smena,
       max(id::text) filter (where full_name = 'Dvě Směny Stočtyřicetpět')       as dve,
       max(id::text) filter (where full_name = 'Zrušená Stočtyřicetpět')         as zrusena,
       max(id::text) filter (where full_name = 'Minulá Stočtyřicetpět')          as minula,
       max(id::text) filter (where full_name = 'Honolulu Stočtyřicetpět')        as hnl,
       max(id::text) filter (where full_name = 'Tokio Stočtyřicetpět')           as tyo,
       max(id::text) filter (where full_name = 'Příchod Stočtyřicetpět')         as prichod,
       max(id::text) filter (where full_name = 'Uzavřený Stočtyřicetpět')        as uzavreny,
       max(id::text) filter (where full_name = 'Storno Odchodu Stočtyřicetpět')  as st_odchod,
       max(id::text) filter (where full_name = 'Storno Příchodu Stočtyřicetpět') as st_prichod,
       max(id::text) filter (where full_name = 'Starý Příchod Stočtyřicetpět')   as stary,
       max(id::text) filter (where je_majitel)                                    as majitel
from public.employees where tenant_id = :'firma' \gset

insert into public.memberships (tenant_id, user_id, role_id, scope, status)
values (:'firma', :'u_volny', null, 'branch', 'active');

-- Dny v pásmu domácí pobočky (pásmo firmy).
select app.business_date(:'pob', now())                as dnes,
       app.business_date(:'pob', now()) + 3            as za3,
       app.business_date(:'pob', now()) + 5            as za5,
       app.business_date(:'pob', now()) - 3            as pred3,
       app.business_date(:'pob', now()) - 1            as vcera,
       app.business_date(:'pob', now()) - 40           as pred40 \gset

-- Místní „teď ± 2 h" na vzdálených pobočkách.
select (now() at time zone 'Pacific/Honolulu' + interval '2 hours')::date as hnl_den,
       (now() at time zone 'Pacific/Honolulu' + interval '2 hours')::time as hnl_cas,
       (now() at time zone 'Asia/Tokyo' - interval '2 hours')::date       as tyo_den,
       (now() at time zone 'Asia/Tokyo' - interval '2 hours')::time       as tyo_cas \gset

insert into public.shifts (tenant_id, branch_id, employee_id, shift_date, starts_at, ends_at, status) values
  (:'firma', :'pob',     :'smena',   :'za3',     '10:00', '18:00', 'planned'),
  (:'firma', :'pob',     :'dve',     :'za5',     '10:00', '18:00', 'confirmed'),
  (:'firma', :'pob',     :'dve',     :'za3',     '12:00', '20:00', 'planned'),
  (:'firma', :'pob',     :'zrusena', :'za3',     '10:00', '18:00', 'cancelled'),
  (:'firma', :'pob',     :'minula',  :'pred3',   '10:00', '18:00', 'planned'),
  (:'firma', :'pob_hnl', :'hnl',     :'hnl_den', :'hnl_cas', '23:59', 'planned'),
  (:'firma', :'pob_tyo', :'tyo',     :'tyo_den', :'tyo_cas', '23:59', 'planned'),
  -- Volný má jen minulou směnu: po přesunu se na ní ověří, že zůstala.
  (:'firma', :'pob',     :'volny',   :'pred3',   '08:00', '12:00', 'confirmed');

-- Docházka. Provozní den se zadává rovnou (spoušť ho jinak dopočítá
-- z okamžiku a hranice dne by z testu dělala loterii).
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, occurred_at, business_date, stornovano_kdy) values
  (:'firma', :'pob', :'prichod',    'in',  now() - interval '26 hours', :'vcera',  null),
  (:'firma', :'pob', :'uzavreny',   'in',  now() - interval '26 hours', :'vcera',  null),
  (:'firma', :'pob', :'uzavreny',   'out', now() - interval '25 hours', :'vcera',  null),
  (:'firma', :'pob', :'st_odchod',  'in',  now() - interval '26 hours', :'vcera',  null),
  (:'firma', :'pob', :'st_odchod',  'out', now() - interval '25 hours', :'vcera',  now()),
  (:'firma', :'pob', :'st_prichod', 'in',  now() - interval '26 hours', :'vcera',  now()),
  (:'firma', :'pob', :'stary',      'in',  now() - interval '40 days',  :'pred40', null),
  (:'firma', :'pob', :'volny',      'in',  now() - interval '74 hours', :'pred3',  null),
  (:'firma', :'pob', :'volny',      'out', now() - interval '70 hours', :'pred3',  null);

-- Volný: PIN a výběr u rezervací — po přesunu musí zůstat.
insert into public.employee_pins (employee_id, tenant_id, sul, otisk)
values (:'volny', :'firma', 'krok145-sul', 'krok145-otisk');
insert into public.rezervace_upozorneni (tenant_id, branch_id, employee_id, souhrn)
values (:'firma', :'pob', :'volny', true);


-- =====================================================================
\echo '== 0. Katalog ==============================================='
-- =====================================================================

select pg_temp.check('spoušť trg_hlida_archivaci je BEFORE UPDATE OF deleted_at na employees',
  exists (select 1 from pg_trigger tg
           where tg.tgrelid = 'public.employees'::regclass
             and tg.tgname = 'trg_hlida_archivaci'
             and tg.tgfoid = 'app.hlida_archivaci()'::regprocedure
             and (tg.tgtype & 2) = 2      -- BEFORE
             and (tg.tgtype & 16) = 16    -- UPDATE
             and tg.tgattr::text = (select attnum::text from pg_attribute
                                     where attrelid = 'public.employees'::regclass
                                       and attname = 'deleted_at')));
select pg_temp.check('obě funkce: security definer s prázdnou search_path',
  (select count(*) from pg_proc
    where oid in ('app.hlida_archivaci()'::regprocedure,
                  'app.co_by_viselo_po_archivaci(uuid)'::regprocedure)
      and prosecdef and proconfig = array['search_path=""']) = 2);
select pg_temp.check('nevolá je přihlášený ani anon (ven by šly počty cizích směn)',
  not has_function_privilege('authenticated', 'app.co_by_viselo_po_archivaci(uuid)', 'execute')
  and not has_function_privilege('anon', 'app.co_by_viselo_po_archivaci(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.hlida_archivaci()', 'execute'));


-- =====================================================================
\echo '== 1. Budoucí směny ========================================='
-- =====================================================================

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);

select pg_temp.check('naplánovaná směna za 3 dny brání přesunu — hláška s počtem, dnem a radou',
  pg_temp.spadne_hlaskou(pg_temp.do_archivu(:'smena'), '23514',
    'má naplánované směny, které ještě neproběhly (1, první '
    || to_char(:'za3'::date, 'FMDD. FMMM. YYYY') || '). Nejdřív je v Rozpisu přeřaďte'));
select pg_temp.check('dvě směny: v hlášce 2 a PRVNÍ den, ne ten dřív zapsaný',
  pg_temp.spadne_hlaskou(pg_temp.do_archivu(:'dve'), '23514',
    '(2, první ' || to_char(:'za3'::date, 'FMDD. FMMM. YYYY') || ')'));
select pg_temp.check('zrušená budoucí směna nebrání',
  pg_temp.projde(pg_temp.do_archivu(:'zrusena')));
select pg_temp.check('minulá směna nebrání',
  pg_temp.projde(pg_temp.do_archivu(:'minula')));
select pg_temp.check('pásmo pobočky: v Honolulu začíná za 2 h → brání (v UTC by už „proběhla")',
  pg_temp.spadne_hlaskou(pg_temp.do_archivu(:'hnl'), '23514', 'má naplánované směny'));
select pg_temp.check('pásmo pobočky: v Tokiu začala před 2 h → nebrání (v UTC by byla „za 7 h")',
  pg_temp.projde(pg_temp.do_archivu(:'tyo')));


-- =====================================================================
\echo '== 2. Otevřený příchod ======================================'
-- =====================================================================

select pg_temp.check('včerejší příchod bez odchodu brání — hláška s dnem a radou',
  pg_temp.spadne_hlaskou(pg_temp.do_archivu(:'prichod'), '23514',
    'má neukončený příchod (provozní den ' || to_char(:'vcera'::date, 'FMDD. FMMM. YYYY')
    || '). Nejdřív mu v Docházce doplňte odchod'));
select pg_temp.check('příchod s odchodem nebrání',
  pg_temp.projde(pg_temp.do_archivu(:'uzavreny')));
select pg_temp.check('STORNOVANÝ odchod příchod neuzavře → brání',
  pg_temp.spadne_hlaskou(pg_temp.do_archivu(:'st_odchod'), '23514', 'má neukončený příchod'));
select pg_temp.check('stornovaný příchod nebrání',
  pg_temp.projde(pg_temp.do_archivu(:'st_prichod')));
select pg_temp.check('příchod starší než okno Neukončených (40 dní) nebrání',
  pg_temp.projde(pg_temp.do_archivu(:'stary')));


-- =====================================================================
\echo '== 3. Odmítnuto znamená beze změny =========================='
-- =====================================================================

reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('odmítnutí lidé jsou dál živí (směna, dvě směny, Honolulu, příchod, storno odchodu)',
  (select count(*) from public.employees
    where id in (:'smena', :'dve', :'hnl', :'prichod', :'st_odchod')
      and deleted_at is null) = 5);
select pg_temp.check('… a povolení jsou v Archivu (zrušená, minulá, Tokio, uzavřený, storno příchodu, starý)',
  (select count(*) from public.employees
    where id in (:'zrusena', :'minula', :'tyo', :'uzavreny', :'st_prichod', :'stary')
      and deleted_at is not null) = 6);
select pg_temp.check('bez přihlášeného (servisní klíč) se odmítá taky',
  pg_temp.spadne_hlaskou(pg_temp.do_archivu(:'smena'), '23514', 'má naplánované směny'));


-- =====================================================================
\echo '== 4. Povolený přesun: nic se nesmaže ======================='
-- =====================================================================

select count(*) as smen_volny_pred from public.shifts where employee_id = :'volny' \gset
select count(*) as dochazky_volny_pred from public.attendance_events where employee_id = :'volny' \gset
select count(*) as pinu_volny_pred from public.employee_pins where employee_id = :'volny' \gset

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select pg_temp.check('majitel přesune do Archivu člověka bez budoucích směn a otevřeného příchodu',
  pg_temp.projde(pg_temp.do_archivu(:'volny')));
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('člověk je v Archivu (deleted_at vyplněné), řádek existuje',
  exists (select 1 from public.employees where id = :'volny' and deleted_at is not null));
select pg_temp.check('členství je pozastavené (spoušť členství běží i s pojistkou před sebou)',
  (select status from public.memberships where tenant_id = :'firma' and user_id = :'u_volny') = 'suspended');
select pg_temp.check('směny i docházka zůstaly — nic se nesmazalo',
  (select count(*) from public.shifts where employee_id = :'volny') = :smen_volny_pred
  and (select count(*) from public.attendance_events where employee_id = :'volny') = :dochazky_volny_pred
  and :smen_volny_pred = 1 and :dochazky_volny_pred = 2);
select pg_temp.check('PIN i výběr u rezervací zůstaly (po vrácení se vrátí samy)',
  (select count(*) from public.employee_pins where employee_id = :'volny') = :pinu_volny_pred
  and :pinu_volny_pred = 1
  and exists (select 1 from public.rezervace_upozorneni where employee_id = :'volny' and souhrn));


-- =====================================================================
\echo '== 5. Vrácení z Archivu ====================================='
-- =====================================================================

-- Vrácení teď přidá budoucí směnu — kdyby pojistka hlídala i vrácení,
-- spadlo by to tady.
insert into public.shifts (tenant_id, branch_id, employee_id, shift_date, starts_at, ends_at, status)
values (:'firma', :'pob', :'volny', :'za5', '09:00', '11:00', 'planned');

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select pg_temp.check('majitel vrátí člověka z Archivu (pojistka vrácení nehlídá)',
  pg_temp.projde(format('update public.employees set deleted_at = null where id = %L', :'volny')));
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('… je zpátky živý a členství je zase aktivní',
  exists (select 1 from public.employees where id = :'volny' and deleted_at is null)
  and (select status from public.memberships where tenant_id = :'firma' and user_id = :'u_volny') = 'active');
select pg_temp.check('… výběr u rezervací je pořád jeho',
  exists (select 1 from public.rezervace_upozorneni where employee_id = :'volny' and souhrn));


-- =====================================================================
\echo '== 6. Po vyřešení přesun projde ============================='
-- =====================================================================

update public.shifts set status = 'cancelled' where employee_id = :'smena';
set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select pg_temp.check('směna zrušená v Rozpisu → přesun do Archivu projde',
  pg_temp.projde(pg_temp.do_archivu(:'smena')));


-- =====================================================================
\echo '== 7. Tvrdé smazání ========================================='
-- =====================================================================

select pg_temp.check('přihlášený záznam v Lidech tvrdě NESMAŽE (grant) — jediná cesta ven je Archiv',
  pg_temp.spadne_pravem(format('delete from public.employees where id = %L', :'prichod')));

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
-- ÚKLID — run.sh na konci porovnává počty řádků; firma krok145 zůstává
-- jako u ostatních scénářů (cizí klíče z ní mažou kaskádou jen jinde).
-- =====================================================================

\echo '== KROK 145 HOTOV ============================================'
