-- Scénář pro krok 142 — osobní karta „Měsíc v číslech“.
--
-- Pokrývá 20261204100000_mzdova_karta.sql (zadání Šéfíka 1. 12. 2026:
-- „…přehled odpracovaných hodin, předpokládané hodiny a mzdu dle
-- kalendáře, náklady zaměstnavatele na hrubou a čistou mzdu samozřejmě
-- orientační“). Čistou mzdu a odvody databáze nepočítá — ty hlídá
-- scripts/mzdova-karta.test.mjs.
--
-- Číslo 142: 141 jsou zálohy s měsícem, na kterých tahle větev stojí.
-- Vlastní firma, na datech předchozích scénářů nezávisí:
--   node scripts/scenare-pglite.mjs krok142_scenar
--
-- NEZÁVISÍ NA DNI BĚHU. Měsíce od dnešního provozního dne pobočky A
-- (m0 jeho měsíc, m_minus předchozí, m_plus následující). Plán se
-- zkouší hlavně v m_plus: tam patří VŠECHNY směny (všechny jsou od
-- dneška dál), v m0 jen směna DNES — jiný den z m0 nemusí ležet
-- v budoucnu (poslední den v měsíci).
--
-- ---------------------------------------------------------------------
-- CO SE TU HLÍDÁ
--
--  0. Katalog: karta definer s prázdnou search_path a jen pro
--     authenticated; plán (app.plan_podle_rozpisu) pro nikoho zvenku.
--  1. Svoje: odpracováno, vyděláno, úvazek, plán, zálohy měsíce —
--     na konkrétních minutách a haléřích (paušál přestávky zapnutý).
--  2. Shoda s Výdělky: plán i výdělek karty == vydelky_prehled u týchž
--     lidí a měsíců (Výdělky i karta volají tutéž funkci plánu).
--  3. Kdo vidí čí kartu: na každý filtr kontrola, která bez něj spadne
--     (cizí bez práva, payroll.read jen na pobočce, člověk bez pobočky,
--     cizí firma, pozastavený, smazaný, člen bez našeho záznamu).
--  4. Zálohy: měsíc zálohy, bez stornovaných, bez podvržené firmy;
--     volba „neukazovat“ jen u vlastní karty.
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

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== Příprava ================================================='
-- =====================================================================

insert into auth.users (id, email, raw_user_meta_data) values
  ('14214200-0000-0000-0000-000000000001', 'majitel142@foodtab.cz', '{"full_name":"Majitel Stočtyřicetdva"}'),
  ('14214200-0000-0000-0000-000000000002', 'mzdya142@foodtab.cz',   '{"full_name":"Mzdová A Stočtyřicetdva"}'),
  ('14214200-0000-0000-0000-000000000003', 'mzdyf142@foodtab.cz',   '{"full_name":"Mzdová F Stočtyřicetdva"}'),
  ('14214200-0000-0000-0000-000000000004', 'jana142@foodtab.cz',    '{"full_name":"Jana Stočtyřicetdva"}'),
  ('14214200-0000-0000-0000-000000000005', 'pozast142@foodtab.cz',  '{"full_name":"Pozastavený Stočtyřicetdva"}'),
  ('14214200-0000-0000-0000-000000000006', 'clen142@foodtab.cz',    '{"full_name":"Člen Stočtyřicetdva"}'),
  ('14214200-0000-0000-0000-000000000009', 'cizi142@jinafirma.cz',  '{"full_name":"Cizí Stočtyřicetdva"}');

\set u_majitel 14214200-0000-0000-0000-000000000001
\set u_mzdy_a 14214200-0000-0000-0000-000000000002
\set u_mzdy_f 14214200-0000-0000-0000-000000000003
\set u_jana 14214200-0000-0000-0000-000000000004
\set u_pozast 14214200-0000-0000-0000-000000000005
\set u_clen 14214200-0000-0000-0000-000000000006
\set u_cizi 14214200-0000-0000-0000-000000000009

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select app.create_tenant('Krok142 Karta s.r.o.', 'Majitel Stočtyřicetdva') as firma \gset
select set_config('test.user_id', :'u_cizi', false);
select app.create_tenant('Krok142 Cizí s.r.o.', 'Cizí Stočtyřicetdva') as cizi_firma \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok142 A', 'krok142-a') returning id as pob_a \gset
insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok142 B', 'krok142-b') returning id as pob_b \gset
insert into public.branches (tenant_id, name, slug)
values (:'cizi_firma', 'Krok142 Cizí', 'krok142-cizi') returning id as pob_cizi \gset

