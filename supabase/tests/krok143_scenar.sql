-- Scénář pro krok 143 — hodinové sazby v čistém, nebo v hrubém.
--
-- Pokrývá 20261205100000_sazby_v_cistem.sql (zadání Šéfíka 1. 12. 2026:
-- „taxy u zaměstnanců jsou v čistém, oprav to“ → volba ve firmě).
-- Sloupec tenant_settings.sazby_jsou ('hruba' | 'cista', výchozí
-- 'hruba') a funkce nastavit_sazby_jsou (settings.manage, audit).
-- Co se z volby v aplikaci dopočítá (hrubá z čisté, nápisy), hlídají
-- scripts/mzdova-karta.test.mjs a scripts/sazby-mzdy.test.mjs.
--
-- Číslo 143: 142 je osobní karta, na které tahle větev stojí. Vlastní
-- firmy, na datech předchozích scénářů nezávisí:
--   node scripts/scenare-pglite.mjs krok143_scenar
--
-- ---------------------------------------------------------------------
-- CO SE TU HLÍDÁ
--
--  0. Katalog: funkce definer s prázdnou search_path, jen pro
--     authenticated; sloupec číst smí přihlášený, zapsat přímo nikdo.
--  1. Výchozí 'hruba' a omezení na dvě hodnoty.
--  2. Kdo smí: bez settings.manage 42501 a nic se nezmění; se
--     settings.manage (majitel i člověk s právem) ano; cizí firma ne.
--  3. Firma bez řádku nastavení: funkce řádek založí, ostatní
--     nastavení zůstane výchozí.
--  4. Audit: každá změna, před a po, kdo.
--
-- POZOR NA PGLITE: superuživatel, RLS ani sloupcové granty se tam
-- neuplatní. Granty se proto čtou katalogem a o přístupu rozhoduje
-- has_access uvnitř definer funkce.

\set ON_ERROR_STOP on

create or replace function pg_temp.check(p_name text, p_ok boolean)
returns void language plpgsql as $$
begin
  if p_ok then raise notice '  OK    %', p_name;
  else raise exception 'SELHALO: %', p_name; end if;
end $$;

/* Zavolá funkci jako daný uživatel; vrátí „ok“ nebo `err:<sqlstate>`. */
create or replace function pg_temp.nastavit(p_kdo text, p_tenant uuid, p_sazby text)
returns text language plpgsql as $$
begin
  perform set_config('test.user_id', coalesce(p_kdo, ''), false);
  begin
    perform public.nastavit_sazby_jsou(p_tenant, p_sazby);
    return 'ok';
  exception when others then
    return 'err:' || sqlstate;
  end;
end $$;

/*
  Hodnota ve firmě; NULL = firma řádek nastavení nemá. Definer, aby se
  dala číst i pod rolí authenticated s kýmkoli v test.user_id — na
  PostgreSQL by jinak RLS cizímu vrátila NULL a kontrola by měřila RLS.
*/
create or replace function pg_temp.sazby(p_tenant uuid)
returns text language sql security definer as $$
  select s.sazby_jsou from public.tenant_settings s where s.tenant_id = p_tenant
$$;

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
\echo '== Příprava ================================================='
-- =====================================================================

insert into auth.users (id, email, raw_user_meta_data) values
  ('14314300-0000-0000-0000-000000000001', 'majitel143@foodtab.cz', '{"full_name":"Majitel Stočtyřicettři"}'),
  ('14314300-0000-0000-0000-000000000002', 'spravce143@foodtab.cz', '{"full_name":"Správce Stočtyřicettři"}'),
  ('14314300-0000-0000-0000-000000000003', 'mzdy143@foodtab.cz',    '{"full_name":"Mzdová Stočtyřicettři"}'),
  ('14314300-0000-0000-0000-000000000004', 'jana143@foodtab.cz',    '{"full_name":"Jana Stočtyřicettři"}'),
  ('14314300-0000-0000-0000-000000000009', 'cizi143@jinafirma.cz',  '{"full_name":"Cizí Stočtyřicettři"}');

\set u_majitel 14314300-0000-0000-0000-000000000001
\set u_spravce 14314300-0000-0000-0000-000000000002
\set u_mzdy 14314300-0000-0000-0000-000000000003
\set u_jana 14314300-0000-0000-0000-000000000004
\set u_cizi 14314300-0000-0000-0000-000000000009

set role authenticated;
select set_config('test.user_id', :'u_majitel', false);
select app.create_tenant('Krok143 Sazby s.r.o.', 'Majitel Stočtyřicettři') as firma \gset
select set_config('test.user_id', :'u_cizi', false);
select app.create_tenant('Krok143 Cizí s.r.o.', 'Cizí Stočtyřicettři') as cizi_firma \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.branches (tenant_id, name, slug)
values (:'firma', 'Krok143 A', 'krok143-a') returning id as pob_a \gset

