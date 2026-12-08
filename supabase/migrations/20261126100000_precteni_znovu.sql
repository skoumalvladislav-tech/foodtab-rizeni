-- Finance Fáze 0, krok 8 — fronta „ke kontrole" (542 faktur): nové
-- přečtení přes AI jako NÁVRH, potvrzení člověkem.
--
-- Zadání: docs/finance-faze0-zadani.md, oddíl 3, Krok 8 (zkouška 9).
-- Scénář: supabase/tests/krok118_scenar.sql.
--
-- CO TO DĚLÁ
--   * Faktury ve frontě ke kontrole (stejná definice jako
--     FILTR_KE_KONTROLE v lib/faktury-types.ts: nearchivované, ke_kontrole
--     nebo stav „Nutná ruční kontrola…"), které mají SOUBOR ve Foodtabu
--     (priloha_cesta, nebo odkaz_pdf na evidenci příjmu z e-mailu), jde
--     přečíst znovu modelem Claude. Ostatní („bez souboru", hlavně 537
--     faktur jen s odkazem na OneDrive) se jen spočítají — z OneDrive se
--     nestahuje nic (otázka 101).
--   * Výsledek je jen NÁVRH v public.faktury_navrhy_precteni. Faktura se
--     nemění. Návrh s chybou součtu, nejistým typem nebo jiným důvodem
--     zůstává „ke kontrole" (faktura zůstává ve frontě, člověk vidí proč).
--   * Potvrzení návrhu (app.potvrdit_navrh_precteni, právo faktury.manage
--     za celou firmu) zapíše přečtené údaje do faktury, zruší ke_kontrole
--     a nastaví stav NEJVÝŠ „Ke schválení" — nikdy schválený ani zaplacený.
--     AI nic neschvaluje.
--   * Čtení spouští jen majitel (app.is_owner) jako běh („vzorek" 20
--     faktur, pak „dávka") se stropem počtu a ceny (horní mez) a s limitem
--     za minutu; v jedné firmě běží nejvýš jeden běh.
--
-- PRÁVA A ZÁPIS
--   * Tři nové tabulky: přihlášený jen ČTE (RLS faktury.read za celou
--     firmu), služba jen čte. Zapisují VÝHRADNĚ funkce níž — přímý zápis
--     neprojde nikomu (grant), ani službě.
--   * Funkce pro běh dávky (zabrat, rezervovat, zapsat, zastavit) jsou jen
--     pro service_role: „přečetla AI" se nesmí dát zapsat z prohlížeče.
--     Firmu berou z řádku běhu, nikdy z parametru.
--   * Grant UPDATE na faktury se NEROZŠIŘUJE — zápis do faktury dělá jen
--     potvrzení (security definer, firmu si filtruje samo).
--
-- ZKOUŠKA 11: nad existujícími tabulkami faktury, transakce,
-- platby_faktury, kontakty žádný nový CHECK, NOT NULL ani unikátní index.
-- Nové jsou jen tabulky, funkce, politiky a granty; CHECKy jen nad novými
-- tabulkami. Ostrá data se nemění.
--
-- REDEFINICE (poslední definice v této větvi: 20261125100000, krok 7)
--   * app.faktury_oznacit_duplicitu() — tělo hledání originálu se
--     přesunulo do nové app.faktura_najit_original(), kterou volá i
--     potvrzení návrhu (jedno pravidlo kroku 7 pro vložení i pro faktury
--     doplněné novým přečtením). Chování spouště při vložení je beze změny:
--     stejné zámky ve stejném pořadí, stejné hledání, výjimka = faktura bez
--     označení a varování v logu. Spoušť trg_faktury_oznacit_duplicitu
--     i práva zůstávají.
--
-- Krok 4 (finance.approve, app.smi_schvalit) v této větvi není. Nic tu
-- fakturu neschvaluje, proto tu není ani značka „PO KROKU 4".

-- ---------------------------------------------------------------------
-- 1. Pomocné čisté funkce
-- ---------------------------------------------------------------------

-- Je faktura ve frontě ke kontrole? Stejná definice jako
-- FILTR_KE_KONTROLE a potrebujeKontrolu v lib/faktury-types.ts.
create function app.precteni_ve_fronte(p_archivovano boolean, p_ke_kontrole boolean, p_stav text)
returns boolean
language sql immutable set search_path = ''
as $$
  select not coalesce(p_archivovano, false)
     and (coalesce(p_ke_kontrole, false) or coalesce(p_stav, '') like 'Nutná ruční kontrola%')
$$;

-- Smí nové přečtení fakturu v tomhle stavu přepsat? Jen dosud
-- NESCHVÁLENOU: „Nutná ruční kontrola…" nebo „Ke schválení". Faktura ve
-- frontě může mít ke_kontrole i ve schváleném nebo zaplaceném stavu
-- (převod ze staré databáze kopíruje příznak nezávisle na stavu) —
-- „Ke kontrole úhrady", „Neuhrazeno", „Uhrazeno" a „Částečně uhrazeno"
-- (i bez záznamu platby, zaplacená ve staré databázi), „Odmítnuto",
-- upomínku ani duplicitu potvrzení nepřepíše a zabrání je nečte (čtení
-- by se zaplatilo zbytečně). ROZHODNOUT: (otázka 250)
create function app.precteni_stav_k_prepsani(p_stav text)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_stav, '') like 'Nutná ruční kontrola%' or coalesce(p_stav, '') = 'Ke schválení'
$$;

-- Rozpis DPH v haléřích sedí s částkou k úhradě? Druhá linie za kontrolou
-- v lib/faktury-precteni-kontrola.ts (rozpisSedi — shodu hlídají sdílené
-- příklady PRIKLADY_ROZPISU ve scénáři krok118 a v testu
-- scripts/finance-precteni.test.mjs):
--   * pole 1–10 řádků {sazba, zaklad, dph}, všechno čísla;
--   * sazba jen 0, 12 nebo 21 % (české sazby od 1. 1. 2024);
--   * základ i DPH v celých haléřích, u sazby 0 je DPH 0;
--   * DPH řádku odpovídá základu × sazbě, nejvýš o 1 Kč vedle (sazba
--     přečtená k jinému řádku — 21 % u základu s DPH 12 % — neprojde);
--     ROZHODNOUT: (otázka 241)
--   * součet základů a DPH se od částky liší nejvýš o 1 Kč (100 haléřů).
-- Cokoli jiného (i chyba) = false, nikdy výjimka.
create function app.precteni_rozpis_sedi(p_rozpis jsonb, p_castka bigint)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v_r      jsonb;
  v_sazba  numeric;
  v_zaklad numeric;
  v_dph    numeric;
  v_soucet numeric := 0;
  v_n      integer := 0;
begin
  if p_rozpis is null or p_castka is null or jsonb_typeof(p_rozpis) is distinct from 'array' then
    return false;
  end if;
  for v_r in select e.value from jsonb_array_elements(p_rozpis) e loop
    v_n := v_n + 1;
    if jsonb_typeof(v_r) is distinct from 'object'
       or jsonb_typeof(v_r -> 'sazba') is distinct from 'number'
       or jsonb_typeof(v_r -> 'zaklad') is distinct from 'number'
       or jsonb_typeof(v_r -> 'dph') is distinct from 'number' then
      return false;
    end if;
    v_sazba := (v_r ->> 'sazba')::numeric;
    v_zaklad := (v_r ->> 'zaklad')::numeric;
    v_dph := (v_r ->> 'dph')::numeric;
    if v_sazba not in (0, 12, 21) then
      return false;
    end if;
    if v_zaklad <> trunc(v_zaklad) or v_dph <> trunc(v_dph) then
      return false;
    end if;
    if v_sazba = 0 and v_dph <> 0 then
      return false;
    end if;
    if abs(v_dph - round(v_zaklad * v_sazba / 100)) > 100 then
      return false;
    end if;
    v_soucet := v_soucet + v_zaklad + v_dph;
  end loop;
  return v_n between 1 and 10 and abs(v_soucet - p_castka) <= 100;
exception when others then
  return false;
end
$$;

-- Otisk faktury pro návrh: změní se, když se změní stav, fronta, archiv,
-- duplicita nebo kterýkoli údaj, který potvrzení přepisuje. Návrh
-- přečtený nad jiným otiskem nejde potvrdit (faktura se mezitím změnila).
create function app.precteni_otisk(p_f public.faktury)
returns text
language sql stable set search_path = ''
as $$
  select md5(jsonb_build_array(
    p_f.stav, p_f.ke_kontrole, p_f.archivovano, p_f.duplicita, p_f.duplicita_rozhodnuti,
    p_f.dodavatel, p_f.dodavatel_ico, p_f.cislo_faktury, p_f.variabilni_symbol, p_f.castka_haleru, p_f.mena,
    p_f.datum_vystaveni, p_f.duzp, p_f.splatnost, p_f.ucet_dodavatele)::text)
$$;

-- Cesta k souboru faktury v soukromém kbelíku faktury-prilohy, nebo NULL
-- („bez souboru"):
--   * priloha_cesta TÉHLE firmy ('<firma>/<otisk>.<přípona>' nebo
--     '<firma>/rucne/<uuid>.<přípona>');
--   * jinak odkaz_pdf '…/api/faktury/priloha/<id evidence>' → soubor
--     z evidence příjmu TÉHLE firmy (faktury_prijem.soubor_cesta).
-- Cesta mimo složku firmy, s „..", nebo s jinými znaky = NULL.
-- SECURITY DEFINER: evidenci příjmu čte i za přihlášeného (přehled
-- fronty); firmu filtruje sama (p_tenant), nikomu se nepouští přímo.
create function app.precteni_soubor(p_tenant uuid, p_priloha_cesta text, p_odkaz_pdf text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_m     text[];
  v_cesta text;
begin
  if p_tenant is null then
    return null;
  end if;
  if p_priloha_cesta is not null
     and p_priloha_cesta ~ ('^' || p_tenant::text || '/[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)?$')
     and p_priloha_cesta !~ '(^|/)\.\.?(/|$)' then
    return p_priloha_cesta;
  end if;
  v_m := regexp_match(coalesce(p_odkaz_pdf, ''),
    '/api/faktury/priloha/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if v_m is not null then
    select p.soubor_cesta into v_cesta
      from public.faktury_prijem p
     where p.id = v_m[1]::uuid and p.tenant_id = p_tenant;
    if v_cesta is not null
       and v_cesta ~ ('^' || p_tenant::text || '/[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)?$')
       and v_cesta !~ '(^|/)\.\.?(/|$)' then
      return v_cesta;
    end if;
  end if;
  return null;
end
$$;

revoke all on function app.precteni_ve_fronte(boolean, boolean, text) from public, anon, authenticated, service_role;
revoke all on function app.precteni_stav_k_prepsani(text) from public, anon, authenticated, service_role;
revoke all on function app.precteni_rozpis_sedi(jsonb, bigint) from public, anon, authenticated, service_role;
revoke all on function app.precteni_otisk(public.faktury) from public, anon, authenticated, service_role;
revoke all on function app.precteni_soubor(uuid, text, text) from public, anon, authenticated, service_role;
-- CHECK nad návrhy volá precteni_rozpis_sedi — zapisují je jen funkce
-- s právy vlastníka, ale omezení se vyhodnocuje i při úpravě řádku.
grant execute on function app.precteni_rozpis_sedi(jsonb, bigint) to authenticated, service_role;


-- ---------------------------------------------------------------------
-- 2. Tabulky
-- ---------------------------------------------------------------------

-- Běh čtení: vzorek (20 faktur) nebo dávka. Jeden běžící běh na firmu.
create table public.faktury_precteni_behy (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references public.tenants (id) on delete cascade,
  druh                  text not null,
  stav                  text not null default 'bezi',
  duvod_zastaveni       text,
  max_pocet             integer not null,
  strop_mikro_usd       bigint not null,
  za_minutu             integer not null,
  zabrano               integer not null default 0,
  precteno              integer not null default 0,
  navrhu                integer not null default 0,
  ke_kontrole           integer not null default 0,
  chyb                  integer not null default 0,
  preskoceno            integer not null default 0,
  chyby_po_sobe         integer not null default 0,
  odhad_mikro_usd       bigint not null default 0,
  skutecne_mikro_usd    bigint not null default 0,
  tokeny_vstup          bigint not null default 0,
  tokeny_vystup         bigint not null default 0,
  spustil               uuid,
  spusteno_kdy          timestamptz not null default now(),
  posledni_zabrani_kdy  timestamptz,
  skonceno_kdy          timestamptz,
  constraint faktury_precteni_behy_firma_id unique (tenant_id, id),
  constraint faktury_precteni_behy_druh check (druh in ('vzorek', 'davka')),
  constraint faktury_precteni_behy_stav check (stav in ('bezi', 'dokonceno', 'zastaveno')),
  constraint faktury_precteni_behy_konec check ((stav = 'bezi') = (skonceno_kdy is null)),
  constraint faktury_precteni_behy_max_pocet check (max_pocet between 1 and 1000),
  constraint faktury_precteni_behy_strop check (strop_mikro_usd between 1 and 250000000),
  constraint faktury_precteni_behy_za_minutu check (za_minutu between 1 and 30),
  constraint faktury_precteni_behy_duvod check (duvod_zastaveni is null or char_length(duvod_zastaveni) <= 500),
  constraint faktury_precteni_behy_pocty check (zabrano between 0 and max_pocet and precteno >= 0 and navrhu >= 0
                                                and ke_kontrole >= 0 and chyb >= 0 and preskoceno >= 0 and chyby_po_sobe >= 0),
  constraint faktury_precteni_behy_rozpocet check (odhad_mikro_usd between 0 and strop_mikro_usd and skutecne_mikro_usd >= 0)
);

comment on table public.faktury_precteni_behy is
  'Finance Fáze 0, krok 8: běh nového přečtení faktur z fronty ke kontrole (vzorek / dávka). '
  'Spouští jen majitel (precteni_zalozit_beh), zapisují jen funkce; odhad_mikro_usd je součet '
  'horních mezí započítaných dokladů (rezervace před každým voláním AI) a nepřekročí strop; '
  'skutecne_mikro_usd je skutečná cena — kdyby doklad stál víc než jeho rezervace, nebo skutečná '
  'cena dosáhla stropu, čtení se hned zastaví.';

-- Zámek proti souběhu: v jedné firmě běží nejvýš jeden běh.
create unique index faktury_precteni_behy_jeden_bezi on public.faktury_precteni_behy (tenant_id) where stav = 'bezi';
create index faktury_precteni_behy_firma on public.faktury_precteni_behy (tenant_id, spusteno_kdy desc);

-- Položka běhu: jedna faktura v jednom běhu.
create table public.faktury_precteni_polozky (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null,
  beh                    uuid not null,
  faktura                uuid not null,
  stav                   text not null default 'zabrano',
  odhad_horni_mikro_usd  bigint not null default 0,
  skutecne_mikro_usd     bigint,
  duvod                  text,
  zabrano_kdy            timestamptz not null default now(),
  hotovo_kdy             timestamptz,
  constraint faktury_precteni_polozky_beh_fk foreign key (tenant_id, beh)
    references public.faktury_precteni_behy (tenant_id, id) on delete cascade,
  constraint faktury_precteni_polozky_faktura_fk foreign key (tenant_id, faktura)
    references public.faktury (tenant_id, id) on delete cascade,
  constraint faktury_precteni_polozky_jednou unique (beh, faktura),
  constraint faktury_precteni_polozky_stav check (stav in ('zabrano', 'navrh', 'ke_kontrole', 'chyba', 'preskoceno')),
  constraint faktury_precteni_polozky_duvod check (duvod is null or char_length(duvod) <= 500),
  constraint faktury_precteni_polozky_cena check (odhad_horni_mikro_usd >= 0 and (skutecne_mikro_usd is null or skutecne_mikro_usd >= 0))
);

comment on table public.faktury_precteni_polozky is
  'Krok 8: která faktura se v kterém běhu četla a jak to dopadlo. Faktura, která tu má '
  'řádek, se znovu automaticky nečte (otázka 243).';

create index faktury_precteni_polozky_faktura on public.faktury_precteni_polozky (tenant_id, faktura);

-- Návrh z nového přečtení. Faktura se nemění, dokud ho člověk nepotvrdí.
create table public.faktury_navrhy_precteni (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null,
  faktura            uuid not null,
  beh                uuid,
  stav               text not null,
  typ_dokladu        text,
  jistota_typu       text,
  dodavatel          text,
  dodavatel_ico      text,
  odberatel          text,
  odberatel_ico      text,
  cislo_faktury      text,
  variabilni_symbol  text,
  castka_haleru      bigint,
  mena               text,
  datum_vystaveni    date,
  duzp               date,
  splatnost          date,
  ucet_dodavatele    text,
  rozpis_dph         jsonb not null default '[]'::jsonb,
  duvody             text[] not null default '{}',
  poznamky           text[] not null default '{}',
  faktura_stav       text,
  faktura_otisk      text not null,
  model              text,
  verze              text,
  tokeny_vstup       integer,
  tokeny_vystup      integer,
  vytvoreno_kdy      timestamptz not null default now(),
  vyrizeno_kdy       timestamptz,
  vyridil            uuid,
  constraint faktury_navrhy_precteni_firma_id unique (tenant_id, id),
  constraint faktury_navrhy_precteni_faktura_fk foreign key (tenant_id, faktura)
    references public.faktury (tenant_id, id) on delete cascade,
  constraint faktury_navrhy_precteni_beh_fk foreign key (tenant_id, beh)
    references public.faktury_precteni_behy (tenant_id, id) on delete set null (beh),
  constraint faktury_navrhy_precteni_stav check (stav in ('navrh', 'ke_kontrole', 'pouzity', 'nahrazeny', 'zamitnuty')),
  constraint faktury_navrhy_precteni_vyrizeni check ((stav in ('pouzity', 'zamitnuty')) = (vyrizeno_kdy is not null)),
  constraint faktury_navrhy_precteni_texty check (
    char_length(coalesce(dodavatel, '')) <= 255 and char_length(coalesce(odberatel, '')) <= 255
    and char_length(coalesce(dodavatel_ico, '')) <= 20 and char_length(coalesce(odberatel_ico, '')) <= 20
    and char_length(coalesce(cislo_faktury, '')) <= 64 and char_length(coalesce(variabilni_symbol, '')) <= 10
    and char_length(coalesce(mena, '')) <= 3 and char_length(coalesce(ucet_dodavatele, '')) <= 64
    and cardinality(duvody) <= 30 and cardinality(poznamky) <= 30),
  constraint faktury_navrhy_precteni_castka check (castka_haleru is null or castka_haleru between -2147483648 and 2147483647),
  -- Návrh k potvrzení (stav 'navrh') má vždy kladnou částku, měnu,
  -- název dodavatele, číslo faktury, žádný důvod ke kontrole a rozpis DPH,
  -- který sedí. Třetí linie za kontrolou v TS a za public.precteni_zapsat.
  -- Bez čísla by potvrzená faktura prošla mimo pravidlo duplicit kroku 7
  -- (podle údajů hledá jen s číslem). ROZHODNOUT: (otázka 259)
  constraint faktury_navrhy_precteni_navrh_sedi check (
    stav <> 'navrh'
    or (castka_haleru between 1 and 2147483647
        and mena is not null
        and nullif(btrim(coalesce(dodavatel, '')), '') is not null
        and nullif(btrim(coalesce(cislo_faktury, '')), '') is not null
        and cardinality(duvody) = 0
        and app.precteni_rozpis_sedi(rozpis_dph, castka_haleru)))
);

comment on table public.faktury_navrhy_precteni is
  'Krok 8: údaje z nového přečtení faktury přes AI. navrh = jde potvrdit (potvrdit_navrh_precteni), '
  'ke_kontrole = má důvody, faktura zůstává ve frontě. Faktura se mění jen potvrzením.';

-- Nejvýš jeden otevřený návrh na fakturu.
create unique index faktury_navrhy_precteni_otevreny on public.faktury_navrhy_precteni (tenant_id, faktura)
  where stav in ('navrh', 'ke_kontrole');
create index faktury_navrhy_precteni_firma on public.faktury_navrhy_precteni (tenant_id, stav, vytvoreno_kdy desc);

alter table public.faktury_precteni_behy enable row level security;
alter table public.faktury_precteni_polozky enable row level security;
alter table public.faktury_navrhy_precteni enable row level security;

-- Čtení jako faktury (za celou firmu). Zápis jen funkce — přihlášený ani
-- služba grant na zápis nemají.
create policy faktury_precteni_behy_select on public.faktury_precteni_behy for select to authenticated
  using (tenant_id in (select app.firmy_s_pristupem('faktury.read')));
create policy faktury_precteni_polozky_select on public.faktury_precteni_polozky for select to authenticated
  using (tenant_id in (select app.firmy_s_pristupem('faktury.read')));
create policy faktury_navrhy_precteni_select on public.faktury_navrhy_precteni for select to authenticated
  using (tenant_id in (select app.firmy_s_pristupem('faktury.read')));

revoke all on public.faktury_precteni_behy from anon, authenticated, service_role;
revoke all on public.faktury_precteni_polozky from anon, authenticated, service_role;
revoke all on public.faktury_navrhy_precteni from anon, authenticated, service_role;
grant select on public.faktury_precteni_behy to authenticated, service_role;
grant select on public.faktury_precteni_polozky to authenticated, service_role;
grant select on public.faktury_navrhy_precteni to authenticated, service_role;


-- ---------------------------------------------------------------------
-- 3. Jedno pravidlo duplicity (krok 7) pro vložení i potvrzení
-- ---------------------------------------------------------------------

-- Originál, jehož (možnou) duplicitou faktura s danými údaji je, a podle
-- čeho ('soubor' / 'udaje'); obojí NULL = žádný. Doslova tělo spouště
-- app.faktury_oznacit_duplicitu z kroku 7 (zámky, hledání souborem, pak
-- údaji, přednost faktuře, která sama duplicitou není, odkaz na originál
-- shody). Navíc jen vyloučení p_faktura a faktur, které na ni samy
-- odkazují jako na originál — při vložení na novou fakturu neodkazuje nikdo
-- a sama v tabulce ještě není, takže se tím pro spoušť nic nemění; při
-- potvrzení návrhu (faktura už v tabulce je) by jinak našla sama sebe.
-- VOLATILE: bere zámky, každý dotaz vidí nový snímek (souběh viz krok 7).
-- Chyby nepolyká — spoušť je polyká sama, potvrzení se při chybě vrátí.
create function app.faktura_najit_original(
  p_tenant uuid, p_faktura uuid, p_priloha_cesta text, p_odkaz_pdf text, p_cislo text, p_castka integer,
  p_mena text, p_datum date, p_dodavatel_id uuid, p_dodavatel_ico text, p_dodavatel text,
  out original uuid, out shoda text)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_otisk    text;
  v_cislo    text;
  v_evidence text[];
  v_id       uuid;
  v_orig     uuid;
  v_orig_jak text;
  v_dup      text;
begin
  original := null;
  shoda := null;
  v_otisk := app.faktura_otisk_souboru(p_tenant, p_priloha_cesta, p_odkaz_pdf);
  v_cislo := app.faktura_cislo_klic(p_cislo);
  -- Zámky v pevném pořadí: soubor, pak číslo.
  if v_otisk is not null then
    perform pg_advisory_xact_lock(hashtextextended('faktury.duplicita.soubor:' || p_tenant::text || ':' || v_otisk, 0));
  end if;
  if v_cislo is not null and coalesce(p_castka, 0) <> 0 then
    perform pg_advisory_xact_lock(hashtextextended('faktury.duplicita.cislo:' || p_tenant::text || ':' || v_cislo, 0));
  end if;

  if v_otisk is not null then
    select coalesce(array_agg(p.id::text), '{}') into v_evidence
      from public.faktury_prijem p
     where p.tenant_id = p_tenant and p.priloha_hash = v_otisk;

    select f.id, f.duplicita_original, f.duplicita_shoda, app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav)
      into v_id, v_orig, v_orig_jak, v_dup
      from public.faktury f
     where f.tenant_id = p_tenant
       and f.id is distinct from p_faktura
       and f.duplicita_original is distinct from p_faktura
       and (f.priloha_cesta like p_tenant::text || '/' || v_otisk || '.%'
            or substring(f.odkaz_pdf from '/api/faktury/priloha/([0-9a-f-]{36})$') = any (v_evidence))
     order by app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav) is not null,
              f.vytvoreno_kdy, f.id
     limit 1;
    if v_id is not null then
      shoda := 'soubor';
    end if;
  end if;

  if v_id is null and v_cislo is not null and coalesce(p_castka, 0) <> 0 then
    select k.id, k.duplicita_original, k.duplicita_shoda, k.dup
      into v_id, v_orig, v_orig_jak, v_dup
      from (select f.id, f.duplicita_original, f.duplicita_shoda, f.vytvoreno_kdy, f.dodavatel_id, f.dodavatel_ico, f.dodavatel,
                   app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav) as dup
              from public.faktury f
             where f.tenant_id = p_tenant
               and f.id is distinct from p_faktura
               and f.duplicita_original is distinct from p_faktura
               and app.faktura_cislo_klic(f.cislo_faktury) = v_cislo
               and f.castka_haleru = p_castka
               and app.mena_nebo_czk(f.mena) = app.mena_nebo_czk(p_mena)
               and f.datum_vystaveni is not distinct from p_datum
            offset 0) k
     where app.faktura_stejny_dodavatel(p_tenant, p_dodavatel_id, p_dodavatel_ico, p_dodavatel,
                                        k.dodavatel_id, k.dodavatel_ico, k.dodavatel)
     order by k.dup is not null, k.vytvoreno_kdy, k.id
     limit 1;
    if v_id is not null then
      shoda := 'udaje';
    end if;
  end if;

  if v_id is not null then
    original := case when v_dup is not null and v_orig is not null and v_orig_jak is not null then v_orig else v_id end;
  end if;
  -- Kruh přes odkaz (kopie téže faktury, jejíž originál je zase ona) se
  -- nepočítá.
  if original is not distinct from p_faktura then
    original := null;
    shoda := null;
  end if;
  if original is null then
    shoda := null;
  end if;
end
$$;

revoke all on function app.faktura_najit_original(uuid, uuid, text, text, text, integer, text, date, uuid, text, text)
  from public, anon, authenticated, service_role;

-- REDEFINICE spouště z 20261125100000 (krok 7) — viz hlavička. Stejné
-- jméno, stejná spoušť, stejné chování; hledání je v
-- app.faktura_najit_original (jedno pravidlo i pro potvrzení návrhu).
create or replace function app.faktury_oznacit_duplicitu()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_original uuid;
  v_shoda    text;
begin
  if new.prevedeno_kdy is not null then
    return new;
  end if;

  begin
    select o.original, o.shoda into v_original, v_shoda
      from app.faktura_najit_original(new.tenant_id, new.id, new.priloha_cesta, new.odkaz_pdf, new.cislo_faktury,
                                      new.castka_haleru, new.mena, new.datum_vystaveni, new.dodavatel_id,
                                      new.dodavatel_ico, new.dodavatel) o;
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


-- ---------------------------------------------------------------------
-- 4. Přehled fronty (přihlášený, faktury.read za celou firmu)
-- ---------------------------------------------------------------------

-- Kolik faktur je ve frontě, kolik z nich má soubor ve Foodtabu, kolik
-- jen odkaz na OneDrive, kolik jde ještě přečíst (soubor, nečtená, bez
-- duplicity, bez platby a dosud neschválená — ostatní by potvrzení stejně
-- odmítlo, app.precteni_stav_k_prepsani).
create function app.precteni_prehled(p_tenant uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  if p_tenant is null or not coalesce(app.has_access(p_tenant, 'faktury.read', null), false) then
    raise exception 'Přehled fronty vidí ten, kdo má právo „Vidět přijaté faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  select jsonb_build_object(
           've_fronte', count(*),
           'se_souborem', count(*) filter (where x.soubor is not null),
           'bez_souboru', count(*) filter (where x.soubor is null),
           'jen_onedrive', count(*) filter (where x.soubor is null and nullif(btrim(coalesce(x.odkaz_onedrive, '')), '') is not null),
           'k_precteni', count(*) filter (where x.soubor is not null and x.ctena = false and x.blokovana = false),
           'uz_ctene', count(*) filter (where x.soubor is not null and x.ctena),
           'blokovane', count(*) filter (where x.soubor is not null and x.ctena = false and x.blokovana))
    into v
    from (select f.odkaz_onedrive,
                 app.precteni_soubor(f.tenant_id, f.priloha_cesta, f.odkaz_pdf) as soubor,
                 exists (select 1 from public.faktury_precteni_polozky p
                          where p.tenant_id = f.tenant_id and p.faktura = f.id) as ctena,
                 (app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav) is not null
                  or not app.precteni_stav_k_prepsani(f.stav)
                  or exists (select 1 from public.platby_faktury pf
                              where pf.tenant_id = f.tenant_id and pf.faktura = f.id and pf.stav = 'potvrzeno')
                  or exists (select 1 from public.faktury_rucni_uhrady r
                              where r.tenant_id = f.tenant_id and r.faktura = f.id and r.zruseno_kdy is null)) as blokovana
            from public.faktury f
           where f.tenant_id = p_tenant
             and app.precteni_ve_fronte(f.archivovano, f.ke_kontrole, f.stav)) x;
  return v;
