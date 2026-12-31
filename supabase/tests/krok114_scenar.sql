-- Scénář pro krok 114 — Finance Fáze 0, krok 4: právo „Schvalovat nákupy
-- a platby" (finance.approve), limit, pobočky, záznam schválení.
--
-- Migrace: 20261210130000_pravo_schvalovat_platby.sql.
-- Zadání: docs/finance-faze0-zadani.md, oddíl Krok 4, zkoušky 5 a 6.
--
-- Pokrývá:
--   1. katalog: právo s popiskem, nová firma ho nikomu nedá (bez dosazení);
--   2. app.smi_schvalit: majitel vždy (i jen na pobočce), bez práva ne,
--      limit pod/na/nad, jiná měna a neznámá částka jen bez limitu,
--      prázdná měna = Kč, omezení na pobočky (faktura a firemní účet bez
--      pobočky ne), výjimka u člověka přebíjí zařazení, cizí firma ne;
--   3. faktura: bez práva neschválí (funkcí ani přímým zápisem přes REST),
--      schválenou nezaloží (funkce uloží „Ke schválení", přímý INSERT
--      odmítnut), doklad bez IČO projde; s limitem pod ano, nad / EUR /
--      nepřečtená částka ne; ven ze schváleného stavu přímo dál jde;
--      příloha jen z vlastní složky firmy;
--   4. párování: bez práva ani ručně, ani návrh, ani ruční úhrada; limit;
--      pobočka účtu; firemní účet bez pobočky jen bez omezení; rušení;
--      přímý zápis párování — granty;
--   5. dávka výpisu: bez práva jen návrhy (nic jistě), s limitem taky
--      (otázka 164), bez limitu ano;
--   6. přidělování: správce s limitem právo nikomu nedá (ani sobě), limit
--      nezvedne ani nezruší (funkcí ani REST), přeřazení a rozsah;
--      majitel smí; vlastní limit nikdo; pobočka cizí firmy ne;
--   7. záznam schválení: kdo, kolik, co, podle čeho; čte jen majitel;
--   8. zkouška 6 — RLS nových tabulek: jiná firma ani pobočka nevidí;
--   9. objednávky: „schvaleno" jen funkcí s právem;
--  10. zkouška 11: živé tvary faktur projdou beze změny;
--  11. granty a katalog funkcí;
--  12. schválení oklikou: limit na celou platbu, ne její část; přesun účtu
--      mezi pobočkami; limit zařazení nezmizí smazáním ani přeřazením;
--      obnova schválené faktury z archivu; jistá shoda z výpisu potvrzeného
--      bankou se zapíše jako „z banky“; připojení banky nejde přesměrovat
--      na jiný účet a účet, na který míří, přesunout (12g); bankovní
--      stranu připojení (poskytovatel, spojení, bankovní účet, údaje ze
--      souhlasu) bez práva udělovat schvalování nezapíše přihlášený vůbec,
--      první výběr účtu jen funkce vybrat_bankovni_ucet za toho, kdo
--      souhlas v bance dal, a jeden bankovní účet čte nejvýš jedno živé
--      připojení firmy (12h). Objednávky
--      (oddíl 9): schválení nejde přeskočit, položky po schválení nejdou
--      změnit, prázdná a bez ceny, schválená nejde na jinou pobočku ani
--      k jinému dodavateli.
--
-- Vlastní firmy a vlastní id — CI pouští všechny scénáře v jedné databázi.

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

create or replace function pg_temp.hodnota(p_sql text)
returns text language plpgsql as $$
declare
  v text;
begin
  execute p_sql into v;
  return coalesce(v, '(NULL)');
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

create or replace function pg_temp.zmeneno(p_sql text)
returns integer language plpgsql as $$
declare
  n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
exception when others then
  raise notice '  (spadlo: % %)', sqlstate, sqlerrm;
  return -1;
end $$;

-- Faktura (superuživatel = služba).
create or replace function pg_temp.faktura(
  p_tenant uuid, p_cislo text, p_vs text, p_castka integer,
  p_mena text default 'CZK', p_stav text default 'Ke kontrole úhrady', p_ucet text default null)
returns uuid language plpgsql as $$
declare
  v uuid;
  d date := current_date - 5;
begin
  insert into public.faktury (tenant_id, dodavatel, cislo_faktury, variabilni_symbol, castka_haleru,
                              mena, datum_vystaveni, duzp, splatnost, ucet_dodavatele, stav)
  values (p_tenant, 'Dodavatel 114 s.r.o.', p_cislo, p_vs, p_castka, p_mena, d, d, d + 14, p_ucet, p_stav)
  returning id into v;
  return v;
end $$;

-- Pohyb z banky (superuživatel).
create or replace function pg_temp.pohyb(
  p_tenant uuid, p_ucet uuid, p_castka integer, p_vs text, p_mena text default 'CZK')
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.transakce (tenant_id, ucet_id, smer, castka_haleru, mena, datum, protistrana, protiucet, vs,
                                zdroj, externi_id)
  values (p_tenant, p_ucet, 'vydaj', p_castka, p_mena, current_date - 2, 'Dodavatel 114 s.r.o.',
          '19-2000145399/0800', p_vs, 'banka_api', 'k114-' || gen_random_uuid()::text)
  returning id into v;
  return v;
end $$;

create or replace function pg_temp.radek(p_castka integer, p_vs text)
returns jsonb language sql as $$
  select jsonb_build_object(
    'datum', to_char(current_date - 3, 'YYYY-MM-DD'), 'smer', 'vydaj',
    'castka_haleru', p_castka, 'mena', 'CZK', 'protistrana', 'Dodavatel 114 s.r.o.',
    'protiucet', '19-2000145399/0800', 'vs', p_vs, 'poznamka', '')
$$;

create or replace function pg_temp.nahrat(p_tenant uuid, p_ucet uuid, p_hash text, p_radky jsonb)
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  select x.davka_id into v
    from public.importovat_vypis(p_tenant, p_ucet, 'csv_banka', 'krok114.csv', p_hash, p_radky) x;
  return v;
exception when others then
  raise notice '  (import spadl: % %)', sqlstate, sqlerrm;
  return null;
end $$;

-- Ruční párování v roli, která právě platí: stav faktury, nebo chyba.
create or replace function pg_temp.sparuj(p_tenant uuid, p_t uuid, p_f uuid, p_castka integer)
returns text language plpgsql as $$
declare
  v record;
begin
  select * into v from public.sparovat_platbu_s_fakturou(p_tenant, p_t, p_f, p_castka, null);
  return coalesce(v.stav_faktury, '(beze změny)');
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

create or replace function pg_temp.schval(p_tenant uuid, p_f uuid)
returns text language plpgsql as $$
begin
  return public.schvalit_fakturu(p_tenant, p_f);
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

-- Ruční založení funkcí: stav nové faktury, nebo chyba.
create or replace function pg_temp.zaloz(p_tenant uuid, p_cislo text, p_castka integer, p_mena text default 'CZK',
                                         p_ico text default null, p_priloha text default null)
returns text language plpgsql as $$
declare
  v record;
begin
  select * into v from public.zalozit_fakturu(p_tenant, 'Ruční 114 s.r.o.', p_ico, p_cislo, null, p_castka, p_mena,
                                              current_date, null, current_date + 14, null, null, p_priloha);
  return v.stav_faktury;
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

create or replace function pg_temp.stav(p_f uuid)
returns text language sql as $$
  select coalesce((select f.stav from public.faktury f where f.id = p_f), '(žádná)')
$$;

-- app.smi_schvalit přihlášeného jako t/f.
create or replace function pg_temp.smi(p_tenant uuid, p_castka bigint, p_mena text, p_branch uuid)
returns text language plpgsql as $$
begin
  return case when app.smi_schvalit(p_tenant, p_castka, p_mena, p_branch) then 't' else 'f' end;
exception when others then
  return 'chyba ' || sqlstate;
end $$;

reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
-- PŘÍPRAVA
--
-- Firma A (Finance, Provoz, Objednávky; Faktury otevřené), pobočky PA, PB:
--   Marie — majitelka, celá firma;
--   Ota   — majitel, členství JEN na PA;
--   Bára  — finance + Faktury + nastavení + nákup, BEZ finance.approve;
--   Lukáš — totéž + finance.approve, výjimka: limit 10 000 Kč;
--   Nina  — totéž + finance.approve, bez limitu (smí udělovat);
--   Pavel — finance + Faktury + finance.approve, zařazení s omezením jen na PA;
--   Vít   — stejné zařazení jako Pavel, výjimka: limit 5 000 Kč, bez poboček.
-- Firma B (cizí): Bohdan — majitel, pobočka PG.
-- =====================================================================

\set maj   11140000-0000-0000-0000-000000000001
\set ota   11140000-0000-0000-0000-000000000002
\set bara  11140000-0000-0000-0000-000000000003
\set luk   11140000-0000-0000-0000-000000000004
\set nina  11140000-0000-0000-0000-000000000005
\set pavel 11140000-0000-0000-0000-000000000006
\set vit   11140000-0000-0000-0000-000000000007
\set cizi  11140000-0000-0000-0000-000000000008
\set novy  11140000-0000-0000-0000-000000000009

insert into auth.users (id, email, raw_user_meta_data) values
  (:'maj',   'marie114@foodtab.cz', '{"full_name":"Marie Stočtrnáctá"}'),
  (:'ota',   'ota114@foodtab.cz',   '{"full_name":"Ota Stočtrnáctý"}'),
  (:'bara',  'bara114@foodtab.cz',  '{"full_name":"Bára Stočtrnáctá"}'),
  (:'luk',   'lukas114@foodtab.cz', '{"full_name":"Lukáš Stočtrnáctý"}'),
  (:'nina',  'nina114@foodtab.cz',  '{"full_name":"Nina Stočtrnáctá"}'),
  (:'pavel', 'pavel114@foodtab.cz', '{"full_name":"Pavel Stočtrnáctý"}'),
  (:'vit',   'vit114@foodtab.cz',   '{"full_name":"Vít Stočtrnáctý"}'),
  (:'cizi',  'bohdan114@foodtab.cz','{"full_name":"Bohdan Stočtrnáctý"}'),
  (:'novy',  'novy114@foodtab.cz',  '{"full_name":"Nový Stočtrnáctý"}');

insert into public.tenants (name, legal_name, currency, timezone)
values ('Krok114 Alfa s.r.o.', 'Krok114 Alfa s.r.o.', 'CZK', 'Europe/Prague') returning id as firma \gset
insert into public.tenant_modules (tenant_id, module_key)
values (:'firma', 'provoz'), (:'firma', 'finance'), (:'firma', 'objednavky')
on conflict do nothing;
insert into public.faktury_prevod (tenant_id, stav, zdroj, dokonceno_kdy)
values (:'firma', 'dokonceno', 'krok114.test', now());
insert into public.branches (tenant_id, name, slug) values (:'firma', 'Krok114 PA', 'krok114-pa') returning id as pa \gset
insert into public.branches (tenant_id, name, slug) values (:'firma', 'Krok114 PB', 'krok114-pb') returning id as pb \gset

insert into public.tenants (name, legal_name, currency, timezone)
values ('Krok114 Cizí s.r.o.', 'Krok114 Cizí s.r.o.', 'CZK', 'Europe/Prague') returning id as firma_b \gset
insert into public.tenant_modules (tenant_id, module_key) values (:'firma_b', 'provoz'), (:'firma_b', 'finance')
on conflict do nothing;
insert into public.branches (tenant_id, name, slug) values (:'firma_b', 'Krok114 PG', 'krok114-pg') returning id as pg \gset

insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok114_bez', 'Krok114 — bez schvalování', 'provoz', true) returning id as z_bez \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok114_schv', 'Krok114 — schvaluje', 'provoz', true) returning id as z_schv \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok114_pob', 'Krok114 — schvaluje jen PA', 'provoz', true) returning id as z_pob \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok114_nova', 'Krok114 — nové zařazení', 'provoz', true) returning id as z_nova \gset
insert into public.position_permissions (tenant_id, position_id, permission_key)
select :'firma', z.id, k.klic
  from (values (:'z_bez'::uuid), (:'z_schv'::uuid)) z(id)
 cross join (values ('finance.read'), ('finance.manage'), ('faktury.read'), ('faktury.manage'),
                    ('settings.manage'), ('purchasing.read'), ('purchasing.manage')) k(klic);
insert into public.position_permissions (tenant_id, position_id, permission_key)
select :'firma', :'z_pob', k.klic
  from (values ('finance.read'), ('finance.manage'), ('faktury.read'), ('faktury.manage')) k(klic);
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_schv', 'finance.approve'),
  (:'firma', :'z_pob', 'finance.approve');

insert into public.employees (tenant_id, user_id, full_name, employment_type, je_majitel)
values (:'firma', :'maj', 'Marie Stočtrnáctá', 'hpp', true) returning id as e_maj \gset
insert into public.employees (tenant_id, branch_id, user_id, full_name, employment_type, je_majitel)
values (:'firma', :'pa', :'ota', 'Ota Stočtrnáctý', 'hpp', true) returning id as e_ota \gset
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type)
values (:'firma', :'bara', :'z_bez', 'Bára Stočtrnáctá', 'hpp') returning id as e_bara \gset
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type)
values (:'firma', :'luk', :'z_schv', 'Lukáš Stočtrnáctý', 'hpp') returning id as e_luk \gset
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type)
values (:'firma', :'nina', :'z_schv', 'Nina Stočtrnáctá', 'hpp') returning id as e_nina \gset
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type)
values (:'firma', :'pavel', :'z_pob', 'Pavel Stočtrnáctý', 'hpp') returning id as e_pavel \gset
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type)
values (:'firma', :'vit', :'z_pob', 'Vít Stočtrnáctý', 'hpp') returning id as e_vit \gset
insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'maj',   null, 'tenant', 'active'),
  (:'firma', :'ota',   null, 'branch', 'active'),
  (:'firma', :'bara',  null, 'tenant', 'active'),
  (:'firma', :'luk',   null, 'tenant', 'active'),
  (:'firma', :'nina',  null, 'tenant', 'active'),
  (:'firma', :'pavel', null, 'tenant', 'active'),
  (:'firma', :'vit',   null, 'tenant', 'active');
insert into public.membership_branches (membership_id, branch_id)
select m.id, :'pa'::uuid from public.memberships m where m.tenant_id = :'firma' and m.user_id = :'ota';

insert into public.employees (tenant_id, branch_id, user_id, full_name, employment_type, je_majitel)
values (:'firma_b', :'pg', :'cizi', 'Bohdan Stočtrnáctý', 'hpp', true) returning id as e_cizi \gset
insert into public.memberships (tenant_id, user_id, role_id, scope, status)
values (:'firma_b', :'cizi', null, 'tenant', 'active');

insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 firemní účet', 'banka') returning id as u_firma \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 účet PA', 'banka') returning id as u_pa \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pb', 'Krok114 účet PB', 'banka') returning id as u_pb \gset

-- Limity nastaví majitelka funkcí (zároveň zkouška „majitel smí").
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, %L, null, 1000000, false, null)',
  :'firma', :'e_luk')) as lim_luk \gset
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, null, %L, null, true, array[%L]::uuid[])',
  :'firma', :'z_pob', :'pa')) as lim_pob \gset
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, %L, null, 500000, false, null)',
  :'firma', :'e_vit')) as lim_vit \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('příprava: majitelka nastavila limity funkcí — Lukáš 10 000 Kč, zařazení Pavla jen PA, Vít 5 000 Kč — naměřeno: '
    || :'lim_luk' || ' / ' || :'lim_pob' || ' / ' || :'lim_vit',
  (select limit_haleru from public.schvalovaci_limity where employee_id = :'e_luk') = 1000000
  and (select jen_pobocky from public.schvalovaci_limity where position_id = :'z_pob')
  and (select array_agg(branch_id) from public.schvalovaci_limity_pobocky
        where limit_id = (select id from public.schvalovaci_limity where position_id = :'z_pob')) = array[:'pa'::uuid]
  and (select limit_haleru from public.schvalovaci_limity where employee_id = :'e_vit') = 500000);


\echo ''
\echo '== 1. Katalog: právo bez zpětného dosazení =============================='

select pg_temp.check('katalog: finance.approve v modulu finance s popiskem Schvalovat nákupy a platby',
  exists (select 1 from public.permissions
           where key = 'finance.approve' and module_key = 'finance' and label = 'Schvalovat nákupy a platby'));

-- Nová firma (app.create_tenant ze šablon): zařazení právo nedostanou,
-- má ho jen majitel.
set role authenticated;
select set_config('test.user_id', :'novy', false);
select app.create_tenant('Krok114 Nová s.r.o.', 'Nový Stočtrnáctý') as firma_n \gset
reset role;
select set_config('test.user_id', '', false);
insert into public.tenant_modules (tenant_id, module_key) values (:'firma_n', 'finance') on conflict do nothing;
select pg_temp.check('nová firma: žádné zařazení ani výjimka finance.approve nemá — naměřeno: '
    || (select count(*) from public.position_permissions where tenant_id = :'firma_n' and permission_key = 'finance.approve')
    || ' / ' || (select count(*) from public.position_permissions where tenant_id = :'firma_n'),
  (select count(*) from public.position_permissions where tenant_id = :'firma_n') > 0
  and not exists (select 1 from public.position_permissions where tenant_id = :'firma_n' and permission_key = 'finance.approve')
  and not exists (select 1 from public.employee_permissions where tenant_id = :'firma_n' and permission_key = 'finance.approve'));
set role authenticated;
select set_config('test.user_id', :'novy', false);
select pg_temp.smi(:'firma_n', 100000000, 'EUR', null) as v \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('nová firma: zakladatel jako majitel schvaluje cokoli — naměřeno: ' || :'v', :'v' = 't');


\echo ''
\echo '== 2. Kdo smí schválit: app.smi_schvalit ================================'

set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.smi(:'firma', 100000000, 'EUR', null) || pg_temp.smi(:'firma', null, null, null)
    || pg_temp.smi(:'firma', 1, 'CZK', :'pb') as v \gset
select pg_temp.check('majitelka: cokoli, i bez částky a měny, i na pobočce — naměřeno: ' || :'v', :'v' = 'ttt');

select set_config('test.user_id', :'ota', false);
select pg_temp.smi(:'firma', 100000000, 'CZK', null) || pg_temp.smi(:'firma', 100, 'CZK', :'pb') as v \gset
select pg_temp.check('majitel jen na pobočce PA: schvaluje i fakturu bez pobočky a platbu PB — naměřeno: ' || :'v', :'v' = 'tt');

-- Limit, který člověku zůstal z doby, kdy ještě nebyl majitelem: majitele
-- neomezuje (app.smi_schvalit se na majitele ptá dřív než na limit).
reset role;
select set_config('test.user_id', '', false);
insert into public.schvalovaci_limity (tenant_id, employee_id, limit_haleru, jen_pobocky)
values (:'firma', :'e_ota', 100, true) returning id as lim_ota \gset
set role authenticated;
select set_config('test.user_id', :'ota', false);
select pg_temp.smi(:'firma', 100000000, 'CZK', null) || pg_temp.smi(:'firma', 100, 'EUR', :'pb') as v \gset
reset role;
select set_config('test.user_id', '', false);
delete from public.schvalovaci_limity where id = :'lim_ota';
select pg_temp.check('majitel s limitem z doby před jmenováním: limit ani pobočky ho neomezují — naměřeno: ' || :'v', :'v' = 'tt');
set role authenticated;
select set_config('test.user_id', :'ota', false);
-- ROZHODNOUT (otázka 161): data mu dál otevírá jen has_access — Faktury
-- čte jen za celou firmu, takže párovat nemůže.
select case when app.smi_potvrdit_parovani(:'firma', :'pa', 100, 'CZK') then 't' else 'f' end as v \gset
select pg_temp.check('majitel jen na pobočce: párovat na PA nemůže — Faktury vidí jen za celou firmu — naměřeno: ' || :'v', :'v' = 'f');

select set_config('test.user_id', :'bara', false);
select pg_temp.smi(:'firma', 1, 'CZK', null) || pg_temp.smi(:'firma', 1, 'CZK', :'pa') || pg_temp.smi(:'firma', null, null, null) as v \gset
select pg_temp.check('Bára bez práva: nic, ani korunu — naměřeno: ' || :'v', :'v' = 'fff');

select set_config('test.user_id', :'luk', false);
select pg_temp.smi(:'firma', 999999, 'CZK', null) || pg_temp.smi(:'firma', 1000000, 'CZK', null)
    || pg_temp.smi(:'firma', 1000001, 'CZK', null) || pg_temp.smi(:'firma', 100, 'EUR', null)
    || pg_temp.smi(:'firma', null, 'CZK', null) || pg_temp.smi(:'firma', 100, null, null)
    || pg_temp.smi(:'firma', 500, '', null) || pg_temp.smi(:'firma', -999999, 'czk', :'pb')
    || pg_temp.smi(:'firma', -1000001, 'CZK', null) as v \gset
select pg_temp.check('Lukáš s limitem 10 000 Kč: pod a na limitu ano, nad ne, EUR ne, neznámá částka i měna ne, prázdná měna = Kč, dobropis v absolutní hodnotě (pod limitem ano, nad limitem ne) — naměřeno: ' || :'v',
  :'v' = 'ttffffttf');

select set_config('test.user_id', :'pavel', false);
select pg_temp.smi(:'firma', 100000000, 'CZK', :'pa') || pg_temp.smi(:'firma', 100, 'CZK', :'pb')
    || pg_temp.smi(:'firma', 100, 'CZK', null) || pg_temp.smi(:'firma', 100, 'EUR', :'pa') as v \gset
select pg_temp.check('Pavel jen PA bez limitu: PA cokoli i v EUR, PB ne, bez pobočky — faktura, firemní účet — ne — naměřeno: ' || :'v',
  :'v' = 'tfft');

select set_config('test.user_id', :'vit', false);
select pg_temp.smi(:'firma', 400000, 'CZK', null) || pg_temp.smi(:'firma', 600000, 'CZK', null)
    || pg_temp.smi(:'firma', 400000, 'CZK', :'pb') as v \gset
select pg_temp.check('Vít: výjimka u člověka přebíjí zařazení — limit 5 000 Kč, pobočky neomezené — naměřeno: ' || :'v',
  :'v' = 'tft');

select set_config('test.user_id', :'nina', false);
select pg_temp.smi(:'firma', null, null, null) || pg_temp.smi(:'firma', 100000000, 'EUR', :'pb') as v \gset
select pg_temp.check('Nina bez limitu: cokoli — naměřeno: ' || :'v', :'v' = 'tt');

select set_config('test.user_id', :'cizi', false);
select pg_temp.smi(:'firma', 1, 'CZK', null) || pg_temp.smi(:'firma_b', 1, 'CZK', null) as v \gset
select pg_temp.check('majitel cizí firmy: ve firmě A nic, ve své ano — naměřeno: ' || :'v', :'v' = 'ft');

-- Obrazovky: smi_schvalit_vice = totéž po položkách.
select set_config('test.user_id', :'luk', false);
select array_to_string(public.smi_schvalit_vice(:'firma', array[500000, 2000000, 100]::bigint[],
                                                array['CZK', 'CZK', 'EUR'], array[null, null, null]::uuid[]), ',') as v \gset
select pg_temp.check('smi_schvalit_vice pro Lukáše: 5 000 Kč ano, 20 000 Kč ne, EUR ne — naměřeno: ' || :'v', :'v' = 't,f,f');
select case when public.smi_potvrdit_parovani(:'firma', null) then 't' else 'f' end
    || case when public.smi_udelit_schvalovani(:'firma') then 't' else 'f' end as v \gset
select pg_temp.check('Lukáš: párovat aspoň něco smí, udělovat schvalování ne — naměřeno: ' || :'v', :'v' = 'tf');
select set_config('test.user_id', :'bara', false);
select case when public.smi_potvrdit_parovani(:'firma', null) then 't' else 'f' end as v \gset
select pg_temp.check('Bára: tlačítka párování nevidí — naměřeno: ' || :'v', :'v' = 'f');
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 3. Faktura: schválení a ruční založení ==============================='

select pg_temp.faktura(:'firma', 'K114-S1', '11401', 500000, 'CZK', 'Ke schválení') as f_s1 \gset
select pg_temp.faktura(:'firma', 'K114-S2', '11402', 2000000, 'CZK', 'Ke schválení') as f_s2 \gset
select pg_temp.faktura(:'firma', 'K114-S3', '11403', 10000, 'EUR', 'Ke schválení') as f_s3 \gset
select pg_temp.faktura(:'firma', 'K114-S4', '11404', 0, 'CZK', 'Ke schválení') as f_s4 \gset
select pg_temp.faktura(:'firma', 'K114-S5', '11405', 300000, 'CZK', 'Ke schválení') as f_s5 \gset
select pg_temp.faktura(:'firma', 'K114-S6', '11406', 100000, 'CZK', 'Nutná ruční kontrola (chybí VS)') as f_s6 \gset
select pg_temp.faktura(:'firma', 'K114-S7', '11407', 100000, 'CZK', 'Ke kontrole úhrady') as f_s7 \gset
select pg_temp.faktura(:'firma', 'K114-S8', '11408', 100000, 'CZK', 'Odmítnuto') as f_s8 \gset
select pg_temp.faktura(:'firma', 'K114-S9', '11409', 100000, 'CZK', 'Ke schválení') as f_s9 \gset
-- Po sloučení s krokem 7 (kontrola sloučení 13. 12.): možná duplicita —
-- stará předpona bez příznaku, příznak u „Ke schválení" — a archiv.
select pg_temp.faktura(:'firma', 'K114-D1', '11461', 100000, 'CZK', 'Duplicitní - zkontrolovat (Ke schválení)') as f_d1 \gset
select pg_temp.faktura(:'firma', 'K114-D2', '11462', 100000, 'CZK', 'Ke schválení') as f_d2 \gset
select pg_temp.faktura(:'firma', 'K114-D3', '11463', 100000, 'CZK', 'Ke schválení') as f_d3 \gset
-- Předpona bez diakritiky, jak ji psala stará databáze Faktur (16. 12.).
select pg_temp.faktura(:'firma', 'K114-D4', '11464', 100000, 'CZK', 'Duplicitni - zkontrolovat (Ke schválení)') as f_d4 \gset
update public.faktury set duplicita = true where id = :'f_d2';
update public.faktury set archivovano = true where id = :'f_d3';

set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.schval(:'firma', :'f_s5') as v \gset
select pg_temp.check('Bára: funkcí fakturu neschválí — 42501 — naměřeno: ' || :'v' || ' / ' || pg_temp.stav(:'f_s5'),
  :'v' like 'chyba 42501:%Nemáte oprávnění schválit%' and pg_temp.stav(:'f_s5') = 'Ke schválení');
select pg_temp.check('Bára: přímým zápisem přes REST Ke schválení → Ke kontrole úhrady ne',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Ke kontrole úhrady' where id = %L$s$, :'f_s5'),
                         '42501', 'posune jen schválení'));
select pg_temp.check('Bára: přímým zápisem Ke schválení → Neuhrazeno ne',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Neuhrazeno' where id = %L$s$, :'f_s5'),
                         '42501', 'posune jen schválení'));
select pg_temp.check('Bára: přímým zápisem Nutná ruční kontrola → Ke kontrole úhrady ne',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Ke kontrole úhrady' where id = %L$s$, :'f_s6'),
                         '42501', 'posune jen schválení'));
select pg_temp.check('Bára: přímým zápisem mezi schválenými stavy Ke kontrole úhrady → Neuhrazeno ne',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Neuhrazeno' where id = %L$s$, :'f_s7'),
                         '42501', 'posune jen schválení'));
select pg_temp.check('Bára: přímým zápisem Odmítnuto → Ke kontrole úhrady ne',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Ke kontrole úhrady' where id = %L$s$, :'f_s8'),
                         '42501', 'posune jen schválení'));
select pg_temp.check('Bára: přímý INSERT schválené faktury ne — Ke kontrole úhrady, Neuhrazeno i výchozí stav',
  pg_temp.spadne_hlaskou(format($s$insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, stav)
                                    values (%L, 'Podvrh 114', 'K114-P1', 1000, 'Ke kontrole úhrady')$s$, :'firma'),
                         '42501', 'nejde založit rovnou')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, stav)
                                    values (%L, 'Podvrh 114', 'K114-P2', 1000, 'Neuhrazeno')$s$, :'firma'),
                         '42501', 'nejde založit rovnou')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru)
                                    values (%L, 'Podvrh 114', 'K114-P3', 1000)$s$, :'firma'),
                         '42501', 'nejde založit rovnou'));
-- Po sloučení s kroky 5–8 (kontrola sloučení 13. 12.): přehledy vyřazují
-- jen vyjmenované neschválené stavy, takže přihlášený zapíše jen „Ke
-- schválení", „Odmítnuto" a „Upomínka…" — jinak by „Neuhrazeno "
-- s mezerou nebo „Schváleno" prošly jako schválený náklad (otázka 283).
select pg_temp.check('Bára: přímým zápisem Ke schválení → „Neuhrazeno " s mezerou, „Schváleno" ani „Nutná ruční kontrola (…)" ne — 42501, stav zůstane',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Neuhrazeno ' where id = %L$s$, :'f_s5'),
                         '42501', 'přihlášený nezapíše')
  and pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Schváleno' where id = %L$s$, :'f_s5'),
                             '42501', 'přihlášený nezapíše')
  and pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Nutná ruční kontrola (podvrh 114)' where id = %L$s$, :'f_s5'),
                             '42501', 'přihlášený nezapíše')
  and pg_temp.stav(:'f_s5') = 'Ke schválení');
select pg_temp.zmeneno(format($s$update public.faktury set stav = 'Nutná ruční kontrola (zavolat dodavateli)' where id = %L$s$, :'f_s6')) as v \gset
select pg_temp.check('Bára: jednu Nutnou ruční kontrolu přepíše na jinou přímo smí (zůstává ve frontě kontroly, krok118) — naměřeno: '
    || :'v' || ' / ' || pg_temp.stav(:'f_s6'),
  :'v' = '1' and pg_temp.stav(:'f_s6') = 'Nutná ruční kontrola (zavolat dodavateli)');
select pg_temp.check('Bára: z Nutné ruční kontroly přímo do „Neuhrazeno " s mezerou ani „Schváleno" ne — 42501, stav zůstane',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Neuhrazeno ' where id = %L$s$, :'f_s6'),
                         '42501', 'přihlášený nezapíše')
  and pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Schváleno' where id = %L$s$, :'f_s6'),
                             '42501', 'přihlášený nezapíše')
  and pg_temp.stav(:'f_s6') = 'Nutná ruční kontrola (zavolat dodavateli)');
select pg_temp.check('Bára: přímý INSERT s jiným než ručním stavem ne — „Schváleno", „Neuhrazeno " s mezerou, „Nutná ruční kontrola (…)"',
  pg_temp.spadne_hlaskou(format($s$insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, stav)
                                    values (%L, 'Podvrh 114', 'K114-P5', 1000, 'Schváleno')$s$, :'firma'),
                         '42501', 'přihlášený nezapíše')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, stav)
                                        values (%L, 'Podvrh 114', 'K114-P6', 1000, 'Neuhrazeno ')$s$, :'firma'),
                             '42501', 'přihlášený nezapíše')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, stav)
                                        values (%L, 'Podvrh 114', 'K114-P7', 1000, 'Nutná ruční kontrola (podvrh 114)')$s$, :'firma'),
                             '42501', 'přihlášený nezapíše'));
-- Archivace (Faktury → Archivovat, akce.ts archivovatFakturu) stav nemění —
-- u schválené faktury přímo projde dál. Obnova schválené z archivu ji
-- vrací k úhradě — přímým zápisem ne, jen funkcí s právem (oddíl 12).
select pg_temp.check('Bára: archivace schválené faktury přímým zápisem projde, přímá obnova ne — 42501, stav se nemění',
  pg_temp.zmeneno(format($s$update public.faktury set archivovano = true where id = %L$s$, :'f_s7')) = 1
  and pg_temp.spadne_hlaskou(format($s$update public.faktury set archivovano = false where id = %L$s$, :'f_s7'),
                             '42501', 'obnoví jen tlačítko Obnovit')
  and pg_temp.stav(:'f_s7') = 'Ke kontrole úhrady'
  -- Čte funkcí: poddotaz v témže příkazu by viděl stav před archivací.
  and pg_temp.hodnota(format('select archivovano::text from public.faktury where id = %L', :'f_s7')) = 'true');
