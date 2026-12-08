-- =====================================================================
-- Foodtab — záloha patří k měsíci
--
-- Zadání Šéfíka 1. 12. 2026: „u vyplácení záloh přidej možnost aby se
-- vydaná záloha vztahovala k určitému měsíci".
--
-- DO TEĎ se záloha počítala do měsíce podle DNE VÝPLATY (business_date).
-- Záloha za listopad vyplacená 2. 12. tak snížila „zbývá k výplatě"
-- za prosinec a listopad nechala, jak byl.
--
-- CO SE MĚNÍ
--
--   1. `advances.mesic` — první den měsíce, ke kterému záloha patří.
--      Výdělky, Náklady na lidi, Po dnech, Moje zálohy a dlaždice
--      výdělku ji počítají v TOMHLE měsíci, ne podle dne výplaty.
--
--   2. STARÁ DATA: každá dnešní záloha dostane měsíc svého dne výplaty —
--      přesně ten, do kterého se počítala dosud. Žádný dnešní součet se
--      tím nezmění. Pojistka hned za převodem to ověří nad všemi řádky
--      a když by něco nesedělo, celá migrace spadne (nic se nezapíše).
--      Převod jde přes UPDATE, takže spoušť auditu u každé staré zálohy
--      zapíše jeden řádek „mesic: prázdný → měsíc výplaty". To je
--      pravda o tom, co se stalo, a audit se kvůli tomu nevypíná.
--
--   3. VÝCHOZÍ HODNOTA bez klikání = měsíc dne výplaty. Dává ji
--      `vyplatit_zalohu`, když měsíc nepřijde, a spoušť před zápisem
--      u každého jiného zápisu bez měsíce (staré scénáře, ruční oprava
--      v databázi). Spoušť doplní JEN chybějící měsíc, zadaný nemění.
--
--   4. KTERÝ MĚSÍC SMÍ BÝT (otázka 298, nejopatrnější varianta):
--      měsíc výplaty, předchozí, nebo následující. Hlídá to omezení
--      na tabulce (platí pro každou cestu dovnitř) a funkce předem,
--      s hláškou pro člověka.
--
--   5. ZMĚNA MĚSÍCE u vyplacené zálohy: `zmenit_mesic_zalohy`. Smí jen
--      ten, kdo smí zálohu vyplatit a stornovat — `advances.manage` na
--      pobočce, kde byla vydaná (stejné pravidlo jako storno). Kontrola
--      je v databázi, aplikace jen nekreslí tlačítko tomu, kdo nesmí.
--      Nové právo se nezavádí, žádné se neubírá.
--
--   6. „UZAVŘENÝ MĚSÍC" (otázka 299, nejopatrnější varianta): uzávěrku
--      mezd Foodtab nemá (mzdy dělá účetní ve svém programu). Aby se
--      zálohy nehýbaly v mzdách, které už mohou být spočítané, jde
--      měsíc změnit jen DO KONCE MĚSÍCE PO MĚSÍCI VÝPLATY (záloha
--      vyplacená v listopadu do 31. 12.). Pak už ne. Storno zůstává,
--      jak bylo — to se nemění.
--
--   7. ZOPAKOVANÉ ODESLÁNÍ (číslo odeslání, 20261025100000) s JINÝM
--      měsícem není opakování, ale jiná záloha: výplata spadne stejnou
--      hláškou jako u jiné částky nebo osoby. Bez měsíce (stará
--      aplikace) se měsíc nesrovnává.
--
--   8. Varování „odpracováno zatím…" se počítá za měsíc ZÁLOHY.
--
--   9. Seznam Záloh (`zalohy_pobocky`) vrací i měsíc a ukazuje zálohy
--      vyplacené v období I zálohy, které do období patří (otázka 300).
--      Moje nepotvrzené zálohy vracejí měsíc, ať je u výzvy k potvrzení
--      vidět, za který měsíc se záloha počítá.
--
-- PO DNECH (Výdělky → Po dnech, Moje zálohy): záloha stojí v tabulce
-- měsíce, ke kterému patří, na DNI VÝPLATY — i když je to den z jiného
-- měsíce (2. 12. v tabulce listopadu). Den se nemění, aby nelhal, kdy
-- peníze přešly z ruky do ruky; obrazovka u takového dne napíše, za
-- který měsíc se počítá. Součet dnů je tak dál přesně součet po lidech
-- (krok59).
--
-- CO SE SCHVÁLNĚ NEDĚLÁ
--
--   * Ranní přehled (zálohy vyplacené včera) zůstává podle dne výplaty —
--     je to hotovost, která ten den odešla z pokladny.
--   * Potvrzení zálohy (PIN, telefon, majitel) se změnou měsíce nemění.
--     Potvrzuje se převzetí peněz, ne měsíc.
--   * Zaměstnanec o změně měsíce nedostane upozornění (otázka 301); vidí
--     ji v Moje zálohy a změna je v auditu.
--   * Pozastavení záloh změnu měsíce neblokuje — není to nová výplata.
--   * Nic z toho nejde do jazykového modelu (pravidlo 8).
--
-- POZOR NA PGLITE: běží jako superuživatel, sloupcové granty ani RLS se
-- tam neuplatní. Všechno, co se tu rozhoduje, je uvnitř definer funkcí
-- (tam RLS není ani na Supabase) a granty se ve scénáři čtou katalogem.
-- Hlídá krok141.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Sloupec, převod starých dat, pojistka
-- ---------------------------------------------------------------------

alter table public.advances
  add column mesic date;

