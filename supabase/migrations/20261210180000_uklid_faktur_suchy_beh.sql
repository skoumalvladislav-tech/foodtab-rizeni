-- =====================================================================
-- Finance Fáze 0, krok 9: úklid starých faktur — suchý běh a hromadné
-- označení (připravené, NESPUŠTĚNÉ)
-- =====================================================================
--
-- Zadání: docs/finance-faze0-zadani.md, oddíl 3 Krok 9, zkouška 10.
-- Scénář: supabase/tests/krok119_scenar.sql.
--
-- Proč: „Otevřeno k úhradě" ukazuje 7,7 mil. Kč v 1 777 fakturách, ale
-- banka zatím nic nepotvrdila a automatika (lib/finance-automaticke-
-- parovani.ts) sahá jen 180 dní zpět — staré faktury sama nikdy
-- nezavře. Majitel proto dostane:
--
--   1. SUCHÝ BĚH (app.uklid_faktur_suchy_beh): seznam otevřených faktur
--      rozdělený na
--        jiste          — banka potvrzuje úhradu (JISTÁ SHODA kroku 2:
--                         app.posoudit_jistou_shodu bez dávky — VS +
--                         přesná částka v téže vyplněné měně + stejný
--                         platný IBAN + pohyb z banky + jednoznačně),
--        pravdepodobne  — návrh ke kontrole (VS sedí, ale jistá shoda
--                         to není — důvod je kód z posoudit_jistou_shodu;
--                         nebo částka + dodavatel podle účtu či jména
--                         v okně kolem splatnosti),
--        nezaplaceno    — banka žádnou odpovídající platbu nemá,
--      a zvlášť duplicity, upomínky, faktury mimo schválený stav (např.
--      „Nutná ruční kontrola (…)"), s částkou 0 a dobropisy. U každé
--      faktury i to, jestli nemá splatnost (otázka 107).
--      Jen čtení: funkce jsou STABLE, nic nezapisují (zkouška 10).
--      Bez okna 180 dní — staré faktury taky. Okno mezi fakturou
--      a platbou (30 dní před, 90 po) je ale součást jisté shody
--      kroku 2 a zůstává (otázka 260).
-- ROZHODNOUT (otázka 260): okno 30/90 dní zůstává i u starých faktur —
-- platba mimo okno je „pravděpodobné" (důvod okno), ne jistá. Kdyby se
-- mělo okno pro úklid rozšířit, změní se jen app.posoudit_jistou_shodu
-- (krok 2), ne tahle migrace.
--
--   2. HROMADNÉ OZNAČENÍ (app.uklid_faktur_oznacit_uhrazene): majitel
--      pošle seznam id ze suchého běhu a potvrzený počet. Databáze
--      u KAŽDÉ faktury znovu (pod zámky) najde jedinou jistou platbu
--      a spáruje je přes app.sparovat_platbu_s_fakturou — stav
--      „Uhrazeno" pak spočítá app.prepocitat_stav_faktury, NE přímý
--      zápis stavu. Celé nebo nic: jediná faktura, která už jistá
--      není, nebo nesouhlasící počet = nic se neoznačí.
--
-- Stejný suchý běh jako čtecí dotaz BEZ funkcí Fáze 0 (pro ostrou
-- databázi, kterou pustí orchestrátor): docs/hlaseni/finance-sucha-
-- uhrada.sql. Scénář krok119 ověřuje, že dotaz a tahle funkce dají nad
-- testovacími daty totéž (kopie mezi značkami; shodu kopie s dotazem
-- hlídá scripts/finance-sucha-uhrada.test.mjs).
--
-- Co se schválně NEDĚLÁ:
--   * žádný zápis do ostrých dat, žádná nová tabulka ani sloupec, žádná
--     spoušť ani omezení nad existujícími tabulkami (zkouška 11);
--   * žádná existující funkce, politika ani grant se neredefinuje;
--   * pravděpodobné shody se hromadně NEoznačují — jen jisté. Návrhy
--     jdou dál přes frontu Návrhy párování po jednom (otázka 261);
-- ROZHODNOUT (otázka 261): pravděpodobné hromadně ne — kdyby měly,
-- potřebovaly by vlastní potvrzení po skupinách důvodů, ne totéž
-- tlačítko jako jisté.
--   * appka nic neroztřiďuje ani nezapisuje sama: obrazovka Finance →
--     Platby → Úklid starých faktur (app/[rozsah]/finance/platby/uklid)
--     jen ukáže výsledek app.uklid_faktur_suchy_beh a tlačítkem pošle
--     seznam jistých faktur s počtem, který majitel napíše. Z SQL editoru
--     ani z příkazové řádky to nejde (app.is_owner chce přihlášeného).
--
-- Kontrolou práva zůstává app.is_owner i po sloučení s krokem 4
-- (8. 12., otázka 264): hromadné označení zapíše „Uhrazeno" mnoha
-- fakturám najednou podle banky a limit schvalovatele
-- (app.smi_schvalit) se měří na jednu částku, ne na dávku. Obě místa
-- jsou označená „JEN MAJITEL (otázka 264)"; krok119 měří schvalovatele
-- bez limitu, který není majitel (42501 v obou funkcích).


-- ---------------------------------------------------------------------
-- 1. Jistá platba faktury — JEDNO místo pro suchý běh i hromadné označení
-- ---------------------------------------------------------------------
-- Pohyb, který jistá shoda kroku 2 (app.posoudit_jistou_shodu, bez dávky
-- výpisu) přijme pro tuhle fakturu; NULL = žádný. Předvýběr (firma, výdaj,
-- stejná částka, stejný VS) jen zmenšuje počet volání — posoudit_jistou_
-- shodu totéž ověří znovu. Filtr firmy pohybu je tu JEN kvůli rychlosti
-- (bez něj by každé volání prošlo pohyby všech firem — hromadné označení
-- volá tuhle funkci dvakrát na fakturu); o firmě rozhoduje dál
-- posoudit_jistou_shodu (kód 'platba'). Je nadbytečný, takže ho žádná
-- kontrola shodit neumí — a to je v pořádku, nic na něm nestojí.
-- Dvě jisté platby k jedné faktuře by znamenaly chybu jednoznačnosti
-- v kroku 2 — skalární poddotaz pak spadne nahlas („more than one row"),
-- nevybere tiše jednu.
create function app.uklid_faktur_jista_platba(p_tenant uuid, p_faktura uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select (
    select t.id
      from public.faktury f
      join public.transakce t
        on t.tenant_id = p_tenant
       and t.smer = 'vydaj'
       and t.castka_haleru = f.castka_haleru
       and app.normalizovat_vs(t.vs) = app.normalizovat_vs(f.variabilni_symbol)
     where f.id = p_faktura and f.tenant_id = p_tenant
       and app.posoudit_jistou_shodu(p_tenant, t.id, f.id, null) is null
  )
$$;

revoke all on function app.uklid_faktur_jista_platba(uuid, uuid) from public, anon, authenticated, service_role;


-- ---------------------------------------------------------------------
-- 2. Suchý běh — řádky (bez kontroly práva; volá ji jen funkce níž)
-- ---------------------------------------------------------------------
-- Otevřená faktura = nearchivovaná a ne Uhrazeno / Ke schválení /
-- Odmítnuto (jako jeNezaplacena v lib/faktury-types.ts — tak se dnes
-- počítá „Otevřeno k úhradě").
--
-- Kandidáti „pravděpodobně" (jen pohyby Z BANKY — banka_api, csv_banka —
-- výdaje, nestornované a ještě nepoužité: bez potvrzeného párování, ruční
-- úhrady i úhrady Jiných plateb):
--   (A) stejný VS a buď částka = zbývá zaplatit (ve stejné měně, prázdná =
--       CZK), nebo platba v jiné měně;
--   (B) stejná měna, částka = zbývá, stejný platný IBAN nebo stejné
--       normalizované jméno dodavatele a datum od 3 dní před vystavením
--       do 30 dní po splatnosti (okno návrhu z lib/finance-parovani.ts).
-- Nejlepší kandidát: (A) před (B), pak nejbližší ke splatnosti, pak id.
-- Důvod u (A) je kód, proč to není jistá shoda (posoudit_jistou_shodu).
--
-- ROZHODNOUT (otázka 265): jméno dodavatele se tu porovnává přesně
-- (app.normalizovat_jmeno), ne podobností slov jako v TS (protistranaSedi)
-- — v suchém běhu je to opatrnější: méně „pravděpodobně", víc
-- „nezaplaceno". Ruční platby a pokladna kandidáty nejsou (nejsou banka).
create function app.uklid_faktur_suchy_beh_radky(p_tenant uuid)
returns table (
  faktura                 uuid,
  dodavatel               text,
  cislo_faktury           text,
  variabilni_symbol       text,
  castka_haleru           integer,
  zbyva_haleru            bigint,
  mena                    text,
  datum_vystaveni         date,
  splatnost               date,
  stav                    text,
  skupina                 text,
  duvod                   text,
  transakce               uuid,
  transakce_datum         date,
  transakce_castka_haleru integer,
  transakce_mena          text,
  pocet_kandidatu         integer,
  bez_splatnosti          boolean
)
language sql stable security definer set search_path = ''
as $$
  with fak as (
    select f.id, f.dodavatel, f.cislo_faktury, f.variabilni_symbol, f.castka_haleru, f.mena,
           f.datum_vystaveni, f.splatnost, f.stav,
           abs(f.castka_haleru)::bigint - app.uhrazeno_faktury(p_tenant, f.id) as zbyva,
           app.normalizovat_vs(f.variabilni_symbol) as vs_n,
           app.normalizovat_ucet(f.ucet_dodavatele) as iban_n,
           app.normalizovat_jmeno(f.dodavatel) as jmeno_n,
           app.mena_nebo_czk(f.mena) as mena_k,
           case
             when f.duplicita or f.stav ilike 'Duplicitní%' or f.stav ilike 'Duplicitni%' then 'duplicita'
             when f.stav ilike 'Upomínka%' then 'upominka'
             when f.stav not in ('Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno') then 'mimo_schvalene'
             when f.castka_haleru = 0 then 'castka_0'
             when f.castka_haleru < 0 then 'dobropis'
           end as predem
      from public.faktury f
     where f.tenant_id = p_tenant
       and not f.archivovano
       and f.stav not in ('Uhrazeno', 'Ke schválení', 'Odmítnuto')
  ),
  plat as (
    select t.id, t.datum, t.castka_haleru, t.mena,
           app.normalizovat_vs(t.vs) as vs_n,
           app.normalizovat_ucet(t.protiucet) as iban_n,
           app.normalizovat_jmeno(t.protistrana) as jmeno_n,
           app.mena_nebo_czk(t.mena) as mena_k
      from public.transakce t
     where t.tenant_id = p_tenant
       and t.smer = 'vydaj'
       and t.zdroj in ('banka_api', 'csv_banka')
       and t.storno_of is null
       and not exists (select 1 from public.transakce s where s.storno_of = t.id)
       and not exists (select 1 from public.platby_faktury p where p.transakce_id = t.id and p.stav = 'potvrzeno')
       and not exists (select 1 from public.faktury_rucni_uhrady r where r.transakce_id = t.id and r.zruseno_kdy is null)
       and not exists (select 1 from public.jine_platby z where z.uhrada_transakce_id = t.id)
  ),
  kand as (
    select f.id as faktura, t.id as transakce, true as podle_vs,
           abs(t.datum - coalesce(f.splatnost, f.datum_vystaveni)) as odstup
      from fak f
      join plat t on t.vs_n = f.vs_n
     where f.predem is null
       and (t.mena_k <> f.mena_k or t.castka_haleru = f.zbyva)
    union all
    select f.id, t.id, false,
           abs(t.datum - coalesce(f.splatnost, f.datum_vystaveni))
      from fak f
      join plat t on t.castka_haleru = f.zbyva
     where f.predem is null
       and t.mena_k = f.mena_k
       and (f.vs_n is null or t.vs_n is distinct from f.vs_n)
       and ((t.iban_n is not null and t.iban_n = f.iban_n) or (t.jmeno_n <> '' and t.jmeno_n = f.jmeno_n))
       and coalesce(f.datum_vystaveni, f.splatnost) is not null
       and t.datum >= coalesce(f.datum_vystaveni, f.splatnost) - 3
       and t.datum <= coalesce(f.splatnost, f.datum_vystaveni) + 30
  ),
  nejlepsi as (
    select distinct on (k.faktura) k.faktura, k.transakce, k.podle_vs,
           (count(*) over (partition by k.faktura))::integer as pocet
      from kand k
     order by k.faktura, k.podle_vs desc, k.odstup nulls last, k.transakce
  ),
  roztridene as (
    select f.*, j.transakce as jista, n.transakce as navrh, n.podle_vs, coalesce(n.pocet, 0) as pocet,
           case
             when f.predem is not null then f.predem
             when j.transakce is not null then 'jiste'
             when n.faktura is not null then 'pravdepodobne'
             else 'nezaplaceno'
           end as skupina
      from fak f
      -- Jistou platbu hledat jen tam, kde nějaký nepoužitý pohyb z banky
      -- má stejný VS a celou částku faktury — jen zkrácení (1 777 faktur
      -- = 1 777 průchodů pohyby), rozhoduje dál posoudit_jistou_shodu:
      -- pohyb mimo `plat` by stejně dostal storno/zdroj/sparovano/jine_platby.
      left join lateral (
        select app.uklid_faktur_jista_platba(p_tenant, f.id) as transakce
         where f.predem is null
           and exists (select 1 from plat t where t.vs_n = f.vs_n and t.castka_haleru = f.castka_haleru)
      ) j on true
      left join nejlepsi n on n.faktura = f.id
  )
  select r.id, r.dodavatel, r.cislo_faktury, r.variabilni_symbol, r.castka_haleru, r.zbyva, r.mena,
         r.datum_vystaveni, r.splatnost, r.stav, r.skupina,
         case r.skupina
           when 'jiste' then 'vs+castka+ucet'
           when 'pravdepodobne' then
             case when r.podle_vs then app.posoudit_jistou_shodu(p_tenant, r.navrh, r.id, null)
                  else 'castka+dodavatel+okno' end
           when 'nezaplaceno' then 'bez_platby'
         end,
         t.id, t.datum, t.castka_haleru, t.mena,
         r.pocet, r.splatnost is null
    from roztridene r
    left join public.transakce t
      on t.id = case r.skupina when 'jiste' then r.jista when 'pravdepodobne' then r.navrh end
   order by array_position(array['jiste', 'pravdepodobne', 'nezaplaceno', 'dobropis', 'castka_0',
                                 'duplicita', 'upominka', 'mimo_schvalene'], r.skupina),
            r.splatnost nulls last, r.id
$$;

revoke all on function app.uklid_faktur_suchy_beh_radky(uuid) from public, anon, authenticated, service_role;


-- ---------------------------------------------------------------------
-- 3. Suchý běh pro majitele
-- ---------------------------------------------------------------------
-- ROZHODNOUT (otázka 264): suchý běh vidí jen majitel — je to podklad
-- pro hromadné označení, které smí jen on, a tak to zůstává i po kroku 4
-- (ne app.smi_schvalit, viz hlavička). Kdyby na čtení mělo stačit
-- „Vidět přijaté faktury", pak jen spolu s finance.read za celou firmu,
-- viz níž: suchý běh ukazuje pohyby všech účtů firmy.
--
-- Uvnitř SECURITY DEFINER neplatí RLS, takže to, co by přihlášenému
-- skryla, hlídá funkce sama: app.is_owner se na modul neptá, proto ještě
-- app.has_access na Faktury i Finance za celou firmu — ten hlídá i aktivní
-- modul a platnost předplatného (politiky faktury_select a transakce_read
-- se ptají právě jím). Pro majitele jsou obě práva dnes totéž (obě jsou
-- v modulu finance); rozejít se můžou jen u nemajitele, a toho brána
-- app.is_owner nepustí ani po kroku 4. A jako u hromadného označení: Faktury musí být otevřené
-- (převod dokončený).
--
-- Polovinu finance.read (tady i v app.uklid_faktur_oznacit_uhrazene)
-- žádný scénář shodit nemůže: bránou projde jen majitel a ten má
-- v aktivním modulu všechna práva, takže bez ní dopadne každá kontrola
-- stejně. Je to pojistka pro den, kdy by se brána otevřela i jiným
-- (otázka 264): pak je to JEDINÉ, co schvalovateli s finance.read jen
-- na pobočce nedá pohyby firemního účtu a účtů ostatních poboček (uvnitř
-- definer funkce RLS transakce_read neplatí a suchý běh pohyby po účtech
-- nefiltruje). Text hlídají dvě kontroly, obě i po pozdějším create or
-- replace v jiné migraci: scripts/finance-sucha-uhrada.test.mjs čte
-- POSLEDNÍ definici ve všech migracích a krok119 (oddíl 1) skutečnou
-- definici v databázi. Kdo bránu přepisuje, musí polovinu finance.read
-- přenést — a s otevřenou bránou přidat do krok119 schvalovatele, který
-- není majitel, má faktury.read za celou firmu a finance.read jen na
-- pobočce: suchý běh i označení musí skončit 42501. Rozbít smazáním
-- poloviny finance.read — spadnout má právě ta kontrola.
create function app.uklid_faktur_suchy_beh(p_tenant uuid)
returns table (
  faktura                 uuid,
  dodavatel               text,
  cislo_faktury           text,
  variabilni_symbol       text,
  castka_haleru           integer,
  zbyva_haleru            bigint,
  mena                    text,
  datum_vystaveni         date,
  splatnost               date,
  stav                    text,
  skupina                 text,
  duvod                   text,
  transakce               uuid,
  transakce_datum         date,
  transakce_castka_haleru integer,
  transakce_mena          text,
  pocet_kandidatu         integer,
  bez_splatnosti          boolean
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  -- JEN MAJITEL (otázka 264): i po kroku 4, ne app.smi_schvalit
  if not app.is_owner(p_tenant) then
    raise exception 'Suchý běh úklidu faktur smí pustit jen majitel firmy.'
      using errcode = 'insufficient_privilege';
  end if;
  if not (coalesce(app.has_access(p_tenant, 'faktury.read', null), false)
          and coalesce(app.has_access(p_tenant, 'finance.read', null), false)) then
    raise exception 'Finance nebo Faktury teď pro tuto firmu nejsou dostupné (modul vypnutý nebo bez práva za celou firmu) — suchý běh nejde pustit.'
      using errcode = 'insufficient_privilege';
  end if;
  if app.faktury_stav_prevodu(p_tenant) is distinct from 'dokonceno' then
    raise exception 'Faktury pro tuto firmu nejsou otevřené — suchý běh nejde pustit.' using errcode = 'insufficient_privilege';
  end if;
  return query select * from app.uklid_faktur_suchy_beh_radky(p_tenant);
end $$;

revoke all on function app.uklid_faktur_suchy_beh(uuid) from public, anon, authenticated, service_role;
grant execute on function app.uklid_faktur_suchy_beh(uuid) to authenticated;

create function public.uklid_faktur_suchy_beh(p_tenant uuid)
returns table (
  faktura                 uuid,
  dodavatel               text,
  cislo_faktury           text,
  variabilni_symbol       text,
  castka_haleru           integer,
  zbyva_haleru            bigint,
  mena                    text,
  datum_vystaveni         date,
  splatnost               date,
  stav                    text,
  skupina                 text,
  duvod                   text,
  transakce               uuid,
  transakce_datum         date,
  transakce_castka_haleru integer,
  transakce_mena          text,
  pocet_kandidatu         integer,
  bez_splatnosti          boolean
)
language sql stable security invoker set search_path = ''
as $$
  select * from app.uklid_faktur_suchy_beh(p_tenant)
$$;

revoke all on function public.uklid_faktur_suchy_beh(uuid) from public, anon, authenticated, service_role;
grant execute on function public.uklid_faktur_suchy_beh(uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 4. Hromadné označení podle suchého běhu — jen majitel, celé nebo nic
-- ---------------------------------------------------------------------
-- Přijme id faktur ze skupiny „jiste" a počet, který majitel výslovně
-- potvrdil. Platbu si databáze najde sama (app.uklid_faktur_jista_platba)
-- — od volajícího nebere pohyb, cílový stav ani nic jiného. Každá faktura
-- se spáruje přes app.sparovat_platbu_s_fakturou (jako ruční párování
-- majitele: zpusob 'rucne', potvrdil = majitel, jistota 1, audit
-- finance.platba_alokovana) a stav spočítá app.prepocitat_stav_faktury.
-- Na konci jeden záznam o celé dávce (finance.uklid_faktur_uhrazeno).
--
-- Pořadí zámků jako v kroku 2: nejdřív advisory zámky VŠECH pohybů
-- a faktur dávky v pořadí podle hashe (párování je pak bere znovu — jsou
-- opakovatelné), pak párování (řádek faktury, platby_faktury, stav).
-- Pod zámky se jistá platba hledá ZNOVU; když se mezitím cokoli změnilo,
-- spadne celé volání a nic se nezapíše.
--
-- ROZHODNOUT (otázka 262): nejvýš 200 faktur na jedno volání (časový
-- limit dotazu přihlášeného je na Supabase 8 s). Appka pošle delší
-- seznam po částech a potvrzený počet ke každé části.
-- ROZHODNOUT (otázka 263): zapisuje se jako ruční párování majitele
-- (zpusob 'rucne', jistota 1), ne jako „automaticky" — potvrdil ho člověk.
create function app.uklid_faktur_oznacit_uhrazene(p_tenant uuid, p_faktury uuid[], p_potvrzeny_pocet integer)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_pocet   constant integer := coalesce(cardinality(p_faktury), 0);
  v_faktury uuid[];
  v_platby  uuid[] := array[]::uuid[];
  v_t       uuid;
  v_h       bigint;
  v_castka  integer;
  v_i       integer;
begin
  -- JEN MAJITEL (otázka 264): i po kroku 4, ne app.smi_schvalit
  if not app.is_owner(p_tenant) then
    raise exception 'Hromadně označit faktury jako zaplacené podle banky smí jen majitel firmy.'
      using errcode = 'insufficient_privilege';
  end if;
  -- Jako u suchého běhu: modul a práva za celou firmu výslovně (párování
  -- by je odmítlo taky, ale až uprostřed dávky a s jinou hláškou).
  if not (coalesce(app.has_access(p_tenant, 'faktury.read', null), false)
          and coalesce(app.has_access(p_tenant, 'finance.read', null), false)) then
    raise exception 'Finance nebo Faktury teď pro tuto firmu nejsou dostupné (modul vypnutý nebo bez práva za celou firmu) — nic se neoznačilo.'
      using errcode = 'insufficient_privilege';
  end if;
  -- Vlastní hláška (ne tatáž jako v párování), ať jde poznat, že dávku
  -- zastavila už tahle kontrola, a ne až párování uprostřed.
  if app.faktury_stav_prevodu(p_tenant) is distinct from 'dokonceno' then
    raise exception 'Faktury pro tuto firmu nejsou otevřené (převod neskončil) — nic se neoznačilo.'
      using errcode = 'insufficient_privilege';
  end if;

  if v_pocet = 0 then
    raise exception 'Seznam faktur je prázdný — není co označit.' using errcode = 'check_violation';
  end if;
  if v_pocet > 200 then
    raise exception 'Najednou jde označit nejvýš 200 faktur (v seznamu je %). Pošlete seznam po částech.', v_pocet
      using errcode = 'check_violation';
  end if;
  if array_position(p_faktury, null) is not null
     or (select count(distinct x) from unnest(p_faktury) x) <> v_pocet then
    raise exception 'Seznam faktur obsahuje prázdné nebo opakované id — nic se neoznačilo.' using errcode = 'check_violation';
  end if;
  if p_potvrzeny_pocet is distinct from v_pocet then
    raise exception 'Potvrzený počet (%) nesouhlasí s počtem faktur v seznamu (%) — nic se neoznačilo.',
      coalesce(p_potvrzeny_pocet::text, 'žádný'), v_pocet
      using errcode = 'check_violation';
  end if;

  select array_agg(x order by x) into v_faktury from unnest(p_faktury) x;

  -- 1. Jistá platba ke každé faktuře (jen kvůli pořadí zámků).
  for v_i in 1 .. v_pocet loop
    v_t := app.uklid_faktur_jista_platba(p_tenant, v_faktury[v_i]);
    if v_t is null then
      raise exception 'Faktura % už banka jistě nepotvrzuje (spárovaná, změněná, nejednoznačná nebo cizí). Pusťte suchý běh znovu — nic se neoznačilo.', v_faktury[v_i]
        using errcode = 'check_violation';
    end if;
    v_platby := v_platby || v_t;
  end loop;

  -- 2. Zámky všech pohybů a faktur dávky v pořadí podle hashe.
  for v_h in
    select distinct hashtextextended(x::text, 0) from unnest(v_faktury || v_platby) x order by 1
  loop
    perform pg_advisory_xact_lock(v_h);
  end loop;

  -- 3. Pod zámky znovu, a spárovat.
  for v_i in 1 .. v_pocet loop
    if app.uklid_faktur_jista_platba(p_tenant, v_faktury[v_i]) is distinct from v_platby[v_i] then
      raise exception 'Faktura % se mezitím změnila (párování, stav nebo nová platba). Pusťte suchý běh znovu — nic se neoznačilo.', v_faktury[v_i]
        using errcode = 'check_violation';
    end if;
    select t.castka_haleru into v_castka
      from public.transakce t
     where t.id = v_platby[v_i] and t.tenant_id = p_tenant;
    perform app.sparovat_platbu_s_fakturou(p_tenant, v_platby[v_i], v_faktury[v_i], v_castka, 1);
  end loop;

  perform app.audit(p_tenant, 'finance.uklid_faktur_uhrazeno', 'uklid_faktur', null, null, null,
                    jsonb_build_object('pocet', v_pocet, 'faktury', to_jsonb(v_faktury), 'platby', to_jsonb(v_platby)));
  return v_pocet;
end $$;

revoke all on function app.uklid_faktur_oznacit_uhrazene(uuid, uuid[], integer) from public, anon, authenticated, service_role;
grant execute on function app.uklid_faktur_oznacit_uhrazene(uuid, uuid[], integer) to authenticated;

create function public.uklid_faktur_oznacit_uhrazene(p_tenant uuid, p_faktury uuid[], p_potvrzeny_pocet integer)
returns integer
language sql security invoker set search_path = ''
as $$
  select app.uklid_faktur_oznacit_uhrazene(p_tenant, p_faktury, p_potvrzeny_pocet)
$$;

revoke all on function public.uklid_faktur_oznacit_uhrazene(uuid, uuid[], integer) from public, anon, authenticated, service_role;
grant execute on function public.uklid_faktur_oznacit_uhrazene(uuid, uuid[], integer) to authenticated;