insert into public.employees (tenant_id, branch_id, user_id, full_name, employment_type) values
  (:'firma', :'pob_a', :'u_spravce', 'Správce Stočtyřicettři', 'hpp'),
  (:'firma', :'pob_a', :'u_mzdy',    'Mzdová Stočtyřicettři',  'hpp'),
  (:'firma', :'pob_a', :'u_jana',    'Jana Stočtyřicettři',    'dpp');

select max(id::text) filter (where full_name = 'Správce Stočtyřicettři') as spravce,
       max(id::text) filter (where full_name = 'Mzdová Stočtyřicettři')  as mzdy
from public.employees where tenant_id = :'firma' \gset

-- Správce: settings.manage za firmu. Mzdová: payroll.read za firmu —
-- mzdy vidí, ale nastavení firmy ne. Jana: jen členství.
insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted) values
  (:'firma', :'spravce', 'settings.manage', true),
  (:'firma', :'mzdy',    'payroll.read',    true);

insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'u_spravce', null, 'tenant', 'active'),
  (:'firma', :'u_mzdy',    null, 'tenant', 'active'),
  (:'firma', :'u_jana',    null, 'branch', 'active');
insert into public.membership_branches (membership_id, branch_id)
select m.id, :'pob_a'::uuid
  from public.memberships m
 where m.tenant_id = :'firma' and m.scope = 'branch';

-- Naše firma má řádek nastavení (jak ho dnes mívají), cizí ne —
-- na ní se zkouší založení řádku funkcí.
insert into public.tenant_settings (tenant_id) values (:'firma') on conflict (tenant_id) do nothing;
delete from public.tenant_settings where tenant_id = :'cizi_firma';

select pg_temp.check('příprava: naše firma řádek nastavení má, cizí ne',
  exists (select 1 from public.tenant_settings where tenant_id = :'firma')
  and not exists (select 1 from public.tenant_settings where tenant_id = :'cizi_firma'));


-- =====================================================================
\echo '== 0. Katalog: definer a granty ============================'
-- =====================================================================
-- PRVNÍ schválně (poučení z krok141): přepnutí na invoker by jinak
-- shodilo dřívější kontrolu chování a tahle by se nedočkala.

-- Podle přesné signatury, ne podle jména: s druhou funkcí stejného jména
-- by poddotaz vrátil dva řádky a scénář by spadl TADY, místo na kontrole
-- „je jen jedna“ (rozbití 2. 12.).
select pg_temp.check('nastavit_sazby_jsou je security definer s prázdnou search_path',
  (select p.prosecdef and p.proconfig @> array['search_path=""']
     from pg_proc p where p.oid = 'public.nastavit_sazby_jsou(uuid, text)'::regprocedure));
select pg_temp.check('nastavit_sazby_jsou je jen jedna (PostgREST nemá dva kandidáty)',
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'nastavit_sazby_jsou') = 1);
-- „anon ne“ tu drží i bez `revoke … from anon`: PGlite ani CI nemají
-- výchozí práva projektu Supabase, která dávají nové funkci EXECUTE pro
-- anon. Že migrace anon bere výslovně, hlídá text migrace
-- v scripts/sazby-mzdy.test.mjs (rozbití 2. 12.).
select pg_temp.check('funkce: authenticated ano, anon ne, PUBLIC ne',
  has_function_privilege('authenticated', 'public.nastavit_sazby_jsou(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.nastavit_sazby_jsou(uuid, text)', 'execute')
  and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  where n.nspname = 'public' and p.proname = 'nastavit_sazby_jsou'
                    and a.grantee = 0 and a.privilege_type = 'EXECUTE'));
-- Číst musí každý člen (nápisy na Mém výdělku). Zapsat jen přes
-- funkci — přímý update/insert by obešel právo i audit.
select pg_temp.check('sloupec: přihlášený číst smí, přímo zapsat ani vložit ne',
  has_column_privilege('authenticated', 'public.tenant_settings', 'sazby_jsou', 'select')
  and not has_column_privilege('authenticated', 'public.tenant_settings', 'sazby_jsou', 'update')
  and not has_column_privilege('authenticated', 'public.tenant_settings', 'sazby_jsou', 'insert'));
select pg_temp.check('anon sloupec nevidí',
  not has_column_privilege('anon', 'public.tenant_settings', 'sazby_jsou', 'select'));


-- =====================================================================
\echo '== 1. Výchozí hodnota a omezení ============================'
-- =====================================================================