-- Převod: měsíc dne výplaty, tedy přesně ten, do kterého se záloha
-- počítala dosud. `::timestamp`, ne implicitní převod na timestamptz:
-- výsledek pak nezávisí na časovém pásmu sezení.
update public.advances
   set mesic = date_trunc('month', business_date::timestamp)::date
 where mesic is null;

-- Pojistka nad VŠEMI řádky: kdyby převod udělal cokoli jiného než
-- „měsíc dne výplaty", migrace spadne a nic se nezapíše.
do $$
begin
  if exists (
    select 1 from public.advances a
     where a.mesic is distinct from date_trunc('month', a.business_date::timestamp)::date
  ) then
    raise exception 'Převod záloh nesedí: některá záloha by se počítala do jiného měsíce než dosud.';
  end if;
end $$;

alter table public.advances
  alter column mesic set not null;

-- Vždy první den měsíce. Bez toho by `mesic = 1. 11.` minulo zálohu
-- zapsanou jako 15. 11. a tiše by vypadla ze součtu.
alter table public.advances
  add constraint advances_mesic_prvni_den
  check (mesic = date_trunc('month', mesic::timestamp)::date);

-- Otázka 298: měsíc výplaty, předchozí, nebo následující. Na tabulce,
-- aby to platilo i pro cestu dovnitř, která dnes není.
alter table public.advances
  add constraint advances_mesic_u_vyplaty
  check (
    mesic between (date_trunc('month', business_date::timestamp) - interval '1 month')::date
              and (date_trunc('month', business_date::timestamp) + interval '1 month')::date
  );

create index advances_zamestnanec_mesic
  on public.advances (employee_id, mesic);

comment on column public.advances.mesic is
  'První den měsíce, do kterého se záloha počítá (výdělky, zbývá k výplatě, '
  'náklady na lidi). Výchozí = měsíc dne výplaty; smí být předchozí nebo '
  'následující. Zálohy z doby před 3. 12. 2026 mají měsíc dne výplaty.';

-- Sloupcové granty (20260901220000): bez tohohle by obrazovky měsíc
-- přímo z tabulky nepřečetly. Zápis dál jen přes funkce.
grant select (mesic) on public.advances to authenticated;


-- ---------------------------------------------------------------------
-- 2. Výchozí měsíc u zápisu bez něj
--
-- Doplní JEN chybějící měsíc. Zadaný nemění — ani špatný: ten musí
-- spadnout na omezení výš, ne se tiše opravit.
-- ---------------------------------------------------------------------

create function app.zaloha_vychozi_mesic()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.mesic is null then
    new.mesic := date_trunc('month', new.business_date::timestamp)::date;
  end if;
  return new;
end;
$$;

revoke all on function app.zaloha_vychozi_mesic() from public, anon, authenticated;

create trigger trg_zaloha_mesic
  before insert on public.advances
  for each row execute function app.zaloha_vychozi_mesic();


-- ---------------------------------------------------------------------
-- 3. public.vyplatit_zalohu s měsícem
--
-- Tělo z 20261025100000_zalohy_jedno_odeslani.sql (poslední definice).
-- Mění se jen:
--   * nový parametr p_mesic (kterýkoli den měsíce; NULL = měsíc výplaty);
--   * kontrola rozsahu měsíce (otázka 298) s hláškou;
--   * opakování s jiným měsícem spadne (hlavička, bod 7);
--   * varování se počítá za měsíc zálohy (bod 8);
--   * zápis měsíce a měsíc v upozornění příjemci.
-- Právo, pobočka výdeje, „patří", pozastavení, částka, číslo odeslání,
-- audit i upozornění jsou beze změny.
--
-- Signatura se mění (sedmý parametr), proto drop + create a granty
-- znovu. Šestiparametrová podoba zmizí, aby PostgREST neměl dva
-- kandidáty (krok57, oddíl 7; krok101). Volání bez p_mesic dál projde.
-- ---------------------------------------------------------------------

drop function public.vyplatit_zalohu(uuid, uuid, integer, text, uuid, uuid);

create function public.vyplatit_zalohu(
  p_tenant   uuid,
  p_employee uuid,
  p_castka   integer,
  p_poznamka text default '',
  p_branch   uuid default null,
  p_klic     uuid default null,
  p_mesic    date default null
)
returns table (
  zaloha          uuid,
  varovani        text,
  vydelano_haleru integer,
  opakovane       boolean
)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_branch    uuid;
  v_domovska  uuid;
  v_jmeno     text;
  v_uziv      uuid;
  v_id        uuid;
  v_vydelano  integer;
  v_zalohy    integer;
  v_max       integer;
  v_den       date;
  v_mesic     date;
  v_varovani  text := null;
  v_opakovane boolean := false;
