-- Scénář pro krok 140 — Změna rezervace, kterou má obsluha udělat v Choice.
--
-- Pokrývá migraci 20261202100000_rezervace_zmeny_zdroje.sql (právo
-- rezervace.zmeny_zdroje, tabulka rezervace_zmeny_zdroje, žádost, hotovo,
-- odvolání, čtení pro obrazovku, doručení po příchodu a samo-uzavření po
-- načtení ze zdroje).
--
-- Navazuje na etapa0_scenar.sql (firma Foodtab, Perla, Bar, majitel).
--
-- ---------------------------------------------------------------------
-- CO SE TU HLÍDÁ
--
--   1. granty, RLS bez politiky, druhá linie, právo není citlivé;
--   2. kdo smí žádat: jen rezervace.manage na pobočce rezervace — ne
--      čtenář, ne obsluha, ne cizí firma ani majitel přes cizí firmu;
--      jen rezervace z rezervačního systému, ne minulá, ne zrušená;
--      kontrola tvaru (neznámý údaj, čas, počet, telefon, e-mail, vzkaz);
--   3. rozdíl proti zdroji: co se neliší, do změny nejde (telefon
--      s předvolbou i bez, e-mail bez velikosti písmen); stejná žádost
--      znovu nic nepošle; prázdná žádost odvolá; nová nahradí starou
--      a nepřečtené upozornění se nahradí; zrušení přebije ostatní;
--   4. komu: obsluha s právem, která je na TÉ pobočce píchnutá — ne
--      čtenář, ne člověk bez práva, ne kdo odešel, ne kdo nepřišel, ne
--      obsluha jiné pobočky, ne autor; v těle (= push na zamčený
--      telefon) není jméno hosta ani kontakt;
--   5. příchod: kdo přijde, dostane čekající změny pobočky — jednou;
--      minulý den ne;
--   6. čtení: obsluha vidí nový kontakt, čtenář ne (kontakty skryté),
--      bez práva a cizí firma nic;
--   7. hotovo a odvolat: kdo smí, stažení nepřečtených upozornění, druhé
--      ťuknutí bez chyby;
--   8. načtení ze zdroje: změna, která už v Choice sedí, se zavře sama
--      a upozornění zmizí — až PŘI POTVRZENÍ dávky (kontakt se zapisuje
--      po řádku); dokud nesedí, čeká; vzkaz čeká na tlačítko; zrušení
--      v Choice zavře změnu, žádost o zrušení je tím hotová.
--
-- Data rezervací jsou v roce 2099: žádost i doručení porovnávají se
-- skutečným dneškem — s bližším rokem by scénář jednou sám spadl.
--
-- PŘÍCHODY A HODINY. „Je v práci“ = otevřený příchod v DNEŠNÍM provozním
-- dni (app.smena_ted). Příchody se tu zapisují s `now()`, takže leží
-- v dnešním provozním dni v kteroukoli hodinu. Jediná výjimka by byl běh,
-- který přeskočí začátek provozního dne (05:00) mezi příchodem a žádostí
-- — tedy během pár vteřin, ne část dne.
--
-- POZOR, SDÍLENÁ DATABÁZE: kontroly se ptají jen na lidi a rezervace
-- tohohle scénáře, nikdy na celkové počty.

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

create or replace function pg_temp.projde(p_sql text)
returns boolean language plpgsql as $$
begin
  execute p_sql;
  return true;
exception when others then
  raise notice '  (neprošlo: % %)', sqlstate, sqlerrm;
  return false;
end $$;

-- Kolik upozornění „změňte v Choice“ má člověk k téhle změně.
create or replace function pg_temp.ma(p_user uuid, p_zmena uuid)
returns integer language sql as $$
  select count(*)::integer from public.notifications n
   where n.user_id = p_user and n.druh = 'rezervace.zmenit_ve_zdroji'
     and n.zdroj_typ = 'rezervace_zmena' and n.zdroj_id = p_zmena
$$;

-- Kolik upozornění „změňte v Choice“ má člověk celkem (k čemukoli).
create or replace function pg_temp.celkem(p_user uuid)
returns integer language sql as $$
  select count(*)::integer from public.notifications n
   where n.user_id = p_user and n.druh = 'rezervace.zmenit_ve_zdroji'
$$;

create or replace function pg_temp.telo(p_user uuid, p_zmena uuid)
returns jsonb language sql as $$
  select n.telo from public.notifications n
   where n.user_id = p_user and n.druh = 'rezervace.zmenit_ve_zdroji'
     and n.zdroj_typ = 'rezervace_zmena' and n.zdroj_id = p_zmena
   order by n.created_at desc, n.id
   limit 1
$$;

create or replace function pg_temp.posledni(p_user uuid, p_zmena uuid)
returns text language sql as $$
  select coalesce((select n.id::text from public.notifications n
    where n.user_id = p_user and n.druh = 'rezervace.zmenit_ve_zdroji'
      and n.zdroj_typ = 'rezervace_zmena' and n.zdroj_id = p_zmena
    order by n.created_at desc, n.id
    limit 1), '')
$$;

-- Údaje rezervace pro žádost (vše jako text, jak je pošle formulář).
create or replace function pg_temp.formular(p_r uuid, p_zmen jsonb)
returns jsonb language sql as $$
  select jsonb_build_object(
    'datum',       to_char(r.zacatek at time zone 'Europe/Prague', 'YYYY-MM-DD'),
    'od',          to_char(r.zacatek at time zone 'Europe/Prague', 'HH24:MI'),
    'pocet_osob',  r.pocet_osob::text,
    'jmeno_hosta', r.jmeno_hosta,
    'telefon',     coalesce(k.telefon, ''),
    'email',       coalesce(k.email, '')
  ) || coalesce(p_zmen, '{}'::jsonb)
    from public.rezervace r
    left join public.rezervace_kontakty k on k.rezervace_id = r.id
   where r.id = p_r
$$;

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
-- PŘÍPRAVA
-- =====================================================================

select id as tenant from public.tenants where name = 'Foodtab s.r.o.' \gset
select id as perla  from public.branches where slug = 'cerna-perla' \gset
select id as bar    from public.branches where slug = 'bernard-bar' \gset
select user_id as majitel from public.profiles where email = 'majitel@foodtab.cz' \gset
select id as e_majitel from public.employees where tenant_id = :'tenant' and user_id = :'majitel' \gset

\set vera  14000000-0000-0000-0000-000000000001
\set olga  14000000-0000-0000-0000-000000000002
\set petr  14000000-0000-0000-0000-000000000003
\set tom   14000000-0000-0000-0000-000000000004
\set karel 14000000-0000-0000-0000-000000000005
\set nina  14000000-0000-0000-0000-000000000006
\set bara  14000000-0000-0000-0000-000000000007
\set cizi  14000000-0000-0000-0000-000000000008

