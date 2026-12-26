-- Scénář pro krok 116 — Finance Fáze 0, krok 6: jeden registr dodavatelů.
--
-- Migrace: 20261210150000_registr_dodavatelu.sql.
-- Zadání: docs/finance-faze0-zadani.md, oddíl 3, Krok 6 (zkouška 7).
--
-- Pokrývá:
--   1. skupina registru (app.registr_skupina) nad sdílenými příklady
--      PRIKLADY_SKUPIN — SQL tady, TS ve scripts/finance-dodavatele.test.mjs:
--      kontrolní číslice IČO, mezery, CZ, úvodní nuly, vlastní IČO, alias
--      bez diakritiky, právní formy a adresy za čárkou;
--   2. faktury před sloučením: živé tvary projdou beze změny; bez
--      potvrzeného názvu se nic nepřiřadí samo;
--   3. návrhy sloučení: skupiny podle IČO a podle názvu, sporné IČO,
--      vlastní IČO, různé názvy bez IČO zůstanou různé, měny se nesčítají,
--      cizí firma se nemíchá; práva — i pobočka bez celé firmy;
--   4. potvrzení: práva, chybné vstupy, vlastní IČO jako skupina;
--   5. sloučení: každá faktura zůstane — počet i součet, text, stav,
--      měna; aliasy, záznam sloučení, nový dodavatel, audit; sporné IČO
--      jen s vybranými názvy; název jiného dodavatele pod jiným IČO;
--   6. nové faktury: přiřazení jen podle potvrzeného názvu a jen když
--      IČO neodporuje — nový název pod známým IČO, jiné IČO, vlastní IČO
--      nic; chyba přiřazení vložení neshodí;
--   7. přímý zápis: odkaz na dodavatele cizí firmy neprojde ani službě,
--      přihlášenému se vynuluje; UPDATE odkazu a zápis do tabulek
--      registru 42501 — ověří CI;
--   8. druhé sloučení pod sporným IČO a návrat: odkazy i aliasy přesně
--      jako před sloučením, i u faktur přiřazených až po něm; dodavatel
--      založený sloučením zmizí, jen když na něj nic neodkazuje; po
--      návratu jde sloučit znovu;
--   9. kontakty: vlastní IČO dodavatele neprojde, jedno IČO na dodavatele,
--      Finance zakládá a vidí kontakty jako dřív, Faktury a Nákup vidí jen
--      dodavatele, Faktury zapisují jen čisté dodavatele — RLS ověří CI;
--      kontakt nejde přesunout do jiné firmy ani mu změnit id;
--  9b. firma C s prázdným, neplatným, pak doplněným IČO firmy: dodavatel
--      vznikne bez IČO, sporné IČO jde rozdělit do různých dodavatelů,
--      potvrzená dvojice název a IČO přiřazuje, dokud to IČO není IČO
--      firmy; jiný název pod IČO dodavatele, kterého registr zná pod
--      jeho názvem, je sporný; návrh neprozradí jméno kontaktu, který už
--      není dodavatel;
--  9c. oddělení omylem přečteného názvu nezablokuje zbytek skupiny IČO:
--      zbytek jde sloučit do prvního dodavatele vybraného z nabídky; dva
--      dodavatelé ze sloučení (s oddělením i bez) = cíl není, rozhoduje
--      člověk;
--  9d. návrat sloučení nesmaže kontakt, který Finance mezitím vede i jako
--      odběratele nebo partnera, ani kontakt, kterému vzala roli dodavatele,
--      ani dodavatele, na kterého odkazuje objednávka, zakázka, Jiná
--      platba nebo kontaktní osoba;
--  9e. kontaktní osoba nejde přesunout do jiné firmy ani jí změnit id;
--  9f. cíl skupiny nezávisí na pořadí sloučení: omyl sloučený jako první
--      se cílem nestane; u sporného IČO vybírá člověk vždy a jen
--      z dodavatelů skupiny — bez výběru, cizí, odebraný nebo zastaralý
--      výběr 23514; u jistého cíle jiný výběr ani nový neprojde; dva
--      dodavatelé bez IČO = volba i u nesporného IČO, nový bez IČO;
--  9g. firmy D a E: známý název pod IČO jiného sloučení téže firmy se sám
--      nepřiřadí; faktura cizí firmy pod IČO dodavatele nedělá IČO sporné
--      v návrhu ani v potvrzení;
--  10. zkouška 11 a katalog: RLS, granty, spouště, nové sloupce
--      a omezení nic nevynucují nad existujícími daty.
--
-- POZOR: PGlite běží jako superuživatel — kontroly RLS a sloupcových
-- grantů („ověří CI") rozhoduje až workflow Databáze proti PostgreSQL 16.
--
-- Vlastní firmy a vlastní id — CI pouští všechny scénáře v jedné
-- databázi, nic se nepočítá přes cizí řádky.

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

-- Kolik řádků příkaz změnil; -1, když spadl (vypíše proč).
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

-- Kolik řádků příkaz změnil — a změny VŽDY vrátí: blok končí vlastní
-- výjimkou (KR116), která zruší vše, co příkaz zapsal; proměnná plpgsql
-- návrat bloku přežije. -1, když příkaz spadl sám (vypíše proč). Na
-- pokusy, které by při rozbité politice přepsaly řádky dalších kontrol.
create or replace function pg_temp.zmeneno_a_vratit(p_sql text)
returns integer language plpgsql as $$
declare
  n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  raise exception 'krok116: vrátit změny pokusu' using errcode = 'KR116';
exception
  when sqlstate 'KR116' then
    return n;
  when others then
    raise notice '  (spadlo: % %)', sqlstate, sqlerrm;
    return -1;
end $$;

-- Výsledek dotazu jako číslo; -1, když spadl (vypíše proč).
create or replace function pg_temp.cislo(p_sql text)
returns integer language plpgsql as $$
declare
  n integer;
begin
  execute p_sql into n;
  return n;
exception when others then
  raise notice '  (spadlo: % %)', sqlstate, sqlerrm;
  return -1;
end $$;

-- Faktura jako ten, kdo je zrovna přihlášený (role a test.user_id).
create or replace function pg_temp.faktura(
  p_tenant uuid, p_dodavatel text, p_ico text, p_cislo text,
  p_castka integer default 10000, p_mena text default 'CZK', p_stav text default 'Ke kontrole úhrady',
  p_dodavatel_id uuid default null, p_slouceni uuid default null)
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.faktury (tenant_id, dodavatel, dodavatel_ico, cislo_faktury, castka_haleru, mena, stav,
                              dodavatel_id, dodavatel_slouceni)
  values (p_tenant, p_dodavatel, p_ico, p_cislo, p_castka, p_mena, p_stav, p_dodavatel_id, p_slouceni)
  returning id into v;
  return v;
end $$;

-- Totéž, ale když zápis spadne, vrátí nulové id (žádná faktura) a scénář
-- jede dál — kontrola nad výsledkem pak spadne svým jménem, ne syrovou
-- chybou (např. cizí klíč, když spoušť odkaz nevynuluje).
create or replace function pg_temp.faktura_zkus(
  p_tenant uuid, p_dodavatel text, p_ico text, p_cislo text,
  p_castka integer default 10000, p_mena text default 'CZK', p_stav text default 'Ke kontrole úhrady',
  p_dodavatel_id uuid default null, p_slouceni uuid default null)
returns uuid language plpgsql as $$
begin
  return pg_temp.faktura(p_tenant, p_dodavatel, p_ico, p_cislo, p_castka, p_mena, p_stav, p_dodavatel_id, p_slouceni);
exception when others then
  raise notice '  (zápis faktury % spadl: % %)', p_cislo, sqlstate, sqlerrm;
  return '00000000-0000-0000-0000-000000000000'::uuid;
end $$;

-- Odkaz faktury do registru jako 'dodavatel/sloučení' (id nebo -);
-- čte vlastník databáze, ne přihlášený.
create or replace function pg_temp.dod(p_faktura uuid)
returns text language sql as $$
  select coalesce((select coalesce(f.dodavatel_id::text, '-') || '/' || coalesce(f.dodavatel_slouceni::text, '-')
                     from public.faktury f where f.id = p_faktura), '(žádná faktura)')
$$;

-- Řádek návrhů jako 'pocet/castka_czk/jine_meny/sporne|nesporne/vlastni|cizi/cíl';
-- '(nic)' když skupina není, 'chyba SQLSTATE' když funkce spadne. Čte ten,
-- kdo je zrovna přihlášený, jako obrazovka.
create or replace function pg_temp.navrh(p_tenant uuid, p_skupina text)
returns text language plpgsql as $$
declare
  v text;
begin
  select string_agg(n.pocet || '/' || n.castka_czk || '/' || n.jine_meny::text || '/'
                    || case when n.ico_sporne then 'sporne' else 'nesporne' end || '/'
                    || case when n.ico_vlastni then 'vlastni' else 'cizi' end || '/'
                    || coalesce(n.kontakt_nazev, '-'), ';')
    into v
    from public.navrhy_slouceni_dodavatelu(p_tenant) n
   where n.skupina is not distinct from p_skupina;
  return coalesce(v, '(nic)');
exception when others then
  return 'chyba ' || sqlstate;
end $$;

-- Názvy ve skupině návrhů v pořadí obrazovky jako 'alias:pocet:znamy:jiný dodavatel'.
create or replace function pg_temp.navrh_nazvy(p_tenant uuid, p_skupina text)
returns text language plpgsql as $$
declare
  v text;
begin
  select string_agg((e.x ->> 'alias') || ':' || (e.x ->> 'pocet') || ':' || (e.x ->> 'znamy') || ':'
                    || coalesce(e.x ->> 'jiny_dodavatel', '-'), ';' order by e.poradi)
    into v
    from public.navrhy_slouceni_dodavatelu(p_tenant) n
    cross join lateral jsonb_array_elements(n.nazvy) with ordinality as e(x, poradi)
   where n.skupina is not distinct from p_skupina;
  return coalesce(v, '(nic)');
exception when others then
  return 'chyba ' || sqlstate;
end $$;

-- Nabídka návrhu jako 'volba:jméno,jméno' nebo 'bez volby:jméno,…' —
-- rozhoduje člověk? a dodavatelé skupiny v pořadí obrazovky; '(nic)' když
-- skupina není, 'chyba SQLSTATE' když funkce spadne.
create or replace function pg_temp.nabidka(p_tenant uuid, p_skupina text)
returns text language plpgsql as $$
declare
  v text;
begin
  select case when n.volba then 'volba' else 'bez volby' end || ':'
         || coalesce((select string_agg(e.x ->> 'nazev', ',' order by e.poradi)
                        from jsonb_array_elements(n.kandidati) with ordinality as e(x, poradi)), '')
    into v
    from public.navrhy_slouceni_dodavatelu(p_tenant) n
   where n.skupina is not distinct from p_skupina;
  return coalesce(v, '(nic)');
exception when others then
  return 'chyba ' || sqlstate;
end $$;

-- Aliasy firmy jako 'alias>kontakt>sloučení' seřazené — porovnání „přesně".
create or replace function pg_temp.aliasy(p_tenant uuid)
returns text language sql as $$
  select coalesce(string_agg(a.alias || '>' || a.kontakt_id || '>' || a.slouceni_id, ',' order by a.alias), '(žádné)')
    from public.dodavatel_aliasy a where a.tenant_id = p_tenant
$$;

-- Odkazy všech faktur firmy jako 'číslo=dodavatel/sloučení' seřazené.
create or replace function pg_temp.odkazy(p_tenant uuid)
returns text language sql as $$
  select coalesce(string_agg(f.cislo_faktury || '=' || pg_temp.dod(f.id), ',' order by f.cislo_faktury, f.id), '(žádné)')
    from public.faktury f where f.tenant_id = p_tenant
$$;

-- Příprava jako služba: bez role a bez přihlášeného (PGlite pouští
-- scénáře jedním spojením, nastavení z předchozího by se přeneslo).
reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
-- PŘÍPRAVA
--
-- Firma A (Finance + Objednávky, Faktury otevřené, IČO 21249946 jen v testu):
--   Marie  — majitelka;
--   Ondřej — Faktury čtení + správa za celou firmu (ne majitel);
--   Klára  — jen Faktury čtení za celou firmu;
--   Filip  — Finance čtení + správa za celou firmu, BEZ Faktur;
--   Nela   — jen „Vidět objednávky a sklad" (purchasing.read);
--   Petr   — Faktury čtení + správa, ale jen na pobočce.
-- Firma B (cizí): Bohdan — majitel.
-- Platná IČO dodavatelů jen v testu: 12345679, 22222227, 33333335,
-- 44444443; 12345678 má špatnou kontrolní číslici.
-- =====================================================================

\set maj     11160000-0000-0000-0000-000000000001
\set spr_fak 11160000-0000-0000-0000-000000000002
\set cte_fak 11160000-0000-0000-0000-000000000003
\set spr_fin 11160000-0000-0000-0000-000000000004
\set nakup   11160000-0000-0000-0000-000000000005
\set pob_fak 11160000-0000-0000-0000-000000000006
\set cizi    11160000-0000-0000-0000-000000000007

insert into auth.users (id, email, raw_user_meta_data) values
  (:'maj',     'marie116@foodtab.cz',  '{"full_name":"Marie Stošestnáctá"}'),
  (:'spr_fak', 'ondrej116@foodtab.cz', '{"full_name":"Ondřej Stošestnáctý"}'),
  (:'cte_fak', 'klara116@foodtab.cz',  '{"full_name":"Klára Stošestnáctá"}'),
  (:'spr_fin', 'filip116@foodtab.cz',  '{"full_name":"Filip Stošestnáctý"}'),
  (:'nakup',   'nela116@foodtab.cz',   '{"full_name":"Nela Stošestnáctá"}'),
  (:'pob_fak', 'petr116@foodtab.cz',   '{"full_name":"Petr Stošestnáctý"}'),
  (:'cizi',    'bohdan116@foodtab.cz', '{"full_name":"Bohdan Stošestnáctý"}');

set role authenticated;
select set_config('test.user_id', :'maj', false);
select app.create_tenant('Krok116 Alfa s.r.o.', 'Marie Stošestnáctá') as firma \gset
select set_config('test.user_id', :'cizi', false);
select app.create_tenant('Krok116 Beta s.r.o.', 'Bohdan Stošestnáctý') as firma_b \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.tenant_modules (tenant_id, module_key)
values (:'firma', 'finance'), (:'firma', 'objednavky'), (:'firma_b', 'finance')
on conflict (tenant_id, module_key) do nothing;
update public.tenants set ico = '21249946' where id = :'firma';
insert into public.faktury_prevod (tenant_id, stav, zdroj, dokonceno_kdy) values
  (:'firma',   'dokonceno', 'krok116.test', now()),
  (:'firma_b', 'dokonceno', 'krok116.test', now());
insert into public.branches (tenant_id, name, slug) values (:'firma', 'Krok116 Pobočka', 'krok116-pobocka')
returning id as pobocka \gset

insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok116_sprava_faktur', 'Krok116 — správa faktur', 'provoz', true) returning id as z_spr_fak \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok116_cteni_faktur', 'Krok116 — čtení faktur', 'provoz', true) returning id as z_cte_fak \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok116_sprava_financi', 'Krok116 — správa financí', 'provoz', true) returning id as z_spr_fin \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok116_nakup', 'Krok116 — nákup', 'provoz', true) returning id as z_nakup \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_spr_fak', 'faktury.read'),
  (:'firma', :'z_spr_fak', 'faktury.manage'),
  (:'firma', :'z_cte_fak', 'faktury.read'),
  (:'firma', :'z_spr_fin', 'finance.read'),
  (:'firma', :'z_spr_fin', 'finance.manage'),
  (:'firma', :'z_nakup', 'purchasing.read');
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type) values
  (:'firma', :'spr_fak', :'z_spr_fak', 'Ondřej Stošestnáctý', 'hpp'),
  (:'firma', :'cte_fak', :'z_cte_fak', 'Klára Stošestnáctá', 'hpp'),
  (:'firma', :'spr_fin', :'z_spr_fin', 'Filip Stošestnáctý', 'hpp'),
  (:'firma', :'nakup',   :'z_nakup',   'Nela Stošestnáctá', 'hpp'),
  (:'firma', :'pob_fak', :'z_spr_fak', 'Petr Stošestnáctý', 'hpp');
insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'spr_fak', null, 'tenant', 'active'),
  (:'firma', :'cte_fak', null, 'tenant', 'active'),
  (:'firma', :'spr_fin', null, 'tenant', 'active'),
  (:'firma', :'nakup',   null, 'tenant', 'active');
insert into public.memberships (tenant_id, user_id, role_id, scope, status)
values (:'firma', :'pob_fak', null, 'branch', 'active') returning id as m_pob \gset
insert into public.membership_branches (membership_id, branch_id) values (:'m_pob', :'pobocka');

select pg_temp.check('příprava: firmy A a B s Finance a otevřenými Fakturami, A s Objednávkami a IČO 21249946',
  (select count(*) from public.tenant_modules
    where module_key = 'finance' and tenant_id in (:'firma', :'firma_b')) = 2
  and exists (select 1 from public.tenant_modules where module_key = 'objednavky' and tenant_id = :'firma')
  and (select ico from public.tenants where id = :'firma') = '21249946'
  and (select count(*) from public.faktury_prevod where tenant_id in (:'firma', :'firma_b') and stav = 'dokonceno') = 2);


\echo ''
\echo '== 1. Skupina registru: sdílené příklady (SQL i TS) ======================'

