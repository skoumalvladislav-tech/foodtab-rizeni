-- Scénář pro krok 118 — Finance Fáze 0, krok 8: fronta „ke kontrole",
-- nové přečtení faktur přes AI jako návrh.
--
-- Migrace: 20261210170000_precteni_znovu.sql.
-- Zadání: docs/finance-faze0-zadani.md, oddíl 3, Krok 8 (zkouška 9).
--
-- Pokrývá:
--   1. přehled fronty: kolik faktur, kolik se souborem ve Foodtabu (cesta
--      firmy nebo evidence příjmu firmy), bez souboru, jen OneDrive; cizí
--      cesta ani cizí evidence se za soubor nepočítá; čtenář ano, cizí ne;
--   2. spuštění: jen majitel (správce, čtenář ani cizí majitel ne), dávka
--      až po vzorku, vzorek nejvýš 20 (méně, když se zadá méně), jeden běh
--      na firmu, limity;
--   3. zabrání: jen služba, nejstarší faktura se souborem, limit za minutu,
--      přeskočí (možnou) duplicitu, fakturu s platbou a už schválenou nebo
--      zaplacenou (Uhrazeno, Ke kontrole úhrady s ke_kontrole), nic
--      dvakrát; běh skončí sám;
--   4. zápis: návrh faktury nezmění; špatný rozpis DPH, nepovolená sazba,
--      chybějící částka nebo měna z návrhu udělají „ke kontrole";
--      chybějící číslo faktury nebo název dodavatele taky (6h, firma C,
--      otázka 259), číslo i při vyplněném IČO, a takový návrh nejde
--      potvrdit;
--   5. potvrzení: jen faktury.manage za firmu; stav NEJVÝŠ „Ke schválení",
--      nikdy schválený; odmítne návrh ke kontrole, použitý, změněný stav,
--      archiv, platbu (spárovanou), už schválený stav, duplicitu a IČO
--      firmy; sporné IČO přidá do poznámek databáze; nové údaje
--      a duplicita pravidlem kroku 7 (kopie vlastní kopie ne); změna
--      dodavatele zruší odkaz do registru a návrh kategorie; audit bez
--      čísla účtu; zahození návrhu;
--   6. rozpočet, počet, ruční zastavení, chyba účtu, tři chyby po sobě,
--      skutečná cena nad rezervací nebo na stropu, nedokončené čtení
--      (zabrání i založení dalšího běhu), sporné IČO z normalizovaného
--      IČO (firma C); nepřečtené doklady jen ty, které jsou pořád ve
--      frontě, se skutečným počtem (6i);
--   7. přímý zápis: tabulky ani faktury přihlášený ani služba nepřepíše
--      (granty — ověří CI), CHECK návrhu drží i vlastníka;
--   8. RLS: čtenář vidí, cizí ne (ověří CI);
--   9. zkouška 11 a katalog: živé tvary projdou beze změny, spoušť duplicity
--      (redefinice) dál značí při vložení, práva funkcí a tabulek, žádné
--      nové omezení nad fakturami; sdílené příklady rozpisu DPH
--      (PRIKLADY_ROZPISU — čte je i scripts/finance-precteni.test.mjs);
--  10. doplněno po schválných rozbitích (jaB3-k8): zahodit návrh a zastavit
--      běh jen ve firmě p_tenant (cizí majitel s právy ve SVÉ firmě ne);
--      zastavit jen se správou faktur (čtenářka ne); dávka jen po
--      DOKONČENÉM vlastním vzorku (vzorek jiné firmy ani zastavený ne);
--      bez dokončeného převodu (bez řádku, „vraceno" i „probiha") běh
--      nevznikne a zabrání ho zastaví;
--      ruční úhrada blokuje zabrání i potvrzení (zrušená ne); změněná
--      částka (otisk — každý jeho sloupec) potvrzení zastaví; IČO firmy
--      zapsané „CZ…"/s mezerami i převzaté z faktury potvrdit nejde;
--      rezervace po ručním zastavení vrátí false; limit za minutu
--      (odstup 60/za_minutu); návrh bez měny nebo částky „ke kontrole";
--      přehled cizí firmy B počítá jen její faktury (vlastní data, ne
--      fronta jiných scénářů).
--
-- POZOR: PGlite běží jako superuživatel — kontroly grantů a RLS („ověří
-- CI") rozhoduje až workflow Databáze proti PostgreSQL 16.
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

-- Faktura jako ten, kdo je zrovna přihlášený. Čas založení z hodin —
-- pořadí zabrání (nejstarší první) je tak jednoznačné.
create or replace function pg_temp.faktura(
  p_tenant uuid, p_dodavatel text, p_stav text,
  p_cesta text default null, p_odkaz text default null, p_ke_kontrole boolean default false,
  p_onedrive text default null, p_archiv boolean default false, p_castka integer default 0,
  p_mena text default '', p_ico text default null, p_cislo text default null, p_datum date default null,
  p_vs text default null, p_dodavatel_id uuid default null)
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.faktury (tenant_id, dodavatel, dodavatel_ico, cislo_faktury, castka_haleru, datum_vystaveni,
                              stav, mena, priloha_cesta, odkaz_pdf, odkaz_onedrive, ke_kontrole, archivovano,
                              variabilni_symbol, dodavatel_id, vytvoreno_kdy)
  values (p_tenant, p_dodavatel, p_ico, p_cislo, p_castka, p_datum, p_stav, p_mena, p_cesta, p_odkaz, p_onedrive,
          p_ke_kontrole, p_archiv, p_vs, p_dodavatel_id, clock_timestamp())
  returning id into v;
  return v;
end $$;

-- Výsledek přečtení pro precteni_zapsat.
create or replace function pg_temp.vysledek(
  p_stav text, p_dodavatel text, p_ico text, p_cislo text, p_castka bigint, p_mena text,
  p_datum text, p_splatnost text, p_rozpis jsonb,
  p_duvody text[] default '{}', p_poznamky text[] default '{}', p_ucet text default null)
returns jsonb language sql as $$
  select jsonb_build_object(
    'stav', p_stav,
    'hodnoty', jsonb_build_object(
      'typ_dokladu', 'faktura', 'jistota_typu', 'vysoka',
      'dodavatel', p_dodavatel, 'dodavatel_ico', p_ico, 'odberatel', null, 'odberatel_ico', null,
      'cislo_faktury', p_cislo, 'variabilni_symbol', null, 'castka_haleru', p_castka, 'mena', p_mena,
      'datum_vystaveni', p_datum, 'duzp', p_datum, 'splatnost', p_splatnost, 'ucet_dodavatele', p_ucet),
    'rozpis_dph', p_rozpis, 'duvody', to_jsonb(p_duvody), 'poznamky', to_jsonb(p_poznamky),
    'model', 'claude-opus-5-5', 'verze', 'faktura-znovu-v1',
    'tokeny_vstup', 6000, 'tokeny_vystup', 2000, 'cena_mikro_usd', 64000)
$$;

create or replace function pg_temp.vysledek_jiny(p_stav text, p_duvod text, p_cena bigint default 0)
returns jsonb language sql as $$
  select jsonb_build_object('stav', p_stav, 'duvod', p_duvod, 'cena_mikro_usd', p_cena,
                            'tokeny_vstup', 0, 'tokeny_vystup', 0)
$$;

-- Zabrání jako ten, kdo je přihlášený (služba); vrací jsonb nebo chybu.
create or replace function pg_temp.zabrat(p_beh uuid)
returns jsonb language plpgsql as $$
begin
  return public.precteni_zabrat(p_beh);
exception when others then
  return jsonb_build_object('vysledek', 'chyba', 'duvod', sqlstate || ': ' || sqlerrm);
end $$;

-- Limit za minutu pro další zabrání vynulovat (vlastník databáze).
create or replace function pg_temp.uvolnit(p_beh uuid)
returns void language sql as $$
  update public.faktury_precteni_behy set posledni_zabrani_kdy = null where id = p_beh
$$;

-- Potvrzení / zahození / založení jako ten, kdo je přihlášený.
create or replace function pg_temp.potvrd(p_tenant uuid, p_navrh uuid)
returns text language plpgsql as $$
begin
  return 'ok:' || coalesce(public.potvrdit_navrh_precteni(p_tenant, p_navrh), '(null)');
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

create or replace function pg_temp.zahod(p_tenant uuid, p_navrh uuid)
returns text language plpgsql as $$
begin
  perform public.zamitnout_navrh_precteni(p_tenant, p_navrh);
  return 'ok';
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

create or replace function pg_temp.zaloz(p_tenant uuid, p_druh text, p_pocet integer, p_strop bigint, p_za_minutu integer default 6)
returns text language plpgsql as $$
begin
  return 'ok:' || public.precteni_zalozit_beh(p_tenant, p_druh, p_pocet, p_strop, p_za_minutu)::text;
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

-- Přehled fronty jako ten, kdo je přihlášený; chyba = {"chyba": …}
-- (spadne jmenovaná kontrola, ne celý scénář).
create or replace function pg_temp.prehled_volat(p_tenant uuid)
returns text language plpgsql as $$
begin
  return public.precteni_prehled(p_tenant)::text;
exception when others then
  return jsonb_build_object('chyba', sqlstate || ': ' || sqlerrm)::text;
end $$;

-- Stav faktury pro porovnání (vlastník databáze).
create or replace function pg_temp.f(p_faktura uuid)
returns text language sql as $$
  select coalesce((select concat_ws('|', f.stav, f.ke_kontrole::text, f.dodavatel, coalesce(f.dodavatel_ico, '-'),
                                    coalesce(f.cislo_faktury, '-'), f.castka_haleru::text, coalesce(f.mena, '-'),
                                    coalesce(f.datum_vystaveni::text, '-'), coalesce(f.splatnost::text, '-'))
                     from public.faktury f where f.id = p_faktura), '(žádná faktura)')
$$;

create or replace function pg_temp.dup(p_faktura uuid)
returns text language sql as $$
  select coalesce((select coalesce(f.duplicita_rozhodnuti, '-') || '|' || coalesce(f.duplicita::text, '-') || '|'
                          || coalesce(f.duplicita_original::text, '-') || '|' || coalesce(f.duplicita_shoda, '-')
                     from public.faktury f where f.id = p_faktura), '(žádná faktura)')
$$;

-- Příprava jako služba: bez role a bez přihlášeného.
reset role;
select set_config('test.user_id', '', false);


-- =====================================================================
-- PŘÍPRAVA
--
-- Firma A (Faktury otevřené, IČO firmy 21249946 jen v testu):
--   Marie  — majitelka;
--   Ondřej — Faktury čtení + správa za celou firmu (ne majitel);
--   Klára  — jen Faktury čtení.
-- Firma B (cizí): Bohdan — majitel.
-- Firma C (rozpočet a zastavení): Cyril — majitel.
-- Platná IČO dodavatelů jen v testu: 12345679, 22222227, 33333335.
-- =====================================================================

\set maj     11180000-0000-0000-0000-000000000001
\set spr     11180000-0000-0000-0000-000000000002
\set cte     11180000-0000-0000-0000-000000000003
\set cizi    11180000-0000-0000-0000-000000000004
\set cmaj    11180000-0000-0000-0000-000000000005

insert into auth.users (id, email, raw_user_meta_data) values
  (:'maj',  'marie118@foodtab.cz',  '{"full_name":"Marie Stoosmnáctá"}'),
  (:'spr',  'ondrej118@foodtab.cz', '{"full_name":"Ondřej Stoosmnáctý"}'),
  (:'cte',  'klara118@foodtab.cz',  '{"full_name":"Klára Stoosmnáctá"}'),
  (:'cizi', 'bohdan118@foodtab.cz', '{"full_name":"Bohdan Stoosmnáctý"}'),
  (:'cmaj', 'cyril118@foodtab.cz',  '{"full_name":"Cyril Stoosmnáctý"}');

set role authenticated;
select set_config('test.user_id', :'maj', false);
select app.create_tenant('Krok118 Alfa s.r.o.', 'Marie Stoosmnáctá') as firma \gset
select set_config('test.user_id', :'cizi', false);
select app.create_tenant('Krok118 Beta s.r.o.', 'Bohdan Stoosmnáctý') as firma_b \gset
select set_config('test.user_id', :'cmaj', false);
select app.create_tenant('Krok118 Cé s.r.o.', 'Cyril Stoosmnáctý') as firma_c \gset
reset role;
select set_config('test.user_id', '', false);

insert into public.tenant_modules (tenant_id, module_key)
values (:'firma', 'finance'), (:'firma_b', 'finance'), (:'firma_c', 'finance')
on conflict (tenant_id, module_key) do nothing;
update public.tenants set ico = '21249946' where id = :'firma';
update public.tenants set ico = '11111119' where id = :'firma_c';
insert into public.faktury_prevod (tenant_id, stav, zdroj, dokonceno_kdy) values
  (:'firma',   'dokonceno', 'krok118.test', now()),
  (:'firma_b', 'dokonceno', 'krok118.test', now()),
  (:'firma_c', 'dokonceno', 'krok118.test', now());

insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok118_sprava_faktur', 'Krok118 — správa faktur', 'provoz', true) returning id as z_spr \gset
insert into public.positions (tenant_id, key, label, department, active)
values (:'firma', 'krok118_cteni_faktur', 'Krok118 — čtení faktur', 'provoz', true) returning id as z_cte \gset
insert into public.position_permissions (tenant_id, position_id, permission_key) values
  (:'firma', :'z_spr', 'faktury.read'),
  (:'firma', :'z_spr', 'faktury.manage'),
  (:'firma', :'z_cte', 'faktury.read');
insert into public.employees (tenant_id, user_id, position_id, full_name, employment_type) values
  (:'firma', :'spr', :'z_spr', 'Ondřej Stoosmnáctý', 'hpp'),
  (:'firma', :'cte', :'z_cte', 'Klára Stoosmnáctá', 'hpp');
insert into public.memberships (tenant_id, user_id, role_id, scope, status) values
  (:'firma', :'spr', null, 'tenant', 'active'),
  (:'firma', :'cte', null, 'tenant', 'active');

-- Firemní účet a pohyb (spárovaná faktura v oddílu 5).
insert into public.platebni_ucty (tenant_id, branch_id, nazev, typ)
values (:'firma', null, 'Krok118 účet', 'banka') returning id as ucet \gset

-- Schránka a evidence příjmu se souborem (vzor krok117).
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, externi_ucet)
values (:'firma', 'email_dokladu', 'imap', 'zakaznicky', 'Krok118 faktury@', 'pripojeno',
        '{"host": "imap.krok118.cz", "port": 993, "zabezpeceni": "tls", "uzivatel": "faktury@krok118.cz"}')
returning id as schranka \gset
insert into public.integrace_pripojeni (tenant_id, oblast, poskytovatel, rezim, nazev, stav, externi_ucet)
values (:'firma_b', 'email_dokladu', 'imap', 'zakaznicky', 'Krok118 cizí faktury@', 'pripojeno',
        '{"host": "imap.krok118b.cz", "port": 993, "zabezpeceni": "tls", "uzivatel": "faktury@krok118b.cz"}')
returning id as schranka_b \gset

select repeat('1a', 32) as h1, repeat('2b', 32) as h2, repeat('3c', 32) as h3, repeat('4d', 32) as h4,
       repeat('5e', 32) as h5, repeat('6f', 32) as h6 \gset

create or replace function pg_temp.evidence(p_tenant uuid, p_schranka uuid, p_uid int, p_hash text)
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.faktury_prijem (tenant_id, pripojeni_id, slozka, uidvalidity, uid, priloha_cast, priloha_nazev,
                                     priloha_typ, priloha_velikost, priloha_hash, druh, stav, soubor_cesta)
  values (p_tenant, p_schranka, 'INBOX', '1700000118', p_uid, '2', 'FV.pdf', 'application/pdf', 1000, p_hash, 'pdf',
          'vyzaduje_kontrolu', p_tenant::text || '/' || p_hash || '.pdf')
  returning id into v;
  return v;
end $$;

select pg_temp.evidence(:'firma', :'schranka', 1, :'h2') as ev1 \gset
select pg_temp.evidence(:'firma_b', :'schranka_b', 2, :'h6') as ev_b \gset

-- Dodavatel v registru a kategorie (změna dodavatele v oddílu 5).
insert into public.kontakty (tenant_id, nazev, je_dodavatel) values (:'firma', 'K118 Starý dodavatel', true)
returning id as k_stary \gset
insert into public.nakladove_kategorie (tenant_id, skupina, nazev) values (:'firma', 'Krok118', 'Krok118 nápoje')
returning id as kat \gset

select pg_temp.check('příprava: tři firmy s otevřenými Fakturami, A s IČO 21249946',
  (select count(*) from public.faktury_prevod where tenant_id in (:'firma', :'firma_b', :'firma_c') and stav = 'dokonceno') = 3
  and (select ico from public.tenants where id = :'firma') = '21249946');


\echo ''
\echo '== 1. Fronta ke kontrole a přehled ========================================='

-- Faktury jako příjem z e-mailu (služba) v dnešních tvarech (zkouška 11):
-- „Nutná ruční kontrola (…)", prázdný dodavatel, částka 0, měna ''.
set role service_role;
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma' || '/' || :'h1' || '.pdf') as q1 \gset
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_odkaz => 'https://app.foodtab.cz/api/faktury/priloha/' || :'ev1') as q2 \gset
select pg_temp.faktura(:'firma', 'K118 Jen OneDrive', 'Ke schválení', p_ke_kontrole => true,
  p_onedrive => 'https://onedrive.example/k118/1.pdf') as q3 \gset
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (chybí soubor)') as q4 \gset
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma' || '/' || :'h3' || '.pdf', p_archiv => true) as q5 \gset
select pg_temp.faktura(:'firma', 'K118 Mimo frontu', 'Ke kontrole úhrady',
  p_cesta => :'firma' || '/' || :'h4' || '.pdf', p_castka => 1000, p_mena => 'CZK') as q6 \gset
-- Cizí cestu ani cestu s „..“ faktura mít nemůže (CHECK faktury_priloha_firmy
-- z 20261018100000) — app.precteni_soubor je odmítá i sama (kontrola níž).
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (cizí evidence)',
  p_odkaz => 'https://app.foodtab.cz/api/faktury/priloha/' || :'ev_b') as q8 \gset
-- Faktury pro oddíl 5 (každá se souborem).
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma' || '/rucne/' || gen_random_uuid()::text || '.pdf') as q_stav \gset
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma' || '/' || repeat('71', 32) || '.pdf') as q_ico \gset
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma' || '/' || repeat('72', 32) || '.pdf') as q_dup \gset
select pg_temp.faktura(:'firma', 'K118 Starý dodavatel', 'Nutná ruční kontrola (dodavatel nejistý)',
  p_cesta => :'firma' || '/' || repeat('73', 32) || '.pdf', p_dodavatel_id => :'k_stary') as q_dod \gset
select pg_temp.faktura(:'firma', 'K118 Ponechaný s.r.o.', 'Nutná ruční kontrola (částka nečitelná)',
  p_cesta => :'firma' || '/' || repeat('74', 32) || '.pdf', p_dodavatel_id => :'k_stary', p_ico => '33333335') as q_drz \gset
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma' || '/' || repeat('75', 32) || '.pdf') as q_kk \gset
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma' || '/' || repeat('76', 32) || '.pdf') as q_bad \gset
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma' || '/' || repeat('77', 32) || '.pdf') as q_arch \gset
-- Stejný soubor jako q1 → spoušť kroku 7 ji označí za možnou duplicitu.
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma' || '/' || :'h1' || '.pdf') as q_mozna \gset
-- Schválená faktura ke kontrole (ke_kontrole) s platbou — spáruje se níž.
select pg_temp.faktura(:'firma', 'K118 Platba s.r.o.', 'Ke kontrole úhrady', p_ke_kontrole => true,
  p_cesta => :'firma' || '/' || repeat('78', 32) || '.pdf', p_castka => 50000, p_mena => 'CZK',
  p_ico => '12345679', p_cislo => 'FV-118-PL', p_vs => '118118') as q_plac \gset
