-- Scénář pro krok 117 — Finance Fáze 0, krok 7: duplicity faktur.
--
-- Migrace: 20261210160000_duplicity_rozhodnuti.sql.
-- Zadání: docs/finance-faze0-zadani.md, oddíl 3, Krok 7 (zkouška 8).
--
-- Pokrývá:
--   1. jedna definice duplicity a vnitřní stav pod předponou — sdílené
--      příklady PRIKLADY_DUPLICITY a PRIKLADY_VNITRNIHO_STAVU (SQL tady, TS
--      ve scripts/finance-duplicity.test.mjs);
--   2. pravidlo pro nové faktury (zkouška 8): faktury bez čísla (E.ON)
--      s různým souborem nejsou duplicita, se stejným souborem ano; stejný
--      soubor i přes evidenci příjmu (služba, odkaz_pdf → priloha_hash)
--      a obráceně; stejné číslo s jinou částkou, datem nebo měnou ne;
--      nepřečtená částka ne; dva dodavatelé pod IČO firmy nebo pod sporným
--      IČO ne (i s prázdným tenants.ico); dva různí dodavatelé z registru
--      ne; dodavatel doplněný až spouští registru (alias) ano; doklad
--      s IČO proti dokladu bez IČO téhož názvu ano, dvě různá IČO ne;
--      originál je kořen, ne duplicita; cizí firma se nemíchá; stav
--      se nemění (žádná předpona); přihlášenému se nové sloupce vynulují
--      (i podvržený odkaz, důvod a autor bez rozhodnutí);
--      živé tvary (zkouška 11) se uloží beze změny; vložení drží zámek
--      na otisk a číslo (souběh);
--   3. rozhodnutí: práva, chybné vstupy, „není" s důvodem a bez něj;
--      „není" u řádku s předponou vrátí vnitřní stav (majitelka, správce
--      bez schválení, zaplaceno bez platby, s platbou, nečitelná
--      předpona), faktura se vrátí do součtů a jde spárovat; „je" ji
--      vyřadí, smaže neschválené návrhy (odmítnuté nechá), s platbou
--      neprojde (párování i ruční úhrada); schvalovatel s limitem
--      nevrátí schválený stav u nepřečtené částky ani v cizí měně;
--      rozhodnutí jde změnit; audit;
--   4. nic se nemaže: (možnou) duplicitu, starou předponu, „je" ani
--      originál přihlášený nesmaže; spárovanou nesmaže cizí klíč;
--      předponu neodstraní ani nezapíše (nezměněnou nechá); sloupce
--      rozhodnutí nezapíše (grant — CI); CHECK (NOT VALID) drží
--      rozhodnutí v souladu s příznakem a stavem (důvod bez mezer);
--   4a. jeden doklad faktury musí zůstat: „je" neprojde u posledního, když
--      jsou ostatní potvrzené (originál po kopii, kopie po originálu, staré
--      řádky bez odkazu), a projde, když zbývá doklad i přes víc kroků;
--      jiný měsíc, jiná měna, jiná částka, cizí firma ani jiný doklad
--      bez čísla za něj nezaskočí, doklad
--      s „není" jen s poznámkou; potvrzená duplicita si pamatuje, čeho je
--      kopií (i starý řádek), a originál ani poslední doklad nejde smazat;
--   4b. návrat převodu: odkazy na originál ho přežijí a po novém dokončení
--      originál dál chrání; převod z „probiha" smaže originál, který ve
--      staré databázi není (kopie „je" je zase „možná"), a přepíše příznak
--      i stav — rozhodnutí, které tomu odporuje, se zapomene; převodní
--      vložení pravidlo neoznačí a převod pak jde znovu dokončit (firma D
--      na konci scénáře nezůstane v „probiha");
--   5. katalog: spouště (pořadí z pg_trigger), práva funkcí, sloupce,
--      omezení; jeden filtr nad starými sloupci souhlasí s definicí u všech
--      faktur firem; o originálu cizí firmy se přihlášený nedozví, ani
--      člen vlastní firmy bez práva k Fakturám.
--
-- POZOR: PGlite běží jako superuživatel — kontroly sloupcových grantů
-- a RLS („ověří CI") rozhoduje až workflow Databáze proti PostgreSQL 16.
-- Spouště podle role (current_user) PGlite ověří.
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

-- Faktura jako ten, kdo je zrovna přihlášený (role a test.user_id).
-- Čas založení z hodin (ne ze začátku transakce) — „nejstarší" je
-- jednoznačné, i kdyby běh šel v jedné transakci.
create or replace function pg_temp.faktura(
  p_tenant uuid, p_dodavatel text, p_ico text, p_cislo text,
  p_castka integer default 10000, p_datum date default date '2026-11-02',
  p_stav text default 'Ke kontrole úhrady', p_mena text default 'CZK',
  p_cesta text default null, p_odkaz text default null, p_dodavatel_id uuid default null,
  p_vs text default null)
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.faktury (tenant_id, dodavatel, dodavatel_ico, cislo_faktury, castka_haleru, datum_vystaveni,
                              stav, mena, priloha_cesta, odkaz_pdf, dodavatel_id, variabilni_symbol, vytvoreno_kdy)
  values (p_tenant, p_dodavatel, p_ico, p_cislo, p_castka, p_datum, p_stav, p_mena, p_cesta, p_odkaz,
          p_dodavatel_id, p_vs, clock_timestamp())
  returning id into v;
  return v;
end $$;

-- Duplicita faktury jako 'rozhodnutí|příznak|originál|shoda' ('-' = NULL);
-- čte vlastník databáze.
create or replace function pg_temp.dup(p_faktura uuid)
returns text language sql as $$
  select coalesce((select coalesce(f.duplicita_rozhodnuti, '-') || '|' || f.duplicita::text || '|'
                          || coalesce(f.duplicita_original::text, '-') || '|' || coalesce(f.duplicita_shoda, '-')
                     from public.faktury f where f.id = p_faktura), '(žádná faktura)')
$$;

create or replace function pg_temp.stav(p_faktura uuid)
returns text language sql as $$
  select coalesce((select f.stav from public.faktury f where f.id = p_faktura), '(žádná faktura)')
$$;

-- Rozhodnutí jako ten, kdo je přihlášený: 'ok:<stav>' nebo 'chyba SQLSTATE: hláška'.
create or replace function pg_temp.rozhodni(p_tenant uuid, p_faktura uuid, p_rozhodnuti text, p_vysvetleni text default null)
returns text language plpgsql as $$
begin
  return 'ok:' || coalesce(public.rozhodnout_duplicitu_faktury(p_tenant, p_faktura, p_rozhodnuti, p_vysvetleni), '(null)');
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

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

-- Pohyb z banky (jako úloha banky) — vlastník databáze.
create or replace function pg_temp.pohyb(p_tenant uuid, p_ucet uuid, p_castka integer, p_vs text)
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.transakce (tenant_id, ucet_id, smer, castka_haleru, mena, datum, protistrana, protiucet, vs,
                                zdroj, externi_id)
  values (p_tenant, p_ucet, 'vydaj', p_castka, 'CZK', current_date - 2, 'Dodavatel 117 s.r.o.',
          '19-2000145399/0800', p_vs, 'banka_api', 'k117-' || gen_random_uuid()::text)
  returning id into v;
  return v;
end $$;

-- Příprava jako služba: bez role a bez přihlášeného (PGlite pouští
-- scénáře jedním spojením, nastavení z předchozího by se přeneslo).
reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
-- PŘÍPRAVA
--
-- Firma A (Finance, Faktury otevřené, IČO firmy 21249946 jen v testu):
--   Marie  — majitelka;
--   Ondřej — Faktury čtení + správa za celou firmu (ne majitel);
--   Klára  — jen Faktury čtení (i kladná strana originálu v oddílu 5);
--   Soňa, Libor — schvalovatelé (Faktury + finance.approve, Libor s limitem);
--   Věra   — jen finance.read, bez Faktur (odmítnutí v oddílu 5).
-- Firma B (cizí, Faktury otevřené): Bohdan — majitel.
-- Firma C (Faktury otevřené, BEZ IČO firmy): Cyril — majitel.
-- Firma D (Faktury otevřené, IČO firmy 11111119 jen v testu, pak vrácení
--   převodu): Cyril — majitel.
-- Platná IČO dodavatelů jen v testu: 12345679, 22222227, 33333335,
-- 44444443, 55555551, 66666660, 77777778, 88888886, 99999994.
-- =====================================================================

\set maj     11170000-0000-0000-0000-000000000001
\set spr     11170000-0000-0000-0000-000000000002
\set cte     11170000-0000-0000-0000-000000000003
\set cizi    11170000-0000-0000-0000-000000000004
\set cmaj    11170000-0000-0000-0000-000000000005

insert into auth.users (id, email, raw_user_meta_data) values
  (:'maj',  'marie117@foodtab.cz',  '{"full_name":"Marie Stosedmnáctá"}'),
  (:'spr',  'ondrej117@foodtab.cz', '{"full_name":"Ondřej Stosedmnáctý"}'),
  (:'cte',  'klara117@foodtab.cz',  '{"full_name":"Klára Stosedmnáctá"}'),
  (:'cizi', 'bohdan117@foodtab.cz', '{"full_name":"Bohdan Stosedmnáctý"}'),
  (:'cmaj', 'cyril117@foodtab.cz',  '{"full_name":"Cyril Stosedmnáctý"}');

set role authenticated;
select set_config('test.user_id', :'maj', false);
select app.create_tenant('Krok117 Alfa s.r.o.', 'Marie Stosedmnáctá') as firma \gset
select set_config('test.user_id', :'cizi', false);
select app.create_tenant('Krok117 Beta s.r.o.', 'Bohdan Stosedmnáctý') as firma_b \gset
select set_config('test.user_id', :'cmaj', false);
select app.create_tenant('Krok117 Cé s.r.o.', 'Cyril Stosedmnáctý') as firma_c \gset
-- Firma D: návrat převodu ze staré databáze (oddíl 4b).
select app.create_tenant('Krok117 Dé s.r.o.', 'Cyril Stosedmnáctý') as firma_d \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.tenant_modules (tenant_id, module_key)
values (:'firma', 'finance'), (:'firma_b', 'finance'), (:'firma_c', 'finance'), (:'firma_d', 'finance')
on conflict (tenant_id, module_key) do nothing;
update public.tenants set ico = '21249946' where id = :'firma';
update public.tenants set ico = null where id = :'firma_c';
update public.tenants set ico = '11111119' where id = :'firma_d';
insert into public.faktury_prevod (tenant_id, stav, zdroj, dokonceno_kdy) values
  (:'firma',   'dokonceno', 'krok117.test', now()),
  (:'firma_b', 'dokonceno', 'krok117.test', now()),
  (:'firma_c', 'dokonceno', 'krok117.test', now()),
  (:'firma_d', 'dokonceno', 'krok117.test', now());

insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok117_sprava_faktur', 'Krok117 — správa faktur', 'provoz', true) returning id as z_spr \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok117_cteni_faktur', 'Krok117 — čtení faktur', 'provoz', true) returning id as z_cte \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_spr', 'faktury.read'),
  (:'firma', :'z_spr', 'faktury.manage'),
  (:'firma', :'z_cte', 'faktury.read');
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type) values
  (:'firma', :'spr', :'z_spr', 'Ondřej Stosedmnáctý', 'hpp'),
  (:'firma', :'cte', :'z_cte', 'Klára Stosedmnáctá', 'hpp');
insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'spr', null, 'tenant', 'active'),
  (:'firma', :'cte', null, 'tenant', 'active');

-- Krok 4 (sloučení 8. 12.): schvalovatelé, kteří nejsou majitelé. Vrácení
-- schváleného stavu po „Není duplicita" se ptá app.smi_schvalit (oddíl 3c):
-- Soňa má finance.approve bez limitu, Libor s limitem 100 Kč.
\set sch     11170000-0000-0000-0000-000000000006
\set schl    11170000-0000-0000-0000-000000000007
insert into auth.users (id, email, raw_user_meta_data) values
  (:'sch',  'sona117@foodtab.cz',  '{"full_name":"Soňa Stosedmnáctá"}'),
  (:'schl', 'libor117@foodtab.cz', '{"full_name":"Libor Stosedmnáctý"}');
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok117_schvalovani', 'Krok117 — schvalování bez limitu', 'provoz', true) returning id as z_sch \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok117_schvalovani_limit', 'Krok117 — schvalování do 100 Kč', 'provoz', true) returning id as z_schl \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_sch', 'faktury.read'), (:'firma', :'z_sch', 'faktury.manage'), (:'firma', :'z_sch', 'finance.approve'),
  (:'firma', :'z_schl', 'faktury.read'), (:'firma', :'z_schl', 'faktury.manage'), (:'firma', :'z_schl', 'finance.approve');
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type) values
  (:'firma', :'sch', :'z_sch', 'Soňa Stosedmnáctá', 'hpp'),
  (:'firma', :'schl', :'z_schl', 'Libor Stosedmnáctý', 'hpp');
insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'sch', null, 'tenant', 'active'),
  (:'firma', :'schl', null, 'tenant', 'active');
insert into public.schvalovaci_limity (tenant_id, position_id, limit_haleru)
values (:'firma', :'z_schl', 10000);

-- Prověrka kroku 7 (26. 12.): Věra je členka firmy A s právem z Financí
-- (finance.read), ale bez Faktur (ani faktury.read, ani faktury.manage).
-- Na ní se měří odmítnutí app.faktura_je_original_duplicit (oddíl 5):
-- sousední právo ve stejné firmě jí zůstává, takže pozná záměnu práva
-- k Fakturám za členství ve firmě nebo za finance.read.
\set bezf    11170000-0000-0000-0000-000000000008
insert into auth.users (id, email, raw_user_meta_data) values
  (:'bezf', 'vera117@foodtab.cz', '{"full_name":"Věra Stosedmnáctá"}');
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok117_finance_bez_faktur', 'Krok117 — Finance bez Faktur', 'provoz', true) returning id as z_bezf \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_bezf', 'finance.read');
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type) values
  (:'firma', :'bezf', :'z_bezf', 'Věra Stosedmnáctá', 'hpp');
insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'bezf', null, 'tenant', 'active');

-- Firemní účet bez pobočky (párování po rozhodnutí „není").
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok117 účet', 'banka') returning id as ucet \gset

-- Schránka pro evidenci příjmu (vzor krok99) — firma A a cizí firma B.
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, externi_ucet)
values (:'firma', 'email_dokladu', 'imap', 'zakaznicky', 'Krok117 faktury@', 'pripojeno',
        '{"host": "imap.krok117.cz", "port": 993, "zabezpeceni": "tls", "uzivatel": "faktury@krok117.cz"}')
returning id as schranka \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, externi_ucet)
values (:'firma_b', 'email_dokladu', 'imap', 'zakaznicky', 'Krok117 cizí faktury@', 'pripojeno',
        '{"host": "imap.krok117b.cz", "port": 993, "zabezpeceni": "tls", "uzivatel": "faktury@krok117b.cz"}')
returning id as schranka_b \gset

-- Otisky souborů (64 hex) a evidence příjmu s otiskem.
select repeat('a1', 32) as h1, repeat('b2', 32) as h2, repeat('c3', 32) as h3, repeat('d4', 32) as h4,
       repeat('e5', 32) as h5 \gset

create or replace function pg_temp.evidence(p_tenant uuid, p_schranka uuid, p_uid int, p_hash text)
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.faktury_prijem (tenant_id, pripojeni_id, slozka, uidvalidity, uid, priloha_cast, priloha_nazev,
                                     priloha_typ, priloha_velikost, priloha_hash, druh, stav)
  values (p_tenant, p_schranka, 'INBOX', '1700000117', p_uid, '2', 'FV.pdf', 'application/pdf', 1000, p_hash, 'pdf', 'zapsano')
  returning id into v;
  return v;
end $$;

select pg_temp.evidence(:'firma', :'schranka', 1, :'h3') as ev1 \gset
select pg_temp.evidence(:'firma', :'schranka', 2, :'h4') as ev2 \gset
select pg_temp.evidence(:'firma_b', :'schranka_b', 3, :'h1') as ev_b \gset

-- Dva různí dodavatelé v registru (krok 6), oba bez IČO v Kontaktech.
insert into public.kontakty (tenant_id, nazev, je_dodavatel) values (:'firma', 'K117 Epsilon Nápoje', true)
returning id as k1 \gset
insert into public.kontakty (tenant_id, nazev, je_dodavatel) values (:'firma', 'K117 Epsilon Nápoje Praha', true)
returning id as k2 \gset
-- Dodavatel se dvěma potvrzenými zápisy názvu (jako po sloučení v kroku 6):
-- faktuře bez odkazu doplní dodavatel_id až spoušť registru.
insert into public.kontakty (tenant_id, nazev, je_dodavatel) values (:'firma', 'K117 Théta Víno', true)
returning id as k3 \gset
insert into public.dodavatel_slouceni (tenant_id, kontakt_id, kontakt_zalozen, skupina, nazvy, faktur)
values (:'firma', :'k3', false, 'nazev:k117 theta vino', array['K117 Théta Víno', 'K117 Theta-Wine Praha'], 0)
returning id as sl3 \gset
insert into public.dodavatel_aliasy (tenant_id, kontakt_id, alias, slouceni_id) values
  (:'firma', :'k3', 'k117 theta vino', :'sl3'),
  (:'firma', :'k3', 'k117 theta wine praha', :'sl3');

select pg_temp.check('příprava: čtyři firmy s otevřenými Fakturami, A s IČO 21249946, C bez IČO',
  (select count(*) from public.faktury_prevod where tenant_id in (:'firma', :'firma_b', :'firma_c', :'firma_d') and stav = 'dokonceno') = 4
  and (select ico from public.tenants where id = :'firma') = '21249946'
  and (select ico from public.tenants where id = :'firma_c') is null);


\echo ''
\echo '== 1. Jedna definice duplicity: sdílené příklady (SQL i TS) =============='

-- Bloky mezi značkami čte scripts/finance-duplicity.test.mjs a pouští je
-- proti TS (stavDuplicity a vnitrniStav v lib/faktury-types.ts).
-- Tvar řádku: (rozhodnutí, příznak, stav, očekávaná duplicita).
create temp table k117_duplicita (rozhodnuti text, duplicita boolean, stav text, ocekavano text);
insert into k117_duplicita (rozhodnuti, duplicita, stav, ocekavano) values
-- PRIKLADY_DUPLICITY_ZACATEK
  (null, false, 'Ke kontrole úhrady', null),
  (null, true, 'Ke kontrole úhrady', 'mozna'),
  (null, false, 'Duplicitní - zkontrolovat (Ke kontrole úhrady)', 'mozna'),
  (null, true, 'Duplicitní - zkontrolovat (Uhrazeno)', 'mozna'),
  (null, false, 'duplicitní - zkontrolovat (Neuhrazeno)', 'mozna'),
  (null, false, 'Duplicitní', 'mozna'),
  (null, false, 'Duplicitni - zkontrolovat (Ke kontrole úhrady)', 'mozna'),
  (null, true, 'Duplicitni - zkontrolovat (Ke schválení)', 'mozna'),
  (null, false, 'duplicitni - zkontrolovat (Neuhrazeno)', 'mozna'),
  ('mozna', true, 'Ke schválení', 'mozna'),
  ('je', true, 'Duplicitní - zkontrolovat (Uhrazeno)', 'je'),
  ('je', true, 'Ke kontrole úhrady', 'je'),
  ('neni', false, 'Ke kontrole úhrady', null),
  ('neni', true, 'Duplicitní - zkontrolovat (Neuhrazeno)', null),
  (null, false, 'Upomínka - zkontrolovat', null),
  (null, false, 'Neduplicitní stav', null),
  (null, false, '', null),
  (null, null, null, null)
-- PRIKLADY_DUPLICITY_KONEC
;