begin
  select e.branch_id, e.full_name, e.user_id into v_domovska, v_jmeno, v_uziv
  from public.employees e
  where e.id = p_employee and e.tenant_id = p_tenant and e.deleted_at is null;

  if not found then
    raise exception 'Zaměstnanec nepatří téhle firmě.' using errcode = 'no_data_found';
  end if;

  -- Pobočka VÝDEJE. Bez ní (stará aplikace) domovská, jako dřív.
  v_branch := coalesce(p_branch, v_domovska);

  if v_branch is null then
    raise exception 'Vyberte pobočku, na které zálohu vydáváte.'
      using errcode = 'check_violation';
  end if;

  -- Právo PRVNÍ — před firmou pobočky i před „patří". Kdo ho na pobočce
  -- výdeje nemá, nedozví se z hlášky nic o pobočce ani o lidech.
  -- A ani o tom, jestli číslo odeslání už někde je.
  if not app.has_access(p_tenant, 'advances.manage', v_branch) then
    raise exception 'Vyplácet zálohy smí jen ten, kdo na to má oprávnění.'
      using errcode = 'insufficient_privilege';
  end if;

  -- Pobočka téže firmy. `has_access` to u celofiremního členství
  -- nezastaví — viz hlavička 20260924120000.
  if not exists (
    select 1 from public.branches b
    where b.id = v_branch and b.tenant_id = p_tenant
  ) then
    raise exception 'Taková pobočka tu není.' using errcode = 'no_data_found';
  end if;

  -- TOTÉŽ ODESLÁNÍ PODRUHÉ (25. 10. 2026). První pokus už zálohu
  -- zapsal; „patří" ani pozastavení se znovu neptají — kdyby se mezitím
  -- změnily, obsluha by dostala chybu u zálohy, která zapsaná JE.
  select k.zaloha, k.den into v_id, v_den
  from app.zaloha_podle_klice(p_tenant, p_klic, p_employee, p_castka, v_branch) k;
  v_opakovane := v_id is not null;

  if v_opakovane then
    -- Měsíc té první zálohy. Jestli sedí s požadovaným, se ptá až níž,
    -- jednou pro obě cesty k opakování (i pro souběh).
    select a.mesic into v_mesic from public.advances a where a.id = v_id;
  else
    -- Provozní den POBOČKY VÝDEJE, ne domovské (kiosek, viz 20260924120000).
    v_den := app.business_date(v_branch, now());

    -- Na pobočce výdeje musí „patřit" — stejné pravidlo jako nabídka.
    --
    -- Okno ±7 dní MUSÍ zůstat shodné s výchozím `okno = 7`
    -- v lib/lide-pobocky.ts (`lideProZalohy`) — s tím obrazovka volá
    -- nabídku „Komu". Viz hlavička 20260924120000.
    if not exists (
      select 1 from app.patri_k_zaloze(p_tenant, v_branch, v_den - 7, v_den + 7) k
      where k.employee_id = p_employee
    ) then
      raise exception 'Tenhle člověk na téhle pobočce nepracuje.'
        using errcode = 'check_violation';
    end if;

    -- ODMÍTÁ, NEVARUJE. Viz hlavička 20260902040000.
    if app.zalohy_pozastavene(p_tenant, p_employee) then
      raise exception
        'Tomuhle zaměstnanci jsou zálohy pozastavené. Povolit je může jen ten, kdo spravuje mzdy.'
        using errcode = 'insufficient_privilege';
    end if;

    if p_castka is null or p_castka <= 0 then
      raise exception 'Částka musí být kladná.' using errcode = 'check_violation';
    end if;

    -- MĚSÍC ZÁLOHY (3. 12. 2026). Bez něj měsíc dne výplaty. Kterýkoli
    -- den se ořízne na první den měsíce.
    v_mesic := coalesce(date_trunc('month', p_mesic::timestamp)::date,
                        date_trunc('month', v_den::timestamp)::date);

    -- Otázka 298. Totéž hlídá omezení advances_mesic_u_vyplaty; tady
    -- kvůli hlášce pro člověka, ne kvůli názvu omezení.
    if v_mesic < (date_trunc('month', v_den::timestamp) - interval '1 month')::date
       or v_mesic > (date_trunc('month', v_den::timestamp) + interval '1 month')::date then
      raise exception
        'Zálohu jde přiřadit jen k měsíci výplaty, k předchozímu nebo k následujícímu.'
        using errcode = 'check_violation';
    end if;
  end if;

  -- Kolik má za MĚSÍC ZÁLOHY odpracováno a kolik už za něj dostal.
  -- Slouží JEN k varování. Záloha tohoto odeslání se do „už dostal"
  -- nepočítá — u opakování by se jinak varování spočítalo s ní dvakrát.
  select v.vydelano_haleru into v_vydelano
  from app.earnings(p_employee, v_mesic) v;

  select coalesce(sum(a.castka_haleru), 0)::integer into v_zalohy
  from public.advances a
  where a.employee_id = p_employee
    and a.tenant_id = p_tenant
    and a.stav <> 'stornovana'
    and a.mesic = v_mesic
    and (p_klic is null or a.klic_odeslani is distinct from p_klic);

  select s.zaloha_max_haleru into v_max from app.nastaveni(p_tenant) s;

  if v_max is not null and p_castka > v_max then
    v_varovani := 'Firma má nastavenou horní mez ' || app.koruny(v_max)
      || ' a vyplácíte ' || app.koruny(p_castka) || '.';
  elsif coalesce(v_vydelano, 0) < v_zalohy + p_castka then
    v_varovani := case
      when v_mesic = date_trunc('month', v_den::timestamp)::date then
        'Odpracováno zatím ' || app.koruny(coalesce(v_vydelano, 0))
        || ', po téhle záloze bude vyplaceno ' || app.koruny(v_zalohy + p_castka) || '.'
      else
        'V měsíci, ke kterému záloha patří, je odpracováno zatím '
        || app.koruny(coalesce(v_vydelano, 0))
        || ', po téhle záloze bude za něj vyplaceno ' || app.koruny(v_zalohy + p_castka) || '.'
    end;
  end if;

  if not v_opakovane then
    insert into public.advances
      (tenant_id, branch_id, employee_id, castka_haleru, business_date,
       vyplatil, poznamka, klic_odeslani, mesic)
    values (p_tenant, v_branch, p_employee, p_castka, v_den,
            (select auth.uid()), coalesce(btrim(p_poznamka), ''), p_klic, v_mesic)
    on conflict (tenant_id, klic_odeslani) where klic_odeslani is not null
    do nothing
    returning id into v_id;

    -- Souběh: totéž odeslání mezitím zapsal druhý požadavek (dvojí
    -- ťuknutí). Index počkal na jeho dokončení; teď je jeho záloha
    -- vidět a vrací se ona.
    if v_id is null then
      select k.zaloha, k.den into v_id, v_den
      from app.zaloha_podle_klice(p_tenant, p_klic, p_employee, p_castka, v_branch) k;
      v_opakovane := true;
    end if;
  end if;

  -- Totéž číslo odeslání s JINÝM měsícem je jiná záloha, ne opakování
  -- (hlavička, bod 7). Hláška schválně stejná jako u jiné částky nebo
  -- osoby (app.zaloha_podle_klice). Bez p_mesic se nesrovnává.
  if v_opakovane and p_mesic is not null
     and date_trunc('month', p_mesic::timestamp)::date
         is distinct from (select a.mesic from public.advances a where a.id = v_id) then
    raise exception
      'Tohle odeslání už patří jiné záloze. Načtěte stránku znovu a zálohu vyplňte znovu.'
      using errcode = 'check_violation';
  end if;

  if not v_opakovane then
    perform app.audit(p_tenant, 'advance.vyplaceno', 'advance', v_id::text, v_branch,
                      null, jsonb_build_object('castka_haleru', p_castka,
                                               'mesic', v_mesic,
                                               'varovani', v_varovani));

    -- 25. 9. 2026: přes Notification Service, ne přímým insertem — viz
    -- hlavička 20260925140000, bod 7.
    if v_uziv is not null then
      perform app.notifikovat(
        p_tenant, v_uziv, 'zaloha.vyplacena',
        jsonb_build_object('castka_haleru', p_castka, 'zaloha', v_id, 'den', v_den,
                           'mesic', v_mesic),
        'normal', v_branch, null, 'zaloha', v_id, null
      );
    end if;
  end if;

  return query select v_id, v_varovani, coalesce(v_vydelano, 0), v_opakovane;