insert into auth.users (id, email, raw_user_meta_data) values
  (:'vera',  'vera140@foodtab.cz',  '{"full_name":"Věra Stočtyřicítka"}'),
  (:'olga',  'olga140@foodtab.cz',  '{"full_name":"Olga Stočtyřicítka"}'),
  (:'petr',  'petr140@foodtab.cz',  '{"full_name":"Petr Stočtyřicítka"}'),
  (:'tom',   'tom140@foodtab.cz',   '{"full_name":"Tom Stočtyřicítka"}'),
  (:'karel', 'karel140@foodtab.cz', '{"full_name":"Karel Stočtyřicítka"}'),
  (:'nina',  'nina140@foodtab.cz',  '{"full_name":"Nina Stočtyřicítka"}'),
  (:'bara',  'bara140@foodtab.cz',  '{"full_name":"Bára Stočtyřicítka"}'),
  (:'cizi',  'cizi140@foodtab.cz',  '{"full_name":"Cecílie Stočtyřicítka"}');

-- Pozice jsou data firmy: „obsluha“ je jen pozice, které majitel zaškrtl
-- nové právo. Věra rezervace zapisuje A k tomu u tabletu stojí.
insert into public.positions (tenant_id, key, label, department, active)
values (:'tenant', 'zkouska140_zapis', 'Zkouška 140 — zápis', 'provoz', true) returning id as p_zapis \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'tenant', 'zkouska140_obsluha', 'Zkouška 140 — obsluha', 'provoz', true) returning id as p_obsluha \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'tenant', 'zkouska140_cteni', 'Zkouška 140 — čtení', 'kuchyne', true) returning id as p_cteni \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'tenant', :'p_zapis',   'rezervace.manage'),
  (:'tenant', :'p_zapis',   'rezervace.zmeny_zdroje'),
  (:'tenant', :'p_obsluha', 'rezervace.zmeny_zdroje'),
  (:'tenant', :'p_cteni',   'rezervace.read');

insert into public.employees (tenant_id, branch_id, user_id, position_id, full_name, employment_type)
values (:'tenant', :'perla', :'vera', :'p_zapis', 'Věra Stočtyřicítka', 'hpp') returning id as e_vera \gset
insert into public.employees (tenant_id, branch_id, user_id, position_id, full_name, employment_type)
values (:'tenant', :'perla', :'olga', :'p_obsluha', 'Olga Stočtyřicítka', 'hpp') returning id as e_olga \gset
insert into public.employees (tenant_id, branch_id, user_id, position_id, full_name, employment_type)
values (:'tenant', :'perla', :'petr', :'p_obsluha', 'Petr Stočtyřicítka', 'hpp') returning id as e_petr \gset
insert into public.employees (tenant_id, branch_id, user_id, position_id, full_name, employment_type)
values (:'tenant', :'perla', :'tom', :'p_obsluha', 'Tom Stočtyřicítka', 'hpp') returning id as e_tom \gset
insert into public.employees (tenant_id, branch_id, user_id, position_id, full_name, employment_type)
values (:'tenant', :'perla', :'karel', :'p_cteni', 'Karel Stočtyřicítka', 'hpp') returning id as e_karel \gset
insert into public.employees (tenant_id, branch_id, user_id, full_name, employment_type)
values (:'tenant', :'perla', :'nina', 'Nina Stočtyřicítka', 'hpp') returning id as e_nina \gset
insert into public.employees (tenant_id, branch_id, user_id, position_id, full_name, employment_type)
values (:'tenant', :'bar', :'bara', :'p_obsluha', 'Bára Stočtyřicítka', 'hpp') returning id as e_bara \gset

insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'tenant', :'vera',  null, 'branch', 'active'),
  (:'tenant', :'olga',  null, 'branch', 'active'),
  (:'tenant', :'petr',  null, 'branch', 'active'),
  (:'tenant', :'tom',   null, 'branch', 'active'),
  (:'tenant', :'karel', null, 'branch', 'active'),
  (:'tenant', :'nina',  null, 'branch', 'active'),
  (:'tenant', :'bara',  null, 'branch', 'active');
insert into public.membership_branches (membership_id, branch_id)
select m.id, case when m.user_id = :'bara' then :'bar'::uuid else :'perla'::uuid end
  from public.memberships m
 where m.tenant_id = :'tenant'
   and m.user_id in (:'vera', :'olga', :'petr', :'tom', :'karel', :'nina', :'bara');

-- Cizí firma, kde je Cecílie majitelka.
insert into public.tenants (name, legal_name, currency, timezone)
values ('Krok140 Cizí s.r.o.', 'Krok140 Cizí s.r.o.', 'CZK', 'Europe/Prague')
returning id as cizi_firma \gset
insert into public.tenant_modules (tenant_id, module_key) values (:'cizi_firma', 'provoz')
on conflict do nothing;
insert into public.branches (tenant_id, name, slug)
values (:'cizi_firma', 'Cizí 140 Krok140', 'krok140-cizi') returning id as cizi_pobocka \gset
insert into public.employees (tenant_id, branch_id, user_id, full_name, employment_type, je_majitel)
values (:'cizi_firma', :'cizi_pobocka', :'cizi', 'Cecílie Stočtyřicítka', 'hpp', true) returning id as e_cizi \gset
insert into public.memberships (tenant_id, user_id, role_id, scope, status)
values (:'cizi_firma', :'cizi', null, 'tenant', 'active');

-- Docházka: Věra, Olga, Karel a Nina jsou na Perle v práci, Tom přišel
-- a odešel, Petr ještě nepřišel, Bára je v práci v Baru.
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_vera',  'in', 'app');
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_olga',  'in', 'app');
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_karel', 'in', 'app');
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_nina',  'in', 'app');
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_tom',   'in', 'app');
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_tom',   'out', 'app');
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'bar',   :'e_bara',  'in', 'app');

-- Rezervace z rezervačního systému (připojení je „staré“, ať se nemíchají
-- upozornění na nové rezervace — tady na nich nezáleží, ale ať je klid).
insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, vytvoreno_kdy)
values (:'tenant', :'perla', 'rezervace', 'krok140', 'zakaznicky', 'Rezervační systém Krok140', now() - interval '2 days')
returning id as pripojeni \gset
insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, vytvoreno_kdy)
values (:'tenant', :'bar', 'rezervace', 'krok140', 'zakaznicky', 'Rezervační systém baru Krok140', now() - interval '2 days')
returning id as pripojeni_bar \gset