-- Blok mezi značkami čte scripts/finance-dodavatele.test.mjs a pouští ho
-- proti TS (skupinaRegistru v lib/dodavatel-registr.ts).
-- Tvar řádku: ('vlastní IČO firmy' | null, 'IČO z dokladu' | null,
-- 'název z dokladu' | null, 'skupina' | null).
create temp table k116_skupiny (vlastni text, ico text, nazev text, skupina text);
insert into k116_skupiny (vlastni, ico, nazev, skupina) values
-- PRIKLADY_SKUPIN_ZACATEK
  (null, '12345679', 'Makro Cash & Carry ČR s.r.o.', 'ico:12345679'),
  (null, ' 123 456 79 ', 'Makro', 'ico:12345679'),
  (null, 'CZ12345679', 'Jiný název pod stejným IČO', 'ico:12345679'),
  (null, 'cz 12345679', null, 'ico:12345679'),
  (null, '19', 'Malý dodavatel', 'ico:00000019'),
  ('21249946', '21249946', 'Krok116 Omyl s.r.o.', 'nazev:krok116 omyl'),
  ('21249946', ' 212 499 46', 'Krok116 Omyl s.r.o.', 'nazev:krok116 omyl'),
  ('21249946', '12345679', 'Makro', 'ico:12345679'),
  (null, '21249946', 'Krok116 Omyl s.r.o.', 'ico:21249946'),
  (null, '12345678', 'Makro Cash & Carry ČR s.r.o.', 'nazev:makro cash carry cr'),
  (null, '00000000', 'Pekárna Novák spol. s r.o.', 'nazev:pekarna novak'),
  (null, null, 'Pekárna Novák s. r. o.', 'nazev:pekarna novak'),
  (null, '', 'Pekárna Nováková', 'nazev:pekarna novakova'),
  (null, null, 'ČEZ Prodej, a.s., Duhová 1/425, Praha 4', 'nazev:cez prodej'),
  (null, null, 'PLZEŇSKÝ PRAZDROJ A.S.', 'nazev:plzensky prazdroj'),
  (null, 'CZ7001011234', 'Bistro Ü-Bahn GmbH & Co. KG', 'nazev:bistro u bahn'),
  ('21249946', '21249946', '', null),
  (null, '', 's.r.o.', null),
  (null, null, null, null)
-- PRIKLADY_SKUPIN_KONEC
;

select pg_temp.check('příklady skupin: aspoň 15, podle IČO i podle názvu i žádná — naměřeno: '
    || (select count(*) from k116_skupiny) || ' / ico ' || (select count(*) from k116_skupiny where skupina like 'ico:%')
    || ' / nazev ' || (select count(*) from k116_skupiny where skupina like 'nazev:%'),
  (select count(*) from k116_skupiny) >= 15
  and (select count(*) from k116_skupiny where skupina like 'ico:%') >= 5
  and (select count(*) from k116_skupiny where skupina like 'nazev:%') >= 5
  and (select count(*) from k116_skupiny where skupina is null) >= 2);
select pg_temp.check('příklady skupin: app.registr_skupina dává očekávané u každého — rozdíly: '
    || coalesce((select string_agg(format('%L/%L/%L → %s', vlastni, ico, nazev,
                                          coalesce(app.registr_skupina(vlastni, ico, nazev), 'NULL')), '; ')
                   from k116_skupiny
                  where app.registr_skupina(vlastni, ico, nazev) is distinct from skupina), 'žádné'),
  not exists (select 1 from k116_skupiny where app.registr_skupina(vlastni, ico, nazev) is distinct from skupina));
select pg_temp.check('alias je normalizovaný název z kroku 5 — skupina podle názvu nese přesně ho',
  not exists (select 1 from k116_skupiny
               where skupina like 'nazev:%'
                 and substr(skupina, 7) is distinct from app.dodavatel_normalizovat_nazev(nazev)));


\echo ''
\echo '== 2. Faktury před sloučením: živé tvary, nic se nepřiřadí samo ==========='

-- Firma A, jako příjem z e-mailu (služba):
--   MAKRO pod IČO 12345679 dvěma názvy (sporné), s duplicitou, upomínkou,
--   eurem a dokladem bez názvu s prázdnou měnou;
--   pivovar pod 22222227 jedním názvem; ruční kontrola s prázdnou měnou;
--   „Omyl" s IČO firmy; pekárna bez IČO dvěma různými názvy; řeznictví
--   s neplatným IČO; doklad bez názvu i IČO.
set role service_role;
select pg_temp.faktura(:'firma', 'Krok116 Makro Cash & Carry ČR s.r.o.', '12345679', 'K116-M1', 100000) as m1 \gset
select pg_temp.faktura(:'firma', 'KROK116 MAKRO Cash & Carry CR s.r.o., Jeremiášova 1249/7, Praha', 'CZ 123 456 79',
  'K116-M2', 50000) as m2 \gset
select pg_temp.faktura(:'firma', 'Krok116 Makro Cash and Carry ČR', '12345679', 'K116-M3', 30000, 'CZK',
  'Upomínka - zkontrolovat') as m3 \gset
select pg_temp.faktura(:'firma', 'Krok116 Makro Cash and Carry ČR', '12345679', 'K116-M4', 5000, 'EUR') as m4 \gset
select pg_temp.faktura(:'firma', 'Krok116 Makro Cash & Carry ČR s.r.o.', '12345679', 'K116-M1', 100000) as m5 \gset
select pg_temp.faktura(:'firma', '', '12345679', 'K116-M6', 20000, '') as m6 \gset
select pg_temp.faktura(:'firma', 'Krok116 Pivovar s.r.o.', '22222227', 'K116-P1', 200000) as p1 \gset
select pg_temp.faktura(:'firma', 'Krok116 Pivovar, a.s.', '22222227', 'K116-P2', 0, '',
  'Nutná ruční kontrola (chybí VS)') as p2 \gset
select pg_temp.faktura(:'firma', 'Krok116 Omyl s.r.o.', '21249946', 'K116-O1', 10000) as o1 \gset
select pg_temp.faktura(:'firma', 'Krok116 Omyl s.r.o.', null, 'K116-O2', 10000) as o2 \gset
select pg_temp.faktura(:'firma', 'Krok116 Pekárna Novák s.r.o.', null, 'K116-N1', 15000) as n1 \gset
select pg_temp.faktura(:'firma', 'Krok116 Pekárna Novák spol. s r.o.', '', 'K116-N2', 15000) as n2 \gset
select pg_temp.faktura(:'firma', 'Krok116 Pekárna Nováková', null, 'K116-N3', 7000) as n3 \gset
select pg_temp.faktura(:'firma', 'Krok116 Řeznictví', '12345678', 'K116-R1', 9000) as r1 \gset
select pg_temp.faktura(:'firma', '', null, 'K116-E1', 1000) as e1 \gset
select pg_temp.faktura(:'firma_b', 'Krok116 Makro Cash & Carry ČR s.r.o.', '12345679', 'K116-B1', 10000) as b1 \gset
reset role;

create temp table k116_pred as
select f.id, f.cislo_faktury, f.stav, f.mena, f.castka_haleru, f.duplicita, f.ke_kontrole, f.archivovano,
       f.dodavatel, f.dodavatel_ico, f.dodavatel_id, f.dodavatel_slouceni, f.datum_vystaveni, f.splatnost,
       f.vytvoreno_kdy, f.prevedeno_kdy
  from public.faktury f where f.tenant_id = :'firma';

select pg_temp.check('zkouška 11: živé tvary prošly a uložily se tak, jak přišly',
  (select stav || '|' || duplicita::text from k116_pred where id = :'m5') = 'Ke kontrole úhrady|true'
  and (select stav from k116_pred where id = :'m3') = 'Upomínka - zkontrolovat'
  and (select stav || '|' || mena from k116_pred where id = :'p2') = 'Nutná ruční kontrola (chybí VS)|'
  and (select mena from k116_pred where id = :'m6') = '');
select pg_temp.check('bez potvrzeného názvu se nic nepřiřadí samo: 15 faktur firmy A, žádná v registru — naměřeno: '
    || (select count(*) from k116_pred) || ' / s dodavatelem ' || (select count(dodavatel_id) from k116_pred),
  (select count(*) from k116_pred) = 15
  and not exists (select 1 from k116_pred where dodavatel_id is not null or dodavatel_slouceni is not null));
select pg_temp.check('registr firmy A je prázdný: žádný dodavatel, alias ani sloučení',
  not exists (select 1 from public.kontakty where tenant_id = :'firma')
  and not exists (select 1 from public.dodavatel_aliasy where tenant_id = :'firma')
  and not exists (select 1 from public.dodavatel_slouceni where tenant_id = :'firma'));


\echo ''
\echo '== 3. Návrhy sloučení: skupiny, upozornění, práva ========================='

set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('MAKRO: jedna skupina pod IČO, 6 dokladů, CZK zvlášť od eur, sporné, bez cíle — naměřeno: '
    || pg_temp.navrh(:'firma', 'ico:12345679'),
  pg_temp.navrh(:'firma', 'ico:12345679') = '6/300000/{"EUR": 5000}/sporne/cizi/-');
select pg_temp.check('sporné IČO, ke kterému zatím žádný dodavatel nepatří: není z čeho vybírat, vznikne nový — naměřeno: '
    || pg_temp.nabidka(:'firma', 'ico:12345679'),
  pg_temp.nabidka(:'firma', 'ico:12345679') = 'bez volby:');
select pg_temp.check('MAKRO: názvy podle počtu, doklad bez názvu zvlášť, žádný známý — naměřeno: '
    || pg_temp.navrh_nazvy(:'firma', 'ico:12345679'),
  pg_temp.navrh_nazvy(:'firma', 'ico:12345679')
    = 'krok116 makro cash carry cr:3:false:-;krok116 makro cash and carry cr:2:false:-;:1:false:-');
select pg_temp.check('pivovar: jeden název pod IČO, prázdná měna jako CZK, nesporné — naměřeno: '
    || pg_temp.navrh(:'firma', 'ico:22222227'),
  pg_temp.navrh(:'firma', 'ico:22222227') = '2/200000/{}/nesporne/cizi/-');
select pg_temp.check('vlastní IČO firmy není skupina; doklady s ním jdou podle názvu s upozorněním — naměřeno: '
    || pg_temp.navrh(:'firma', 'nazev:krok116 omyl'),
  pg_temp.navrh(:'firma', 'ico:21249946') = '(nic)'
  and pg_temp.navrh(:'firma', 'nazev:krok116 omyl') = '2/20000/{}/nesporne/vlastni/-');
select pg_temp.check('bez IČO se různé názvy nespojí: Pekárna Novák a Pekárna Nováková zvlášť',
  pg_temp.navrh(:'firma', 'nazev:krok116 pekarna novak') = '2/30000/{}/nesporne/cizi/-'
  and pg_temp.navrh(:'firma', 'nazev:krok116 pekarna novakova') = '1/7000/{}/nesporne/cizi/-');
select pg_temp.check('neplatné IČO = bez IČO: řeznictví podle názvu',
  pg_temp.navrh(:'firma', 'ico:12345678') = '(nic)'
  and pg_temp.navrh(:'firma', 'nazev:krok116 reznictvi') = '1/9000/{}/nesporne/cizi/-');
select pg_temp.check('doklad bez názvu i IČO: jen počet, nikam nepatří',
  pg_temp.navrh(:'firma', null) = '1/1000/{}/nesporne/cizi/-');
select pg_temp.check('návrhy celé firmy: 6 skupin a řádek bez skupiny, faktura cizí firmy v nich není — naměřeno: '
    || pg_temp.cislo(format('select count(*) from public.navrhy_slouceni_dodavatelu(%L)', :'firma'))
    || ' / dokladů ' || pg_temp.cislo(format('select sum(pocet) from public.navrhy_slouceni_dodavatelu(%L)', :'firma')),
  pg_temp.cislo(format('select count(*) from public.navrhy_slouceni_dodavatelu(%L)', :'firma')) = 7
  and pg_temp.cislo(format('select sum(pocet) from public.navrhy_slouceni_dodavatelu(%L)', :'firma')) = 15);

select pg_temp.check('čtenář Faktur nesmí slučovat: smi_spravovat_dodavatele = false',
  not public.smi_spravovat_dodavatele(:'firma'));
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('správa Faktur smí slučovat a vidí návrhy',
  public.smi_spravovat_dodavatele(:'firma')
  and pg_temp.navrh(:'firma', 'ico:22222227') = '2/200000/{}/nesporne/cizi/-');
select set_config('test.user_id', :'maj', false);
select pg_temp.check('majitelka smí slučovat',
  public.smi_spravovat_dodavatele(:'firma'));
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('Finance bez Faktur návrhy nevidí: 42501',
  pg_temp.spadne_hlaskou(format('select * from public.navrhy_slouceni_dodavatelu(%L)', :'firma'), '42501', 'Vidět přijaté faktury')
  and not public.smi_spravovat_dodavatele(:'firma'));
select set_config('test.user_id', :'nakup', false);
select pg_temp.check('Nákup návrhy nevidí: 42501',
  pg_temp.spadne_hlaskou(format('select * from public.navrhy_slouceni_dodavatelu(%L)', :'firma'), '42501', ''));
select set_config('test.user_id', :'pob_fak', false);
select pg_temp.check('správa Faktur jen na pobočce: návrhy nevidí a slučovat nesmí',
  pg_temp.spadne_hlaskou(format('select * from public.navrhy_slouceni_dodavatelu(%L)', :'firma'), '42501', '')
  and not public.smi_spravovat_dodavatele(:'firma'));
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('cizí firma návrhy firmy A nevidí: 42501',
  pg_temp.spadne_hlaskou(format('select * from public.navrhy_slouceni_dodavatelu(%L)', :'firma'), '42501', '')
  and not public.smi_spravovat_dodavatele(:'firma'));
select pg_temp.check('cizí firma ve svých návrzích vidí jen svou fakturu',
  pg_temp.navrh(:'firma_b', 'ico:12345679') = '1/10000/{}/nesporne/cizi/-');
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 4. Potvrzení: práva a chybné vstupy ===================================='

set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('čtenář Faktur nesloučí: 42501',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L)',
    :'firma', 'nazev:krok116 pekarna novak', 'Krok116 Pekárna'), '42501', 'Zadávat, schvalovat a mazat faktury'));
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('Finance bez Faktur nesloučí: 42501',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L)',
    :'firma', 'nazev:krok116 pekarna novak', 'Krok116 Pekárna'), '42501', ''));
select set_config('test.user_id', :'pob_fak', false);
select pg_temp.check('správa Faktur jen na pobočce nesloučí: 42501',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L)',
    :'firma', 'nazev:krok116 pekarna novak', 'Krok116 Pekárna'), '42501', ''));
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('cizí firma nesloučí ve firmě A: 42501',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L)',
    :'firma', 'nazev:krok116 pekarna novak', 'Krok116 Pekárna'), '42501', ''));

select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('vlastní IČO firmy jako skupina: 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma', 'ico:21249946', array['krok116 omyl'], 'Krok116 Omyl'), '23514', 'IČO vaší firmy'));
select pg_temp.check('neplatné IČO skupiny: 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma', 'ico:12345678', array['krok116 reznictvi'], 'Krok116 Řeznictví'), '23514', 'Neplatné IČO')
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma', 'ico: 12345679', array['krok116 makro cash carry cr'], 'Krok116 Makro'), '23514', 'Neplatné IČO'));
select pg_temp.check('nenormalizovaný název nebo žádný: 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma', 'ico:12345679', array['Krok116 Makro'], 'Krok116 Makro'), '23514', 'Neplatný název')
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma', 'ico:12345679', array[]::text[], 'Krok116 Makro'), '23514', 'Vyberte aspoň jeden')
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L)',
    :'firma', 'nazev:Krok116 Pekárna', 'Krok116 Pekárna'), '23514', 'Neplatný název skupiny'));
select pg_temp.check('neznámý tvar skupiny: 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L)',
    :'firma', 'krok116 pekarna novak', 'Krok116 Pekárna'), '23514', 'Neplatná skupina')
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, null, null, %L)',
    :'firma', 'Krok116 Pekárna'), '23514', 'Neplatná skupina'));
select pg_temp.check('nový dodavatel bez názvu: 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L)',
    :'firma', 'nazev:krok116 pekarna novak', '   '), '23514', 'Vyplňte název'));
-- Horní mez názvu drží i databáze (druhá linie za obrazovkou):
-- kontakty.nazev sám žádnou horní mez nemá.
select pg_temp.check('nový dodavatel s názvem delším než 200 znaků: 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L)',
    :'firma', 'nazev:krok116 pekarna novak', repeat('x', 201)), '23514', 'Vyplňte název'));
-- Název, který ve skupině IČO není, zkouší až kontrola za sloučením MAKRO
-- (oddíl 5) — tady by schovala rozbití, které sloučí celou skupinu.
select pg_temp.check('skupina bez nepřiřazených faktur: 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L)',
    :'firma', 'nazev:krok116 nikdo', 'Krok116 Nikdo'), '23514', 'žádná z vybraných'));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po odmítnutých pokusech registr pořád prázdný a faktury bez odkazu',
  not exists (select 1 from public.kontakty where tenant_id = :'firma')
  and not exists (select 1 from public.dodavatel_aliasy where tenant_id = :'firma')
  and not exists (select 1 from public.dodavatel_slouceni where tenant_id = :'firma')
  and not exists (select 1 from public.faktury where tenant_id = :'firma' and dodavatel_id is not null));


\echo ''
\echo '== 5. Sloučení: každá faktura zůstane, text beze změny, aliasy ============'

set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 pekarna novak', null, ' Krok116 Pekárna Novák ') as s_pek \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as k_pek from public.dodavatel_slouceni where id = :'s_pek' \gset

select pg_temp.check('pekárna: obě faktury s názvem Pekárna Novák u nového dodavatele, Nováková ne',
  pg_temp.dod(:'n1') = :'k_pek' || '/' || :'s_pek'
  and pg_temp.dod(:'n2') = :'k_pek' || '/' || :'s_pek'
  and pg_temp.dod(:'n3') = '-/-');