-- Tvar řádku: (stav, očekávaný vnitřní stav).
create temp table k117_vnitrni (stav text, ocekavano text);
insert into k117_vnitrni (stav, ocekavano) values
-- PRIKLADY_VNITRNIHO_STAVU_ZACATEK
  ('Ke kontrole úhrady', 'Ke kontrole úhrady'),
  ('Duplicitní - zkontrolovat (Ke kontrole úhrady)', 'Ke kontrole úhrady'),
  ('Duplicitni - zkontrolovat (Ke kontrole úhrady)', 'Ke kontrole úhrady'),
  ('Duplicitni - zkontrolovat (Duplicitní - zkontrolovat (Uhrazeno))', 'Uhrazeno'),
  ('Duplicitni - zkontrolovat (Upomínka - zkontrolovat)', 'Upomínka - zkontrolovat'),
  ('Duplicitní - zkontrolovat (Nutná ruční kontrola (chybí VS))', 'Nutná ruční kontrola (chybí VS)'),
  ('Duplicitní - zkontrolovat (Duplicitní - zkontrolovat (Uhrazeno))', 'Uhrazeno'),
  ('  Duplicitní - zkontrolovat ( Neuhrazeno )  ', 'Neuhrazeno'),
  ('Upomínka - zkontrolovat', 'Upomínka - zkontrolovat'),
  ('Duplicitní', null),
  ('Duplicitní - zkontrolovat ()', null),
  ('Duplicitní - zkontrolovat (Ke schválení', null),
  ('Duplicitní - zkontrolovat Ke schválení)', null),
  ('duplicitní - zkontrolovat (Uhrazeno)', null),
  ('duplicitni - zkontrolovat (Uhrazeno)', null),
  ('Duplicitni', null),
  ('', null),
  (null, null)
-- PRIKLADY_VNITRNIHO_STAVU_KONEC
;

select pg_temp.check('příklady duplicity: aspoň 12, je i možná i žádná — naměřeno: '
    || (select count(*) from k117_duplicita) || ' / je ' || (select count(*) from k117_duplicita where ocekavano = 'je')
    || ' / mozna ' || (select count(*) from k117_duplicita where ocekavano = 'mozna'),
  (select count(*) from k117_duplicita) >= 12
  and (select count(*) from k117_duplicita where ocekavano = 'je') >= 2
  and (select count(*) from k117_duplicita where ocekavano = 'mozna') >= 5
  and (select count(*) from k117_duplicita where ocekavano is null) >= 5);
select pg_temp.check('app.faktura_duplicita dává u každého příkladu očekávané — rozdíly: '
    || coalesce((select string_agg(format('%L/%L/%L → %s', rozhodnuti, duplicita, stav,
                                          coalesce(app.faktura_duplicita(rozhodnuti, duplicita, stav), 'NULL')), '; ')
                   from k117_duplicita
                  where app.faktura_duplicita(rozhodnuti, duplicita, stav) is distinct from ocekavano), 'žádné'),
  not exists (select 1 from k117_duplicita where app.faktura_duplicita(rozhodnuti, duplicita, stav) is distinct from ocekavano));
select pg_temp.check('příklady vnitřního stavu: aspoň 10, čitelné i nečitelné — naměřeno: ' || (select count(*) from k117_vnitrni),
  (select count(*) from k117_vnitrni) >= 10
  and (select count(*) from k117_vnitrni where ocekavano is null) >= 4);
select pg_temp.check('app.faktura_vnitrni_stav dává u každého příkladu očekávané — rozdíly: '
    || coalesce((select string_agg(format('%L → %s', stav, coalesce(app.faktura_vnitrni_stav(stav), 'NULL')), '; ')
                   from k117_vnitrni
                  where app.faktura_vnitrni_stav(stav) is distinct from ocekavano), 'žádné'),
  not exists (select 1 from k117_vnitrni where app.faktura_vnitrni_stav(stav) is distinct from ocekavano));
-- Krok 5 (náklady) a krok 4 (schválení) berou předponu bez diakritiky
-- stejně jako s ní (dotaz 3.9 zkoušky 11, 16. 12.).
select pg_temp.check('náklady (krok 5): předpona „Duplicitni…" bez příznaku je mimo náklady jako „Duplicitní…", bez předpony náklad',
  app.naklady_oddil(false, false, 'Duplicitni - zkontrolovat (Ke kontrole úhrady)', false, date '2026-11-02') is null
  and app.naklady_oddil(false, false, 'Duplicitní - zkontrolovat (Ke kontrole úhrady)', false, date '2026-11-02') is null
  and app.naklady_oddil(false, false, 'Ke kontrole úhrady', false, date '2026-11-02') = 'naklad');
select pg_temp.check('číslo faktury pro porovnání: bez mezer, malými; prázdné a jen mezery = NULL',
  app.faktura_cislo_klic(' FV 2026/117 ') = 'fv2026/117'
  and app.faktura_cislo_klic('') is null and app.faktura_cislo_klic('   ') is null and app.faktura_cislo_klic(null) is null);


\echo ''
\echo '== 2. Pravidlo pro nové faktury (zkouška 8) =============================='

set role service_role;

-- 2a. Faktury BEZ čísla (E.ON): různý soubor ne, stejný soubor ano.
select pg_temp.faktura(:'firma', 'K117 E.ON Energie, a.s.', '22222227', null, 150000, date '2026-11-01',
  p_cesta => :'firma' || '/' || :'h1' || '.pdf') as e1 \gset
select pg_temp.faktura(:'firma', 'K117 E.ON Energie, a.s.', '22222227', null, 150000, date '2026-11-01',
  p_cesta => :'firma' || '/' || :'h2' || '.pdf') as e2 \gset
select pg_temp.faktura(:'firma', 'K117 E.ON Energie, a.s.', '22222227', '', 150000, date '2026-11-01') as e4 \gset
select pg_temp.faktura(:'firma', 'K117 E.ON Energie, a.s.', '22222227', '  ', 150000, date '2026-11-01',
  p_cesta => :'firma' || '/' || :'h1' || '.pdf') as e3 \gset
select pg_temp.check('bez čísla, stejný dodavatel, částka a datum, jiný soubor: duplicita NENÍ — naměřeno: ' || pg_temp.dup(:'e2'),
  pg_temp.dup(:'e2') = '-|false|-|-');
select pg_temp.check('bez čísla a bez souboru: duplicita není — naměřeno: ' || pg_temp.dup(:'e4'),
  pg_temp.dup(:'e4') = '-|false|-|-');
select pg_temp.check('bez čísla, STEJNÝ soubor: možná duplicita, originál ta první, shoda souborem — naměřeno: ' || pg_temp.dup(:'e3'),
  pg_temp.dup(:'e3') = 'mozna|true|' || :'e1' || '|soubor');
select pg_temp.check('nová duplicita: stav se nemění, žádná předpona — naměřeno: ' || pg_temp.stav(:'e3'),
  pg_temp.stav(:'e3') = 'Ke kontrole úhrady');

-- 2b. Stejný soubor přes evidenci příjmu (služba, jako příjem z e-mailu):
-- starší faktura má kopii souboru (otisk h3 v cestě), nová odkaz na
-- evidenci s otiskem h3 — jiný zápis dodavatele i čísla.
select pg_temp.faktura(:'firma', 'K117 Řeznictví Novák', '33333335', 'R-1', 20000, date '2026-11-03',
  p_cesta => :'firma' || '/' || :'h3' || '.pdf') as p_old \gset
select pg_temp.faktura(:'firma', 'K117 Reznictvi Novak s.r.o.', null, 'R-1X', 21000, date '2026-11-04',
  p_odkaz => 'https://app.foodtab.cz/api/faktury/priloha/' || :'ev1') as p_new \gset
select pg_temp.check('služba: nový doklad s odkazem na evidenci se stejným otiskem jako starší faktura → možná duplicita souborem — naměřeno: '
    || pg_temp.dup(:'p_new'),
  pg_temp.dup(:'p_new') = 'mozna|true|' || :'p_old' || '|soubor'
  and pg_temp.stav(:'p_new') = 'Ke kontrole úhrady');
-- Obráceně: starší faktura z příjmu (odkaz na evidenci s otiskem h4),
-- nová kopie souboru s otiskem h4 v cestě.
select pg_temp.faktura(:'firma', 'K117 Mlékárna Kravička', '12345679', 'M-1', 8000, date '2026-11-05',
  p_odkaz => '/api/faktury/priloha/' || :'ev2') as q_old \gset
select pg_temp.faktura(:'firma', 'K117 Mlékárna Kravička', '12345679', 'M-1-kopie', 9000, date '2026-11-06',
  p_cesta => :'firma' || '/' || :'h4' || '.png') as q_new \gset
select pg_temp.check('kopie souboru v cestě najde starší fakturu z příjmu přes evidenci — naměřeno: ' || pg_temp.dup(:'q_new'),
  pg_temp.dup(:'q_new') = 'mozna|true|' || :'q_old' || '|soubor');
-- Evidence CIZÍ firmy s otiskem h1 (jako e1 firmy A): odkaz na ni otisk
-- nedá — faktura firmy A se k e1 nepřiřadí.
select pg_temp.faktura(:'firma', 'K117 Jiný dodavatel', null, 'X-1', 3000,
  p_odkaz => '/api/faktury/priloha/' || :'ev_b') as x1 \gset
select pg_temp.check('odkaz na evidenci cizí firmy otisk nedá — duplicita není — naměřeno: ' || pg_temp.dup(:'x1'),
  pg_temp.dup(:'x1') = '-|false|-|-');

-- 2c. Stejné údaje: dodavatel + číslo + částka + datum.
select pg_temp.faktura(:'firma', 'K117 Pekárna U Mlýna', null, 'FV 2026/117', 120000, date '2026-11-03') as u1 \gset
select pg_temp.faktura(:'firma', 'K117 PEKÁRNA U MLÝNA s.r.o.', null, 'fv2026/117', 120000, date '2026-11-03',
  'Ke schválení') as u2 \gset
select pg_temp.faktura(:'firma', 'K117 Pekárna U Mlýna', null, 'FV 2026/117', 100000, date '2026-11-03') as u3 \gset
select pg_temp.faktura(:'firma', 'K117 Pekárna U Mlýna', null, 'FV 2026/117', 120000, date '2026-11-04') as u4 \gset
select pg_temp.faktura(:'firma', 'K117 Pekárna U Mlýna', null, 'FV 2026/117', 120000, date '2026-11-03', p_mena => 'EUR') as u5 \gset
select pg_temp.faktura(:'firma', 'K117 Pekárna U Mlýna', null, 'Z-0', 0, date '2026-11-03') as u6a \gset
select pg_temp.faktura(:'firma', 'K117 Pekárna U Mlýna', null, 'Z-0', 0, date '2026-11-03') as u6b \gset
select pg_temp.faktura(:'firma', 'K117 Pekárna U Mlýna', null, 'N-1', 4000, null) as n1 \gset
select pg_temp.faktura(:'firma', 'K117 Pekárna U Mlýna', null, 'N-1', 4000, null) as n2 \gset
select pg_temp.check('stejný dodavatel (jiný zápis názvu), číslo (mezery, velikost), částka a datum: možná duplicita údaji — naměřeno: '
    || pg_temp.dup(:'u2'),
  pg_temp.dup(:'u2') = 'mozna|true|' || :'u1' || '|udaje');
select pg_temp.check('… stav „Ke schválení" zůstal (žádná předpona) — naměřeno: ' || pg_temp.stav(:'u2'),
  pg_temp.stav(:'u2') = 'Ke schválení');
select pg_temp.check('stejné číslo a JINÁ částka (možná dobropis): duplicita není — naměřeno: ' || pg_temp.dup(:'u3'),
  pg_temp.dup(:'u3') = '-|false|-|-');
select pg_temp.check('stejné číslo a částka, jiné datum: duplicita není — naměřeno: ' || pg_temp.dup(:'u4'),
  pg_temp.dup(:'u4') = '-|false|-|-');
select pg_temp.check('stejné číslo a částka v jiné měně: duplicita není — naměřeno: ' || pg_temp.dup(:'u5'),
  pg_temp.dup(:'u5') = '-|false|-|-');
select pg_temp.check('nepřečtená částka (0) se stejným číslem: podle údajů duplicita není — naměřeno: ' || pg_temp.dup(:'u6b'),
  pg_temp.dup(:'u6b') = '-|false|-|-');
select pg_temp.check('obě bez data vystavení, jinak stejné: možná duplicita (otázka 223) — naměřeno: ' || pg_temp.dup(:'n2'),
  pg_temp.dup(:'n2') = 'mozna|true|' || :'n1' || '|udaje');

-- Originál je kořen: v2 je kopie souboru v1 (jiné číslo), v3 má údaje
-- shodné jen s v2 — odkaz vede na v1.
select pg_temp.faktura(:'firma', 'K117 Vinárna', null, 'V-1', 6000, p_cesta => :'firma' || '/' || :'h5' || '.pdf') as v1 \gset
select pg_temp.faktura(:'firma', 'K117 Vinárna', null, 'V-2', 6500, p_cesta => :'firma' || '/' || :'h5' || '.pdf') as v2 \gset
select pg_temp.faktura(:'firma', 'K117 Vinárna', null, 'V-2', 6500) as v3 \gset
select pg_temp.check('shoda jen s duplicitou: odkaz vede na její originál — naměřeno: ' || pg_temp.dup(:'v2') || ' / ' || pg_temp.dup(:'v3'),
  pg_temp.dup(:'v2') = 'mozna|true|' || :'v1' || '|soubor'
  and pg_temp.dup(:'v3') = 'mozna|true|' || :'v1' || '|udaje');

-- 2d. Dva dodavatelé pod IČO firmy (21249946) — firma A IČO má.
select pg_temp.faktura(:'firma', 'K117 Alfa Pekárna', '21249946', 'O-1', 5000) as o1 \gset
select pg_temp.faktura(:'firma', 'K117 Beta Mlékárna', '21249946', 'O-1', 5000) as o2 \gset
select pg_temp.faktura(:'firma', 'K117 Alfa Pekárna s.r.o.', 'CZ21249946', 'O-1', 5000) as o3 \gset
select pg_temp.check('dva dodavatelé pod IČO firmy se stejným číslem, částkou a datem: duplicita není — naměřeno: ' || pg_temp.dup(:'o2'),
  pg_temp.dup(:'o2') = '-|false|-|-');
select pg_temp.check('… stejný dodavatel pod IČO firmy podle názvu ano — naměřeno: ' || pg_temp.dup(:'o3'),
  pg_temp.dup(:'o3') = 'mozna|true|' || :'o1' || '|udaje');
-- Sporné IČO (pod ním dva různé názvy), které není IČO firmy.
select pg_temp.faktura(:'firma', 'K117 Gama Maso', '44444443', 'S-1', 7000) as s1 \gset
select pg_temp.faktura(:'firma', 'K117 Delta Zelenina', '44444443', 'S-1', 7000) as s2 \gset
select pg_temp.check('dva dodavatelé pod sporným IČO se stejným číslem, částkou a datem: duplicita není — naměřeno: ' || pg_temp.dup(:'s2'),
  pg_temp.dup(:'s2') = '-|false|-|-');
-- Firma C nemá IČO vyplněné: IČO firmy na dokladech dvou dodavatelů
-- databáze nepozná jako vlastní — sporné je i tak.
select pg_temp.faktura(:'firma_c', 'K117 Alfa Pekárna', '21249946', 'C-1', 5000) as c1 \gset
select pg_temp.faktura(:'firma_c', 'K117 Beta Mlékárna', '21249946', 'C-1', 5000) as c2 \gset
select pg_temp.faktura(:'firma_c', 'K117 Alfa Pekárna', '21249946', 'C-1', 5000) as c3 \gset
select pg_temp.check('prázdné tenants.ico: dva dodavatelé pod IČO firmy duplicita nejsou, tentýž dodavatel ano — naměřeno: '
    || pg_temp.dup(:'c2') || ' / ' || pg_temp.dup(:'c3'),
  pg_temp.dup(:'c2') = '-|false|-|-'
  and pg_temp.dup(:'c3') = 'mozna|true|' || :'c1' || '|udaje');

-- 2e. Registr (krok 6): dva různí dodavatelé z registru se stejným IČO,
-- číslem, částkou a datem nejsou tentýž; faktura bez registru podle IČO ano.
select pg_temp.faktura(:'firma', 'K117 Epsilon', '12345679', 'E-1', 9000, p_dodavatel_id => :'k1') as r1 \gset
select pg_temp.faktura(:'firma', 'K117 Epsilon', '12345679', 'E-1', 9000, p_dodavatel_id => :'k2') as r2 \gset
select pg_temp.faktura(:'firma', 'K117 Epsilon', '12345679', 'E-1', 9000) as r3 \gset
select pg_temp.check('registr: dva různí dodavatelé (jiné dodavatel_id) duplicita nejsou — naměřeno: ' || pg_temp.dup(:'r2')
    || ' (odkazy ' || coalesce((select dodavatel_id::text from public.faktury where id = :'r2'), '-') || ')',
  pg_temp.dup(:'r2') = '-|false|-|-'
  and (select dodavatel_id from public.faktury where id = :'r1') = :'k1'::uuid
  and (select dodavatel_id from public.faktury where id = :'r2') = :'k2'::uuid);
select pg_temp.check('registr: faktura bez odkazu do registru se porovná klíčem (IČO) — naměřeno: ' || pg_temp.dup(:'r3'),
  pg_temp.dup(:'r3') = 'mozna|true|' || :'r1' || '|udaje');

-- Dodavatel doplněný až spouští registru: dva různé zápisy názvu jednoho
-- dodavatele (aliasy), oba doklady bez odkazu i bez IČO. Názvy se liší —
-- shodu najde jen dodavatel_id, které spoušť registru doplní PŘED
-- spouští duplicit. Třetí zápis bez aliasu duplicitou není.
select pg_temp.faktura(:'firma', 'K117 Théta Víno', null, 'TH-1', 7700) as t1 \gset
select pg_temp.faktura(:'firma', 'K117 Theta-Wine Praha', null, 'TH-1', 7700) as t2 \gset
select pg_temp.faktura(:'firma', 'K117 Theta-Wine Brno', null, 'TH-1', 7700) as t3 \gset
select pg_temp.check('registr: druhý zápis názvu téhož dodavatele (alias) — dodavatel_id doplní spoušť registru, pak možná duplicita — naměřeno: '
    || pg_temp.dup(:'t2') || ' (odkazy ' || coalesce((select dodavatel_id::text from public.faktury where id = :'t1'), '-')
    || ' / ' || coalesce((select dodavatel_id::text from public.faktury where id = :'t2'), '-') || ')',
  (select dodavatel_id from public.faktury where id = :'t1') = :'k3'::uuid
  and (select dodavatel_id from public.faktury where id = :'t2') = :'k3'::uuid
  and pg_temp.dup(:'t2') = 'mozna|true|' || :'t1' || '|udaje');
select pg_temp.check('… zápis názvu bez aliasu se stejným číslem, částkou a datem duplicitou není — naměřeno: ' || pg_temp.dup(:'t3'),
  (select dodavatel_id from public.faktury where id = :'t3') is null
  and pg_temp.dup(:'t3') = '-|false|-|-');

-- 2i. Doklad s IČO proti dokladu bez IČO (ruční zápis IČO nepovinný):
-- použitelné IČO jen na jedné straně → rozhoduje název. Dvě různá
-- použitelná IČO = dva dodavatelé i při stejném názvu.
select pg_temp.faktura(:'firma', 'K117 Mlékárna Bílá s.r.o.', '55555551', 'MK-77', 5000) as mb1 \gset
select pg_temp.faktura(:'firma', 'K117 Mlékárna Bílá', null, 'MK-77', 5000) as mb2 \gset
select pg_temp.faktura(:'firma', 'K117 Sýrárna Zlatá', null, 'SY-1', 6100) as sz1 \gset
select pg_temp.faktura(:'firma', 'K117 Sýrárna Zlatá, a.s.', '66666660', 'SY-1', 6100) as sz2 \gset
select pg_temp.faktura(:'firma', 'K117 Dvojče', '77777778', 'D-1', 6200) as dv1 \gset
select pg_temp.faktura(:'firma', 'K117 Dvojče', '88888886', 'D-1', 6200) as dv2 \gset
select pg_temp.faktura(:'firma', 'K117 Omyl Pekárna', '21249946', 'OM-1', 6300) as om1 \gset
select pg_temp.faktura(:'firma', 'K117 Omyl Pekárna', '99999994', 'OM-1', 6300) as om2 \gset
select pg_temp.check('doklad bez IČO po dokladu s IČO, stejný název, číslo, částka a datum: možná duplicita — naměřeno: ' || pg_temp.dup(:'mb2'),
  pg_temp.dup(:'mb2') = 'mozna|true|' || :'mb1' || '|udaje');
select pg_temp.check('… a obráceně, doklad s IČO po dokladu bez IČO: možná duplicita — naměřeno: ' || pg_temp.dup(:'sz2'),
  pg_temp.dup(:'sz2') = 'mozna|true|' || :'sz1' || '|udaje');
select pg_temp.check('dvě různá použitelná IČO se stejným názvem, číslem, částkou a datem: duplicita není — naměřeno: ' || pg_temp.dup(:'dv2'),
  pg_temp.dup(:'dv2') = '-|false|-|-');
