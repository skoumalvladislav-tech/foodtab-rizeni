-- Scénář pro krok 130 — Zaměstnanci → Docházka: přehled po lidech.
--
-- Pokrývá 20261201100000_dochazka_po_lidech.sql: public.dochazka_po_lidech
-- (rozdělení Docházky 29. 11. 2026, otázka 293).
--
-- Číslo 130, ne 111: řadu 111–119 si rozebrala rozpracovaná Finance
-- Fáze 0 (větve finance-faze0, -k4, -k5678, -k9) a mohou přibýt další.
--
-- Stojí na VLASTNÍCH dvou firmách (naše a cizí) a na datech předchozích
-- scénářů nezávisí. Dá se pustit i samotný:
--   node scripts/scenare-pglite.mjs krok130_scenar
--
-- Měsíc je pevný a minulý (březen 2026). Na „teď" stojí jen oddíl 4
-- (otevřený příchod právě teď = v práci, ne neukončený).
--
-- ---------------------------------------------------------------------
-- ODDÍLY
--
--  1. Vedoucí pobočky A (attendance.read jen na A), březen: koho vidí
--     (domovská A + kdo tu zaskočil, ne smazaný, ne kdo tu má jen
--     storno), hodiny jen z úseků s příchodem na A, neukončené,
--     stornovaný úsek se nepočítá.
--  2. Bez práva: vedoucí na celé firmě (past can_read_scoped s NULL),
--     vedoucí na B, číšník, cizí majitel.
--  3. Majitel, celá firma: všichni nesmazaní lidé firmy, ne cizinec;
--     KONTROLA SHODY minut s app.worked_minutes u každého; cizí pobočka.
--  4. Teď: otevřený příchod v dnešním provozním dni = v práci.
--  5. Granty a tvar funkce.
--
-- POZOR NA PGLITE: funkce je SECURITY DEFINER a práva si ověřuje sama
-- přes auth.uid() → test.user_id, takže kontroly práv tady měří
-- i v PGlite. Granty drží katalog (has_function_privilege).

\set ON_ERROR_STOP on

create or replace function pg_temp.check(p_name text, p_ok boolean)
returns void language plpgsql as $$
begin
  if p_ok then raise notice '  OK    %', p_name;
  else raise exception 'SELHALO: %', p_name; end if;
end $$;

-- Jména (bez přípony) z výsledku, seřazená — porovnává se celý seznam.
-- collate "C": po bajtech, takže „Číšník“ je všude poslední (v en_US by
-- šel před „Jana“ a kontrola by závisela na tom, kde databáze běží).
create or replace function pg_temp.kdo(p_tenant uuid, p_branch uuid, p_mesic date)
returns text language sql as $$
  select coalesce(string_agg(replace(d.full_name, ' Stotřicet', ''), ',' order by d.full_name collate "C"), '')
    from public.dochazka_po_lidech(p_tenant, p_branch, p_mesic) d;
$$;

-- Řádek jednoho člověka jako „minut/dnu/neukoncenych/v_praci".
create or replace function pg_temp.radek(p_tenant uuid, p_branch uuid, p_mesic date, p_emp uuid)
returns text language sql as $$
  select coalesce(
    (select d.minut || '/' || d.dnu || '/' || d.neukoncenych || '/' || d.v_praci
       from public.dochazka_po_lidech(p_tenant, p_branch, p_mesic) d
      where d.employee_id = p_emp),
    'není');
$$;

