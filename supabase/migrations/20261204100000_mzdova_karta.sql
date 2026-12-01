-- =====================================================================
-- Foodtab — osobní karta v Docházce: hodiny, předpoklad podle Rozpisu
-- a podklad pro orientační čistou mzdu a náklady zaměstnavatele
--
-- Zadání Šéfíka 1. 12. 2026: „u docházky bych tu osobní kartu
-- s vydělanými penězi respektive hodinami rozšířil na více informací -
-- tzn. přehled odpracovaných hodin, předpokládané hodiny a mzdu dle
-- kalendáře, náklady zaměstnavatele na hrubou a čistou mzdu samozřejmě
-- orientační“.
--
-- Tři oddíly:
--   1. app.plan_podle_rozpisu — plán podle Rozpisu do konce měsíce,
--      VYTAŽENÝ z public.vydelky_prehled, výpočet beze změny
--   2. public.vydelky_prehled — totéž tělo, plán volá oddíl 1
--   3. public.mzdova_karta — jeden člověk za měsíc: odpracováno,
--      plán, zálohy měsíce a druh úvazku
--
-- ---------------------------------------------------------------------
-- CO DATABÁZE NEPOČÍTÁ
-- Čistou mzdu, odvody a daň. Ty počítá aplikace z hrubé částky
-- (lib/mzda-orientacne.ts): sazby jsou zákonné, ne data firmy, mění se
-- jednou za rok a patří k nim zdroje. Databáze dává jen hrubá čísla,
-- která už dnes počítá (app.earnings, plán), a druh úvazku. Sazby
-- hodinové zůstávají zavřené — ven jde jen hotová částka.
--
-- ---------------------------------------------------------------------
-- PROČ VYTAŽENÝ PLÁN (oddíl 1)
-- Paušál přestávky je od 24. 9. na dvou místech: app.worked_minutes
-- a plán ve vydelky_prehled (POZOR v 20260924140000_vydelky_prehled.sql).
-- Karta plán potřebuje taky. Třetí opis by byl třetí místo, které se
-- může tiše rozejít se mzdou — proto plán jako funkce a Výdělky i karta
-- volají tutéž. Kontrola shody v krok55 (směna odpracovaná podle plánu
-- dá worked_minutes == plán) tím hlídá i kartu.
--
-- Tělo je opis 1:1 bočního spojení `p` z vydelky_prehled
-- (20261203100000_zalohy_mesic.sql). Jediný rozdíl: `e` a `m` byly
-- řádky vnějšího dotazu, teď si je funkce najde sama podle parametrů.
-- krok142 porovná plán karty s plánem Výdělků u týchž lidí.
--
-- ---------------------------------------------------------------------
-- „PŘEDPOKLÁDANÉ HODINY A MZDA DLE KALENDÁŘE“ = ZBYTEK MĚSÍCE PODLE ROZPISU
-- Stejné pravidlo jako sloupec „Podle rozpisu“ ve Výdělcích (bod 5
-- ve 20260924140000): směny od dnešního provozního dne do konce měsíce,
-- bez zrušených a bez dnů, které už mají odpracované minuty. Ne fond
-- pracovní doby (pracovní dny × 8 h): u brigádníků na dohody nic
-- neznamená a ani u HPP v gastru se podle něj neplánuje. Otázka 306.
-- Předpoklad za měsíc = odpracováno + plán; sčítá aplikace.
--
-- ---------------------------------------------------------------------
-- KDO VIDÍ ČÍ KARTU (pravidlo 4)
--   * Svou každý člen firmy propojený se zaměstnancem (jako
--     muj_pracovni_ucet) — bez parametru zaměstnance, nebo s vlastním id.
--   * Cizí jen s payroll.read, podmínkou z vydelky_prehled (bod 8):
--     člověk bez pobočky jen s právem za firmu, ostatní can_read_scoped
--     podle domovské pobočky.
--   * Bez práva tiše prázdno — kdo nemá právo, nezjistí ani to, jestli
--     ten člověk v měsíci něco odpracoval.
--
-- ZÁLOHY: měsíc zálohy (20261203100000), všechny pobočky, i nepotvrzené,
-- bez stornovaných — jako vydelky_prehled. U VLASTNÍ karty platí volba
-- firmy zalohy_zobrazeni (neukazovat = NULL), jako na Můj výdělek.
-- U cizí ne: volba je o tom, co vidí zaměstnanci (bod 6 ve vydelky_prehled).
--
-- Mzdy, docházka a zálohy nikdy do jazykového modelu (pravidlo 8).
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. app.plan_podle_rozpisu — zbytek měsíce podle Rozpisu
-- ---------------------------------------------------------------------

create function app.plan_podle_rozpisu(p_employee uuid, p_mesic date)
returns table (
  minut       integer,
  haleru      bigint,
  sazba_chybi boolean,
  smen        integer
)
language sql stable set search_path = ''
as $$
  select p.minut, p.haleru, p.sazba_chybi, p.smen
  -- p_mesic může být kterýkoli den měsíce (bod 6 ve vydelky_prehled).
  from (select date_trunc('month', p_mesic)::date as od,
               app.konec_mesice(p_mesic)          as do_) m
  cross join public.employees e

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
  where e.id = p_employee;