select pg_temp.check('sloupec je NOT NULL s výchozím ''hruba'' (dosavadní význam)',
  (select is_nullable = 'NO' and column_default like '''hruba''%'
     from information_schema.columns
    where table_schema = 'public' and table_name = 'tenant_settings' and column_name = 'sazby_jsou'));
select pg_temp.check('nová firma bez zásahu: ''hruba''', pg_temp.sazby(:'firma') = 'hruba');

-- Omezení zkouší řádek mimo dosah funkce (přímý zápis superuživatele):
-- kdyby kontrolu nesla jen funkce, tohle by prošlo.
select set_config('test.firma', :'firma', false);
do $$
declare v_stav text := 'ok';
begin
  begin
    update public.tenant_settings set sazby_jsou = 'polovicni'
     where tenant_id = current_setting('test.firma')::uuid;
  exception when others then v_stav := sqlstate;
  end;
  perform pg_temp.check('omezení: jiná hodnota než hruba/cista neprojde ani přímým zápisem (23514)', v_stav = '23514');
end $$;


-- =====================================================================
\echo '== 2. Kdo smí ================================================'
-- =====================================================================

set role authenticated;

select pg_temp.check('Jana (jen členství) nastavení nezmění: 42501',
  pg_temp.nastavit(:'u_jana', :'firma', 'cista') = 'err:42501');
select pg_temp.check('mzdová (payroll.read, ne settings.manage) taky ne: 42501',
  pg_temp.nastavit(:'u_mzdy', :'firma', 'cista') = 'err:42501');
select pg_temp.check('nepřihlášený ne: 42501',
  pg_temp.nastavit(null, :'firma', 'cista') = 'err:42501');
select pg_temp.check('majitel cizí firmy naši nezmění: 42501',
  pg_temp.nastavit(:'u_cizi', :'firma', 'cista') = 'err:42501');
select pg_temp.check('… po odmítnutých pokusech je pořád ''hruba''', pg_temp.sazby(:'firma') = 'hruba');

select pg_temp.check('majitel přepne na čistou', pg_temp.nastavit(:'u_majitel', :'firma', 'cista') = 'ok');
select pg_temp.check('… a v databázi je ''cista''', pg_temp.sazby(:'firma') = 'cista');
select pg_temp.check('správce (settings.manage) přepne zpět na hrubou',
  pg_temp.nastavit(:'u_spravce', :'firma', 'hruba') = 'ok');
select pg_temp.check('… a v databázi je ''hruba''', pg_temp.sazby(:'firma') = 'hruba');

select pg_temp.check('neznámá hodnota se odmítne (22023), nic se nezmění',
  pg_temp.nastavit(:'u_majitel', :'firma', 'CISTA') = 'err:22023' and pg_temp.sazby(:'firma') = 'hruba');
select pg_temp.check('prázdná hodnota se odmítne (22023) — není to „výchozí“',
  pg_temp.nastavit(:'u_majitel', :'firma', null) = 'err:22023');
select pg_temp.check('náš majitel cizí firmu nezmění (42501) a řádek jí nezaloží',
  pg_temp.nastavit(:'u_majitel', :'cizi_firma', 'cista') = 'err:42501'
  and pg_temp.sazby(:'cizi_firma') is null);


-- =====================================================================
\echo '== 3. Firma bez řádku nastavení ============================'
-- =====================================================================

select pg_temp.check('majitel cizí firmy (bez řádku) přepne: řádek se založí s ''cista''',
  pg_temp.nastavit(:'u_cizi', :'cizi_firma', 'cista') = 'ok' and pg_temp.sazby(:'cizi_firma') = 'cista');
reset role;
select pg_temp.check('… ostatní nastavení založeného řádku zůstalo výchozí (zálohy „odecitat“)',
  (select s.zalohy_zobrazeni = 'odecitat' from public.tenant_settings s where s.tenant_id = :'cizi_firma'));
select pg_temp.check('… a naší firmy se to nedotklo', pg_temp.sazby(:'firma') = 'hruba');


-- =====================================================================
\echo '== 4. Audit ================================================='
-- =====================================================================

select pg_temp.check('naše firma: v auditu přesně dvě změny (odmítnuté pokusy ne)',
  (select count(*) from public.audit_log
    where tenant_id = :'firma' and action = 'settings.sazby_jsou') = 2);
select pg_temp.check('… majitel: z hrubé na čistou, jako uživatel',
  exists (select 1 from public.audit_log
           where tenant_id = :'firma' and action = 'settings.sazby_jsou'
             and actor_type = 'user' and actor_id = :'u_majitel'
             and "before"->>'sazby_jsou' = 'hruba' and "after"->>'sazby_jsou' = 'cista'));
select pg_temp.check('… správce: z čisté na hrubou',
  exists (select 1 from public.audit_log
           where tenant_id = :'firma' and action = 'settings.sazby_jsou'
             and actor_id = :'u_spravce'
             and "before"->>'sazby_jsou' = 'cista' and "after"->>'sazby_jsou' = 'hruba'));
select pg_temp.check('cizí firma bez řádku: „před“ je výchozí hrubá, ne prázdno',
  exists (select 1 from public.audit_log
           where tenant_id = :'cizi_firma' and action = 'settings.sazby_jsou'
             and "before"->>'sazby_jsou' = 'hruba' and "after"->>'sazby_jsou' = 'cista'));

select set_config('test.user_id', '', false);

\echo '== KROK 143 HOTOV ============================================'
