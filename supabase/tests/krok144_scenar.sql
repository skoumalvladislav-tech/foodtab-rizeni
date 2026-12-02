-- Scénář pro krok 144 — Rezervace: místo konání akce (catering, stánek, jinde).
--
-- Pokrývá migraci 20261206100000_rezervace_misto_konani.sql (sloupce
-- misto_konani a misto_konani_text s omezeními, přepis
-- public.rezervace_ulozit, app.rezervace_upozorneni_telo,
-- app.rezervace_upozornit se spouští trg_rezervace_upozornit_zmena
-- a app.rezervace_souhrn_dne).
--
-- Navazuje na etapa0_scenar.sql (firma Foodtab, Perla, Bar, majitel).
--
-- ---------------------------------------------------------------------
-- CO SE TU HLÍDÁ
--
--   1. sloupce: výchozí „na pobočce“ bez textu; klient je čte, nezapíše;
--      každé omezení zvlášť (neznámé místo, délka, text u pobočky, jiné
--      bez textu, místo u rezervace) přímým zápisem, ať drží i bez funkce;
--   2. uložení: catering, stánek, jinde; jinde bez textu, dlouhý text
--      a neznámé místo česky odmítnuté; u pobočky se text zahodí;
--      rezervace je vždycky na pobočce (i když jí formulář místo pošle,
--      i když se z akce stane rezervace); úprava bez klíčů místa ho
--      nechá; staré tělo (bez klíčů) = na pobočce; právo a pobočka se
--      ptají jako dřív (čtenář ani zápis na cizí pobočku neprojdou);
--   3. import: řádek ze souboru ručně změněný na akci místo dostane;
--      další načtení ho nechá a klíče místa v dávce nic nezmění;
--   4. upozornění: nová akce mimo pobočku nese místo v těle, akce na
--      pobočce ne (tělo beze změny proti kroku 107); změna jen místa
--      i jen upřesnění = „změnilo se místo konání“; jiná změna místo
--      nehlásí;
--   5. ranní souhrn: akce mimo pobočku nese místo, akce na pobočce ne.
--
-- Data jsou v roce 2099 (září), jinde ve scénářích nepoužitá: spoušť
-- porovnává se skutečným dneškem a minulý den nehlásí.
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

create or replace function pg_temp.projde(p_sql text)
returns boolean language plpgsql as $$
begin
  execute p_sql;
  return true;
exception when others then
  raise notice '  (neprošlo: % %)', sqlstate, sqlerrm;
  return false;
end $$;

-- Uložení, které smí spadnout: vrátí id, nebo '' a důvod do výpisu.
-- Pro řádky, které funkce musí „opravit“ (rezervace s místem, pobočka
-- s textem): bez opravy je odmítne omezení tabulky a výjimka by scénář
-- zastavila dřív, než dojde na kontrolu, která to hlídá (\gset neumí
-- NULL, proto '').
create or replace function pg_temp.ulozeno(p_sql text)
returns text language plpgsql as $$
declare v_id uuid;
begin
  execute p_sql into v_id;
  return v_id::text;
exception when others then
  raise notice '  (uložení neprošlo: % %)', sqlstate, sqlerrm;
  return '';
end $$;

-- Místo konání řádku jako „misto|text“ — jedno porovnání na obě pole.
-- Prázdné id (uložení neprošlo) dá NULL, a kontrola tedy spadne.
create or replace function pg_temp.misto(p_rez text)
returns text language sql as $$
  select r.misto_konani || '|' || r.misto_konani_text from public.rezervace r
   where r.id = nullif(p_rez, '')::uuid
$$;

-- Kolik upozornění daného druhu má člověk k rezervaci.
create or replace function pg_temp.ma(p_user uuid, p_druh text, p_rez uuid)
returns integer language sql as $$
  select count(*)::integer from public.notifications n
   where n.user_id = p_user and n.druh = p_druh
     and n.zdroj_typ = 'rezervace' and n.zdroj_id = p_rez
$$;

-- Id posledního upozornění (jako text, '' když žádné).
create or replace function pg_temp.posledni(p_user uuid, p_druh text, p_rez uuid)
returns text language sql as $$
  select coalesce((select n.id::text from public.notifications n
    where n.user_id = p_user and n.druh = p_druh
      and n.zdroj_typ = 'rezervace' and n.zdroj_id = p_rez
    order by n.created_at desc, n.id
    limit 1), '')
$$;