insert into public.employees (tenant_id, branch_id, user_id, full_name, employment_type) values
  (:'firma', :'pob_a', :'u_mzdy_a', 'Mzdová A Stočtyřicetdva',  'hpp'),
  (:'firma', :'pob_a', :'u_mzdy_f', 'Mzdová F Stočtyřicetdva',  'hpp'),
  (:'firma', :'pob_a', :'u_jana',   'Jana Stočtyřicetdva',      'dpp'),
  (:'firma', :'pob_a', :'u_pozast', 'Pozastavený Stočtyřicetdva', 'dpc'),
  (:'firma', :'pob_b', null,        'Petr Stočtyřicetdva',      'hpp'),
  (:'firma', :'pob_a', null,        'Nový Stočtyřicetdva',      'dpc'),
  (:'firma', :'pob_a', null,        'Smazaný Stočtyřicetdva',   'hpp'),
  -- Člen naší firmy má záznam jen v CIZÍ firmě (s docházkou níž).
  (:'cizi_firma', :'pob_cizi', :'u_clen', 'Člen Stočtyřicetdva', 'hpp');

select max(id::text) filter (where full_name = 'Mzdová A Stočtyřicetdva')     as mzdy_a,
       max(id::text) filter (where full_name = 'Mzdová F Stočtyřicetdva')     as mzdy_f,
       max(id::text) filter (where full_name = 'Jana Stočtyřicetdva')         as jana,
       max(id::text) filter (where full_name = 'Pozastavený Stočtyřicetdva')  as pozast,
       max(id::text) filter (where full_name = 'Petr Stočtyřicetdva')         as petr,
       max(id::text) filter (where full_name = 'Nový Stočtyřicetdva')         as novy,
       max(id::text) filter (where full_name = 'Smazaný Stočtyřicetdva')      as smazany,
       max(id::text) filter (where full_name = 'Člen Stočtyřicetdva')         as clen_cizi,
       max(id::text) filter (where full_name = 'Majitel Stočtyřicetdva' and tenant_id = :'firma') as majitel
from public.employees where tenant_id in (:'firma', :'cizi_firma') \gset

-- Mzdová A: payroll.read jen na pobočce A. Mzdová F: payroll.read za
-- firmu. Jana a pozastavený: jen členství. Člen: členství bez záznamu.
insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted) values
  (:'firma', :'mzdy_a', 'payroll.read', true),
  (:'firma', :'mzdy_f', 'payroll.read', true);

insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'u_mzdy_a', null, 'branch', 'active'),
  (:'firma', :'u_mzdy_f', null, 'tenant', 'active'),
  (:'firma', :'u_jana',   null, 'branch', 'active'),
  (:'firma', :'u_pozast', null, 'branch', 'suspended'),
  (:'firma', :'u_clen',   null, 'branch', 'active');
insert into public.membership_branches (membership_id, branch_id)
select m.id, :'pob_a'::uuid
  from public.memberships m
 where m.tenant_id = :'firma' and m.scope = 'branch';

insert into public.employee_rates (tenant_id, employee_id, hourly_haleru, valid_from) values
  (:'firma', :'jana',    20000, '2020-01-01'),
  (:'firma', :'pozast',  20000, '2020-01-01'),
  (:'firma', :'petr',    15000, '2020-01-01'),
  (:'firma', :'majitel', 30000, '2020-01-01'),
  (:'firma', :'smazany', 20000, '2020-01-01');
-- Nový sazbu nemá (plán „bez sazby“).

select d.dnes,
       date_trunc('month', d.dnes::timestamp)::date                        as m0,
       (date_trunc('month', d.dnes::timestamp) - interval '1 month')::date as m_minus,
       (date_trunc('month', d.dnes::timestamp) + interval '1 month')::date as m_plus
from (select app.business_date(:'pob_a', now()) as dnes) d \gset

