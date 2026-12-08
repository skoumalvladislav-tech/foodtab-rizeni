-- Scénář pro krok 146 — vyplacení zálohy z karty zaměstnance.
--
-- Pokrývá 20261209100000_zaloha_z_karty.sql (zadání Šéfíka 3. 12. 2026:
-- „přidej na kartu zaměstnance možnost vyplatit zálohu. možnost přidej
-- jen pro majitele/ku. dále do tohoto okna stejné okénko vyplaceno na
-- zálohách").
--
-- Číslo 146: 145 má PR #199 (Lidé → Archiv). Stojí na VLASTNÍ firmě, na
-- datech předchozích scénářů nezávisí:
--   node scripts/scenare-pglite.mjs krok146_scenar
--
-- NEZÁVISÍ NA DNI ANI HODINĚ BĚHU. Měsíce i den směny se berou od
-- dnešního provozního dne pobočky A.
--
-- ---------------------------------------------------------------------
-- CO SE TU HLÍDÁ
--
--  0. Katalog: kdo smí funkce zavolat, brána běží s právy volajícího,
--     nabídka je definer s prázdnou search_path.
--  1. Nabídka pro kartu: majitel dostane pobočky, kam člověk patří;
--     kdo má všechna práva na zálohy a mzdy, ale majitel NENÍ, dostane
--     prázdno; cizí firma, cizí člověk a smazaná pobočka taky nic.
--  2. Výplata: majitel vyplatí (zvolená pobočka i měsíc, upozornění,
--     audit, totéž odeslání podruhé nic nezapíše); ředitel se všemi
--     právy NE, a nezapíše se ani koruna; pravidla výplaty (pozastavení,
--     patří sem, rozsah měsíce) platí i tudy.
--  3. Obrazovka Zálohy se NEZMĚNILA: tentýž ředitel vyplatí dál přes
--     vyplatit_zalohu.
--  4. Okénko „Vyplaceno na zálohách“: částka z mzdova_karta = součet ze
--     seznamu Záloh za týž měsíc = zálohy ve Výdělcích.
--
-- ODMÍTNUTÍ SE MĚŘÍ NA ŘEDITELI, ne na číšníkovi: má advances.manage
-- i payroll.* za celou firmu, takže ho od výplaty z karty dělí JEN to,
-- že není majitel. Na číšníkovi by kontrola prošla i nad bránou, která
-- se ptá na advances.manage.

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
\echo '== 0. Katalog: granty a kdo to spouští ======================'
-- =====================================================================

select pg_temp.check('vyplaceni_na_karte: authenticated ano, anon ne',
  has_function_privilege('authenticated', 'public.vyplaceni_na_karte(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.vyplaceni_na_karte(uuid, uuid)', 'execute'));
select pg_temp.check('vyplaceni_na_karte je definer s prázdnou search_path',
  (select p.prosecdef and p.proconfig @> array['search_path=""']
     from pg_proc p where p.oid = to_regprocedure('public.vyplaceni_na_karte(uuid, uuid)')));
select pg_temp.check('vyplatit_zalohu_z_karty: authenticated ano, anon ne',
  has_function_privilege('authenticated',
    'public.vyplatit_zalohu_z_karty(uuid, uuid, integer, text, uuid, uuid, date)', 'execute')
  and not has_function_privilege('anon',
    'public.vyplatit_zalohu_z_karty(uuid, uuid, integer, text, uuid, uuid, date)', 'execute'));
select pg_temp.check('vyplatit_zalohu_z_karty běží s právy volajícího, search_path prázdná',
  (select not p.prosecdef and p.proconfig @> array['search_path=""']
     from pg_proc p where p.oid = to_regprocedure(
       'public.vyplatit_zalohu_z_karty(uuid, uuid, integer, text, uuid, uuid, date)')));
select pg_temp.check('vyplatit_zalohu (obrazovka Zálohy) je pořád jen jedna',
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'vyplatit_zalohu') = 1);


-- =====================================================================
\echo '== Příprava ================================================='
-- =====================================================================