-- Vyřazení souvisejících dokumentů (akce.ts vyradSouvisejiciFaktury): stav
-- Odmítnuto + archiv + poznámka — ven ze schváleného stavu, smí.
select pg_temp.check('Bára: ven ze schváleného stavu přímo dál smí — Ke kontrole úhrady → Odmítnuto i s archivem, nová Ke schválení',
  pg_temp.zmeneno(format($s$update public.faktury set stav = 'Odmítnuto', poznamka_kontroly = 'Automaticky vyřazeno 114', archivovano = true
                            where id = %L$s$, :'f_s7')) = 1
  and pg_temp.projde(format($s$insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, stav)
                               values (%L, 'Podvrh 114', 'K114-P4', 1000, 'Ke schválení')$s$, :'firma')));
-- „Je to upomínka“ ve Schvalování (oznacitJakoUpominku) je přímý zápis
-- Ke schválení → Upomínka - zkontrolovat — neschvaluje, smí i bez práva.
select pg_temp.zmeneno(format($s$update public.faktury set stav = 'Upomínka - zkontrolovat', poznamka_kontroly = null, archivovano = false
                                 where id = %L and stav = 'Ke schválení'$s$, :'f_s9')) as v \gset
select pg_temp.check('Bára: Ke schválení → Upomínka - zkontrolovat přímo smí (tlačítko „Je to upomínka“) — naměřeno: '
    || :'v' || ' / ' || pg_temp.stav(:'f_s9'),
  :'v' = '1' and pg_temp.stav(:'f_s9') = 'Upomínka - zkontrolovat');
select pg_temp.zaloz(:'firma', 'K114-R1', 100000, 'CZK', null) as v \gset
select pg_temp.check('Bára: ruční založení funkcí uloží Ke schválení — i doklad bez IČO — naměřeno: ' || :'v',
  :'v' = 'Ke schválení'
  and (select dodavatel_ico is null and variabilni_symbol is null from public.faktury
        where tenant_id = :'firma' and cislo_faktury = 'K114-R1'));
select pg_temp.zaloz(:'firma', 'K114-R2', 100000, 'CZK', null, :'firma_b' || '/rucne/' || gen_random_uuid() || '.pdf') as v \gset
select pg_temp.zaloz(:'firma', 'K114-R3', 100000, 'CZK', null, :'firma' || '/rucne/../' || gen_random_uuid() || '.pdf') as v2 \gset
select pg_temp.zaloz(:'firma', 'K114-R4', 100000, 'CZK', null, :'firma' || '/rucne/' || gen_random_uuid() || '.pdf') as v3 \gset
select pg_temp.check('ruční založení: příloha cizí firmy i s .. ne, z vlastní složky ano — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v' like 'chyba 23514:%Příloha musí být%' and :'v2' like 'chyba 23514:%Příloha musí být%' and :'v3' = 'Ke schválení');

select set_config('test.user_id', :'luk', false);
select pg_temp.schval(:'firma', :'f_s1') || ' / ' || pg_temp.schval(:'firma', :'f_s2') || ' / '
    || pg_temp.schval(:'firma', :'f_s3') || ' / ' || pg_temp.schval(:'firma', :'f_s4') as v \gset
select pg_temp.check('Lukáš: 5 000 Kč schválí, 20 000 Kč, EUR a nepřečtenou částku ne — naměřeno: ' || :'v',
  :'v' like 'Ke kontrole úhrady / chyba 42501:%Nemáte oprávnění schválit% / chyba 42501:%Nemáte oprávnění schválit% / chyba 42501:%Nemáte oprávnění schválit%'
  and pg_temp.stav(:'f_s1') = 'Ke kontrole úhrady' and pg_temp.stav(:'f_s2') = 'Ke schválení'
  and pg_temp.stav(:'f_s3') = 'Ke schválení' and pg_temp.stav(:'f_s4') = 'Ke schválení');
select pg_temp.zaloz(:'firma', 'K114-L1', 500000) || ' / ' || pg_temp.zaloz(:'firma', 'K114-L2', 5000000)
    || ' / ' || pg_temp.zaloz(:'firma', 'K114-L3', 100, 'EUR') as v \gset
select pg_temp.check('Lukáš: ruční založení v limitu schválené, nad limitem a v EUR Ke schválení — naměřeno: ' || :'v',
  :'v' = 'Ke kontrole úhrady / Ke schválení / Ke schválení');
select pg_temp.schval(:'firma', :'f_s1') as v \gset
select pg_temp.check('už schválenou fakturu znovu neschválí — naměřeno: ' || :'v', :'v' like 'chyba 23514:%už je schválená%');
-- Seznam ručních stavů platí pro každého přihlášeného, i pro schvalovatele
-- (kontrola oprav 14. 12.): Lukáš by jinak „Neuhrazeno " obešel limit.
select pg_temp.check('Lukáš (schvalovatel s limitem): ani on přímým zápisem „Neuhrazeno " ani INSERT „Schváleno" ne — 42501, stav zůstane',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Neuhrazeno ' where id = %L$s$, :'f_s2'),
                         '42501', 'přihlášený nezapíše')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, stav)
                                        values (%L, 'Podvrh 114', 'K114-P8', 1000, 'Schváleno')$s$, :'firma'),
                             '42501', 'přihlášený nezapíše')
  and pg_temp.stav(:'f_s2') = 'Ke schválení');

select set_config('test.user_id', :'pavel', false);
select pg_temp.schval(:'firma', :'f_s5') as v \gset
select pg_temp.check('Pavel jen PA: fakturu bez pobočky neschválí — naměřeno: ' || :'v', :'v' like 'chyba 42501:%Nemáte oprávnění schválit%');

select set_config('test.user_id', :'cizi', false);
select pg_temp.schval(:'firma', :'f_s5') as v \gset
select pg_temp.check('majitel cizí firmy: fakturu firmy A neschválí — naměřeno: ' || :'v', :'v' like 'chyba 42501:%');

select set_config('test.user_id', :'maj', false);
select pg_temp.schval(:'firma', :'f_s2') || ' / ' || pg_temp.schval(:'firma', :'f_s3') as v \gset
select pg_temp.check('majitelka: 20 000 Kč i EUR schválí — naměřeno: ' || :'v', :'v' = 'Ke kontrole úhrady / Ke kontrole úhrady');
select pg_temp.schval(:'firma', :'f_d1') || ' / ' || pg_temp.schval(:'firma', :'f_d2') || ' / ' || pg_temp.schval(:'firma', :'f_d3')
    || ' / ' || pg_temp.schval(:'firma', :'f_d4') as v \gset
select pg_temp.check('majitelka: možnou duplicitu (stará předpona i příznak) ani archivovanou neschválí, stav zůstane — naměřeno: ' || :'v',
  :'v' like 'chyba 23514:%možná duplicita% / chyba 23514:%možná duplicita% / chyba 23514:%v archivu% / chyba 23514:%možná duplicita%'
  and pg_temp.stav(:'f_d4') = 'Duplicitni - zkontrolovat (Ke schválení)'
  and pg_temp.stav(:'f_d1') = 'Duplicitní - zkontrolovat (Ke schválení)'
  and pg_temp.stav(:'f_d2') = 'Ke schválení' and pg_temp.stav(:'f_d3') = 'Ke schválení');

select set_config('test.user_id', :'nina', false);
select pg_temp.schval(:'firma', :'f_s6') || ' / ' || pg_temp.schval(:'firma', :'f_s8') as v \gset
select pg_temp.check('Nina bez limitu: schválí i Nutnou ruční kontrolu a Odmítnutou — naměřeno: ' || :'v',
  :'v' = 'Ke kontrole úhrady / Ke kontrole úhrady');
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 4. Párování, návrhy, ruční úhrada ==================================='

select pg_temp.faktura(:'firma', 'K114-P10', '11410', 300000) as f_p1 \gset
select pg_temp.pohyb(:'firma', :'u_firma', 300000, '11410') as t_p1 \gset
select pg_temp.faktura(:'firma', 'K114-P11', '11411', 2000000) as f_p2 \gset
select pg_temp.pohyb(:'firma', :'u_firma', 2000000, '11411') as t_p2 \gset
select pg_temp.faktura(:'firma', 'K114-P12', '11412', 10000, 'EUR') as f_p3 \gset
select pg_temp.pohyb(:'firma', :'u_firma', 10000, '11412', 'EUR') as t_p3 \gset
select pg_temp.faktura(:'firma', 'K114-P13', '11413', 100000000) as f_p4 \gset
select pg_temp.pohyb(:'firma', :'u_pa', 100000000, '11413') as t_p4 \gset
select pg_temp.faktura(:'firma', 'K114-P14', '11414', 1000) as f_p5 \gset
select pg_temp.pohyb(:'firma', :'u_pb', 1000, '11414') as t_p5 \gset
select pg_temp.faktura(:'firma', 'K114-P15', '11415', 1000) as f_p6 \gset
select pg_temp.pohyb(:'firma', :'u_firma', 1000, '11415') as t_p6 \gset
select pg_temp.faktura(:'firma', 'K114-P16', '11416', 400000) as f_p7 \gset
select pg_temp.pohyb(:'firma', :'u_pb', 400000, '11416') as t_p7 \gset
select pg_temp.faktura(:'firma', 'K114-P17', '11417', 250000) as f_p8 \gset
select pg_temp.pohyb(:'firma', :'u_firma', 250000, '11417') as t_p8 \gset

set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.sparuj(:'firma', :'t_p1', :'f_p1', 300000) as v \gset
select pg_temp.check('Bára bez práva: ručně nespáruje — naměřeno: ' || :'v' || ' / ' || pg_temp.stav(:'f_p1'),
  :'v' like 'chyba 42501: Nemáte oprávnění párovat%' and pg_temp.stav(:'f_p1') = 'Ke kontrole úhrady');
select pg_temp.hodnota(format($s$select public.rucne_uhradit_fakturu(%L, %L, 300000, 'Zaplaceno hotově')$s$, :'firma', :'f_p1')) as v \gset
select pg_temp.check('Bára bez práva: ruční zaplaceno s důvodem nezapíše — naměřeno: ' || :'v',
  :'v' like 'chyba 42501:%spravuje přijaté faktury%' and pg_temp.stav(:'f_p1') = 'Ke kontrole úhrady');
select pg_temp.check('Bára: párování přímo přes REST nezapíše — grant, 42501',
  pg_temp.spadne_hlaskou(format($s$insert into public.platby_faktury (tenant_id, transakce_id, faktura, castka_haleru, stav)
                                    values (%L, %L, %L, 300000, 'potvrzeno')$s$, :'firma', :'t_p1', :'f_p1'),
                         '42501', '')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury_rucni_uhrady (tenant_id, faktura, castka_haleru, duvod)
                                    values (%L, %L, 300000, 'Podvrh úhrady')$s$, :'firma', :'f_p1'),
                         '42501', ''));

select set_config('test.user_id', :'luk', false);
select pg_temp.sparuj(:'firma', :'t_p1', :'f_p1', 300000) || ' / ' || pg_temp.sparuj(:'firma', :'t_p2', :'f_p2', 2000000)
    || ' / ' || pg_temp.sparuj(:'firma', :'t_p3', :'f_p3', 10000) as v \gset
select pg_temp.check('Lukáš: 3 000 Kč z firemního účtu spáruje, 20 000 Kč a EUR ne — naměřeno: ' || :'v',
  :'v' like 'Uhrazeno / chyba 42501: Nemáte oprávnění párovat% / chyba 42501: Nemáte oprávnění párovat%'
  and pg_temp.stav(:'f_p2') = 'Ke kontrole úhrady' and pg_temp.stav(:'f_p3') = 'Ke kontrole úhrady');
select pg_temp.hodnota(format($s$select public.rucne_uhradit_fakturu(%L, %L, 100, 'Zaplaceno hotově')$s$, :'firma', :'f_p2')) as v \gset
select pg_temp.check('Lukáš s limitem: ruční zaplaceno nezapíše ani malou částku — otázka 162 — naměřeno: ' || :'v',
  :'v' like 'chyba 42501:%');
select pg_temp.hodnota(format($s$select public.vratit_fakturu_mezi_neuhrazene(%L, %L, 'zkouška')$s$, :'firma', :'f_p1')) as v \gset
select pg_temp.check('Lukáš s limitem: Vrátit mezi neuhrazené ne — naměřeno: ' || :'v',
  :'v' like 'chyba 42501:%' and pg_temp.stav(:'f_p1') = 'Uhrazeno');

select set_config('test.user_id', :'pavel', false);
select pg_temp.sparuj(:'firma', :'t_p4', :'f_p4', 100000000) || ' / ' || pg_temp.sparuj(:'firma', :'t_p5', :'f_p5', 1000)
    || ' / ' || pg_temp.sparuj(:'firma', :'t_p6', :'f_p6', 1000) as v \gset
select pg_temp.check('Pavel jen PA: platbu z účtu PA spáruje i 1 000 000 Kč, z PB ne, z firemního účtu bez pobočky ne — naměřeno: ' || :'v',
  :'v' like 'Uhrazeno / chyba 42501: Nemáte oprávnění párovat% / chyba 42501: Nemáte oprávnění párovat%');

select set_config('test.user_id', :'vit', false);
select pg_temp.sparuj(:'firma', :'t_p7', :'f_p7', 400000) as v \gset
select pg_temp.check('Vít: výjimka přebíjí pobočky zařazení — 4 000 Kč z PB spáruje — naměřeno: ' || :'v', :'v' = 'Uhrazeno');

-- Rušení: kdo by párování smel potvrdit (otázka 163).
select id as alok_p1 from public.platby_faktury where faktura = :'f_p1' and stav = 'potvrzeno' \gset
select set_config('test.user_id', :'bara', false);
select pg_temp.hodnota(format($s$select public.zrusit_parovani_faktury(%L, %L, 'zkouška')$s$, :'firma', :'alok_p1')) as v \gset
select pg_temp.check('Bára: párování nezruší — naměřeno: ' || :'v',
  :'v' like 'chyba 42501: Rušit párování s fakturami%' and pg_temp.stav(:'f_p1') = 'Uhrazeno');
select set_config('test.user_id', :'luk', false);
select pg_temp.hodnota(format($s$select public.zrusit_parovani_faktury(%L, %L, 'zkouška')$s$, :'firma', :'alok_p1')) as v \gset
select pg_temp.check('Lukáš: své párování v limitu zruší — naměřeno: ' || :'v', :'v' = 'Ke kontrole úhrady');
reset role;
select set_config('test.user_id', '', false);

-- Návrhy (zapisuje služba).
select pg_temp.hodnota(format($s$select public.zapsat_navrhy_parovani(%L, %L::jsonb)$s$, :'firma',
  jsonb_build_array(
    jsonb_build_object('transakce', :'t_p2', 'faktura', :'f_p2', 'castka_haleru', 2000000, 'duvod', 'vs+castka', 'jistota', 0.8),
    jsonb_build_object('transakce', :'t_p8', 'faktura', :'f_p8', 'castka_haleru', 250000, 'duvod', 'vs+castka', 'jistota', 0.8)))) as v \gset
select id as n_velky from public.platby_faktury where faktura = :'f_p2' and stav = 'navrzeno' \gset
select id as n_maly from public.platby_faktury where faktura = :'f_p8' and transakce_id = :'t_p8' and stav = 'navrzeno' \gset
select pg_temp.check('návrhy: příprava — dva otevřené návrhy — naměřeno: ' || :'v', :'v' = '2');

set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.hodnota(format('select stav_faktury from public.potvrdit_navrh_parovani(%L, %L)', :'firma', :'n_maly')) as v \gset
select pg_temp.check('Bára: návrh nepotvrdí — naměřeno: ' || :'v', :'v' like 'chyba 42501:%potvrzovat párování plateb s fakturami%');
select pg_temp.hodnota(format('select public.odmitnout_navrh_parovani(%L, %L)', :'firma', :'n_maly')) as v \gset
select pg_temp.check('Bára: návrh neodmítne — naměřeno: ' || :'v', :'v' like 'chyba 42501:%odmítat návrhy%');
select set_config('test.user_id', :'luk', false);
select pg_temp.hodnota(format('select stav_faktury from public.potvrdit_navrh_parovani(%L, %L)', :'firma', :'n_velky')) as v \gset
select pg_temp.check('Lukáš: návrh nad limit nepotvrdí — naměřeno: ' || :'v' || ' / ' || pg_temp.stav(:'f_p2'),
  :'v' like 'chyba 42501:%potvrzovat párování plateb s fakturami%' and pg_temp.stav(:'f_p2') = 'Ke kontrole úhrady');
select pg_temp.hodnota(format('select public.odmitnout_navrh_parovani(%L, %L)', :'firma', :'n_velky')) as v \gset
select pg_temp.check('Lukáš: návrh nad limit ani neodmítne — naměřeno: ' || :'v', :'v' like 'chyba 42501:%odmítat návrhy%');
select pg_temp.hodnota(format('select stav_faktury from public.potvrdit_navrh_parovani(%L, %L)', :'firma', :'n_maly')) as v \gset
select pg_temp.check('Lukáš: návrh v limitu potvrdí — naměřeno: ' || :'v', :'v' = 'Uhrazeno');
select set_config('test.user_id', :'maj', false);
select pg_temp.hodnota(format('select stav_faktury from public.potvrdit_navrh_parovani(%L, %L)', :'firma', :'n_velky')) as v \gset
select pg_temp.check('majitelka: návrh 20 000 Kč potvrdí — naměřeno: ' || :'v', :'v' = 'Uhrazeno');

select set_config('test.user_id', :'nina', false);
select pg_temp.hodnota(format($s$select public.rucne_uhradit_fakturu(%L, %L, 10000, 'Zaplaceno z jiného účtu v EUR')$s$, :'firma', :'f_p3')) as v \gset
select pg_temp.check('Nina bez limitu: ruční zaplaceno s důvodem zapíše — naměřeno: ' || :'v', :'v' = 'Uhrazeno');
reset role;
select id as uhr_p3 from public.faktury_rucni_uhrady where faktura = :'f_p3' and zruseno_kdy is null \gset
set role authenticated;
select set_config('test.user_id', :'luk', false);
select pg_temp.hodnota(format($s$select public.zrusit_rucni_uhradu(%L, %L, 'Zkouška zrušení 114')$s$, :'firma', :'uhr_p3')) as v \gset
select pg_temp.check('Lukáš s limitem: cizí ruční úhradu nezruší — naměřeno: ' || :'v' || ' / ' || pg_temp.stav(:'f_p3'),
  :'v' like 'chyba 42501:%' and pg_temp.stav(:'f_p3') = 'Uhrazeno');
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 5. Dávka výpisu: bez práva jen návrhy ================================'

select pg_temp.faktura(:'firma', 'K114-D1', '11421', 210000, 'CZK', 'Ke kontrole úhrady', '19-2000145399/0800') as f_d1 \gset
select pg_temp.faktura(:'firma', 'K114-D2', '11422', 220000, 'CZK', 'Ke kontrole úhrady', '19-2000145399/0800') as f_d2 \gset
select pg_temp.faktura(:'firma', 'K114-D3', '11423', 230000, 'CZK', 'Ke kontrole úhrady', '19-2000145399/0800') as f_d3 \gset
select pg_temp.faktura(:'firma', 'K114-D4', '11424', 2400000, 'CZK', 'Ke kontrole úhrady', '19-2000145399/0800') as f_d4 \gset
select pg_temp.faktura(:'firma', 'K114-D5', '11425', 250000, 'CZK', 'Ke kontrole úhrady', '19-2000145399/0800') as f_d5 \gset
select pg_temp.faktura(:'firma', 'K114-D6', '11426', 260000, 'CZK', 'Ke kontrole úhrady', '19-2000145399/0800') as f_d6 \gset

set role authenticated;
select set_config('test.user_id', :'bara', false);
select coalesce(pg_temp.nahrat(:'firma', :'u_firma', 'k114-d1', jsonb_build_array(pg_temp.radek(210000, '11421')))::text, 'žádná') as davka_d1 \gset
select pg_temp.hodnota(format('select public.sparovat_jiste_z_davky(%L, %L)', :'firma', :'davka_d1')) as v \gset
-- Posouzení je vnitřní funkce (přihlášený ji nespustí); auth.uid() zůstává Bára.
reset role;
select coalesce(app.posoudit_jistou_shodu(:'firma', (select id from public.transakce where import_davka_id::text = :'davka_d1'),
                                          :'f_d1', :'davka_d1'::uuid), 'jistá') as kod \gset
select set_config('test.user_id', '', false);
select pg_temp.check('Bára bez práva: z vlastní dávky jistě nespáruje nic, posouzení řekne zdroj — naměřeno: '
    || :'v' || ' / ' || :'kod' || ' / ' || pg_temp.stav(:'f_d1'),
  :'davka_d1' <> 'žádná' and :'v' = '0' and :'kod' = 'zdroj' and pg_temp.stav(:'f_d1') = 'Ke kontrole úhrady');

-- Dávka se posuzuje PO PLATBÁCH (otázka 164): Lukáš (limit 10 000 Kč)
-- nahraje 2 200 Kč a 24 000 Kč — v limitu se spáruje jistě, nad limit ne
-- (zůstane pro návrh).
set role authenticated;
select set_config('test.user_id', :'luk', false);
select coalesce(pg_temp.nahrat(:'firma', :'u_firma', 'k114-d2',
  jsonb_build_array(pg_temp.radek(220000, '11422'), pg_temp.radek(2400000, '11424')))::text, 'žádná') as davka_d2 \gset
select pg_temp.hodnota(format('select public.sparovat_jiste_z_davky(%L, %L)', :'firma', :'davka_d2')) as v \gset
reset role;
select coalesce(app.posoudit_jistou_shodu(:'firma', (select id from public.transakce
                                                      where import_davka_id::text = :'davka_d2' and castka_haleru = 2400000),
                                          :'f_d4', :'davka_d2'::uuid), 'jistá') as kod \gset
set role authenticated;
select set_config('test.user_id', :'nina', false);
select coalesce(pg_temp.nahrat(:'firma', :'u_firma', 'k114-d3', jsonb_build_array(pg_temp.radek(230000, '11423')))::text, 'žádná') as davka_d3 \gset
select pg_temp.hodnota(format('select public.sparovat_jiste_z_davky(%L, %L)', :'firma', :'davka_d3')) as v2 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('dávka: Lukáš s limitem spáruje jistě jen platbu v limitu, nad limit ne — otázka 164 — naměřeno: '
    || :'v' || ' / ' || :'kod' || ' / ' || pg_temp.stav(:'f_d2') || ' / ' || pg_temp.stav(:'f_d4'),
  :'davka_d2' <> 'žádná' and :'v' = '1' and :'kod' = 'zdroj'
  and pg_temp.stav(:'f_d2') = 'Uhrazeno' and pg_temp.stav(:'f_d4') = 'Ke kontrole úhrady');
select pg_temp.check('dávka: Nina bez limitu spáruje jistě — naměřeno: ' || :'v2' || ' / ' || pg_temp.stav(:'f_d3'),
  :'v2' = '1' and pg_temp.stav(:'f_d3') = 'Uhrazeno');

-- Pavel (zařazení jen PA): dávka z firemního účtu bez pobočky jistě nic,
-- dávka z účtu PA ano.
set role authenticated;
select set_config('test.user_id', :'pavel', false);
select coalesce(pg_temp.nahrat(:'firma', :'u_firma', 'k114-d5', jsonb_build_array(pg_temp.radek(250000, '11425')))::text, 'žádná') as davka_d5 \gset
select pg_temp.hodnota(format('select public.sparovat_jiste_z_davky(%L, %L)', :'firma', :'davka_d5')) as v \gset
select coalesce(pg_temp.nahrat(:'firma', :'u_pa', 'k114-d6', jsonb_build_array(pg_temp.radek(260000, '11426')))::text, 'žádná') as davka_d6 \gset
select pg_temp.hodnota(format('select public.sparovat_jiste_z_davky(%L, %L)', :'firma', :'davka_d6')) as v2 \gset
reset role;
select coalesce(app.posoudit_jistou_shodu(:'firma', (select id from public.transakce where import_davka_id::text = :'davka_d5'),
                                          :'f_d5', :'davka_d5'::uuid), 'jistá') as kod \gset
select set_config('test.user_id', '', false);
select pg_temp.check('dávka: Pavel jen PA — z firemního účtu bez pobočky jistě nic, z účtu PA ano — naměřeno: '
    || :'v' || ' / ' || :'kod' || ' / ' || :'v2' || ' / ' || pg_temp.stav(:'f_d5') || ' / ' || pg_temp.stav(:'f_d6'),
  :'davka_d5' <> 'žádná' and :'davka_d6' <> 'žádná' and :'v' = '0' and :'kod' = 'zdroj' and :'v2' = '1'
  and pg_temp.stav(:'f_d5') = 'Ke kontrole úhrady' and pg_temp.stav(:'f_d6') = 'Uhrazeno');


\echo ''
\echo '== 6. Kdo smí právo přidělit a měnit limity ============================'

set role authenticated;
select set_config('test.user_id', :'luk', false);
select pg_temp.check('Lukáš s limitem: finance.approve jinému zařazení nepřidá — RLS',
  pg_temp.spadne_hlaskou(format($s$insert into public.position_permissions (tenant_id, position_id, permission_key)
                                    values (%L, %L, 'finance.approve')$s$, :'firma', :'z_nova'), '42501', ''));
select pg_temp.check('Lukáš s limitem: výjimku finance.approve nedá sobě ani Báře — RLS',
  pg_temp.spadne_hlaskou(format($s$insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted)
                                    values (%L, %L, 'finance.approve', true)$s$, :'firma', :'e_luk'), '42501', '')
  and pg_temp.spadne_hlaskou(format($s$insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted)
                                    values (%L, %L, 'finance.approve', true)$s$, :'firma', :'e_bara'), '42501', ''));
select pg_temp.check('Lukáš s limitem: jiné právo, které sám má, zařazení přidá dál',
  pg_temp.projde(format($s$insert into public.position_permissions (tenant_id, position_id, permission_key)
                           values (%L, %L, 'finance.read')$s$, :'firma', :'z_nova')));
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, %L, null, null, false, null)', :'firma', :'e_luk')) as v \gset
select pg_temp.hodnota(format('select public.zrusit_schvalovaci_limit(%L, %L, null)', :'firma', :'e_luk')) as v2 \gset
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, %L, null, 99999999, false, null)', :'firma', :'e_vit')) as v3 \gset
select pg_temp.check('Lukáš s limitem: funkcí si limit nezvedne ani nezruší, Vítovi taky ne — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v' like 'chyba 42501: Limity schvalování nastavuje jen%' and :'v2' like 'chyba 42501: Limity schvalování nastavuje jen%'
  and :'v3' like 'chyba 42501: Limity schvalování nastavuje jen%');
select pg_temp.check('Lukáš: limit přímo přes REST nezmění ani nesmaže — grant, 42501',
  pg_temp.spadne_hlaskou(format('update public.schvalovaci_limity set limit_haleru = null where employee_id = %L', :'e_luk'), '42501', '')
  and pg_temp.spadne_hlaskou(format('delete from public.schvalovaci_limity where employee_id = %L', :'e_luk'), '42501', '')
  and pg_temp.spadne_hlaskou(format($s$insert into public.schvalovaci_limity (tenant_id, employee_id, limit_haleru)
                                    values (%L, %L, null)$s$, :'firma', :'e_bara'), '42501', ''));

-- Druhá linie. Supabase dává každé nové tabulce výchozí granty (alter
-- default privileges … to anon, authenticated) a migrace je odebírá;
-- místní ani CI databáze je nemá, takže kontrola výš projde i bez revoke.
-- Tady je dočasně vrátíme a ptáme se RLS: bez politiky zápisu přihlášený
-- nezmění ani řádek limitu, pobočky limitu ani záznamu.
reset role;
select set_config('test.user_id', '', false);
grant insert, update, delete on public.schvalovaci_limity, public.schvalovaci_limity_pobocky, public.schvalovaci_zaznamy to authenticated;
set role authenticated;
select set_config('test.user_id', :'luk', false);
select pg_temp.zmeneno(format('update public.schvalovaci_limity set limit_haleru = null where tenant_id = %L', :'firma'))
    || '/' || pg_temp.zmeneno(format('delete from public.schvalovaci_limity_pobocky where tenant_id = %L', :'firma'))
    || '/' || pg_temp.zmeneno(format('delete from public.schvalovaci_zaznamy where tenant_id = %L', :'firma'))
    || '/' || case when pg_temp.spadne_hlaskou(format($s$insert into public.schvalovaci_limity (tenant_id, employee_id, limit_haleru)
                                                       values (%L, %L, null)$s$, :'firma', :'e_bara'), '42501', '')
                   then 'odmítnuto' else 'prošlo' end as v \gset
reset role;
select set_config('test.user_id', '', false);
revoke insert, update, delete on public.schvalovaci_limity, public.schvalovaci_limity_pobocky, public.schvalovaci_zaznamy from authenticated;
select pg_temp.check('druhá linie: i s výchozími granty Supabase přihlášený limity ani záznamy nezmění — RLS bez politiky zápisu — naměřeno: ' || :'v',
  :'v' = '0/0/0/odmítnuto'
  and not exists (select 1 from public.schvalovaci_limity where tenant_id = :'firma' and employee_id = :'e_luk' and limit_haleru is null));
set role authenticated;
select set_config('test.user_id', :'luk', false);
select (case when app.smi_pridelit(:'firma', :'z_schv', 'tenant') then 't' else 'f' end)
    || (case when app.smi_pridelit(:'firma', :'z_bez', 'tenant') then 't' else 'f' end)
    || (case when app.smi_pridelit_zamestnance(:'firma', :'e_pavel', 'tenant') then 't' else 'f' end) as v \gset
select pg_temp.check('Lukáš s limitem: zařazení se schvalováním nepřidělí, bez něj ano, rozsah schvalovateli nemění — naměřeno: ' || :'v',
  :'v' = 'ftf');

select set_config('test.user_id', :'nina', false);
select (case when app.smi_pridelit(:'firma', :'z_schv', 'tenant') then 't' else 'f' end)
    || (case when app.smi_pridelit_zamestnance(:'firma', :'e_pavel', 'tenant') then 't' else 'f' end) as v \gset
select pg_temp.check('Nina bez limitu: zařazení se schvalováním přidělí a rozsah změní — naměřeno: ' || :'v', :'v' = 'tt');
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, %L, null, null, false, null)', :'firma', :'e_nina')) as v \gset
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, null, %L, 100, false, null)', :'firma', :'z_schv')) as v2 \gset
select pg_temp.check('Nina: vlastní limit ani limit vlastního zařazení nezmění — naměřeno: ' || :'v' || ' / ' || :'v2',
  :'v' like 'chyba 42501: Vlastní limit%' and :'v2' like 'chyba 42501: Limit vlastního zařazení%');
select pg_temp.check('Nina bez limitu: finance.approve novému zařazení přidá',
  pg_temp.projde(format($s$insert into public.position_permissions (tenant_id, position_id, permission_key)
                           values (%L, %L, 'finance.approve')$s$, :'firma', :'z_nova')));

select set_config('test.user_id', :'maj', false);
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, %L, null, 1000000, true, array[%L]::uuid[])',
  :'firma', :'e_bara', :'pg')) as v \gset
select pg_temp.check('majitelka: pobočku cizí firmy do omezení nedá — 23514 — naměřeno: ' || :'v',
  :'v' like 'chyba 23514: Pobočka nepatří této firmě%'
  and not exists (select 1 from public.schvalovaci_limity where employee_id = :'e_bara'));
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, %L, null, 3000000, false, null)', :'firma', :'e_luk')) as v \gset
select pg_temp.smi(:'firma', 2500000, 'CZK', null) as v2 \gset
select set_config('test.user_id', :'luk', false);
select pg_temp.smi(:'firma', 2500000, 'CZK', null) || pg_temp.smi(:'firma', 3000001, 'CZK', null) as v3 \gset
select set_config('test.user_id', :'cizi', false);
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, %L, null, null, false, null)', :'firma', :'e_luk')) as v4 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('majitelka: Lukášovi limit zvedne na 30 000 Kč a platí hned; cizí majitel ne — naměřeno: '
    || :'v' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v' <> '(NULL)' and :'v' not like 'chyba%' and :'v3' = 'tf' and :'v4' like 'chyba 42501:%'
  and (select limit_haleru from public.schvalovaci_limity where employee_id = :'e_luk') = 3000000);
-- Druhá linie: pobočka cizí firmy neprojde ani zápisem mimo funkci (složený klíč).
select pg_temp.check('složený klíč: pobočka cizí firmy k limitu firmy A neprojde ani superuživateli — 23503',
  pg_temp.spadne_hlaskou(format('insert into public.schvalovaci_limity_pobocky (tenant_id, limit_id, branch_id) values (%L, %L, %L)',
    :'firma', (select id from public.schvalovaci_limity where position_id = :'z_pob'), :'pg'), '23503', ''));