create or replace function pg_temp.telo(p_user uuid, p_druh text, p_rez uuid)
returns jsonb language sql as $$
  select n.telo from public.notifications n
   where n.user_id = p_user and n.druh = p_druh
     and n.zdroj_typ = 'rezervace' and n.zdroj_id = p_rez
   order by n.created_at desc, n.id
   limit 1
$$;

-- Ranní souhrn člověka za den (nebo NULL).
create or replace function pg_temp.souhrn(p_user uuid, p_den text)
returns jsonb language sql as $$
  select n.telo from public.notifications n
   where n.user_id = p_user and n.druh = 'rezervace.souhrn_dne' and n.telo ->> 'den' = p_den
   order by n.created_at desc, n.id
   limit 1
$$;

-- Akce ze souhrnu podle názvu (nebo NULL).
create or replace function pg_temp.akce_souhrnu(p_telo jsonb, p_nazev text)
returns jsonb language sql as $$
  select a from jsonb_array_elements(p_telo -> 'souhrn') s,
                jsonb_array_elements(s -> 'akce') a
   where a ->> 'nazev' = p_nazev
   limit 1
$$;

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
-- PŘÍPRAVA
-- =====================================================================

select id as tenant from public.tenants where name = 'Foodtab s.r.o.' \gset
select id as perla  from public.branches where slug = 'cerna-perla' \gset
select id as bar    from public.branches where slug = 'bernard-bar' \gset

\set vera  14400000-0000-0000-0000-000000000001
\set karel 14400000-0000-0000-0000-000000000002

insert into auth.users (id, email, raw_user_meta_data) values
  (:'vera',  'vera144@foodtab.cz',  '{"full_name":"Věra Stočtyřicítka"}'),
  (:'karel', 'karel144@foodtab.cz', '{"full_name":"Karel Stočtyřicítka"}');

insert into public.positions (tenant_id, key, label, department, active)
values (:'tenant', 'zkouska144_cteni', 'Zkouška 144 — čtení', 'kuchyne', true) returning id as z_cteni \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'tenant', 'zkouska144_zapis', 'Zkouška 144 — zápis', 'provoz', true) returning id as z_zapis \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'tenant', :'z_cteni', 'rezervace.read'),
  (:'tenant', :'z_zapis', 'rezervace.manage');

-- Věra zapisuje na Perle, Karel tam jen čte (a dostává upozornění).
insert into public.employees (tenant_id, branch_id, user_id, position_id, full_name, employment_type)
values (:'tenant', :'perla', :'vera', :'z_zapis', 'Věra Stočtyřicítka', 'hpp') returning id as e_vera \gset
insert into public.employees (tenant_id, branch_id, user_id, position_id, full_name, employment_type)
values (:'tenant', :'perla', :'karel', :'z_cteni', 'Karel Stočtyřicítka', 'hpp') returning id as e_karel \gset

insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'tenant', :'vera',  null, 'branch', 'active'),
  (:'tenant', :'karel', null, 'branch', 'active');
insert into public.membership_branches (membership_id, branch_id)
select m.id, :'perla'::uuid
  from public.memberships m
 where m.tenant_id = :'tenant' and m.user_id in (:'vera', :'karel');

-- Na akce a ranní souhrn Perly je vybraný Karel.
set role authenticated;
select set_config('test.user_id', :'vera', false);
select public.rezervace_upozorneni_ulozit(:'tenant', :'perla',
  array[:'e_karel']::uuid[], '{}'::uuid[], array[:'e_karel']::uuid[]) as vyber \gset
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 0. Příprava ==========================================='

select pg_temp.check('příprava: Věra zapisuje na Perle, Karel tam jen čte; v Baru ani jeden',
  exists (select 1 from app.kdo_ma_pravo_na_pobocce(:'tenant', 'rezervace.manage', :'perla') where user_id = :'vera')
  and exists (select 1 from app.kdo_ma_pravo_na_pobocce(:'tenant', 'rezervace.read', :'perla') where user_id = :'karel')
  and not exists (select 1 from app.kdo_ma_pravo_na_pobocce(:'tenant', 'rezervace.manage', :'perla') where user_id = :'karel')
  and not exists (select 1 from app.kdo_ma_pravo_na_pobocce(:'tenant', 'rezervace.manage', :'bar') where user_id = :'vera'));
select pg_temp.check('příprava: Karel je na Perle vybraný na akce a souhrn',
  (select akce and souhrn and not rezervace from public.rezervace_upozorneni where employee_id = :'e_karel'));


\echo ''
\echo '== 1. Sloupce a omezení ================================='