select pg_temp.check('pekárna: nový dodavatel v Kontaktech — dodavatel, bez IČO, název bez krajních mezer, kdo ho založil',
  (select je_dodavatel and not je_odberatel and ico is null and nazev = 'Krok116 Pekárna Novák'
          and created_by = :'spr_fak'::uuid and deleted_at is null
     from public.kontakty where id = :'k_pek'));
select pg_temp.check('pekárna: jeden alias a záznam sloučení s názvy, počtem a autorem',
  pg_temp.aliasy(:'firma') = 'krok116 pekarna novak>' || :'k_pek' || '>' || :'s_pek'
  and (select skupina = 'nazev:krok116 pekarna novak' and nazvy = array['krok116 pekarna novak'] and faktur = 2
              and kontakt_zalozen and potvrdil = :'spr_fak'::uuid and vraceno_kdy is null
         from public.dodavatel_slouceni where id = :'s_pek'));

set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select public.potvrdit_slouceni_dodavatelu(:'firma', 'ico:22222227', array['krok116 pivovar'], 'Krok116 Pivovar') as s_piv \gset
-- Sporné IČO: člověk vybere jen jeden ze dvou názvů.
select public.potvrdit_slouceni_dodavatelu(:'firma', 'ico:12345679', array['krok116 makro cash carry cr'], 'Krok116 Makro') as s_mak1 \gset
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 omyl', null, 'Krok116 Omyl') as s_omyl \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as k_piv from public.dodavatel_slouceni where id = :'s_piv' \gset
select kontakt_id as k_mak from public.dodavatel_slouceni where id = :'s_mak1' \gset
select kontakt_id as k_omyl from public.dodavatel_slouceni where id = :'s_omyl' \gset

select pg_temp.check('pivovar: obě faktury i s ruční kontrolou a prázdnou měnou, dodavatel s IČO',
  pg_temp.dod(:'p1') = :'k_piv' || '/' || :'s_piv'
  and pg_temp.dod(:'p2') = :'k_piv' || '/' || :'s_piv'
  and (select ico from public.kontakty where id = :'k_piv') = '22222227');
select pg_temp.check('sporné IČO: přiřazené jen faktury vybraného názvu i s duplicitou, druhý název a doklad bez názvu ne',
  pg_temp.dod(:'m1') = :'k_mak' || '/' || :'s_mak1'
  and pg_temp.dod(:'m2') = :'k_mak' || '/' || :'s_mak1'
  and pg_temp.dod(:'m5') = :'k_mak' || '/' || :'s_mak1'
  and pg_temp.dod(:'m3') = '-/-' and pg_temp.dod(:'m4') = '-/-' and pg_temp.dod(:'m6') = '-/-');
select pg_temp.check('sporné IČO: nový dodavatel vznikne bez IČO, i když firma má platné vlastní IČO — naměřeno: '
    || coalesce((select ico from public.kontakty where id = :'k_mak'), 'bez IČO'),
  (select ico is null and je_dodavatel and deleted_at is null from public.kontakty where id = :'k_mak'));
set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('název, který ve skupině IČO není: 23514 a nic se nepřiřadí',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma', 'ico:12345679', array['krok116 jiny makro'], 'Krok116 Jiné Makro'), '23514', 'žádná z vybraných')
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma', 'ico:22222227', array['krok116 jiny pivovar'], 'Krok116 Pivovar'), '23514', 'žádná z vybraných'));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po odmítnutém názvu: MAKRO pořád jen tři faktury vybraného názvu',
  (select count(*) from public.faktury where tenant_id = :'firma' and dodavatel_id = :'k_mak') = 3);
select pg_temp.check('vlastní IČO se do registru nezapíše: dodavatel Omyl bez IČO, obě faktury u něj',
  (select ico from public.kontakty where id = :'k_omyl') is null
  and pg_temp.dod(:'o1') = :'k_omyl' || '/' || :'s_omyl'
  and pg_temp.dod(:'o2') = :'k_omyl' || '/' || :'s_omyl');
select pg_temp.check('po sloučeních: všech 15 faktur firmy zůstalo, stejný počet i součet — naměřeno: '
    || (select count(*) || '/' || sum(castka_haleru) from public.faktury where tenant_id = :'firma'),
  (select count(*) || '/' || sum(castka_haleru) from public.faktury where tenant_id = :'firma')
    = (select count(*) || '/' || sum(castka_haleru) from k116_pred));
select pg_temp.check('po sloučeních: text, IČO, stav, měna, částka, příznaky a data každé faktury beze změny',
  (select count(*) from public.faktury f join k116_pred z on z.id = f.id
    where (f.cislo_faktury, f.stav, f.mena, f.castka_haleru, f.duplicita, f.ke_kontrole, f.archivovano,
           f.dodavatel, f.dodavatel_ico, f.datum_vystaveni, f.splatnost, f.vytvoreno_kdy, f.prevedeno_kdy)
          is not distinct from
          (z.cislo_faktury, z.stav, z.mena, z.castka_haleru, z.duplicita, z.ke_kontrole, z.archivovano,
           z.dodavatel, z.dodavatel_ico, z.datum_vystaveni, z.splatnost, z.vytvoreno_kdy, z.prevedeno_kdy)) = 15);
select pg_temp.check('sloučení v auditu: záznam sloučení i alias s autorem — naměřeno: '
    || (select count(*) from public.audit_log where tenant_id = :'firma'
          and action in ('dodavatel_slouceni.insert', 'dodavatel_alias.insert')),
  (select count(*) from public.audit_log where tenant_id = :'firma' and action = 'dodavatel_slouceni.insert') = 4
  and (select count(*) from public.audit_log where tenant_id = :'firma' and action = 'dodavatel_alias.insert') = 4
  and exists (select 1 from public.audit_log where tenant_id = :'firma' and action = 'dodavatel_slouceni.insert'
                 and entity_id = :'s_pek' and actor_id = :'spr_fak'));

set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('návrhy po sloučení: MAKRO zbylý název s cílem a pořád sporné — naměřeno: '
    || pg_temp.navrh(:'firma', 'ico:12345679') || ' / ' || pg_temp.navrh_nazvy(:'firma', 'ico:12345679'),
  pg_temp.navrh(:'firma', 'ico:12345679') = '3/50000/{"EUR": 5000}/sporne/cizi/Krok116 Makro'
  and pg_temp.navrh_nazvy(:'firma', 'ico:12345679') = 'krok116 makro cash and carry cr:2:false:-;:1:false:-');
select pg_temp.check('sporné IČO s jediným dodavatelem skupiny: rozhoduje člověk, MAKRO se nepředvybírá — naměřeno: '
    || pg_temp.nabidka(:'firma', 'ico:12345679') || ' / Nováková ' || pg_temp.nabidka(:'firma', 'nazev:krok116 pekarna novakova'),
  pg_temp.nabidka(:'firma', 'ico:12345679') = 'volba:Krok116 Makro'
  and pg_temp.nabidka(:'firma', 'nazev:krok116 pekarna novakova') = 'bez volby:');
select pg_temp.check('návrhy po sloučení: pekárna, pivovar a Omyl zmizely, Nováková zůstala',
  pg_temp.navrh(:'firma', 'nazev:krok116 pekarna novak') = '(nic)'
  and pg_temp.navrh(:'firma', 'ico:22222227') = '(nic)'
  and pg_temp.navrh(:'firma', 'nazev:krok116 omyl') = '(nic)'
  and pg_temp.navrh(:'firma', 'nazev:krok116 pekarna novakova') = '1/7000/{}/nesporne/cizi/-');
reset role;
select set_config('test.user_id', '', false);

-- Firma B: vlastní MAKRO (pro zkoušky cizí firmy níž).
set role authenticated;
select set_config('test.user_id', :'cizi', false);
select public.potvrdit_slouceni_dodavatelu(:'firma_b', 'ico:12345679', array['krok116 makro cash carry cr'], 'Krok116 Makro Beta') as s_b \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as kb_mak from public.dodavatel_slouceni where id = :'s_b' \gset
select pg_temp.check('firma B: vlastní dodavatel a alias, faktury firmy A beze změny',
  pg_temp.dod(:'b1') = :'kb_mak' || '/' || :'s_b'
  and (select tenant_id from public.kontakty where id = :'kb_mak') = :'firma_b'::uuid
  and pg_temp.dod(:'m3') = '-/-');
-- Stejný název má jako alias už firma A (sloučila ho dřív). Potvrzení
-- hledá vlastníka aliasu jen ve své firmě: firma B dostane alias vlastní
-- a její další faktura s tím názvem se přiřadí sama.
set role service_role;
select pg_temp.faktura(:'firma_b', 'Krok116 Makro Cash & Carry ČR s.r.o.', null, 'K116-B3', 1000) as b3 \gset
reset role;
select pg_temp.check('firma B: alias názvu, který má i firma A, patří B — nová faktura B s tím názvem jde k dodavateli B — naměřeno: '
    || coalesce((select string_agg(a.kontakt_id::text, ',') from public.dodavatel_aliasy a
                  where a.tenant_id = :'firma_b' and a.alias = 'krok116 makro cash carry cr'), 'bez aliasu')
    || ' / ' || pg_temp.dod(:'b3'),
  exists (select 1 from public.dodavatel_aliasy a
           where a.tenant_id = :'firma_b' and a.alias = 'krok116 makro cash carry cr'
             and a.kontakt_id = :'kb_mak'::uuid and a.slouceni_id = :'s_b'::uuid)
  and pg_temp.dod(:'b3') = :'kb_mak' || '/' || :'s_b');


\echo ''
\echo '== 6. Nové faktury: přiřazení jen podle potvrzeného názvu ================='

set role service_role;
select pg_temp.faktura(:'firma', 'Krok116 Makro Cash & Carry ČR s.r.o.', '12345679', 'K116-A1', 40000) as a1 \gset
select pg_temp.faktura(:'firma', 'Krok116 Makro Velkoobchod', '12345679', 'K116-A2', 1000) as a2 \gset
select pg_temp.faktura(:'firma', 'Krok116 Makro Cash & Carry ČR s.r.o.', '33333335', 'K116-A3', 1000) as a3 \gset
select pg_temp.faktura(:'firma', 'Krok116 Makro Cash & Carry ČR s.r.o.', '21249946', 'K116-A4', 1000) as a4 \gset
select pg_temp.faktura(:'firma', 'Krok116 Pekárna Novák', null, 'K116-A5', 15000) as a5 \gset
select pg_temp.faktura(:'firma', 'Krok116 Pekárna Nováková s.r.o.', null, 'K116-A6', 7000) as a6 \gset
select pg_temp.faktura(:'firma', 'Krok116 Pekárna Novák', '44444443', 'K116-A7', 1000) as a7 \gset
select pg_temp.faktura(:'firma', 'Krok116 Omyl s.r.o.', '21249946', 'K116-A10', 10000) as a10 \gset
select pg_temp.faktura(:'firma', 'Krok116 Omyl', null, 'K116-A11', 10000) as a11 \gset
select pg_temp.faktura(:'firma_b', 'Krok116 Pivovar s.r.o.', '22222227', 'K116-B2', 1000) as b2 \gset
reset role;

select pg_temp.check('známý název pod svým IČO: přiřazeno k dodavateli i sloučení, které název potvrdilo',
  pg_temp.dod(:'a1') = :'k_mak' || '/' || :'s_mak1');
select pg_temp.check('nový název pod známým sporným IČO: nic — jen návrh',
  pg_temp.dod(:'a2') = '-/-');
select pg_temp.check('známý název s jiným IČO: nic',
  pg_temp.dod(:'a3') = '-/-');
select pg_temp.check('známý název s IČO firmy: nic',
  pg_temp.dod(:'a4') = '-/-' and pg_temp.dod(:'a10') = '-/-');
select pg_temp.check('známý název bez IČO: přiřazeno — pekárna i Omyl',
  pg_temp.dod(:'a5') = :'k_pek' || '/' || :'s_pek'
  and pg_temp.dod(:'a11') = :'k_omyl' || '/' || :'s_omyl');
select pg_temp.check('jiný název bez IČO: nic, i když se liší jen koncovkou',
  pg_temp.dod(:'a6') = '-/-');
select pg_temp.check('název dodavatele bez IČO, ale doklad s IČO: nic',
  pg_temp.dod(:'a7') = '-/-');
select pg_temp.check('alias firmy A nic nepřiřadí ve firmě B',
  pg_temp.dod(:'b2') = '-/-');

set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('návrhy: nový název pod známým IČO sporný s cílem MAKRO — naměřeno: '
    || pg_temp.navrh_nazvy(:'firma', 'ico:12345679'),
  pg_temp.navrh(:'firma', 'ico:12345679') = '4/51000/{"EUR": 5000}/sporne/cizi/Krok116 Makro'
  and pg_temp.navrh_nazvy(:'firma', 'ico:12345679')
    = 'krok116 makro cash and carry cr:2:false:-;:1:false:-;krok116 makro velkoobchod:1:false:-');
select pg_temp.check('návrhy: známý název pod cizím IČO nese upozornění na jiného dodavatele — naměřeno: '
    || pg_temp.navrh_nazvy(:'firma', 'ico:33333335'),
  pg_temp.navrh(:'firma', 'ico:33333335') = '1/1000/{}/nesporne/cizi/-'
  and pg_temp.navrh_nazvy(:'firma', 'ico:33333335') = 'krok116 makro cash carry cr:1:false:Krok116 Makro');
select pg_temp.check('návrhy: známý název s IČO firmy jde k dodavateli toho názvu s upozorněním — naměřeno: '
    || pg_temp.navrh(:'firma', 'nazev:krok116 makro cash carry cr'),
  pg_temp.navrh(:'firma', 'nazev:krok116 makro cash carry cr') = '1/1000/{}/nesporne/vlastni/Krok116 Makro'
  and pg_temp.navrh_nazvy(:'firma', 'nazev:krok116 makro cash carry cr') = 'krok116 makro cash carry cr:1:true:-');
select pg_temp.check('jistý cíl podle potvrzeného názvu: člověk nevybírá, v nabídce jen ten cíl — naměřeno: '
    || pg_temp.nabidka(:'firma', 'nazev:krok116 makro cash carry cr') || ' / cizí IČO ' || pg_temp.nabidka(:'firma', 'ico:33333335'),
  pg_temp.nabidka(:'firma', 'nazev:krok116 makro cash carry cr') = 'bez volby:Krok116 Makro'
  and pg_temp.nabidka(:'firma', 'ico:33333335') = 'bez volby:');
reset role;
select set_config('test.user_id', '', false);

-- Chyba při přiřazení (tabulka aliasů chvíli chybí): faktura se uloží bez
-- odkazu, vložení nespadne. Výsledek se jen uloží a vyhodnotí až po
-- přejmenování zpět — selhaná kontrola by jinak nechala tabulku
-- přejmenovanou ve sdílené databázi CI a shodila cizí scénáře.
alter table public.dodavatel_aliasy rename to dodavatel_aliasy_k116;
set role service_role;
select pg_temp.projde(format('select pg_temp.faktura(%L, %L, null, %L)', :'firma', 'Krok116 Pekárna Novák', 'K116-CH1'))
  as chyba_prirazeni_proslo \gset
reset role;
alter table public.dodavatel_aliasy_k116 rename to dodavatel_aliasy;
select pg_temp.check('služba: chyba přiřazení vložení neshodí',
  :'chyba_prirazeni_proslo'::boolean);
select pg_temp.check('tabulka aliasů je zpátky',
  to_regclass('public.dodavatel_aliasy') is not null and to_regclass('public.dodavatel_aliasy_k116') is null);
select pg_temp.check('faktura vložená při chybě: bez odkazu',
  (select pg_temp.dod(f.id) from public.faktury f where f.tenant_id = :'firma' and f.cislo_faktury = 'K116-CH1') = '-/-');
set role service_role;
select pg_temp.faktura(:'firma', 'Krok116 Pekárna Novák', null, 'K116-CH2', 15000) as ch2 \gset
reset role;
select pg_temp.check('tatáž faktura bez chyby: přiřazená k pekárně',
  pg_temp.dod(:'ch2') = :'k_pek' || '/' || :'s_pek');


\echo ''
\echo '== 7. Přímý zápis: cizí firma, přihlášený, tabulky registru ============='

set role service_role;
select pg_temp.check('služba: faktura s dodavatelem cizí firmy neprojde — 23503',
  pg_temp.spadne_hlaskou(format('select pg_temp.faktura(%L, %L, null, %L, 1000, %L, %L, %L)',
    :'firma', 'Krok116 Podvrh', 'K116-X1', 'CZK', 'Ke kontrole úhrady', :'kb_mak'), '23503', ''));
select pg_temp.check('služba: faktura se sloučením cizí firmy neprojde — 23503',
  pg_temp.spadne_hlaskou(format('select pg_temp.faktura(%L, %L, null, %L, 1000, %L, %L, %L, %L)',
    :'firma', 'Krok116 Podvrh', 'K116-X2', 'CZK', 'Ke kontrole úhrady', :'k_mak', :'s_b'), '23503', ''));
select pg_temp.check('služba: odkaz faktury na dodavatele cizí firmy přepsat nejde — 23503',
  pg_temp.spadne_hlaskou(format('update public.faktury set dodavatel_id = %L where id = %L', :'kb_mak', :'n3'), '23503', ''));
-- Služba smí přiřadit dodavatele vlastní firmy (bez sloučení) — taková
-- faktura drží dodavatele při návratu níž.
select pg_temp.faktura(:'firma', 'Krok116 Makro ruční', null, 'K116-S1', 2000, 'CZK', 'Ke kontrole úhrady', :'k_mak') as s1 \gset
reset role;
select pg_temp.check('služba: dodavatel vlastní firmy projde a zůstane, bez sloučení',
  pg_temp.dod(:'s1') = :'k_mak' || '/-');

