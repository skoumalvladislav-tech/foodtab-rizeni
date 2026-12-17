-- =====================================================================
-- Foodtab — záloha se odepisuje z odpracovaných dnů
--
-- Zadání Šéfíka 13. 12. 2026: „potřebuji u zadávání záloh aby se záloha
-- odepisovala z odpracovaných dnů - nastav to dle zkušeností
-- z podobných aplikací“.
--
-- Tři části:
--   1. app.prevod_zaloh — kolik záloh z dřívějších měsíců výdělek
--      nepokryl a převádí se dál (jediné místo s tímhle pravidlem)
--   2. public.zaloha_k_vyplaceni — pro formulář výplaty: odpracované dny
--      a výdělek měsíce, zálohy, převod. Z toho „zbývá z odpracovaných
--      dnů“ ještě PŘED vyplacením.
--   3. public.prevody_zaloh — převod po lidech pro Výdělky a osobní kartu
--
-- vydelky_prehled, mzdova_karta ani vyplatit_zalohu se NEMĚNÍ: Výdělky
-- čtou i Finance (rozpočty) a na Finance se teď nesahá; výplata zálohy
-- je peněžní cesta, kterou nic z tohohle nepotřebuje. Převod si aplikace
-- přičte k řádkům sama (lib/zalohy-odpis.ts).
--
-- ---------------------------------------------------------------------
-- JAK TO DĚLAJÍ PODOBNÉ APLIKACE (a co z toho je tady)
--   * Aplikace „výplata na počkání“ (Deputy/Tapcheck, 7shifts, Homebase)
--     pustí zálohu jen z už ODPRACOVANÝCH hodin v období a strhnou ji
--     z nejbližší výplaty. Před výběrem ukážou, kolik je k dispozici.
--     → Formulář ukáže odpracované dny, výdělek, zálohy a „zbývá“
--       dřív, než se hotovost podá.
--   * Mzdové programy (Pohoda a spol.) zálohu odečtou z čisté mzdy
--     měsíce; co mzda nepokryje, „táhne se jako dlužná částka, dokud
--     nebude srovnaná“ — srazí se z další výplaty (zákoník práce § 147
--     odst. 1 písm. c: záloha, kterou je zaměstnanec povinen vrátit).
--     → Převod do dalšího měsíce (oddíl 1).
--   * Mez: výplata na počkání drží zálohu pod výdělkem (často 50–70 %).
--     Tady NEODMÍTÁ (rozhodnutí 1. 9., oddíl 11 bod 3: o penězích
--     rozhoduje majitel) — jen varuje před vyplacením. Mez firmy
--     (zaloha_max_haleru) zůstává, jak byla.
--
-- ROZHODNOUT: (otázka 324) — celé pravidlo převodu výš a níž. Zvolené
-- je nejběžnější a nejopatrnější; co se změní, když má být jinak, je
-- v docs/hlaseni/otazky.md u otázky 324.
--
-- ---------------------------------------------------------------------
-- PRAVIDLO PŘEVODU (oddíl 1)
--   Převod do měsíce M = postupně přes UZAVŘENÉ měsíce před M (ne
--   běžící — ten ještě nedoběhl), od prvního měsíce se zálohou:
--       převod := max(0, převod + zálohy měsíce − vyděláno v měsíci)
--   Opatrnost — nikdy nevymyslet dluh, který nejde doložit:
--   * Měsíc BEZ DOCHÁZKY se nepřevádí: jeho zálohy se nepřičtou a převod
--     jím projde beze změny. Kdo si docházku v aplikaci nezapisuje,
--     tomu aplikace výdělek nezná (13. 12. na ostrých datech: 4 z 6
--     měsíců se zálohou nad výdělek jsou lidé bez docházky v celém roce).
--     Přeplatek takového měsíce zůstane vidět ve Výdělcích u svého
--     měsíce („přeplaceno“), jako dosud.
--   * Měsíc, kde CHYBÍ SAZBA a vyšel by z něj převod: převod NEJDE
--     SPOČÍTAT (NULL a měsíc, od kdy). Vyděláno je bez sazby nižší, než
--     má být, a převod by byl vyšší. Kde vyjde převod 0, nevadí — se
--     sazbou by vyšel taky 0.
--   * Zrušené (stornované) zálohy se nepočítají; měsíc zálohy je ten,
--     ke kterému PATŘÍ (20261203100000), ne den výplaty.
--   Peníze jsou v jednotkách sazeb firmy (čistá, nebo hrubá —
--   20261205100000), stejně jako „Zbývá“ ve Výdělcích.
--
-- KDO CO VIDÍ
--   zaloha_k_vyplaceni: kdo smí člověku zálohu vydat (advances.manage
--     na pobočce výdeje a člověk tam patří — app.patri_k_zaloze, jako
--     vyplatit_zalohu), nebo kdo má na jeho mzdu payroll.read (podmínka
--     z mzdova_karta u cizí karty). Vydávající tím vidí výdělek měsíce —
--     totéž mu dnes řekne varování výplaty („odpracováno zatím …“), jen
--     dřív. ROZHODNOUT: (otázka 324, bod 4).
--   prevody_zaloh: payroll.read jako mzdova_karta; vlastní řádek každý
--     člen, ledaže firma zálohy zaměstnancům neukazuje.
--   Bez práva tiše prázdno.
--
-- Mzdy, docházka a zálohy nikdy do jazykového modelu (pravidlo 8).
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. app.prevod_zaloh — převod záloh nepokrytých výdělkem
--
-- prevod_haleru: dluh z dřívějška, který se odečte v měsíci p_mesic
--   (0 = nic). NULL = nejde spočítat, `nejde_od` říká, ve kterém měsíci
--   chybí sazba.
-- Firmu bere z řádku zaměstnance — zálohy jiné firmy se nepočítají,
-- i kdyby nesly jeho id (cizí klíč firmu nekontroluje).
-- ---------------------------------------------------------------------
create function app.prevod_zaloh(p_employee uuid, p_mesic date)
returns table (
  prevod_haleru integer,
  nejde_od      date
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_mesic   date := date_trunc('month', p_mesic::timestamp)::date;
  v_tenant  uuid;
  v_tento   date;
  v_prevod  bigint := 0;
  v_r       record;
  v_v       record;
begin
  prevod_haleru := 0;
  nejde_od      := null;

  -- Běžící měsíc v pásmu firmy. Do něj se převádí, z něj ještě ne.
  select e.tenant_id,
         date_trunc('month', now() at time zone coalesce(t.timezone, 'Europe/Prague'))::date
    into v_tenant, v_tento
  from public.employees e
  join public.tenants t on t.id = e.tenant_id
  where e.id = p_employee;

  if v_tenant is null then
    return next;
    return;
  end if;

  -- Měsíce od první zálohy do posledního uzavřeného před p_mesic. Bez
  -- zálohy, nebo s první až od hranice dál, generate_series nevrátí nic.
  -- Začátek se bere ze VŠECH záloh toho id: stornovaná nebo cizí firma
  -- ho jen posune dřív a prázdné měsíce se níž přeskočí. Co se POČÍTÁ,
  -- hlídá součet (firma, storno) — filtr napsaný i tady by nešel ověřit.
  for v_r in
    select g.mesic::date as mesic,
           coalesce((select sum(a.castka_haleru)
                     from public.advances a
                     where a.employee_id = p_employee
                       and a.tenant_id = v_tenant
                       and a.stav <> 'stornovana'
                       and a.mesic = g.mesic::date), 0) as zalohy
    from generate_series(
           (select min(a.mesic) from public.advances a
            where a.employee_id = p_employee)::timestamp,
           (least(v_mesic, v_tento) - interval '1 month'),
           interval '1 month'
         ) as g(mesic)
    order by 1
  loop
    -- Bez dluhu a bez zálohy se měsíc nemusí počítat: převod zůstane 0.
    continue when v_prevod = 0 and v_r.zalohy = 0;

    select w.odpracovano_minut, w.vydelano_haleru, w.sazba_chybi
      into v_v
    from app.earnings(p_employee, v_r.mesic) w;

    -- Měsíc bez docházky se nepřevádí (hlavička, PRAVIDLO PŘEVODU).
    continue when coalesce(v_v.odpracovano_minut, 0) = 0;

    v_prevod := greatest(0, v_prevod + v_r.zalohy - coalesce(v_v.vydelano_haleru, 0));

    -- Bez sazby je vyděláno nižší, než má být: převod z toho měsíce
    -- nejde doložit. Převod 0 platí i se sazbou, ten nevadí.
    if v_v.sazba_chybi and v_prevod > 0 then
      prevod_haleru := null;
      nejde_od      := v_r.mesic;
      return next;
      return;
    end if;
  end loop;

  prevod_haleru := v_prevod;
  return next;
end;
$$;

comment on function app.prevod_zaloh(uuid, date) is
  'Zálohy z uzavřených měsíců před p_mesic, které výdělek nepokryl '
  '(max(0, převod + zálohy − vyděláno), měsíc po měsíci). Měsíc bez '
  'docházky se nepřevádí; chybí-li sazba v měsíci s převodem, NULL a '
  'nejde_od. Jediné místo s tímhle pravidlem (20261211100000).';

revoke all on function app.prevod_zaloh(uuid, date) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 2. public.zaloha_k_vyplaceni — formulář výplaty
--
-- Jeden řádek, nebo nic. p_branch = pobočka výdeje (ze Záloh rozsah,
-- z karty zaměstnance vybraná). Čísla měsíce, ke kterému záloha patří.
-- ---------------------------------------------------------------------
create function public.zaloha_k_vyplaceni(
  p_tenant   uuid,
  p_employee uuid,
  p_mesic    date,
  p_branch   uuid
)
returns table (
  dnu               integer,
  odpracovano_minut integer,
  vydelano_haleru   integer,
  sazba_chybi       boolean,
  zalohy_haleru     integer,
  prevod_haleru     integer,
  prevod_nejde_od   date
)
language sql stable security definer set search_path = ''
as $$
  -- Odpracované dny = provozní dny s uzavřenou docházkou (táž funkce,
  -- ze které počítá app.earnings).
  select (select count(*)::integer
          from app.worked_minutes(e.id, m.od, app.konec_mesice(m.od)) w),
         v.odpracovano_minut,
         v.vydelano_haleru,
         v.sazba_chybi,
         z.soucet,
         p.prevod_haleru,
         p.nejde_od
  from (select date_trunc('month', p_mesic::timestamp)::date as od) m
  cross join public.employees e
  cross join lateral app.earnings(e.id, m.od) v
  -- Firma zálohy zvlášť: definer funkce nemá RLS a cizí klíč employee_id
  -- firmu nekontroluje (jako mzdova_karta).
  cross join lateral (
    select coalesce(sum(a.castka_haleru), 0)::integer as soucet
    from public.advances a
    where a.employee_id = e.id
      and a.tenant_id = e.tenant_id
      and a.stav <> 'stornovana'
      and a.mesic = m.od
  ) z
  cross join lateral app.prevod_zaloh(e.id, m.od) p
  -- Pravidlo 7b: uvnitř definer funkce RLS neplatí, firmu i práva si
  -- filtrujeme sami.
  where e.id = p_employee
    and e.tenant_id = p_tenant
    and e.deleted_at is null
    and (
      -- Kdo zálohu vydává: právo na pobočce výdeje a člověk tam patří.
      -- app.patri_k_zaloze hlídá i to, že pobočka je naše (bez pobočky
      -- nevrátí nic) — stejné okno ±7 dní jako výplata.
      (app.has_access(p_tenant, 'advances.manage', p_branch)
       and exists (
         select 1
         from app.patri_k_zaloze(p_tenant, p_branch,
                                 app.business_date(p_branch, now()) - 7,
                                 app.business_date(p_branch, now()) + 7) k
         where k.employee_id = e.id))
      -- Kdo dělá mzdy: podmínka z mzdova_karta u cizí karty.
      or case
           when e.branch_id is null then app.has_access(p_tenant, 'payroll.read', null)
           else app.can_read_scoped(p_tenant, 'payroll.read', e.branch_id)
         end
    );
$$;

comment on function public.zaloha_k_vyplaceni(uuid, uuid, date, uuid) is
  'Formulář výplaty zálohy: odpracované dny a výdělek měsíce zálohy, '
  'zálohy za něj a převod z dřívějška (app.prevod_zaloh). Vydávající '
  's advances.manage na pobočce výdeje (člověk tam patří), nebo payroll.read '
  'jako mzdova_karta; bez práva prázdno. Nic nezapisuje (20261211100000).';

revoke all on function public.zaloha_k_vyplaceni(uuid, uuid, date, uuid) from public, anon;
grant execute on function public.zaloha_k_vyplaceni(uuid, uuid, date, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 3. public.prevody_zaloh — převod po lidech (Výdělky, osobní karta)
--
-- Jen lidé, u kterých něco je: převod > 0, nebo nejde spočítat. Chybějící
-- řádek = převod 0. p_branch jako vydelky_prehled (domovská pobočka),
-- p_employee = jeden člověk (karta).
-- ---------------------------------------------------------------------
create function public.prevody_zaloh(
  p_tenant   uuid,
  p_mesic    date,
  p_branch   uuid default null,
  p_employee uuid default null
)
returns table (
  employee_id   uuid,
  prevod_haleru integer,
  nejde_od      date
)
language sql stable security definer set search_path = ''
as $$
  select e.id, p.prevod_haleru, p.nejde_od
  from (select date_trunc('month', p_mesic::timestamp)::date as od) m
  cross join public.employees e
  cross join lateral (
    select coalesce(e.user_id = (select auth.uid()), false) as vlastni
  ) ja
  cross join lateral app.prevod_zaloh(e.id, m.od) p
  where e.tenant_id = p_tenant
    -- Jen úspora: smazanému převod nespočítá už app.worked_minutes
    -- (docházka smazaného = 0 → převod 0 → řádek níž vypadne). Kontrola
    -- nad touhle podmínkou by proto nešla shodit; nedrží správnost, jen
    -- nepočítá převod lidem, kteří v seznamu stejně nebudou.
    and e.deleted_at is null
    and (p_employee is null or e.id = p_employee)
    and (p_branch is null or e.branch_id = p_branch)
    and (p.prevod_haleru is null or p.prevod_haleru > 0)
    and (
      -- Cizí i svůj s právem na mzdy: podmínka z mzdova_karta.
      case
        when e.branch_id is null then app.has_access(p_tenant, 'payroll.read', null)
        else app.can_read_scoped(p_tenant, 'payroll.read', e.branch_id)
      end
      -- Svůj bez práva na mzdy: živé členství, a jen když firma zálohy
      -- zaměstnancům ukazuje (volba zalohy_zobrazeni, jako na kartě).
      or (ja.vlastni
          and app.is_member(p_tenant)
          and (select s.zalohy_zobrazeni from app.nastaveni(p_tenant) s) <> 'neukazovat')
    );
$$;

comment on function public.prevody_zaloh(uuid, date, uuid, uuid) is
  'Převod záloh z dřívějších měsíců po lidech (app.prevod_zaloh) — jen '
  'kde je > 0 nebo nejde spočítat. payroll.read jako mzdova_karta, svůj '
  'řádek člen, pokud firma zálohy ukazuje; bez práva prázdno (20261211100000).';

revoke all on function public.prevody_zaloh(uuid, date, uuid, uuid) from public, anon;
grant execute on function public.prevody_zaloh(uuid, date, uuid, uuid) to authenticated;