-- Paušál přestávky ZAPNUTÝ od předchozího měsíce: 30 min od 6 h hrubé.
insert into public.tenant_settings (tenant_id, prestavka_minut, prestavka_od_minut, prestavka_platna_od)
values (:'firma', 30, 360, :'m_minus')
on conflict (tenant_id) do update
   set prestavka_minut = excluded.prestavka_minut,
       prestavka_od_minut = excluded.prestavka_od_minut,
       prestavka_platna_od = excluded.prestavka_platna_od;

-- Docházka v předchozím měsíci: Jana 8 h (− 30 min paušál = 450 min,
-- 1 500 Kč), Petr 4 h na B (240 min, 600 Kč), majitel 2 h (bez pobočky
-- záznamu, píchá na A; 120 min, 600 Kč), smazaný 8 h. Člen v cizí firmě 8 h.
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, occurred_at) values
  (:'firma', :'pob_a', :'jana',    'in',  (:'m_minus'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'jana',    'out', (:'m_minus'::date + 9 + time '16:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_b', :'petr',    'in',  (:'m_minus'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_b', :'petr',    'out', (:'m_minus'::date + 9 + time '12:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'majitel', 'in',  (:'m_minus'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'majitel', 'out', (:'m_minus'::date + 9 + time '10:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'smazany', 'in',  (:'m_minus'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'smazany', 'out', (:'m_minus'::date + 9 + time '16:00') at time zone 'Europe/Prague'),
  (:'cizi_firma', :'pob_cizi', :'clen_cizi', 'in',  (:'m_minus'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'cizi_firma', :'pob_cizi', :'clen_cizi', 'out', (:'m_minus'::date + 9 + time '16:00') at time zone 'Europe/Prague');

-- Rozpis. DNES: Jana 10–18 (8 h → 450 min) a zrušená 19–21.
-- PŘÍŠTÍ MĚSÍC (Jana): 5. 10–18 (450), 6. 10–14 (240), 7. zrušená,
-- 8. na pobočce B 10–12 (120), 9. trhaná 10–20 s pauzou 14–16 (dvě
-- části po 4 h, paušál žádný → 480). Celkem 1 290 min, 4 směny,
-- 1 290 × 200 Kč / 60 = 4 300 Kč.
-- Nový: 5. 10–14 bez sazby. Petr: 5. 10–14 na B (240 min, 600 Kč).
-- Podvržená směna: CIZÍ firma, našemu člověku (Jana) — nesmí se počítat.
insert into public.shifts (tenant_id, branch_id, employee_id, shift_date, starts_at, ends_at, status) values
  (:'firma', :'pob_a', :'jana', :'dnes',               '10:00', '18:00', 'planned'),
  (:'firma', :'pob_a', :'jana', :'dnes',               '19:00', '21:00', 'cancelled'),
  (:'firma', :'pob_a', :'jana', :'m_plus'::date + 4,   '10:00', '18:00', 'planned'),
  (:'firma', :'pob_a', :'jana', :'m_plus'::date + 5,   '10:00', '14:00', 'confirmed'),
  (:'firma', :'pob_a', :'jana', :'m_plus'::date + 6,   '10:00', '18:00', 'cancelled'),
  (:'firma', :'pob_b', :'jana', :'m_plus'::date + 7,   '10:00', '12:00', 'planned'),
  (:'firma', :'pob_a', :'novy', :'m_plus'::date + 4,   '10:00', '14:00', 'planned'),
  (:'firma', :'pob_b', :'petr', :'m_plus'::date + 4,   '10:00', '14:00', 'planned'),
  (:'cizi_firma', :'pob_cizi', :'jana', :'m_plus'::date + 10, '10:00', '18:00', 'planned');
insert into public.shifts (tenant_id, branch_id, employee_id, shift_date, starts_at, ends_at, pauza_od, pauza_do, status)
values (:'firma', :'pob_a', :'jana', :'m_plus'::date + 8, '10:00', '20:00', '14:00', '16:00', 'planned');

-- Zálohy (přímo do tabulky jako superuživatel; měsíc dá spoušť nebo
-- se zadá). Jana: 1 000 Kč dnes (m0), 300 Kč dnes za PŘEDCHOZÍ měsíc,
-- 500 Kč dnes stornovaná, 700 Kč s podvrženou CIZÍ firmou.
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date) values
  (:'firma', :'pob_a', :'jana', 100000, :'dnes');
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date, mesic) values
  (:'firma', :'pob_a', :'jana', 30000, :'dnes', :'m_minus');
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date, stav, storno_duvod) values
  (:'firma', :'pob_a', :'jana', 50000, :'dnes', 'stornovana', 'krok142 storno');
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date) values
  (:'cizi_firma', :'pob_cizi', :'jana', 70000, :'dnes');

update public.employees set deleted_at = now() where id = :'smazany';

select pg_temp.check('příprava: Jana má v předchozím měsíci 450 min a 1 500 Kč (paušál odečten)',
  (select v.odpracovano_minut = 450 and v.vydelano_haleru = 150000 from app.earnings(:'jana', :'m_minus') v));


-- =====================================================================
\echo '== 0. Katalog: definer a granty ============================'
-- =====================================================================
-- PRVNÍ schválně (poučení z krok141): přepnutí na invoker by jinak
-- shodilo dřívější kontrolu chování a tahle by se nedočkala.

select pg_temp.check('mzdova_karta je security definer s prázdnou search_path',
  (select p.prosecdef and p.proconfig @> array['search_path=""']
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'mzdova_karta'));
select pg_temp.check('mzdova_karta: authenticated ano, anon ne',
  has_function_privilege('authenticated', 'public.mzdova_karta(uuid, date, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.mzdova_karta(uuid, date, uuid)', 'execute'));
select pg_temp.check('plan_podle_rozpisu: zvenku nikdo (authenticated, anon, public)',
  not has_function_privilege('authenticated', 'app.plan_podle_rozpisu(uuid, date)', 'execute')
  and not has_function_privilege('anon', 'app.plan_podle_rozpisu(uuid, date)', 'execute')
  and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  where n.nspname = 'app' and p.proname = 'plan_podle_rozpisu'
                    and a.grantee = 0 and a.privilege_type = 'EXECUTE'));
select pg_temp.check('vydelky_prehled zůstala definer a pro authenticated',
  (select p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'vydelky_prehled')
  and has_function_privilege('authenticated', 'public.vydelky_prehled(uuid, uuid, date)', 'execute'));
select pg_temp.check('mzdova_karta je jen jedna (PostgREST nemá dva kandidáty)',
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'mzdova_karta') = 1);


-- =====================================================================
\echo '== 1. Svoje karta: čísla ===================================='
-- =====================================================================

set role authenticated;
select set_config('test.user_id', :'u_jana', false);

select pg_temp.check('Jana, předchozí měsíc: 1 řádek, svůj, DPP, 450 min, 1 500 Kč, plán 0, zálohy 300 Kč',
  (select count(*) = 1
          and bool_and(k.employee_id = :'jana' and k.vlastni and k.uvazek = 'dpp'
                       and k.odpracovano_minut = 450 and k.vydelano_haleru = 150000 and not k.sazba_chybi
                       and k.plan_minut = 0 and k.plan_haleru = 0 and k.plan_smen = 0
                       and k.zalohy_haleru = 30000 and k.zobrazeni = 'odecitat')
     from public.mzdova_karta(:'firma', :'m_minus') k));

select pg_temp.check('Jana, tento měsíc: plán jen dnešní směna 450 min / 1 500 Kč (zrušená ne), zálohy 1 000 Kč (storno ani cizí firma ne)',
  (select k.plan_minut = 450 and k.plan_haleru = 150000 and k.plan_smen = 1
          and k.zalohy_haleru = 100000 and k.odpracovano_minut = 0
     from public.mzdova_karta(:'firma', :'m0') k));

select pg_temp.check('Jana, příští měsíc: plán 1 290 min, 4 300 Kč, 4 směny (zrušená a cizí firma ne, B ano, trhaná 480)',
  (select k.plan_minut = 1290 and k.plan_haleru = 430000 and k.plan_smen = 4 and not k.plan_sazba_chybi
     from public.mzdova_karta(:'firma', :'m_plus') k));

select pg_temp.check('Jana s vlastním id místo NULL: tentýž řádek',
  (select row(k.*) from public.mzdova_karta(:'firma', :'m_minus', :'jana') k)
  = (select row(k.*) from public.mzdova_karta(:'firma', :'m_minus') k));

select pg_temp.check('den uprostřed měsíce = celý měsíc (p_mesic se ořízne)',
  (select row(k.*) from public.mzdova_karta(:'firma', (:'m_plus'::date + 14)) k)
  = (select row(k.*) from public.mzdova_karta(:'firma', :'m_plus') k));

select set_config('test.user_id', :'u_mzdy_a', false);
select pg_temp.check('Nový (bez sazby) přes mzdovou A: plán 240 min, 0 Kč, příznak bez sazby',
  (select k.plan_minut = 240 and k.plan_haleru = 0 and k.plan_sazba_chybi and k.uvazek = 'dpc'
     from public.mzdova_karta(:'firma', :'m_plus', :'novy') k));


-- =====================================================================
\echo '== 2. Shoda s Výdělky ======================================='
-- =====================================================================
-- Karta i Výdělky volají app.plan_podle_rozpisu a app.earnings. Tady se
-- to ověřuje na výstupu: u každého člověka, kterého mzdová F vidí,
-- a ve třech měsících je plán i výdělek karty přesně ten z Výdělků.

select set_config('test.user_id', :'u_mzdy_f', false);
select pg_temp.check('Výdělky vidí v příštím měsíci aspoň 3 lidi s plánem (jinak by shoda nic neměřila)',
  (select count(*) from public.vydelky_prehled(:'firma', null, :'m_plus') v where v.plan_smen > 0) >= 3);

select pg_temp.check('karta == Výdělky: odpracováno, vyděláno, plán (minuty, haléře, bez sazby, směny), zálohy',
  not exists (
    select 1
    from unnest(array[:'m_minus', :'m0', :'m_plus']::date[]) mes(m)
    cross join lateral public.vydelky_prehled(:'firma', null, mes.m) v
    cross join lateral public.mzdova_karta(:'firma', mes.m, v.employee_id) k
    where (k.odpracovano_minut, k.vydelano_haleru, k.plan_minut, k.plan_haleru,
           k.plan_sazba_chybi, k.plan_smen, k.zalohy_haleru)
          is distinct from
          (v.odpracovano_minut, v.vydelano_haleru, v.plan_minut, v.plan_haleru,
           v.plan_sazba_chybi, v.plan_smen, v.zalohy_haleru)));

select pg_temp.check('… a každý řádek Výdělků má kartu (shoda neprošla tím, že karta mlčí)',
  (select count(*) from unnest(array[:'m_minus', :'m0', :'m_plus']::date[]) mes(m)
          cross join lateral public.vydelky_prehled(:'firma', null, mes.m) v)
  = (select count(*) from unnest(array[:'m_minus', :'m0', :'m_plus']::date[]) mes(m)
          cross join lateral public.vydelky_prehled(:'firma', null, mes.m) v
          cross join lateral public.mzdova_karta(:'firma', mes.m, v.employee_id) k));


-- =====================================================================
\echo '== 3. Kdo vidí čí kartu ===================================='
-- =====================================================================

select set_config('test.user_id', :'u_jana', false);
select pg_temp.check('Jana bez práva: cizí kartu (Petr) nedostane',
  not exists (select 1 from public.mzdova_karta(:'firma', :'m_minus', :'petr')));
select pg_temp.check('Jana bez parametru: jen svoje, nikoho dalšího',
  (select count(*) from public.mzdova_karta(:'firma', :'m_minus')) = 1);

select set_config('test.user_id', :'u_mzdy_a', false);
select pg_temp.check('mzdová A (payroll.read na A): Janu z A vidí, cizí = ne svoje',
  (select k.vlastni = false and k.vydelano_haleru = 150000
     from public.mzdova_karta(:'firma', :'m_minus', :'jana') k));
select pg_temp.check('mzdová A: Petra z pobočky B ne',
  not exists (select 1 from public.mzdova_karta(:'firma', :'m_minus', :'petr')));
select pg_temp.check('mzdová A: majitele (záznam bez pobočky) ne — na to je třeba právo za firmu',
  not exists (select 1 from public.mzdova_karta(:'firma', :'m_minus', :'majitel')));

select set_config('test.user_id', :'u_mzdy_f', false);
select pg_temp.check('mzdová F (payroll.read za firmu): Petra i majitele vidí',
  (select k.vydelano_haleru = 60000 from public.mzdova_karta(:'firma', :'m_minus', :'petr') k)
  -- Majitel je z app.create_tenant „ico“ (OSVČ): karta pak čistou mzdu
  -- nepočítá, ale hodiny a hrubou ano.
  and (select k.vydelano_haleru = 60000 and k.uvazek = 'ico'
         from public.mzdova_karta(:'firma', :'m_minus', :'majitel') k));
select pg_temp.check('mzdová F bez parametru: jen SVOJE karta, ne všichni, které smí vidět',
  (select count(*) = 1 and bool_and(k.employee_id = :'mzdy_f' and k.vlastni)
     from public.mzdova_karta(:'firma', :'m_minus') k));
select pg_temp.check('mzdová F: smazaný zaměstnanec nic',
  not exists (select 1 from public.mzdova_karta(:'firma', :'m_minus', :'smazany')));
select pg_temp.check('mzdová F: Jana s CIZÍ firmou v parametru nic (záznam patří naší)',
  not exists (select 1 from public.mzdova_karta(:'cizi_firma', :'m_minus', :'jana')));

select set_config('test.user_id', :'u_cizi', false);
select pg_temp.check('majitel cizí firmy: naši Janu nedostane ani přes naši, ani přes svou firmu',
  not exists (select 1 from public.mzdova_karta(:'firma', :'m_minus', :'jana'))
  and not exists (select 1 from public.mzdova_karta(:'cizi_firma', :'m_minus', :'jana')));
-- U Jany drží i can_read_scoped (její pobočka patří naší firmě). Náš
-- majitel pobočku nemá: přes cizí firmu by ho pustilo has_access(cizí
-- firma, payroll.read, null) a drží jen e.tenant_id = p_tenant.
-- (Rozbití 1. 12.: bez toho filtru předchozí kontrola prošla.)
select pg_temp.check('majitel cizí firmy: našeho majitele (bez pobočky) přes svou firmu nedostane',
  not exists (select 1 from public.mzdova_karta(:'cizi_firma', :'m_minus', :'majitel')));

select set_config('test.user_id', :'u_pozast', false);
select pg_temp.check('pozastavené členství: ani svoje karta',
  not exists (select 1 from public.mzdova_karta(:'firma', :'m_minus'))
  and not exists (select 1 from public.mzdova_karta(:'firma', :'m_minus', :'pozast')));

select set_config('test.user_id', :'u_clen', false);
select pg_temp.check('člen bez našeho záznamu: nic — ani svůj záznam z cizí firmy',
  not exists (select 1 from public.mzdova_karta(:'firma', :'m_minus')));
select pg_temp.check('… a v cizí firmě, kde záznam má, ale členem není: taky nic',
  not exists (select 1 from public.mzdova_karta(:'cizi_firma', :'m_minus')));

select set_config('test.user_id', '', false);
select pg_temp.check('nepřihlášený: nic',
  not exists (select 1 from public.mzdova_karta(:'firma', :'m_minus'))
  and not exists (select 1 from public.mzdova_karta(:'firma', :'m_minus', :'jana')));


-- =====================================================================
\echo '== 4. Zálohy a volba firmy ================================='
-- =====================================================================

reset role;
update public.tenant_settings set zalohy_zobrazeni = 'neukazovat' where tenant_id = :'firma';
set role authenticated;

select set_config('test.user_id', :'u_jana', false);
select pg_temp.check('„neukazovat“: Jana svoje zálohy nevidí (NULL, ne 0), volba přijde',
  (select k.zalohy_haleru is null and k.zobrazeni = 'neukazovat'
     from public.mzdova_karta(:'firma', :'m0') k));

select set_config('test.user_id', :'u_mzdy_f', false);
select pg_temp.check('„neukazovat“ platí jen pro vlastní kartu: mzdová F Janiny zálohy vidí (1 000 Kč)',
  (select k.zalohy_haleru = 100000 and k.zobrazeni = 'odecitat'
     from public.mzdova_karta(:'firma', :'m0', :'jana') k));

reset role;
update public.tenant_settings set zalohy_zobrazeni = 'jen_ukazat' where tenant_id = :'firma';
set role authenticated;
select set_config('test.user_id', :'u_jana', false);
select pg_temp.check('„jen ukázat“: Jana zálohy vidí, volba přijde',
  (select k.zalohy_haleru = 100000 and k.zobrazeni = 'jen_ukazat'
     from public.mzdova_karta(:'firma', :'m0') k));

reset role;
update public.tenant_settings set zalohy_zobrazeni = 'odecitat' where tenant_id = :'firma';
select set_config('test.user_id', '', false);


\echo '== KROK 142 HOTOV ============================================'