select pg_temp.check('složený klíč: limit nejde přivěsit člověku cizí firmy — 23503',
  pg_temp.spadne_hlaskou(format('insert into public.schvalovaci_limity (tenant_id, employee_id, limit_haleru) values (%L, %L, 1)',
    :'firma', :'e_cizi'), '23503', ''));


\echo ''
\echo '== 7. Záznam schválení: kdo, kolik, co, podle čeho ======================='

select pg_temp.check('záznam: Lukáš schválil fakturu 5 000 Kč podle limitu 10 000 Kč — naměřeno: '
    || coalesce((select string_agg(concat_ws('|', akce, kdo, castka_haleru, mena, podle, limit_haleru), ',')
                   from public.schvalovaci_zaznamy where faktura_id = :'f_s1'), 'nic'),
  exists (select 1 from public.schvalovaci_zaznamy
           where tenant_id = :'firma' and faktura_id = :'f_s1' and akce = 'faktura_schvalena' and kdo = :'luk'
             and castka_haleru = 500000 and mena = 'CZK' and podle = 'limit' and limit_haleru = 1000000
             and kdy > now() - interval '1 hour'));
select pg_temp.check('záznam: majitelka schválila 20 000 Kč jako majitelka',
  exists (select 1 from public.schvalovaci_zaznamy
           where faktura_id = :'f_s2' and akce = 'faktura_schvalena' and kdo = :'maj' and podle = 'majitel'
             and castka_haleru = 2000000 and limit_haleru is null));
select pg_temp.check('záznam: ruční založení Lukášem v limitu — faktura_zalozena podle limitu',
  exists (select 1 from public.schvalovaci_zaznamy z join public.faktury f on f.id = z.faktura_id
           where f.tenant_id = :'firma' and f.cislo_faktury = 'K114-L1' and z.akce = 'faktura_zalozena'
             and z.kdo = :'luk' and z.podle = 'limit' and z.castka_haleru = 500000));
select pg_temp.check('záznam: založení Ke schválení se nezapíše jako schválení',
  not exists (select 1 from public.schvalovaci_zaznamy z join public.faktury f on f.id = z.faktura_id
               where f.tenant_id = :'firma' and f.cislo_faktury in ('K114-L2', 'K114-L3', 'K114-R1')));
select pg_temp.check('záznam: Pavel spároval platbu z PA podle práva bez limitu s omezením na pobočky',
  exists (select 1 from public.schvalovaci_zaznamy
           where faktura_id = :'f_p4' and akce = 'parovani_potvrzeno' and kdo = :'pavel' and podle = 'bez_limitu'
             and jen_pobocky and branch_id = :'pa' and castka_haleru = 100000000 and mena = 'CZK'));
select pg_temp.check('záznam: Lukášovo párování i jeho zrušení, s částkou a limitem — naměřeno: '
    || coalesce((select string_agg(akce || '|' || podle || '|' || castka_haleru, ',' order by kdy, akce)
                   from public.schvalovaci_zaznamy where faktura_id = :'f_p1'), 'nic'),
  exists (select 1 from public.schvalovaci_zaznamy
           where faktura_id = :'f_p1' and kdo = :'luk' and podle = 'limit' and limit_haleru = 1000000
             and castka_haleru = 300000 and akce = 'parovani_potvrzeno')
  and exists (select 1 from public.schvalovaci_zaznamy
               where faktura_id = :'f_p1' and kdo = :'luk' and podle = 'limit'
                 and castka_haleru = 300000 and akce = 'parovani_zruseno'));
select pg_temp.check('záznam: Lukáš potvrdil návrh 2 500 Kč podle limitu',
  exists (select 1 from public.schvalovaci_zaznamy
           where faktura_id = :'f_p8' and kdo = :'luk' and podle = 'limit' and castka_haleru = 250000
             and akce = 'parovani_potvrzeno' and mena = 'CZK' and branch_id is null));
select pg_temp.check('záznam: Ninina ruční úhrada a jistá shoda z její dávky',
  exists (select 1 from public.schvalovaci_zaznamy where faktura_id = :'f_p3' and akce = 'rucni_uhrada' and kdo = :'nina'
             and podle = 'bez_limitu' and mena = 'EUR' and castka_haleru = 10000)
  and exists (select 1 from public.schvalovaci_zaznamy where faktura_id = :'f_d3' and akce = 'parovani_potvrzeno'
                 and kdo = :'nina' and castka_haleru = 230000));
select pg_temp.check('záznam: jistá shoda z Lukášovy dávky v limitu, podle limitu',
  exists (select 1 from public.schvalovaci_zaznamy where faktura_id = :'f_d2' and akce = 'parovani_potvrzeno'
             and kdo = :'luk' and podle = 'limit' and limit_haleru = 1000000 and castka_haleru = 220000));
select pg_temp.check('záznam: odmítnuté pokusy Báry a Lukáše nad limit se nezapsaly',
  not exists (select 1 from public.schvalovaci_zaznamy where kdo = :'bara')
  and not exists (select 1 from public.schvalovaci_zaznamy where kdo = :'luk' and faktura_id in (:'f_s2', :'f_s3', :'f_s4', :'f_p2', :'f_p3', :'f_d4'))
  and not exists (select 1 from public.schvalovaci_zaznamy where faktura_id = :'f_d5'));

set role authenticated;
select set_config('test.user_id', :'maj', false);
select count(*) as v from public.schvalovaci_zaznamy where tenant_id = :'firma' \gset
select set_config('test.user_id', :'nina', false);
select count(*) as v2 from public.schvalovaci_zaznamy where tenant_id = :'firma' \gset
select set_config('test.user_id', :'cizi', false);
select count(*) as v3 from public.schvalovaci_zaznamy where tenant_id = :'firma' \gset
select set_config('test.user_id', :'ota', false);
select count(*) as v4 from public.schvalovaci_zaznamy where tenant_id = :'firma' \gset
select pg_temp.check('záznam čte jen majitel: Marie i Ota ano, Nina a cizí majitel nic — ověří CI — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v'::int > 5 and :'v2' = '0' and :'v3' = '0' and :'v4' = :'v');
select set_config('test.user_id', :'maj', false);
select pg_temp.check('záznam: ani majitelka ho přímo nezapíše — grant, 42501',
  pg_temp.spadne_hlaskou(format($s$insert into public.schvalovaci_zaznamy (tenant_id, kdo, akce, podle) values (%L, %L, 'faktura_schvalena', 'majitel')$s$,
    :'firma', :'maj'), '42501', ''));
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 8. Zkouška 6: RLS limitů — jiná firma ani pobočka nevidí =============='

set role authenticated;
select set_config('test.user_id', :'maj', false);
select count(*) as v from public.schvalovaci_limity where tenant_id = :'firma' \gset
select count(*) as vp from public.schvalovaci_limity_pobocky where tenant_id = :'firma' \gset
select set_config('test.user_id', :'cizi', false);
select count(*) as v2 from public.schvalovaci_limity where tenant_id = :'firma' \gset
select count(*) as v2p from public.schvalovaci_limity_pobocky where tenant_id = :'firma' \gset
select set_config('test.user_id', :'ota', false);
select count(*) as v3 from public.schvalovaci_limity where tenant_id = :'firma' \gset
select set_config('test.user_id', :'pavel', false);
select count(*) as v4 from public.schvalovaci_limity where tenant_id = :'firma' \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('RLS limitů: majitelka vidí 3 a pobočku PA, cizí majitel nic, majitel jen pobočky nic, Pavel bez správy nic — ověří CI — naměřeno: '
    || :'v' || '/' || :'vp' || ' / ' || :'v2' || '/' || :'v2p' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v' = '3' and :'vp' = '1' and :'v2' = '0' and :'v2p' = '0' and :'v3' = '0' and :'v4' = '0');


\echo ''
\echo '== 9. Objednávky: schválení jen funkcí s právem ========================='

insert into public.kontakty (tenant_id, nazev, je_dodavatel) values (:'firma', 'Dodavatel 114', true) returning id as kontakt \gset

set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára: objednávku nezaloží rovnou jako schválenou ani s cizím schvalovatelem',
  pg_temp.spadne_hlaskou(format($s$insert into public.objednavky_dodavatelum (tenant_id, kontakt_id, cislo, stav)
                                    values (%L, %L, 'K114-OBJ-X', 'schvaleno')$s$, :'firma', :'kontakt'), '42501', 'nejde založit jako schválenou')
  and pg_temp.spadne_hlaskou(format($s$insert into public.objednavky_dodavatelum (tenant_id, kontakt_id, cislo, schvalil)
                                    values (%L, %L, 'K114-OBJ-Y', %L)$s$, :'firma', :'kontakt', :'maj'), '42501', 'nejde založit jako schválenou'));
select pg_temp.projde(format($s$insert into public.objednavky_dodavatelum (tenant_id, kontakt_id, cislo) values (%L, %L, 'K114-OBJ-1')$s$,
  :'firma', :'kontakt'))
  and pg_temp.projde(format($s$insert into public.objednavky_dodavatelum (tenant_id, kontakt_id, cislo) values (%L, %L, 'K114-OBJ-2')$s$,
  :'firma', :'kontakt')) as v \gset
reset role;
select id as obj1 from public.objednavky_dodavatelum where tenant_id = :'firma' and cislo = 'K114-OBJ-1' \gset
select id as obj2 from public.objednavky_dodavatelum where tenant_id = :'firma' and cislo = 'K114-OBJ-2' \gset
insert into public.objednavky_polozky (tenant_id, objednavka_id, nazev, mnozstvi_objednano, cena_za_jednotku_haleru) values
  (:'firma', :'obj1', 'Mouka', 10, 30000),
  (:'firma', :'obj2', 'Víno', 100, 50000);
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára: koncept objednávky založí, přímým zápisem ho neschválí ani nepodstrčí schvalovatele',
  :'v'::boolean
  and pg_temp.spadne_hlaskou(format($s$update public.objednavky_dodavatelum set stav = 'schvaleno' where id = %L$s$, :'obj1'), '42501', 'přímým zápisem ne')
  and pg_temp.spadne_hlaskou(format($s$update public.objednavky_dodavatelum set schvalil = %L, schvaleno_kdy = now() where id = %L$s$, :'maj', :'obj1'), '42501', 'přímým zápisem ne'));
select pg_temp.hodnota(format('select public.schvalit_objednavku(%L, %L)', :'firma', :'obj1')) as v \gset
select pg_temp.check('Bára bez práva: funkcí objednávku neschválí — naměřeno: ' || :'v', :'v' like 'chyba 42501: Nemáte oprávnění schválit tuto objednávku%');
select set_config('test.user_id', :'luk', false);
select pg_temp.hodnota(format('select public.schvalit_objednavku(%L, %L)', :'firma', :'obj2')) as v \gset
select pg_temp.hodnota(format('select public.schvalit_objednavku(%L, %L)', :'firma', :'obj1')) as v2 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Lukáš: objednávku za 3 000 Kč schválí, za 50 000 Kč nad limit ne — naměřeno: ' || :'v' || ' / ' || :'v2',
  :'v' like 'chyba 42501: Nemáte oprávnění schválit tuto objednávku%' and :'v2' not like 'chyba%'
  and (select stav || '|' || schvalil from public.objednavky_dodavatelum where id = :'obj1') = 'schvaleno|' || :'luk'
  and (select stav from public.objednavky_dodavatelum where id = :'obj2') = 'koncept'
  and exists (select 1 from public.schvalovaci_zaznamy where predmet_id = :'obj1' and akce = 'objednavka_schvalena'
                and kdo = :'luk' and castka_haleru = 300000 and podle = 'limit'));

-- Schválení nejde přeskočit (koncept rovnou odeslaný) a schválená částka
-- platí: položky se po schválení nemění (spoušť na objednavky_polozky).
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára: objednávku nezaloží rovnou jako odeslanou ani přijatou — 42501',
  pg_temp.spadne_hlaskou(format($s$insert into public.objednavky_dodavatelum (tenant_id, kontakt_id, cislo, stav)
                                    values (%L, %L, 'K114-OBJ-Z', 'odeslano')$s$, :'firma', :'kontakt'), '42501', 'ani rovnou odeslanou')
  and pg_temp.spadne_hlaskou(format($s$insert into public.objednavky_dodavatelum (tenant_id, kontakt_id, cislo, stav)
                                    values (%L, %L, 'K114-OBJ-W', 'prijato')$s$, :'firma', :'kontakt'), '42501', 'ani rovnou odeslanou'));
select pg_temp.check('Bára: koncept přímým zápisem neodešle ani nepřijme — schválení nepřeskočí, 42501',
  pg_temp.spadne_hlaskou(format($s$update public.objednavky_dodavatelum set stav = 'odeslano' where id = %L$s$, :'obj2'),
                         '42501', 'ani přeskočením schválení')
  and pg_temp.spadne_hlaskou(format($s$update public.objednavky_dodavatelum set stav = 'castecne_prijato' where id = %L$s$, :'obj2'),
                             '42501', 'ani přeskočením schválení')
  and (select stav from public.objednavky_dodavatelum where id = :'obj2') = 'koncept');
select pg_temp.check('Bára: položky schválené objednávky nezmění, nepřidá ani nesmaže — 42501',
  pg_temp.spadne_hlaskou(format('update public.objednavky_polozky set mnozstvi_objednano = 1000 where objednavka_id = %L', :'obj1'),
                         '42501', 'jen u konceptu objednávky')
  and pg_temp.spadne_hlaskou(format($s$insert into public.objednavky_polozky (tenant_id, objednavka_id, nazev, mnozstvi_objednano, cena_za_jednotku_haleru)
                                    values (%L, %L, 'Přídavek 114', 100, 100000)$s$, :'firma', :'obj1'), '42501', 'jen u konceptu objednávky')
  and pg_temp.spadne_hlaskou(format('delete from public.objednavky_polozky where objednavka_id = %L', :'obj1'),
                             '42501', 'jen u konceptu objednávky')
  and (select sum(mnozstvi_objednano * cena_za_jednotku_haleru) from public.objednavky_polozky where objednavka_id = :'obj1') = 300000);
select pg_temp.zmeneno(format('update public.objednavky_polozky set cena_za_jednotku_haleru = 40000 where objednavka_id = %L', :'obj2')) as v \gset
select pg_temp.check('Bára: položky konceptu mění i přidává dál — naměřeno: ' || :'v',
  :'v' = '1'
  and pg_temp.projde(format($s$insert into public.objednavky_polozky (tenant_id, objednavka_id, nazev, mnozstvi_objednano, cena_za_jednotku_haleru)
                               values (%L, %L, 'Sklenice 114', 10, 5000)$s$, :'firma', :'obj2')));
select pg_temp.zmeneno(format($s$update public.objednavky_dodavatelum set stav = 'odeslano' where id = %L$s$, :'obj1')) as v \gset
select pg_temp.check('Bára: schválenou objednávku odešle dál přímo — naměřeno: ' || :'v', :'v' = '1');
select pg_temp.projde(format($s$insert into public.objednavky_dodavatelum (tenant_id, kontakt_id, cislo) values (%L, %L, 'K114-OBJ-3')$s$,
  :'firma', :'kontakt'))
  and pg_temp.projde(format($s$insert into public.objednavky_dodavatelum (tenant_id, kontakt_id, cislo) values (%L, %L, 'K114-OBJ-4')$s$,
  :'firma', :'kontakt')) as v \gset
reset role;
select id as obj3 from public.objednavky_dodavatelum where tenant_id = :'firma' and cislo = 'K114-OBJ-3' \gset
select id as obj4 from public.objednavky_dodavatelum where tenant_id = :'firma' and cislo = 'K114-OBJ-4' \gset
insert into public.objednavky_polozky (tenant_id, objednavka_id, nazev, mnozstvi_objednano, cena_za_jednotku_haleru) values
  (:'firma', :'obj4', 'Káva 114', 10, 10000),
  (:'firma', :'obj4', 'Vzorek 114', 1, 0);
set role authenticated;
select set_config('test.user_id', :'luk', false);
select pg_temp.hodnota(format('select public.schvalit_objednavku(%L, %L)', :'firma', :'obj3')) as v2 \gset
select pg_temp.hodnota(format('select public.schvalit_objednavku(%L, %L)', :'firma', :'obj4')) as v3 \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.hodnota(format('select public.schvalit_objednavku(%L, %L)', :'firma', :'obj4')) as v4 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('objednávka bez položky se neschválí — 23514; s položkou bez ceny jen bez limitu: Lukáš ne, majitelka ano — naměřeno: '
    || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v'::boolean
  and :'v2' like 'chyba 23514: Objednávka nemá žádnou položku%'
  and :'v3' like 'chyba 42501: Nemáte oprávnění schválit tuto objednávku%'
  and :'v4' not like 'chyba%'
  and (select stav from public.objednavky_dodavatelum where id = :'obj3') = 'koncept'
  and (select stav from public.objednavky_dodavatelum where id = :'obj4') = 'schvaleno'
  and exists (select 1 from public.schvalovaci_zaznamy where predmet_id = :'obj4' and akce = 'objednavka_schvalena'
                and kdo = :'maj' and castka_haleru is null and podle = 'majitel'));

-- Schválení platí pro pobočku a dodavatele, pro které bylo dané —
-- schvalit_objednavku se ptá app.smi_schvalit na pobočku objednávky.
-- Přesunem schválené objednávky na jinou pobočku (i bez pobočky) by
-- platila tam, kde schvalovatel právo nemá (kontrola 29. 11.).
insert into public.kontakty (tenant_id, nazev, je_dodavatel) values (:'firma', 'Dodavatel 114 B', true) returning id as kontakt2 \gset
insert into public.objednavky_dodavatelum (tenant_id, branch_id, kontakt_id, cislo)
values (:'firma', :'pa', :'kontakt', 'K114-OBJ-5') returning id as obj5 \gset
insert into public.objednavky_polozky (tenant_id, objednavka_id, nazev, mnozstvi_objednano, cena_za_jednotku_haleru)
values (:'firma', :'obj5', 'Olej 114', 2, 20000);
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.hodnota(format('select public.schvalit_objednavku(%L, %L)', :'firma', :'obj5')) as v \gset
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára: schválenou objednávku nepřesune na jinou pobočku ani bez pobočky, nedá jinému dodavateli, ani odeslanou — 42501',
  :'v' not like 'chyba%'
  and pg_temp.spadne_hlaskou(format('update public.objednavky_dodavatelum set branch_id = %L where id = %L', :'pb', :'obj5'),
                             '42501', 'nejde přesunout na jinou pobočku')
  and pg_temp.spadne_hlaskou(format('update public.objednavky_dodavatelum set branch_id = null where id = %L', :'obj5'),
                             '42501', 'nejde přesunout na jinou pobočku')
  and pg_temp.spadne_hlaskou(format('update public.objednavky_dodavatelum set kontakt_id = %L where id = %L', :'kontakt2', :'obj4'),
                             '42501', 'ani dát jinému dodavateli')
  and pg_temp.spadne_hlaskou(format('update public.objednavky_dodavatelum set branch_id = %L where id = %L', :'pa', :'obj1'),
                             '42501', 'nejde přesunout na jinou pobočku')
  and (select stav || '|' || branch_id || '|' || kontakt_id from public.objednavky_dodavatelum where id = :'obj5')
      = 'schvaleno|' || :'pa' || '|' || :'kontakt'
  and (select kontakt_id from public.objednavky_dodavatelum where id = :'obj4') = :'kontakt'
  and (select branch_id from public.objednavky_dodavatelum where id = :'obj1') is null);
select pg_temp.zmeneno(format('update public.objednavky_dodavatelum set branch_id = %L, kontakt_id = %L where id = %L',
  :'pa', :'kontakt2', :'obj2')) as v \gset
select pg_temp.zmeneno(format($s$update public.objednavky_dodavatelum set stav = 'koncept', branch_id = %L where id = %L$s$,
  :'pb', :'obj5')) as v2 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Bára: koncept přesune i dá jinému dodavateli dál, schválenou spolu s vrácením do konceptu taky — naměřeno: '
    || :'v' || ' / ' || :'v2',
  :'v' = '1' and :'v2' = '1'
  and (select branch_id || '|' || kontakt_id from public.objednavky_dodavatelum where id = :'obj2') = :'pa' || '|' || :'kontakt2'
  and (select stav || '|' || branch_id from public.objednavky_dodavatelum where id = :'obj5') = 'koncept|' || :'pb');


\echo ''
\echo '== 10. Zkouška 11: živé tvary faktur projdou beze změny ================='

-- Služba: duplicitní tvar, prázdná měna, schválený stav.
insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, mena, stav)
values (:'firma', 'Živý 114 a', 'K114-Z1', 1000, '', 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') returning id as z1 \gset
insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, mena, stav)
values (:'firma', 'Živý 114 b', 'K114-Z2', 1000, '', 'Ke kontrole úhrady') returning id as z2 \gset
-- „Nutnou ruční kontrolu" zapisuje příjem dokladů (služba); přihlášený ji
-- po kontrole sloučení 13. 12. nezapíše (oddíl 3, otázka 283).
insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, mena, stav)
values (:'firma', 'Živý 114 c', 'K114-Z3', 1000, '', 'Nutná ruční kontrola (chybí VS)');
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.projde(format($s$insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, mena, stav)
                                values (%L, 'Živý 114 d', 'K114-Z4', 1000, '', 'Upomínka - zkontrolovat')$s$, :'firma')) as v \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('zkouška 11: živé tvary projdou beze změny stavu i měny — naměřeno: '
    || coalesce((select string_agg(stav || '|' || mena, ', ' order by cislo_faktury) from public.faktury
                  where tenant_id = :'firma' and cislo_faktury like 'K114-Z%'), 'nic'),
  :'v'::boolean
  and (select stav || '|' || mena from public.faktury where id = :'z1') = 'Duplicitní - zkontrolovat (Ke kontrole úhrady)|'
  and (select stav || '|' || mena from public.faktury where id = :'z2') = 'Ke kontrole úhrady|'
  and (select stav || '|' || mena from public.faktury where tenant_id = :'firma' and cislo_faktury = 'K114-Z3') = 'Nutná ruční kontrola (chybí VS)|'
  and (select stav || '|' || mena from public.faktury where tenant_id = :'firma' and cislo_faktury = 'K114-Z4') = 'Upomínka - zkontrolovat|');
select pg_temp.check('zkouška 11: služba zapisuje dál bez záznamu schválení',
  not exists (select 1 from public.schvalovaci_zaznamy where faktura_id in (:'z1', :'z2')));


\echo ''
\echo '== 11. Granty a katalog funkcí ========================================='

select pg_temp.check('granty: limity a záznamy přihlášený jen čte, anon nic',
  has_table_privilege('authenticated', 'public.schvalovaci_limity', 'select')
  and not has_table_privilege('authenticated', 'public.schvalovaci_limity', 'insert')
  and not has_table_privilege('authenticated', 'public.schvalovaci_limity', 'update')
  and not has_table_privilege('authenticated', 'public.schvalovaci_limity', 'delete')
  and not has_table_privilege('authenticated', 'public.schvalovaci_limity_pobocky', 'insert')
  and not has_table_privilege('authenticated', 'public.schvalovaci_limity_pobocky', 'delete')
  and not has_table_privilege('authenticated', 'public.schvalovaci_zaznamy', 'insert')
  and not has_table_privilege('authenticated', 'public.schvalovaci_zaznamy', 'update')
  and not has_table_privilege('authenticated', 'public.schvalovaci_zaznamy', 'delete')
  and not has_table_privilege('anon', 'public.schvalovaci_limity', 'select')
  and not has_table_privilege('anon', 'public.schvalovaci_zaznamy', 'select')
  and not has_table_privilege('authenticated', 'public.schvalovaci_zaznamy', 'truncate'));
select pg_temp.check('granty: anon žádnou novou funkci nespustí, přihlášený ano; vnitřní ani přihlášený',
  not has_function_privilege('anon', 'public.schvalit_fakturu(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.zalozit_fakturu(uuid, text, text, text, text, integer, text, date, date, date, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.nastavit_schvalovaci_limit(uuid, uuid, uuid, bigint, boolean, uuid[])', 'execute')
  and not has_function_privilege('anon', 'public.zrusit_schvalovaci_limit(uuid, uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.smi_schvalit_vice(uuid, bigint[], text[], uuid[])', 'execute')
  and not has_function_privilege('anon', 'public.smi_udelit_schvalovani(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.schvalit_objednavku(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'app.smi_schvalit(uuid, bigint, text, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.schvalit_fakturu(uuid, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.zalozit_fakturu(uuid, text, text, text, text, integer, text, date, date, date, text, text, text)', 'execute')
  and has_function_privilege('authenticated', 'app.smi_schvalit(uuid, bigint, text, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.zapsat_schvaleni(uuid, text, uuid, uuid, bigint, text, uuid, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'app.schvalovaci_pravidlo(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.hlidat_schvalovaci_limit(uuid, uuid, uuid)', 'execute'));
select pg_temp.check('katalog: spouště o roli rozhodují s právy volajícího, smi_schvalit s přesným podpisem, stará smi_potvrdit_parovani se 3 parametry zmizela',
  not (select prosecdef from pg_proc where oid = 'app.faktury_hlida_uhradu()'::regprocedure)
  and not (select prosecdef from pg_proc where oid = 'app.objednavky_hlida_schvaleni()'::regprocedure)
  and (select prorettype = 'boolean'::regtype from pg_proc where oid = 'app.smi_schvalit(uuid, bigint, text, uuid)'::regprocedure)
  and to_regprocedure('app.smi_potvrdit_parovani(uuid, uuid, bigint)') is null
  and to_regprocedure('app.smi_potvrdit_parovani(uuid, uuid, bigint, text)') is not null
  and exists (select 1 from pg_trigger where tgrelid = 'public.objednavky_dodavatelum'::regclass
                and tgname = 'trg_objednavky_hlida_schvaleni' and not tgisinternal and tgenabled <> 'D')
  and exists (select 1 from pg_trigger where tgrelid = 'public.faktury'::regclass
                and tgname = 'trg_faktury_hlida_uhradu' and not tgisinternal and tgenabled <> 'D'));
select pg_temp.check('politiky: zápis práv zařazení i výjimek se ptá app.smi_udelit_schvalovani',
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename in ('position_permissions', 'employee_permissions')
      and policyname in ('position_permissions_insert', 'position_permissions_update',
                         'employee_permissions_insert', 'employee_permissions_update')
      and with_check like '%smi_udelit_schvalovani%') = 4);

\echo ''
\echo '== 12. Schválení oklikou — zavřené cesty ================================'

-- 12a. Limit se měří na CELOU platbu (otázka 166). Lukáš má od oddílu 6
-- limit 30 000 Kč: z platby 40 000 Kč nespáruje ani část, ani návrh na
-- menší částku; část platby 25 000 Kč (v limitu) ano.
select pg_temp.faktura(:'firma', 'K114-K1', '11431', 1000000) as f_k1 \gset
select pg_temp.faktura(:'firma', 'K114-K2', '11432', 800000) as f_k2 \gset
select pg_temp.faktura(:'firma', 'K114-K3', '11433', 1000000) as f_k3 \gset
select pg_temp.pohyb(:'firma', :'u_firma', 4000000, '11431') as t_k1 \gset
select pg_temp.pohyb(:'firma', :'u_firma', 2500000, '11433') as t_k3 \gset
select pg_temp.hodnota(format($s$select public.zapsat_navrhy_parovani(%L, %L::jsonb)$s$, :'firma',
  jsonb_build_array(jsonb_build_object('transakce', :'t_k1', 'faktura', :'f_k2', 'castka_haleru', 800000,
                                       'duvod', 'castka+dodavatel+okno', 'jistota', 0.6)))) as v \gset
select id as n_k2 from public.platby_faktury where faktura = :'f_k2' and transakce_id = :'t_k1' and stav = 'navrzeno' \gset
set role authenticated;
select set_config('test.user_id', :'luk', false);
select pg_temp.sparuj(:'firma', :'t_k1', :'f_k1', 1000000) as v2 \gset
select pg_temp.hodnota(format('select stav_faktury from public.potvrdit_navrh_parovani(%L, %L)', :'firma', :'n_k2')) as v3 \gset
select pg_temp.hodnota(format('select public.odmitnout_navrh_parovani(%L, %L)', :'firma', :'n_k2')) as v4 \gset
select pg_temp.sparuj(:'firma', :'t_k3', :'f_k3', 1000000) as v5 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Lukáš s limitem 30 000 Kč: z platby 40 000 Kč nespáruje ani 10 000 Kč, návrh 8 000 Kč nepotvrdí ani neodmítne — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v' = '1'
  and :'v2' like 'chyba 42501: Nemáte oprávnění párovat%'
  and :'v3' like 'chyba 42501:%potvrzovat párování plateb s fakturami%'
  and :'v4' like 'chyba 42501:%odmítat návrhy%'
  and pg_temp.stav(:'f_k1') = 'Ke kontrole úhrady' and pg_temp.stav(:'f_k2') = 'Ke kontrole úhrady'
  and not exists (select 1 from public.platby_faktury where transakce_id = :'t_k1' and stav = 'potvrzeno')
  and exists (select 1 from public.platby_faktury where id = :'n_k2' and stav = 'navrzeno'));
select pg_temp.check('Lukáš: 10 000 Kč z platby 25 000 Kč v limitu spáruje — naměřeno: ' || :'v5',
  :'v5' = 'Uhrazeno'
  and exists (select 1 from public.schvalovaci_zaznamy where faktura_id = :'f_k3' and akce = 'parovani_potvrzeno'
                and kdo = :'luk' and podle = 'limit' and castka_haleru = 1000000));
-- Rušení měří taky celou platbu: 10 000 Kč z platby 40 000 Kč spáruje
-- majitelka, Lukáš je nezruší.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.sparuj(:'firma', :'t_k1', :'f_k1', 1000000) as v \gset
reset role;
select id as alok_k1 from public.platby_faktury where transakce_id = :'t_k1' and faktura = :'f_k1' and stav = 'potvrzeno' \gset
set role authenticated;
select set_config('test.user_id', :'luk', false);
select pg_temp.hodnota(format($s$select public.zrusit_parovani_faktury(%L, %L, 'zkouška 114')$s$, :'firma', :'alok_k1')) as v2 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Lukáš: párování 10 000 Kč z platby 40 000 Kč nezruší — měří se celá platba — naměřeno: ' || :'v' || ' / ' || :'v2',
  :'v' = 'Uhrazeno' and :'v2' like 'chyba 42501: Rušit párování s fakturami%' and pg_temp.stav(:'f_k1') = 'Uhrazeno');

-- 12b. Přesun platebního účtu mezi pobočkami. Omezení na pobočky se
-- rozhoduje podle pobočky účtu — přesunem by se obešlo.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 účet s platbou', 'banka') returning id as u_s_platbou \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 prázdný účet 1', 'banka') returning id as u_prazdny1 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 prázdný účet 2', 'banka') returning id as u_prazdny2 \gset
select pg_temp.pohyb(:'firma', :'u_s_platbou', 1000, '11434') as t_presun \gset

set role authenticated;
select set_config('test.user_id', :'pavel', false);
select pg_temp.check('Pavel schvaluje jen na PA: účet s platbou ani prázdný účet na svou pobočku nepřesune — 42501',
  pg_temp.spadne_hlaskou(format('update public.platebni_ucty set branch_id = %L where id = %L', :'pa', :'u_s_platbou'),
                         '42501', 'jen na vybraných pobočkách')
  and pg_temp.spadne_hlaskou(format('update public.platebni_ucty set branch_id = %L where id = %L', :'pa', :'u_prazdny1'),
                             '42501', 'jen na vybraných pobočkách'));
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára bez práva schvalovat: účet s platbou nepřesune — 42501',
  pg_temp.spadne_hlaskou(format('update public.platebni_ucty set branch_id = %L where id = %L', :'pb', :'u_s_platbou'),
                         '42501', 'Účet už má platby'));
select set_config('test.user_id', :'luk', false);
select pg_temp.check('Lukáš s limitem: účet s platbou nepřesune — 42501',
  pg_temp.spadne_hlaskou(format('update public.platebni_ucty set branch_id = %L where id = %L', :'pb', :'u_s_platbou'),
                         '42501', 'Účet už má platby'));
select set_config('test.user_id', :'bara', false);
select pg_temp.zmeneno(format('update public.platebni_ucty set branch_id = %L where id = %L', :'pb', :'u_prazdny2')) as v \gset
select set_config('test.user_id', :'nina', false);
select pg_temp.zmeneno(format('update public.platebni_ucty set branch_id = %L where id = %L', :'pb', :'u_s_platbou')) as v2 \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.zmeneno(format('update public.platebni_ucty set branch_id = null where id = %L', :'u_s_platbou')) as v3 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přesun účtu: prázdný přesune i správce bez práva — otázka 167; s platbou Nina bez limitu i majitelka ano — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v' = '1' and :'v2' = '1' and :'v3' = '1'
  and (select branch_id from public.platebni_ucty where id = :'u_prazdny2') = :'pb'
  and (select branch_id from public.platebni_ucty where id = :'u_s_platbou') is null
  and (select branch_id from public.platebni_ucty where id = :'u_prazdny1') is null);