end
$$;

revoke all on function app.precteni_prehled(uuid) from public, anon, authenticated, service_role;
grant execute on function app.precteni_prehled(uuid) to authenticated;

create function public.precteni_prehled(p_tenant uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select app.precteni_prehled(p_tenant) $$;

revoke all on function public.precteni_prehled(uuid) from public, anon, authenticated, service_role;
grant execute on function public.precteni_prehled(uuid) to authenticated;

-- Nepřečtené doklady, které jsou POŘÁD ve frontě: položka čtení skončila
-- chybou nebo se přeskočila a faktura je dál ve frontě
-- (app.precteni_ve_fronte — stejná definice jako všude v kroku 8).
-- Faktura, kterou mezitím někdo vyřídil (archiv, odmítnutí, Ke schválení),
-- tu už není, i když její položka zůstává (otázka 243). Vrací skutečný
-- počet a nejnovější položky (nejvýš p_limit, 1–200) s id faktury
-- a důvodem.
create function app.precteni_neprectene(p_tenant uuid, p_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_pocet   bigint;
  v_polozky jsonb;
begin
  if p_tenant is null or not coalesce(app.has_access(p_tenant, 'faktury.read', null), false) then
    raise exception 'Nepřečtené doklady vidí ten, kdo má právo „Vidět přijaté faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  with ve_fronte as (
    select p.id, p.faktura, p.stav, p.duvod, p.hotovo_kdy
      from public.faktury_precteni_polozky p
      join public.faktury f on f.id = p.faktura and f.tenant_id = p.tenant_id
     where p.tenant_id = p_tenant
       and p.stav in ('chyba', 'preskoceno')
       and app.precteni_ve_fronte(f.archivovano, f.ke_kontrole, f.stav)
  )
  select (select count(*) from ve_fronte),
         coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'faktura', x.faktura, 'stav', x.stav,
                                                        'duvod', x.duvod, 'hotovo_kdy', x.hotovo_kdy)
                                    order by x.hotovo_kdy desc nulls last, x.id)
                     from (select * from ve_fronte order by hotovo_kdy desc nulls last, id
                           limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb)
    into v_pocet, v_polozky;
  return jsonb_build_object('pocet', v_pocet, 'polozky', v_polozky);
