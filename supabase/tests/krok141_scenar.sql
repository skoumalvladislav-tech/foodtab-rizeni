-- Scénář pro krok 141 — záloha patří k měsíci.
--
-- Pokrývá 20261203100000_zalohy_mesic.sql (zadání Šéfíka 1. 12. 2026:
-- „u vyplácení záloh přidej možnost aby se vydaná záloha vztahovala
-- k určitému měsíci").
--
-- Číslo 141: 111–119 má rozpracovaná Finance Fáze 0, 130 a 131 Docházka,
-- 140 rezervace. Stojí na VLASTNÍ firmě, na datech předchozích scénářů
-- nezávisí:
--   node scripts/scenare-pglite.mjs krok141_scenar
--
-- NEZÁVISÍ NA DNI BĚHU. Všechny měsíce se počítají od dnešního
-- provozního dne pobočky A (m0 = jeho měsíc, m_minus = předchozí,
-- m_plus = následující, m_minus2 = předminulý). Výplata přes
-- vyplatit_zalohu jde vždycky „dnes".
--
-- ---------------------------------------------------------------------
-- CO SE TU HLÍDÁ
--
--  1. Sloupec a pravidla na tabulce: zápis bez měsíce dostane měsíc dne
--     výplaty (spoušť); měsíc uprostřed měsíce a měsíc o dva vedle
--     spadnou na omezení — ZADANÉ hodnoty, kam spoušť nesahá.
--  2. Výplata s měsícem: uloží se zvolený (i oříznutý na první den),
--     bez měsíce měsíc výplaty, mimo ±1 spadne s hláškou; varování se
--     počítá za měsíc zálohy; upozornění nese měsíc; totéž číslo
--     odeslání s jiným měsícem spadne, se stejným (nebo bez) projde
--     jako opakování.
--  3. Součty podle měsíce zálohy: Výdělky, Po dnech, Můj účet, dlaždice
--     výdělku. Staré zálohy (bez zadaného měsíce) se počítají PŘESNĚ
--     jako dřív podle dne výplaty.
--  4. Seznam Záloh a moje nepotvrzené zálohy vracejí měsíc; seznam
--     obsahuje vyplacené v období i patřící do něj.
--  5. Změna měsíce: kdo smí (advances.manage na pobočce výdeje), cizí
--     firma, stornovaná, rozsah, „uzavřený" měsíc (otázka 299), audit,
--     a že se součty přestěhují.
--  6. Katalog: granty a definer (v souboru PRVNÍ, oddíl 0).
--
-- Výjimky se kontrolují i s HLÁŠKOU, ne jen s kódem: rozsah měsíce
-- hlídá omezení na tabulce i funkce (kvůli hlášce) — vyndání funkční
-- kontroly by jinak prošlo nepoznané, spadlo by to jen na omezení.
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

-- Spadne příkaz s TÍMHLE kódem a TOUHLE hláškou? Jiná výjimka = ne.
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

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== Příprava ================================================='
-- =====================================================================

insert into auth.users (id, email, raw_user_meta_data) values
  ('14114100-0000-0000-0000-000000000001', 'majitel141@foodtab.cz', '{"full_name":"Majitel Stočtyřicetjedna"}'),
  ('14114100-0000-0000-0000-000000000002', 'vedouci141@foodtab.cz', '{"full_name":"Vedoucí Stočtyřicetjedna"}'),
  ('14114100-0000-0000-0000-000000000003', 'mzdy141@foodtab.cz',    '{"full_name":"Mzdová Stočtyřicetjedna"}'),
  ('14114100-0000-0000-0000-000000000004', 'jana141@foodtab.cz',    '{"full_name":"Jana Stočtyřicetjedna"}'),
  ('14114100-0000-0000-0000-000000000009', 'cizi141@jinafirma.cz',  '{"full_name":"Cizí Stočtyřicetjedna"}');

\set u_majitel 14114100-0000-0000-0000-000000000001
\set u_vedouci 14114100-0000-0000-0000-000000000002
\set u_mzdy 14114100-0000-0000-0000-000000000003
\set u_jana 14114100-0000-0000-0000-000000000004
\set u_cizi 14114100-0000-0000-0000-000000000009

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select app.create_tenant('Krok141 Zálohy s.r.o.', 'Majitel Stočtyřicetjedna') as firma \gset
select set_config('test.user_id', :'u_cizi', false);
select app.create_tenant('Krok141 Cizí s.r.o.', 'Cizí Stočtyřicetjedna') as cizi_firma \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok141 A', 'krok141-a') returning id as pob_a \gset
insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok141 B', 'krok141-b') returning id as pob_b \gset

insert into public.employees (tenant_id, branch_id, user_id, full_name) values
  (:'firma', :'pob_a', :'u_vedouci', 'Vedoucí Stočtyřicetjedna'),
  (:'firma', :'pob_a', :'u_mzdy',    'Mzdová Stočtyřicetjedna'),
  (:'firma', :'pob_a', :'u_jana',    'Jana Stočtyřicetjedna'),
  (:'firma', :'pob_a', null,         'Stará Stočtyřicetjedna'),
  (:'firma', :'pob_b', null,         'Petr Stočtyřicetjedna'),
  (:'firma', :'pob_b', null,         'Pokus Stočtyřicetjedna');

select max(id::text) filter (where full_name = 'Vedoucí Stočtyřicetjedna') as vedouci,
       max(id::text) filter (where full_name = 'Mzdová Stočtyřicetjedna')  as mzdy,
       max(id::text) filter (where full_name = 'Jana Stočtyřicetjedna')    as jana,
       max(id::text) filter (where full_name = 'Stará Stočtyřicetjedna')   as stara,
       max(id::text) filter (where full_name = 'Petr Stočtyřicetjedna')    as petr,
       max(id::text) filter (where full_name = 'Pokus Stočtyřicetjedna')   as pokus
from public.employees where tenant_id = :'firma' \gset

-- Členství bez role (jako krok101): práva má každý jen ta, co mu tu
-- výslovně přidáme.
-- Vedoucí: zálohy jen na A. Mzdová: payroll.read za firmu, zálohy NE.
-- Jana: jen členství, žádné právo (svoje vidí jako každý).
insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted) values
  (:'firma', :'vedouci', 'advances.manage', true),
  (:'firma', :'mzdy',    'payroll.read',    true);

insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'u_vedouci', null, 'branch', 'active'),
  (:'firma', :'u_mzdy',    null, 'tenant', 'active'),
  (:'firma', :'u_jana',    null, 'branch', 'active');
insert into public.membership_branches (membership_id, branch_id)
select m.id, :'pob_a'::uuid
  from public.memberships m
 where m.tenant_id = :'firma' and m.scope = 'branch';

insert into public.employee_rates (tenant_id, employee_id, hourly_haleru, valid_from) values
  (:'firma', :'jana',  20000, '2020-01-01'),
  (:'firma', :'stara', 20000, '2020-01-01');

-- Měsíce od DNEŠNÍHO provozního dne pobočky A.
select d.dnes,
       date_trunc('month', d.dnes::timestamp)::date                          as m0,
       (date_trunc('month', d.dnes::timestamp) - interval '1 month')::date   as m_minus,
       (date_trunc('month', d.dnes::timestamp) - interval '2 months')::date  as m_minus2,
       (date_trunc('month', d.dnes::timestamp) + interval '1 month')::date   as m_plus,
       (date_trunc('month', d.dnes::timestamp) + interval '2 months')::date  as m_plus2
from (select app.business_date(:'pob_a', now()) as dnes) d \gset

-- Jana odpracovala v předchozím měsíci jednu směnu 8 h (200 Kč/h),
-- v tomhle měsíci zatím nic. Na tom stojí varování (oddíl 2).
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, occurred_at) values
  (:'firma', :'pob_a', :'jana', 'in',  (:'m_minus'::date + 9 + time '08:00') at time zone 'Europe/Prague'),
  (:'firma', :'pob_a', :'jana', 'out', (:'m_minus'::date + 9 + time '16:00') at time zone 'Europe/Prague');

select v.vydelano_haleru as jana_minus from app.earnings(:'jana', :'m_minus') v \gset
select v.vydelano_haleru as jana_m0 from app.earnings(:'jana', :'m0') v \gset

select pg_temp.check('příprava: Jana má v předchozím měsíci vyděláno aspoň 1 000 Kč, v tomhle nic',
  :'jana_minus'::integer >= 100000 and :'jana_m0'::integer = 0);