select pg_temp.check('IČO firmy omylem na jednom dokladu, skutečné IČO na druhém, stejný název: možná duplicita — naměřeno: ' || pg_temp.dup(:'om2'),
  pg_temp.dup(:'om2') = 'mozna|true|' || :'om1' || '|udaje');
-- Ve firmě A je IČO firmy zároveň sporné (pod ním víc názvů, 2d), takže
-- om1 by vyřadila i pojistka sporného IČO. Firma D má pod svým IČO jediný
-- název — tady o výsledku rozhoduje jen to, že se IČO firmy nebere.
select pg_temp.faktura(:'firma_d', 'K117 Omega Vinotéka', '11111119', 'OD-1', 6400) as od1 \gset
select pg_temp.faktura(:'firma_d', 'K117 Omega Vinotéka', '88888886', 'OD-1', 6400) as od2 \gset
select pg_temp.check('IČO firmy, které sporné není, na jednom dokladu, skutečné IČO na druhém: možná duplicita — naměřeno: ' || pg_temp.dup(:'od2'),
  pg_temp.dup(:'od2') = 'mozna|true|' || :'od1' || '|udaje');

-- 2j. Souběh: vložení drží do konce transakce zámek na otisk souboru
-- a na číslo faktury ve firmě (druhé souběžné vložení počká a originál
-- uvidí). PGlite ani CI dvě spojení naráz nepustí — ověří se, že zámek
-- s přesně tímhle klíčem po vložení drží právě tahle transakce.
reset role;
create or replace function pg_temp.zamky_vlozeni(p_tenant uuid, p_cislo text, p_castka integer, p_otisk text)
returns text language plpgsql as $$
declare
  v_soubor bigint := hashtextextended('faktury.duplicita.soubor:' || p_tenant::text || ':' || p_otisk, 0);
  v_cislo  bigint := hashtextextended('faktury.duplicita.cislo:' || p_tenant::text || ':' || app.faktura_cislo_klic(p_cislo), 0);
  v_s      integer;
  v_c      integer;
begin
  perform pg_temp.faktura(p_tenant, 'K117 Zámek', null, p_cislo, p_castka,
                          p_cesta => p_tenant::text || '/' || p_otisk || '.pdf');
  select count(*) filter (where x.k = v_soubor), count(*) filter (where x.k = v_cislo)
    into v_s, v_c
    from (select (l.classid::bigint << 32) | l.objid::bigint as k
            from pg_locks l
           where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1 and l.granted) x;
  return 'soubor:' || v_s || '|cislo:' || v_c;
end $$;
select pg_temp.zamky_vlozeni(:'firma', 'ZA-1', 4400, repeat('f6', 32)) as zamky \gset
select pg_temp.zamky_vlozeni(:'firma', 'ZA-0', 0, repeat('f7', 32)) as zamky0 \gset
set role service_role;
select pg_temp.check('souběh: vložení drží zámek na otisk souboru i na číslo faktury firmy — naměřeno: ' || :'zamky',
  :'zamky' = 'soubor:1|cislo:1');
select pg_temp.check('… nepřečtená částka 0 (podle údajů se nehledá): jen zámek na soubor — naměřeno: ' || :'zamky0',
  :'zamky0' = 'soubor:1|cislo:0');

-- 2f. Cizí firma: stejné údaje i stejný otisk v cestě se nemíchají.
select pg_temp.faktura(:'firma_b', 'K117 Pekárna U Mlýna', null, 'FV 2026/117', 120000, date '2026-11-03',
  p_cesta => :'firma_b' || '/' || :'h1' || '.pdf') as b1 \gset
select pg_temp.check('cizí firma se stejnými údaji i otiskem jako firma A: duplicita není — naměřeno: ' || pg_temp.dup(:'b1'),
  pg_temp.dup(:'b1') = '-|false|-|-');

-- 2g. Zkouška 11: živé tvary (předpona ze staré spouště, upomínka,
-- ruční kontrola, prázdná měna) se uloží beze změny.
select pg_temp.faktura(:'firma', 'K117 Živý tvar', null, 'L-1', 1000, null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)', '') as l1 \gset
select pg_temp.faktura(:'firma', 'K117 Živý tvar', null, 'L-2', 1000, null, 'Upomínka - zkontrolovat') as l2 \gset
select pg_temp.faktura(:'firma', 'K117 Živý tvar', null, 'L-3', 0, null, 'Nutná ruční kontrola (chybí VS)', '') as l3 \gset
reset role;
select pg_temp.check('zkouška 11: předpona, upomínka, ruční kontrola a prázdná měna uložené beze změny, rozhodnutí prázdné',
  (select stav || '|' || mena || '|' || coalesce(duplicita_rozhodnuti, '-') from public.faktury where id = :'l1')
    = 'Duplicitní - zkontrolovat (Ke kontrole úhrady)||-'
  and pg_temp.stav(:'l2') = 'Upomínka - zkontrolovat'
  and (select stav || '|' || mena from public.faktury where id = :'l3') = 'Nutná ruční kontrola (chybí VS)|');
select pg_temp.check('… předpona bez příznaku je pořád možná duplicita (jedna definice)',
  (select app.faktura_duplicita(duplicita_rozhodnuti, duplicita, stav) from public.faktury where id = :'l1') = 'mozna'
  and (select app.faktura_duplicita(duplicita_rozhodnuti, duplicita, stav) from public.faktury where id = :'l2') is null);

-- 2h. Přihlášený: hodnoty nových sloupců při vložení se zahodí, pravidlo
-- je nastaví samo.
-- Krok 4: přihlášený zakládá fakturu jen jako „Ke schválení" (schválený stav
-- odmítne spoušť faktury_hlida_uhradu), proto tenhle stav.
set role authenticated;
select set_config('test.user_id', :'maj', false);
insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, datum_vystaveni, vytvoreno_kdy,
                            duplicita_rozhodnuti, duplicita_original, duplicita_shoda, duplicita_vysvetleni,
                            duplicita_rozhodl, duplicita_rozhodnuto_kdy, stav)
values (:'firma', 'K117 Pekárna U Mlýna', 'FV 2026/117', 120000, date '2026-11-03', clock_timestamp(),
        'neni', :'e1', 'soubor', 'podvržený důvod', :'maj', now(), 'Ke schválení')
returning id as a1 \gset
insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, vytvoreno_kdy,
                            duplicita_rozhodnuti, duplicita_original, duplicita_vysvetleni, stav)
values (:'firma', 'K117 Ruční zápis', 'A-2', 500, clock_timestamp(), 'je', :'e1', 'podvržený důvod', 'Ke schválení')
returning id as a2 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přihlášený: podvržené rozhodnutí a originál se zahodí, pravidlo najde skutečný originál — naměřeno: '
    || pg_temp.dup(:'a1'),
  pg_temp.dup(:'a1') = 'mozna|true|' || :'u1' || '|udaje'
  and (select duplicita_vysvetleni is null and duplicita_rozhodl is null and duplicita_rozhodnuto_kdy is null
         from public.faktury where id = :'a1'));
select pg_temp.check('přihlášený: podvržené „je" u faktury, která duplicitou není, se zahodí — naměřeno: ' || pg_temp.dup(:'a2'),
  pg_temp.dup(:'a2') = '-|false|-|-'
  and (select duplicita_vysvetleni is null from public.faktury where id = :'a2'));

-- Podvržené hodnoty BEZ rozhodnutí (kontrola kroku 7, 26. 12.): INSERT
-- grant přihlášenému tyhle sloupce pouští, hlídač je jediná linie — a obě
-- vložení výš rozhodnutí vyplňují vždycky. Bez shody nesmí zůstat nic; se
-- shodou odkaz a shodu nastaví pravidlo, podvržený důvod, autor a čas ne.
create or replace function pg_temp.vloz_podvrh(p_tenant uuid, p_dodavatel text, p_cislo text, p_castka integer,
                                              p_datum date, p_original uuid, p_autor uuid)
returns text language plpgsql as $$
declare
  v uuid;
begin
  insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, datum_vystaveni, vytvoreno_kdy,
                              duplicita_original, duplicita_shoda, duplicita_vysvetleni,
                              duplicita_rozhodl, duplicita_rozhodnuto_kdy, stav)
  values (p_tenant, p_dodavatel, p_cislo, p_castka, p_datum, clock_timestamp(),
          p_original, 'soubor', 'podvržený důvod', p_autor, now(), 'Ke schválení')
  returning id into v;
  return v::text;
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;
-- Faktura po vložení jako 'rozhodnutí|příznak|originál|shoda|důvod|autor|čas'
-- ('-' = NULL); když vložení spadlo, jeho chyba.
create or replace function pg_temp.po_vlozeni(p text)
returns text language plpgsql as $$
begin
  if p is null or p !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return coalesce(p, '(nic)');
  end if;
  return pg_temp.dup(p::uuid) || '|'
         || coalesce((select coalesce(f.duplicita_vysvetleni, '-') || '|' || coalesce(f.duplicita_rozhodl::text, '-') || '|'
                             || case when f.duplicita_rozhodnuto_kdy is null then '-' else 'čas' end
                        from public.faktury f where f.id = p::uuid), '(žádná faktura)');
end $$;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.vloz_podvrh(:'firma', 'K117 Over Podvrh', 'OP-1', 600, date '2026-11-02', :'u1', :'cte') as a3 \gset
select pg_temp.vloz_podvrh(:'firma', 'K117 Pekárna U Mlýna', 'FV 2026/117', 120000, date '2026-11-03', :'e1', :'cte') as a4 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přihlášený bez rozhodnutí: podvržený odkaz, shoda, důvod, autor i čas se při vložení zahodí (faktura bez shody) — naměřeno: '
    || pg_temp.po_vlozeni(:'a3'),
  pg_temp.po_vlozeni(:'a3') = '-|false|-|-|-|-|-');
select pg_temp.check('přihlášený bez rozhodnutí, faktura se shodou: odkaz a shodu nastaví pravidlo, podvržený důvod, autor i čas se zahodí — naměřeno: '
    || pg_temp.po_vlozeni(:'a4'),
  pg_temp.po_vlozeni(:'a4') = 'mozna|true|' || :'u1' || '|udaje|-|-|-');