select '[
  {"externi_id":"R1-140","stav":"potvrzeno","zacatek":"2099-05-14T18:00:00+02:00","jmeno_hosta":"Jana Krok140","pocet_osob":"4","telefon":"+420 777 140 001","email":"jana140@example.cz","cislo_zdroje":"1401"},
  {"externi_id":"R2-140","stav":"potvrzeno","zacatek":"2099-05-14T18:30:00+02:00","jmeno_hosta":"Petra Krok140","pocet_osob":"2","telefon":"+420 606 140 200","cislo_zdroje":"1402"},
  {"externi_id":"R3-140","stav":"potvrzeno","zacatek":"2099-05-14T19:00:00+02:00","jmeno_hosta":"Hana Krok140","pocet_osob":"3","cislo_zdroje":"1403"},
  {"externi_id":"R4-140","stav":"potvrzeno","zacatek":"2099-05-14T19:30:00+02:00","jmeno_hosta":"Ivana Krok140","pocet_osob":"5","cislo_zdroje":"1404"},
  {"externi_id":"R5-140","stav":"potvrzeno","zacatek":"2099-05-14T20:00:00+02:00","jmeno_hosta":"Lenka Krok140","pocet_osob":"2","cislo_zdroje":"1405"},
  {"externi_id":"R6-140","stav":"potvrzeno","zacatek":"2099-05-14T20:30:00+02:00","jmeno_hosta":"Marta Krok140","pocet_osob":"2","cislo_zdroje":"1406"},
  {"externi_id":"R7-140","stav":"potvrzeno","zacatek":"2099-05-14T21:00:00+02:00","jmeno_hosta":"Olina Krok140","pocet_osob":"2","cislo_zdroje":"1407"},
  {"externi_id":"RP-140","stav":"potvrzeno","zacatek":"2020-05-14T18:00:00+02:00","jmeno_hosta":"Minulá Krok140","pocet_osob":"2"},
  {"externi_id":"RZ-140","stav":"zrusena","zacatek":"2099-05-14T18:00:00+02:00","jmeno_hosta":"Zrušená Krok140","pocet_osob":"2"}
]' as davka \gset
select app.rezervace_zapsat_radky(:'tenant', :'perla', 'externi', 'krok140', :'pripojeni', :'davka'::jsonb)::text as imp \gset
select '[{"externi_id":"RB-140","stav":"potvrzeno","zacatek":"2099-05-14T19:00:00+02:00","jmeno_hosta":"Barová Krok140","pocet_osob":"6","cislo_zdroje":"1499"}]' as davka_bar \gset
select app.rezervace_zapsat_radky(:'tenant', :'bar', 'externi', 'krok140', :'pripojeni_bar', :'davka_bar'::jsonb)::text as imp_bar \gset

select id as r1 from public.rezervace where pripojeni_id = :'pripojeni' and externi_id = 'R1-140' \gset
select id as r2 from public.rezervace where pripojeni_id = :'pripojeni' and externi_id = 'R2-140' \gset
select id as r3 from public.rezervace where pripojeni_id = :'pripojeni' and externi_id = 'R3-140' \gset
select id as r4 from public.rezervace where pripojeni_id = :'pripojeni' and externi_id = 'R4-140' \gset
select id as r5 from public.rezervace where pripojeni_id = :'pripojeni' and externi_id = 'R5-140' \gset
select id as r6 from public.rezervace where pripojeni_id = :'pripojeni' and externi_id = 'R6-140' \gset
select id as r7 from public.rezervace where pripojeni_id = :'pripojeni' and externi_id = 'R7-140' \gset
select id as rp from public.rezervace where pripojeni_id = :'pripojeni' and externi_id = 'RP-140' \gset
select id as rz from public.rezervace where pripojeni_id = :'pripojeni' and externi_id = 'RZ-140' \gset
select id as rb from public.rezervace where pripojeni_id = :'pripojeni_bar' and externi_id = 'RB-140' \gset

insert into public.rezervace (tenant_id, branch_id, druh, stav, nazev, jmeno_hosta, zacatek, pocet_osob)
values (:'tenant', :'perla', 'rezervace', 'potvrzeno', '', 'Ruční Krok140', '2099-05-14 18:00+02', 2)
returning id as r_rucni \gset


\echo ''
\echo '== 0. Příprava ==========================================='

select pg_temp.check('příprava: dávka založila 9 rezervací na Perle a 1 v Baru',
  (:'imp'::jsonb ->> 'nove')::int = 9 and (:'imp_bar'::jsonb ->> 'nove')::int = 1);
select pg_temp.check('příprava: nové právo mají Věra, Olga, Petr a Tom na Perle; Bára jen v Baru',
  (select count(*) from app.kdo_ma_pravo_na_pobocce(:'tenant', 'rezervace.zmeny_zdroje', :'perla')
    where user_id in (:'vera', :'olga', :'petr', :'tom')) = 4
  and not exists (select 1 from app.kdo_ma_pravo_na_pobocce(:'tenant', 'rezervace.zmeny_zdroje', :'perla')
                   where user_id in (:'karel', :'nina', :'bara'))
  and exists (select 1 from app.kdo_ma_pravo_na_pobocce(:'tenant', 'rezervace.zmeny_zdroje', :'bar')
               where user_id = :'bara'));
select pg_temp.check('příprava: v práci na Perle Věra, Olga, Karel, Nina; Tom odešel, Petr nepřišel, Bára v Baru',
  app.smena_ted(:'tenant', :'e_vera') = :'perla'
  and app.smena_ted(:'tenant', :'e_olga') = :'perla'
  and app.smena_ted(:'tenant', :'e_karel') = :'perla'
  and app.smena_ted(:'tenant', :'e_nina') = :'perla'
  and app.smena_ted(:'tenant', :'e_tom') is null
  and app.smena_ted(:'tenant', :'e_petr') is null
  and app.smena_ted(:'tenant', :'e_bara') = :'bar');
select pg_temp.check('příprava: příjemci na Perle jsou teď Věra a Olga (Věra jako autorka pak vypadne)',
  (select array_agg(user_id order by user_id) from app.rezervace_zmeny_prijemci(:'tenant', :'perla'))
    = array[:'vera', :'olga']::uuid[]);


\echo ''
\echo '== 1. Granty, RLS, druhá linie, právo ===================='

-- Čistá databáze testů nemá výchozí práva Supabase, takže chybějící
-- `revoke all … from anon, authenticated` by tahle kontrola nepoznala.
-- Ten řádek hlídá text migrace: scripts/provoz-granty.test.mjs.
select pg_temp.check('tabulku změn klient nečte ani nezapisuje (jen funkce), anon vůbec',
  not has_table_privilege('authenticated', 'public.rezervace_zmeny_zdroje', 'select')
  and not has_table_privilege('authenticated', 'public.rezervace_zmeny_zdroje', 'insert')
  and not has_table_privilege('authenticated', 'public.rezervace_zmeny_zdroje', 'update')
  and not has_table_privilege('authenticated', 'public.rezervace_zmeny_zdroje', 'delete')
  and not has_table_privilege('authenticated', 'public.rezervace_zmeny_zdroje', 'truncate')
  and not has_table_privilege('anon', 'public.rezervace_zmeny_zdroje', 'select'));
select pg_temp.check('RLS zapnuté a žádná politika (řádek nepustí ani omylem přidaný grant)',
  (select relrowsecurity from pg_class where oid = 'public.rezervace_zmeny_zdroje'::regclass)
  and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'rezervace_zmeny_zdroje'));
select pg_temp.check('obrazovka (žádost, hotovo, odvolat, čtení) jen pro přihlášené',
  has_function_privilege('authenticated', 'public.rezervace_pozadat_o_zmenu_zdroje(uuid, uuid, jsonb)', 'execute')
  and has_function_privilege('authenticated', 'public.rezervace_zmena_hotovo(uuid, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.rezervace_zmena_odvolat(uuid, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.rezervace_zmena_zdroje(uuid, uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.rezervace_pozadat_o_zmenu_zdroje(uuid, uuid, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.rezervace_zmena_hotovo(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.rezervace_zmena_odvolat(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.rezervace_zmena_zdroje(uuid, uuid, uuid)', 'execute'));