-- PGlite pouští všechny scénáře v jednom sezení a `reset role`
-- nevyprázdní test.user_id.
reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== Příprava ================================================='
--
-- Majitel (…01) zakládá naši firmu — z app.create_tenant má
-- zaměstnanecký záznam BEZ pobočky a členství „celá firma". Cizí
-- majitel (…09) cizí firmu.
--
--   A, B  Praha (naše)     vedoucí (…02): attendance.read jen na A
--   C     cizí firma       číšník (…03) bez práv, domovská A
--
-- Březen 2026 (čisté minuty, bez paušálu — firma ho nemá nastavený):
--   Jana A      2. 8–16 (480), 3. 8–12 (240), 4. jen příchod (neukončený),
--               10. a 11. 8:00:00–8:30:30 (po 30 — po dni dolů, ne
--               61 za měsíc)                                    = 780 / 4 dny
--   Pomocník    domovská B: A 5. 10–14 (240), B 6. 10–12 (120)
--   Bára B      2. 9–17 (480)
--   Číšník A    8. 8–10 (120); 9. 8–18 STORNOVANÝ (nepočítá se)
--   Omyl        domovská B, na A jen STORNOVANÝ příchod 13. → na A není
--   Majitel     bez pobočky, A 12. 8–12 (240) → na A je (zaskočil)
--   Smazaný     domovská A, 2. 8–12 — smazaný, nikde
--   Karel       domovská A, příchod právě teď (oddíl 4)
--   Cizinec     cizí firma, C 2. 8–16
-- =====================================================================

insert into auth.users (id, email, raw_user_meta_data) values
  ('13013000-0000-0000-0000-000000000001', 'majitel130@foodtab.cz', '{"full_name":"Majitel Stotřicet"}'),
  ('13013000-0000-0000-0000-000000000002', 'vedouci130@foodtab.cz', '{"full_name":"Vedoucí Stotřicet"}'),
  ('13013000-0000-0000-0000-000000000003', 'cisnik130@foodtab.cz',  '{"full_name":"Číšník Stotřicet"}'),
  ('13013000-0000-0000-0000-000000000009', 'cizi130@jinafirma.cz',  '{"full_name":"Cizí Stotřicet"}');

-- Bez uvozovek: psql je z příkazu set odstraní, pomocná vrstva PGlite ne.
\set u_majitel 13013000-0000-0000-0000-000000000001
\set u_vedouci 13013000-0000-0000-0000-000000000002
\set u_cisnik 13013000-0000-0000-0000-000000000003
\set u_cizi 13013000-0000-0000-0000-000000000009

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select app.create_tenant('Krok130 Docházka s.r.o.', 'Majitel Stotřicet') as firma \gset
select set_config('test.user_id', :'u_cizi', false);
select app.create_tenant('Krok130 Cizí s.r.o.', 'Cizí Stotřicet') as cizi_firma \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok130 A', 'krok130-a') returning id as pob_a \gset
insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok130 B', 'krok130-b') returning id as pob_b \gset
insert into public.branches (tenant_id, name, slug)
values (:'cizi_firma', 'Krok130 Cizí', 'krok130-cizi') returning id as pob_c \gset

select id as majitel from public.employees where tenant_id = :'firma' and je_majitel \gset
select id as role_f from public.roles where tenant_id = :'firma' and not is_owner order by key limit 1 \gset

insert into public.employees (tenant_id, branch_id, user_id, full_name, deleted_at) values
  (:'firma', :'pob_a', :'u_vedouci', 'Vedoucí Stotřicet',  null),
  (:'firma', :'pob_a', :'u_cisnik',  'Číšník Stotřicet',   null),
  (:'firma', :'pob_a', null,         'Jana Stotřicet',     null),
  (:'firma', :'pob_b', null,         'Pomocník Stotřicet', null),
  (:'firma', :'pob_b', null,         'Bára Stotřicet',     null),
  (:'firma', :'pob_b', null,         'Omyl Stotřicet',     null),
  (:'firma', :'pob_a', null,         'Karel Stotřicet',    null),
  (:'firma', :'pob_a', null,         'Smazaný Stotřicet',  null),
  (:'cizi_firma', :'pob_c', null,    'Cizinec Stotřicet',  null);