-- Krok 4: předpona nad „Ke kontrole úhrady" pro schvalovatele (oddíl 3c).
-- Založené před snímkem počtu, ať kontrola počtu v oddílu 3 platí dál.
set role service_role;
select pg_temp.faktura(:'firma', 'K117 Schvalovatel', null, 'S-1', 30000, null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as p10 \gset
select pg_temp.faktura(:'firma', 'K117 Schvalovatel', null, 'S-2', 30000, null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as p11 \gset
-- Pod limitem (50 Kč): bez něj by p11 prošla i nad kódem, který částku do
-- app.smi_schvalit vůbec nepředá (kontrola sloučení 13. 12.).
select pg_temp.faktura(:'firma', 'K117 Schvalovatel', null, 'S-3', 5000, null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as p12 \gset
-- Starý řádek s nestandardním vnitřním stavem (převod, podvrh před krokem
-- 4): po „není" ne jako schválený náklad (otázka 283, kontrola oprav 14. 12.).
select pg_temp.faktura(:'firma', 'K117 Divný stav', null, 'D-1', 30000, null,
  'Duplicitní - zkontrolovat (Schváleno)') as p13 \gset
select pg_temp.faktura(:'firma', 'K117 Divný stav', null, 'D-2', 30000, null,
  'Duplicitní - zkontrolovat (neuhrazeno)') as p14 \gset
-- Předpona BEZ diakritiky, jak ji psala stará databáze Faktur (215 živých
-- řádků s příznakem, dotaz 3.9 zkoušky 11, 16. 12.): tatáž předpona.
select pg_temp.faktura(:'firma', 'K117 Bez diakritiky', null, 'BD-1', 30000, null,
  'Duplicitni - zkontrolovat (Ke kontrole úhrady)') as p15 \gset
select pg_temp.faktura(:'firma', 'K117 Bez diakritiky', null, 'BD-2', 30000, null,
  'Duplicitni - zkontrolovat (Ke kontrole úhrady)') as p16 \gset
select pg_temp.faktura(:'firma', 'K117 Bez diakritiky', null, 'BD-3', 30000, null,
  'Duplicitni - zkontrolovat (Upomínka - zkontrolovat)') as p17 \gset
select pg_temp.faktura(:'firma', 'K117 Bez diakritiky', null, 'BD-4', 30000, null,
  'Duplicitni - zkontrolovat (Ke schválení)') as p18 \gset
-- Kontrola kroku 7 (26. 12.): pod limitem jen číslem — nepřečtená částka 0
-- a 50 EUR pod předponou nad „Ke kontrole úhrady" (oddíl 3c); možná
-- duplicita, kterou po „není" někdo ručně uhradí (oddíl 3d).
select pg_temp.faktura(:'firma', 'K117 Over Nula', null, 'ON-1', 0, null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as p_on \gset
select pg_temp.faktura(:'firma', 'K117 Over Euro', null, 'OE-1', 5000, null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)', 'EUR') as p_oe \gset
select pg_temp.faktura(:'firma', 'K117 Over Ruční', null, 'OR-1', 7700) as or1 \gset
select pg_temp.faktura(:'firma', 'K117 Over Ruční', null, 'OR-1', 7700) as or2 \gset
reset role;
-- Živé řádky „Duplicitni…" mají i příznak; p17 jen předponu (oba tvary).
update public.faktury set duplicita = true where id in (:'p15', :'p16', :'p18');

select count(*) as pocet_a_pred from public.faktury where tenant_id = :'firma' \gset


\echo ''
\echo '== 3. Rozhodnutí: je / není =============================================='

-- Řádky se starou předponou (jak je psala spoušť do kroku 7) — služba.
set role service_role;
select pg_temp.faktura(:'firma', 'K117 Předpona', null, 'P-1', 30000, null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)', p_vs => '117001') as p1 \gset
select pg_temp.faktura(:'firma', 'K117 Předpona', null, 'P-2', 30000, null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as p2 \gset
select pg_temp.faktura(:'firma', 'K117 Předpona', null, 'P-3', 30000, null,
  'Duplicitní - zkontrolovat (Uhrazeno)') as p3 \gset
select pg_temp.faktura(:'firma', 'K117 Předpona', null, 'P-4', 40000, null, 'Ke kontrole úhrady', p_vs => '117004') as p4 \gset
select pg_temp.faktura(:'firma', 'K117 Předpona', null, 'P-5', 30000, null,
  'Duplicitní - zkontrolovat (Nutná ruční kontrola (chybí VS))') as p5 \gset
select pg_temp.faktura(:'firma', 'K117 Předpona', null, 'P-6', 30000, null, 'Duplicitní') as p6 \gset
-- P-NP: jako P6 (nečitelná předpona), ale předtím zčásti zaplacená.
select pg_temp.faktura(:'firma', 'K117 Předpona', null, 'P-NP', 30000, null, 'Ke kontrole úhrady', p_vs => '117020') as p_np \gset
select pg_temp.faktura(:'firma', 'K117 Předpona', null, 'P-7', 30000, null,
  'Duplicitní - zkontrolovat (Ke schválení)') as p7 \gset
select pg_temp.faktura(:'firma', 'K117 Předpona', null, 'P-8', 30000, null,
  'Duplicitní - zkontrolovat (Neuhrazeno)') as p8 \gset
select pg_temp.faktura(:'firma', 'K117 Předpona', null, 'P-9', 30000, null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as p9 \gset
-- Dvojice pro „je": originál a kopie údaji.
select pg_temp.faktura(:'firma', 'K117 Jé', null, 'J-1', 25000, p_vs => '117011') as j1a \gset
select pg_temp.faktura(:'firma', 'K117 Jé', null, 'J-1', 25000, p_vs => '117011') as j1b \gset
reset role;

-- P4: zčásti zaplacená párováním, pak (jako před krokem 7) duplicita
-- s předponou — vlastník databáze.
select pg_temp.pohyb(:'firma', :'ucet', 10000, '117004') as t_p4 \gset
select pg_temp.pohyb(:'firma', :'ucet', 10000, '117020') as t_p_np \gset
select pg_temp.pohyb(:'firma', :'ucet', 30000, '117001') as t_p1 \gset
select pg_temp.pohyb(:'firma', :'ucet', 25000, '117011') as t_j1 \gset
select pg_temp.pohyb(:'firma', :'ucet', 25000, '117011') as t_j1z \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.sparuj(:'firma', :'t_p4', :'p4', 10000) as v \gset
select pg_temp.sparuj(:'firma', :'t_p_np', :'p_np', 10000) as v_np \gset
reset role;
select set_config('test.user_id', '', false);
update public.faktury set stav = 'Duplicitní - zkontrolovat (Částečně uhrazeno)', duplicita = true where id = :'p4';
update public.faktury set stav = 'Duplicitní', duplicita = true where id = :'p_np';
select pg_temp.check('příprava: P-NP zčásti zaplacená a pak s nečitelnou předponou „Duplicitní" — naměřeno: ' || :'v_np' || ' / ' || pg_temp.stav(:'p_np'),
  :'v_np' = 'Částečně uhrazeno' and pg_temp.stav(:'p_np') = 'Duplicitní'
  and (select count(*) from public.platby_faktury where faktura = :'p_np' and stav = 'potvrzeno') = 1);
-- Neschválený automatický návrh u kopie J-1 (vznikl, dokud nebyla označená)
-- a odmítnutý automatický návrh z jiného pohybu (člověk tuhle dvojici nechce).
insert into public.platby_faktury (tenant_id, transakce_id, faktura, castka_haleru, stav, zpusob)
values (:'firma', :'t_j1', :'j1b', 25000, 'navrzeno', 'automaticky'),
       (:'firma', :'t_j1z', :'j1b', 25000, 'zamitnuto', 'automaticky');
select pg_temp.check('příprava: P4 zčásti zaplacená a pak s předponou, kopie J-1 označená, s návrhem i odmítnutým návrhem',
  :'v' = 'Částečně uhrazeno'
  and pg_temp.stav(:'p4') = 'Duplicitní - zkontrolovat (Částečně uhrazeno)'
  and pg_temp.dup(:'j1b') = 'mozna|true|' || :'j1a' || '|udaje'
  and (select count(*) from public.platby_faktury where faktura = :'j1b' and stav = 'navrzeno') = 1
  and (select count(*) from public.platby_faktury where faktura = :'j1b' and stav = 'zamitnuto' and transakce_id = :'t_j1z') = 1);

-- 3a. Práva a vstupy.
set role authenticated;
select set_config('test.user_id', :'cte', false);
select pg_temp.rozhodni(:'firma', :'e3', 'neni', 'jiný doklad, ověřeno') as r_cte \gset
select set_config('test.user_id', :'cizi', false);
select pg_temp.rozhodni(:'firma', :'e3', 'neni', 'jiný doklad, ověřeno') as r_cizi \gset
select pg_temp.rozhodni(:'firma_b', :'e3', 'neni', 'jiný doklad, ověřeno') as r_cizi_b \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.rozhodni(:'firma', :'e3', 'mozna') as r_mozna \gset
select pg_temp.rozhodni(:'firma', :'e3', 'neni') as r_bez \gset
select pg_temp.rozhodni(:'firma', :'e3', 'neni', ' abc ') as r_kratky \gset
select pg_temp.rozhodni(:'firma', :'e2', 'je') as r_neoznacena \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('jen Faktury čtení: rozhodnout nesmí (42501) — naměřeno: ' || :'r_cte',
  :'r_cte' like 'chyba 42501:%O duplicitách rozhoduje%');
select pg_temp.check('majitel cizí firmy: pod cizí firmou nesmí (42501), pod svou firmou fakturu nenajde (23514) — naměřeno: '
    || :'r_cizi' || ' / ' || :'r_cizi_b',
  :'r_cizi' like 'chyba 42501:%' and :'r_cizi_b' like 'chyba 23514:%nepatří této firmě%');
select pg_temp.check('neplatné rozhodnutí („mozna") 23514 — naměřeno: ' || :'r_mozna',
  :'r_mozna' like 'chyba 23514:%Neplatné rozhodnutí%');
select pg_temp.check('„není" bez důvodu i s důvodem kratším než 5 znaků 23514 — naměřeno: ' || :'r_bez' || ' / ' || :'r_kratky',
  :'r_bez' like 'chyba 23514:%proč faktura duplicitou není%' and :'r_kratky' like 'chyba 23514:%proč faktura duplicitou není%');
select pg_temp.check('faktura, která duplicitou není a nikdo o ní nerozhodl: 23514 — naměřeno: ' || :'r_neoznacena',
  :'r_neoznacena' like 'chyba 23514:%není označená%');
select pg_temp.check('… po odmítnutých pokusech je e3 pořád možná duplicita a e2 nic',
  pg_temp.dup(:'e3') = 'mozna|true|' || :'e1' || '|soubor' and pg_temp.dup(:'e2') = '-|false|-|-');

-- 3b. „Není" u nové duplicity (jen příznak): stav se nemění.
set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.rozhodni(:'firma', :'e3', 'neni', '  Jiné vyúčtování, stejný soubor omylem  ') as r_e3 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('„není" s důvodem (správce Faktur): příznak pryč, stav beze změny, důvod a autor uložené — naměřeno: '
    || :'r_e3' || ' / ' || pg_temp.dup(:'e3'),
  :'r_e3' = 'ok:Ke kontrole úhrady'
  and pg_temp.dup(:'e3') = 'neni|false|' || :'e1' || '|soubor'
  and (select duplicita_vysvetleni = 'Jiné vyúčtování, stejný soubor omylem' and duplicita_rozhodl = :'spr'::uuid
              and duplicita_rozhodnuto_kdy is not null
         from public.faktury where id = :'e3'));
select pg_temp.check('rozhodnutí je v auditu (kdo, co, důvod)',
  exists (select 1 from public.audit_log
           where tenant_id = :'firma' and action = 'faktury.duplicita_rozhodnuti' and entity_type = 'faktura'
             and entity_id = :'e3' and actor_id = :'spr'
             and after ->> 'rozhodnuti' = 'neni' and after ->> 'vysvetleni' = 'Jiné vyúčtování, stejný soubor omylem'
             and before ->> 'rozhodnuti' = 'mozna'));

-- 3c. „Není" u řádků s předponou — vnitřní stav.
select app.naklady_oddil(archivovano, duplicita, stav, ke_kontrole, duzp) is null as p1_mimo_pred
  from public.faktury where id = :'p1' \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.sparuj(:'firma', :'t_p1', :'p1', 30000) as s_p1_pred \gset
select pg_temp.rozhodni(:'firma', :'p1', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p1 \gset
select pg_temp.rozhodni(:'firma', :'p3', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p3 \gset
select pg_temp.rozhodni(:'firma', :'p5', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p5 \gset
select pg_temp.rozhodni(:'firma', :'p6', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p6 \gset
select pg_temp.rozhodni(:'firma', :'p_np', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p_np \gset
select pg_temp.rozhodni(:'firma', :'p7', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p7 \gset
select pg_temp.rozhodni(:'firma', :'p8', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p8 \gset
select pg_temp.rozhodni(:'firma', :'p13', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p13 \gset
select pg_temp.rozhodni(:'firma', :'p14', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p14 \gset
select pg_temp.rozhodni(:'firma', :'p15', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p15 \gset
select pg_temp.rozhodni(:'firma', :'p17', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p17 \gset
select set_config('test.user_id', :'spr', false);
select pg_temp.rozhodni(:'firma', :'p2', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p2 \gset
select pg_temp.rozhodni(:'firma', :'p4', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p4 \gset
select pg_temp.rozhodni(:'firma', :'p16', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p16 \gset
select set_config('test.user_id', :'sch', false);
select pg_temp.rozhodni(:'firma', :'p10', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p10 \gset
select set_config('test.user_id', :'schl', false);
select pg_temp.rozhodni(:'firma', :'p11', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p11 \gset
select pg_temp.rozhodni(:'firma', :'p12', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_p12 \gset
select pg_temp.rozhodni(:'firma', :'p_on', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_on \gset
select pg_temp.rozhodni(:'firma', :'p_oe', 'neni', 'Jiná zakázka, ověřeno u dodavatele') as r_oe \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('před rozhodnutím: řádek s předponou je mimo náklady a spárovat nejde — naměřeno: ' || :'s_p1_pred',
  :'p1_mimo_pred'::boolean and :'s_p1_pred' like 'chyba 23514:%Spárovat jde jen%');
select pg_temp.check('majitelka, předpona nad „Ke kontrole úhrady": vrátí se „Ke kontrole úhrady", příznak i předpona pryč — naměřeno: '
    || :'r_p1' || ' / ' || pg_temp.dup(:'p1'),
  :'r_p1' = 'ok:Ke kontrole úhrady' and pg_temp.stav(:'p1') = 'Ke kontrole úhrady'
  and pg_temp.dup(:'p1') = 'neni|false|-|-');
select pg_temp.check('správce bez práva schvalovat (faktury.manage bez finance.approve), totéž: „Ke schválení" (app.smi_schvalit, krok 4) — naměřeno: ' || :'r_p2',
  :'r_p2' = 'ok:Ke schválení' and pg_temp.stav(:'p2') = 'Ke schválení');
select pg_temp.check('schvalovatel bez limitu, který není majitel (finance.approve): vrátí se „Ke kontrole úhrady", příznak i předpona pryč (app.smi_schvalit, krok 4) — naměřeno: '
    || :'r_p10' || ' / ' || pg_temp.dup(:'p10'),
  :'r_p10' = 'ok:Ke kontrole úhrady' and pg_temp.stav(:'p10') = 'Ke kontrole úhrady'
  and pg_temp.dup(:'p10') = 'neni|false|-|-');
select pg_temp.check('schvalovatel s limitem 100 Kč, faktura za 300 Kč: „Ke schválení" (limit se měří na částce faktury) — naměřeno: ' || :'r_p11',
  :'r_p11' = 'ok:Ke schválení' and pg_temp.stav(:'p11') = 'Ke schválení'
  and pg_temp.dup(:'p11') = 'neni|false|-|-');
select pg_temp.check('předpona bez diakritiky („Duplicitni…", stará databáze Faktur): „není" vrátí vnitřní stav — majitelka „Ke kontrole úhrady" i „Upomínka…", správce bez práva schvalovat „Ke schválení" — naměřeno: '
    || :'r_p15' || ' / ' || :'r_p17' || ' / ' || :'r_p16',
  :'r_p15' = 'ok:Ke kontrole úhrady' and pg_temp.stav(:'p15') = 'Ke kontrole úhrady' and pg_temp.dup(:'p15') = 'neni|false|-|-'
  and :'r_p17' = 'ok:Upomínka - zkontrolovat' and pg_temp.stav(:'p17') = 'Upomínka - zkontrolovat'
  and :'r_p16' = 'ok:Ke schválení' and pg_temp.stav(:'p16') = 'Ke schválení');
select pg_temp.check('nestandardní vnitřní stav („Schváleno", „neuhrazeno" malými) po „není" i u majitelky: „Ke schválení", ne ten text (otázka 283) — naměřeno: '
    || :'r_p13' || ' / ' || :'r_p14',
  :'r_p13' = 'ok:Ke schválení' and :'r_p14' = 'ok:Ke schválení'
  and pg_temp.stav(:'p13') = 'Ke schválení' and pg_temp.stav(:'p14') = 'Ke schválení'
  and pg_temp.dup(:'p13') = 'neni|false|-|-' and pg_temp.dup(:'p14') = 'neni|false|-|-');
select pg_temp.check('schvalovatel s limitem 100 Kč, faktura za 50 Kč: „Ke kontrole úhrady" (částka se do limitu opravdu předává) — naměřeno: ' || :'r_p12',
  :'r_p12' = 'ok:Ke kontrole úhrady' and pg_temp.stav(:'p12') = 'Ke kontrole úhrady'
  and pg_temp.dup(:'p12') = 'neni|false|-|-');
-- Kontrola kroku 7 (26. 12.): pod limitem je jen číslo. Nepřečtená částka
-- (0) a cizí měna jsou pro limit v Kč neznámé (app.smi_schvalit).
select pg_temp.check('schvalovatel s limitem 100 Kč, nepřečtená částka 0: „Ke schválení" (neznámou částku schválí jen schvalovatel bez limitu) — naměřeno: '
    || :'r_on' || ' / ' || pg_temp.stav(:'p_on') || ' / ' || pg_temp.dup(:'p_on'),
  :'r_on' = 'ok:Ke schválení' and pg_temp.stav(:'p_on') = 'Ke schválení'
  and pg_temp.dup(:'p_on') = 'neni|false|-|-');
select pg_temp.check('schvalovatel s limitem 100 Kč, faktura za 50 EUR: „Ke schválení" (limit platí jen v Kč, cizí měnu schválí jen schvalovatel bez limitu) — naměřeno: '
    || :'r_oe' || ' / ' || pg_temp.stav(:'p_oe') || ' / ' || pg_temp.dup(:'p_oe'),
  :'r_oe' = 'ok:Ke schválení' and pg_temp.stav(:'p_oe') = 'Ke schválení'
  and pg_temp.dup(:'p_oe') = 'neni|false|-|-');
select pg_temp.check('„Uhrazeno" pod předponou bez platby: „Ke kontrole úhrady" (otázka 220) — naměřeno: ' || :'r_p3',
  :'r_p3' = 'ok:Ke kontrole úhrady' and pg_temp.stav(:'p3') = 'Ke kontrole úhrady'
  and (select stav_pred_uhradou is null from public.faktury where id = :'p3'));
select pg_temp.check('s potvrzeným párováním (i správce bez schválení): stav podle plateb — naměřeno: ' || :'r_p4',
  :'r_p4' = 'ok:Částečně uhrazeno' and pg_temp.stav(:'p4') = 'Částečně uhrazeno'
  and (select stav_pred_uhradou from public.faktury where id = :'p4') = 'Ke kontrole úhrady');
select pg_temp.check('předpona nad ruční kontrolou, „Ke schválení", „Neuhrazeno" (majitelka): vnitřní stav — naměřeno: '
    || :'r_p5' || ' / ' || :'r_p7' || ' / ' || :'r_p8',
  :'r_p5' = 'ok:Nutná ruční kontrola (chybí VS)' and :'r_p7' = 'ok:Ke schválení' and :'r_p8' = 'ok:Neuhrazeno');
select pg_temp.check('nečitelná předpona („Duplicitní"): „Ke schválení" — naměřeno: ' || :'r_p6',
  :'r_p6' = 'ok:Ke schválení' and pg_temp.stav(:'p6') = 'Ke schválení');
-- ROZHODNOUT (otázka 325): u nečitelné předpony se potvrzená platba za
-- schválení nebere (jinak než u otázky 221 a u neznámého vnitřního textu).
select pg_temp.check('nečitelná předpona („Duplicitní") i se spárovanou platbou: „Ke schválení", platba stav nepřepne (otázka 325) — naměřeno: ' || :'r_p_np' || ' / ' || pg_temp.stav(:'p_np'),
  :'r_p_np' = 'ok:Ke schválení' and pg_temp.stav(:'p_np') = 'Ke schválení'
  and (select count(*) from public.platby_faktury where faktura = :'p_np' and stav = 'potvrzeno') = 1);
select pg_temp.check('po „není" je P1 zpátky v nákladech (app.naklady_oddil) a v jedné definici není duplicita',
  (select app.naklady_oddil(archivovano, duplicita, stav, ke_kontrole, duzp) is not null
          and app.faktura_duplicita(duplicita_rozhodnuti, duplicita, stav) is null
     from public.faktury where id = :'p1'));
select pg_temp.check('P7 („Ke schválení") je zpátky ve frontě ke schválení: stav, bez příznaku a předpony',
  (select stav = 'Ke schválení' and not duplicita and not archivovano from public.faktury where id = :'p7'));
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.sparuj(:'firma', :'t_p1', :'p1', 30000) as s_p1 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po „není" jde P1 spárovat — naměřeno: ' || :'s_p1',
  :'s_p1' = 'Uhrazeno' and pg_temp.stav(:'p1') = 'Uhrazeno');

-- 3d. „Je".
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.rozhodni(:'firma', :'j1b', 'je', 'Tentýž doklad poslaný dvakrát') as r_j1 \gset
select pg_temp.sparuj(:'firma', :'t_j1', :'j1b', 25000) as s_j1 \gset
select pg_temp.rozhodni(:'firma', :'p9', 'je') as r_p9 \gset
select pg_temp.rozhodni(:'firma', :'p1', 'je') as r_p1_je \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('„je": příznak zůstane, stav beze změny, rozhodnutí uložené — naměřeno: ' || :'r_j1' || ' / ' || pg_temp.dup(:'j1b'),
  :'r_j1' = 'ok:Ke kontrole úhrady' and pg_temp.stav(:'j1b') = 'Ke kontrole úhrady'
  and pg_temp.dup(:'j1b') = 'je|true|' || :'j1a' || '|udaje');
select pg_temp.check('„je": faktura je mimo náklady i mimo jednu definici otevřených, jde z ní „je"',
  (select app.naklady_oddil(archivovano, duplicita, stav, ke_kontrole, duzp) is null
          and app.faktura_duplicita(duplicita_rozhodnuti, duplicita, stav) = 'je'
     from public.faktury where id = :'j1b'));
select pg_temp.check('„je": neschválený automatický návrh párování je pryč, spárovat nejde — naměřeno: ' || :'s_j1',
  (select count(*) from public.platby_faktury where faktura = :'j1b' and stav <> 'zamitnuto') = 0
  and :'s_j1' like 'chyba 23514:%Spárovat jde jen%');
select pg_temp.check('„je": odmítnutý návrh (paměť člověka) zůstal — naměřeno: '
    || (select count(*) from public.platby_faktury where faktura = :'j1b' and stav = 'zamitnuto' and transakce_id = :'t_j1z'),
  (select count(*) from public.platby_faktury where faktura = :'j1b' and stav = 'zamitnuto' and transakce_id = :'t_j1z') = 1);
select pg_temp.check('„je" u řádku s předponou: předpona zůstane — naměřeno: ' || :'r_p9',
  :'r_p9' = 'ok:Duplicitní - zkontrolovat (Ke kontrole úhrady)'
  and pg_temp.dup(:'p9') = 'je|true|-|-');
select pg_temp.check('„je" u faktury s potvrzenou platbou neprojde (23514), nic se nezmění — naměřeno: ' || :'r_p1_je',
  :'r_p1_je' like 'chyba 23514:%spárovanou platbu%'
  and pg_temp.dup(:'p1') = 'neni|false|-|-' and pg_temp.stav(:'p1') = 'Uhrazeno');

-- Ruční úhrada bez párování (kontrola kroku 7, 26. 12.): možnou duplicitu
-- RPC uhradit nepustí, cesta vede přes „není". Pak „je" neprojde stejně
-- jako s potvrzeným párováním (p1 výš) — peníze by visely na dokladu mimo
-- součty a druhá linie v databázi není.
create or replace function pg_temp.uhrad(p_tenant uuid, p_faktura uuid, p_castka integer)
returns text language plpgsql as $$
begin
  return coalesce(public.rucne_uhradit_fakturu(p_tenant, p_faktura, p_castka, 'Zaplaceno hotově na pokladně', null), '(null)');
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;
select pg_temp.dup(:'or2') as d_or2 \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.rozhodni(:'firma', :'or2', 'neni', 'Jiná dodávka, ověřeno u dodavatele') as r_or2n \gset
select pg_temp.uhrad(:'firma', :'or2', 7700) as u_or2 \gset
select pg_temp.rozhodni(:'firma', :'or2', 'je', 'Přece jen kopie') as r_or2j \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('„je" u faktury s ruční úhradou (bez párování) neprojde (23514), „není" i stav „Uhrazeno" zůstanou — naměřeno: '
    || :'d_or2' || ' / ' || :'r_or2n' || ' / ' || :'u_or2' || ' / ' || :'r_or2j' || ' / ' || pg_temp.dup(:'or2') || ' / ' || pg_temp.stav(:'or2'),
  :'d_or2' = 'mozna|true|' || :'or1' || '|udaje'
  and :'r_or2n' = 'ok:Ke kontrole úhrady' and :'u_or2' = 'Uhrazeno'
  and :'r_or2j' like 'chyba 23514:%ruční úhradu%'
  and pg_temp.dup(:'or2') = 'neni|false|' || :'or1' || '|udaje' and pg_temp.stav(:'or2') = 'Uhrazeno'
  and not exists (select 1 from public.platby_faktury where faktura = :'or2' and stav = 'potvrzeno')
  and exists (select 1 from public.faktury_rucni_uhrady where faktura = :'or2' and zruseno_kdy is null));

-- 3e. Rozhodnutí jde změnit (každé do auditu).
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.rozhodni(:'firma', :'j1b', 'neni', 'Omyl, jiná dodávka') as r_zpet \gset
select pg_temp.dup(:'j1b') as d_zpet \gset
select pg_temp.rozhodni(:'firma', :'j1b', 'je', 'Přece jen tentýž doklad') as r_znovu \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('rozhodnutí jde změnit: je → není → je, tři záznamy v auditu — naměřeno: ' || :'r_zpet' || ' / ' || :'d_zpet'
    || ' / ' || :'r_znovu' || ' / ' || pg_temp.dup(:'j1b'),
  :'r_zpet' = 'ok:Ke kontrole úhrady' and :'d_zpet' = 'neni|false|' || :'j1a' || '|udaje'
  and :'r_znovu' = 'ok:Ke kontrole úhrady' and pg_temp.dup(:'j1b') = 'je|true|' || :'j1a' || '|udaje'
  and (select count(*) from public.audit_log
        where tenant_id = :'firma' and action = 'faktury.duplicita_rozhodnuti' and entity_id = :'j1b') = 3);
select pg_temp.check('… po „je", „není" a znovu „je" odmítnutý návrh pořád je — podle něj automatika dvojici znovu nenavrhne',
  (select count(*) from public.platby_faktury where faktura = :'j1b' and stav = 'zamitnuto' and transakce_id = :'t_j1z') = 1);


\echo ''
\echo '== 4. Nic se nemaže ======================================================'

set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'u2'), '42501', 'nejde smazat') as m_mozna \gset
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'l1'), '42501', 'nejde smazat') as m_predpona \gset
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'j1b'), '42501', 'nejde smazat') as m_je \gset
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'u1'), '42501', 'evidované duplicity') as m_original \gset
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'p1'), '23503', '') as m_sparovana \gset
select pg_temp.zmeneno(format('delete from public.faktury where id = %L', :'e4')) as m_bezna \gset
select set_config('test.user_id', :'spr', false);
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'u2'), '42501', 'nejde smazat') as m_spr \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přihlášený (jako REST DELETE) nesmaže možnou duplicitu, starou předponu ani „je" — 42501',
  :'m_mozna'::boolean and :'m_predpona'::boolean and :'m_je'::boolean and :'m_spr'::boolean);
select pg_temp.check('… ani originál evidovaných duplicit (42501), ani spárovanou fakturu (cizí klíč 23503)',
  :'m_original'::boolean and :'m_sparovana'::boolean);
select pg_temp.check('běžnou fakturu bez duplicit a plateb smazat jde dál (otázka 224) — smazáno: ' || :'m_bezna',
  :'m_bezna' = '1');
select pg_temp.check('nic jiného nezmizelo: počet faktur firmy A = před rozhodnutími + 12 nových − 1 smazaná — naměřeno: '
    || (select count(*) from public.faktury where tenant_id = :'firma') || ' / ' || :'pocet_a_pred',
  (select count(*) from public.faktury where tenant_id = :'firma') = :'pocet_a_pred'::integer + 12 - 1
  and exists (select 1 from public.faktury where id = :'u2') and exists (select 1 from public.faktury where id = :'j1b'));

set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Ke kontrole úhrady' where id = %L$s$, :'l1'),
  '42501', 'předponu') as u_odebrat \gset
select pg_temp.spadne_hlaskou(format($s$update public.faktury set duplicita_rozhodnuti = 'neni' where id = %L$s$, :'u2'),
  '42501', '') as u_sloupec \gset
select pg_temp.zmeneno(format($s$update public.faktury set poznamka_kontroly = 'ověřit u dodavatele' where id = %L$s$, :'l1')) as u_jine \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přihlášený: předponu „Duplicitní…" neodstraní (42501, rozhodnutí bez důvodu)', :'u_odebrat'::boolean);
select pg_temp.check('přihlášený: sloupec rozhodnutí nezapíše (42501 — grant ověří CI, spoušť i PGlite)', :'u_sloupec'::boolean);
select pg_temp.check('zkouška 11: řádek s předponou jde přihlášenému upravit, když se stav nemění — změněno: ' || :'u_jine',
  :'u_jine' = '1' and pg_temp.stav(:'l1') = 'Duplicitní - zkontrolovat (Ke kontrole úhrady)');

-- Předponu přihlášený nezapíše kolem ŽÁDNÉHO stavu (druhé kolo kontroly):
--   * u faktury, která duplicitou není, by z ní udělal „možnou" a přes „Je
--     duplicita" ji vyřadil ze součtů;
--   * u „Ke schválení" by stav uvnitř závorky vypadal jako dřív schválený
--     a „Není duplicita" od majitelky by fakturu pustilo k úhradě;
--   * kolem „Uhrazeno" by byla zaplacená bez platby.
set role service_role;
select pg_temp.faktura(:'firma', 'K117 Ke schválení', null, 'KS-1', 800, p_stav => 'Ke schválení') as ks1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Duplicitní - zkontrolovat (Ke kontrole úhrady)' where id = %L$s$, :'u3'),
  '42501', 'ručně zapsat nejde') as z_cista \gset
select pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Duplicitní - zkontrolovat (Neuhrazeno)' where id = %L$s$, :'ks1'),
  '42501', 'ručně zapsat nejde') as z_schval \gset
select pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Duplicitní - zkontrolovat (Uhrazeno)' where id = %L$s$, :'u4'),
  '42501', 'ručně zapsat nejde') as z_uhr \gset
select pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Duplicitní - zkontrolovat (Neuhrazeno)' where id = %L$s$, :'l1'),
  '42501', 'ručně zapsat nejde') as z_l1 \gset
select pg_temp.spadne_hlaskou(format($s$insert into public.faktury (tenant_id, dodavatel, cislo_faktury, castka_haleru, stav)
                                       values (%L, 'K117 Obchvat', 'OB-1', 700, 'Duplicitní - zkontrolovat (Neuhrazeno)')$s$, :'firma'),
  '42501', 'ručně zapsat nejde') as z_ins \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přihlášený: předponu „Duplicitní…" k faktuře bez předpony nezapíše (42501) — neoznačená, „Ke schválení" ani zaplaceno',
  :'z_cista'::boolean and :'z_schval'::boolean and :'z_uhr'::boolean
  and pg_temp.stav(:'u3') = 'Ke kontrole úhrady' and pg_temp.stav(:'ks1') = 'Ke schválení'
  and pg_temp.stav(:'u4') = 'Ke kontrole úhrady');
select pg_temp.check('přihlášený: předponu nevymění za jinou ani s ní fakturu nezaloží (42501)',
  :'z_l1'::boolean and :'z_ins'::boolean
  and pg_temp.stav(:'l1') = 'Duplicitní - zkontrolovat (Ke kontrole úhrady)'
  and not exists (select 1 from public.faktury where tenant_id = :'firma' and cislo_faktury = 'OB-1'));

-- Předpona bez diakritiky („Duplicitni…", stará databáze Faktur): přihlášený
-- ji nezapíše ani neodstraní, CHECK ji u „neni" nepustí (16. 12.).
set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Duplicitni - zkontrolovat (Neuhrazeno)' where id = %L$s$, :'ks1'),
  '42501', 'ručně zapsat nejde') as z_bd_zapis \gset
select pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Ke schválení' where id = %L$s$, :'p18'),
  '42501', 'předponu') as z_bd_odebrat \gset
select pg_temp.zmeneno(format($s$update public.faktury set poznamka_kontroly = 'ověřit u dodavatele' where id = %L$s$, :'p18')) as z_bd_jine \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přihlášený: předponu bez diakritiky („Duplicitni…") nezapíše ani neodstraní (42501), stav zůstane',
  :'z_bd_zapis'::boolean and :'z_bd_odebrat'::boolean
  and pg_temp.stav(:'ks1') = 'Ke schválení' and pg_temp.stav(:'p18') = 'Duplicitni - zkontrolovat (Ke schválení)');
select pg_temp.check('zkouška 11: řádek s předponou bez diakritiky jde přihlášenému upravit, když se stav nemění (archiv, poznámka) — změněno: ' || :'z_bd_jine',
  :'z_bd_jine' = '1' and pg_temp.stav(:'p18') = 'Duplicitni - zkontrolovat (Ke schválení)');
select pg_temp.check('CHECK: „neni" s předponou bez diakritiky („Duplicitni…") — 23514',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Duplicitni - zkontrolovat (Ke kontrole úhrady)' where id = %L$s$, :'e3'),
    '23514', 'faktury_duplicita_souhlasi'));

-- CHECK drží rozhodnutí v souladu s příznakem a stavem (i pro vlastníka).
select pg_temp.check('CHECK: „neni" s příznakem, „je" bez příznaku, „neni" bez důvodu, „neni" s předponou — 23514',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set duplicita_rozhodnuti = 'neni', duplicita_vysvetleni = 'dost dlouhý' where id = %L$s$, :'u2'),
    '23514', 'faktury_duplicita_souhlasi')
  and pg_temp.spadne_hlaskou(format($s$update public.faktury set duplicita_rozhodnuti = 'je' where id = %L$s$, :'e2'),
    '23514', 'faktury_duplicita_souhlasi')
  and pg_temp.spadne_hlaskou(format($s$update public.faktury set duplicita = false, duplicita_rozhodnuti = 'neni' where id = %L$s$, :'u2'),
    '23514', 'faktury_duplicita_souhlasi')
  -- e3 má „není": předpona by mu odporovala i od služby.
  and pg_temp.spadne_hlaskou(format($s$update public.faktury set stav = 'Duplicitní - zkontrolovat (Ke kontrole úhrady)' where id = %L$s$, :'e3'),
    '23514', 'faktury_duplicita_souhlasi'));