end
$$;

revoke all on function app.precteni_neprectene(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function app.precteni_neprectene(uuid, integer) to authenticated;

create function public.precteni_neprectene(p_tenant uuid, p_limit integer default 50)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select app.precteni_neprectene(p_tenant, p_limit) $$;

revoke all on function public.precteni_neprectene(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.precteni_neprectene(uuid, integer) to authenticated;


-- ---------------------------------------------------------------------
-- 5. Běh: založení a zastavení (přihlášený)
-- ---------------------------------------------------------------------

-- Nedokončené čtení: položka běhu „zabráno", ke které do 10 minut
-- nepřišel výsledek (kolo spadlo mezi zabráním a zápisem, vypršel čas
-- stránky, výpadek sítě). Kolo trvá nejvýš minutu, takže po 10 minutách
-- už nic nepřijde. Z položky se stane „chyba" s důvodem a započítá se do
-- chyb běhu i do chyb po sobě (tři po sobě běh zastaví — zabrání).
-- Faktura se automaticky znovu nečte (AI se mohla zaplatit) a zůstává ve
-- frontě; důvod je u položky. ROZHODNOUT: (otázka 257)
-- Zámky jako zápis výsledku: řádek běhu, pak jeho položky. Vrací počet.
create function app.precteni_nedokoncene(p_beh uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_n integer;
begin
  perform 1 from public.faktury_precteni_behy b where b.id = p_beh for update;
  update public.faktury_precteni_polozky p
     set stav = 'chyba', hotovo_kdy = now(),
         duvod = 'Čtení se nedokončilo (kolo spadlo nebo vypršel čas) — doklad se automaticky znovu nečte, zkontrolujte ho ručně.'
   where p.beh = p_beh and p.stav = 'zabrano' and p.zabrano_kdy < clock_timestamp() - interval '10 minutes';
  get diagnostics v_n = row_count;
  if v_n > 0 then
    update public.faktury_precteni_behy
       set chyb = chyb + v_n, chyby_po_sobe = chyby_po_sobe + v_n
     where id = p_beh;
  end if;
  return v_n;
end
$$;

revoke all on function app.precteni_nedokoncene(uuid) from public, anon, authenticated, service_role;

-- Založí běh. Jen MAJITEL firmy (app.is_owner) — čtení stojí peníze za AI
-- (otázka 251). Vzorek má nejvýš 20 faktur (méně, když jich méně jde
-- přečíst — p_max_pocet je počet, se kterým člověk souhlasil); dávka jde
-- až po dokončeném vzorku (ROZHODNOUT: (otázka 247)). Strop ceny je z horní
-- meze (appka ho spočítá a ukáže před potvrzením), limity viz CHECKy
-- tabulky (otázka 248). Nedokončená čtení starších běhů firmy se tu
-- uzavřou jako chyba (app.precteni_nedokoncene).
-- Souběh: zámek firmy, pak kontrola běžícího běhu; unikátní index je
-- poslední pojistka.
create function app.precteni_zalozit_beh(p_tenant uuid, p_druh text, p_max_pocet integer,
                                         p_strop_mikro_usd bigint, p_za_minutu integer)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_autor uuid := (select pr.user_id from public.profiles pr where pr.user_id = (select auth.uid()));
  v_pocet integer;
  v_id    uuid;
  v_stary uuid;
begin
  if p_tenant is null or not coalesce(app.is_owner(p_tenant), false) then
    raise exception 'Přečíst faktury znovu přes AI může spustit jen majitel firmy — čtení stojí peníze.'
      using errcode = 'insufficient_privilege';
  end if;
  if app.faktury_stav_prevodu(p_tenant) is distinct from 'dokonceno' then
    raise exception 'Faktury pro tuto firmu nejsou otevřené.' using errcode = 'insufficient_privilege';
  end if;
  if p_druh is null or p_druh not in ('vzorek', 'davka') then
    raise exception 'Neplatný druh čtení — jen vzorek, nebo dávka.' using errcode = 'check_violation';
  end if;
  -- least() by NULL přeskočilo — bez počtu se nezakládá nic.
  v_pocet := case when p_max_pocet is null then null
                  when p_druh = 'vzorek' then least(20, p_max_pocet)
                  else p_max_pocet end;
  if v_pocet is null or v_pocet not between 1 and 1000 then
    raise exception 'Počet faktur v dávce musí být 1 až 1000.' using errcode = 'check_violation';
  end if;
  if p_strop_mikro_usd is null or p_strop_mikro_usd not between 1 and 250000000 then
    raise exception 'Strop ceny musí být kladný a nejvýš 250 USD.' using errcode = 'check_violation';
  end if;
  if p_za_minutu is null or p_za_minutu not between 1 and 30 then
    raise exception 'Faktur za minutu musí být 1 až 30.' using errcode = 'check_violation';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('faktury.precteni.beh:' || p_tenant::text, 0));
  if exists (select 1 from public.faktury_precteni_behy b where b.tenant_id = p_tenant and b.stav = 'bezi') then
    raise exception 'Už běží jiné čtení — počkejte, až doběhne, nebo ho zastavte.' using errcode = 'check_violation';
  end if;
  if p_druh = 'davka' and not exists (select 1 from public.faktury_precteni_behy b
                                       where b.tenant_id = p_tenant and b.druh = 'vzorek' and b.stav = 'dokonceno') then
    raise exception 'Nejdřív přečtěte vzorek 20 faktur a zkontrolujte výsledky — dávka jde až po dokončeném vzorku.'
      using errcode = 'check_violation';
  end if;
  for v_stary in
    select b.id from public.faktury_precteni_behy b
     where b.tenant_id = p_tenant and b.stav <> 'bezi'
       and exists (select 1 from public.faktury_precteni_polozky p where p.beh = b.id and p.stav = 'zabrano')
     order by b.id
  loop
    perform app.precteni_nedokoncene(v_stary);
  end loop;

  insert into public.faktury_precteni_behy (tenant_id, druh, max_pocet, strop_mikro_usd, za_minutu, spustil)
  values (p_tenant, p_druh, v_pocet, p_strop_mikro_usd, p_za_minutu, v_autor)
  returning id into v_id;

  perform app.audit(p_tenant, 'faktury.precteni_spusteno', 'faktury_precteni_beh', v_id::text, null, null,
                    jsonb_build_object('druh', p_druh, 'max_pocet', v_pocet, 'strop_mikro_usd', p_strop_mikro_usd,
                                       'za_minutu', p_za_minutu));
  return v_id;
end
$$;

revoke all on function app.precteni_zalozit_beh(uuid, text, integer, bigint, integer) from public, anon, authenticated, service_role;
grant execute on function app.precteni_zalozit_beh(uuid, text, integer, bigint, integer) to authenticated;

create function public.precteni_zalozit_beh(p_tenant uuid, p_druh text, p_max_pocet integer,
                                            p_strop_mikro_usd bigint, p_za_minutu integer)
returns uuid
language sql volatile security invoker set search_path = ''
as $$ select app.precteni_zalozit_beh(p_tenant, p_druh, p_max_pocet, p_strop_mikro_usd, p_za_minutu) $$;

revoke all on function public.precteni_zalozit_beh(uuid, text, integer, bigint, integer) from public, anon, authenticated, service_role;
grant execute on function public.precteni_zalozit_beh(uuid, text, integer, bigint, integer) to authenticated;

-- Zastavit smí majitel i správce faktur (zastavení jen šetří peníze).
-- Výsledky dokladů, které AI už čte, se ještě zapíšou.
create function app.precteni_zastavit_beh(p_tenant uuid, p_beh uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_tenant is null
     or not (coalesce(app.is_owner(p_tenant), false) or coalesce(app.has_access(p_tenant, 'faktury.manage', null), false)) then
    raise exception 'Zastavit čtení smí majitel nebo ten, kdo má právo „Zadávat, schvalovat a mazat faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  update public.faktury_precteni_behy
     set stav = 'zastaveno', duvod_zastaveni = 'Zastaveno ručně.', skonceno_kdy = now()
   where id = p_beh and tenant_id = p_tenant and stav = 'bezi';
  if not found then
    raise exception 'Tohle čtení už neběží.' using errcode = 'check_violation';
  end if;
  perform app.audit(p_tenant, 'faktury.precteni_zastaveno', 'faktury_precteni_beh', p_beh::text, null, null,
                    jsonb_build_object('duvod', 'Zastaveno ručně.'));
end
$$;

revoke all on function app.precteni_zastavit_beh(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.precteni_zastavit_beh(uuid, uuid) to authenticated;

create function public.precteni_zastavit_beh(p_tenant uuid, p_beh uuid)
returns void
language sql volatile security invoker set search_path = ''
as $$ select app.precteni_zastavit_beh(p_tenant, p_beh) $$;

revoke all on function public.precteni_zastavit_beh(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.precteni_zastavit_beh(uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 6. Běh: zabrání, rezervace ceny, zápis výsledku (jen služba)
-- ---------------------------------------------------------------------

-- Další faktura k přečtení. Vrací jsonb:
--   {"vysledek":"faktura","faktura":…,"soubor":…}  — přečíst;
--   {"vysledek":"cekat","cekat_ms":…}              — limit za minutu;
--   {"vysledek":"konec","duvod":…}                 — běh neběží nebo skončil.
-- Bere jen faktury firmy BĚHU ve frontě ke kontrole, se souborem, bez
-- (možné) duplicity, bez platby a dosud neschválené
-- (app.precteni_stav_k_prepsani) — potvrzení by ostatní odmítlo a čtení by
-- bylo zaplacené zbytečně — a takové, které ještě v žádném běhu nebyly
-- (ROZHODNOUT: (otázka 243)). Nejstarší první (ROZHODNOUT: (otázka 247)). Běh skončí sám, když dojde
-- počet nebo faktury. Nejdřív uzavře nedokončená čtení běhu
-- (app.precteni_nedokoncene) — tři chyby po sobě běh zastaví.
create function public.precteni_zabrat(p_beh uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_b      record;
  v_odstup interval;
  v_id     uuid;
  v_soubor text;
begin
  select * into v_b from public.faktury_precteni_behy b where b.id = p_beh for update;
  if not found then
    return jsonb_build_object('vysledek', 'konec', 'duvod', 'Běh neexistuje.');
  end if;
  if app.precteni_nedokoncene(p_beh) > 0 then
    update public.faktury_precteni_behy
       set stav = 'zastaveno', skonceno_kdy = now(),
           duvod_zastaveni = 'Tři chyby čtení po sobě — čtení se zastavilo. Poslední: čtení dokladu se nedokončilo.'
     where id = p_beh and stav = 'bezi' and chyby_po_sobe >= 3;
    select * into v_b from public.faktury_precteni_behy b where b.id = p_beh;
  end if;
  if v_b.stav <> 'bezi' then
    return jsonb_build_object('vysledek', 'konec', 'duvod', coalesce(v_b.duvod_zastaveni, 'Čtení skončilo.'));
  end if;
  if app.faktury_stav_prevodu(v_b.tenant_id) is distinct from 'dokonceno' then
    update public.faktury_precteni_behy
       set stav = 'zastaveno', duvod_zastaveni = 'Faktury pro tuto firmu nejsou otevřené.', skonceno_kdy = now()
     where id = p_beh;
    return jsonb_build_object('vysledek', 'konec', 'duvod', 'Faktury pro tuto firmu nejsou otevřené.');
  end if;
  if v_b.zabrano >= v_b.max_pocet then
    update public.faktury_precteni_behy set stav = 'dokonceno', skonceno_kdy = now() where id = p_beh;
    return jsonb_build_object('vysledek', 'konec', 'duvod', 'Přečten celý počet faktur.');
  end if;
  v_odstup := make_interval(secs => 60.0 / v_b.za_minutu);
  if v_b.posledni_zabrani_kdy is not null and clock_timestamp() < v_b.posledni_zabrani_kdy + v_odstup then
    return jsonb_build_object('vysledek', 'cekat',
      'cekat_ms', greatest(1, ceil(extract(epoch from (v_b.posledni_zabrani_kdy + v_odstup - clock_timestamp())) * 1000))::integer);
  end if;

  select x.id, x.soubor into v_id, v_soubor
    from (select f.id, f.vytvoreno_kdy, app.precteni_soubor(f.tenant_id, f.priloha_cesta, f.odkaz_pdf) as soubor
            from public.faktury f
           where f.tenant_id = v_b.tenant_id
             and app.precteni_ve_fronte(f.archivovano, f.ke_kontrole, f.stav)
             and app.precteni_stav_k_prepsani(f.stav)
             and app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav) is null
             and not exists (select 1 from public.faktury_precteni_polozky p
                              where p.tenant_id = f.tenant_id and p.faktura = f.id)
             and not exists (select 1 from public.platby_faktury pf
                              where pf.tenant_id = f.tenant_id and pf.faktura = f.id and pf.stav = 'potvrzeno')
             and not exists (select 1 from public.faktury_rucni_uhrady r
                              where r.tenant_id = f.tenant_id and r.faktura = f.id and r.zruseno_kdy is null)
          offset 0) x
   where x.soubor is not null
   order by x.vytvoreno_kdy, x.id
   limit 1;
  if v_id is null then
    update public.faktury_precteni_behy set stav = 'dokonceno', skonceno_kdy = now() where id = p_beh;
    return jsonb_build_object('vysledek', 'konec', 'duvod', 'Ve frontě už není žádná faktura se souborem k přečtení.');
  end if;

  insert into public.faktury_precteni_polozky (tenant_id, beh, faktura) values (v_b.tenant_id, p_beh, v_id);
  update public.faktury_precteni_behy
     set zabrano = zabrano + 1, posledni_zabrani_kdy = clock_timestamp()
   where id = p_beh;
  return jsonb_build_object('vysledek', 'faktura', 'faktura', v_id, 'soubor', v_soubor);
end
$$;

revoke all on function public.precteni_zabrat(uuid) from public, anon, authenticated, service_role;
grant execute on function public.precteni_zabrat(uuid) to service_role;

-- Započítá horní mez ceny dokladu PŘED voláním AI. Vejde-li se do stropu,
-- vrací true. Nevejde-li se, běh se zastaví („došel rozpočet"), položka
-- se smaže (faktura zůstane k přečtení příště) a vrací false — AI se
-- nevolá. Se stropem se porovnává větší z rezervací a skutečné ceny:
-- doklad, který by stál víc, než se pro něj rezervovalo, běh zastaví už
-- při zápisu (public.precteni_zapsat) — strop tak může přerůst nejvýš
-- o tenhle jeden doklad.
create function public.precteni_rezervovat(p_beh uuid, p_faktura uuid, p_horni_mikro_usd bigint)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_b record;
begin
  select * into v_b from public.faktury_precteni_behy b where b.id = p_beh for update;
  if not found then
    raise exception 'Běh neexistuje.' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.faktury_precteni_polozky p
                  where p.tenant_id = v_b.tenant_id and p.beh = p_beh and p.faktura = p_faktura and p.stav = 'zabrano') then
    raise exception 'Faktura v tomhle běhu není zabraná.' using errcode = 'check_violation';
  end if;
  if p_horni_mikro_usd is null or p_horni_mikro_usd not between 1 and 50000000 then
    raise exception 'Neplatná horní mez ceny dokladu.' using errcode = 'check_violation';
  end if;
  if v_b.stav <> 'bezi' then
    delete from public.faktury_precteni_polozky p where p.tenant_id = v_b.tenant_id and p.beh = p_beh and p.faktura = p_faktura;
    update public.faktury_precteni_behy set zabrano = greatest(zabrano - 1, 0) where id = p_beh;
    return false;
  end if;
  if greatest(v_b.odhad_mikro_usd, v_b.skutecne_mikro_usd) + p_horni_mikro_usd > v_b.strop_mikro_usd then
    delete from public.faktury_precteni_polozky p where p.tenant_id = v_b.tenant_id and p.beh = p_beh and p.faktura = p_faktura;
    update public.faktury_precteni_behy
       set zabrano = greatest(zabrano - 1, 0), stav = 'zastaveno', skonceno_kdy = now(),
           duvod_zastaveni = format('Došel rozpočet: další doklad by mohl stát až %s USD, z rozpočtu %s USD zbývá %s USD.',
                                    to_char(p_horni_mikro_usd / 1000000.0, 'FM999990.00'),
                                    to_char(v_b.strop_mikro_usd / 1000000.0, 'FM999990.00'),
                                    to_char(greatest(0, v_b.strop_mikro_usd - greatest(v_b.odhad_mikro_usd, v_b.skutecne_mikro_usd))
                                            / 1000000.0, 'FM999990.00'))
     where id = p_beh;
    return false;
  end if;
  update public.faktury_precteni_behy set odhad_mikro_usd = odhad_mikro_usd + p_horni_mikro_usd where id = p_beh;
  update public.faktury_precteni_polozky p set odhad_horni_mikro_usd = p_horni_mikro_usd
   where p.tenant_id = v_b.tenant_id and p.beh = p_beh and p.faktura = p_faktura;
  return true;
end
$$;

revoke all on function public.precteni_rezervovat(uuid, uuid, bigint) from public, anon, authenticated, service_role;
grant execute on function public.precteni_rezervovat(uuid, uuid, bigint) to service_role;

-- Výsledek jedné faktury. p_vysledek:
--   stav   'navrh' | 'ke_kontrole' — přečteno, hodnoty v "hodnoty",
--          "rozpis_dph", "duvody", "poznamky";
--          'chyba'      — AI doklad nepřečetla (zůstává ve frontě);
--          'preskoceno' — soubor se neposlal (velikost, typ, strany…);
--          'vraceno'    — dočasná chyba: položka se smaže, faktura jde
--                         přečíst znovu; započítaná cena zůstává v běhu
--                         (mohla se zaplatit).
--   cena_mikro_usd, tokeny_vstup, tokeny_vystup, model, verze, duvod.
-- Návrh 'navrh', který nesplní pravidla databáze (rozpis, částka, měna,
-- název dodavatele, číslo faktury, žádný důvod), se uloží jako
-- 'ke_kontrole' s důvodem — druhá linie za TS. Sporné IČO (app.dodavatel_ico_sporne — jediná
-- definice, normalizované IČO i názvy) přidá databáze do poznámek sama;
-- k ničemu automatickému se nepoužije. Tři chyby po sobě běh zastaví
-- (ROZHODNOUT: (otázka 257)). Skutečná cena dokladu nad jeho rezervací,
-- nebo skutečná cena běhu na stropu, běh hned zastaví.
-- Zapisuje i do zastaveného běhu: čtení, které už běželo, se zaplatilo.
create function public.precteni_zapsat(p_beh uuid, p_faktura uuid, p_vysledek jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_b         record;
  v_f         public.faktury;
  v_stav      text := p_vysledek ->> 'stav';
  v_duvod     text := left(nullif(btrim(coalesce(p_vysledek ->> 'duvod', '')), ''), 500);
  v_cena      bigint := coalesce((p_vysledek ->> 'cena_mikro_usd')::bigint, 0);
  v_t_vstup   bigint := coalesce((p_vysledek ->> 'tokeny_vstup')::bigint, 0);
  v_t_vystup  bigint := coalesce((p_vysledek ->> 'tokeny_vystup')::bigint, 0);
  v_h         jsonb := coalesce(p_vysledek -> 'hodnoty', '{}'::jsonb);
  v_rozpis    jsonb := coalesce(p_vysledek -> 'rozpis_dph', '[]'::jsonb);
  v_duvody    text[];
  v_poznamky  text[];
  v_castka    bigint;
  v_mena      text;
  v_dodavatel text;
  v_ico       text;
  v_cislo     text;
  v_navrh     uuid;
  v_chyby     integer;
  v_rezervace bigint;
  v_skutecne  bigint;
  v_ico_n     text;
  v_sporne    text;
begin
  if v_stav is null or v_stav not in ('navrh', 'ke_kontrole', 'chyba', 'preskoceno', 'vraceno') then
    raise exception 'Neplatný výsledek čtení.' using errcode = 'check_violation';
  end if;
  if v_cena not between 0 and 50000000 or v_t_vstup not between 0 and 10000000 or v_t_vystup not between 0 and 1000000 then
    raise exception 'Neplatná cena nebo počet tokenů.' using errcode = 'check_violation';
  end if;

  select * into v_b from public.faktury_precteni_behy b where b.id = p_beh for update;
  if not found then
    raise exception 'Běh neexistuje.' using errcode = 'check_violation';
  end if;
  select p.odhad_horni_mikro_usd into v_rezervace from public.faktury_precteni_polozky p
   where p.tenant_id = v_b.tenant_id and p.beh = p_beh and p.faktura = p_faktura and p.stav = 'zabrano'
   for update;
  if not found then
    raise exception 'Faktura v tomhle běhu není zabraná (nebo už je vyřízená).' using errcode = 'check_violation';
  end if;

  update public.faktury_precteni_behy
     set skutecne_mikro_usd = skutecne_mikro_usd + v_cena,
         tokeny_vstup = tokeny_vstup + v_t_vstup,
         tokeny_vystup = tokeny_vystup + v_t_vystup
   where id = p_beh
  returning skutecne_mikro_usd into v_skutecne;
  -- Strop je tvrdý pro rezervace; skutečnou cenu známe až po volání AI.
  -- Stál-li doklad víc, než se pro něj rezervovalo (odhad stran nesedí),
  -- nebo skutečná cena dosáhla stropu, další doklad se už nečte.
  if v_cena > v_rezervace or v_skutecne >= v_b.strop_mikro_usd then
    update public.faktury_precteni_behy
       set stav = 'zastaveno', skonceno_kdy = now(),
           duvod_zastaveni = case
             when v_cena > v_rezervace then
               format('Doklad stál %s USD, víc než kolik se pro něj rezervovalo (%s USD) — čtení se zastavilo, aby nepřerostlo rozpočet.',
                      to_char(v_cena / 1000000.0, 'FM999990.00'), to_char(v_rezervace / 1000000.0, 'FM999990.00'))
             else 'Skutečná cena čtení dosáhla rozpočtu — čtení se zastavilo.' end
     where id = p_beh and stav = 'bezi';
  end if;

  if v_stav in ('chyba', 'vraceno') then
    if v_stav = 'vraceno' then
      delete from public.faktury_precteni_polozky p where p.tenant_id = v_b.tenant_id and p.beh = p_beh and p.faktura = p_faktura;
      update public.faktury_precteni_behy set zabrano = greatest(zabrano - 1, 0) where id = p_beh;
    else
      update public.faktury_precteni_polozky p
         set stav = 'chyba', duvod = coalesce(v_duvod, 'AI doklad nepřečetla.'), skutecne_mikro_usd = v_cena, hotovo_kdy = now()
       where p.tenant_id = v_b.tenant_id and p.beh = p_beh and p.faktura = p_faktura;
      update public.faktury_precteni_behy set chyb = chyb + 1 where id = p_beh;
    end if;
    update public.faktury_precteni_behy set chyby_po_sobe = chyby_po_sobe + 1 where id = p_beh
    returning chyby_po_sobe into v_chyby;
    if v_chyby >= 3 then
      update public.faktury_precteni_behy
         set stav = 'zastaveno', skonceno_kdy = coalesce(skonceno_kdy, now()),
             duvod_zastaveni = left('Tři chyby čtení po sobě — čtení se zastavilo. Poslední: ' || coalesce(v_duvod, 'neznámá chyba'), 500)
       where id = p_beh and stav = 'bezi';
    end if;
    return null;
  end if;

  if v_stav = 'preskoceno' then
    update public.faktury_precteni_polozky p
       set stav = 'preskoceno', duvod = coalesce(v_duvod, 'Soubor se neposlal.'), skutecne_mikro_usd = v_cena, hotovo_kdy = now()
     where p.tenant_id = v_b.tenant_id and p.beh = p_beh and p.faktura = p_faktura;
    update public.faktury_precteni_behy set preskoceno = preskoceno + 1 where id = p_beh;
    return null;
  end if;

  -- Přečteno: návrh.
  select array(select left(btrim(e), 300) from jsonb_array_elements_text(coalesce(p_vysledek -> 'duvody', '[]'::jsonb)) e
                where btrim(e) <> '' limit 30) into v_duvody;
  select array(select left(btrim(e), 300) from jsonb_array_elements_text(coalesce(p_vysledek -> 'poznamky', '[]'::jsonb)) e
                where btrim(e) <> '' limit 30) into v_poznamky;
  v_castka := (v_h ->> 'castka_haleru')::bigint;
  v_mena := nullif(upper(btrim(coalesce(v_h ->> 'mena', ''))), '');
  v_dodavatel := left(nullif(btrim(coalesce(v_h ->> 'dodavatel', '')), ''), 255);
  v_ico := left(nullif(btrim(coalesce(v_h ->> 'dodavatel_ico', '')), ''), 20);
  v_cislo := left(nullif(btrim(coalesce(v_h ->> 'cislo_faktury', '')), ''), 64);
  if jsonb_typeof(v_rozpis) is distinct from 'array' then
    v_rozpis := '[]'::jsonb;
  end if;
  -- Sporné IČO: jen poznámka (IČO firmy tu nepatří — to je důvod v TS
  -- a potvrzení ho odmítne). Při neplatném tenants.ico je to jediné
  -- upozornění na vlastní IČO přečtené jako dodavatelovo.
  v_ico_n := app.dodavatel_normalizovat_ico(v_ico);
  if v_ico_n is not null and v_ico_n is distinct from app.dodavatel_ico_firmy(v_b.tenant_id)
     and app.dodavatel_ico_sporne(v_b.tenant_id, v_ico_n, v_dodavatel) then
    v_sporne := format('Pod IČO %s je ve firmě víc různých dodavatelů (sporné IČO) — zkontrolujte, že dodavatel sedí', v_ico_n);
    if not (v_sporne = any (v_poznamky)) then
      v_poznamky := (v_poznamky)[1:29] || v_sporne;
    end if;
  end if;

  if v_stav = 'navrh' then
    if v_castka is null or v_castka not between 1 and 2147483647 then
      v_duvody := v_duvody || 'Kontrola databáze: částka k úhradě chybí nebo není kladná.'::text;
    end if;
    if v_mena is null then
      v_duvody := v_duvody || 'Kontrola databáze: chybí měna.'::text;
    end if;
    if v_dodavatel is null then
      v_duvody := v_duvody || 'Kontrola databáze: chybí název dodavatele.'::text;
    end if;
    -- ROZHODNOUT: (otázka 259) bez čísla nejde ověřit duplicitu podle údajů.
    if v_cislo is null then
      v_duvody := v_duvody || 'Kontrola databáze: chybí číslo faktury.'::text;
    end if;
    if not app.precteni_rozpis_sedi(v_rozpis, v_castka) then
      v_duvody := v_duvody || 'Kontrola databáze: rozpis DPH nesedí s částkou nebo má nepovolenou sazbu.'::text;
    end if;
    if cardinality(v_duvody) > 0 then
      v_stav := 'ke_kontrole';
    end if;
  end if;
  if v_castka is not null and v_castka not between -2147483648 and 2147483647 then
    v_castka := null;
  end if;

  select * into v_f from public.faktury f where f.id = p_faktura and f.tenant_id = v_b.tenant_id;
  if not found then
    raise exception 'Faktura nepatří firmě běhu.' using errcode = 'check_violation';
  end if;

  update public.faktury_navrhy_precteni n
     set stav = 'nahrazeny'
   where n.tenant_id = v_b.tenant_id and n.faktura = p_faktura and n.stav in ('navrh', 'ke_kontrole');

  insert into public.faktury_navrhy_precteni (
    tenant_id, faktura, beh, stav, typ_dokladu, jistota_typu, dodavatel, dodavatel_ico, odberatel, odberatel_ico,
    cislo_faktury, variabilni_symbol, castka_haleru, mena, datum_vystaveni, duzp, splatnost, ucet_dodavatele,
    rozpis_dph, duvody, poznamky, faktura_stav, faktura_otisk, model, verze, tokeny_vstup, tokeny_vystup)
  values (
    v_b.tenant_id, p_faktura, p_beh, v_stav,
    left(v_h ->> 'typ_dokladu', 40), left(v_h ->> 'jistota_typu', 20),
    v_dodavatel, v_ico,
    left(nullif(btrim(coalesce(v_h ->> 'odberatel', '')), ''), 255),
    left(nullif(btrim(coalesce(v_h ->> 'odberatel_ico', '')), ''), 20),
    v_cislo,
    left(nullif(btrim(coalesce(v_h ->> 'variabilni_symbol', '')), ''), 10),
    v_castka, left(v_mena, 3),
    nullif(v_h ->> 'datum_vystaveni', '')::date, nullif(v_h ->> 'duzp', '')::date, nullif(v_h ->> 'splatnost', '')::date,
    left(nullif(btrim(coalesce(v_h ->> 'ucet_dodavatele', '')), ''), 64),
    v_rozpis, v_duvody, v_poznamky, v_f.stav, app.precteni_otisk(v_f),
    left(p_vysledek ->> 'model', 100), left(p_vysledek ->> 'verze', 40), v_t_vstup::integer, v_t_vystup::integer)
  returning id into v_navrh;

  update public.faktury_precteni_polozky p
     set stav = v_stav, skutecne_mikro_usd = v_cena, hotovo_kdy = now(),
         duvod = case when v_stav = 'ke_kontrole' then left(array_to_string(v_duvody, '; '), 500) end
   where p.tenant_id = v_b.tenant_id and p.beh = p_beh and p.faktura = p_faktura;
  update public.faktury_precteni_behy
     set precteno = precteno + 1,
         navrhu = navrhu + case when v_stav = 'navrh' then 1 else 0 end,
         ke_kontrole = ke_kontrole + case when v_stav = 'ke_kontrole' then 1 else 0 end,
         chyby_po_sobe = 0
   where id = p_beh;
  return v_navrh;
end
$$;

revoke all on function public.precteni_zapsat(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.precteni_zapsat(uuid, uuid, jsonb) to service_role;

-- Zastaví běh z dávky (chyba účtu AI, chybějící klíč, Faktury zavřené).
create function public.precteni_zastavit(p_beh uuid, p_duvod text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.faktury_precteni_behy
     set stav = 'zastaveno', skonceno_kdy = now(),
         duvod_zastaveni = left(coalesce(nullif(btrim(coalesce(p_duvod, '')), ''), 'Čtení se zastavilo.'), 500)
   where id = p_beh and stav = 'bezi';
end
$$;

revoke all on function public.precteni_zastavit(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.precteni_zastavit(uuid, text) to service_role;


-- ---------------------------------------------------------------------
-- 7. Potvrzení a zahození návrhu (přihlášený, faktury.manage)
-- ---------------------------------------------------------------------

-- Potvrzení návrhu člověkem. Firmu si funkce filtruje sama: návrh i faktura
-- se berou jen v p_tenant (firma, ke které má volající právo). Vrací nový
-- stav faktury — vždy „Ke schválení" (nikdy schválený ani zaplacený).
--
-- ODMÍTNE:
--   * návrh, který není 'navrh' (ke kontrole, potvrzený, zahozený,
--     nahrazený);
--   * fakturu mimo frontu, v archivu, nebo změněnou od přečtení (stav nebo
--     kterýkoli přepisovaný údaj — app.precteni_otisk; ROZHODNOUT: (otázka 250));
--   * fakturu s potvrzeným párováním nebo ruční úhradou;
--   * fakturu, která už je schválená, zaplacená, odmítnutá nebo je to
--     upomínka (app.precteni_stav_k_prepsani — přepsat jde jen „Nutná
--     ruční kontrola…" a „Ke schválení"; zaplacená ze staré databáze by
--     se jinak vrátila mezi neschválené a mohla se zaplatit podruhé);
--   * fakturu s (možnou) duplicitou — o té se rozhoduje dřív (krok 7);
--   * IČO dodavatele, které je IČO firmy (tenants.ico, jen platné).
-- ZAPÍŠE (jedním UPDATE pod vlastníkem tabulky — grant přihlášeného na
-- faktury se nemění): přečtené údaje (co AI nepřečetla, zůstává z faktury
-- — ROZHODNOUT: (otázka 245)), ke_kontrole = false, stav „Ke schválení", poznámku
-- s poznámkami čtení. Změní-li se dodavatel (normalizovaný název nebo
-- IČO), zruší se odkaz do registru dodavatelů a návrh kategorie — patřily
-- k původnímu dodavateli (ROZHODNOUT: (otázka 246)). Pak znovu vyhodnotí duplicitu
-- pravidlem kroku 7 (app.faktura_najit_original): shoda = „možná
-- duplicita" (rozhodne člověk). Návrh označí jako použitý, audit bez čísla
-- účtu.
-- Zámky jako krok 7: rozhodování o duplicitách firmy, faktura (krok 2),
-- pak řádek návrhu a řádek faktury.
create function app.potvrdit_navrh_precteni(p_tenant uuid, p_navrh uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_autor     uuid := (select pr.user_id from public.profiles pr where pr.user_id = (select auth.uid()));
  v_faktura   uuid;
  v_n         public.faktury_navrhy_precteni;
  v_f         public.faktury;
  v_po        public.faktury;
  v_dodavatel text;
  v_ico       text;
  v_zmena     boolean;
  v_poznamka  text;
  v_orig      uuid;
  v_shoda     text;
begin
  if p_tenant is null or not coalesce(app.has_access(p_tenant, 'faktury.manage', null), false) then
    raise exception 'Potvrdit návrh z nového přečtení smí ten, kdo má právo „Zadávat, schvalovat a mazat faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  if app.faktury_stav_prevodu(p_tenant) is distinct from 'dokonceno' then
    raise exception 'Faktury pro tuto firmu nejsou otevřené.' using errcode = 'insufficient_privilege';
  end if;
  select n.faktura into v_faktura from public.faktury_navrhy_precteni n where n.id = p_navrh and n.tenant_id = p_tenant;
  if v_faktura is null then
    raise exception 'Návrh se nenašel.' using errcode = 'check_violation';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('faktury.duplicita.rozhodnuti:' || p_tenant::text, 0));
  perform pg_advisory_xact_lock(hashtextextended(v_faktura::text, 0));
  select * into v_n from public.faktury_navrhy_precteni n where n.id = p_navrh and n.tenant_id = p_tenant for update;
  select * into v_f from public.faktury f where f.id = v_faktura and f.tenant_id = p_tenant for update;
  if v_n.id is null or v_f.id is null then
    raise exception 'Návrh nebo jeho faktura se nenašly.' using errcode = 'check_violation';
  end if;

  if v_n.stav = 'ke_kontrole' then
    raise exception 'Tenhle návrh má důvody ke kontrole — potvrdit nejde. Zkontrolujte doklad a fakturu vyřiďte ve frontě ručně.'
      using errcode = 'check_violation';
  end if;
  if v_n.stav <> 'navrh' then
    raise exception 'Návrh už neplatí (je potvrzený, zahozený nebo nahrazený novějším).' using errcode = 'check_violation';
  end if;
  if not app.precteni_ve_fronte(v_f.archivovano, v_f.ke_kontrole, v_f.stav) then
    raise exception 'Faktura už není ve frontě ke kontrole (někdo ji mezitím vyřídil) — návrh neplatí.'
      using errcode = 'check_violation';
  end if;
  if v_f.stav is distinct from v_n.faktura_stav then
    raise exception 'Stav faktury se od přečtení změnil (z „%" na „%") — návrh neplatí. Zahoďte ho a fakturu zkontrolujte ručně.',
      coalesce(v_n.faktura_stav, ''), coalesce(v_f.stav, '')
      using errcode = 'check_violation';
  end if;
  if app.precteni_otisk(v_f) is distinct from v_n.faktura_otisk then
    raise exception 'Údaje faktury se od přečtení změnily — návrh neplatí. Zahoďte ho a fakturu zkontrolujte ručně.'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.platby_faktury p
              where p.faktura = v_faktura and p.tenant_id = p_tenant and p.stav = 'potvrzeno')
     or exists (select 1 from public.faktury_rucni_uhrady r
                 where r.faktura = v_faktura and r.tenant_id = p_tenant and r.zruseno_kdy is null) then
    raise exception 'Faktura má spárovanou platbu nebo ruční úhradu — návrh z přečtení ji nepřepíše. Zkontrolujte ji ručně.'
      using errcode = 'check_violation';
  end if;
  if not app.precteni_stav_k_prepsani(v_f.stav) then
    raise exception 'Faktura je ve stavu „%" — návrh z přečtení přepíše jen fakturu, kterou ještě nikdo neschválil (Nutná ruční kontrola nebo Ke schválení). Zkontrolujte ji ručně.',
      coalesce(v_f.stav, '')
      using errcode = 'check_violation';
  end if;
  if app.faktura_duplicita(v_f.duplicita_rozhodnuti, v_f.duplicita, v_f.stav) is not null then
    raise exception 'Faktura je označená jako (možná) duplicita — nejdřív o ní rozhodněte v Možných duplicitách.'
      using errcode = 'check_violation';
  end if;
  v_ico := app.dodavatel_normalizovat_ico(coalesce(v_n.dodavatel_ico, v_f.dodavatel_ico));
  if v_ico is not null and v_ico is not distinct from app.dodavatel_ico_firmy(p_tenant) then
    -- Údaje faktury se v aplikaci opravit nedají (otázka 258) — hláška
    -- vede tam, kam ostatní: zahodit návrh a vyřídit fakturu ve frontě.
    raise exception 'IČO dodavatele (%) je IČO vaší firmy — návrh nejde potvrdit (nejspíš prohozený dodavatel a odběratel). Návrh zahoďte a fakturu vyřiďte ve frontě ručně.',
      v_ico
      using errcode = 'check_violation';
  end if;

  v_dodavatel := coalesce(nullif(btrim(coalesce(v_n.dodavatel, '')), ''), v_f.dodavatel);
  v_zmena := app.dodavatel_normalizovat_nazev(v_dodavatel) is distinct from app.dodavatel_normalizovat_nazev(v_f.dodavatel)
          or app.dodavatel_normalizovat_ico(coalesce(v_n.dodavatel_ico, v_f.dodavatel_ico))
             is distinct from app.dodavatel_normalizovat_ico(v_f.dodavatel_ico);
  v_poznamka := left('Údaje z nového přečtení (AI) potvrdil člověk.'
                     || case when cardinality(v_n.poznamky) > 0 then ' ' || array_to_string(v_n.poznamky, '; ') else '' end,
                     1000);

  update public.faktury f
     set dodavatel = v_dodavatel,
         dodavatel_ico = coalesce(v_n.dodavatel_ico, f.dodavatel_ico),
         cislo_faktury = coalesce(v_n.cislo_faktury, f.cislo_faktury),
         variabilni_symbol = coalesce(v_n.variabilni_symbol, f.variabilni_symbol),
         castka_haleru = v_n.castka_haleru::integer,
         mena = coalesce(v_n.mena, f.mena),
         datum_vystaveni = coalesce(v_n.datum_vystaveni, f.datum_vystaveni),
         duzp = coalesce(v_n.duzp, f.duzp),
         splatnost = coalesce(v_n.splatnost, f.splatnost),
         ucet_dodavatele = coalesce(v_n.ucet_dodavatele, f.ucet_dodavatele),
         ke_kontrole = false,
         stav = 'Ke schválení',
         poznamka_kontroly = v_poznamka,
         dodavatel_id = case when v_zmena then null else f.dodavatel_id end,
         dodavatel_slouceni = case when v_zmena then null else f.dodavatel_slouceni end,
         kategorie_navrh = case when v_zmena then null else f.kategorie_navrh end
   where f.id = v_faktura and f.tenant_id = p_tenant
  returning f.* into v_po;

  -- Duplicita pravidlem kroku 7 nad doplněnými údaji.
  select o.original, o.shoda into v_orig, v_shoda
    from app.faktura_najit_original(p_tenant, v_faktura, v_po.priloha_cesta, v_po.odkaz_pdf, v_po.cislo_faktury,
                                    v_po.castka_haleru, v_po.mena, v_po.datum_vystaveni, v_po.dodavatel_id,
                                    v_po.dodavatel_ico, v_po.dodavatel) o;
  if v_orig is not null then
    update public.faktury f
       set duplicita = true, duplicita_rozhodnuti = 'mozna', duplicita_original = v_orig, duplicita_shoda = v_shoda
     where f.id = v_faktura and f.tenant_id = p_tenant;
  end if;

  update public.faktury_navrhy_precteni n
     set stav = 'pouzity', vyrizeno_kdy = now(), vyridil = v_autor
   where n.id = p_navrh and n.tenant_id = p_tenant;

  perform app.audit(p_tenant, 'faktury.precteni_potvrzeno', 'faktura', v_faktura::text, null,
    jsonb_build_object('stav', v_f.stav, 'ke_kontrole', v_f.ke_kontrole, 'dodavatel', v_f.dodavatel,
                       'dodavatel_ico', v_f.dodavatel_ico, 'cislo_faktury', v_f.cislo_faktury,
                       'variabilni_symbol', v_f.variabilni_symbol, 'castka_haleru', v_f.castka_haleru, 'mena', v_f.mena,
                       'datum_vystaveni', v_f.datum_vystaveni, 'duzp', v_f.duzp, 'splatnost', v_f.splatnost,
                       'dodavatel_id', v_f.dodavatel_id, 'kategorie_navrh', v_f.kategorie_navrh),
    jsonb_build_object('stav', 'Ke schválení', 'ke_kontrole', false, 'navrh', p_navrh, 'dodavatel', v_po.dodavatel,
                       'dodavatel_ico', v_po.dodavatel_ico, 'cislo_faktury', v_po.cislo_faktury,
                       'variabilni_symbol', v_po.variabilni_symbol, 'castka_haleru', v_po.castka_haleru, 'mena', v_po.mena,
                       'datum_vystaveni', v_po.datum_vystaveni, 'duzp', v_po.duzp, 'splatnost', v_po.splatnost,
                       'ucet_zmenen', v_po.ucet_dodavatele is distinct from v_f.ucet_dodavatele,
                       'dodavatel_zmenen', v_zmena, 'duplicita_original', v_orig, 'duplicita_shoda', v_shoda));
  return 'Ke schválení';
end
$$;

revoke all on function app.potvrdit_navrh_precteni(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.potvrdit_navrh_precteni(uuid, uuid) to authenticated;

create function public.potvrdit_navrh_precteni(p_tenant uuid, p_navrh uuid)
returns text
language sql volatile security invoker set search_path = ''
as $$ select app.potvrdit_navrh_precteni(p_tenant, p_navrh) $$;

revoke all on function public.potvrdit_navrh_precteni(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.potvrdit_navrh_precteni(uuid, uuid) to authenticated;

-- Zahodit návrh (i „ke kontrole"): faktura zůstává ve frontě, jak byla.
create function app.zamitnout_navrh_precteni(p_tenant uuid, p_navrh uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_autor   uuid := (select pr.user_id from public.profiles pr where pr.user_id = (select auth.uid()));
  v_faktura uuid;
begin
  if p_tenant is null or not coalesce(app.has_access(p_tenant, 'faktury.manage', null), false) then
    raise exception 'Zahodit návrh z nového přečtení smí ten, kdo má právo „Zadávat, schvalovat a mazat faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  update public.faktury_navrhy_precteni n
     set stav = 'zamitnuty', vyrizeno_kdy = now(), vyridil = v_autor
   where n.id = p_navrh and n.tenant_id = p_tenant and n.stav in ('navrh', 'ke_kontrole')
  returning n.faktura into v_faktura;
  if v_faktura is null then
    raise exception 'Návrh se nenašel nebo už neplatí.' using errcode = 'check_violation';
  end if;
  perform app.audit(p_tenant, 'faktury.precteni_zahozeno', 'faktura', v_faktura::text, null, null,
                    jsonb_build_object('navrh', p_navrh));
end
$$;

revoke all on function app.zamitnout_navrh_precteni(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.zamitnout_navrh_precteni(uuid, uuid) to authenticated;

create function public.zamitnout_navrh_precteni(p_tenant uuid, p_navrh uuid)
returns void
language sql volatile security invoker set search_path = ''
as $$ select app.zamitnout_navrh_precteni(p_tenant, p_navrh) $$;

revoke all on function public.zamitnout_navrh_precteni(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.zamitnout_navrh_precteni(uuid, uuid) to authenticated;