-- Originál pro duplicitu podle údajů (schválená, mimo frontu).
select pg_temp.faktura(:'firma', 'K118 Duplo s.r.o.', 'Ke kontrole úhrady', p_castka => 24200, p_mena => 'CZK',
  p_ico => '22222227', p_cislo => 'FV-118-DUP', p_datum => date '2026-11-03') as d_orig \gset
-- Už schválené nebo zaplacené faktury s ke_kontrole (převod ho kopíruje
-- nezávisle na stavu): nečtou se a potvrzení je odmítne
-- (app.precteni_stav_k_prepsani). Jsou nejnovější — kdyby je zabrání
-- nehlídalo, vzalo by je až po všech ostatních.
select pg_temp.faktura(:'firma', 'K118 Uhrazená s.r.o.', 'Uhrazeno', p_ke_kontrole => true,
  p_cesta => :'firma' || '/' || repeat('79', 32) || '.pdf', p_castka => 1000, p_mena => 'CZK') as q_uhr \gset
select pg_temp.faktura(:'firma', 'K118 Schválená s.r.o.', 'Ke kontrole úhrady', p_ke_kontrole => true,
  p_cesta => :'firma' || '/' || repeat('7a', 32) || '.pdf', p_castka => 1000, p_mena => 'CZK') as q_kku \gset
-- Cizí firma B má ve frontě VLASTNÍ fakturu se souborem: přehled firmy A
-- ji započítat nesmí a přehled B má jen ji. Kontrola filtru firmy tak
-- nestojí na frontě jiných scénářů (sdílená databáze CI).
select pg_temp.faktura(:'firma_b', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_b' || '/' || repeat('b1', 32) || '.pdf') as q_b \gset
reset role;

update public.faktury set kategorie_navrh = :'kat' where id in (:'q_dod', :'q_drz');

select pg_temp.check('fronta: možná duplicita se stejným souborem jako q1 je označená (spoušť kroku 7) — ' || pg_temp.dup(:'q_mozna'),
  pg_temp.dup(:'q_mozna') = 'mozna|true|' || :'q1' || '|soubor');

-- Soubor podle cesty a evidence (funkce sama, vlastník databáze).
select pg_temp.check('soubor: cesta firmy, ruční nahrání i evidence firmy ano; cizí cesta, cizí evidence a „.." ne',
  app.precteni_soubor(:'firma', :'firma' || '/' || :'h1' || '.pdf', null) = :'firma' || '/' || :'h1' || '.pdf'
  and app.precteni_soubor(:'firma', :'firma' || '/rucne/abc.pdf', null) = :'firma' || '/rucne/abc.pdf'
  and app.precteni_soubor(:'firma', null, 'https://x/api/faktury/priloha/' || :'ev1') = :'firma' || '/' || :'h2' || '.pdf'
  and app.precteni_soubor(:'firma', :'firma_b' || '/' || :'h5' || '.pdf', null) is null
  and app.precteni_soubor(:'firma', null, 'https://x/api/faktury/priloha/' || :'ev_b') is null
  and app.precteni_soubor(:'firma', :'firma' || '/../' || :'firma_b' || '/x.pdf', null) is null
  and app.precteni_soubor(:'firma', :'firma' || '/./x.pdf', null) is null
  and app.precteni_soubor(:'firma', :'firma' || '/a/b/c.pdf', null) is null);

set role authenticated;
select set_config('test.user_id', :'cte', false);
select public.precteni_prehled(:'firma') as prehled \gset
select set_config('test.user_id', :'cizi', false);
select pg_temp.spadne_hlaskou(format('select public.precteni_prehled(%L)', :'firma'), '42501', 'Vidět přijaté faktury') as prehled_cizi \gset
select pg_temp.prehled_volat(:'firma_b') as prehled_b \gset
reset role;
select set_config('test.user_id', '', false);

-- Ve frontě: q1 q2 q3 q4 q8 q_stav q_ico q_dup q_dod q_drz q_kk q_bad
-- q_arch q_mozna q_plac q_uhr q_kku = 17 (q5 v archivu, q6 a d_orig mimo
-- frontu). Se souborem: q1 q2 q_stav q_ico q_dup q_dod q_drz q_kk q_bad
-- q_arch q_mozna q_plac q_uhr q_kku = 14; bez souboru: q3 q4 q8 = 3, z toho
-- jen OneDrive q3. Blokované 4: q_mozna je duplicita; q_plac, q_uhr a q_kku
-- jsou už schválené nebo zaplacené (q_plac platbu zatím nemá). K přečtení 10.
select pg_temp.check('přehled (čtenář Faktur): 17 ve frontě, 14 se souborem, 3 bez, 1 jen OneDrive, 10 k přečtení, 4 blokované — naměřeno: '
    || :'prehled',
  (:'prehled'::jsonb ->> 've_fronte')::int = 17 and (:'prehled'::jsonb ->> 'se_souborem')::int = 14
  and (:'prehled'::jsonb ->> 'bez_souboru')::int = 3 and (:'prehled'::jsonb ->> 'jen_onedrive')::int = 1
  and (:'prehled'::jsonb ->> 'k_precteni')::int = 10 and (:'prehled'::jsonb ->> 'blokovane')::int = 4);
select pg_temp.check('přehled: cizí majitel přehled firmy A nedostane — 42501', :'prehled_cizi'::boolean);
-- Firma B má ve frontě jen q_b (se souborem, nečtená). Kdyby přehled
-- nefiltroval firmu, započítal by i 17 faktur firmy A.
select pg_temp.check('přehled cizí firmy B (její majitel): jen její jedna faktura se souborem k přečtení, nic z firmy A — naměřeno: '
    || :'prehled_b',
  (:'prehled_b'::jsonb ->> 've_fronte')::int = 1 and (:'prehled_b'::jsonb ->> 'se_souborem')::int = 1
  and (:'prehled_b'::jsonb ->> 'k_precteni')::int = 1);

-- Spárovat q_plac (vlastník firmy, krok 2) — pak je blokovaná i ona.
insert into public.transakce (tenant_id, ucet_id, smer, castka_haleru, mena, datum, protistrana, protiucet, vs,
                              zdroj, externi_id)
values (:'firma', :'ucet', 'vydaj', 50000, 'CZK', current_date - 2, 'K118 Platba s.r.o.',
        '19-2000145399/0800', '118118', 'banka_api', 'k118-' || gen_random_uuid()::text)
returning id as pohyb \gset
set role authenticated;
select set_config('test.user_id', :'maj', false);
select coalesce((select stav_faktury from public.sparovat_platbu_s_fakturou(:'firma', :'pohyb', :'q_plac', 50000, null)), '-') as sparovano \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('příprava: q_plac je spárovaná s platbou (potvrzeno) — stav: ' || :'sparovano',
  exists (select 1 from public.platby_faktury p where p.tenant_id = :'firma' and p.faktura = :'q_plac' and p.stav = 'potvrzeno')
  and (select ke_kontrole from public.faktury where id = :'q_plac'));
-- q_plac do neschváleného stavu (vlastník databáze): zabrání i potvrzení
-- ji pak drží jen platba, ne stav.
update public.faktury set stav = 'Ke schválení' where id = :'q_plac';
select pg_temp.check('příprava: q_plac je Ke schválení, ve frontě, s platbou — ' || pg_temp.f(:'q_plac'),
  (select stav = 'Ke schválení' and ke_kontrole from public.faktury where id = :'q_plac')
  and exists (select 1 from public.platby_faktury p where p.tenant_id = :'firma' and p.faktura = :'q_plac' and p.stav = 'potvrzeno'));


\echo ''
\echo '== 2. Spuštění: jen majitel, vzorek, dávka po vzorku, jeden běh ============='

set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.zaloz(:'firma', 'vzorek', 20, 7180000) as z_spr \gset
select set_config('test.user_id', :'cte', false);
select pg_temp.zaloz(:'firma', 'vzorek', 20, 7180000) as z_cte \gset
select set_config('test.user_id', :'cizi', false);
select pg_temp.zaloz(:'firma', 'vzorek', 20, 7180000) as z_cizi \gset
select set_config('test.user_id', :'maj', false);
select pg_temp.zaloz(:'firma', 'davka', 50, 7180000) as z_davka \gset
select pg_temp.zaloz(:'firma', 'vzorek', 20, 0) as z_strop0 \gset
select pg_temp.zaloz(:'firma', 'vzorek', 20, 250000001) as z_strop_moc \gset
select pg_temp.zaloz(:'firma', 'vzorek', 20, 7180000, 31) as z_minuta \gset
select pg_temp.zaloz(:'firma', 'jiny', 20, 7180000) as z_druh \gset
select pg_temp.zaloz(:'firma', 'vzorek', 25, 7180000, 6) as z_ok \gset
select pg_temp.zaloz(:'firma', 'vzorek', 20, 7180000) as z_druhy \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('spuštění: správce faktur (ne majitel) — 42501, jen majitel', :'z_spr' like 'chyba 42501: %jen majitel%');
select pg_temp.check('spuštění: čtenář Faktur — 42501', :'z_cte' like 'chyba 42501:%');
select pg_temp.check('spuštění: majitel cizí firmy pro firmu A — 42501', :'z_cizi' like 'chyba 42501:%');
select pg_temp.check('spuštění: dávka před vzorkem neprojde — ' || :'z_davka', :'z_davka' like 'chyba 23514: %Nejdřív přečtěte vzorek%');
select pg_temp.check('spuštění: strop 0, strop nad 250 USD, 31 za minutu a neznámý druh neprojdou',
  :'z_strop0' like 'chyba 23514: %Strop%' and :'z_strop_moc' like 'chyba 23514: %Strop%'
  and :'z_minuta' like 'chyba 23514: %za minutu%' and :'z_druh' like 'chyba 23514: %druh%');
select pg_temp.check('spuštění: majitelka spustí vzorek — ' || :'z_ok', :'z_ok' like 'ok:%');
select substr(:'z_ok', 4) as beh \gset
select pg_temp.check('spuštění: vzorek má nejvýš 20 faktur (zadáno 25), běží, strop a limit podle zadání, spustila Marie',
  (select max_pocet = 20 and stav = 'bezi' and druh = 'vzorek' and strop_mikro_usd = 7180000 and za_minutu = 6
          and spustil = :'maj' and skonceno_kdy is null
     from public.faktury_precteni_behy where id = :'beh'));
select pg_temp.check('spuštění: druhý běh, když jeden běží, neprojde — ' || :'z_druhy', :'z_druhy' like 'chyba 23514: %Už běží%');
select pg_temp.check('spuštění: v auditu (kdo, druh, strop)',
  exists (select 1 from public.audit_log where tenant_id = :'firma' and action = 'faktury.precteni_spusteno'
           and entity_id = :'beh' and actor_id = :'maj' and after ->> 'druh' = 'vzorek'
           and (after ->> 'strop_mikro_usd')::bigint = 7180000));
select pg_temp.check('souběh: druhý běžící běh nevloží ani vlastník databáze — 23505 (unikátní index)',
  pg_temp.spadne_hlaskou(format($s$insert into public.faktury_precteni_behy (tenant_id, druh, max_pocet, strop_mikro_usd, za_minutu)
                                  values (%L, 'vzorek', 20, 1000, 6)$s$, :'firma'), '23505', ''));


\echo ''
\echo '== 3. Zabrání: jen služba, nejstarší se souborem, limit za minutu =========='

set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.spadne_hlaskou(format('select public.precteni_zabrat(%L)', :'beh'), '42501', '') as zabrat_prihlaseny \gset
select pg_temp.spadne_hlaskou(format('select public.precteni_zapsat(%L, %L, %L)', :'beh', :'q1', '{"stav":"chyba"}'), '42501', '') as zapsat_prihlaseny \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('zabrání a zápis výsledku přihlášený nespustí (ani majitel) — 42501',
  :'zabrat_prihlaseny'::boolean and :'zapsat_prihlaseny'::boolean);

set role service_role;
select pg_temp.zabrat(:'beh') as z1 \gset
select pg_temp.zabrat(:'beh') as z1b \gset
reset role;
select pg_temp.check('zabrání: první je nejstarší faktura se souborem (q1) i s cestou — ' || :'z1',
  :'z1'::jsonb ->> 'vysledek' = 'faktura' and :'z1'::jsonb ->> 'faktura' = :'q1'
  and :'z1'::jsonb ->> 'soubor' = :'firma' || '/' || :'h1' || '.pdf');
select pg_temp.check('zabrání: hned další čeká na limit za minutu (6/min = 10 s) — ' || :'z1b',
  :'z1b'::jsonb ->> 'vysledek' = 'cekat' and (:'z1b'::jsonb ->> 'cekat_ms')::int between 1 and 10000);
select pg_temp.check('zabrání: počítadlo 1 a položka q1 zabraná',
  (select zabrano from public.faktury_precteni_behy where id = :'beh') = 1
  and exists (select 1 from public.faktury_precteni_polozky where beh = :'beh' and faktura = :'q1' and stav = 'zabrano'));


\echo ''
\echo '== 4. Rezervace ceny a zápis: návrh fakturu nemění ========================='

select app.precteni_otisk(f) as otisk_q1_pred, pg_temp.f(:'q1') as f_q1_pred from public.faktury f where f.id = :'q1' \gset

set role service_role;
select public.precteni_rezervovat(:'beh', :'q1', 400000) as rez1 \gset
select public.precteni_zapsat(:'beh', :'q1', pg_temp.vysledek('navrh', 'K118 Alfa Nápoje s.r.o.', '12345679', 'FV-118-1',
  12100, 'CZK', '2026-11-02', '2026-11-16', '[{"sazba":21,"zaklad":10000,"dph":2100}]'::jsonb,
  p_poznamky => '{"Nepoznal jsem odběratele"}', p_ucet => '19-2000145399/0800')) as n1 \gset
select pg_temp.spadne_hlaskou(format('select public.precteni_zapsat(%L, %L, %L)', :'beh', :'q1',
  pg_temp.vysledek_jiny('chyba', 'znovu')), '23514', 'není zabraná') as zapsat_znovu \gset
reset role;

select pg_temp.check('rezervace: horní mez 0,40 USD se vejde do stropu 7,18 USD — true, započteno',
  :'rez1'::boolean and (select odhad_mikro_usd from public.faktury_precteni_behy where id = :'beh') = 400000);
select pg_temp.check('zápis: dobrý návrh má stav navrh, rozpis, poznámku a snímek stavu faktury',
  (select stav = 'navrh' and castka_haleru = 12100 and mena = 'CZK' and dodavatel = 'K118 Alfa Nápoje s.r.o.'
          and poznamky[1] = 'Nepoznal jsem odběratele' and cardinality(duvody) = 0
          and faktura_stav = 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)'
          and faktura_otisk = :'otisk_q1_pred'
     from public.faktury_navrhy_precteni where id = :'n1'));
select pg_temp.check('zápis: faktura q1 se NEZMĚNILA (stav, částka, dodavatel, fronta) — ' || pg_temp.f(:'q1'),
  pg_temp.f(:'q1') = :'f_q1_pred'
  and (select app.precteni_otisk(f) from public.faktury f where f.id = :'q1') = :'otisk_q1_pred');
select pg_temp.check('zápis: běh počítá přečtené, návrhy, tokeny a skutečnou cenu; položka navrh',
  (select precteno = 1 and navrhu = 1 and ke_kontrole = 0 and skutecne_mikro_usd = 64000 and tokeny_vstup = 6000
          and tokeny_vystup = 2000 and chyby_po_sobe = 0
     from public.faktury_precteni_behy where id = :'beh')
  and (select stav from public.faktury_precteni_polozky where beh = :'beh' and faktura = :'q1') = 'navrh');
select pg_temp.check('zápis: vyřízenou fakturu nejde zapsat podruhé', :'zapsat_znovu'::boolean);
select pg_temp.check('zápis: sporné IČO přidá do poznámek databáze (pod 12345679 je i K118 Platba) — naměřeno: '
    || coalesce((select array_to_string(poznamky, ' | ') from public.faktury_navrhy_precteni where id = :'n1'), '(žádný návrh)'),
  (select poznamky = array['Nepoznal jsem odběratele',
                           'Pod IČO 12345679 je ve firmě víc různých dodavatelů (sporné IČO) — zkontrolujte, že dodavatel sedí']
     from public.faktury_navrhy_precteni where id = :'n1'));

-- Další faktury vzorku (každé zabrání s vynulovaným limitem za minutu).
select pg_temp.uvolnit(:'beh');
set role service_role;
select pg_temp.zabrat(:'beh') ->> 'faktura' as z2 \gset
select public.precteni_rezervovat(:'beh', :'z2', 400000) as rez2 \gset
-- Rozpis o 5 Kč vedle: databáze z „navrh" udělá „ke kontrole".
select public.precteni_zapsat(:'beh', :'z2', pg_temp.vysledek('navrh', 'K118 Beta s.r.o.', null, 'FV-118-2',
  12100, 'CZK', '2026-11-02', null, '[{"sazba":21,"zaklad":9600,"dph":2016}]'::jsonb)) as n2 \gset
reset role;
select pg_temp.check('zabrání: druhá je q2 (soubor přes evidence příjmu)', :'z2' = :'q2');
select pg_temp.check('zápis: rozpis o 5 Kč vedle — databáze návrh uloží jako ke kontrole s důvodem',
  (select stav = 'ke_kontrole' and duvody @> array['Kontrola databáze: rozpis DPH nesedí s částkou nebo má nepovolenou sazbu.']
     from public.faktury_navrhy_precteni where id = :'n2')
  and (select stav from public.faktury_precteni_polozky where beh = :'beh' and faktura = :'q2') = 'ke_kontrole');

select pg_temp.uvolnit(:'beh');
set role service_role;
select pg_temp.zabrat(:'beh') ->> 'faktura' as z3 \gset
select public.precteni_rezervovat(:'beh', :'z3', 400000) as r3 \gset
select public.precteni_zapsat(:'beh', :'z3', pg_temp.vysledek('navrh', 'K118 Gama s.r.o.', '33333335', 'FV-118-3',
  11200, 'CZK', '2026-11-04', '2026-11-18', '[{"sazba":12,"zaklad":10000,"dph":1200}]'::jsonb)) as n_stav \gset
reset role;
select pg_temp.uvolnit(:'beh');
set role service_role;
select pg_temp.zabrat(:'beh') ->> 'faktura' as z4 \gset
select public.precteni_rezervovat(:'beh', :'z4', 400000) as r4 \gset
-- IČO dodavatele = IČO firmy: databáze zápis pustí, potvrzení ne.
select public.precteni_zapsat(:'beh', :'z4', pg_temp.vysledek('navrh', 'Krok118 Alfa s.r.o.', '21249946', 'FV-118-4',
  10000, 'CZK', '2026-11-04', null, '[{"sazba":0,"zaklad":10000,"dph":0}]'::jsonb)) as n_ico \gset
reset role;
select pg_temp.uvolnit(:'beh');
set role service_role;
select pg_temp.zabrat(:'beh') ->> 'faktura' as z5 \gset
select public.precteni_rezervovat(:'beh', :'z5', 400000) as r5 \gset
select public.precteni_zapsat(:'beh', :'z5', pg_temp.vysledek('navrh', 'K118 Duplo s.r.o.', '22222227', 'FV-118-DUP',
  24200, 'CZK', '2026-11-03', null, '[{"sazba":21,"zaklad":20000,"dph":4200}]'::jsonb)) as n_dup \gset