select pg_temp.check('vnitřní funkce (příjemci, doručení, stažení, spouště) klient nezavolá',
  not has_function_privilege('authenticated', 'app.rezervace_zmeny_prijemci(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.rezervace_zmena_dorucit(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.rezervace_zmena_stahnout(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.rezervace_zmena_aktualni(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.rezervace_zmeny_po_prichodu()', 'execute')
  and not has_function_privilege('authenticated', 'app.rezervace_zmeny_po_nacteni()', 'execute')
  and not has_function_privilege('anon', 'app.rezervace_zmena_dorucit(uuid)', 'execute'));
select pg_temp.check('nové právo je v modulu provoz a není citlivé (obsluha bez druhého faktoru)',
  exists (select 1 from public.permissions
           where key = 'rezervace.zmeny_zdroje' and module_key = 'provoz' and not sensitive));
select pg_temp.check('druhá linie: změna s pobočkou, která nesedí s rezervací, neprojde ani přímo',
  pg_temp.spadne_hlaskou(format(
    'insert into public.rezervace_zmeny_zdroje (tenant_id, branch_id, rezervace_id, zmeny) values (%L, %L, %L, %L)',
    :'tenant', :'bar', :'r1', '{"od":"19:00"}'), '23514', 'nesedí'));
select pg_temp.check('… ani s cizí firmou',
  pg_temp.spadne_hlaskou(format(
    'insert into public.rezervace_zmeny_zdroje (tenant_id, branch_id, rezervace_id, zmeny) values (%L, %L, %L, %L)',
    :'cizi_firma', :'perla', :'r1', '{"od":"19:00"}'), '23514', 'nesedí'));
select pg_temp.check('prázdná změna se nezapíše',
  pg_temp.spadne_hlaskou(format(
    'insert into public.rezervace_zmeny_zdroje (tenant_id, branch_id, rezervace_id, zmeny) values (%L, %L, %L, %L)',
    :'tenant', :'perla', :'r1', '{}'), '23514', 'zmeny_check'));
select pg_temp.check('dvě čekající změny jedné rezervace nejdou',
  pg_temp.spadne_hlaskou(format(
    'insert into public.rezervace_zmeny_zdroje (tenant_id, branch_id, rezervace_id, zmeny) values (%1$L, %2$L, %3$L, %4$L), (%1$L, %2$L, %3$L, %4$L)',
    :'tenant', :'perla', :'r1', '{"od":"19:00"}'), '23505', 'rezervace_zmeny_zdroje_ceka'));


\echo ''
\echo '== 2. Kdo smí žádat ======================================'

set role authenticated;

select set_config('test.user_id', :'karel', false);
select pg_temp.check('Karel (rezervace jen čte) o změnu požádat nemůže',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'r1', '{"od":"19:30"}'), '42501', 'nemáte oprávnění'));

select set_config('test.user_id', :'olga', false);
select pg_temp.check('Olga (obsluha) o změnu požádat nemůže — dělá ji, nezadává',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'r1', '{"od":"19:30"}'), '42501', 'nemáte oprávnění'));

select set_config('test.user_id', :'cizi', false);
select pg_temp.check('majitelka cizí firmy rezervaci Perly nezmění — pod Foodtabem ani pod svou firmou',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'r1', '{"od":"19:30"}'), '42501', 'nemáte oprávnění')
  and pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'cizi_firma', :'r1', '{"od":"19:30"}'), 'P0002', 'neexistuje'));

select set_config('test.user_id', :'majitel', false);
select pg_temp.check('majitel Foodtabu pod cizí firmou rezervaci nenajde (firma se ověřuje řádkem)',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'cizi_firma', :'r1', '{"od":"19:30"}'), 'P0002', 'neexistuje'));

select set_config('test.user_id', :'vera', false);
select pg_temp.check('ručně založenou rezervaci se v Choice měnit nežádá',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'r_rucni', '{"od":"19:30"}'), '23514', 'upravte ji rovnou'));
select pg_temp.check('minulou rezervaci ne',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'rp', '{"od":"19:30"}'), '23514', 'už proběhla'));
select pg_temp.check('zrušenou rezervaci ne',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'rz', '{"od":"19:30"}'), '23514', 'zrušená'));
select pg_temp.check('Věra (zapisuje jen na Perle) rezervaci Baru nezmění',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'rb', '{"od":"19:30"}'), '42501', 'nemáte oprávnění'));
select pg_temp.check('neznámý údaj (překlep ve formuláři) spadne nahlas',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'r1', '{"cas":"19:30"}'), '23514', 'Neznámý údaj'));
select pg_temp.check('čas 25:00 neprojde',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'r1', '{"od":"25:00"}'), '23514', 'HH:MM'));
select pg_temp.check('nula osob neprojde',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'r1', '{"pocet_osob":"0"}'), '23514', 'Počet osob'));
select pg_temp.check('telefon s písmeny neprojde',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'r1', '{"telefon":"volat Janě"}'), '23514', 'Telefon'));
select pg_temp.check('e-mail bez zavináče neprojde',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'r1', '{"email":"jana.example.cz"}'), '23514', 'E-mail'));
select pg_temp.check('vzkaz delší než 1000 znaků neprojde',
  pg_temp.spadne_hlaskou(format('select public.rezervace_pozadat_o_zmenu_zdroje(%L, %L, %L)',
    :'tenant', :'r1', jsonb_build_object('vzkaz', repeat('a', 1001))), '23514', 'Vzkaz'));
select pg_temp.check('přihlášený tabulku změn přímo nepřečte (ani ten, kdo zapisuje)',
  pg_temp.spadne_hlaskou('select count(*) from public.rezervace_zmeny_zdroje', '42501', 'permission denied'));

reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po všech odmítnutích nevznikla žádná změna ani upozornění',
  not exists (select 1 from public.rezervace_zmeny_zdroje
               where rezervace_id in (:'r1', :'r_rucni', :'rp', :'rz', :'rb'))
  and pg_temp.celkem(:'olga') = 0);


\echo ''
\echo '== 3. Rozdíl proti zdroji, nahrazení, odvolání ==========='

set role authenticated;
select set_config('test.user_id', :'vera', false);

-- Formulář pošle všechno. Liší se jen čas; telefon bez předvolby
-- a e-mail velkými písmeny jsou totéž, co je v Choice.
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r1',
  pg_temp.formular(:'r1', '{"od":"19:30","telefon":"777 140 001","email":"JANA140@Example.cz"}'))::text, '') as z1 \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('žádost vrátila id změny',
  :'z1' <> '');
select pg_temp.check('ve změně je jen to, co se liší: čas (telefon bez předvolby a e-mail velkými = totéž)',
  (select zmeny = '{"od":"19:30"}'::jsonb and puvodni = '{"od":"18:00"}'::jsonb and stav = 'ceka'
     from public.rezervace_zmeny_zdroje where id = :'z1'));
select pg_temp.check('žadatelem je Věra',
  (select zadal = :'e_vera'::uuid from public.rezervace_zmeny_zdroje where id = :'z1'));
select pg_temp.check('údaje rezervace se NEZMĚNILY (patří Choice)',
  (select zacatek = '2099-05-14 18:00+02'::timestamptz and pocet_osob = 4
     from public.rezervace where id = :'r1'));

select pg_temp.check('Olga (obsluha, v práci na Perle) dostala jedno důležité upozornění',
  pg_temp.ma(:'olga', :'z1') = 1
  and (select priorita = 'important' and branch_id = :'perla'::uuid
         and dedupe_key = 'rezervace.zmenit_ve_zdroji:' || :'z1'
         from public.notifications
        where user_id = :'olga' and zdroj_typ = 'rezervace_zmena' and zdroj_id = :'z1'));