-- =====================================================================
\echo '== 0. Katalog: granty a definer ============================='
-- =====================================================================
-- PRVNÍ schválně (1. 12. 2026): s funkcí přepnutou na invoker spadla dřív
-- kontrola chování („Jana bez práva měsíc nezmění", jiná výjimka) a tahle
-- se vůbec nedočkala. Katalog nezávisí na datech, tak jde před chování.

select pg_temp.check('vyplatit_zalohu je jen jedna (PostgREST nemá dva kandidáty)',
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'vyplatit_zalohu') = 1);
select pg_temp.check('vyplatit_zalohu s měsícem: authenticated ano, anon ne',
  has_function_privilege('authenticated',
    'public.vyplatit_zalohu(uuid, uuid, integer, text, uuid, uuid, date)', 'execute')
  and not has_function_privilege('anon',
    'public.vyplatit_zalohu(uuid, uuid, integer, text, uuid, uuid, date)', 'execute'));
select pg_temp.check('zmenit_mesic_zalohy: authenticated ano, anon ne',
  has_function_privilege('authenticated', 'public.zmenit_mesic_zalohy(uuid, uuid, date)', 'execute')
  and not has_function_privilege('anon', 'public.zmenit_mesic_zalohy(uuid, uuid, date)', 'execute'));
select pg_temp.check('zmenit_mesic_zalohy je definer s prázdnou search_path',
  (select p.prosecdef and p.proconfig @> array['search_path=""']
     from pg_proc p where p.oid = to_regprocedure('public.zmenit_mesic_zalohy(uuid, uuid, date)')));
select pg_temp.check('zalohy_pobocky a moje_nepotvrzene_zalohy: authenticated ano, anon ne',
  has_function_privilege('authenticated', 'public.zalohy_pobocky(uuid, date, date, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.zalohy_pobocky(uuid, date, date, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.moje_nepotvrzene_zalohy(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.moje_nepotvrzene_zalohy(uuid)', 'execute'));
select pg_temp.check('spoušť výchozího měsíce nejde zavolat zvenku',
  not has_function_privilege('authenticated', 'app.zaloha_vychozi_mesic()', 'execute')
  and not has_function_privilege('anon', 'app.zaloha_vychozi_mesic()', 'execute'));
select pg_temp.check('měsíc jde číst (sloupcový grant), zapisovat do advances ne',
  has_column_privilege('authenticated', 'public.advances', 'mesic', 'select')
  and not has_column_privilege('authenticated', 'public.advances', 'mesic', 'update')
  and not has_table_privilege('authenticated', 'public.advances', 'update')
  and not has_table_privilege('authenticated', 'public.advances', 'insert'));

-- =====================================================================
\echo '== 1. Sloupec a pravidla na tabulce ========================='
-- =====================================================================

select pg_temp.check('advances.mesic existuje a je NOT NULL',
  exists (select 1 from pg_attribute
           where attrelid = 'public.advances'::regclass
             and attname = 'mesic' and attnotnull and not attisdropped));

-- Zápis BEZ měsíce (cesta starých scénářů a ruční opravy): spoušť dá
-- měsíc dne výplaty.
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date)
values (:'firma', :'pob_b', :'pokus', 1000, :'m_minus'::date + 20)
returning id as pokus_bez, mesic as pokus_bez_mesic \gset

select pg_temp.check('zápis bez měsíce: měsíc dne výplaty (spoušť)',
  :'pokus_bez_mesic'::date = :'m_minus'::date);

-- ZADANÉ hodnoty — spoušť je nechává být, rozhoduje omezení.
select pg_temp.check('měsíc uprostřed měsíce spadne na advances_mesic_prvni_den',
  pg_temp.spadne_hlaskou(format(
    'insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date, mesic)
     values (%L, %L, %L, 1000, %L, %L)',
    :'firma', :'pob_b', :'pokus', :'dnes', (:'m0'::date + 14)),
    '23514', 'advances_mesic_prvni_den'));

select pg_temp.check('měsíc o dva po výplatě spadne na advances_mesic_u_vyplaty',
  pg_temp.spadne_hlaskou(format(
    'insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date, mesic)
     values (%L, %L, %L, 1000, %L, %L)',
    :'firma', :'pob_b', :'pokus', :'dnes', :'m_plus2'),
    '23514', 'advances_mesic_u_vyplaty'));

select pg_temp.check('měsíc o dva před výplatou taky',
  pg_temp.spadne_hlaskou(format(
    'insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date, mesic)
     values (%L, %L, %L, 1000, %L, %L)',
    :'firma', :'pob_b', :'pokus', :'dnes', :'m_minus2'),
    '23514', 'advances_mesic_u_vyplaty'));