end;
$$;

comment on function public.vyplatit_zalohu(uuid, uuid, integer, text, uuid, uuid, date) is
  'Zapíše vyplacenou zálohu na pobočce výdeje, k měsíci p_mesic (NULL = '
  'měsíc výplaty; smí být předchozí nebo následující). Totéž odeslání '
  '(p_klic) podruhé novou zálohu nezapíše a vrátí první s opakovane = true. '
  'Vyšší zálohu neodmítá, jen varuje.';

revoke all on function public.vyplatit_zalohu(uuid, uuid, integer, text, uuid, uuid, date) from public, anon;
grant execute on function public.vyplatit_zalohu(uuid, uuid, integer, text, uuid, uuid, date) to authenticated;


-- ---------------------------------------------------------------------
-- 4. public.zmenit_mesic_zalohy — měsíc u už vyplacené zálohy
--
-- Kdo smí: advances.manage na pobočce VÝDEJE zálohy — totéž pravidlo
-- jako storno (stornovat_zalohu). Právo PRVNÍ: kdo ho nemá, nedozví se
-- z hlášky nic o stavu zálohy ani o měsících.
--
-- Vrací měsíc, který záloha má po volání. Stejný měsíc znovu není
-- chyba — nic se nezapíše a do auditu nic nejde.
-- ---------------------------------------------------------------------

create function public.zmenit_mesic_zalohy(
  p_tenant uuid,
  p_zaloha uuid,
  p_mesic  date
)
returns date
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_zal   public.advances;
  v_novy  date;
  v_dnes  date;
begin
  -- Zamknout: storno a změna měsíce téže zálohy naráz se nesmí minout.
  select * into v_zal from public.advances a
  where a.id = p_zaloha and a.tenant_id = p_tenant
  for update;

  if not found then
    raise exception 'Taková záloha tu není.' using errcode = 'no_data_found';
  end if;

  if not app.has_access(p_tenant, 'advances.manage', v_zal.branch_id) then
    raise exception 'Měsíc u zálohy smí změnit jen ten, kdo zálohy vyplácí.'
      using errcode = 'insufficient_privilege';
  end if;

  if p_mesic is null then
    raise exception 'Vyberte měsíc, ke kterému záloha patří.' using errcode = 'check_violation';
  end if;

  if v_zal.stav = 'stornovana' then
    raise exception 'Stornovaná záloha se do mezd nepočítá — měsíc se u ní nemění.'
      using errcode = 'check_violation';
  end if;

  v_novy := date_trunc('month', p_mesic::timestamp)::date;

  -- Otázka 298, totéž co při výplatě: kolem měsíce VÝPLATY, ne dneška.
  if v_novy < (date_trunc('month', v_zal.business_date::timestamp) - interval '1 month')::date
     or v_novy > (date_trunc('month', v_zal.business_date::timestamp) + interval '1 month')::date then
    raise exception
      'Zálohu jde přiřadit jen k měsíci výplaty, k předchozímu nebo k následujícímu.'
      using errcode = 'check_violation';
  end if;

  -- Otázka 299: jen do konce měsíce po měsíci výplaty. Provozní den
  -- pobočky výdeje, ne kalendář serveru (pravidlo 11).
  v_dnes := app.business_date(v_zal.branch_id, now());
  if v_dnes >= (date_trunc('month', v_zal.business_date::timestamp) + interval '2 months')::date then
    raise exception
      'Měsíc u zálohy jde změnit jen do konce měsíce, který následuje po výplatě. Mzdy za ty měsíce už mohou být spočítané.'
      using errcode = 'check_violation';
  end if;

  if v_novy = v_zal.mesic then
    return v_novy;
  end if;

  update public.advances
     set mesic = v_novy
   where id = v_zal.id;

  perform app.audit(p_tenant, 'advance.mesic', 'advance', v_zal.id::text, v_zal.branch_id,
                    jsonb_build_object('mesic', v_zal.mesic),
                    jsonb_build_object('mesic', v_novy));

  return v_novy;