reset role;
select pg_temp.uvolnit(:'beh');
set role service_role;
select pg_temp.zabrat(:'beh') ->> 'faktura' as z6 \gset
select public.precteni_rezervovat(:'beh', :'z6', 400000) as r6 \gset
select public.precteni_zapsat(:'beh', :'z6', pg_temp.vysledek('navrh', 'K118 Nový dodavatel s.r.o.', null, 'FV-118-6',
  5000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":5000,"dph":0}]'::jsonb)) as n_dod \gset
reset role;
select pg_temp.uvolnit(:'beh');
set role service_role;
select pg_temp.zabrat(:'beh') ->> 'faktura' as z7 \gset
select public.precteni_rezervovat(:'beh', :'z7', 400000) as r7 \gset
-- Stejný dodavatel jen jinak zapsaný (normalizace) — odkaz do registru zůstane.
select public.precteni_zapsat(:'beh', :'z7', pg_temp.vysledek('navrh', 'K118 PONECHANÝ, s.r.o.', '33333335', 'FV-118-7',
  2100, 'CZK', '2026-11-05', null, '[{"sazba":21,"zaklad":1736,"dph":364}]'::jsonb)) as n_drz \gset
reset role;
select pg_temp.uvolnit(:'beh');
set role service_role;
select pg_temp.zabrat(:'beh') ->> 'faktura' as z8 \gset
select public.precteni_rezervovat(:'beh', :'z8', 400000) as r8 \gset
select public.precteni_zapsat(:'beh', :'z8', pg_temp.vysledek('ke_kontrole', 'K118 Kappa s.r.o.', null, 'FV-118-8',
  3000, 'CZK', '2026-11-05', null, '[]'::jsonb, p_duvody => '{"Součet základů a DPH nesedí s částkou k úhradě"}')) as n_kk \gset
reset role;
select pg_temp.uvolnit(:'beh');
set role service_role;
select pg_temp.zabrat(:'beh') ->> 'faktura' as z9 \gset
select public.precteni_rezervovat(:'beh', :'z9', 400000) as r9 \gset
-- Sazba 15 % (dřívější snížená) — nepovolená.
select public.precteni_zapsat(:'beh', :'z9', pg_temp.vysledek('navrh', 'K118 Lambda s.r.o.', null, 'FV-118-9',
  11500, 'CZK', '2026-11-05', null, '[{"sazba":15,"zaklad":10000,"dph":1500}]'::jsonb)) as n_bad \gset
reset role;
select pg_temp.uvolnit(:'beh');
set role service_role;
select pg_temp.zabrat(:'beh') ->> 'faktura' as z10 \gset
select public.precteni_rezervovat(:'beh', :'z10', 400000) as r10 \gset
select public.precteni_zapsat(:'beh', :'z10', pg_temp.vysledek('navrh', 'K118 Archiv s.r.o.', null, 'FV-118-10',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as n_arch \gset
reset role;
select pg_temp.uvolnit(:'beh');
set role service_role;
select pg_temp.zabrat(:'beh') as z11 \gset
reset role;

select pg_temp.check('zabrání: pořadí podle stáří — q_stav, q_ico, q_dup, q_dod, q_drz, q_kk, q_bad, q_arch',
  :'z3' = :'q_stav' and :'z4' = :'q_ico' and :'z5' = :'q_dup' and :'z6' = :'q_dod' and :'z7' = :'q_drz'
  and :'z8' = :'q_kk' and :'z9' = :'q_bad' and :'z10' = :'q_arch');
select pg_temp.check('zápis: sazba 15 % — databáze návrh uloží jako ke kontrole',
  (select stav from public.faktury_navrhy_precteni where id = :'n_bad') = 'ke_kontrole');
select pg_temp.check('zabrání: bez souboru, cizí soubor, archiv, mimo frontu, možnou duplicitu, spárovanou ani už schválenou nebere; běh skončil sám — ' || :'z11',
  :'z11'::jsonb ->> 'vysledek' = 'konec'
  and (select stav = 'dokonceno' and skonceno_kdy is not null and zabrano = 10 from public.faktury_precteni_behy where id = :'beh')
  and not exists (select 1 from public.faktury_precteni_polozky
                   where beh = :'beh' and faktura in (:'q3', :'q4', :'q5', :'q6', :'q8', :'q_mozna', :'q_plac', :'d_orig', :'q_uhr', :'q_kku')));
select pg_temp.check('rezervace: deset dokladů po 0,40 USD = 4,00 USD, strop nepřekročen',
  (select odhad_mikro_usd = 4000000 and odhad_mikro_usd <= strop_mikro_usd from public.faktury_precteni_behy where id = :'beh'));
select pg_temp.check('zápis: jediný název pod IČO (Duplo, Ponechaný jinak zapsaný) sporné není',
  (select bool_and(not exists (select 1 from unnest(n.poznamky) p where p like '%sporné%'))
     from public.faktury_navrhy_precteni n where n.id in (:'n_dup', :'n_drz')));

-- Návrhy pro faktury, které zabrání přeskočilo (duplicita, platba): položka
-- přímo jako vlastník databáze, zápis jako služba — potvrzení je odmítne.
insert into public.faktury_precteni_polozky (tenant_id, beh, faktura) values
  (:'firma', :'beh', :'q_mozna'), (:'firma', :'beh', :'q_plac'), (:'firma', :'beh', :'q_uhr'), (:'firma', :'beh', :'q_kku');
set role service_role;
select public.precteni_zapsat(:'beh', :'q_mozna', pg_temp.vysledek('navrh', 'K118 Mozna s.r.o.', null, 'FV-118-M',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as n_mozna \gset
select public.precteni_zapsat(:'beh', :'q_plac', pg_temp.vysledek('navrh', 'K118 Platba s.r.o.', '12345679', 'FV-118-PL',
  50000, 'CZK', '2026-11-05', null, '[{"sazba":21,"zaklad":41322,"dph":8678}]'::jsonb)) as n_plac \gset
select public.precteni_zapsat(:'beh', :'q_uhr', pg_temp.vysledek('navrh', 'K118 Uhrazená s.r.o.', null, 'FV-118-U',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as n_uhr \gset
select public.precteni_zapsat(:'beh', :'q_kku', pg_temp.vysledek('navrh', 'K118 Schválená s.r.o.', null, 'FV-118-K',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as n_kku \gset
reset role;


\echo ''
\echo '== 5. Potvrzení: jen faktury.manage, nejvýš Ke schválení ==================='

set role authenticated;
select set_config('test.user_id', :'cte', false);
select pg_temp.potvrd(:'firma', :'n1') as p_cte \gset
select set_config('test.user_id', :'cizi', false);
select pg_temp.potvrd(:'firma', :'n1') as p_cizi \gset
select pg_temp.potvrd(:'firma_b', :'n1') as p_cizi_b \gset
select set_config('test.user_id', :'spr', false);
select pg_temp.potvrd(:'firma_b', :'n1') as p_spr_b \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('potvrzení: čtenář Faktur — 42501 (právo Zadávat, schvalovat a mazat faktury)',
  :'p_cte' like 'chyba 42501: %Zadávat, schvalovat a mazat faktury%');
select pg_temp.check('potvrzení: cizí majitel návrh firmy A nepotvrdí ani přes svou firmu',
  :'p_cizi' like 'chyba 42501:%' and :'p_cizi_b' like 'chyba 23514: Návrh se nenašel%');
select pg_temp.check('potvrzení: správce firmy A přes cizí firmu — 42501', :'p_spr_b' like 'chyba 42501:%');
select pg_temp.check('potvrzení: po odmítnutích je faktura q1 pořád beze změny a návrh otevřený',
  pg_temp.f(:'q1') = :'f_q1_pred' and (select stav from public.faktury_navrhy_precteni where id = :'n1') = 'navrh');

-- q_stav: správce mezitím změní stav (zůstává ve frontě).
set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.zmeneno(format($s$update public.faktury set stav = 'Nutná ruční kontrola (zavolat dodavateli)' where id = %L$s$, :'q_stav')) as u_stav \gset
-- q_arch: správce ji archivuje.
select pg_temp.zmeneno(format('update public.faktury set archivovano = true where id = %L', :'q_arch')) as u_arch \gset
select pg_temp.potvrd(:'firma', :'n1') as p1 \gset
select pg_temp.potvrd(:'firma', :'n1') as p1_znovu \gset
select pg_temp.potvrd(:'firma', :'n2') as p_kk_db \gset
select pg_temp.potvrd(:'firma', :'n_kk') as p_kk \gset
select pg_temp.potvrd(:'firma', :'n_stav') as p_stav \gset
select pg_temp.potvrd(:'firma', :'n_arch') as p_arch \gset
select pg_temp.potvrd(:'firma', :'n_ico') as p_ico \gset
select pg_temp.potvrd(:'firma', :'n_mozna') as p_mozna \gset
select pg_temp.potvrd(:'firma', :'n_plac') as p_plac \gset
select pg_temp.potvrd(:'firma', :'n_uhr') as p_uhr \gset
select pg_temp.potvrd(:'firma', :'n_kku') as p_kku \gset
select pg_temp.potvrd(:'firma', :'n_dup') as p_dup \gset
select pg_temp.potvrd(:'firma', :'n_dod') as p_dod \gset
select pg_temp.potvrd(:'firma', :'n_drz') as p_drz \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('příprava: správce změnil stav q_stav a archivoval q_arch (1 a 1 řádek)', :'u_stav' = '1' and :'u_arch' = '1');
select pg_temp.check('potvrzení: správce faktur potvrdí — výsledek „Ke schválení" — ' || :'p1', :'p1' = 'ok:Ke schválení');
select pg_temp.check('potvrzení: faktura má přečtené údaje, ke_kontrole pryč, stav Ke schválení — ' || pg_temp.f(:'q1'),
  pg_temp.f(:'q1') = 'Ke schválení|false|K118 Alfa Nápoje s.r.o.|12345679|FV-118-1|12100|CZK|2026-11-02|2026-11-16'
  and (select ucet_dodavatele = '19-2000145399/0800' and duzp = date '2026-11-02' from public.faktury where id = :'q1'));
select pg_temp.check('potvrzení: NIKDY schválený ani zaplacený stav (Ke kontrole úhrady, Neuhrazeno, Uhrazeno…)',
  (select stav not in ('Ke kontrole úhrady', 'Neuhrazeno', 'Uhrazeno', 'Částečně uhrazeno') and stav = 'Ke schválení'
     from public.faktury where id = :'q1'));
select pg_temp.check('potvrzení: poznámka nese poznámky čtení (chybějící odběratel jen jako poznámka)',
  (select poznamka_kontroly like 'Údaje z nového přečtení (AI) potvrdil člověk.%Nepoznal jsem odběratele%'
     from public.faktury where id = :'q1'));
select pg_temp.check('potvrzení: návrh je použitý, kdo a kdy', (select stav = 'pouzity' and vyridil = :'spr' and vyrizeno_kdy is not null
     from public.faktury_navrhy_precteni where id = :'n1'));
select pg_temp.check('potvrzení: originál vlastní možné duplicity (q_mozna) se sám za duplicitu neoznačí — ' || pg_temp.dup(:'q1'),
  pg_temp.dup(:'q1') = '-|false|-|-');
select pg_temp.check('potvrzení: audit — kdo, před a po, BEZ čísla účtu',
  exists (select 1 from public.audit_log
           where tenant_id = :'firma' and action = 'faktury.precteni_potvrzeno' and entity_type = 'faktura'
             and entity_id = :'q1' and actor_id = :'spr'
             and after ->> 'stav' = 'Ke schválení' and before ->> 'stav' like 'Nutná ruční kontrola%'
             and after ->> 'navrh' = :'n1' and (after ->> 'ucet_zmenen')::boolean
             and not (after ? 'ucet_dodavatele') and not (before ? 'ucet_dodavatele')
             and position('2000145399' in after::text) = 0 and position('2000145399' in before::text) = 0));
select pg_temp.check('potvrzení: použitý návrh podruhé neprojde — ' || :'p1_znovu', :'p1_znovu' like 'chyba 23514: Návrh už neplatí%');
select pg_temp.check('potvrzení: návrh ke kontrole (z databáze i z TS) neprojde',
  :'p_kk_db' like 'chyba 23514: %důvody ke kontrole%' and :'p_kk' like 'chyba 23514: %důvody ke kontrole%');
select pg_temp.check('potvrzení: změněný stav faktury neprojde — ' || :'p_stav', :'p_stav' like 'chyba 23514: Stav faktury se od přečtení změnil%');
select pg_temp.check('potvrzení: archivovaná faktura neprojde — ' || :'p_arch', :'p_arch' like 'chyba 23514: %není ve frontě%');
-- Celá hláška: radí jen to, co jde v aplikaci udělat (údaje faktury se
-- opravit nedají — otázka 258).
select pg_temp.check('potvrzení: IČO dodavatele = IČO firmy neprojde a hláška vede do fronty, ne k opravě faktury — ' || :'p_ico',
  :'p_ico' = 'chyba 23514: IČO dodavatele (21249946) je IČO vaší firmy — návrh nejde potvrdit (nejspíš prohozený dodavatel a odběratel). Návrh zahoďte a fakturu vyřiďte ve frontě ručně.');
select pg_temp.check('potvrzení: možná duplicita neprojde — ' || :'p_mozna', :'p_mozna' like 'chyba 23514: %duplicita%');
select pg_temp.check('potvrzení: spárovaná faktura neprojde — ' || :'p_plac', :'p_plac' like 'chyba 23514: %spárovanou platbu%');
select pg_temp.check('potvrzení: už schválená nebo zaplacená faktura (Uhrazeno, Ke kontrole úhrady) neprojde a zůstane, jak byla — '
    || :'p_uhr' || ' / ' || :'p_kku',
  :'p_uhr' like 'chyba 23514: Faktura je ve stavu „Uhrazeno"%' and :'p_kku' like 'chyba 23514: Faktura je ve stavu „Ke kontrole úhrady"%'
  and pg_temp.f(:'q_uhr') = 'Uhrazeno|true|K118 Uhrazená s.r.o.|-|-|1000|CZK|-|-'
  and pg_temp.f(:'q_kku') = 'Ke kontrole úhrady|true|K118 Schválená s.r.o.|-|-|1000|CZK|-|-'
  and (select count(*) from public.faktury_navrhy_precteni where id in (:'n_uhr', :'n_kku') and stav = 'navrh') = 2);
select pg_temp.check('potvrzení: odmítnuté faktury zůstaly beze změny ve frontě',
  (select count(*) from public.faktury
    where id in (:'q_stav', :'q_ico', :'q_mozna', :'q_plac', :'q_kk', :'q_bad')
      and (ke_kontrole or stav like 'Nutná ruční kontrola%')) = 6
  and pg_temp.f(:'q_ico') = 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)|false||-|-|0||-|-');
select pg_temp.check('potvrzení: shoda s jinou fakturou podle údajů → možná duplicita pravidlem kroku 7 — ' || pg_temp.dup(:'q_dup'),
  :'p_dup' = 'ok:Ke schválení' and pg_temp.dup(:'q_dup') = 'mozna|true|' || :'d_orig' || '|udaje'
  and (select stav from public.faktury where id = :'q_dup') = 'Ke schválení');
select pg_temp.check('potvrzení: jiný dodavatel → odkaz do registru i návrh kategorie zrušené',
  :'p_dod' = 'ok:Ke schválení'
  and (select dodavatel = 'K118 Nový dodavatel s.r.o.' and dodavatel_id is null and dodavatel_slouceni is null and kategorie_navrh is null
         from public.faktury where id = :'q_dod'));
select pg_temp.check('potvrzení: týž dodavatel jinak zapsaný → odkaz do registru i návrh kategorie zůstanou',
  :'p_drz' = 'ok:Ke schválení'
  and (select dodavatel_id = :'k_stary' and kategorie_navrh = :'kat' and dodavatel = 'K118 PONECHANÝ, s.r.o.'
         from public.faktury where id = :'q_drz'));

-- Zahození.
set role authenticated;
select set_config('test.user_id', :'cte', false);
select pg_temp.zahod(:'firma', :'n_bad') as zh_cte \gset
select set_config('test.user_id', :'spr', false);
select pg_temp.zahod(:'firma', :'n_bad') as zh_spr \gset
select pg_temp.zahod(:'firma', :'n_bad') as zh_znovu \gset
select pg_temp.zahod(:'firma', :'n1') as zh_pouzity \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('zahození: čtenář ne (42501), správce ano, podruhé ani použitý ne',
  :'zh_cte' like 'chyba 42501:%' and :'zh_spr' = 'ok' and :'zh_znovu' like 'chyba 23514:%' and :'zh_pouzity' like 'chyba 23514:%');
select pg_temp.check('zahození: návrh zamítnutý, faktura zůstává ve frontě beze změny',
  (select stav = 'zamitnuty' and vyridil = :'spr' from public.faktury_navrhy_precteni where id = :'n_bad')
  and pg_temp.f(:'q_bad') = 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)|false||-|-|0||-|-');


\echo ''
\echo '== 6. Rozpočet, počet, zastavení, chyba účtu (firma C) ====================='

set role service_role;
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('c1', 32) || '.pdf') as c1 \gset
reset role;

set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select substr(pg_temp.zaloz(:'firma_c', 'vzorek', 1, 100000000, 30), 4) as v1 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zabrat(:'v1') ->> 'faktura' as cz1 \gset
select public.precteni_rezervovat(:'v1', :'cz1', 359000) as cr1 \gset
select public.precteni_zapsat(:'v1', :'cz1', pg_temp.vysledek('navrh', 'K118 Cé dodavatel', null, 'C-1',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as cn1 \gset
reset role;
select pg_temp.uvolnit(:'v1');
set role service_role;
select pg_temp.zabrat(:'v1') as cz1_konec \gset
reset role;
select pg_temp.check('firma C: vzorek přečte jedinou fakturu a skončí (dokončeno)',
  :'cz1' = :'c1' and :'cz1_konec'::jsonb ->> 'vysledek' = 'konec'
  and (select stav from public.faktury_precteni_behy where id = :'v1') = 'dokonceno');
select pg_temp.check('firma C: vzorek se zadaným počtem 1 má max_pocet 1, ne 20 — menší zadaný počet platí — naměřeno: '
    || coalesce((select max_pocet::text from public.faktury_precteni_behy where id = :'v1'), '(žádný běh)'),
  (select max_pocet from public.faktury_precteni_behy where id = :'v1') = 1);

set role service_role;
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('c2', 32) || '.pdf') as c2 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('c3', 32) || '.pdf') as c3 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('c4', 32) || '.pdf') as c4 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('c5', 32) || '.pdf') as c5 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('c6', 32) || '.pdf') as c6 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('c7', 32) || '.pdf') as c7 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('c8', 32) || '.pdf') as c8 \gset
reset role;

-- 6a. Počet: dávka s jednou fakturou skončí po jedné.
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select pg_temp.zaloz(:'firma_c', 'davka', 1, 10000000, 30) as d1_zal \gset
reset role;
select set_config('test.user_id', '', false);
select substr(:'d1_zal', 4) as d1 \gset
set role service_role;
select pg_temp.zabrat(:'d1') ->> 'faktura' as dz1 \gset
select public.precteni_rezervovat(:'d1', :'dz1', 359000) as dr1 \gset
select public.precteni_zapsat(:'d1', :'dz1', pg_temp.vysledek('ke_kontrole', 'K118 Cé dva', null, 'C-2',
  1000, 'CZK', '2026-11-05', null, '[]'::jsonb, p_duvody => '{"Druh dokladu není jistý"}')) as dn1 \gset
reset role;
select pg_temp.uvolnit(:'d1');
set role service_role;
select pg_temp.zabrat(:'d1') as dz1_konec \gset
reset role;
select pg_temp.check('dávka po dokončeném vzorku jde spustit — ' || :'d1_zal', :'d1_zal' like 'ok:%');
select pg_temp.check('počet: dávka s jednou fakturou skončí po jedné — ' || :'dz1_konec',
  :'dz1' = :'c2' and :'dz1_konec'::jsonb ->> 'duvod' like 'Přečten celý počet%'
  and (select stav = 'dokonceno' and zabrano = 1 from public.faktury_precteni_behy where id = :'d1'));

-- 6b. Rozpočet: strop 0,50 USD, dva doklady po 0,359 USD se nevejdou.
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select substr(pg_temp.zaloz(:'firma_c', 'davka', 10, 500000, 30), 4) as d2 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zabrat(:'d2') ->> 'faktura' as dz2a \gset
select public.precteni_rezervovat(:'d2', :'dz2a', 359000) as dr2a \gset
select public.precteni_zapsat(:'d2', :'dz2a', pg_temp.vysledek('navrh', 'K118 Cé tři', null, 'C-3',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as dn2a \gset
reset role;
select pg_temp.uvolnit(:'d2');
set role service_role;
select pg_temp.zabrat(:'d2') ->> 'faktura' as dz2b \gset
select public.precteni_rezervovat(:'d2', :'dz2b', 359000) as dr2b \gset
select pg_temp.zabrat(:'d2') as dz2_konec \gset
reset role;
select pg_temp.check('rozpočet: první doklad se vejde (0,359 z 0,50 USD)', :'dr2a'::boolean and :'dz2a' = :'c3');
select pg_temp.check('rozpočet: druhý by strop překročil — false, AI se nevolá, běh zastaven „Došel rozpočet" — '
    || coalesce((select duvod_zastaveni from public.faktury_precteni_behy where id = :'d2'), '(běh nezastavený)'),
  not :'dr2b'::boolean and :'dz2b' = :'c4'
  and (select stav = 'zastaveno' and duvod_zastaveni like 'Došel rozpočet: další doklad by mohl stát až 0.36 USD%'
              and odhad_mikro_usd = 359000 and zabrano = 1
         from public.faktury_precteni_behy where id = :'d2')
  and :'dz2_konec'::jsonb ->> 'vysledek' = 'konec');
select pg_temp.check('rozpočet: doklad, na který nezbylo, nemá položku — přečte se příště',
  not exists (select 1 from public.faktury_precteni_polozky where faktura = :'c4'));

-- 6c. Ruční zastavení a zápis čtení, které už běželo; chyba účtu.
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select substr(pg_temp.zaloz(:'firma_c', 'davka', 10, 10000000, 30), 4) as d3 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zabrat(:'d3') ->> 'faktura' as dz3 \gset
select public.precteni_rezervovat(:'d3', :'dz3', 359000) as dr3 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'cte', false);
select pg_temp.spadne_hlaskou(format('select public.precteni_zastavit_beh(%L, %L)', :'firma_c', :'d3'), '42501', '') as stop_cizi \gset
select set_config('test.user_id', :'cmaj', false);
select pg_temp.zmeneno(format('select public.precteni_zastavit_beh(%L, %L)', :'firma_c', :'d3')) as stop_maj \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select public.precteni_zapsat(:'d3', :'dz3', pg_temp.vysledek('navrh', 'K118 Cé čtyři', null, 'C-4',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as dn3 \gset
select pg_temp.zabrat(:'d3') as dz3_konec \gset
reset role;
select pg_temp.check('zastavení: cizí čtenář ne (42501), majitel ano', :'stop_cizi'::boolean and :'stop_maj' = '1');
select pg_temp.check('zastavení: čtení, které už běželo, se zapíše (zaplatilo se), další už nic — ' || :'dz3_konec',
  :'dz3' = :'c4' and :'dn3' <> ''
  and (select stav = 'zastaveno' and duvod_zastaveni = 'Zastaveno ručně.' and precteno = 1 from public.faktury_precteni_behy where id = :'d3')
  and :'dz3_konec'::jsonb ->> 'duvod' = 'Zastaveno ručně.');

set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select substr(pg_temp.zaloz(:'firma_c', 'davka', 10, 10000000, 30), 4) as d4 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zabrat(:'d4') ->> 'faktura' as dz4 \gset
select public.precteni_rezervovat(:'d4', :'dz4', 359000) as dr4 \gset
-- Chyba účtu: dávka doklad vrátí (vraceno) a běh zastaví.
select public.precteni_zapsat(:'d4', :'dz4', pg_temp.vysledek_jiny('vraceno', 'AI teď nejde použít: na účtu došel kredit.')) is null as dn4 \gset
select public.precteni_zastavit(:'d4', 'AI teď nejde použít: na účtu u Anthropicu došel kredit (Plans & Billing).');
select pg_temp.zabrat(:'d4') as dz4_konec \gset
reset role;
select pg_temp.check('chyba účtu: běh zastavený s důvodem, doklad vrácený (bez položky), další zabrání nic — ' || :'dz4_konec',
  :'dz4' = :'c5'
  and (select stav = 'zastaveno' and duvod_zastaveni like 'AI teď nejde použít%kredit%' and zabrano = 0
              and odhad_mikro_usd = 359000 and chyby_po_sobe = 1
         from public.faktury_precteni_behy where id = :'d4')
  and not exists (select 1 from public.faktury_precteni_polozky where faktura = :'c5')
  and :'dz4_konec'::jsonb ->> 'vysledek' = 'konec');

-- 6d. Tři chyby po sobě zastaví běh; přečtený doklad počítadlo vynuluje.
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select substr(pg_temp.zaloz(:'firma_c', 'davka', 10, 10000000, 30), 4) as d5 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zabrat(:'d5') ->> 'faktura' as e1 \gset
select public.precteni_rezervovat(:'d5', :'e1', 359000) as er1 \gset
select public.precteni_zapsat(:'d5', :'e1', pg_temp.vysledek_jiny('chyba', 'Model odmítl doklad zpracovat.', 12000)) is null as en1 \gset
reset role;
select (select chyby_po_sobe from public.faktury_precteni_behy where id = :'d5') as po_sobe_1 \gset
select pg_temp.uvolnit(:'d5');
set role service_role;
select pg_temp.zabrat(:'d5') ->> 'faktura' as e2 \gset
select public.precteni_rezervovat(:'d5', :'e2', 359000) as er2 \gset
select public.precteni_zapsat(:'d5', :'e2', pg_temp.vysledek('ke_kontrole', 'K118 Cé šest', null, 'C-6',
  1000, 'CZK', '2026-11-05', null, '[]'::jsonb, p_duvody => '{"Druh dokladu není jistý"}')) is not null as en2 \gset
reset role;
select (select chyby_po_sobe from public.faktury_precteni_behy where id = :'d5') as po_sobe_2 \gset
select pg_temp.uvolnit(:'d5');
set role service_role;
select pg_temp.zabrat(:'d5') ->> 'faktura' as e3 \gset
select public.precteni_zapsat(:'d5', :'e3', pg_temp.vysledek_jiny('chyba', 'Model odmítl doklad zpracovat.')) is null as en3 \gset
reset role;
select pg_temp.uvolnit(:'d5');
set role service_role;
select pg_temp.zabrat(:'d5') ->> 'faktura' as e4 \gset
select public.precteni_zapsat(:'d5', :'e4', pg_temp.vysledek_jiny('vraceno', 'AI je přetížená.')) is null as en4 \gset
reset role;
select (select stav from public.faktury_precteni_behy where id = :'d5') as stav_po_dvou \gset
select pg_temp.uvolnit(:'d5');
set role service_role;
select pg_temp.zabrat(:'d5') ->> 'faktura' as e5 \gset
select public.precteni_zapsat(:'d5', :'e5', pg_temp.vysledek_jiny('chyba', 'AI soubor nepřijala (chyba 400).')) is null as en5 \gset
reset role;
select pg_temp.check('chyby po sobě: první chyba 1, přečtený doklad (i ke kontrole) vynuluje na 0 — naměřeno: '
    || :'po_sobe_1' || ' / ' || :'po_sobe_2',
  :'po_sobe_1' = '1' and :'po_sobe_2' = '0' and :'en1'::boolean and :'en2'::boolean);
select pg_temp.check('chyby po sobě: po dvou (chyba + vrácený) běh ještě běží — ' || :'stav_po_dvou', :'stav_po_dvou' = 'bezi');
select pg_temp.check('tři chyby po sobě: běh zastavený, odmítnutý doklad zaplacený a znovu se nečte — '
    || coalesce((select duvod_zastaveni from public.faktury_precteni_behy where id = :'d5'), '(běh nezastavený)'),
  (select stav = 'zastaveno' and duvod_zastaveni like 'Tři chyby čtení po sobě%chyba 400%' and chyb = 3
              and skutecne_mikro_usd = 12000 + 64000 and chyby_po_sobe = 3
         from public.faktury_precteni_behy where id = :'d5')
  and :'e1' = :'c5' and :'e2' = :'c6' and :'e3' = :'c7' and :'e4' = :'c8' and :'e5' = :'c8'
  and (select stav from public.faktury_precteni_polozky where beh = :'d5' and faktura = :'c5') = 'chyba'
  and (select stav from public.faktury_precteni_polozky where beh = :'d5' and faktura = :'c8') = 'chyba');


-- 6e. Skutečná cena: doklad dražší než jeho rezervace nebo skutečná cena
-- na stropu běh hned zastaví; rezervace počítá s větší z rezervací
-- a skutečné ceny.
set role service_role;
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('c9', 32) || '.pdf') as c9 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('ca', 32) || '.pdf') as c10 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('cb', 32) || '.pdf') as c11 \gset
reset role;

set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select substr(pg_temp.zaloz(:'firma_c', 'davka', 10, 10000000, 30), 4) as d6 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zabrat(:'d6') ->> 'faktura' as f9 \gset
select public.precteni_rezervovat(:'d6', :'f9', 50000) as fr9 \gset
-- Doklad stál 0,064 USD, rezervovalo se 0,05 USD (počet stran nesouhlasil).
select public.precteni_zapsat(:'d6', :'f9', pg_temp.vysledek('navrh', 'K118 Cé devět', null, 'C-9',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as fn9 \gset
select pg_temp.zabrat(:'d6') as f9_konec \gset
reset role;
select pg_temp.check('skutečná cena nad rezervací: návrh se uloží, běh se hned zastaví a další doklad se nečte — '
    || coalesce((select duvod_zastaveni from public.faktury_precteni_behy where id = :'d6'), '(běh nezastavený)'),
  :'f9' = :'c9' and :'fr9'::boolean
  and (select stav from public.faktury_navrhy_precteni where id = :'fn9') = 'navrh'
  and (select stav = 'zastaveno' and duvod_zastaveni like 'Doklad stál 0.06 USD, víc než kolik se pro něj rezervovalo (0.05 USD)%'
              and skutecne_mikro_usd = 64000 and odhad_mikro_usd = 50000
         from public.faktury_precteni_behy where id = :'d6')
  and :'f9_konec'::jsonb ->> 'vysledek' = 'konec');

set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select substr(pg_temp.zaloz(:'firma_c', 'davka', 10, 64000, 30), 4) as d7 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zabrat(:'d7') ->> 'faktura' as f10 \gset
select public.precteni_rezervovat(:'d7', :'f10', 64000) as fr10 \gset
select public.precteni_zapsat(:'d7', :'f10', pg_temp.vysledek('navrh', 'K118 Cé deset', null, 'C-10',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as fn10 \gset
reset role;
select pg_temp.check('skutečná cena na stropu: běh se zastaví, i když doklad stál přesně svou rezervaci — '
    || coalesce((select duvod_zastaveni from public.faktury_precteni_behy where id = :'d7'), '(běh nezastavený)'),
  :'f10' = :'c10' and :'fr10'::boolean
  and (select stav = 'zastaveno' and duvod_zastaveni = 'Skutečná cena čtení dosáhla rozpočtu — čtení se zastavilo.'
              and skutecne_mikro_usd = 64000
         from public.faktury_precteni_behy where id = :'d7'));

set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select substr(pg_temp.zaloz(:'firma_c', 'davka', 10, 200000, 30), 4) as d8 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zabrat(:'d8') ->> 'faktura' as f11 \gset
reset role;
-- Skutečná cena běhu nad součtem rezervací (vlastník databáze) — jako po
-- dokladu, který stál víc, než se pro něj rezervovalo.
update public.faktury_precteni_behy set skutecne_mikro_usd = 150000 where id = :'d8';
set role service_role;
select public.precteni_rezervovat(:'d8', :'f11', 100000) as fr11 \gset
reset role;
select pg_temp.check('rezervace: se stropem se porovnává větší z rezervací a skutečné ceny — 0,15 + 0,10 přes 0,20 USD neprojde — '
    || coalesce((select duvod_zastaveni from public.faktury_precteni_behy where id = :'d8'), '(běh nezastavený)'),
  :'f11' = :'c11' and not :'fr11'::boolean
  and (select stav = 'zastaveno' and duvod_zastaveni like 'Došel rozpočet: další doklad by mohl stát až 0.10 USD, z rozpočtu 0.20 USD zbývá 0.05 USD%'
         from public.faktury_precteni_behy where id = :'d8')
  and not exists (select 1 from public.faktury_precteni_polozky where faktura = :'c11'));

-- 6f. Nedokončené čtení: položka „zabráno" bez výsledku déle než 10 minut
-- (kolo spadlo) se uzavře jako chyba — při dalším zabrání i při založení
-- dalšího běhu.
set role service_role;
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('cc', 32) || '.pdf') as c12 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('cd', 32) || '.pdf') as c13 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('ce', 32) || '.pdf') as c14 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select substr(pg_temp.zaloz(:'firma_c', 'davka', 10, 10000000, 30), 4) as d9 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zabrat(:'d9') ->> 'faktura' as g1 \gset
reset role;
select pg_temp.uvolnit(:'d9');
set role service_role;
select pg_temp.zabrat(:'d9') ->> 'faktura' as g2 \gset
reset role;
-- g1 visí přes 10 minut (kolo spadlo), g2 je čerstvá (kolo ještě běží).
update public.faktury_precteni_polozky set zabrano_kdy = now() - interval '11 minutes' where beh = :'d9' and faktura = :'g1';
select pg_temp.uvolnit(:'d9');
set role service_role;
select pg_temp.zabrat(:'d9') ->> 'faktura' as g3 \gset
reset role;
select pg_temp.check('nedokončené čtení: položka zabraná přes 10 minut se při zabrání uzavře jako chyba s důvodem, čerstvá zůstane — '
    || coalesce((select stav || ' / ' || coalesce(duvod, '-') from public.faktury_precteni_polozky where beh = :'d9' and faktura = :'g1'), '(žádná položka)'),
  :'g1' = :'c11' and :'g2' = :'c12' and :'g3' = :'c13'
  and (select stav = 'chyba' and duvod like 'Čtení se nedokončilo%' and hotovo_kdy is not null
         from public.faktury_precteni_polozky where beh = :'d9' and faktura = :'g1')
  and (select stav from public.faktury_precteni_polozky where beh = :'d9' and faktura = :'g2') = 'zabrano'
  and (select stav = 'bezi' and chyb = 1 and chyby_po_sobe = 1 from public.faktury_precteni_behy where id = :'d9'));

-- Další dvě visí taky: tři chyby po sobě běh zastaví.
update public.faktury_precteni_polozky set zabrano_kdy = now() - interval '11 minutes' where beh = :'d9' and faktura in (:'g2', :'g3');
select pg_temp.uvolnit(:'d9');
set role service_role;
select pg_temp.zabrat(:'d9') as g4 \gset
reset role;
select pg_temp.check('nedokončené čtení: tři chyby po sobě (i nedokončené) běh zastaví a zabrání nic nevezme — ' || :'g4',
  :'g4'::jsonb ->> 'vysledek' = 'konec'
  and (select stav = 'zastaveno' and duvod_zastaveni like 'Tři chyby čtení po sobě%nedokončilo%' and chyb = 3 and chyby_po_sobe = 3
         from public.faktury_precteni_behy where id = :'d9')
  and not exists (select 1 from public.faktury_precteni_polozky where beh = :'d9' and stav = 'zabrano'));

-- Zastavený běh s visící položkou: uzavře ji založení dalšího běhu.
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select substr(pg_temp.zaloz(:'firma_c', 'davka', 10, 10000000, 30), 4) as d10 \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.zabrat(:'d10') ->> 'faktura' as h1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select pg_temp.zmeneno(format('select public.precteni_zastavit_beh(%L, %L)', :'firma_c', :'d10')) as stop_d10 \gset
reset role;
select set_config('test.user_id', '', false);
update public.faktury_precteni_polozky set zabrano_kdy = now() - interval '11 minutes' where beh = :'d10' and faktura = :'h1';
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select pg_temp.zaloz(:'firma_c', 'davka', 10, 10000000, 30) as d11_zal \gset
select pg_temp.zmeneno(format('select public.precteni_zastavit_beh(%L, %L)', :'firma_c', substr(:'d11_zal', 4))) as stop_d11 \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('nedokončené čtení: založení dalšího běhu uzavře visící položku zastaveného běhu jako chybu — '
    || coalesce((select stav from public.faktury_precteni_polozky where beh = :'d10' and faktura = :'h1'), '(žádná položka)'),
  :'h1' = :'c14' and :'stop_d10' = '1' and :'d11_zal' like 'ok:%'
  and (select stav = 'chyba' and duvod like 'Čtení se nedokončilo%' from public.faktury_precteni_polozky where beh = :'d10' and faktura = :'h1')
  and (select chyb = 1 from public.faktury_precteni_behy where id = :'d10'));

-- 6g. Sporné IČO přidá do poznámek databáze — z normalizovaného IČO (i
-- uloženého jako „CZ…" nebo s mezerami), prázdný název se nepočítá.
set role service_role;
select pg_temp.faktura(:'firma_c', 'K118C Jedna s.r.o.', 'Ke kontrole úhrady', p_castka => 1000, p_mena => 'CZK', p_ico => 'CZ12345679') as s_jedna \gset
select pg_temp.faktura(:'firma_c', 'K118C Dva s.r.o.', 'Ke kontrole úhrady', p_castka => 2000, p_mena => 'CZK', p_ico => '123 45 679') as s_dva \gset
select pg_temp.faktura(:'firma_c', 'K118C Sólo s.r.o.', 'Ke kontrole úhrady', p_castka => 3000, p_mena => 'CZK', p_ico => '22222227') as s_solo \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (sporné IČO)') as s1 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (sporné IČO)') as s2 \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (sporné IČO)') as s3 \gset
reset role;
insert into public.faktury_precteni_polozky (tenant_id, beh, faktura) values
  (:'firma_c', :'v1', :'s1'), (:'firma_c', :'v1', :'s2'), (:'firma_c', :'v1', :'s3');
set role service_role;
select public.precteni_zapsat(:'v1', :'s1', pg_temp.vysledek('ke_kontrole', 'K118C Jedna s.r.o.', '12345679', 'S-1',
  1000, 'CZK', '2026-11-05', null, '[]'::jsonb, p_duvody => '{"Rozpis DPH chybí"}')) as sn1 \gset
select public.precteni_zapsat(:'v1', :'s2', pg_temp.vysledek('ke_kontrole', 'K118C Jedna s.r.o.', ' CZ 1234 5679', 'S-2',
  1000, 'CZK', '2026-11-05', null, '[]'::jsonb, p_duvody => '{"Rozpis DPH chybí"}')) as sn2 \gset
select public.precteni_zapsat(:'v1', :'s3', pg_temp.vysledek('ke_kontrole', null, '22222227', 'S-3',
  3000, 'CZK', '2026-11-05', null, '[]'::jsonb, p_duvody => '{"Rozpis DPH chybí"}')) as sn3 \gset
reset role;
select pg_temp.check('sporné IČO: faktury s „CZ12345679" a „123 45 679" pod dvěma názvy se poznají i z IČO návrhu s mezerami; jediný název s prázdným sporný není — naměřeno: '
    || coalesce((select array_to_string(poznamky, ' | ') from public.faktury_navrhy_precteni where id = :'sn2'), '(žádný návrh)'),
  (select poznamky @> array['Pod IČO 12345679 je ve firmě víc různých dodavatelů (sporné IČO) — zkontrolujte, že dodavatel sedí']
     from public.faktury_navrhy_precteni where id = :'sn1')
  and (select poznamky @> array['Pod IČO 12345679 je ve firmě víc různých dodavatelů (sporné IČO) — zkontrolujte, že dodavatel sedí']
     from public.faktury_navrhy_precteni where id = :'sn2')
  and (select not exists (select 1 from unnest(poznamky) p where p like '%sporné%')
     from public.faktury_navrhy_precteni where id = :'sn3'));

-- 6h. Povinné údaje — druhá linie za TS (otázka 259): AI podle zadání
-- vrátí údaj, který na dokladu nenajde, bez důvodu. Návrh bez čísla
-- faktury nebo jen s IČO bez názvu dodavatele databáze uloží jako „ke
-- kontrole" a potvrdit nejde; úplný návrh (kontrola, že nejde o jiný
-- důvod) potvrdit jde. Bez čísla se zkouší dvakrát: bez IČO i s platným
-- IČO dodavatele (tvar nálezu F1 — vyplněné IČO číslo nenahradí, jinak
-- by kopie prošla mimo pravidlo duplicit kroku 7).
create or replace function pg_temp.zapis(p_beh uuid, p_faktura uuid, p_vysledek jsonb)
returns text language plpgsql as $$
begin
  return 'ok:' || coalesce(public.precteni_zapsat(p_beh, p_faktura, p_vysledek)::text, '(null)');
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

-- Stav a důvody návrhu faktury (vlastník databáze); nikdy NULL.
create or replace function pg_temp.navrh_faktury(p_faktura uuid)
returns text language sql as $$
  select coalesce((select string_agg(n.stav || ' / ' || array_to_string(n.duvody, ' | '), '; ')
                     from public.faktury_navrhy_precteni n where n.faktura = p_faktura), '(žádný návrh)')
$$;

set role service_role;
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('d1', 32) || '.pdf') as p_bezcisla \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('d2', 32) || '.pdf') as p_beznazvu \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('d3', 32) || '.pdf') as p_uplny \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('d4', 32) || '.pdf') as p_bezcisla_ico \gset
reset role;
insert into public.faktury_precteni_polozky (tenant_id, beh, faktura) values
  (:'firma_c', :'v1', :'p_bezcisla'), (:'firma_c', :'v1', :'p_beznazvu'), (:'firma_c', :'v1', :'p_uplny'),
  (:'firma_c', :'v1', :'p_bezcisla_ico');