select pg_temp.check('CHECK a cizí klíč: neplatná hodnota, odkaz sám na sebe, originál z cizí firmy',
  pg_temp.spadne_hlaskou(format($s$update public.faktury set duplicita_rozhodnuti = 'asi' where id = %L$s$, :'u2'),
    '23514', 'faktury_duplicita_rozhodnuti_hodnota')
  and pg_temp.spadne_hlaskou(format($s$update public.faktury set duplicita_original = id where id = %L$s$, :'u2'),
    '23514', 'faktury_duplicita_original_neni_sama')
  and pg_temp.spadne_hlaskou(format($s$update public.faktury set duplicita_original = %L where id = %L$s$, :'b1', :'u2'),
    '23503', 'faktury_duplicita_original_fk'));
-- Důvod „není" se v CHECK počítá bez mezer (RPC si ho ořízne samo, CHECK
-- je druhá linie pro službu a vlastníka) — kontrola kroku 7, 26. 12. Dvě
-- čerstvé faktury bez předpony a příznaku; druhá ukazuje, že zápis „neni"
-- jako takový projde.
set role service_role;
select pg_temp.faktura(:'firma', 'K117 Over Mezery', null, 'MZ-1', 2500) as og1 \gset
select pg_temp.faktura(:'firma', 'K117 Over Mezery', null, 'MZ-2', 2600) as og2 \gset
reset role;
select pg_temp.spadne_hlaskou(format($s$update public.faktury set duplicita = false, duplicita_rozhodnuti = 'neni', duplicita_vysvetleni = '       ' where id = %L$s$, :'og1'),
  '23514', 'faktury_duplicita_souhlasi') as g2_mezery \gset
select pg_temp.zmeneno(format($s$update public.faktury set duplicita = false, duplicita_rozhodnuti = 'neni', duplicita_vysvetleni = 'Jiná dodávka' where id = %L$s$, :'og2')) as g2_duvod \gset
select pg_temp.check('CHECK: „neni" s důvodem jen z mezer neprojde ani vlastníkovi (23514), stejný zápis s důvodem „Jiná dodávka" projde — naměřeno: '
    || :'g2_mezery' || ' / ' || :'g2_duvod' || ' / ' || pg_temp.dup(:'og1'),
  :'g2_mezery'::boolean and :'g2_duvod' = '1' and pg_temp.dup(:'og1') = '-|false|-|-');


\echo ''
\echo '== 4a. Jeden doklad faktury musí zůstat ================================='

-- Soubory s vlastními otisky: dvojice spojuje JEN odkaz (dodavatel, číslo
-- i částka se liší), staré řádky naopak JEN text (odkaz nemají).
select repeat('a7', 32) as g1, repeat('b8', 32) as g2, repeat('c9', 32) as g3, repeat('d0', 32) as g4, repeat('e1', 32) as g5 \gset
set role service_role;
-- (1) a (2): originál má starou předponu (je sám „možná"), kopie odkaz na něj.
select pg_temp.faktura(:'firma', 'K117 Zbývá Jedna', null, 'ZB-1', 5100, p_stav => 'Duplicitní - zkontrolovat (Ke kontrole úhrady)',
  p_cesta => :'firma' || '/' || :'g1' || '.pdf') as zo1 \gset
select pg_temp.faktura(:'firma', 'K117 Zbývá Jedna kopie', null, 'ZB-1K', 5200, p_cesta => :'firma' || '/' || :'g1' || '.pdf') as zk1 \gset
-- Třetí doklad se stejným souborem, o kterém člověk řekne „není" — jiný
-- závazek, za originál ani kopii nezaskočí.
select pg_temp.faktura(:'firma', 'K117 Zbývá Jedna jiná', null, 'ZB-1J', 5150, p_cesta => :'firma' || '/' || :'g1' || '.pdf') as zj1 \gset
select pg_temp.faktura(:'firma', 'K117 Zbývá Dva', null, 'ZB-2', 5300, p_stav => 'Duplicitní - zkontrolovat (Ke kontrole úhrady)',
  p_cesta => :'firma' || '/' || :'g2' || '.pdf') as zo2 \gset
select pg_temp.faktura(:'firma', 'K117 Zbývá Dva kopie', null, 'ZB-2K', 5400, p_cesta => :'firma' || '/' || :'g2' || '.pdf') as zk2 \gset
-- (3) Víc kroků: w2 je kopie souboru w1, člověk řekl „není"; w3 má údaje
-- jako w2, odkaz tedy vede na w2.
select pg_temp.faktura(:'firma', 'K117 Kroky', null, 'KR-1', 6100, p_cesta => :'firma' || '/' || :'g3' || '.pdf') as w1 \gset
select pg_temp.faktura(:'firma', 'K117 Kroky druhý', null, 'KR-2', 6200, p_cesta => :'firma' || '/' || :'g3' || '.pdf') as w2 \gset
-- (4) Staré řádky bez odkazu: dva s předponou a dobropis se stejným číslem.
select pg_temp.faktura(:'firma', 'K117 Staré', null, 'ST-1', 7100, null, 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as so1 \gset
select pg_temp.faktura(:'firma', 'K117 Staré', null, 'ST-1', 7100, null, 'Duplicitní - zkontrolovat (Neuhrazeno)') as so2 \gset
select pg_temp.faktura(:'firma', 'K117 Staré', null, 'ST-1', -7100, null) as so3 \gset
-- (5) Starý řádek s předponou a jeho originál sa1; ten má „není" k jinému
-- dokladu sa0 (stejný soubor) — sa0 je jiný závazek, za sa1 nezaskočí.
select pg_temp.faktura(:'firma', 'K117 Jiný závazek', null, 'SA-0', 7300, p_cesta => :'firma' || '/' || :'g5' || '.pdf') as sa0 \gset
select pg_temp.faktura(:'firma', 'K117 Starý originál', null, 'SA-1', 7200, null, p_cesta => :'firma' || '/' || :'g5' || '.pdf') as sa1 \gset
select pg_temp.faktura(:'firma', 'K117 Starý originál', null, 'SA-1', 7200, null, 'Duplicitní - zkontrolovat (Neuhrazeno)') as sa2 \gset
-- (6) Starý řádek se stejnými údaji jako kopie mo2; ta má odkaz na mo1.
select pg_temp.faktura(:'firma', 'K117 Most originál', null, 'MO-0', 8000, p_cesta => :'firma' || '/' || :'g4' || '.pdf') as mo1 \gset
select pg_temp.faktura(:'firma', 'K117 Most', null, 'MO-1', 8100, p_cesta => :'firma' || '/' || :'g4' || '.pdf') as mo2 \gset
select pg_temp.faktura(:'firma', 'K117 Most', null, 'MO-1', 8100, p_stav => 'Duplicitní - zkontrolovat (Neuhrazeno)') as mo3 \gset
reset role;
-- Staré řádky (před krokem 7) rozhodnutí ani odkaz nemají.
update public.faktury set duplicita_rozhodnuti = null, duplicita_original = null, duplicita_shoda = null
 where id in (:'so1', :'so2', :'sa2', :'mo3');
set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.rozhodni(:'firma', :'w2', 'neni', 'Jiná dodávka, přiložený cizí soubor') as r_w2n \gset
select pg_temp.rozhodni(:'firma', :'zj1', 'neni', 'Jiná dodávka, přiložený cizí soubor') as r_zj1 \gset
select pg_temp.rozhodni(:'firma', :'sa1', 'neni', 'Jiná dodávka, přiložený cizí soubor') as r_sa1 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.faktura(:'firma', 'K117 Kroky druhý', null, 'KR-2', 6200) as w3 \gset
reset role;
select pg_temp.check('příprava: kopie souboru s odkazem na originál, w3 s odkazem na w2 („není"), staré řádky bez odkazu — naměřeno: '
    || pg_temp.dup(:'zk1') || ' / ' || pg_temp.dup(:'zk2') || ' / ' || pg_temp.dup(:'w3') || ' / ' || pg_temp.dup(:'so2') || ' / ' || pg_temp.dup(:'so3'),
  pg_temp.dup(:'zk1') = 'mozna|true|' || :'zo1' || '|soubor' and pg_temp.dup(:'zk2') = 'mozna|true|' || :'zo2' || '|soubor'
  and :'r_w2n' = 'ok:Ke kontrole úhrady' and pg_temp.dup(:'w2') = 'neni|false|' || :'w1' || '|soubor'
  and pg_temp.dup(:'w3') = 'mozna|true|' || :'w2' || '|udaje'
  and pg_temp.dup(:'so1') = '-|false|-|-' and pg_temp.dup(:'so2') like '-|%|-|-' and pg_temp.dup(:'sa2') like '-|%|-|-'
  and pg_temp.dup(:'so3') = '-|false|-|-'
  and :'r_zj1' = 'ok:Ke kontrole úhrady' and pg_temp.dup(:'zj1') = 'neni|false|' || :'zo1' || '|soubor'
  and :'r_sa1' = 'ok:Ke kontrole úhrady' and pg_temp.dup(:'sa1') = 'neni|false|' || :'sa0' || '|soubor');

set role authenticated;
select set_config('test.user_id', :'spr', false);
-- (1) nejdřív kopie, pak originál
select pg_temp.rozhodni(:'firma', :'zk1', 'je', 'Tentýž soubor') as r_zk1 \gset
select pg_temp.rozhodni(:'firma', :'zo1', 'je', 'Taky duplicita') as r_zo1 \gset
-- (2) nejdřív originál, pak kopie
select pg_temp.rozhodni(:'firma', :'zo2', 'je', 'Tentýž soubor') as r_zo2 \gset
select pg_temp.rozhodni(:'firma', :'zk2', 'je', 'Taky duplicita') as r_zk2 \gset
-- (3) víc kroků: w3 → w2 → w1 (w1 zůstává)
select pg_temp.rozhodni(:'firma', :'w3', 'je', 'Kopie druhého dokladu') as r_w3 \gset
select pg_temp.rozhodni(:'firma', :'w2', 'je', 'Přece jen kopie prvního') as r_w2 \gset
select pg_temp.rozhodni(:'firma', :'w3', 'je', 'Doplněná poznámka') as r_w3b \gset
-- (6) starý řádek → stejné údaje mo2 → odkaz mo1 (mo1 zůstává)
select pg_temp.rozhodni(:'firma', :'mo2', 'je', 'Tentýž soubor') as r_mo2 \gset
select pg_temp.rozhodni(:'firma', :'mo3', 'je', 'Stará kopie') as r_mo3 \gset
-- (4) staré řádky bez odkazu
select pg_temp.rozhodni(:'firma', :'so1', 'je', 'Dvakrát poslaný doklad') as r_so1 \gset
select pg_temp.rozhodni(:'firma', :'so2', 'je', 'Taky duplicita') as r_so2 \gset
-- (5) starý řádek potvrzený, jeho originál je poslední
select pg_temp.rozhodni(:'firma', :'sa2', 'je', 'Dvakrát poslaný doklad') as r_sa2 \gset
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'sa1'), '42501', 'evidované duplicity') as z_sa1 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('kopie je potvrzená: originál „je" neprojde (23514), zůstane „možná" — naměřeno: ' || :'r_zk1' || ' / ' || :'r_zo1',
  :'r_zk1' = 'ok:Ke kontrole úhrady' and :'r_zo1' like 'chyba 23514:%jeden musí zůstat%'
  and (select app.faktura_duplicita(duplicita_rozhodnuti, duplicita, stav) = 'mozna' and duplicita_rozhodnuti is null
         from public.faktury where id = :'zo1'));
select pg_temp.check('originál je potvrzený: kopie „je" neprojde (23514), zůstane „možná" — naměřeno: ' || :'r_zo2' || ' / ' || :'r_zk2',
  :'r_zo2' = 'ok:Duplicitní - zkontrolovat (Ke kontrole úhrady)' and :'r_zk2' like 'chyba 23514:%jeden musí zůstat%'
  and pg_temp.dup(:'zk2') = 'mozna|true|' || :'zo2' || '|soubor');
select pg_temp.check('zbývá doklad přes víc kroků (w3 → w2 → w1): „je" projde u obou — naměřeno: ' || :'r_w3' || ' / ' || :'r_w2' || ' / ' || :'r_w3b',
  :'r_w3' = 'ok:Ke kontrole úhrady' and :'r_w2' = 'ok:Ke kontrole úhrady' and :'r_w3b' = 'ok:Ke kontrole úhrady'
  and pg_temp.dup(:'w1') = '-|false|-|-' and pg_temp.dup(:'w2') = 'je|true|' || :'w1' || '|soubor'
  and pg_temp.dup(:'w3') = 'je|true|' || :'w2' || '|udaje');
select pg_temp.check('starý řádek bez odkazu: zbývá originál jeho dvojníka, „je" projde — naměřeno: ' || :'r_mo2' || ' / ' || :'r_mo3',
  :'r_mo2' = 'ok:Ke kontrole úhrady' and :'r_mo3' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)'
  and pg_temp.dup(:'mo3') = 'je|true|' || :'mo1' || '|-' and pg_temp.dup(:'mo1') = '-|false|-|-');
select pg_temp.check('staré řádky bez odkazu (stejný dodavatel, číslo, částka): druhý „je" neprojde, dobropis se stejným číslem ho nezachrání — naměřeno: '
    || :'r_so1' || ' / ' || :'r_so2',
  :'r_so1' = 'ok:Duplicitní - zkontrolovat (Ke kontrole úhrady)' and :'r_so2' like 'chyba 23514:%jeden musí zůstat%');
select pg_temp.check('… a první má odkaz na druhý řádek, ne na dobropis — naměřeno: ' || pg_temp.dup(:'so1'),
  pg_temp.dup(:'so1') = 'je|true|' || :'so2' || '|udaje');
select pg_temp.check('starý řádek bez odkazu dostane při „je" odkaz na originál a ten přihlášený nesmaže (42501) — naměřeno: ' || pg_temp.dup(:'sa2'),
  :'r_sa2' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)' and :'z_sa1'::boolean
  and pg_temp.dup(:'sa2') = 'je|true|' || :'sa1' || '|udaje'
  and exists (select 1 from public.faktury where id = :'sa1'));