end;
$$;

comment on function public.zmenit_mesic_zalohy(uuid, uuid, date) is
  'Změní měsíc, do kterého se záloha počítá. Jen advances.manage na pobočce '
  'výdeje, ne u stornované, jen měsíc výplaty ±1 a jen do konce měsíce po '
  'měsíci výplaty. Do auditu.';

revoke all on function public.zmenit_mesic_zalohy(uuid, uuid, date) from public, anon;
grant execute on function public.zmenit_mesic_zalohy(uuid, uuid, date) to authenticated;


-- ---------------------------------------------------------------------
-- 5. public.vydelky_prehled — zálohy podle měsíce zálohy
--
-- Tělo z 20260924140000_vydelky_prehled.sql (poslední definice). Mění
-- se JEDINÁ podmínka v poddotazu záloh. Signatura, sloupce, práva
-- i řazení beze změny; create or replace granty nechá.
-- ---------------------------------------------------------------------

create or replace function public.vydelky_prehled(
  p_tenant uuid,
  p_branch uuid,
  p_mesic  date
)
returns table (
  employee_id        uuid,
  full_name          text,
  branch_id          uuid,
  odpracovano_minut  integer,
  vydelano_haleru    bigint,
  sazba_chybi        boolean,
  hodinova_haleru    integer,
  plan_minut         integer,
  plan_haleru        bigint,
  plan_sazba_chybi   boolean,
  plan_smen          integer,
  zalohy_haleru      bigint,
  predbezne_haleru   bigint
)
language sql stable security definer set search_path = ''
as $$
  select e.id,
         e.full_name,
         e.branch_id,
         v.odpracovano_minut,
         v.vydelano_haleru::bigint,
         v.sazba_chybi,
         app.rate_at(e.id, least(greatest(d.dnes, m.od), m.do_)),
         p.minut,
         p.haleru,
         p.sazba_chybi,
         p.smen,
         z.soucet,
         v.vydelano_haleru + p.haleru
  -- p_mesic může být kterýkoli den měsíce (bod 6).
  from (select date_trunc('month', p_mesic)::date as od,
               app.konec_mesice(p_mesic)          as do_) m
  cross join public.employees e
  cross join lateral app.earnings(e.id, m.od) v

  -- Dnešní provozní den pro sazbu vedle částky. greatest/least NULL
  -- přeskočí, takže firma bez poboček dostane první den měsíce.
  cross join lateral (
    select coalesce(
             app.business_date(e.branch_id, now()),
             (select min(app.business_date(b.id, now()))
                from public.branches b
               where b.tenant_id = e.tenant_id
                 and b.deleted_at is null)
           ) as dnes
  ) d

  -- PLÁN PODLE ROZPISU (bod 5). Po směnách; částka se zaokrouhlí až ze
  -- součtu. sum(minut × sazba) den bez sazby přeskočí (NULL).
  cross join lateral (
    select coalesce(sum(s.minut), 0)::integer                               as minut,
           coalesce(round(sum(s.minut::numeric * s.sazba) / 60), 0)::bigint as haleru,
           coalesce(bool_or(s.sazba is null), false)                        as sazba_chybi,
           count(*)::integer                                                as smen
    from (
      select app.rate_at(e.id, pd.den) as sazba,
             /*
               Paušál na každou část zvlášť — opis podmínky z
               app.worked_minutes, viz POZOR v hlavičce. Chybějící řádek
               tenant_settings i NULL v prestavka_platna_od dají ve
               srovnání NULL, takže se odečte 0. Stejně jako tam.
             */
             (select sum(greatest(0, c.hruba - case
                       when pd.den >= ts.prestavka_platna_od
                        and coalesce(b.prestavka_minut, ts.prestavka_minut) > 0
                        and c.hruba >= coalesce(b.prestavka_od_minut, ts.prestavka_od_minut)
                       then coalesce(b.prestavka_minut, ts.prestavka_minut)
                       else 0
                     end))
                from unnest(case
                       /*
                         Trhaná směna, pauza celá uvnitř: dvě části, jako
                         dva páry příchod→odchod. Pauza mimo směnu (ulozit_smenu
                         to jen varuje) se nedá rozdělit — odečte se jako
                         v Rozpisu a zbytek je jedna část.
                       */
                       when h.do_pauzy + h.pauza <= h.hruba
                         then array[h.do_pauzy, h.hruba - h.do_pauzy - h.pauza]
                       else array[greatest(0, h.hruba - coalesce(h.pauza, 0))]
                     end) c(hruba)) as minut
      from public.shifts sm
      join public.branches b on b.id = sm.branch_id
      left join public.tenant_settings ts on ts.tenant_id = e.tenant_id
      -- Provozní den směny (bod 5): začátek směny jako okamžik v pásmu
      -- pobočky, z něj provozní den — totéž, co spočítá spoušť docházky
      -- z příchodu podle plánu.
      cross join lateral (
        select app.business_date(
                 sm.branch_id,
                 (sm.shift_date + sm.starts_at) at time zone app.zona_pobocky(sm.branch_id)
               ) as den
      ) pd
      -- Délky v minutách. Konec dřív než začátek je druhý den, ne zápor
      -- (app.delka_smeny_minut). Pauza jen s oběma časy, jako v Rozpisu.
      cross join lateral (
        select app.delka_smeny_minut(sm.starts_at, sm.ends_at) as hruba,
               app.delka_smeny_minut(sm.pauza_od, sm.pauza_do)  as pauza,
               (extract(epoch from sm.pauza_od)::integer
                  - extract(epoch from sm.starts_at)::integer + 86400) % 86400 / 60
                                                                as do_pauzy
      ) h
      where sm.employee_id = e.id
        and sm.tenant_id = e.tenant_id
        and sm.status <> 'cancelled'
        and sm.shift_date between m.od and m.do_
        and pd.den >= app.business_date(sm.branch_id, now())
        -- Den s docházkou se nepočítá dvakrát. Od m.od − 1: noční směna
        -- 1. dne patří provozně ještě do minulého měsíce. Jen kladné
        -- minuty — nulový pár (bod 5) den nevyřadí.
        and not exists (
          select 1 from app.worked_minutes(e.id, m.od - 1, m.do_) w
          where w.den = pd.den
            and w.minut > 0
        )
    ) s
  ) p

  -- ZÁLOHY (bod 6): všechny pobočky, i nepotvrzené, bez stornovaných.
  -- Firma zálohy se hlídá zvlášť, jako u směn: definer funkce nemá RLS
  -- a cizí klíč employee_id firmu nekontroluje.
  cross join lateral (
    select coalesce(sum(a.castka_haleru), 0)::bigint as soucet
    from public.advances a
    where a.employee_id = e.id
      and a.tenant_id = e.tenant_id
      and a.stav <> 'stornovana'
      -- Měsíc ZÁLOHY, ne den výplaty (20261203100000).
      and a.mesic = m.od
  ) z

  -- Pravidlo 7b: uvnitř definer funkce RLS neplatí, firmu i práva si
  -- filtrujeme sami. Každý filtr jednou.
  where e.tenant_id = p_tenant
    and e.deleted_at is null
    and (p_branch is null or e.branch_id = p_branch)
    and case
          when e.branch_id is null
            then app.has_access(p_tenant, 'payroll.read', null)
          else app.can_read_scoped(p_tenant, 'payroll.read', e.branch_id)
        end
    and (v.odpracovano_minut > 0 or p.smen > 0 or z.soucet > 0)
  order by e.full_name;