set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
-- Krok 4: přihlášený zakládá fakturu jen jako „Ke schválení" (schválený stav
-- odmítne spoušť faktury_hlida_uhradu), proto tenhle stav.
select pg_temp.faktura_zkus(:'firma', 'Krok116 Pivovar s.r.o.', '22222227', 'K116-A8', 3000, 'CZK', 'Ke schválení', :'k_mak', :'s_mak1') as a8 \gset
select pg_temp.faktura_zkus(:'firma', 'Krok116 Kdokoli', null, 'K116-A9', 3000, 'CZK', 'Ke schválení', :'kb_mak', :'s_b') as a9 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přihlášený si odkaz nepodvrhne: podvržený se zahodí, přiřadí se podle potvrzeného názvu',
  pg_temp.dod(:'a8') = :'k_piv' || '/' || :'s_piv');
select pg_temp.check('přihlášený s dodavatelem cizí firmy: odkaz vynulovaný, faktura uložená',
  pg_temp.dod(:'a9') = '-/-');

set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('přímý UPDATE odkazu na dodavatele pod přihlášeným: 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format('update public.faktury set dodavatel_id = %L where id = %L', :'k_mak', :'n3'),
    '42501', 'permission denied'));
select pg_temp.check('přímý UPDATE odkazu na sloučení pod přihlášeným: 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format('update public.faktury set dodavatel_slouceni = null where id = %L', :'n1'),
    '42501', 'permission denied'));
select pg_temp.check('přihlášený alias přímo nezapíše ani nesmaže: 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format('insert into public.dodavatel_aliasy (tenant_id, kontakt_id, alias, slouceni_id) values (%L, %L, %L, %L)',
    :'firma', :'k_mak', 'krok116 podvrh', :'s_mak1'), '42501', '')
  and pg_temp.spadne_hlaskou(format('delete from public.dodavatel_aliasy where tenant_id = %L', :'firma'), '42501', ''));
select pg_temp.check('přihlášený záznam sloučení přímo nezapíše ani nezmění: 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format($s$insert into public.dodavatel_slouceni (tenant_id, kontakt_id, kontakt_zalozen, skupina, nazvy, faktur)
                                  values (%L, %L, false, 'nazev:krok116 podvrh', '{krok116 podvrh}', 0)$s$, :'firma', :'k_mak'), '42501', '')
  and pg_temp.spadne_hlaskou(format('update public.dodavatel_slouceni set vraceno_kdy = now() where id = %L', :'s_mak1'), '42501', ''));
reset role;
set role service_role;
select pg_temp.check('služba alias ani sloučení přímo nezapíše: 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format('insert into public.dodavatel_aliasy (tenant_id, kontakt_id, alias, slouceni_id) values (%L, %L, %L, %L)',
    :'firma', :'k_mak', 'krok116 podvrh', :'s_mak1'), '42501', '')
  and pg_temp.spadne_hlaskou(format('update public.dodavatel_slouceni set vraceno_kdy = now() where id = %L', :'s_mak1'), '42501', ''));
-- Služba (Supabase service_role) obchází RLS: kdyby smazat směla, smaže
-- registr kterékoli firmy mimo návrat sloučení.
select pg_temp.check('služba alias ani záznam sloučení přímo nesmaže: 42501',
  pg_temp.spadne_hlaskou(format('delete from public.dodavatel_aliasy where tenant_id = %L', :'firma'), '42501', '')
  and pg_temp.spadne_hlaskou(format('delete from public.dodavatel_slouceni where tenant_id = %L and vraceno_kdy is not null', :'firma'), '42501', ''));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po pokusech přímým zápisem: aliasy a sloučení beze změny, faktura Nováková bez odkazu',
  (select count(*) from public.dodavatel_aliasy where tenant_id = :'firma') = 4
  and (select count(*) from public.dodavatel_slouceni where tenant_id = :'firma' and vraceno_kdy is null) = 4
  and pg_temp.dod(:'n3') = '-/-' and pg_temp.dod(:'n1') = :'k_pek' || '/' || :'s_pek');

set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('čtenář Faktur vidí aliasy a sloučení své firmy',
  (select count(*) from public.dodavatel_aliasy where tenant_id = :'firma') = 4
  and (select count(*) from public.dodavatel_slouceni where tenant_id = :'firma') = 4);
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('Finance vidí aliasy, sloučení Faktur ne — ověří CI',
  (select count(*) from public.dodavatel_aliasy where tenant_id = :'firma') = 4
  and (select count(*) from public.dodavatel_slouceni where tenant_id = :'firma') = 0);
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('cizí firma aliasy ani sloučení firmy A nevidí — ověří CI',
  (select count(*) from public.dodavatel_aliasy where tenant_id = :'firma') = 0
  and (select count(*) from public.dodavatel_slouceni where tenant_id = :'firma') = 0);
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 8. Druhé sloučení pod sporným IČO a návrat přesně ====================='

-- Stav těsně před druhým sloučením MAKRO — návrat ho musí obnovit přesně.
select pg_temp.odkazy(:'firma') as odkazy_pred_mak2 \gset
select pg_temp.aliasy(:'firma') as aliasy_pred_mak2 \gset

set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
-- Sporné IČO: dodavatele vybírá člověk — tady MAKRO, které už ve skupině je.
select public.potvrdit_slouceni_dodavatelu(:'firma', 'ico:12345679',
  array['krok116 makro cash and carry cr', ''], 'Tenhle název se nepoužije', false, :'k_mak') as s_mak2 \gset
-- Název, který patří MAKRO, pod jiným IČO: přiřadí se podle IČO, alias
-- zůstane u MAKRO.
select public.potvrdit_slouceni_dodavatelu(:'firma', 'ico:33333335', array['krok116 makro cash carry cr'], 'Krok116 Třetí') as s_ico3 \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as k_3 from public.dodavatel_slouceni where id = :'s_ico3' \gset

select pg_temp.check('druhé sloučení pod IČO: do existujícího dodavatele, nový název jako alias, doklad bez názvu bez aliasu',
  (select kontakt_id = :'k_mak'::uuid and not kontakt_zalozen and faktur = 3
              and nazvy = array['', 'krok116 makro cash and carry cr']
     from public.dodavatel_slouceni where id = :'s_mak2')
  and pg_temp.dod(:'m3') = :'k_mak' || '/' || :'s_mak2'
  and pg_temp.dod(:'m4') = :'k_mak' || '/' || :'s_mak2'
  and pg_temp.dod(:'m6') = :'k_mak' || '/' || :'s_mak2'
  and pg_temp.dod(:'a2') = '-/-'
  and exists (select 1 from public.dodavatel_aliasy where alias = 'krok116 makro cash and carry cr'
                 and kontakt_id = :'k_mak'::uuid and slouceni_id = :'s_mak2'::uuid)
  and not exists (select 1 from public.dodavatel_aliasy where tenant_id = :'firma' and alias = ''));
select pg_temp.check('název jiného dodavatele pod jiným IČO: faktura podle IČO k novému, alias zůstal u MAKRO',
  pg_temp.dod(:'a3') = :'k_3' || '/' || :'s_ico3'
  and (select ico from public.kontakty where id = :'k_3') = '33333335'
  and (select kontakt_id from public.dodavatel_aliasy where tenant_id = :'firma' and alias = 'krok116 makro cash carry cr') = :'k_mak'::uuid
  and not exists (select 1 from public.dodavatel_aliasy where slouceni_id = :'s_ico3'));

-- Návraty: práva a cizí firma.
set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('čtenář Faktur sloučení nevrátí: 42501',
  pg_temp.spadne_hlaskou(format('select * from public.vratit_slouceni_dodavatelu(%L, %L)', :'firma', :'s_mak2'), '42501', ''));
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('cizí firma sloučení firmy A nevrátí: 42501 i přes svou firmu',
  pg_temp.spadne_hlaskou(format('select * from public.vratit_slouceni_dodavatelu(%L, %L)', :'firma', :'s_mak2'), '42501', '')
  and pg_temp.spadne_hlaskou(format('select * from public.vratit_slouceni_dodavatelu(%L, %L)', :'firma_b', :'s_mak2'), '23514', 'nenalezeno'));
select set_config('test.user_id', :'spr_fak', false);
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_mak2') v) as vrat_mak2 \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('návrat druhého sloučení: 3 faktury, dodavatel zůstal — naměřeno: ' || :'vrat_mak2',
  :'vrat_mak2' = '3/false');
select pg_temp.check('návrat: odkazy všech faktur firmy přesně jako před sloučením — kromě faktury dalšího sloučení',
  pg_temp.odkazy(:'firma') = replace(:'odkazy_pred_mak2', 'K116-A3=-/-', 'K116-A3=' || :'k_3' || '/' || :'s_ico3'));
select pg_temp.check('návrat: aliasy přesně jako před sloučením',
  pg_temp.aliasy(:'firma') = :'aliasy_pred_mak2');
select pg_temp.check('návrat: sloučení označené jako vrácené i s tím, kdo vrátil, v auditu změna',
  (select vraceno_kdy is not null and vratil = :'spr_fak'::uuid from public.dodavatel_slouceni where id = :'s_mak2')
  and exists (select 1 from public.audit_log where tenant_id = :'firma' and action = 'dodavatel_slouceni.update'
                 and entity_id = :'s_mak2')
  and exists (select 1 from public.audit_log where tenant_id = :'firma' and action = 'dodavatel_alias.delete'));

set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('vrácené sloučení podruhé nevrátí: 23514',
  pg_temp.spadne_hlaskou(format('select * from public.vratit_slouceni_dodavatelu(%L, %L)', :'firma', :'s_mak2'), '23514', 'už je vrácené'));
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_mak1') v) as vrat_mak1 \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_pek') v) as vrat_pek \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_piv') v) as vrat_piv \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_omyl') v) as vrat_omyl \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_ico3') v) as vrat_ico3 \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('návrat MAKRO: i faktura přiřazená až po sloučení; dodavatel zůstal kvůli ruční faktuře služby — naměřeno: '
    || :'vrat_mak1',
  :'vrat_mak1' = '4/false'
  and pg_temp.dod(:'a1') = '-/-' and pg_temp.dod(:'m1') = '-/-'
  and pg_temp.dod(:'s1') = :'k_mak' || '/-'
  and (select deleted_at is null from public.kontakty where id = :'k_mak'));
select pg_temp.check('návrat pekárny, pivovaru a Omylu: i faktury přiřazené později; založení dodavatelé označeni jako smazaní — naměřeno: '
    || :'vrat_pek' || ' ' || :'vrat_piv' || ' ' || :'vrat_omyl' || ' ' || :'vrat_ico3',
  :'vrat_pek' = '4/true' and :'vrat_piv' = '3/true' and :'vrat_omyl' = '3/true' and :'vrat_ico3' = '1/true'
  and (select count(*) from public.kontakty
        where id in (:'k_pek', :'k_piv', :'k_omyl', :'k_3') and deleted_at is not null) = 4);
select pg_temp.check('po všech návratech: každá původní faktura bez odkazu jako před sloučením a beze změny',
  (select count(*) from public.faktury f join k116_pred z on z.id = f.id
    where (f.dodavatel_id, f.dodavatel_slouceni, f.cislo_faktury, f.stav, f.mena, f.castka_haleru, f.duplicita,
           f.ke_kontrole, f.dodavatel, f.dodavatel_ico)
          is not distinct from
          (z.dodavatel_id, z.dodavatel_slouceni, z.cislo_faktury, z.stav, z.mena, z.castka_haleru, z.duplicita,
           z.ke_kontrole, z.dodavatel, z.dodavatel_ico)) = 15);
select pg_temp.check('po všech návratech: firma A bez aliasů, jen faktura služby má dodavatele — naměřeno: '
    || (select count(dodavatel_id) from public.faktury where tenant_id = :'firma'),
  not exists (select 1 from public.dodavatel_aliasy where tenant_id = :'firma')
  and (select count(dodavatel_id) || '/' || count(dodavatel_slouceni) from public.faktury where tenant_id = :'firma') = '1/0');

-- Po návratu jde sloučit znovu: nový dodavatel (starý je smazaný).
set role authenticated;
select set_config('test.user_id', :'maj', false);
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 pekarna novak', null, 'Krok116 Pekárna Novák') as s_pek2 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po návratu jde znovu sloučit — nový dodavatel, všechny faktury toho názvu',
  (select kontakt_id <> :'k_pek'::uuid and kontakt_zalozen and faktur = 5 from public.dodavatel_slouceni where id = :'s_pek2')
  and (select count(*) from public.faktury where tenant_id = :'firma' and dodavatel_slouceni = :'s_pek2') = 5);

-- Skupina podle názvu, jehož alias patří dodavateli smazanému v Kontaktech.
update public.kontakty set deleted_at = now()
 where id = (select kontakt_id from public.dodavatel_slouceni where id = :'s_pek2');
set role service_role;
select pg_temp.faktura(:'firma', 'Krok116 Pekárna Novák', null, 'K116-A12', 15000) as a12 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('název smazaného dodavatele: nová faktura se nepřiřadí, sloučení podle názvu odmítne s návodem',
  pg_temp.dod(:'a12') = '-/-'
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L)',
    :'firma', 'nazev:krok116 pekarna novak', 'Krok116 Pekárna Třetí'), '23514', 'Vraťte sloučení'));
reset role;
select set_config('test.user_id', '', false);
update public.kontakty set deleted_at = null
 where id = (select kontakt_id from public.dodavatel_slouceni where id = :'s_pek2');


\echo ''
\echo '== 9. Kontakty: vlastní IČO, jedno IČO na dodavatele, Finance beze změny ==='

-- Ondřej (správa Faktur) a Filip (správa Financí) si založí každý vlastní
-- druhou firmu a mají v ní všechno — přesun kontaktu do ní by jinak
-- prošel politikou (USING přes firmu A, WITH CHECK přes vlastní firmu).
set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select app.create_tenant('Krok116 Ondřejova s.r.o.', 'Ondřej Stošestnáctý') as firma_o \gset
select set_config('test.user_id', :'spr_fin', false);
select app.create_tenant('Krok116 Filipova s.r.o.', 'Filip Stošestnáctý') as firma_f \gset
reset role;
select set_config('test.user_id', '', false);
insert into public.tenant_modules (tenant_id, module_key)
values (:'firma_o', 'finance'), (:'firma_f', 'finance')
on conflict (tenant_id, module_key) do nothing;
insert into public.faktury_prevod (tenant_id, stav, zdroj, dokonceno_kdy) values
  (:'firma_o', 'dokonceno', 'krok116.test', now()),
  (:'firma_f', 'dokonceno', 'krok116.test', now());

set role authenticated;
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('vlastní IČO firmy jako IČO dodavatele: 23514 — i s mezerami a CZ',
  pg_temp.spadne_hlaskou(format('insert into public.kontakty (tenant_id, nazev, ico, je_dodavatel) values (%L, %L, %L, true)',
    :'firma', 'Krok116 Vlastní', '21249946'), '23514', 'IČO vaší firmy')
  and pg_temp.spadne_hlaskou(format('insert into public.kontakty (tenant_id, nazev, ico, je_dodavatel) values (%L, %L, %L, true)',
    :'firma', 'Krok116 Vlastní', 'CZ 212 499 46'), '23514', 'IČO vaší firmy'));
select pg_temp.check('vlastní IČO u odběratele projde, přepnutí na dodavatele ne',
  pg_temp.projde(format('insert into public.kontakty (tenant_id, nazev, ico, je_odberatel) values (%L, %L, %L, true)',
    :'firma', 'Krok116 My sami', '21249946'))
  and pg_temp.spadne_hlaskou(format('update public.kontakty set je_dodavatel = true where tenant_id = %L and nazev = %L',
    :'firma', 'Krok116 My sami'), '23514', 'IČO vaší firmy'));
-- MAKRO ze sporného IČO IČO nemá; dodavatele s IČO 12345679 založí
-- Finance ručně.
select pg_temp.check('Finance založí dodavatele s IČO',
  pg_temp.projde(format('insert into public.kontakty (tenant_id, nazev, ico, je_dodavatel) values (%L, %L, %L, true)',
    :'firma', 'Krok116 Mlékárna', '12345679')));
select pg_temp.check('druhý dodavatel se stejným IČO v jiném zápisu: 23505',
  pg_temp.spadne_hlaskou(format('insert into public.kontakty (tenant_id, nazev, ico, je_dodavatel) values (%L, %L, %L, true)',
    :'firma', 'Krok116 Mlékárna podruhé', ' CZ 123 456 79'), '23505', 'kontakty_dodavatel_ico'));
select pg_temp.check('stejné IČO u odběratele projde; dodavatelé s neplatným IČO i bez něj projdou',
  pg_temp.projde(format('insert into public.kontakty (tenant_id, nazev, ico, je_odberatel) values (%L, %L, %L, true)',
    :'firma', 'Krok116 Makro jako odběratel', '12345679'))
  and pg_temp.projde(format('insert into public.kontakty (tenant_id, nazev, ico, je_dodavatel) values (%L, %L, %L, true)',
    :'firma', 'Krok116 Neplatné 1', '12345678'))
  and pg_temp.projde(format('insert into public.kontakty (tenant_id, nazev, ico, je_dodavatel) values (%L, %L, %L, true)',
    :'firma', 'Krok116 Neplatné 2', '12345678'))
  and pg_temp.projde(format('insert into public.kontakty (tenant_id, nazev, je_dodavatel) values (%L, %L, true)',
    :'firma', 'Krok116 Bez IČO')));
-- Zápis a čtení zvlášť: dotaz v téže kontrole by vložený řádek neviděl
-- (snímek z začátku příkazu).
select pg_temp.check('Finance zakládá odběratele jako v Jiných platbách',
  pg_temp.projde(format('insert into public.kontakty (tenant_id, nazev, ico, je_odberatel) values (%L, %L, %L, true)',
    :'firma', 'Krok116 Odběratel', '44444443')));
