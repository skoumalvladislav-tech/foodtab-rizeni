-- Scénář pro krok 115 — Finance Fáze 0, krok 5: kategorie nákladů.
--
-- Migrace: 20261210140000_nakladove_kategorie.sql.
-- Zadání: docs/finance-faze0-zadani.md, oddíl 3, Krok 5.
--
-- Pokrývá:
--   1. sdílené příklady normalizace IČO a názvu dodavatele
--      (PRIKLADY_ICO, PRIKLADY_NAZVU) — SQL tady, TS ve
--      scripts/finance-kategorie.test.mjs; mezery v IČO (pevná mezera,
--      BOM, celý výčet BILE_ZNAKY znak po znaku); klíč dodavatele (IČO,
--      vlastní IČO, bez IČO, prázdný doklad);
--   2. výchozí sada kategorií přesně podle zadání, každé nové firmě
--      (i té bez modulu Finance) přes app.create_tenant; opakované
--      založení nic nezdvojí; audit;
--   3. číselník: správa financí přidá, přejmenuje, vypne; jednoznačný
--      název mezi aktivními; kód, firmu ani tabulku cizí firmy
--      přihlášený nezapíše — ověří CI;
--   4. přímý zápis faktury pod přihlášeným: kategorie i návrh se
--      vynulují; UPDATE obou sloupců 42501 — ověří CI; kategorie cizí
--      firmy neprojde ani službě (složený cizí klíč);
--   5. ruční zařazení faktury (RPC): právo, cizí kategorie, cizí
--      faktura, vypnutá kategorie, zrušení, audit;
--   6. výchozí kategorie dodavatele (jen majitel): návrh při vložení se
--      NEpromítne do kategorie; IČO v jiném zápisu; doklady BEZ IČO
--      podle názvu (jiný název nic nezdědí); vlastní IČO firmy a sporné
--      IČO nic nespojí — i při prázdném a neplatném tenants.ico;
--      vypnutá kategorie se nenabízí;
--   7. přehled dodavatelů (suchý běh) a hromadné zařazení: jen majitel,
--      jen se správným počtem a otiskem sady, jen faktury bez kategorie
--      a jen ty, které se v nákladech počítají — doklady ke kontrole,
--      upomínky, duplicity, archiv, Ke schválení a Odmítnuto ne; audit;
--      počet bez kategorie zahrnuje i ty nezařaditelné, počet k zařazení
--      ne, počet bez kategorie v nákladech jen ty z přehledu nákladů
--      (zbylá duplicita a odmítnutá faktura dodavatele nedrží ve
--      výchozím pohledu); osiřelé potvrzení pod IČO, které se stalo
--      sporným: vidět a jde zrušit; osiřelé potvrzení podle názvu: jinak
--      označené a platí dál pro paragon bez IČO; osiřelé potvrzení na
--      vypnutou kategorii nic nenavrhne, po zapnutí ano; zrušení klíče
--      podle dřívější normalizace;
--   8. náklady podle kategorie: jen CZK v hlavním součtu (prázdná =
--      CZK), jiné měny zvlášť, Nezařazeno s návrhem, vynechané
--      duplicity (příznak i předpona), Ke schválení, Odmítnuto, archiv;
--      upomínky a ke kontrole zvlášť; bez DUZP do úplnosti; období
--      v časovém pásmu firmy;
--   9. mazání a vypnutí kategorie: použitou (i jen jako návrh) nejde
--      smazat; vypnutá zůstane na starých fakturách; faktura i dodavatel
--      s vypnutou kategorií jdou uložit beze změny;
--  10. vložení klientem služby projde bez číselníku, bez výchozí
--      kategorie i při chybě návrhu;
--  11. zkouška 11 — živé tvary faktur projdou a zůstanou beze změny;
--      nové sloupce bez CHECK a NOT NULL, nové indexy neunikátní;
--  12. katalog: RLS, granty tabulek a funkcí, spouště;
--  13. doplněno po nezávislé kontrole (schválná rozbití, která nic výš
--      nechytilo): oddělení firem v přehledech a zápisech měřené
--      majitelkou dvou firem, TRUNCATE a zápis služby do výchozích
--      kategorií, práva číselníku na člověku jen se čtením Financí,
--      přihlášený nepodstrčí návrh, hromadné zařazení do vypnuté
--      kategorie, změna výchozí kategorie, stejné částky, DUZP před
--      datem vystavení, název z mezer, jiná chyba návrhu než chybějící
--      tabulka.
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
  p_castka integer default 100000, p_mena text default 'CZK', p_duzp date default null,
  p_stav text default 'Ke kontrole úhrady', p_kategorie uuid default null, p_navrh uuid default null)
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.faktury (tenant_id, dodavatel, dodavatel_ico, cislo_faktury, castka_haleru, mena, duzp, stav,
                              kategorie, kategorie_navrh)
  values (p_tenant, p_dodavatel, p_ico, p_cislo, p_castka, p_mena, p_duzp, p_stav, p_kategorie, p_navrh)
  returning id into v;
  return v;
end $$;

-- Kategorie a návrh faktury jako text 'kategorie/navrh' (id nebo -);
-- čte vlastník databáze, ne přihlášený.
create or replace function pg_temp.kat(p_faktura uuid)
returns text language sql as $$
  select coalesce((select coalesce(f.kategorie::text, '-') || '/' || coalesce(f.kategorie_navrh::text, '-')
                     from public.faktury f where f.id = p_faktura), '(žádná faktura)')
$$;

-- Řádek přehledu nákladů jako 'pocet/castka/nulovych/s_navrhem';
-- '(nic)' když řádek není, 'chyba SQLSTATE' když funkce spadne.
create or replace function pg_temp.naklad(p_tenant uuid, p_od date, p_do date, p_oddil text, p_kategorie uuid, p_mena text)
returns text language plpgsql as $$
declare
  v text;
begin
  select string_agg(n.pocet || '/' || n.castka_haleru || '/' || n.nulovych || '/' || n.s_navrhem, ';') into v
    from public.naklady_podle_kategorie(p_tenant, p_od, p_do) n
   where n.oddil = p_oddil and n.kategorie is not distinct from p_kategorie and n.mena = p_mena;
  return coalesce(v, '(nic)');
exception when others then
  return 'chyba ' || sqlstate;
end $$;

-- Otisk sady faktur ze suchého běhu (přehled dodavatelů) pro tlačítko
-- „Zařadit" — čte ten, kdo je zrovna přihlášený, jako obrazovka.
create or replace function pg_temp.otisk(p_tenant uuid, p_klic text)
returns text language sql as $$
  select coalesce((select d.otisk from public.kategorie_dodavatelu(p_tenant) d where d.klic is not distinct from p_klic),
                  '(žádný)')
$$;

-- Příprava jako služba: bez role a bez přihlášeného (PGlite pouští
-- scénáře jedním spojením, nastavení z předchozího by se přeneslo).
reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
-- PŘÍPRAVA
--
-- Firma A (Finance, Faktury otevřené, IČO 21249946 jen v testu):
--   Marie  — majitelka;
--   Ondřej — Faktury čtení + správa za celou firmu (ne majitel);
--   Klára  — jen Faktury čtení za celou firmu;
--   Filip  — Finance čtení + správa za celou firmu, BEZ Faktur.
-- Firma B (cizí): Bohdan — majitel; od oddílu 6 tenants.ico NEPLATNÉ.
-- Firma C: Marie — majitelka, tenants.ico PRÁZDNÉ.
-- Firma D: Marie — majitelka, BEZ modulu Finance.
-- Firma E: Bohdan — majitel; číselník se jí smaže (vložení bez něj).
-- Platná IČO dodavatelů jen v testu: 12345679, 22222227, 33333335,
-- 44444443, 55555551, 66666660, 77777778, 88888886.
-- =====================================================================

\set maj     11150000-0000-0000-0000-000000000001
\set spr_fak 11150000-0000-0000-0000-000000000002
\set cte_fak 11150000-0000-0000-0000-000000000003
\set spr_fin 11150000-0000-0000-0000-000000000004
\set cizi    11150000-0000-0000-0000-000000000005

insert into auth.users (id, email, raw_user_meta_data) values
  (:'maj',     'marie115@foodtab.cz',  '{"full_name":"Marie Stopatnáctá"}'),
  (:'spr_fak', 'ondrej115@foodtab.cz', '{"full_name":"Ondřej Stopatnáctý"}'),
  (:'cte_fak', 'klara115@foodtab.cz',  '{"full_name":"Klára Stopatnáctá"}'),
  (:'spr_fin', 'filip115@foodtab.cz',  '{"full_name":"Filip Stopatnáctý"}'),
  (:'cizi',    'bohdan115@foodtab.cz', '{"full_name":"Bohdan Stopatnáctý"}');

-- Nové firmy skutečnou cestou aplikace (výchozí sada se má založit sama).
set role authenticated;
select set_config('test.user_id', :'maj', false);
select app.create_tenant('Krok115 Alfa s.r.o.', 'Marie Stopatnáctá') as firma \gset
select app.create_tenant('Krok115 Céčko s.r.o.', 'Marie Stopatnáctá') as firma_c \gset
select app.create_tenant('Krok115 Déčko s.r.o.', 'Marie Stopatnáctá') as firma_d \gset
select set_config('test.user_id', :'cizi', false);
select app.create_tenant('Krok115 Beta s.r.o.', 'Bohdan Stopatnáctý') as firma_b \gset
select app.create_tenant('Krok115 Éčko s.r.o.', 'Bohdan Stopatnáctý') as firma_e \gset
reset role;
select set_config('test.user_id', '', false);

-- Pojistka dřív, než si scénář vezme id kategorií: bez výchozí sady by
-- \gset níž spadl na prázdném výsledku, ne na pojmenované kontrole.
select pg_temp.check('nová firma dostala výchozí sadu hned při založení, spouští na tenants — naměřeno: '
    || (select count(*) from public.nakladove_kategorie where tenant_id = :'firma'),
  (select count(*) from public.nakladove_kategorie where tenant_id = :'firma') = 22);

insert into public.tenant_modules (tenant_id, module_key)
values (:'firma', 'finance'), (:'firma_b', 'finance'), (:'firma_c', 'finance'), (:'firma_e', 'finance')
on conflict (tenant_id, module_key) do nothing;
update public.tenants set ico = '21249946' where id = :'firma';
update public.tenants set ico = null where id = :'firma_c';
-- Faktury firem otevřené (převod sám zkouší krok99).
insert into public.faktury_prevod (tenant_id, stav, zdroj, dokonceno_kdy) values
  (:'firma',   'dokonceno', 'krok115.test', now()),
  (:'firma_b', 'dokonceno', 'krok115.test', now()),
  (:'firma_c', 'dokonceno', 'krok115.test', now()),
  (:'firma_e', 'dokonceno', 'krok115.test', now());

insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok115_sprava_faktur', 'Krok115 — správa faktur', 'provoz', true) returning id as z_spr_fak \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok115_cteni_faktur', 'Krok115 — čtení faktur', 'provoz', true) returning id as z_cte_fak \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok115_sprava_financi', 'Krok115 — správa financí', 'provoz', true) returning id as z_spr_fin \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_spr_fak', 'faktury.read'),
  (:'firma', :'z_spr_fak', 'faktury.manage'),
  (:'firma', :'z_cte_fak', 'faktury.read'),
  (:'firma', :'z_spr_fin', 'finance.read'),
  (:'firma', :'z_spr_fin', 'finance.manage');
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type) values
  (:'firma', :'spr_fak', :'z_spr_fak', 'Ondřej Stopatnáctý', 'hpp'),
  (:'firma', :'cte_fak', :'z_cte_fak', 'Klára Stopatnáctá', 'hpp'),
  (:'firma', :'spr_fin', :'z_spr_fin', 'Filip Stopatnáctý', 'hpp');
insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'spr_fak', null, 'tenant', 'active'),
  (:'firma', :'cte_fak', null, 'tenant', 'active'),
  (:'firma', :'spr_fin', null, 'tenant', 'active');

select id as k_potraviny from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'potraviny' \gset
select id as k_nealko    from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'nealko' \gset
select id as k_pivo      from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'pivo' \gset
select id as k_vino      from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'vino' \gset
select id as k_lihoviny  from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'lihoviny' \gset
select id as k_kava      from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'kava_caj' \gset
select id as k_obaly     from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'obaly' \gset
select id as k_najem     from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'najem' \gset
select id as k_energie   from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'energie' \gset
select id as k_software  from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'software' \gset
select id as k_pojisteni from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'pojisteni' \gset
select id as k_mzdy      from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'mzdy' \gset
select id as k_ostatni   from public.nakladove_kategorie where tenant_id = :'firma' and kod = 'ostatni' \gset
select id as kb_pivo     from public.nakladove_kategorie where tenant_id = :'firma_b' and kod = 'pivo' \gset
select id as kc_pivo     from public.nakladove_kategorie where tenant_id = :'firma_c' and kod = 'pivo' \gset

select pg_temp.check('příprava: firmy A, B, C, E s Finance a otevřenými Fakturami, D bez Finance, IČO jen u A',
  (select count(*) from public.tenant_modules
    where module_key = 'finance' and tenant_id in (:'firma', :'firma_b', :'firma_c', :'firma_e')) = 4
  and not exists (select 1 from public.tenant_modules where module_key = 'finance' and tenant_id = :'firma_d')
  and (select ico from public.tenants where id = :'firma') = '21249946'
  and (select ico from public.tenants where id = :'firma_c') is null);


\echo ''
\echo '== 1. Normalizace dodavatele: sdílené příklady (SQL i TS) ================'

-- Bloky mezi značkami čte scripts/finance-kategorie.test.mjs a pouští je
-- proti TS (normalizovatIcoDodavatele, normalizovatNazevDodavatele).
-- Tvar řádku: ('vstup', 'výsledek') nebo ('vstup', null).
create temp table k115_ico (vstup text not null, ico text);
insert into k115_ico (vstup, ico) values
-- PRIKLADY_ICO_ZACATEK
  ('12345679', '12345679'),
  (' 123 456 79 ', '12345679'),
  ('CZ12345679', '12345679'),
  ('cz 12345679', '12345679'),
  ('19', '00000019'),
  ('21249946', '21249946'),
  ('12345678', null),
  ('', null),
  ('   ', null),
  ('CZ7001011234', null),
  ('1234567A', null),
  ('123456789', null),
  ('00000000', null)
-- PRIKLADY_ICO_KONEC
;

create temp table k115_nazvy (vstup text not null, nazev text);
insert into k115_nazvy (vstup, nazev) values
-- PRIKLADY_NAZVU_ZACATEK
  ('Plzeňský Prazdroj, a. s.', 'plzensky prazdroj'),
  ('PLZEŇSKÝ PRAZDROJ A.S.', 'plzensky prazdroj'),
  ('Makro Cash & Carry ČR s.r.o.', 'makro cash carry cr'),
  ('ČEZ Prodej, a.s., Duhová 1/425, Praha 4', 'cez prodej'),
  ('Pekárna Novák spol. s r.o.', 'pekarna novak'),
  ('Pekárna Novák s. r. o.', 'pekarna novak'),
  ('Pekárna Novák', 'pekarna novak'),
  ('Pekárna Nováková', 'pekarna novakova'),
  ('Jan Novák', 'jan novak'),
  ('Novák, Jan', 'novak'),
  ('Bistro Ü-Bahn GmbH & Co. KG', 'bistro u bahn'),
  ('Café Ôlà', 'cafe ola'),
  ('Řeznictví Dvořák s.r.o.', 'reznictvi dvorak'),
  ('Atlas Gastro a.s.', 'atlas gastro'),
  ('Vodárny Kladno-Mělník a.s.', 'vodarny kladno melnik'),
  ('s.r.o.', null),
  ('  ', null),
  ('', null)
-- PRIKLADY_NAZVU_KONEC
;

select pg_temp.check('příklady IČO: aspoň 10, platná i neplatná — naměřeno: '
    || (select count(*) from k115_ico) || ' / platných ' || (select count(ico) from k115_ico),
  (select count(*) from k115_ico) >= 10
  and (select count(ico) from k115_ico) >= 5
  and (select count(*) - count(ico) from k115_ico) >= 5);
select pg_temp.check('příklady IČO: app.dodavatel_normalizovat_ico dává očekávané u každého — rozdíly: '
    || coalesce((select string_agg(format('%L → %s', vstup, coalesce(app.dodavatel_normalizovat_ico(vstup), 'NULL')), '; ')
                   from k115_ico where app.dodavatel_normalizovat_ico(vstup) is distinct from ico), 'žádné'),
  not exists (select 1 from k115_ico where app.dodavatel_normalizovat_ico(vstup) is distinct from ico));
select pg_temp.check('IČO NULL → NULL, žádná chyba',
  app.dodavatel_normalizovat_ico(null) is null);