$$;


-- ---------------------------------------------------------------------
-- 6. public.vydelky_po_dnech — zálohy měsíce na dni výplaty
--
-- Tělo z 20260925130000_ucet_a_naklady.sql. Mění se jen podmínka
-- měsíce v CTE záloh; den zůstává den výplaty (viz hlavička, PO DNECH).
-- ---------------------------------------------------------------------

create or replace function public.vydelky_po_dnech(
  p_tenant uuid,
  p_branch uuid,
  p_mesic  date
)
returns table (
  den                 date,
  lidi                integer,
  odpracovano_minut   integer,
  mzdy_haleru         bigint,
  bez_sazby_lidi      integer,
  zalohy_haleru       bigint,
  zaloh               integer,
  zaloh_nepotvrzenych integer
)
language sql stable security definer set search_path = ''
as $$
  with lide as (
    -- Pravidlo 7b: uvnitř definer funkce RLS neplatí, firmu i práva si
    -- filtrujeme sami. Každý filtr jednou. Podmínka práv je opsaná
    -- z vydelky_prehled — kdo mění jednu, mění obě.
    select e.id, e.tenant_id
    from public.employees e
    where e.tenant_id = p_tenant
      and e.deleted_at is null
      and (p_branch is null or e.branch_id = p_branch)
      and case
            when e.branch_id is null
              then app.has_access(p_tenant, 'payroll.read', null)
            else app.can_read_scoped(p_tenant, 'payroll.read', e.branch_id)
          end
  ),
  prace as (
    -- mzdy: sum() den bez sazby přeskočí; když ten den pracovali jen
    -- lidé bez sazby, zůstane NULL — ne nula (bod F).
    select v.den,
           count(*)::integer                                 as lidi,
           sum(v.minut)::integer                             as minut,
           sum(v.haleru)::bigint                             as mzdy,
           count(*) filter (where v.sazba is null)::integer  as bez_sazby
    from lide l
    cross join lateral app.vydelek_po_dnech(l.id, p_mesic) v
    group by v.den
  ),
  zalohy as (
    -- Firma zálohy se hlídá zvlášť (a.tenant_id = l.tenant_id): cizí
    -- klíč employee_id firmu nekontroluje a filtr v definer funkci nesmí
    -- stát na tom, že dnešní RPC je jediná cesta dovnitř.
    select a.business_date                                         as den,
           sum(a.castka_haleru)::bigint                            as haleru,
           count(*)::integer                                       as pocet,
           count(*) filter (where a.stav = 'nepotvrzena')::integer as nepotvrzenych
    from lide l
    join public.advances a on a.employee_id = l.id
                          and a.tenant_id = l.tenant_id
    where a.stav <> 'stornovana'
      and a.mesic = date_trunc('month', p_mesic)::date  -- měsíc zálohy, ne den výplaty (20261203100000)
    group by a.business_date
  )
  select coalesce(p.den, z.den),
         coalesce(p.lidi, 0),
         coalesce(p.minut, 0),
         p.mzdy,
         coalesce(p.bez_sazby, 0),
         coalesce(z.haleru, 0),
         coalesce(z.pocet, 0),
         coalesce(z.nepotvrzenych, 0)
  from prace p
  full join zalohy z on z.den = p.den
  order by 1;
