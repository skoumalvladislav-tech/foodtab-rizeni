-- Scénář pro krok 147 — záloha se odepisuje z odpracovaných dnů.
--
-- Pokrývá 20261211100000_zaloha_odpis.sql (zadání Šéfíka 13. 12. 2026:
-- „potřebuji u zadávání záloh aby se záloha odepisovala z odpracovaných
-- dnů - nastav to dle zkušeností z podobných aplikací“).
--
-- Číslo 147: 146 má PR #202 (záloha na kartě), na kterém tahle větev
-- stojí. Vlastní firma, na datech předchozích scénářů nezávisí:
--   node scripts/scenare-pglite.mjs krok147_scenar
--
-- NEZÁVISÍ NA DNI ANI HODINĚ BĚHU. Měsíce se berou stejně jako ve funkci
-- (kalendářní měsíc v pásmu firmy): m0 běžící, m1–m3 uzavřené před ním,
-- m_plus následující. Docházka jen v uzavřených měsících (10. den ráno),
-- záloha „dnes“ s provozním dnem pobočky.
--
-- ---------------------------------------------------------------------
-- CO SE TU HLÍDÁ
--
--  0. Katalog: obě veřejné funkce definer s prázdnou search_path, jen
--     pro authenticated; app.prevod_zaloh pro nikoho zvenku.
--  1. Převod (app.prevod_zaloh) na konkrétních haléřích: řetěz přes
--     měsíce, měsíc bez docházky se nepřevádí, běžící měsíc ne, storno
--     a cizí firma ne, chybějící sazba s převodem = nejde spočítat, bez
--     převodu nevadí, max(0, …) — přebytek výdělku dluh neumaže dopředu.
--  2. Formulář (zaloha_k_vyplaceni): čísla měsíce zálohy a shoda
--     s Výdělky; kdo smí — na každý filtr kontrola, která bez něj spadne
--     (pobočka výdeje, „patří sem“, cizí pobočka, bez práv, payroll.read
--     po pobočkách, člověk bez pobočky, smazaný, cizí firma).
--  3. Převody po lidech (prevody_zaloh): přesná sada řádků, pobočka,
--     jeden člověk, kdo jen vydává nic, svůj řádek podle volby firmy.
--
-- POZOR NA PGLITE: superuživatel, RLS ani sloupcové granty se tam
-- neuplatní. Všechno, co se tu měří, je uvnitř definer funkcí a granty
-- se čtou katalogem.

\set ON_ERROR_STOP on

create or replace function pg_temp.check(p_name text, p_ok boolean)
returns void language plpgsql as $$
begin
  if p_ok then raise notice '  OK    %', p_name;
  else raise exception 'SELHALO: %', p_name; end if;
end $$;

-- Totéž pro text: při selhání ukáže, co přišlo (název zůstává pevný).
create or replace function pg_temp.rovno(p_name text, p_skutecne text, p_ceka text)
returns void language plpgsql as $$
begin
  if p_skutecne is not distinct from p_ceka then raise notice '  OK    %', p_name;
  else raise exception 'SELHALO: % — přišlo [%], čekalo se [%]', p_name, p_skutecne, p_ceka; end if;
end $$;
reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== 0. Katalog: granty a kdo to spouští ======================'
-- =====================================================================

select pg_temp.check('zaloha_k_vyplaceni i prevody_zaloh: definer s prázdnou search_path',
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
     from pg_proc p
    where p.oid in (to_regprocedure('public.zaloha_k_vyplaceni(uuid, uuid, date, uuid)'),
                    to_regprocedure('public.prevody_zaloh(uuid, date, uuid, uuid)')))
  and (select count(*) from pg_proc p
        where p.oid in (to_regprocedure('public.zaloha_k_vyplaceni(uuid, uuid, date, uuid)'),
                        to_regprocedure('public.prevody_zaloh(uuid, date, uuid, uuid)'))) = 2);