-- Pevná mezera z Wordu nebo webu (U+00A0), úzká pevná mezera, BOM,
-- tabulátor a ideografická mezera: databáze je odřízne stejně jako TS
-- (výslovný výčet BILE_ZNAKY, ne [[:space:]] podle nastavení databáze).
select pg_temp.check('IČO s pevnou mezerou, úzkou pevnou mezerou, BOM, tabulátorem i ideografickou mezerou → totéž IČO — naměřeno: '
    || coalesce(app.dodavatel_normalizovat_ico(U&'123\00A045679'), 'NULL') || ' '
    || coalesce(app.dodavatel_normalizovat_ico(U&'CZ\202F12345679\FEFF'), 'NULL'),
  app.dodavatel_normalizovat_ico(U&'123\00A045679') = '12345679'
  and app.dodavatel_normalizovat_ico(U&'CZ\202F12345679\FEFF') = '12345679'
  and app.dodavatel_normalizovat_ico(E'1234\t5679') = '12345679'
  and app.dodavatel_normalizovat_ico(U&'1234\30005679') = '12345679');
-- Celý výčet znak po znaku (tytéž kódy jako v scripts/finance-kategorie.test.mjs).
select pg_temp.check('IČO: odřízne se každý znak výčtu mezer, i U+0085 a U+180E — neodříznuté: '
    || coalesce((select string_agg(to_hex(k), ' ' order by k)
                   from unnest(array[9, 10, 11, 12, 13, 32, 133, 160, 5760, 6158, 8232, 8233, 8239, 8287, 12288, 65279]
                               || array(select generate_series(8192, 8202))) as k
                  where app.dodavatel_normalizovat_ico('1234' || chr(k) || '5679') is distinct from '12345679'), 'žádné'),
  not exists (select 1
                from unnest(array[9, 10, 11, 12, 13, 32, 133, 160, 5760, 6158, 8232, 8233, 8239, 8287, 12288, 65279]
                            || array(select generate_series(8192, 8202))) as k
               where app.dodavatel_normalizovat_ico('1234' || chr(k) || '5679') is distinct from '12345679'));

select pg_temp.check('příklady názvů: aspoň 10 — naměřeno: ' || (select count(*) from k115_nazvy),
  (select count(*) from k115_nazvy) >= 10 and (select count(*) - count(nazev) from k115_nazvy) >= 2);
select pg_temp.check('příklady názvů: app.dodavatel_normalizovat_nazev dává očekávané u každého — rozdíly: '
    || coalesce((select string_agg(format('%L → %s', vstup, coalesce(app.dodavatel_normalizovat_nazev(vstup), 'NULL')), '; ')
                   from k115_nazvy where app.dodavatel_normalizovat_nazev(vstup) is distinct from nazev), 'žádné'),
  not exists (select 1 from k115_nazvy where app.dodavatel_normalizovat_nazev(vstup) is distinct from nazev));
-- Rozložený zápis (NFD — háček jako samostatný znak, tak chodí z části PDF).
select pg_temp.check('název v rozloženém zápisu (NFD) = tentýž dodavatel jako složený — naměřeno: '
    || coalesce(app.dodavatel_normalizovat_nazev(U&'C\030CEZ Prodej, a.s.'), 'NULL'),
  app.dodavatel_normalizovat_nazev(U&'C\030CEZ Prodej, a.s.') = 'cez prodej');
select pg_temp.check('název NULL → NULL, žádná chyba',
  app.dodavatel_normalizovat_nazev(null) is null);

-- Klíč dodavatele (jedna definice). Firma A má IČO 21249946.
select pg_temp.check('klíč: platné IČO cizí firmy → ico:',
  app.dodavatel_klic(:'firma', ' 123 456 79', 'Krok115 Pivovar s.r.o.') = 'ico:12345679');
select pg_temp.check('klíč: vlastní IČO firmy → název, ne IČO',
  app.dodavatel_klic(:'firma', 'CZ21249946', 'Krok115 Řeznictví Dvořák s.r.o.') = 'nazev:krok115 reznictvi dvorak');
select pg_temp.check('klíč: bez IČO → název (doklad bez IČO není chyba)',
  app.dodavatel_klic(:'firma', null, 'Krok115 Pekárna Novák s. r. o.') = 'nazev:krok115 pekarna novak'
  and app.dodavatel_klic(:'firma', '', 'Krok115 Pekárna Novák') = 'nazev:krok115 pekarna novak');
select pg_temp.check('klíč: neplatné IČO (kontrolní číslice) → název',
  app.dodavatel_klic(:'firma', '12345678', 'Krok115 Neplatný') = 'nazev:krok115 neplatny');
select pg_temp.check('klíč: bez IČO i názvu → NULL',
  app.dodavatel_klic(:'firma', null, '') is null and app.dodavatel_klic(:'firma', '', 's.r.o.') is null);
select pg_temp.check('klíč: firma s prázdným tenants.ico — IČO 21249946 je obyčejné IČO dodavatele',
  app.dodavatel_klic(:'firma_c', '21249946', 'Krok115 Kdokoli') = 'ico:21249946');


\echo ''
\echo '== 2. Výchozí sada kategorií ============================================='

create temp table k115_sada (skupina text, nazev text, cogs text, ucet text, poradi integer);
insert into k115_sada values
  ('Suroviny a zboží',   'Potraviny a suroviny',                'jidlo', '501',  10),
  ('Suroviny a zboží',   'Nealko nápoje',                       'napoj', '504',  20),
  ('Suroviny a zboží',   'Pivo',                                'napoj', '504',  30),
  ('Suroviny a zboží',   'Víno',                                'napoj', '504',  40),
  ('Suroviny a zboží',   'Lihoviny',                            'napoj', '504',  50),
  ('Suroviny a zboží',   'Káva a čaj',                          'napoj', '501',  60),
  ('Provozní materiál',  'Obaly a jednorázové nádobí',          'ne',    '501', 110),
  ('Provozní materiál',  'Čisticí a hygienické prostředky',     'ne',    '501', 120),
  ('Provozní materiál',  'Drobné vybavení a nádobí',            'ne',    '501', 130),
  ('Prostory a energie', 'Nájem',                               'ne',    '518', 210),
  ('Prostory a energie', 'Energie a voda',                      'ne',    '502', 220),
  ('Prostory a energie', 'Odpad',                               'ne',    '518', 230),
  ('Služby',             'Opravy a údržba',                     'ne',    '511', 310),
  ('Služby',             'Účetnictví a poradenství',            'ne',    '518', 320),
  ('Služby',             'Software, telefon a internet',        'ne',    '518', 330),
  ('Služby',             'Platební a bankovní poplatky',        'ne',    '568', 340),
  ('Služby',             'Pojištění',                           'ne',    '548', 350),
  ('Služby',             'Úklid a praní',                       'ne',    '518', 360),
  ('Služby',             'Marketing a reklama',                 'ne',    '518', 370),
  ('Lidé',               'Mzdy a odvody',                       'ne',    '521', 410),
  ('Lidé',               'Personál přes agenturu a externisté', 'ne',    '518', 420),
  ('Ostatní',            'Ostatní',                             'ne',    '548', 510);

select pg_temp.check('výchozí sada nové firmy A přesně podle zadání (skupina, název, cogs, účet, pořadí) — navíc/chybí: '
    || coalesce((select string_agg(x.nazev, ', ') from (
         (select skupina, nazev, cogs, ucet, poradi from public.nakladove_kategorie where tenant_id = :'firma'
          except select * from k115_sada)
         union all
         (select * from k115_sada
          except select skupina, nazev, cogs, ucet, poradi from public.nakladove_kategorie where tenant_id = :'firma')) x), 'nic'),
  not exists (select skupina, nazev, cogs, ucet, poradi from public.nakladove_kategorie where tenant_id = :'firma'
              except select * from k115_sada)
  and not exists (select * from k115_sada
                  except select skupina, nazev, cogs, ucet, poradi from public.nakladove_kategorie where tenant_id = :'firma'));
select pg_temp.check('výchozí sada: 22 aktivních, každá s vlastním kódem',
  (select count(*) from public.nakladove_kategorie where tenant_id = :'firma' and aktivni and kod is not null) = 22
  and (select count(distinct kod) from public.nakladove_kategorie where tenant_id = :'firma') = 22);
select pg_temp.check('výchozí sadu dostala každá nová firma — i C, D (bez Finance), B a E — naměřeno: '
    || (select string_agg(t.name || '=' || (select count(*) from public.nakladove_kategorie k where k.tenant_id = t.id), ', ' order by t.name)
          from public.tenants t where t.id in (:'firma_b', :'firma_c', :'firma_d', :'firma_e')),
  (select bool_and((select count(*) from public.nakladove_kategorie k where k.tenant_id = t.id) = 22)
     from public.tenants t where t.id in (:'firma_b', :'firma_c', :'firma_d', :'firma_e')));
select pg_temp.check('založení sady v auditu: 22 záznamů nakladova_kategorie.insert u firmy A',
  (select count(*) from public.audit_log where tenant_id = :'firma' and action = 'nakladova_kategorie.insert') = 22);
select app.nakladove_kategorie_zaklad(:'firma');
select pg_temp.check('opakované založení sady nic nezdvojí',
  (select count(*) from public.nakladove_kategorie where tenant_id = :'firma') = 22);


\echo ''
\echo '== 3. Číselník: kdo smí co ==============================================='

set role authenticated;

-- Filip: Finance čtení + správa za celou firmu.
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('správa financí přidá vlastní kategorii (jen sloupce formuláře)',
  pg_temp.projde(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev, cogs, ucet, poradi)
                           values (%L, 'Suroviny a zboží', 'Krok115 Dezerty', 'jidlo', '501', 15)$s$, :'firma')));
reset role;
select id as k_dezerty from public.nakladove_kategorie where tenant_id = :'firma' and nazev = 'Krok115 Dezerty' \gset
set role authenticated;
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('správa financí kategorii přejmenuje, přesune do skupiny, změní cogs, účet i pořadí: 1 řádek',
  pg_temp.zmeneno(format($s$update public.nakladove_kategorie
                               set nazev = 'Krok115 Dezerty a zmrzlina', skupina = 'Krok115 Cukrárna', cogs = 'napoj',
                                   ucet = null, poradi = 16
                             where id = %L$s$, :'k_dezerty')) = 1);
select pg_temp.check('správa financí: druhá aktivní kategorie téhož názvu ne (23505, i jinou velikostí písmen)',
  pg_temp.spadne_hlaskou(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev)
                                  values (%L, 'Ostatní', ' krok115 DEZERTY a zmrzlina ')$s$, :'firma'), '23505', ''));
select pg_temp.check('správa financí kategorii vypne; pak jde založit novou téhož názvu',
  pg_temp.zmeneno(format('update public.nakladove_kategorie set aktivni = false where id = %L', :'k_dezerty')) = 1
  and pg_temp.projde(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev)
                              values (%L, 'Krok115 Cukrárna', 'Krok115 Dezerty a zmrzlina')$s$, :'firma')));
select pg_temp.check('neplatné cogs neprojde (CHECK)',
  pg_temp.spadne_hlaskou(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev, cogs)
                                  values (%L, 'Ostatní', 'Krok115 Špatné cogs', 'maso')$s$, :'firma'), '23514', ''));
select pg_temp.check('správa financí nezapíše kód kategorie (sloupcový grant): 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev, kod)
                                  values (%L, 'Ostatní', 'Krok115 S kódem', 'pivo_dva')$s$, :'firma'), '42501', 'permission denied'));
select pg_temp.check('správa financí nezmění kód ani firmu kategorie (sloupcový grant): 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format('update public.nakladove_kategorie set kod = %L where id = %L', 'jine', :'k_dezerty'),
    '42501', 'permission denied')
  and pg_temp.spadne_hlaskou(format('update public.nakladove_kategorie set tenant_id = %L where id = %L', :'firma_b', :'k_dezerty'),
    '42501', 'permission denied'));
select pg_temp.check('správa financí A nezaloží kategorii firmě B (RLS): 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev)
                                  values (%L, 'Ostatní', 'Krok115 Podvrh do B')$s$, :'firma_b'), '42501', ''));
select pg_temp.check('správa financí smaže nepoužitou kategorii: 1 řádek',
  pg_temp.zmeneno(format('delete from public.nakladove_kategorie where id = %L', :'k_dezerty')) = 1);

-- Klára: jen čtení Faktur.
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('čtenář Faktur kategorie firmy vidí (u faktur a v přehledu)',
  (select count(*) from public.nakladove_kategorie where tenant_id = :'firma') >= 22);
select pg_temp.check('čtenář Faktur kategorii nezaloží: 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev)
                                  values (%L, 'Ostatní', 'Krok115 Od čtenáře')$s$, :'firma'), '42501', ''));
select pg_temp.check('čtenář Faktur kategorii nepřejmenuje ani nesmaže: 0 řádků — ověří CI',
  pg_temp.zmeneno(format('update public.nakladove_kategorie set nazev = %L where id = %L', 'Krok115 Přepsáno', :'k_pivo')) = 0
  and pg_temp.zmeneno(format('delete from public.nakladove_kategorie where id = %L', :'k_ostatni')) = 0);
select pg_temp.check('čtenář Faktur výchozí kategorii dodavatele přímo nezapíše (bez grantu): 42501 — ověří CI',
  pg_temp.spadne_hlaskou(format($s$insert into public.dodavatel_kategorie (tenant_id, klic, kategorie)
                                  values (%L, 'ico:12345679', %L)$s$, :'firma', :'k_pivo'), '42501', ''));

-- Bohdan: cizí firma.
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('cizí firma kategorie firmy A nevidí — ověří CI',
  (select count(*) from public.nakladove_kategorie where tenant_id = :'firma') = 0);
select pg_temp.check('cizí firma kategorii firmy A nepřejmenuje: 0 řádků — ověří CI',
  pg_temp.zmeneno(format('update public.nakladove_kategorie set nazev = %L where id = %L', 'Krok115 Cizí', :'k_pivo')) = 0);

reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('úprava číselníku v auditu: nakladova_kategorie.update s novým názvem',
  exists (select 1 from public.audit_log
           where tenant_id = :'firma' and action = 'nakladova_kategorie.update'
             and entity_id = :'k_dezerty' and after ->> 'nazev' = 'Krok115 Dezerty a zmrzlina'));
select pg_temp.check('kategorie Pivo zůstala beze změny',
  (select nazev || '/' || aktivni from public.nakladove_kategorie where id = :'k_pivo') = 'Pivo/true');


\echo ''
\echo '== 4. Přímý zápis faktury a zkouška 11 ====================================='

-- Hlídač kategorie musí běžet PŘED návrhem (spouště téže chvíle běží
-- podle jména), jinak by přihlášenému vynuloval i návrh. Kontroluje se
-- jen tahle dvojice podle funkcí — cizí spouště na fakturách (souběžné
-- kroky) ji nerozbijí. Stojí před první zkouškou chování, ať přejmenovaná
-- spoušť shodí právě ji.
select pg_temp.check('pořadí spouští při vložení: hlídač kategorie běží před návrhem — jen tahle dvojice, cizí spouště nevadí',
  coalesce((select count(*) = 1 and bool_and(h.tgname::text collate "C" < n.tgname::text collate "C")
              from pg_trigger h
              join pg_trigger n on n.tgrelid = h.tgrelid
             where h.tgrelid = 'public.faktury'::regclass
               and h.tgfoid = 'app.faktury_kategorie_hlida()'::regprocedure
               and n.tgfoid = 'app.faktury_kategorie_navrh()'::regprocedure), false));

-- Zkouška 11: živé tvary faktur (stav s předponou duplicity, ruční
-- kontrola, upomínka, prázdná měna) projdou jako služba a zůstanou
-- beze změny až do konce scénáře.
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Živý tvar 1', null, 'K115-Z1', 1000, 'CZK', null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as z1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Živý tvar 2', '12345678', 'K115-Z2', 2000, 'CZK', null,
  'Nutná ruční kontrola (nečitelný doklad)') as z2 \gset
select pg_temp.faktura(:'firma', 'Krok115 Živý tvar 3', null, 'K115-Z3', 3000, 'CZK', '2026-10-01',
  'Upomínka - zkontrolovat') as z3 \gset
select pg_temp.faktura(:'firma', 'Krok115 Živý tvar 4', '', 'K115-Z4', 0, '', null) as z4 \gset
reset role;
update public.faktury set duplicita = true where id = :'z1';
update public.faktury set ke_kontrole = true where id = :'z2';

create temp table k115_zive as
select id, stav, mena, castka_haleru, duplicita, ke_kontrole, dodavatel, dodavatel_ico, kategorie, kategorie_navrh
  from public.faktury where id in (:'z1', :'z2', :'z3', :'z4');

