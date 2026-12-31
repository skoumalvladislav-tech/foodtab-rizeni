-- =====================================================================
-- Finance Fáze 0, krok 7: duplicity faktur — rozhodnutí místo předpony
-- =====================================================================
--
-- Zadání: docs/finance-faze0-zadani.md, oddíl 3, Krok 7 (zkouška 8).
-- Scénář: supabase/tests/krok117_scenar.sql.
-- Audit: docs/hlaseni/audit-finance-faze0-nalezy.md, oddíl Krok 7.
--
-- PROČ: spoušť ze staré databáze (20261018100000, flag_duplicate_invoice)
-- označí za duplicitu každou fakturu se stejným TEXTEM dodavatele
-- a číslem — bez částky, data i souboru — a obalí stav předponou
-- „Duplicitní - zkontrolovat (…)". Předpona vyřadí fakturu z fronty Ke
-- schválení (stav už není „Ke schválení") a appka ji pak počítá do
-- „Otevřeno k úhradě" (jeNezaplacena zná jen tři stavy). Kopie stejného
-- souboru s jiným zápisem dodavatele naopak neoznačí nic. Rozhodnout,
-- že duplicitou není, šlo jen smazáním — a smazat šla i duplicita.
--
-- CO PŘIDÁVÁ (existující řádky se NEPŘEPISUJÍ — staré předpony zůstávají,
-- jejich převod na příznak je jen suchý běh v docs/hlaseni/):
--
--   1. Sloupce faktury (všechny nullable, bez výchozí hodnoty):
--        duplicita_rozhodnuti  'mozna' (označilo pravidlo), 'je' (člověk
--                              potvrdil), 'neni' (člověk potvrdil, že
--                              není — s důvodem);
--        duplicita_original    originál (složený cizí klíč tenant_id + id,
--                              ON DELETE SET NULL jen pro tenhle sloupec);
--        duplicita_shoda       'soubor' / 'udaje' — podle čeho pravidlo
--                              shodu našlo (obrazovka to ukáže);
--        duplicita_vysvetleni  důvod rozhodnutí (u 'neni' povinný);
--        duplicita_rozhodl, duplicita_rozhodnuto_kdy — kdo a kdy.
--      Rozhodnutí a staré sloupce se nerozejdou (CHECK
--      faktury_duplicita_souhlasi, NOT VALID — platí pro každý nový zápis):
--      'mozna'/'je' ⇒ duplicita = true, 'neni' ⇒ duplicita = false a stav
--      bez předpony. Proto stačí JEDEN filtr nad starými sloupci (appka:
--      lib/faktury-types.ts) a krok 2 (párování odmítá duplicita = true)
--      i krok 5 (app.naklady_oddil) zůstávají správně beze změny. Převod
--      ze staré databáze, která rozhodnutí nezná, rozhodnutí odporující
--      přeneseným sloupcům zapomene (hlídač, bod 5) — CHECK ho nezastaví.
--   2. Jedna definice duplicity — app.faktura_duplicita(rozhodnutí,
--      příznak, stav): 'neni' vyhrává; 'je'; 'mozna' = rozhodnutí
--      'mozna', příznak, nebo předpona „Duplicitní…"; jinak NULL.
--      Stav bez předpony: app.faktura_vnitrni_stav (příklady sdílí scénář
--      krok117 s testem scripts/finance-duplicity.test.mjs).
--   3. NOVÉ PRAVIDLO pro nové faktury (spoušť app.faktury_oznacit_duplicitu,
--      REDEFINOVANÁ — stejné jméno, stejná spoušť, i pro službu):
--        a) stejný soubor: otisk z priloha_cesta '<firma>/<sha256>.<přípona>'
--           (kopie převodu), nebo u příjmu z e-mailu podle odkaz_pdf
--           '…/api/faktury/priloha/<id evidence>' → faktury_prijem.priloha_hash
--           (faktura_id v evidenci se zapisuje až PO vložení faktury);
--           ruční nahrání '<firma>/rucne/<uuid>' otisk nemá;
--        b) stejný dodavatel + číslo faktury + částka (v měně, prázdná =
--           CZK) + datum vystavení. Dodavatel: oba v registru (krok 6) →
--           stejné dodavatel_id; obě s použitelným IČO (platné, ne IČO
--           firmy, ne sporné) → stejné IČO; jinak (aspoň jedna bez
--           použitelného IČO — ruční zápis bez IČO, IČO firmy omylem,
--           sporné IČO) → stejný normalizovaný název.
--           Faktura BEZ čísla (E.ON) nebo s nepřečtenou částkou (0) podle
--           b) duplicitou NIKDY není — jen stejným souborem. Stejné číslo
--           a jiná částka = možná dobropis, ne duplicita (obrazovka jen
--           upozorní).
--      Nalezená faktura dostane příznak, 'mozna' a odkaz na originál;
--      STAV SE NEMĚNÍ (žádná předpona). Chyba pravidla vložení neshodí.
--      Souběžná vložení téže faktury (dvě schránky, příjem a ruční zápis)
--      se řadí zámkem na otisk a na číslo — druhé originál uvidí.
--   4. Rozhodnutí: app.rozhodnout_duplicitu_faktury (security definer,
--      faktury.manage za celou firmu, audit) — 'je' / 'neni' s důvodem.
--      'neni' u řádku s předponou vrátí TEN JEDEN řádek do vnitřního
--      stavu (pravidla u funkce). 'je' nejde dát všem dokladům téže
--      faktury — jeden zůstane (app.faktura_co_zbyva) — a vždycky si
--      pamatuje, čeho je faktura kopií. NIC SE NEMAŽE.
--   5. Přihlášený (spoušť app.faktury_duplicita_hlida, práva volajícího):
--      při vložení se mu nové sloupce vynulují, předponu „Duplicitní…"
--      nezapíše ani neodstraní (je to rozhodnutí o duplicitě, a to jde jen
--      přes bod 4), (možnou) duplicitu, originál evidovaných duplicit ani
--      poslední doklad, který jako duplicita potvrzený není, nesmaže
--      (app.faktury_duplicita_mazani); spárovanou fakturu nesmaže už cizí
--      klíč párování. Převodní zápis (služba se značkou prevedeno_kdy)
--      rozhodnutí odporující přeneseným sloupcům zapomene.
--   6. Převod ze staré databáze: odkaz na originál vrácení převodu přežije
--      (stojí na něm ochrana originálu). Originál, který ve staré databázi
--      už není, převod smaže a cizí klíč vynuluje odkaz u kopie — brána
--      app.faktury_brana (REDEFINOVANÁ, jediná změna) tuhle jednu úpravu
--      během převodu pustí; jinak by převod uvízl. Z 'je' se přitom stane
--      zase 'mozna': doklad, jehož byla kopií, už v evidenci není.
--
-- CO SE SCHVÁLNĚ NEDĚLÁ:
--   * Existující předpony a příznaky se nepřepisují (ostrá data se
--     nemění). Všechny výpočty berou předponu i příznak stejně, dokud
--     o faktuře nerozhodne člověk. Převod předpon na příznak: suchý běh
--     docs/hlaseni/krok7-duplicity-suchy-beh.md (nic nezapisuje).
--   * Ručně označit dosud neoznačenou fakturu jako duplicitu RPC neumí
--     (audit: 28 neoznačených kopií stejného souboru) — ROZHODNOUT
--     (otázka 222).
--   * Párování se nemění: duplicita = true ho odmítne dál ('je' i 'mozna'),
--     'neni' smaže příznak i předponu, takže faktura jde spárovat.
--   * Převod ze staré databáze (prevedeno_kdy) se pravidlem neoznačuje
--     (jako dřív) a porovnání převodu (app.faktury_prevod_porovnat) se
--     nemění.
--
-- POŘADÍ SPOUŠTÍ (BEFORE INSERT, podle jména): trg_faktury_brana →
-- trg_faktury_dodavatel_hlida → trg_faktury_dodavatel_registr (dodavatel_id
-- už je známé) → trg_faktury_duplicita_hlida (vynuluje přihlášenému nové
-- sloupce) → trg_faktury_hlida_uhradu → trg_faktury_kategorie_* →
-- trg_faktury_oznacit_duplicitu (nastaví je). BEFORE DELETE:
-- trg_faktury_brana → trg_faktury_duplicita_mazani → trg_faktury_smazat_navrhy.
-- Pořadí čte scénář krok117 z pg_trigger.