-- Hranice ±1 PROJDE (důkaz, že omezení není přísnější, než má).
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date, mesic)
values (:'firma', :'pob_b', :'pokus', 1000, :'dnes', :'m_minus'),
       (:'firma', :'pob_b', :'pokus', 1000, :'dnes', :'m_plus');

select pg_temp.check('předchozí i následující měsíc u výplaty omezení pustí',
  (select count(*) from public.advances
    where employee_id = :'pokus' and business_date = :'dnes'::date
      and mesic in (:'m_minus'::date, :'m_plus'::date)) = 2);


-- =====================================================================
\echo '== 2. Výplata s měsícem ====================================='
-- =====================================================================

set role authenticated;
select set_config('test.user_id', :'u_vedouci', false);

select zaloha as zal_minus, coalesce(varovani, '') as var_minus
from public.vyplatit_zalohu(:'firma', :'jana', 50000, 'krok141 za minulý', :'pob_a', null, :'m_minus') \gset

select zaloha as zal_m0, coalesce(varovani, '') as var_m0
from public.vyplatit_zalohu(:'firma', :'jana', 50000, 'krok141 za tenhle', :'pob_a', null, :'m0') \gset

-- Kterýkoli den měsíce se ořízne na první.
select zaloha as zal_plus, coalesce(varovani, '') as var_plus
from public.vyplatit_zalohu(:'firma', :'jana', 30000, 'krok141 za příští', :'pob_a', null,
                            (:'m_plus'::date + 14)) \gset

-- Bez měsíce: měsíc výplaty.
select zaloha as zal_null
from public.vyplatit_zalohu(:'firma', :'jana', 10000, 'krok141 bez měsíce', :'pob_a') \gset

reset role;

select pg_temp.check('uloženo: zvolený měsíc, den výplaty dnes (předchozí měsíc)',
  (select mesic = :'m_minus'::date and business_date = :'dnes'::date
     from public.advances where id = :'zal_minus'));
select pg_temp.check('uloženo: tenhle měsíc',
  (select mesic from public.advances where id = :'zal_m0') = :'m0'::date);
select pg_temp.check('uloženo: den uprostřed příštího měsíce oříznutý na 1.',
  (select mesic from public.advances where id = :'zal_plus') = :'m_plus'::date);
select pg_temp.check('bez měsíce: měsíc dne výplaty',
  (select mesic from public.advances where id = :'zal_null') = :'m0'::date);

-- Varování za MĚSÍC ZÁLOHY: za předchozí měsíc má Jana vyděláno víc
-- než 500 Kč, za tenhle nic. Kdyby se počítalo za měsíc výplaty,
-- varovala by obě.
select pg_temp.check('varování: za předchozí měsíc (vyděláno víc) žádné',
  :'var_minus' = '');
-- Celé věty: „bude vyplaceno" sčítá jen zálohy TÉHOŽ měsíce (500 Kč,
-- ne 1 000 Kč i se zálohou za předchozí).
select pg_temp.check('varování: za tenhle měsíc „Odpracováno zatím 0 Kč, … bude vyplaceno 500 Kč."',
  :'var_m0' = 'Odpracováno zatím 0 Kč, po téhle záloze bude vyplaceno 500 Kč.');
select pg_temp.check('varování: za příští měsíc „V měsíci, ke kterému záloha patří, … 300 Kč."',
  :'var_plus' = 'V měsíci, ke kterému záloha patří, je odpracováno zatím 0 Kč, po téhle záloze bude za něj vyplaceno 300 Kč.');

select pg_temp.check('upozornění příjemci nese měsíc zálohy',
  (select n.telo ->> 'mesic' from public.notifications n
    where n.druh = 'zaloha.vyplacena' and n.user_id = :'u_jana'
      and n.telo ->> 'zaloha' = :'zal_minus') = :'m_minus');

select pg_temp.check('audit výplaty nese měsíc',
  (select l.after ->> 'mesic' from public.audit_log l
    where l.action = 'advance.vyplaceno' and l.entity_id = :'zal_minus') = :'m_minus');

set role authenticated;
select set_config('test.user_id', :'u_vedouci', false);

select pg_temp.check('měsíc o dva před výplatou: spadne s hláškou funkce',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu(%L, %L, 10000, %L, %L, null, %L)',
    :'firma', :'jana', 'krok141 daleko', :'pob_a', :'m_minus2'),
    '23514', 'jen k měsíci výplaty, k předchozímu nebo k následujícímu'));