-- 12c. Limit zařazení nezmizí rukou toho, kdo schvalování neuděluje:
-- Karel má právo jako výjimku a vlastní řádek limitu nemá, platí mu
-- limit zařazení. Personalistka (people.manage, settings.manage, bez
-- práva schvalovat) by ho smazáním zařazení nebo přeřazením Karla zrušila.
\set hr     11140000-0000-0000-0000-000000000010
\set karel  11140000-0000-0000-0000-000000000011
\set karel2 11140000-0000-0000-0000-000000000012
insert into auth.users (id, email, raw_user_meta_data) values
  (:'hr',     'hana114@foodtab.cz',   '{"full_name":"Hana Stočtrnáctá"}'),
  (:'karel',  'karel114@foodtab.cz',  '{"full_name":"Karel Stočtrnáctý"}'),
  (:'karel2', 'karel2114@foodtab.cz', '{"full_name":"Karel Druhý Stočtrnáctý"}');
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok114_hr', 'Krok114 — personalistka', 'provoz', true) returning id as z_hr \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok114_lim', 'Krok114 — s limitem', 'provoz', true) returning id as z_lim \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok114_lim2', 'Krok114 — s limitem, bez lidí', 'provoz', true) returning id as z_lim2 \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok114_prazdne', 'Krok114 — bez práv', 'provoz', true) returning id as z_prazdne \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_hr', 'people.manage'), (:'firma', :'z_hr', 'settings.manage'),
  (:'firma', :'z_lim', 'finance.read');
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type)
values (:'firma', :'hr', :'z_hr', 'Hana Stočtrnáctá', 'hpp') returning id as e_hr \gset
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type)
values (:'firma', :'karel', :'z_lim', 'Karel Stočtrnáctý', 'hpp') returning id as e_karel \gset
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type)
values (:'firma', :'karel2', :'z_lim', 'Karel Druhý Stočtrnáctý', 'hpp') returning id as e_karel2 \gset
insert into public.employees (tenant_id, position_id, full_name, employment_type)
values (:'firma', :'z_lim', 'Lída Stočtrnáctá', 'hpp') returning id as e_lida \gset
insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'hr',     null, 'tenant', 'active'),
  (:'firma', :'karel',  null, 'tenant', 'active'),
  (:'firma', :'karel2', null, 'tenant', 'active');
insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted) values
  (:'firma', :'e_karel',  'finance.approve', true),
  (:'firma', :'e_karel2', 'finance.approve', true);
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, null, %L, 200000, false, null)', :'firma', :'z_lim')) as lim1 \gset
select pg_temp.hodnota(format('select public.nastavit_schvalovaci_limit(%L, null, %L, 100000, false, null)', :'firma', :'z_lim2')) as lim2 \gset
select set_config('test.user_id', :'karel', false);
select pg_temp.smi(:'firma', 150000, 'CZK', null) || pg_temp.smi(:'firma', 300000, 'CZK', null) as v \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('příprava: Karel má právo jako výjimku a limit 2 000 Kč ze zařazení — naměřeno: '
    || :'v' || ' / ' || :'lim1' || ' / ' || :'lim2',
  :'v' = 'tf' and :'lim1' not like 'chyba%' and :'lim2' not like 'chyba%');

set role authenticated;
select set_config('test.user_id', :'hr', false);
select pg_temp.check('personalistka bez práva schvalovat: zařazení s limitem nesmaže — 42501',
  pg_temp.spadne_hlaskou(format('delete from public.positions where id = %L', :'z_lim'), '42501', 'Zařazení má limit schvalování'));
select pg_temp.check('personalistka: Karla s výjimkou ze zařazení s limitem nepřeřadí — 42501',
  pg_temp.spadne_hlaskou(format('update public.employees set position_id = %L where id = %L', :'z_prazdne', :'e_karel2'),
                         '42501', 'přeřazením by limit ztratil'));
select pg_temp.zmeneno(format('update public.employees set position_id = %L where id = %L', :'z_prazdne', :'e_lida')) as v \gset
select set_config('test.user_id', :'karel', false);
select pg_temp.smi(:'firma', 300000, 'CZK', null) as v2 \gset
select set_config('test.user_id', :'karel2', false);
select pg_temp.smi(:'firma', 300000, 'CZK', null) as v3 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('personalistka: Lídu bez výjimky přeřadí, Karlům limit zůstal — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v' = '1' and :'v2' = 'f' and :'v3' = 'f'
  and exists (select 1 from public.positions where id = :'z_lim')
  and (select position_id from public.employees where id = :'e_karel2') = :'z_lim'
  and (select position_id from public.employees where id = :'e_lida') = :'z_prazdne');
set role authenticated;
select set_config('test.user_id', :'nina', false);
select pg_temp.zmeneno(format('delete from public.positions where id = %L', :'z_lim2')) as v \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.zmeneno(format('update public.employees set position_id = %L where id = %L', :'z_prazdne', :'e_karel2')) as v2 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Nina bez limitu zařazení s limitem smaže, majitelka Karla přeřadí — naměřeno: ' || :'v' || ' / ' || :'v2',
  :'v' = '1' and :'v2' = '1');

-- 12d. Obnova archivované schválené faktury ji vrací k úhradě — jen
-- funkcí obnovit_fakturu_z_archivu s právem na její částku.
select pg_temp.faktura(:'firma', 'K114-O1', '11441', 2000000) as f_o1 \gset
select pg_temp.faktura(:'firma', 'K114-O2', '11442', 5000000, 'CZK', 'Neuhrazeno') as f_o2 \gset
select pg_temp.faktura(:'firma', 'K114-O3', '11443', 100000, 'CZK', 'Ke schválení') as f_o3 \gset
select pg_temp.faktura(:'firma', 'K114-O4', '11444', 100000) as f_o4 \gset
update public.faktury set archivovano = true where id in (:'f_o1', :'f_o2', :'f_o3', :'f_o4');
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára: archivovanou schválenou fakturu přímým zápisem neobnoví — 42501',
  pg_temp.spadne_hlaskou(format('update public.faktury set archivovano = false where id = %L', :'f_o1'), '42501', 'obnoví jen tlačítko Obnovit'));
select pg_temp.hodnota(format('select public.obnovit_fakturu_z_archivu(%L, %L)', :'firma', :'f_o1')) as v \gset
select pg_temp.zmeneno(format('update public.faktury set archivovano = false where id = %L', :'f_o3')) as v2 \gset
select set_config('test.user_id', :'pavel', false);
select pg_temp.hodnota(format('select public.obnovit_fakturu_z_archivu(%L, %L)', :'firma', :'f_o1')) as v3 \gset
select set_config('test.user_id', :'luk', false);
select pg_temp.hodnota(format('select public.obnovit_fakturu_z_archivu(%L, %L)', :'firma', :'f_o2')) as v4 \gset
select pg_temp.hodnota(format('select public.obnovit_fakturu_z_archivu(%L, %L)', :'firma', :'f_o1')) as v5 \gset
-- Karel má právo schvalovat s limitem 2 000 Kč, ale ne správu Faktur.
select set_config('test.user_id', :'karel', false);
select pg_temp.hodnota(format('select public.obnovit_fakturu_z_archivu(%L, %L)', :'firma', :'f_o4')) as v6 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('obnova z archivu: Bára ani Pavel jen PA funkcí ne, Lukáš nad limit ne, v limitu ano; neschválenou Bára přímo ano — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5',
  :'v' like 'chyba 42501: Nemáte oprávnění obnovit tuto fakturu%'
  and :'v2' = '1'
  and :'v3' like 'chyba 42501: Nemáte oprávnění obnovit tuto fakturu%'
  and :'v4' like 'chyba 42501: Nemáte oprávnění obnovit tuto fakturu%'
  and :'v5' = 'Ke kontrole úhrady'
  and not (select archivovano from public.faktury where id = :'f_o1')
  and (select archivovano from public.faktury where id = :'f_o2')
  and not (select archivovano from public.faktury where id = :'f_o3'));
select pg_temp.check('obnova z archivu: schvalovatel bez správy Faktur neobnoví ani malou fakturu — naměřeno: ' || :'v6',
  :'v6' like 'chyba 42501: Fakturu z archivu obnoví ten, kdo má právo%'
  and (select archivovano from public.faktury where id = :'f_o4'));
select pg_temp.check('záznam: obnovu schválené faktury Lukášem zapíše jako schválení podle limitu, odmítnuté a neschválenou ne',
  exists (select 1 from public.schvalovaci_zaznamy where faktura_id = :'f_o1' and akce = 'faktura_obnovena'
            and kdo = :'luk' and podle = 'limit' and castka_haleru = 2000000 and limit_haleru = 3000000)
  and not exists (select 1 from public.schvalovaci_zaznamy where faktura_id = :'f_o2')
  and not exists (select 1 from public.schvalovaci_zaznamy where faktura_id = :'f_o3'));

-- 12d2. I duplicita (příznak) ve schváleném stavu se obnovuje jen
-- s právem: „Přece jen není duplicita" u dokladu bez předpony stav
-- nemění, takže obnova + „není" by jinak vrátila schválenou fakturu
-- k placení. Kontrola sloučení 13. 12. navrhla výjimku pro duplicity;
-- ověřovatel ukázal tohle obejití a výjimka se nedělá.
-- Oba tvary: potvrzená duplicita („je", u ní appka nabízí „Přece jen není
-- duplicita") i možná („mozna", příznak bez rozhodnutí).
select pg_temp.faktura(:'firma', 'K114-O5', '11445', 2000000) as f_o5 \gset
select pg_temp.faktura(:'firma', 'K114-O6', '11446', 2000000) as f_o6 \gset
update public.faktury set archivovano = true, duplicita = true, duplicita_rozhodnuti = 'je' where id = :'f_o5';
update public.faktury set archivovano = true, duplicita = true, duplicita_rozhodnuti = 'mozna' where id = :'f_o6';
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.check('obnova z archivu: ani duplicitu („je" i „mozna") ve schváleném stavu Bára bez práva schvalovat neobnoví — přímo ani funkcí (42501)',
  pg_temp.spadne_hlaskou(format('update public.faktury set archivovano = false where id = %L', :'f_o5'), '42501', 'obnoví jen tlačítko Obnovit')
  and pg_temp.spadne_hlaskou(format('update public.faktury set archivovano = false where id = %L', :'f_o6'), '42501', 'obnoví jen tlačítko Obnovit')
  and pg_temp.hodnota(format('select public.obnovit_fakturu_z_archivu(%L, %L)', :'firma', :'f_o5')) like 'chyba 42501: Nemáte oprávnění obnovit tuto fakturu%'
  and pg_temp.hodnota(format('select public.obnovit_fakturu_z_archivu(%L, %L)', :'firma', :'f_o6')) like 'chyba 42501: Nemáte oprávnění obnovit tuto fakturu%'
  and pg_temp.hodnota(format('select count(*)::text from public.faktury where id in (%L, %L) and archivovano', :'f_o5', :'f_o6')) = '2'
  and (select duplicita_rozhodnuti from public.faktury where id = :'f_o5') = 'je');
reset role;
select set_config('test.user_id', '', false);

-- 12e. Jistá shoda pohybu, který banka potvrdila: právo se nevyžaduje
-- (krok 2) a záznam to musí říct — „z banky“, ne „bez práva“.
select pg_temp.faktura(:'firma', 'K114-B1', '11451', 270000, 'CZK', 'Ke kontrole úhrady', '19-2000145399/0800') as f_b1 \gset
set role authenticated;
select set_config('test.user_id', :'bara', false);
select coalesce(pg_temp.nahrat(:'firma', :'u_firma', 'k114-b1', jsonb_build_array(pg_temp.radek(270000, '11451')))::text, 'žádná') as davka_b1 \gset
reset role;
select set_config('test.user_id', '', false);
insert into public.transakce_potvrzeni_banky (tenant_id, ucet_id, transakce_id, externi_id, import_davka_id)
select t.tenant_id, t.ucet_id, t.id, 'k114-banka-b1', t.import_davka_id
  from public.transakce t where t.import_davka_id::text = :'davka_b1';
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.hodnota(format('select public.sparovat_jiste_z_davky(%L, %L)', :'firma', :'davka_b1')) as v \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('výpis potvrzený bankou: Bára bez práva ho jistě spáruje a záznam řekne z banky, ne bez práva — naměřeno: '
    || :'v' || ' / ' || pg_temp.stav(:'f_b1') || ' / '
    || coalesce((select string_agg(podle, ',') from public.schvalovaci_zaznamy where faktura_id = :'f_b1'), 'nic'),
  :'davka_b1' <> 'žádná' and :'v' = '1' and pg_temp.stav(:'f_b1') = 'Uhrazeno'
  and exists (select 1 from public.schvalovaci_zaznamy where faktura_id = :'f_b1' and akce = 'parovani_potvrzeno'
                and kdo = :'bara' and podle = 'vypis_banky' and limit_haleru is null and not jen_pobocky)
  and not exists (select 1 from public.schvalovaci_zaznamy where faktura_id = :'f_b1' and podle = 'bez_prava'));

-- 12f. Katalog: nové spouště rozhodují o roli s právy volajícího a běží.
select pg_temp.check('katalog: spouště oddílu 14 rozhodují s právy volajícího a jsou zapnuté, obnova jen přihlášený',
  not (select prosecdef from pg_proc where oid = 'app.objednavky_polozky_hlida_schvaleni()'::regprocedure)
  and not (select prosecdef from pg_proc where oid = 'app.platebni_ucty_hlida_presun_schvalovani()'::regprocedure)
  and not (select prosecdef from pg_proc where oid = 'app.zarazeni_hlida_schvalovaci_limit()'::regprocedure)
  and not (select prosecdef from pg_proc where oid = 'app.zamestnanci_hlida_schvalovaci_limit()'::regprocedure)
  and not (select prosecdef from pg_proc where oid = 'app.faktury_hlida_obnovu_schvalene()'::regprocedure)
  and (select count(*) from pg_trigger
        where not tgisinternal and tgenabled <> 'D'
          and (tgrelid, tgname) in (('public.objednavky_polozky'::regclass::oid, 'trg_objednavky_polozky_hlida_schvaleni'::name),
                                    ('public.platebni_ucty'::regclass::oid, 'trg_platebni_ucty_hlida_presun_schvalovani'::name),
                                    ('public.positions'::regclass::oid, 'trg_positions_hlida_schvalovaci_limit'::name),
                                    ('public.employees'::regclass::oid, 'trg_employees_hlida_schvalovaci_limit'::name),
                                    ('public.faktury'::regclass::oid, 'trg_faktury_hlida_obnovu_schvalene'::name))) = 5
  and has_function_privilege('authenticated', 'public.obnovit_fakturu_z_archivu(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.obnovit_fakturu_z_archivu(uuid, uuid)', 'execute'));

-- 12g. Kam míří připojení banky (migrace 14d, kontrola 29. 11.).
-- Synchronizace zapisuje pohyby `banka_api` na účet, kam míří připojení,
-- a párování se ptá na pobočku toho účtu. Přesměrováním připojení
-- firemního účtu na účet pobočky by schvalovatel té pobočky další platby
-- z banky spároval — oklikou kolem 12b. Pavel, Bára, Lukáš a Nina tu
-- dostanou integrace.manage jako výjimku: politika připojení je pustí,
-- zastavit to musí spoušť.
insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted) values
  (:'firma', :'e_pavel', 'integrace.manage', true),
  (:'firma', :'e_bara',  'integrace.manage', true),
  (:'firma', :'e_luk',   'integrace.manage', true),
  (:'firma', :'e_nina',  'integrace.manage', true);
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12g firemní účet', 'banka') returning id as u_g_firma \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12g firemní účet 2', 'banka') returning id as u_g_firma2 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12g účet PA', 'banka') returning id as u_g_pa \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12g účet PA 2', 'banka') returning id as u_g_pa2 \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id)
values (:'firma', 'banka', 'krok114-banka-g', 'zakaznicky', 'Krok114 12g banka', 'pripojeno', :'u_g_firma')
returning id as c_g \gset

set role authenticated;
select set_config('test.user_id', :'pavel', false);
select pg_temp.check('Pavel schvaluje jen na PA: připojení firemního účtu na účet PA nepřesměruje — 42501, míří dál na firemní účet',
  pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set platebni_ucet_id = %L where id = %L', :'u_g_pa', :'c_g'),
                         '42501', 'banku k platebnímu účtu nepřipojuje')
  and (select platebni_ucet_id from public.integrace_pripojeni where id = :'c_g') = :'u_g_firma');
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára bez práva schvalovat: připojení nepřesměruje na účet PA ani na žádný účet — 42501',
  pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set platebni_ucet_id = %L where id = %L', :'u_g_pa', :'c_g'),
                         '42501', 'Připojení banky nejde přesměrovat')
  and pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set platebni_ucet_id = null where id = %L', :'c_g'),
                             '42501', 'Připojení banky nejde přesměrovat'));
select pg_temp.zmeneno(format('update public.integrace_pripojeni set nazev = %L, platebni_ucet_id = %L where id = %L',
  'Krok114 12g banka 2', :'u_g_firma', :'c_g')) as v \gset
select set_config('test.user_id', :'luk', false);
select pg_temp.check('Lukáš s limitem: připojení nepřesměruje — 42501, udělovat schvalování nesmí',
  pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set platebni_ucet_id = %L where id = %L', :'u_g_pa', :'c_g'),
                         '42501', 'Připojení banky nejde přesměrovat'));
select set_config('test.user_id', :'nina', false);
select pg_temp.zmeneno(format('update public.integrace_pripojeni set platebni_ucet_id = %L where id = %L', :'u_g_pa', :'c_g')) as v2 \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.zmeneno(format('update public.integrace_pripojeni set platebni_ucet_id = %L where id = %L', :'u_g_firma', :'c_g')) as v3 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Bára připojení dál upraví, když cíl nemění; Nina bez limitu a majitelka ho přesměrují a vrátí — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v' = '1' and :'v2' = '1' and :'v3' = '1'
  and (select nazev || '|' || platebni_ucet_id from public.integrace_pripojeni where id = :'c_g') = 'Krok114 12g banka 2|' || :'u_g_firma');

set role authenticated;
select set_config('test.user_id', :'pavel', false);
select pg_temp.check('Pavel schvaluje jen na PA: banku nepřipojí k účtu PA, ani připojením pobočky PA, ani k firemnímu účtu — 42501',
  pg_temp.spadne_hlaskou(format('insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id) values (%L, %L, %L, %L, %L, %L, %L)',
    :'firma', 'banka', 'krok114-banka-g2', 'zakaznicky', 'Krok114 12g Pavel', 'pripojuje_se', :'u_g_pa2'), '42501', 'banku k platebnímu účtu nepřipojuje')
  and pg_temp.spadne_hlaskou(format('insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id) values (%L, %L, %L, %L, %L, %L, %L, %L)',
    :'firma', :'pa', 'banka', 'krok114-banka-g2', 'zakaznicky', 'Krok114 12g Pavel PA', 'pripojuje_se', :'u_g_pa2'), '42501', 'banku k platebnímu účtu nepřipojuje')
  and pg_temp.spadne_hlaskou(format('insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id) values (%L, %L, %L, %L, %L, %L, %L)',
    :'firma', 'banka', 'krok114-banka-g2', 'zakaznicky', 'Krok114 12g Pavel firma', 'pripojuje_se', :'u_g_firma2'), '42501', 'banku k platebnímu účtu nepřipojuje')
  and not exists (select 1 from public.integrace_pripojeni where tenant_id = :'firma' and poskytovatel = 'krok114-banka-g2'));
select set_config('test.user_id', :'bara', false);
select pg_temp.projde(format('insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id) values (%L, %L, %L, %L, %L, %L, %L)',
    :'firma', 'banka', 'krok114-banka-g3', 'zakaznicky', 'Krok114 12g Bára', 'pripojuje_se', :'u_g_pa2')) as v \gset
reset role;
select id as c_g3 from public.integrace_pripojeni where tenant_id = :'firma' and poskytovatel = 'krok114-banka-g3' \gset
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára bez práva schvalovat: nové připojení k účtu PA založí — otázka 168; přesměrovat ho pak nejde — 42501',
  :'v'::boolean
  and pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set platebni_ucet_id = %L where id = %L', :'u_g_firma2', :'c_g3'),
                             '42501', 'Připojení banky nejde přesměrovat'));

-- Účet, na který živé připojení míří, má platby „na cestě" — přesunem
-- by se změnilo, které pobočce patří (14a). Jinak by šlo banku připojit
-- k firemnímu účtu a ten před první synchronizací přesunout na pobočku.
select pg_temp.check('Bára: firemní účet, na který míří živé připojení banky, nepřesune ani bez plateb — 42501',
  not exists (select 1 from public.transakce where ucet_id = :'u_g_firma')
  and pg_temp.spadne_hlaskou(format('update public.platebni_ucty set branch_id = %L where id = %L', :'pa', :'u_g_firma'),
                             '42501', 'míří připojení banky')
  and (select branch_id from public.platebni_ucty where id = :'u_g_firma') is null);
select set_config('test.user_id', :'nina', false);
select pg_temp.zmeneno(format('update public.platebni_ucty set branch_id = %L where id = %L', :'pb', :'u_g_firma')) as v \gset
select pg_temp.zmeneno(format('update public.platebni_ucty set branch_id = null where id = %L', :'u_g_firma')) as v2 \gset
select set_config('test.user_id', :'bara', false);
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'odpojeno', odpojeno_kdy = now() where id = %L$s$, :'c_g')) as v3 \gset
select pg_temp.zmeneno(format('update public.platebni_ucty set branch_id = %L where id = %L', :'pb', :'u_g_firma')) as v4 \gset
select pg_temp.zmeneno(format('update public.platebni_ucty set branch_id = null where id = %L', :'u_g_firma')) as v5 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('účet s živým připojením přesune a vrátí Nina bez limitu; Bára připojení odpojí a prázdný účet pak přesune — otázka 167 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5',
  :'v' = '1' and :'v2' = '1' and :'v3' = '1' and :'v4' = '1' and :'v5' = '1'
  and (select branch_id from public.platebni_ucty where id = :'u_g_firma') is null);

-- 12h. Bankovní strana připojení a opětovné zapnutí (migrace 14d a 14e,
-- kontroly 1. a 2. 12.). Odkud synchronizace pohyby bere, určuje i externi_ucet:
-- KB account_id s tokenem připojení, Salt Edge connection_id a account_id
-- jen klíčem aplikace, Enable Banking account_uid. Přepsáním by připojení
-- účtu pobočky četlo bankovní účet firmy; opětovným zapnutím odpojeného
-- připojení s uloženým přístupem by banka plnila účet, který mezitím
-- šel přesunout na pobočku.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12h firemní KB', 'banka') returning id as u_h_firma \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12h firemní SE', 'banka') returning id as u_h_firma_se \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12h firemní k odpojení', 'banka') returning id as u_h_odp \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA KB', 'banka') returning id as u_h_pa \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA čeká', 'banka') returning id as u_h_pa_ceka \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA EB', 'banka') returning id as u_h_pa_eb \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA SE', 'banka') returning id as u_h_pa_se \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA SE 2', 'banka') returning id as u_h_pa_se2 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA čeká 2', 'banka') returning id as u_h_pa_ceka2 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA EB čeká', 'banka') returning id as u_h_pa_eb2 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA KB Báry', 'banka') returning id as u_h_pa_bara \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA KB odpojené', 'banka') returning id as u_h_pa_kbodp \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA obdoba', 'banka') returning id as u_h_pa_dup \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA KB Pavla', 'banka') returning id as u_h_pa_pavel \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA KB cizí souhlas', 'banka') returning id as u_h_pa_cizi \gset
-- KB: souhlas jednoho klienta KB pokrývá firemní účet i účet PA.
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB firma', 'pripojeno', :'u_h_firma',
  '{"account_id": "K114-KB-FIRMA", "iban": "CZ0001140000000000000001", "ucty": [{"account_id": "K114-KB-FIRMA"}, {"account_id": "K114-KB-PA"}]}'::jsonb)
returning id as c_h_firma \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB PA', 'pripojeno', :'u_h_pa',
  '{"account_id": "K114-KB-PA", "iban": "CZ0001140000000000000002", "ucty": [{"account_id": "K114-KB-FIRMA"}, {"account_id": "K114-KB-PA"}]}'::jsonb)
returning id as c_h_pa \gset
-- KB účtu PA, souhlas na víc účtů: čeká na výběr bankovního účtu. Souhlas
-- v bance dal Lukáš (souhlas_dal zapisuje návrat z banky jako služba) a
-- nabízí i bankovní účet firmy (kontrola 2. 12., nález 2).
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB PA čeká', 'vyzaduje_pozornost', :'u_h_pa_ceka',
  jsonb_build_object('souhlas_dal', :'luk', 'ucty',
    '[{"account_id": "K114-KB-PA2", "iban": "CZ0001140000000000000003", "mena": "CZK", "nazev": "PA 2"}, {"account_id": "K114-KB-FIRMA", "iban": "CZ0001140000000000000001"}]'::jsonb))
returning id as c_h_ceka \gset
-- Totéž k dalšímu účtu PA — bankovní účet v něm vybere majitelka.
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB PA čeká 2', 'vyzaduje_pozornost', :'u_h_pa_ceka2',
  jsonb_build_object('souhlas_dal', :'luk', 'ucty',
    '[{"account_id": "K114-KB-PA3", "iban": "CZ0001140000000000000006"}, {"account_id": "K114-KB-FIRMA", "iban": "CZ0001140000000000000001"}]'::jsonb))
returning id as c_h_ceka2 \gset
-- Enable Banking účtu PA po návratu z banky: souhlas dala Bára.
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'enablebanking', 'zakaznicky', 'Krok114 12h EB PA čeká', 'pripojuje_se', :'u_h_pa_eb2',
  jsonb_build_object('aspsp', 'Krok114 banka', 'souhlas_dal', :'bara', 'ucty',
    '[{"account_uid": "K114-EB-PA2", "iban": "CZ0001140000000000000005"}]'::jsonb))
returning id as c_h_eb_ceka \gset
-- KB účtu PA, odpojené dřív, než se bankovní účet vybral.
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, odpojeno_kdy, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB PA odpojené', 'odpojeno', now(), :'u_h_pa_kbodp',
  jsonb_build_object('souhlas_dal', :'bara', 'ucty', '[{"account_id": "K114-KB-PA7", "iban": "CZ0001140000000000000007"}]'::jsonb))
returning id as c_h_kb_odp \gset
-- KB účtu PA, souhlas dal Pavel sám (schvaluje jen na PA) — a souhlas
-- někoho, kdo do firmy nepatří (třeba odešel a integrace.manage nemá).
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB PA Pavel', 'vyzaduje_pozornost', :'u_h_pa_pavel',
  jsonb_build_object('souhlas_dal', :'pavel', 'ucty', '[{"account_id": "K114-KB-PA8", "iban": "CZ0001140000000000000008"}]'::jsonb))
returning id as c_h_pavel \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB PA cizí souhlas', 'vyzaduje_pozornost', :'u_h_pa_cizi',
  jsonb_build_object('souhlas_dal', :'cizi', 'ucty', '[{"account_id": "K114-KB-PA9", "iban": "CZ0001140000000000000009"}]'::jsonb))
returning id as c_h_cizi \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'enablebanking', 'zakaznicky', 'Krok114 12h EB PA', 'pripojeno', :'u_h_pa_eb',
  '{"aspsp": "Krok114 banka", "account_uid": "K114-EB-PA"}'::jsonb)
returning id as c_h_eb \gset
-- Salt Edge firmy: spojení zapsal podepsaný webhook.
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'saltedge', 'zakaznicky', 'Krok114 12h SE firma', 'pripojeno', :'u_h_firma_se',
  '{"connection_id": "K114-SE-SPOJENI", "consent_id": "K114-SE-SOUHLAS", "account_id": "K114-SE-FIRMA"}'::jsonb)
returning id as c_h_se \gset
-- Firemní připojení s uloženým přístupem k bance, na prázdný firemní účet.
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id)
values (:'firma', 'banka', 'fio', 'zakaznicky', 'Krok114 12h Fio firma', 'pripojeno', :'u_h_odp')
returning id as c_h_odp \gset
insert into public.integrace_tajemstvi (pripojeni_id, tenant_id, sifra, otisk)
values (:'c_h_odp', :'firma', 'k114-sifra', 'k114-otisk');
-- Pokladna má v externi_ucet vlastní klíče — bankovní pravidla se jí netýkají.
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, externi_ucet)
values (:'firma', 'pokladna', 'krok114-pokladna-h', 'zakaznicky', 'Krok114 12h pokladna', 'pripojeno',
  '{"account_id": "K114-POS-1"}'::jsonb)
returning id as c_h_pos \gset

-- Služba (service_role: synchronizace, webhook Salt Edge) spoušť nehlídá —
-- zapisuje spojení i vybraný účet a stav připojení dál.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12h firemní služba', 'banka') returning id as u_h_sluzba \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'saltedge', 'zakaznicky', 'Krok114 12h SE služba', 'pripojuje_se', :'u_h_sluzba', '{}'::jsonb)
returning id as c_h_sluzba \gset
set role service_role;
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'pripojeno', externi_ucet = externi_ucet || '{"connection_id": "K114-SE-SLUZBA", "consent_id": "K114-SE-SLUZBA-S", "account_id": "K114-SE-SLUZBA-A"}'::jsonb where id = %L$s$, :'c_h_sluzba')) as v \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"connection_id": "K114-SE-SLUZBA-2", "account_id": "K114-SE-SLUZBA-A2"}'::jsonb, stav = 'odpojeno', odpojeno_kdy = now() where id = %L$s$, :'c_h_sluzba')) as v2 \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'pripojeno', odpojeno_kdy = null where id = %L$s$, :'c_h_sluzba')) as v3 \gset
reset role;
select pg_temp.check('služba — service_role — spojení i vybraný účet zapíše a změní a odpojené připojení zapne; spoušť ji nehlídá — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v' = '1' and :'v2' = '1' and :'v3' = '1'
  and (select (externi_ucet ->> 'connection_id') || '|' || (externi_ucet ->> 'account_id') || '|' || stav
         from public.integrace_pripojeni where id = :'c_h_sluzba') = 'K114-SE-SLUZBA-2|K114-SE-SLUZBA-A2|pripojeno');

set role authenticated;
select set_config('test.user_id', :'pavel', false);
select pg_temp.check('Pavel schvaluje jen na PA: připojení účtu PA nepřepne na bankovní účet firmy ani v čekajícím bankovní účet nevybere — 42501',
  pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_id": "K114-KB-FIRMA"}'::jsonb where id = %L$s$, :'c_h_pa'),
                         '42501', 'banku k platebnímu účtu nepřipojuje')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', externi_ucet = externi_ucet || '{"account_id": "K114-KB-PA2"}'::jsonb where id = %L$s$, :'c_h_ceka'),
                             '42501', 'nevybírá v něm bankovní účet')
  and (select externi_ucet ->> 'account_id' from public.integrace_pripojeni where id = :'c_h_pa') = 'K114-KB-PA'
  and (select externi_ucet ->> 'account_id' from public.integrace_pripojeni where id = :'c_h_ceka') is null);
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára bez práva schvalovat: bankovní účet připojení PA nezmění ani nesmaže, u KB ani Enable Banking — 42501, čte dál svůj',
  pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_id": "K114-KB-FIRMA"}'::jsonb where id = %L$s$, :'c_h_pa'),
                         '42501', 'Bankovní účet připojení nejde změnit')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet - 'account_id' where id = %L$s$, :'c_h_pa'),
                             '42501', 'Bankovní účet připojení nejde změnit')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_uid": "K114-EB-FIRMA"}'::jsonb where id = %L$s$, :'c_h_eb'),
                             '42501', 'Bankovní účet připojení nejde změnit')
  and (select externi_ucet ->> 'account_id' from public.integrace_pripojeni where id = :'c_h_pa') = 'K114-KB-PA'
  and (select externi_ucet ->> 'account_uid' from public.integrace_pripojeni where id = :'c_h_eb') = 'K114-EB-PA');