-- Řádek zapsaný bez místa (jako dosud kdokoli: import, starý kód) — přímo.
insert into public.rezervace (tenant_id, branch_id, druh, stav, nazev, jmeno_hosta, zacatek, pocet_osob)
values (:'tenant', :'perla', 'akce', 'potvrzeno', 'Přímá Krok144', '', '2099-09-14 18:00+02', 20)
returning id as a_prima \gset
insert into public.rezervace (tenant_id, branch_id, druh, stav, nazev, jmeno_hosta, zacatek, pocet_osob)
values (:'tenant', :'perla', 'rezervace', 'potvrzeno', '', 'Host Krok144', '2099-09-14 19:00+02', 4)
returning id as r_prima \gset

select pg_temp.check('řádek bez místa je na pobočce bez upřesnění (akce i rezervace)',
  pg_temp.misto(:'a_prima') = 'pobocka|' and pg_temp.misto(:'r_prima') = 'pobocka|');

-- Čistá databáze testů nemá výchozí práva Supabase; tady se hlídá, že
-- nové sloupce klient čte (bez toho by spadla celá stránka Rezervací)
-- a zapsat je může jen funkcí.
select pg_temp.check('místo konání klient čte, nezapíše (jen funkcí); anon ho nečte',
  has_column_privilege('authenticated', 'public.rezervace', 'misto_konani', 'select')
  and has_column_privilege('authenticated', 'public.rezervace', 'misto_konani_text', 'select')
  and not has_column_privilege('authenticated', 'public.rezervace', 'misto_konani', 'update')
  and not has_column_privilege('authenticated', 'public.rezervace', 'misto_konani_text', 'update')
  and not has_column_privilege('authenticated', 'public.rezervace', 'misto_konani', 'insert')
  and not has_column_privilege('anon', 'public.rezervace', 'misto_konani', 'select'));

select pg_temp.check('omezení: neznámé místo neprojde ani přímým zápisem',
  pg_temp.spadne_hlaskou(format(
    'update public.rezervace set misto_konani = %L where id = %L', 'hrad', :'a_prima'),
    '23514', 'rezervace_misto_konani_hodnota'));
select pg_temp.check('omezení: upřesnění nad 120 znaků neprojde',
  pg_temp.spadne_hlaskou(format(
    'update public.rezervace set misto_konani = %L, misto_konani_text = %L where id = %L', 'catering', repeat('x', 121), :'a_prima'),
    '23514', 'rezervace_misto_konani_text_delka'));
select pg_temp.check('omezení: 120 znaků projde (hranice je ostrá)',
  pg_temp.projde(format(
    'update public.rezervace set misto_konani = %L, misto_konani_text = %L where id = %L', 'catering', repeat('x', 120), :'a_prima')));
select pg_temp.check('omezení: na pobočce bez upřesnění',
  pg_temp.spadne_hlaskou(format(
    'update public.rezervace set misto_konani = %L, misto_konani_text = %L where id = %L', 'pobocka', 'Salonek', :'a_prima'),
    '23514', 'rezervace_misto_konani_pobocka_bez_textu'));
select pg_temp.check('omezení: „jinde“ bez upřesnění neprojde (ani s mezerami)',
  pg_temp.spadne_hlaskou(format(
    'update public.rezervace set misto_konani = %L, misto_konani_text = %L where id = %L', 'jine', '', :'a_prima'),
    '23514', 'rezervace_misto_konani_jine_s_textem')
  and pg_temp.spadne_hlaskou(format(
    'update public.rezervace set misto_konani = %L, misto_konani_text = %L where id = %L', 'jine', '   ', :'a_prima'),
    '23514', 'rezervace_misto_konani_jine_s_textem'));
select pg_temp.check('omezení: catering a stánek bez upřesnění projdou',
  pg_temp.projde(format(
    'update public.rezervace set misto_konani = %L, misto_konani_text = %L where id = %L', 'stanek', '', :'a_prima'))
  and pg_temp.projde(format(
    'update public.rezervace set misto_konani = %L, misto_konani_text = %L where id = %L', 'catering', '', :'a_prima')));
select pg_temp.check('omezení: rezervace je vždycky na pobočce',
  pg_temp.spadne_hlaskou(format(
    'update public.rezervace set misto_konani = %L where id = %L', 'catering', :'r_prima'),
    '23514', 'rezervace_misto_konani_jen_akce'));