select pg_temp.check('Finance odběratele vidí tak, jak ho Jiné platby čtou — naměřeno: '
    || (select count(*) from public.kontakty
         where tenant_id = :'firma' and nazev = 'Krok116 Odběratel' and deleted_at is null),
  (select count(*) from public.kontakty
    where tenant_id = :'firma' and nazev = 'Krok116 Odběratel' and deleted_at is null) = 1);
select pg_temp.check('Finance vidí dodavatele z registru i odběratele, upraví je',
  (select count(*) from public.kontakty where tenant_id = :'firma' and id = :'k_mak') = 1
  and pg_temp.zmeneno(format('update public.kontakty set poznamka = %L where id = %L', 'Krok116 od Finance', :'k_mak')) = 1
  and pg_temp.zmeneno(format('update public.kontakty set poznamka = %L where tenant_id = %L and nazev = %L',
    'Krok116 od Finance', :'firma', 'Krok116 Odběratel')) = 1);
select pg_temp.check('Finance založí kontakt, který je dodavatel i odběratel',
  pg_temp.projde(format('insert into public.kontakty (tenant_id, nazev, je_dodavatel, je_odberatel) values (%L, %L, true, true)',
    :'firma', 'Krok116 Smíšený')));
select pg_temp.check('správa Financí kontakt do své druhé firmy nepřesune ani mu nezmění id: 42501',
  pg_temp.spadne_hlaskou(format('update public.kontakty set tenant_id = %L where tenant_id = %L and nazev = %L',
    :'firma_f', :'firma', 'Krok116 Odběratel'), '42501', 'přesunout do jiné firmy')
  and pg_temp.spadne_hlaskou(format('update public.kontakty set id = gen_random_uuid() where id = %L', :'k_mak'),
    '42501', 'změnit id'));

select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('čtenář Faktur vidí dodavatele, odběratele ne — ověří CI',
  (select count(*) from public.kontakty where tenant_id = :'firma' and id = :'k_mak') = 1
  and (select count(*) from public.kontakty where tenant_id = :'firma' and nazev = 'Krok116 Odběratel') = 0);
select pg_temp.check('čtenář Faktur kontakt nezmění: 0 řádků — ověří CI',
  pg_temp.zmeneno(format('update public.kontakty set poznamka = %L where id = %L', 'Krok116 od Kláry', :'k_mak')) = 0);
-- Zakládat dodavatele smí ze strany Faktur jen správa (faktury.manage);
-- čtenář má sousední právo faktury.read a tabulkový INSERT kontaktů.
select pg_temp.check('čtenář Faktur dodavatele nezaloží: 42501',
  pg_temp.spadne_hlaskou(format('insert into public.kontakty (tenant_id, nazev, je_dodavatel) values (%L, %L, true)',
    :'firma', 'Krok116 Od Kláry'), '42501', ''));
select set_config('test.user_id', :'nakup', false);
select pg_temp.check('Nákup vidí dodavatele, odběratele ne — ověří CI',
  (select count(*) from public.kontakty where tenant_id = :'firma' and id = :'k_mak') = 1
  and (select count(*) from public.kontakty where tenant_id = :'firma' and nazev = 'Krok116 Odběratel') = 0);
select pg_temp.check('Nákup dodavatele nezaloží: 42501',
  pg_temp.spadne_hlaskou(format('insert into public.kontakty (tenant_id, nazev, je_dodavatel) values (%L, %L, true)',
    :'firma', 'Krok116 Od Nely'), '42501', ''));
select set_config('test.user_id', :'pob_fak', false);
select pg_temp.check('správa Faktur jen na pobočce dodavatele nevidí — ověří CI',
  (select count(*) from public.kontakty where tenant_id = :'firma' and id = :'k_mak') = 0);
-- Petr má sousední právo faktury.manage, jen v rozsahu pobočky. Katalog
-- v oddílu 10 měří jen text politiky (firmy_s_pristupem, žádné .read);
-- jiný tvar práva nebo připojenou pobočkovou větev pozná jen tohle.
select pg_temp.check('správa Faktur jen na pobočce dodavatele nezaloží: 42501',
  pg_temp.spadne_hlaskou(format('insert into public.kontakty (tenant_id, nazev, je_dodavatel) values (%L, %L, true)',
    :'firma', 'Krok116 Od Petra'), '42501', ''));
-- Totéž pro úpravu (kontakty_registr_uprava). UPDATE bez WHERE, s konstantou
-- v SET a bez RETURNING nečte žádný sloupec — PostgreSQL proto uplatní jen
-- politiky pro UPDATE (kontakty_write, kontakty_registr_uprava), ne čtecí.
-- S WHERE by čtecí politika (Petr dodavatele nevidí, kontrola výš) díru
-- v úpravě zakryla. Změny se vrátí vždy — při rozbité politice by jinak
-- přepsal poznámky, na které se ptají další kontroly.
select pg_temp.zmeneno_a_vratit(format('update public.kontakty set poznamka = %L', 'Krok116 od Petra')) as upr_petr \gset
select pg_temp.check('správa Faktur jen na pobočce dodavatele nezmění: 0 řádků — naměřeno: ' || :'upr_petr',
  :'upr_petr'::integer = 0);
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('cizí firma dodavatele firmy A nevidí — ověří CI',
  (select count(*) from public.kontakty where tenant_id = :'firma') = 0);
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('správa Faktur založí a upraví dodavatele',
  pg_temp.projde(format('insert into public.kontakty (tenant_id, nazev, ico, je_dodavatel) values (%L, %L, %L, true)',
    :'firma', 'Krok116 Od Ondřeje', '44444443'))
  and pg_temp.zmeneno(format('update public.kontakty set poznamka = %L where id = %L', 'Krok116 od Ondřeje', :'k_mak')) = 1);
select pg_temp.check('správa Faktur odběratele nezaloží a dodavatele na odběratele nepřepne: 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format('insert into public.kontakty (tenant_id, nazev, je_odberatel) values (%L, %L, true)',
    :'firma', 'Krok116 Odběratel od Ondřeje'), '42501', '')
  and pg_temp.spadne_hlaskou(format('update public.kontakty set je_dodavatel = false where id = %L', :'k_mak'), '42501', ''));
select pg_temp.check('správa Faktur nezaloží dodavatele, který je zároveň odběratel nebo partner: 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format('insert into public.kontakty (tenant_id, nazev, je_dodavatel, je_odberatel) values (%L, %L, true, true)',
    :'firma', 'Krok116 Dodavatel i odběratel'), '42501', '')
  and pg_temp.spadne_hlaskou(format('insert into public.kontakty (tenant_id, nazev, je_dodavatel, je_partner) values (%L, %L, true, true)',
    :'firma', 'Krok116 Dodavatel i partner'), '42501', ''));
select pg_temp.check('správa Faktur dodavateli nepřidá roli odběratele ani partnera: 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format('update public.kontakty set je_odberatel = true where id = %L', :'k_mak'), '42501', '')
  and pg_temp.spadne_hlaskou(format('update public.kontakty set je_partner = true where id = %L', :'k_mak'), '42501', ''));
select pg_temp.check('správa Faktur nezmění kontakt, který je dodavatel i odběratel: 0 řádků — ověří CI',
  pg_temp.zmeneno(format('update public.kontakty set nazev = %L where tenant_id = %L and nazev = %L',
    'Krok116 Přepsaný', :'firma', 'Krok116 Smíšený')) = 0);
select pg_temp.check('správa Faktur dodavatele do své druhé firmy nepřesune: 42501',
  pg_temp.spadne_hlaskou(format('update public.kontakty set tenant_id = %L where id = %L', :'firma_o', :'k_mak'),
    '42501', 'přesunout do jiné firmy'));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po pokusech: MAKRO pořád dodavatel firmy A bez jiné role s poznámkou od Ondřeje, smíšený kontakt beze změny',
  (select je_dodavatel and not je_odberatel and not je_partner and tenant_id = :'firma'::uuid
          and poznamka = 'Krok116 od Ondřeje' from public.kontakty where id = :'k_mak')
  and (select tenant_id = :'firma'::uuid from public.kontakty where tenant_id = :'firma' and nazev = 'Krok116 Odběratel')
  and exists (select 1 from public.kontakty where tenant_id = :'firma' and nazev = 'Krok116 Smíšený')
  and not exists (select 1 from public.kontakty where tenant_id in (:'firma_o', :'firma_f')));


\echo ''
\echo '== 9b. Firma C: IČO firmy prázdné, neplatné, pak doplněné ================='

-- Jako v ostré DB: tenants.ico prázdné nebo neplatné (12345678 neprojde
-- kontrolní číslicí) a AI přečte IČO firmy 21249946 jako IČO dodavatele
-- u různých dodavatelů. Pojistka nesmí záviset na tom, že je IČO firmy
-- vyplněné: IČO se dodavateli nezapíše, sporné IČO jde rozdělit do
-- různých dodavatelů a po doplnění IČO firmy se nic samo nepřiřadí.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select app.create_tenant('Krok116 Gama s.r.o.', 'Marie Stošestnáctá') as firma_c \gset
reset role;
select set_config('test.user_id', '', false);
insert into public.tenant_modules (tenant_id, module_key) values (:'firma_c', 'finance')
on conflict (tenant_id, module_key) do nothing;
insert into public.faktury_prevod (tenant_id, stav, zdroj, dokonceno_kdy)
values (:'firma_c', 'dokonceno', 'krok116.test', now());
update public.tenants set ico = null where id = :'firma_c';

set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Bidfood s.r.o.', '21249946', 'K116C-1', 10000) as c1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('IČO firmy prázdné: IČO 21249946 jedním názvem je běžná skupina podle IČO — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:21249946'),
  pg_temp.navrh(:'firma_c', 'ico:21249946') = '1/10000/{}/nesporne/cizi/-');
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:21249946', array['krok116c bidfood'], 'Krok116C Bidfood') as sc_bid \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as kc_bid from public.dodavatel_slouceni where id = :'sc_bid' \gset
select pg_temp.check('IČO firmy prázdné: nový dodavatel vznikne bez IČO, faktura u něj — naměřeno: '
    || coalesce((select ico from public.kontakty where id = :'kc_bid'), 'bez IČO'),
  (select ico is null and je_dodavatel from public.kontakty where id = :'kc_bid')
  and pg_temp.dod(:'c1') = :'kc_bid' || '/' || :'sc_bid');

update public.tenants set ico = '12345678' where id = :'firma_c';
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Makro s.r.o.', '21249946', 'K116C-2', 20000) as c2 \gset
select pg_temp.faktura(:'firma_c', 'Krok116C Bidfood', 'CZ 212 499 46', 'K116C-3', 30000) as c3 \gset
reset role;
select pg_temp.check('IČO firmy neplatné: potvrzená dvojice název a IČO přiřadí novou fakturu i bez IČO v Kontaktech, jiný název ne',
  pg_temp.dod(:'c3') = :'kc_bid' || '/' || :'sc_bid'
  and pg_temp.dod(:'c2') = '-/-');

set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('druhý název pod IČO: sporné, navržený cíl je dodavatel prvního sloučení — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:21249946') || ' / ' || pg_temp.navrh_nazvy(:'firma_c', 'ico:21249946'),
  pg_temp.navrh(:'firma_c', 'ico:21249946') = '1/20000/{}/sporne/cizi/Krok116C Bidfood'
  and pg_temp.navrh_nazvy(:'firma_c', 'ico:21249946') = 'krok116c makro:1:false:-');
select pg_temp.check('druhý název pod IČO: rozhoduje člověk, Bidfood se nepředvybírá — naměřeno: '
    || pg_temp.nabidka(:'firma_c', 'ico:21249946'),
  pg_temp.nabidka(:'firma_c', 'ico:21249946') = 'volba:Krok116C Bidfood');
select pg_temp.check('sporné IČO bez výběru dodavatele: 23514 a nic se nepřiřadí',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma_c', 'ico:21249946', '{"krok116c makro"}', 'Krok116C Makro'), '23514', 'vyberte, ke kterému dodavateli')
  and pg_temp.dod(:'c2') = '-/-');
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:21249946', array['krok116c makro'], 'Krok116C Makro', true) as sc_mak \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as kc_mak from public.dodavatel_slouceni where id = :'sc_mak' \gset
select pg_temp.check('sporné IČO: druhý název jde do nového dodavatele místo navrženého, oba bez IČO',
  :'kc_mak' <> :'kc_bid'
  and pg_temp.dod(:'c2') = :'kc_mak' || '/' || :'sc_mak'
  and (select kontakt_zalozen from public.dodavatel_slouceni where id = :'sc_mak')
  and (select ico is null from public.kontakty where id = :'kc_mak')
  and pg_temp.dod(:'c1') = :'kc_bid' || '/' || :'sc_bid');
select pg_temp.check('oddělení přes nového dodavatele se zapíše jako oddělení, první sloučení ne — naměřeno: '
    || (select oddeleno::text from public.dodavatel_slouceni where id = :'sc_mak') || '/'
    || (select oddeleno::text from public.dodavatel_slouceni where id = :'sc_bid'),
  (select oddeleno from public.dodavatel_slouceni where id = :'sc_mak')
  and not (select oddeleno from public.dodavatel_slouceni where id = :'sc_bid'));
select pg_temp.check('firma C po sloučeních: žádný dodavatel s IČO 21249946, každý název u svého',
  not exists (select 1 from public.kontakty
               where tenant_id = :'firma_c' and je_dodavatel
                 and app.dodavatel_normalizovat_ico(ico) = '21249946')
  and pg_temp.aliasy(:'firma_c') = 'krok116c bidfood>' || :'kc_bid' || '>' || :'sc_bid'
                                   || ',krok116c makro>' || :'kc_mak' || '>' || :'sc_mak');

set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Třetí', '21249946', 'K116C-4', 40000) as c4 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('třetí název pod IČO po oddělení druhého: sporné a bez cíle, na výběr oba dodavatelé skupiny rovnocenně — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:21249946') || ' / ' || pg_temp.nabidka(:'firma_c', 'ico:21249946'),
  pg_temp.navrh(:'firma_c', 'ico:21249946') = '1/40000/{}/sporne/cizi/-'
  and pg_temp.nabidka(:'firma_c', 'ico:21249946') = 'volba:Krok116C Bidfood,Krok116C Makro');
reset role;
select set_config('test.user_id', '', false);

-- Majitel doplní platné IČO firmy.
update public.tenants set ico = '21249946' where id = :'firma_c';
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Bidfood s.r.o.', '21249946', 'K116C-5', 50000) as c5 \gset
reset role;
select pg_temp.check('IČO firmy doplněné: potvrzená dvojice s IČO firmy už nic nepřiřadí',
  pg_temp.dod(:'c5') = '-/-');
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('IČO firmy doplněné: doklad jde podle názvu k Bidfoodu s upozorněním na IČO firmy — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'nazev:krok116c bidfood'),
  pg_temp.navrh(:'firma_c', 'nazev:krok116c bidfood') = '1/50000/{}/nesporne/vlastni/Krok116C Bidfood'
  and pg_temp.navrh(:'firma_c', 'ico:21249946') = '(nic)');
select pg_temp.check('nový dodavatel místo navrženého mimo sporné IČO: 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, null, %L, true)',
    :'firma_c', 'nazev:krok116c bidfood', 'Krok116C Bidfood podruhé'), '23514', 'jen u sporného IČO'));
reset role;
select set_config('test.user_id', '', false);

-- Registr zná dodavatele pod jiným názvem: Pekař je v registru podle
-- názvu z dokladu bez IČO, Finance mu pak v Kontaktech doplní IČO a pod
-- tím IČO přijde jiný název. Pod IČO je jediný název (pravidlo kroku 5
-- nic nepozná), sporné je podle registru: nic předvybrané, nic samo.
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Pekař', null, 'K116C-P1', 11000) as cp1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'nazev:krok116c pekar', null, 'Krok116C Pekař') as sc_pek \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as kc_pek from public.dodavatel_slouceni where id = :'sc_pek' \gset
update public.kontakty set ico = '55555551' where id = :'kc_pek';
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Pekařství Novotný', '55555551', 'K116C-P2', 12000) as cp2 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('jiný název pod IČO dodavatele, kterého registr zná pod jeho názvem: sporné s cílem, nic samo — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:55555551') || ' / ' || pg_temp.dod(:'cp2'),
  pg_temp.navrh(:'firma_c', 'ico:55555551') = '1/12000/{}/sporne/cizi/Krok116C Pekař'
  and pg_temp.nabidka(:'firma_c', 'ico:55555551') = 'volba:Krok116C Pekař'
  and pg_temp.dod(:'cp2') = '-/-'
  and pg_temp.dod(:'cp1') = :'kc_pek' || '/' || :'sc_pek');
-- Potvrzení počítá sporné IČO stejně jako návrh (i podle registru): kde
-- návrh říká „rozhoduje člověk", bez výběru odmítne a oddělení do nového
-- dodavatele pustí.
select pg_temp.check('jiný název pod IČO dodavatele, kterého registr zná pod jeho názvem: potvrzení bez výběru 23514 a nic se nepřiřadí',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma_c', 'ico:55555551', '{"krok116c pekarstvi novotny"}', 'Krok116C Pekařství'), '23514', 'vyberte, ke kterému dodavateli')
  and pg_temp.dod(:'cp2') = '-/-');
select pg_temp.projde(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L, true)',
  :'firma_c', 'ico:55555551', '{"krok116c pekarstvi novotny"}', 'Krok116C Pekařství')) as cp2_oddeleno \gset