select max(id::text) filter (where full_name = 'Vedoucí Stotřicet')  as vedouci,
       max(id::text) filter (where full_name = 'Číšník Stotřicet')   as cisnik,
       max(id::text) filter (where full_name = 'Jana Stotřicet')     as jana,
       max(id::text) filter (where full_name = 'Pomocník Stotřicet') as pomocnik,
       max(id::text) filter (where full_name = 'Bára Stotřicet')     as bara,
       max(id::text) filter (where full_name = 'Omyl Stotřicet')     as omyl,
       max(id::text) filter (where full_name = 'Karel Stotřicet')    as karel,
       max(id::text) filter (where full_name = 'Smazaný Stotřicet')  as smazany,
       max(id::text) filter (where full_name = 'Cizinec Stotřicet')  as cizinec
from public.employees where tenant_id in (:'firma', :'cizi_firma') \gset

insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'u_vedouci', :'role_f', 'branch', 'active'),
  (:'firma', :'u_cisnik',  :'role_f', 'branch', 'active');
insert into public.membership_branches (membership_id, branch_id)
select m.id, :'pob_a'::uuid
  from public.memberships m
 where m.tenant_id = :'firma' and m.scope = 'branch';

insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted) values
  (:'firma', :'vedouci', 'attendance.read', true);

insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, occurred_at) values
  (:'firma', :'pob_a', :'jana',     'in',  '2026-03-02 08:00+01'),
  (:'firma', :'pob_a', :'jana',     'out', '2026-03-02 16:00+01'),
  (:'firma', :'pob_a', :'jana',     'in',  '2026-03-03 08:00+01'),
  (:'firma', :'pob_a', :'jana',     'out', '2026-03-03 12:00+01'),
  (:'firma', :'pob_a', :'jana',     'in',  '2026-03-04 08:00+01'),
  (:'firma', :'pob_a', :'jana',     'in',  '2026-03-10 08:00:00+01'),
  (:'firma', :'pob_a', :'jana',     'out', '2026-03-10 08:30:30+01'),
  (:'firma', :'pob_a', :'jana',     'in',  '2026-03-11 08:00:00+01'),
  (:'firma', :'pob_a', :'jana',     'out', '2026-03-11 08:30:30+01'),
  (:'firma', :'pob_a', :'pomocnik', 'in',  '2026-03-05 10:00+01'),
  (:'firma', :'pob_a', :'pomocnik', 'out', '2026-03-05 14:00+01'),
  (:'firma', :'pob_b', :'pomocnik', 'in',  '2026-03-06 10:00+01'),
  (:'firma', :'pob_b', :'pomocnik', 'out', '2026-03-06 12:00+01'),
  (:'firma', :'pob_b', :'bara',     'in',  '2026-03-02 09:00+01'),
  (:'firma', :'pob_b', :'bara',     'out', '2026-03-02 17:00+01'),
  (:'firma', :'pob_a', :'cisnik',   'in',  '2026-03-08 08:00+01'),
  (:'firma', :'pob_a', :'cisnik',   'out', '2026-03-08 10:00+01'),
  (:'firma', :'pob_a', :'majitel',  'in',  '2026-03-12 08:00+01'),
  (:'firma', :'pob_a', :'majitel',  'out', '2026-03-12 12:00+01'),
  (:'firma', :'pob_a', :'smazany',  'in',  '2026-03-02 08:00+01'),
  (:'firma', :'pob_a', :'smazany',  'out', '2026-03-02 12:00+01'),
  (:'cizi_firma', :'pob_c', :'cizinec', 'in',  '2026-03-02 08:00+01'),
  (:'cizi_firma', :'pob_c', :'cizinec', 'out', '2026-03-02 16:00+01');

-- Stornované: číšníkův celý den 9. 3. a Omylův jediný příchod na A.
insert into public.attendance_events
  (tenant_id, branch_id, employee_id, kind, occurred_at, stornovano_kdy, duvod_storna) values
  (:'firma', :'pob_a', :'cisnik', 'in',  '2026-03-09 08:00+01', now(), 'krok130: omylem'),
  (:'firma', :'pob_a', :'cisnik', 'out', '2026-03-09 18:00+01', now(), 'krok130: omylem'),
  (:'firma', :'pob_a', :'omyl',   'in',  '2026-03-13 08:00+01', now(), 'krok130: omylem');