select pg_temp.check('Věra (autorka, v práci, právo má) nic — sama sobě se nepíše',
  pg_temp.ma(:'vera', :'z1') = 0);
select pg_temp.check('Karel (v práci, jen čte) nic',
  pg_temp.ma(:'karel', :'z1') = 0);
select pg_temp.check('Nina (v práci, bez práva) nic',
  pg_temp.ma(:'nina', :'z1') = 0);
select pg_temp.check('Tom (obsluha, ale už odešel) nic',
  pg_temp.ma(:'tom', :'z1') = 0);
select pg_temp.check('Petr (obsluha, ještě nepřišel) zatím nic',
  pg_temp.ma(:'petr', :'z1') = 0);
select pg_temp.check('Bára (obsluha v práci, ale v Baru) nic',
  pg_temp.ma(:'bara', :'z1') = 0);
select pg_temp.check('změna si pamatuje, komu přišla: jen Olze',
  (select doruceno_komu = array[:'olga']::uuid[] from public.rezervace_zmeny_zdroje where id = :'z1'));

select pg_temp.check('tělo upozornění: den, čas, osoby, číslo v Choice, pobočka a CO se mění',
  pg_temp.telo(:'olga', :'z1') @> jsonb_build_object(
    'zmena_id', :'z1', 'rezervace_id', :'r1', 'den', '2099-05-14', 'cas', '18:00', 'osob', 4,
    'cislo', '1401', 'pobocka_slug', 'cerna-perla', 'poskytovatel', 'krok140',
    'co_zmenit', '["od"]'::jsonb));
-- Bez obou id: jsou to náhodná UUID a „777“ v nich občas vyjde samo
-- (na CI to 2. 12. 2026 shodilo správný kód). Že v nich je opravdu jen
-- id změny a rezervace, drží kontrola nad tímhle.
select pg_temp.check('v těle (push na zamčený telefon) není jméno hosta, telefon ani e-mail',
  pg_temp.telo(:'olga', :'z1')::text not like '%Jana%'
  and (pg_temp.telo(:'olga', :'z1') - array['zmena_id', 'rezervace_id'])::text not like '%777%'
  and pg_temp.telo(:'olga', :'z1')::text not like '%jana140%'
  and not (pg_temp.telo(:'olga', :'z1') ?| array['jmeno_hosta', 'telefon', 'email', 'zmeny']));

-- Stejná žádost znovu (dvojí ťuknutí): totéž id, nic se nepošle znovu.
select pg_temp.posledni(:'olga', :'z1') as upoz_1 \gset
set role authenticated;
select set_config('test.user_id', :'vera', false);
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r1',
  pg_temp.formular(:'r1', '{"od":"19:30"}'))::text, '') as z1b \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('stejná žádost znovu: táž změna, Olze se nic neposlalo znovu',
  :'z1b' = :'z1' and pg_temp.ma(:'olga', :'z1') = 1 and pg_temp.posledni(:'olga', :'z1') = :'upoz_1');

-- Formulář vrácený na hodnoty Choice: žádost se odvolá.
set role authenticated;
select set_config('test.user_id', :'vera', false);
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r1',
  pg_temp.formular(:'r1', null))::text, '') as z1c \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('žádost bez rozdílu vrátí prázdno a dosavadní změnu odvolá',
  :'z1c' = ''
  and (select stav = 'zruseno' and vyrizeno_jak = 'odvolano' and vyridil = :'e_vera'::uuid and vyrizeno_kdy is not null
         from public.rezervace_zmeny_zdroje where id = :'z1'));
select pg_temp.check('… a Olze nepřečtené upozornění zmizelo',
  pg_temp.ma(:'olga', :'z1') = 0);

-- Nová žádost: nová změna. Pak ji nahradí jiná podoba — táž změna,
-- nepřečtené upozornění se nahradí novým.
set role authenticated;
select set_config('test.user_id', :'vera', false);
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r1',
  pg_temp.formular(:'r1', '{"od":"19:30","pocet_osob":"6"}'))::text, '') as z2 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po odvolání vznikne nová změna (čas a počet osob)',
  :'z2' <> '' and :'z2' <> :'z1'
  and (select zmeny = '{"od":"19:30","pocet_osob":6}'::jsonb
              and puvodni = '{"od":"18:00","pocet_osob":4}'::jsonb
         from public.rezervace_zmeny_zdroje where id = :'z2')
  and pg_temp.ma(:'olga', :'z2') = 1
  and pg_temp.telo(:'olga', :'z2') -> 'co_zmenit' = '["od","pocet_osob"]'::jsonb);
select pg_temp.posledni(:'olga', :'z2') as upoz_2 \gset

set role authenticated;
select set_config('test.user_id', :'vera', false);
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r1',
  pg_temp.formular(:'r1', '{"od":"20:00"}'))::text, '') as z2b \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('jiná podoba nahradí čekající změnu (táž změna, nové údaje)',
  :'z2b' = :'z2'
  and (select zmeny = '{"od":"20:00"}'::jsonb and puvodni = '{"od":"18:00"}'::jsonb and stav = 'ceka'
         from public.rezervace_zmeny_zdroje where id = :'z2')
  and (select count(*) from public.rezervace_zmeny_zdroje where rezervace_id = :'r1' and stav = 'ceka') = 1);
select pg_temp.check('… Olga má pořád jedno upozornění, ale NOVÉ (staré nepřečtené se nahradilo)',
  pg_temp.ma(:'olga', :'z2') = 1
  and pg_temp.posledni(:'olga', :'z2') <> :'upoz_2'
  and pg_temp.telo(:'olga', :'z2') -> 'co_zmenit' = '["od"]'::jsonb);

-- Zrušení přebije ostatní změny, vzkaz zůstane.
set role authenticated;
select set_config('test.user_id', :'vera', false);
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r7',
  pg_temp.formular(:'r7', '{"od":"22:00","zrusit":"1","vzkaz":"Host volal, nepřijde"}'))::text, '') as z7 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('zrušení přebije změnu času; vzkaz zůstane',
  (select zmeny = '{"zrusit":true,"vzkaz":"Host volal, nepřijde"}'::jsonb
          and puvodni = '{"stav":"potvrzeno"}'::jsonb
     from public.rezervace_zmeny_zdroje where id = :'z7'));
select pg_temp.check('v těle upozornění je, že se ruší, ale ne text vzkazu',
  pg_temp.telo(:'olga', :'z7') -> 'co_zmenit' = '["vzkaz","zrusit"]'::jsonb
  and pg_temp.telo(:'olga', :'z7')::text not like '%nepřijde%');


\echo ''
\echo '== 4. Žádost majitele, druhá pobočka ====================='

set role authenticated;
select set_config('test.user_id', :'majitel', false);
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r6',
  pg_temp.formular(:'r6', '{"pocet_osob":"3"}'))::text, '') as z6 \gset
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'rb',
  pg_temp.formular(:'rb', '{"od":"19:45"}'))::text, '') as zb \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('žádá majitel: Věra (v práci, s právem) ji dostane — autor je on, ne ona',
  pg_temp.ma(:'vera', :'z6') = 1 and pg_temp.ma(:'olga', :'z6') = 1);