select pg_temp.check('omezení: z akce mimo pobočku nejde přímo udělat rezervaci',
  pg_temp.spadne_hlaskou(format(
    'update public.rezervace set druh = %L where id = %L', 'rezervace', :'a_prima'),
    '23514', 'rezervace_misto_konani_jen_akce'));


\echo ''
\echo '== 2. Uložení přes rezervace_ulozit ======================'

set role authenticated;
select set_config('test.user_id', :'vera', false);
select public.rezervace_ulozit(:'tenant', null, :'perla',
  '{"druh":"akce","nazev":"Catering Krok144","datum":"2099-09-15","od":"12:00","pocet_osob":"40","misto_konani":"catering","misto_konani_text":"  Firma ABC Krok144  "}'::jsonb) as a_cat \gset
select public.rezervace_ulozit(:'tenant', null, :'perla',
  '{"druh":"akce","nazev":"Stánek Krok144","datum":"2099-09-15","od":"10:00","misto_konani":"stanek"}'::jsonb) as a_stan \gset
select public.rezervace_ulozit(:'tenant', null, :'perla',
  '{"druh":"akce","nazev":"Jinde Krok144","datum":"2099-09-15","od":"17:00","misto_konani":"jine","misto_konani_text":"Zámecký sál"}'::jsonb) as a_jinde \gset
select pg_temp.ulozeno(format('select public.rezervace_ulozit(%L, null, %L, %L::jsonb)', :'tenant', :'perla',
  '{"druh":"akce","nazev":"Pobočka Krok144","datum":"2099-09-15","od":"19:00","pocet_osob":"25","misto_konani":"pobocka","misto_konani_text":"Salonek"}')) as a_pob \gset
select public.rezervace_ulozit(:'tenant', null, :'perla',
  '{"druh":"akce","nazev":"Staré tělo Krok144","datum":"2099-09-15","od":"20:00"}'::jsonb) as a_stare \gset
select pg_temp.ulozeno(format('select public.rezervace_ulozit(%L, null, %L, %L::jsonb)', :'tenant', :'perla',
  '{"druh":"rezervace","jmeno_hosta":"Host2 Krok144","datum":"2099-09-15","od":"19:30","pocet_osob":"2","misto_konani":"catering","misto_konani_text":"Firma"}')) as r_s_mistem \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('catering s upřesněním (bez okrajových mezer)',
  pg_temp.misto(:'a_cat') = 'catering|Firma ABC Krok144');
select pg_temp.check('stánek bez upřesnění',
  pg_temp.misto(:'a_stan') = 'stanek|');
select pg_temp.check('jinde s vlastním textem',
  pg_temp.misto(:'a_jinde') = 'jine|Zámecký sál');
select pg_temp.check('na pobočce se upřesnění zahodí (patří do „Stůl / prostor“)',
  pg_temp.misto(:'a_pob') = 'pobocka|');
select pg_temp.check('staré tělo bez klíčů místa (kód před db push) = na pobočce',
  pg_temp.misto(:'a_stare') = 'pobocka|');
select pg_temp.check('rezervace je na pobočce, i když jí tělo místo pošle',
  pg_temp.misto(:'r_s_mistem') = 'pobocka|');

set role authenticated;
select set_config('test.user_id', :'vera', false);
select pg_temp.check('„jinde“ bez upřesnění česky odmítnuté (i s mezerami)',
  pg_temp.spadne_hlaskou(format('select public.rezervace_ulozit(%L, null, %L, %L::jsonb)', :'tenant', :'perla',
    '{"druh":"akce","nazev":"Chyba Krok144","datum":"2099-09-15","od":"12:00","misto_konani":"jine"}'),
    '23514', 'Napište, kde se akce koná.')
  and pg_temp.spadne_hlaskou(format('select public.rezervace_ulozit(%L, null, %L, %L::jsonb)', :'tenant', :'perla',
    '{"druh":"akce","nazev":"Chyba Krok144","datum":"2099-09-15","od":"12:00","misto_konani":"jine","misto_konani_text":"   "}'),
    '23514', 'Napište, kde se akce koná.'));
select pg_temp.check('upřesnění nad 120 znaků česky odmítnuté',
  pg_temp.spadne_hlaskou(format('select public.rezervace_ulozit(%L, null, %L, %L::jsonb)', :'tenant', :'perla',
    jsonb_build_object('druh', 'akce', 'nazev', 'Chyba Krok144', 'datum', '2099-09-15', 'od', '12:00',
                       'misto_konani', 'catering', 'misto_konani_text', repeat('y', 121))::text),
    '23514', 'Místo konání je delší než 120 znaků.'));