set role service_role;
select pg_temp.zapis(:'v1', :'p_bezcisla', pg_temp.vysledek('navrh', 'K118C Bez čísla s.r.o.', null, null,
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as pz_bezcisla \gset
select pg_temp.zapis(:'v1', :'p_beznazvu', pg_temp.vysledek('navrh', null, '22222227', 'C-BN',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as pz_beznazvu \gset
select pg_temp.zapis(:'v1', :'p_uplny', pg_temp.vysledek('navrh', 'K118C Úplný s.r.o.', null, 'C-UP',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as pz_uplny \gset
select pg_temp.zapis(:'v1', :'p_bezcisla_ico', pg_temp.vysledek('navrh', 'K118C S IČO bez čísla s.r.o.', '33333335', null,
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as pz_bezcisla_ico \gset
reset role;
select coalesce((select id::text from public.faktury_navrhy_precteni where faktura = :'p_bezcisla'),
                '00000000-0000-0000-0000-000000000000') as pn_bezcisla,
       coalesce((select id::text from public.faktury_navrhy_precteni where faktura = :'p_uplny'),
                '00000000-0000-0000-0000-000000000000') as pn_uplny,
       coalesce((select id::text from public.faktury_navrhy_precteni where faktura = :'p_bezcisla_ico'),
                '00000000-0000-0000-0000-000000000000') as pn_bezcisla_ico,
       pg_temp.f(:'p_bezcisla') as f_bezcisla_pred,
       pg_temp.f(:'p_bezcisla_ico') as f_bezcisla_ico_pred \gset
set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select pg_temp.potvrd(:'firma_c', :'pn_bezcisla') as pp_bezcisla \gset
select pg_temp.potvrd(:'firma_c', :'pn_uplny') as pp_uplny \gset
select pg_temp.potvrd(:'firma_c', :'pn_bezcisla_ico') as pp_bezcisla_ico \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('povinné údaje: návrh bez čísla faktury databáze uloží jako ke kontrole s důvodem — naměřeno: '
    || :'pz_bezcisla' || ' — ' || pg_temp.navrh_faktury(:'p_bezcisla'),
  :'pz_bezcisla' like 'ok:%'
  and (select stav = 'ke_kontrole' and duvody = array['Kontrola databáze: chybí číslo faktury.']
         from public.faktury_navrhy_precteni where faktura = :'p_bezcisla')
  and (select stav from public.faktury_precteni_polozky where beh = :'v1' and faktura = :'p_bezcisla') = 'ke_kontrole');
select pg_temp.check('povinné údaje: návrh jen s IČO bez názvu dodavatele databáze uloží jako ke kontrole s důvodem — naměřeno: '
    || :'pz_beznazvu' || ' — ' || pg_temp.navrh_faktury(:'p_beznazvu'),
  :'pz_beznazvu' like 'ok:%'
  and (select stav = 'ke_kontrole' and duvody = array['Kontrola databáze: chybí název dodavatele.']
         from public.faktury_navrhy_precteni where faktura = :'p_beznazvu'));
select pg_temp.check('povinné údaje: návrh bez čísla nejde potvrdit a faktura zůstane ve frontě beze změny — ' || :'pp_bezcisla',
  :'pp_bezcisla' like 'chyba 23514: %důvody ke kontrole%'
  and pg_temp.f(:'p_bezcisla') = :'f_bezcisla_pred'
  and :'f_bezcisla_pred' like 'Nutná ruční kontrola%');
select pg_temp.check('povinné údaje: návrh s platným IČO dodavatele, ale bez čísla faktury databáze uloží jako ke kontrole s důvodem — IČO číslo nenahradí — naměřeno: '
    || :'pz_bezcisla_ico' || ' — ' || pg_temp.navrh_faktury(:'p_bezcisla_ico'),
  :'pz_bezcisla_ico' like 'ok:%'
  and (select stav = 'ke_kontrole' and duvody = array['Kontrola databáze: chybí číslo faktury.']
              and dodavatel_ico = '33333335' and cislo_faktury is null
         from public.faktury_navrhy_precteni where faktura = :'p_bezcisla_ico')
  and (select stav from public.faktury_precteni_polozky where beh = :'v1' and faktura = :'p_bezcisla_ico') = 'ke_kontrole');
select pg_temp.check('povinné údaje: návrh s IČO bez čísla nejde potvrdit a faktura zůstane ve frontě beze změny — ' || :'pp_bezcisla_ico',
  :'pp_bezcisla_ico' like 'chyba 23514: %důvody ke kontrole%'
  and pg_temp.f(:'p_bezcisla_ico') = :'f_bezcisla_ico_pred'
  and :'f_bezcisla_ico_pred' like 'Nutná ruční kontrola%');
select pg_temp.check('povinné údaje: úplný návrh téže firmy majitel potvrdí do Ke schválení — ' || :'pp_uplny'
    || ' — ' || pg_temp.navrh_faktury(:'p_uplny'),
  :'pz_uplny' like 'ok:%' and :'pp_uplny' = 'ok:Ke schválení'
  and (select stav = 'Ke schválení' and cislo_faktury = 'C-UP' from public.faktury where id = :'p_uplny'));

-- 6i. Nepřečtené doklady (karta na obrazovce): jen faktury, které jsou
-- pořád ve frontě. Položka zůstává navždy (otázka 243) — vyřízená faktura
-- (archiv, Ke schválení) se ale mezi nepřečtenými ukazovat nesmí.
set role service_role;
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('e1', 32) || '.pdf') as x_zustava \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('e2', 32) || '.pdf') as x_arch \gset
select pg_temp.faktura(:'firma_c', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_c' || '/' || repeat('e3', 32) || '.pdf') as x_ven \gset
reset role;
insert into public.faktury_precteni_polozky (tenant_id, beh, faktura) values
  (:'firma_c', :'v1', :'x_zustava'), (:'firma_c', :'v1', :'x_arch'), (:'firma_c', :'v1', :'x_ven');
set role service_role;
select pg_temp.zapis(:'v1', :'x_zustava', pg_temp.vysledek_jiny('preskoceno', 'Soubor faktury v úložišti Foodtabu není.')) as xz \gset
select pg_temp.zapis(:'v1', :'x_arch', pg_temp.vysledek_jiny('chyba', 'Model odmítl doklad zpracovat.')) as xa \gset
select pg_temp.zapis(:'v1', :'x_ven', pg_temp.vysledek_jiny('preskoceno', 'PDF má 21 stran.')) as xv \gset
-- Cizí firma B: faktura ve frontě s chybou čtení (běh a položka vlastníkem
-- databáze) — mezi nepřečtenými firmy C být nesmí.
select pg_temp.faktura(:'firma_b', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_b' || '/' || repeat('e4', 32) || '.pdf') as x_cizi \gset
reset role;
insert into public.faktury_precteni_behy (tenant_id, druh, stav, max_pocet, strop_mikro_usd, za_minutu, skonceno_kdy)
values (:'firma_b', 'vzorek', 'dokonceno', 1, 1000, 6, now()) returning id as beh_b \gset
insert into public.faktury_precteni_polozky (tenant_id, beh, faktura, stav, duvod, hotovo_kdy)
values (:'firma_b', :'beh_b', :'x_cizi', 'chyba', 'Cizí chyba čtení.', now());

-- Položky výsledku jako text „faktura|stav|důvod" (pro porovnání).
create or replace function pg_temp.neprectene(p jsonb)
returns text[] language sql as $$
  select coalesce(array_agg((e ->> 'faktura') || '|' || (e ->> 'stav') || '|' || coalesce(e ->> 'duvod', '-')), '{}')
    from jsonb_array_elements(coalesce(p -> 'polozky', '[]'::jsonb)) e
$$;
-- Volání přihlášeného bez pádu scénáře: chyba se vrátí jako {"chyba": …}
-- a spadne jmenovaná kontrola níž (ne výjimka uprostřed přípravy).
create or replace function pg_temp.neprectene_volat(p_tenant uuid, p_limit integer)
returns text language plpgsql as $$
begin
  return public.precteni_neprectene(p_tenant, p_limit)::text;
exception when others then
  return jsonb_build_object('chyba', sqlstate || ': ' || sqlerrm)::text;
end $$;

set role authenticated;
select set_config('test.user_id', :'cmaj', false);
select pg_temp.neprectene_volat(:'firma_c', 200) as np_pred \gset
-- Majitel dvě faktury vyřídí: jednu archivuje, druhou pošle Ke schválení.
select pg_temp.zmeneno(format('update public.faktury set archivovano = true where id = %L', :'x_arch')) as u_xarch \gset
select pg_temp.zmeneno(format($s$update public.faktury set stav = 'Ke schválení' where id = %L$s$, :'x_ven')) as u_xven \gset
select pg_temp.neprectene_volat(:'firma_c', 200) as np_po \gset
select pg_temp.neprectene_volat(:'firma_c', 1) as np_jeden \gset
select set_config('test.user_id', :'cizi', false);
select pg_temp.spadne_hlaskou(format('select public.precteni_neprectene(%L)', :'firma_c'), '42501', 'Vidět přijaté faktury') as np_cizi \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('příprava: tři výsledky zapsané, majitel archivoval jednu a druhou dal Ke schválení — '
    || :'xz' || ' / ' || :'xa' || ' / ' || :'xv' || ' / ' || :'u_xarch' || ' / ' || :'u_xven',
  :'xz' like 'ok:%' and :'xa' like 'ok:%' and :'xv' like 'ok:%' and :'u_xarch' = '1' and :'u_xven' = '1');
select pg_temp.check('nepřečtené: před vyřízením jsou tam všechny tři se stavem a důvodem — naměřeno: '
    || coalesce(array_to_string(pg_temp.neprectene(:'np_pred'::jsonb), ' ; '), '-')
    || coalesce(' — chyba ' || (:'np_pred'::jsonb ->> 'chyba'), ''),
  pg_temp.neprectene(:'np_pred'::jsonb) @> array[
    :'x_zustava' || '|preskoceno|Soubor faktury v úložišti Foodtabu není.',
    :'x_arch' || '|chyba|Model odmítl doklad zpracovat.',
    :'x_ven' || '|preskoceno|PDF má 21 stran.']);
select pg_temp.check('nepřečtené: archivovaná ani vyřízená faktura tam už není, ta ve frontě zůstává, počet o 2 menší — naměřeno: '
    || coalesce(:'np_pred'::jsonb ->> 'pocet', '-') || ' → ' || coalesce(:'np_po'::jsonb ->> 'pocet', '-')
    || coalesce(' — chyba ' || (:'np_po'::jsonb ->> 'chyba'), ''),
  pg_temp.neprectene(:'np_po'::jsonb) @> array[:'x_zustava' || '|preskoceno|Soubor faktury v úložišti Foodtabu není.']
  and not exists (select 1 from unnest(pg_temp.neprectene(:'np_po'::jsonb)) t
                   where t like :'x_arch' || '|%' or t like :'x_ven' || '|%')
  and (:'np_po'::jsonb ->> 'pocet')::int = (:'np_pred'::jsonb ->> 'pocet')::int - 2);
select pg_temp.check('nepřečtené: počet je skutečný počet, ne délka seznamu — s limitem 1 je v seznamu jedna, počet stejný — naměřeno: '
    || coalesce(:'np_jeden'::jsonb ->> 'pocet', '-') || ' / ' || coalesce(jsonb_array_length(:'np_jeden'::jsonb -> 'polozky')::text, '-')
    || coalesce(' — chyba ' || (:'np_jeden'::jsonb ->> 'chyba'), ''),
  jsonb_array_length(:'np_jeden'::jsonb -> 'polozky') = 1
  and (:'np_jeden'::jsonb ->> 'pocet')::int = (:'np_po'::jsonb ->> 'pocet')::int
  and (:'np_po'::jsonb ->> 'pocet')::int > 1);
select pg_temp.check('nepřečtené: cizí majitel nepřečtené firmy C nedostane — 42501', :'np_cizi'::boolean);
select pg_temp.check('nepřečtené: doklad přečtený ke kontrole ani nepřečtený doklad cizí firmy tam nejsou — naměřeno: '
    || coalesce(array_to_string(pg_temp.neprectene(:'np_pred'::jsonb), ' ; '), '-'),
  (:'np_pred'::jsonb ->> 'pocet')::int >= 1
  and not exists (select 1 from unnest(pg_temp.neprectene(:'np_pred'::jsonb)) t
               where t like :'p_bezcisla' || '|%' or t like :'x_cizi' || '|%')
  and exists (select 1 from public.faktury_precteni_polozky
               where faktura = :'p_bezcisla' and stav = 'ke_kontrole')
  and exists (select 1 from public.faktury_precteni_polozky
               where faktura = :'x_cizi' and stav = 'chyba'));


\echo ''
\echo '== 7. Přímý zápis: tabulky a faktury nikdo nepřepíše ======================'

set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, rozpis_dph)
                                       values (%L, %L, 'navrh', 'x', 1000, 'CZK', 'Podvrh', '[{"sazba":0,"zaklad":1000,"dph":0}]')$s$,
                                :'firma', :'q4'), '42501', '') as pz_navrh \gset
select pg_temp.zmeneno(format($s$update public.faktury_navrhy_precteni set stav = 'navrh' where id = %L$s$, :'n_kk')) as pz_uprava \gset
select pg_temp.spadne_hlaskou(format($s$insert into public.faktury_precteni_behy (tenant_id, druh, max_pocet, strop_mikro_usd, za_minutu)
                                       values (%L, 'davka', 1000, 250000000, 30)$s$, :'firma'), '42501', '') as pz_beh \gset
select pg_temp.spadne_hlaskou(format($s$delete from public.faktury_precteni_polozky where tenant_id = %L$s$, :'firma'), '42501', '') as pz_polozky \gset
select pg_temp.spadne_hlaskou(format('update public.faktury set ke_kontrole = false where id = %L', :'q4'), '42501', '') as pz_fronta \gset
select pg_temp.spadne_hlaskou(format('update public.faktury set castka_haleru = 100 where id = %L', :'q4'), '42501', '') as pz_castka \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk)
                                       values (%L, %L, 'ke_kontrole', 'x')$s$, :'firma', :'q4'), '42501', '') as pz_sluzba \gset
select pg_temp.spadne_hlaskou(format($s$update public.faktury_precteni_behy set strop_mikro_usd = 250000000 where id = %L$s$, :'beh'), '42501', '') as pz_sluzba_beh \gset
reset role;

select pg_temp.check('přihlášený návrh přímo nevloží — 42501 (ověří CI)', :'pz_navrh'::boolean);
select pg_temp.check('přihlášený návrh přímo nezmění — 0 řádků nebo 42501 (ověří CI) — naměřeno: ' || :'pz_uprava',
  :'pz_uprava' in ('0', '-1') and (select stav from public.faktury_navrhy_precteni where id = :'n_kk') = 'ke_kontrole');
select pg_temp.check('přihlášený běh přímo nezaloží ani položky nesmaže — 42501 (ověří CI)', :'pz_beh'::boolean and :'pz_polozky'::boolean);
select pg_temp.check('přihlášený frontu ani částku faktury přímo nezmění — 42501, sloupcový grant (ověří CI)',
  :'pz_fronta'::boolean and :'pz_castka'::boolean);
select pg_temp.check('služba návrh ani strop běhu přímo nezapíše — 42501 (ověří CI)', :'pz_sluzba'::boolean and :'pz_sluzba_beh'::boolean);
select pg_temp.check('po pokusech: q4 beze změny ve frontě',
  pg_temp.f(:'q4') = 'Nutná ruční kontrola (chybí soubor)|false||-|-|0||-|-');

-- CHECK návrhu drží i vlastníka databáze (třetí linie). Každý odmítnutý
-- návrh se od úplného (ten projde — kontrola níž) liší jen jedním údajem,
-- takže každý spadne právě na tom, co hlídá.
select pg_temp.check('CHECK: návrh k potvrzení se špatným rozpisem, sazbou 15 %, s důvodem nebo bez měny neprojde ani vlastníkovi — 23514',
  pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, cislo_faktury, rozpis_dph)
                                  values (%L, %L, 'navrh', 'x', 1000, 'CZK', 'X', 'X-1', '[{"sazba":0,"zaklad":800,"dph":0}]')$s$, :'firma', :'q4'),
                         '23514', 'faktury_navrhy_precteni_navrh_sedi')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, cislo_faktury, rozpis_dph)
                                  values (%L, %L, 'navrh', 'x', 11500, 'CZK', 'X', 'X-1', '[{"sazba":15,"zaklad":10000,"dph":1500}]')$s$, :'firma', :'q4'),
                         '23514', 'faktury_navrhy_precteni_navrh_sedi')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, cislo_faktury, rozpis_dph, duvody)
                                  values (%L, %L, 'navrh', 'x', 1000, 'CZK', 'X', 'X-1', '[{"sazba":0,"zaklad":1000,"dph":0}]', '{"důvod"}')$s$, :'firma', :'q4'),
                         '23514', 'faktury_navrhy_precteni_navrh_sedi')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, cislo_faktury, rozpis_dph)
                                  values (%L, %L, 'navrh', 'x', 1000, null, 'X', 'X-1', '[{"sazba":0,"zaklad":1000,"dph":0}]')$s$, :'firma', :'q4'),
                         '23514', 'faktury_navrhy_precteni_navrh_sedi'));
