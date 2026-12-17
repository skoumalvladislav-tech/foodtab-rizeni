-- =====================================================================
-- Finance Fáze 0, krok 5: kategorie nákladů
-- =====================================================================
--
-- Zadání: docs/finance-faze0-zadani.md, oddíl 3, Krok 5.
-- Scénář: supabase/tests/krok115_scenar.sql.
--
-- Co přidává (jen přidává — žádný existující sloupec, CHECK, grant ani
-- funkce se nemění; ostrá data se nepřepisují):
--
--   1. Normalizace dodavatele — JEDNA definice „klíče dodavatele":
--      platné IČO (ne vlastní firmy, ne sporné), jinak normalizovaný
--      název. Doklady BEZ IČO jsou běžné (paragony, drobné nákupy,
--      zahraniční dodavatelé) — chybějící IČO není chyba, dodavatel se
--      pak pozná jen podle názvu a s jiným názvem se nikdy nesloučí.
--   2. Číselník nakladove_kategorie (skupina, název, cogs, účet pro
--      účetní, pořadí, vypnutí) s výchozí sadou pro každou firmu —
--      existující dostanou sadu tady, nová spouští na tenants.
--   3. Výchozí kategorie dodavatele (dodavatel_kategorie) — zapisuje ji
--      jen RPC po potvrzení majitelem.
--   4. Faktura: sloupce kategorie a kategorie_navrh (nullable, složený
--      cizí klíč na číselník téže firmy). Návrh doplní spoušť při
--      vložení pro všechny role; chyba návrhu vložení NIKDY neshodí.
--      Přihlášený oba sloupce přímým zápisem nenastaví (spoušť je
--      vynuluje), kategorii mění jen RPC s auditem.
--   5. Přehled nákladů podle kategorie (jen CZK v hlavním součtu, jiné
--      měny zvlášť) a přehled dodavatelů pro hromadné potvrzení.
--
-- transakce.kategorie (pevný CHECK) a Rozpočty se nemění (rozhodnutí 5).
--
-- Pořadí spouští na public.faktury při vložení (běží podle abecedy):
--   trg_faktury_brana            — přidělí id, hlídá stav převodu;
--   trg_faktury_hlida_uhradu     — krok 2;
--   trg_faktury_kategorie_hlida  — NOVÁ: přihlášenému vynuluje kategorie;
--   trg_faktury_kategorie_navrh  — NOVÁ: doplní návrh podle dodavatele;
--   trg_faktury_oznacit_duplicitu.

-- ---------------------------------------------------------------------
-- 1. Normalizace dodavatele
-- ---------------------------------------------------------------------