select pg_temp.check('neznámé místo česky odmítnuté',
  pg_temp.spadne_hlaskou(format('select public.rezervace_ulozit(%L, null, %L, %L::jsonb)', :'tenant', :'perla',
    '{"druh":"akce","nazev":"Chyba Krok144","datum":"2099-09-15","od":"12:00","misto_konani":"hrad"}'),
    '23514', 'Neznámé místo konání akce.'));
select pg_temp.check('… a nic z toho se nezapsalo',
  not exists (select 1 from public.rezervace where nazev = 'Chyba Krok144'));

-- Úprava bez klíčů místa místo nechá; jen upřesnění změní jen text.
select public.rezervace_ulozit(:'tenant', :'a_cat', null, '{"pocet_osob":"45"}'::jsonb) as a_cat_z1 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('úprava bez klíčů místa ho nechá (catering, Firma ABC)',
  pg_temp.misto(:'a_cat') = 'catering|Firma ABC Krok144'
  and (select pocet_osob from public.rezervace where id = :'a_cat') = 45);

set role authenticated;
select set_config('test.user_id', :'vera', false);
select public.rezervace_ulozit(:'tenant', :'a_stan', null, '{"misto_konani_text":"Farmářský trh"}'::jsonb) as a_stan_z1 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('úprava jen upřesnění: místo zůstane, text se doplní',
  pg_temp.misto(:'a_stan') = 'stanek|Farmářský trh');

set role authenticated;
select set_config('test.user_id', :'vera', false);
select public.rezervace_ulozit(:'tenant', :'a_jinde', null, '{"misto_konani":"pobocka"}'::jsonb) as a_jinde_z1 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('z „jinde“ na pobočku: upřesnění se zahodí, i když ho úprava neposlala',
  pg_temp.misto(:'a_jinde') = 'pobocka|');

set role authenticated;
select set_config('test.user_id', :'vera', false);
select public.rezervace_ulozit(:'tenant', null, :'perla',
  '{"druh":"akce","nazev":"Na rezervaci Krok144","datum":"2099-09-15","od":"13:00","misto_konani":"catering","misto_konani_text":"Firma XY"}'::jsonb) as a_na_rez \gset
select public.rezervace_ulozit(:'tenant', :'a_na_rez', null, '{"druh":"rezervace","jmeno_hosta":"Host3 Krok144","pocet_osob":"3"}'::jsonb) as a_na_rez_z \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('z akce na cateringu rezervace: místo se zruší (na pobočku), uložení neselže',
  (select druh from public.rezervace where id = :'a_na_rez') = 'rezervace'
  and pg_temp.misto(:'a_na_rez') = 'pobocka|');

set role authenticated;
select set_config('test.user_id', :'karel', false);
select pg_temp.check('Karel (jen čte) akci s místem nezapíše',
  pg_temp.spadne_hlaskou(format('select public.rezervace_ulozit(%L, null, %L, %L::jsonb)', :'tenant', :'perla',
    '{"druh":"akce","nazev":"Karel Krok144","datum":"2099-09-15","od":"12:00","misto_konani":"catering"}'),
    '42501', 'zapisovat nemůžete'));
select pg_temp.check('… ani místo cizí akci nezmění',
  pg_temp.spadne_hlaskou(format('select public.rezervace_ulozit(%L, %L, null, %L::jsonb)', :'tenant', :'a_cat',
    '{"misto_konani":"stanek"}'), '42501', 'upravit nemůžete'));
select set_config('test.user_id', :'vera', false);
select pg_temp.check('Věra (zapisuje jen na Perle) akci s místem do Baru nezapíše',
  pg_temp.spadne_hlaskou(format('select public.rezervace_ulozit(%L, null, %L, %L::jsonb)', :'tenant', :'bar',
    '{"druh":"akce","nazev":"Bar Krok144","datum":"2099-09-15","od":"12:00","misto_konani":"catering"}'),
    '42501', 'zapisovat nemůžete'));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('… a Karlova ani Barová akce nevznikla, catering se nezměnil',
  not exists (select 1 from public.rezervace where nazev in ('Karel Krok144', 'Bar Krok144'))
  and pg_temp.misto(:'a_cat') = 'catering|Firma ABC Krok144');


\echo ''
\echo '== 3. Import ============================================='