select pg_temp.check('CHECK: návrh k potvrzení bez čísla faktury nebo jen s IČO bez názvu dodavatele neprojde ani vlastníkovi — 23514',
  pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, cislo_faktury, rozpis_dph)
                                  values (%L, %L, 'navrh', 'x', 1000, 'CZK', 'X', ' ', '[{"sazba":0,"zaklad":1000,"dph":0}]')$s$, :'firma', :'q4'),
                         '23514', 'faktury_navrhy_precteni_navrh_sedi')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, dodavatel_ico, cislo_faktury, rozpis_dph)
                                  values (%L, %L, 'navrh', 'x', 1000, 'CZK', null, '12345679', 'X-1', '[{"sazba":0,"zaklad":1000,"dph":0}]')$s$, :'firma', :'q4'),
                         '23514', 'faktury_navrhy_precteni_navrh_sedi'));
-- Tvar nálezu F1: název i platné IČO dodavatele jsou, chybí jen číslo
-- (prázdné i mezera). Vyplněné IČO číslo nenahradí.
select pg_temp.check('CHECK: návrh k potvrzení s názvem a IČO dodavatele, ale bez čísla faktury neprojde ani vlastníkovi — 23514',
  pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, dodavatel_ico, cislo_faktury, rozpis_dph)
                                  values (%L, %L, 'navrh', 'x', 1000, 'CZK', 'X', '12345679', null, '[{"sazba":0,"zaklad":1000,"dph":0}]')$s$, :'firma', :'q4'),
                         '23514', 'faktury_navrhy_precteni_navrh_sedi')
  and pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, dodavatel_ico, cislo_faktury, rozpis_dph)
                                  values (%L, %L, 'navrh', 'x', 1000, 'CZK', 'X', '12345679', ' ', '[{"sazba":0,"zaklad":1000,"dph":0}]')$s$, :'firma', :'q4'),
                         '23514', 'faktury_navrhy_precteni_navrh_sedi'));