insert into auth.users (id, email, raw_user_meta_data) values
  ('14614600-0000-0000-0000-000000000001', 'majitel146@foodtab.cz', '{"full_name":"Majitel Stočtyřicetšest"}'),
  ('14614600-0000-0000-0000-000000000002', 'reditel146@foodtab.cz', '{"full_name":"Ředitel Stočtyřicetšest"}'),
  ('14614600-0000-0000-0000-000000000003', 'jana146@foodtab.cz',    '{"full_name":"Jana Stočtyřicetšest"}'),
  ('14614600-0000-0000-0000-000000000009', 'cizi146@jinafirma.cz',  '{"full_name":"Cizí Stočtyřicetšest"}');

\set u_majitel 14614600-0000-0000-0000-000000000001
\set u_reditel 14614600-0000-0000-0000-000000000002
\set u_jana 14614600-0000-0000-0000-000000000003
\set u_cizi 14614600-0000-0000-0000-000000000009

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select app.create_tenant('Krok146 Karta s.r.o.', 'Majitel Stočtyřicetšest') as firma \gset
select set_config('test.user_id', :'u_cizi', false);
select app.create_tenant('Krok146 Cizí s.r.o.', 'Cizí Stočtyřicetšest') as cizi_firma \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok146 A', 'krok146-a') returning id as pob_a \gset
insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok146 B', 'krok146-b') returning id as pob_b \gset
insert into public.branches (tenant_id, name, slug, deleted_at)
values (:'firma', 'Krok146 Zrušená', 'krok146-z', now()) returning id as pob_z \gset
insert into public.branches (tenant_id, name, slug)
values (:'cizi_firma', 'Krok146 Cizí', 'krok146-c') returning id as pob_cizi \gset

-- Jana: domov A. Petr: domov B. Bára: bez pobočky (celá firma).
insert into public.employees (tenant_id, branch_id, user_id, full_name) values
  (:'firma', :'pob_a', :'u_reditel', 'Ředitel Stočtyřicetšest'),
  (:'firma', :'pob_a', :'u_jana',    'Jana Stočtyřicetšest'),
  (:'firma', :'pob_b', null,         'Petr Stočtyřicetšest'),
  (:'firma', null,     null,         'Bára Stočtyřicetšest');
insert into public.employees (tenant_id, branch_id, user_id, full_name)
values (:'cizi_firma', :'pob_cizi', null, 'Hana Stočtyřicetšest') returning id as hana \gset

select max(id::text) filter (where full_name = 'Ředitel Stočtyřicetšest') as reditel,
       max(id::text) filter (where full_name = 'Jana Stočtyřicetšest')    as jana,
       max(id::text) filter (where full_name = 'Petr Stočtyřicetšest')    as petr,
       max(id::text) filter (where full_name = 'Bára Stočtyřicetšest')    as bara
from public.employees where tenant_id = :'firma' \gset

-- Ředitel: celá firma a VŠECHNO, co se záloh a mezd týká. Jen není majitel.
insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted)
select :'firma', :'reditel', p.key, true
  from public.permissions p
 where p.key in ('advances.manage', 'payroll.read', 'payroll.manage',
                 'attendance.read', 'attendance.manage', 'people.manage', 'settings.manage');

insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'u_reditel', null, 'tenant', 'active'),
  (:'firma', :'u_jana',    null, 'branch', 'active');
insert into public.membership_branches (membership_id, branch_id)
select m.id, :'pob_a'::uuid
  from public.memberships m
 where m.tenant_id = :'firma' and m.scope = 'branch';

select d.dnes,
       date_trunc('month', d.dnes::timestamp)::date                          as m0,
       (date_trunc('month', d.dnes::timestamp) - interval '1 month')::date   as m_minus,
       (date_trunc('month', d.dnes::timestamp) - interval '2 months')::date  as m_minus2
from (select app.business_date(:'pob_a', now()) as dnes) d \gset