$$;


-- ---------------------------------------------------------------------
-- 7. public.muj_pracovni_ucet — totéž pro vlastní účet
--
-- Tělo z 20260925130000_ucet_a_naklady.sql. Mění se jen podmínka
-- měsíce v CTE záloh. Průběžný zůstatek se řadí podle dne, takže
-- záloha za listopad vyplacená 2. 12. stojí na konci listopadu a ten
-- poslední zůstatek je přesně „zbývá k výplatě" za listopad.
-- ---------------------------------------------------------------------

create or replace function public.muj_pracovni_ucet(p_tenant uuid, p_mesic date)
returns table (
  den                 date,
  odpracovano_minut   integer,
  hodinova_haleru     integer,
  vydelano_haleru     bigint,
  sazba_chybi         boolean,
  zalohy_haleru       bigint,
  zaloh               integer,
  zaloh_nepotvrzenych integer,
  zustatek_haleru     bigint,
  zustatek_neuplny    boolean,
  zobrazeni           text
)
language sql stable security definer set search_path = ''
as $$
  with ja as (
    -- Jen já (bod H). Pravidlo 7b: každý filtr jednou.
    select e.id, e.tenant_id
    from public.employees e
    where e.tenant_id = p_tenant
      and e.user_id = (select auth.uid())
      and e.deleted_at is null
      and app.is_member(p_tenant)
  ),
  volba as (
    select s.zalohy_zobrazeni as zobrazeni from app.nastaveni(p_tenant) s
  ),
  prace as (
    select v.den, v.minut, v.sazba, v.haleru
    from ja
    cross join lateral app.vydelek_po_dnech(ja.id, p_mesic) v
  ),
  zalohy as (
    -- Při „neukazovat" se zálohy vůbec nenačtou — den, kdy byla jen
    -- záloha, pak v účtu není (bod I). Firma zálohy zvlášť, jako výš.
    select a.business_date                                         as den,
           sum(a.castka_haleru)::bigint                            as haleru,
           count(*)::integer                                       as pocet,
           count(*) filter (where a.stav = 'nepotvrzena')::integer as nepotvrzenych
    from ja
    join public.advances a on a.employee_id = ja.id
                          and a.tenant_id = ja.tenant_id
    cross join volba
    where a.stav <> 'stornovana'
      and a.mesic = date_trunc('month', p_mesic)::date  -- měsíc zálohy, ne den výplaty (20261203100000)
      and volba.zobrazeni <> 'neukazovat'
    group by a.business_date
  ),
  dny as (
    select coalesce(p.den, z.den)                  as den,
           coalesce(p.minut, 0)                    as minut,
           p.sazba,
           p.haleru,
           (p.den is not null and p.sazba is null) as bez_sazby,
           coalesce(z.haleru, 0)                   as zal,
           coalesce(z.pocet, 0)                    as zal_pocet,
           coalesce(z.nepotvrzenych, 0)            as zal_nepotvrzenych
    from prace p
    full join zalohy z on z.den = p.den
  )
  select d.den,
         d.minut,
         d.sazba,
         d.haleru,
         d.bez_sazby,
         case when v.zobrazeni <> 'neukazovat' then d.zal end,
         case when v.zobrazeni <> 'neukazovat' then d.zal_pocet end,
         case when v.zobrazeni <> 'neukazovat' then d.zal_nepotvrzenych end,
         -- Bod J: den bez sazby se počítá nulou, příznak nese sloupec vedle.
         case when v.zobrazeni = 'odecitat'
              then (sum(coalesce(d.haleru, 0)) over w - sum(d.zal) over w)::bigint
         end,
         bool_or(d.bez_sazby) over w,
         v.zobrazeni
  from dny d
  cross join volba v
  window w as (order by d.den)
  order by d.den;
$$;


-- ---------------------------------------------------------------------
-- 8. public.muj_vyplatni_prehled — totéž pro dlaždici výdělku
--
-- Tělo z 20260925130000_ucet_a_naklady.sql. Mění se jen podmínka
-- měsíce v poddotazu záloh.
-- ---------------------------------------------------------------------