reset role;
select set_config('test.user_id', '', false);
-- Nový dodavatel vznikl TÍMHLE voláním (sloučení s kontakt_zalozen
-- a oddeleno) a IČO, o které je spor, nedostal.
select pg_temp.check('jiný název pod IČO dodavatele, kterého registr zná pod jeho názvem: člověk ho oddělí do nového dodavatele, ne k Pekaři — naměřeno: '
    || :'cp2_oddeleno' || ' / ' || pg_temp.dod(:'cp2')
    || ' / založen/odděleno ' || coalesce((select s.kontakt_zalozen::text || '/' || s.oddeleno::text from public.dodavatel_slouceni s
                                             where s.id = (select f.dodavatel_slouceni from public.faktury f where f.id = :'cp2')), '-')
    || ' / IČO ' || coalesce((select coalesce(quote_literal(k.ico), 'null') from public.kontakty k
                               where k.id = (select f.dodavatel_id from public.faktury f where f.id = :'cp2')), '-'),
  :'cp2_oddeleno'::boolean
  and pg_temp.dod(:'cp2') <> '-/-'
  and pg_temp.dod(:'cp2') not like :'kc_pek' || '/%'
  and (select s.kontakt_zalozen and s.oddeleno from public.dodavatel_slouceni s
        where s.id = (select f.dodavatel_slouceni from public.faktury f where f.id = :'cp2'))
  and (select k.ico is null from public.kontakty k
        where k.id = (select f.dodavatel_id from public.faktury f where f.id = :'cp2')));

-- Dodavatel S IČO z doby, kdy firma měla jiné IČO; pak se IČO firmy změní
-- na jeho IČO.
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Mlékárna', '44444443', 'K116C-6', 60000) as c6 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:44444443', array['krok116c mlekarna'], 'Krok116C Mlékárna') as sc_mlek \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as kc_mlek from public.dodavatel_slouceni where id = :'sc_mlek' \gset
select pg_temp.check('IČO firmy platné a IČO nesporné: nový dodavatel IČO dostane',
  (select ico from public.kontakty where id = :'kc_mlek') = '44444443'
  and pg_temp.dod(:'c6') = :'kc_mlek' || '/' || :'sc_mlek');
update public.tenants set ico = '44444443' where id = :'firma_c';
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Mlékárna', '44444443', 'K116C-7', 70000) as c7 \gset
reset role;
select pg_temp.check('IČO firmy změněné na IČO dodavatele: jeho název s tím IČO nic nepřiřadí',
  pg_temp.dod(:'c7') = '-/-');

-- Alias patří kontaktu, který Finance přepne na odběratele a přejmenuje:
-- návrhy (běží s právy vlastníka) jeho nové jméno neprozradí.
update public.kontakty set je_dodavatel = false, je_odberatel = true, nazev = 'Krok116C Tajný odběratel'
 where id = :'kc_bid';
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Bidfood', '33333335', 'K116C-8', 80000) as c8 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('název kontaktu, který už není dodavatel: návrh jméno neukáže — naměřeno: '
    || pg_temp.navrh_nazvy(:'firma_c', 'ico:33333335'),
  pg_temp.navrh_nazvy(:'firma_c', 'ico:33333335') = 'krok116c bidfood:1:false:');
reset role;
select set_config('test.user_id', '', false);
-- Tentýž název bez IČO: IČO nic neodmítne, rozhoduje jen role kontaktu.
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Bidfood', null, 'K116C-9', 1000) as c9 \gset
reset role;
select pg_temp.check('název kontaktu, který už není dodavatel: nová faktura bez IČO se k němu sama nepřiřadí — naměřeno: '
    || pg_temp.dod(:'c9'),
  pg_temp.dod(:'c9') = '-/-');


\echo ''
\echo '== 9c. Oddělení názvu nezablokuje zbytek skupiny IČO ======================'

-- Jeden dodavatel pod IČO třemi zápisy a k tomu omylem přečtený cizí
-- název. Člověk sloučí první zápis, omyl oddělí do nového dodavatele
-- a zbylé zápisy musí jít sloučit do prvního dodavatele — ne jen do
-- třetího, protože stejný název odmítne unikátní název kontaktů.
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Alfa Velkoobchod', '77777778', 'K116C-A1', 1000) as ca1 \gset
select pg_temp.faktura(:'firma_c', 'Krok116C Alfa Sklad', '77777778', 'K116C-A2', 2000) as ca2 \gset
select pg_temp.faktura(:'firma_c', 'Krok116C Alfa Praha', '77777778', 'K116C-A3', 4000) as ca3 \gset
select pg_temp.faktura(:'firma_c', 'Krok116C Beta Omyl', '77777778', 'K116C-A4', 8000) as ca4 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:77777778', array['krok116c alfa velkoobchod'], 'Krok116C Alfa') as sa1 \gset
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:77777778', array['krok116c beta omyl'], 'Krok116C Beta', true) as sa2 \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as ka1 from public.dodavatel_slouceni where id = :'sa1' \gset
select kontakt_id as ka2 from public.dodavatel_slouceni where id = :'sa2' \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('po oddělení omylem přečteného názvu: cíl neurčuje pořadí sloučení, na výběr oba dodavatelé — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:77777778') || ' / ' || pg_temp.nabidka(:'firma_c', 'ico:77777778'),
  pg_temp.navrh(:'firma_c', 'ico:77777778') = '2/6000/{}/sporne/cizi/-'
  and pg_temp.nabidka(:'firma_c', 'ico:77777778') = 'volba:Krok116C Alfa,Krok116C Beta');
select pg_temp.check('po oddělení bez výběru dodavatele: 23514, databáze za člověka nevybere',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null)',
    :'firma_c', 'ico:77777778', '{"krok116c alfa sklad","krok116c alfa praha"}'), '23514', 'vyberte, ke kterému dodavateli'));
select pg_temp.check('po oddělení jde zbytek sloučit do prvního dodavatele vybraného z nabídky, bez nového názvu',
  pg_temp.projde(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null, false, %L)',
    :'firma_c', 'ico:77777778', '{"krok116c alfa sklad","krok116c alfa praha"}', :'ka1')));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('pod IČO po oddělení a sloučení zbytku dva dodavatelé, ne tři: zápisy prvního u něj, omyl u odděleného — naměřeno: '
    || (select count(distinct dodavatel_id) from public.faktury where tenant_id = :'firma_c' and dodavatel_ico = '77777778')
    || ' / ' || (select count(*) from public.kontakty where tenant_id = :'firma_c' and nazev like 'Krok116C Alfa%'),
  (select count(distinct dodavatel_id) from public.faktury where tenant_id = :'firma_c' and dodavatel_ico = '77777778') = 2
  and pg_temp.dod(:'ca1') = :'ka1' || '/' || :'sa1'
  and pg_temp.dod(:'ca2') like :'ka1' || '/%'
  and pg_temp.dod(:'ca3') like :'ka1' || '/%'
  and pg_temp.dod(:'ca4') = :'ka2' || '/' || :'sa2'
  and :'ka1' <> :'ka2'
  and (select count(*) from public.kontakty where tenant_id = :'firma_c' and nazev like 'Krok116C Alfa%') = 1);

-- Dva dodavatelé ze sloučení BEZ oddělení pod jedním IČO: první mezitím
-- nebyl dodavatel, takže druhé sloučení založilo nového. Pak je první
-- zase dodavatel — cíl není, rozhodne člověk.
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Gama Jedna', '88888886', 'K116C-G1', 1000) as cg1 \gset
select pg_temp.faktura(:'firma_c', 'Krok116C Gama Dva', '88888886', 'K116C-G2', 2000) as cg2 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:88888886', array['krok116c gama jedna'], 'Krok116C Gama Jedna') as sg1 \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as kg1 from public.dodavatel_slouceni where id = :'sg1' \gset
update public.kontakty set je_dodavatel = false, je_odberatel = true where id = :'kg1';
set role authenticated;
select set_config('test.user_id', :'maj', false);
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:88888886', array['krok116c gama dva'], 'Krok116C Gama Dva') as sg2 \gset
reset role;
select set_config('test.user_id', '', false);
update public.kontakty set je_dodavatel = true, je_odberatel = false where id = :'kg1';
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Gama Tři', '88888886', 'K116C-G3', 4000) as cg3 \gset
reset role;
select pg_temp.check('druhé sloučení bez navrženého cíle se nezapíše jako oddělení a založí jiného dodavatele',
  not (select oddeleno from public.dodavatel_slouceni where id = :'sg2')
  and (select kontakt_id from public.dodavatel_slouceni where id = :'sg2') <> :'kg1'::uuid);
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('dva dodavatelé ze sloučení bez oddělení pod jedním IČO: sporné a bez cíle — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:88888886'),
  pg_temp.navrh(:'firma_c', 'ico:88888886') = '1/4000/{}/sporne/cizi/-'
  and pg_temp.nabidka(:'firma_c', 'ico:88888886') = 'volba:Krok116C Gama Dva,Krok116C Gama Jedna');
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 9d. Návrat sloučení nesmaže kontakt, který Finance vede i jinak ========'

-- Správa Faktur sloučí doklady bez IČO do nových dodavatelů. Finance pak
-- z prvního udělá i odběratele, z druhého jen odběratele, z třetího
-- i partnera a pátému vezme roli dodavatele (bez jiné role); čtvrtý
-- zůstane čistý dodavatel. Návrat sloučení všechny faktury vrátí,
-- kontakty, které nejsou čistý dodavatel, ale v Kontaktech zůstanou —
-- Zakázky a Jiné platby by o ně přišly a správa Faktur je přímo měnit
-- nesmí (politiky kontakty_registr_*). Čistý dodavatel se odebere.
set role service_role;
select pg_temp.faktura(:'firma', 'Krok116 Návrat Smíšený', null, 'K116-NS1', 1000) as ns1 \gset
select pg_temp.faktura(:'firma', 'Krok116 Návrat Odběratel', null, 'K116-NO1', 2000) as no1 \gset
select pg_temp.faktura(:'firma', 'Krok116 Návrat Partner', null, 'K116-NP1', 3000) as np1 \gset
select pg_temp.faktura(:'firma', 'Krok116 Návrat Čistý', null, 'K116-NC1', 4000) as nc1 \gset
select pg_temp.faktura(:'firma', 'Krok116 Návrat Bez role', null, 'K116-NB1', 5000) as nb1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 navrat smiseny', null, 'Krok116 Návrat Smíšený') as s_ns \gset
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 navrat odberatel', null, 'Krok116 Návrat Odběratel') as s_no \gset
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 navrat partner', null, 'Krok116 Návrat Partner') as s_np \gset
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 navrat cisty', null, 'Krok116 Návrat Čistý') as s_nc \gset
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 navrat bez role', null, 'Krok116 Návrat Bez role') as s_nb \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as k_ns from public.dodavatel_slouceni where id = :'s_ns' \gset
select kontakt_id as k_no from public.dodavatel_slouceni where id = :'s_no' \gset
select kontakt_id as k_np from public.dodavatel_slouceni where id = :'s_np' \gset
select kontakt_id as k_nc from public.dodavatel_slouceni where id = :'s_nc' \gset
select kontakt_id as k_nb from public.dodavatel_slouceni where id = :'s_nb' \gset
set role authenticated;
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('Finance udělá ze sloučením založených dodavatelů i odběratele, jen odběratele, i partnera a kontakt bez role',
  pg_temp.zmeneno(format('update public.kontakty set je_odberatel = true where id = %L', :'k_ns')) = 1
  and pg_temp.zmeneno(format('update public.kontakty set je_dodavatel = false, je_odberatel = true where id = %L', :'k_no')) = 1
  and pg_temp.zmeneno(format('update public.kontakty set je_partner = true where id = %L', :'k_np')) = 1
  and pg_temp.zmeneno(format('update public.kontakty set je_dodavatel = false where id = %L', :'k_nb')) = 1);
select set_config('test.user_id', :'spr_fak', false);
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_ns') v) as vrat_ns \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_no') v) as vrat_no \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_np') v) as vrat_np \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_nc') v) as vrat_nc \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_nb') v) as vrat_nb \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('návrat správou Faktur: kontakt, který je i odběratel, jen odběratel nebo i partner, v Kontaktech zůstane — naměřeno: '
    || :'vrat_ns' || ' ' || :'vrat_no' || ' ' || :'vrat_np',
  :'vrat_ns' = '1/false' and :'vrat_no' = '1/false' and :'vrat_np' = '1/false'
  and (select count(*) from public.kontakty where id in (:'k_ns', :'k_no', :'k_np') and deleted_at is null) = 3
  and pg_temp.dod(:'ns1') = '-/-' and pg_temp.dod(:'no1') = '-/-' and pg_temp.dod(:'np1') = '-/-');
select pg_temp.check('návrat správou Faktur: čistý dodavatel bez odkazů se z Kontaktů odebere jako dřív — naměřeno: ' || :'vrat_nc',
  :'vrat_nc' = '1/true'
  and (select deleted_at is not null from public.kontakty where id = :'k_nc')
  and pg_temp.dod(:'nc1') = '-/-');
select pg_temp.check('návrat správou Faktur: kontakt, kterému Finance vzala roli dodavatele, v Kontaktech zůstane — naměřeno: ' || :'vrat_nb',
  :'vrat_nb' = '1/false'
  and (select deleted_at is null and not je_dodavatel from public.kontakty where id = :'k_nb')
  and pg_temp.dod(:'nb1') = '-/-');