select pg_temp.check('změna v Baru přijde Báře (v práci v Baru), ne obsluze Perly',
  pg_temp.ma(:'bara', :'zb') = 1
  and pg_temp.ma(:'olga', :'zb') = 0 and pg_temp.ma(:'vera', :'zb') = 0);


\echo ''
\echo '== 5. Příchod ============================================'

-- Minulá změna, která se nikdy nedoručila (žádost o minulý den nejde,
-- tak přímo): příchod ji posílat nemá.
insert into public.rezervace_zmeny_zdroje (tenant_id, branch_id, rezervace_id, zmeny)
values (:'tenant', :'perla', :'rp', '{"od":"19:00"}') returning id as zp \gset

insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_petr', 'in', 'app');
select pg_temp.check('Petr přišel: dostal všechny čekající změny Perly (R1, R6, R7)',
  pg_temp.ma(:'petr', :'z2') = 1 and pg_temp.ma(:'petr', :'z6') = 1 and pg_temp.ma(:'petr', :'z7') = 1);
select pg_temp.check('… ne minulou (rezervace už proběhla) a ne barovou',
  pg_temp.ma(:'petr', :'zp') = 0 and pg_temp.ma(:'petr', :'zb') = 0);
select pg_temp.check('… a změny si to pamatují (doruceno_komu)',
  (select bool_and(:'petr'::uuid = any (doruceno_komu)) from public.rezervace_zmeny_zdroje
    where id in (:'z2', :'z6', :'z7')));

-- Počet by to nepoznal: poslané podruhé by nepřečtené nahradilo (stejný
-- klíč slučování) a počet zůstal 1. Pozná to id upozornění.
select pg_temp.posledni(:'petr', :'z2') as petr_z2 \gset
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_petr', 'out', 'app');
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_petr', 'in', 'app');
select pg_temp.check('Petr odešel a znovu přišel: nic podruhé (totéž upozornění, ne nové)',
  pg_temp.ma(:'petr', :'z2') = 1 and pg_temp.posledni(:'petr', :'z2') = :'petr_z2'
  and pg_temp.ma(:'petr', :'z6') = 1 and pg_temp.ma(:'petr', :'z7') = 1);

insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_tom', 'in', 'app');
select pg_temp.check('Tom se vrátil: dostal je taky',
  pg_temp.ma(:'tom', :'z2') = 1 and pg_temp.ma(:'tom', :'z6') = 1 and pg_temp.ma(:'tom', :'z7') = 1);

insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_nina', 'out', 'app');
insert into public.attendance_events (tenant_id, branch_id, employee_id, kind, source) values
  (:'tenant', :'perla', :'e_nina', 'in', 'app');
select pg_temp.check('Nina (bez práva) přišla znovu: pořád nic',
  pg_temp.celkem(:'nina') = 0);

delete from public.rezervace_zmeny_zdroje where id = :'zp';


\echo ''
\echo '== 6. Čtení pro obrazovku ================================'

-- Změna s kontaktem a vzkazem.
set role authenticated;
select set_config('test.user_id', :'vera', false);
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r3',
  pg_temp.formular(:'r3', '{"telefon":"+420 608 140 333","vzkaz":"Stůl u okna"}'))::text, '') as z3 \gset

select set_config('test.user_id', :'olga', false);
select public.rezervace_zmena_zdroje(:'tenant', :'z3')::text as cte_olga \gset
select set_config('test.user_id', :'karel', false);
select public.rezervace_zmena_zdroje(:'tenant', :'z3')::text as cte_karel \gset
select set_config('test.user_id', :'nina', false);
select coalesce(public.rezervace_zmena_zdroje(:'tenant', :'z3')::text, '') as cte_nina \gset
select set_config('test.user_id', :'bara', false);
select coalesce(public.rezervace_zmena_zdroje(:'tenant', :'z3')::text, '') as cte_bara \gset
select set_config('test.user_id', :'cizi', false);
select coalesce(public.rezervace_zmena_zdroje(:'tenant', :'z3')::text, '') as cte_cizi \gset
select coalesce(public.rezervace_zmena_zdroje(:'cizi_firma', :'z3')::text, '') as cte_cizi2 \gset
select set_config('test.user_id', :'majitel', false);
select coalesce(public.rezervace_zmena_zdroje(:'cizi_firma', :'z3')::text, '') as cte_maj_cizi \gset
select set_config('test.user_id', :'vera', false);
select coalesce(public.rezervace_zmena_zdroje(:'tenant', null, :'r1') ->> 'id', '') as cte_vera_r1 \gset
select coalesce(public.rezervace_zmena_zdroje(:'tenant', null, :'r4') ->> 'id', '') as cte_vera_r4 \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('obsluha vidí změnu i NOVÝ telefon, který má do Choice napsat',
  (:'cte_olga'::jsonb) -> 'zmeny' = '{"telefon":"+420 608 140 333","vzkaz":"Stůl u okna"}'::jsonb
  and (:'cte_olga'::jsonb) ->> 'cislo' = '1403'
  and (:'cte_olga'::jsonb) -> 'aktualni' ->> 'jmeno_hosta' = 'Hana Krok140'
  and ((:'cte_olga'::jsonb) ->> 'kontakt')::boolean);
select pg_temp.check('obsluha smí „Hotovo“, ne „Odvolat“',
  ((:'cte_olga'::jsonb) ->> 'smi_hotovo')::boolean
  and not ((:'cte_olga'::jsonb) ->> 'smi_odvolat')::boolean);
-- „608“ se hledá všude kromě UUID a časů s mikrosekundami — v těch vyjde
-- občas samo a telefon se do nich nevejde.
select pg_temp.check('čtenář změnu vidí, ale telefon ne (ani nový, ani dosavadní)',
  (:'cte_karel'::jsonb) -> 'zmeny' ? 'telefon'
  and (:'cte_karel'::jsonb) -> 'zmeny' -> 'telefon' = 'null'::jsonb
  and (:'cte_karel'::jsonb) -> 'aktualni' -> 'telefon' = 'null'::jsonb
  and (:'cte_karel'::jsonb) -> 'aktualni' -> 'email' = 'null'::jsonb
  and ((:'cte_karel'::jsonb)
       - array['id', 'rezervace_id', 'branch_id', 'zadano_kdy', 'vyrizeno_kdy'])::text not like '%608%'
  and not ((:'cte_karel'::jsonb) ->> 'kontakt')::boolean
  and not ((:'cte_karel'::jsonb) ->> 'smi_hotovo')::boolean);
select pg_temp.check('čtenář vidí, co se splnilo (bez vzkazu) — jen ne hodnoty kontaktu',
  (:'cte_karel'::jsonb) -> 'splneno' = '{"telefon":false}'::jsonb);
select pg_temp.check('bez práva na Perle nic (Nina, Bára z Baru)',
  :'cte_nina' = '' and :'cte_bara' = '');
select pg_temp.check('cizí firma nic — pod Foodtabem ani pod svou firmou; majitel přes cizí firmu taky ne',
  :'cte_cizi' = '' and :'cte_cizi2' = '' and :'cte_maj_cizi' = '');