-- Třetí kolo kontroly: za potvrzenou duplicitu zaskočí jen doklad TÉHOŽ
-- závazku (datum, měna) a potvrzená duplicita vždycky ví, čeho je kopií.
set role service_role;
-- (7) Nájem pod číslem smlouvy: říjen s předponou, jeho kopie a listopad.
select pg_temp.faktura(:'firma', 'K117 Nájem', null, 'SML-5', 50000, date '2026-10-01', 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as na1 \gset
select pg_temp.faktura(:'firma', 'K117 Nájem', null, 'SML-5', 50000, date '2026-10-01') as na2 \gset
select pg_temp.faktura(:'firma', 'K117 Nájem', null, 'SML-5', 50000, date '2026-11-01') as na3 \gset
-- (8) Totéž číslo a částka v eurech.
select pg_temp.faktura(:'firma', 'K117 Měna', null, 'ME-1', 5000, p_stav => 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as mn1 \gset
select pg_temp.faktura(:'firma', 'K117 Měna', null, 'ME-1', 5000) as mn2 \gset
select pg_temp.faktura(:'firma', 'K117 Měna', null, 'ME-1', 5000, p_mena => 'EUR') as mn3 \gset
-- (9) Tři stejné doklady, u třetího člověk řekne „není": dvojice trojic pro
-- obě pořadí rozhodnutí.
select pg_temp.faktura(:'firma', 'K117 Třetí A', null, 'TR-1', 4100, p_stav => 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as ta1 \gset
select pg_temp.faktura(:'firma', 'K117 Třetí A', null, 'TR-1', 4100) as ta2 \gset
select pg_temp.faktura(:'firma', 'K117 Třetí A', null, 'TR-1', 4100) as ta3 \gset
select pg_temp.faktura(:'firma', 'K117 Třetí B', null, 'TR-2', 4200, p_stav => 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as tb1 \gset
select pg_temp.faktura(:'firma', 'K117 Třetí B', null, 'TR-2', 4200) as tb2 \gset
select pg_temp.faktura(:'firma', 'K117 Třetí B', null, 'TR-2', 4200) as tb3 \gset
-- (10) Dva staré řádky bez odkazu, u prvního člověk řekne „není".
select pg_temp.faktura(:'firma', 'K117 Třetí C', null, 'TR-3', 4300, p_stav => 'Duplicitní - zkontrolovat (Neuhrazeno)') as tc1 \gset
select pg_temp.faktura(:'firma', 'K117 Třetí C', null, 'TR-3', 4300, p_stav => 'Duplicitní - zkontrolovat (Neuhrazeno)') as tc2 \gset
-- (11) Datum se na jedné ze starých kopií nepřečetlo: dvojice; originál
-- s datem a dvě kopie bez data (jedna přišla dřív než originál); doklad bez
-- data mezi dvěma měsíci.
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-1', 3100, date '2026-10-01', 'Duplicitní - zkontrolovat (Neuhrazeno)') as bd1 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-1', 3100, null, 'Duplicitní - zkontrolovat (Neuhrazeno)') as bd2 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-2', 3200, null, 'Duplicitní - zkontrolovat (Neuhrazeno)') as be3 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-2', 3200, date '2026-10-01') as be1 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-2', 3200, null, 'Duplicitní - zkontrolovat (Neuhrazeno)') as be2 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-3', 3300, null, 'Duplicitní - zkontrolovat (Neuhrazeno)') as bf1 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-3', 3300, date '2026-10-01', 'Duplicitní - zkontrolovat (Neuhrazeno)') as bf2 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-3', 3300, date '2026-11-01') as bf3 \gset
-- (12) Stará spoušť částku neporovnávala: originál 100 Kč, starý řádek
-- 121 Kč (stejné číslo). Druhá dvojice má předponu u obou.
select pg_temp.faktura(:'firma', 'K117 Jiná částka', null, 'JC-1', 10000) as jc1 \gset
select pg_temp.faktura(:'firma', 'K117 Jiná částka', null, 'JC-1', 12100, p_stav => 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as jc2 \gset
select pg_temp.faktura(:'firma', 'K117 Jiná částka', null, 'JC-2', 10000, p_stav => 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as jd1 \gset
select pg_temp.faktura(:'firma', 'K117 Jiná částka', null, 'JC-2', 12100, p_stav => 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as jd2 \gset
-- (13) Říjen bez kopie a listopad; kopie října přijde až po rozhodnutí.
select pg_temp.faktura(:'firma', 'K117 Nájem', null, 'SML-6', 60000, date '2026-10-01', 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as nb1 \gset
select pg_temp.faktura(:'firma', 'K117 Nájem', null, 'SML-6', 60000, date '2026-11-01') as nb2 \gset
-- (14) Starý řádek, ke kterému žádný jiný doklad není; doklad se stejnými
-- údaji (a cizím souborem) přijde až po rozhodnutí.
select repeat('f2', 32) as g6 \gset
select pg_temp.faktura(:'firma', 'K117 Cizí soubor', null, 'PO-0', 2100, p_cesta => :'firma' || '/' || :'g6' || '.pdf') as po0 \gset
select pg_temp.faktura(:'firma', 'K117 Později', null, 'PO-1', 2200, p_stav => 'Duplicitní - zkontrolovat (Neuhrazeno)') as po1 \gset
-- (15) a (16): tentýž soubor, datum se pokaždé přečetlo jinak. V (16) je
-- první doklad sám starý řádek s předponou.
select repeat('a6', 32) as g7 \gset
select pg_temp.faktura(:'firma', 'K117 Soubor', null, 'SF-1', 2300, date '2026-11-01', p_cesta => :'firma' || '/' || :'g7' || '.pdf') as sf1 \gset
select pg_temp.faktura(:'firma', 'K117 Soubor', null, 'SF-1', 2300, date '2026-10-01', p_cesta => :'firma' || '/' || :'g7' || '.pdf') as sf2 \gset
select pg_temp.faktura(:'firma', 'K117 Soubor', null, 'SF-1', 2300, date '2026-10-01', p_cesta => :'firma' || '/' || :'g7' || '.pdf') as sf3 \gset
select pg_temp.faktura(:'firma', 'K117 Soubor', null, 'SF-1', 2300, null, p_cesta => :'firma' || '/' || :'g7' || '.pdf') as sf4 \gset
select repeat('b5', 32) as g8 \gset
select pg_temp.faktura(:'firma', 'K117 Soubor', null, 'SF-2', 2400, date '2026-11-01', 'Duplicitní - zkontrolovat (Neuhrazeno)', p_cesta => :'firma' || '/' || :'g8' || '.pdf') as sg1 \gset
select pg_temp.faktura(:'firma', 'K117 Soubor', null, 'SF-2', 2400, null, p_cesta => :'firma' || '/' || :'g8' || '.pdf') as sg2 \gset
select pg_temp.faktura(:'firma', 'K117 Soubor', null, 'SF-2', 2400, date '2026-10-01', p_cesta => :'firma' || '/' || :'g8' || '.pdf') as sg3 \gset
-- (17) Doklad bez data mezi říjnem (kde má člověk u druhého dokladu „není")
-- a listopadem.
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-4', 3400, date '2026-10-01', 'Duplicitní - zkontrolovat (Neuhrazeno)') as bg1 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-4', 3400, date '2026-10-01', 'Duplicitní - zkontrolovat (Neuhrazeno)') as bg2 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-4', 3400, null, 'Duplicitní - zkontrolovat (Neuhrazeno)') as bg3 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-4', 3400, date '2026-11-01') as bg4 \gset
-- (18) Potvrzený říjen bez dalšího dokladu; doklad bez data a listopad přijdou
-- až po rozhodnutí.
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-5', 3500, date '2026-10-01', 'Duplicitní - zkontrolovat (Neuhrazeno)') as bh1 \gset
-- (19) Originál, starý řádek s jinou částkou a později kopie obou.
select pg_temp.faktura(:'firma', 'K117 Jiná částka', null, 'JC-3', 10000) as je1 \gset
select pg_temp.faktura(:'firma', 'K117 Jiná částka', null, 'JC-3', 12100, p_stav => 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as je2 \gset
-- (20) Pořadí rozhodnutí: originál, starý řádek téhož dokladu s předponou
-- a se souborem; kopie toho souboru s jinak přečteným datem přijde později
-- a potvrdí se dřív než starý řádek.
select repeat('c7', 32) as g9 \gset
select pg_temp.faktura(:'firma', 'K117 Pořadí', null, 'PR-1', 3600, date '2026-10-01') as pr1 \gset
select pg_temp.faktura(:'firma', 'K117 Pořadí', null, 'PR-1', 3600, date '2026-10-01', 'Duplicitní - zkontrolovat (Neuhrazeno)',
  p_cesta => :'firma' || '/' || :'g9' || '.pdf') as pr2 \gset
reset role;
update public.faktury set duplicita_rozhodnuti = null, duplicita_original = null, duplicita_shoda = null
 where id in (:'tc1', :'tc2', :'bd1', :'bd2', :'be2', :'be3', :'bf1', :'bf2', :'bg1', :'bg2', :'bg3', :'pr2');

set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.rozhodni(:'firma', :'na2', 'je') as r_na2 \gset
select pg_temp.rozhodni(:'firma', :'na1', 'je', 'Taky duplicita') as r_na1 \gset
select pg_temp.rozhodni(:'firma', :'mn2', 'je') as r_mn2 \gset
select pg_temp.rozhodni(:'firma', :'mn1', 'je', 'Taky duplicita') as r_mn1 \gset
-- (9) pořadí A: není, kopie, originál — pořadí B: není, originál, kopie
select pg_temp.rozhodni(:'firma', :'ta3', 'neni', 'Jiná dodávka, stejné číslo od dodavatele') as r_ta3 \gset
select pg_temp.rozhodni(:'firma', :'ta2', 'je') as r_ta2 \gset
select pg_temp.rozhodni(:'firma', :'ta1', 'je') as r_ta1 \gset
select pg_temp.dup(:'ta1') as d_ta1 \gset
select pg_temp.rozhodni(:'firma', :'ta1', 'je', 'Kopie třetího dokladu') as r_ta1p \gset
select pg_temp.rozhodni(:'firma', :'tb3', 'neni', 'Jiná dodávka, stejné číslo od dodavatele') as r_tb3 \gset
select pg_temp.rozhodni(:'firma', :'tb1', 'je') as r_tb1 \gset
select pg_temp.rozhodni(:'firma', :'tb2', 'je') as r_tb2 \gset
select pg_temp.rozhodni(:'firma', :'tc1', 'neni', 'Jiná dodávka, stejné číslo od dodavatele') as r_tc1 \gset
select pg_temp.rozhodni(:'firma', :'tc2', 'je') as r_tc2 \gset
select pg_temp.rozhodni(:'firma', :'tc2', 'je', 'Kopie prvního dokladu') as r_tc2p \gset
select pg_temp.rozhodni(:'firma', :'bd1', 'je') as r_bd1 \gset
select pg_temp.rozhodni(:'firma', :'bd2', 'je', 'Taky duplicita') as r_bd2 \gset
select pg_temp.rozhodni(:'firma', :'be2', 'je') as r_be2 \gset
select pg_temp.rozhodni(:'firma', :'be3', 'je') as r_be3 \gset
select pg_temp.rozhodni(:'firma', :'bf2', 'je') as r_bf2 \gset
select pg_temp.rozhodni(:'firma', :'bf1', 'je', 'Taky duplicita') as r_bf1 \gset
select pg_temp.rozhodni(:'firma', :'jc2', 'je') as r_jc2 \gset
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'jc1'), '42501', 'evidované duplicity') as m_jc1 \gset
select pg_temp.rozhodni(:'firma', :'jd2', 'je') as r_jd2 \gset
select pg_temp.rozhodni(:'firma', :'jd1', 'je', 'Taky duplicita') as r_jd1 \gset
select pg_temp.rozhodni(:'firma', :'nb1', 'je') as r_nb1 \gset
select pg_temp.rozhodni(:'firma', :'po1', 'je') as r_po1 \gset
select pg_temp.rozhodni(:'firma', :'sf2', 'je') as r_sf2 \gset
select pg_temp.rozhodni(:'firma', :'sf3', 'je') as r_sf3 \gset
select pg_temp.rozhodni(:'firma', :'sf4', 'je') as r_sf4 \gset
select pg_temp.rozhodni(:'firma', :'sg1', 'je') as r_sg1 \gset
select pg_temp.rozhodni(:'firma', :'sg2', 'je') as r_sg2 \gset
select pg_temp.rozhodni(:'firma', :'sg3', 'je', 'Taky duplicita') as r_sg3 \gset
select pg_temp.rozhodni(:'firma', :'bg2', 'neni', 'Jiná dodávka, stejné číslo od dodavatele') as r_bg2 \gset
select pg_temp.rozhodni(:'firma', :'bg1', 'je') as r_bg1 \gset
select pg_temp.rozhodni(:'firma', :'bg3', 'je') as r_bg3 \gset
select pg_temp.rozhodni(:'firma', :'bh1', 'je') as r_bh1 \gset
select pg_temp.rozhodni(:'firma', :'je2', 'je') as r_je2 \gset
reset role;
set role service_role;
select pg_temp.faktura(:'firma', 'K117 Třetí C', null, 'TR-3', 4300) as tc3 \gset
select pg_temp.faktura(:'firma', 'K117 Nájem', null, 'SML-6', 60000, date '2026-10-01') as nb3 \gset
select pg_temp.dup(:'nb3') as d_nb3 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-5', 3500, null) as bh2 \gset
select pg_temp.faktura(:'firma', 'K117 Bez data', null, 'BD-5', 3500, date '2026-11-01') as bh3 \gset
select pg_temp.faktura(:'firma', 'K117 Jiná částka', null, 'JC-3', 12100) as je3 \gset
select pg_temp.faktura(:'firma', 'K117 Jiná částka', null, 'JC-3', 10000) as je4 \gset
select pg_temp.faktura(:'firma', 'K117 Později', null, 'PO-1', 2200, p_cesta => :'firma' || '/' || :'g6' || '.pdf') as po2 \gset
select pg_temp.faktura(:'firma', 'K117 Pořadí', null, 'PR-1', 3600, date '2026-11-01', p_cesta => :'firma' || '/' || :'g9' || '.pdf') as pr3 \gset
select pg_temp.dup(:'pr3') as d_pr3 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.rozhodni(:'firma', :'tc3', 'je') as r_tc3 \gset
select pg_temp.rozhodni(:'firma', :'nb3', 'je', 'Taky duplicita') as r_nb3 \gset
select pg_temp.rozhodni(:'firma', :'po2', 'neni', 'Přiložený cizí soubor') as r_po2 \gset
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'po2'), '42501', 'evidované duplicity') as m_po2 \gset
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'bh2'), '42501', 'evidované duplicity') as m_bh2 \gset
select pg_temp.rozhodni(:'firma', :'je3', 'neni', 'Jiná dodávka, ověřeno') as r_je3 \gset
select pg_temp.rozhodni(:'firma', :'je4', 'je') as r_je4 \gset
select pg_temp.rozhodni(:'firma', :'pr3', 'je') as r_pr3 \gset
select pg_temp.rozhodni(:'firma', :'pr2', 'je') as r_pr2 \gset
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'pr1'), '42501', 'evidované duplicity') as m_pr1 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('říjnová kopie je potvrzená: říjnový originál „je" neprojde, listopad se stejným číslem a částkou za něj nezaskočí — naměřeno: '
    || :'r_na2' || ' / ' || :'r_na1',
  :'r_na2' = 'ok:Ke kontrole úhrady' and :'r_na1' like 'chyba 23514:%jeden musí zůstat%' and pg_temp.dup(:'na3') = '-|false|-|-');
select pg_temp.check('kopie v korunách je potvrzená: originál „je" neprojde, doklad v eurech za něj nezaskočí — naměřeno: '
    || :'r_mn2' || ' / ' || :'r_mn1',
  :'r_mn2' = 'ok:Ke kontrole úhrady' and :'r_mn1' like 'chyba 23514:%jeden musí zůstat%' and pg_temp.dup(:'mn3') = '-|false|-|-');
select pg_temp.check('tři stejné doklady, třetí „není": poslední z ostatních projde jen s poznámkou (23514 bez ní), v obou pořadích — naměřeno: '
    || :'r_ta2' || ' / ' || :'r_ta1' || ' / ' || :'r_ta1p' || ' / ' || :'r_tb1' || ' / ' || :'r_tb2',
  :'r_ta3' = 'ok:Ke kontrole úhrady' and :'r_ta2' = 'ok:Ke kontrole úhrady'
  and :'r_ta1' like 'chyba 23514:%napište to do poznámky%' and :'d_ta1' like '-|%'
  and :'r_ta1p' = 'ok:Duplicitní - zkontrolovat (Ke kontrole úhrady)'
  and :'r_tb3' = 'ok:Ke kontrole úhrady' and :'r_tb1' = 'ok:Duplicitní - zkontrolovat (Ke kontrole úhrady)'
  and :'r_tb2' like 'chyba 23514:%napište to do poznámky%');
select pg_temp.check('… s poznámkou si pamatuje, čeho je kopií: třetí doklad; kde ještě zbývá jiný, tak ten — naměřeno: '
    || pg_temp.dup(:'ta1') || ' / ' || pg_temp.dup(:'tb1'),
  pg_temp.dup(:'ta1') = 'je|true|' || :'ta3' || '|udaje' and pg_temp.dup(:'tb1') = 'je|true|' || :'tb2' || '|udaje');
select pg_temp.check('staré řádky bez odkazu: první „není" — druhý „je" taky jen s poznámkou — naměřeno: ' || :'r_tc2' || ' / ' || :'r_tc2p',
  :'r_tc1' = 'ok:Ke schválení' and :'r_tc2' like 'chyba 23514:%napište to do poznámky%'
  and :'r_tc2p' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)');
select pg_temp.check('kopie, která přišla až po „není", má odkaz na ten doklad: „je" projde bez poznámky — naměřeno: '
    || :'r_tc3' || ' / ' || pg_temp.dup(:'tc3'),
  :'r_tc3' = 'ok:Ke kontrole úhrady' and pg_temp.dup(:'tc3') = 'je|true|' || :'tc1' || '|udaje');
select pg_temp.check('dva staré řádky téhož dokladu, jednomu chybí datum: druhý „je" neprojde — naměřeno: ' || :'r_bd1' || ' / ' || :'r_bd2',
  :'r_bd1' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)' and :'r_bd2' like 'chyba 23514:%jeden musí zůstat%');
select pg_temp.check('originál s datem a dvě staré kopie bez data: „je" projde u obou kopií — naměřeno: ' || :'r_be2' || ' / ' || :'r_be3',
  :'r_be2' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)' and :'r_be3' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)'
  and pg_temp.dup(:'be1') = '-|false|-|-' and pg_temp.dup(:'be2') = 'je|true|' || :'be1' || '|-'
  and pg_temp.dup(:'be3') = 'je|true|' || :'be1' || '|-');
select pg_temp.check('doklad bez data nespojí dva měsíce: říjen potvrzený, doklad bez data „je" neprojde (listopad nezaskočí) — naměřeno: '
    || :'r_bf2' || ' / ' || :'r_bf1',
  :'r_bf2' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)' and :'r_bf1' like 'chyba 23514:%jeden musí zůstat%');
select pg_temp.check('… a zbývá-li říjnu jen doklad s „není", doklad bez data „je" projde jen s poznámkou (23514), listopad na tom nic nemění — naměřeno: '
    || :'r_bg2' || ' / ' || :'r_bg1' || ' / ' || :'r_bg3',
  :'r_bg2' = 'ok:Ke schválení' and :'r_bg1' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)'
  and :'r_bg3' like 'chyba 23514:%napište to do poznámky%');
select pg_temp.check('poslední říjnový doklad bez data vedle potvrzené duplicity přihlášený nesmaže (42501), ani když je tu listopad — naměřeno: '
    || pg_temp.dup(:'bh1') || ' / ' || pg_temp.dup(:'bh2') || ' / ' || pg_temp.dup(:'bh3'),
  :'r_bh1' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)' and pg_temp.dup(:'bh1') = 'je|true|-|-'
  and pg_temp.dup(:'bh2') = '-|false|-|-' and pg_temp.dup(:'bh3') = '-|false|-|-'
  and :'m_bh2'::boolean and exists (select 1 from public.faktury where id = :'bh2'));
select pg_temp.check('kopie originálu nečeká na poznámku kvůli řádku s jinou částkou, který se o ni neopírá — naměřeno: '
    || :'r_je2' || ' / ' || :'r_je3' || ' / ' || :'r_je4' || ' / ' || pg_temp.dup(:'je3'),
  :'r_je2' = 'ok:Duplicitní - zkontrolovat (Ke kontrole úhrady)' and :'r_je3' = 'ok:Ke kontrole úhrady'
  and pg_temp.dup(:'je3') = 'neni|false|' || :'je2' || '|udaje' and :'r_je4' = 'ok:Ke kontrole úhrady');
select pg_temp.check('tentýž soubor s jiným přečteným datem: originál zbývá, „je" projde u všech kopií — naměřeno: '
    || :'r_sf2' || ' / ' || :'r_sf3',
  :'r_sf2' = 'ok:Ke kontrole úhrady' and :'r_sf3' = 'ok:Ke kontrole úhrady' and pg_temp.dup(:'sf1') = '-|false|-|-');
select pg_temp.check('… i u kopie, u které se datum nepřečetlo — naměřeno: ' || :'r_sf4' || ' / ' || pg_temp.dup(:'sf4'),
  :'r_sf4' = 'ok:Ke kontrole úhrady' and pg_temp.dup(:'sf4') = 'je|true|' || :'sf1' || '|soubor');
select pg_temp.check('… a když je první doklad sám duplicita: druhý „je" projde (třetí zbývá), poslední ne — naměřeno: '
    || :'r_sg1' || ' / ' || :'r_sg2' || ' / ' || :'r_sg3',
  :'r_sg1' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)' and :'r_sg2' = 'ok:Ke kontrole úhrady'
  and :'r_sg3' like 'chyba 23514:%jeden musí zůstat%');