select pg_temp.check('měsíc o dva po výplatě taky',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu(%L, %L, 10000, %L, %L, null, %L)',
    :'firma', :'jana', 'krok141 daleko', :'pob_a', :'m_plus2'),
    '23514', 'jen k měsíci výplaty, k předchozímu nebo k následujícímu'));

-- Číslo odeslání a měsíc (hlavička migrace, bod 7).
\set klic1 14114100-0000-0000-0000-0000000000a1
select zaloha as zal_k1, opakovane::text as k1_poprve
from public.vyplatit_zalohu(:'firma', :'jana', 40000, 'krok141 klíč', :'pob_a', :'klic1', :'m_minus') \gset
select zaloha as zal_k1b, opakovane::text as k1_podruhe
from public.vyplatit_zalohu(:'firma', :'jana', 40000, 'krok141 klíč', :'pob_a', :'klic1', :'m_minus') \gset
select zaloha as zal_k1c, opakovane::text as k1_bez_mesice
from public.vyplatit_zalohu(:'firma', :'jana', 40000, 'krok141 klíč', :'pob_a', :'klic1') \gset
select zaloha as zal_k1d, opakovane::text as k1_jiny_den
from public.vyplatit_zalohu(:'firma', :'jana', 40000, 'krok141 klíč', :'pob_a', :'klic1',
                            (:'m_minus'::date + 10)) \gset

select pg_temp.check('totéž odeslání se stejným měsícem: opakování, táž záloha',
  :'k1_poprve' = 'false' and :'k1_podruhe' = 'true' and :'zal_k1b' = :'zal_k1');
select pg_temp.check('… bez měsíce (stará aplikace): opakování',
  :'k1_bez_mesice' = 'true' and :'zal_k1c' = :'zal_k1');
select pg_temp.check('… jiný den TÉHOŽ měsíce: opakování',
  :'k1_jiny_den' = 'true' and :'zal_k1d' = :'zal_k1');
select pg_temp.check('totéž odeslání s JINÝM měsícem: spadne „patří jiné záloze"',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu(%L, %L, 40000, %L, %L, %L, %L)',
    :'firma', :'jana', 'krok141 klíč', :'pob_a', :'klic1', :'m0'),
    '23514', 'Tohle odeslání už patří jiné záloze'));

reset role;

select pg_temp.check('… a zapsaná je s tím číslem pořád jen jedna, za předchozí měsíc',
  (select count(*) from public.advances
    where tenant_id = :'firma' and klic_odeslani = :'klic1'::uuid) = 1
  and (select mesic from public.advances where id = :'zal_k1') = :'m_minus'::date);

set role authenticated;
select set_config('test.user_id', :'u_mzdy', false);
select pg_temp.check('jen payroll.read zálohu nevyplatí (ani s měsícem)',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu(%L, %L, 10000, %L, %L, null, %L)',
    :'firma', :'jana', 'krok141 mzdy', :'pob_a', :'m0'),
    '42501', 'Vyplácet zálohy smí jen'));
reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== 3. Součty podle měsíce zálohy ==========================='
-- =====================================================================
--
-- Jana teď (všechno vyplacené DNES):
--   předchozí měsíc  50 000 + 40 000 (klíč)  =  90 000 haléřů
--   tenhle měsíc     50 000 + 10 000 (bez)   =  60 000
--   příští měsíc     30 000                  =  30 000

-- Stará záloha = zápis BEZ měsíce, jak vypadají zálohy převedené
-- migrací. Dva dny výplaty ve dvou měsících.
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date) values
  (:'firma', :'pob_a', :'stara', 70000, :'m_minus'::date + 3),
  (:'firma', :'pob_a', :'stara', 20000, :'dnes');

set role authenticated;
select set_config('test.user_id', :'u_mzdy', false);

select pg_temp.check('Výdělky, předchozí měsíc: Jana 900 Kč (zálohy vyplacené dnes za předchozí)',
  (select v.zalohy_haleru from public.vydelky_prehled(:'firma', null, :'m_minus') v
    where v.employee_id = :'jana') = 90000);
select pg_temp.check('Výdělky, tenhle měsíc: Jana 600 Kč (ne 1 800 podle dne výplaty)',
  (select v.zalohy_haleru from public.vydelky_prehled(:'firma', null, :'m0') v
    where v.employee_id = :'jana') = 60000);