-- Na čistého dodavatele ze sloučení mezitím odkazuje objednávka, zakázka,
-- Jiná platba nebo kontaktní osoba: návrat faktury vrátí, kontakt
-- zůstane (smazání je jen označení, cizí klíč by ho nezastavil a Kontakty
-- smazaný kontakt obnovit neumí).
set role service_role;
select pg_temp.faktura(:'firma', 'Krok116 Návrat Objednávka', null, 'K116-NR1', 1000) as nr1 \gset
select pg_temp.faktura(:'firma', 'Krok116 Návrat Zakázka', null, 'K116-NR2', 1000) as nr2 \gset
select pg_temp.faktura(:'firma', 'Krok116 Návrat Jiná platba', null, 'K116-NR3', 1000) as nr3 \gset
select pg_temp.faktura(:'firma', 'Krok116 Návrat Osoba', null, 'K116-NR4', 1000) as nr4 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 navrat objednavka', null, 'Krok116 Návrat Objednávka') as s_nr1 \gset
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 navrat zakazka', null, 'Krok116 Návrat Zakázka') as s_nr2 \gset
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 navrat jina platba', null, 'Krok116 Návrat Jiná platba') as s_nr3 \gset
select public.potvrdit_slouceni_dodavatelu(:'firma', 'nazev:krok116 navrat osoba', null, 'Krok116 Návrat Osoba') as s_nr4 \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as k_nr1 from public.dodavatel_slouceni where id = :'s_nr1' \gset
select kontakt_id as k_nr2 from public.dodavatel_slouceni where id = :'s_nr2' \gset
select kontakt_id as k_nr3 from public.dodavatel_slouceni where id = :'s_nr3' \gset
select kontakt_id as k_nr4 from public.dodavatel_slouceni where id = :'s_nr4' \gset
insert into public.objednavky_dodavatelum (tenant_id, kontakt_id, cislo) values (:'firma', :'k_nr1', 'K116-OBJ-1');
insert into public.zakazky (tenant_id, kontakt_id, cislo, nazev) values (:'firma', :'k_nr2', 'K116-ZAK-1', 'Krok116 Zakázka');
insert into public.jine_platby (tenant_id, branch_id, klient_id, kontakt_id)
values (:'firma', :'pobocka', '11160000-0000-0000-0000-0000000000a1', :'k_nr3');
insert into public.kontakty_osoby (tenant_id, kontakt_id, jmeno) values (:'firma', :'k_nr4', 'Krok116 Osoba u dodavatele');
-- Jeden odkaz = žádný jiný, který by návrat taky zastavil (objednávka,
-- zakázka, Jiná platba, osoba u cizího kontaktu ze čtveřice, faktura,
-- název nebo sloučení mimo vlastní sloučení) — jinak by kontroly níž
-- prošly i bez podmínky, kterou každá měří. A předpoklad, bez kterého
-- návrat dodavatele neodebere nikdy: všechna čtyři sloučení dodavatele
-- založila (kontakt_zalozen) a nejsou vrácená — jinak by návrat vrátil
-- 1/false i bez podmínky a kontroly níž by prošly naprázdno.
select pg_temp.check('příprava návratu s odkazy: čtyři čistí dodavatelé ze sloučení, na každého jeden odkaz — naměřeno: '
    || 'založen ' || (select count(*) from public.dodavatel_slouceni
                       where id in (:'s_nr1', :'s_nr2', :'s_nr3', :'s_nr4') and kontakt_zalozen and vraceno_kdy is null)
    || ', objednávky ' || (select count(*) from public.objednavky_dodavatelum where kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4'))
    || ', zakázky ' || (select count(*) from public.zakazky where kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4'))
    || ', Jiné platby ' || (select count(*) from public.jine_platby where kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4'))
    || ', osoby ' || (select count(*) from public.kontakty_osoby where kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4'))
    || ', faktury ' || (select count(*) from public.faktury where dodavatel_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4'))
    || ', názvy ' || (select count(*) from public.dodavatel_aliasy where kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4'))
    || ', sloučení ' || (select count(*) from public.dodavatel_slouceni where kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4')),
  (select count(*) from public.kontakty
    where id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4')
      and je_dodavatel and not je_odberatel and not je_partner and deleted_at is null) = 4
  and (select count(*) from public.dodavatel_slouceni
        where id in (:'s_nr1', :'s_nr2', :'s_nr3', :'s_nr4') and kontakt_zalozen and vraceno_kdy is null) = 4
  and (select string_agg(kontakt_id::text, ',') from public.objednavky_dodavatelum
        where kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4')) = :'k_nr1'
  and (select string_agg(kontakt_id::text, ',') from public.zakazky
        where kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4')) = :'k_nr2'
  and (select string_agg(kontakt_id::text, ',') from public.jine_platby
        where kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4')) = :'k_nr3'
  and (select string_agg(kontakt_id::text, ',') from public.kontakty_osoby
        where kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4')) = :'k_nr4'
  and not exists (select 1 from public.faktury f
                   where f.dodavatel_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4')
                     and not exists (select 1 from (values (:'k_nr1'::uuid, :'s_nr1'::uuid), (:'k_nr2'::uuid, :'s_nr2'::uuid),
                                                           (:'k_nr3'::uuid, :'s_nr3'::uuid), (:'k_nr4'::uuid, :'s_nr4'::uuid)) p (k, s)
                                      where p.k = f.dodavatel_id and p.s = f.dodavatel_slouceni))
  and not exists (select 1 from public.dodavatel_aliasy a
                   where a.kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4')
                     and not exists (select 1 from (values (:'k_nr1'::uuid, :'s_nr1'::uuid), (:'k_nr2'::uuid, :'s_nr2'::uuid),
                                                           (:'k_nr3'::uuid, :'s_nr3'::uuid), (:'k_nr4'::uuid, :'s_nr4'::uuid)) p (k, s)
                                      where p.k = a.kontakt_id and p.s = a.slouceni_id))
  and not exists (select 1 from public.dodavatel_slouceni z
                   where z.kontakt_id in (:'k_nr1', :'k_nr2', :'k_nr3', :'k_nr4')
                     and z.id not in (:'s_nr1', :'s_nr2', :'s_nr3', :'s_nr4')));
set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_nr1') v) as vrat_nr1 \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_nr2') v) as vrat_nr2 \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_nr3') v) as vrat_nr3 \gset
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma', :'s_nr4') v) as vrat_nr4 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('návrat: dodavatel, na kterého odkazuje objednávka, v Kontaktech zůstane — naměřeno: ' || :'vrat_nr1',
  :'vrat_nr1' = '1/false'
  and (select deleted_at is null from public.kontakty where id = :'k_nr1')
  and pg_temp.dod(:'nr1') = '-/-');
select pg_temp.check('návrat: dodavatel, na kterého odkazuje zakázka, v Kontaktech zůstane — naměřeno: ' || :'vrat_nr2',
  :'vrat_nr2' = '1/false'
  and (select deleted_at is null from public.kontakty where id = :'k_nr2')
  and pg_temp.dod(:'nr2') = '-/-');
select pg_temp.check('návrat: dodavatel, na kterého odkazuje Jiná platba, v Kontaktech zůstane — naměřeno: ' || :'vrat_nr3',
  :'vrat_nr3' = '1/false'
  and (select deleted_at is null from public.kontakty where id = :'k_nr3')
  and pg_temp.dod(:'nr3') = '-/-');
select pg_temp.check('návrat: dodavatel s kontaktní osobou v Kontaktech zůstane — naměřeno: ' || :'vrat_nr4',
  :'vrat_nr4' = '1/false'
  and (select deleted_at is null from public.kontakty where id = :'k_nr4')
  and pg_temp.dod(:'nr4') = '-/-');


\echo ''
\echo '== 9e. Kontaktní osoba nejde přesunout do jiné firmy ======================'

-- Díra starší než krok 6: správa Financí s vlastní druhou firmou by
-- osobu odnesla s kontaktem té firmy (USING přes firmu A, WITH CHECK
-- přes druhou). K jinému kontaktu TÉŽE firmy jde osoba přesunout dál.
insert into public.kontakty (tenant_id, nazev, je_odberatel) values (:'firma', 'Krok116 S osobou', true) returning id as k_os \gset
insert into public.kontakty (tenant_id, nazev, je_odberatel) values (:'firma', 'Krok116 S osobou podruhé', true) returning id as k_os2 \gset
insert into public.kontakty (tenant_id, nazev, je_odberatel) values (:'firma_f', 'Krok116 Filipův kontakt', true) returning id as k_fil \gset
insert into public.kontakty_osoby (tenant_id, kontakt_id, jmeno, telefon)
values (:'firma', :'k_os', 'Krok116 Osoba', '+420 600 000 116') returning id as o_os \gset
set role authenticated;
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('správa Financí kontaktní osobu do své druhé firmy nepřesune ani jí nezmění id: 42501',
  pg_temp.spadne_hlaskou(format('update public.kontakty_osoby set tenant_id = %L, kontakt_id = %L where id = %L',
    :'firma_f', :'k_fil', :'o_os'), '42501', 'přesunout do jiné firmy')
  and pg_temp.spadne_hlaskou(format('update public.kontakty_osoby set id = gen_random_uuid() where id = %L', :'o_os'),
    '42501', 'změnit id'));
select pg_temp.check('správa Financí osobu k jinému kontaktu téže firmy přesune dál',
  pg_temp.zmeneno(format('update public.kontakty_osoby set kontakt_id = %L where id = %L', :'k_os2', :'o_os')) = 1);
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po pokusech: osoba pořád ve firmě A u druhého kontaktu',
  (select tenant_id = :'firma'::uuid and kontakt_id = :'k_os2'::uuid from public.kontakty_osoby where id = :'o_os'));


\echo ''
\echo '== 9f. Cíl skupiny nezávisí na pořadí sloučení =========================='

-- Nález 3. kola: kdyby se pod sporným IČO jako první sloučil omylem
-- přečtený název, stal by se cílem celé skupiny a hlavní dodavatel by
-- nešel vybrat. Teď u sporného IČO vybírá člověk vždy a jen z dodavatelů
-- skupiny; databáze za něj nevybere a zastaralý výběr odmítne.
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Omega Omyl', '99999994', 'K116C-O1', 1000) as co1 \gset
select pg_temp.faktura(:'firma_c', 'Krok116C Hlavni Praha', '99999994', 'K116C-O2', 2000) as co2 \gset
select pg_temp.faktura(:'firma_c', 'Krok116C Hlavni Brno', '99999994', 'K116C-O3', 4000) as co3 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('obrácené pořadí: před prvním sloučením sporné, bez cíle a není z čeho vybírat — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:99999994') || ' / ' || pg_temp.nabidka(:'firma_c', 'ico:99999994'),
  pg_temp.navrh(:'firma_c', 'ico:99999994') = '3/7000/{}/sporne/cizi/-'
  and pg_temp.nabidka(:'firma_c', 'ico:99999994') = 'bez volby:');
-- Omyl se sloučí jako první (nový dodavatel, sporné IČO = bez IČO).
-- Obrazovka posílá „nový" výslovně (p_novy) i tam, kde není z čeho vybírat.
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:99999994', array['krok116c omega omyl'], 'Krok116C Omega', true) as so1 \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as ko_omega from public.dodavatel_slouceni where id = :'so1' \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('obrácené pořadí: po sloučení omylu je jeho dodavatel v nabídce, ale nic předvybrané; nový bez nabídky není oddělení — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:99999994') || ' / ' || pg_temp.nabidka(:'firma_c', 'ico:99999994')
    || ' / ' || (select oddeleno::text from public.dodavatel_slouceni where id = :'so1'),
  pg_temp.navrh(:'firma_c', 'ico:99999994') = '2/6000/{}/sporne/cizi/Krok116C Omega'
  and pg_temp.nabidka(:'firma_c', 'ico:99999994') = 'volba:Krok116C Omega'
  and (select ico is null from public.kontakty where id = :'ko_omega')
  and not (select oddeleno from public.dodavatel_slouceni where id = :'so1'));
select pg_temp.check('obrácené pořadí bez výběru: 23514, hlavní zápisy se k omylu samy nepřiřadí',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma_c', 'ico:99999994', '{"krok116c hlavni praha"}', 'Krok116C Hlavní'), '23514', 'vyberte, ke kterému dodavateli')
  and pg_temp.dod(:'co2') = '-/-');
-- Člověk založí hlavního dodavatele místo nabízeného omylu.
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:99999994', array['krok116c hlavni praha'], 'Krok116C Hlavní', true) as so2 \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as ko_hlavni from public.dodavatel_slouceni where id = :'so2' \gset
select pg_temp.check('obrácené pořadí: hlavní dodavatel založený místo omylu, zapsáno jako oddělení, bez IČO',
  :'ko_hlavni' <> :'ko_omega'
  and pg_temp.dod(:'co2') = :'ko_hlavni' || '/' || :'so2'
  and (select oddeleno and kontakt_zalozen from public.dodavatel_slouceni where id = :'so2')
  and (select ico is null from public.kontakty where id = :'ko_hlavni'));

set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Hlavni Ostrava', '99999994', 'K116C-O4', 8000) as co4 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('obrácené pořadí: zbylé zápisy bez cíle, na výběr hlavní i omyl rovnocenně — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:99999994') || ' / ' || pg_temp.nabidka(:'firma_c', 'ico:99999994'),
  pg_temp.navrh(:'firma_c', 'ico:99999994') = '2/12000/{}/sporne/cizi/-'
  and pg_temp.nabidka(:'firma_c', 'ico:99999994') = 'volba:Krok116C Hlavní,Krok116C Omega');
select pg_temp.check('obrácené pořadí: zbylé zápisy jdou k hlavnímu dodavateli vybranému z nabídky',
  pg_temp.projde(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null, false, %L)',
    :'firma_c', 'ico:99999994', '{"krok116c hlavni brno","krok116c hlavni ostrava"}', :'ko_hlavni')));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('obrácené pořadí: pod IČO dva dodavatelé, ne tři — hlavní zápisy u hlavního, omyl u omylu',
  (select count(distinct dodavatel_id) from public.faktury where tenant_id = :'firma_c' and dodavatel_ico = '99999994') = 2
  and pg_temp.dod(:'co1') = :'ko_omega' || '/' || :'so1'
  and pg_temp.dod(:'co3') like :'ko_hlavni' || '/%'
  and pg_temp.dod(:'co4') like :'ko_hlavni' || '/%'
  and (select count(*) from public.kontakty where tenant_id = :'firma_c' and nazev like 'Krok116C Hlavní%') = 1);

-- Výběr, který ke skupině nepatří: dodavatel jiné skupiny, jiné firmy,
-- neexistující, výběr i nový zároveň.
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Hlavni Plzen', '99999994', 'K116C-O5', 16000) as co5 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('vybraný dodavatel mimo skupinu: jiná skupina, jiná firma i neexistující 23514, nic se nepřiřadí',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null, false, %L)',
    :'firma_c', 'ico:99999994', '{"krok116c hlavni plzen"}', :'ka1'), '23514', 'nepatří')
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null, false, %L)',
    :'firma_c', 'ico:99999994', '{"krok116c hlavni plzen"}', :'k_mak'), '23514', 'nepatří')
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null, false, %L)',
    :'firma_c', 'ico:99999994', '{"krok116c hlavni plzen"}', gen_random_uuid()), '23514', 'nepatří')
  and pg_temp.dod(:'co5') = '-/-');
select pg_temp.check('vybraný dodavatel i nový zároveň: 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L, true, %L)',
    :'firma_c', 'ico:99999994', '{"krok116c hlavni plzen"}', 'Krok116C Plzeň', :'ko_hlavni'), '23514', 'ne obojí')
  and pg_temp.dod(:'co5') = '-/-');
reset role;
select set_config('test.user_id', '', false);

-- Zastaralá stránka: sloučení omylu se mezitím vrátí (dodavatel omylu
-- z Kontaktů zmizí) — jeho výběr se odmítne.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma_c', :'so1') v) as vrat_so1 \gset
select pg_temp.check('zastaralý výběr dodavatele, kterého návrat odebral: 23514 — naměřeno návrat: ' || :'vrat_so1'
    || ' / ' || pg_temp.nabidka(:'firma_c', 'ico:99999994'),
  :'vrat_so1' = '1/true'
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null, false, %L)',
    :'firma_c', 'ico:99999994', '{"krok116c hlavni plzen"}', :'ko_omega'), '23514', 'nepatří')
  and pg_temp.nabidka(:'firma_c', 'ico:99999994') = 'volba:Krok116C Hlavní'
  and pg_temp.dod(:'co5') = '-/-');
reset role;
select set_config('test.user_id', '', false);

-- Nesporné IČO s jistým cílem (dodavatel s IČO v Kontaktech) a k tomu
-- dodavatel ze sloučení: člověk nevybírá, jiný výběr ani nový neprojde.
-- Pak Finance IČO u dodavatele smaže — cíl není a dodavatelé jsou dva:
-- rozhoduje člověk i u nesporného IČO a nový dodavatel IČO nedostane.
update public.tenants set ico = '12345678' where id = :'firma_c';
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok116C Sigma', '66666660', 'K116C-S1', 1000) as cs1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:66666660', array['krok116c sigma'], 'Krok116C Sigma') as ss1 \gset
reset role;
select set_config('test.user_id', '', false);
update public.tenants set ico = '44444443' where id = :'firma_c';
select kontakt_id as ks1 from public.dodavatel_slouceni where id = :'ss1' \gset
insert into public.kontakty (tenant_id, nazev, ico, je_dodavatel)
values (:'firma_c', 'Krok116C Sigma Kontakty', '66666660', true) returning id as ksk \gset
set role service_role;
select pg_temp.faktura(:'firma_c', '', '66666660', 'K116C-S2', 2000) as cs2 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('nesporné IČO s dodavatelem s IČO: jistý cíl, člověk nevybírá — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:66666660') || ' / ' || pg_temp.nabidka(:'firma_c', 'ico:66666660')
    || ' / ' || coalesce((select ico from public.kontakty where id = :'ks1'), 'bez IČO'),
  pg_temp.navrh(:'firma_c', 'ico:66666660') = '1/2000/{}/nesporne/cizi/Krok116C Sigma Kontakty'
  and pg_temp.nabidka(:'firma_c', 'ico:66666660') = 'bez volby:Krok116C Sigma,Krok116C Sigma Kontakty'
  and (select ico is null from public.kontakty where id = :'ks1'));
select pg_temp.check('jistý cíl: jiný dodavatel skupiny ani nový neprojde, 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null, false, %L)',
    :'firma_c', 'ico:66666660', '{""}', :'ks1'), '23514', 'Jiného dodavatele než navrženého')
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L, true)',
    :'firma_c', 'ico:66666660', '{""}', 'Krok116C Sigma Jiná'), '23514', 'Nového dodavatele místo navrženého')
  and pg_temp.dod(:'cs2') = '-/-');
select pg_temp.check('jistý cíl: navržený dodavatel poslaný obrazovkou projde',
  pg_temp.projde(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null, false, %L)',
    :'firma_c', 'ico:66666660', '{""}', :'ksk')));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('jistý cíl: doklad bez názvu u dodavatele s IČO',
  pg_temp.dod(:'cs2') like :'ksk' || '/%');

update public.kontakty set ico = null where id = :'ksk';
set role service_role;
select pg_temp.faktura(:'firma_c', '', '66666660', 'K116C-S3', 4000) as cs3 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('nesporné IČO, dva dodavatelé ze sloučení a žádný s IČO: cíl není, rozhoduje člověk — naměřeno: '
    || pg_temp.navrh(:'firma_c', 'ico:66666660') || ' / ' || pg_temp.nabidka(:'firma_c', 'ico:66666660'),
  pg_temp.navrh(:'firma_c', 'ico:66666660') = '1/4000/{}/nesporne/cizi/-'
  and pg_temp.nabidka(:'firma_c', 'ico:66666660') = 'volba:Krok116C Sigma,Krok116C Sigma Kontakty');
select pg_temp.check('nesporné IČO bez jistého cíle a bez výběru: 23514',
  pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], %L)',
    :'firma_c', 'ico:66666660', '{""}', 'Krok116C Sigma Nový'), '23514', 'vyberte, ke kterému dodavateli')
  and pg_temp.dod(:'cs3') = '-/-');
select public.potvrdit_slouceni_dodavatelu(:'firma_c', 'ico:66666660', array[''], 'Krok116C Sigma Nový', true) as ss3 \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as ks3 from public.dodavatel_slouceni where id = :'ss3' \gset
select pg_temp.check('nový dodavatel tam, kde člověk vybíral: bez IČO skupiny, zapsáno jako oddělení — naměřeno: '
    || coalesce((select ico from public.kontakty where id = :'ks3'), 'bez IČO') || ' / '
    || (select oddeleno::text from public.dodavatel_slouceni where id = :'ss3'),
  (select ico is null from public.kontakty where id = :'ks3')
  and (select oddeleno and kontakt_zalozen from public.dodavatel_slouceni where id = :'ss3')
  and pg_temp.dod(:'cs3') = :'ks3' || '/' || :'ss3');

-- Vrácené sloučení do dodavatele, který zůstal (založila ho Finance, ne
-- sloučení): z nabídky skupiny zmizí a jeho výběr se odmítne.
select id as ss2 from public.dodavatel_slouceni
 where tenant_id = :'firma_c' and skupina = 'ico:66666660' and kontakt_id = :'ksk' \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select (select v.faktur || '/' || v.dodavatel_odebran from public.vratit_slouceni_dodavatelu(:'firma_c', :'ss2') v) as vrat_ss2 \gset
select pg_temp.check('vrácené sloučení: dodavatel, který zůstal v Kontaktech, z nabídky zmizí a jeho výběr 23514 — naměřeno: '
    || :'vrat_ss2' || ' / ' || pg_temp.nabidka(:'firma_c', 'ico:66666660'),
  :'vrat_ss2' = '1/false'
  and (select deleted_at is null and je_dodavatel from public.kontakty where id = :'ksk')
  and pg_temp.nabidka(:'firma_c', 'ico:66666660') = 'volba:Krok116C Sigma,Krok116C Sigma Nový'
  and pg_temp.spadne_hlaskou(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null, false, %L)',
    :'firma_c', 'ico:66666660', '{""}', :'ksk'), '23514', 'nepatří')
  and pg_temp.dod(:'cs2') = '-/-');
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 9g. Firmy D a E: IČO jiného sloučení, faktura cizí firmy pod IČO ======'