-- Kontrola 2. 12., nález 2: první výběr z prázdného šel přímým zápisem
-- (PATCH přes REST) — i bankovní účet firmy ze souhlasu, který dal
-- někdo jiný. Teď ho přímý zápis bez app.smi_udelit_schvalovani
-- nevybere vůbec, ani ze souhlasu, který dal sám (14e).
select pg_temp.check('Bára bez práva schvalovat: v čekajícím připojení PA bankovní účet přímým zápisem nevybere — ani účet firmy, ani volný, ani u Enable Banking ze svého souhlasu — 42501',
  pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', externi_ucet = externi_ucet || '{"account_id": "K114-KB-FIRMA"}'::jsonb where id = %L$s$, :'c_h_ceka'),
                         '42501', 'se přímým zápisem nevybírá')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_id": "K114-KB-PA2"}'::jsonb where id = %L$s$, :'c_h_ceka'),
                             '42501', 'se přímým zápisem nevybírá')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_uid": "K114-EB-PA2"}'::jsonb where id = %L$s$, :'c_h_eb_ceka'),
                             '42501', 'se přímým zápisem nevybírá')
  and (select coalesce(externi_ucet ->> 'account_id', '—') || '|' || stav from public.integrace_pripojeni where id = :'c_h_ceka') = '—|vyzaduje_pozornost'
  and (select externi_ucet ->> 'account_uid' from public.integrace_pripojeni where id = :'c_h_eb_ceka') is null);
select pg_temp.check('Bára: seznam účtů ze souhlasu, IBAN, měnu ani kdo souhlas dal přímým zápisem nezmění ani nesmaže a připojení s nimi nezaloží — 42501',
  pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || jsonb_build_object('souhlas_dal', %L::text) where id = %L$s$, :'bara', :'c_h_ceka'),
                         '42501', 'nejde přímým zápisem změnit')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet - 'souhlas_dal' where id = %L$s$, :'c_h_ceka'),
                             '42501', 'nejde přímým zápisem změnit')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"ucty": [{"account_id": "K114-KB-FIRMA"}]}'::jsonb where id = %L$s$, :'c_h_ceka'),
                             '42501', 'nejde přímým zápisem změnit')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"iban": "CZ0001140000000000000001"}'::jsonb where id = %L$s$, :'c_h_pa'),
                             '42501', 'nejde přímým zápisem změnit')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"mena": "EUR"}'::jsonb where id = %L$s$, :'c_h_pa'),
                             '42501', 'nejde přímým zápisem změnit')
  and pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB se souhlasem', 'pripojuje_se', %L, jsonb_build_object('souhlas_dal', %L::text))$s$, :'firma', :'u_h_pa_se2', :'bara'),
                             '42501', 's prázdnou bankovní stranou')
  and pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB se seznamem', 'pripojuje_se', %L, '{"ucty": [{"account_id": "K114-KB-FIRMA"}]}'::jsonb)$s$, :'firma', :'u_h_pa_se2'),
                             '42501', 's prázdnou bankovní stranou')
  and (select externi_ucet ->> 'souhlas_dal' from public.integrace_pripojeni where id = :'c_h_ceka') = :'luk'
  and (select coalesce(externi_ucet ->> 'mena', '—') || '|' || (externi_ucet ->> 'iban') from public.integrace_pripojeni where id = :'c_h_pa') = '—|CZ0001140000000000000002'
  and not exists (select 1 from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_se2'));
-- Kontrola 2. 12., nález 0: Bára přepsala poskytovatele firemního
-- připojení (saltedge → jiný), webhook ho pak nepoznal jako známé
-- spojení. Jiný poskytovatel = jiný konektor a jiné klíče — přihlášený
-- ho nezmění nikdo, ani majitel. Oblast hlídá krok 1.
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set poskytovatel = 'kb_adaa' where id = %L$s$, :'c_h_se'),
                              '42501', 'Poskytovatele připojení banky nejde změnit') as v \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set poskytovatel = 'saltedge' where id = %L$s$, :'c_h_ceka'),
                              '42501', 'Poskytovatele připojení banky nejde změnit') as v2 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set oblast = 'pokladna' where id = %L$s$, :'c_h_se'),
                              '42501', 'Oblast bankovního připojení nejde změnit') as v3 \gset
select set_config('test.user_id', :'pavel', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set poskytovatel = 'kb_adaa' where id = %L$s$, :'c_h_se'),
                              '42501', 'Poskytovatele připojení banky nejde změnit') as v4 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set oblast = 'pokladna' where id = %L$s$, :'c_h_se'),
                              '42501', 'Oblast bankovního připojení nejde změnit') as v5 \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set poskytovatel = 'kb_adaa' where id = %L$s$, :'c_h_se'),
                              '42501', 'Poskytovatele připojení banky nejde změnit') as v6 \gset
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára, Pavel ani majitelka poskytovatele připojení banky nezmění a Bára s Pavlem ani oblast — 42501 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5' || ' / ' || :'v6',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean and :'v5'::boolean and :'v6'::boolean
  and (select poskytovatel || '|' || oblast from public.integrace_pripojeni where id = :'c_h_se') = 'saltedge|banka'
  and (select poskytovatel from public.integrace_pripojeni where id = :'c_h_ceka') = 'kb_adaa');
select pg_temp.check('Bára: připojení Salt Edge s kopií spojení a účtu firmy nezaloží — 42501, ani jen s vybraným účtem',
  pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'saltedge', 'zakaznicky', 'Krok114 12h SE kopie', 'pripojeno', %L,
              '{"connection_id": "K114-SE-SPOJENI", "consent_id": "K114-SE-SOUHLAS", "account_id": "K114-SE-FIRMA"}'::jsonb)$s$, :'firma', :'u_h_pa_se'),
                         '42501', 'Spojení s bankou zapisuje jen návrat z banky')
  and pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB s účtem', 'pripojuje_se', %L, '{"account_id": "K114-KB-FIRMA"}'::jsonb)$s$, :'firma', :'u_h_pa_se'),
                             '42501', 's prázdnou bankovní stranou')
  and pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'enablebanking', 'zakaznicky', 'Krok114 12h EB s účtem', 'pripojuje_se', %L, '{"account_uid": "K114-EB-FIRMA"}'::jsonb)$s$, :'firma', :'u_h_pa_se'),
                             '42501', 's prázdnou bankovní stranou')
  and not exists (select 1 from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_se'));
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'saltedge', 'zakaznicky', 'Krok114 12h SE PA', 'pripojuje_se', %L, '{"provider_code": "k114_banka"}'::jsonb)$s$,
    :'firma', :'u_h_pa_se')) as v \gset
reset role;
select id as c_h_se_pa from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_se' \gset
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára: čekající připojení Salt Edge k účtu PA založí — otázka 168; spojení s bankou do něj nedopíše — 42501, connection_id ani consent_id',
  :'v'::boolean
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', externi_ucet = externi_ucet || '{"connection_id": "K114-SE-SPOJENI"}'::jsonb where id = %L$s$, :'c_h_se_pa'),
                             '42501', 'Spojení s bankou zapisuje jen návrat z banky')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"consent_id": "K114-SE-SOUHLAS"}'::jsonb where id = %L$s$, :'c_h_se_pa'),
                             '42501', 'Spojení s bankou zapisuje jen návrat z banky')
  and (select externi_ucet from public.integrace_pripojeni where id = :'c_h_se_pa') = '{"provider_code": "k114_banka"}'::jsonb);
select set_config('test.user_id', :'luk', false);
select pg_temp.check('Lukáš s limitem: bankovní účet připojení PA nezmění — 42501, udělovat schvalování nesmí',
  pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_id": "K114-KB-FIRMA"}'::jsonb where id = %L$s$, :'c_h_pa'),
                         '42501', 'Bankovní účet připojení nejde změnit'));
reset role;
select set_config('test.user_id', '', false);

-- Cesty appky, které dál projdou (14d, 14e; otázky 168 a 170): správce
-- integrací bez práva schvalovat založí čekající připojení k účtu PA
-- s prázdnou bankovní stranou; návrat z banky jako služba zapíše souhlas
-- (seznam účtů, kdo souhlas dal, platnost); bankovní účet pak vybere
-- funkce vybrat_bankovni_ucet za toho, kdo souhlas dal — jen ze seznamu
-- a jen nečtený jiným živým připojením. Provozní klíče (platnost
-- souhlasu, postup stahování) mění appka dál; pokladna má vlastní klíče.
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB Báry', 'pripojuje_se', %L, '{"prostredi": "sandbox", "pokus": "k114-pokus"}'::jsonb)$s$,
    :'firma', :'u_h_pa_bara')) as v \gset
reset role;
select id as c_h_bara from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_bara' \gset
set role service_role;
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni
    set stav = 'vyzaduje_pozornost',
        externi_ucet = externi_ucet || jsonb_build_object('client_id', 'k114-klient', 'souhlas_do', '2027-12-02', 'souhlas_dal', %L::text, 'ucty',
          '[{"account_id": "K114-KB-PA4", "iban": "CZ0001140000000000000004", "mena": "CZK", "nazev": "PA 4"}, {"account_id": "K114-KB-FIRMA", "iban": "CZ0001140000000000000001"}]'::jsonb)
  where id = %L$s$, :'bara', :'c_h_bara')) as v2 \gset
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_bara', 'K114-KB-FIRMA'),
                              '23505', 'už čte jiné živé připojení') as v3 \gset
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_bara', 'K114-KB-CIZI'),
                              '23514', 'Vyberte účet ze seznamu') as v4 \gset
select pg_temp.hodnota(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_bara', 'K114-KB-PA4')) as v5 \gset
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_bara', 'K114-KB-PA4'),
                              '23514', 'už je u tohoto připojení vybraný') as v6 \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"souhlas_do": "2028-01-01", "stazeno_do": "2026-12-01"}'::jsonb where id = %L$s$, :'c_h_bara')) as v7 \gset
select set_config('test.user_id', :'pavel', false);
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_id": "K114-POS-2"}'::jsonb where id = %L$s$, :'c_h_pos')) as v8 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Bára: KB k účtu PA založí, souhlas zapíše služba a bankovní účet vybere funkcí — firmy ne 23505, mimo seznam ne 23514, svůj jednou; provoz mění dál — otázky 168 a 170 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5' || ' / ' || :'v6' || ' / ' || :'v7',
  :'v'::boolean and :'v2' = '1' and :'v3'::boolean and :'v4'::boolean and :'v5' = 'pripojeno' and :'v6'::boolean and :'v7' = '1'
  and (select concat_ws('|', externi_ucet ->> 'account_id', externi_ucet ->> 'iban', externi_ucet ->> 'mena', externi_ucet ->> 'nazev_uctu',
                        externi_ucet ->> 'souhlas_do', externi_ucet ->> 'stazeno_do', stav)
         from public.integrace_pripojeni where id = :'c_h_bara')
      = 'K114-KB-PA4|CZ0001140000000000000004|CZK|PA 4|2028-01-01|2026-12-01|pripojeno');
select pg_temp.check('pokladna: bankovní pravidla se jí netýkají — Pavel v ní účet změní — naměřeno: ' || :'v8',
  :'v8' = '1'
  and (select externi_ucet ->> 'account_id' from public.integrace_pripojeni where id = :'c_h_pos') = 'K114-POS-2');

-- Salt Edge: spojení zapisuje jen podepsaný webhook (služba) a jen do
-- připojení, které ho už zná (otázka 169) — tady ho služba zapíše
-- přímo. Bankovní účet v něm vybere jen app.smi_udelit_schvalovani:
-- Salt Edge zaznamenaný souhlas nemá a funkce ho nevybírá.
set role service_role;
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'pripojeno', externi_ucet = externi_ucet || '{"connection_id": "K114-SE-SPOJENI-PA"}'::jsonb where id = %L$s$, :'c_h_se_pa')) as v \gset
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_id": "K114-SE-PA"}'::jsonb where id = %L$s$, :'c_h_se_pa'),
                              '42501', 'se přímým zápisem nevybírá') as v2 \gset
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_se_pa', 'K114-SE-PA'),
                              '23514', 'takhle nevybírá') as v3 \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_id": "K114-SE-PA"}'::jsonb where id = %L$s$, :'c_h_se_pa')) as v4 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Salt Edge: účet po spojení Bára nevybere přímým zápisem (42501) ani funkcí (23514), majitelka ano — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v' = '1' and :'v2'::boolean and :'v3'::boolean and :'v4' = '1'
  and (select externi_ucet ->> 'account_id' from public.integrace_pripojeni where id = :'c_h_se_pa') = 'K114-SE-PA');

-- Výběr funkcí odmítne (14e; kontrola 2. 12., nález 2): souhlas v bance
-- dal někdo jiný; kdo schvaluje jen na pobočkách, ani ze svého souhlasu;
-- kdo do firmy nepatří, ani se svým souhlasem; odpojené připojení.
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_ceka', 'K114-KB-FIRMA'),
                              '42501', 'souhlas v bance tu dal někdo jiný') as v \gset
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_ceka', 'K114-KB-PA2'),
                              '42501', 'souhlas v bance tu dal někdo jiný') as v2 \gset
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_kb_odp', 'K114-KB-PA7'),
                              '23514', 'Připojení je odpojené') as v3 \gset
select set_config('test.user_id', :'pavel', false);
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_pavel', 'K114-KB-PA8'),
                              '42501', 'banku k platebnímu účtu nepřipojuje') as v4 \gset
select set_config('test.user_id', :'cizi', false);
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_cizi', 'K114-KB-PA9'),
                              '42501', 'Nemáte oprávnění spravovat') as v5 \gset
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma_b', :'c_h_ceka2', 'K114-KB-PA3'),
                              '42501', 'Nemáte oprávnění spravovat') as v6 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('výběr funkcí: Bára ze souhlasu Lukáše ne, Pavel jen na PA ne ani ze svého, kdo do firmy nepatří ne ani se svým — 42501; odpojené ne — 23514 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5' || ' / ' || :'v6',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean and :'v5'::boolean and :'v6'::boolean
  and (select count(*) from public.integrace_pripojeni
        where id in (:'c_h_ceka', :'c_h_ceka2', :'c_h_kb_odp', :'c_h_pavel', :'c_h_cizi') and externi_ucet ->> 'account_id' is not null) = 0);

set role authenticated;
select set_config('test.user_id', :'luk', false);
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_ceka', 'K114-KB-FIRMA'),
                              '23505', 'už čte jiné živé připojení') as v \gset
select pg_temp.hodnota(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_ceka', 'K114-KB-PA2')) as v2 \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.hodnota(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_ceka2', 'K114-KB-PA3')) as v3 \gset
select set_config('test.user_id', :'bara', false);
select pg_temp.hodnota(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_eb_ceka', 'K114-EB-PA2')) as v4 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('výběr funkcí projde: Lukáš ze svého souhlasu (účet firmy ne — 23505), majitelka z cizího, Bára u Enable Banking ze svého — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v'::boolean and :'v2' = 'pripojeno' and :'v3' = 'pripojeno' and :'v4' = 'pripojeno'
  and (select concat_ws('|', externi_ucet ->> 'account_id', externi_ucet ->> 'iban', externi_ucet ->> 'mena', externi_ucet ->> 'nazev_uctu', stav)
         from public.integrace_pripojeni where id = :'c_h_ceka') = 'K114-KB-PA2|CZ0001140000000000000003|CZK|PA 2|pripojeno'
  and (select concat_ws('|', externi_ucet ->> 'account_id', externi_ucet ->> 'iban', stav)
         from public.integrace_pripojeni where id = :'c_h_ceka2') = 'K114-KB-PA3|CZ0001140000000000000006|pripojeno'
  and (select concat_ws('|', externi_ucet ->> 'account_uid', externi_ucet ->> 'iban', stav)
         from public.integrace_pripojeni where id = :'c_h_eb_ceka') = 'K114-EB-PA2|CZ0001140000000000000005|pripojeno');

-- Jeden bankovní účet — jedno živé připojení firmy (14d, otázka 172):
-- pro každého, i majitele a službu. Stejný klíč účtu u stejného
-- poskytovatele, nebo stejný IBAN se stejnou měnou u kteréhokoli.
-- Služba připojení nezakládá (service_role má na tabulce jen select
-- a update) — zakládá tu superuživatel, mění service_role.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB druhé', 'pripojeno', %L, '{"account_id": "K114-KB-PA"}'::jsonb)$s$, :'firma', :'u_h_pa_dup'),
                              '23505', 'už čte jiné živé připojení') as v \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'enablebanking', 'zakaznicky', 'Krok114 12h EB druhé', 'pripojeno', %L, '{"account_uid": "K114-EB-PA"}'::jsonb)$s$, :'firma', :'u_h_pa_dup'),
                              '23505', 'už čte jiné živé připojení') as v2 \gset
select pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'enablebanking', 'zakaznicky', 'Krok114 12h EB týž IBAN', 'pripojeno', %L, '{"account_uid": "K114-EB-JINY", "iban": " cz00 0114 0000 0000 0000 0002 "}'::jsonb)$s$, :'firma', :'u_h_pa_dup'),
                              '23505', 'už čte jiné živé připojení') as v3 \gset
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, odpojeno_kdy, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB druhé odpojené', 'odpojeno', now(), %L, '{"account_id": "K114-KB-PA"}'::jsonb)$s$, :'firma', :'u_h_pa_dup')) as v4 \gset
select id as c_h_dup_odp from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_dup' and odpojeno_kdy is not null \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', odpojeno_kdy = null where id = %L$s$, :'c_h_dup_odp'),
                              '23505', 'už čte jiné živé připojení') as v5 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'enablebanking', 'zakaznicky', 'Krok114 12h EB týž IBAN v eurech', 'pripojeno', %L, '{"account_uid": "K114-EB-EUR", "iban": "CZ0001140000000000000002", "mena": "EUR"}'::jsonb)$s$, :'firma', :'u_h_pa_dup')) as v6 \gset
select id as c_h_dup_eur from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_dup' and odpojeno_kdy is null \gset
set role service_role;
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_uid": "K114-EB-PA"}'::jsonb where id = %L$s$, :'c_h_dup_eur'),
                              '23505', 'už čte jiné živé připojení') as v7 \gset
reset role;
select pg_temp.check('jeden bankovní účet čte nejvýš jedno živé připojení: majitelka ani služba druhé nezaloží, nezapne ani na něj nepřepne — 23505; odpojené a jiná měna projdou — otázka 172 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5' || ' / ' || :'v6' || ' / ' || :'v7',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean and :'v5'::boolean and :'v6'::boolean and :'v7'::boolean
  and (select string_agg(stav || ':' || coalesce(externi_ucet ->> 'account_id', externi_ucet ->> 'account_uid'), ',' order by stav)
         from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_dup') = 'odpojeno:K114-KB-PA,pripojeno:K114-EB-EUR');

set role authenticated;
select set_config('test.user_id', :'nina', false);
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_id": "K114-KB-PA-NOVY"}'::jsonb where id = %L$s$, :'c_h_pa')) as v \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_id": "K114-KB-PA"}'::jsonb where id = %L$s$, :'c_h_pa')) as v2 \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"consent_id": "K114-SE-SOUHLAS-2"}'::jsonb where id = %L$s$, :'c_h_se')) as v3 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Nina bez limitu a majitelka bankovní stranu připojení změní — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v' = '1' and :'v2' = '1' and :'v3' = '1'
  and (select externi_ucet ->> 'account_id' from public.integrace_pripojeni where id = :'c_h_pa') = 'K114-KB-PA'
  and (select externi_ucet ->> 'consent_id' from public.integrace_pripojeni where id = :'c_h_se') = 'K114-SE-SOUHLAS-2');

-- Kontrola 2. 12., nálezy 1 a 3: Bára odpojila firemní Salt Edge přímým
-- zápisem a webhook pak „známé spojení" hledal jen mezi neodpojenými —
-- spojení firmy přidělil jejímu čekajícímu připojení PA. Webhook teď
-- čekajícím připojením spojení nepřiděluje vůbec (otázka 169, zkouší
-- scripts/finance-banka-strana.test.mjs). Databáze k tomu: přihlášený
-- spojení do čekajícího připojení nezapíše, z odpojeného ho nesmaže
-- a odpojené nezapne.
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'odpojeno', odpojeno_kdy = now() where id = %L$s$, :'c_h_se')) as v \gset
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'saltedge', 'zakaznicky', 'Krok114 12h SE PA 2', 'pripojuje_se', %L, '{"provider_code": "k114_banka"}'::jsonb)$s$,
    :'firma', :'u_h_pa_se2')) as v2 \gset
reset role;
select id as c_h_se_pa2 from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_se2' and odpojeno_kdy is null \gset
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', externi_ucet = externi_ucet || '{"connection_id": "K114-SE-SPOJENI", "consent_id": "K114-SE-SOUHLAS-2"}'::jsonb where id = %L$s$, :'c_h_se_pa2'),
                              '42501', 'Spojení s bankou zapisuje jen návrat z banky') as v3 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet - 'connection_id' where id = %L$s$, :'c_h_se'),
                              '42501', 'Spojení s bankou zapisuje jen návrat z banky') as v4 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', odpojeno_kdy = null where id = %L$s$, :'c_h_se'),
                              '42501', 'Odpojené připojení banky nejde znovu zapnout') as v5 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Bára firemní Salt Edge odpojí, ale jeho spojení do nového čekajícího připojení PA nezapíše, z odpojeného ho nesmaže a odpojené nezapne — 42501 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5',
  :'v' = '1' and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean and :'v5'::boolean
  and (select (externi_ucet ->> 'connection_id') || '|' || stav from public.integrace_pripojeni where id = :'c_h_se') = 'K114-SE-SPOJENI|odpojeno'
  and (select externi_ucet::text || '|' || stav from public.integrace_pripojeni where id = :'c_h_se_pa2') = '{"provider_code": "k114_banka"}|pripojuje_se');

-- Opětovné zapnutí odpojeného připojení. Bára odpojí přímým zápisem
-- (tajemství zůstane — maže ho jen RPC), prázdný firemní účet přesune na
-- PA (otázka 167) a připojení zapnout nesmí: banka by s uloženým
-- přístupem plnila účet pobočky.
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'odpojeno', odpojeno_kdy = now() where id = %L$s$, :'c_h_odp')) as v \gset
select pg_temp.zmeneno(format('update public.platebni_ucty set branch_id = %L where id = %L', :'pa', :'u_h_odp')) as v2 \gset
select pg_temp.check('Bára: odpojené připojení znovu nezapne stavem ani časem odpojení — 42501; účet přesunutý na PA tak banka neplní',
  :'v' = '1' and :'v2' = '1'
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', odpojeno_kdy = null where id = %L$s$, :'c_h_odp'),
                             '42501', 'Odpojené připojení banky nejde znovu zapnout')
  and pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set odpojeno_kdy = null where id = %L', :'c_h_odp'),
                             '42501', 'Odpojené připojení banky nejde znovu zapnout')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'chyba' where id = %L$s$, :'c_h_odp'),
                             '42501', 'Odpojené připojení banky nejde znovu zapnout')
  and (select stav || '|' || (odpojeno_kdy is not null)::text from public.integrace_pripojeni where id = :'c_h_odp') = 'odpojeno|true');
select set_config('test.user_id', :'pavel', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', odpojeno_kdy = null where id = %L$s$, :'c_h_odp'),
                              '42501', 'banku k platebnímu účtu nepřipojuje') as v \gset
select set_config('test.user_id', :'luk', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', odpojeno_kdy = null where id = %L$s$, :'c_h_odp'),
                              '42501', 'Odpojené připojení banky nejde znovu zapnout') as v2 \gset
select pg_temp.check('Pavel ani Lukáš odpojené připojení nezapnou — 42501 — naměřeno: ' || :'v' || ' / ' || :'v2',
  :'v'::boolean and :'v2'::boolean
  and (select stav from public.integrace_pripojeni where id = :'c_h_odp') = 'odpojeno');
select set_config('test.user_id', :'maj', false);
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'pripojeno', odpojeno_kdy = null where id = %L$s$, :'c_h_odp')) as v \gset
reset role;
select set_config('test.user_id', '', false);
-- Služba (tady superuživatel) mění stav i bankovní stranu dál.
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'chyba', externi_ucet = externi_ucet || '{"account_id": "K114-KB-PA-SLUZBA", "stazeno_do": "2026-12-01"}'::jsonb where id = %L$s$, :'c_h_pa')) as v2 \gset
select pg_temp.check('majitelka odpojené připojení s uloženým přístupem zapne; služba mění stav i bankovní účet dál — naměřeno: ' || :'v' || ' / ' || :'v2',
  :'v' = '1' and :'v2' = '1'
  and exists (select 1 from public.integrace_tajemstvi where pripojeni_id = :'c_h_odp')
  and (select app.pripojeni_je_zive(stav, odpojeno_kdy) from public.integrace_pripojeni where id = :'c_h_odp')
  and (select externi_ucet ->> 'account_id' || '|' || stav from public.integrace_pripojeni where id = :'c_h_pa') = 'K114-KB-PA-SLUZBA|chyba');

-- Kontrola 2. 12., kolo 4: bankovní stranu připojení zapisuje jen server.
-- Kdo smí vybrat bankovní účet funkcí (14e): integrace.manage k pobočce
-- připojení, čtení Financí nestačí. Iva spravuje integrace jen na PA
-- (členství pobočky, výjimka integrace.manage) a schvalovat nesmí; Vít
-- čte Finance a schvaluje s limitem, integrace nespravuje.
\set iva 11140000-0000-0000-0000-00000000000a
insert into auth.users (id, email, raw_user_meta_data)
values (:'iva', 'iva114@foodtab.cz', '{"full_name":"Iva Stočtrnáctá"}');
insert into public.employees (tenant_id, branch_id, user_id, full_name, employment_type)
values (:'firma', :'pa', :'iva', 'Iva Stočtrnáctá', 'hpp') returning id as e_iva \gset
insert into public.memberships (tenant_id, user_id, role_id, scope, status)
values (:'firma', :'iva', null, 'branch', 'active');
insert into public.membership_branches (membership_id, branch_id)
select m.id, :'pa'::uuid from public.memberships m where m.tenant_id = :'firma' and m.user_id = :'iva';
insert into public.employee_permissions (tenant_id, employee_id, permission_key, granted)
values (:'firma', :'e_iva', 'integrace.manage', true);
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA Ivy', 'banka') returning id as u_h_pa_iva \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA Víta', 'banka') returning id as u_h_pa_vit \gset
-- Připojení pobočky PA (branch_id) — souhlas dala Iva sama; souhlas
-- k druhému dal Vít (zapsal server jako služba).
insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', :'pa', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB PA Iva', 'vyzaduje_pozornost', :'u_h_pa_iva',
  jsonb_build_object('souhlas_dal', :'iva', 'zahajil', :'iva', 'ucty', '[{"account_id": "K114-KB-IVA", "iban": "CZ0001140000000000000010"}]'::jsonb))
returning id as c_h_iva \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB PA Vít', 'vyzaduje_pozornost', :'u_h_pa_vit',
  jsonb_build_object('souhlas_dal', :'vit', 'zahajil', :'vit', 'ucty', '[{"account_id": "K114-KB-VIT", "iban": "CZ0001140000000000000011"}]'::jsonb))
returning id as c_h_vit \gset
set role authenticated;
select set_config('test.user_id', :'iva', false);
select pg_temp.hodnota(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_iva', 'K114-KB-IVA')) as v \gset
select set_config('test.user_id', :'vit', false);
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_vit', 'K114-KB-VIT'),
                              '42501', 'Nemáte oprávnění spravovat') as v2 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('výběr funkcí: Iva se správou integrací jen na PA vybere v připojení pobočky PA ze svého souhlasu; Vít jen se čtením Financí ani ze svého ne — 42501 — naměřeno: '
    || :'v' || ' / ' || :'v2',
  :'v' = 'pripojeno' and :'v2'::boolean
  and (select externi_ucet ->> 'account_id' from public.integrace_pripojeni where id = :'c_h_iva') = 'K114-KB-IVA'
  and (select externi_ucet ->> 'account_id' from public.integrace_pripojeni where id = :'c_h_vit') is null);

-- Obdoba ucetKbJinde (14d, otázka 172) se ptá při založení, oživení
-- a při každé změně toho, co určuje bankovní účet — poskytovatel, klíč
-- účtu, IBAN (i odvozený z čísla účtu), měna —, i při prvním výběru jen
-- klíčem účtu. Jen v téže firmě a jen proti živým připojením.
set role service_role;
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"connection_id": "K114-SE-SPOJENI-PA2"}'::jsonb where id = %L$s$, :'c_h_se_pa2')) as v \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', externi_ucet = externi_ucet || '{"account_id": "K114-SE-SLUZBA-A2"}'::jsonb where id = %L$s$, :'c_h_se_pa2'),
                              '23505', 'už čte jiné živé připojení') as v2 \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'pripojeno', externi_ucet = externi_ucet || '{"account_id": "K114-SE-PA2"}'::jsonb where id = %L$s$, :'c_h_se_pa2')) as v3 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Salt Edge: majitelka při prvním výběru jen klíčem účtu nevybere účet, který čte jiné živé připojení — 23505; volný vybere — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v' = '1' and :'v2'::boolean and :'v3' = '1'
  and (select (externi_ucet ->> 'account_id') || '|' || stav from public.integrace_pripojeni where id = :'c_h_se_pa2') = 'K114-SE-PA2|pripojeno');

set role service_role;
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"iban": "CZ0001140000000000000003"}'::jsonb where id = %L$s$, :'c_h_ceka2'),
                              '23505', 'už čte jiné živé připojení') as v \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"mena": "czk"}'::jsonb where id = %L$s$, :'c_h_dup_eur'),
                              '23505', 'už čte jiné živé připojení') as v2 \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"stazeno_do": "2026-12-02"}'::jsonb where id = %L$s$, :'c_h_dup_eur')) as v3 \gset
reset role;
select pg_temp.check('služba: IBAN ani měnu připojení nepřepíše na bankovní účet, který čte jiné živé připojení — 23505; postup stahování mění dál — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v'::boolean and :'v2'::boolean and :'v3' = '1'
  and (select externi_ucet ->> 'iban' from public.integrace_pripojeni where id = :'c_h_ceka2') = 'CZ0001140000000000000006'
  and (select (externi_ucet ->> 'mena') || '|' || (externi_ucet ->> 'stazeno_do') from public.integrace_pripojeni where id = :'c_h_dup_eur') = 'EUR|2026-12-02');

insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA poskytovatel', 'banka') returning id as u_h_pa_posk \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'saltedge', 'zakaznicky', 'Krok114 12h SE poskytovatel', 'pripojeno', :'u_h_pa_posk',
  '{"connection_id": "K114-SE-POSK", "account_id": "K114-KB-PA2"}'::jsonb)
returning id as c_h_posk \gset
set role service_role;
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set poskytovatel = 'kb_adaa' where id = %L$s$, :'c_h_posk'),
                              '23505', 'už čte jiné živé připojení') as v \gset
reset role;
select pg_temp.check('služba: připojení nepřepne na poskytovatele, u kterého týž klíč účtu čte jiné živé připojení — 23505 — naměřeno: ' || :'v',
  :'v'::boolean
  and (select poskytovatel from public.integrace_pripojeni where id = :'c_h_posk') = 'saltedge');

insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma_b', null, 'Krok114 12h firma B', 'banka') returning id as u_h_b \gset
set role authenticated;
select set_config('test.user_id', :'cizi', false);
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB firmy B', 'pripojeno', %L, '{"account_id": "K114-KB-FIRMA", "iban": "CZ0001140000000000000001"}'::jsonb)$s$,
    :'firma_b', :'u_h_b')) as v \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Bohdan ve firmě B připojí týž klíč účtu i IBAN, který čte připojení firmy A — obdoba se ptá jen v téže firmě — naměřeno: ' || :'v',
  :'v'::boolean
  and exists (select 1 from public.integrace_pripojeni
               where tenant_id = :'firma_b' and platebni_ucet_id = :'u_h_b' and externi_ucet ->> 'account_id' = 'K114-KB-FIRMA'));

-- Po odpojení zabírá bankovní účet jen živé připojení: K114-KB-PA čte
-- už jen odpojené „KB druhé odpojené", K114-SE-FIRMA odpojený Salt Edge firmy.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA znovu KB', 'banka') returning id as u_h_pa_znovu \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12h firemní znovu SE', 'banka') returning id as u_h_znovu_se \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'saltedge', 'zakaznicky', 'Krok114 12h SE znovu', 'pripojuje_se', :'u_h_znovu_se', '{}'::jsonb)
returning id as c_h_znovu_se \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB znovu', 'pripojeno', %L, '{"account_id": "K114-KB-PA"}'::jsonb)$s$,
    :'firma', :'u_h_pa_znovu')) as v \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'pripojeno', externi_ucet = externi_ucet || '{"connection_id": "K114-SE-SPOJENI-3", "account_id": "K114-SE-FIRMA"}'::jsonb where id = %L$s$, :'c_h_znovu_se')) as v2 \gset