-- Předpoklad oddílů 1 a 2: ředitele dělí od karty jen majitelství.
set role authenticated;
select set_config('test.user_id', :'u_reditel', false);
select pg_temp.check('příprava: ředitel má advances.manage i payroll.manage za firmu, majitel není',
  app.has_access(:'firma', 'advances.manage', :'pob_a')
  and app.has_access(:'firma', 'payroll.manage', null)
  and not app.is_owner(:'firma'));
select set_config('test.user_id', :'u_majitel', false);
select pg_temp.check('příprava: majitel je majitel', app.is_owner(:'firma'));


-- =====================================================================
\echo '== 1. Nabídka pro kartu ====================================='
-- =====================================================================

select pg_temp.check('majitel, Jana (domov A): jen pobočka A, domovská, dnešní provozní den',
  (select string_agg(v.pobocka || '/' || v.domovska || '/' || v.den || '/' || v.pozastaveno, ',')
     from public.vyplaceni_na_karte(:'firma', :'jana') v)
  = 'Krok146 A/true/' || :'dnes' || '/false');
select pg_temp.check('majitel, Bára bez pobočky: obě živé pobočky, zrušená ne, žádná domovská',
  (select string_agg(v.pobocka || '/' || v.domovska, ',' order by v.pobocka)
     from public.vyplaceni_na_karte(:'firma', :'bara') v)
  = 'Krok146 A/false,Krok146 B/false');

reset role;
insert into public.shifts (tenant_id, branch_id, employee_id, shift_date, starts_at, ends_at, status)
values (:'firma', :'pob_b', :'jana', :'dnes'::date + 3, '10:00', '18:00', 'planned');
set role authenticated;

select pg_temp.check('Jana se směnou na B za 3 dny: A (domovská) i B (zaskakuje)',
  (select string_agg(v.pobocka || '/' || v.domovska, ',' order by v.pobocka)
     from public.vyplaceni_na_karte(:'firma', :'jana') v)
  = 'Krok146 A/true,Krok146 B/false');
select pg_temp.check('člověk z cizí firmy: nic',
  (select count(*) from public.vyplaceni_na_karte(:'firma', :'hana')) = 0);

select set_config('test.user_id', :'u_reditel', false);
select pg_temp.check('ředitel se všemi právy na zálohy, ale NE majitel: nic',
  (select count(*) from public.vyplaceni_na_karte(:'firma', :'jana')) = 0);
select set_config('test.user_id', :'u_cizi', false);
select pg_temp.check('majitel JINÉ firmy: nic',
  (select count(*) from public.vyplaceni_na_karte(:'firma', :'jana')) = 0);
select set_config('test.user_id', :'u_jana', false);
select pg_temp.check('Jana sama u sebe: nic',
  (select count(*) from public.vyplaceni_na_karte(:'firma', :'jana')) = 0);

-- Majitel s členstvím jen na pobočce A: výplata na B by spadla na
-- advances.manage, nabídka ji proto nesmí ukázat. (Vypnutý modul tohle
-- změřit nejde: zálohy jsou v základním modulu, který vypnout nejde.)
-- Stojí AŽ ZA odmítnutími výš: rozbití, která pustí kohokoli, mají
-- shodit tu kontrolu, která je jmenuje, ne tuhle.
reset role;
update public.memberships m set scope = 'branch'
 where m.tenant_id = :'firma' and m.user_id = :'u_majitel';
insert into public.membership_branches (membership_id, branch_id)
select m.id, :'pob_a'::uuid from public.memberships m
 where m.tenant_id = :'firma' and m.user_id = :'u_majitel';
set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select pg_temp.check('majitel s členstvím jen na pobočce A: u Jany jen A, B ne',
  (select string_agg(v.pobocka, ',' order by v.pobocka)
     from public.vyplaceni_na_karte(:'firma', :'jana') v) = 'Krok146 A');
reset role;
delete from public.membership_branches mb using public.memberships m
 where mb.membership_id = m.id and m.tenant_id = :'firma' and m.user_id = :'u_majitel';
update public.memberships m set scope = 'tenant'
 where m.tenant_id = :'firma' and m.user_id = :'u_majitel';