$$;

comment on function app.plan_podle_rozpisu(uuid, date) is
  'Plán podle Rozpisu do konce měsíce (bod 5 ve 20260924140000): minuty, '
  'hrubá částka, den bez sazby, počet směn. Jediné místo pro Výdělky '
  'i osobní kartu. Jen pro definer funkce.';

revoke all on function app.plan_podle_rozpisu(uuid, date) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 2. public.vydelky_prehled — plán z oddílu 1
--
-- Tělo z 20261203100000_zalohy_mesic.sql. Boční spojení `p` je teď
-- volání app.plan_podle_rozpisu; signatura, sloupce, práva, zálohy
-- i řazení beze změny; create or replace granty i komentář nechá.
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

  -- PLÁN PODLE ROZPISU (bod 5): app.plan_podle_rozpisu, oddíl 1 téhle
  -- migrace. Výpočet beze změny, jen na jednom místě pro Výdělky i kartu.
  cross join lateral app.plan_podle_rozpisu(e.id, m.od) p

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
-- 3. public.mzdova_karta — osobní karta za měsíc
--
-- Jeden řádek, nebo nic. p_employee NULL = já (podle přihlášení).
-- Sloupce jsou kontrakt s aplikací (app/[rozsah]/dochazka/karta.tsx).
-- ---------------------------------------------------------------------

create function public.mzdova_karta(
  p_tenant   uuid,
  p_mesic    date,
  p_employee uuid default null
)
returns table (
  employee_id       uuid,
  vlastni           boolean,
  uvazek            text,
  odpracovano_minut integer,
  vydelano_haleru   bigint,
  sazba_chybi       boolean,
  plan_minut        integer,
  plan_haleru       bigint,
  plan_sazba_chybi  boolean,
  plan_smen         integer,
  zalohy_haleru     bigint,
  zobrazeni         text
)
language sql stable security definer set search_path = ''
as $$
  select e.id,
         ja.vlastni,
         e.employment_type,
         v.odpracovano_minut,
         v.vydelano_haleru::bigint,
         v.sazba_chybi,
         p.minut,
         p.haleru,
         p.sazba_chybi,
         p.smen,
         -- U vlastní karty volba firmy; u cizí vedení vidí vždycky.
         case when ja.vlastni and n.zobrazeni = 'neukazovat' then null else z.soucet end,
         case when ja.vlastni then n.zobrazeni else 'odecitat' end
  from (select date_trunc('month', p_mesic)::date as od) m
  cross join public.employees e
  cross join lateral (
    select coalesce(e.user_id = (select auth.uid()), false) as vlastni
  ) ja
  cross join lateral app.earnings(e.id, m.od) v
  cross join lateral app.plan_podle_rozpisu(e.id, m.od) p
  -- Firma zálohy se hlídá zvlášť, jako ve vydelky_prehled: definer
  -- funkce nemá RLS a cizí klíč employee_id firmu nekontroluje.
  cross join lateral (
    select coalesce(sum(a.castka_haleru), 0)::bigint as soucet
    from public.advances a
    where a.employee_id = e.id
      and a.tenant_id = e.tenant_id
      and a.stav <> 'stornovana'
      and a.mesic = m.od
  ) z
  cross join lateral (
    select s.zalohy_zobrazeni as zobrazeni from app.nastaveni(p_tenant) s
  ) n
  -- Pravidlo 7b: uvnitř definer funkce RLS neplatí, firmu i práva si
  -- filtrujeme sami. Každý filtr jednou.
  where e.tenant_id = p_tenant
    and e.deleted_at is null
    and case when p_employee is null then ja.vlastni else e.id = p_employee end
    and case
          -- Svoje: stačí živé členství (jako muj_pracovni_ucet).
          when ja.vlastni then app.is_member(p_tenant)
          -- Cizí: podmínka z vydelky_prehled, bod 8.
          when e.branch_id is null then app.has_access(p_tenant, 'payroll.read', null)
          else app.can_read_scoped(p_tenant, 'payroll.read', e.branch_id)
        end;
$$;

comment on function public.mzdova_karta(uuid, date, uuid) is
  'Osobní karta za měsíc: odpracováno (app.earnings), plán podle Rozpisu '
  '(app.plan_podle_rozpisu), zálohy měsíce a druh úvazku. Svou kartu každý '
  'propojený člen, cizí jen s payroll.read jako vydelky_prehled; bez práva '
  'prázdno. Čistou mzdu a odvody počítá aplikace (lib/mzda-orientacne.ts).';

revoke all on function public.mzdova_karta(uuid, date, uuid) from public, anon;
grant execute on function public.mzdova_karta(uuid, date, uuid) to authenticated;