select pg_temp.check('pořadí: kopie souboru s jiným datem potvrzená dřív než starý řádek, jehož je kopií — starý řádek „je" projde, pamatuje si originál a ten přihlášený nesmaže — naměřeno: '
    || :'d_pr3' || ' / ' || :'r_pr3' || ' / ' || :'r_pr2' || ' / ' || pg_temp.dup(:'pr2'),
  :'d_pr3' = 'mozna|true|' || :'pr2' || '|soubor' and :'r_pr3' = 'ok:Ke kontrole úhrady'
  and :'r_pr2' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)' and pg_temp.dup(:'pr2') = 'je|true|' || :'pr1' || '|udaje'
  and pg_temp.dup(:'pr1') = '-|false|-|-' and :'m_pr1'::boolean and exists (select 1 from public.faktury where id = :'pr1'));
select pg_temp.check('starý řádek s jinou částkou: „je" si zapamatuje originál, ten přihlášený nesmaže (42501) — naměřeno: '
    || :'r_jc2' || ' / ' || pg_temp.dup(:'jc2'),
  :'r_jc2' = 'ok:Duplicitní - zkontrolovat (Ke kontrole úhrady)' and pg_temp.dup(:'jc2') = 'je|true|' || :'jc1' || '|-'
  and :'m_jc1'::boolean and exists (select 1 from public.faktury where id = :'jc1'));
select pg_temp.check('dva staré řádky s jinou částkou: kopie je potvrzená, její originál „je" neprojde — naměřeno: ' || :'r_jd2' || ' / ' || :'r_jd1',
  :'r_jd2' = 'ok:Duplicitní - zkontrolovat (Ke kontrole úhrady)' and :'r_jd1' like 'chyba 23514:%jeden musí zůstat%');
select pg_temp.check('odkaz na doklad jiného měsíce: pozdější kopie na něj nevede — naměřeno: ' || :'r_nb1' || ' / ' || pg_temp.dup(:'nb1') || ' / ' || :'d_nb3',
  :'r_nb1' = 'ok:Duplicitní - zkontrolovat (Ke kontrole úhrady)' and pg_temp.dup(:'nb1') = 'je|true|' || :'nb2' || '|-'
  and :'d_nb3' = 'mozna|true|' || :'nb1' || '|udaje');
select pg_temp.check('… a jiný měsíc za ni nezaskočí: „je" neprojde — naměřeno: ' || :'r_nb3',
  :'r_nb3' like 'chyba 23514:%jeden musí zůstat%');
select pg_temp.check('potvrzená duplicita bez odkazu (jiný doklad tehdy nebyl): doklad, který přišel potom, přihlášený nesmaže (42501) — naměřeno: '
    || pg_temp.dup(:'po1') || ' / ' || pg_temp.dup(:'po2'),
  :'r_po1' = 'ok:Duplicitní - zkontrolovat (Neuhrazeno)' and pg_temp.dup(:'po1') = 'je|true|-|-'
  and pg_temp.dup(:'po2') = 'neni|false|' || :'po0' || '|soubor'
  and :'m_po2'::boolean and exists (select 1 from public.faktury where id = :'po2'));

select pg_temp.check('po všech rozhodnutích má každá potvrzená duplicita firmy A vedle sebe doklad, který potvrzený není — bez něj: '
    || (select count(*) from public.faktury f where f.tenant_id = :'firma' and f.duplicita_rozhodnuti = 'je'
                                                and app.faktura_co_zbyva(f.tenant_id, f.id) = 'nic'),
  (select count(*) from public.faktury f where f.tenant_id = :'firma' and f.duplicita_rozhodnuti = 'je') >= 6
  and not exists (select 1 from public.faktury f where f.tenant_id = :'firma' and f.duplicita_rozhodnuti = 'je'
                                                   and app.faktura_co_zbyva(f.tenant_id, f.id) = 'nic'));

-- Souběh: rozhodnutí firmy jdou po jednom (dva lidé naráz by jinak potvrdili
-- originál i kopii) — zámek drží po rozhodnutí právě tahle transakce.
create or replace function pg_temp.zamek_rozhodnuti(p_tenant uuid, p_faktura uuid)
returns text language plpgsql as $$
declare
  v_klic bigint := hashtextextended('faktury.duplicita.rozhodnuti:' || p_tenant::text, 0);
  v_r    text;
  v_n    integer;
begin
  v_r := pg_temp.rozhodni(p_tenant, p_faktura, 'neni', 'Kontrola zámku rozhodnutí');
  select count(*) into v_n
    from pg_locks l
   where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1 and l.granted
     and ((l.classid::bigint << 32) | l.objid::bigint) = v_klic;
  return v_r || '|' || v_n;
end $$;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.zamek_rozhodnuti(:'firma', :'zk2') as zamek_r \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('souběh: rozhodnutí drží zámek rozhodnutí firmy — naměřeno: ' || :'zamek_r',
  :'zamek_r' = 'ok:Ke kontrole úhrady|1');

-- Kontrola kroku 7 (26. 12.): za poslední doklad nezaskočí doklad CIZÍ
-- firmy se stejnými údaji (app.faktura_doklady_skupiny je security definer,
-- oddělení firem v ní nemá druhou linii) ani jiný doklad BEZ čísla (dvě
-- faktury bez čísla nejsou týž závazek — měsíční zálohy E.ON).
select repeat('1c', 32) as g10, repeat('2d', 32) as g11 \gset
set role service_role;
select pg_temp.faktura(:'firma_b', 'K117 Over Cizí', null, 'OC-1', 9900, date '2026-11-10') as oc_b \gset
select pg_temp.faktura(:'firma', 'K117 Over Cizí', null, 'OC-1', 9900, date '2026-11-10',
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as oc1 \gset
select pg_temp.faktura(:'firma', 'K117 Over Cizí', null, 'OC-1', 9900, date '2026-11-10') as oc2 \gset
-- Bez čísla: ox1 (předpona) a oy mají tentýž soubor, ox2 jiný.
select pg_temp.faktura(:'firma', 'K117 Over Bez Čísla', null, null, 15000, date '2026-11-20',
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)', p_cesta => :'firma' || '/' || :'g10' || '.pdf') as ox1 \gset
select pg_temp.faktura(:'firma', 'K117 Over Bez Čísla', null, null, 15000, date '2026-11-20',
  p_cesta => :'firma' || '/' || :'g11' || '.pdf') as ox2 \gset
select pg_temp.faktura(:'firma', 'K117 Over Bez Čísla', null, null, 15000, date '2026-11-20',
  p_cesta => :'firma' || '/' || :'g10' || '.pdf') as oy \gset
reset role;
select pg_temp.dup(:'oc2') as d_oc2 \gset
select pg_temp.dup(:'ox2') as d_ox2 \gset
select pg_temp.dup(:'oy') as d_oy \gset
set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.rozhodni(:'firma', :'oc2', 'je', 'Tentýž doklad dvakrát') as r_oc2 \gset
select pg_temp.rozhodni(:'firma', :'oc1', 'je', 'Taky duplicita') as r_oc1 \gset
select pg_temp.rozhodni(:'firma', :'oy', 'je', 'Tentýž soubor') as r_oy \gset
select pg_temp.rozhodni(:'firma', :'ox1', 'je', 'Taky duplicita') as r_ox1 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('cizí firma se stejným dodavatelem, číslem, částkou a datem za poslední doklad nezaskočí: kopie potvrzená, originál „je" neprojde (23514), zůstane „možná" — naměřeno: '
    || :'d_oc2' || ' / ' || :'r_oc2' || ' / ' || :'r_oc1' || ' / ' || pg_temp.dup(:'oc1'),
  :'d_oc2' = 'mozna|true|' || :'oc1' || '|udaje'
  and (select count(*) from public.faktury b, public.faktury a
        where b.id = :'oc_b' and b.tenant_id = :'firma_b' and a.id = :'oc1' and a.tenant_id = :'firma'
          and b.dodavatel = a.dodavatel and b.cislo_faktury = a.cislo_faktury and b.castka_haleru = a.castka_haleru
          and b.datum_vystaveni = a.datum_vystaveni and b.mena = a.mena) = 1
  and :'r_oc2' = 'ok:Ke kontrole úhrady' and :'r_oc1' like 'chyba 23514:%jeden musí zůstat%'
  and (select app.faktura_duplicita(duplicita_rozhodnuti, duplicita, stav) = 'mozna' and duplicita_rozhodnuti is null
         from public.faktury where id = :'oc1'));
select pg_temp.check('faktury BEZ čísla: jiný doklad bez čísla (jiný soubor) za poslední doklad nezaskočí — kopie souboru potvrzená, originál „je" neprojde (23514) — naměřeno: '
    || :'d_ox2' || ' / ' || :'d_oy' || ' / ' || :'r_oy' || ' / ' || :'r_ox1',
  :'d_ox2' = '-|false|-|-' and :'d_oy' = 'mozna|true|' || :'ox1' || '|soubor'
  and :'r_oy' = 'ok:Ke kontrole úhrady' and :'r_ox1' like 'chyba 23514:%jeden musí zůstat%'
  and (select app.faktura_duplicita(duplicita_rozhodnuti, duplicita, stav) = 'mozna' and duplicita_rozhodnuti is null
         from public.faktury where id = :'ox1'));


\echo ''
\echo '== 4b. Návrat převodu ze staré databáze ================================='

-- Doslovná kopie staré databáze firmy (co by do ní přenesl návrat „zpet",
-- sloupce jako MAPA_SLOUPCU v lib/faktury-prevod.ts) — skutečné dokončení
-- převodu porovnává každou fakturu pole po poli.
create or replace function pg_temp.kopie_stare(p_tenant uuid)
returns integer language plpgsql as $$
declare
  n integer;
begin
  delete from public.faktury_prevod_zdroj where tenant_id = p_tenant;
  insert into public.faktury_prevod_zdroj (tenant_id, tabulka, klic, radek)
  select f.tenant_id, 'invoices', f.id::text,
         jsonb_build_object('id', f.id, 'received_at', f.prijato_kdy, 'email_sender', f.email_odesilatel,
           'email_subject', f.email_predmet, 'supplier', f.dodavatel, 'supplier_ico', f.dodavatel_ico,
           'invoice_number', f.cislo_faktury, 'variable_symbol', f.variabilni_symbol,
           'amount', f.castka_haleru::numeric / 100, 'currency', f.mena, 'issue_date', f.datum_vystaveni,
           'duzp', f.duzp, 'due_date', f.splatnost, 'supplier_account', f.ucet_dodavatele, 'status', f.stav,
           'needs_review', f.ke_kontrole, 'is_duplicate', f.duplicita, 'is_archived', f.archivovano,
           'review_note', f.poznamka_kontroly, 'reminder_sent_at', f.upominka_odeslana_kdy,
           'document_text_excerpt', f.vytah_textu, 'pdf_url', f.odkaz_pdf, 'onedrive_url', f.odkaz_onedrive,
           'created_at', f.vytvoreno_kdy)
    from public.faktury f where f.tenant_id = p_tenant;
  get diagnostics n = row_count;
  return n;
end $$;

-- Firma D: možná duplicita, „není" a „je" (rozhodla majitelka), pak
-- vrácení převodu (dokonceno → vraceno), stará appka duplicity vyřeší po
-- staru a nový převod (probiha) přepíše příznak i stav a smaže originál,
-- který ve staré databázi už není (jako lib/faktury-prevod-sync.ts).
-- Dvojici d_s1/d_s spojuje JEN odkaz (stejný soubor, jiné údaje).
set role service_role;
select pg_temp.faktura(:'firma_d', 'K117 Převod Dvojice', null, 'PS-1', 15000,
  p_cesta => :'firma_d' || '/' || repeat('da', 32) || '.pdf') as d_s1 \gset
select pg_temp.faktura(:'firma_d', 'K117 Převod Dvojice kopie', null, 'PS-1K', 15100,
  p_cesta => :'firma_d' || '/' || repeat('da', 32) || '.pdf') as d_s \gset
select pg_temp.faktura(:'firma_d', 'K117 Převod Pekárna', null, 'PD-1', 12000) as d_o \gset
select pg_temp.faktura(:'firma_d', 'K117 Převod Pekárna', null, 'PD-1', 12000) as d_k \gset
select pg_temp.faktura(:'firma_d', 'K117 Převod Mlýn', null, 'PN-1', 13000) as d_n1 \gset
select pg_temp.faktura(:'firma_d', 'K117 Převod Mlýn', null, 'PN-1', 13000) as d_n \gset
-- „Není", kterému převod vrátí předponu BEZ diakritiky a bez příznaku (16. 12.).
select pg_temp.faktura(:'firma_d', 'K117 Převod Mlýn B', null, 'PM-1', 13100) as d_m1 \gset
select pg_temp.faktura(:'firma_d', 'K117 Převod Mlýn B', null, 'PM-1', 13100) as d_m \gset
select pg_temp.faktura(:'firma_d', 'K117 Převod Sklad', null, 'PJ-1', 14000) as d_j1 \gset
select pg_temp.faktura(:'firma_d', 'K117 Převod Sklad', null, 'PJ-1', 14000) as d_j \gset
-- Starý řádek s předponou (před krokem 7 bez odkazu) a jeho originál.
select pg_temp.faktura(:'firma_d', 'K117 Převod Starý', null, 'PT-1', 16000) as d_t1 \gset
select pg_temp.faktura(:'firma_d', 'K117 Převod Starý', null, 'PT-1', 16000, p_stav => 'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as d_t \gset
reset role;
update public.faktury set duplicita_rozhodnuti = null, duplicita_original = null, duplicita_shoda = null where id = :'d_t';
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select pg_temp.rozhodni(:'firma_d', :'d_n', 'neni', 'Jiná dodávka, ověřeno') as r_dn \gset
select pg_temp.rozhodni(:'firma_d', :'d_m', 'neni', 'Jiná dodávka, ověřeno') as r_dm \gset
select pg_temp.rozhodni(:'firma_d', :'d_j', 'je', 'Tentýž doklad dvakrát') as r_dj \gset
select pg_temp.rozhodni(:'firma_d', :'d_s', 'je', 'Tentýž soubor dvakrát') as r_ds \gset
select pg_temp.rozhodni(:'firma_d', :'d_t', 'je', 'Dvakrát poslaný doklad') as r_dt \gset
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'d_s1'), '42501', 'evidované duplicity') as m_ds_pred \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('převod, příprava: možná duplicita, „není" a „je" s odkazy na originál — naměřeno: '
    || pg_temp.dup(:'d_k') || ' / ' || pg_temp.dup(:'d_n') || ' / ' || pg_temp.dup(:'d_j') || ' / ' || pg_temp.dup(:'d_s'),
  pg_temp.dup(:'d_k') = 'mozna|true|' || :'d_o' || '|udaje'
  and :'r_ds' = 'ok:Ke kontrole úhrady' and pg_temp.dup(:'d_s') = 'je|true|' || :'d_s1' || '|soubor' and :'m_ds_pred'::boolean
  and :'r_dn' = 'ok:Ke kontrole úhrady' and pg_temp.dup(:'d_n') = 'neni|false|' || :'d_n1' || '|udaje'
  and :'r_dj' = 'ok:Ke kontrole úhrady' and pg_temp.dup(:'d_j') = 'je|true|' || :'d_j1' || '|udaje');

-- Vrácení (úloha převodu).
select app.faktury_prevod_vratit(:'firma_d') as d_vraceno \gset
select app.faktury_prevod_zahajit(:'firma_d', 'krok117.test', null) as d_probiha \gset
select pg_temp.check('vrácení převodu a nový převod nechají odkazy na originál, rozhodnutí i příznak — naměřeno: '
    || :'d_vraceno' || ' / ' || :'d_probiha' || ' / ' || pg_temp.dup(:'d_k') || ' / ' || pg_temp.dup(:'d_n') || ' / ' || pg_temp.dup(:'d_s'),
  :'d_vraceno' = 'vraceno' and :'d_probiha' = 'probiha'
  and pg_temp.dup(:'d_k') = 'mozna|true|' || :'d_o' || '|udaje'
  and pg_temp.dup(:'d_n') = 'neni|false|' || :'d_n1' || '|udaje'
  and pg_temp.dup(:'d_s') = 'je|true|' || :'d_s1' || '|soubor');

-- Převod (služba, probiha): stará databáze má u možné duplicity
-- is_duplicate = false, u „není" zase předponu a příznak; u „je" se
-- nezměnilo nic kromě poznámky; originál „je" ve staré databázi už není.
set role service_role;
select pg_temp.zmeneno(format($s$update public.faktury set duplicita = false, prevedeno_kdy = clock_timestamp() where id = %L$s$, :'d_k')) as pr_k \gset
select pg_temp.zmeneno(format($s$update public.faktury set stav = 'Duplicitní - zkontrolovat (Ke kontrole úhrady)', duplicita = true,
                                  prevedeno_kdy = clock_timestamp() where id = %L$s$, :'d_n')) as pr_n \gset
select pg_temp.zmeneno(format($s$update public.faktury set poznamka_kontroly = 'ze staré databáze', prevedeno_kdy = clock_timestamp() where id = %L$s$, :'d_j')) as pr_j \gset
select pg_temp.zmeneno(format($s$update public.faktury set stav = 'Duplicitni - zkontrolovat (Ke kontrole úhrady)', duplicita = false,
                                  prevedeno_kdy = clock_timestamp() where id = %L$s$, :'d_m')) as pr_m \gset
select pg_temp.dup(:'d_j') as d_j_pred \gset
select pg_temp.zmeneno(format('delete from public.faktury where id = %L', :'d_j1')) as pr_smaz \gset
select pg_temp.dup(:'d_t') as d_t_pred \gset
select pg_temp.zmeneno(format('delete from public.faktury where id = %L', :'d_t1')) as pr_smaz_t \gset
-- Brána pouští během převodu jen vynulování odkazu — nic dalšího s ním
-- a žádný jiný odkaz (d_s má odkaz na d_s1).
select pg_temp.spadne_hlaskou(format($s$update public.faktury set duplicita_original = null, stav = 'Uhrazeno' where id = %L$s$, :'d_s'),
  '42501', 'nejsou otevřené') as br_navic \gset
select pg_temp.spadne_hlaskou(format($s$update public.faktury set duplicita_original = %L where id = %L$s$, :'d_o', :'d_s'),
  '42501', 'nejsou otevřené') as br_jiny \gset
reset role;
select pg_temp.check('převod: možná duplicita, kterou stará databáze zrušila — zápis projde, rozhodnutí se zapomene — naměřeno: '
    || :'pr_k' || ' / ' || pg_temp.dup(:'d_k'),
  :'d_probiha' = 'probiha' and :'pr_k' = '1' and pg_temp.dup(:'d_k') = '-|false|-|-'
  and (select duplicita_rozhodl is null and duplicita_rozhodnuto_kdy is null from public.faktury where id = :'d_k'));
select pg_temp.check('převod: „není", kterému stará databáze vrátila předponu a příznak — zápis projde, zase možná duplicita — naměřeno: '
    || :'pr_n' || ' / ' || pg_temp.dup(:'d_n'),
  :'pr_n' = '1' and pg_temp.dup(:'d_n') = '-|true|-|-'
  and (select duplicita_vysvetleni is null and app.faktura_duplicita(duplicita_rozhodnuti, duplicita, stav) = 'mozna'
         from public.faktury where id = :'d_n'));
select pg_temp.check('převod: „není", kterému stará databáze vrátila předponu BEZ diakritiky a bez příznaku — zápis projde, rozhodnutí se zapomene (jinak CHECK 23514) — naměřeno: '
    || :'r_dm' || ' / ' || :'pr_m' || ' / ' || pg_temp.dup(:'d_m'),
  :'r_dm' = 'ok:Ke kontrole úhrady' and :'pr_m' = '1' and pg_temp.dup(:'d_m') = '-|false|-|-'
  and (select app.faktura_duplicita(duplicita_rozhodnuti, duplicita, stav) = 'mozna' from public.faktury where id = :'d_m'));
select pg_temp.check('převod: souhlasné „je" zůstane i s odkazem — naměřeno: ' || :'pr_j' || ' / ' || :'d_j_pred',
  :'pr_j' = '1' and :'d_j_pred' = 'je|true|' || :'d_j1' || '|udaje');
select pg_temp.check('převod smaže originál potvrzené duplicity (probiha, brána pustí vynulování odkazu u kopie) — smazáno: ' || :'pr_smaz',
  :'pr_smaz' = '1' and not exists (select 1 from public.faktury where id = :'d_j1')
  and exists (select 1 from public.faktury where id = :'d_j'));
select pg_temp.check('kopie, jejíž originál převod smazal, není „je", ale zase „možná" bez rozhodnutí člověka — naměřeno: ' || pg_temp.dup(:'d_j'),
  pg_temp.dup(:'d_j') = 'mozna|true|-|udaje'
  and (select duplicita_vysvetleni is null and duplicita_rozhodl is null and duplicita_rozhodnuto_kdy is null
         from public.faktury where id = :'d_j'));