set role authenticated;
select set_config('test.user_id', :'u_jana', false);


-- =====================================================================
\echo '== 2. Výplata z karty ======================================='
-- =====================================================================

\set klic1 14614600-0000-0000-0000-0000000000a1
\set klic2 14614600-0000-0000-0000-0000000000a2

-- Napřed ti, kdo nesmějí: kdyby brána pustila, zapsalo by se to dřív
-- než cokoli od majitele a počet níž by to ukázal.
select set_config('test.user_id', :'u_reditel', false);
select pg_temp.check('ředitel se všemi právy, ale NE majitel: výplata z karty spadne „jen majitel"',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu_z_karty(%L, %L, 10000, %L, %L, %L, %L)',
    :'firma', :'jana', 'krok146 ředitel', :'pob_a', :'klic1', :'m0'),
    '42501', 'smí jen majitel'));
select set_config('test.user_id', :'u_cizi', false);
select pg_temp.check('majitel JINÉ firmy: spadne stejně',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu_z_karty(%L, %L, 10000, %L, %L, %L, %L)',
    :'firma', :'jana', 'krok146 cizí', :'pob_a', :'klic1', :'m0'),
    '42501', 'smí jen majitel'));
reset role;
select pg_temp.check('… a nezapsala se ani jedna záloha',
  (select count(*) from public.advances where tenant_id = :'firma') = 0);

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select zaloha as zal1, opakovane::text as zal1_opak, coalesce(varovani, '') as zal1_var
from public.vyplatit_zalohu_z_karty(:'firma', :'jana', 50000, ' krok146 z karty ', :'pob_b', :'klic1', :'m_minus') \gset
select zaloha as zal1b, opakovane::text as zal1b_opak
from public.vyplatit_zalohu_z_karty(:'firma', :'jana', 50000, ' krok146 z karty ', :'pob_b', :'klic1', :'m_minus') \gset
reset role;

select pg_temp.check('majitel vyplatí: člověk, částka, ZVOLENÁ pobočka i měsíc, poznámka, kdo vydal',
  (select a.employee_id = :'jana'::uuid and a.castka_haleru = 50000
          and a.branch_id = :'pob_b'::uuid and a.mesic = :'m_minus'::date
          and a.business_date = app.business_date(:'pob_b', now())
          and a.poznamka = 'krok146 z karty' and a.vyplatil = :'u_majitel'::uuid
          and a.stav = 'nepotvrzena'
     from public.advances a where a.id = :'zal1'));
select pg_temp.check('varování z výplaty projde ven (za měsíc nic odpracováno)',
  :'zal1_var' like '%je odpracováno zatím 0 Kč%');
select pg_temp.check('totéž odeslání podruhé: táž záloha, nic nového',
  :'zal1_opak' = 'false' and :'zal1b_opak' = 'true' and :'zal1b' = :'zal1'
  and (select count(*) from public.advances where tenant_id = :'firma') = 1);
select pg_temp.check('příjemce dostane upozornění k potvrzení, jako ze Záloh',
  (select count(*) from public.notifications n
    where n.druh = 'zaloha.vyplacena' and n.user_id = :'u_jana'
      and n.telo ->> 'zaloha' = :'zal1') = 1);
select pg_temp.check('a výplata je v auditu',
  (select count(*) from public.audit_log l
    where l.action = 'advance.vyplaceno' and l.entity_id = :'zal1') = 1);

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select pg_temp.check('bez pobočky spadne (tichá domovská by zálohu zapsala jinam)',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu_z_karty(%L, %L, 10000, %L, null, %L, %L)',
    :'firma', :'jana', '', :'klic2', :'m0'),
    '23514', 'Vyberte pobočku'));
select pg_temp.check('bez měsíce spadne (tichý měsíc výplaty taky)',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu_z_karty(%L, %L, 10000, %L, %L, %L, null)',
    :'firma', :'jana', '', :'pob_a', :'klic2'),
    '23514', 'Vyberte měsíc'));