reset role;
select pg_temp.check('po odpojení: majitelka připojí týž bankovní účet nově a služba ho vybere v čekajícím — odpojené připojení účet nezabírá — naměřeno: '
    || :'v' || ' / ' || :'v2',
  :'v'::boolean and :'v2' = '1'
  and (select count(*) from public.integrace_pripojeni
        where tenant_id = :'firma' and externi_ucet ->> 'account_id' = 'K114-KB-PA' and app.pripojeni_je_zive(stav, odpojeno_kdy)) = 1
  and (select (externi_ucet ->> 'account_id') || '|' || stav from public.integrace_pripojeni where id = :'c_h_znovu_se') = 'K114-SE-FIRMA|pripojeno');

-- Tvar připojení, které zakládá přihlášený bez app.smi_udelit_schvalovani:
-- prázdná bankovní strana — bez klíče účtu, čísla účtu Fio, seznamu
-- účtů, IBAN, měny, kdo souhlas dal a kdo pokus zahájil (14d, otázka 171).
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA Fio', 'banka') returning id as u_h_pa_fio \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA Fio 2', 'banka') returning id as u_h_pa_fio2 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12h PA KB jako Fio', 'banka') returning id as u_h_pa_kbfio \gset
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára: připojení banky nezaloží ani jen s měnou, IBAN, číslem účtu Fio nebo s tím, kdo pokus zahájil — 42501, zakládá se s prázdnou bankovní stranou',
  pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'fio', 'zakaznicky', 'Krok114 12h Fio s měnou', 'pripojuje_se', %L, '{"mena": "CZK"}'::jsonb)$s$, :'firma', :'u_h_pa_fio'),
                         '42501', 's prázdnou bankovní stranou')
  and pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'fio', 'zakaznicky', 'Krok114 12h Fio s IBAN', 'pripojuje_se', %L, '{"iban": "CZ6508000000192000145399"}'::jsonb)$s$, :'firma', :'u_h_pa_fio'),
                             '42501', 's prázdnou bankovní stranou')
  and pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'fio', 'zakaznicky', 'Krok114 12h Fio s číslem účtu', 'pripojeno', %L, '{"cislo_uctu": "19-2000145399", "kod_banky": "0800"}'::jsonb)$s$, :'firma', :'u_h_pa_fio'),
                             '42501', 's prázdnou bankovní stranou')
  and pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB se zahajitelem', 'pripojuje_se', %L, jsonb_build_object('pokus', 'k114-cizi-pokus', 'zahajil', %L::text))$s$, :'firma', :'u_h_pa_fio', :'luk'),
                             '42501', 's prázdnou bankovní stranou')
  and not exists (select 1 from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_fio'));

-- Fio (14f, otázka 174): Bára založí čekající připojení s prázdnou
-- stranou, server ověří token u Fio a jako služba doplní číslo účtu,
-- měnu, kdo token vložil, stav a token v jedné transakci.
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'fio', 'zakaznicky', 'Krok114 12h Fio PA', 'pripojuje_se', %L, '{}'::jsonb)$s$, :'firma', :'u_h_pa_fio')) as v \gset
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'fio', 'zakaznicky', 'Krok114 12h Fio PA 2', 'pripojuje_se', %L, '{}'::jsonb)$s$, :'firma', :'u_h_pa_fio2')) as v2 \gset
reset role;
select set_config('test.user_id', '', false);
select id as c_h_fio from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_fio' \gset
select id as c_h_fio2 from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_fio2' \gset
set role service_role;
select pg_temp.hodnota(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_h_fio', :'bara', ' 19-2000145399 ', '0800', 'czk', 'k114-fio-sifra', 'k114-fio-otisk')) as v3 \gset
reset role;
select pg_temp.check('Fio: Bára založí čekající připojení s prázdnou stranou, server po ověření tokenu doplní číslo účtu, měnu, kdo token vložil, stav a přístup — otázka 174 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v'::boolean and :'v2'::boolean and :'v3' = 'pripojeno'
  and (select concat_ws('|', externi_ucet ->> 'cislo_uctu', externi_ucet ->> 'kod_banky', externi_ucet ->> 'mena',
                        (externi_ucet ->> 'souhlas_dal') = :'bara', (externi_ucet ->> 'zahajil') = :'bara', stav,
                        app.schvalovani_iban_banky(externi_ucet))
         from public.integrace_pripojeni where id = :'c_h_fio') = '19-2000145399|0800|CZK|t|t|pripojeno|CZ6508000000192000145399'
  and (select sifra || '|' || otisk from public.integrace_tajemstvi where pripojeni_id = :'c_h_fio') = 'k114-fio-sifra|k114-fio-otisk');

set role service_role;
select pg_temp.spadne_hlaskou(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_h_fio2', :'bara', '19-2000145399', '0800', 'CZK', 'k114-fio2-sifra', 'k114-fio2-otisk'),
                              '23505', 'už čte jiné živé připojení') as v \gset
select pg_temp.spadne_hlaskou(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_h_fio', :'bara', '2600000000', '2010', 'CZK', 'k114-fio3-sifra', 'k114-fio3-otisk'),
                              '23514', 'už účet má') as v2 \gset
select pg_temp.spadne_hlaskou(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_h_bara', :'bara', '2600000000', '2010', 'CZK', 'k114-fio4-sifra', 'k114-fio4-otisk'),
                              '23514', 'neexistuje nebo je odpojené') as v3 \gset
reset role;
select pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12h KB týž účet jako Fio', 'pripojeno', %L, '{"account_id": "K114-KB-FIO", "iban": "cz65 0800 0000 1920 0014 5399"}'::jsonb)$s$,
    :'firma', :'u_h_pa_kbfio'),
                              '23505', 'už čte jiné živé připojení') as v4 \gset
select pg_temp.check('Fio: druhé připojení k témuž účtu server nedokončí a KB s IBAN, který odpovídá číslu účtu Fio, nevznikne — 23505 podle IBAN odvozeného z čísla účtu; hotové Fio ani KB server jako Fio nepřepíše — 23514 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean
  and (select externi_ucet::text || '|' || stav from public.integrace_pripojeni where id = :'c_h_fio2') = '{}|pripojuje_se'
  and not exists (select 1 from public.integrace_tajemstvi where pripojeni_id in (:'c_h_fio2', :'c_h_bara'))
  and (select (c.externi_ucet ->> 'cislo_uctu') || '|' || t.sifra
         from public.integrace_pripojeni c join public.integrace_tajemstvi t on t.pripojeni_id = c.id
        where c.id = :'c_h_fio') = '19-2000145399|k114-fio-sifra'
  and not exists (select 1 from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_h_pa_kbfio'));

-- Přístup k bance (14f, otázka 175): RPC integrace_uloz_tajemstvi ho
-- přihlášenému neuloží ani nepřepíše, i majiteli — ukládá ho jen server
-- (banka_uloz_tajemstvi) po ověření u banky. Pokladna beze změny.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format('select app.integrace_uloz_tajemstvi(%L, %L, %L)', :'c_h_fio', 'k114-podvrh', 'k114-podvrh'),
                              '42501', 'Přístup k bance ukládá jen server') as v \gset
select pg_temp.projde(format('select app.integrace_uloz_tajemstvi(%L, %L, %L)', :'c_h_pos', 'k114-pos-sifra', 'k114-pos-otisk')) as v2 \gset
select set_config('test.user_id', :'bara', false);
select pg_temp.spadne_hlaskou(format('select app.integrace_uloz_tajemstvi(%L, %L, %L)', :'c_h_fio2', 'k114-podvrh', 'k114-podvrh'),
                              '42501', 'Přístup k bance ukládá jen server') as v3 \gset
select set_config('test.user_id', :'pavel', false);
select pg_temp.spadne_hlaskou(format('select app.integrace_uloz_tajemstvi(%L, %L, %L)', :'c_h_odp', 'k114-podvrh', 'k114-podvrh'),
                              '42501', 'Přístup k bance ukládá jen server') as v4 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přístup k bance: majitelka, Bára ani Pavel ho přes RPC neuloží ani nepřepíší — 42501; u pokladny majitelka ano — otázka 175 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean
  and (select sifra from public.integrace_tajemstvi where pripojeni_id = :'c_h_fio') = 'k114-fio-sifra'
  and not exists (select 1 from public.integrace_tajemstvi where pripojeni_id = :'c_h_fio2')
  and (select sifra from public.integrace_tajemstvi where pripojeni_id = :'c_h_odp') = 'k114-sifra'
  and (select sifra from public.integrace_tajemstvi where pripojeni_id = :'c_h_pos') = 'k114-pos-sifra');
set role service_role;
select pg_temp.spadne_hlaskou(format('select public.banka_uloz_tajemstvi(%L, %L, %L, %L, %L)', :'firma', :'c_h_kb_odp', :'maj', 'k114-x', 'k114-x'),
                              '23514', 'nejde uložit') as v \gset
select pg_temp.spadne_hlaskou(format('select public.banka_uloz_tajemstvi(%L, %L, %L, %L, %L)', :'firma', :'c_h_pos', :'maj', 'k114-x', 'k114-x'),
                              '23514', 'nejde uložit') as v2 \gset
select pg_temp.spadne_hlaskou(format('select public.banka_uloz_tajemstvi(%L, %L, %L, %L, %L)', :'firma_b', :'c_h_fio', :'maj', 'k114-x', 'k114-x'),
                              '23514', 'nejde uložit') as v3 \gset
reset role;
select pg_temp.check('služba: přístup k bance uloží jen k živému bankovnímu připojení dané firmy — k odpojenému, pokladně ani pod cizí firmou ne — 23514 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean
  and not exists (select 1 from public.integrace_tajemstvi where pripojeni_id = :'c_h_kb_odp')
  and (select sifra from public.integrace_tajemstvi where pripojeni_id = :'c_h_pos') = 'k114-pos-sifra'
  and (select sifra from public.integrace_tajemstvi where pripojeni_id = :'c_h_fio') = 'k114-fio-sifra');

-- Kdo pokus zahájil (zahajil) zapisuje jen server — na něm stojí vazba
-- návratu z banky na zahajitele (otázka 176).
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.check('Bára: kdo pokus zahájil, přímým zápisem nezapíše, nezmění ani nesmaže — 42501, zapisuje ho jen server',
  pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || jsonb_build_object('zahajil', %L::text) where id = %L$s$, :'bara', :'c_h_fio2'),
                         '42501', 'kdo pokus zahájil')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || jsonb_build_object('zahajil', %L::text) where id = %L$s$, :'luk', :'c_h_fio'),
                             '42501', 'kdo pokus zahájil')
  and pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet - 'zahajil' where id = %L$s$, :'c_h_fio'),
                             '42501', 'kdo pokus zahájil')
  and (select externi_ucet ->> 'zahajil' from public.integrace_pripojeni where id = :'c_h_fio') = :'bara'
  and (select externi_ucet::text from public.integrace_pripojeni where id = :'c_h_fio2') = '{}');
reset role;
select set_config('test.user_id', '', false);

-- 12i. Kontrola 3. 12. (kolo 5). Totožnost připojení, půlka odpojení,
-- správce integrací jedné pobočky, IBAN z čísla účtu.
--
-- Totožnost: podle id připojení server hledá uložený přístup a dokončuje
-- návrat z banky. Bára by přehozením id dvou připojení dostala přístup
-- (nebo souhlas) určený firemnímu účtu do připojení účtu PA. Dvě id se
-- přehazují i jedním příkazem — tam cizí klíč tajemství nepomůže.
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set id = gen_random_uuid() where id = %L', :'c_h_fio2'),
                              '42501', 'Identifikátor ani firmu připojení nejde změnit') as v \gset
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set id = case when id = %1$L then gen_random_uuid() else %1$L::uuid end where id in (%1$L, %2$L)', :'c_h_fio', :'c_h_odp'),
                              '42501', 'Identifikátor ani firmu připojení nejde změnit') as v2 \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set id = gen_random_uuid() where id = %L', :'c_h_fio2'),
                              '42501', 'Identifikátor ani firmu připojení nejde změnit') as v3 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set id = gen_random_uuid() where id = %L', :'c_h_fio2'),
                              '42501', 'Identifikátor ani firmu připojení nejde změnit') as v4 \gset
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set id = gen_random_uuid() where id = %L', :'c_h_pos'),
                              '42501', 'Identifikátor ani firmu připojení nejde změnit') as v5 \gset
reset role;
select pg_temp.check('id připojení nezmění Bára, majitelka ani služba — čekajícího, pokladny, ani dvou s uloženým přístupem jedním příkazem — 42501 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean and :'v5'::boolean
  and (select platebni_ucet_id from public.integrace_pripojeni where id = :'c_h_fio2') = :'u_h_pa_fio2'
  and (select string_agg(c.platebni_ucet_id::text || t.sifra, ',' order by t.sifra)
         from public.integrace_pripojeni c join public.integrace_tajemstvi t on t.pripojeni_id = c.id
        where c.id in (:'c_h_fio', :'c_h_odp')) = :'u_h_pa_fio' || 'k114-fio-sifra,' || :'u_h_odp' || 'k114-sifra');
set role service_role;
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set tenant_id = %L where id = %L', :'firma_b', :'c_h_pos'),
                              '42501', 'Identifikátor ani firmu připojení nejde změnit') as v \gset
reset role;
select pg_temp.check('připojení nepřejde do jiné firmy, ani jako služba — 42501 — naměřeno: ' || :'v',
  :'v'::boolean and (select tenant_id from public.integrace_pripojeni where id = :'c_h_pos') = :'firma');
select pg_temp.check('katalog: totožnost připojení hlídá zapnutá spoušť nad id a firmou, bez podmínky',
  (select string_agg(a.attname::text, ',' order by a.attname)
     from pg_trigger t join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any (t.tgattr::int2[])
    where t.tgrelid = 'public.integrace_pripojeni'::regclass
      and t.tgfoid = 'app.hlida_totoznost_pripojeni()'::regprocedure
      and t.tgenabled <> 'D' and t.tgqual is null and t.tgtype & 2 = 2) = 'id,tenant_id'
  and not has_function_privilege('authenticated', 'app.hlida_totoznost_pripojeni()', 'execute'));

-- Odpojení je stav i čas odpojení (otázka 178). Pozdní zápis
-- synchronizace, která začala před odpojením, měnil jen stav: připojení
-- pak appka neukázala ani nestahovala, ale jeho bankovní účet už nešel
-- připojit znovu (kontrola 3. 12., nález 3).
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12i PA pozdní zápis', 'banka') returning id as u_i_pozde \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12i KB pozdní zápis', 'pripojeno', :'u_i_pozde', '{"account_id": "K114-KB-POZDE"}'::jsonb)
returning id as c_i_pozde \gset
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set odpojeno_kdy = now() where id = %L', :'c_i_pozde'),
                              '23514', 'odpojuje i zapíná celé') as v \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'odpojeno' where id = %L$s$, :'c_i_pozde'),
                              '23514', 'odpojuje i zapíná celé') as v2 \gset
select pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, odpojeno_kdy, platebni_ucet_id)
    values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12i KB půlka', 'pripojuje_se', now(), %L)$s$, :'firma', :'u_h_pa_kbfio'),
                              '23514', 'odpojuje i zapíná celé') as v3 \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'odpojeno', odpojeno_kdy = now() where id = %L$s$, :'c_i_pozde')) as v4 \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set odpojeno_kdy = null where id = %L', :'c_i_pozde'),
                              '23514', 'odpojuje i zapíná celé') as v5 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('odpojení banky jen napůl přihlášený nezapíše: Bára ani jen čas, ani jen stav, ani nové připojení, majitelka odpojené jen časem nezapne — 23514; celé odpojení Báře projde — otázka 178 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4' = '1' and :'v5'::boolean
  and (select stav || '|' || (odpojeno_kdy is not null)::text from public.integrace_pripojeni where id = :'c_i_pozde') = 'odpojeno|true'
  and not exists (select 1 from public.integrace_pripojeni where platebni_ucet_id = :'u_h_pa_kbfio'));
set role service_role;
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', posledni_sync_kdy = now(), posledni_chyba = null where id = %L$s$, :'c_i_pozde'),
                              '23514', 'odpojuje i zapíná celé') as v \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'vyzaduje_pozornost' where id = %L$s$, :'c_i_pozde'),
                              '23514', 'odpojuje i zapíná celé') as v2 \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'pripojeno' where id = %L and odpojeno_kdy is null$s$, :'c_i_pozde')) as v3 \gset
reset role;
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12i KB znovu', 'pripojeno', %L, '{"account_id": "K114-KB-POZDE"}'::jsonb)$s$, :'firma', :'u_i_pozde')) as v4 \gset
select pg_temp.check('pozdní zápis synchronizace odpojené připojení neoživí: služba jen stavem ne — 23514 —, s podmínkou na neodpojené 0 řádků; týž bankovní účet jde připojit znovu — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v'::boolean and :'v2'::boolean and :'v3' = '0' and :'v4'::boolean
  and (select stav from public.integrace_pripojeni where id = :'c_i_pozde') = 'odpojeno'
  and (select count(*) from public.integrace_pripojeni
        where tenant_id = :'firma' and externi_ucet ->> 'account_id' = 'K114-KB-POZDE' and app.pripojeni_je_zive(stav, odpojeno_kdy)) = 1);

-- Řádek odpojený jen napůl z doby před migrací (spoušť vypnutá jen na
-- jeho vytvoření): doplnit na celé odpojení jde a účet se tím uvolní.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12i PA napůl', 'banka') returning id as u_i_pul \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12i KB napůl', 'pripojeno', :'u_i_pul', '{"account_id": "K114-KB-PUL"}'::jsonb)
returning id as c_i_pul \gset
alter table public.integrace_pripojeni disable trigger trg_schvalovani_cil_pripojeni;
update public.integrace_pripojeni set odpojeno_kdy = now() where id = :'c_i_pul';
alter table public.integrace_pripojeni enable trigger trg_schvalovani_cil_pripojeni;
select app.pripojeni_je_zive(stav, odpojeno_kdy) as v from public.integrace_pripojeni where id = :'c_i_pul' \gset
set role service_role;
select pg_temp.projde(format($s$update public.integrace_pripojeni set stav = 'odpojeno' where id = %L$s$, :'c_i_pul')) as v2 \gset
reset role;
select pg_temp.check('připojení odpojené napůl z doby před migrací jde doplnit na celé odpojení a bankovní účet přestane zabírat — otázka 178 — naměřeno: '
    || :'v' || ' / ' || :'v2',
  :'v'::boolean and :'v2'::boolean
  and (select not app.pripojeni_je_zive(stav, odpojeno_kdy) from public.integrace_pripojeni where id = :'c_i_pul')
  and (select tgenabled = 'O' from pg_trigger where tgname = 'trg_schvalovani_cil_pripojeni' and tgrelid = 'public.integrace_pripojeni'::regclass));

-- Správce integrací jedné pobočky (Iva, integrace.manage jen na PA).
-- Appka zakládá připojení za celou firmu, přes REST ale Iva založí
-- připojení POBOČKY (branch_id) — pravidla 14d a 14f platí i pro ně.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12i PA Ivy 2', 'banka') returning id as u_i_iva \gset
set role authenticated;
select set_config('test.user_id', :'iva', false);
select pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, %L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12i Iva souhlas', 'vyzaduje_pozornost', %L,
            jsonb_build_object('souhlas_dal', %L::text, 'ucty', '[{"account_id": "K114-KB-CIZI-PA"}]'::jsonb))$s$, :'firma', :'pa', :'u_i_iva', :'iva'),
                              '42501', 's prázdnou bankovní stranou') as v \gset
select pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, %L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12i Iva účet', 'pripojeno', %L, '{"account_id": "K114-KB-CIZI-PA"}'::jsonb)$s$, :'firma', :'pa', :'u_i_iva'),
                              '42501', 's prázdnou bankovní stranou') as v2 \gset
select pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, %L, 'banka', 'saltedge', 'zakaznicky', 'Krok114 12i Iva spojení', 'pripojeno', %L, '{"connection_id": "K114-SE-SPOJENI-3"}'::jsonb)$s$, :'firma', :'pa', :'u_i_iva'),
                              '42501', 'Spojení s bankou zapisuje jen návrat z banky') as v3 \gset
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, %L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12i Iva čeká', 'pripojuje_se', %L, '{"prostredi": "sandbox"}'::jsonb)$s$, :'firma', :'pa', :'u_i_iva')) as v4 \gset
reset role;
select set_config('test.user_id', '', false);
select id as c_i_iva from public.integrace_pripojeni where tenant_id = :'firma' and platebni_ucet_id = :'u_i_iva' \gset
select pg_temp.check('Iva jen na PA: připojení pobočky se souhlasem, bankovním účtem ani spojením nezaloží — 42501; s prázdnou bankovní stranou ano — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean
  and (select string_agg(nazev || externi_ucet::text, ',') from public.integrace_pripojeni where platebni_ucet_id = :'u_i_iva')
      = 'Krok114 12i Iva čeká{"prostredi": "sandbox"}');
set role authenticated;
select set_config('test.user_id', :'iva', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"ucty": [{"account_id": "K114-KB-CIZI-PA"}]}'::jsonb where id = %L$s$, :'c_i_iva'),
                              '42501', 'nejde přímým zápisem změnit') as v \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || jsonb_build_object('souhlas_dal', %L::text) where id = %L$s$, :'iva', :'c_i_iva'),
                              '42501', 'nejde přímým zápisem změnit') as v2 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || jsonb_build_object('zahajil', %L::text) where id = %L$s$, :'iva', :'c_i_iva'),
                              '42501', 'nejde přímým zápisem změnit') as v3 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'pripojeno', externi_ucet = externi_ucet || '{"account_id": "K114-KB-CIZI-PA"}'::jsonb where id = %L$s$, :'c_i_iva'),
                              '42501', 'se přímým zápisem nevybírá') as v4 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"account_id": "K114-KB-CIZI-PA"}'::jsonb where id = %L$s$, :'c_h_iva'),
                              '42501', 'Bankovní účet připojení nejde změnit') as v5 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'odpojeno', odpojeno_kdy = now() where id = %1$L; update public.integrace_pripojeni set stav = 'pripojeno', odpojeno_kdy = null where id = %1$L$s$, :'c_h_iva'),
                              '42501', 'Odpojené připojení banky nejde znovu zapnout') as v6 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Iva jen na PA: v připojení pobočky seznam účtů, souhlas, zahajitele ani bankovní účet nezapíše, vybraný nezmění a odpojené nezapne — 42501 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5' || ' / ' || :'v6',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean and :'v5'::boolean and :'v6'::boolean
  and (select externi_ucet::text || stav from public.integrace_pripojeni where id = :'c_i_iva') = '{"prostredi": "sandbox"}pripojuje_se'
  and (select (externi_ucet ->> 'account_id') || stav from public.integrace_pripojeni where id = :'c_h_iva') = 'K114-KB-IVApripojeno');
set role authenticated;
select set_config('test.user_id', :'iva', false);
select pg_temp.spadne_hlaskou(format('select app.integrace_uloz_tajemstvi(%L, %L, %L)', :'c_h_iva', 'k114-podvrh', 'k114-podvrh'),
                              '42501', 'Přístup k bance ukládá jen server') as v \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přístup k bance: Iva jen na PA ho k připojení pobočky přes RPC neuloží — 42501 — naměřeno: ' || :'v',
  :'v'::boolean and not exists (select 1 from public.integrace_tajemstvi where pripojeni_id = :'c_h_iva'));

-- IBAN z českého čísla účtu a kódu banky proti pevným hodnotám (ISO
-- 13616): bez předčíslí, s předčíslím, kontrolní číslice pod 10, uložený
-- IBAN má přednost, neplatné = NULL. Fio IBAN neukládá — obdoba se
-- o něj opírá (otázka 172).
select pg_temp.check('IBAN banky podle čísla účtu: bez předčíslí, s předčíslím, kontrolní číslice pod 10, uložený má přednost, neplatné nic — naměřeno: ' || m.v,
  m.v = 'CZ2820100000002600000001|CZ6508000000192000145399|CZ0620100000002600000106|CZ6508000000192000145399|—|—|—|—')
  from (select concat_ws('|',
          coalesce(app.schvalovani_iban_banky('{"cislo_uctu": "2600000001", "kod_banky": "2010"}'), '—'),
          coalesce(app.schvalovani_iban_banky('{"cislo_uctu": "19-2000145399", "kod_banky": "0800"}'), '—'),
          coalesce(app.schvalovani_iban_banky('{"cislo_uctu": "2600000106", "kod_banky": "2010"}'), '—'),
          coalesce(app.schvalovani_iban_banky('{"iban": "cz65 0800 0000 1920 0014 5399", "cislo_uctu": "2600000001", "kod_banky": "2010"}'), '—'),
          coalesce(app.schvalovani_iban_banky('{"cislo_uctu": "2600000001"}'), '—'),
          coalesce(app.schvalovani_iban_banky('{"cislo_uctu": "26000000011", "kod_banky": "2010"}'), '—'),
          coalesce(app.schvalovani_iban_banky('{"cislo_uctu": "účet 1", "kod_banky": "2010"}'), '—'),
          coalesce(app.schvalovani_iban_banky('{}'), '—')) as v) m;