create or replace function public.muj_vyplatni_prehled(p_tenant uuid, p_mesic date)
returns table (
  odpracovano_minut   integer,
  vydelano_haleru     integer,
  zalohy_haleru       integer,
  zbyva_haleru        integer,
  zaloh_nepotvrzenych integer,
  zalohy_pozastavene  boolean,
  zobrazeni           text,
  sazba_chybi         boolean,
  hodinova_haleru     integer,
  dnu_bez_dochazky    integer
)
language sql stable security definer set search_path = ''
as $$
  select
    v.odpracovano_minut,
    v.vydelano_haleru,
    z.soucet,
    v.vydelano_haleru - z.soucet,
    z.nepotvrzenych,
    app.zalohy_pozastavene(p_tenant, e.id),
    (select s.zalohy_zobrazeni from app.nastaveni(p_tenant) s),
    v.sazba_chybi,
    app.rate_at(e.id, app.konec_mesice(p_mesic)),
    v.dnu_bez_dochazky
  from public.employees e
  cross join lateral app.earnings(e.id, p_mesic) v
  cross join lateral (
    select
      coalesce(sum(a.castka_haleru), 0)::integer as soucet,
      coalesce(count(*) filter (where a.stav = 'nepotvrzena'), 0)::integer as nepotvrzenych
    from public.advances a
    where a.employee_id = e.id
      and a.tenant_id = e.tenant_id
      and a.stav <> 'stornovana'
      and a.mesic = date_trunc('month', p_mesic)::date  -- měsíc zálohy, ne den výplaty (20261203100000)
  ) z
  where e.tenant_id = p_tenant
    and e.user_id = (select auth.uid())
    and e.deleted_at is null
    and app.is_member(p_tenant)
  limit 1;
$$;


-- ---------------------------------------------------------------------
-- 9. public.zalohy_pobocky — s měsícem
--
-- Tělo z 20260925140000_zalohy_potvrzeni.sql. Mění se:
--   * nový sloupec `mesic` na konci;
--   * období: vyplacené v něm, NEBO patřící do jeho měsíců (otázka
--     300) — záloha za prosinec vyplacená 28. 11. je v seznamu prosince
--     i listopadu, s měsícem u sebe.
-- Práva (advances.manage nebo payroll.read na pobočce zálohy) beze
-- změny. Drop + create, protože se mění výstupní sloupce.
-- ---------------------------------------------------------------------

drop function public.zalohy_pobocky(uuid, date, date, uuid);

create function public.zalohy_pobocky(
  p_tenant uuid,
  p_od     date,
  p_do     date,
  p_branch uuid default null
)
returns table (
  id            uuid,
  employee_id   uuid,
  jmeno         text,
  branch_id     uuid,
  castka_haleru integer,
  business_date date,
  stav          text,
  poznamka      text,
  storno_duvod  text,
  vyplaceno_kdy timestamptz,
  potvrzeno_kdy timestamptz,
  potvrzeno_jak text,
  mesic         date
)
language sql stable security definer set search_path = ''
as $$
  select a.id, a.employee_id, e.full_name, a.branch_id, a.castka_haleru,
         a.business_date, a.stav, a.poznamka, a.storno_duvod,
         a.vyplaceno_kdy, a.potvrzeno_kdy, a.potvrzeno_jak, a.mesic
  from public.advances a
  join public.employees e on e.id = a.employee_id
  where a.tenant_id = p_tenant
    and (
      a.business_date between p_od and p_do
      or a.mesic between date_trunc('month', p_od::timestamp)::date and p_do
    )
    and (p_branch is null or a.branch_id = p_branch)
    and (
      app.can_read_scoped(p_tenant, 'advances.manage', a.branch_id)
      or app.can_read_scoped(p_tenant, 'payroll.read', a.branch_id)
    )
  order by a.business_date desc, a.vyplaceno_kdy desc;
$$;

comment on function public.zalohy_pobocky(uuid, date, date, uuid) is
  'Zálohy pro obrazovku Zálohy: vyplacené v období nebo patřící do jeho '
  'měsíců, s měsícem zálohy. Jen pobočky s advances.manage nebo payroll.read.';

revoke all on function public.zalohy_pobocky(uuid, date, date, uuid) from public, anon;
grant execute on function public.zalohy_pobocky(uuid, date, date, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 10. public.moje_nepotvrzene_zalohy — s měsícem
--
-- Tělo z 20260925140000_zalohy_potvrzeni.sql, na konci sloupec `mesic`.
-- Filtry (jen vlastní, nepotvrzené, téhle firmy, živé členství) beze
-- změny. Drop + create, protože se mění výstupní sloupce.
-- ---------------------------------------------------------------------

drop function public.moje_nepotvrzene_zalohy(uuid);

create function public.moje_nepotvrzene_zalohy(p_tenant uuid)
returns table (
  id            uuid,
  castka_haleru integer,
  business_date date,
  vyplaceno_kdy timestamptz,
  vydal         text,
  pobocka       text,
  mesic         date
)
language sql stable security definer set search_path = ''
as $$
  select a.id,
         a.castka_haleru,
         a.business_date,
         a.vyplaceno_kdy,
         coalesce(
           (select v.full_name
              from public.employees v
             where v.tenant_id = a.tenant_id
               and v.user_id   = a.vyplatil
             order by v.deleted_at nulls first
             limit 1),
           (select nullif(btrim(p.full_name), '')
              from public.profiles p
             where p.user_id = a.vyplatil)
         ),
         b.name,
         a.mesic
  from public.advances a
  join public.employees e on e.id = a.employee_id
  join public.branches b on b.id = a.branch_id
  where a.tenant_id = p_tenant
    and a.stav = 'nepotvrzena'
    and e.user_id = (select auth.uid())
    and e.deleted_at is null
    and app.is_member(p_tenant)
  order by a.vyplaceno_kdy;
$$;

comment on function public.moje_nepotvrzene_zalohy(uuid) is
  'Vlastní nepotvrzené zálohy přihlášeného (karta v Moje zálohy) — částka, '
  'den, kdo vydal, pobočka a měsíc zálohy. Stejné filtry jako potvrdit_moji_zalohu.';

revoke all on function public.moje_nepotvrzene_zalohy(uuid) from public, anon;
grant execute on function public.moje_nepotvrzene_zalohy(uuid) to authenticated;