select pg_temp.check('podle rezervace: čekající změna R1 ano, R4 (žádná) prázdno',
  :'cte_vera_r1' = :'z2' and :'cte_vera_r4' = '');


\echo ''
\echo '== 7. Hotovo a odvolat ==================================='

set role authenticated;
select set_config('test.user_id', :'karel', false);
select pg_temp.check('Karel (čtenář) „Hotovo“ nemůže',
  pg_temp.spadne_hlaskou(format('select public.rezervace_zmena_hotovo(%L, %L)', :'tenant', :'z3'),
    '42501', 'nemáte oprávnění'));
select set_config('test.user_id', :'nina', false);
select pg_temp.check('Nina (bez práva) taky ne',
  pg_temp.spadne_hlaskou(format('select public.rezervace_zmena_hotovo(%L, %L)', :'tenant', :'z3'),
    '42501', 'nemáte oprávnění'));
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára (obsluha v Baru) změnu Perly neodklikne',
  pg_temp.spadne_hlaskou(format('select public.rezervace_zmena_hotovo(%L, %L)', :'tenant', :'z3'),
    '42501', 'nemáte oprávnění'));
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('cizí firma změnu pod svou firmou nenajde',
  pg_temp.spadne_hlaskou(format('select public.rezervace_zmena_hotovo(%L, %L)', :'cizi_firma', :'z3'),
    'P0002', 'neexistuje'));
select set_config('test.user_id', :'olga', false);
select pg_temp.check('Olga (obsluha) změnu neodvolá',
  pg_temp.spadne_hlaskou(format('select public.rezervace_zmena_odvolat(%L, %L)', :'tenant', :'z3'),
    '42501', 'nemáte oprávnění'));
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('před „Hotovo“: změnu R3 mají Olga, Petr a Tom',
  pg_temp.ma(:'olga', :'z3') = 1 and pg_temp.ma(:'petr', :'z3') = 1 and pg_temp.ma(:'tom', :'z3') = 1);
-- Petr si upozornění přečetl: přečtené zůstane v historii.
update public.notifications set read_at = now()
 where user_id = :'petr' and zdroj_typ = 'rezervace_zmena' and zdroj_id = :'z3';

set role authenticated;
select set_config('test.user_id', :'olga', false);
select pg_temp.check('Olga odklikne „Hotovo v Choice“',
  pg_temp.projde(format('select public.rezervace_zmena_hotovo(%L, %L)', :'tenant', :'z3')));
select pg_temp.check('druhé ťuknutí nehlásí chybu',
  pg_temp.projde(format('select public.rezervace_zmena_hotovo(%L, %L)', :'tenant', :'z3')));
select public.rezervace_zmena_zdroje(:'tenant', :'z3')::text as po_hotovo \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('změna je hotová ručně, vyřídila ji Olga',
  (select stav = 'hotovo' and vyrizeno_jak = 'rucne' and vyridil = :'e_olga'::uuid and vyrizeno_kdy is not null
     from public.rezervace_zmeny_zdroje where id = :'z3'));
select pg_temp.check('nepřečtená upozornění zmizela všem (Olga, Tom); Petrovo přečtené zůstalo',
  pg_temp.ma(:'olga', :'z3') = 0 and pg_temp.ma(:'tom', :'z3') = 0 and pg_temp.ma(:'petr', :'z3') = 1);
select pg_temp.check('stránka změny po vyřízení: stav hotovo, kdo, a tlačítka už ne',
  (:'po_hotovo'::jsonb) ->> 'stav' = 'hotovo'
  and (:'po_hotovo'::jsonb) ->> 'vyridil' = 'Olga Stočtyřicítka'
  and not ((:'po_hotovo'::jsonb) ->> 'smi_hotovo')::boolean);

set role authenticated;
select set_config('test.user_id', :'vera', false);
select pg_temp.check('odvolat vyřízenou nic nezmění (a nespadne)',
  pg_temp.projde(format('select public.rezervace_zmena_odvolat(%L, %L)', :'tenant', :'z3')));
select pg_temp.check('Věra (zapisuje) smí odvolat čekající změnu R6',
  pg_temp.projde(format('select public.rezervace_zmena_odvolat(%L, %L)', :'tenant', :'z6')));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('vyřízená zůstala hotová; R6 je odvolaná a upozornění zmizela',
  (select stav = 'hotovo' and vyrizeno_jak = 'rucne' from public.rezervace_zmeny_zdroje where id = :'z3')
  and (select stav = 'zruseno' and vyrizeno_jak = 'odvolano' and vyridil = :'e_vera'::uuid
         from public.rezervace_zmeny_zdroje where id = :'z6')
  and pg_temp.ma(:'olga', :'z6') = 0 and pg_temp.ma(:'vera', :'z6') = 0 and pg_temp.ma(:'petr', :'z6') = 0);


\echo ''
\echo '== 8. Načtení ze zdroje =================================='

-- R2: nový telefon a počet osob. R4: čas a vzkaz. R5: čas.
set role authenticated;
select set_config('test.user_id', :'vera', false);
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r2',
  pg_temp.formular(:'r2', '{"telefon":"+420 606 140 222","pocet_osob":"3"}'))::text, '') as zz2 \gset
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r4',
  pg_temp.formular(:'r4', '{"od":"20:15","vzkaz":"Dort na konec"}'))::text, '') as zz4 \gset
select coalesce(public.rezervace_pozadat_o_zmenu_zdroje(:'tenant', :'r5',
  pg_temp.formular(:'r5', '{"od":"21:30"}'))::text, '') as zz5 \gset
reset role;
select set_config('test.user_id', '', false);

-- R1 čeká na 20:00. Choice zatím přepsal na 19:00 — nesedí, čeká dál.
select app.rezervace_zapsat_radky(:'tenant', :'perla', 'externi', 'krok140', :'pripojeni',
  '[{"externi_id":"R1-140","stav":"potvrzeno","zacatek":"2099-05-14T19:00:00+02:00","jmeno_hosta":"Jana Krok140","pocet_osob":"4","telefon":"+420 777 140 001","email":"jana140@example.cz","cislo_zdroje":"1401"}]'::jsonb)::text as n1 \gset
select pg_temp.check('načtení s jiným časem, než se žádal: změna čeká dál, upozornění zůstalo',
  (:'n1'::jsonb ->> 'zmenene')::int = 1
  and (select stav = 'ceka' from public.rezervace_zmeny_zdroje where id = :'z2')
  and pg_temp.ma(:'olga', :'z2') = 1);

select app.rezervace_zapsat_radky(:'tenant', :'perla', 'externi', 'krok140', :'pripojeni',
  '[{"externi_id":"R1-140","stav":"potvrzeno","zacatek":"2099-05-14T20:00:00+02:00","jmeno_hosta":"Jana Krok140","pocet_osob":"4","telefon":"+420 777 140 001","email":"jana140@example.cz","cislo_zdroje":"1401"}]'::jsonb)::text as n2 \gset
select pg_temp.check('Choice má 20:00: změna se zavřela sama (načteno)',
  (select stav = 'hotovo' and vyrizeno_jak = 'nacteno' and vyridil is null and vyrizeno_kdy is not null
     from public.rezervace_zmeny_zdroje where id = :'z2'));