-- Fio, server: dva různé účty bez předčíslí se oba dokončí; bez čísla
-- účtu ne; připojení, které už má jen číslo, kód banky nebo měnu, server
-- nepřepíše. Audit říká, kdo přístup vložil.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12i PA Fio 3', 'banka') returning id as u_i_fio3 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12i PA Fio 4', 'banka') returning id as u_i_fio4 \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id)
values (:'firma', 'banka', 'fio', 'zakaznicky', 'Krok114 12i Fio 3', 'pripojuje_se', :'u_i_fio3') returning id as c_i_fio3 \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'fio', 'zakaznicky', 'Krok114 12i Fio 4', 'pripojuje_se', :'u_i_fio4', '{"cislo_uctu": "2600000009"}'::jsonb) returning id as c_i_fio4 \gset
set role service_role;
select pg_temp.spadne_hlaskou(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_h_fio2', :'bara', '  ', '2010', 'CZK', 'k114-x', 'k114-x'), '23514', 'nevrátilo číslo účtu') as v \gset
select pg_temp.spadne_hlaskou(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_h_fio2', :'bara', '2600000001', '', 'CZK', 'k114-x', 'k114-x'), '23514', 'nevrátilo číslo účtu') as v2 \gset
select pg_temp.hodnota(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_h_fio2', :'bara', '2600000001', '2010', 'CZK', 'k114-fio5-sifra', 'k114-fio5-otisk')) as v3 \gset
select pg_temp.hodnota(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_i_fio3', :'luk', '2600000002', '2010', 'CZK', 'k114-fio6-sifra', 'k114-fio6-otisk')) as v4 \gset
reset role;
select pg_temp.check('Fio: dva různé účty bez předčíslí server dokončí oba, bez čísla účtu nebo kódu banky žádný — 23514 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v'::boolean and :'v2'::boolean and :'v3' = 'pripojeno' and :'v4' = 'pripojeno'
  and (select string_agg(externi_ucet ->> 'cislo_uctu', ',' order by externi_ucet ->> 'cislo_uctu')
         from public.integrace_pripojeni where id in (:'c_h_fio2', :'c_i_fio3')) = '2600000001,2600000002');
select pg_temp.check('audit přístupu k bance říká, kdo ho vložil: Bára a Lukáš, otisk ano, šifra ne',
  (select string_agg((after ->> 'kdo') || '|' || (after ->> 'otisk'), ',' order by after ->> 'otisk')
     from public.audit_log
    where action = 'finance.klic_ulozen' and entity_id in (:'c_h_fio2', :'c_i_fio3'))
    = :'bara' || '|k114-fio5-otisk,' || :'luk' || '|k114-fio6-otisk'
  and not exists (select 1 from public.audit_log
                   where action = 'finance.klic_ulozen' and entity_id in (:'c_h_fio2', :'c_i_fio3') and after::text like '%sifra%'));
set role service_role;
select pg_temp.spadne_hlaskou(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_i_fio4', :'bara', '2600000003', '2010', 'CZK', 'k114-x', 'k114-x'), '23514', 'už účet má') as v \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = '{"kod_banky": "2010"}'::jsonb where id = %L$s$, :'c_i_fio4')) as v2 \gset
select pg_temp.spadne_hlaskou(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_i_fio4', :'bara', '2600000003', '2010', 'CZK', 'k114-x', 'k114-x'), '23514', 'už účet má') as v3 \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = '{"mena": "CZK"}'::jsonb where id = %L$s$, :'c_i_fio4')) as v4 \gset
select pg_temp.spadne_hlaskou(format('select public.banka_dokoncit_fio(%L, %L, %L, %L, %L, %L, %L, %L)',
  :'firma', :'c_i_fio4', :'bara', '2600000003', '2010', 'CZK', 'k114-x', 'k114-x'), '23514', 'už účet má') as v5 \gset
reset role;
select pg_temp.check('Fio: připojení, které má jen číslo účtu, jen kód banky nebo jen měnu, server nedokončí — 23514, přístup neuloží — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5',
  :'v'::boolean and :'v2' = '1' and :'v3'::boolean and :'v4' = '1' and :'v5'::boolean
  and (select externi_ucet::text || stav from public.integrace_pripojeni where id = :'c_i_fio4') = '{"mena": "CZK"}pripojuje_se'
  and not exists (select 1 from public.integrace_tajemstvi where pripojeni_id = :'c_i_fio4'));

-- Druhý výběr funkcí nejde ani u Enable Banking (klíč account_uid).
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_h_eb_ceka', 'K114-EB-PA2'),
                              '23514', 'už je u tohoto připojení vybraný') as v \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('výběr funkcí: Bára u Enable Banking podruhé nevybere — 23514, bankovní účet už vybraný je — naměřeno: ' || :'v',
  :'v'::boolean and (select externi_ucet ->> 'account_uid' from public.integrace_pripojeni where id = :'c_h_eb_ceka') = 'K114-EB-PA2');

-- Spouště BEFORE téže tabulky běží podle jména, typ name řadí jako C.
-- Spoušť cíle musí být poslední, ať se chyba dat ohlásí dřív než právo.
select pg_temp.check('katalog: spoušť cíle připojení rozhoduje s právy volajícího, je zapnutá a běží až po kontrole firmy a vypnutého účtu',
  not (select prosecdef from pg_proc where oid = 'app.integrace_pripojeni_hlida_cil_schvalovani()'::regprocedure)
  and exists (select 1 from pg_trigger
               where tgrelid = 'public.integrace_pripojeni'::regclass
                 and tgfoid = 'app.integrace_pripojeni_hlida_cil_schvalovani()'::regprocedure
                 and not tgisinternal and tgenabled <> 'D')
  and (select t.tgfoid from pg_trigger t
        where t.tgrelid = 'public.integrace_pripojeni'::regclass and not t.tgisinternal and t.tgtype & 2 = 2
        order by t.tgname desc limit 1) = 'app.integrace_pripojeni_hlida_cil_schvalovani()'::regprocedure
  and not has_function_privilege('authenticated', 'app.integrace_pripojeni_hlida_cil_schvalovani()', 'execute')
  and not has_function_privilege('anon', 'app.schvalovani_ucet_ma_zive_pripojeni(uuid, uuid)', 'execute'));
select pg_temp.check('katalog: spoušť cíle připojení hlídá cíl, bankovní stranu, poskytovatele i opětovné zapnutí, živost a obdobu čtou obaly s právy vlastníka — naměřeno: '
    || coalesce((select string_agg(a.attname::text, ',' order by a.attname)
                   from pg_trigger t join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any (t.tgattr::int2[])
                  where t.tgrelid = 'public.integrace_pripojeni'::regclass and t.tgname = 'trg_schvalovani_cil_pripojeni'), '—'),
  (select string_agg(a.attname::text, ',' order by a.attname)
     from pg_trigger t join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any (t.tgattr::int2[])
    where t.tgrelid = 'public.integrace_pripojeni'::regclass and t.tgname = 'trg_schvalovani_cil_pripojeni')
    = 'externi_ucet,odpojeno_kdy,platebni_ucet_id,poskytovatel,stav'
  and (select prosecdef from pg_proc where oid = 'app.schvalovani_pripojeni_zive(text, timestamptz)'::regprocedure)
  and has_function_privilege('authenticated', 'app.schvalovani_pripojeni_zive(text, timestamptz)', 'execute')
  and not has_function_privilege('anon', 'app.schvalovani_pripojeni_zive(text, timestamptz)', 'execute')
  and not has_function_privilege('anon', 'app.schvalovani_klic_banky(jsonb, text)', 'execute')
  and (select prosecdef from pg_proc where oid = 'app.bankovni_ucet_cte_jine_pripojeni(uuid, uuid, text, text, timestamptz, jsonb)'::regprocedure)
  and has_function_privilege('authenticated', 'app.bankovni_ucet_cte_jine_pripojeni(uuid, uuid, text, text, timestamptz, jsonb)', 'execute')
  and has_function_privilege('service_role', 'app.bankovni_ucet_cte_jine_pripojeni(uuid, uuid, text, text, timestamptz, jsonb)', 'execute')
  and not has_function_privilege('anon', 'app.bankovni_ucet_cte_jine_pripojeni(uuid, uuid, text, text, timestamptz, jsonb)', 'execute'));
select pg_temp.check('katalog: vybrat_bankovni_ucet rozhoduje s právy vlastníka a pevnou cestou, volá ji jen přihlášený — anon ani služba ne',
  (select prosecdef from pg_proc where oid = 'app.vybrat_bankovni_ucet(uuid, uuid, text)'::regprocedure)
  and (select array_to_string(proconfig, ',') from pg_proc where oid = 'app.vybrat_bankovni_ucet(uuid, uuid, text)'::regprocedure) like 'search_path=%'
  and not (select prosecdef from pg_proc where oid = 'public.vybrat_bankovni_ucet(uuid, uuid, text)'::regprocedure)
  and has_function_privilege('authenticated', 'public.vybrat_bankovni_ucet(uuid, uuid, text)', 'execute')
  and has_function_privilege('authenticated', 'app.vybrat_bankovni_ucet(uuid, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.vybrat_bankovni_ucet(uuid, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'app.vybrat_bankovni_ucet(uuid, uuid, text)', 'execute')
  and not has_function_privilege('service_role', 'public.vybrat_bankovni_ucet(uuid, uuid, text)', 'execute'));
select pg_temp.check('katalog: přístup k bance a dokončení Fio zapisuje jen služba — banka_uloz_tajemstvi a banka_dokoncit_fio s právy vlastníka, obaly s právy volajícího, spustí je jen service_role, přihlášený ani anon ne; identitu účtu a IBAN spoušť spočítá i pod službou',
  (select prosecdef from pg_proc where oid = 'app.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text)'::regprocedure)
  and (select prosecdef from pg_proc where oid = 'app.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text)'::regprocedure)
  and not (select prosecdef from pg_proc where oid = 'public.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text)'::regprocedure)
  and not (select prosecdef from pg_proc where oid = 'public.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text)'::regprocedure)
  and has_function_privilege('service_role', 'public.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text)', 'execute')
  and has_function_privilege('service_role', 'public.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'app.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'app.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'app.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'app.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text)', 'execute')
  and not has_function_privilege('public', 'app.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text)', 'execute')
  and not has_function_privilege('public', 'app.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text)', 'execute')
  and has_function_privilege('service_role', 'app.schvalovani_ucet_banky(text, jsonb)', 'execute')
  and has_function_privilege('service_role', 'app.schvalovani_iban_banky(jsonb)', 'execute')
  and not has_function_privilege('anon', 'app.schvalovani_ucet_banky(text, jsonb)', 'execute')
  and not has_function_privilege('anon', 'app.schvalovani_iban_banky(jsonb)', 'execute'));

-- 12j. Kontrola 7. kola (7. 12. 2026). Pohyby z banky jen ze živého
-- připojení (nález 0), bankovní strana jako objekt a zámek firmy nad
-- jednoznačností účtu (nález 1), prázdná bankovní strana i u čekajícího
-- připojení (nález 6), spojení s bankou i při změně (nález 7), odpojení
-- celé i pro majitelku, při založení a pro službu (nález 9), firma
-- připojení ani pro majitelku dvou firem (nález 10).

-- Nález 0: synchronizace si přečte připojení a stahuje; mezitím ho Bára
-- odpojí a účet se přesune na pobočku. Pozdní zápis pohybů databáze
-- odmítne (importovat_vypis_banky, 14g), starou cestou služba nezapíše.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12j firemní KB', 'banka') returning id as u_j1 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12j firemní KB 2', 'banka') returning id as u_j2 \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12j KB', 'pripojeno', :'u_j1', '{"account_id": "K114-KB-J1"}'::jsonb)
returning id as c_j1 \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12j KB 2', 'pripojeno', :'u_j2', '{"account_id": "K114-KB-J2"}'::jsonb)
returning id as c_j2 \gset
select '[{"datum": "2034-02-03", "smer": "prijem", "castka_haleru": 12300, "mena": "CZK", "protistrana": "Krok114 12j", "protiucet": "", "vs": "", "poznamka": "", "externi_id": "k114-j-1"}]' as radky_j \gset
set role authenticated;
select set_config('test.user_id', :'bara', false);
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set stav = 'odpojeno', odpojeno_kdy = now() where id = %L$s$, :'c_j1')) as v0 \gset
reset role;
select set_config('test.user_id', '', false);
update public.platebni_ucty set branch_id = :'pa' where id = :'u_j1';
set role service_role;
select pg_temp.spadne_hlaskou(format('select * from public.importovat_vypis_banky(%L, %L, %L, %L, %L::jsonb)',
  :'c_j1', :'u_j1', 'k114-j1.json', 'k114-j1-hash', :'radky_j'), '23514', 'je odpojené nebo neexistuje') as v \gset
select pg_temp.spadne_hlaskou(format('select * from public.importovat_vypis_banky(%L, %L, %L, %L, %L::jsonb)',
  :'c_j2', :'u_j1', 'k114-j1b.json', 'k114-j1b-hash', :'radky_j'), '23514', 'míří na jiný platební účet') as v2 \gset
select pg_temp.spadne_hlaskou(format('select * from public.importovat_vypis_banky(%L, %L, %L, %L, %L::jsonb)',
  gen_random_uuid(), :'u_j2', 'k114-j1c.json', 'k114-j1c-hash', :'radky_j'), '23514', 'je odpojené nebo neexistuje') as v3 \gset
select pg_temp.hodnota(format('select pocet_novych from public.importovat_vypis_banky(%L, %L, %L, %L, %L::jsonb)',
  :'c_j2', :'u_j2', 'k114-j2.json', 'k114-j2-hash', :'radky_j')) as v4 \gset
reset role;
select pg_temp.check('pohyby z banky: k připojení odpojenému během stahování (účet mezitím na pobočce), k připojení, které míří na jiný účet, ani k neexistujícímu je služba nezapíše — 23514; k živému připojení jeho účtu ano — naměřeno: '
    || :'v0' || ' / ' || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v0' = '1' and :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4' = '1'
  and not exists (select 1 from public.transakce where ucet_id = :'u_j1')
  and not exists (select 1 from public.import_davky where tenant_id = :'firma' and soubor_hash in ('k114-j1-hash', 'k114-j1b-hash', 'k114-j1c-hash'))
  and (select count(*) from public.transakce where ucet_id = :'u_j2' and zdroj = 'banka_api' and externi_id = 'k114-j-1') = 1);

-- Zápis drží řádek připojení zamčený FOR SHARE do konce transakce:
-- odpojení (UPDATE stavu bere FOR NO KEY UPDATE), které přijde během
-- zápisu, počká, a přesun účtu pak platby vidí. Slabší FOR KEY SHARE se
-- s odpojením nesrazí — přesun účtu by zase proklouzl mezi zápis a jeho
-- potvrzení (kolo 7, nález 0, oprava 2). Souběh dvou spojení PGlite
-- nesimuluje, proto se DRUH zámku čte přímo z hlavičky řádku na stránce
-- (pageinspect, jen na dobu měření ve vlastním schématu; v obrazu
-- postgres:16 je, PGlite ho runner nahraje):
--   * xmax patří téhle transakci nebo její podtransakci (blok výjimek),
--     tedy id ne menší než txid_current() — bity zámku po dřívějších
--     transakcích na řádku zůstávají;
--   * t_infomask: LOCK_ONLY 0x0080 a oba bity KEYSHR 0x0010 + EXCL 0x0040
--     (= SHR_LOCK, FOR SHARE), ne MULTI 0x1000; FOR KEY SHARE má jen
--     0x0010, FOR UPDATE i FOR NO KEY UPDATE jen 0x0040;
--   * t_infomask2 bez KEYS_UPDATED 0x2000 (to nastaví FOR UPDATE).
-- Zápis volá service_role, hlavičku čte superuživatel (get_raw_page).
-- Měří se DVAKRÁT: v okamžiku, kdy zápis zakládá dávku (dočasná spoušť
-- BEFORE INSERT na import_davky čte hlavičku řádku připojení), a po
-- návratu funkce. Samotné měření po návratu prošlo i se zámkem vzatým až
-- PO zápisu (rozbití LATE ověřovatele kola 7, 8. 12.): odpojení během
-- zápisu by pak nečekalo. Co ani tohle nezměří: že zámek bere tentýž
-- příkaz, který čte stav připojení (stav přečtený bez zámku a zamčený až
-- těsně před zápisem nechá okno mezi čtením a zámkem), ani záložní
-- čtení bez zámku, když zámek nejde vzít (nowait, lock_timeout — rozbití
-- NOWF). To pozná jen souběh dvou spojení — otázka 179 (c), bod (5).
-- Zámek musí v obou chvílích i PLATIT: pg_xact_status(xmax) = 'in progress'.
-- Zámek vzatý v podtransakci, která se hned vrátí, nechá v hlavičce xmax
-- i bity FOR SHARE, ale nikoho nezdrží (rozbití SUBX ověřovatele kola 3,
-- 8. 12.).
create schema k114_stranky;
create extension pageinspect schema k114_stranky;
create function k114_stranky.stav_xmax(p_xmax text) returns text
language plpgsql security definer set search_path = '' as $f$
begin
  if p_xmax is null or p_xmax = '0' then
    return 'zadny';
  end if;
  -- xmax je 32bitové id; epochu bere z běžící transakce
  return coalesce(pg_catalog.pg_xact_status(
           (((pg_catalog.txid_current() >> 32) << 32) + p_xmax::bigint)::text::pg_catalog.xid8), 'null');
exception when others then
  return 'chyba ' || sqlstate;
end $f$;
create function k114_stranky.pri_zapisu() returns trigger
language plpgsql security definer set search_path = '' as $f$
declare
  v_xmax   text;
  v_blok   integer;
  v_lp     integer;
  v_maska  integer;
  v_maska2 integer;
begin
  if coalesce(current_setting('k114.pripojeni', true), '') = '' then
    return new;
  end if;
  select c.xmax::text, (c.ctid::text::point)[0]::integer, (c.ctid::text::point)[1]::integer
    into v_xmax, v_blok, v_lp
    from public.integrace_pripojeni c where c.id = current_setting('k114.pripojeni', true)::uuid;
  select h.t_infomask, h.t_infomask2 into v_maska, v_maska2
    from k114_stranky.heap_page_items(k114_stranky.get_raw_page('public.integrace_pripojeni', v_blok)) h
   where h.lp = v_lp;
  perform set_config('k114.pri_zapisu', coalesce(v_xmax, '-') || '|' || (txid_current() % 4294967296)::text
      || '|' || coalesce(v_maska::text, '-') || '|' || coalesce(v_maska2::text, '-')
      || '|' || k114_stranky.stav_xmax(v_xmax), false);
  return new;
end $f$;
create trigger k114_pri_zapisu before insert on public.import_davky
  for each row execute function k114_stranky.pri_zapisu();
create or replace function pg_temp.zamkne_pripojeni(p_pripojeni uuid, p_ucet uuid, p_hash text, p_radky jsonb)
returns text language plpgsql as $$
declare
  v_pred   text;
  v_po     text;
  v_blok   integer;
  v_lp     integer;
  v_maska  integer;
  v_maska2 integer;
  v_zapis  text;
begin
  select xmax::text into v_pred from public.integrace_pripojeni where id = p_pripojeni;
  perform set_config('k114.pri_zapisu', '', false);
  perform set_config('k114.pripojeni', p_pripojeni::text, false);
  set role service_role;
  perform * from public.importovat_vypis_banky(p_pripojeni, p_ucet, 'k114-zamek.json', p_hash, p_radky);
  reset role;
  perform set_config('k114.pripojeni', '', false);
  v_zapis := nullif(current_setting('k114.pri_zapisu', true), '');
  select xmax::text, (ctid::text::point)[0]::integer, (ctid::text::point)[1]::integer
    into v_po, v_blok, v_lp
    from public.integrace_pripojeni where id = p_pripojeni;
  select h.t_infomask, h.t_infomask2 into v_maska, v_maska2
    from k114_stranky.heap_page_items(k114_stranky.get_raw_page('public.integrace_pripojeni', v_blok)) h
   where h.lp = v_lp;
  return v_pred || '>' || v_po || '|' || (txid_current() % 4294967296)::text
      || '|' || coalesce(v_maska::text, '-') || '|' || coalesce(v_maska2::text, '-')
      || '|' || k114_stranky.stav_xmax(v_po)
      || '#' || coalesce(v_zapis, 'spoušť nespustila');
exception when others then
  perform set_config('k114.pripojeni', '', false);
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;
-- Totéž měření (stejná podmínka jako v kontrole níž) pro každého
-- poskytovatele, každý živý stav a každý režim — zámek závislý na
-- poskytovateli, stavu nebo režimu (rozbití POSK a STAVP ověřovatele kola
-- 3b, 8. 12.) by u jednoho zástupce prošel. Odmítnutí odpojeného (23514)
-- taky u každého poskytovatele a režimu. Celé v podtransakci, která se
-- na konci vrátí: nic z toho nezůstane ve sdílené databázi scénářů.
create or replace function pg_temp.zamek_ok(p text) returns boolean language plpgsql as $$
declare
  a text := split_part(p, '#', 1);
  b text := split_part(p, '#', 2);
begin
  return p ~ '^[0-9]+>[0-9]+[|][0-9]+[|][0-9]+[|][0-9]+[|]in progress#[0-9]+[|][0-9]+[|][0-9]+[|][0-9]+[|]in progress$'
    -- po návratu funkce (a)
    and split_part(split_part(a, '|', 1), '>', 2)::bigint >= split_part(a, '|', 2)::bigint
    and split_part(split_part(a, '|', 1), '>', 1) <> split_part(split_part(a, '|', 1), '>', 2)
    -- MULTI|LOCK_ONLY|EXCL|KEYSHR (0x10D0) → musí zbýt LOCK_ONLY|EXCL|KEYSHR (0x00D0)
    and (split_part(a, '|', 3)::integer & 4304) = 208
    -- KEYS_UPDATED (0x2000) v infomask2 nastaví jen FOR UPDATE
    and (split_part(a, '|', 4)::integer & 8192) = 0
    -- v okamžiku zápisu dávky (b): zámek už drží tahle transakce, týž druh
    and split_part(b, '|', 1)::bigint >= split_part(b, '|', 2)::bigint
    and split_part(b, '|', 1) <> split_part(split_part(a, '|', 1), '>', 1)
    and (split_part(b, '|', 3)::integer & 4304) = 208
    and (split_part(b, '|', 4)::integer & 8192) = 0;
exception when others then
  return false;
end $$;
create or replace function pg_temp.k114_zamky_vsude(p_firma uuid, p_radky jsonb) returns text language plpgsql as $$
declare
  r       record;
  v_u     uuid;
  v_c     uuid;
  v_v     text;
  v_ok    integer := 0;
  v_n     integer := 0;
  v_odm   integer := 0;
  v_odm_n integer := 0;
  v_zle   text := '';
begin
  begin
    for r in select p.posk, p.klic, st.stav, m.rezim
               from (values ('kb_adaa', 'account_id'), ('enablebanking', 'account_uid'),
                            ('saltedge', 'account_id'), ('fio', null)) p(posk, klic)
              cross join (values ('nepripojeno'), ('pripojuje_se'), ('pripojeno'), ('vyzaduje_pozornost'),
                                 ('chyba'), ('odpojeno')) st(stav)
              cross join (values ('zakaznicky'), ('csv'), ('demo')) m(rezim)
              order by 1, 3, 4
    loop
      v_n := v_n + 1;
      v_c := null;
      begin
        insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
        values (p_firma, null, 'Krok114 zámek ' || r.posk || ' ' || r.stav || ' ' || r.rezim, 'banka')
        returning id into v_u;
        -- „odpojeno“ bez času odpojení je podle app.pripojeni_je_zive živé
        insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
        values (p_firma, 'banka', r.posk, r.rezim, 'Krok114 zámek', r.stav, v_u,
                case when r.klic is null then '{}'::jsonb
                     else jsonb_build_object(r.klic, 'K114-ZAM-' || r.posk || '-' || r.stav || '-' || r.rezim) end)
        returning id into v_c;
        v_v := pg_temp.zamkne_pripojeni(v_c, v_u, 'k114-zamek-' || r.posk || '-' || r.stav || '-' || r.rezim, p_radky);
      exception when others then
        v_v := 'založení ' || sqlstate || ': ' || sqlerrm;
      end;
      if pg_temp.zamek_ok(v_v) then
        v_ok := v_ok + 1;
      else
        v_zle := v_zle || ' | ' || r.posk || '/' || r.stav || '/' || r.rezim || ' = ' || left(v_v, 100);
      end if;
      if r.stav = 'pripojeno' and v_c is not null then
        v_odm_n := v_odm_n + 1;
        begin
          update public.integrace_pripojeni set stav = 'odpojeno', odpojeno_kdy = now() where id = v_c;
          set role service_role;
          perform * from public.importovat_vypis_banky(v_c, v_u, 'k114-odpojene.json',
                                                       'k114-odpojene-' || r.posk || '-' || r.rezim, p_radky);
          v_zle := v_zle || ' | odpojené ' || r.posk || '/' || r.rezim || ' zapsalo';
        exception when check_violation then
          v_odm := v_odm + 1;
        when others then
          v_zle := v_zle || ' | odpojené ' || r.posk || '/' || r.rezim || ' ' || sqlstate;
        end;
        reset role;
      end if;
    end loop;
    raise exception 'k114-zpet:%', v_ok || '/' || v_n || ' odpojené ' || v_odm || '/' || v_odm_n || v_zle;
  exception when others then
    if sqlerrm like 'k114-zpet:%' then
      return substr(sqlerrm, length('k114-zpet:') + 1);
    end if;
    return 'chyba ' || sqlstate || ': ' || sqlerrm;
  end;
end $$;
select pg_temp.zamkne_pripojeni(:'c_j2', :'u_j2', 'k114-j-zamek-hash', :'radky_j') as v \gset
select pg_temp.k114_zamky_vsude(:'firma', :'radky_j') as v_vsude \gset
drop trigger k114_pri_zapisu on public.import_davky;
drop function k114_stranky.pri_zapisu();
drop function k114_stranky.stav_xmax(text);
drop extension pageinspect;
drop schema k114_stranky;
select pg_temp.check('pohyby z banky: zápis zamkne řádek připojení FOR SHARE (ne slabším KEY SHARE, se kterým odpojení nepočká, ani výhradně) už v okamžiku, kdy zakládá dávku, a drží ho do konce své transakce — zámek platí (transakce zámku běží, nepropadl s vrácenou podtransakcí) — u KB, Enable Banking, Salt Edge i Fio v každém živém stavu a režimu; odpojené odmítne u každého poskytovatele a režimu (23514) — naměřeno KB připojeno: po návratu xmax před > po | transakce | infomask | infomask2 | stav xmax # při zápisu dávky totéž; mřížka: '
    || :'v' || ' ; ' || :'v_vsude',
  pg_temp.zamek_ok(:'v')
  -- 4 poskytovatelé × 6 živých stavů × 3 režimy; odpojené 4 × 3
  and :'v_vsude' = '72/72 odpojené 12/12');

-- Odmítnout musí už FUNKCE (permission denied for function …), ne tabulka:
-- v PGlite service_role práva na tabulky nemá, takže holé „permission
-- denied“ přišlo z import_davky i bez revoke (schválné rozbití R0e, R0f).
set role service_role;
select pg_temp.spadne_hlaskou(format('select * from public.importovat_vypis(%L, %L, %L, %L, %L, %L::jsonb)',
  :'firma', :'u_j2', 'banka_api', 'k114-j3.json', 'k114-j3-hash', :'radky_j'), '42501', 'permission denied for function importovat_vypis') as v \gset
select pg_temp.spadne_hlaskou(format('select public.importovat_transakce(%L, %L, %L, %L, %L::jsonb)',
  :'firma', :'u_j2', gen_random_uuid(), 'banka_api', :'radky_j'), '42501', 'permission denied for function importovat_transakce') as v2 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format('select * from public.importovat_vypis_banky(%L, %L, %L, %L, %L::jsonb)',
  :'c_j2', :'u_j2', 'k114-j4.json', 'k114-j4-hash', :'radky_j'), '42501', 'permission denied for function importovat_vypis_banky') as v3 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('pohyby z banky: služba starou cestou (importovat_vypis, importovat_transakce) nezapíše a přihlášená majitelka zápis z banky nespustí — 42501 od funkce, ne od tabulky — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean
  and not exists (select 1 from public.import_davky where tenant_id = :'firma' and soubor_hash in ('k114-j3-hash', 'k114-j4-hash'))
  and has_function_privilege('service_role', 'public.importovat_vypis_banky(uuid, uuid, text, text, jsonb)', 'execute')
  and has_function_privilege('authenticated', 'public.importovat_vypis(uuid, uuid, text, text, text, jsonb)', 'execute')
  and not has_function_privilege('service_role', 'public.importovat_vypis(uuid, uuid, text, text, text, jsonb)', 'execute')
  and not has_function_privilege('service_role', 'public.importovat_transakce(uuid, uuid, uuid, text, jsonb)', 'execute'));
select pg_temp.check('katalog: importovat_vypis_banky rozhoduje s právy vlastníka a pevnou cestou, obal s právy volajícího, anon ani přihlášený je nespustí',
  (select prosecdef from pg_proc where oid = 'app.importovat_vypis_banky(uuid, uuid, text, text, jsonb)'::regprocedure)
  and (select array_to_string(proconfig, ',') from pg_proc where oid = 'app.importovat_vypis_banky(uuid, uuid, text, text, jsonb)'::regprocedure) like 'search_path=%'
  and not (select prosecdef from pg_proc where oid = 'public.importovat_vypis_banky(uuid, uuid, text, text, jsonb)'::regprocedure)
  and not has_function_privilege('anon', 'public.importovat_vypis_banky(uuid, uuid, text, text, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'app.importovat_vypis_banky(uuid, uuid, text, text, jsonb)', 'execute')
  and not has_function_privilege('anon', 'app.importovat_vypis_banky(uuid, uuid, text, text, jsonb)', 'execute'));

-- Nález 1: bankovní strana jen jako objekt. V poli nebo jednoduché
-- hodnotě by spoušť bankovní účet nenašla a tentýž účet by četla dvě
-- živá připojení.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12j firemní tvar', 'banka') returning id as u_j3 \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'fio', 'zakaznicky', 'Krok114 12j Fio tvar', 'pripojuje_se', :'u_j3', '{}'::jsonb)
returning id as c_j3 \gset
set role authenticated;
select set_config('test.user_id', :'bara', false);
select (count(*) filter (where pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set externi_ucet = %s where id = %L', t.hodnota, :'c_j3'), '23514', 'musí být objekt')))::text
    || '/' || count(*)::text as v
  from (values ($t$'[]'::jsonb$t$), ($t$'[{"account_id": "K114-KB-POLE"}]'::jsonb$t$), ($t$'null'::jsonb$t$),
               ($t$'"K114-KB-TEXT"'::jsonb$t$), ($t$'1'::jsonb$t$), ('null')) t(hodnota) \gset
select pg_temp.zmeneno(format($s$update public.integrace_pripojeni set externi_ucet = '{}'::jsonb where id = %L$s$, :'c_j3')) as v2 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select (count(*) filter (where pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set externi_ucet = %s where id = %L', t.hodnota, :'c_j3'), '23514', 'musí být objekt')))::text
    || '/' || count(*)::text as v3
  from (values ($t$'[{"cislo_uctu": "2600000001", "kod_banky": "2010"}]'::jsonb$t$), ($t$'"2600000001"'::jsonb$t$)) t(hodnota) \gset
reset role;
-- Zakládá superuživatel (service_role v PGlite grant na insert nemá; pravidlo platí pro každého).
select pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'fio', 'zakaznicky', 'Krok114 12j Fio pole', 'pripojeno', %L, '[{"cislo_uctu": "2600000001", "kod_banky": "2010"}]'::jsonb)$s$, :'firma', :'u_j1'),
  '23514', 'musí být objekt') as v4 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = '[]'::jsonb where id = %L$s$, :'c_j3'), '23514', 'musí být objekt') as v5 \gset
select pg_temp.check('bankovní strana jen jako objekt: pole, null ani jednoduchou hodnotu nezapíše Bára, služba ani superuživatel, změnou ani založením — 23514; objekt projde — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5',
  :'v' = '6/6' and :'v2' = '1' and :'v3' = '2/2' and :'v4'::boolean and :'v5'::boolean
  and (select externi_ucet::text from public.integrace_pripojeni where id = :'c_j3') = '{}'
  and not exists (select 1 from public.integrace_pripojeni where nazev = 'Krok114 12j Fio pole'));

-- Souběh dvou transakcí (dvě dokončení Fio, výběr účtu a návrat z banky)
-- jeden scénář nesimuluje — měří se, že kontrola jednoznačnosti běží
-- pod transakčním zámkem firmy (klíč z hashtextextended, v pg_locks
-- horní a dolní polovina). Změna se po změření vrátí.
create or replace function pg_temp.zamek_firmy(p_sql text, p_tenant uuid)
returns text language plpgsql as $$
declare
  v_klic bigint := hashtextextended('integrace_pripojeni:banka_ucet:' || p_tenant::text, 0);
  v      boolean;
begin
  begin
    execute p_sql;
    select exists (select 1 from pg_locks
                    where locktype = 'advisory' and pid = pg_backend_pid() and granted
                      and classid = ((v_klic >> 32) & 4294967295)::oid
                      and objid = (v_klic & 4294967295)::oid
                      and objsubid = 1) into v;
    raise exception 'k114-zpet:%', v::text;
  exception when raise_exception then
    if sqlerrm like 'k114-zpet:%' then
      return split_part(sqlerrm, ':', 2);
    end if;
    return 'chyba ' || sqlstate || ': ' || sqlerrm;
  end;
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;
select pg_temp.zamek_firmy(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'fio', 'zakaznicky', 'Krok114 12j zámek', 'pripojuje_se', %L, '{}'::jsonb)$s$, :'firma', :'u_j1'), :'firma') as v \gset
select pg_temp.zamek_firmy(format($s$update public.integrace_pripojeni set externi_ucet = '{"account_id": "K114-KB-J2B"}'::jsonb where id = %L$s$, :'c_j2'), :'firma') as v2 \gset
select pg_temp.zamek_firmy(format($s$update public.integrace_pripojeni set stav = 'pripojeno', odpojeno_kdy = null where id = %L$s$, :'c_j1'), :'firma') as v3 \gset
select pg_temp.zamek_firmy(format($s$update public.integrace_pripojeni set stav = 'vyzaduje_pozornost', posledni_chyba = 'k114' where id = %L$s$, :'c_j2'), :'firma') as v4 \gset
select pg_temp.zamek_firmy(format($s$update public.integrace_pripojeni set externi_ucet = '{"account_id": "K114-KB-J2B"}'::jsonb where id = %L$s$, :'c_j2'), :'firma_b') as v5 \gset
select pg_temp.check('jeden bankovní účet: kontrola při založení, změně bankovního účtu i oživení běží pod transakčním zámkem firmy, běžná změna stavu zámek nebere — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / jiná firma ' || :'v5',
  :'v' = 'true' and :'v2' = 'true' and :'v3' = 'true' and :'v4' = 'false' and :'v5' = 'false'
  and (select externi_ucet ->> 'account_id' from public.integrace_pripojeni where id = :'c_j2') = 'K114-KB-J2'
  and (select stav from public.integrace_pripojeni where id = :'c_j1') = 'odpojeno');

-- Nález 6: prázdná bankovní strana při založení u každého stavu —
-- i u čekajícího připojení pobočky. Jinak by Iva (jen PA) založila
-- čekající připojení se souhlasem a seznamem účtů, které banka nikdy
-- nenabídla, a vybrala si z něj (vybrat_bankovni_ucet věří souhlasu).
-- Pokusy Ivy jdou přes všechny poskytovatele: výběr funkcí umí jen KB
-- a Enable Banking, a výjimka z pravidla jen pro ně (rozbití N6B, kolo 7,
-- oprava 2) by u samotného Salt Edge prošla. Výběr se
-- proto zkouší nad čekajícím připojením pobočky KB a EB (projde jen
-- s prázdnou stranou), ne nad Salt Edge, které funkce odmítne vždy.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12j PA Ivy prázdná strana', 'banka') returning id as u_j_iva \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12j PA Ivy KB prázdná strana', 'banka') returning id as u_j_iva_kb \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12j PA Ivy EB prázdná strana', 'banka') returning id as u_j_iva_eb \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12j firemní Báry prázdná strana', 'banka') returning id as u_j_bara \gset
-- Pro pokusy s celým souhlasem každý pokus vlastní platební účet PA
-- (jinak by druhé živé připojení k témuž účtu skončilo 23505 a schovalo,
-- jestli spoušť pustila první): KB a EB × 7 stavů (i výchozí, když stav
-- chybí) × 3 režimy × 3 podoby souhlasu. Výjimka jen pro jeden stav nebo
-- režim (rozbití NEPR, REZIM ověřovatele kola 3b) by u zástupce prošla.
with nove as (
  insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
  select :'firma', :'pa', 'Krok114 12j PA Ivy celý souhlas ' || p.posk || ' ' || st.stav || ' ' || m.rezim || ' ' || k.poradi, 'banka'
    from (values ('kb_adaa'), ('enablebanking')) p(posk)
   cross join (values ('vychozi'), ('nepripojeno'), ('pripojuje_se'), ('vyzaduje_pozornost'), ('chyba'), ('pripojeno'), ('odpojeno')) st(stav)
   cross join (values ('zakaznicky'), ('csv'), ('demo')) m(rezim)
   cross join generate_series(1, 3) k(poradi)
  returning id, nazev)
select jsonb_object_agg(substr(nazev, length('Krok114 12j PA Ivy celý souhlas ') + 1), id) as ucty_cely from nove \gset
-- Pokus Ivy jako „návrat z banky“ přímým zápisem: čekající připojení
-- pobočky s klíči souhlasu NAJEDNOU, hned potom výběr účtu nad TÍM
-- řádkem. Jednotlivé klíče výš by nepoznaly výjimku jen pro úplný souhlas
-- (rozbití V1 ověřovatele kola 7, 8. 12.: souhlas_dal = já + seznam účtů).
-- Výsledek pokusu: „<kód založení>[p]:<výběr>“, kde p = odmítla to
-- spoušť hláškou o prázdné bankovní straně (ne jiné pravidlo, které by
-- výjimku pro daný stav schovalo).
create or replace function pg_temp.k114_cely_souhlas(p_firma uuid, p_pobocka uuid, p_posk text, p_stav text, p_rezim text,
                                                     p_ucet uuid, p_strana jsonb, p_vyber text)
returns text language plpgsql as $$
declare
  v_id    uuid;
  v_zal   text;
  v_vyber text;
begin
  begin
    if p_stav = 'vychozi' then
      insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, platebni_ucet_id, externi_ucet)
      values (p_firma, p_pobocka, 'banka', p_posk, p_rezim, 'Krok114 12j Iva celý souhlas', p_ucet, p_strana)
      returning id into v_id;
    else
      insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (p_firma, p_pobocka, 'banka', p_posk, p_rezim, 'Krok114 12j Iva celý souhlas', p_stav, p_ucet, p_strana)
      returning id into v_id;
    end if;
    v_zal := 'vlozeno';
  exception when others then
    v_zal := sqlstate || case when sqlerrm like '%s prázdnou bankovní stranou%' then 'p' else '' end;
  end;
  begin
    select public.vybrat_bankovni_ucet(p_firma, coalesce(v_id, gen_random_uuid()), p_vyber)::text into v_vyber;
  exception when others then
    v_vyber := sqlstate;
  end;
  return v_zal || ':' || coalesce(v_vyber, '-');