select pg_temp.check('Výdělky, příští měsíc: Jana 300 Kč',
  (select v.zalohy_haleru from public.vydelky_prehled(:'firma', null, :'m_plus') v
    where v.employee_id = :'jana') = 30000);

-- Staré zálohy přesně jako dřív: součet podle dne výplaty v měsíci.
select pg_temp.check('stará záloha se počítá jako dřív: předchozí měsíc = podle dne výplaty',
  (select v.zalohy_haleru from public.vydelky_prehled(:'firma', null, :'m_minus') v
    where v.employee_id = :'stara')
  = (select sum(a.castka_haleru) from public.advances a
      where a.employee_id = :'stara' and a.stav <> 'stornovana'
        and a.business_date between :'m_minus'::date and app.konec_mesice(:'m_minus')));
select pg_temp.check('… a tenhle měsíc taky (200 Kč)',
  (select v.zalohy_haleru from public.vydelky_prehled(:'firma', null, :'m0') v
    where v.employee_id = :'stara') = 20000);

-- Po dnech (lidé s domovskou A): záloha za předchozí měsíc stojí
-- v tabulce předchozího měsíce, na DNI VÝPLATY (dnes).
select pg_temp.check('Po dnech, předchozí měsíc: součet záloh = součet po lidech (Jana + Stará)',
  (select sum(d.zalohy_haleru) from public.vydelky_po_dnech(:'firma', :'pob_a', :'m_minus') d)
  = (select sum(v.zalohy_haleru) from public.vydelky_prehled(:'firma', :'pob_a', :'m_minus') v));
select pg_temp.check('… a dnešní den (z jiného měsíce) v ní má 900 Kč',
  (select d.zalohy_haleru from public.vydelky_po_dnech(:'firma', :'pob_a', :'m_minus') d
    where d.den = :'dnes'::date) = 90000);
select pg_temp.check('Po dnech, tenhle měsíc: dnes 800 Kč (Jana 600 + Stará 200), ne 2 400',
  (select d.zalohy_haleru from public.vydelky_po_dnech(:'firma', :'pob_a', :'m0') d
    where d.den = :'dnes'::date) = 80000);

reset role;
set role authenticated;
select set_config('test.user_id', :'u_jana', false);

select pg_temp.check('Můj účet, předchozí měsíc: zálohy 900 Kč',
  (select sum(u.zalohy_haleru) from public.muj_pracovni_ucet(:'firma', :'m_minus') u) = 90000);
select pg_temp.check('… poslední průběžný zůstatek = vyděláno − 900 Kč (stojí na dnešku)',
  (select u.zustatek_haleru from public.muj_pracovni_ucet(:'firma', :'m_minus') u
    order by u.den desc limit 1) = :'jana_minus'::bigint - 90000
  and (select max(u.den) from public.muj_pracovni_ucet(:'firma', :'m_minus') u) = :'dnes'::date);
select pg_temp.check('Můj účet, tenhle měsíc: 600 Kč; příští: 300 Kč',
  (select sum(u.zalohy_haleru) from public.muj_pracovni_ucet(:'firma', :'m0') u) = 60000
  and (select sum(u.zalohy_haleru) from public.muj_pracovni_ucet(:'firma', :'m_plus') u) = 30000);
select pg_temp.check('Dlaždice výdělku (muj_vyplatni_prehled): předchozí 900, tenhle 600, zbývá sedí',
  (select p.zalohy_haleru from public.muj_vyplatni_prehled(:'firma', :'m_minus') p) = 90000
  and (select p.zbyva_haleru from public.muj_vyplatni_prehled(:'firma', :'m_minus') p) = :'jana_minus'::integer - 90000
  and (select p.zalohy_haleru from public.muj_vyplatni_prehled(:'firma', :'m0') p) = 60000);

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== 4. Seznam Záloh a moje nepotvrzené ======================='
-- =====================================================================

set role authenticated;
select set_config('test.user_id', :'u_vedouci', false);

select pg_temp.check('seznam za tenhle měsíc: vyplacené v něm (i za jiné měsíce) s měsícem u sebe',
  (select count(*) from public.zalohy_pobocky(:'firma', :'m0', app.konec_mesice(:'m0')) z
    where z.employee_id = :'jana') = 5
  and (select z.mesic from public.zalohy_pobocky(:'firma', :'m0', app.konec_mesice(:'m0')) z
        where z.id = :'zal_minus') = :'m_minus'::date);
