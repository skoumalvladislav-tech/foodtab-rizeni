-- Scénář pro krok 131 — zálohu jde vyplatit i majiteli bez pobočky.
--
-- Pokrývá 20261201110000_zaloha_i_majiteli.sql: app.patri_k_zaloze
-- (rozhodnutí majitele 29. 11. 2026, otázka 291: „beru si zálohy přes
-- foodtab").
--
-- Číslo 131, ne 111: řadu 111–119 si rozebrala rozpracovaná Finance
-- Fáze 0. Stojí na VLASTNÍ firmě, na datech předchozích scénářů nezávisí:
--   node scripts/scenare-pglite.mjs krok131_scenar
--
-- ---------------------------------------------------------------------
-- CO SE TU HLÍDÁ
--
--  1. Majitel bez pobočky a bez směny: v nabídce „Komu" pobočky A je
--     (jako bez_pobocky) a výplata mu projde — zaúčtovaná na A.
--  2. Co se NEMĚNÍ: člověk bez pobočky, který majitelem není, v nabídce
--     je dál; kdo má domovskou B a na A směnu nemá, v nabídce A není
--     a výplata mu spadne na „nepracuje"; majitel CIZÍ firmy (taky bez
--     pobočky) v nabídce není a výplata spadne na „nepatří téhle firmě".
--
-- Pravidlo je na JEDNOM místě (app.patri_k_zaloze) a volá ho nabídka
-- i výplata — proto se každá věc zkouší na obou. Výjimky s HLÁŠKOU, ne
-- jen kódem (vzor krok57).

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
  return sqlstate = p_stav and sqlerrm like '%' || p_hlaska || '%';
end $$;

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== Příprava ================================================='
-- =====================================================================

insert into auth.users (id, email, raw_user_meta_data) values
  ('13113100-0000-0000-0000-000000000001', 'majitel131@foodtab.cz', '{"full_name":"Majitel Stotřicetjedna"}'),
  ('13113100-0000-0000-0000-000000000009', 'cizi131@jinafirma.cz',  '{"full_name":"Cizí Stotřicetjedna"}');

\set u_majitel 13113100-0000-0000-0000-000000000001
\set u_cizi 13113100-0000-0000-0000-000000000009

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select app.create_tenant('Krok131 Zálohy s.r.o.', 'Majitel Stotřicetjedna') as firma \gset
select set_config('test.user_id', :'u_cizi', false);
select app.create_tenant('Krok131 Cizí s.r.o.', 'Cizí Stotřicetjedna') as cizi_firma \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok131 A', 'krok131-a') returning id as pob_a \gset
insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok131 B', 'krok131-b') returning id as pob_b \gset

select id as majitel from public.employees where tenant_id = :'firma' and je_majitel \gset
select id as cizi_majitel from public.employees where tenant_id = :'cizi_firma' and je_majitel \gset

insert into public.employees (tenant_id, branch_id, full_name, employment_type)
values (:'firma', null, 'Celofiremní Stotřicetjedna', 'hpp')
returning id as celofiremni \gset
insert into public.employees (tenant_id, branch_id, full_name, employment_type)
values (:'firma', :'pob_b', 'Bára Stotřicetjedna', 'hpp')
returning id as bara \gset

select pg_temp.check('příprava: majitel z create_tenant je bez pobočky a je_majitel',
  exists (select 1 from public.employees e
           where e.id = :'majitel' and e.je_majitel and e.branch_id is null));


-- =====================================================================
\echo '== 1. Majitel bez pobočky ==================================='
-- =====================================================================

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);

select pg_temp.check('majitel bez pobočky a bez směny je v nabídce A jako bez_pobocky',
  exists (select 1 from public.lide_pro_zalohy(:'firma', :'pob_a',
                          current_date - 7, current_date + 7) l
          where l.employee_id = :'majitel' and l.bez_pobocky and not l.domovska));

select zaloha as zal_majitel from public.vyplatit_zalohu(
  :'firma', :'majitel', 10000, 'krok131 majitel', :'pob_a') \gset

reset role;

select pg_temp.check('výplata majiteli prošla: 100 Kč na pobočce A',
  exists (select 1 from public.advances a
           where a.id = :'zal_majitel'
             and a.employee_id = :'majitel'
             and a.branch_id = :'pob_a'::uuid
             and a.castka_haleru = 10000));


-- =====================================================================
\echo '== 2. Co se nemění =========================================='
-- =====================================================================

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);

select pg_temp.check('člověk bez pobočky (ne majitel) je v nabídce A dál',
  exists (select 1 from public.lide_pro_zalohy(:'firma', :'pob_a',
                          current_date - 7, current_date + 7) l
          where l.employee_id = :'celofiremni' and l.bez_pobocky));

select pg_temp.check('domovská B bez směny na A: v nabídce A NENÍ',
  not exists (select 1 from public.lide_pro_zalohy(:'firma', :'pob_a',
                              current_date - 7, current_date + 7) l
              where l.employee_id = :'bara'));

select pg_temp.check('důkaz: na své B Bára v nabídce je',
  exists (select 1 from public.lide_pro_zalohy(:'firma', :'pob_b',
                          current_date - 7, current_date + 7) l
          where l.employee_id = :'bara' and l.domovska));

select pg_temp.check('výplata Báře na A spadne na „nepracuje"',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu(%L, %L, 10000, %L, %L)',
    :'firma', :'bara', 'krok131 bara', :'pob_a'),
    '23514', 'na téhle pobočce nepracuje'));

select pg_temp.check('majitel CIZÍ firmy (bez pobočky) v nabídce A není',
  not exists (select 1 from public.lide_pro_zalohy(:'firma', :'pob_a',
                              current_date - 7, current_date + 7) l
              where l.employee_id = :'cizi_majitel'));

select pg_temp.check('výplata majiteli CIZÍ firmy spadne na „nepatří téhle firmě"',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu(%L, %L, 10000, %L, %L)',
    :'firma', :'cizi_majitel', 'krok131 cizi', :'pob_a'),
    'P0002', 'nepatří téhle firmě'));

reset role;
select set_config('test.user_id', '', false);

-- Záloha majitele zůstává: drží ji cizí klíč u zaměstnance a firma je
-- vlastní, počty ostatních scénářů nemění (vzor krok63).

\echo '== KROK 131 HOTOV ============================================'
