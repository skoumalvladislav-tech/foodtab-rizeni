-- =====================================================================
-- Foodtab — Zaměstnanci → Docházka: přehled po lidech s hodinami za měsíc
--
-- Rozdělení Docházky 29. 11. 2026 (docs/dochazka-menu-navrh.md, oddíl 4,
-- bod 8; otázka 293, majitel: „293 ano"). Zadání: „u zaměstnanců přehled
-- po jednotlivých lidech a jejich docházka, včetně neukončené".
--
-- ---------------------------------------------------------------------
-- CO PŘIBÝVÁ
--
--   public.dochazka_po_lidech(firma, pobočka, měsíc) → u každého člověka
--   odpracováno (minuty), dní s docházkou, počet neukončených příchodů
--   a jestli je teď v práci. Obrazovka /[rozsah]/dochazka/lide.
--
-- PROČ V DATABÁZI, NE V APLIKACI
--
--   * Seznam lidí s `attendance.read` (bez `shifts.read`) z tabulky
--     zaměstnanců přímo nepřečteš: politika employees_select pouští podle
--     shifts.read nebo people.manage, ne podle docházky (stejný důvod jako
--     u public.dochazka_clovek, 20260927110000, 6b).
--   * Hodiny se mají počítat STEJNĚ jako v Docházce člověka a ve mzdě —
--     z app.useky_dochazky (opis app.worked_minutes včetně paušálu), ne
--     třetí kopií v aplikaci. Po dni floor(Σ čistých sekund / 60), pak
--     součet dní: přesně tak, jak to dělá worked_minutes (krok130 to
--     porovnává se mzdou u každého člověka).
--
-- KDO CO VIDÍ (pravidlo 7b: uvnitř definer funkce RLS neplatí, firmu
-- i práva si funkce filtruje sama, každý filtr jednou)
--
--   p_branch NULL (celá firma): jen s `attendance.read` ZA FIRMU —
--     app.has_access(…, null). NE can_read_scoped s NULL: ta rozsah vůbec
--     nekontroluje a vedoucí kterékoli pobočky by dostal celou firmu
--     (vzor dochazka_clovek, vydelek_cloveka_po_dnech). Pak všichni
--     nesmazaní lidé firmy a všechny jejich úseky.
--   p_branch zadaná: `attendance.read` na té pobočce (can_read_scoped).
--     Lidé s domovskou pobočkou tady PLUS kdo tu v měsíci má aspoň jeden
--     nestornovaný záznam (zaskakuje). Hodiny JEN z úseků, které začaly
--     na téhle pobočce (pobočka příchodu, z ní počítá i paušál) — úsek
--     z jiné pobočky volající číst nemusí.
--   Bez práva: prázdno, ne chyba. Vlastní řádek bez práva se nevrací —
--     vlastní docházku má každý v Moje docházka (useky_cloveka).
--
-- FIRMA POBOČKY se zvlášť neověřuje, a schválně: lidé se berou jen
-- z `e.tenant_id = p_tenant` a spoušť app.hlida_firmu_dochazky
-- (20260927110000, nález c) nedovolí záznam, jehož pobočka patří jiné
-- firmě než zaměstnanec. Cizí pobočka tedy nemá v naší firmě nikoho ani
-- žádný úsek. Druhý filtr „pro jistotu" by se nedal shodit a kontrola
-- nad ním by byla zelená vždycky (skill scenar, pravidlo 3b).
--
-- NEUKONČENÉ A V PRÁCI rozhoduje provozní den POBOČKY PŘÍCHODU
-- (app.business_date), ne current_date (pravidlo 11): otevřený úsek
-- staršího provozního dne = neukončený, dnešního = v práci.
--
-- Co se schválně nemění: app.worked_minutes, app.earnings,
-- app.useky_dochazky. Nic z docházky do jazykového modelu (pravidlo 8).
-- Nesdílí žádnou funkci s rozpracovanou Finance Fáze 0 (20261119…–
-- 20261127100000).
-- =====================================================================

create function public.dochazka_po_lidech(
  p_tenant uuid,
  p_branch uuid,
  p_mesic  date
)
returns table (
  employee_id  uuid,
  full_name    text,
  branch_id    uuid,
  minut        integer,
  dnu          integer,
  neukoncenych integer,
  v_praci      boolean
)
language sql stable security definer set search_path = ''
as $$
  with rozsah as (
    select date_trunc('month', p_mesic)::date as od,
           app.konec_mesice(p_mesic)          as do_
  ),
  lide as (
    select e.id, e.full_name, e.branch_id
    from public.employees e
    cross join rozsah r
    where e.tenant_id = p_tenant
      and e.deleted_at is null
      and case
            when p_branch is null
              then app.has_access(p_tenant, 'attendance.read', null)
            else app.can_read_scoped(p_tenant, 'attendance.read', p_branch)
                 and (e.branch_id = p_branch
                      or exists (
                        select 1 from public.attendance_events a
                         where a.employee_id = e.id
                           and a.branch_id = p_branch
                           and a.business_date between r.od and r.do_
                           and a.stornovano_kdy is null))
          end
  ),
  useky as (
    select l.id, u.den, u.druh, u.prichod_pobocka, u.cistych_sekund
    from lide l
    cross join rozsah r
    cross join lateral app.useky_dochazky(l.id, r.od, r.do_) u
    where u.druh in ('usek', 'otevreny')
      and (p_branch is null or u.prichod_pobocka = p_branch)
  ),
  po_dnech as (
    -- Po dni zaokrouhlit dolů, pak sčítat — jako worked_minutes. Součet
    -- sekund za měsíc a jedno zaokrouhlení na konci by dal víc minut než
    -- mzda.
    select y.id, y.den,
           floor(sum(y.cistych_sekund) filter (where y.druh = 'usek') / 60)::integer as minut,
           bool_or(y.druh = 'usek') as s_usekem
    from useky y
    group by y.id, y.den
  ),
  otevrene as (
    select y.id,
           count(*) filter (where y.den <  app.business_date(y.prichod_pobocka, now()))::integer as neukoncenych,
           bool_or(y.den >= app.business_date(y.prichod_pobocka, now()))                    as v_praci
    from useky y
    where y.druh = 'otevreny'
    group by y.id
  )
  select l.id,
         l.full_name,
         l.branch_id,
         coalesce((select sum(d.minut) from po_dnech d where d.id = l.id), 0)::integer,
         coalesce((select count(*) from po_dnech d where d.id = l.id and d.s_usekem), 0)::integer,
         coalesce(o.neukoncenych, 0),
         coalesce(o.v_praci, false)
  from lide l
  left join otevrene o on o.id = l.id
  order by l.full_name, l.id;
$$;

comment on function public.dochazka_po_lidech(uuid, uuid, date) is
  'Zaměstnanci → Docházka: u každého člověka za měsíc odpracováno (jako '
  'worked_minutes), dní, neukončené a teď v práci. Na firmě s attendance.read '
  'za firmu, na pobočce s attendance.read tam a jen z úseků s příchodem tam.';

revoke all on function public.dochazka_po_lidech(uuid, uuid, date) from public, anon;
grant execute on function public.dochazka_po_lidech(uuid, uuid, date) to authenticated;