update public.employees set deleted_at = now() where id = :'smazany';

-- Karel přišel právě teď (oddíl 4). Provozní den dopočítá spoušť.
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, occurred_at)
values (:'firma', :'pob_a', :'karel', 'in', now() - interval '1 second')
returning business_date as karel_den \gset

select pg_temp.check('příprava: Jana má v březnu 9 platných záznamů, číšník 2 stornované',
  (select count(*) from public.attendance_events
    where employee_id = :'jana' and stornovano_kdy is null) = 9
  and (select count(*) from public.attendance_events
        where employee_id = :'cisnik' and stornovano_kdy is not null) = 2);


-- =====================================================================
\echo '== 1. Vedoucí pobočky A, březen ============================='
-- =====================================================================

set role authenticated;
select set_config('test.user_id', :'u_vedouci', false);

select pg_temp.check('vedoucí A, březen — lidé: Jana, Karel, Majitel, Pomocník, Vedoucí, Číšník (ne Bára, Omyl, Smazaný, Cizinec)',
  pg_temp.kdo(:'firma', :'pob_a', '2026-03-01')
    = 'Jana,Karel,Majitel,Pomocník,Vedoucí,Číšník');

select pg_temp.check('Jana na A: 780 min / 4 dny / 1 neukončený / není v práci',
  pg_temp.radek(:'firma', :'pob_a', '2026-03-01', :'jana') = '780/4/1/false');

select pg_temp.check('Pomocník na A: jen úsek s příchodem na A — 240 min / 1 den',
  pg_temp.radek(:'firma', :'pob_a', '2026-03-01', :'pomocnik') = '240/1/0/false');

select pg_temp.check('Majitel bez pobočky zaskočil na A: 240 min / 1 den',
  pg_temp.radek(:'firma', :'pob_a', '2026-03-01', :'majitel') = '240/1/0/false');

select pg_temp.check('stornovaný úsek se nepočítá: číšník 120 min / 1 den',
  pg_temp.radek(:'firma', :'pob_a', '2026-03-01', :'cisnik') = '120/1/0/false');

select pg_temp.check('domovská A bez docházky v březnu je v seznamu s nulou: Vedoucí 0/0/0',
  pg_temp.radek(:'firma', :'pob_a', '2026-03-01', :'vedouci') = '0/0/0/false');

-- Měsíc se bere celý podle p_mesic, ať přijde kterýkoli den v něm.
select pg_temp.check('p_mesic uprostřed měsíce (2026-03-17) = celý březen: Jana 780',
  pg_temp.radek(:'firma', :'pob_a', '2026-03-17', :'jana') = '780/4/1/false');

select pg_temp.check('jiný měsíc (únor) — Jana 0 minut, ale v seznamu (domovská A)',
  pg_temp.radek(:'firma', :'pob_a', '2026-02-01', :'jana') = '0/0/0/false');


-- =====================================================================
\echo '== 2. Bez práva ============================================='
-- =====================================================================

-- Past z dochazka_clovek: can_read_scoped s NULL pobočkou rozsah
-- nekontroluje. Vedoucí jedné pobočky nesmí dostat celou firmu.
select pg_temp.check('vedoucí jen na A, celá firma (p_branch NULL): nic',
  pg_temp.kdo(:'firma', null, '2026-03-01') = '');

select pg_temp.check('vedoucí jen na A, pobočka B: nic',
  pg_temp.kdo(:'firma', :'pob_b', '2026-03-01') = '');

select set_config('test.user_id', :'u_cisnik', false);
select pg_temp.check('číšník bez práv na své pobočce A: nic',
  pg_temp.kdo(:'firma', :'pob_a', '2026-03-01') = '');
select pg_temp.check('číšník bez práv na celé firmě: nic',
  pg_temp.kdo(:'firma', null, '2026-03-01') = '');