-- IČO na porovnání: bez mezer a předpony CZ (DIČ), doplněné nulami na
-- osm číslic a s platnou kontrolní číslicí (váhy 8…2, mod 11 — stejně
-- jako platneIco v lib/faktury-prijem-kontrola.ts). Cokoli jiného = NULL
-- („IČO nemáme"), nikdy chyba: funkce stojí ve výrazovém indexu faktur
-- a ve spoušti vložení, výjimka by shodila příjem faktur.
--
-- Mezery jsou VÝSLOVNÝ výčet (i pevná mezera U+00A0 z Wordu nebo webu),
-- ne [[:space:]] — to podle nastavení databáze pevnou mezeru nebere,
-- kdežto \s v JS ano, a obrazovka by pak ukazovala jiné IČO, než jaké
-- platí v databázi. Tentýž text jako BILE_ZNAKY v
-- lib/dodavatel-normalizace.ts (test porovnává text).
create function app.dodavatel_normalizovat_ico(p_ico text)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v        text := regexp_replace(coalesce(p_ico, ''), '[\t\n\v\f\r \u0085\u00a0\u1680\u180e\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', '', 'g');
  v_soucet integer := 0;
  i        integer;
begin
  if upper(left(v, 2)) = 'CZ' then
    v := substr(v, 3);
  end if;
  if v !~ '^[0-9]{1,8}$' then
    return null;
  end if;
  v := lpad(v, 8, '0');
  for i in 1..7 loop
    v_soucet := v_soucet + substr(v, i, 1)::integer * (9 - i);
  end loop;
  if (11 - v_soucet % 11) % 10 <> substr(v, 8, 1)::integer then
    return null;
  end if;
  return v;
end
$$;

-- Název dodavatele na porovnání. Stejný postup jako
-- normalizovatNazevDodavatele v lib/dodavatel-normalizace.ts (shodu
-- hlídá scripts/finance-kategorie.test.mjs nad společnými příklady):
--   * rozložit znaky (NFD) a zahodit diakritická znaménka;
--   * velká písmena A–Z na malá (jen ASCII — nezávisle na locale);
--   * jen část PŘED první čárkou (za ní bývá adresa nebo „a.s.");
--   * vše kromě a–z a 0–9 na mezeru, mezery sloučit;
--   * odříznout právní formu na konci (s.r.o., a.s., spol. s r.o., …).
-- Prázdný výsledek = NULL. Nikdy chyba (stojí ve spoušti vložení).
--
-- ROZHODNOUT (otázka 184): řez u první čárky spojí fyzické osoby bez IČO
-- zapsané „Příjmení, Jméno" (Novák, Jan × Novák, Petr) do jednoho
-- dodavatele. Dnes nejopatrnější dostupná varianta pro firmy (adresa za
-- čárkou by jinak dělala z jednoho dodavatele mnoho).
create function app.dodavatel_normalizovat_nazev(p_nazev text)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := coalesce(p_nazev, '');
begin
  v := regexp_replace(normalize(v, NFD), '[\u0300-\u036f]', '', 'g');
  v := translate(v, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');
  v := split_part(v, ',', 1);
  v := btrim(regexp_replace(v, '[^a-z0-9]+', ' ', 'g'));
  v := btrim(regexp_replace(v,
    '(( |^)(spol s r o|spolecnost s rucenim omezenym|akciova spolecnost|s r o|sro|a s|as|v o s|vos|k s|s p|z s|o p s|ops|z u|gmbh|ag|ltd|inc|spol|se|kg|co))+$',
    ''));
  return nullif(v, '');
exception when others then
  -- Pojistka: neznámý znak nebo kódování nesmí shodit vložení faktury.
  return null;
end
$$;

-- Vlastní IČO firmy z tenants.ico (nikdy natvrdo). Neplatné nebo prázdné
-- = NULL — obrazovky pak ukážou upozornění, že vlastní IČO chybí.
create function app.dodavatel_ico_firmy(p_tenant uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select app.dodavatel_normalizovat_ico(t.ico) from public.tenants t where t.id = p_tenant
$$;

-- „Sporné IČO": pod tímto IČO jsou ve firmě faktury aspoň od dvou
-- různých (normalizovaných) názvů — počítá se i název právě vkládané
-- faktury (p_nazev). K ničemu automatickému se nepoužije.
-- Security definer: spoušť vložení se ptá i za přihlášeného, kterému RLS
-- cizí řádky schová — proto si firmu filtruje sama (g.tenant_id).
create function app.dodavatel_ico_sporne(p_tenant uuid, p_ico text, p_nazev text default null)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select count(distinct x.n) >= 2
    from (select app.dodavatel_normalizovat_nazev(g.dodavatel) as n
            from public.faktury g
           where g.tenant_id = p_tenant
             and g.dodavatel_ico is not null
             and app.dodavatel_normalizovat_ico(g.dodavatel_ico) = p_ico
          union all
          select app.dodavatel_normalizovat_nazev(p_nazev)) x
$$;

-- KLÍČ DODAVATELE — jediná definice (spoušť návrhu, přehled dodavatelů,
-- hromadné zařazení i potvrzení výchozí kategorie):
--   'ico:12345678'  platné IČO, které není IČO firmy a není sporné;
--   'nazev:…'       jinak normalizovaný název (i bez IČO);
--   NULL            ani jedno — taková faktura návrh nedostane.
create function app.dodavatel_klic(p_tenant uuid, p_ico text, p_nazev text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ico   text := app.dodavatel_normalizovat_ico(p_ico);
  v_nazev text := app.dodavatel_normalizovat_nazev(p_nazev);
begin
  if v_ico is not null
     and v_ico is distinct from app.dodavatel_ico_firmy(p_tenant)
     and not app.dodavatel_ico_sporne(p_tenant, v_ico, p_nazev) then
    return 'ico:' || v_ico;
  end if;
  if v_nazev is not null then
    return 'nazev:' || v_nazev;
  end if;
  return null;
end
$$;

revoke all on function app.dodavatel_normalizovat_ico(text) from public, anon, authenticated, service_role;
revoke all on function app.dodavatel_normalizovat_nazev(text) from public, anon, authenticated, service_role;
revoke all on function app.dodavatel_ico_firmy(uuid) from public, anon, authenticated, service_role;
revoke all on function app.dodavatel_ico_sporne(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function app.dodavatel_klic(uuid, text, text) from public, anon, authenticated, service_role;
-- Normalizace IČO stojí ve výrazovém indexu faktur: kdo fakturu vkládá
-- (appka, příjem z e-mailu), musí ji smět spustit. Obě jsou čisté
-- funkce bez přístupu k datům.
grant execute on function app.dodavatel_normalizovat_ico(text) to authenticated, service_role;
grant execute on function app.dodavatel_normalizovat_nazev(text) to authenticated, service_role;

-- Hledání faktur pod jedním IČO (sporné IČO) bez průchodu celou firmou.
-- Neunikátní — nad existujícím sloupcem nic nevynucuje (zkouška 11).
create index faktury_dodavatel_ico_norm
  on public.faktury (tenant_id, app.dodavatel_normalizovat_ico(dodavatel_ico))
  where dodavatel_ico is not null;


-- ---------------------------------------------------------------------
-- 2. Číselník kategorií nákladů
-- ---------------------------------------------------------------------
-- cogs: 'jidlo' / 'napoj' = náklad na prodané zboží (foodcost, beverage
-- cost), 'ne' = provozní náklad. ucet = nepovinné číslo účtu pro účetní
-- (v UI „Účet pro účetní (nepovinné)"). kod = vnitřní značka výchozí
-- sady (pravidla návrhu podle názvu dodavatele míří na kód, ne na název,
-- který si firma může přejmenovat); vlastní kategorie ho nemají a
-- přihlášený ho nezapíše.

create table public.nakladove_kategorie (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  skupina       text not null check (char_length(btrim(skupina)) between 1 and 60),
  nazev         text not null check (char_length(btrim(nazev)) between 1 and 80),
  cogs          text not null default 'ne' check (cogs in ('jidlo', 'napoj', 'ne')),
  ucet          text check (ucet is null or char_length(btrim(ucet)) between 1 and 20),
  poradi        integer not null default 0 check (poradi between 0 and 100000),
  aktivni       boolean not null default true,
  kod           text check (kod is null or kod ~ '^[a-z_]{2,40}$'),
  vytvoreno_kdy timestamptz not null default now(),
  constraint nakladove_kategorie_firma_id unique (tenant_id, id)
);

comment on table public.nakladove_kategorie is
  'Kategorie nákladů firmy (Finance Fáze 0, krok 5). Použitou kategorii nejde smazat '
  '(cizí klíče z faktur a výchozích kategorií dodavatelů), jen vypnout.';

-- Název jednoznačný mezi AKTIVNÍMI (vypnutá „Pivo" nebrání nové „Pivo").
create unique index nakladove_kategorie_nazev_aktivni
  on public.nakladove_kategorie (tenant_id, lower(btrim(nazev)))
  where aktivni;
create unique index nakladove_kategorie_kod
  on public.nakladove_kategorie (tenant_id, kod)
  where kod is not null;

alter table public.nakladove_kategorie enable row level security;

-- Číst: Finance nebo Faktury za celou firmu (kategorie se ukazují
-- u faktur i v přehledu). Měnit: „Zadávat faktury a náklady"
-- (finance.manage) za celou firmu.
create policy nakladove_kategorie_select on public.nakladove_kategorie for select to authenticated
  using (tenant_id in (select app.firmy_s_pristupem('finance.read'))
         or tenant_id in (select app.firmy_s_pristupem('faktury.read')));
create policy nakladove_kategorie_insert on public.nakladove_kategorie for insert to authenticated
  with check (tenant_id in (select app.firmy_s_pristupem('finance.manage')));
create policy nakladove_kategorie_update on public.nakladove_kategorie for update to authenticated
  using (tenant_id in (select app.firmy_s_pristupem('finance.manage')))
  with check (tenant_id in (select app.firmy_s_pristupem('finance.manage')));
create policy nakladove_kategorie_delete on public.nakladove_kategorie for delete to authenticated
  using (tenant_id in (select app.firmy_s_pristupem('finance.manage')));

-- Sloupcové granty: firmu, kód ani čas založení přihlášený nezapíše.
revoke all on public.nakladove_kategorie from anon, authenticated;
grant select, delete on public.nakladove_kategorie to authenticated;
grant insert (tenant_id, skupina, nazev, cogs, ucet, poradi, aktivni) on public.nakladove_kategorie to authenticated;
grant update (skupina, nazev, cogs, ucet, poradi, aktivni) on public.nakladove_kategorie to authenticated;
revoke all on public.nakladove_kategorie from service_role;
grant select on public.nakladove_kategorie to service_role;

create trigger trg_audit_nakladove_kategorie
  after insert or update or delete on public.nakladove_kategorie
  for each row execute function app.audit_zmenu('nakladova_kategorie');

-- Výchozí sada (rozhodnutí 1, otázka 100). Opakované volání nic
-- nezdvojí (kód i aktivní název jsou jednoznačné).
create function app.nakladove_kategorie_zaklad(p_tenant uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.nakladove_kategorie (tenant_id, skupina, nazev, cogs, ucet, poradi, kod)
  select p_tenant, v.skupina, v.nazev, v.cogs, v.ucet, v.poradi, v.kod
    from (values
      ('Suroviny a zboží',  'Potraviny a suroviny',                 'jidlo', '501',  10, 'potraviny'),
      ('Suroviny a zboží',  'Nealko nápoje',                        'napoj', '504',  20, 'nealko'),
      ('Suroviny a zboží',  'Pivo',                                 'napoj', '504',  30, 'pivo'),
      ('Suroviny a zboží',  'Víno',                                 'napoj', '504',  40, 'vino'),
      ('Suroviny a zboží',  'Lihoviny',                             'napoj', '504',  50, 'lihoviny'),
      ('Suroviny a zboží',  'Káva a čaj',                           'napoj', '501',  60, 'kava_caj'),
      ('Provozní materiál', 'Obaly a jednorázové nádobí',           'ne',    '501', 110, 'obaly'),
      ('Provozní materiál', 'Čisticí a hygienické prostředky',      'ne',    '501', 120, 'cistici'),
      ('Provozní materiál', 'Drobné vybavení a nádobí',             'ne',    '501', 130, 'vybaveni'),
      ('Prostory a energie', 'Nájem',                               'ne',    '518', 210, 'najem'),
      ('Prostory a energie', 'Energie a voda',                      'ne',    '502', 220, 'energie'),
      ('Prostory a energie', 'Odpad',                               'ne',    '518', 230, 'odpad'),
      ('Služby',            'Opravy a údržba',                      'ne',    '511', 310, 'opravy'),
      ('Služby',            'Účetnictví a poradenství',             'ne',    '518', 320, 'ucetnictvi'),
      ('Služby',            'Software, telefon a internet',         'ne',    '518', 330, 'software'),
      ('Služby',            'Platební a bankovní poplatky',         'ne',    '568', 340, 'poplatky'),
      ('Služby',            'Pojištění',                            'ne',    '548', 350, 'pojisteni'),
      ('Služby',            'Úklid a praní',                        'ne',    '518', 360, 'uklid'),
      ('Služby',            'Marketing a reklama',                  'ne',    '518', 370, 'marketing'),
      ('Lidé',              'Mzdy a odvody',                        'ne',    '521', 410, 'mzdy'),
      ('Lidé',              'Personál přes agenturu a externisté',  'ne',    '518', 420, 'agentura'),
      ('Ostatní',           'Ostatní',                              'ne',    '548', 510, 'ostatni')
    ) as v (skupina, nazev, cogs, ucet, poradi, kod)
  on conflict do nothing
$$;

revoke all on function app.nakladove_kategorie_zaklad(uuid) from public, anon, authenticated, service_role;

-- Pro firmy, které už existují.
do $$
declare v_id uuid;
begin
  for v_id in select id from public.tenants where deleted_at is null loop
    perform app.nakladove_kategorie_zaklad(v_id);
  end loop;
end $$;

-- A pro každou další (vzor 20260901120000_osobni_udaje.sql).
create function app.nakladove_kategorie_nova_firma()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform app.nakladove_kategorie_zaklad(new.id);
  return null;
end
$$;

revoke all on function app.nakladove_kategorie_nova_firma() from public, anon, authenticated, service_role;

create trigger trg_nakladove_kategorie_nova_firma
  after insert on public.tenants
  for each row execute function app.nakladove_kategorie_nova_firma();


-- ---------------------------------------------------------------------
-- 3. Výchozí kategorie dodavatele
-- ---------------------------------------------------------------------
-- Klíč = app.dodavatel_klic. Zapisuje JEN app.nastavit_kategorii_dodavatele
-- (potvrzení majitelem); přihlášený má jen čtení.

create table public.dodavatel_kategorie (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  klic          text not null check (char_length(klic) <= 300
                                     and klic ~ '^(ico:[0-9]{8}|nazev:[a-z0-9]+( [a-z0-9]+)*)$'),
  kategorie     uuid not null,
  potvrdil      uuid references public.profiles(user_id) on delete set null,
  potvrzeno_kdy timestamptz not null default now(),
  constraint dodavatel_kategorie_klic unique (tenant_id, klic),
  constraint dodavatel_kategorie_kategorie_fk foreign key (tenant_id, kategorie)
    references public.nakladove_kategorie (tenant_id, id)
);

create index dodavatel_kategorie_kategorie on public.dodavatel_kategorie (tenant_id, kategorie);

alter table public.dodavatel_kategorie enable row level security;

create policy dodavatel_kategorie_select on public.dodavatel_kategorie for select to authenticated
  using (tenant_id in (select app.firmy_s_pristupem('faktury.read')));

revoke all on public.dodavatel_kategorie from anon, authenticated;
grant select on public.dodavatel_kategorie to authenticated;
revoke all on public.dodavatel_kategorie from service_role;
grant select on public.dodavatel_kategorie to service_role;

create trigger trg_audit_dodavatel_kategorie
  after insert or update or delete on public.dodavatel_kategorie
  for each row execute function app.audit_zmenu('dodavatel_kategorie');


-- ---------------------------------------------------------------------
-- 4. Kategorie na faktuře
-- ---------------------------------------------------------------------
-- Nové sloupce jsou nullable a bez CHECK — existující řádky, příjem
-- z e-mailu i převod zůstávají beze změny. Složený cizí klíč (firma, id)
-- nepustí kategorii cizí firmy (vzor platby_faktury_faktura_fk) a zároveň
-- nedovolí smazat kategorii, kterou faktura používá — i jako návrh.

alter table public.faktury add column kategorie uuid;
alter table public.faktury add column kategorie_navrh uuid;

comment on column public.faktury.kategorie is
  'Kategorie nákladu (nakladove_kategorie). Nastavuje jen RPC nastavit_kategorii_faktury '
  'a zaradit_faktury_dodavatele; přihlášený přímým zápisem ne.';
comment on column public.faktury.kategorie_navrh is
  'Návrh kategorie podle potvrzené výchozí kategorie dodavatele (spoušť při vložení). '
  'Do kategorie se sám nepromítne.';

alter table public.faktury add constraint faktury_kategorie_fk
  foreign key (tenant_id, kategorie) references public.nakladove_kategorie (tenant_id, id);
alter table public.faktury add constraint faktury_kategorie_navrh_fk
  foreign key (tenant_id, kategorie_navrh) references public.nakladove_kategorie (tenant_id, id);

create index faktury_kategorie on public.faktury (tenant_id, kategorie) where kategorie is not null;
create index faktury_kategorie_navrh on public.faktury (tenant_id, kategorie_navrh) where kategorie_navrh is not null;

-- Přihlášený má na faktury tabulkový INSERT (formulář „Nová faktura") —
-- grant se nezužuje (zkouška 11, formulář i jeho testy beze změny).
-- Místo toho spoušť: vkládá-li fakturu přihlášený, kategorie i návrh
-- z jeho řádku zmizí (návrh pak spočítá spoušť níž). UPDATE těch sloupců
-- přihlášený nemá vůbec (sloupcový grant se nerozšiřuje).
-- Security invoker: rozhoduje role volajícího (current_user).
create function app.faktury_kategorie_hlida()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.kategorie := null;
    new.kategorie_navrh := null;
  end if;
  return new;
end
$$;

revoke all on function app.faktury_kategorie_hlida() from public, anon, authenticated, service_role;

create trigger trg_faktury_kategorie_hlida
  before insert on public.faktury
  for each row execute function app.faktury_kategorie_hlida();

-- Návrh kategorie při vložení — pro VŠECHNY role (příjem z e-mailu jako
-- služba, ruční zápis, převod). Bere jen potvrzenou výchozí kategorii
-- dodavatele (dodavatel_kategorie) a jen aktivní. Faktura bez IČO
-- i s neznámým dodavatelem projde bez návrhu.
--
-- JAKÁKOLI chyba = bez návrhu a varování v logu; vložení faktury nikdy
-- neshodí (příjem se nemění). Řádek kategorie se zamkne (key share):
-- souběžné smazání kategorie by jinak mohlo shodit vložení na cizím klíči.
--
-- Security definer: výchozí kategorie dodavatele i faktury firmy (sporné
-- IČO) musí vidět i za přihlášeného — firmu filtruje sama (new.tenant_id).
--
-- ROZHODNOUT (otázka 181): nová faktura potvrzeného dodavatele dostane
-- jen NÁVRH, kategorii ne — do přehledu nákladů jde jako „Nezařazeno
-- (s návrhem)", dokud ji někdo nezařadí (u faktury nebo hromadně
-- tlačítkem u dodavatele). Až se má výchozí kategorie dodavatele
-- promítat rovnou, změní se jen tahle spoušť.
-- ROZHODNOUT (otázka 182): rozpad jedné faktury do více kategorií po
-- položkách se nedělá — faktura má jednu kategorii.
create function app.faktury_kategorie_navrh()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_kategorie uuid;
begin
  if new.kategorie_navrh is not null then
    return new;
  end if;
  begin
    select k.id into v_kategorie
      from public.dodavatel_kategorie d
      join public.nakladove_kategorie k on k.tenant_id = d.tenant_id and k.id = d.kategorie
     where d.tenant_id = new.tenant_id
       and d.klic = app.dodavatel_klic(new.tenant_id, new.dodavatel_ico, new.dodavatel)
       and k.aktivni
       for key share of k;
    new.kategorie_navrh := v_kategorie;
  exception when others then
    raise warning 'Návrh kategorie faktury se nepovedl (% %), faktura se uloží bez návrhu.', sqlstate, sqlerrm;
    new.kategorie_navrh := null;
  end;
  return new;
end
$$;

revoke all on function app.faktury_kategorie_navrh() from public, anon, authenticated, service_role;

create trigger trg_faktury_kategorie_navrh
  before insert on public.faktury
  for each row execute function app.faktury_kategorie_navrh();


-- ---------------------------------------------------------------------
-- 5. RPC — kategorie faktury, výchozí kategorie dodavatele, zařazení
-- ---------------------------------------------------------------------
-- Všechny security definer: filtrují firmu samy (p_tenant v každém
-- dotazu), právo ověřují samy. Stav převodu Faktur hlídá spoušť
-- trg_faktury_brana (zápis do faktur mimo stav 'dokonceno' odmítne).

-- Do kterého oddílu přehledu nákladů faktura patří — JEDNA definice pro
-- přehled nákladů (app.naklady_faktury) i hromadné zařazení
-- (app.faktura_k_hromadnemu_zarazeni), ať se číslo na tlačítku „Zařadit"
-- a „Nezařazeno" v přehledu nerozejdou:
--   NULL          do nákladů vůbec nepatří: archiv, duplicita (příznak
--                 i předpona stavu), 'Ke schválení', 'Odmítnuto';
--   'upominka'    stav 'Upomínka…' — ukázat zvlášť (otázka 105);
--   'ke_kontrole' příznak ke_kontrole nebo stav 'Nutná ruční kontrola…';
--   'bez_duzp'    bez DUZP;
--   'naklad'      ostatní.
create function app.naklady_oddil(p_archivovano boolean, p_duplicita boolean, p_stav text,
                                  p_ke_kontrole boolean, p_duzp date)
returns text
language sql immutable set search_path = ''
as $$
  select case
           when coalesce(p_archivovano, false)
             or coalesce(p_duplicita, false)
             or coalesce(p_stav, '') ilike 'Duplicitní%'
             or coalesce(p_stav, '') ilike 'Duplicitni%'
             or coalesce(p_stav, '') in ('Ke schválení', 'Odmítnuto') then null
           when coalesce(p_stav, '') ilike 'Upomínka%' then 'upominka'
           when coalesce(p_ke_kontrole, false) or coalesce(p_stav, '') ilike 'Nutná ruční kontrola%' then 'ke_kontrole'
           when p_duzp is null then 'bez_duzp'
           else 'naklad'
         end
$$;

-- Smí se faktura zařadit hromadně (suchý běh a tlačítko u dodavatele)?
-- Jen bez kategorie a jen ta, která se v nákladech počítá nebo čeká jen
-- na DUZP. Doklad ke kontrole ne (dodavatel může být přečtený špatně
-- a přečte se znovu), upomínka, duplicita, archiv, 'Ke schválení'
-- ani 'Odmítnuto' ne.
create function app.faktura_k_hromadnemu_zarazeni(p_archivovano boolean, p_duplicita boolean, p_stav text,
                                                  p_ke_kontrole boolean, p_duzp date, p_kategorie uuid)
returns boolean
language sql immutable set search_path = ''
as $$
  select p_kategorie is null
     and coalesce(app.naklady_oddil(p_archivovano, p_duplicita, p_stav, p_ke_kontrole, p_duzp) in ('naklad', 'bez_duzp'), false)
$$;

-- Otisk sady faktur ze suchého běhu. Tlačítko „Zařadit" pošle otisk sady,
-- kterou člověk viděl, a zařazení zapíše jen při shodě — stejný počet
-- nestačí (jedna faktura mohla mezitím ubýt a jiná přibýt).
create function app.otisk_faktur(p_ids uuid[])
returns text
language sql immutable set search_path = ''
as $$
  select md5(coalesce((select string_agg(i::text, ',' order by i) from unnest(p_ids) as i), ''))
$$;

-- Ruční zařazení jedné faktury (nebo zrušení zařazení: p_kategorie NULL).
-- Smí správce Faktur za celou firmu (jako ostatní úpravy faktury).
-- Audit zapíše spoušť trg_audit_faktury_zmena (kategorie před a po).
create function app.nastavit_kategorii_faktury(p_tenant uuid, p_faktura uuid, p_kategorie uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_puvodni uuid;
begin
  if p_tenant is null or not coalesce(app.has_access(p_tenant, 'faktury.manage', null), false) then
    raise exception 'Nemáte oprávnění „Zadávat, schvalovat a mazat faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_faktura::text, 0));
  select f.kategorie into v_puvodni
    from public.faktury f
   where f.id = p_faktura and f.tenant_id = p_tenant
     for update;
  if not found then
    raise exception 'Faktura nepatří této firmě.' using errcode = 'check_violation';
  end if;
  -- Beze změny = nic. Před kontrolou aktivity: faktura, která drží mezitím
  -- vypnutou kategorii, se dá uložit beze změny (formulář ji nabízí jako
  -- „vypnutá") a nespadne ani nepřijde o kategorii.
  if v_puvodni is not distinct from p_kategorie then
    return;
  end if;
  if p_kategorie is not null and not exists (
       select 1 from public.nakladove_kategorie k
        where k.id = p_kategorie and k.tenant_id = p_tenant and k.aktivni) then
    raise exception 'Kategorie nepatří této firmě nebo je vypnutá.' using errcode = 'check_violation';
  end if;
  update public.faktury f set kategorie = p_kategorie
   where f.id = p_faktura and f.tenant_id = p_tenant;
end
$$;

-- Je klíč dodavatele použitelný pro výchozí kategorii? NULL = ano,
-- jinak hláška proč ne (vlastní IČO, sporné IČO, nesmyslný klíč).
-- p_jen_tvar = jen tvar klíče podle CHECK tabulky dodavatel_kategorie
-- (pro ZRUŠENÍ výchozí kategorie). Smazání nic nepřiřazuje, takže musí
-- jít zrušit i potvrzení, jehož IČO se mezitím stalo sporným nebo
-- vlastním, a potvrzení uložené podle dřívější normalizace názvu (krok 6
-- a otázka 184 ji mohou změnit — starý klíč pak dnešní normalizace nedá).
create function app.dodavatel_klic_chyba(p_tenant uuid, p_klic text, p_jen_tvar boolean default false)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ico text;
begin
  if p_jen_tvar then
    if char_length(p_klic) <= 300
       and p_klic ~ '^(ico:[0-9]{8}|nazev:[a-z0-9]+( [a-z0-9]+)*)$' then
      return null;
    end if;
    return 'Neplatný klíč dodavatele.';
  end if;
  if p_klic like 'ico:%' then
    v_ico := app.dodavatel_normalizovat_ico(substr(p_klic, 5));
    if v_ico is null or 'ico:' || v_ico <> p_klic then
      return 'Neplatné IČO dodavatele.';
    end if;
    if v_ico = app.dodavatel_ico_firmy(p_tenant) then
      return 'To je IČO vaší firmy — dodavatele podle něj poznat nejde. Kategorii nastavte u jednotlivých faktur.';
    end if;
    if app.dodavatel_ico_sporne(p_tenant, v_ico, null) then
      return 'Pod tímto IČO je víc různých dodavatelů — výchozí kategorii podle něj nastavit nejde.';
    end if;
    return null;
  end if;
  if p_klic like 'nazev:%'
     and app.dodavatel_normalizovat_nazev(substr(p_klic, 7)) is not distinct from substr(p_klic, 7) then
    return null;
  end if;
  return 'Neplatný klíč dodavatele.';
end
$$;

-- Kdo potvrzuje výchozí kategorii dodavatele a hromadné zařazení.
-- ROZHODNOUT (otázka 180): dnes jen majitel (zadání: „majitel potvrdí
-- hromadně po dodavatelích"), a to s právem na správu Faktur za celou
-- firmu (modul zapnutý). Až to má smět i správce Faktur, změní se jen
-- tahle funkce.
create function app.smi_potvrdit_kategorii_dodavatele(p_tenant uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_tenant is not null
     and coalesce(app.is_owner(p_tenant), false)
     and coalesce(app.has_access(p_tenant, 'faktury.manage', null), false)
$$;

-- Potvrzení (nebo zrušení: p_kategorie NULL) výchozí kategorie dodavatele.
-- Mění JEN budoucí návrhy; existující faktury nezařadí (na to je
-- zaradit_faktury_dodavatele se suchým během).
--
-- Zrušení ověří jen tvar klíče: vlastní ani sporné IČO ani dnešní
-- normalizace názvu zrušení nebrání (potvrzení pod IČO, které se mezitím
-- stalo sporným, by jinak nešlo smazat a po zmizení druhého názvu by se
-- tiše zase navrhovalo).
create function app.nastavit_kategorii_dodavatele(p_tenant uuid, p_klic text, p_kategorie uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_chyba text;
  v_autor uuid := (select pr.user_id from public.profiles pr where pr.user_id = (select auth.uid()));
begin
  if not app.smi_potvrdit_kategorii_dodavatele(p_tenant) then
    raise exception 'Výchozí kategorii dodavatele potvrzuje majitel.' using errcode = 'insufficient_privilege';
  end if;
  v_chyba := app.dodavatel_klic_chyba(p_tenant, p_klic, p_kategorie is null);
  if v_chyba is not null then
    raise exception '%', v_chyba using errcode = 'check_violation';
  end if;
  if p_kategorie is null then
    delete from public.dodavatel_kategorie d where d.tenant_id = p_tenant and d.klic = p_klic;
    return;
  end if;
  -- Beze změny = nic (i když je kategorie mezitím vypnutá — formulář ji
  -- nabízí jako „vypnutá" a uložení beze změny nesmí spadnout).
  if exists (select 1 from public.dodavatel_kategorie d
              where d.tenant_id = p_tenant and d.klic = p_klic and d.kategorie = p_kategorie) then
    return;
  end if;
  if not exists (select 1 from public.nakladove_kategorie k
                  where k.id = p_kategorie and k.tenant_id = p_tenant and k.aktivni) then
    raise exception 'Kategorie nepatří této firmě nebo je vypnutá.' using errcode = 'check_violation';
  end if;
  insert into public.dodavatel_kategorie (tenant_id, klic, kategorie, potvrdil)
  values (p_tenant, p_klic, p_kategorie, v_autor)
  on conflict (tenant_id, klic) do update
     set kategorie = excluded.kategorie,
         potvrdil = excluded.potvrdil,
         potvrzeno_kdy = now()
   where public.dodavatel_kategorie.kategorie is distinct from excluded.kategorie;
end
$$;

-- Faktury dodavatele (klíč) k hromadnému zařazení — jedna definice pro
-- zařazení; suchý běh v přehledu dodavatelů počítá tutéž podmínku
-- (app.faktura_k_hromadnemu_zarazeni) a tentýž otisk. Klíč se počítá
-- jednou za dvojici (IČO, název), ne za fakturu.
create function app.faktury_dodavatele_bez_kategorie(p_tenant uuid, p_klic text)
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  with paru as materialized (
    select p.dodavatel_ico, p.dodavatel
      from (select distinct g.dodavatel_ico, g.dodavatel
              from public.faktury g
             where g.tenant_id = p_tenant and g.kategorie is null) p
     where app.dodavatel_klic(p_tenant, p.dodavatel_ico, p.dodavatel) = p_klic
  )
  select f.id
    from public.faktury f
    join paru pa on pa.dodavatel = f.dodavatel
                and pa.dodavatel_ico is not distinct from f.dodavatel_ico
   where f.tenant_id = p_tenant
     and app.faktura_k_hromadnemu_zarazeni(f.archivovano, f.duplicita, f.stav, f.ke_kontrole, f.duzp, f.kategorie)
$$;

-- Zařazení existujících faktur dodavatele do jeho potvrzené výchozí
-- kategorie. Kategorii bere z dodavatel_kategorie (ne od volajícího).
-- p_pocet a p_otisk = počet a otisk sady ze suchého běhu, kterou člověk
-- viděl — když se sada mezitím změnila (i při stejném počtu), nic se
-- nezapíše. Faktury, které už kategorii mají, se nemění.
create function app.zaradit_faktury_dodavatele(p_tenant uuid, p_klic text, p_pocet integer, p_otisk text)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_kategorie uuid;
  v_ids       uuid[];
  v_hash      bigint;
  v_zmeneno   integer;
begin
  if not app.smi_potvrdit_kategorii_dodavatele(p_tenant) then
    raise exception 'Faktury dodavatele do kategorie zařazuje majitel.' using errcode = 'insufficient_privilege';
  end if;
  select d.kategorie into v_kategorie
    from public.dodavatel_kategorie d
    join public.nakladove_kategorie k on k.tenant_id = d.tenant_id and k.id = d.kategorie
   where d.tenant_id = p_tenant and d.klic = p_klic and k.aktivni;
  if v_kategorie is null then
    raise exception 'Dodavatel nemá potvrzenou výchozí kategorii (nebo je vypnutá).' using errcode = 'check_violation';
  end if;

  select coalesce(array_agg(x.id order by x.id), '{}') into v_ids
    from app.faktury_dodavatele_bez_kategorie(p_tenant, p_klic) as x(id);
  if cardinality(v_ids) is distinct from p_pocet
     or app.otisk_faktur(v_ids) is distinct from p_otisk then
    raise exception 'Faktury k zařazení se mezitím změnily (teď %). Načtěte stránku znovu.', cardinality(v_ids)
      using errcode = 'check_violation';
  end if;

  -- Zámky faktur v pořadí podle hashe (jako párování), pak řádky faktur.
  for v_hash in
    select distinct hashtextextended(i::text, 0) from unnest(v_ids) as i order by 1
  loop
    perform pg_advisory_xact_lock(v_hash);
  end loop;

  update public.faktury f set kategorie = v_kategorie
   where f.tenant_id = p_tenant and f.id = any (v_ids) and f.kategorie is null;
  get diagnostics v_zmeneno = row_count;

  perform app.audit(p_tenant, 'faktury.kategorie_hromadne', 'dodavatel_kategorie', p_klic, null, null,
                    jsonb_build_object('klic', p_klic, 'kategorie', v_kategorie, 'faktur', v_zmeneno));
  return v_zmeneno;
end
$$;


-- ---------------------------------------------------------------------
-- 6. Přehledy (jen čtení)
-- ---------------------------------------------------------------------

-- Dodavatelé firmy pro hromadné potvrzení: klíč, nejčastější název,
-- IČO a jeho upozornění, počty, potvrzená výchozí kategorie a nejčastější
-- kategorie z historie. Řádek s klíčem NULL = doklady bez názvu i IČO
-- (nejde potvrdit).
--   pocet          všechny faktury dodavatele;
--   bez_kategorie  všechny jeho faktury bez kategorie — i doklady ke
--                  kontrole, upomínky, duplicity, archiv, 'Ke schválení'
--                  a 'Odmítnuto' (pocet - bez_kategorie = zařazené, z nich
--                  počítá historie i návrh v lib/finance-kategorie-navrh.ts);
--   bez_kategorie_v_nakladech  z nich jen ty, které patří do přehledu
--                  nákladů (app.naklady_oddil není NULL: náklad, bez DUZP,
--                  ke kontrole, upomínka) — bez duplicit, archivu, 'Ke
--                  schválení' a 'Odmítnuto'. Podle něj obrazovka pozná
--                  dodavatele, u kterého je co potvrdit (výchozí pohled);
--                  duplicita bez kategorie by ho v něm jinak držela natrvalo;
--   k_zarazeni, s_navrhem a otisk = suchý běh zařazení: jen faktury, které
--                  by tlačítko „Zařadit" opravdu zařadilo
--                  (app.faktura_k_hromadnemu_zarazeni).
--
-- Osiřelé potvrzení (osirela): výchozí kategorie, jejíž klíč dnes žádná
-- faktura nemá. Co s ní bude dál, záleží na klíči (obrazovka to rozliší):
--   * IČO, které se mezitím stalo sporným nebo vlastním — dnes nic
--     nenavrhne; kdyby se to změnilo, začne se zase navrhovat;
--   * IČO bez faktur — nová faktura s tímto IČO návrh dostane;
--   * název — platí dál: každý další doklad téhož názvu, u kterého se
--     dodavatel podle IČO poznat nedá (bez IČO, neplatné, vlastní nebo
--     sporné IČO), návrh dostane. Faktury téhož názvu s platným IČO se
--     poznají podle IČO a výchozí kategorii mají zvlášť.
-- To vše jen u ZAPNUTÉ kategorie: na vypnutou spoušť návrhu nic nenavrhne
-- (bere jen aktivní), ať je klíč jakýkoli — obrazovka to napíše přednostně.
-- Proto je vidět a jde zrušit.
create function app.kategorie_dodavatelu(p_tenant uuid)
returns table (klic text, nazev text, ico text, ico_vlastni boolean, ico_sporne boolean,
               pocet integer, bez_kategorie integer, bez_kategorie_v_nakladech integer,
               k_zarazeni integer, s_navrhem integer,
               kategorie_vychozi uuid, kategorie_historie uuid, historie_pocet integer,
               posledni timestamptz, otisk text, osirela boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_vlastni text;
begin
  if p_tenant is null or not coalesce(app.has_access(p_tenant, 'faktury.read', null), false) then
    raise exception 'Nemáte oprávnění „Vidět přijaté faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  v_vlastni := app.dodavatel_ico_firmy(p_tenant);

  return query
  with paru as materialized (
    select p.ico_raw, p.nazev_raw,
           app.dodavatel_klic(p_tenant, p.ico_raw, p.nazev_raw) as k,
           app.dodavatel_normalizovat_ico(p.ico_raw) as ico_n
      from (select distinct f.dodavatel_ico as ico_raw, f.dodavatel as nazev_raw
              from public.faktury f
             where f.tenant_id = p_tenant) p
  ),
  radky as (
    select pa.k, pa.ico_n, f.id as id_f, f.dodavatel as nazev_f, f.kategorie as kat, f.kategorie_navrh as navrh,
           f.prijato_kdy as prijato,
           app.faktura_k_hromadnemu_zarazeni(f.archivovano, f.duplicita, f.stav, f.ke_kontrole, f.duzp, f.kategorie)
             as k_zarazeni,
           app.naklady_oddil(f.archivovano, f.duplicita, f.stav, f.ke_kontrole, f.duzp) as oddil
      from public.faktury f
      join paru pa on pa.nazev_raw = f.dodavatel
                  and pa.ico_raw is not distinct from f.dodavatel_ico
     where f.tenant_id = p_tenant
  ),
  souhrn as (
    select r.k,
           mode() within group (order by r.nazev_f) as nazev_s,
           max(r.ico_n) as ico_s,
           coalesce(bool_or(r.ico_n = v_vlastni), false) as vlastni_s,
           count(*)::integer as pocet_s,
           (count(*) filter (where r.kat is null))::integer as bez_s,
           (count(*) filter (where r.kat is null and r.oddil is not null))::integer as bez_nakl_s,
           (count(*) filter (where r.k_zarazeni))::integer as k_zarazeni_s,
           (count(*) filter (where r.k_zarazeni and r.navrh is not null))::integer as navrh_s,
           max(r.prijato) as posledni_s,
           app.otisk_faktur(array_agg(r.id_f) filter (where r.k_zarazeni)) as otisk_s
      from radky r
     group by r.k
  ),
  historie as (
    select distinct on (r.k) r.k, r.kat, count(*)::integer as n
      from radky r
     where r.kat is not null
     group by r.k, r.kat
     order by r.k, count(*) desc, r.kat
  ),
  osirele as (
    select d.klic as k, d.kategorie as kat,
           case when d.klic like 'ico:%' then substr(d.klic, 5) end as ico_o
      from public.dodavatel_kategorie d
     where d.tenant_id = p_tenant
       and not exists (select 1 from souhrn s where s.k = d.klic)
  )
  select s.k,
         s.nazev_s,
         s.ico_s,
         s.vlastni_s,
         -- Název místo IČO, ač platné IČO je a není naše = IČO je sporné.
         (s.k like 'nazev:%' and s.ico_s is not null and s.ico_s is distinct from v_vlastni),
         s.pocet_s,
         s.bez_s,
         s.bez_nakl_s,
         s.k_zarazeni_s,
         s.navrh_s,
         d.kategorie,
         h.kat,
         coalesce(h.n, 0),
         s.posledni_s,
         s.otisk_s,
         false
    from souhrn s
    left join public.dodavatel_kategorie d on d.tenant_id = p_tenant and d.klic = s.k
    left join historie h on h.k is not distinct from s.k
  union all
  select o.k,
         -- Název pro obrazovku: nejčastější název faktur pod tím IČO, u
         -- klíče podle názvu normalizovaný název.
         coalesce((select mode() within group (order by r.nazev_f) from radky r where r.ico_n = o.ico_o),
                  case when o.k like 'nazev:%' then substr(o.k, 7) end),
         o.ico_o,
         coalesce(o.ico_o = v_vlastni, false),
         coalesce(o.ico_o is not null and app.dodavatel_ico_sporne(p_tenant, o.ico_o, null), false),
         0,
         0,
         0,
         0,
         0,
         o.kat,
         null::uuid,
         0,
         null::timestamptz,
         app.otisk_faktur('{}'::uuid[]),
         true
    from osirele o
   order by 16, 6 desc, 2;
end
$$;

-- Náklady podle kategorie za období (DUZP od–do včetně). Jen čtení.
--
-- Oddíl faktury určuje app.naklady_oddil (jedna definice i pro hromadné
-- zařazení). Vynechá: archiv, duplicity (příznak i předpona stavu),
-- 'Ke schválení', 'Odmítnuto'. Každá další faktura padne do PRÁVĚ
-- JEDNOHO oddílu:
--   'upominka'    stav 'Upomínka…' — ukázat zvlášť (otázka 105);
--   'ke_kontrole' příznak ke_kontrole nebo stav 'Nutná ruční kontrola…'
--                 — jen do ukazatele úplnosti;
--   'bez_duzp'    bez DUZP — jen do ukazatele úplnosti;
--   'naklad'      ostatní: po kategorii (NULL = Nezařazeno) a měně.
-- Měna: prázdná = CZK (app.mena_nebo_czk); měny se NEsčítají dohromady —
-- každá je vlastní řádek, převod kurzem nedělá nikdo.
--
-- Období faktur bez DUZP (oddíly mimo 'naklad'): datum vystavení, jinak
-- den přijetí v časovém pásmu firmy.
-- ROZHODNOUT (otázka 183): faktura bez DUZP se do součtu kategorií
-- nepočítá vůbec (jen „bez DUZP" v ukazateli úplnosti) — nehádáme, do
-- kterého období náklad patří.
-- ROZHODNOUT (otázka 185): dobropisy (záporná částka) se od kategorie
-- odečítají tak, jak jsou zapsané.
--
-- JEDNA definice po fakturách (app.naklady_faktury) — součet
-- (naklady_podle_kategorie) i rozpad na faktury (faktury_nakladu) z ní
-- jen čtou, takže číslo v přehledu a seznam pod ním se nerozejdou.
-- Vnitřní: bez kontroly práva, volají ji jen dvě funkce níž.
create function app.naklady_faktury(p_tenant uuid, p_od date, p_do date)
returns table (faktura uuid, oddil text, kategorie uuid, kategorie_navrh uuid, mena text, castka_haleru integer)
language sql stable security definer set search_path = ''
as $$
  with pasmo as (
    select coalesce(nullif(btrim(t.timezone), ''), 'Europe/Prague') as tz
      from public.tenants t where t.id = p_tenant
  ),
  zaklad as (
    select f.id as id_f,
           app.naklady_oddil(f.archivovano, f.duplicita, f.stav, f.ke_kontrole, f.duzp) as oddil_f,
           f.kategorie as kat,
           f.kategorie_navrh as navrh,
           app.mena_nebo_czk(f.mena) as mena_f,
           f.castka_haleru as castka_f,
           coalesce(f.duzp, f.datum_vystaveni, (f.prijato_kdy at time zone pa.tz)::date) as datum_f
      from public.faktury f
     cross join pasmo pa
     where f.tenant_id = p_tenant
  )
  select z.id_f, z.oddil_f, case when z.oddil_f = 'naklad' then z.kat end, z.navrh, z.mena_f, z.castka_f
    from zaklad z
   where z.oddil_f is not null
     and z.datum_f between p_od and p_do
$$;

-- Kontrola práva a období pro oba přehledy nákladů.
create function app.naklady_pristup(p_tenant uuid, p_od date, p_do date)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_tenant is null or not coalesce(app.has_access(p_tenant, 'faktury.read', null), false) then
    raise exception 'Nemáte oprávnění „Vidět přijaté faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  if p_od is null or p_do is null or p_do < p_od or p_do - p_od > 366 then
    raise exception 'Neplatné období přehledu (nejvýš jeden rok).' using errcode = 'check_violation';
  end if;
end
$$;

create function app.naklady_podle_kategorie(p_tenant uuid, p_od date, p_do date)
returns table (oddil text, kategorie uuid, mena text, pocet integer, castka_haleru bigint,
               nulovych integer, s_navrhem integer)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app.naklady_pristup(p_tenant, p_od, p_do);
  return query
  select n.oddil, n.kategorie, n.mena,
         count(*)::integer,
         sum(n.castka_haleru)::bigint,
         (count(*) filter (where n.castka_haleru = 0))::integer,
         (count(*) filter (where n.kategorie is null and n.oddil = 'naklad' and n.kategorie_navrh is not null))::integer
    from app.naklady_faktury(p_tenant, p_od, p_do) n
   group by 1, 2, 3;
end
$$;

-- Rozpad jedné kategorie nákladů (NULL = Nezařazeno) na faktury — pro
-- ruční zařazení pod přehledem. Všechny měny (sloupec mena), nejvýš 500.
create function app.faktury_nakladu(p_tenant uuid, p_od date, p_do date, p_kategorie uuid)
returns table (faktura uuid, dodavatel text, dodavatel_ico text, cislo_faktury text, duzp date,
               mena text, castka_haleru integer, kategorie uuid, kategorie_navrh uuid)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app.naklady_pristup(p_tenant, p_od, p_do);
  return query
  select f.id, f.dodavatel, f.dodavatel_ico, f.cislo_faktury, f.duzp, n.mena, n.castka_haleru,
         n.kategorie, n.kategorie_navrh
    from app.naklady_faktury(p_tenant, p_od, p_do) n
    join public.faktury f on f.id = n.faktura and f.tenant_id = p_tenant
   where n.oddil = 'naklad'
     and n.kategorie is not distinct from p_kategorie
   order by f.duzp desc, f.dodavatel, f.id
   limit 500;
end
$$;


-- ---------------------------------------------------------------------
-- 7. Granty funkcí a veřejné obálky (security invoker)
-- ---------------------------------------------------------------------

revoke all on function app.nastavit_kategorii_faktury(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.dodavatel_klic_chyba(uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function app.smi_potvrdit_kategorii_dodavatele(uuid) from public, anon, authenticated, service_role;
revoke all on function app.nastavit_kategorii_dodavatele(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function app.faktury_dodavatele_bez_kategorie(uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.zaradit_faktury_dodavatele(uuid, text, integer, text) from public, anon, authenticated, service_role;
revoke all on function app.kategorie_dodavatelu(uuid) from public, anon, authenticated, service_role;
revoke all on function app.naklady_podle_kategorie(uuid, date, date) from public, anon, authenticated, service_role;
revoke all on function app.naklady_faktury(uuid, date, date) from public, anon, authenticated, service_role;
revoke all on function app.naklady_pristup(uuid, date, date) from public, anon, authenticated, service_role;
revoke all on function app.faktury_nakladu(uuid, date, date, uuid) from public, anon, authenticated, service_role;
revoke all on function app.naklady_oddil(boolean, boolean, text, boolean, date) from public, anon, authenticated, service_role;
revoke all on function app.faktura_k_hromadnemu_zarazeni(boolean, boolean, text, boolean, date, uuid) from public, anon, authenticated, service_role;
revoke all on function app.otisk_faktur(uuid[]) from public, anon, authenticated, service_role;
grant execute on function app.nastavit_kategorii_faktury(uuid, uuid, uuid) to authenticated;
grant execute on function app.smi_potvrdit_kategorii_dodavatele(uuid) to authenticated;
grant execute on function app.nastavit_kategorii_dodavatele(uuid, text, uuid) to authenticated;
grant execute on function app.zaradit_faktury_dodavatele(uuid, text, integer, text) to authenticated;
grant execute on function app.kategorie_dodavatelu(uuid) to authenticated;
grant execute on function app.naklady_podle_kategorie(uuid, date, date) to authenticated;
grant execute on function app.faktury_nakladu(uuid, date, date, uuid) to authenticated;

create function public.nastavit_kategorii_faktury(p_tenant uuid, p_faktura uuid, p_kategorie uuid)
returns void
language sql security invoker set search_path = ''
as $$
  select app.nastavit_kategorii_faktury(p_tenant, p_faktura, p_kategorie)
$$;

create function public.smi_potvrdit_kategorii_dodavatele(p_tenant uuid)
returns boolean
language sql security invoker set search_path = ''
as $$
  select app.smi_potvrdit_kategorii_dodavatele(p_tenant)
$$;

create function public.nastavit_kategorii_dodavatele(p_tenant uuid, p_klic text, p_kategorie uuid)
returns void
language sql security invoker set search_path = ''
as $$
  select app.nastavit_kategorii_dodavatele(p_tenant, p_klic, p_kategorie)
$$;

create function public.zaradit_faktury_dodavatele(p_tenant uuid, p_klic text, p_pocet integer, p_otisk text)
returns integer
language sql security invoker set search_path = ''
as $$
  select app.zaradit_faktury_dodavatele(p_tenant, p_klic, p_pocet, p_otisk)
$$;

create function public.kategorie_dodavatelu(p_tenant uuid)
returns table (klic text, nazev text, ico text, ico_vlastni boolean, ico_sporne boolean,
               pocet integer, bez_kategorie integer, bez_kategorie_v_nakladech integer,
               k_zarazeni integer, s_navrhem integer,
               kategorie_vychozi uuid, kategorie_historie uuid, historie_pocet integer,
               posledni timestamptz, otisk text, osirela boolean)
language sql stable security invoker set search_path = ''
as $$
  select * from app.kategorie_dodavatelu(p_tenant)
$$;

create function public.naklady_podle_kategorie(p_tenant uuid, p_od date, p_do date)
returns table (oddil text, kategorie uuid, mena text, pocet integer, castka_haleru bigint,
               nulovych integer, s_navrhem integer)
language sql stable security invoker set search_path = ''
as $$
  select * from app.naklady_podle_kategorie(p_tenant, p_od, p_do)
$$;

create function public.faktury_nakladu(p_tenant uuid, p_od date, p_do date, p_kategorie uuid)
returns table (faktura uuid, dodavatel text, dodavatel_ico text, cislo_faktury text, duzp date,
               mena text, castka_haleru integer, kategorie uuid, kategorie_navrh uuid)
language sql stable security invoker set search_path = ''
as $$
  select * from app.faktury_nakladu(p_tenant, p_od, p_do, p_kategorie)
$$;

revoke all on function public.nastavit_kategorii_faktury(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.smi_potvrdit_kategorii_dodavatele(uuid) from public, anon, authenticated, service_role;
revoke all on function public.nastavit_kategorii_dodavatele(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.zaradit_faktury_dodavatele(uuid, text, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.kategorie_dodavatelu(uuid) from public, anon, authenticated, service_role;
revoke all on function public.naklady_podle_kategorie(uuid, date, date) from public, anon, authenticated, service_role;
revoke all on function public.faktury_nakladu(uuid, date, date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.nastavit_kategorii_faktury(uuid, uuid, uuid) to authenticated;
grant execute on function public.smi_potvrdit_kategorii_dodavatele(uuid) to authenticated;
grant execute on function public.nastavit_kategorii_dodavatele(uuid, text, uuid) to authenticated;
grant execute on function public.zaradit_faktury_dodavatele(uuid, text, integer, text) to authenticated;
grant execute on function public.kategorie_dodavatelu(uuid) to authenticated;
grant execute on function public.naklady_podle_kategorie(uuid, date, date) to authenticated;
grant execute on function public.faktury_nakladu(uuid, date, date, uuid) to authenticated;