select pg_temp.check('zkouška 11: živé tvary prošly a uložily se tak, jak přišly',
  (select string_agg(stav || '|' || mena || '|' || castka_haleru, ';' order by castka_haleru) from k115_zive)
    = 'Ke kontrole úhrady||0;Duplicitní - zkontrolovat (Ke kontrole úhrady)|CZK|1000;Nutná ruční kontrola (nečitelný doklad)|CZK|2000;Upomínka - zkontrolovat|CZK|3000');
select pg_temp.check('zkouška 11: prázdná měna zůstala prázdná, bez kategorie i návrhu',
  (select mena from k115_zive where id = :'z4') = ''
  and not exists (select 1 from k115_zive where kategorie is not null or kategorie_navrh is not null));

-- Přímý zápis přihlášené majitelky (REST): kategorie i návrh ze svého
-- řádku nenastaví — spoušť je vynuluje.
-- Krok 4: přihlášený zakládá fakturu jen jako „Ke schválení" (schválený stav
-- odmítne spoušť faktury_hlida_uhradu), proto tenhle stav.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.faktura(:'firma', 'Krok115 Přímý zápis s.r.o.', '88888886', 'K115-P1', 1000, 'CZK', null,
  'Ke schválení', :'k_pivo', :'k_vino') as f_primy \gset
reset role;
select pg_temp.check('přímý insert pod přihlášeným: kategorie i návrh vynulované',
  pg_temp.kat(:'f_primy') = '-/-');
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('přímý insert pod přihlášeným s kategorií cizí firmy: projde, kategorie vynulovaná',
  pg_temp.projde(format('select pg_temp.faktura(%L, %L, null, %L, 1000, %L, null, %L, %L, %L)',
    :'firma', 'Krok115 Přímý cizí', 'K115-P2', 'CZK', 'Ke schválení', :'kb_pivo', :'kb_pivo')));
select pg_temp.check('přímý UPDATE kategorie pod přihlášeným: 42501 (sloupcový grant) — ověří CI',
  pg_temp.spadne_hlaskou(format('update public.faktury set kategorie = %L where id = %L', :'k_pivo', :'f_primy'),
    '42501', 'permission denied'));
select pg_temp.check('přímý UPDATE návrhu kategorie pod přihlášeným: 42501 (sloupcový grant) — ověří CI',
  pg_temp.spadne_hlaskou(format('update public.faktury set kategorie_navrh = %L where id = %L', :'k_pivo', :'f_primy'),
    '42501', 'permission denied'));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po pokusech přímým zápisem faktura dál bez kategorie',
  pg_temp.kat(:'f_primy') = '-/-'
  and (select pg_temp.kat(f.id) from public.faktury f where f.tenant_id = :'firma' and f.cislo_faktury = 'K115-P2') = '-/-');

-- Služba (příjem) smí kategorii nastavit, ale jen kategorii své firmy.
set role service_role;
select pg_temp.check('služba: kategorie cizí firmy neprojde ani při vložení (složený cizí klíč, 23503)',
  pg_temp.spadne_hlaskou(format('select pg_temp.faktura(%L, %L, null, %L, 1000, %L, null, %L, %L)',
    :'firma', 'Krok115 Služba cizí', 'K115-S1', 'CZK', 'Ke kontrole úhrady', :'kb_pivo'), '23503', ''));
select pg_temp.check('služba: návrh z kategorie cizí firmy neprojde (23503)',
  pg_temp.spadne_hlaskou(format('select pg_temp.faktura(%L, %L, null, %L, 1000, %L, null, %L, null, %L)',
    :'firma', 'Krok115 Služba cizí návrh', 'K115-S2', 'CZK', 'Ke kontrole úhrady', :'kb_pivo'), '23503', ''));
reset role;
select pg_temp.check('vlastník databáze: kategorie cizí firmy ani úpravou (23503)',
  pg_temp.spadne_hlaskou(format('update public.faktury set kategorie = %L where id = %L', :'kb_pivo', :'f_primy'),
    '23503', ''));


\echo ''
\echo '== 5. Ruční zařazení faktury (RPC) ========================================'

set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Ruční s.r.o.', '44444443', 'K115-R1') as f_ruc \gset
select pg_temp.faktura(:'firma_b', 'Krok115 Cizí faktura', null, 'K115-B1') as f_cizi \gset
reset role;

set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('správce Faktur zařadí fakturu do kategorie',
  pg_temp.projde(format('select public.nastavit_kategorii_faktury(%L, %L, %L)', :'firma', :'f_ruc', :'k_ostatni')));
select pg_temp.check('správce Faktur: kategorie cizí firmy ne',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_faktury(%L, %L, %L)', :'firma', :'f_ruc', :'kb_pivo'),
    '23514', 'Kategorie nepatří této firmě'));
select pg_temp.check('správce Faktur: faktura cizí firmy ne',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_faktury(%L, %L, %L)', :'firma', :'f_cizi', :'k_ostatni'),
    '23514', 'Faktura nepatří této firmě'));
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('čtenář Faktur nezařadí: 42501',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_faktury(%L, %L, %L)', :'firma', :'f_ruc', :'k_pivo'),
    '42501', 'Nemáte oprávnění'));
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('správa financí bez Faktur nezařadí: 42501',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_faktury(%L, %L, %L)', :'firma', :'f_ruc', :'k_pivo'),
    '42501', 'Nemáte oprávnění'));
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('cizí majitel fakturu firmy A nezařadí: 42501',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_faktury(%L, %L, %L)', :'firma', :'f_ruc', :'k_pivo'),
    '42501', 'Nemáte oprávnění'));
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('po odmítnutých pokusech má faktura pořád kategorii Ostatní, bez návrhu',
  pg_temp.kat(:'f_ruc') = :'k_ostatni' || '/-');
select pg_temp.check('zařazení v auditu: faktura.update s kategorií před a po, kdo to byl',
  exists (select 1 from public.audit_log
           where tenant_id = :'firma' and action = 'faktura.update' and entity_id = :'f_ruc'
             and after ->> 'kategorie' = :'k_ostatni' and before ? 'kategorie' and before ->> 'kategorie' is null
             and actor_id = :'spr_fak'));

set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('majitelka zařazení zruší (NULL)',
  pg_temp.projde(format('select public.nastavit_kategorii_faktury(%L, %L, null)', :'firma', :'f_ruc')));
reset role;
select pg_temp.check('po zrušení faktura bez kategorie',
  pg_temp.kat(:'f_ruc') = '-/-');


\echo ''
\echo '== 6. Výchozí kategorie dodavatele a návrh při vložení ====================='

-- Faktury pivovaru PŘED potvrzením: bez návrhu.
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Pivovar s.r.o.', '12345679', 'K115-PV1') as f_p1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Pivovar s.r.o.', '12345679', 'K115-PV2') as f_p2 \gset
reset role;
select pg_temp.check('před potvrzením: faktury pivovaru bez kategorie i návrhu',
  pg_temp.kat(:'f_p1') = '-/-' and pg_temp.kat(:'f_p2') = '-/-');

set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('správce Faktur (ne majitel) výchozí kategorii dodavatele nepotvrdí: 42501',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:12345679', :'k_pivo'),
    '42501', 'potvrzuje majitel'));
select pg_temp.check('správce Faktur: smi_potvrdit_kategorii_dodavatele = false',
  not public.smi_potvrdit_kategorii_dodavatele(:'firma'));
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('cizí majitel výchozí kategorii dodavatele firmy A nepotvrdí: 42501',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:12345679', :'kb_pivo'),
    '42501', 'potvrzuje majitel'));
select set_config('test.user_id', :'maj', false);
select pg_temp.check('majitelka firmy bez modulu Finance nepotvrdí: 42501',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, (select id from public.nakladove_kategorie where tenant_id = %L and kod = %L))',
    :'firma_d', 'ico:12345679', :'firma_d', 'pivo'), '42501', 'potvrzuje majitel'));
select pg_temp.check('majitelka: smi_potvrdit_kategorii_dodavatele = true',
  public.smi_potvrdit_kategorii_dodavatele(:'firma'));
select pg_temp.check('majitelka potvrdí pivovar (IČO) → Pivo',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:12345679', :'k_pivo')));
select pg_temp.check('majitelka: vlastní IČO firmy jako klíč ne',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:21249946', :'k_pivo'),
    '23514', 'IČO vaší firmy'));
select pg_temp.check('majitelka: neplatné IČO jako klíč ne',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:12345678', :'k_pivo'),
    '23514', 'Neplatné IČO'));
select pg_temp.check('majitelka: nenormalizovaný název, nesmysl ani NULL jako klíč ne',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:Krok115 Pekárna', :'k_pivo'),
    '23514', 'Neplatný klíč')
  and pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'pivovar', :'k_pivo'),
    '23514', 'Neplatný klíč')
  and pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, null, %L)', :'firma', :'k_pivo'),
    '23514', 'Neplatný klíč'));
select pg_temp.check('majitelka: kategorie cizí firmy ne',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:44444443', :'kb_pivo'),
    '23514', 'Kategorie nepatří této firmě'));
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('výchozí kategorie pivovaru uložená, potvrdila majitelka, v auditu',
  exists (select 1 from public.dodavatel_kategorie
           where tenant_id = :'firma' and klic = 'ico:12345679' and kategorie = :'k_pivo' and potvrdil = :'maj')
  and exists (select 1 from public.audit_log
               where tenant_id = :'firma' and action = 'dodavatel_kategorie.insert'
                 and after ->> 'klic' = 'ico:12345679' and actor_id = :'maj'));
select pg_temp.check('potvrzení existující faktury nezařadí — ani jim nedá návrh',
  pg_temp.kat(:'f_p1') = '-/-' and pg_temp.kat(:'f_p2') = '-/-');

-- Kdo výchozí kategorie dodavatelů vidí (RLS): čtenář Faktur ano,
-- cizí majitel ne.
set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('čtenář Faktur výchozí kategorii pivovaru vidí',
  exists (select 1 from public.dodavatel_kategorie where tenant_id = :'firma' and klic = 'ico:12345679'));
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('cizí firma výchozí kategorie dodavatelů firmy A nevidí — ověří CI',
  not exists (select 1 from public.dodavatel_kategorie where tenant_id = :'firma'));
reset role;
select set_config('test.user_id', '', false);

-- Nové faktury pivovaru: návrh ano, kategorie ne.
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Pivovar s.r.o.', '12345679', 'K115-PV3') as f_p3 \gset
select pg_temp.faktura(:'firma', 'KROK115 PIVOVAR, a.s.', 'CZ 123 456 79', 'K115-PV4') as f_p4 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.faktura(:'firma', 'Krok115 Pivovar s.r.o.', '12345679', 'K115-PV5',
  p_stav => 'Ke schválení') as f_p5 \gset
-- Krok 4: přihlášený zakládá jen „Ke schválení" a schválí majitelka
-- (schvalit_fakturu) — tak jde faktura zapsaná v appce do nákladů a počítá
-- se v přehledu a hromadném zařazení níž stejně jako před krokem 4.
select public.schvalit_fakturu(:'firma', :'f_p5') as schv_p5 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('faktura zapsaná přihlášeným: „Ke schválení", majitelka ji schválí („Ke kontrole úhrady", krok 4) — naměřeno: ' || :'schv_p5',
  :'schv_p5' = 'Ke kontrole úhrady'
  and (select stav from public.faktury where id = :'f_p5') = 'Ke kontrole úhrady');
select pg_temp.check('nová faktura potvrzeného dodavatele: návrh Pivo, kategorie NE (návrh se nepromítne bez potvrzení)',
  pg_temp.kat(:'f_p3') = '-/' || :'k_pivo');
select pg_temp.check('IČO v jiném zápisu (CZ, mezery), název velkými a s formou za čárkou: tentýž dodavatel, návrh Pivo',
  pg_temp.kat(:'f_p4') = '-/' || :'k_pivo');
select pg_temp.check('návrh dostane i faktura zapsaná přihlášeným (spoušť pro všechny role)',
  pg_temp.kat(:'f_p5') = '-/' || :'k_pivo');

-- Doklady BEZ IČO: dodavatel podle normalizovaného názvu, jiný název
-- nic nezdědí.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('majitelka potvrdí pekárnu bez IČO (název) → Potraviny',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:krok115 pekarna novak', :'k_potraviny')));
reset role;
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Pekárna Novák s. r. o.', null, 'K115-BN1') as f_bez1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Pekárna Novák, Brno', '', 'K115-BN2') as f_bez2 \gset
select pg_temp.faktura(:'firma', 'Krok115 Pekárna Nováková', null, 'K115-BN3') as f_bez3 \gset
reset role;
select pg_temp.check('doklad bez IČO: návrh podle názvu (i s adresou za čárkou a prázdným IČO)',
  pg_temp.kat(:'f_bez1') = '-/' || :'k_potraviny' and pg_temp.kat(:'f_bez2') = '-/' || :'k_potraviny');
select pg_temp.check('doklad bez IČO s jiným názvem nic nezdědí',
  pg_temp.kat(:'f_bez3') = '-/-');

-- Vlastní IČO firmy na dokladech dvou různých dodavatelů: každý svůj.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('majitelka potvrdí řeznictví a vinotéku podle názvu',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:krok115 reznictvi dvorak', :'k_potraviny'))
  and pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:krok115 vinoteka mala', :'k_vino')));
reset role;
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Řeznictví Dvořák s.r.o.', '21249946', 'K115-V1') as f_v1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Vinotéka Malá', 'CZ21249946', 'K115-V2') as f_v2 \gset
reset role;
select pg_temp.check('vlastní IČO: dva dodavatelé pod IČO firmy nezdědí stejnou kategorii',
  pg_temp.kat(:'f_v1') = '-/' || :'k_potraviny' and pg_temp.kat(:'f_v2') = '-/' || :'k_vino');

-- Sporné IČO: dokud je pod IČO jeden název, platí IČO. Jakmile přijde
-- druhý název, IČO se nepoužije k ničemu automatickému.
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Alfa Trade s.r.o.', '22222227', 'K115-ST1') as f_s1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('majitelka potvrdí Alfa Trade podle IČO (zatím jediný název) → Nealko',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:22222227', :'k_nealko')));
reset role;
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Alfa Trade s.r.o.', '22222227', 'K115-ST2') as f_s2 \gset
select pg_temp.faktura(:'firma', 'Krok115 Beta Gastro s.r.o.', '22222227', 'K115-ST3') as f_s3 \gset
select pg_temp.faktura(:'firma', 'Krok115 Alfa Trade s.r.o.', '22222227', 'K115-ST4') as f_s4 \gset
reset role;
select pg_temp.check('dokud je pod IČO jediný název: návrh podle IČO',
  pg_temp.kat(:'f_s2') = '-/' || :'k_nealko');
select pg_temp.check('sporné IČO: druhý dodavatel pod stejným IČO kategorii prvního nezdědí',
  pg_temp.kat(:'f_s3') = '-/-');
select pg_temp.check('sporné IČO: ani další faktura prvního dodavatele už podle IČO návrh nedostane',
  pg_temp.kat(:'f_s4') = '-/-');
select pg_temp.check('sporné IČO: klíč obou je název',
  app.dodavatel_klic(:'firma', '22222227', 'Krok115 Alfa Trade s.r.o.') = 'nazev:krok115 alfa trade'
  and app.dodavatel_klic(:'firma', '22222227', 'Krok115 Beta Gastro s.r.o.') = 'nazev:krok115 beta gastro');
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('majitelka: sporné IČO jako klíč už potvrdit nejde',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:22222227', :'k_nealko'),
    '23514', 'víc různých dodavatelů'));

-- Firma C s PRÁZDNÝM tenants.ico: dva dodavatelé pod jedním IČO (třeba
-- naše vlastní, jen ho firma nemá vyplněné) — sporné IČO je chytí.
reset role;
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok115 Gama s.r.o.', '33333335', 'K115-C1') as f_c1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('firma C: majitelka potvrdí Gama podle IČO → Pivo',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma_c', 'ico:33333335', :'kc_pivo')));
reset role;
set role service_role;
select pg_temp.faktura(:'firma_c', 'Krok115 Delta s.r.o.', '33333335', 'K115-C2') as f_c2 \gset
reset role;
select pg_temp.check('prázdné tenants.ico: druhý dodavatel pod týmž IČO kategorii prvního nezdědí',
  pg_temp.kat(:'f_c2') = '-/-');

-- Firma B s NEPLATNÝM tenants.ico (neprojde kontrolní číslicí — tak je
-- to dnes v ostré databázi): bere se jako prázdné. Platné IČO pod ním
-- je pak obyčejné IČO dodavatele, dokud pod ním nepřijde druhý název.
update public.tenants set ico = '12345678' where id = :'firma_b';
select pg_temp.check('neplatné tenants.ico: vlastní IČO firmy = žádné, jako prázdné — naměřeno: '
    || coalesce(app.dodavatel_ico_firmy(:'firma_b'), 'NULL'),
  app.dodavatel_ico_firmy(:'firma_b') is null
  and app.dodavatel_ico_firmy(:'firma') = '21249946');