-- ---------------------------------------------------------------------
-- 1. Sloupce
-- ---------------------------------------------------------------------

alter table public.faktury
  add column duplicita_rozhodnuti     text,
  add column duplicita_original       uuid,
  add column duplicita_shoda          text,
  add column duplicita_vysvetleni     text,
  add column duplicita_rozhodl        uuid,
  add column duplicita_rozhodnuto_kdy timestamptz;

alter table public.faktury
  add constraint faktury_duplicita_rozhodnuti_hodnota
    check (duplicita_rozhodnuti is null or duplicita_rozhodnuti in ('mozna', 'je', 'neni')),
  add constraint faktury_duplicita_shoda_hodnota
    check (duplicita_shoda is null or duplicita_shoda in ('soubor', 'udaje')),
  add constraint faktury_duplicita_vysvetleni_delka
    check (duplicita_vysvetleni is null or char_length(duplicita_vysvetleni) <= 500),
  -- Rozhodnutí a staré sloupce se nerozejdou — jeden filtr nad starými
  -- sloupci pak platí i po rozhodnutí (appka, krok 2, krok 5). Sahá i na
  -- EXISTUJÍCÍ sloupce duplicita a stav, proto NOT VALID (zkouška 11):
  -- dnešní řádky se neověřují, každý nový zápis ano. Převod ze staré
  -- databáze ho nespustí — hlídač mu odporující rozhodnutí vynuluje dřív.
  -- ROZHODNOUT (otázka 234): VALIDATE CONSTRAINT po nasazení. Nad dnešními
  -- daty selhat nemůže (nové sloupce jsou u všech řádků NULL), jen se tím
  -- ověří všechny řádky naráz.
  add constraint faktury_duplicita_souhlasi
    check (duplicita_rozhodnuti is null
           or (duplicita_rozhodnuti in ('mozna', 'je') and duplicita)
           or (duplicita_rozhodnuti = 'neni' and not duplicita and stav not ilike 'Duplicitní%' and stav not ilike 'Duplicitni%'
               and char_length(btrim(coalesce(duplicita_vysvetleni, ''))) >= 5)) not valid,
  add constraint faktury_duplicita_original_neni_sama
    check (duplicita_original is null or duplicita_original <> id),
  add constraint faktury_duplicita_original_fk
    foreign key (tenant_id, duplicita_original) references public.faktury (tenant_id, id)
    on delete set null (duplicita_original);

-- Cíl cizího klíče a skupiny na obrazovce. Neunikátní.
create index faktury_duplicita_original
  on public.faktury (tenant_id, duplicita_original)
  where duplicita_original is not null;

comment on column public.faktury.duplicita_rozhodnuti is
  'Finance Fáze 0, krok 7: mozna = označilo pravidlo, je / neni = rozhodl člověk '
  '(app.rozhodnout_duplicitu_faktury). NULL u starých řádků: duplicitu určuje '
  'příznak duplicita nebo předpona stavu „Duplicitní…" i bez diakritiky „Duplicitni…" (app.faktura_duplicita).';
comment on column public.faktury.duplicita_original is
  'Krok 7: originál, ke kterému je faktura (možná) duplicitou. Smazání originálu odkaz vynuluje.';


-- ---------------------------------------------------------------------
-- 2. Jedna definice duplicity
-- ---------------------------------------------------------------------

-- Předpona i bez diakritiky „Duplicitni…" (stará databáze Faktur, 215 živých
-- řádků, dotaz 3.9 zkoušky 11, 16. 12.) — ROZHODNOUT (otázka 285).
-- 'je' | 'mozna' | NULL. Rozhodnutí 'neni' vyhrává nad příznakem
-- i předponou. TATÁŽ definice jako stavDuplicity v lib/faktury-types.ts
-- (příklady PRIKLADY_DUPLICITY ve scénáři krok117).
create function app.faktura_duplicita(p_rozhodnuti text, p_duplicita boolean, p_stav text)
returns text
language sql immutable set search_path = ''
as $$
  select case
           when p_rozhodnuti = 'neni' then null
           when p_rozhodnuti = 'je' then 'je'
           when p_rozhodnuti = 'mozna'
             or coalesce(p_duplicita, false)
             or coalesce(p_stav, '') ilike 'Duplicitní%'
             or coalesce(p_stav, '') ilike 'Duplicitni%' then 'mozna'
         end
$$;

-- Stav bez předpony „Duplicitní - zkontrolovat (…)" (i vnořené).
-- Předpona jiného tvaru (nejde přečíst, co bylo uvnitř) → NULL; prázdný
-- stav → NULL. TATÁŽ definice jako vnitrniStav v lib/faktury-types.ts
-- (příklady PRIKLADY_VNITRNIHO_STAVU ve scénáři krok117).
create function app.faktura_vnitrni_stav(p_stav text)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := btrim(coalesce(p_stav, ''));
  n integer := 0;
begin
  while v ilike 'Duplicitní%' or v ilike 'Duplicitni%' loop
    if n >= 5 or v !~ '^Duplicitn[ií] - zkontrolovat \(.*\)$' then
      return null;
    end if;
    v := btrim(substring(v from '^Duplicitn[ií] - zkontrolovat \((.*)\)$'));
    n := n + 1;
  end loop;
  return nullif(v, '');
end
$$;

-- Číslo faktury pro porovnání: bez mezer, malými; prázdné = NULL.
create function app.faktura_cislo_klic(p_cislo text)
returns text
language sql immutable set search_path = ''
as $$
  select nullif(lower(regexp_replace(coalesce(p_cislo, ''), '\s', '', 'g')), '')
$$;

revoke all on function app.faktura_duplicita(text, boolean, text) from public, anon, authenticated, service_role;
revoke all on function app.faktura_vnitrni_stav(text) from public, anon, authenticated, service_role;
revoke all on function app.faktura_cislo_klic(text) from public, anon, authenticated, service_role;
-- Volá ji spoušť mazání s právy volajícího. Čistá funkce bez přístupu k datům.
grant execute on function app.faktura_duplicita(text, boolean, text) to authenticated, service_role;


-- ---------------------------------------------------------------------
-- 3. Pravidlo pro nové faktury
-- ---------------------------------------------------------------------