select pg_temp.check('zaloha_k_vyplaceni i prevody_zaloh: authenticated ano, anon ne',
  has_function_privilege('authenticated', 'public.zaloha_k_vyplaceni(uuid, uuid, date, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.prevody_zaloh(uuid, date, uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.zaloha_k_vyplaceni(uuid, uuid, date, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.prevody_zaloh(uuid, date, uuid, uuid)', 'execute'));
select pg_temp.check('app.prevod_zaloh: zvenku nikdo (authenticated, anon, public)',
  not has_function_privilege('authenticated', 'app.prevod_zaloh(uuid, date)', 'execute')
  and not has_function_privilege('anon', 'app.prevod_zaloh(uuid, date)', 'execute')
  and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   where p.oid = to_regprocedure('app.prevod_zaloh(uuid, date)') and a.grantee = 0));


-- =====================================================================
\echo '== Příprava ================================================='
-- =====================================================================

insert into auth.users (id, email, raw_user_meta_data) values
  ('14714700-0000-0000-0000-000000000001', 'majitel147@foodtab.cz', '{"full_name":"Majitel Stočtyřicetsedm"}'),
  ('14714700-0000-0000-0000-000000000002', 'veda147@foodtab.cz',    '{"full_name":"Vedoucí A Stočtyřicetsedm"}'),
  ('14714700-0000-0000-0000-000000000003', 'vedf147@foodtab.cz',    '{"full_name":"Vedoucí F Stočtyřicetsedm"}'),
  ('14714700-0000-0000-0000-000000000004', 'mzdyf147@foodtab.cz',   '{"full_name":"Mzdová F Stočtyřicetsedm"}'),
  ('14714700-0000-0000-0000-000000000005', 'mzdyb147@foodtab.cz',   '{"full_name":"Mzdová B Stočtyřicetsedm"}'),
  ('14714700-0000-0000-0000-000000000006', 'jana147@foodtab.cz',    '{"full_name":"Jana Stočtyřicetsedm"}'),
  ('14714700-0000-0000-0000-000000000009', 'cizi147@jinafirma.cz',  '{"full_name":"Cizí Stočtyřicetsedm"}');

\set u_majitel 14714700-0000-0000-0000-000000000001
\set u_ved_a 14714700-0000-0000-0000-000000000002
\set u_ved_f 14714700-0000-0000-0000-000000000003
\set u_mzdy_f 14714700-0000-0000-0000-000000000004
\set u_mzdy_b 14714700-0000-0000-0000-000000000005
\set u_jana 14714700-0000-0000-0000-000000000006
\set u_cizi 14714700-0000-0000-0000-000000000009

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select app.create_tenant('Krok147 Odpis s.r.o.', 'Majitel Stočtyřicetsedm') as firma \gset
select set_config('test.user_id', :'u_cizi', false);
select app.create_tenant('Krok147 Cizí s.r.o.', 'Cizí Stočtyřicetsedm') as cizi_firma \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok147 A', 'krok147-a') returning id as pob_a \gset
insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok147 B', 'krok147-b') returning id as pob_b \gset
insert into public.branches (tenant_id, name, slug)
values (:'cizi_firma', 'Krok147 Cizí', 'krok147-cizi') returning id as pob_cizi \gset

insert into public.employees (tenant_id, branch_id, user_id, full_name) values
  (:'firma', :'pob_a', :'u_ved_a',  'Vedoucí A Stočtyřicetsedm'),
  (:'firma', :'pob_a', :'u_ved_f',  'Vedoucí F Stočtyřicetsedm'),
  (:'firma', :'pob_a', :'u_mzdy_f', 'Mzdová F Stočtyřicetsedm'),
  (:'firma', :'pob_b', :'u_mzdy_b', 'Mzdová B Stočtyřicetsedm'),
  (:'firma', :'pob_a', :'u_jana',   'Jana Stočtyřicetsedm'),
  (:'firma', :'pob_b', null,        'Petr Stočtyřicetsedm'),
  (:'firma', :'pob_a', null,        'Tonda Stočtyřicetsedm'),
  (:'firma', :'pob_a', null,        'Bezsazby Stočtyřicetsedm'),
  (:'firma', :'pob_a', null,        'Částečný Stočtyřicetsedm'),
  (:'firma', :'pob_a', null,        'Smazaný Stočtyřicetsedm');