set role service_role;
select pg_temp.faktura(:'firma_b', 'Krok115 Epsilon s.r.o.', '21249946', 'K115-NB1') as f_nb1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('firma B: majitel potvrdí Epsilon podle IČO → Pivo',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma_b', 'ico:21249946', :'kb_pivo')));
reset role;
set role service_role;
select pg_temp.faktura(:'firma_b', 'Krok115 Epsilon s.r.o.', '21249946', 'K115-NB2') as f_nb2 \gset
select pg_temp.faktura(:'firma_b', 'Krok115 Zeta s.r.o.', '21249946', 'K115-NB3') as f_nb3 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('neplatné tenants.ico: dokud je pod IČO jediný název, návrh podle IČO',
  pg_temp.kat(:'f_nb2') = '-/' || :'kb_pivo');
select pg_temp.check('neplatné tenants.ico: druhý dodavatel pod týmž IČO kategorii prvního nezdědí',
  pg_temp.kat(:'f_nb3') = '-/-');

-- Vypnutá kategorie se nenabízí.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('majitelka potvrdí dodavatele obalů → Obaly',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:55555551', :'k_obaly')));
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('správa financí Obaly vypne',
  pg_temp.zmeneno(format('update public.nakladove_kategorie set aktivni = false where id = %L', :'k_obaly')) = 1);
select set_config('test.user_id', :'maj', false);
select pg_temp.check('vypnutou kategorii nejde potvrdit dodavateli',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:66666660', :'k_obaly'),
    '23514', 'je vypnutá'));
select pg_temp.check('vypnutou kategorii nejde dát faktuře',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_faktury(%L, %L, %L)', :'firma', :'f_ruc', :'k_obaly'),
    '23514', 'je vypnutá'));
reset role;
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Obaly s.r.o.', '55555551', 'K115-OB1') as f_ob1 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('dodavatel s vypnutou výchozí kategorií: nová faktura bez návrhu',
  pg_temp.kat(:'f_ob1') = '-/-');


\echo ''
\echo '== 7. Přehled dodavatelů (suchý běh) a hromadné zařazení =================='

-- Ondřej ručně zařadí jednu fakturu pivovaru jinam — hromadné zařazení
-- na ni nesmí sáhnout.
set role authenticated;
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('příprava: jedna faktura pivovaru ručně do Ostatní',
  pg_temp.projde(format('select public.nastavit_kategorii_faktury(%L, %L, %L)', :'firma', :'f_p2', :'k_ostatni')));

select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('přehled dodavatelů: pivovar — 5 faktur, 4 bez kategorie, 4 k zařazení, 3 s návrhem, výchozí Pivo, nejčastější název',
  coalesce((select d.pocet || '/' || d.bez_kategorie || '/' || d.k_zarazeni || '/' || d.s_navrhem || '/' || (d.kategorie_vychozi = :'k_pivo')
                   || '/' || d.nazev || '/' || d.ico
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'ico:12345679'), '(nic)')
    = '5/4/4/3/true/Krok115 Pivovar s.r.o./12345679');