select pg_temp.check('pravidla výplaty platí i z karty: měsíc o dva zpátky ne',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu_z_karty(%L, %L, 10000, %L, %L, %L, %L)',
    :'firma', :'jana', '', :'pob_a', :'klic2', :'m_minus2'),
    '23514', 'jen k měsíci výplaty, k předchozímu nebo k následujícímu'));
select pg_temp.check('… Petr na pobočce A nepracuje',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu_z_karty(%L, %L, 10000, %L, %L, %L, %L)',
    :'firma', :'petr', '', :'pob_a', :'klic2', :'m0'),
    '23514', 'na téhle pobočce nepracuje'));

select public.pozastavit_zalohy(:'firma', :'petr', true);
select pg_temp.check('pozastavené zálohy: nabídka to u Petra řekne …',
  (select string_agg(v.pobocka || '/' || v.pozastaveno, ',')
     from public.vyplaceni_na_karte(:'firma', :'petr') v) = 'Krok146 B/true');
select pg_temp.check('… a výplata z karty neprojde',
  pg_temp.spadne_hlaskou(format(
    'select public.vyplatit_zalohu_z_karty(%L, %L, 10000, %L, %L, %L, %L)',
    :'firma', :'petr', '', :'pob_b', :'klic2', :'m0'),
    '42501', 'zálohy pozastavené'));


-- =====================================================================
\echo '== 3. Obrazovka Zálohy se nezměnila ========================='
-- =====================================================================

select set_config('test.user_id', :'u_reditel', false);
select zaloha as zal2
from public.vyplatit_zalohu(:'firma', :'jana', 30000, 'krok146 okénko', :'pob_a', :'klic2', :'m_minus') \gset
reset role;
select pg_temp.check('ředitel (ne majitel) vyplatí v Zálohách dál jako dřív',
  (select a.castka_haleru = 30000 and a.vyplatil = :'u_reditel'::uuid
     from public.advances a where a.id = :'zal2'));


-- =====================================================================
\echo '== 4. Okénko „Vyplaceno na zálohách“ ========================'
-- =====================================================================
--
-- Aplikace bere částku z mzdova_karta (tam je i „Na výplatu po
-- zálohách“). Musí to být totéž číslo, jaké dá seznam Záloh a Výdělky.

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
-- Storno se do okénka nepočítá.
select zaloha as zal3
from public.vyplatit_zalohu_z_karty(:'firma', :'jana', 70000, 'krok146 storno', :'pob_a', null, :'m_minus') \gset
select public.stornovat_zalohu(:'firma', :'zal3', 'krok146 omyl');
-- Záloha za tenhle měsíc do předchozího taky ne.
select zaloha as zal4
from public.vyplatit_zalohu_z_karty(:'firma', :'jana', 11000, 'krok146 tenhle', :'pob_a', null, :'m0') \gset

select pg_temp.check('předchozí měsíc: karta 800 Kč = 500 z karty + 300 ze Záloh, bez stornované',
  (select k.zalohy_haleru from public.mzdova_karta(:'firma', :'m_minus', :'jana') k) = 80000);
select pg_temp.check('tenhle měsíc: karta 110 Kč',
  (select k.zalohy_haleru from public.mzdova_karta(:'firma', :'m0', :'jana') k) = 11000);
select pg_temp.check('seznam Záloh za týž měsíc dá totéž',
  (select sum(z.castka_haleru)
     from public.zalohy_pobocky(:'firma', :'m_minus', app.konec_mesice(:'m_minus'), null) z
    where z.employee_id = :'jana' and z.mesic = :'m_minus'::date and z.stav <> 'stornovana')
  = (select k.zalohy_haleru from public.mzdova_karta(:'firma', :'m_minus', :'jana') k));
select pg_temp.check('a Výdělky taky',
  (select v.zalohy_haleru from public.vydelky_prehled(:'firma', null, :'m_minus') v
    where v.employee_id = :'jana')
  = (select k.zalohy_haleru from public.mzdova_karta(:'firma', :'m_minus', :'jana') k));

reset role;
select set_config('test.user_id', '', false);

\echo '== KROK 146 HOTOV ============================================'