select pg_temp.check('… a nepřečtená upozornění zmizela (Olga, Petr, Tom)',
  pg_temp.ma(:'olga', :'z2') = 0 and pg_temp.ma(:'petr', :'z2') = 0 and pg_temp.ma(:'tom', :'z2') = 0);

-- R2: telefon v Choice bez předvolby. Kontakt se zapisuje AŽ PO řádku
-- rezervace — vyhodnotit se to smí až při potvrzení dávky.
begin;
select app.rezervace_zapsat_radky(:'tenant', :'perla', 'externi', 'krok140', :'pripojeni',
  '[{"externi_id":"R2-140","stav":"potvrzeno","zacatek":"2099-05-14T18:30:00+02:00","jmeno_hosta":"Petra Krok140","pocet_osob":"3","telefon":"606140222","cislo_zdroje":"1402"}]'::jsonb)::text as n3 \gset
select stav as zz2_pred_potvrzenim from public.rezervace_zmeny_zdroje where id = :'zz2' \gset
commit;
select pg_temp.check('dokud se dávka nepotvrdí, změna čeká',
  :'zz2_pred_potvrzenim' = 'ceka');
select pg_temp.check('po potvrzení: nový telefon (bez předvolby) i počet sedí — hotovo',
  (select stav = 'hotovo' and vyrizeno_jak = 'nacteno' from public.rezervace_zmeny_zdroje where id = :'zz2'));

select app.rezervace_zapsat_radky(:'tenant', :'perla', 'externi', 'krok140', :'pripojeni',
  '[{"externi_id":"R4-140","stav":"potvrzeno","zacatek":"2099-05-14T20:15:00+02:00","jmeno_hosta":"Ivana Krok140","pocet_osob":"5","cislo_zdroje":"1404"}]'::jsonb)::text as n4 \gset
select pg_temp.check('R4: čas v Choice sedí, ale vzkaz Foodtab nepozná — čeká na tlačítko',
  (select stav = 'ceka' from public.rezervace_zmeny_zdroje where id = :'zz4')
  and pg_temp.ma(:'olga', :'zz4') = 1);

select app.rezervace_zapsat_radky(:'tenant', :'perla', 'externi', 'krok140', :'pripojeni',
  '[{"externi_id":"R5-140","stav":"zrusena","zacatek":"2099-05-14T20:00:00+02:00","jmeno_hosta":"Lenka Krok140","pocet_osob":"2","cislo_zdroje":"1405"}]'::jsonb)::text as n5 \gset
select pg_temp.check('R5 zrušili v Choice: změna času se zavřela jako „zrušená ve zdroji“',
  (select stav = 'zruseno' and vyrizeno_jak = 'zrusena_ve_zdroji' from public.rezervace_zmeny_zdroje where id = :'zz5')
  and pg_temp.ma(:'olga', :'zz5') = 0);

select app.rezervace_zapsat_radky(:'tenant', :'perla', 'externi', 'krok140', :'pripojeni',
  '[{"externi_id":"R7-140","stav":"zrusena","zacatek":"2099-05-14T21:00:00+02:00","jmeno_hosta":"Olina Krok140","pocet_osob":"2","cislo_zdroje":"1407"}]'::jsonb)::text as n7 \gset
select pg_temp.check('R7 (žádost o zrušení se vzkazem) zrušili v Choice: zrušení hotové, vzkaz čeká na tlačítko',
  (select stav = 'ceka' from public.rezervace_zmeny_zdroje where id = :'z7'));

-- Žádost o zrušení BEZ vzkazu se zavře sama.
update public.rezervace_zmeny_zdroje set zmeny = '{"zrusit":true}'::jsonb where id = :'z7';
select app.rezervace_zapsat_radky(:'tenant', :'perla', 'externi', 'krok140', :'pripojeni',
  '[{"externi_id":"R7-140","stav":"zrusena","zacatek":"2099-05-14T21:00:00+02:00","jmeno_hosta":"Olina Krok140","pocet_osob":"2","cislo_zdroje":"1407","poznamka":"zrušeno hostem"}]'::jsonb)::text as n7b \gset
select pg_temp.check('… bez vzkazu: zrušení v Choice = žádost hotová (načteno)',
  (select stav = 'hotovo' and vyrizeno_jak = 'nacteno' from public.rezervace_zmeny_zdroje where id = :'z7')
  and pg_temp.ma(:'olga', :'z7') = 0);

select pg_temp.check('načtení beze změny nic nezavře (R4 pořád čeká)',
  (select stav = 'ceka' from public.rezervace_zmeny_zdroje where id = :'zz4'));

-- Uložení obsluhy (Foodtabová pole) změnu nevyhodnocuje.
update public.rezervace set prostor = 'Salonek' where id = :'r4';
select pg_temp.check('úprava ve Foodtabu (prostor) změnu nezavře',
  (select stav = 'ceka' from public.rezervace_zmeny_zdroje where id = :'zz4'));


\echo ''
\echo '== 9. Úklid =============================================='

delete from public.notifikace_doruceni
 where notification_id in (
   select id from public.notifications
    where tenant_id = :'tenant' and user_id in (:'vera', :'olga', :'petr', :'tom', :'karel', :'nina', :'bara'));
delete from public.notifications
 where tenant_id = :'tenant' and user_id in (:'vera', :'olga', :'petr', :'tom', :'karel', :'nina', :'bara');
delete from public.rezervace_zmeny_zdroje
 where rezervace_id in (select id from public.rezervace where jmeno_hosta like '%Krok140');
delete from public.rezervace_kontakty
 where rezervace_id in (select id from public.rezervace where jmeno_hosta like '%Krok140');
delete from public.rezervace where jmeno_hosta like '%Krok140';
delete from public.integrace_pripojeni where id in (:'pripojeni', :'pripojeni_bar');
delete from public.attendance_events
 where employee_id in (:'e_vera', :'e_olga', :'e_petr', :'e_tom', :'e_karel', :'e_nina', :'e_bara');
delete from public.membership_branches
 where membership_id in (select id from public.memberships
                          where tenant_id = :'tenant'
                            and user_id in (:'vera', :'olga', :'petr', :'tom', :'karel', :'nina', :'bara'));
delete from public.memberships
 where tenant_id = :'tenant' and user_id in (:'vera', :'olga', :'petr', :'tom', :'karel', :'nina', :'bara');
delete from public.employees where id in (:'e_vera', :'e_olga', :'e_petr', :'e_tom', :'e_karel', :'e_nina', :'e_bara');
delete from public.position_permissions where position_id in (:'p_zapis', :'p_obsluha', :'p_cteni');
delete from public.positions where id in (:'p_zapis', :'p_obsluha', :'p_cteni');

select pg_temp.check('úklid: rezervace, změny a připojení z kroku 140 pryč',
  not exists (select 1 from public.rezervace where jmeno_hosta like '%Krok140')
  and not exists (select 1 from public.integrace_pripojeni where nazev like '%Krok140')
  and not exists (select 1 from public.rezervace_zmeny_zdroje where tenant_id = :'tenant'));
select pg_temp.check('úklid: lidé z kroku 140 ve Foodtabu pryč',
  not exists (select 1 from public.employees where tenant_id = :'tenant' and full_name like '%Stočtyřicítka'));

\echo ''
\echo '== KROK 140 HOTOV ========================================'