select pg_temp.check('přehled dodavatelů: Alfa Trade pod sporným IČO — klíč název, upozornění sporné',
  coalesce((select d.ico || '/' || d.ico_sporne || '/' || d.ico_vlastni || '/' || d.pocet
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 alfa trade'), '(nic)')
    = '22222227/true/false/3');
select pg_temp.check('přehled dodavatelů: řeznictví pod vlastním IČO — upozornění vlastní, ne sporné',
  coalesce((select d.ico || '/' || d.ico_sporne || '/' || d.ico_vlastni
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 reznictvi dvorak'), '(nic)')
    = '21249946/false/true');
select pg_temp.check('přehled dodavatelů: pekárna bez IČO — 2 faktury podle názvu, Nováková zvlášť',
  coalesce((select d.pocet || '/' || coalesce(d.ico, '-') from public.kategorie_dodavatelu(:'firma') d
             where d.klic = 'nazev:krok115 pekarna novak'), '(nic)') = '2/-'
  and coalesce((select d.pocet from public.kategorie_dodavatelu(:'firma') d
                 where d.klic = 'nazev:krok115 pekarna novakova'), 0) = 1);
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('přehled dodavatelů: správa financí bez Faktur 42501',
  pg_temp.spadne_hlaskou(format('select * from public.kategorie_dodavatelu(%L)', :'firma'), '42501', 'Nemáte oprávnění'));
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('přehled dodavatelů: cizí firma 42501',
  pg_temp.spadne_hlaskou(format('select * from public.kategorie_dodavatelu(%L)', :'firma'), '42501', 'Nemáte oprávnění'));

select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('hromadné zařazení: správce Faktur (ne majitel) 42501',
  pg_temp.spadne_hlaskou(format('select public.zaradit_faktury_dodavatele(%L, %L, 4, %L)', :'firma', 'ico:12345679',
    pg_temp.otisk(:'firma', 'ico:12345679')), '42501', 'zařazuje majitel'));
select set_config('test.user_id', :'maj', false);
select pg_temp.check('hromadné zařazení: jiný počet než suchý běh nic nezapíše',
  pg_temp.spadne_hlaskou(format('select public.zaradit_faktury_dodavatele(%L, %L, 5, %L)', :'firma', 'ico:12345679',
    pg_temp.otisk(:'firma', 'ico:12345679')), '23514', 'mezitím změnily (teď 4)'));
reset role;
select pg_temp.check('po odmítnutém zařazení faktury pivovaru pořád bez kategorie',
  pg_temp.kat(:'f_p1') = '-/-' and pg_temp.kat(:'f_p3') = '-/' || :'k_pivo');
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('hromadné zařazení: majitelka se správným počtem a otiskem — zařazeno 4',
  pg_temp.cislo(format('select public.zaradit_faktury_dodavatele(%L, %L, 4, %L)', :'firma', 'ico:12345679',
    pg_temp.otisk(:'firma', 'ico:12345679'))) = 4);
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('hromadné zařazení: faktury pivovaru bez kategorie teď Pivo (návrh zůstal)',
  pg_temp.kat(:'f_p1') = :'k_pivo' || '/-' and pg_temp.kat(:'f_p3') = :'k_pivo' || '/' || :'k_pivo'
  and pg_temp.kat(:'f_p4') = :'k_pivo' || '/' || :'k_pivo' and pg_temp.kat(:'f_p5') = :'k_pivo' || '/' || :'k_pivo');
select pg_temp.check('hromadné zařazení: ručně zařazenou fakturu nepřepsalo',
  pg_temp.kat(:'f_p2') = :'k_ostatni' || '/-');
select pg_temp.check('hromadné zařazení: faktur jiných dodavatelů se nedotklo',
  pg_temp.kat(:'f_s2') = '-/' || :'k_nealko' and pg_temp.kat(:'f_bez1') = '-/' || :'k_potraviny'
  and pg_temp.kat(:'f_primy') = '-/-');
select pg_temp.check('hromadné zařazení v auditu: faktury.kategorie_hromadne, 4 faktury, jednou',
  (select count(*) from public.audit_log
    where tenant_id = :'firma' and action = 'faktury.kategorie_hromadne' and entity_id = 'ico:12345679'
      and (after ->> 'faktur')::integer = 4 and after ->> 'kategorie' = :'k_pivo' and actor_id = :'maj') = 1);

set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('přehled po zařazení: pivovar 0 bez kategorie, 0 k zařazení, z historie Pivo (4×)',
  coalesce((select d.bez_kategorie || '/' || d.k_zarazeni || '/' || (d.kategorie_historie = :'k_pivo') || '/' || d.historie_pocet
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'ico:12345679'), '(nic)') = '0/0/true/4');
select set_config('test.user_id', :'maj', false);
select pg_temp.check('hromadné zařazení bez IČO (podle názvu): pekárna — 2 faktury',
  pg_temp.cislo(format('select public.zaradit_faktury_dodavatele(%L, %L, 2, %L)', :'firma', 'nazev:krok115 pekarna novak',
    pg_temp.otisk(:'firma', 'nazev:krok115 pekarna novak'))) = 2);
select pg_temp.check('hromadné zařazení: dodavatel bez potvrzené kategorie ne',
  pg_temp.spadne_hlaskou(format('select public.zaradit_faktury_dodavatele(%L, %L, 1, %L)', :'firma', 'nazev:krok115 pekarna novakova',
    pg_temp.otisk(:'firma', 'nazev:krok115 pekarna novakova')), '23514', 'nemá potvrzenou výchozí kategorii'));
select pg_temp.check('hromadné zařazení: výchozí kategorie pod sporným IČO nezařadí nic (0)',
  pg_temp.cislo(format('select public.zaradit_faktury_dodavatele(%L, %L, 0, %L)', :'firma', 'ico:22222227',
    pg_temp.otisk(:'firma', 'ico:22222227'))) = 0);
select pg_temp.check('firma C: výchozí kategorie pod IČO, které se stalo sporným, nezařadí nic (0)',
  pg_temp.cislo(format('select public.zaradit_faktury_dodavatele(%L, %L, 0, %L)', :'firma_c', 'ico:33333335',
    pg_temp.otisk(:'firma_c', 'ico:33333335'))) = 0);

-- Potvrzení pod IČO, které se mezitím stalo sporným (Alfa Trade → přišla
-- Beta Gastro): dnes nic nenavrhne, ale kdyby Beta Gastro zmizela
-- (oprava čtení, archiv), začne se zase navrhovat. Proto musí být vidět
-- a musí jít zrušit, i když nové potvrzení pod tím IČO nejde.
select pg_temp.check('přehled dodavatelů: výchozí kategorie pod IČO, které se stalo sporným, je vidět jako osiřelá, s názvem a upozorněním — naměřeno: '
    || coalesce((select d.osirela || '/' || d.ico_sporne || '/' || (d.kategorie_vychozi = :'k_nealko') || '/' || d.nazev || '/' || d.pocet
                   from public.kategorie_dodavatelu(:'firma') d where d.klic = 'ico:22222227'), '(nic)'),
  coalesce((select d.osirela || '/' || d.ico_sporne || '/' || (d.kategorie_vychozi = :'k_nealko') || '/' || d.nazev || '/' || d.pocet
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'ico:22222227'), '(nic)')
    = 'true/true/true/Krok115 Alfa Trade s.r.o./0');
select pg_temp.check('přehled dodavatelů: běžní dodavatelé osiřelí nejsou',
  coalesce((select bool_and(not d.osirela) from public.kategorie_dodavatelu(:'firma') d
             where d.klic in ('ico:12345679', 'nazev:krok115 pekarna novak', 'nazev:krok115 alfa trade')), false));
select pg_temp.check('zrušení výchozí kategorie: nesmyslný klíč ani tak ne',
  pg_temp.spadne_hlaskou(format('select public.nastavit_kategorii_dodavatele(%L, %L, null)', :'firma', 'pivovar'),
    '23514', 'Neplatný klíč'));
select pg_temp.check('majitelka zruší výchozí kategorii u IČO, které se mezitím stalo sporným',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, null)', :'firma', 'ico:22222227')));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po zrušení: osiřelé potvrzení sporného IČO je pryč, ostatní zůstala',
  not exists (select 1 from public.dodavatel_kategorie where tenant_id = :'firma' and klic = 'ico:22222227')
  and exists (select 1 from public.dodavatel_kategorie where tenant_id = :'firma' and klic = 'ico:12345679'));
select pg_temp.check('pekárna zařazená, Nováková ne; sporné IČO beze změny',
  pg_temp.kat(:'f_bez1') = :'k_potraviny' || '/' || :'k_potraviny'
  and pg_temp.kat(:'f_bez2') = :'k_potraviny' || '/' || :'k_potraviny'
  and pg_temp.kat(:'f_bez3') = '-/-'
  and pg_temp.kat(:'f_s1') = '-/-' and pg_temp.kat(:'f_s2') = '-/' || :'k_nealko'
  and pg_temp.kat(:'f_c1') = '-/-' and pg_temp.kat(:'f_c2') = '-/-');

-- Potvrzení podle NÁZVU, které dnešní faktury nemají. Kos měl paragon bez
-- IČO (klíč podle názvu) a fakturu s IČO (klíč podle IČO); majitelka
-- potvrdila název, paragon se pak smazal. Potvrzení podle názvu je bez
-- faktur, ale platí dál pro každý další doklad téhož názvu bez IČO —
-- přehled ho proto musí označit jinak než potvrzení pod sporným IČO.
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Kos s.r.o.', '77777778', 'K115-KOS1') as f_kos1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Kos', null, 'K115-KOSP1', 5000) as f_kosp1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('příprava: majitelka potvrdí Kose podle názvu, paragon bez IČO → Potraviny',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:krok115 kos', :'k_potraviny')));
-- Smazání jako tlačítko Smazat v aplikaci (přihlášená majitelka).
select pg_temp.check('příprava: majitelka smaže paragon Kose: 1 řádek',
  pg_temp.zmeneno(format('delete from public.faktury where tenant_id = %L and id = %L', :'firma', :'f_kosp1')) = 1);
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('přehled dodavatelů: výchozí kategorie podle názvu bez dnešních faktur je osiřelá bez IČO a bez upozornění na sporné či vlastní IČO, Kos pod IČO má vlastní řádek bez výchozí — naměřeno: '
    || coalesce((select d.osirela || '/' || coalesce(d.ico, '-') || '/' || d.ico_sporne || '/' || d.ico_vlastni
                        || '/' || (d.kategorie_vychozi = :'k_potraviny') || '/' || d.pocet
                   from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 kos'), '(nic)')
    || ' a ' || coalesce((select d.osirela || '/' || d.pocet || '/' || coalesce(d.kategorie_vychozi::text, '-')
                            from public.kategorie_dodavatelu(:'firma') d where d.klic = 'ico:77777778'), '(nic)'),
  coalesce((select d.osirela || '/' || coalesce(d.ico, '-') || '/' || d.ico_sporne || '/' || d.ico_vlastni
                   || '/' || (d.kategorie_vychozi = :'k_potraviny') || '/' || d.pocet
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 kos'), '(nic)')
    = 'true/-/false/false/true/0'
  and coalesce((select d.osirela || '/' || d.pocet || '/' || coalesce(d.kategorie_vychozi::text, '-')
                  from public.kategorie_dodavatelu(:'firma') d where d.klic = 'ico:77777778'), '(nic)')
    = 'false/1/-');
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Kos', null, 'K115-KOSP2', 5000) as f_kosp2 \gset
select pg_temp.faktura(:'firma', 'Krok115 Kos s.r.o.', '77777778', 'K115-KOS2') as f_kos2 \gset
reset role;
select pg_temp.check('osiřelé potvrzení podle názvu platí dál: nový paragon Kose bez IČO dostane návrh Potraviny, nová faktura s IČO ne',
  pg_temp.kat(:'f_kosp2') = '-/' || :'k_potraviny' and pg_temp.kat(:'f_kos2') = '-/-');

-- Potvrzení uložené podle dřívější normalizace názvu (krok 6 nebo
-- otázka 184 ji mohou změnit): klíč 'nazev:krok115 kos s r o' dnešní
-- normalizace nedá ('krok115 kos'). Nové potvrzení s ním neprojde, ale
-- zrušení musí — kontroluje se jen tvar klíče.
insert into public.dodavatel_kategorie (tenant_id, klic, kategorie)
values (:'firma', 'nazev:krok115 kos s r o', :'k_potraviny');
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('majitelka zruší výchozí kategorii s klíčem podle dřívější normalizace názvu, který dnešní normalizace nedá',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, null)', :'firma', 'nazev:krok115 kos s r o')));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('po zrušení: řádek s klíčem podle dřívější normalizace je pryč, potvrzení Kose podle názvu zůstalo',
  not exists (select 1 from public.dodavatel_kategorie where tenant_id = :'firma' and klic = 'nazev:krok115 kos s r o')
  and exists (select 1 from public.dodavatel_kategorie where tenant_id = :'firma' and klic = 'nazev:krok115 kos'));

-- Hromadné zařazení bere jen faktury, které se v nákladech počítají nebo
-- čekají jen na DUZP — tatáž definice jako přehled nákladů. Mlékárna bez
-- IČO: 2 obyčejné faktury, k tomu doklady ke kontrole (stav i příznak),
-- upomínka, duplicity (předpona i příznak), archiv, Ke schválení a
-- Odmítnuto. Dodavatel dokladu ke kontrole může být přečtený špatně.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('příprava: majitelka potvrdí mlékárnu bez IČO → Potraviny',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:krok115 mlekarna horak', :'k_potraviny')));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák s.r.o.', null, 'K115-M1') as f_m1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák', null, 'K115-M2', 100000, 'CZK', '2026-10-05') as f_m2 \gset
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák s.r.o.', null, 'K115-MK1', 100000, 'CZK', null,
  'Nutná ruční kontrola (nečitelný doklad)') as f_mk1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák s.r.o.', null, 'K115-MK2') as f_mk2 \gset
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák s.r.o.', null, 'K115-MU1', 100000, 'CZK', null,
  'Upomínka - zkontrolovat') as f_mu1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák s.r.o.', null, 'K115-MD1', 100000, 'CZK', null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as f_md1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák s.r.o.', null, 'K115-MD2') as f_md2 \gset
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák s.r.o.', null, 'K115-MA1') as f_ma1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák s.r.o.', null, 'K115-MS1', 100000, 'CZK', null,
  'Ke schválení') as f_ms1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák s.r.o.', null, 'K115-MO1', 100000, 'CZK', null,
  'Odmítnuto') as f_mo1 \gset
update public.faktury set ke_kontrole = true where id = :'f_mk2';
update public.faktury set duplicita = true where id = :'f_md2';
update public.faktury set archivovano = true where id = :'f_ma1';

set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('přehled dodavatelů: mlékárna — 10 faktur, všech 10 bez kategorie, k zařazení jen 2 obyčejné, obě s návrhem — naměřeno: '
    || coalesce((select d.pocet || '/' || d.bez_kategorie || '/' || d.k_zarazeni || '/' || d.s_navrhem
                   from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 mlekarna horak'), '(nic)'),
  coalesce((select d.pocet || '/' || d.bez_kategorie || '/' || d.k_zarazeni || '/' || d.s_navrhem
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 mlekarna horak'), '(nic)')
    = '10/10/2/2');
-- Z faktur bez kategorie do přehledu nákladů patří obyčejné M1, M2, oba
-- doklady ke kontrole a upomínka — duplicity, archiv, Ke schválení
-- a Odmítnuto ne. Podle toho výchozí pohled obrazovky pozná, u koho je co
-- potvrdit (dodavatelCekaNaRozhodnuti).
select pg_temp.check('přehled dodavatelů: mlékárna před zařazením — z 10 bez kategorie patří do nákladů 5 — naměřeno: '
    || coalesce((select d.bez_kategorie || '/' || d.bez_kategorie_v_nakladech
                   from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 mlekarna horak'), '(nic)'),
  coalesce((select d.bez_kategorie || '/' || d.bez_kategorie_v_nakladech
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 mlekarna horak'), '(nic)')
    = '10/5');
-- Otisk sady, kterou majitelka viděla (M1, M2). Pak se sada změní při
-- stejném počtu: M1 zařadí ručně správce Faktur, přibude M3.
select set_config('test.user_id', :'maj', false);
select pg_temp.otisk(:'firma', 'nazev:krok115 mlekarna horak') as otisk_m \gset
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('příprava: správce Faktur zařadí M1 ručně do Ostatní',
  pg_temp.projde(format('select public.nastavit_kategorii_faktury(%L, %L, %L)', :'firma', :'f_m1', :'k_ostatni')));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.faktura(:'firma', 'Krok115 Mlékárna Horák', null, 'K115-M3') as f_m3 \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('hromadné zařazení: stejný počet, jiná sada než suchý běh nic nezapíše',
  pg_temp.spadne_hlaskou(format('select public.zaradit_faktury_dodavatele(%L, %L, 2, %L)', :'firma', 'nazev:krok115 mlekarna horak',
    :'otisk_m'), '23514', 'mezitím změnily'));
reset role;
select pg_temp.check('po odmítnutém zařazení: M2 a M3 dál bez kategorie',
  pg_temp.kat(:'f_m2') = '-/' || :'k_potraviny' and pg_temp.kat(:'f_m3') = '-/' || :'k_potraviny');
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('hromadné zařazení mlékárny s novým otiskem: zařazeny 2',
  pg_temp.cislo(format('select public.zaradit_faktury_dodavatele(%L, %L, 2, %L)', :'firma', 'nazev:krok115 mlekarna horak',
    pg_temp.otisk(:'firma', 'nazev:krok115 mlekarna horak'))) = 2);
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('hromadné zařazení: doklady ke kontrole, upomínka, duplicity, archiv, Ke schválení a Odmítnuto bez kategorie; ručně zařazená beze změny — zařazené mimo M2 a M3: '
    || coalesce((select string_agg(f.cislo_faktury, ',' order by f.cislo_faktury) from public.faktury f
                  where f.id in (:'f_mk1', :'f_mk2', :'f_mu1', :'f_md1', :'f_md2', :'f_ma1', :'f_ms1', :'f_mo1')
                    and f.kategorie is not null), 'žádné'),
  pg_temp.kat(:'f_m2') = :'k_potraviny' || '/' || :'k_potraviny'
  and pg_temp.kat(:'f_m3') = :'k_potraviny' || '/' || :'k_potraviny'
  and pg_temp.kat(:'f_m1') = :'k_ostatni' || '/' || :'k_potraviny'
  and (select count(*) from public.faktury
        where id in (:'f_mk1', :'f_mk2', :'f_mu1', :'f_md1', :'f_md2', :'f_ma1', :'f_ms1', :'f_mo1')
          and kategorie is null) = 8);
-- Zařazené = počet minus bez kategorie (z toho počítá návrh z historie na
-- obrazovce): 3 zařazené M1, M2, M3 — ne 11 minus 0 k zařazení.
set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('přehled po zařazení mlékárny: 11 faktur, 8 bez kategorie, 0 k zařazení, z historie Potraviny 2× — naměřeno: '
    || coalesce((select d.pocet || '/' || d.bez_kategorie || '/' || d.k_zarazeni
                        || '/' || coalesce((d.kategorie_historie = :'k_potraviny')::text, 'žádná') || '/' || d.historie_pocet
                   from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 mlekarna horak'), '(nic)'),
  coalesce((select d.pocet || '/' || d.bez_kategorie || '/' || d.k_zarazeni
                   || '/' || coalesce((d.kategorie_historie = :'k_potraviny')::text, 'žádná') || '/' || d.historie_pocet
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 mlekarna horak'), '(nic)')
    = '11/8/0/true/2');
select pg_temp.check('přehled po zařazení mlékárny: z 8 bez kategorie patří do nákladů 3 — dva doklady ke kontrole a upomínka — naměřeno: '
    || coalesce((select d.bez_kategorie || '/' || d.bez_kategorie_v_nakladech
                   from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 mlekarna horak'), '(nic)'),
  coalesce((select d.bez_kategorie || '/' || d.bez_kategorie_v_nakladech
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 mlekarna horak'), '(nic)')
    = '8/3');
reset role;
select set_config('test.user_id', '', false);

-- Dodavatel, kterému po potvrzení a zařazení zbyla jen duplicita
-- a odmítnutá faktura bez kategorie: v nákladech nic, k zařazení nic —
-- ve výchozím pohledu obrazovky nesmí zůstat natrvalo.
select pg_temp.faktura(:'firma', 'Krok115 Dupl s.r.o.', null, 'K115-DU1') as f_du1 \gset
select pg_temp.faktura(:'firma', 'Krok115 Dupl s.r.o.', null, 'K115-DU2') as f_du2 \gset
select pg_temp.faktura(:'firma', 'Krok115 Dupl s.r.o.', null, 'K115-DU3', 100000, 'CZK', null,
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)') as f_du3 \gset
select pg_temp.faktura(:'firma', 'Krok115 Dupl s.r.o.', null, 'K115-DU4', 100000, 'CZK', null,
  'Odmítnuto') as f_du4 \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('příprava: majitelka potvrdí dodavatele Dupl → Potraviny',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:krok115 dupl', :'k_potraviny')));
select pg_temp.check('příprava: majitelka zařadí obě obyčejné faktury Dupl: 2',
  pg_temp.cislo(format('select public.zaradit_faktury_dodavatele(%L, %L, 2, %L)', :'firma', 'nazev:krok115 dupl',
    pg_temp.otisk(:'firma', 'nazev:krok115 dupl'))) = 2);
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('přehled dodavatelů: Dupl po zařazení — 4 faktury, 2 bez kategorie: duplicita a Odmítnuto, v nákladech 0, k zařazení 0 — naměřeno: '
    || coalesce((select d.pocet || '/' || d.bez_kategorie || '/' || d.bez_kategorie_v_nakladech || '/' || d.k_zarazeni
                   from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 dupl'), '(nic)'),
  coalesce((select d.pocet || '/' || d.bez_kategorie || '/' || d.bez_kategorie_v_nakladech || '/' || d.k_zarazeni
              from public.kategorie_dodavatelu(:'firma') d where d.klic = 'nazev:krok115 dupl'), '(nic)')
    = '4/2/0/0');
reset role;
select set_config('test.user_id', '', false);

-- Osiřelé potvrzení na VYPNUTOU kategorii nic nenavrhne — spoušť bere
-- jen aktivní kategorii, ať je klíč jakýkoli. Obrazovka to musí napsat
-- (duvodOsireleVychozi s aktivitou kategorie), ne slibovat návrh. Po
-- zapnutí se zase navrhuje. Vlastní kategorie, ať vypnutí nesahá na jiné.
set role authenticated;
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('příprava: správa financí přidá kategorii Krok115 Vrabčí',
  pg_temp.projde(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev)
                           values (%L, 'Ostatní', 'Krok115 Vrabčí')$s$, :'firma')));
reset role;
select set_config('test.user_id', '', false);
select id as k_vrabci from public.nakladove_kategorie where tenant_id = :'firma' and nazev = 'Krok115 Vrabčí' \gset
select pg_temp.faktura(:'firma', 'Krok115 Vrabec', null, 'K115-VR1', 5000) as f_vr1 \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('příprava: majitelka potvrdí Vrabce podle názvu → Krok115 Vrabčí',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:krok115 vrabec', :'k_vrabci')));
select pg_temp.check('příprava: majitelka smaže paragon Vrabce: 1 řádek',
  pg_temp.zmeneno(format('delete from public.faktury where tenant_id = %L and id = %L', :'firma', :'f_vr1')) = 1);
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('příprava: správa financí kategorii Krok115 Vrabčí vypne: 1 řádek',
  pg_temp.zmeneno(format('update public.nakladove_kategorie set aktivni = false where id = %L', :'k_vrabci')) = 1);
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('přehled dodavatelů: osiřelé potvrzení Vrabce podle názvu je vidět a míří na vypnutou kategorii — naměřeno: '
    || coalesce((select d.osirela || '/' || (d.kategorie_vychozi = :'k_vrabci') || '/' || k.aktivni
                   from public.kategorie_dodavatelu(:'firma') d
                   join public.nakladove_kategorie k on k.id = d.kategorie_vychozi
                  where d.klic = 'nazev:krok115 vrabec'), '(nic)'),
  coalesce((select d.osirela || '/' || (d.kategorie_vychozi = :'k_vrabci') || '/' || k.aktivni
              from public.kategorie_dodavatelu(:'firma') d
              join public.nakladove_kategorie k on k.id = d.kategorie_vychozi
             where d.klic = 'nazev:krok115 vrabec'), '(nic)')
    = 'true/true/false');
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Vrabec', null, 'K115-VR2', 5000) as f_vr2 \gset
reset role;
select pg_temp.check('osiřelé potvrzení na vypnutou kategorii: nový paragon Vrabce od příjmu bez návrhu',
  pg_temp.kat(:'f_vr2') = '-/-');
update public.nakladove_kategorie set aktivni = true where id = :'k_vrabci';
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Vrabec', null, 'K115-VR3', 5000) as f_vr3 \gset
reset role;
select pg_temp.check('po zapnutí kategorie Krok115 Vrabčí: další paragon Vrabce návrh dostane',
  pg_temp.kat(:'f_vr3') = '-/' || :'k_vrabci');


\echo ''
\echo '== 8. Náklady podle kategorie ============================================='

-- Období březen 2025 — ostatní faktury scénáře mají DUZP jinde nebo
-- žádné (a den přijetí v listopadu 2026).
create or replace function pg_temp.faktura_r(
  p_tenant uuid, p_cislo text, p_castka integer, p_mena text, p_duzp date, p_kategorie uuid,
  p_stav text default 'Ke kontrole úhrady', p_ico text default null, p_vystaveni date default null,
  p_prijato timestamptz default now(), p_ke_kontrole boolean default false, p_duplicita boolean default false,
  p_archiv boolean default false, p_dodavatel text default null)
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.faktury (tenant_id, dodavatel, dodavatel_ico, cislo_faktury, castka_haleru, mena, duzp, kategorie,
                              stav, datum_vystaveni, prijato_kdy, ke_kontrole, duplicita, archivovano)
  values (p_tenant, coalesce(p_dodavatel, 'Krok115 Přehled ' || p_cislo), p_ico, p_cislo, p_castka, p_mena, p_duzp, p_kategorie,
          p_stav, p_vystaveni, p_prijato, p_ke_kontrole, p_duplicita, p_archiv)
  returning id into v;
  return v;
end $$;

select pg_temp.faktura_r(:'firma', 'K115-N01', 100000, 'CZK', '2025-03-01', :'k_pivo');
select pg_temp.faktura_r(:'firma', 'K115-N02',  50000, '',    '2025-03-31', :'k_pivo');
select pg_temp.faktura_r(:'firma', 'K115-N03', 200000, 'CZK', '2025-03-10', :'k_potraviny');
select pg_temp.faktura_r(:'firma', 'K115-N04',  30000, 'czk', '2025-03-11', :'k_energie');
-- Nezařazené: jedna s návrhem (od pivovaru — tentýž název pod jeho IČO, jinak by
-- bylo IČO sporné a návrh žádný), jedna s částkou 0.
select pg_temp.faktura_r(:'firma', 'K115-N05',  40000, 'CZK', '2025-03-15', null, 'Ke kontrole úhrady', '12345679',
  p_dodavatel => 'Krok115 Pivovar s.r.o.');
select pg_temp.faktura_r(:'firma', 'K115-N06',      0, 'CZK', '2025-03-16', null);
-- Jiná měna.
select pg_temp.faktura_r(:'firma', 'K115-N07',  70000, 'EUR', '2025-03-17', :'k_pivo');
select pg_temp.faktura_r(:'firma', 'K115-N08',  30000, 'eur ', '2025-03-18', :'k_pivo');
-- Vynechané (každá v jiné kategorii, ať je každé vynechání vidět samo).
select pg_temp.faktura_r(:'firma', 'K115-X01', 999, 'CZK', '2025-03-05', :'k_nealko',
  'Duplicitní - zkontrolovat (Ke kontrole úhrady)', null, null, now(), false, true);
select pg_temp.faktura_r(:'firma', 'K115-X02', 998, 'CZK', '2025-03-05', :'k_vino',
  'Duplicitní - zkontrolovat (Upomínka - zkontrolovat)');
select pg_temp.faktura_r(:'firma', 'K115-X03', 997, 'CZK', '2025-03-05', :'k_lihoviny',
  'Ke kontrole úhrady', null, null, now(), false, true);
select pg_temp.faktura_r(:'firma', 'K115-X04', 888, 'CZK', '2025-03-05', :'k_kava', 'Ke schválení');
select pg_temp.faktura_r(:'firma', 'K115-X05', 887, 'CZK', '2025-03-05', :'k_najem', 'Odmítnuto');
select pg_temp.faktura_r(:'firma', 'K115-X06', 886, 'CZK', '2025-03-05', :'k_software',
  'Ke kontrole úhrady', null, null, now(), false, false, true);
-- Mimo období (hranice).
select pg_temp.faktura_r(:'firma', 'K115-X07', 5555, 'CZK', '2025-02-28', :'k_pojisteni');
select pg_temp.faktura_r(:'firma', 'K115-X08', 4444, 'CZK', '2025-04-01', :'k_mzdy');
-- Upomínky a ke kontrole: zvlášť, do součtu kategorií ne.
select pg_temp.faktura_r(:'firma', 'K115-U01', 12345, 'CZK', '2025-03-20', :'k_pivo', 'Upomínka - zkontrolovat');
select pg_temp.faktura_r(:'firma', 'K115-U02',   655, 'CZK', null, :'k_pivo', 'Upomínka - zkontrolovat', null, '2025-03-02');
select pg_temp.faktura_r(:'firma', 'K115-K01',   777, 'CZK', '2025-03-21', :'k_pivo', 'Nutná ruční kontrola (nečitelné)');
select pg_temp.faktura_r(:'firma', 'K115-K02',   666, 'CZK', '2025-03-22', :'k_pivo', 'Ke kontrole úhrady',
  null, null, now(), true);
-- Bez DUZP: období podle data vystavení, jinak dne přijetí v pásmu firmy.
select pg_temp.faktura_r(:'firma', 'K115-D01', 555, 'CZK', null, :'k_pivo', 'Ke kontrole úhrady', null, '2025-03-10');
select pg_temp.faktura_r(:'firma', 'K115-D02', 444, 'CZK', null, :'k_pivo', 'Ke kontrole úhrady', null, null,
  '2025-02-28 23:30:00+00');
select pg_temp.faktura_r(:'firma', 'K115-D03', 333, 'CZK', null, :'k_pivo', 'Ke kontrole úhrady', null, null,
  '2025-03-31 23:30:00+00');

set role authenticated;
select set_config('test.user_id', :'cte_fak', false);

\set obdobi_od 2025-03-01
\set obdobi_do 2025-03-31

select pg_temp.check('náklad: Pivo v CZK — 2 faktury, 1 500,00 Kč (prázdná měna = CZK, hranice období včetně) — naměřeno: '
    || pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_pivo', 'CZK'),
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_pivo', 'CZK') = '2/150000/0/0');
select pg_temp.check('náklad: Potraviny 2 000,00 Kč, Energie 300,00 Kč (měna malými písmeny = CZK)',
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_potraviny', 'CZK') = '1/200000/0/0'
  and pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_energie', 'CZK') = '1/30000/0/0');
select pg_temp.check('náklad: Pivo v EUR zvlášť, nesečtené s CZK — naměřeno: '
    || pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_pivo', 'EUR'),
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_pivo', 'EUR') = '2/100000/0/0');
select pg_temp.check('náklad: v přehledu jen měny CZK a EUR',
  (select array_agg(distinct n.mena order by n.mena) from public.naklady_podle_kategorie(:'firma', :'obdobi_od', :'obdobi_do') n)
    = array['CZK', 'EUR']);
select pg_temp.check('náklad: Nezařazeno v CZK — 2 faktury, 400,00 Kč, jedna s částkou 0, jedna s návrhem — naměřeno: '
    || pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', null, 'CZK'),
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', null, 'CZK') = '2/40000/1/1');
select pg_temp.check('vynechané: duplicita s příznakem i předponou (Nealko) se nepočítá',
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_nealko', 'CZK') = '(nic)');
select pg_temp.check('vynechané: duplicita jen podle předpony stavu (Víno) se nepočítá',
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_vino', 'CZK') = '(nic)');
select pg_temp.check('vynechané: duplicita jen podle příznaku (Lihoviny) se nepočítá',
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_lihoviny', 'CZK') = '(nic)');
select pg_temp.check('vynechané: Ke schválení (Káva a čaj) se nepočítá',
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_kava', 'CZK') = '(nic)');
select pg_temp.check('vynechané: Odmítnuto (Nájem) se nepočítá',
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_najem', 'CZK') = '(nic)');
select pg_temp.check('vynechané: archiv (Software) se nepočítá',
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_software', 'CZK') = '(nic)');
select pg_temp.check('mimo období: DUZP den před (Pojištění) i den po (Mzdy) se nepočítá',
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_pojisteni', 'CZK') = '(nic)'
  and pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_mzdy', 'CZK') = '(nic)');
select pg_temp.check('upomínky zvlášť: 2 (i bez DUZP podle data vystavení), 130,00 Kč — naměřeno: '
    || pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'upominka', null, 'CZK'),
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'upominka', null, 'CZK') = '2/13000/0/0');
select pg_temp.check('ke kontrole zvlášť: stav Nutná ruční kontrola i příznak — 2 faktury — naměřeno: '
    || pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'ke_kontrole', null, 'CZK'),
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'ke_kontrole', null, 'CZK') = '2/1443/0/0');
-- Den přijetí se bere v pásmu FIRMY, ne sezení. Sezení schválně v jiném
-- pásmu (Pago Pago, UTC−11): PGlite běží v místním čase stroje (Praha), takže
-- „::date bez pásma firmy" by tu jinak prošel a spadl až na CI (vzor krok55).
set timezone = 'Pacific/Pago_Pago';
select pg_temp.check('pojistka: sezení v Pago Pago — 28. 2. 23:30 UTC je tu ještě 28. 2., 31. 3. 23:30 UTC ještě 31. 3.',
  ('2025-02-28 23:30:00+00'::timestamptz)::date = date '2025-02-28'
  and ('2025-03-31 23:30:00+00'::timestamptz)::date = date '2025-03-31');
select pg_temp.check('bez DUZP: podle data vystavení a dne přijetí v pásmu Prahy (28. 2. 23:30 UTC = 1. 3.) — naměřeno: '
    || pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'bez_duzp', null, 'CZK'),
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'bez_duzp', null, 'CZK') = '2/999/0/0');
reset timezone;
select pg_temp.check('souhrn: náklad v CZK celkem přesně 4 200,00 Kč (nic vynechaného, nic z jiných oddílů)',
  (select sum(n.castka_haleru) from public.naklady_podle_kategorie(:'firma', :'obdobi_od', :'obdobi_do') n
    where n.oddil = 'naklad' and n.mena = 'CZK') = 420000);
select pg_temp.check('oddíly přehledu jen naklad, upominka, ke_kontrole, bez_duzp',
  (select array_agg(distinct n.oddil order by n.oddil) from public.naklady_podle_kategorie(:'firma', :'obdobi_od', :'obdobi_do') n)
    = array['bez_duzp', 'ke_kontrole', 'naklad', 'upominka']);

-- Rozpad kategorie na faktury: tatáž definice jako součet.
select pg_temp.check('rozpad Pivo na faktury: přesně ty 4 započtené (2× CZK, 2× EUR), žádná vynechaná — naměřeno: '
    || coalesce((select string_agg(f.cislo_faktury || '=' || f.mena, ',' order by f.cislo_faktury)
                   from public.faktury_nakladu(:'firma', :'obdobi_od', :'obdobi_do', :'k_pivo') f), '(nic)'),
  coalesce((select string_agg(f.cislo_faktury || '=' || f.mena, ',' order by f.cislo_faktury)
              from public.faktury_nakladu(:'firma', :'obdobi_od', :'obdobi_do', :'k_pivo') f), '(nic)')
    = 'K115-N01=CZK,K115-N02=CZK,K115-N07=EUR,K115-N08=EUR');
select pg_temp.check('rozpad Nezařazeno: obě nezařazené, návrh u té od pivovaru',
  coalesce((select string_agg(f.cislo_faktury || '=' || coalesce((f.kategorie_navrh = :'k_pivo')::text, '-'), ',' order by f.cislo_faktury)
              from public.faktury_nakladu(:'firma', :'obdobi_od', :'obdobi_do', null) f), '(nic)')
    = 'K115-N05=true,K115-N06=-');
select pg_temp.check('rozpad: vynechaná kategorie (Ke schválení) prázdná',
  not exists (select 1 from public.faktury_nakladu(:'firma', :'obdobi_od', :'obdobi_do', :'k_kava')));

select pg_temp.check('neplatné období (do před od, víc než rok): odmítnuto',
  pg_temp.spadne_hlaskou(format('select * from public.naklady_podle_kategorie(%L, %L, %L)', :'firma', '2025-03-31', '2025-03-01'),
    '23514', 'Neplatné období')
  and pg_temp.spadne_hlaskou(format('select * from public.naklady_podle_kategorie(%L, %L, %L)', :'firma', '2024-01-01', '2025-03-01'),
    '23514', 'Neplatné období'));
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('přehled nákladů: správa financí bez Faktur 42501',
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_pivo', 'CZK') = 'chyba 42501');
select pg_temp.check('rozpad na faktury: správa financí bez Faktur 42501',
  pg_temp.spadne_hlaskou(format('select * from public.faktury_nakladu(%L, %L, %L, %L)', :'firma', :'obdobi_od', :'obdobi_do', :'k_pivo'),
    '42501', 'Nemáte oprávnění'));
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('přehled nákladů: cizí firma 42501',
  pg_temp.naklad(:'firma', :'obdobi_od', :'obdobi_do', 'naklad', :'k_pivo', 'CZK') = 'chyba 42501');
reset role;
select set_config('test.user_id', '', false);


\echo ''
\echo '== 9. Mazání a vypnutí kategorie ==========================================='

-- Kategorie použitá jen jako návrh: vlastní kategorie, výchozí pro
-- dodavatele, faktura s návrhem, výchozí pak zrušená.
set role authenticated;
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('příprava: vlastní kategorie Krok115 Jen návrh',
  pg_temp.projde(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev)
                           values (%L, 'Ostatní', 'Krok115 Jen návrh')$s$, :'firma')));
reset role;
select id as k_jen_navrh from public.nakladove_kategorie where tenant_id = :'firma' and nazev = 'Krok115 Jen návrh' \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('příprava: dodavatel → Jen návrh',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:66666660', :'k_jen_navrh')));
reset role;
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Jen návrh s.r.o.', '66666660', 'K115-JN1') as f_jn \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('příprava: výchozí kategorie dodavatele zrušená (NULL)',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, null)', :'firma', 'ico:66666660')));
reset role;
select pg_temp.check('příprava: faktura má návrh Jen návrh, výchozí kategorie dodavatele už není',
  pg_temp.kat(:'f_jn') = '-/' || :'k_jen_navrh'
  and not exists (select 1 from public.dodavatel_kategorie where tenant_id = :'firma' and klic = 'ico:66666660'));

set role authenticated;
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('kategorii použitou na faktuře nejde smazat (23503)',
  pg_temp.spadne_hlaskou(format('delete from public.nakladove_kategorie where id = %L', :'k_pivo'), '23503', ''));
select pg_temp.check('kategorii použitou jen jako návrh nejde smazat (23503)',
  pg_temp.spadne_hlaskou(format('delete from public.nakladove_kategorie where id = %L', :'k_jen_navrh'), '23503', ''));
select pg_temp.check('kategorii, kterou má dodavatel jako výchozí, nejde smazat (23503)',
  pg_temp.spadne_hlaskou(format('delete from public.nakladove_kategorie where id = %L', :'k_obaly'), '23503', ''));
select pg_temp.check('použitou kategorii jde vypnout: Pivo',
  pg_temp.zmeneno(format('update public.nakladove_kategorie set aktivni = false where id = %L', :'k_pivo')) = 1);
-- Formulář nabízí kategorii, kterou faktura nebo dodavatel drží, i když je
-- vypnutá („Pivo (vypnutá)") — uložení beze změny nesmí spadnout ani
-- kategorii zrušit.
select set_config('test.user_id', :'spr_fak', false);
select pg_temp.check('faktura s vypnutou kategorií: uložení beze změny projde',
  pg_temp.projde(format('select public.nastavit_kategorii_faktury(%L, %L, %L)', :'firma', :'f_p1', :'k_pivo')));
select set_config('test.user_id', :'maj', false);
select pg_temp.check('dodavatel s vypnutou výchozí kategorií: uložení beze změny projde',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'ico:12345679', :'k_pivo')));
reset role;
select pg_temp.check('vypnutou kategorii staré faktury drží — i po uložení beze změny; výchozí kategorie pivovaru zůstala',
  pg_temp.kat(:'f_p1') = :'k_pivo' || '/-'
  and exists (select 1 from public.dodavatel_kategorie
               where tenant_id = :'firma' and klic = 'ico:12345679' and kategorie = :'k_pivo'));
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Pivovar s.r.o.', '12345679', 'K115-PV6') as f_p6 \gset
reset role;
select pg_temp.check('vypnutá výchozí kategorie dodavatele: nová faktura bez návrhu',
  pg_temp.kat(:'f_p6') = '-/-');
update public.nakladove_kategorie set aktivni = true where id = :'k_pivo';


\echo ''
\echo '== 10. Vložení klientem služby: bez číselníku, bez výchozí, při chybě ======'

-- Firma E bez číselníku a bez výchozích kategorií dodavatelů.
delete from public.nakladove_kategorie where tenant_id = :'firma_e';
set role service_role;
select pg_temp.check('služba: faktura firmy bez číselníku projde (s IČO i bez)',
  pg_temp.projde(format('select pg_temp.faktura(%L, %L, %L, %L)', :'firma_e', 'Krok115 Kdokoli s.r.o.', '12345679', 'K115-E1'))
  and pg_temp.projde(format('select pg_temp.faktura(%L, %L, null, %L)', :'firma_e', 'Krok115 Paragon', 'K115-E2')));
reset role;
select pg_temp.check('služba: faktury firmy bez číselníku bez kategorie i návrhu',
  (select count(*) from public.faktury
    where tenant_id = :'firma_e' and cislo_faktury in ('K115-E1', 'K115-E2')
      and kategorie is null and kategorie_navrh is null) = 2);

-- Chyba při hledání návrhu (tabulka výchozích kategorií chvíli chybí):
-- faktura se uloží bez návrhu, vložení nespadne. Výsledek se jen uloží
-- a vyhodnotí až po přejmenování zpět — selhaná kontrola by jinak nechala
-- tabulku přejmenovanou ve sdílené databázi CI a shodila cizí scénáře.
alter table public.dodavatel_kategorie rename to dodavatel_kategorie_k115;
set role service_role;
select pg_temp.projde(format('select pg_temp.faktura(%L, %L, null, %L)', :'firma', 'Krok115 Pekárna Novák', 'K115-CH1'))
  as chyba_navrhu_proslo \gset
reset role;
alter table public.dodavatel_kategorie_k115 rename to dodavatel_kategorie;
select pg_temp.check('služba: chyba návrhu vložení neshodí',
  :'chyba_navrhu_proslo'::boolean);
select pg_temp.check('tabulka výchozích kategorií je zpátky',
  to_regclass('public.dodavatel_kategorie') is not null and to_regclass('public.dodavatel_kategorie_k115') is null);
select pg_temp.check('faktura vložená při chybě: bez návrhu',
  (select pg_temp.kat(f.id) from public.faktury f where f.tenant_id = :'firma' and f.cislo_faktury = 'K115-CH1') = '-/-');
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Pekárna Novák', null, 'K115-CH2') as f_ch2 \gset
reset role;
select pg_temp.check('tatáž faktura bez chyby: návrh Potraviny (výchozí kategorie dodavatele platí)',
  pg_temp.kat(:'f_ch2') = '-/' || :'k_potraviny');


\echo ''
\echo '== 11. Zkouška 11: živé tvary beze změny, nové sloupce nic nevynucují ======'

select pg_temp.check('zkouška 11: živé tvary faktur po celém scénáři beze změny',
  (select count(*) from public.faktury f join k115_zive z on z.id = f.id
    where (f.stav, f.mena, f.castka_haleru, f.duplicita, f.ke_kontrole, f.dodavatel, f.dodavatel_ico,
           f.kategorie, f.kategorie_navrh)
          is not distinct from
          (z.stav, z.mena, z.castka_haleru, z.duplicita, z.ke_kontrole, z.dodavatel, z.dodavatel_ico,
           z.kategorie, z.kategorie_navrh)) = 4);
select pg_temp.check('nové sloupce faktury: nullable, bez výchozí hodnoty',
  (select count(*) from pg_attribute a
    where a.attrelid = 'public.faktury'::regclass and a.attname in ('kategorie', 'kategorie_navrh')
      and not a.attnotnull and not a.atthasdef and not a.attisdropped) = 2);
select pg_temp.check('nová omezení na faktuře jen dva složené cizí klíče na číselník',
  (select string_agg(c.conname || ':' || c.contype::text, ',' order by c.conname) from pg_constraint c
    where c.conrelid = 'public.faktury'::regclass and pg_get_constraintdef(c.oid) like '%kategorie%')
    = 'faktury_kategorie_fk:f,faktury_kategorie_navrh_fk:f');
select pg_temp.check('nové indexy na faktuře neunikátní',
  (select count(*) from pg_index i join pg_class c on c.oid = i.indexrelid
    where i.indrelid = 'public.faktury'::regclass
      and c.relname in ('faktury_dodavatel_ico_norm', 'faktury_kategorie', 'faktury_kategorie_navrh')
      and not i.indisunique) = 3);


\echo ''
\echo '== 12. Katalog: RLS, granty, spouště ======================================'

select pg_temp.check('RLS zapnutá na nakladove_kategorie i dodavatel_kategorie',
  (select bool_and(relrowsecurity) from pg_class
    where oid in ('public.nakladove_kategorie'::regclass, 'public.dodavatel_kategorie'::regclass)));
select pg_temp.check('politiky číselníku: čtení, vložení, úprava, mazání; u výchozích kategorií jen čtení',
  (select string_agg(policyname || ':' || cmd, ',' order by policyname) from pg_policies
    where schemaname = 'public' and tablename = 'nakladove_kategorie')
    = 'nakladove_kategorie_delete:DELETE,nakladove_kategorie_insert:INSERT,nakladove_kategorie_select:SELECT,nakladove_kategorie_update:UPDATE'
  and (select string_agg(policyname || ':' || cmd, ',' order by policyname) from pg_policies
        where schemaname = 'public' and tablename = 'dodavatel_kategorie')
    = 'dodavatel_kategorie_select:SELECT');
select pg_temp.check('granty číselníku: přihlášený čte, vkládá a mění jen sloupce formuláře, maže; TRUNCATE ne',
  has_table_privilege('authenticated', 'public.nakladove_kategorie', 'select')
  and has_table_privilege('authenticated', 'public.nakladove_kategorie', 'delete')
  and not has_table_privilege('authenticated', 'public.nakladove_kategorie', 'truncate')
  and has_column_privilege('authenticated', 'public.nakladove_kategorie', 'nazev', 'insert')
  and has_column_privilege('authenticated', 'public.nakladove_kategorie', 'tenant_id', 'insert')
  and not has_column_privilege('authenticated', 'public.nakladove_kategorie', 'kod', 'insert')
  and not has_column_privilege('authenticated', 'public.nakladove_kategorie', 'id', 'insert')
  and has_column_privilege('authenticated', 'public.nakladove_kategorie', 'aktivni', 'update')
  and not has_column_privilege('authenticated', 'public.nakladove_kategorie', 'tenant_id', 'update')
  and not has_column_privilege('authenticated', 'public.nakladove_kategorie', 'kod', 'update'));
select pg_temp.check('granty výchozích kategorií: přihlášený a služba jen čtou',
  has_table_privilege('authenticated', 'public.dodavatel_kategorie', 'select')
  and not has_table_privilege('authenticated', 'public.dodavatel_kategorie', 'insert')
  and not has_table_privilege('authenticated', 'public.dodavatel_kategorie', 'update')
  and not has_table_privilege('authenticated', 'public.dodavatel_kategorie', 'delete')
  and not has_table_privilege('service_role', 'public.dodavatel_kategorie', 'insert')
  and not has_table_privilege('service_role', 'public.nakladove_kategorie', 'insert'));
select pg_temp.check('anonym nové tabulky nevidí',
  not has_table_privilege('anon', 'public.nakladove_kategorie', 'select')
  and not has_table_privilege('anon', 'public.dodavatel_kategorie', 'select'));
select pg_temp.check('faktury: přihlášený nemá UPDATE kategorie ani návrhu; INSERT faktury beze změny (zkouška 11)',
  not has_column_privilege('authenticated', 'public.faktury', 'kategorie', 'update')
  and not has_column_privilege('authenticated', 'public.faktury', 'kategorie_navrh', 'update')
  and has_table_privilege('authenticated', 'public.faktury', 'insert')
  and has_column_privilege('authenticated', 'public.faktury', 'stav', 'update'));
select pg_temp.check('RPC: přihlášený spustí, anonym ne',
  (select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'))
     from unnest(array[
       'public.nastavit_kategorii_faktury(uuid, uuid, uuid)',
       'public.smi_potvrdit_kategorii_dodavatele(uuid)',
       'public.nastavit_kategorii_dodavatele(uuid, text, uuid)',
       'public.zaradit_faktury_dodavatele(uuid, text, integer, text)',
       'public.kategorie_dodavatelu(uuid)',
       'public.naklady_podle_kategorie(uuid, date, date)',
       'public.faktury_nakladu(uuid, date, date, uuid)']) f));
select pg_temp.check('veřejné obálky RPC běží s právy volajícího',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.prosecdef
                 and p.proname in ('nastavit_kategorii_faktury', 'smi_potvrdit_kategorii_dodavatele',
                                   'nastavit_kategorii_dodavatele', 'zaradit_faktury_dodavatele',
                                   'kategorie_dodavatelu', 'naklady_podle_kategorie', 'faktury_nakladu')));
select pg_temp.check('vnitřní funkce přihlášený ani služba přímo nespustí',
  (select bool_and(not has_function_privilege('authenticated', f, 'execute')
                   and not has_function_privilege('service_role', f, 'execute')
                   and not has_function_privilege('anon', f, 'execute'))
     from unnest(array[
       'app.dodavatel_klic(uuid, text, text)',
       'app.dodavatel_ico_sporne(uuid, text, text)',
       'app.dodavatel_ico_firmy(uuid)',
       'app.dodavatel_klic_chyba(uuid, text, boolean)',
       'app.faktury_dodavatele_bez_kategorie(uuid, text)',
       'app.naklady_oddil(boolean, boolean, text, boolean, date)',
       'app.faktura_k_hromadnemu_zarazeni(boolean, boolean, text, boolean, date, uuid)',
       'app.otisk_faktur(uuid[])',
       'app.nakladove_kategorie_zaklad(uuid)',
       'app.naklady_faktury(uuid, date, date)',
       'app.naklady_pristup(uuid, date, date)',
       'app.faktury_kategorie_hlida()',
       'app.faktury_kategorie_navrh()']) f));
select pg_temp.check('spouště faktury: hlídač s právy volajícího, návrh security definer, obě jen BEFORE INSERT za řádek',
  not (select prosecdef from pg_proc where oid = 'app.faktury_kategorie_hlida()'::regprocedure)
  and (select prosecdef from pg_proc where oid = 'app.faktury_kategorie_navrh()'::regprocedure)
  and (select string_agg(tgname || ':' || tgtype, ',' order by tgname) from pg_trigger
        where tgrelid = 'public.faktury'::regclass and tgname in ('trg_faktury_kategorie_hlida', 'trg_faktury_kategorie_navrh'))
      = 'trg_faktury_kategorie_hlida:7,trg_faktury_kategorie_navrh:7');
select pg_temp.check('nová firma: spoušť výchozí sady AFTER INSERT na tenants',
  exists (select 1 from pg_trigger
           where tgrelid = 'public.tenants'::regclass and tgname = 'trg_nakladove_kategorie_nova_firma'
             and (tgtype & 2) = 0 and (tgtype & 4) = 4));


\echo ''
\echo '== 13. Doplněno po nezávislé kontrole (17. 12.) ==========================='

-- Nezávislí ověřovatelé schválně rozbili kód kroku a tahle rozbití žádná
-- kontrola výš nechytila. Každá kontrola tady hlídá jednu záruku a stojí
-- na vlastních datech (období 2024, noví dodavatelé, nová osoba) — kontroly
-- výš už doběhly a jejich počty ani součty se nemění.

-- Výsledek dotazu jako text; 'chyba SQLSTATE hláška', když spadl.
create or replace function pg_temp.text_z(p_sql text)
returns text language plpgsql as $$
declare
  v text;
begin
  execute p_sql into v;
  return coalesce(v, '(nic)');
exception when others then
  return 'chyba ' || sqlstate || ' ' || left(sqlerrm, 120);
end $$;

-- Příkaz v podtransakci, která se VŽDY vrátí: 'prošlo (vráceno)', nebo
-- SQLSTATE chyby. Pro zápis, který projít nesmí — kdyby prošel (rozbitý
-- grant), nic po sobě ve sdílené databázi CI nenechá.
create or replace function pg_temp.zkus_a_vrat(p_sql text)
returns text language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception using errcode = 'P0099', message = 'prošlo (vráceno)';
  exception when others then
    if sqlstate = 'P0099' then
      return 'prošlo (vráceno)';
    end if;
    return sqlstate;
  end;
end $$;

reset role;
select set_config('test.user_id', '', false);


-- ---- 13a. Oddělení firem v přehledech a zápisech -----------------------
--
-- Měří Marie: je majitelkou A i C. Rozbití „bez filtru firmy" přimíchá do
-- výsledku A data cizí firmy B, rozbití „všechny firmy přihlášeného" data
-- její druhé firmy C — obě proto mají řádky, které by do výsledku A
-- spadly, kdyby filtr chyběl:
--   * náklady za květen 2024 v A, B i C;
--   * dodavatel bez IČO „Krok115 Sdílený Sklad" s fakturou v A, B i C,
--     výchozí kategorii mu potvrdí B i C (A až později);
--   * potvrzení „Krok115 Cizí Osiřelý" jen v B a C — A nemá ani potvrzení,
--     ani fakturu toho jména (v B a C je osiřelé).
select pg_temp.faktura_r(:'firma',   'K115-T01',  10000, 'CZK', '2024-05-10', :'k_potraviny');
select pg_temp.faktura_r(:'firma_b', 'K115-TB01',  7777, 'CZK', '2024-05-10', :'kb_pivo');
select pg_temp.faktura_r(:'firma_b', 'K115-TB02',  3333, 'CZK', '2024-05-11', null);
select pg_temp.faktura_r(:'firma_c', 'K115-TC01',  2222, 'CZK', '2024-05-12', :'kc_pivo');
set role service_role;
select pg_temp.faktura(:'firma',   'Krok115 Sdílený Sklad', null, 'K115-SKA') as f_sk_a \gset
select pg_temp.faktura(:'firma_b', 'Krok115 Sdílený Sklad', null, 'K115-SKB') as f_sk_b \gset
select pg_temp.faktura(:'firma_c', 'Krok115 Sdílený Sklad', null, 'K115-SKC') as f_sk_c \gset
reset role;

set role authenticated;
select set_config('test.user_id', :'cizi', false);
select pg_temp.check('příprava: firma B potvrdí Sdílený Sklad a Cizí Osiřelý → Pivo B',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma_b', 'nazev:krok115 sdileny sklad', :'kb_pivo'))
  and pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma_b', 'nazev:krok115 cizi osirely', :'kb_pivo')));
select set_config('test.user_id', :'maj', false);
select pg_temp.check('příprava: firma C (Marie) potvrdí Sdílený Sklad a Cizí Osiřelý → Pivo C',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma_c', 'nazev:krok115 sdileny sklad', :'kc_pivo'))
  and pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma_c', 'nazev:krok115 cizi osirely', :'kc_pivo')));

-- Přehled nákladů a přehled dodavatelů firmy A očima Marie.
select pg_temp.text_z(format($q$select coalesce(sum(n.pocet), 0)::text || '/' || coalesce(sum(n.castka_haleru), 0)::text
                                  from public.naklady_podle_kategorie(%L, '2024-05-01', '2024-05-31') n
                                 where n.oddil = 'naklad' and n.mena = 'CZK'$q$, :'firma'))
  || '/' || pg_temp.text_z(format($q$select count(*)::text from public.naklady_podle_kategorie(%L, '2024-05-01', '2024-05-31') n
                                     where n.kategorie is not null
                                       and n.kategorie not in (select k.id from public.nakladove_kategorie k where k.tenant_id = %L)$q$,
                                  :'firma', :'firma')) as t13_naklady \gset
select pg_temp.text_z(format($q$select string_agg(d.pocet || '/' || d.bez_kategorie || '/' || d.k_zarazeni, ';')
                                  from public.kategorie_dodavatelu(%L) d where d.klic = %L$q$,
                             :'firma', 'nazev:krok115 sdileny sklad')) as t13_sklad_pocty \gset
select pg_temp.text_z(format($q$select (count(*) filter (where d.klic = 'nazev:krok115 cizi osirely'))::text || '/'
                                       || (count(*) filter (where d.kategorie_vychozi is not null
                                                              and d.kategorie_vychozi not in (select k.id from public.nakladove_kategorie k
                                                                                               where k.tenant_id = %L)))::text
                                       || '/' || (count(*) > 0)::text
                                  from public.kategorie_dodavatelu(%L) d$q$, :'firma', :'firma')) as t13_osirele \gset
select pg_temp.text_z(format($q$select count(*) || '/' || string_agg(case when d.kategorie_vychozi is null then '-'
                                                                         when d.kategorie_vychozi = %L then 'Potraviny A'
                                                                         else 'cizí' end, ',')
                                  from public.kategorie_dodavatelu(%L) d where d.klic = %L$q$,
                             :'k_potraviny', :'firma', 'nazev:krok115 sdileny sklad')) as t13_sklad_pred \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('náklady firmy A za květen 2024 jen z faktur A: 1 faktura, 100,00 Kč, žádná kategorie jiné firmy (měří majitelka A i C) — naměřeno: '
    || :'t13_naklady',
  :'t13_naklady' = '1/10000/0');
select pg_temp.check('přehled dodavatelů A: Sdílený Sklad (faktura i v B a C) — 1 faktura, 1 bez kategorie, 1 k zařazení — naměřeno: '
    || :'t13_sklad_pocty',
  :'t13_sklad_pocty' = '1/1/1');
select pg_temp.check('přehled dodavatelů A: osiřelé potvrzení firem B a C tam není, žádná výchozí kategorie mimo číselník A, přehled není prázdný — naměřeno: '
    || :'t13_osirele',
  :'t13_osirele' = '0/0/true');
select pg_temp.check('přehled dodavatelů A: klíč potvrzený jen v B a C — v A jeden řádek bez výchozí kategorie — naměřeno: '
    || :'t13_sklad_pred',
  :'t13_sklad_pred' = '1/-');

-- A potvrdí tentýž klíč: v přehledu A pořád jeden řádek, s kategorií A.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('příprava: majitelka potvrdí Sdílený Sklad ve firmě A → Potraviny',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:krok115 sdileny sklad', :'k_potraviny')));
select pg_temp.text_z(format($q$select count(*) || '/' || string_agg(case when d.kategorie_vychozi is null then '-'
                                                                         when d.kategorie_vychozi = %L then 'Potraviny A'
                                                                         else 'cizí' end, ',')
                                  from public.kategorie_dodavatelu(%L) d where d.klic = %L$q$,
                             :'k_potraviny', :'firma', 'nazev:krok115 sdileny sklad')) as t13_sklad_po \gset
-- Hromadné zařazení v A podle suchého běhu A: faktury téhož názvu v B a C
-- do sady nepatří (jinak by počet nesouhlasil a zařazení by se odmítlo).
select pg_temp.text_z(format($q$select d.k_zarazeni || '|' || d.otisk from public.kategorie_dodavatelu(%L) d where d.klic = %L$q$,
                             :'firma', 'nazev:krok115 sdileny sklad')) as t13_sb_sklad \gset
select pg_temp.text_z(format('select public.zaradit_faktury_dodavatele(%L, %L, %L::integer, %L)::text', :'firma',
  'nazev:krok115 sdileny sklad', split_part(:'t13_sb_sklad', '|', 1), split_part(:'t13_sb_sklad', '|', 2))) as t13_zar_sklad \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('přehled dodavatelů A: klíč potvrzený v A, B i C — v A jeden řádek s kategorií A — naměřeno: '
    || :'t13_sklad_po',
  :'t13_sklad_po' = '1/Potraviny A');
select pg_temp.check('hromadné zařazení Sdíleného Skladu v A podle suchého běhu A: zařazena 1 faktura A, faktury B a C beze změny — naměřeno: suchý běh '
    || split_part(:'t13_sb_sklad', '|', 1) || ', zařazení ' || :'t13_zar_sklad',
  split_part(:'t13_sb_sklad', '|', 1) = '1' and :'t13_zar_sklad' = '1'
  and pg_temp.kat(:'f_sk_a') = :'k_potraviny' || '/-'
  and (select count(*) from public.faktury where id in (:'f_sk_b', :'f_sk_c') and kategorie is null) = 2);

-- A výchozí kategorii zruší: smaže se jen řádek A.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('příprava: majitelka zruší výchozí kategorii Sdíleného Skladu ve firmě A',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, null)', :'firma', 'nazev:krok115 sdileny sklad')));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('zrušení výchozí kategorie v A smaže jen řádek A: B i C potvrzení téhož klíče mají dál — naměřeno: A/B/C '
    || (select string_agg((select count(*) from public.dodavatel_kategorie d
                             where d.tenant_id = t.id and d.klic = 'nazev:krok115 sdileny sklad')::text, '/' order by t.poradi)
          from (values (:'firma'::uuid, 1), (:'firma_b'::uuid, 2), (:'firma_c'::uuid, 3)) as t(id, poradi)),
  (select count(*) from public.dodavatel_kategorie where tenant_id = :'firma'   and klic = 'nazev:krok115 sdileny sklad') = 0
  and (select count(*) from public.dodavatel_kategorie where tenant_id = :'firma_b' and klic = 'nazev:krok115 sdileny sklad') = 1
  and (select count(*) from public.dodavatel_kategorie where tenant_id = :'firma_c' and klic = 'nazev:krok115 sdileny sklad') = 1);


-- ---- 13b. Výchozí kategorie dodavatelů: TRUNCATE a zápis služby ----------
--
-- Kontrola grantů v oddílu 12 zkoumá u přihlášeného jen insert, update
-- a delete a u služby jen insert. TRUNCATE neplatí RLS — jediný grant by
-- smazal potvrzení všech firem.
select pg_temp.check('granty výchozích kategorií: TRUNCATE nemá přihlášený ani služba',
  not has_table_privilege('authenticated', 'public.dodavatel_kategorie', 'truncate')
  and not has_table_privilege('service_role', 'public.dodavatel_kategorie', 'truncate'));
set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.zkus_a_vrat('truncate public.dodavatel_kategorie') as t13_trunc_prihl \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zkus_a_vrat('truncate public.dodavatel_kategorie') as t13_trunc_sluzba \gset
reset role;
select pg_temp.check('TRUNCATE výchozích kategorií: čtenář Faktur ani služba ho neprovede (42501) — naměřeno: přihlášený '
    || :'t13_trunc_prihl' || ', služba ' || :'t13_trunc_sluzba',
  :'t13_trunc_prihl' = '42501' and :'t13_trunc_sluzba' = '42501');
select pg_temp.check('granty výchozích kategorií: služba nemá UPDATE ani DELETE (jen čte)',
  not has_table_privilege('service_role', 'public.dodavatel_kategorie', 'update')
  and not has_table_privilege('service_role', 'public.dodavatel_kategorie', 'delete'));
set role service_role;
select pg_temp.zkus_a_vrat(format($q$update public.dodavatel_kategorie set potvrdil = null where tenant_id = %L and klic = 'ico:12345679'$q$,
  :'firma')) as t13_sluzba_upd \gset
select pg_temp.zkus_a_vrat(format($q$delete from public.dodavatel_kategorie where tenant_id = %L and klic = 'ico:12345679'$q$,
  :'firma')) as t13_sluzba_del \gset
reset role;
select pg_temp.check('služba výchozí kategorii dodavatele nezmění ani nesmaže (42501) — naměřeno: update '
    || :'t13_sluzba_upd' || ', delete ' || :'t13_sluzba_del',
  :'t13_sluzba_upd' = '42501' and :'t13_sluzba_del' = '42501'
  and exists (select 1 from public.dodavatel_kategorie
               where tenant_id = :'firma' and klic = 'ico:12345679' and kategorie = :'k_pivo' and potvrdil = :'maj'));

-- Číselník: služba jen čte (oddíl 12 zkouší jen INSERT), anonym nesmí
-- nic — ani zápis, ani TRUNCATE (oddíl 12 zkouší jen SELECT). INSERT
-- a UPDATE přes has_any_column_privilege: chytí i sloupcový grant.
select pg_temp.check('granty číselníku: služba nemá UPDATE, DELETE ani TRUNCATE (jen čte)',
  has_table_privilege('service_role', 'public.nakladove_kategorie', 'select')
  and not has_any_column_privilege('service_role', 'public.nakladove_kategorie', 'update')
  and not has_table_privilege('service_role', 'public.nakladove_kategorie', 'delete')
  and not has_table_privilege('service_role', 'public.nakladove_kategorie', 'truncate'));
select pg_temp.check('granty obou tabulek: anonym nemá INSERT, UPDATE, DELETE ani TRUNCATE',
  not has_any_column_privilege('anon', 'public.nakladove_kategorie', 'insert')
  and not has_any_column_privilege('anon', 'public.nakladove_kategorie', 'update')
  and not has_table_privilege('anon', 'public.nakladove_kategorie', 'delete')
  and not has_table_privilege('anon', 'public.nakladove_kategorie', 'truncate')
  and not has_any_column_privilege('anon', 'public.dodavatel_kategorie', 'insert')
  and not has_any_column_privilege('anon', 'public.dodavatel_kategorie', 'update')
  and not has_table_privilege('anon', 'public.dodavatel_kategorie', 'delete')
  and not has_table_privilege('anon', 'public.dodavatel_kategorie', 'truncate'));

-- ---- 13c. Číselník mění jen správa financí: člověk jen se ČTENÍM Financí --
--
-- Odmítnutí se měří na Radce: Finance čtení za celou firmu, bez správy
-- a bez Faktur. Číselník vidí (sousední právo jí zůstalo), takže 42501
-- a 0 řádků pozná i záměnu práva v politice (finance.manage → finance.read).
\set cte_fin 11150000-0000-0000-0000-000000000006
insert into auth.users (id, email, raw_user_meta_data) values
  (:'cte_fin', 'radka115@foodtab.cz', '{"full_name":"Radka Stopatnáctá"}');
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok115_cteni_financi', 'Krok115 — čtení financí', 'provoz', true) returning id as z_cte_fin \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_cte_fin', 'finance.read');
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type) values
  (:'firma', :'cte_fin', :'z_cte_fin', 'Radka Stopatnáctá', 'hpp');
insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'cte_fin', null, 'tenant', 'active');

set role authenticated;
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('příprava: správa financí přidá nepoužitou kategorii Krok115 Nepoužitá',
  pg_temp.projde(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev)
                           values (%L, 'Ostatní', 'Krok115 Nepoužitá')$s$, :'firma')));
reset role;
select id as k_nepouzita from public.nakladove_kategorie where tenant_id = :'firma' and nazev = 'Krok115 Nepoužitá' \gset
set role authenticated;
select set_config('test.user_id', :'cte_fin', false);
select pg_temp.check('jen čtení Financí: číselník firmy vidí — naměřeno: '
    || (select count(*) from public.nakladove_kategorie where tenant_id = :'firma'),
  (select count(*) from public.nakladove_kategorie where tenant_id = :'firma') >= 22);
select pg_temp.check('jen čtení Financí: kategorii nezaloží (RLS): 42501',
  pg_temp.spadne_hlaskou(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev)
                                  values (%L, 'Ostatní', 'Krok115 Od Radky')$s$, :'firma'), '42501', ''));
select pg_temp.check('jen čtení Financí: kategorii nepřejmenuje (RLS): 0 řádků',
  pg_temp.zmeneno(format('update public.nakladove_kategorie set nazev = %L where id = %L', 'Krok115 Přepsáno Radkou', :'k_ostatni')) = 0);
select pg_temp.check('jen čtení Financí: nepoužitou kategorii nesmaže (RLS): 0 řádků',
  pg_temp.zmeneno(format('delete from public.nakladove_kategorie where id = %L', :'k_nepouzita')) = 0);
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('správa financí tutéž nepoužitou kategorii smaže: 1 řádek (smazat ji šlo, Radku zastavilo právo)',
  pg_temp.zmeneno(format('delete from public.nakladove_kategorie where id = %L', :'k_nepouzita')) = 1);
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('Ostatní po pokusech Radky beze změny, kategorie od Radky nevznikla',
  (select nazev from public.nakladove_kategorie where id = :'k_ostatni') = 'Ostatní'
  and not exists (select 1 from public.nakladove_kategorie where tenant_id = :'firma' and nazev = 'Krok115 Od Radky'));


-- ---- 13d. Automatika nerozhodne za člověka ------------------------------

-- Přihlášený pošle JEN návrh (kategorie NULL) u dodavatele bez potvrzené
-- výchozí kategorie — kontrola v oddílu 4 posílá obojí naráz, takže by
-- nepoznala hlídač, který nuluje jen při vyplněné kategorii.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.faktura(:'firma', 'Krok115 Podvrh Návrhu', null, 'K115-PN1', 1000, 'CZK', null,
  'Ke schválení', null, :'k_pivo') as f_podvrh \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('přímý insert pod přihlášeným jen s návrhem (kategorie NULL): návrh vynulovaný — naměřeno: '
    || pg_temp.kat(:'f_podvrh'),
  pg_temp.kat(:'f_podvrh') = '-/-');

-- Hromadné zařazení do VYPNUTÉ výchozí kategorie: dodavatel obalů má
-- výchozí Obaly (vypnuté v oddílu 6) a fakturu bez kategorie.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.text_z(format($q$select d.k_zarazeni || '|' || d.otisk from public.kategorie_dodavatelu(%L) d where d.klic = %L$q$,
                             :'firma', 'ico:55555551')) as t13_sb_obaly \gset
select pg_temp.text_z(format('select public.zaradit_faktury_dodavatele(%L, %L, %L::integer, %L)::text', :'firma',
  'ico:55555551', split_part(:'t13_sb_obaly', '|', 1), split_part(:'t13_sb_obaly', '|', 2))) as t13_zar_obaly \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('hromadné zařazení do VYPNUTÉ výchozí kategorie (Obaly) odmítnuto 23514 „nebo je vypnutá", faktura obalů dál bez kategorie — naměřeno: suchý běh '
    || split_part(:'t13_sb_obaly', '|', 1) || ', zařazení ' || :'t13_zar_obaly' || ', faktura ' || pg_temp.kat(:'f_ob1'),
  (select not aktivni from public.nakladove_kategorie where id = :'k_obaly')
  and exists (select 1 from public.dodavatel_kategorie where tenant_id = :'firma' and klic = 'ico:55555551' and kategorie = :'k_obaly')
  and split_part(:'t13_sb_obaly', '|', 1) = '1'
  and :'t13_zar_obaly' like 'chyba 23514 %nebo je vypnutá%'
  and pg_temp.kat(:'f_ob1') = '-/-');

-- Změna výchozí kategorie na JINOU (oddíl 9 zkouší jen uložení beze
-- změny): Pivo → Potraviny se uloží a nová faktura dostane návrh Potraviny.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.check('příprava: majitelka potvrdí Mlýn Změna podle názvu → Pivo',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:krok115 mlyn zmena', :'k_pivo')));
select pg_temp.check('příprava: majitelka změní výchozí kategorii Mlýn Změna na Potraviny',
  pg_temp.projde(format('select public.nastavit_kategorii_dodavatele(%L, %L, %L)', :'firma', 'nazev:krok115 mlyn zmena', :'k_potraviny')));
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('změna výchozí kategorie Pivo → Potraviny se uloží a je v auditu (před Pivo, po Potraviny) — naměřeno: '
    || coalesce((select case kategorie when :'k_potraviny'::uuid then 'Potraviny' when :'k_pivo'::uuid then 'Pivo' else 'jiná' end
                   from public.dodavatel_kategorie where tenant_id = :'firma' and klic = 'nazev:krok115 mlyn zmena'), '(nic)'),
  (select kategorie from public.dodavatel_kategorie where tenant_id = :'firma' and klic = 'nazev:krok115 mlyn zmena') = :'k_potraviny'
  and exists (select 1 from public.audit_log
               where tenant_id = :'firma' and action = 'dodavatel_kategorie.update'
                 and entity_id = (select d.id::text from public.dodavatel_kategorie d
                                   where d.tenant_id = :'firma' and d.klic = 'nazev:krok115 mlyn zmena')
                 and before ->> 'kategorie' = :'k_pivo' and after ->> 'kategorie' = :'k_potraviny'));
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Mlýn Změna', null, 'K115-MZ1') as f_mz1 \gset
reset role;
select pg_temp.check('po změně výchozí kategorie dostane nová faktura dodavatele návrh Potraviny (ne Pivo) — naměřeno: '
    || pg_temp.kat(:'f_mz1'),
  pg_temp.kat(:'f_mz1') = '-/' || :'k_potraviny');


-- ---- 13e. Peníze: stejné částky, DUZP před datem vystavení ---------------
--
-- Vlastní období 2024 (červen, červenec, srpen) — jen tyhle faktury.
select pg_temp.faktura_r(:'firma', 'K115-T11A', 12300, 'CZK', '2024-06-10', :'k_vino');
select pg_temp.faktura_r(:'firma', 'K115-T11B', 12300, 'CZK', '2024-06-11', :'k_vino');
-- DUZP v srpnu, vystaveno v červenci → srpen; DUZP v červenci,
-- vystaveno v srpnu → červenec. Období je podle DUZP, ne podle dřívějšího
-- ani pozdějšího z obou dat.
select pg_temp.faktura_r(:'firma', 'K115-T12A', 5000, 'CZK', '2024-08-02', :'k_energie', p_vystaveni => '2024-07-28');
select pg_temp.faktura_r(:'firma', 'K115-T12B', 6000, 'CZK', '2024-07-30', :'k_energie', p_vystaveni => '2024-08-03');

set role authenticated;
select set_config('test.user_id', :'cte_fak', false);
select pg_temp.check('náklad: dvě faktury Víno se STEJNOU částkou 123 Kč se sečtou obě — 2 faktury, 246,00 Kč — naměřeno: '
    || pg_temp.naklad(:'firma', '2024-06-01', '2024-06-30', 'naklad', :'k_vino', 'CZK'),
  pg_temp.naklad(:'firma', '2024-06-01', '2024-06-30', 'naklad', :'k_vino', 'CZK') = '2/24600/0/0');
select pg_temp.check('náklad: období podle DUZP, i když je vyplněné datum vystavení — červenec 60,00 Kč, srpen 50,00 Kč — naměřeno: červenec '
    || pg_temp.naklad(:'firma', '2024-07-01', '2024-07-31', 'naklad', :'k_energie', 'CZK')
    || ', srpen ' || pg_temp.naklad(:'firma', '2024-08-01', '2024-08-31', 'naklad', :'k_energie', 'CZK'),
  pg_temp.naklad(:'firma', '2024-07-01', '2024-07-31', 'naklad', :'k_energie', 'CZK') = '1/6000/0/0'
  and pg_temp.naklad(:'firma', '2024-08-01', '2024-08-31', 'naklad', :'k_energie', 'CZK') = '1/5000/0/0');
reset role;
select set_config('test.user_id', '', false);


-- ---- 13f. Název kategorie jen z mezer -----------------------------------
--
-- Správa financí smí do číselníku vkládat přímo (REST) — CHECK je druhá
-- linie za formulářem. Hláška musí být od CHECK názvu, ne od jiného.
set role authenticated;
select set_config('test.user_id', :'spr_fin', false);
select pg_temp.check('správa financí: název kategorie jen z mezer neprojde (23514, CHECK názvu)',
  pg_temp.spadne_hlaskou(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev)
                                  values (%L, 'Ostatní', '   ')$s$, :'firma'), '23514', 'nakladove_kategorie_nazev_check'));
select pg_temp.check('správa financí: skupina kategorie jen z mezer neprojde (23514, CHECK skupiny)',
  pg_temp.spadne_hlaskou(format($s$insert into public.nakladove_kategorie (tenant_id, skupina, nazev)
                                  values (%L, '   ', 'Krok115 Bez skupiny')$s$, :'firma'), '23514', 'nakladove_kategorie_skupina_check'));
reset role;
select set_config('test.user_id', '', false);


-- ---- 13g. Jiná chyba návrhu než chybějící tabulka -----------------------
--
-- Oddíl 10 zkouší jen přejmenovanou tabulku (undefined_table). Tady
-- spadne čtení IČO firmy (P0001) — návrh i tak nesmí shodit vložení.
-- Dodavatel s potvrzenou aktivní výchozí kategorií (pivovar → Pivo), ať
-- je vidět, že vložení cestou návrhu opravdu prošlo. Původní funkce se
-- jen přejmenuje a vrátí; výsledek se vyhodnotí až po vrácení (selhaná
-- kontrola by ji jinak nechala podvrženou ve sdílené databázi CI).
alter function app.dodavatel_ico_firmy(uuid) rename to dodavatel_ico_firmy_k115;
create function app.dodavatel_ico_firmy(p_tenant uuid)
returns text language plpgsql stable security definer set search_path = ''
as $$
begin
  raise exception 'krok115: schválná chyba při čtení IČO firmy' using errcode = 'P0001';
end
$$;
set role service_role;
select pg_temp.projde(format('select pg_temp.faktura(%L, %L, %L, %L)', :'firma', 'Krok115 Pivovar s.r.o.', '12345679', 'K115-CH3'))
  as chyba_ico_proslo \gset
reset role;
drop function app.dodavatel_ico_firmy(uuid);
alter function app.dodavatel_ico_firmy_k115(uuid) rename to dodavatel_ico_firmy;
select pg_temp.check('funkce IČO firmy je zpátky (původní, ne podvržená)',
  to_regprocedure('app.dodavatel_ico_firmy_k115(uuid)') is null
  and app.dodavatel_ico_firmy(:'firma') = '21249946');
select pg_temp.check('služba: chyba návrhu jiného druhu (P0001 při čtení IČO firmy) vložení neshodí, faktura bez návrhu — naměřeno: prošlo '
    || :'chyba_ico_proslo' || ', faktura '
    || coalesce((select pg_temp.kat(f.id) from public.faktury f where f.tenant_id = :'firma' and f.cislo_faktury = 'K115-CH3'), '(neuložená)'),
  :'chyba_ico_proslo'::boolean
  and (select pg_temp.kat(f.id) from public.faktury f where f.tenant_id = :'firma' and f.cislo_faktury = 'K115-CH3') = '-/-');
set role service_role;
select pg_temp.faktura(:'firma', 'Krok115 Pivovar s.r.o.', '12345679', 'K115-CH4') as f_ch4 \gset
reset role;
select pg_temp.check('tatáž faktura pivovaru bez chyby: návrh Pivo (podvržená chyba opravdu vzala návrh)',
  pg_temp.kat(:'f_ch4') = '-/' || :'k_pivo');

\echo '== KROK 115 HOTOV ========================================'