select max(id::text) filter (where full_name = 'Vedoucí A Stočtyřicetsedm') as ved_a,
       max(id::text) filter (where full_name = 'Vedoucí F Stočtyřicetsedm') as ved_f,
       max(id::text) filter (where full_name = 'Mzdová F Stočtyřicetsedm')  as mzdy_f,
       max(id::text) filter (where full_name = 'Mzdová B Stočtyřicetsedm')  as mzdy_b,
       max(id::text) filter (where full_name = 'Jana Stočtyřicetsedm')      as jana,
       max(id::text) filter (where full_name = 'Petr Stočtyřicetsedm')      as petr,
       max(id::text) filter (where full_name = 'Tonda Stočtyřicetsedm')     as tonda,
       max(id::text) filter (where full_name = 'Bezsazby Stočtyřicetsedm')  as bezsazby,
       max(id::text) filter (where full_name = 'Částečný Stočtyřicetsedm')  as castecny,
       max(id::text) filter (where full_name = 'Smazaný Stočtyřicetsedm')   as smazany,
       max(id::text) filter (where full_name = 'Majitel Stočtyřicetsedm')   as majitel
from public.employees where tenant_id = :'firma' \gset

-- Vedoucí A: vydává zálohy jen na A. Vedoucí F: vydává za celou firmu.
-- Mzdová F: payroll.read za firmu. Mzdová B: payroll.read jen na B.
-- Jana: jen členství. Nikdo z nich kromě mzdových na mzdy právo nemá.
insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted) values
  (:'firma', :'ved_a',  'advances.manage', true),
  (:'firma', :'ved_f',  'advances.manage', true),
  (:'firma', :'mzdy_f', 'payroll.read',    true),
  (:'firma', :'mzdy_b', 'payroll.read',    true);

insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'u_ved_a',  null, 'branch', 'active'),
  (:'firma', :'u_ved_f',  null, 'tenant', 'active'),
  (:'firma', :'u_mzdy_f', null, 'tenant', 'active'),
  (:'firma', :'u_mzdy_b', null, 'branch', 'active'),
  (:'firma', :'u_jana',   null, 'branch', 'active');
insert into public.membership_branches (membership_id, branch_id)
select m.id, case when m.user_id = :'u_mzdy_b' then :'pob_b'::uuid else :'pob_a'::uuid end
  from public.memberships m
 where m.tenant_id = :'firma' and m.scope = 'branch';

insert into public.employee_rates (tenant_id, employee_id, hourly_haleru, valid_from) values
  (:'firma', :'jana',    20000, '2020-01-01'),
  (:'firma', :'petr',    15000, '2020-01-01'),
  (:'firma', :'tonda',   20000, '2020-01-01'),
  (:'firma', :'smazany', 20000, '2020-01-01');
-- Bezsazby sazbu nemá vůbec; Částečný až od 15. dne předchozího měsíce
-- (níž, až budou měsíce).

-- Měsíce stejně jako app.prevod_zaloh: kalendář v pásmu firmy.
select date_trunc('month', now() at time zone coalesce(t.timezone, 'Europe/Prague'))::date                        as m0,
       (date_trunc('month', now() at time zone coalesce(t.timezone, 'Europe/Prague')) - interval '1 month')::date  as m1,
       (date_trunc('month', now() at time zone coalesce(t.timezone, 'Europe/Prague')) - interval '2 months')::date as m2,
       (date_trunc('month', now() at time zone coalesce(t.timezone, 'Europe/Prague')) - interval '3 months')::date as m3,
       (date_trunc('month', now() at time zone coalesce(t.timezone, 'Europe/Prague')) + interval '1 month')::date  as m_plus,
       app.business_date(:'pob_a', now()) as dnes
from public.tenants t where t.id = :'firma' \gset

insert into public.employee_rates (tenant_id, employee_id, hourly_haleru, valid_from) values
  (:'firma', :'castecny', 20000, :'m1'::date + 14);