select '[{"externi_id":"M1-144","stav":"potvrzeno","datum":"2099-09-16","od":"18:00","jmeno_hosta":"M1 Krok144","pocet_osob":"12","misto_konani":"catering","misto_konani_text":"Z dávky"}]' as csv1 \gset
select app.rezervace_zapsat_radky(:'tenant', :'perla', 'csv', 'krok144-csv', null, :'csv1'::jsonb)::text as imp1 \gset
select id as c1 from public.rezervace where poskytovatel = 'krok144-csv' and externi_id = 'M1-144' \gset
select pg_temp.check('import: nový řádek je na pobočce, klíče místa v dávce nic neudělají',
  (:'imp1'::jsonb ->> 'nove')::int = 1 and pg_temp.misto(:'c1') = 'pobocka|');

set role authenticated;
select set_config('test.user_id', :'vera', false);
select public.rezervace_ulozit(:'tenant', :'c1', null,
  '{"druh":"akce","nazev":"Import Krok144","misto_konani":"stanek","misto_konani_text":"Náměstí"}'::jsonb) as c1_akce \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('řádek ze souboru ručně změněný na akci místo dostane (místo není údaj zdroje)',
  (select druh from public.rezervace where id = :'c1') = 'akce'
  and pg_temp.misto(:'c1') = 'stanek|Náměstí');

select '[{"externi_id":"M1-144","stav":"potvrzeno","datum":"2099-09-16","od":"18:00","jmeno_hosta":"M1 Krok144","pocet_osob":"14","misto_konani":"pobocka"}]' as csv2 \gset
select app.rezervace_zapsat_radky(:'tenant', :'perla', 'csv', 'krok144-csv', null, :'csv2'::jsonb)::text as imp2 \gset
select pg_temp.check('další načtení řádek změnilo (počet osob), místo konání nechalo',
  (:'imp2'::jsonb ->> 'zmenene')::int = 1
  and (select pocet_osob from public.rezervace where id = :'c1') = 14
  and pg_temp.misto(:'c1') = 'stanek|Náměstí');


\echo ''
\echo '== 4. Upozornění ========================================='

select pg_temp.check('nová akce na cateringu: tělo nese místo a upřesnění — jinak totéž co dřív',
  pg_temp.ma(:'karel', 'akce.nova', :'a_cat') = 1
  and pg_temp.telo(:'karel', 'akce.nova', :'a_cat') = jsonb_build_object(
    'rezervace_id', :'a_cat', 'den', '2099-09-15', 'cas', '12:00', 'osob', 40,
    'nazev', 'Catering Krok144', 'pobocka', 'Restaurace Černá Perla', 'pobocka_slug', 'cerna-perla',
    'misto_konani', 'catering', 'misto_konani_text', 'Firma ABC Krok144'));
select pg_temp.check('nová akce na stánku bez upřesnění: místo ano, prázdný text ne',
  pg_temp.telo(:'karel', 'akce.nova', :'a_stan') ->> 'misto_konani' = 'stanek'
  and not (pg_temp.telo(:'karel', 'akce.nova', :'a_stan') ? 'misto_konani_text'));
select pg_temp.check('nová akce na pobočce: tělo bez klíčů místa (beze změny proti kroku 107)',
  pg_temp.telo(:'karel', 'akce.nova', :'a_pob') = jsonb_build_object(
    'rezervace_id', :'a_pob', 'den', '2099-09-15', 'cas', '19:00', 'osob', 25,
    'nazev', 'Pobočka Krok144', 'pobocka', 'Restaurace Černá Perla', 'pobocka_slug', 'cerna-perla'));

-- Změna počtu osob u cateringu (oddíl 2) už poslala „změnu“; tady se
-- ptáme na NOVÉ upozornění: id před a po každé změně.
select pg_temp.check('změna jen počtu osob místo nehlásí',
  pg_temp.telo(:'karel', 'akce.zmenena', :'a_cat') -> 'co_se_zmenilo' = '["osob"]'::jsonb);

select pg_temp.posledni(:'karel', 'akce.zmenena', :'a_cat') as pred_mistem \gset
-- Karel upozornění přečte, ať se další změna nesloučí do nepřečteného.
update public.notifications set read_at = now()
 where user_id = :'karel' and zdroj_id = :'a_cat' and druh = 'akce.zmenena';