select pg_temp.check('… totéž u starého řádku s předponou: odkaz dostal při „je", po smazání originálu převodem je zase „možná" — naměřeno: '
    || :'d_t_pred' || ' / ' || pg_temp.dup(:'d_t'),
  :'r_dt' = 'ok:Duplicitní - zkontrolovat (Ke kontrole úhrady)' and :'d_t_pred' = 'je|true|' || :'d_t1' || '|udaje'
  and :'pr_smaz_t' = '1' and pg_temp.dup(:'d_t') = 'mozna|true|-|udaje');
select pg_temp.check('brána během převodu: odkaz s další změnou ani jiný odkaz služba nezapíše (42501) — naměřeno: ' || pg_temp.dup(:'d_s'),
  :'br_navic'::boolean and :'br_jiny'::boolean and pg_temp.dup(:'d_s') = 'je|true|' || :'d_s1' || '|soubor');

-- Nové dokončení (skutečná funkce): originál, který převod přežil, je dál
-- chráněný — kopie „je" má odkaz, smazání originálu by závazek ztratilo.
select pg_temp.kopie_stare(:'firma_d') as d_kopie \gset
select app.faktury_prevod_dokoncit(:'firma_d', :'d_kopie', 0) as d_dokonceno \gset
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select pg_temp.spadne_hlaskou(format('delete from public.faktury where id = %L', :'d_s1'), '42501', 'evidované duplicity') as m_ds_po \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po vrácení a novém dokončení převodu přihlášený originál potvrzené duplicity nesmaže (42501) — dokončeno: '
    || coalesce(:'d_dokonceno'::jsonb ->> 'ok', '-') || ' ' || coalesce(:'d_dokonceno'::jsonb ->> 'duvody', ''),
  (:'d_dokonceno'::jsonb ->> 'ok')::boolean
  and (select stav from public.faktury_prevod where tenant_id = :'firma_d') = 'dokonceno'
  and :'m_ds_po'::boolean and exists (select 1 from public.faktury where id = :'d_s1')
  and pg_temp.dup(:'d_s') = 'je|true|' || :'d_s1' || '|soubor');

-- Převodní VLOŽENÍ (kontrola kroku 7, 26. 12.): převod nese, co řekla stará
-- databáze — řádek se značkou prevedeno_kdy pravidlo neoznačí, ani když má
-- stejné údaje jako faktura v evidenci (d_o). Převody výš jsou jen UPDATEy
-- a spoušť označení je BEFORE INSERT, takže by se její časná návratová
-- větev jinak nikde nespustila. Pevné id — kontrola nezávisí na náhodě.
-- Vrácení, nový převod i dokončení přes obal pg_temp.vysledek (prověrka
-- 26. 12.): chyba převodní úlohy shodí kontrolu jménem, ne celý scénář.
-- Na konci se převod znovu dokončí, ať scénář nenechá ve sdílené databázi
-- CI firmu v „probiha".
create or replace function pg_temp.vysledek(p_sql text)
returns text language plpgsql as $$
declare
  v text;
begin
  execute p_sql into v;
  return coalesce(v, 'NULL');
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;
select pg_temp.vysledek(format('select app.faktury_prevod_vratit(%L)', :'firma_d')) as d1_vraceno \gset
select pg_temp.vysledek(format($s$select app.faktury_prevod_zahajit(%L, 'krok117.d1', null)$s$, :'firma_d')) as d1_probiha \gset
\set pd 11170000-0000-4000-8000-0000000000d1
set role service_role;
select pg_temp.zmeneno(format($s$insert into public.faktury (id, tenant_id, dodavatel, cislo_faktury, castka_haleru, datum_vystaveni,
                                  stav, mena, duplicita, prevedeno_kdy, vytvoreno_kdy)
                                values (%L, %L, 'K117 Převod Pekárna', 'PD-1', 12000, date '2026-11-02',
                                        'Ke kontrole úhrady', 'CZK', false, clock_timestamp(), clock_timestamp())$s$,
                                :'pd', :'firma_d')) as pd_ins \gset
reset role;
select pg_temp.check('převodní vložení (služba, prevedeno_kdy, „probiha") se stejnými údaji jako faktura v evidenci se pravidlem neoznačí — nese, co řekla stará databáze — naměřeno: '
    || :'d1_vraceno' || ' / ' || :'d1_probiha' || ' / ' || :'pd_ins' || ' / ' || pg_temp.dup(:'pd'),
  :'d1_vraceno' = 'vraceno' and :'d1_probiha' = 'probiha' and :'pd_ins' = '1' and pg_temp.dup(:'pd') = '-|false|-|-'
  and (select count(*) from public.faktury o
        where o.id = :'d_o' and o.tenant_id = :'firma_d' and o.dodavatel = 'K117 Převod Pekárna' and o.cislo_faktury = 'PD-1'
          and o.castka_haleru = 12000 and o.datum_vystaveni = date '2026-11-02') = 1);
-- I kopie staré databáze přes obal (druhá prověrka 26. 12.): když vrácení
-- výš odmítne (rozbití „vrátit jde jen jednou"), firma zůstane v „dokonceno"
-- a kopie_stare skončí výjimkou — ta má shodit kontrolu níž jménem, ne scénář.
select pg_temp.vysledek(format('select pg_temp.kopie_stare(%L)', :'firma_d')) as d1_kopie \gset
select pg_temp.vysledek(format($s$select coalesce(d ->> 'ok', '-') || coalesce(' ' || (d ->> 'duvody'), '')
                                    from (select app.faktury_prevod_dokoncit(%L, %L::integer, 0) as d) x$s$,
                               :'firma_d', :'d1_kopie')) as d1_dokonceno \gset
select pg_temp.check('po převodním vložení jde převod firmy D znovu dokončit (kopie sedí) a firma nezůstane v „probiha" — naměřeno: '
    || :'d1_dokonceno' || ' / ' || coalesce((select stav from public.faktury_prevod where tenant_id = :'firma_d'), '-')
    || ' (kopie: ' || :'d1_kopie' || ')',
  :'d1_dokonceno' = 'true' and (select stav from public.faktury_prevod where tenant_id = :'firma_d') = 'dokonceno'
  and exists (select 1 from public.faktury where id = :'pd' and tenant_id = :'firma_d'));


\echo ''
\echo '== 5. Katalog a jeden filtr ==============================================='

select pg_temp.check('jeden filtr nad starými sloupci (bez příznaku a bez předpony) = jedna definice u všech faktur firem A, C a D',
  not exists (select 1 from public.faktury f
               where f.tenant_id in (:'firma', :'firma_c', :'firma_d')
                 and ((not f.duplicita and f.stav not ilike 'Duplicitní%' and f.stav not ilike 'Duplicitni%')
                      is distinct from (app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav) is null))));
select pg_temp.check('nové sloupce faktury: šest, nullable, bez výchozí hodnoty',
  (select count(*) from pg_attribute a
    where a.attrelid = 'public.faktury'::regclass
      and a.attname in ('duplicita_rozhodnuti', 'duplicita_original', 'duplicita_shoda', 'duplicita_vysvetleni',
                        'duplicita_rozhodl', 'duplicita_rozhodnuto_kdy')
      and not a.attnotnull and not a.atthasdef and not a.attisdropped) = 6);
-- Jen CHECK a cizí klíče: PostgreSQL 18 (PGlite) vede v pg_constraint i NOT
-- NULL (faktury_duplicita_not_null ke starému sloupci duplicita).
select pg_temp.check('nová omezení na faktuře: jen nad novými sloupci (+ příznak a stav v souladu), cizí klíč složený — naměřeno: '
    || coalesce((select string_agg(c.conname || ':' || c.contype::text, ',' order by c.conname) from pg_constraint c
                  where c.conrelid = 'public.faktury'::regclass and c.conname like 'faktury\_duplicita%'
                    and c.contype in ('c', 'f')), '-')
    || ' / ' || coalesce((select pg_get_constraintdef(c.oid) from pg_constraint c
                           where c.conrelid = 'public.faktury'::regclass and c.conname = 'faktury_duplicita_original_fk'), '-'),
  (select string_agg(c.conname || ':' || c.contype::text, ',' order by c.conname collate "C") from pg_constraint c
    where c.conrelid = 'public.faktury'::regclass and c.conname like 'faktury\_duplicita%' and c.contype in ('c', 'f'))
    = 'faktury_duplicita_original_fk:f,faktury_duplicita_original_neni_sama:c,faktury_duplicita_rozhodnuti_hodnota:c,'
      || 'faktury_duplicita_shoda_hodnota:c,faktury_duplicita_souhlasi:c,faktury_duplicita_vysvetleni_delka:c'
  and (select pg_get_constraintdef(c.oid) from pg_constraint c
        where c.conrelid = 'public.faktury'::regclass and c.conname = 'faktury_duplicita_original_fk')
      like '%(tenant_id, duplicita_original)%ON DELETE SET NULL (duplicita_original)%');
select pg_temp.check('zkouška 11: jediné nové omezení nad existujícími sloupci (souhlas s příznakem a stavem) je NOT VALID — neověřená: '
    || coalesce((select string_agg(c.conname, ',' order by c.conname) from pg_constraint c
                  where c.conrelid = 'public.faktury'::regclass and c.conname like 'faktury\_duplicita%'
                    and c.contype in ('c', 'f') and not c.convalidated), '-'),
  (select string_agg(c.conname, ',' order by c.conname) from pg_constraint c
    where c.conrelid = 'public.faktury'::regclass and c.conname like 'faktury\_duplicita%'
      and c.contype in ('c', 'f') and not c.convalidated) = 'faktury_duplicita_souhlasi');
select pg_temp.check('spouště: hlídač BEFORE INSERT OR UPDATE, mazání BEFORE DELETE, označení BEFORE INSERT — za řádek',
  (select string_agg(tgname || ':' || tgtype, ',' order by tgname) from pg_trigger
    where tgrelid = 'public.faktury'::regclass
      and tgname in ('trg_faktury_duplicita_hlida', 'trg_faktury_duplicita_mazani', 'trg_faktury_oznacit_duplicitu'))
    = 'trg_faktury_duplicita_hlida:23,trg_faktury_duplicita_mazani:11,trg_faktury_oznacit_duplicitu:7');
-- Pořadí ze skutečných spouští: PostgreSQL pouští spouště téhož druhu
-- podle jména (bajtově). BEFORE ROW INSERT: registr dodavatele i hlídač
-- před označením duplicity; BEFORE ROW DELETE: brána → mazání → smazání
-- návrhů. tgtype: 1 = za řádek, 2 = před, 4 = vložení, 8 = mazání.
select coalesce((select string_agg(t.tgname, ',' order by t.tgname collate "C") from pg_trigger t
                  where t.tgrelid = 'public.faktury'::regclass and not t.tgisinternal
                    and t.tgtype & 1 = 1 and t.tgtype & 2 = 2 and t.tgtype & 4 = 4), '-') as spouste_vlozeni,
       coalesce((select string_agg(t.tgname, ',' order by t.tgname collate "C") from pg_trigger t
                  where t.tgrelid = 'public.faktury'::regclass and not t.tgisinternal
                    and t.tgtype & 1 = 1 and t.tgtype & 2 = 2 and t.tgtype & 8 = 8), '-') as spouste_mazani \gset
select pg_temp.check('pořadí spouští z pg_trigger: registr dodavatele a hlídač před označením; brána, mazání, smazání návrhů — naměřeno: '
    || :'spouste_vlozeni' || ' / ' || :'spouste_mazani',
  coalesce(array_position(string_to_array(:'spouste_vlozeni', ','), 'trg_faktury_dodavatel_registr')
           < array_position(string_to_array(:'spouste_vlozeni', ','), 'trg_faktury_oznacit_duplicitu'), false)
  and coalesce(array_position(string_to_array(:'spouste_vlozeni', ','), 'trg_faktury_duplicita_hlida')
           < array_position(string_to_array(:'spouste_vlozeni', ','), 'trg_faktury_oznacit_duplicitu'), false)
  and coalesce(array_position(string_to_array(:'spouste_mazani', ','), 'trg_faktury_brana')
           < array_position(string_to_array(:'spouste_mazani', ','), 'trg_faktury_duplicita_mazani'), false)
  and coalesce(array_position(string_to_array(:'spouste_mazani', ','), 'trg_faktury_duplicita_mazani')
           < array_position(string_to_array(:'spouste_mazani', ','), 'trg_faktury_smazat_navrhy'), false));
select pg_temp.check('hlídač a mazání s právy volajícího, označení a rozhodnutí security definer, všude search_path',
  not (select prosecdef from pg_proc where oid = 'app.faktury_duplicita_hlida()'::regprocedure)
  and not (select prosecdef from pg_proc where oid = 'app.faktury_duplicita_mazani()'::regprocedure)
  -- Redefinovaná brána rozhoduje podle current_user — definer by viděl vlastníka.
  and not (select prosecdef from pg_proc where oid = 'app.faktury_brana()'::regprocedure)
  and (select prosecdef from pg_proc where oid = 'app.faktury_oznacit_duplicitu()'::regprocedure)
  and (select prosecdef from pg_proc where oid = 'app.rozhodnout_duplicitu_faktury(uuid, uuid, text, text)'::regprocedure)
  and (select prosecdef from pg_proc where oid = 'app.faktura_otisk_souboru(uuid, text, text)'::regprocedure)
  and not exists (select 1 from pg_proc p
                   where p.oid in ('app.faktura_duplicita(text, boolean, text)'::regprocedure,
                                   'app.faktura_vnitrni_stav(text)'::regprocedure,
                                   'app.faktura_cislo_klic(text)'::regprocedure,
                                   'app.faktura_otisk_souboru(uuid, text, text)'::regprocedure,
                                   'app.faktura_pouzitelne_ico(uuid, text, text)'::regprocedure,
                                   'app.faktura_stejny_dodavatel(uuid, uuid, text, text, uuid, text, text)'::regprocedure,
                                   'app.faktura_co_zbyva(uuid, uuid)'::regprocedure,
                                   'app.faktura_doklady_skupiny(uuid, uuid)'::regprocedure,
                                   'app.faktury_brana()'::regprocedure,
                                   'app.faktura_je_original_duplicit(uuid, uuid)'::regprocedure,
                                   'app.faktury_oznacit_duplicitu()'::regprocedure,
                                   'app.faktury_duplicita_hlida()'::regprocedure,
                                   'app.faktury_duplicita_mazani()'::regprocedure,
                                   'app.rozhodnout_duplicitu_faktury(uuid, uuid, text, text)'::regprocedure,
                                   'public.rozhodnout_duplicitu_faktury(uuid, uuid, text, text)'::regprocedure)
                     and not coalesce(p.proconfig::text like '%search_path=%', false)));
select pg_temp.check('práva funkcí: rozhodnutí jen přihlášený (ne anon, ne služba), otisk a porovnání dodavatele nikdo',
  has_function_privilege('authenticated', 'public.rozhodnout_duplicitu_faktury(uuid, uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.rozhodnout_duplicitu_faktury(uuid, uuid, text, text)', 'execute')
  and not has_function_privilege('service_role', 'public.rozhodnout_duplicitu_faktury(uuid, uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'app.rozhodnout_duplicitu_faktury(uuid, uuid, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'app.faktura_otisk_souboru(uuid, text, text)', 'execute')
  and not has_function_privilege('service_role', 'app.faktura_otisk_souboru(uuid, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'app.faktura_stejny_dodavatel(uuid, uuid, text, text, uuid, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'app.faktura_pouzitelne_ico(uuid, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'app.faktura_co_zbyva(uuid, uuid)', 'execute')
  and not has_function_privilege('service_role', 'app.faktura_co_zbyva(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.faktura_doklady_skupiny(uuid, uuid)', 'execute')
  and not has_function_privilege('service_role', 'app.faktura_doklady_skupiny(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'app.faktura_je_original_duplicit(uuid, uuid)', 'execute'));
-- Funkce má grant pro přihlášeného, vlastní kontrola práva je pro přímé
-- volání jediná linie (kontrola kroku 7, 26. 12.). u1 je originál možných
-- duplicit u2, a1 a a4; Bohdan je majitel cizí firmy B (Faktury tam má).
-- Věra je členka firmy A jen s finance.read (prověrka 26. 12.): pozná
-- záměnu práva k Fakturám za členství nebo za sousední právo z Financí.
-- Že jí to sousední právo opravdu zůstalo, měří kontrola taky (jinak by
-- její false prošlo i nad rozbitou přípravou).
-- Kladnou stranu měří Klára (druhá prověrka 26. 12.): členka firmy A, která
-- má JEN faktury.read (bez faktury.manage i bez Financí). Majitelka projde
-- každým has_access, takže by zúžení funkce jen na faktury.manage nepoznala;
-- Klára ano. I její práva kontrola měří (true|false|true|false).
create or replace function pg_temp.je_original(p_tenant uuid, p_faktura uuid)
returns text language plpgsql as $$
begin
  return coalesce(app.faktura_je_original_duplicit(p_tenant, p_faktura)::text, 'NULL');
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;
select set_config('test.user_id', :'bezf', false);
select app.is_member(:'firma')::text || '|' || app.has_access(:'firma', 'finance.read', null)::text || '|'
       || app.has_access(:'firma', 'faktury.read', null)::text || '|' || app.has_access(:'firma', 'faktury.manage', null)::text
       as b2_bez_prava \gset
select set_config('test.user_id', :'cte', false);
select coalesce(app.is_member(:'firma')::text, 'NULL') || '|' || coalesce(app.has_access(:'firma', 'finance.read', null)::text, 'NULL') || '|'
       || coalesce(app.has_access(:'firma', 'faktury.read', null)::text, 'NULL') || '|'
       || coalesce(app.has_access(:'firma', 'faktury.manage', null)::text, 'NULL')
       as b2_cte_prava \gset
set role authenticated;
select set_config('test.user_id', :'cizi', false);
select pg_temp.je_original(:'firma', :'u1') as b2_cizi \gset
select set_config('test.user_id', :'bezf', false);
select pg_temp.je_original(:'firma', :'u1') as b2_bez \gset
select set_config('test.user_id', :'cte', false);
select pg_temp.je_original(:'firma', :'u1') as b2_cte \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.je_original(:'firma', :'u1') as b2_maj \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('app.faktura_je_original_duplicit: majitel cizí firmy ani členka firmy A jen s finance.read (bez Faktur) se o originálu firmy A nedozví (false), členka firmy A jen s faktury.read i majitelka firmy A ano (true) — naměřeno: '
    || :'b2_cizi' || ' / ' || :'b2_bez' || ' (člen|finance.read|faktury.read|faktury.manage: ' || :'b2_bez_prava' || ') / '
    || :'b2_cte' || ' (' || :'b2_cte_prava' || ') / ' || :'b2_maj',
  :'b2_cizi' = 'false' and :'b2_bez' = 'false' and :'b2_bez_prava' = 'true|true|false|false'
  and :'b2_cte' = 'true' and :'b2_cte_prava' = 'true|false|true|false' and :'b2_maj' = 'true');
select pg_temp.check('sloupce rozhodnutí přihlášený upravit nesmí (sloupcový grant — ověří CI)',
  not has_column_privilege('authenticated', 'public.faktury', 'duplicita_rozhodnuti', 'update')
  and not has_column_privilege('authenticated', 'public.faktury', 'duplicita_original', 'update')
  and not has_column_privilege('authenticated', 'public.faktury', 'duplicita', 'update'));

-- =====================================================================
-- 6. Suchý běh převodu předpon (docs/hlaseni/krok7-duplicity-suchy-beh.sql)
--    Jen SELECT: dotazy nad skutečným schématem a funkcemi migrace běží
--    a v public.faktury nic nezmění. Co vrátí na ostrých datech, čte
--    Šéfík po nasazení (návod v krok7-duplicity-suchy-beh.md).
-- =====================================================================
\echo '== 6. Suchý běh převodu předpon (jen SELECT) ================================'
select md5(coalesce(string_agg(f::text, '|' order by f.id), '')) as k117_pred_suchym,
       (select count(*) from public.faktury where stav ilike 'Duplicitní%') as k117_predpon
  from public.faktury f \gset
\ir ../../docs/hlaseni/krok7-duplicity-suchy-beh.sql
select pg_temp.check('suchý běh převodu předpon proběhl a public.faktury nezměnil — předpon ve scénáři: ' || :'k117_predpon',
  :'k117_pred_suchym' = (select md5(coalesce(string_agg(f::text, '|' order by f.id), '')) from public.faktury f)
  and :'k117_predpon'::int >= 1);

\echo '== KROK 117 HOTOV ========================================'