-- Docházka 10. den ráno (a u Částečného 5. a 20.), krátké úseky: paušál
-- přestávky se nikdy neuplatní (je až od 6 h).
--   Jana     m3 4 h = 800 Kč, m1 4 h = 800 Kč (m2 nic)
--   Petr     m1 4 h × 150 = 600 Kč (na B)
--   Bezsazby m1 2 h bez sazby
--   Částečný m1 2 h bez sazby (5.) + 4 h × 200 = 800 Kč (20.)
--   Smazaný  m1 4 h = 800 Kč
--   Tonda    nic, nikdy
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, occurred_at) values
  (:'firma', :'pob_a', :'jana',     'in',  (:'m3'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'jana',     'out', (:'m3'::date + 9 + time '12:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'jana',     'in',  (:'m1'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'jana',     'out', (:'m1'::date + 9 + time '12:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_b', :'petr',     'in',  (:'m1'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_b', :'petr',     'out', (:'m1'::date + 9 + time '12:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'bezsazby', 'in',  (:'m1'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'bezsazby', 'out', (:'m1'::date + 9 + time '10:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'castecny', 'in',  (:'m1'::date + 4 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'castecny', 'out', (:'m1'::date + 4 + time '10:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'castecny', 'in',  (:'m1'::date + 19 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'castecny', 'out', (:'m1'::date + 19 + time '12:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'smazany',  'in',  (:'m1'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'smazany',  'out', (:'m1'::date + 9 + time '12:00') at time zone 'Europe/Prague'),
  -- Petr i v BĚŽÍCÍM měsíci (1. den, 1 h = 150 Kč): do příštího měsíce
  -- se nesmí převést. app.worked_minutes na hodinu nehledí, i kdyby
  -- scénář běžel 1. den ráno.
  (:'firma', :'pob_b', :'petr',     'in',  (:'m0'::date + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_b', :'petr',     'out', (:'m0'::date + time '09:00') at time zone 'Europe/Prague'),
  -- Majitel (bez domovské pobočky) v m1 2 h bez sazby.
  (:'firma', :'pob_a', :'majitel',  'in',  (:'m1'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'majitel',  'out', (:'m1'::date + 9 + time '10:00') at time zone 'Europe/Prague');

-- Zálohy (přímo do tabulky jako superuživatel).
--   Jana  m3: 2 000 Kč                         → převod 2 000 − 800 = 1 200
--         m2: 500 Kč, bez docházky            → nepřevádí se, 1 200 dál
--         m1: 300 Kč + 200 Kč vyplacených DNES za m1
--             + 9 000 Kč stornovaných + 7 000 Kč s cizí firmou (nic)
--                                              → 1 200 + 500 − 800 = 900
--         m0: 5 000 Kč (běžící měsíc se nepřevádí)
--   Petr  m1: 1 400 Kč                          → 1 400 − 600 = 800
--   Tonda m2: 3 000 Kč, bez docházky            → 0
--   Bezsazby m1: 1 000 Kč, vyděláno 0 bez sazby → nejde spočítat od m1
--   Částečný m1: 500 Kč, vyděláno 800 (část bez sazby) → 0
--   Smazaný  m1: 2 000 Kč                       → 1 200, ale smazaný
--   Majitel  m1: 1 000 Kč, 2 h bez sazby (bez pobočky) → nejde od m1
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date, mesic) values
  (:'firma', :'pob_a', :'jana',     200000, :'m3'::date + 9, :'m3'),
  (:'firma', :'pob_a', :'jana',      50000, :'m2'::date + 9, :'m2'),
  (:'firma', :'pob_a', :'jana',      30000, :'m1'::date + 9, :'m1'),
  (:'firma', :'pob_a', :'jana',      20000, :'dnes',         :'m1'),
  (:'firma', :'pob_a', :'jana',     500000, :'dnes',         :'m0'),
  (:'firma', :'pob_b', :'petr',     140000, :'m1'::date + 9, :'m1'),
  (:'firma', :'pob_a', :'tonda',    300000, :'m2'::date + 9, :'m2'),
  (:'firma', :'pob_a', :'bezsazby', 100000, :'m1'::date + 9, :'m1'),
  (:'firma', :'pob_a', :'castecny',  50000, :'m1'::date + 9, :'m1'),
  (:'firma', :'pob_a', :'smazany',  200000, :'m1'::date + 9, :'m1'),
  (:'firma', :'pob_a', :'majitel',  100000, :'m1'::date + 9, :'m1');
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date, mesic, stav, storno_duvod) values
  (:'firma', :'pob_a', :'jana', 900000, :'m1'::date + 9, :'m1', 'stornovana', 'krok147 storno');
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date, mesic) values
  (:'cizi_firma', :'pob_cizi', :'jana', 700000, :'m1'::date + 9, :'m1');

-- Majitel cizí firmy (bez domovské pobočky jako každý majitel z
-- create_tenant): 2 h bez sazby a záloha 1 000 Kč v m1 → u něj převod
-- nejde spočítat. Bez pobočky ho viditelnost poboček neodfiltruje —
-- z našich seznamů ho drží venku jen firma.
select id as cizi_majitel from public.employees where tenant_id = :'cizi_firma' \gset
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, occurred_at) values
  (:'cizi_firma', :'pob_cizi', :'cizi_majitel', 'in',  (:'m1'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'cizi_firma', :'pob_cizi', :'cizi_majitel', 'out', (:'m1'::date + 9 + time '10:00') at time zone 'Europe/Prague');
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date, mesic) values
  (:'cizi_firma', :'pob_cizi', :'cizi_majitel', 100000, :'m1'::date + 9, :'m1');

update public.employees set deleted_at = now() where id = :'smazany';

select pg_temp.check('příprava: Jana má v m3 i m1 po 240 min a 800 Kč, v m2 nic',
  (select v.odpracovano_minut = 240 and v.vydelano_haleru = 80000 from app.earnings(:'jana', :'m3') v)
  and (select v.odpracovano_minut = 240 and v.vydelano_haleru = 80000 from app.earnings(:'jana', :'m1') v)
  and (select v.odpracovano_minut = 0 from app.earnings(:'jana', :'m2') v));
select pg_temp.check('příprava: majitel cizí firmy je bez pobočky a převod u něj nejde spočítat',
  (select e.branch_id is null from public.employees e where e.id = :'cizi_majitel')
  and (select p.prevod_haleru is null from app.prevod_zaloh(:'cizi_majitel', :'m0') p));
select pg_temp.check('příprava: Částečný má v m1 800 Kč a část bez sazby, Bezsazby 0 Kč bez sazby',
  (select v.vydelano_haleru = 80000 and v.sazba_chybi from app.earnings(:'castecny', :'m1') v)
  and (select v.odpracovano_minut = 120 and v.vydelano_haleru = 0 and v.sazba_chybi
         from app.earnings(:'bezsazby', :'m1') v));


-- =====================================================================
\echo '== 1. Převod: app.prevod_zaloh =============================='
-- =====================================================================

select pg_temp.check('Jana do m3: 0 (dřív žádná záloha)',
  (select p.prevod_haleru = 0 and p.nejde_od is null from app.prevod_zaloh(:'jana', :'m3') p));
select pg_temp.check('Jana do m2: 1 200 Kč (m3: záloha 2 000 − vyděláno 800)',
  (select p.prevod_haleru from app.prevod_zaloh(:'jana', :'m2') p) = 120000);
select pg_temp.check('Jana do m1: 1 200 Kč — m2 bez docházky se nepřevádí (500 Kč se nepřičte)',
  (select p.prevod_haleru from app.prevod_zaloh(:'jana', :'m1') p) = 120000);
select pg_temp.check('Jana do m0: 900 Kč (1 200 + 300 + 200 za m1 − 800; storno ani cizí firma ne)',
  (select p.prevod_haleru from app.prevod_zaloh(:'jana', :'m0') p) = 90000);
select pg_temp.check('Jana do příštího měsíce: pořád 900 Kč — běžící měsíc (5 000 Kč) se nepřevádí',
  (select p.prevod_haleru from app.prevod_zaloh(:'jana', :'m_plus') p) = 90000);
select pg_temp.check('kterýkoli den měsíce = týž měsíc (Jana do m0 + 20 dní: 900 Kč)',
  (select p.prevod_haleru from app.prevod_zaloh(:'jana', :'m0'::date + 20) p) = 90000);
select pg_temp.check('Petr do m0: 800 Kč (1 400 − 600)',
  (select p.prevod_haleru from app.prevod_zaloh(:'petr', :'m0') p) = 80000);
select pg_temp.check('Petr do příštího měsíce: pořád 800 Kč — běžící měsíc (1 h = 150 Kč) se nepřevádí',
  (select p.prevod_haleru from app.prevod_zaloh(:'petr', :'m_plus') p) = 80000);
select pg_temp.check('Tonda bez docházky: 0 (zálohy 3 000 Kč, výdělek aplikace nezná)',
  (select p.prevod_haleru = 0 and p.nejde_od is null from app.prevod_zaloh(:'tonda', :'m0') p));
select pg_temp.check('Bezsazby: převod z měsíce bez sazby nejde spočítat (NULL, od m1)',
  (select p.prevod_haleru is null and p.nejde_od = :'m1'::date from app.prevod_zaloh(:'bezsazby', :'m0') p));
select pg_temp.check('Částečný: část bez sazby, ale převod vyjde 0 → 0, ne NULL; přebytek se nepřevádí',
  (select p.prevod_haleru = 0 and p.nejde_od is null from app.prevod_zaloh(:'castecny', :'m0') p));


-- =====================================================================
\echo '== 2. Formulář výplaty: zaloha_k_vyplaceni =================='
-- =====================================================================

set role authenticated;
select set_config('test.user_id', :'u_ved_a', false);

select pg_temp.check('vedoucí A, Jana za m1: 1 den, 240 min, 800 Kč, zálohy 500 Kč, převod 1 200 Kč',
  (select k.dnu = 1 and k.odpracovano_minut = 240 and k.vydelano_haleru = 80000
          and not k.sazba_chybi and k.zalohy_haleru = 50000
          and k.prevod_haleru = 120000 and k.prevod_nejde_od is null
     from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m1', :'pob_a') k));
select pg_temp.check('vedoucí A, Jana za m0: zálohy 5 000 Kč, převod 900 Kč, 0 dní',
  (select k.dnu = 0 and k.zalohy_haleru = 500000 and k.prevod_haleru = 90000
     from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m0', :'pob_a') k));
select pg_temp.check('vedoucí A, Bezsazby za m0: převod nejde spočítat od m1',
  (select k.prevod_haleru is null and k.prevod_nejde_od = :'m1'::date
     from public.zaloha_k_vyplaceni(:'firma', :'bezsazby', :'m0', :'pob_a') k));
select pg_temp.check('vedoucí A jen na A: s pobočkou B nic',
  not exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m1', :'pob_b')));
select pg_temp.check('vedoucí A: Petr (domovská B, na A nestojí) nic',
  not exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'petr', :'m1', :'pob_a')));

reset role;
insert into public.shifts (tenant_id, branch_id, employee_id, shift_date, starts_at, ends_at, status)
values (:'firma', :'pob_a', :'petr', :'dnes', '10:00', '14:00', 'planned');
set role authenticated;
select set_config('test.user_id', :'u_ved_a', false);
select pg_temp.check('vedoucí A: Petr se směnou na A (zaskakuje) ano, převod 800 Kč',
  (select k.prevod_haleru from public.zaloha_k_vyplaceni(:'firma', :'petr', :'m0', :'pob_a') k) = 80000);

select set_config('test.user_id', :'u_ved_f', false);
select pg_temp.check('vedoucí za firmu: s pobočkou A ano',
  exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m1', :'pob_a')));
select pg_temp.check('vedoucí za firmu: s pobočkou cizí firmy nic',
  not exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m1', :'pob_cizi')));
select pg_temp.check('vedoucí za firmu: bez pobočky výdeje nic (vydává se na pobočce)',
  not exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m1', null)));

select set_config('test.user_id', :'u_jana', false);
select pg_temp.check('Jana sama, bez práv: nic, ani u sebe',
  not exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m1', :'pob_a')));
select pg_temp.check('Jana bez práv: majitel (bez pobočky) nic',
  not exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'majitel', :'m1', null)));

select set_config('test.user_id', :'u_mzdy_f', false);
select pg_temp.check('mzdová za firmu: Jana i bez pobočky výdeje',
  (select k.zalohy_haleru from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m1', null) k) = 50000);
select pg_temp.check('mzdová za firmu: majitel bez pobočky ano',
  exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'majitel', :'m1', null)));
select pg_temp.check('mzdová za firmu: smazaný nic',
  not exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'smazany', :'m1', null)));

select set_config('test.user_id', :'u_mzdy_b', false);
select pg_temp.check('mzdová jen na B: Petr ano, Jana (A) a majitel (bez pobočky) ne',
  exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'petr', :'m1', null))
  and not exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m1', null))
  and not exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'majitel', :'m1', null)));

select set_config('test.user_id', :'u_cizi', false);
select pg_temp.check('cizí firma: formulář s naším id firmy nic',
  not exists (select 1 from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m1', :'pob_a')));
select pg_temp.check('cizí firma: se svým id firmy na naše lidi nic (Jana, majitel)',
  not exists (select 1 from public.zaloha_k_vyplaceni(:'cizi_firma', :'jana', :'m1', :'pob_cizi'))
  and not exists (select 1 from public.zaloha_k_vyplaceni(:'cizi_firma', :'jana', :'m1', null))
  and not exists (select 1 from public.zaloha_k_vyplaceni(:'cizi_firma', :'majitel', :'m1', null)));

-- Shoda s Výdělky: zálohy i vyděláno měsíce jsou táž čísla.
select set_config('test.user_id', :'u_mzdy_f', false);
select pg_temp.check('formulář = Výdělky: Jana za m1 vyděláno i zálohy stejně',
  (select (k.vydelano_haleru, k.zalohy_haleru::bigint, k.odpracovano_minut)
     from public.zaloha_k_vyplaceni(:'firma', :'jana', :'m1', null) k)
  = (select (v.vydelano_haleru::integer, v.zalohy_haleru::bigint, v.odpracovano_minut)
       from public.vydelky_prehled(:'firma', null, :'m1') v where v.employee_id = :'jana'));


-- =====================================================================
\echo '== 3. Převody po lidech: prevody_zaloh ======================'
-- =====================================================================

select set_config('test.user_id', :'u_mzdy_f', false);
-- Jména z proměnných, ne spojením s employees: pod omezenou rolí by ho
-- RLS ořízlo (mzdová nemusí vidět lidi) a kontrola by měřila RLS.
select pg_temp.rovno('mzdová za firmu, m0: Bezsazby a majitel nejde, Jana 900, Petr 800 — nikdo jiný',
  (select string_agg(x.kdo || '=' || coalesce(x.prevod_haleru::text, 'nejde od ' || x.nejde_od::text), ',' order by x.kdo)
     from (select case p.employee_id when :'jana'::uuid then 'Jana' when :'petr'::uuid then 'Petr'
                                     when :'bezsazby'::uuid then 'Bezsazby' when :'majitel'::uuid then 'Majitel'
                                     else p.employee_id::text end as kdo,
                  p.prevod_haleru, p.nejde_od
             from public.prevody_zaloh(:'firma', :'m0') p) x),
  'Bezsazby=nejde od ' || :'m1' || ',Jana=90000,Majitel=nejde od ' || :'m1' || ',Petr=80000');
select pg_temp.rovno('mzdová za firmu, pobočka A: Bezsazby a Jana, Petr (B) ani majitel (bez pobočky) ne',
  (select string_agg(x.kdo, ',' order by x.kdo)
     from (select case p.employee_id when :'jana'::uuid then 'Jana' when :'petr'::uuid then 'Petr'
                                     when :'bezsazby'::uuid then 'Bezsazby' when :'majitel'::uuid then 'Majitel'
                                     else p.employee_id::text end as kdo
             from public.prevody_zaloh(:'firma', :'m0', :'pob_a') p) x),
  'Bezsazby,Jana');
select pg_temp.check('jeden člověk (karta): jen Jana',
  (select string_agg(p.employee_id::text, ',') from public.prevody_zaloh(:'firma', :'m0', null, :'jana') p)
  = :'jana');

select set_config('test.user_id', :'u_mzdy_b', false);
select pg_temp.check('mzdová jen na B: jen Petr',
  (select string_agg(p.employee_id::text, ',') from public.prevody_zaloh(:'firma', :'m0') p) = :'petr');

select set_config('test.user_id', :'u_ved_f', false);
select pg_temp.check('kdo jen vydává (advances.manage za firmu): nic',
  not exists (select 1 from public.prevody_zaloh(:'firma', :'m0')));

select set_config('test.user_id', :'u_cizi', false);
select pg_temp.check('cizí firma: převody s naším id firmy nic',
  not exists (select 1 from public.prevody_zaloh(:'firma', :'m0')));
select pg_temp.check('cizí firma: se svým id jen svého majitele (naše lidi ne)',
  (select string_agg(p.employee_id::text, ',') from public.prevody_zaloh(:'cizi_firma', :'m0') p) = :'cizi_majitel');

-- Svůj řádek podle volby firmy (jako osobní karta).
reset role;
insert into public.tenant_settings (tenant_id, zalohy_zobrazeni) values (:'firma', 'odecitat')
on conflict (tenant_id) do update set zalohy_zobrazeni = excluded.zalohy_zobrazeni;
set role authenticated;
select set_config('test.user_id', :'u_jana', false);
select pg_temp.check('Jana bez práv, firma zálohy odečítá: vidí jen svůj převod 900 Kč',
  (select string_agg(p.employee_id::text || '=' || p.prevod_haleru, ',')
     from public.prevody_zaloh(:'firma', :'m0') p) = :'jana' || '=90000');
select pg_temp.check('Jana: s cizím člověkem v parametru nic',
  not exists (select 1 from public.prevody_zaloh(:'firma', :'m0', null, :'petr')));

reset role;
update public.tenant_settings set zalohy_zobrazeni = 'jen_ukazat' where tenant_id = :'firma';
set role authenticated;
select set_config('test.user_id', :'u_jana', false);
select pg_temp.check('Jana, firma zálohy „jen ukazuje“: převod vidí',
  exists (select 1 from public.prevody_zaloh(:'firma', :'m0', null, :'jana')));

reset role;
update public.tenant_settings set zalohy_zobrazeni = 'neukazovat' where tenant_id = :'firma';
set role authenticated;
select set_config('test.user_id', :'u_jana', false);
select pg_temp.check('Jana, firma zálohy zaměstnancům neukazuje: nic',
  not exists (select 1 from public.prevody_zaloh(:'firma', :'m0', null, :'jana')));
select set_config('test.user_id', :'u_mzdy_f', false);
select pg_temp.check('mzdová: volba firmy na ni nemá vliv, Jana dál 900 Kč',
  (select p.prevod_haleru from public.prevody_zaloh(:'firma', :'m0', null, :'jana') p) = 90000);

reset role;
update public.tenant_settings set zalohy_zobrazeni = 'odecitat' where tenant_id = :'firma';
update public.memberships set status = 'suspended' where tenant_id = :'firma' and user_id = :'u_jana';
set role authenticated;
select set_config('test.user_id', :'u_jana', false);
select pg_temp.check('Jana s pozastaveným členstvím: svůj převod nevidí',
  not exists (select 1 from public.prevody_zaloh(:'firma', :'m0', null, :'jana')));
reset role;
update public.memberships set status = 'active' where tenant_id = :'firma' and user_id = :'u_jana';
select set_config('test.user_id', '', false);

\echo '== KROK 147 HOTOV ============================================'