set role authenticated;
select set_config('test.user_id', :'vera', false);
select public.rezervace_ulozit(:'tenant', :'a_cat', null, '{"misto_konani":"stanek"}'::jsonb) as a_cat_z2 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('změna jen místa (catering → stánek): NOVÉ upozornění „místo konání“, v těle nové místo',
  pg_temp.posledni(:'karel', 'akce.zmenena', :'a_cat') <> :'pred_mistem'
  and pg_temp.telo(:'karel', 'akce.zmenena', :'a_cat') -> 'co_se_zmenilo' = '["misto"]'::jsonb
  and pg_temp.telo(:'karel', 'akce.zmenena', :'a_cat') ->> 'misto_konani' = 'stanek'
  and pg_temp.telo(:'karel', 'akce.zmenena', :'a_cat') ->> 'misto_konani_text' = 'Firma ABC Krok144');

select pg_temp.posledni(:'karel', 'akce.zmenena', :'a_cat') as pred_textem \gset
update public.notifications set read_at = now()
 where user_id = :'karel' and zdroj_id = :'a_cat' and druh = 'akce.zmenena';
set role authenticated;
select set_config('test.user_id', :'vera', false);
select public.rezervace_ulozit(:'tenant', :'a_cat', null, '{"misto_konani_text":"Firma DEF Krok144"}'::jsonb) as a_cat_z3 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('změna jen upřesnění: NOVÉ upozornění „místo konání“ s novým textem',
  pg_temp.posledni(:'karel', 'akce.zmenena', :'a_cat') <> :'pred_textem'
  and pg_temp.telo(:'karel', 'akce.zmenena', :'a_cat') -> 'co_se_zmenilo' = '["misto"]'::jsonb
  and pg_temp.telo(:'karel', 'akce.zmenena', :'a_cat') ->> 'misto_konani_text' = 'Firma DEF Krok144');

select pg_temp.posledni(:'karel', 'akce.zmenena', :'a_cat') as pred_pobockou \gset
update public.notifications set read_at = now()
 where user_id = :'karel' and zdroj_id = :'a_cat' and druh = 'akce.zmenena';
set role authenticated;
select set_config('test.user_id', :'vera', false);
select public.rezervace_ulozit(:'tenant', :'a_cat', null, '{"misto_konani":"pobocka"}'::jsonb) as a_cat_z4 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('ze stánku zpátky na pobočku: NOVÉ „místo konání“, tělo už bez klíčů místa',
  pg_temp.posledni(:'karel', 'akce.zmenena', :'a_cat') <> :'pred_pobockou'
  and pg_temp.telo(:'karel', 'akce.zmenena', :'a_cat') -> 'co_se_zmenilo' = '["misto"]'::jsonb
  and not (pg_temp.telo(:'karel', 'akce.zmenena', :'a_cat') ? 'misto_konani')
  and not (pg_temp.telo(:'karel', 'akce.zmenena', :'a_cat') ? 'misto_konani_text')
  and pg_temp.misto(:'a_cat') = 'pobocka|');

select pg_temp.posledni(:'karel', 'akce.zmenena', :'a_cat') as pred_nicim \gset
set role authenticated;
select set_config('test.user_id', :'vera', false);
select public.rezervace_ulozit(:'tenant', :'a_cat', null, '{"misto_konani":"pobocka","misto_konani_text":""}'::jsonb) as a_cat_z5 \gset
reset role;
select set_config('test.user_id', '', false);
-- app.notifikovat nepřečtené se stejným klíčem smaže a zapíše nové (nové
-- id) — stejné id po uložení tedy znamená, že se nic neposlalo.
select pg_temp.check('uložení stejného místa znovu nic nepošle',
  pg_temp.posledni(:'karel', 'akce.zmenena', :'a_cat') = :'pred_nicim');


\echo ''
\echo '== 5. Ranní souhrn ======================================='

insert into public.rezervace (tenant_id, branch_id, druh, stav, nazev, jmeno_hosta, zacatek, pocet_osob, misto_konani, misto_konani_text) values
  (:'tenant', :'perla', 'akce', 'potvrzeno', 'Souhrn catering Krok144', '', '2099-09-17 11:00+02', 50, 'catering', 'Firma GHI'),
  (:'tenant', :'perla', 'akce', 'potvrzeno', 'Souhrn stánek Krok144',   '', '2099-09-17 12:00+02', null, 'stanek', ''),
  (:'tenant', :'perla', 'akce', 'potvrzeno', 'Souhrn pobočka Krok144',  '', '2099-09-17 18:00+02', 30, 'pobocka', '');
select app.rezervace_souhrn_dne('2099-09-17 09:00+02', :'tenant')::text as souhrn1 \gset

select pg_temp.check('souhrn 17. 9. došel Karlovi',
  (:'souhrn1'::jsonb ->> 'chyb')::int = 0
  and pg_temp.souhrn(:'karel', '2099-09-17') ->> 'den' = '2099-09-17');