-- Otisk souboru faktury (sha256, 64 hex) nebo NULL:
--   * priloha_cesta '<firma>/<sha256>.<přípona>' — jen cesta TÉHLE firmy
--     (stejný tvar jako app.faktury_priloha_firma); '<firma>/rucne/…' ne;
--   * jinak odkaz_pdf '…/api/faktury/priloha/<id evidence>' → otisk
--     z evidence příjmu TÉHLE firmy.
-- SECURITY DEFINER bez práv volajícího: volá ji jen spoušť (definer).
create function app.faktura_otisk_souboru(p_tenant uuid, p_priloha_cesta text, p_odkaz_pdf text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_m    text[];
  v_otisk text;
begin
  v_m := regexp_match(coalesce(p_priloha_cesta, ''),
    '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/([0-9a-f]{64})\.(pdf|jpg|png|webp|xml)$');
  if v_m is not null and v_m[1] = p_tenant::text then
    return v_m[2];
  end if;
  v_m := regexp_match(coalesce(p_odkaz_pdf, ''),
    '/api/faktury/priloha/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if v_m is not null then
    select p.priloha_hash into v_otisk
      from public.faktury_prijem p
     where p.id = v_m[1]::uuid and p.tenant_id = p_tenant;
    return v_otisk;
  end if;
  return null;
end
$$;

-- Použitelné IČO dodavatele na dokladu: platné, ne IČO firmy, ne sporné
-- (pod IČO víc různých názvů — počítá se i název tohoto dokladu); jinak
-- NULL. Stejná pravidla jako IČO v klíči kroku 5 (app.dodavatel_klic).
create function app.faktura_pouzitelne_ico(p_tenant uuid, p_ico text, p_nazev text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ico text := app.dodavatel_normalizovat_ico(p_ico);
begin
  if v_ico is null
     or v_ico is not distinct from app.dodavatel_ico_firmy(p_tenant)
     or app.dodavatel_ico_sporne(p_tenant, v_ico, p_nazev) then
    return null;
  end if;
  return v_ico;
end
$$;

-- Tentýž dodavatel u dvou faktur jedné firmy:
--   * obě v registru → stejné dodavatel_id (dva různí dodavatelé
--     z registru nejsou tentýž ani při stejném IČO);
--   * obě s použitelným IČO → stejné IČO (dvě různá IČO = dva dodavatelé,
--     i při stejném názvu);
--   * jinak — aspoň jedna bez použitelného IČO (ruční zápis bez IČO proti
--     dokladu z příjmu s IČO, IČO firmy omylem na místě dodavatele, sporné
--     IČO) → stejný normalizovaný název. Klíč kroku 5 by tu porovnával
--     'ico:…' s 'nazev:…' a shodu by nenašel nikdy.
-- Bez názvu i IČO → false.
-- ROZHODNOUT (otázka 237): doklad s IČO a doklad téhož názvu bez IČO se
-- stejným číslem, částkou a datem = možná duplicita (rozhodne člověk).
create function app.faktura_stejny_dodavatel(p_tenant uuid,
                                             p_id_a uuid, p_ico_a text, p_nazev_a text,
                                             p_id_b uuid, p_ico_b text, p_nazev_b text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ico_a   text;
  v_ico_b   text;
  v_nazev_a text;
begin
  if p_id_a is not null and p_id_b is not null then
    return p_id_a = p_id_b;
  end if;
  v_ico_a := app.faktura_pouzitelne_ico(p_tenant, p_ico_a, p_nazev_a);
  v_ico_b := app.faktura_pouzitelne_ico(p_tenant, p_ico_b, p_nazev_b);
  if v_ico_a is not null and v_ico_b is not null then
    return v_ico_a = v_ico_b;
  end if;
  v_nazev_a := app.dodavatel_normalizovat_nazev(p_nazev_a);
  return v_nazev_a is not null and v_nazev_a = app.dodavatel_normalizovat_nazev(p_nazev_b);
end
$$;

revoke all on function app.faktura_otisk_souboru(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function app.faktura_pouzitelne_ico(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function app.faktura_stejny_dodavatel(uuid, uuid, text, text, uuid, text, text)
  from public, anon, authenticated, service_role;

-- REDEFINICE spouště z 20261018100000 (stejné jméno i spoušť
-- trg_faktury_oznacit_duplicitu): nové pravidlo, žádná předpona stavu.
-- Originál = nejstarší shoda, přednost má faktura, která sama duplicitou
-- není; je-li shoda duplicitou s originálem, odkaz vede na ten originál
-- (ne přes odkaz bez shody — ten má jinou částku nebo datum).
-- Shoda souborem má přednost před shodou údajů. Převod (prevedeno_kdy)
-- se neoznačuje. Jakákoli chyba = faktura bez označení a varování
-- v logu; vložení (příjem z e-mailu) nikdy neshodí.
-- Souběh: dvě transakce, které vkládají tutéž fakturu zároveň (dvě
-- schránky, příjem a ruční zápis), by se navzájem neviděly a neoznačila
-- by se ani jedna. Proto zámek (do konce transakce) na otisk souboru
-- a na číslo faktury ve firmě: druhé vložení počká, a protože každý dotaz
-- funkce bere nový snímek, originál z první transakce uvidí. Zámky mají
-- vlastní jmenný prostor ('faktury.duplicita.…'), se zámky pohybu
-- a faktury z kroku 2 (hashtextextended(id)) se nepotkají.
create or replace function app.faktury_oznacit_duplicitu()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_otisk    text;
  v_cislo    text;
  v_evidence text[];
  v_id       uuid;
  v_orig     uuid;
  v_orig_jak text;
  v_dup      text;
  v_original uuid;
  v_shoda    text;
begin
  if new.prevedeno_kdy is not null then
    return new;
  end if;

  begin
    v_otisk := app.faktura_otisk_souboru(new.tenant_id, new.priloha_cesta, new.odkaz_pdf);
    v_cislo := app.faktura_cislo_klic(new.cislo_faktury);
    -- Zámky v pevném pořadí: soubor, pak číslo.
    if v_otisk is not null then
      perform pg_advisory_xact_lock(hashtextextended('faktury.duplicita.soubor:' || new.tenant_id::text || ':' || v_otisk, 0));
    end if;
    if v_cislo is not null and coalesce(new.castka_haleru, 0) <> 0 then
      perform pg_advisory_xact_lock(hashtextextended('faktury.duplicita.cislo:' || new.tenant_id::text || ':' || v_cislo, 0));
    end if;

    if v_otisk is not null then
      select coalesce(array_agg(p.id::text), '{}') into v_evidence
        from public.faktury_prijem p
       where p.tenant_id = new.tenant_id and p.priloha_hash = v_otisk;

      select f.id, f.duplicita_original, f.duplicita_shoda, app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav)
        into v_id, v_orig, v_orig_jak, v_dup
        from public.faktury f
       where f.tenant_id = new.tenant_id
         and (f.priloha_cesta like new.tenant_id::text || '/' || v_otisk || '.%'
              or substring(f.odkaz_pdf from '/api/faktury/priloha/([0-9a-f-]{36})$') = any (v_evidence))
       order by app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav) is not null,
                f.vytvoreno_kdy, f.id
       limit 1;
      if v_id is not null then
        v_shoda := 'soubor';
      end if;
    end if;

    if v_id is null and v_cislo is not null and coalesce(new.castka_haleru, 0) <> 0 then
      select k.id, k.duplicita_original, k.duplicita_shoda, k.dup
        into v_id, v_orig, v_orig_jak, v_dup
        from (select f.id, f.duplicita_original, f.duplicita_shoda, f.vytvoreno_kdy, f.dodavatel_id, f.dodavatel_ico, f.dodavatel,
                     app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav) as dup
                from public.faktury f
               where f.tenant_id = new.tenant_id
                 and app.faktura_cislo_klic(f.cislo_faktury) = v_cislo
                 and f.castka_haleru = new.castka_haleru
                 and app.mena_nebo_czk(f.mena) = app.mena_nebo_czk(new.mena)
                 and f.datum_vystaveni is not distinct from new.datum_vystaveni
              offset 0) k
       where app.faktura_stejny_dodavatel(new.tenant_id, new.dodavatel_id, new.dodavatel_ico, new.dodavatel,
                                          k.dodavatel_id, k.dodavatel_ico, k.dodavatel)
       order by k.dup is not null, k.vytvoreno_kdy, k.id
       limit 1;
      if v_id is not null then
        v_shoda := 'udaje';
      end if;
    end if;

    if v_id is not null then
      v_original := case when v_dup is not null and v_orig is not null and v_orig_jak is not null then v_orig else v_id end;
    end if;
  exception when others then
    raise warning 'Krok 7: označení duplicity faktury % se nepodařilo (%: %) — faktura se uloží bez označení.',
      new.id, sqlstate, sqlerrm;
    v_original := null;
  end;

  if v_original is not null then
    new.duplicita := true;
    new.duplicita_rozhodnuti := 'mozna';
    new.duplicita_original := v_original;
    new.duplicita_shoda := v_shoda;
  end if;
  return new;
end
$$;

revoke all on function app.faktury_oznacit_duplicitu() from public, anon, authenticated, service_role;
-- Spoušť trg_faktury_oznacit_duplicitu (before insert, 20261018100000)
-- zůstává — volá novou definici.


-- ---------------------------------------------------------------------
-- 4. Hlídač přihlášeného (vložení, úprava, mazání)
-- ---------------------------------------------------------------------

-- Ostatní doklady TÉŽE faktury (závazku) a co z nich zbývá:
--   'je'    potvrzená duplicita — v žádném součtu není;
--   'zbyva' doklad, který potvrzený není — závazek drží on;
--   'neni'  doklad, u kterého člověk řekl „není duplicita" vůči téhle
--           skupině: buď ten, který si nechává, nebo jiná faktura se stejnými
--           údaji. Databáze to nepozná, proto ho bere jen s poznámkou
--           (app.rozhodnout_duplicitu_faktury). Když je na něj odkaz z téhle
--           faktury (přišla jako kopie až po rozhodnutí), je to 'zbyva'.
-- Skupina:
--   * stejný text dodavatele, číslo, částka v téže měně a datum vystavení
--     (staré řádky s předponou odkaz nemají). Jiná částka = dobropis, jiné
--     datum = jiný měsíc (nájem pod číslem smlouvy) — jiný závazek. Datum,
--     které na jedné straně chybí, se bere jako stejné. Doklad bez data tak
--     patří ke dvěma měsícům, ale nespojuje je (hlídá app.faktura_co_zbyva);
--   * a všechno spojené odkazem na originál, oběma směry a přes víc kroků.
--     Odkaz faktury s „není" nespojuje. Odkaz bez shody (duplicita_shoda
--     NULL — člověk potvrdil kopii dokladu s jinou částkou nebo datem)
--     vede jen od originálu ke kopii: originál jiného závazku za ni nezaskočí.
-- SECURITY DEFINER bez práv volajícího: volají ji jen funkce databáze.
create function app.faktura_doklady_skupiny(p_tenant uuid, p_faktura uuid)
returns table (id uuid, druh text)
language sql stable security definer set search_path = ''
as $$
  with recursive skupina (id) as (
    select d.id
      from public.faktury f
      join public.faktury d on d.tenant_id = p_tenant
       and (d.id = f.id
            or (d.dodavatel = f.dodavatel
                and app.faktura_cislo_klic(d.cislo_faktury) = app.faktura_cislo_klic(f.cislo_faktury)
                and d.castka_haleru = f.castka_haleru
                and app.mena_nebo_czk(d.mena) = app.mena_nebo_czk(f.mena)
                and (d.datum_vystaveni = f.datum_vystaveni or d.datum_vystaveni is null or f.datum_vystaveni is null)))
     where f.tenant_id = p_tenant and f.id = p_faktura
    union
    select d.id
      from skupina s
      join public.faktury f on f.tenant_id = p_tenant and f.id = s.id
      join public.faktury d on d.tenant_id = p_tenant
       and ((d.id = f.duplicita_original and f.duplicita_shoda is not null
             and app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav) is not null)
            or (d.duplicita_original = f.id
                and app.faktura_duplicita(d.duplicita_rozhodnuti, d.duplicita, d.stav) is not null))
  ),
  clen as (
    select d.id, d.duplicita_rozhodnuti, d.duplicita_original,
           coalesce(app.faktura_duplicita(d.duplicita_rozhodnuti, d.duplicita, d.stav) = 'je', false) as je
      from skupina s
      join public.faktury d on d.tenant_id = p_tenant and d.id = s.id
     where d.id <> p_faktura
  )
  select c.id,
         case when c.je then 'je'
              when c.duplicita_rozhodnuti = 'neni' and f.duplicita_original is distinct from c.id
                and (c.duplicita_original is null or c.duplicita_original in (select s.id from skupina s)) then 'neni'
              else 'zbyva' end
    from clen c
    join public.faktury f on f.tenant_id = p_tenant and f.id = p_faktura
$$;

-- Co ze závazku zbude, když tahle faktura přestane platit (rozhodnutím 'je'
-- nebo smazáním)? 'zbyva' / 'neni' / 'nic' (druhy výš; 'nic' = všechny ostatní
-- jsou 'je' — závazek by nebyl v žádném součtu, ani mezi „možnými").
-- Hodnotí se faktura sama a každá potvrzená duplicita, která o ni přijde;
-- platí to nejhorší. Doklad bez data, který patří k říjnu i listopadu, má
-- sám zbývající listopad, ale říjnové kopii by po něm nezbylo nic.
-- Faktura, ke které nic jiného nepatří → 'zbyva' (rozhoduje člověk, databáze
-- druhý doklad nezná).
create function app.faktura_co_zbyva(p_tenant uuid, p_faktura uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  with okoli as materialized (
    select s.id, s.druh from app.faktura_doklady_skupiny(p_tenant, p_faktura) s
  ),
  zbytek (uroven) as (
    select max(case o.druh when 'zbyva' then 2 when 'neni' then 1 else 0 end) from okoli o
    union all
    select (select max(case when z.id = p_faktura then 0 when z.druh = 'zbyva' then 2 when z.druh = 'neni' then 1 else 0 end)
              from app.faktura_doklady_skupiny(p_tenant, o.id) z
            having bool_or(z.id = p_faktura))
      from okoli o
     where o.druh = 'je'
  )
  select case min(z.uroven) when 0 then 'nic' when 1 then 'neni' else 'zbyva' end from zbytek z
$$;

revoke all on function app.faktura_doklady_skupiny(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.faktura_co_zbyva(uuid, uuid) from public, anon, authenticated, service_role;

-- Je faktura originálem nějaké evidované (možné) duplicity, nebo posledním
-- dokladem vedle samých potvrzených (ty bez odkazu: při rozhodnutí u nich
-- žádný jiný doklad nebyl)? Pro přihlášeného jen u firmy, jejíž Faktury vidí
-- nebo spravuje (jinak false). Volá spoušť mazání s právy volajícího.
create function app.faktura_je_original_duplicit(p_tenant uuid, p_faktura uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select ((select auth.uid()) is null
          or coalesce(app.has_access(p_tenant, 'faktury.read', null), false)
          or coalesce(app.has_access(p_tenant, 'faktury.manage', null), false))
     and (exists (select 1 from public.faktury d
                   where d.tenant_id = p_tenant and d.duplicita_original = p_faktura
                     and app.faktura_duplicita(d.duplicita_rozhodnuti, d.duplicita, d.stav) is not null)
          or app.faktura_co_zbyva(p_tenant, p_faktura) = 'nic')
$$;

revoke all on function app.faktura_je_original_duplicit(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.faktura_je_original_duplicit(uuid, uuid) to authenticated;

-- SECURITY INVOKER (rozhoduje current_user). Služba a funkce s právy
-- vlastníka (rozhodnutí, párování) projdou — s dvěma výjimkami:
--
-- PŘEVODNÍ ZÁPIS (služba se značkou prevedeno_kdy — vložení se značkou,
-- nebo změna značky; stejná definice jako v app.faktury_brana) přepisuje
-- příznak a stav podle staré databáze, která rozhodnutí nezná (po vrácení
-- převodu v ní člověk mohl duplicitu vyřešit po staru). Odporuje-li
-- rozhodnutí tomu, co přišlo (tatáž podmínka jako CHECK
-- faktury_duplicita_souhlasi), platí stará databáze a rozhodnutí se
-- zapomene (zůstává v auditu). Jinak by CHECK převod zastavil při každém
-- dalším běhu a návrat ze staré databáze by uvízl.
-- ROZHODNOUT (otázka 235): zapomenout rozhodnutí, ne odmítnout převod.
--
-- ORIGINÁL ZMIZEL (převod ho smazal, cizí klíč vynuloval odkaz): potvrzená
-- duplicita 'je' je zase jen 'mozna'. Doklad, jehož byla kopií, v evidenci
-- není — kdyby zůstala 'je', závazek by nebyl v žádném součtu. Smazat
-- originál umí jen převod (přihlášenému to zakazuje hlídač mazání).
-- ROZHODNOUT (otázka 236): po smazání originálu převodem rozhodne o kopii
-- znovu člověk, 'je' se nepřenáší.
--
-- PŘIHLÁŠENÝ předponu „Duplicitní…" nezapíše (vložení ani změna stavu, ani
-- výměna předpony za jinou) — nezměněná při úpravě jiných sloupců zůstat
-- smí. Předponou by šlo bez rozhodnutí a bez auditu: označit za duplicitu
-- jakoukoli fakturu (a pak ji přes „Je duplicita" vyřadit ze součtů),
-- vydávat neschválenou fakturu za schválenou (stav uvnitř závorky po „Není
-- duplicita" platí) nebo nezaplacenou za zaplacenou. Živé tvary zapisuje
-- příjem a převod (služba), appka předponu nepíše nikde.
-- ROZHODNOUT (otázka 238): ručně označit neoznačenou fakturu za duplicitu
-- tím nejde (viz i otázka 222).
create function app.faktury_duplicita_hlida()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare
  v_prevodni boolean;
begin
  if current_user not in ('authenticated', 'anon') then
    v_prevodni := case when tg_op = 'INSERT' then new.prevedeno_kdy is not null
                       else new.prevedeno_kdy is distinct from old.prevedeno_kdy end;
    if v_prevodni and new.duplicita_rozhodnuti is not null
       and not ((new.duplicita_rozhodnuti in ('mozna', 'je') and coalesce(new.duplicita, false))
                or (new.duplicita_rozhodnuti = 'neni' and not coalesce(new.duplicita, false)
                    and coalesce(new.stav, '') not ilike 'Duplicitní%'
                    and coalesce(new.stav, '') not ilike 'Duplicitni%'
                    and char_length(btrim(coalesce(new.duplicita_vysvetleni, ''))) >= 5)) then
      new.duplicita_rozhodnuti := null;
      new.duplicita_original := null;
      new.duplicita_shoda := null;
      new.duplicita_vysvetleni := null;
      new.duplicita_rozhodl := null;
      new.duplicita_rozhodnuto_kdy := null;
    elsif tg_op = 'UPDATE' and new.duplicita_rozhodnuti = 'je'
          and old.duplicita_original is not null and new.duplicita_original is null then
      new.duplicita_rozhodnuti := 'mozna';
      new.duplicita_vysvetleni := null;
      new.duplicita_rozhodl := null;
      new.duplicita_rozhodnuto_kdy := null;
    end if;
    return new;
  end if;

  if (coalesce(new.stav, '') ilike 'Duplicitní%' or coalesce(new.stav, '') ilike 'Duplicitni%')
     and (case when tg_op = 'INSERT' then true else new.stav is distinct from old.stav end) then
    raise exception 'Stav „%" ručně zapsat nejde — o duplicitě se rozhoduje tlačítky „Je duplicita" a „Není duplicita" (Faktury → Možné duplicity).', new.stav
      using errcode = 'insufficient_privilege';
  end if;

  if tg_op = 'INSERT' then
    new.duplicita_rozhodnuti := null;
    new.duplicita_original := null;
    new.duplicita_shoda := null;
    new.duplicita_vysvetleni := null;
    new.duplicita_rozhodl := null;
    new.duplicita_rozhodnuto_kdy := null;
    return new;
  end if;
  -- UPDATE: sloupce rozhodnutí přihlášený nemá ani v grantu — tohle je
  -- druhá linie.
  if (new.duplicita, new.duplicita_rozhodnuti, new.duplicita_original, new.duplicita_shoda,
      new.duplicita_vysvetleni, new.duplicita_rozhodl, new.duplicita_rozhodnuto_kdy)
     is distinct from
     (old.duplicita, old.duplicita_rozhodnuti, old.duplicita_original, old.duplicita_shoda,
      old.duplicita_vysvetleni, old.duplicita_rozhodl, old.duplicita_rozhodnuto_kdy) then
    raise exception 'O duplicitě se rozhoduje jen tlačítky „Je duplicita" a „Není duplicita" (Faktury → Možné duplicity).'
      using errcode = 'insufficient_privilege';
  end if;
  if (coalesce(old.stav, '') ilike 'Duplicitní%' or coalesce(old.stav, '') ilike 'Duplicitni%')
     and not (coalesce(new.stav, '') ilike 'Duplicitní%' or coalesce(new.stav, '') ilike 'Duplicitni%') then
    raise exception 'Faktura je označená jako možná duplicita — předponu „Duplicitní…" odstraní jen rozhodnutí „Není duplicita" s důvodem (Faktury → Možné duplicity).'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;

create function app.faktury_duplicita_mazani()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if app.faktura_duplicita(old.duplicita_rozhodnuti, old.duplicita, old.stav) is not null then
      raise exception 'Fakturu označenou jako duplicita nebo možná duplicita nejde smazat — rozhodněte o ní v Možných duplicitách (z archivu ji nejdřív obnovte). Nic se nemaže.'
        using errcode = 'insufficient_privilege';
    end if;
    if app.faktura_je_original_duplicit(old.tenant_id, old.id) then
      raise exception 'K faktuře jsou evidované duplicity — smazat ji nejde, zbyly by po ní jen ony. Rozhodněte o nich v Možných duplicitách (ty v archivu nejdřív obnovte).'
        using errcode = 'insufficient_privilege';
    end if;
  end if;
  return old;
end
$$;

revoke all on function app.faktury_duplicita_hlida() from public, anon, authenticated, service_role;
revoke all on function app.faktury_duplicita_mazani() from public, anon, authenticated, service_role;

create trigger trg_faktury_duplicita_hlida
  before insert or update on public.faktury
  for each row execute function app.faktury_duplicita_hlida();

create trigger trg_faktury_duplicita_mazani
  before delete on public.faktury
  for each row execute function app.faktury_duplicita_mazani();


-- ---------------------------------------------------------------------
-- 5. Rozhodnutí člověka
-- ---------------------------------------------------------------------

-- 'je' / 'neni' u faktury, která je (možná) duplicita, nebo o které už
-- někdo rozhodl (rozhodnutí jde změnit, každé jde do auditu). Vrací stav
-- faktury po rozhodnutí. Nic nemaže.
--
-- 'je':   příznak zůstane, stav se nemění (předpona zůstává). Faktura
--         s potvrzeným párováním nebo ruční úhradou duplicitou být
--         nemůže (peníze by visely na dokladu, který se nikde nepočítá) —
--         nejdřív zrušit platbu. Neschválené automatické návrhy párování
--         ('navrzeno') téhle faktury se smažou; ODMÍTNUTÉ ('zamitnuto')
--         zůstávají — jsou pamětí člověka, že tuhle dvojici pohyb–faktura
--         nechce (automatika ji podle nich znovu nenavrhne, krok 2), a po
--         „Přece jen není duplicita" platí dál. Faktura zůstává, cizí klíč
--         mazání nevyžaduje.
--         Všechny doklady téže faktury duplicitou být nemůžou: jsou-li
--         ostatní potvrzené, poslední se odmítne (app.faktura_co_zbyva)
--         — v kterémkoli pořadí. Zbývá-li jen doklad s „není duplicita",
--         chce databáze poznámku. Řádek bez odkazu na originál ho dostane
--         (odkaz na doklad, který závazek drží, ještě před kontrolou — ať
--         výsledek nezávisí na pořadí rozhodnutí).
--         Rozhodnutí o duplicitách jedné firmy jdou po jednom (zámek), ať
--         dva lidé naráz nepotvrdí originál i kopii.
--         ROZHODNOUT (otázka 231): poslední doklad i fakturu s platbou
--         databáze odmítne; povolit = závazek nebo platba mimo součty.
-- 'neni': důvod aspoň 5 znaků; příznak pryč. Řádek s předponou se vrátí
--         do vnitřního stavu (app.faktura_vnitrni_stav):
--           * nejde přečíst → 'Ke schválení';
--           * má potvrzené párování nebo ruční úhradu → 'Ke kontrole
--             úhrady' a přepočet podle plateb (app.prepocitat_stav_faktury);
--           * schválený ('Ke kontrole úhrady', 'Neuhrazeno') → ten, ale jen
--             majitelce; jinak 'Ke schválení';
--           * 'Uhrazeno' / 'Částečně uhrazeno' bez platby → 'Ke kontrole
--             úhrady' (zaplacené dělá jen platba, krok 2), totéž pravidlo
--             schválení;
--           * Ke schválení, Odmítnuto, Upomínka…, Nutná ruční kontrola…
--             beze změny;
--           * jiný text → 'Ke schválení' (s platbou 'Ke kontrole úhrady'),
--             otázka 283.
--         Řádek bez předpony (jen příznak) stav nemění.
create function app.rozhodnout_duplicitu_faktury(p_tenant uuid, p_faktura uuid, p_rozhodnuti text, p_vysvetleni text default null)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_autor     uuid := (select pr.user_id from public.profiles pr where pr.user_id = (select auth.uid()));
  v_f         record;
  v_dup       text;
  v_vysv      text := nullif(btrim(coalesce(p_vysvetleni, '')), '');
  v_vnitrni   text;
  v_ma_platby boolean;
  v_stav      text;
  v_smazano   integer := 0;
  v_original  uuid;
  v_zbyva     text;
  v_nav_id    uuid;
  v_nav_shoda text;
  v_nav_druh  text;
begin
  if p_tenant is null or not coalesce(app.has_access(p_tenant, 'faktury.manage', null), false) then
    raise exception 'O duplicitách rozhoduje ten, kdo má právo „Zadávat, schvalovat a mazat faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  if app.faktury_stav_prevodu(p_tenant) is distinct from 'dokonceno' then
    raise exception 'Faktury pro tuto firmu nejsou otevřené.' using errcode = 'insufficient_privilege';
  end if;
  if p_rozhodnuti is null or p_rozhodnuti not in ('je', 'neni') then
    raise exception 'Neplatné rozhodnutí — jen „je duplicita" nebo „není duplicita".' using errcode = 'check_violation';
  end if;
  if p_rozhodnuti = 'neni' and char_length(coalesce(v_vysv, '')) < 5 then
    raise exception 'Napište, proč faktura duplicitou není (aspoň 5 znaků) — např. „jiná dodávka, stejné číslo od dodavatele".'
      using errcode = 'check_violation';
  end if;
  if char_length(coalesce(v_vysv, '')) > 500 then
    raise exception 'Důvod je delší než 500 znaků.' using errcode = 'check_violation';
  end if;

  -- Rozhodnutí firmy po jednom (vlastní jmenný prostor), pak stejný zámek
  -- faktury jako párování (krok 2), pak řádek.
  perform pg_advisory_xact_lock(hashtextextended('faktury.duplicita.rozhodnuti:' || p_tenant::text, 0));
  perform pg_advisory_xact_lock(hashtextextended(p_faktura::text, 0));
  select f.* into v_f from public.faktury f
   where f.id = p_faktura and f.tenant_id = p_tenant
   for update;
  if not found then
    raise exception 'Faktura nepatří této firmě.' using errcode = 'check_violation';
  end if;

  v_dup := app.faktura_duplicita(v_f.duplicita_rozhodnuti, v_f.duplicita, v_f.stav);
  if v_dup is null and v_f.duplicita_rozhodnuti is distinct from 'neni' then
    raise exception 'Faktura není označená jako možná duplicita.' using errcode = 'check_violation';
  end if;
  v_original := v_f.duplicita_original;

  v_ma_platby := exists (select 1 from public.platby_faktury p
                          where p.faktura = p_faktura and p.tenant_id = p_tenant and p.stav = 'potvrzeno')
              or exists (select 1 from public.faktury_rucni_uhrady r
                          where r.faktura = p_faktura and r.tenant_id = p_tenant and r.zruseno_kdy is null);

  if p_rozhodnuti = 'je' then
    if v_ma_platby then
      raise exception 'Faktura má spárovanou platbu nebo ruční úhradu — duplicitou být nemůže, dokud platbu nezrušíte (Platby).'
        using errcode = 'check_violation';
    end if;
    delete from public.platby_faktury p
     where p.tenant_id = p_tenant and p.faktura = p_faktura
       and p.stav = 'navrzeno' and p.potvrzeno_kdy is null and p.zpusob = 'automaticky';
    get diagnostics v_smazano = row_count;
    update public.faktury
       set duplicita = true, duplicita_rozhodnuti = 'je', duplicita_vysvetleni = v_vysv,
           duplicita_rozhodl = v_autor, duplicita_rozhodnuto_kdy = now()
     where id = p_faktura and tenant_id = p_tenant;
    -- Potvrzená duplicita vždycky říká, čeho je kopií (staré řádky odkaz
    -- nemají): stojí na tom ochrana originálu před smazáním i návrat na
    -- „možná", když ho smaže převod. Přednost má doklad, který drží týž
    -- závazek; jinak doklad se stejným dodavatelem a číslem, který ukazuje
    -- obrazovka (jiná částka nebo datum → odkaz bez shody).
    if v_original is null then
      select o.id, o.shoda, o.druh
        into v_nav_id, v_nav_shoda, v_nav_druh
        from (select d.id, s.druh,
                     case when d.dodavatel = v_f.dodavatel
                           and app.faktura_cislo_klic(d.cislo_faktury) = app.faktura_cislo_klic(v_f.cislo_faktury)
                           and d.castka_haleru = v_f.castka_haleru
                           and app.mena_nebo_czk(d.mena) = app.mena_nebo_czk(v_f.mena)
                           and d.datum_vystaveni is not distinct from v_f.datum_vystaveni then 'udaje' end as shoda
                from public.faktury d
                left join app.faktura_doklady_skupiny(p_tenant, p_faktura) s on s.id = d.id
               where d.tenant_id = p_tenant and d.id <> p_faktura
                 and app.faktura_duplicita(d.duplicita_rozhodnuti, d.duplicita, d.stav) is distinct from 'je'
                 and (s.id is not null
                      or (d.dodavatel = v_f.dodavatel
                          and app.faktura_cislo_klic(d.cislo_faktury) = app.faktura_cislo_klic(v_f.cislo_faktury)))
               order by case s.druh when 'zbyva' then 0 when 'neni' then 1 else 2 end,
                        app.faktura_duplicita(d.duplicita_rozhodnuti, d.duplicita, d.stav) is not null,
                        d.vytvoreno_kdy, d.id
               limit 1) o;
      -- Doklad, který závazek drží dál, se zapíše ještě PŘED kontrolou níž:
      -- potvrzená kopie téhle faktury (třeba týž soubor s jinak přečteným
      -- datem) se přes odkaz dostane k tomu, co závazek drží, a výsledek
      -- nezávisí na pořadí rozhodnutí. Doklad s „není" (a doklad jiného
      -- závazku) až PO kontrole — odkaz by z dokladu s „není" udělal
      -- zbývající a poznámka by nebyla potřeba.
      if v_nav_druh = 'zbyva' then
        update public.faktury
           set duplicita_original = v_nav_id, duplicita_shoda = v_nav_shoda
         where id = p_faktura and tenant_id = p_tenant;
        v_original := v_nav_id;
      end if;
    end if;
    -- Až po zápisu: odkaz faktury, která byla „není", teď zase platí.
    -- Výjimka vrátí i smazané návrhy i zapsaný odkaz.
    v_zbyva := app.faktura_co_zbyva(p_tenant, p_faktura);
    if v_zbyva = 'nic' then
      raise exception 'Ostatní doklady téhle faktury už jsou potvrzené jako duplicita — jeden musí zůstat, jinak by závazek zmizel ze součtů. Nechte tenhle („Není duplicita"), nebo u ostatních nejdřív zvolte „Přece jen není duplicita" (z archivu je předtím obnovte).'
        using errcode = 'check_violation';
    end if;
    -- ROZHODNOUT (otázka 231): doklad, u kterého člověk řekl „není duplicita",
    -- za tuhle fakturu zaskočí jen s poznámkou (může to být jiná faktura).
    if v_zbyva = 'neni' and char_length(coalesce(v_vysv, '')) < 5 then
      raise exception 'Stejné údaje má už jen doklad, u kterého jste zvolili „Není duplicita". Je-li tahle faktura jeho kopie, napište to do poznámky (aspoň 5 znaků) a potvrďte znovu. Je-li to jiná faktura, zvolte „Není duplicita".'
        using errcode = 'check_violation';
    end if;
    if v_original is null and v_nav_id is not null then
      update public.faktury
         set duplicita_original = v_nav_id, duplicita_shoda = v_nav_shoda
       where id = p_faktura and tenant_id = p_tenant;
      v_original := v_nav_id;
    end if;
    v_stav := v_f.stav;
  else
    v_stav := v_f.stav;
    if coalesce(v_f.stav, '') ilike 'Duplicitní%' or coalesce(v_f.stav, '') ilike 'Duplicitni%' then
      v_vnitrni := app.faktura_vnitrni_stav(v_f.stav);
      -- app.faktura_vnitrni_stav předponu nikdy nevrátí: sloupne všechny
      -- vnořené, nebo vrátí NULL (příklady PRIKLADY_VNITRNIHO_STAVU
      -- v krok117). Proto stačí NULL — podmínka na předponu tu byla mrtvá
      -- a žádná kontrola na ní nemohla spadnout.
      if v_vnitrni is null then
        v_stav := 'Ke schválení';
      elsif v_vnitrni in ('Ke kontrole úhrady', 'Neuhrazeno', 'Uhrazeno', 'Částečně uhrazeno') then
        if v_ma_platby then
          -- ROZHODNOUT (otázka 221): platba potvrzená dřív, než o duplicitě
          -- kdo rozhodl, se bere jako schválení — stav určí platby.
          v_stav := 'Ke kontrole úhrady';
        else
          -- ROZHODNOUT (otázka 220): „Uhrazeno" pod předponou bez platby se
          -- vrací jako neuhrazené („Ke kontrole úhrady"), ne zaplacené.
          v_stav := case when v_vnitrni in ('Uhrazeno', 'Částečně uhrazeno') then 'Ke kontrole úhrady' else v_vnitrni end;
          -- Vrátit schválený stav = schválit fakturu: stejné pravidlo jako
          -- schvalit_fakturu z kroku 4 (app.smi_schvalit na částku a měnu
          -- faktury, bez pobočky; nepřečtená částka 0 jen schvalovateli bez
          -- limitu). Spoušť faktury_hlida_uhradu definer funkci nezastaví
          -- (rozhoduje current_user), takže pravidlo musí být tady.
          if not app.smi_schvalit(p_tenant, nullif(v_f.castka_haleru, 0), app.mena_nebo_czk(v_f.mena), null) then
            v_stav := 'Ke schválení';
          end if;
        end if;
      elsif v_vnitrni in ('Ke schválení', 'Odmítnuto') or v_vnitrni like 'Upomínka%'
            or v_vnitrni like 'Nutná ruční kontrola%' then
        v_stav := v_vnitrni;
      else
        -- Jiný vnitřní text („Schváleno", „neuhrazeno" malými písmeny…) by
        -- přehledy (app.naklady_oddil, STAVY_MIMO_OTEVRENE) počítaly jako
        -- schválený náklad — tytéž stavy, které přihlášenému nepustí spoušť
        -- faktury_hlida_uhradu (otázka 283). S platbou jako u otázky 221,
        -- jinak zpátky ke schválení, i majitelce (kontrola oprav 14. 12.).
        v_stav := case when v_ma_platby then 'Ke kontrole úhrady' else 'Ke schválení' end;
      end if;
    end if;
    update public.faktury
       set stav = v_stav, duplicita = false, duplicita_rozhodnuti = 'neni', duplicita_vysvetleni = v_vysv,
           duplicita_rozhodl = v_autor, duplicita_rozhodnuto_kdy = now()
     where id = p_faktura and tenant_id = p_tenant;
    if v_ma_platby then
      v_stav := app.prepocitat_stav_faktury(p_tenant, p_faktura);
    end if;
  end if;

  perform app.audit(p_tenant, 'faktury.duplicita_rozhodnuti', 'faktura', p_faktura::text, null,
                    jsonb_build_object('stav', v_f.stav, 'duplicita', v_f.duplicita,
                                       'rozhodnuti', v_f.duplicita_rozhodnuti, 'original', v_f.duplicita_original),
                    jsonb_build_object('stav', v_stav, 'rozhodnuti', p_rozhodnuti, 'vysvetleni', v_vysv,
                                       'original', v_original, 'smazane_navrhy', v_smazano));
  return v_stav;
end
$$;

revoke all on function app.rozhodnout_duplicitu_faktury(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function app.rozhodnout_duplicitu_faktury(uuid, uuid, text, text) to authenticated;

-- Veřejná obálka pro PostgREST (s právy volajícího; právo a firmu ověřuje app.*).
create function public.rozhodnout_duplicitu_faktury(p_tenant uuid, p_faktura uuid, p_rozhodnuti text, p_vysvetleni text default null)
returns text
language sql volatile security invoker set search_path = ''
as $$ select app.rozhodnout_duplicitu_faktury(p_tenant, p_faktura, p_rozhodnuti, p_vysvetleni) $$;

revoke all on function public.rozhodnout_duplicitu_faktury(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.rozhodnout_duplicitu_faktury(uuid, uuid, text, text) to authenticated;


-- ---------------------------------------------------------------------
-- 6. Převod ze staré databáze a odkaz na originál
-- ---------------------------------------------------------------------

-- Odkaz duplicita_original má ON DELETE SET NULL: smazání originálu vynuluje
-- odkaz u kopie, tedy UPDATE kopie (jako vlastník tabulky). Během převodu
-- ('probiha') brána nepřevodní úpravu faktury odmítala — originál, který ve
-- staré databázi už není, by převod nesmazal nikdy (uvízl by při každém
-- běhu). Odkazy proto NEMAŽEME při vrácení převodu (stojí na nich ochrana
-- originálu, app.faktura_je_original_duplicit — po novém dokončení by šel
-- smazat a závazek by zmizel), ale brána pustí právě tuhle úpravu: jen
-- duplicita_original, jen na NULL. Odkaz tak ztratí jen kopie, jejíž
-- originál převod opravdu smazal, a hlídač z 'je' udělá 'mozna'.
--
-- REDEFINICE app.faktury_brana z 20261018100000 (poslední definice): jediná
-- změna je podmínka a komentář u „Během převodu smí úloha jen…". Spoušť
-- trg_faktury_brana i práva zůstávají.
create or replace function app.faktury_brana()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_tenant   uuid;
  v_stav     text;
  v_prevodni boolean;
  v_zmena    boolean := false;
begin
  if tg_op = 'DELETE' then
    v_tenant := old.tenant_id;
    if current_user not in ('authenticated', 'anon') then
      if app.faktury_firma_zanikla(v_tenant) then
        return old;
      end if;
    end if;
  else
    v_tenant := new.tenant_id;
  end if;
  v_stav := app.faktury_stav_prevodu(v_tenant);

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id then
      raise exception 'Fakturu nejde přesunout do jiné firmy ani jí změnit id.'
        using errcode = 'insufficient_privilege';
    end if;
    v_zmena := (to_jsonb(new) - 'zmeneno_kdy') is distinct from (to_jsonb(old) - 'zmeneno_kdy');
  end if;

  -- Převodní zápis = vložení se značkou, změna značky, nebo mazání úlohou.
  if tg_op = 'DELETE' then
    v_prevodni := current_user not in ('authenticated', 'anon');
  elsif tg_op = 'INSERT' then
    v_prevodni := new.prevedeno_kdy is not null;
  else
    v_prevodni := new.prevedeno_kdy is distinct from old.prevedeno_kdy;
  end if;

  -- Čas založení mění jen převod (stará databáze ho mohla mezi běhy
  -- opravit — bez výjimky by se převod zasekl na každém dalším běhu).
  if tg_op = 'UPDATE' and new.vytvoreno_kdy is distinct from old.vytvoreno_kdy
     and not (v_prevodni and current_user not in ('authenticated', 'anon')) then
    raise exception 'Čas založení faktury nejde změnit.' using errcode = 'insufficient_privilege';
  end if;

  if current_user in ('authenticated', 'anon') then
    if v_prevodni then
      raise exception 'Převodní značku faktury zapisuje jen úloha převodu.'
        using errcode = 'insufficient_privilege';
    end if;
    if v_stav is distinct from 'dokonceno' then
      raise exception 'Faktury pro tuto firmu nejsou otevřené (stav převodu: %).', coalesce(v_stav, 'nezahájen')
        using errcode = 'insufficient_privilege';
    end if;
    if tg_op = 'INSERT' then
      new.id := gen_random_uuid();
    end if;
  elsif v_prevodni then
    if v_stav is distinct from 'probiha' then
      raise exception 'Převod faktur pro tuto firmu neprobíhá (stav: %) — převodní zápis odmítnut.', coalesce(v_stav, 'nezahájen')
        using errcode = 'insufficient_privilege';
    end if;
  elsif v_stav is distinct from 'dokonceno' then
    -- Během převodu smí úloha jen doplnit kopii přílohy (priloha_cesta)
    -- a cizí klíč vynulovat odkaz na originál, který převod smazal (krok 7).
    if not (v_stav = 'probiha' and tg_op = 'UPDATE'
            and ((to_jsonb(new) - 'priloha_cesta' - 'zmeneno_kdy') = (to_jsonb(old) - 'priloha_cesta' - 'zmeneno_kdy')
                 or (new.duplicita_original is null
                     and (to_jsonb(new) - 'duplicita_original' - 'zmeneno_kdy')
                       = (to_jsonb(old) - 'duplicita_original' - 'zmeneno_kdy')))) then
      raise exception 'Faktury pro tuto firmu nejsou otevřené (stav převodu: %).', coalesce(v_stav, 'nezahájen')
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' then
    -- Čas změny jen při skutečné změně: uložení beze změny nemá v auditu
    -- vypadat jako úprava (app.audit_zmenu píše jen změněné sloupce).
    if v_zmena then
      new.zmeneno_kdy := now();
    else
      new.zmeneno_kdy := old.zmeneno_kdy;
    end if;
  end if;
  return new;
end
$$;