select pg_temp.check('CHECK: úplný návrh k potvrzení vlastník vloží — 1 řádek',
  pg_temp.zmeneno(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, cislo_faktury, rozpis_dph)
                            values (%L, %L, 'navrh', 'x', 1000, 'CZK', 'X', 'X-1', '[{"sazba":0,"zaklad":1000,"dph":0}]')$s$, :'firma', :'q4')) = 1);
delete from public.faktury_navrhy_precteni where tenant_id = :'firma' and faktura = :'q4';
select pg_temp.check('CHECK: návrh „ke kontrole" se špatným rozpisem projde (zůstává ve frontě) — 1 řádek',
  pg_temp.zmeneno(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk, castka_haleru, mena, dodavatel, rozpis_dph)
                            values (%L, %L, 'ke_kontrole', 'x', 1000, 'CZK', 'X', '[{"sazba":15,"zaklad":800,"dph":0}]')$s$, :'firma', :'q4')) = 1);
delete from public.faktury_navrhy_precteni where tenant_id = :'firma' and faktura = :'q4';
select pg_temp.check('návrh na fakturu cizí firmy neprojde ani vlastníkovi — 23503 (složený cizí klíč)',
  pg_temp.spadne_hlaskou(format($s$insert into public.faktury_navrhy_precteni (tenant_id, faktura, stav, faktura_otisk)
                                  values (%L, %L, 'ke_kontrole', 'x')$s$, :'firma_b', :'q4'), '23503', ''));


\echo ''
\echo '== 8. RLS: čtenář vidí, cizí ne ============================================'

set role authenticated;
select set_config('test.user_id', :'cte', false);
select (select count(*) from public.faktury_navrhy_precteni where tenant_id = :'firma') as rls_cte_navrhy,
       (select count(*) from public.faktury_precteni_behy where tenant_id = :'firma') as rls_cte_behy,
       (select count(*) from public.faktury_precteni_polozky where tenant_id = :'firma') as rls_cte_polozky \gset
select set_config('test.user_id', :'cizi', false);
select (select count(*) from public.faktury_navrhy_precteni where tenant_id = :'firma') as rls_cizi_navrhy,
       (select count(*) from public.faktury_precteni_behy where tenant_id = :'firma') as rls_cizi_behy,
       (select count(*) from public.faktury_precteni_polozky where tenant_id = :'firma') as rls_cizi_polozky \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('RLS: čtenář Faktur vidí návrhy, běhy i položky své firmy — naměřeno: '
    || :'rls_cte_navrhy' || ' / ' || :'rls_cte_behy' || ' / ' || :'rls_cte_polozky',
  :'rls_cte_navrhy'::int = (select count(*) from public.faktury_navrhy_precteni where tenant_id = :'firma')
  and :'rls_cte_navrhy'::int >= 14 and :'rls_cte_behy'::int = 1 and :'rls_cte_polozky'::int = 14);
select pg_temp.check('RLS: cizí firma nevidí nic z firmy A (ověří CI) — naměřeno: '
    || :'rls_cizi_navrhy' || ' / ' || :'rls_cizi_behy' || ' / ' || :'rls_cizi_polozky',
  :'rls_cizi_navrhy' = '0' and :'rls_cizi_behy' = '0' and :'rls_cizi_polozky' = '0');


\echo ''
\echo '== 9. Dávka firmy A po vzorku; zkouška 11 a katalog ========================'

set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.zaloz(:'firma', 'davka', 5, 1000000, 6) as a_davka \gset
reset role;
select set_config('test.user_id', '', false);
select substr(:'a_davka', 4) as a_d \gset
set role authenticated;
select set_config('test.user_id', :'spr', false);
select pg_temp.zmeneno(format('select public.precteni_zastavit_beh(%L, %L)', :'firma', :'a_d')) as a_stop \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('dávka firmy A po dokončeném vzorku jde spustit, správce faktur ji smí zastavit — ' || :'a_davka',
  :'a_davka' like 'ok:%' and :'a_stop' = '1'
  and (select stav = 'zastaveno' and max_pocet = 5 and druh = 'davka' from public.faktury_precteni_behy where id = :'a_d'));

-- Živé tvary (zkouška 11) projdou spouštěmi beze změny, i přes redefinici
-- spouště duplicity.
set role service_role;
select pg_temp.faktura(:'firma', 'K118 Živý tvar', 'Duplicitní - zkontrolovat (Ke kontrole úhrady)', p_castka => 1000) as z_dupl \gset
select pg_temp.faktura(:'firma', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)') as z_rucni \gset
select pg_temp.faktura(:'firma', 'K118 Upomínka', 'Upomínka - zkontrolovat', p_castka => 2000) as z_upom \gset
select pg_temp.faktura(:'firma', 'K118 Duplo s.r.o.', 'Ke kontrole úhrady', p_castka => 24200, p_mena => '',
  p_ico => '22222227', p_cislo => 'FV-118-DUP', p_datum => date '2026-11-03') as z_dup2 \gset
reset role;
select pg_temp.check('zkouška 11: živé tvary se uloží beze změny (stav, měna '''')',
  (select stav from public.faktury where id = :'z_dupl') = 'Duplicitní - zkontrolovat (Ke kontrole úhrady)'
  and (select stav from public.faktury where id = :'z_rucni') = 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)'
  and (select stav from public.faktury where id = :'z_upom') = 'Upomínka - zkontrolovat'
  and (select mena from public.faktury where id = :'z_rucni') = '');
select pg_temp.check('spoušť duplicity po redefinici: vložení se stejnými údaji (měna '''' = CZK) → možná duplicita originálu — '
    || pg_temp.dup(:'z_dup2'),
  pg_temp.dup(:'z_dup2') = 'mozna|true|' || :'d_orig' || '|udaje');

select pg_temp.check('katalog: spoušť trg_faktury_oznacit_duplicitu zůstává, volá redefinici s app.faktura_najit_original',
  exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
           where t.tgrelid = 'public.faktury'::regclass and t.tgname = 'trg_faktury_oznacit_duplicitu'
             and p.proname = 'faktury_oznacit_duplicitu' and p.prosrc like '%app.faktura_najit_original%'));
select pg_temp.check('katalog: funkce dávky jen pro službu, potvrzení a založení pro přihlášeného, anon nic',
  not has_function_privilege('authenticated', 'public.precteni_zabrat(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.precteni_rezervovat(uuid, uuid, bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public.precteni_zapsat(uuid, uuid, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.precteni_zastavit(uuid, text)', 'execute')
  and has_function_privilege('service_role', 'public.precteni_zabrat(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.precteni_zapsat(uuid, uuid, jsonb)', 'execute')
  and has_function_privilege('authenticated', 'public.potvrdit_navrh_precteni(uuid, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.precteni_zalozit_beh(uuid, text, integer, bigint, integer)', 'execute')
  and not has_function_privilege('anon', 'public.potvrdit_navrh_precteni(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.precteni_prehled(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.faktura_najit_original(uuid, uuid, text, text, text, integer, text, date, uuid, text, text)', 'execute'));
select pg_temp.check('katalog: nepřečtené doklady volá jen přihlášený, anon nic; vnitřní funkce s právy vlastníka, obálka s právy volajícího',
  has_function_privilege('authenticated', 'public.precteni_neprectene(uuid, integer)', 'execute')
  and not has_function_privilege('anon', 'public.precteni_neprectene(uuid, integer)', 'execute')
  and not has_function_privilege('anon', 'app.precteni_neprectene(uuid, integer)', 'execute')
  and (select p.prosecdef from pg_proc p where p.oid = 'app.precteni_neprectene(uuid, integer)'::regprocedure)
  and not (select p.prosecdef from pg_proc p where p.oid = 'public.precteni_neprectene(uuid, integer)'::regprocedure));
select pg_temp.check('katalog: tabulky — přihlášený a služba jen čtou, anon nic',
  has_table_privilege('authenticated', 'public.faktury_navrhy_precteni', 'select')
  and not has_table_privilege('authenticated', 'public.faktury_navrhy_precteni', 'insert')
  and not has_table_privilege('authenticated', 'public.faktury_navrhy_precteni', 'update')
  and not has_table_privilege('authenticated', 'public.faktury_navrhy_precteni', 'delete')
  and not has_table_privilege('authenticated', 'public.faktury_precteni_behy', 'insert')
  and not has_table_privilege('authenticated', 'public.faktury_precteni_polozky', 'delete')
  and not has_table_privilege('authenticated', 'public.faktury_navrhy_precteni', 'truncate')
  and not has_table_privilege('service_role', 'public.faktury_navrhy_precteni', 'insert')
  and not has_table_privilege('service_role', 'public.faktury_precteni_behy', 'update')
  and not has_table_privilege('anon', 'public.faktury_navrhy_precteni', 'select')
  and (select bool_and(c.relrowsecurity) from pg_class c
        where c.oid in ('public.faktury_navrhy_precteni'::regclass, 'public.faktury_precteni_behy'::regclass,
                        'public.faktury_precteni_polozky'::regclass)));
select pg_temp.check('katalog: grant UPDATE na faktury se nerozšířil (ke_kontrole, částka, dodavatel jen přes potvrzení)',
  not has_column_privilege('authenticated', 'public.faktury', 'ke_kontrole', 'update')
  and not has_column_privilege('authenticated', 'public.faktury', 'castka_haleru', 'update')
  and not has_column_privilege('authenticated', 'public.faktury', 'dodavatel', 'update'));
select pg_temp.check('zkouška 11: nad faktury žádné omezení ani index z kroku 8',
  not exists (select 1 from pg_constraint where conrelid = 'public.faktury'::regclass and conname like '%precteni%')
  and not exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'faktury' and indexname like '%precteni%'));

-- PRIKLADY_ROZPISU: (rozpis DPH v haléřích, částka k úhradě v haléřích,
-- očekávaný výsledek). Čte je i scripts/finance-precteni.test.mjs a pouští
-- proti rozpisSedi v lib/faktury-precteni-kontrola.ts — jedno pravidlo.
create temp table k118_rozpis (rozpis text, castka bigint, ocekavano boolean);
insert into k118_rozpis (rozpis, castka, ocekavano) values
-- PRIKLADY_ROZPISU_ZACATEK
  ('[{"sazba":21,"zaklad":10000,"dph":2100}]', 12100, true),
  ('[{"sazba":21,"zaklad":10000,"dph":2100}]', 12200, true),
  ('[{"sazba":21,"zaklad":10000,"dph":2100}]', 12201, false),
  ('[{"sazba":21,"zaklad":10000,"dph":2100}]', 12000, true),
  ('[{"sazba":21,"zaklad":10000,"dph":2100}]', 11999, false),
  ('[{"sazba":12,"zaklad":10000,"dph":1200},{"sazba":21,"zaklad":5000,"dph":1050}]', 17250, true),
  ('[{"sazba":0,"zaklad":5000,"dph":0}]', 5000, true),
  ('[{"sazba":0,"zaklad":5000,"dph":50}]', 5050, false),
  ('[{"sazba":15,"zaklad":10000,"dph":1500}]', 11500, false),
  ('[{"sazba":10,"zaklad":10000,"dph":1000}]', 11000, false),
  ('[{"sazba":21,"zaklad":100.5,"dph":21}]', 121, false),
  ('[]', 0, false),
  ('[{"sazba":21,"zaklad":10000}]', 10000, false),
  ('[{"sazba":"21","zaklad":10000,"dph":2100}]', 12100, false),
  ('{"sazba":21,"zaklad":10000,"dph":2100}', 12100, false),
  ('[{"sazba":21,"zaklad":-10000,"dph":-2100}]', -12100, true),
  ('[{"sazba":21,"zaklad":10000,"dph":1200}]', 11200, false),
  ('[{"sazba":12,"zaklad":10000,"dph":1300}]', 11300, true),
  ('[{"sazba":12,"zaklad":10000,"dph":1301}]', 11301, false),
  ('[{"sazba":21,"zaklad":-50,"dph":-111}]', -161, true),
  ('[{"sazba":0,"zaklad":1,"dph":0},{"sazba":0,"zaklad":1,"dph":0},{"sazba":0,"zaklad":1,"dph":0},{"sazba":0,"zaklad":1,"dph":0},{"sazba":0,"zaklad":1,"dph":0},{"sazba":0,"zaklad":1,"dph":0},{"sazba":0,"zaklad":1,"dph":0},{"sazba":0,"zaklad":1,"dph":0},{"sazba":0,"zaklad":1,"dph":0},{"sazba":0,"zaklad":1,"dph":0},{"sazba":0,"zaklad":1,"dph":0}]', 11, false)
-- PRIKLADY_ROZPISU_KONEC
;
select pg_temp.check('rozpis DPH: app.precteni_rozpis_sedi souhlasí se všemi sdílenými příklady — rozdíly: '
    || coalesce((select string_agg(rozpis || ' / ' || castka, '; ') from k118_rozpis
                  where app.precteni_rozpis_sedi(rozpis::jsonb, castka) is distinct from ocekavano), 'žádné'),
  (select count(*) from k118_rozpis) >= 15
  and not exists (select 1 from k118_rozpis where app.precteni_rozpis_sedi(rozpis::jsonb, castka) is distinct from ocekavano));


\echo ''
\echo '== 10. Hranice firem, kdo smí co, peníze, IČO, rozpočet (doplněno) ========'

-- Díry, které našla schválná rozbití (jaB3-k8): podmínky, které dřív
-- nic nezkoušelo — zápis přes hranici firmy v SECURITY DEFINER, záměna
-- práva, podmínka dávky bez vlastních dat, druhé linie databáze. Každá
-- kontrola níž měří jednu záruku na výstupu funkce a na člověku, kterému
-- sousední práva zůstala. Data jen v nové firmě D (dřívější počty se
-- nemění), v běhu firmy A, který vznikne až po kontrolách RLS, a v oddílu 1
-- jedna faktura firmy B (q_b) pro kontrolu přehledu cizí firmy; dřívější
-- kontroly frontu B nepočítají.

-- Stav běhu „stav|důvod" (vlastník databáze); nikdy NULL.
create or replace function pg_temp.beh_stav(p_beh uuid)
returns text language sql as $$
  select coalesce((select b.stav || '|' || coalesce(b.duvod_zastaveni, '-')
                     from public.faktury_precteni_behy b where b.id = p_beh), '(žádný běh)')
$$;