end $$;
set role authenticated;
select set_config('test.user_id', :'iva', false);
select (count(*) filter (where pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev%s, platebni_ucet_id, externi_ucet)
      values (%L, %L, 'banka', %L, %L, 'Krok114 12j Iva strana'%s, %L, %L::jsonb)$s$,
      case when s.stav is null then '' else ', stav' end, :'firma', :'pa', p.posk, m.rezim,
      case when s.stav is null then '' else ', ' || quote_literal(s.stav) end, :'u_j_iva', k.strana),
    '42501', 's prázdnou bankovní stranou')))::text || '/' || count(*)::text as v
  from (values ('kb_adaa'), ('enablebanking'), ('saltedge'), ('fio')) p(posk)
 cross join (values (null::text), ('nepripojeno'), ('pripojuje_se'), ('vyzaduje_pozornost'), ('chyba'), ('pripojeno'), ('odpojeno')) s(stav)
 cross join (values ('zakaznicky'), ('csv'), ('demo')) m(rezim)
 cross join (values (jsonb_build_object('souhlas_dal', :'iva'::text)), (jsonb_build_object('zahajil', :'iva'::text)),
                    ('{"ucty": [{"account_id": "K114-KB-CIZI-J", "account_uid": "K114-EB-CIZI-J", "iban": "CZ0001140000000000000099"}]}'::jsonb),
                    ('{"iban": "CZ0001140000000000000099"}'::jsonb), ('{"mena": "CZK"}'::jsonb)) k(strana) \gset
select count(*)::text || ':' || string_agg(pg_temp.k114_cely_souhlas(:'firma', :'pa', p.posk, st.stav, m.rezim,
           (:'ucty_cely'::jsonb ->> (p.posk || ' ' || st.stav || ' ' || m.rezim || ' ' || k.poradi))::uuid,
           k.strana, p.predpona || st.zkratka || m.zkratka || k.poradi), ',' order by p.posk, st.stav, m.rezim, k.poradi) as v10
  from (values ('kb_adaa', 'K114-KB-CELY-', 'account_id'),
               ('enablebanking', 'K114-EB-CELY-', 'account_uid')) p(posk, predpona, klic)
 cross join (values ('vychozi', 'D'), ('nepripojeno', 'N'), ('pripojuje_se', 'C'), ('vyzaduje_pozornost', 'V'),
                    ('chyba', 'E'), ('pripojeno', 'P'), ('odpojeno', 'O')) st(stav, zkratka)
 cross join (values ('zakaznicky', 'Z'), ('csv', 'S'), ('demo', 'M')) m(rezim, zkratka)
 cross join lateral (values
     (1, jsonb_build_object('souhlas_dal', :'iva'::text,
                            'ucty', jsonb_build_array(jsonb_build_object(p.klic, p.predpona || st.zkratka || m.zkratka || '1', 'iban', 'CZ0001140000000000000097')))),
     (2, jsonb_build_object('souhlas_dal', :'iva'::text, 'zahajil', :'iva'::text,
                            'ucty', jsonb_build_array(jsonb_build_object(p.klic, p.predpona || st.zkratka || m.zkratka || '2', 'iban', 'CZ0001140000000000000097')))),
     (3, jsonb_build_object('souhlas_dal', :'iva'::text, 'zahajil', :'iva'::text,
                            'ucty', jsonb_build_array(jsonb_build_object(p.klic, p.predpona || st.zkratka || m.zkratka || '3', 'iban', 'CZ0001140000000000000097')),
                            'iban', 'CZ0001140000000000000097', 'mena', 'CZK'))) k(poradi, strana) \gset
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, %L, 'banka', 'saltedge', 'zakaznicky', 'Krok114 12j Iva prázdná', 'pripojuje_se', %L, '{}'::jsonb)$s$, :'firma', :'pa', :'u_j_iva')) as v2 \gset
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, %L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12j Iva prázdná KB', 'pripojuje_se', %L, '{}'::jsonb)$s$, :'firma', :'pa', :'u_j_iva_kb')) as v7 \gset
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, branch_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, %L, 'banka', 'enablebanking', 'zakaznicky', 'Krok114 12j Iva prázdná EB', 'pripojuje_se', %L, '{}'::jsonb)$s$, :'firma', :'pa', :'u_j_iva_eb')) as v8 \gset
select set_config('test.user_id', :'bara', false);
select (count(*) filter (where pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12j Bára strana', %L, %L, %L::jsonb)$s$, :'firma', s.stav, :'u_j_bara', k.strana),
    '42501', 's prázdnou bankovní stranou')))::text || '/' || count(*)::text as v3
  from (values ('pripojuje_se'), ('vyzaduje_pozornost'), ('chyba')) s(stav)
 cross join (values (jsonb_build_object('souhlas_dal', :'bara'::text)), (jsonb_build_object('zahajil', :'bara'::text)),
                    ('{"ucty": [{"account_id": "K114-KB-CIZI-J", "iban": "CZ0001140000000000000098"}]}'::jsonb),
                    ('{"iban": "CZ0001140000000000000098"}'::jsonb), ('{"mena": "CZK"}'::jsonb)) k(strana) \gset
select pg_temp.projde(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
    values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12j Bára prázdná', 'pripojuje_se', %L, '{}'::jsonb)$s$, :'firma', :'u_j_bara')) as v4 \gset
-- I bez platebního účtu: tam pravidla neotevře změna cíle (v_cil), jen
-- sama bankovní strana (schválné rozbití R6a to bez tohoto měření prošlo).
select (count(*) filter (where pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
      values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12j Bára bez účtu', 'pripojuje_se', null, %L::jsonb)$s$, :'firma', k.strana),
    '42501', 's prázdnou bankovní stranou')))::text || '/' || count(*)::text as v6
  from (values (jsonb_build_object('souhlas_dal', :'bara'::text)), (jsonb_build_object('zahajil', :'bara'::text)),
               ('{"ucty": [{"account_id": "K114-KB-CIZI-J", "iban": "CZ0001140000000000000098"}]}'::jsonb),
               ('{"iban": "CZ0001140000000000000098"}'::jsonb), ('{"mena": "CZK"}'::jsonb),
               ('{"account_id": "K114-KB-CIZI-J"}'::jsonb)) k(strana) \gset
reset role;
select set_config('test.user_id', '', false);
select id as c_j_iva from public.integrace_pripojeni where platebni_ucet_id = :'u_j_iva' \gset
select id as c_j_bara from public.integrace_pripojeni where platebni_ucet_id = :'u_j_bara' \gset
select coalesce((select id::text from public.integrace_pripojeni where platebni_ucet_id = :'u_j_iva_kb'), gen_random_uuid()::text) as c_j_iva_kb \gset
select coalesce((select id::text from public.integrace_pripojeni where platebni_ucet_id = :'u_j_iva_eb'), gen_random_uuid()::text) as c_j_iva_eb \gset
set role authenticated;
select set_config('test.user_id', :'iva', false);
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_j_iva_kb', 'K114-KB-CIZI-J'),
                              '42501', 'souhlas v bance tu dal někdo jiný') as v5 \gset
select pg_temp.spadne_hlaskou(format('select public.vybrat_bankovni_ucet(%L, %L, %L)', :'firma', :'c_j_iva_eb', 'K114-EB-CIZI-J'),
                              '42501', 'souhlas v bance tu dal někdo jiný') as v9 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('prázdná bankovní strana: Iva (jen PA) u KB, Enable Banking, Salt Edge ani Fio nezaloží připojení v žádném stavu (i bez stavu) ani režimu a Bára čekající, „vyžaduje pozornost" ani „chyba" se souhlasem, zahajitelem, seznamem účtů, IBAN ani měnou, Bára ani bez platebního účtu — 42501; Iva u KB ani Enable Banking nezaloží připojení pobočky v žádném stavu ani režimu se svým souhlasem a seznamem účtů najednou (42501 od pravidla prázdné strany) a účet z něj nevybere; s prázdnou ano a bankovní účet si Iva z čekajícího připojení pobočky u KB ani Enable Banking nevybere (42501, souhlas nedala), připojení zůstane čekající bez účtu — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5' || ' / ' || :'v6'
    || ' / ' || :'v7' || ' / ' || :'v8' || ' / ' || :'v9' || ' / najednou ' || :'v10',
  :'v' = '420/420' and :'v2'::boolean and :'v3' = '15/15' and :'v4'::boolean and :'v5'::boolean and :'v6' = '6/6'
  and :'v7'::boolean and :'v8'::boolean and :'v9'::boolean
  -- 126 pokusů (KB, EB × 7 stavů × 3 režimy × 3 podoby souhlasu): založení
  -- 42501 od pravidla prázdné strany, výběr nic nepřipojí
  and :'v10' ~ '^126:42501p:[^,]+(,42501p:[^,]+){125}$' and :'v10' !~ 'pripojeno'
  and not exists (select 1 from public.integrace_pripojeni where nazev in ('Krok114 12j Bára bez účtu', 'Krok114 12j Iva strana', 'Krok114 12j Iva celý souhlas'))
  and not exists (select 1 from public.integrace_pripojeni
                   where platebni_ucet_id in (select value::uuid from jsonb_each_text(:'ucty_cely'::jsonb))
                      or externi_ucet ->> 'account_id' like 'K114-KB-CELY-%' or externi_ucet ->> 'account_uid' like 'K114-EB-CELY-%')
  and jsonb_typeof(:'ucty_cely'::jsonb) = 'object' and (select count(*) from jsonb_each_text(:'ucty_cely'::jsonb)) = 126
  and (select externi_ucet::text || stav from public.integrace_pripojeni where id = :'c_j_iva') = '{}pripojuje_se'
  and (select externi_ucet::text || stav from public.integrace_pripojeni where id = :'c_j_bara') = '{}pripojuje_se'
  and (select externi_ucet::text || stav from public.integrace_pripojeni where id = :'c_j_iva_kb') = '{}pripojuje_se'
  and (select externi_ucet::text || stav from public.integrace_pripojeni where id = :'c_j_iva_eb') = '{}pripojuje_se'
  and (select count(*) from public.integrace_pripojeni
        where platebni_ucet_id in (:'u_j_iva', :'u_j_bara', :'u_j_iva_kb', :'u_j_iva_eb')) = 4);

-- Nález 7: spojení s bankou (connection_id, consent_id) zapisuje jen
-- návrat z banky — ani ZMĚNOU existujícího připojení pobočky či firmy.
set role authenticated;
select set_config('test.user_id', :'iva', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"connection_id": "K114-SE-SPOJENI"}'::jsonb where id = %L$s$, :'c_j_iva'),
                              '42501', 'Spojení s bankou zapisuje jen návrat z banky') as v \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"consent_id": "K114-SE-SOUHLAS"}'::jsonb where id = %L$s$, :'c_j_iva'),
                              '42501', 'Spojení s bankou zapisuje jen návrat z banky') as v2 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"connection_id": "K114-SE-SPOJENI"}'::jsonb where id = %L$s$, :'c_h_iva'),
                              '42501', 'Spojení s bankou zapisuje jen návrat z banky') as v3 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"consent_id": "K114-SE-SOUHLAS"}'::jsonb where id = %L$s$, :'c_h_iva'),
                              '42501', 'Spojení s bankou zapisuje jen návrat z banky') as v4 \gset
select set_config('test.user_id', :'bara', false);
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"connection_id": "K114-SE-SPOJENI"}'::jsonb where id = %L$s$, :'c_j_bara'),
                              '42501', 'Spojení s bankou zapisuje jen návrat z banky') as v5 \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set externi_ucet = externi_ucet || '{"consent_id": "K114-SE-SOUHLAS"}'::jsonb where id = %L$s$, :'c_j_bara'),
                              '42501', 'Spojení s bankou zapisuje jen návrat z banky') as v6 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('spojení s bankou změnou nezapíše Iva v čekajícím ani živém připojení pobočky, ani Bára ve firemním — connection_id i consent_id zvlášť, 42501, bankovní strana beze změny — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4' || ' / ' || :'v5' || ' / ' || :'v6',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean and :'v5'::boolean and :'v6'::boolean
  and (select externi_ucet::text from public.integrace_pripojeni where id = :'c_j_iva') = '{}'
  and (select externi_ucet::text from public.integrace_pripojeni where id = :'c_j_bara') = '{}'
  and (select not (externi_ucet ? 'connection_id') and not (externi_ucet ? 'consent_id') and externi_ucet ->> 'account_id' = 'K114-KB-IVA'
         from public.integrace_pripojeni where id = :'c_h_iva'));

-- Nález 9: odpojení celé (otázka 178) — i pro majitelku, i při
-- založení, i pro službu, která by odpojené zapnula smazáním času.
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12j PA půlka', 'banka') returning id as u_j_pul \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', :'pa', 'Krok114 12j PA odpojené', 'banka') returning id as u_j_odp \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 12j firemní bez času', 'banka') returning id as u_j_bez \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12j KB půlka', 'pripojeno', :'u_j_pul', '{"account_id": "K114-KB-J-PUL"}'::jsonb)
returning id as c_j_pul \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, odpojeno_kdy, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12j KB odpojené', 'odpojeno', now(), :'u_j_odp', '{"account_id": "K114-KB-J-ODP"}'::jsonb)
returning id as c_j_odp \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set odpojeno_kdy = now() where id = %L', :'c_j_pul'),
                              '23514', 'odpojuje i zapíná celé') as v \gset
select pg_temp.spadne_hlaskou(format($s$update public.integrace_pripojeni set stav = 'odpojeno' where id = %L$s$, :'c_j_pul'),
                              '23514', 'odpojuje i zapíná celé') as v2 \gset
select set_config('test.user_id', :'bara', false);
select pg_temp.spadne_hlaskou(format($s$insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id)
    values (%L, 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12j KB odpojené bez času', 'odpojeno', %L)$s$, :'firma', :'u_j_bez'),
                              '23514', 'odpojuje i zapíná celé') as v3 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set odpojeno_kdy = null where id = %L', :'c_j_odp'),
                              '23514', 'odpojuje i zapíná celé') as v4 \gset
reset role;
select pg_temp.check('odpojení celé i pro majitelku, při založení i pro službu: majitelka u živého připojení nezapíše jen čas ani jen stav, Bára nezaloží „odpojeno" bez času, služba odpojené nezapne smazáním samotného času — 23514, řádky beze změny — otázka 178 — naměřeno: '
    || :'v' || ' / ' || :'v2' || ' / ' || :'v3' || ' / ' || :'v4',
  :'v'::boolean and :'v2'::boolean and :'v3'::boolean and :'v4'::boolean
  and (select stav || '|' || (odpojeno_kdy is null)::text from public.integrace_pripojeni where id = :'c_j_pul') = 'pripojeno|true'
  and (select stav || '|' || (odpojeno_kdy is not null)::text from public.integrace_pripojeni where id = :'c_j_odp') = 'odpojeno|true'
  and not exists (select 1 from public.integrace_pripojeni where platebni_ucet_id = :'u_j_bez'));

-- Nález 10: firmu připojení nezmění nikdo — ani majitelka, která má
-- integrace.manage v obou firmách (RLS by ji pustila). Členství ve druhé
-- firmě se po zkoušce zase odebere. Banka bez platebního účtu — s účtem
-- změnu firmy dřív zastaví spoušť firmy účtu (trg_firma_integrace_pripojeni).
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 12j KB bez účtu', 'pripojuje_se')
returning id as c_j_bez_uctu \gset
insert into public.employees (tenant_id, branch_id, user_id, full_name, employment_type, je_majitel)
values (:'firma_b', :'pg', :'maj', 'Marie Stočtrnáctá (B)', 'hpp', true) returning id as e_maj_b \gset
insert into public.memberships (tenant_id, user_id, role_id, scope, status)
values (:'firma_b', :'maj', null, 'tenant', 'active');
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.hodnota(format('select app.has_access(%L, %L, null)::text', :'firma_b', 'integrace.manage')) as v0 \gset
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set tenant_id = %L where id = %L', :'firma_b', :'c_h_pos'),
                              '42501', 'Identifikátor ani firmu připojení nejde změnit') as v \gset
select pg_temp.spadne_hlaskou(format('update public.integrace_pripojeni set tenant_id = %L where id = %L', :'firma_b', :'c_j_bez_uctu'),
                              '42501', 'Identifikátor ani firmu připojení nejde změnit') as v2 \gset
reset role;
select set_config('test.user_id', '', false);
delete from public.memberships where tenant_id = :'firma_b' and user_id = :'maj';
delete from public.employees where id = :'e_maj_b';
select pg_temp.check('firma připojení: majitelka dvou firem (integrace.manage i ve druhé) připojení pokladny ani banky do druhé firmy nepřesune — 42501 spouště, ne RLS; firma zůstane — naměřeno: '
    || :'v0' || ' / ' || :'v' || ' / ' || :'v2',
  :'v0' = 'true' and :'v'::boolean and :'v2'::boolean
  and (select count(*) from public.integrace_pripojeni where id in (:'c_h_pos', :'c_j_bez_uctu') and tenant_id = :'firma') = 2);

-- Souběh dvou spojení: zápis z banky proti odpojení (otázka 179, body (i)
-- a (ii)). Kontroly výš měří zámek v jednom sezení (xmax a bity hlavičky
-- řádku). Co tam změřit nejde: že zámek bere TENTÝŽ příkaz, který čte
-- stav připojení, a že funkce nemá záložní cestu bez zámku (nowait).
-- Tady jsou dvě další spojení (dblink, jako krok105):
--   1. B odpojí připojení a ještě nepotvrdí; A (služba) zapisuje stažené
--      pohyby. A musí stát na zámku B a po potvrzení odpojení zápis
--      odmítnout (23514) — přečte až nový stav. Nic se nezapíše.
--   2. A zapíše a ještě nepotvrdí; B odpojuje. B musí stát na zámku A,
--      pohyby zůstanou zapsané, připojení je pak odpojené.
-- Že kontrola umí spadnout, se ukazuje při každém běhu na dvou kopiích
-- funkce: (a) stav čte bez zámku a zamkne až těsně před zápisem — na
-- zámku počká, ale zapíše podle starého stavu; (b) zámek NOWAIT a bez něj
-- čte bez zámku — vůbec nepočká a zapíše. Obě v souběhu 1 zapíšou.
--
-- PGlite (jediné spojení, bez dblink) souběh přeskočí; kopie i jejich
-- tvar ověří i tam. Proti PostgreSQL se přeskočit nesmí: workflow
-- Databáze hledá hlášky obou kontrol souběhu.
--
-- CO TU OVĚŘENÉ NENÍ: jen tahle dvě proložení; jiné pořadí (B až po
-- zápisu A, B úplně před A) jsou obyčejná po sobě jdoucí volání výš.
create or replace function pg_temp.je_pglite() returns boolean
language sql as $$ select version() like '%PGlite%' $$;

insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 souběh 1', 'banka') returning id as u_s1 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 souběh kopie a', 'banka') returning id as u_s2 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 souběh kopie b', 'banka') returning id as u_s3 \gset
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok114 souběh 2', 'banka') returning id as u_s4 \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 souběh 1', 'pripojeno', :'u_s1', '{"account_id": "K114-KB-S1"}'::jsonb)
returning id as c_s1 \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 souběh kopie a', 'pripojeno', :'u_s2', '{"account_id": "K114-KB-S2"}'::jsonb)
returning id as c_s2 \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 souběh kopie b', 'pripojeno', :'u_s3', '{"account_id": "K114-KB-S3"}'::jsonb)
returning id as c_s3 \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, platebni_ucet_id, externi_ucet)
values (:'firma', 'banka', 'kb_adaa', 'zakaznicky', 'Krok114 souběh 2', 'pripojeno', :'u_s4', '{"account_id": "K114-KB-S4"}'::jsonb)
returning id as c_s4 \gset
select '[{"datum": "2034-02-05", "smer": "prijem", "castka_haleru": 45600, "mena": "CZK", "protistrana": "Krok114 souběh", "protiucet": "", "vs": "", "poznamka": "", "externi_id": "k114-s-1"}]' as radky_s \gset

create schema test114s;
grant usage on schema test114s to service_role;
-- Volání, které chybu vrátí jako text (stav: hláška) místo výjimky — ať
-- druhé spojení řekne, čím zápis skončil. Běží s právy volajícího.
create function test114s.zkus(p_funkce text, p_pripojeni uuid, p_ucet uuid, p_hash text, p_radky jsonb)
returns text language plpgsql as $f$
declare
  v_pocet integer;
begin
  execute format('select pocet_novych from %s($1, $2, $3, $4, $5)', p_funkce)
    into v_pocet using p_pripojeni, p_ucet, 'k114-soubeh.json', p_hash, p_radky;
  return 'zapsáno:' || v_pocet;
exception when others then
  return sqlstate || ':' || sqlerrm;
end $f$;
grant execute on function test114s.zkus(text, uuid, uuid, text, jsonb) to service_role;

do $$
declare
  v_def text;
  v_a   text;
  v_b   text;
begin
  v_def := pg_get_functiondef('app.importovat_vypis_banky(uuid, uuid, text, text, jsonb)'::regprocedure);
  -- (a) Stav čte BEZ zámku, zamkne až po kontrolách, těsně před zápisem.
  v_a := regexp_replace(v_def, 'where c\.id = p_pripojeni\s+for share;', 'where c.id = p_pripojeni;');
  v_a := replace(v_a, 'return query',
    'perform 1 from public.integrace_pripojeni c2 where c2.id = p_pripojeni for share; return query');
  v_a := replace(v_a, 'FUNCTION app.importovat_vypis_banky', 'FUNCTION test114s.cte_pak_zamkne');
  -- (b) Zámek NOWAIT; když ho nedostane, čte bez zámku.
  v_b := regexp_replace(v_def, 'where c\.id = p_pripojeni\s+for share;', 'where c.id = p_pripojeni;');
  v_b := replace(v_b, 'select c.tenant_id',
    'begin perform 1 from public.integrace_pripojeni c2 where c2.id = p_pripojeni for share nowait; '
    || 'exception when lock_not_available then null; end; select c.tenant_id');
  v_b := replace(v_b, 'FUNCTION app.importovat_vypis_banky', 'FUNCTION test114s.nowait_bez_zamku');
  perform pg_temp.check('souběh, příprava: kopie funkce zápisu z banky se liší jen místem a druhem zámku — (a) čte bez zámku a zamkne před zápisem, (b) nowait a pak bez zámku',
    (length(v_def) - length(replace(v_def, 'for share', ''))) / length('for share') = 1
    and v_def ~ 'where c\.id = p_pripojeni\s+for share;'
    and (length(v_def) - length(replace(v_def, 'return query', ''))) / length('return query') = 1
    and (length(v_def) - length(replace(v_def, 'select c.tenant_id', ''))) / length('select c.tenant_id') = 1
    and v_a like '%FUNCTION test114s.cte_pak_zamkne%' and v_a not like '%p_pripojeni%for share;%select c.tenant_id%'
    and v_a ~ 'where c\.id = p_pripojeni;' and v_a like '%for share; return query%'
    and (length(v_a) - length(replace(v_a, 'for share', ''))) / length('for share') = 1
    and v_b like '%FUNCTION test114s.nowait_bez_zamku%' and v_b ~ 'where c\.id = p_pripojeni;'
    and v_b like '%for share nowait; exception when lock_not_available then null; end; select c.tenant_id%'
    and (length(v_b) - length(replace(v_b, 'for share', ''))) / length('for share') = 1);
  execute v_a;
  execute v_b;
  grant execute on function test114s.cte_pak_zamkne(uuid, uuid, text, text, jsonb) to service_role;
  grant execute on function test114s.nowait_bez_zamku(uuid, uuid, text, text, jsonb) to service_role;
  if not pg_temp.je_pglite() then
    create extension dblink schema test114s;
  else
    raise notice '  (PGlite: souběh zápisu z banky dvěma spojeními se přeskakuje — ověřuje ho běh proti PostgreSQL)';
  end if;
end $$;

-- Souběh 1: B odpojí a drží zámek, A zapisuje funkcí p_funkce. Vrátí,
-- jestli A stálo na zámku B, co vrátilo odpojení a čím skončil zápis.
create or replace function pg_temp.soubeh114_odpojeni_prvni(p_funkce text, p_pripojeni uuid, p_ucet uuid, p_hash text, p_radky text)
returns jsonb language plpgsql as $$
declare
  v_spojeni text := format('dbname=%s user=%s port=%s', current_database(), current_user,
                           (select setting from pg_settings where name = 'port'));
  v_pid_a   integer;
  v_pid_b   integer;
  v_ceka    boolean := false;
  v_odpoj   text;
  v_zapis   text;
begin
  perform test114s.dblink_connect('a114', v_spojeni);
  perform test114s.dblink_connect('b114', v_spojeni);
  begin
    select x into v_pid_a from test114s.dblink('a114', 'select pg_backend_pid()') as t(x integer);
    select x into v_pid_b from test114s.dblink('b114', 'select pg_backend_pid()') as t(x integer);
    -- Nic nesmí viset: zaseknutý zámek by zastavil celý běh scénářů.
    perform test114s.dblink_exec('a114', 'set lock_timeout = ''20s''');
    perform test114s.dblink_exec('b114', 'set lock_timeout = ''20s''');
    -- B: odpojí připojení (stav i čas najednou) a zatím nepotvrdí.
    perform test114s.dblink_exec('b114', 'begin');
    v_odpoj := test114s.dblink_exec('b114', format(
      'update public.integrace_pripojeni set stav = ''odpojeno'', odpojeno_kdy = now() where id = %L', p_pripojeni));
    -- A: synchronizace zapisuje stažené pohyby jako služba, asynchronně.
    perform test114s.dblink_exec('a114', 'set role service_role');
    perform test114s.dblink_send_query('a114', format(
      'select test114s.zkus(%L, %L, %L, %L, %L::jsonb)', p_funkce, p_pripojeni, p_ucet, p_hash, p_radky));
    -- Počkat (nejvýš 10 s), až A stojí na zámku B — nebo už skončilo.
    for i in 1..200 loop
      if v_pid_b = any(pg_blocking_pids(v_pid_a)) then
        v_ceka := true;
        exit;
      end if;
      exit when test114s.dblink_is_busy('a114') = 0;
      perform pg_sleep(0.05);
    end loop;
    perform test114s.dblink_exec('b114', 'commit');
    select x into v_zapis from test114s.dblink_get_result('a114') as t(x text);
    perform x from test114s.dblink_get_result('a114') as t(x text);
  exception when others then
    perform test114s.dblink_disconnect('a114');
    perform test114s.dblink_disconnect('b114');
    raise;
  end;
  perform test114s.dblink_disconnect('a114');
  perform test114s.dblink_disconnect('b114');
  return jsonb_build_object('ceka', v_ceka, 'odpojeni', v_odpoj, 'zapis', v_zapis);
end $$;

-- Souběh 2: A zapíše skutečnou funkcí a drží zámek, B odpojuje.
create or replace function pg_temp.soubeh114_zapis_prvni(p_pripojeni uuid, p_ucet uuid, p_hash text, p_radky text)
returns jsonb language plpgsql as $$
declare
  v_spojeni text := format('dbname=%s user=%s port=%s', current_database(), current_user,
                           (select setting from pg_settings where name = 'port'));
  v_pid_a   integer;
  v_pid_b   integer;
  v_ceka    boolean := false;
  v_odpoj   text;
  v_zapis   text;
begin
  perform test114s.dblink_connect('a114', v_spojeni);
  perform test114s.dblink_connect('b114', v_spojeni);
  begin
    select x into v_pid_a from test114s.dblink('a114', 'select pg_backend_pid()') as t(x integer);
    select x into v_pid_b from test114s.dblink('b114', 'select pg_backend_pid()') as t(x integer);
    perform test114s.dblink_exec('a114', 'set lock_timeout = ''20s''');
    perform test114s.dblink_exec('b114', 'set lock_timeout = ''20s''');
    -- A: zapíše jako služba a zatím nepotvrdí.
    perform test114s.dblink_exec('a114', 'set role service_role');
    perform test114s.dblink_exec('a114', 'begin');
    select x into v_zapis from test114s.dblink('a114', format(
      'select test114s.zkus(%L, %L, %L, %L, %L::jsonb)', 'public.importovat_vypis_banky', p_pripojeni, p_ucet, p_hash, p_radky)) as t(x text);
    -- B: odpojuje, asynchronně.
    perform test114s.dblink_send_query('b114', format(
      'update public.integrace_pripojeni set stav = ''odpojeno'', odpojeno_kdy = now() where id = %L', p_pripojeni));
    for i in 1..200 loop
      if v_pid_a = any(pg_blocking_pids(v_pid_b)) then
        v_ceka := true;
        exit;
      end if;
      exit when test114s.dblink_is_busy('b114') = 0;
      perform pg_sleep(0.05);
    end loop;
    perform test114s.dblink_exec('a114', 'commit');
    select x into v_odpoj from test114s.dblink_get_result('b114') as t(x text);
    perform x from test114s.dblink_get_result('b114') as t(x text);
  exception when others then
    perform test114s.dblink_disconnect('a114');
    perform test114s.dblink_disconnect('b114');
    raise;
  end;
  perform test114s.dblink_disconnect('a114');
  perform test114s.dblink_disconnect('b114');
  return jsonb_build_object('ceka', v_ceka, 'odpojeni', v_odpoj, 'zapis', v_zapis);
end $$;

select set_config('test.s114', json_build_object(
  'c1', :'c_s1', 'u1', :'u_s1', 'c2', :'c_s2', 'u2', :'u_s2',
  'c3', :'c_s3', 'u3', :'u_s3', 'c4', :'c_s4', 'u4', :'u_s4', 'radky', :'radky_s')::text, false);

set statement_timeout = '120s';

do $$
declare
  s  jsonb := current_setting('test.s114')::jsonb;
  r  jsonb;
  r2 jsonb;
begin
  if pg_temp.je_pglite() then
    return;
  end if;
  r := pg_temp.soubeh114_odpojeni_prvni('public.importovat_vypis_banky', (s->>'c1')::uuid, (s->>'u1')::uuid, 'k114-s1-hash', s->>'radky');
  perform pg_temp.check(format('souběh dvou spojení: zápis z banky během neuloženého odpojení počká na zámek a po odpojení odmítne (23514), nic nezapíše — naměřeno: %s', r),
    (r->>'ceka')::boolean
    and r->>'odpojeni' = 'UPDATE 1'
    and r->>'zapis' like '23514:Připojení banky je odpojené nebo neexistuje%'
    and not exists (select 1 from public.transakce where ucet_id = (s->>'u1')::uuid)
    and not exists (select 1 from public.import_davky where soubor_hash = 'k114-s1-hash')
    and (select stav from public.integrace_pripojeni where id = (s->>'c1')::uuid) = 'odpojeno');

  r2 := pg_temp.soubeh114_zapis_prvni((s->>'c4')::uuid, (s->>'u4')::uuid, 'k114-s4-hash', s->>'radky');
  perform pg_temp.check(format('souběh dvou spojení: odpojení během neuloženého zápisu z banky počká, až zápis skončí; pohyby zůstanou, připojení je pak odpojené — naměřeno: %s', r2),
    (r2->>'ceka')::boolean
    and r2->>'zapis' = 'zapsáno:1'
    and r2->>'odpojeni' = 'UPDATE 1'
    and (select count(*) from public.transakce where ucet_id = (s->>'u4')::uuid) = 1
    and (select stav from public.integrace_pripojeni where id = (s->>'c4')::uuid) = 'odpojeno');
end $$;

do $$
declare
  s  jsonb := current_setting('test.s114')::jsonb;
  ra jsonb;
  rb jsonb;
begin
  if pg_temp.je_pglite() then
    return;
  end if;
  ra := pg_temp.soubeh114_odpojeni_prvni('test114s.cte_pak_zamkne', (s->>'c2')::uuid, (s->>'u2')::uuid, 'k114-s2-hash', s->>'radky');
  rb := pg_temp.soubeh114_odpojeni_prvni('test114s.nowait_bez_zamku', (s->>'c3')::uuid, (s->>'u3')::uuid, 'k114-s3-hash', s->>'radky');
  perform pg_temp.check(format('kontrola souběhu zápisu z banky umí spadnout: kopie, která čte stav bez zámku a zamkne až před zápisem, na zámku počká a stejně zapíše; kopie s nowait nepočká a zapíše — naměřeno: %s / %s', ra, rb),
    (ra->>'ceka')::boolean and ra->>'zapis' = 'zapsáno:1' and ra->>'odpojeni' = 'UPDATE 1'
    and (select count(*) from public.transakce where ucet_id = (s->>'u2')::uuid) = 1
    and not (rb->>'ceka')::boolean and rb->>'zapis' = 'zapsáno:1' and rb->>'odpojeni' = 'UPDATE 1'
    and (select count(*) from public.transakce where ucet_id = (s->>'u3')::uuid) = 1);
end $$;

reset statement_timeout;

do $$
begin
  if not pg_temp.je_pglite() then
    drop extension dblink;
  end if;
end $$;
drop function test114s.cte_pak_zamkne(uuid, uuid, text, text, jsonb);
drop function test114s.nowait_bez_zamku(uuid, uuid, text, text, jsonb);
drop function test114s.zkus(text, uuid, uuid, text, jsonb);
drop schema test114s;
select set_config('test.s114', '', false);

\echo ''
\echo '== KROK 114 HOTOV ========================================'