select pg_temp.check('seznam za příští měsíc: jen záloha, která do něj patří',
  (select array_agg(z.id::text) from public.zalohy_pobocky(:'firma', :'m_plus', app.konec_mesice(:'m_plus')) z
    where z.employee_id = :'jana') = array[:'zal_plus']);
select pg_temp.check('seznam za předchozí měsíc: zálohy za něj vyplacené dnes i Stará, ne tenhle měsíc',
  (select count(*) from public.zalohy_pobocky(:'firma', :'m_minus', app.konec_mesice(:'m_minus')) z
    where z.id in (:'zal_minus', :'zal_k1')) = 2
  and not exists (select 1 from public.zalohy_pobocky(:'firma', :'m_minus', app.konec_mesice(:'m_minus')) z
                   where z.id in (:'zal_m0', :'zal_null', :'zal_plus'))
  and exists (select 1 from public.zalohy_pobocky(:'firma', :'m_minus', app.konec_mesice(:'m_minus')) z
               where z.employee_id = :'stara' and z.mesic = :'m_minus'::date));

reset role;
set role authenticated;
select set_config('test.user_id', :'u_jana', false);

select pg_temp.check('Jana bez práva seznam Záloh nevidí',
  not exists (select 1 from public.zalohy_pobocky(:'firma', :'m0', app.konec_mesice(:'m0'))));
select pg_temp.check('moje nepotvrzené zálohy nesou měsíc',
  (select n.mesic from public.moje_nepotvrzene_zalohy(:'firma') n where n.id = :'zal_minus') = :'m_minus'::date
  and (select n.mesic from public.moje_nepotvrzene_zalohy(:'firma') n where n.id = :'zal_plus') = :'m_plus'::date);

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== 5. Změna měsíce =========================================='
-- =====================================================================

-- Záloha Petra na pobočce B (vedoucí na B právo nemá).
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date)
values (:'firma', :'pob_b', :'petr', 15000, :'dnes') returning id as zal_petr \gset

-- Dvě Janiny staré: vyplacená v předminulém měsíci („uzavřený") a v předchozím.
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date)
values (:'firma', :'pob_a', :'jana', 12000, :'m_minus2'::date + 4) returning id as zal_stara2 \gset
insert into public.advances (tenant_id, branch_id, employee_id, castka_haleru, business_date)
values (:'firma', :'pob_a', :'jana', 13000, :'m_minus'::date + 4) returning id as zal_stara1 \gset

select count(*) as audit_pred from public.audit_log where action = 'advance.mesic' and tenant_id = :'firma' \gset

set role authenticated;

select set_config('test.user_id', :'u_jana', false);
select pg_temp.check('Jana (bez práva) měsíc nezmění',
  pg_temp.spadne_hlaskou(format('select public.zmenit_mesic_zalohy(%L, %L, %L)',
    :'firma', :'zal_m0', :'m_minus'), '42501', 'smí změnit jen ten, kdo zálohy vyplácí'));

select set_config('test.user_id', :'u_mzdy', false);
select pg_temp.check('jen payroll.read měsíc nezmění',
  pg_temp.spadne_hlaskou(format('select public.zmenit_mesic_zalohy(%L, %L, %L)',
    :'firma', :'zal_m0', :'m_minus'), '42501', 'smí změnit jen ten, kdo zálohy vyplácí'));

select set_config('test.user_id', :'u_vedouci', false);
select pg_temp.check('vedoucí A nezmění zálohu vydanou na B',
  pg_temp.spadne_hlaskou(format('select public.zmenit_mesic_zalohy(%L, %L, %L)',
    :'firma', :'zal_petr', :'m_minus'), '42501', 'smí změnit jen ten, kdo zálohy vyplácí'));

select set_config('test.user_id', :'u_cizi', false);
select pg_temp.check('cizí firma pod svou firmou: „Taková záloha tu není"',
  pg_temp.spadne_hlaskou(format('select public.zmenit_mesic_zalohy(%L, %L, %L)',
    :'cizi_firma', :'zal_m0', :'m_minus'), 'P0002', 'Taková záloha tu není'));
select pg_temp.check('cizí firma pod naší firmou: bez práva',
  pg_temp.spadne_hlaskou(format('select public.zmenit_mesic_zalohy(%L, %L, %L)',
    :'firma', :'zal_m0', :'m_minus'), '42501', 'smí změnit jen ten, kdo zálohy vyplácí'));