-- Zastaví běžící běhy firmy (vlastník databáze). Po kontrole, kterou by
-- rozbití mohlo nechat s běžícím během, ať další začíná ze stejného stavu
-- (jinak by spadla na „Už běží" místo na tom, co hlídá).
create or replace function pg_temp.zastavit_vse(p_tenant uuid)
returns void language sql as $$
  update public.faktury_precteni_behy
     set stav = 'zastaveno', skonceno_kdy = now(), duvod_zastaveni = 'Úklid scénáře.'
   where tenant_id = p_tenant and stav = 'bezi'
$$;

-- Volání bez výsledku (zastavení): 'ok', nebo chyba s kódem a hláškou.
create or replace function pg_temp.volat(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

create or replace function pg_temp.rezervuj(p_beh uuid, p_faktura uuid, p_horni bigint)
returns text language plpgsql as $$
begin
  return 'ok:' || coalesce(public.precteni_rezervovat(p_beh, p_faktura, p_horni)::text, '(null)');
exception when others then
  return 'chyba ' || sqlstate || ': ' || sqlerrm;
end $$;

-- id z výsledku pg_temp.zaloz ('ok:<id>'), jinak nulové id.
create or replace function pg_temp.id_z(p text)
returns text language sql as $$
  select case when p like 'ok:%' then substr(p, 4) else '00000000-0000-0000-0000-000000000000' end
$$;

reset role;
select set_config('test.user_id', '', false);

-- 10a. Zahození návrhu přes cizí firmu. n_uhr je otevřený návrh firmy A
-- (potvrzení ho odmítlo, kontrola v oddílu 5). Majitel B má ve SVÉ firmě
-- právo zahazovat — drží ho jen filtr firmy návrhu.
select (select count(*) from public.audit_log
         where action = 'faktury.precteni_zahozeno' and after ->> 'navrh' = :'n_uhr') as zh_audit_pred \gset
set role authenticated;
select set_config('test.user_id', :'cizi', false);
select pg_temp.zahod(:'firma_b', :'n_uhr') as zh_cizi_b \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('hranice firem: majitel B návrh firmy A nezahodí ani přes svou firmu — 23514, návrh dál otevřený, bez auditu — naměřeno: '
    || :'zh_cizi_b' || ' / ' || coalesce((select stav from public.faktury_navrhy_precteni where id = :'n_uhr'), '(žádný návrh)')
    || ' / auditů ' || (select count(*) from public.audit_log
                         where action = 'faktury.precteni_zahozeno' and after ->> 'navrh' = :'n_uhr')::text,
  :'zh_cizi_b' = 'chyba 23514: Návrh se nenašel nebo už neplatí.'
  and (select stav = 'navrh' and vyridil is null and vyrizeno_kdy is null
         from public.faktury_navrhy_precteni where id = :'n_uhr')
  and (select count(*) from public.audit_log
        where action = 'faktury.precteni_zahozeno' and after ->> 'navrh' = :'n_uhr') = :'zh_audit_pred'::bigint);

-- 10b. Běžící dávka firmy A (vzorek je dokončený). Čtenářka Klára (jen
-- faktury.read — sousední právo jí zůstalo) ji nezastaví; majitel B
-- (zastavovat smí ve své firmě) ji nezastaví přes svou firmu.
set role authenticated;
select set_config('test.user_id', :'maj', false);
select pg_temp.zaloz(:'firma', 'davka', 5, 1000000, 6) as r_zal \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.id_z(:'r_zal') as r_a \gset
select pg_temp.beh_stav(:'r_a') as r_pred \gset
set role authenticated;
select set_config('test.user_id', :'cte', false);
select pg_temp.volat(format('select public.precteni_zastavit_beh(%L, %L)', :'firma', :'r_a')) as r_cte \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.beh_stav(:'r_a') as r_po_cte \gset
-- Před voláním majitele B běh r_a zase běží (vlastník databáze) — kdyby ho
-- zastavila Klára (rozbitá kontrola práva), Bohdanovo „už neběží" by
-- vyplynulo ze stavu běhu, ne z filtru firmy. Úprava v zachyceném volání:
-- chyba (-1) shodí kontrolu jménem, ne scénář.
select pg_temp.zmeneno(format(
  'update public.faktury_precteni_behy set stav = %L, duvod_zastaveni = null, skonceno_kdy = null where id = %L',
  'bezi', :'r_a')) as r_obnov \gset
select pg_temp.beh_stav(:'r_a') as r_pred_cizi \gset
set role authenticated;
select set_config('test.user_id', :'cizi', false);
select pg_temp.volat(format('select public.precteni_zastavit_beh(%L, %L)', :'firma_b', :'r_a')) as r_cizi_b \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.beh_stav(:'r_a') as r_po_cizi \gset
select pg_temp.zastavit_vse(:'firma');

select pg_temp.check('kdo smí co: čtenářka Faktur (bez správy) běžící dávku firmy nezastaví — 42501, běh dál běží — naměřeno: '
    || :'r_zal' || ' / ' || :'r_cte' || ' / ' || :'r_pred' || ' → ' || :'r_po_cte',
  :'r_zal' like 'ok:%' and :'r_cte' like 'chyba 42501: Zastavit čtení smí majitel%'
  and :'r_pred' = 'bezi|-' and :'r_po_cte' = 'bezi|-');
-- Běh těsně před voláním majitele B běží (obnovený výš) a po něm musí
-- běžet dál: kontrola měří jen filtr firmy v jeho volání, nezávisle na tom,
-- jak dopadlo volání čtenářky.
select pg_temp.check('hranice firem: majitel B běh firmy A nezastaví přes svou firmu — 23514 „už neběží", běh před voláním i po něm „bezi|-" — naměřeno: '
    || :'r_cizi_b' || ' / obnoveno ' || :'r_obnov' || ' / ' || :'r_pred_cizi' || ' → ' || :'r_po_cizi',
  :'r_cizi_b' = 'chyba 23514: Tohle čtení už neběží.' and :'r_pred_cizi' = 'bezi|-' and :'r_po_cizi' = 'bezi|-');

-- 10c. Firma D (Dan, majitel, IČO 44444443 jen v testu): převod, vzorek,
-- ruční úhrada, rozpočet, povinné údaje, potvrzení.
\set dmaj 11180000-0000-0000-0000-000000000006
insert into auth.users (id, email, raw_user_meta_data) values
  (:'dmaj', 'dan118@foodtab.cz', '{"full_name":"Dan Stoosmnáctý"}');
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select app.create_tenant('Krok118 Dé s.r.o.', 'Dan Stoosmnáctý') as firma_d \gset
reset role;
select set_config('test.user_id', '', false);
insert into public.tenant_modules (tenant_id, module_key) values (:'firma_d', 'finance')
on conflict (tenant_id, module_key) do nothing;
update public.tenants set ico = '44444443' where id = :'firma_d';

-- Faktury firmy D ještě nejsou otevřené (žádný řádek převodu).
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.zaloz(:'firma_d', 'vzorek', 5, 1000000, 6) as d_bez_prevodu \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('převod: ve firmě, které Faktury ještě nejsou otevřené, majitel běh nezaloží — 42501, žádný běh — naměřeno: '
    || :'d_bez_prevodu' || ' / běhů ' || (select count(*) from public.faktury_precteni_behy where tenant_id = :'firma_d')::text,
  :'d_bez_prevodu' = 'chyba 42501: Faktury pro tuto firmu nejsou otevřené.'
  and not exists (select 1 from public.faktury_precteni_behy where tenant_id = :'firma_d'));
select pg_temp.zastavit_vse(:'firma_d');

-- Druhá linie: běh, který by vznikl jinudy (vlastník databáze), zabrání
-- hned zastaví — dokud převod neskončil, nic se nečte. Dávka, ne vzorek:
-- zastavený vzorek nesmí nic měnit na kontrolách vzorku níž.
insert into public.faktury_precteni_behy (tenant_id, druh, max_pocet, strop_mikro_usd, za_minutu)
values (:'firma_d', 'davka', 5, 1000000, 6) returning id as d_beh_bez \gset
set role service_role;
select pg_temp.zabrat(:'d_beh_bez') as d_zabrat_bez \gset
reset role;
select pg_temp.check('převod: běh ve firmě bez otevřených Faktur zabrání hned zastaví s důvodem — naměřeno: '
    || :'d_zabrat_bez' || ' / ' || pg_temp.beh_stav(:'d_beh_bez'),
  :'d_zabrat_bez'::jsonb ->> 'vysledek' = 'konec'
  and :'d_zabrat_bez'::jsonb ->> 'duvod' = 'Faktury pro tuto firmu nejsou otevřené.'
  and pg_temp.beh_stav(:'d_beh_bez') = 'zastaveno|Faktury pro tuto firmu nejsou otevřené.');
select pg_temp.zastavit_vse(:'firma_d');

-- Řádek převodu je, ale převod není dokončený: vrácený („vraceno" — stará
-- databáze je zase jediná pravda) a znovu zahájený („probiha" — úloha
-- převodu kopíruje). Faktury jsou dál zavřené: založení i zabrání se
-- ptají „není dokončen", ne „není řádek". Stav nastaví vlastník databáze
-- (CHECK chce jen stav ze seznamu a zdroj); u každého stavu obě volání,
-- počet běhů D se měří před a po založení. Nakonec „dokonceno" jako dřív.
insert into public.faktury_prevod (tenant_id, stav, zdroj, vraceno_kdy) values (:'firma_d', 'vraceno', 'krok118.test', now());
select coalesce((select stav from public.faktury_prevod where tenant_id = :'firma_d'), '(žádný řádek)') as d_prevod_vr \gset
select count(*) as d_behu_vr from public.faktury_precteni_behy where tenant_id = :'firma_d' \gset
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.zaloz(:'firma_d', 'vzorek', 5, 1000000, 6) as d_zal_vr \gset
reset role;
select set_config('test.user_id', '', false);
select count(*) as d_behu_vr_po from public.faktury_precteni_behy where tenant_id = :'firma_d' \gset
select pg_temp.zastavit_vse(:'firma_d');
insert into public.faktury_precteni_behy (tenant_id, druh, max_pocet, strop_mikro_usd, za_minutu)
values (:'firma_d', 'davka', 5, 1000000, 6) returning id as d_beh_vr \gset
set role service_role;
select pg_temp.zabrat(:'d_beh_vr') as d_zabrat_vr \gset
reset role;
select pg_temp.beh_stav(:'d_beh_vr') as d_beh_vr_stav \gset
select pg_temp.zastavit_vse(:'firma_d');
select pg_temp.check('převod: ve stavu „vraceno" (převod vrácený) majitel běh nezaloží — 42501, žádný nový běh — naměřeno: '
    || :'d_prevod_vr' || ' / ' || :'d_zal_vr' || ' / běhů ' || :'d_behu_vr' || ' → ' || :'d_behu_vr_po',
  :'d_prevod_vr' = 'vraceno'
  and :'d_zal_vr' = 'chyba 42501: Faktury pro tuto firmu nejsou otevřené.'
  and :'d_behu_vr_po'::bigint = :'d_behu_vr'::bigint);
select pg_temp.check('převod: ve stavu „vraceno" zabrání přímo vložený běh hned zastaví s důvodem — naměřeno: '
    || :'d_prevod_vr' || ' / ' || :'d_zabrat_vr' || ' / ' || :'d_beh_vr_stav',
  :'d_prevod_vr' = 'vraceno'
  and :'d_zabrat_vr'::jsonb ->> 'vysledek' = 'konec'
  and :'d_zabrat_vr'::jsonb ->> 'duvod' = 'Faktury pro tuto firmu nejsou otevřené.'
  and :'d_beh_vr_stav' = 'zastaveno|Faktury pro tuto firmu nejsou otevřené.');

update public.faktury_prevod set stav = 'probiha', zahajeno_kdy = now() where tenant_id = :'firma_d';
select coalesce((select stav from public.faktury_prevod where tenant_id = :'firma_d'), '(žádný řádek)') as d_prevod_pr \gset
select count(*) as d_behu_pr from public.faktury_precteni_behy where tenant_id = :'firma_d' \gset
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.zaloz(:'firma_d', 'vzorek', 5, 1000000, 6) as d_zal_pr \gset
reset role;
select set_config('test.user_id', '', false);
select count(*) as d_behu_pr_po from public.faktury_precteni_behy where tenant_id = :'firma_d' \gset
select pg_temp.zastavit_vse(:'firma_d');
insert into public.faktury_precteni_behy (tenant_id, druh, max_pocet, strop_mikro_usd, za_minutu)
values (:'firma_d', 'davka', 5, 1000000, 6) returning id as d_beh_pr \gset
set role service_role;
select pg_temp.zabrat(:'d_beh_pr') as d_zabrat_pr \gset
reset role;
select pg_temp.beh_stav(:'d_beh_pr') as d_beh_pr_stav \gset
select pg_temp.zastavit_vse(:'firma_d');
select pg_temp.check('převod: ve stavu „probiha" (převod znovu běží) majitel běh nezaloží — 42501, žádný nový běh — naměřeno: '
    || :'d_prevod_pr' || ' / ' || :'d_zal_pr' || ' / běhů ' || :'d_behu_pr' || ' → ' || :'d_behu_pr_po',
  :'d_prevod_pr' = 'probiha'
  and :'d_zal_pr' = 'chyba 42501: Faktury pro tuto firmu nejsou otevřené.'
  and :'d_behu_pr_po'::bigint = :'d_behu_pr'::bigint);
select pg_temp.check('převod: ve stavu „probiha" zabrání přímo vložený běh hned zastaví s důvodem — naměřeno: '
    || :'d_prevod_pr' || ' / ' || :'d_zabrat_pr' || ' / ' || :'d_beh_pr_stav',
  :'d_prevod_pr' = 'probiha'
  and :'d_zabrat_pr'::jsonb ->> 'vysledek' = 'konec'
  and :'d_zabrat_pr'::jsonb ->> 'duvod' = 'Faktury pro tuto firmu nejsou otevřené.'
  and :'d_beh_pr_stav' = 'zastaveno|Faktury pro tuto firmu nejsou otevřené.');

-- Převod dokončený — stejný konečný stav firmy D jako dřív (jen „dokonceno").
insert into public.faktury_prevod (tenant_id, stav, zdroj, dokonceno_kdy) values (:'firma_d', 'dokonceno', 'krok118.test', now())
on conflict (tenant_id) do update set stav = 'dokonceno', dokonceno_kdy = now(), vraceno_kdy = null, zmeneno_kdy = now();

-- Dávka bez vlastního vzorku: dokončený vzorek mají jiné firmy (A, C).
-- Měří se jen tohle volání (počet běhů D před a po), ne zbytky z kontrol
-- výš — jinak by rozbitý převod shodil i tuhle kontrolu.
select count(*) as d_behu_pred from public.faktury_precteni_behy where tenant_id = :'firma_d' \gset
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.zaloz(:'firma_d', 'davka', 5, 1000000, 6) as d_davka_bez_vzorku \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('hranice firem: dávka ve firmě bez vlastního dokončeného vzorku neprojde, i když jiné firmy vzorek mají — 23514 — naměřeno: '
    || :'d_davka_bez_vzorku',
  :'d_davka_bez_vzorku' like 'chyba 23514: Nejdřív přečtěte vzorek%'
  and (select count(*) from public.faktury_precteni_behy where tenant_id = :'firma_d') = :d_behu_pred
  and not exists (select 1 from public.faktury_precteni_behy where tenant_id = :'firma_d' and druh = 'vzorek' and stav = 'dokonceno')
  and exists (select 1 from public.faktury_precteni_behy where tenant_id = :'firma' and druh = 'vzorek' and stav = 'dokonceno'));
select pg_temp.zastavit_vse(:'firma_d');

-- Vzorek ZASTAVENÝ — ručně (majitel), nebo z dávky (chyba účtu AI) — není
-- dokončený a dávku neodemkne (výsledky vzorku nikdo neviděl).
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.zaloz(:'firma_d', 'vzorek', 5, 1000000, 6) as d_vz1_zal \gset
select pg_temp.volat(format('select public.precteni_zastavit_beh(%L, %L)', :'firma_d', pg_temp.id_z(:'d_vz1_zal'))) as d_vz1_stop \gset
select pg_temp.zaloz(:'firma_d', 'davka', 5, 1000000, 6) as d_davka_po_rucnim \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.zastavit_vse(:'firma_d');
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.zaloz(:'firma_d', 'vzorek', 5, 1000000, 6) as d_vz2_zal \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select public.precteni_zastavit(pg_temp.id_z(:'d_vz2_zal')::uuid, 'AI teď nejde použít: na účtu u Anthropicu došel kredit (Plans & Billing).');
reset role;
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.zaloz(:'firma_d', 'davka', 5, 1000000, 6) as d_davka_po_chybe \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.check('kdo smí co: dávku neodemkne vzorek zastavený ručně ani z dávky (nedokončený) — 23514 — naměřeno: '
    || :'d_vz1_zal' || ' / ' || :'d_vz1_stop' || ' / ' || :'d_davka_po_rucnim' || ' ; ' || :'d_vz2_zal'
    || ' / ' || pg_temp.beh_stav(pg_temp.id_z(:'d_vz2_zal')::uuid) || ' / ' || :'d_davka_po_chybe',
  :'d_vz1_zal' like 'ok:%' and :'d_vz1_stop' = 'ok' and :'d_davka_po_rucnim' like 'chyba 23514: Nejdřív přečtěte vzorek%'
  and :'d_vz2_zal' like 'ok:%' and pg_temp.beh_stav(pg_temp.id_z(:'d_vz2_zal')::uuid) like 'zastaveno|AI teď nejde použít%'
  and :'d_davka_po_chybe' like 'chyba 23514: Nejdřív přečtěte vzorek%'
  and not exists (select 1 from public.faktury_precteni_behy where tenant_id = :'firma_d' and druh = 'vzorek' and stav = 'dokonceno'));
select pg_temp.zastavit_vse(:'firma_d');

-- 10d. Ruční úhrada (zaplaceno hotově) u neschválené faktury se souborem
-- — jediné faktury firmy D ve frontě. Zabrání ji nevezme (čtení by se
-- platilo zbytečně), přehled ji počítá mezi blokované.
set role service_role;
select pg_temp.faktura(:'firma_d', 'K118D Ručně uhrazená s.r.o.', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_d' || '/' || repeat('f1', 32) || '.pdf', p_castka => 1000, p_mena => 'CZK') as d_ru \gset
reset role;
insert into public.faktury_rucni_uhrady (tenant_id, faktura, castka_haleru, duvod)
values (:'firma_d', :'d_ru', 1000, 'Zaplaceno hotově v provozovně');
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.prehled_volat(:'firma_d') as d_prehled \gset
select pg_temp.zaloz(:'firma_d', 'vzorek', 5, 1000000, 6) as d_vz3_zal \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.id_z(:'d_vz3_zal') as d_vz3 \gset
set role service_role;
select pg_temp.zabrat(:'d_vz3') as d_zabrat_ru \gset
reset role;
select pg_temp.check('peníze: zabrání nevezme neschválenou fakturu s ruční úhradou — konec, žádná položka — naměřeno: '
    || :'d_vz3_zal' || ' / ' || :'d_zabrat_ru',
  :'d_vz3_zal' like 'ok:%'
  and :'d_zabrat_ru'::jsonb ->> 'vysledek' = 'konec'
  and :'d_zabrat_ru'::jsonb ->> 'duvod' = 'Ve frontě už není žádná faktura se souborem k přečtení.'
  and not exists (select 1 from public.faktury_precteni_polozky where faktura = :'d_ru'));
select pg_temp.check('peníze: přehled fronty počítá fakturu s ruční úhradou mezi blokované, ne k přečtení — naměřeno: ' || :'d_prehled',
  (:'d_prehled'::jsonb ->> 've_fronte')::int = 1 and (:'d_prehled'::jsonb ->> 'se_souborem')::int = 1
  and (:'d_prehled'::jsonb ->> 'k_precteni')::int = 0 and (:'d_prehled'::jsonb ->> 'blokovane')::int = 1);
-- Vzorek firmy D je teď dokončený (bez rozbití ho ukončilo zabrání samo);
-- úklid jen pro případ, že ho rozbití nechalo běžet — dávky níž ho potřebují.
update public.faktury_precteni_behy set stav = 'dokonceno', skonceno_kdy = now() where id = :'d_vz3' and stav = 'bezi';

-- 10e. Rezervace po ručním zastavení: AI se nevolá, nic se nezapočte.
set role service_role;
select pg_temp.faktura(:'firma_d', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_d' || '/' || repeat('f2', 32) || '.pdf') as d_e1 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.zaloz(:'firma_d', 'davka', 5, 10000000, 6) as d_dav1_zal \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.id_z(:'d_dav1_zal') as d_dav1 \gset
set role service_role;
select pg_temp.zabrat(:'d_dav1') as d_dav1_z \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.volat(format('select public.precteni_zastavit_beh(%L, %L)', :'firma_d', :'d_dav1')) as d_dav1_stop \gset
reset role;
select set_config('test.user_id', '', false);
set role service_role;
select pg_temp.rezervuj(:'d_dav1', :'d_e1', 400000) as d_rez_po_stop \gset
reset role;
select pg_temp.check('rozpočet: rezervace po ručním zastavení vrátí false — položka smazaná, zabráno 0, nic nezapočteno (AI se nevolá) — naměřeno: '
    || :'d_dav1_zal' || ' / ' || :'d_dav1_z' || ' / ' || :'d_dav1_stop' || ' / ' || :'d_rez_po_stop' || ' / '
    || coalesce((select stav || ' zabráno ' || zabrano || ' odhad ' || odhad_mikro_usd
                   from public.faktury_precteni_behy where id = :'d_dav1'), '(žádný běh)'),
  :'d_dav1_z'::jsonb ->> 'faktura' = :'d_e1' and :'d_dav1_stop' = 'ok' and :'d_rez_po_stop' = 'ok:false'
  and not exists (select 1 from public.faktury_precteni_polozky where beh = :'d_dav1' and faktura = :'d_e1')
  and (select stav = 'zastaveno' and zabrano = 0 and odhad_mikro_usd = 0 from public.faktury_precteni_behy where id = :'d_dav1'));
select pg_temp.zastavit_vse(:'firma_d');

-- 10f. Limit za minutu nezávisle na rychlosti stroje: 6 za minutu = odstup
-- 10 s. precteni_zabrat bere „teď" z clock_timestamp(), ne z now()
-- (začátek transakce): porovná ho s posledni_zabrani_kdy + 60/za_minutu,
-- ze zbytku spočítá cekat_ms (nahoru na celé ms) a po zabrání ho zapíše
-- jako nové posledni_zabrani_kdy. Odstup, který funkce použila, je proto
-- cekat_ms + (teď ve funkci − posledni_zabrani_kdy) s chybou pod 1 ms;
-- „teď ve funkci" leží mezi hodinami těsně před voláním a těsně po něm
-- (pg_temp.zabrat_merene). Prodleva mezi příkazy scénáře ani rychlost
-- stroje meze neposune. Poslední zabrání před 4 s → čekat a použitý odstup
-- 10 s ±2 ms (5 s, 9,5 s i 12 s spadnou); před 11 s → další faktura.
create or replace function pg_temp.zabrat_merene(p_beh uuid)
returns jsonb language plpgsql as $$
declare
  v_pred numeric;
  v_r    jsonb;
begin
  v_pred := extract(epoch from clock_timestamp());
  v_r := pg_temp.zabrat(p_beh);
  return v_r || jsonb_build_object('_pred', v_pred, '_po', extract(epoch from clock_timestamp()));
end $$;

set role service_role;
select pg_temp.faktura(:'firma_d', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_cesta => :'firma_d' || '/' || repeat('f3', 32) || '.pdf') as d_e2 \gset
reset role;
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.zaloz(:'firma_d', 'davka', 5, 10000000, 6) as d_dav2_zal \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.id_z(:'d_dav2_zal') as d_dav2 \gset
update public.faktury_precteni_behy set posledni_zabrani_kdy = clock_timestamp() - interval '4 seconds' where id = :'d_dav2';
select coalesce((select extract(epoch from posledni_zabrani_kdy) from public.faktury_precteni_behy where id = :'d_dav2'), 0)
       as d_lim4_posl \gset
set role service_role;
select pg_temp.zabrat_merene(:'d_dav2') as d_lim4 \gset
reset role;
-- Použitý odstup v s leží v (cekat_ms/1000 − 0,001 + před − posl;
-- cekat_ms/1000 + po − posl]. Bez cekat_ms (jiný výsledek) '?' a false.
select coalesce(round(x.c / 1000.0 - 0.001 + x.pred - x.posl, 4)::text, '?') as d_lim4_od,
       coalesce(round(x.c / 1000.0 + x.po - x.posl, 4)::text, '?') as d_lim4_do,
       coalesce((10.0 between x.c / 1000.0 - 0.001 + x.pred - x.posl - 0.002
                          and x.c / 1000.0 + x.po - x.posl + 0.002)::text, 'false') as d_lim4_ok
  from (select (:'d_lim4'::jsonb ->> 'cekat_ms')::numeric as c, (:'d_lim4'::jsonb ->> '_pred')::numeric as pred,
               (:'d_lim4'::jsonb ->> '_po')::numeric as po, :'d_lim4_posl'::numeric as posl) x \gset
update public.faktury_precteni_behy set posledni_zabrani_kdy = clock_timestamp() - interval '11 seconds' where id = :'d_dav2';
set role service_role;
select pg_temp.zabrat(:'d_dav2') as d_lim11 \gset
reset role;
select pg_temp.check('rozpočet: limit 6 faktur za minutu = odstup 10 s — 4 s po zabrání čekat a odstup, který funkce použila (cekat_ms + čas od zabrání), je 10 s ±2 ms; 11 s po zabrání další faktura — naměřeno: '
    || :'d_dav2_zal' || ' / ' || (:'d_lim4'::jsonb - '_pred' - '_po')::text
    || ' / odstup ' || :'d_lim4_od' || '–' || :'d_lim4_do' || ' s / ' || :'d_lim11',
  :'d_dav2_zal' like 'ok:%'
  and :'d_lim4'::jsonb ->> 'vysledek' = 'cekat' and (:'d_lim4'::jsonb ->> 'cekat_ms')::int between 1 and 6000
  and :'d_lim4_ok' = 'true'
  and :'d_lim11'::jsonb ->> 'vysledek' = 'faktura');
select pg_temp.zastavit_vse(:'firma_d');

-- 10f2. Odstup podle volby majitele, ne napevno: tentýž výpočet pro běh
-- s 1 fakturou za minutu (odstup 60 s). Poslední zabrání před 4 s → čekat
-- a použitý odstup 60 s ±2 ms. Kdyby kód odstup držel napevno (10 s) nebo
-- nepustil volbu pod 6 za minutu, 10f projde a spadne tahle kontrola.
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.zaloz(:'firma_d', 'davka', 5, 10000000, 1) as d_dav3_zal \gset
reset role;
select set_config('test.user_id', '', false);
select pg_temp.id_z(:'d_dav3_zal') as d_dav3 \gset
update public.faktury_precteni_behy set posledni_zabrani_kdy = clock_timestamp() - interval '4 seconds' where id = :'d_dav3';
select coalesce((select extract(epoch from posledni_zabrani_kdy) from public.faktury_precteni_behy where id = :'d_dav3'), 0)
       as d_lim60_posl \gset
set role service_role;
select pg_temp.zabrat_merene(:'d_dav3') as d_lim60 \gset
reset role;
select coalesce(round(x.c / 1000.0 - 0.001 + x.pred - x.posl, 4)::text, '?') as d_lim60_od,
       coalesce(round(x.c / 1000.0 + x.po - x.posl, 4)::text, '?') as d_lim60_do,
       coalesce((60.0 between x.c / 1000.0 - 0.001 + x.pred - x.posl - 0.002
                          and x.c / 1000.0 + x.po - x.posl + 0.002)::text, 'false') as d_lim60_ok
  from (select (:'d_lim60'::jsonb ->> 'cekat_ms')::numeric as c, (:'d_lim60'::jsonb ->> '_pred')::numeric as pred,
               (:'d_lim60'::jsonb ->> '_po')::numeric as po, :'d_lim60_posl'::numeric as posl) x \gset
select pg_temp.check('rozpočet: limit 1 faktura za minutu = odstup 60 s (odstup podle volby majitele) — 4 s po zabrání čekat a odstup, který funkce použila, je 60 s ±2 ms — naměřeno: '
    || :'d_dav3_zal' || ' / ' || (:'d_lim60'::jsonb - '_pred' - '_po')::text
    || ' / odstup ' || :'d_lim60_od' || '–' || :'d_lim60_do' || ' s',
  :'d_dav3_zal' like 'ok:%'
  and :'d_lim60'::jsonb ->> 'vysledek' = 'cekat' and (:'d_lim60'::jsonb ->> 'cekat_ms')::int between 50000 and 56000
  and :'d_lim60_ok' = 'true');
select pg_temp.zastavit_vse(:'firma_d');

-- 10g. Návrhy firmy D: položky přímo vlastníkem databáze do dokončeného
-- vzorku (jako 6h), výsledek zapisuje služba, potvrzuje majitel Dan.
set role service_role;
select pg_temp.faktura(:'firma_d', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)') as dk_mena \gset
select pg_temp.faktura(:'firma_d', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)') as dk_castka \gset
select pg_temp.faktura(:'firma_d', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)') as dk_ru \gset
select pg_temp.faktura(:'firma_d', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)') as dk_ru_zrus \gset
select pg_temp.faktura(:'firma_d', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)') as dk_otisk \gset
select pg_temp.faktura(:'firma_d', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)') as dk_ico_cz \gset
select pg_temp.faktura(:'firma_d', '', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)') as dk_ico_mez \gset
-- IČO firmy D už na faktuře (prohozený dodavatel a odběratel při příjmu).
select pg_temp.faktura(:'firma_d', 'K118D Prohozený', 'Nutná ruční kontrola (nepodařilo se přečíst údaje – vyplňte je ručně)',
  p_ico => '44444443') as dk_ico_fak \gset
reset role;
insert into public.faktury_precteni_polozky (tenant_id, beh, faktura) values
  (:'firma_d', :'d_vz3', :'dk_mena'), (:'firma_d', :'d_vz3', :'dk_castka'), (:'firma_d', :'d_vz3', :'dk_ru'),
  (:'firma_d', :'d_vz3', :'dk_ru_zrus'), (:'firma_d', :'d_vz3', :'dk_otisk'), (:'firma_d', :'d_vz3', :'dk_ico_cz'),
  (:'firma_d', :'d_vz3', :'dk_ico_mez'), (:'firma_d', :'d_vz3', :'dk_ico_fak');
set role service_role;
select pg_temp.zapis(:'d_vz3', :'dk_mena', pg_temp.vysledek('navrh', 'K118D Bez měny s.r.o.', null, 'K8D-ME',
  1000, null, '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as dz_mena \gset
select pg_temp.zapis(:'d_vz3', :'dk_castka', pg_temp.vysledek('navrh', 'K118D Bez částky s.r.o.', null, 'K8D-CA',
  null, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as dz_castka \gset
select pg_temp.zapis(:'d_vz3', :'dk_ru', pg_temp.vysledek('navrh', 'K118D Ručně s.r.o.', null, 'K8D-RU',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as dz_ru \gset
select pg_temp.zapis(:'d_vz3', :'dk_ru_zrus', pg_temp.vysledek('navrh', 'K118D Zrušená úhrada s.r.o.', null, 'K8D-RZ',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as dz_ru_zrus \gset
select pg_temp.zapis(:'d_vz3', :'dk_otisk', pg_temp.vysledek('navrh', 'K118D Otisk s.r.o.', null, 'K8D-OT',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as dz_otisk \gset
select pg_temp.zapis(:'d_vz3', :'dk_ico_cz', pg_temp.vysledek('navrh', 'K118D Prohozená s.r.o.', 'CZ44444443', 'K8D-IC',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as dz_ico_cz \gset
select pg_temp.zapis(:'d_vz3', :'dk_ico_mez', pg_temp.vysledek('navrh', 'K118D Prohozená s.r.o.', '444 44 443', 'K8D-IM',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as dz_ico_mez \gset
select pg_temp.zapis(:'d_vz3', :'dk_ico_fak', pg_temp.vysledek('navrh', 'K118D Prohozený', null, 'K8D-IF',
  1000, 'CZK', '2026-11-05', null, '[{"sazba":0,"zaklad":1000,"dph":0}]'::jsonb)) as dz_ico_fak \gset
reset role;

-- Druhá linie za TS (otázka 259 a hlavička oddílu 4): návrh bez měny nebo
-- bez částky databáze uloží jako „ke kontrole" s důvodem — ne výjimka
-- z CHECK navrh_sedi (položka by visela v „zabráno").
select pg_temp.check('povinné údaje: návrh bez měny databáze uloží jako ke kontrole s důvodem (ne výjimka z CHECK) — naměřeno: '
    || :'dz_mena' || ' — ' || pg_temp.navrh_faktury(:'dk_mena'),
  :'dz_mena' like 'ok:%'
  and (select stav = 'ke_kontrole' and duvody = array['Kontrola databáze: chybí měna.']
         from public.faktury_navrhy_precteni where faktura = :'dk_mena')
  and (select stav from public.faktury_precteni_polozky where beh = :'d_vz3' and faktura = :'dk_mena') = 'ke_kontrole');
select pg_temp.check('povinné údaje: návrh bez částky databáze uloží jako ke kontrole s důvodem o částce (ne výjimka z CHECK) — naměřeno: '
    || :'dz_castka' || ' — ' || pg_temp.navrh_faktury(:'dk_castka'),
  :'dz_castka' like 'ok:%'
  and (select stav = 'ke_kontrole' and duvody @> array['Kontrola databáze: částka k úhradě chybí nebo není kladná.']
         from public.faktury_navrhy_precteni where faktura = :'dk_castka')
  and (select stav from public.faktury_precteni_polozky where beh = :'d_vz3' and faktura = :'dk_castka') = 'ke_kontrole');

-- Ruční úhrada u dk_ru (aktivní) a u dk_ru_zrus (zrušená — omyl).
-- Cestami aplikace jde úhrada jen na schválenou fakturu; databáze je tu
-- výslovná záruka (zaplacená faktura by se vrátila mezi neschválené).
insert into public.faktury_rucni_uhrady (tenant_id, faktura, castka_haleru, duvod) values
  (:'firma_d', :'dk_ru', 1000, 'Zaplaceno hotově v provozovně'),
  (:'firma_d', :'dk_ru_zrus', 1000, 'Zaplaceno hotově v provozovně');
update public.faktury_rucni_uhrady set zruseno_kdy = now(), duvod_zruseni = 'Omyl — úhrada patřila jiné faktuře.'
 where tenant_id = :'firma_d' and faktura = :'dk_ru_zrus';
-- Člověk (tady vlastník databáze — jako nový běh převodu pod službou)
-- změnil u dk_otisk jen částku; stav zůstal stejný.
update public.faktury set castka_haleru = 77700 where id = :'dk_otisk';

-- Otisk: změna kteréhokoli z 15 sloupců otisku ho změní (každý sloupec
-- zvlášť nad řádkem dk_otisk; nová hodnota se od staré vždy liší).
select count(*) as otisk_sloupcu,
       coalesce(string_agg(z.sloupec, ', ' order by z.sloupec)
                  filter (where (to_jsonb(f) -> z.sloupec) is not distinct from z.hodnota
                             or app.precteni_otisk(jsonb_populate_record(f, jsonb_build_object(z.sloupec, z.hodnota)))
                                is not distinct from app.precteni_otisk(f)), '') as otisk_nemeni
  from public.faktury f
 cross join lateral (values
   ('stav', to_jsonb('K118 jiný stav'::text)),
   ('ke_kontrole', to_jsonb(not coalesce(f.ke_kontrole, false))),
   ('archivovano', to_jsonb(not coalesce(f.archivovano, false))),
   ('duplicita', to_jsonb(not coalesce(f.duplicita, false))),
   ('duplicita_rozhodnuti', to_jsonb('mozna'::text)),
   ('dodavatel', to_jsonb('K118 jiný dodavatel'::text)),
   ('dodavatel_ico', to_jsonb('12345679'::text)),
   ('cislo_faktury', to_jsonb('K118-JINE'::text)),
   ('variabilni_symbol', to_jsonb('9999'::text)),
   ('castka_haleru', to_jsonb(coalesce(f.castka_haleru, 0) + 1)),
   ('mena', to_jsonb('EUR'::text)),
   ('datum_vystaveni', to_jsonb('2001-01-01'::text)),
   ('duzp', to_jsonb('2001-01-02'::text)),
   ('splatnost', to_jsonb('2001-01-03'::text)),
   ('ucet_dodavatele', to_jsonb('1-1/0100'::text))) z(sloupec, hodnota)
 where f.id = :'dk_otisk' \gset
select pg_temp.check('otisk: změna kteréhokoli z 15 sloupců otisku otisk změní — naměřeno: sloupců '
    || :'otisk_sloupcu' || ', otisk nezmění: ' || coalesce(nullif(:'otisk_nemeni', ''), 'žádný'),
  :'otisk_sloupcu'::int = 15 and :'otisk_nemeni' = '');

select pg_temp.f(:'dk_ru') as dkf_ru, pg_temp.f(:'dk_otisk') as dkf_otisk, pg_temp.f(:'dk_ico_cz') as dkf_ico_cz,
       pg_temp.f(:'dk_ico_mez') as dkf_ico_mez, pg_temp.f(:'dk_ico_fak') as dkf_ico_fak,
       coalesce((select id::text from public.faktury_navrhy_precteni where faktura = :'dk_ru' and stav = 'navrh'),
                '00000000-0000-0000-0000-000000000000') as dn_ru,
       coalesce((select id::text from public.faktury_navrhy_precteni where faktura = :'dk_ru_zrus' and stav = 'navrh'),
                '00000000-0000-0000-0000-000000000000') as dn_ru_zrus,
       coalesce((select id::text from public.faktury_navrhy_precteni where faktura = :'dk_otisk' and stav = 'navrh'),
                '00000000-0000-0000-0000-000000000000') as dn_otisk,
       coalesce((select id::text from public.faktury_navrhy_precteni where faktura = :'dk_ico_cz' and stav = 'navrh'),
                '00000000-0000-0000-0000-000000000000') as dn_ico_cz,
       coalesce((select id::text from public.faktury_navrhy_precteni where faktura = :'dk_ico_mez' and stav = 'navrh'),
                '00000000-0000-0000-0000-000000000000') as dn_ico_mez,
       coalesce((select id::text from public.faktury_navrhy_precteni where faktura = :'dk_ico_fak' and stav = 'navrh'),
                '00000000-0000-0000-0000-000000000000') as dn_ico_fak \gset
set role authenticated;
select set_config('test.user_id', :'dmaj', false);
select pg_temp.potvrd(:'firma_d', :'dn_ru') as dp_ru \gset
select pg_temp.potvrd(:'firma_d', :'dn_ru_zrus') as dp_ru_zrus \gset
select pg_temp.potvrd(:'firma_d', :'dn_otisk') as dp_otisk \gset
select pg_temp.potvrd(:'firma_d', :'dn_ico_cz') as dp_ico_cz \gset
select pg_temp.potvrd(:'firma_d', :'dn_ico_mez') as dp_ico_mez \gset
select pg_temp.potvrd(:'firma_d', :'dn_ico_fak') as dp_ico_fak \gset
reset role;
select set_config('test.user_id', '', false);

select pg_temp.check('peníze: potvrzení nepřepíše neschválenou fakturu s ruční úhradou — 23514, faktura i návrh beze změny — naměřeno: '
    || :'dz_ru' || ' / ' || :'dp_ru' || ' / ' || pg_temp.f(:'dk_ru'),
  :'dz_ru' like 'ok:%' and :'dp_ru' like 'chyba 23514: Faktura má spárovanou platbu nebo ruční úhradu%'
  and pg_temp.f(:'dk_ru') = :'dkf_ru' and :'dkf_ru' like 'Nutná ruční kontrola%'
  and (select stav from public.faktury_navrhy_precteni where id = :'dn_ru') = 'navrh');
select pg_temp.check('peníze: zrušená ruční úhrada potvrzení nebrání — Ke schválení — naměřeno: ' || :'dz_ru_zrus' || ' / ' || :'dp_ru_zrus',
  :'dz_ru_zrus' like 'ok:%' and :'dp_ru_zrus' = 'ok:Ke schválení');
select pg_temp.check('peníze: potvrzení odmítne fakturu, které člověk od přečtení změnil částku (stav stejný) — 23514, částka zůstane — naměřeno: '
    || :'dz_otisk' || ' / ' || :'dp_otisk' || ' / ' || pg_temp.f(:'dk_otisk'),
  :'dz_otisk' like 'ok:%'
  and :'dp_otisk' = 'chyba 23514: Údaje faktury se od přečtení změnily — návrh neplatí. Zahoďte ho a fakturu zkontrolujte ručně.'
  and pg_temp.f(:'dk_otisk') = :'dkf_otisk'
  and (select castka_haleru = 77700 and stav like 'Nutná ruční kontrola%' from public.faktury where id = :'dk_otisk')
  and (select stav from public.faktury_navrhy_precteni where id = :'dn_otisk') = 'navrh');
select pg_temp.check('IČO: návrh s IČO firmy zapsaným „CZ44444443" i „444 44 443" nejde potvrdit (normalizace) — 23514, faktury beze změny — naměřeno: '
    || :'dz_ico_cz' || ' / ' || :'dp_ico_cz' || ' ; ' || :'dz_ico_mez' || ' / ' || :'dp_ico_mez',
  :'dz_ico_cz' like 'ok:%' and :'dz_ico_mez' like 'ok:%'
  and :'dp_ico_cz' like 'chyba 23514: IČO dodavatele (44444443) je IČO vaší firmy%'
  and :'dp_ico_mez' like 'chyba 23514: IČO dodavatele (44444443) je IČO vaší firmy%'
  and pg_temp.f(:'dk_ico_cz') = :'dkf_ico_cz' and pg_temp.f(:'dk_ico_mez') = :'dkf_ico_mez');
select pg_temp.check('IČO: návrh bez IČO k faktuře s IČO firmy nejde potvrdit (IČO zůstává z faktury) — 23514, faktura beze změny — naměřeno: '
    || :'dz_ico_fak' || ' / ' || :'dp_ico_fak' || ' / ' || pg_temp.f(:'dk_ico_fak'),
  :'dz_ico_fak' like 'ok:%'
  and :'dp_ico_fak' like 'chyba 23514: IČO dodavatele (44444443) je IČO vaší firmy%'
  and pg_temp.f(:'dk_ico_fak') = :'dkf_ico_fak' and :'dkf_ico_fak' like 'Nutná ruční kontrola%|44444443|%');

\echo '== KROK 118 HOTOV ========================================'