select set_config('test.user_id', :'u_cizi', false);
select pg_temp.check('cizí majitel na naší firmě (celá i pobočka A): nic',
  pg_temp.kdo(:'firma', null, '2026-03-01') = ''
  and pg_temp.kdo(:'firma', :'pob_a', '2026-03-01') = '');

select set_config('test.user_id', '', false);
select pg_temp.check('nepřihlášený: nic',
  pg_temp.kdo(:'firma', null, '2026-03-01') = '');


-- =====================================================================
\echo '== 3. Majitel, celá firma ==================================='
-- =====================================================================

select set_config('test.user_id', :'u_majitel', false);

select pg_temp.check('majitel, celá firma, březen — lidé: Bára, Jana, Karel, Majitel, Omyl, Pomocník, Vedoucí, Číšník (ne Smazaný, Cizinec)',
  pg_temp.kdo(:'firma', null, '2026-03-01')
    = 'Bára,Jana,Karel,Majitel,Omyl,Pomocník,Vedoucí,Číšník');

select pg_temp.check('Pomocník na celé firmě: obě pobočky — 360 min / 2 dny',
  pg_temp.radek(:'firma', null, '2026-03-01', :'pomocnik') = '360/2/0/false');

select pg_temp.check('Bára na celé firmě: 480 min / 1 den',
  pg_temp.radek(:'firma', null, '2026-03-01', :'bara') = '480/1/0/false');

-- KONTROLA SHODY: na celé firmě musí být minuty u každého přesně ty,
-- ze kterých se počítá mzda. Napřed důkaz, že je co porovnávat.
select pg_temp.check('shoda má co měřit: na celé firmě aspoň 5 lidí s nenulovými minutami',
  (select count(*) from public.dochazka_po_lidech(:'firma', null, '2026-03-01') d
    where d.minut > 0) >= 5);

select pg_temp.check('KONTROLA SHODY: u každého na celé firmě minut = Σ app.worked_minutes za březen',
  not exists (
    select 1
      from public.dochazka_po_lidech(:'firma', null, '2026-03-01') d
     where d.minut is distinct from (
             select coalesce(sum(w.minut), 0)::integer
               from app.worked_minutes(d.employee_id, '2026-03-01', '2026-03-31') w)));

-- Pobočka cizí firmy: has_access se členstvím „celá firma" pustí
-- jakoukoli pobočku (nález c), ale lidé se berou jen z naší firmy.
select pg_temp.check('majitel s pobočkou cizí firmy: nic',
  pg_temp.kdo(:'firma', :'pob_c', '2026-03-01') = '');

select pg_temp.check('majitel na cizí firmě (není v ní členem): nic',
  pg_temp.kdo(:'cizi_firma', null, '2026-03-01') = '');


-- =====================================================================
\echo '== 4. Teď v práci ==========================================='
-- =====================================================================

select pg_temp.check('Karel přišel právě teď: v práci, 0 neukončených (na A i na celé firmě)',
  pg_temp.radek(:'firma', :'pob_a', :'karel_den', :'karel') = '0/0/0/true'
  and pg_temp.radek(:'firma', null, :'karel_den', :'karel') = '0/0/0/true');

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== 5. Granty a tvar ========================================='
-- =====================================================================

select pg_temp.check('anon nemá EXECUTE na dochazka_po_lidech',
  not has_function_privilege('anon', 'public.dochazka_po_lidech(uuid, uuid, date)', 'execute'));

select pg_temp.check('authenticated má EXECUTE na dochazka_po_lidech',
  has_function_privilege('authenticated', 'public.dochazka_po_lidech(uuid, uuid, date)', 'execute'));

select pg_temp.check('dochazka_po_lidech je SECURITY DEFINER s prázdným search_path',
  exists (select 1 from pg_proc p
           where p.oid = 'public.dochazka_po_lidech(uuid, uuid, date)'::regprocedure
             and p.prosecdef
             and p.proconfig @> array['search_path=""']));

\echo '== KROK 130 HOTOV ============================================'