-- Firma D (Marie, platné IČO firmy) sloučí tři dodavatele pod různými IČO
-- — každý IČO v Kontaktech dostane. Firma E (Bohdan) má nepřiřazenou
-- fakturu pod IČO dodavatele firmy D s názvem, který firma D nezná.
--   * známý název firmy D pod IČO JINÉHO sloučení firmy D se sám
--     nepřiřadí (IČO dokladu musí patřit dodavateli nebo tomu sloučení,
--     které alias přidalo);
--   * faktura firmy E nedělá IČO dodavatele firmy D sporné — v návrhu ani
--     v potvrzení (app.registr_ico_sporne běží s právy vlastníka, firmu
--     filtruje sama).
set role authenticated;
select set_config('test.user_id', :'maj', false);
select app.create_tenant('Krok116 Delta s.r.o.', 'Marie Stošestnáctá') as firma_d \gset
select set_config('test.user_id', :'cizi', false);
select app.create_tenant('Krok116 Epsilon s.r.o.', 'Bohdan Stošestnáctý') as firma_e \gset
reset role;
select set_config('test.user_id', '', false);
insert into public.tenant_modules (tenant_id, module_key)
values (:'firma_d', 'finance'), (:'firma_e', 'finance')
on conflict (tenant_id, module_key) do nothing;
insert into public.faktury_prevod (tenant_id, stav, zdroj, dokonceno_kdy) values
  (:'firma_d', 'dokonceno', 'krok116.test', now()),
  (:'firma_e', 'dokonceno', 'krok116.test', now());
update public.tenants set ico = '13131311' where id = :'firma_d';

set role service_role;
select pg_temp.faktura(:'firma_d', 'Krok116D Beta', '24242420', 'K116D-B1', 1000) as db1 \gset
select pg_temp.faktura(:'firma_d', 'Krok116D Gama', '35353538', 'K116D-G1', 1000) as dg1 \gset
select pg_temp.faktura(:'firma_d', 'Krok116D Delta', '46464646', 'K116D-D1', 1000) as dd1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select public.potvrdit_slouceni_dodavatelu(:'firma_d', 'ico:24242420', array['krok116d beta'], 'Krok116D Beta') as sd_beta \gset
select public.potvrdit_slouceni_dodavatelu(:'firma_d', 'ico:35353538', array['krok116d gama'], 'Krok116D Gama') as sd_gama \gset
select public.potvrdit_slouceni_dodavatelu(:'firma_d', 'ico:46464646', array['krok116d delta'], 'Krok116D Delta') as sd_delta \gset
reset role;
select set_config('test.user_id', '', false);
select kontakt_id as kd_beta from public.dodavatel_slouceni where id = :'sd_beta' \gset
select kontakt_id as kd_gama from public.dodavatel_slouceni where id = :'sd_gama' \gset
select kontakt_id as kd_delta from public.dodavatel_slouceni where id = :'sd_delta' \gset
select pg_temp.check('příprava firmy D: Beta, Gama a Delta s IČO v Kontaktech, každá faktura u svého dodavatele',
  (select string_agg(nazev || '=' || coalesce(ico, '-'), ',' order by nazev) from public.kontakty
    where tenant_id = :'firma_d' and je_dodavatel and deleted_at is null)
    = 'Krok116D Beta=24242420,Krok116D Delta=46464646,Krok116D Gama=35353538'
  and pg_temp.dod(:'db1') = :'kd_beta' || '/' || :'sd_beta'
  and pg_temp.dod(:'dg1') = :'kd_gama' || '/' || :'sd_gama'
  and pg_temp.dod(:'dd1') = :'kd_delta' || '/' || :'sd_delta');

set role service_role;
select pg_temp.faktura(:'firma_d', 'Krok116D Beta', '35353538', 'K116D-B2', 1000) as db2 \gset
select pg_temp.faktura(:'firma_d', '', '46464646', 'K116D-D2', 2000) as dd2 \gset
select pg_temp.faktura(:'firma_e', 'Krok116E Cizí Delta', '46464646', 'K116E-D1', 3000) as ed1 \gset
reset role;
select pg_temp.check('známý název pod IČO jiného sloučeného dodavatele téže firmy: nic — naměřeno: ' || pg_temp.dod(:'db2'),
  pg_temp.dod(:'db2') = '-/-');

set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('faktura cizí firmy pod IČO dodavatele nedělá IČO sporné: návrh nesporný s cílem Delta, člověk nevybírá — naměřeno: '
    || pg_temp.navrh(:'firma_d', 'ico:46464646') || ' / ' || pg_temp.nabidka(:'firma_d', 'ico:46464646'),
  pg_temp.navrh(:'firma_d', 'ico:46464646') = '1/2000/{}/nesporne/cizi/Krok116D Delta'
  and pg_temp.nabidka(:'firma_d', 'ico:46464646') = 'bez volby:Krok116D Delta');
select pg_temp.projde(format('select public.potvrdit_slouceni_dodavatelu(%L, %L, %L::text[], null)',
  :'firma_d', 'ico:46464646', '{""}')) as dd2_potvrzeno \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('faktura cizí firmy pod IČO dodavatele nedělá IČO sporné: potvrzení bez výběru přiřadí doklad Deltě — naměřeno: '
    || :'dd2_potvrzeno' || ' / ' || pg_temp.dod(:'dd2'),
  :'dd2_potvrzeno'::boolean
  and pg_temp.dod(:'dd2') like :'kd_delta' || '/%'
  and pg_temp.dod(:'ed1') = '-/-');


\echo ''
\echo '== 10. Zkouška 11 a katalog ==============================================='

select pg_temp.check('zkouška 11: živé tvary faktur po celém scénáři beze změny',
  (select count(*) from public.faktury f join k116_pred z on z.id = f.id
    where f.id in (:'m3', :'m5', :'m6', :'p2')
      and (f.stav, f.mena, f.castka_haleru, f.duplicita, f.ke_kontrole, f.dodavatel, f.dodavatel_ico)
          is not distinct from
          (z.stav, z.mena, z.castka_haleru, z.duplicita, z.ke_kontrole, z.dodavatel, z.dodavatel_ico)) = 4);
select pg_temp.check('nové sloupce faktury: nullable, bez výchozí hodnoty',
  (select count(*) from pg_attribute a
    where a.attrelid = 'public.faktury'::regclass and a.attname in ('dodavatel_id', 'dodavatel_slouceni')
      and not a.attnotnull and not a.atthasdef and not a.attisdropped) = 2);
select pg_temp.check('nová omezení na faktuře jen dva složené cizí klíče do registru',
  (select string_agg(c.conname || ':' || c.contype::text, ',' order by c.conname) from pg_constraint c
    where c.conrelid = 'public.faktury'::regclass
      and (pg_get_constraintdef(c.oid) like '%dodavatel_id%' or pg_get_constraintdef(c.oid) like '%dodavatel_slouceni%'))
    = 'faktury_dodavatel_fk:f,faktury_dodavatel_slouceni_fk:f');
select pg_temp.check('nové indexy na faktuře neunikátní',
  (select count(*) from pg_index i join pg_class c on c.oid = i.indexrelid
    where i.indrelid = 'public.faktury'::regclass
      and c.relname in ('faktury_dodavatel_id', 'faktury_dodavatel_slouceni')
      and not i.indisunique) = 2);
select pg_temp.check('kontakty: přibyl jen unique na tenant_id a id a částečný unique IČO jen mezi dodavateli; žádný CHECK',
  (select string_agg(c.conname || ':' || c.contype::text, ',' order by c.conname) from pg_constraint c
    where c.conrelid = 'public.kontakty'::regclass and c.contype in ('u', 'c'))
    = 'kontakty_firma_id:u,kontakty_nazev_check:c,kontakty_platebni_podminky_dni_check:c'
  and (select pg_get_indexdef(i.indexrelid) from pg_index i join pg_class c on c.oid = i.indexrelid
        where c.relname = 'kontakty_dodavatel_ico') like '%WHERE (je_dodavatel AND (deleted_at IS NULL))%'
  and (select indisunique from pg_index i join pg_class c on c.oid = i.indexrelid where c.relname = 'kontakty_dodavatel_ico'));

select pg_temp.check('RLS zapnutá na dodavatel_slouceni i dodavatel_aliasy',
  (select bool_and(relrowsecurity) from pg_class
    where oid in ('public.dodavatel_slouceni'::regclass, 'public.dodavatel_aliasy'::regclass)));
select pg_temp.check('politiky registru: jen čtení; kontakty — původní dvě beze změny a čtyři nové',
  (select string_agg(tablename || '.' || policyname || ':' || cmd, ',' order by tablename, policyname) from pg_policies
    where schemaname = 'public' and tablename in ('dodavatel_slouceni', 'dodavatel_aliasy'))
    = 'dodavatel_aliasy.dodavatel_aliasy_select:SELECT,dodavatel_slouceni.dodavatel_slouceni_select:SELECT'
  and (select string_agg(policyname || ':' || cmd, ',' order by policyname) from pg_policies
        where schemaname = 'public' and tablename = 'kontakty')
    = 'kontakty_read:SELECT,kontakty_registr_cteni_faktury:SELECT,kontakty_registr_cteni_nakup:SELECT,'
      || 'kontakty_registr_uprava:UPDATE,kontakty_registr_vlozeni:INSERT,kontakty_write:ALL'
  and (select qual from pg_policies where schemaname = 'public' and tablename = 'kontakty' and policyname = 'kontakty_read')
      like '%finance.read%'
  and (select qual from pg_policies where schemaname = 'public' and tablename = 'kontakty' and policyname = 'kontakty_write')
      like '%finance.manage%');
select pg_temp.check('nové politiky kontaktů pouští jen dodavatele',
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'kontakty' and policyname like 'kontakty_registr_%'
      and coalesce(qual, with_check) like '%je_dodavatel%'
      and (with_check is null or with_check like '%je_dodavatel%')) = 4);
select pg_temp.check('zápis Faktur do kontaktů jen u čistého dodavatele: ne odběratel, ne partner',
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'kontakty'
      and policyname in ('kontakty_registr_vlozeni', 'kontakty_registr_uprava')
      and with_check like '%je_odberatel%' and with_check like '%je_partner%'
      and (cmd = 'INSERT' or (qual like '%je_odberatel%' and qual like '%je_partner%'))) = 2);
select pg_temp.check('zápis Faktur do kontaktů jen se správou Faktur za celou firmu: firmy_s_pristupem(faktury.manage), žádné čtecí právo',
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'kontakty'
      and policyname in ('kontakty_registr_vlozeni', 'kontakty_registr_uprava')
      and with_check like '%firmy_s_pristupem(''faktury.manage''%)%' and with_check not like '%.read%'
      and (cmd = 'INSERT' or (qual like '%firmy_s_pristupem(''faktury.manage''%)%' and qual not like '%.read%'))) = 2);
select pg_temp.check('granty registru: přihlášený a služba jen čtou, anonym nic',
  has_table_privilege('authenticated', 'public.dodavatel_aliasy', 'select')
  and has_table_privilege('authenticated', 'public.dodavatel_slouceni', 'select')
  and not has_table_privilege('authenticated', 'public.dodavatel_aliasy', 'insert')
  and not has_table_privilege('authenticated', 'public.dodavatel_aliasy', 'update')
  and not has_table_privilege('authenticated', 'public.dodavatel_aliasy', 'delete')
  and not has_table_privilege('authenticated', 'public.dodavatel_slouceni', 'insert')
  and not has_table_privilege('authenticated', 'public.dodavatel_slouceni', 'update')
  and not has_table_privilege('authenticated', 'public.dodavatel_aliasy', 'truncate')
  and not has_table_privilege('service_role', 'public.dodavatel_aliasy', 'insert')
  and not has_table_privilege('service_role', 'public.dodavatel_slouceni', 'update')
  and not has_table_privilege('anon', 'public.dodavatel_aliasy', 'select')
  and not has_table_privilege('anon', 'public.dodavatel_slouceni', 'select'));
select pg_temp.check('granty registru: anonym, přihlášený ani služba nemají na aliasech ani sloučení insert, update, delete ani truncate — naměřeno: '
    || coalesce((select string_agg(r || ':' || t || ':' || p, ',' order by r, t, p)
                   from unnest(array['anon', 'authenticated', 'service_role']) r,
                        unnest(array['public.dodavatel_aliasy', 'public.dodavatel_slouceni']) t,
                        unnest(array['insert', 'update', 'delete', 'truncate']) p
                  where has_table_privilege(r, t, p)), 'nic'),
  not exists (select 1
                from unnest(array['anon', 'authenticated', 'service_role']) r,
                     unnest(array['public.dodavatel_aliasy', 'public.dodavatel_slouceni']) t,
                     unnest(array['insert', 'update', 'delete', 'truncate']) p
               where has_table_privilege(r, t, p)));
select pg_temp.check('faktury: přihlášený nemá UPDATE odkazu do registru; INSERT faktury beze změny — zkouška 11',
  not has_column_privilege('authenticated', 'public.faktury', 'dodavatel_id', 'update')
  and not has_column_privilege('authenticated', 'public.faktury', 'dodavatel_slouceni', 'update')
  and has_table_privilege('authenticated', 'public.faktury', 'insert')
  and has_column_privilege('authenticated', 'public.faktury', 'stav', 'update'));
select pg_temp.check('kontakty: granty beze změny — přihlášený čte, vkládá, mění, nemaže',
  has_table_privilege('authenticated', 'public.kontakty', 'select')
  and has_table_privilege('authenticated', 'public.kontakty', 'insert')
  and has_table_privilege('authenticated', 'public.kontakty', 'update')
  and not has_table_privilege('authenticated', 'public.kontakty', 'delete'));
select pg_temp.check('RPC: přihlášený spustí, anonym ne',
  (select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'))
     from unnest(array[
       'public.smi_spravovat_dodavatele(uuid)',
       'public.navrhy_slouceni_dodavatelu(uuid)',
       'public.potvrdit_slouceni_dodavatelu(uuid, text, text[], text, boolean, uuid)',
       'public.vratit_slouceni_dodavatelu(uuid, uuid)']) f));
select pg_temp.check('potvrzení má jedinou podobu — s výběrem dodavatele; starší bez něj neexistuje',
  to_regprocedure('public.potvrdit_slouceni_dodavatelu(uuid, text, text[], text, boolean)') is null
  and to_regprocedure('app.potvrdit_slouceni_dodavatelu(uuid, text, text[], text, boolean)') is null
  and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'app') and p.proname = 'potvrdit_slouceni_dodavatelu') = 2);
select pg_temp.check('veřejné obálky RPC běží s právy volajícího',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.prosecdef
                 and p.proname in ('smi_spravovat_dodavatele', 'navrhy_slouceni_dodavatelu',
                                   'potvrdit_slouceni_dodavatelu', 'vratit_slouceni_dodavatelu')));
select pg_temp.check('vnitřní funkce přihlášený ani služba přímo nespustí',
  (select bool_and(not has_function_privilege('authenticated', f, 'execute')
                   and not has_function_privilege('service_role', f, 'execute')
                   and not has_function_privilege('anon', f, 'execute'))
     from unnest(array[
       'app.registr_skupina(text, text, text)',
       'app.registr_cil_skupiny(uuid, text)',
       'app.registr_kandidati_skupiny(uuid, text)',
       'app.registr_rozhoduje_clovek(uuid[], uuid, boolean)',
       'app.registr_ico_sporne(uuid, text, uuid)',
       'app.faktury_dodavatel_hlida()',
       'app.faktury_dodavatel_registr()',
       'app.kontakty_dodavatel_hlida()',
       'app.kontakty_osoby_nepresouvat()']) f));
select pg_temp.check('spouště faktury: hlídač s právy volajícího před přiřazením, přiřazení security definer, obě BEFORE INSERT za řádek',
  not (select prosecdef from pg_proc where oid = 'app.faktury_dodavatel_hlida()'::regprocedure)
  and (select prosecdef from pg_proc where oid = 'app.faktury_dodavatel_registr()'::regprocedure)
  and (select string_agg(tgname || ':' || tgtype, ',' order by tgname) from pg_trigger
        where tgrelid = 'public.faktury'::regclass and tgname in ('trg_faktury_dodavatel_hlida', 'trg_faktury_dodavatel_registr'))
      = 'trg_faktury_dodavatel_hlida:7,trg_faktury_dodavatel_registr:7'
  and 'trg_faktury_dodavatel_hlida' collate "C" < 'trg_faktury_dodavatel_registr' collate "C");
select pg_temp.check('spoušť kontaktů: BEFORE INSERT OR UPDATE za řádek, jen na IČO, roli dodavatele, firmu a id',
  (select tgtype from pg_trigger where tgrelid = 'public.kontakty'::regclass and tgname = 'trg_kontakty_dodavatel_hlida') = 23
  and (select array_agg(a.attname::text order by a.attname::text)
         from pg_trigger t join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any (t.tgattr)
        where t.tgrelid = 'public.kontakty'::regclass and t.tgname = 'trg_kontakty_dodavatel_hlida')
      = array['ico', 'id', 'je_dodavatel', 'tenant_id']);
select pg_temp.check('spoušť kontaktních osob: BEFORE UPDATE za řádek, jen na firmu a id',
  (select tgtype from pg_trigger where tgrelid = 'public.kontakty_osoby'::regclass and tgname = 'trg_kontakty_osoby_nepresouvat') = 19
  and (select array_agg(a.attname::text order by a.attname::text)
         from pg_trigger t join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any (t.tgattr)
        where t.tgrelid = 'public.kontakty_osoby'::regclass and t.tgname = 'trg_kontakty_osoby_nepresouvat')
      = array['id', 'tenant_id']);

\echo '== KROK 116 HOTOV ========================================'