select set_config('test.user_id', :'u_vedouci', false);

select pg_temp.check('mimo ±1 od měsíce výplaty: spadne s hláškou',
  pg_temp.spadne_hlaskou(format('select public.zmenit_mesic_zalohy(%L, %L, %L)',
    :'firma', :'zal_m0', :'m_minus2'), '23514', 'jen k měsíci výplaty, k předchozímu nebo k následujícímu'));
select pg_temp.check('bez měsíce: „Vyberte měsíc"',
  pg_temp.spadne_hlaskou(format('select public.zmenit_mesic_zalohy(%L, %L, null)',
    :'firma', :'zal_m0'), '23514', 'Vyberte měsíc'));
select pg_temp.check('„uzavřený": vyplacená předminulý měsíc, změnit nejde',
  pg_temp.spadne_hlaskou(format('select public.zmenit_mesic_zalohy(%L, %L, %L)',
    :'firma', :'zal_stara2', :'m_minus'), '23514', 'jen do konce měsíce, který následuje po výplatě'));

select public.zmenit_mesic_zalohy(:'firma', :'zal_stara1', :'m0') as stara1_novy \gset
select pg_temp.check('vyplacená minulý měsíc: změnit ještě jde (do konce tohohle)',
  :'stara1_novy'::date = :'m0'::date);

-- Hlavní cesta: záloha za tenhle měsíc přesunutá do předchozího.
select public.zmenit_mesic_zalohy(:'firma', :'zal_m0', (:'m_minus'::date + 17)) as m0_novy \gset

reset role;

select pg_temp.check('změna: vrací a ukládá první den zvoleného měsíce',
  :'m0_novy'::date = :'m_minus'::date
  and (select mesic from public.advances where id = :'zal_m0') = :'m_minus'::date);
select pg_temp.check('… den výplaty, částka ani stav se nezměnily',
  (select business_date = :'dnes'::date and castka_haleru = 50000 and stav = 'nepotvrzena'
     from public.advances where id = :'zal_m0'));
select pg_temp.check('… v auditu dva nové záznamy „advance.mesic" (Stará1 a tahle)',
  (select count(*) from public.audit_log where action = 'advance.mesic' and tenant_id = :'firma')
    = :'audit_pred'::integer + 2);
select pg_temp.check('… ten k téhle záloze nese starý a nový měsíc',
  exists (select 1 from public.audit_log l
           where l.action = 'advance.mesic' and l.entity_id = :'zal_m0'
             and l.before ->> 'mesic' = :'m0' and l.after ->> 'mesic' = :'m_minus'));

set role authenticated;
select set_config('test.user_id', :'u_mzdy', false);
select pg_temp.check('součty se přestěhovaly: předchozí 1 400 Kč, tenhle 100 Kč + Stará1 130 Kč',
  (select v.zalohy_haleru from public.vydelky_prehled(:'firma', null, :'m_minus') v
    where v.employee_id = :'jana') = 140000
  and (select v.zalohy_haleru from public.vydelky_prehled(:'firma', null, :'m0') v
        where v.employee_id = :'jana') = 23000);

select set_config('test.user_id', :'u_vedouci', false);
select public.zmenit_mesic_zalohy(:'firma', :'zal_m0', :'m_minus') as znovu \gset
reset role;
select pg_temp.check('tentýž měsíc znovu: projde, do auditu nic dalšího',
  :'znovu'::date = :'m_minus'::date
  and (select count(*) from public.audit_log where action = 'advance.mesic' and tenant_id = :'firma')
      = :'audit_pred'::integer + 2);

set role authenticated;
select set_config('test.user_id', :'u_vedouci', false);
select public.stornovat_zalohu(:'firma', :'zal_plus', 'krok141 storno');
select pg_temp.check('stornovaná: měsíc se nemění',
  pg_temp.spadne_hlaskou(format('select public.zmenit_mesic_zalohy(%L, %L, %L)',
    :'firma', :'zal_plus', :'m0'), '23514', 'Stornovaná záloha se do mezd nepočítá'));

select set_config('test.user_id', :'u_majitel', false);
select public.zmenit_mesic_zalohy(:'firma', :'zal_petr', :'m_plus') as petr_novy \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('majitel změní i zálohu z pobočky B',
  :'petr_novy'::date = :'m_plus'::date
  and (select mesic from public.advances where id = :'zal_petr') = :'m_plus'::date);


\echo '== KROK 141 HOTOV ============================================'