select pg_temp.check('souhrn: akce na cateringu nese místo i upřesnění',
  pg_temp.akce_souhrnu(pg_temp.souhrn(:'karel', '2099-09-17'), 'Souhrn catering Krok144') ->> 'misto_konani' = 'catering'
  and pg_temp.akce_souhrnu(pg_temp.souhrn(:'karel', '2099-09-17'), 'Souhrn catering Krok144') ->> 'misto_konani_text' = 'Firma GHI');
select pg_temp.check('souhrn: stánek bez upřesnění nese jen místo',
  pg_temp.akce_souhrnu(pg_temp.souhrn(:'karel', '2099-09-17'), 'Souhrn stánek Krok144') ->> 'misto_konani' = 'stanek'
  and not (pg_temp.akce_souhrnu(pg_temp.souhrn(:'karel', '2099-09-17'), 'Souhrn stánek Krok144') ? 'misto_konani_text'));
select pg_temp.check('souhrn: akce na pobočce bez klíčů místa (beze změny proti dřívějšku)',
  pg_temp.akce_souhrnu(pg_temp.souhrn(:'karel', '2099-09-17'), 'Souhrn pobočka Krok144') is not null
  and not (pg_temp.akce_souhrnu(pg_temp.souhrn(:'karel', '2099-09-17'), 'Souhrn pobočka Krok144') ? 'misto_konani')
  and not (pg_temp.akce_souhrnu(pg_temp.souhrn(:'karel', '2099-09-17'), 'Souhrn pobočka Krok144') ? 'misto_konani_text'));


\echo ''
\echo '== Úklid ================================================='

reset role;
select set_config('test.user_id', '', false);

delete from public.notifikace_doruceni
 where notification_id in (
   select n.id from public.notifications n
    where (n.zdroj_typ = 'rezervace'
           and n.zdroj_id in (select r.id from public.rezervace r
                               where r.jmeno_hosta like '%Krok144' or r.nazev like '%Krok144'))
       or (n.druh = 'rezervace.souhrn_dne' and n.telo ->> 'den' = '2099-09-17'));
delete from public.notifications n
 where (n.zdroj_typ = 'rezervace'
        and n.zdroj_id in (select r.id from public.rezervace r
                            where r.jmeno_hosta like '%Krok144' or r.nazev like '%Krok144'))
    or (n.druh = 'rezervace.souhrn_dne' and n.telo ->> 'den' = '2099-09-17');
delete from public.rezervace_souhrn_dne where den = date '2099-09-17';
delete from public.notifikace_doruceni
 where notification_id in (
   select id from public.notifications where tenant_id = :'tenant' and user_id in (:'vera', :'karel'));
delete from public.notifications where tenant_id = :'tenant' and user_id in (:'vera', :'karel');

delete from public.rezervace_kontakty
 where rezervace_id in (select id from public.rezervace where jmeno_hosta like '%Krok144' or nazev like '%Krok144');
delete from public.rezervace where jmeno_hosta like '%Krok144' or nazev like '%Krok144';
delete from public.rezervace_upozorneni where employee_id in (:'e_vera', :'e_karel');
delete from public.membership_branches
 where membership_id in (select id from public.memberships
                          where tenant_id = :'tenant' and user_id in (:'vera', :'karel'));
delete from public.memberships where tenant_id = :'tenant' and user_id in (:'vera', :'karel');
delete from public.employees where id in (:'e_vera', :'e_karel');
delete from public.position_permissions where position_id in (:'z_cteni', :'z_zapis');
delete from public.positions where id in (:'z_cteni', :'z_zapis');

select pg_temp.check('úklid: rezervace, upozornění a souhrn kroku 144 pryč',
  not exists (select 1 from public.rezervace where jmeno_hosta like '%Krok144' or nazev like '%Krok144')
  and not exists (select 1 from public.notifications
                   where druh = 'rezervace.souhrn_dne' and telo ->> 'den' = '2099-09-17')
  and not exists (select 1 from public.notifications where tenant_id = :'tenant' and user_id in (:'vera', :'karel')));
select pg_temp.check('úklid: výběr a lidé z kroku 144 ve Foodtabu pryč',
  not exists (select 1 from public.rezervace_upozorneni where employee_id in (:'e_vera', :'e_karel'))
  and not exists (select 1 from public.employees where tenant_id = :'tenant' and full_name like '%Stočtyřicítka'));

\echo ''
\echo '== KROK 144 HOTOV ========================================'
