-- =====================================================================
-- Foodtab — Lidé → Archiv: přesun nesmí rozbít, co běží
--
-- Zadání majitele 2. 12. 2026: „potřebuji aby při vymazání zaměstnance
-- z registru se člověk odebral i ze seznamu lidé, přesunul bych ho do
-- archivu".
--
-- ARCHIV = `employees.deleted_at`. Žádný nový sloupec ani stav: smazání
-- v Lidech bylo od začátku jen označení a spoušť
-- `app.clenstvi_podle_zaznamu` (20260925150000, oddíl 7) při něm
-- pozastaví členství (přístup do firmy), při vrácení ho vrátí — se
-- stropem `app.smi_pridelit_zamestnance`. Obrazovky Lidé a Archiv jen
-- jinak ukazují tentýž údaj (lib/lide-archiv.ts).
--
-- Tahle migrace přidává JEDINOU věc: přesun do Archivu odmítne, dokud
-- by po něm zůstalo viset něco, co běží. Průzkum 2. 12. 2026
-- (docs/hlaseni/stav-2026-12-02-lide-archiv.md):
--
--   * BUDOUCÍ SMĚNY. `nactiSmeny` smazané lidi nefiltruje — jejich
--     naplánovaná směna zůstane v Rozpisu pod jménem, počítá se do
--     hodin i do exportu, ale `ulozit_smenu` ji odmítne uložit
--     („Takového zaměstnance v téhle firmě nemám") a výběr „Kdo" ho
--     nenabídne. Uvolnit ani přeřadit by ji pak šlo jen naslepo.
--   * OTEVŘENÝ PŘÍCHOD. `nedokoncena_dochazka` smazané nefiltruje, ale
--     „Doplnit odchod" bere lidi z `lide_pro_pobocku`, která je filtruje
--     — příchod by v Neukončených visel a ukončit by nešel.
--
-- OBOJÍ SE ODMÍTÁ, NIC SE NEDĚLÁ SAMO. Spoušť směny neuvolní a příchod
-- neukončí: obojí je zásah do rozpisu a do docházky, o kterém má
-- rozhodnout člověk (a vidět, co dělá). Hláška řekne, co udělat dřív.
--
-- ROZHODNOUT: otázka 321 (docs/hlaseni/otazky.md) — odmítnout (tak je to
-- teď), nebo při přesunu budoucí směny uvolnit jako neobsazené
-- a otevřený příchod ukončit? A mají lidé v Archivu zůstat ve Výdělcích
-- a v Docházce po dnech za měsíce, kdy pracovali (dnes z nich zmizí
-- i zpětně — `app.worked_minutes` smazanému nevrací nic)?
--
-- CO SE SCHVÁLNĚ NEDĚLÁ
--
--   * Výpočty Výdělků, záloh, mzdové karty a Docházky po dnech se
--     nemění. Že z nich člověk po přesunu zmizí i za minulé měsíce,
--     platilo i pro dosavadní „Smazat"; změnit to znamená přepsat
--     `app.worked_minutes`, `employee_earnings`, `vydelky_prehled`,
--     `mzdova_karta`, `dochazka_clovek`… — o tom rozhoduje otázka 321,
--     ne tahle migrace. Obrazovka to místo toho říká nahlas.
--   * PIN, výběr lidí u rezervací (`rezervace_upozorneni`) a řádky ve
--     frontě upozornění se nemažou. Kiosek PIN člověka v Archivu
--     nepřijme (`pin_lide_pobocky` filtruje), rezervace a upozornění ho
--     přeskočí (`rezervace_prijemci`, `app.notifikovat`). Po vrácení se
--     tak všechno vrátí samo, bez nového nastavování.
--   * Spoušť platí i bez přihlášeného (servisní klíč, ruční oprava).
--     Výjimka pro „systém" by byla přesně ta cesta, kterou by visící
--     směna vznikla znovu.
--
-- Pořadí: spoušť je BEFORE a hlídá jen přechod NULL → vyplněné. Pojistky
-- majitele (`trg_posledni_majitel_zamestnanec`, `trg_smazani_majitele`)
-- jsou taky BEFORE; na pořadí mezi nimi nezáleží — kterákoli odmítne,
-- odmítne se celý zápis a AFTER spoušť členství se nespustí.
--
-- Razítko 20261208100000: za vším na main (20261205100000) i v otevřené
-- PR #197 (20261206100000), s mezerou pro její případnou další migraci.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Co by po přesunu viselo (čtení, bez práv)
--
-- Zvlášť od spouště, aby šlo ve scénáři zavolat i samotné a aby hláška
-- i kontrola stály na téže definici. `security definer`: spoušť běží
-- pod tím, kdo přesouvá, a vedoucímu jedné pobočky by RLS schovala
-- směny člověka na jiné — pojistka by je přehlédla.
--
-- Bez druhé linie (definer obchází RLS): filtruje se JEN záznamem
-- člověka (`employee_id = p_employee`). Firmu filtrovat netřeba a psát
-- ji navíc by byla podmínka, kterou nejde shodit — směna i docházka
-- patří vždycky téže firmě co jejich člověk. Ven nejde nic než dva
-- počty a dvě data, a volat ji smí jen spoušť (revoke níž).
-- ---------------------------------------------------------------------

create function app.co_by_viselo_po_archivaci(p_employee uuid)
returns table (
  smen_dopredu    integer,
  prvni_smena     date,
  otevreny_den    date
)
language sql stable security definer set search_path = ''
as $$
  with dopredu as (
    select s.shift_date
      from public.shifts s
      join public.branches b on b.id = s.branch_id
      join public.tenants  t on t.id = s.tenant_id
     where s.employee_id = p_employee
       and s.status <> 'cancelled'
       -- Směna, která ještě NEZAČALA, v pásmu své pobočky. Dnešní ranní
       -- směnu, která už proběhla, přesun nehlídá; běžící hlídá
       -- otevřený příchod níž.
       and (s.shift_date + s.starts_at)
             at time zone coalesce(b.timezone, t.timezone, 'Europe/Prague') > now()
  )
  select
    (select count(*)::integer from dopredu),
    (select min(d.shift_date) from dopredu d),
    /*
      Otevřený příchod: příchod, po kterém v týž provozní den nepřišel
      odchod (stornované se nepočítají) — stejná definice jako
      `nedokoncena_dochazka` (20260903010000). Okno 31 dní: Neukončené
      v Docházce ukazují 30 dní zpět (lib/dochazka-lide.ts,
      `rozpetiOtevrenych`) a starší příchod by v aplikaci nešel ukončit
      vůbec — přesun by pak nešel nikdy.
    */
    (select max(a.business_date)
       from public.attendance_events a
      where a.employee_id = p_employee
        and a.kind = 'in'
        and a.stornovano_kdy is null
        and a.business_date >= current_date - 31
        and not exists (
          select 1 from public.attendance_events o
           where o.employee_id   = a.employee_id
             and o.business_date = a.business_date
             and o.kind          = 'out'
             and o.stornovano_kdy is null
             and o.occurred_at   > a.occurred_at));
$$;

comment on function app.co_by_viselo_po_archivaci(uuid) is
  'Co by po přesunu člověka do Archivu zůstalo viset: kolik naplánovaných '
  'směn, které ještě nezačaly (a první den), a provozní den otevřeného '
  'příchodu za posledních 31 dní. Pro spoušť app.hlida_archivaci.';

revoke all on function app.co_by_viselo_po_archivaci(uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 2. Spoušť: přesun do Archivu jen bez visících věcí
-- ---------------------------------------------------------------------

create function app.hlida_archivaci()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
begin
  if not (old.deleted_at is null and new.deleted_at is not null) then
    return new;
  end if;

  select * into v from app.co_by_viselo_po_archivaci(new.id);

  -- ROZHODNOUT: otázka 321 — odmítnout (teď), nebo směny uvolnit sám?
  if v.smen_dopredu > 0 then
    raise exception
      'Do Archivu teď nejde: má naplánované směny, které ještě neproběhly (%, první %). Nejdřív je v Rozpisu přeřaďte na někoho jiného, nebo zrušte.',
      v.smen_dopredu, to_char(v.prvni_smena, 'FMDD. FMMM. YYYY')
      using errcode = 'check_violation';
  end if;

  -- ROZHODNOUT: otázka 321 — odmítnout (teď), nebo příchod ukončit sám?
  if v.otevreny_den is not null then
    raise exception
      'Do Archivu teď nejde: má neukončený příchod (provozní den %). Nejdřív mu v Docházce doplňte odchod, nebo příchod stornujte.',
      to_char(v.otevreny_den, 'FMDD. FMMM. YYYY')
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

comment on function app.hlida_archivaci() is
  'Spoušť: do Archivu (deleted_at) nejde člověk s naplánovanou směnou, '
  'která ještě nezačala, ani s neukončeným příchodem. Otázka 321.';

revoke all on function app.hlida_archivaci() from public, anon, authenticated;

create trigger trg_hlida_archivaci
  before update of deleted_at on public.employees
  for each row execute function app.hlida_archivaci();
