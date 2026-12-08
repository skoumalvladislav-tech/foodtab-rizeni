-- =====================================================================
-- Foodtab — vyplacení zálohy z karty zaměstnance, jen majitel
--
-- Zadání Šéfíka 3. 12. 2026: „přidej na kartu zaměstnance možnost
-- vyplatit zálohu. možnost přidej jen pro majitele/ku."
--
-- Karta zaměstnance = Docházka → Zaměstnanci → člověk
-- (/[rozsah]/dochazka/clovek/[id]).
--
-- CO PŘIBÝVÁ (nic stávajícího se nemění)
--
--   1. public.vyplaceni_na_karte — kde a jestli jde TOMUHLE člověku
--      zálohu vyplatit. Odpoví jen majiteli; ostatním prázdno a karta
--      pak formulář nekreslí.
--
--   2. public.vyplatit_zalohu_z_karty — brána před stávající
--      public.vyplatit_zalohu. Pustí jen majitele (app.is_owner) a pak
--      zavolá TUTÉŽ výplatu jako obrazovka Zálohy: právo na pobočce
--      výdeje, „patří sem", pozastavení, měsíc ±1, číslo odeslání,
--      varování, audit i upozornění příjemci. Nic z toho se tu
--      neopisuje, takže se to nemůže rozejít.
--
-- CO SE SCHVÁLNĚ NEMĚNÍ
--
--   * Obrazovka Zálohy: vyplácí dál každý s advances.manage na pobočce
--     (otázka 322). „Jen majitel" je tahle cesta, ne celé vyplácení —
--     jinak by vedoucí od dneška nevyplatil u okénka nikomu.
--   * public.vyplatit_zalohu: žádná nová podmínka, stejná signatura.
--
-- Majitel = employees.je_majitel s živým členstvím (app.is_owner), stejně
-- jako u potvrzení zálohy za zaměstnance (20260925140000). Ne název role
-- ani zařazení (pravidlo 2).
--
-- BRÁNA BĚŽÍ S PRÁVY VOLAJÍCÍHO (security invoker): k žádné tabulce sama
-- nesahá, zapisuje až vyplatit_zalohu. Nabídka naproti tomu definer být
-- musí — app.patri_k_zaloze a app.zalohy_pozastavene volající pustit
-- nesmí — a firmu si proto filtruje sama (pravidlo 7b, RLS tu neplatí).
--
-- Částky ani jména nikdy do jazykového modelu (pravidlo 8). Hlídá krok146.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Nabídka pro kartu: pobočky, na kterých jde tomuhle člověku vyplatit
--
-- Řádek na pobočku. „Kdo sem patří" rozhoduje app.patri_k_zaloze — totéž
-- pravidlo a totéž okno ±7 dní jako ve vyplatit_zalohu. Den je dnešní
-- provozní den pobočky (pravidlo 10); z něj karta nabízí měsíce.
--
-- Cizího člověka i pobočku cizí firmy vyřadí patri_k_zaloze (bere jen lidi
-- a pobočky p_tenant). b.tenant_id níž je proto ZDVOJENÝ a výsledek
-- nezmění, schválné rozbití ho neshodí. Zůstává kvůli rychlosti: bez něj
-- by funkce volala business_date a patri_k_zaloze na pobočce každé firmy.
-- ---------------------------------------------------------------------

create function public.vyplaceni_na_karte(p_tenant uuid, p_employee uuid)
returns table (
  branch_id   uuid,
  pobocka     text,
  domovska    boolean,
  den         date,
  pozastaveno boolean
)
language sql stable security definer set search_path = ''
as $$
  select b.id,
         b.name,
         coalesce(e.branch_id = b.id, false),
         d.den,
         app.zalohy_pozastavene(p_tenant, e.id)
  from public.branches b
  join public.employees e on e.id = p_employee
  cross join lateral (select app.business_date(b.id, now()) as den) d
  where b.tenant_id = p_tenant
    and b.deleted_at is null
    and app.is_owner(p_tenant)
    -- Modul zapnutý a právo na pobočce: totéž, na co se zeptá výplata.
    and app.has_access(p_tenant, 'advances.manage', b.id)
    and exists (
      select 1 from app.patri_k_zaloze(p_tenant, b.id, d.den - 7, d.den + 7) k
      where k.employee_id = e.id
    )
  order by b.name;
$$;

comment on function public.vyplaceni_na_karte(uuid, uuid) is
  'Karta zaměstnance: na kterých pobočkách jde tomuhle člověku dnes vyplatit '
  'zálohu a jestli ji nemá pozastavenou. Jen majiteli (app.is_owner), '
  'ostatním prázdno. Pravidlo „patří sem" sdílí s vyplatit_zalohu.';

revoke all on function public.vyplaceni_na_karte(uuid, uuid) from public, anon;
grant execute on function public.vyplaceni_na_karte(uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 2. Výplata z karty: majitel, a pak tatáž výplata jako v Zálohách
--
-- Kontrola majitele je PRVNÍ: kdo jím není, nedozví se z hlášky nic
-- o zaměstnanci, pobočce ani o pozastavení.
--
-- Parametry mají stejná jména jako vyplatit_zalohu a předávají se
-- jménem, ne pořadím. Pobočka i měsíc jsou tu povinné — karta je
-- vybírá výslovně a tichá domovská pobočka ani tichý měsíc výplaty by
-- zálohu zapsaly jinam, než kam ji majitel dal.
-- ---------------------------------------------------------------------

create function public.vyplatit_zalohu_z_karty(
  p_tenant   uuid,
  p_employee uuid,
  p_castka   integer,
  p_poznamka text,
  p_branch   uuid,
  p_klic     uuid,
  p_mesic    date
)
returns table (
  zaloha          uuid,
  varovani        text,
  vydelano_haleru integer,
  opakovane       boolean
)
language plpgsql volatile security invoker set search_path = ''
as $$
begin
  if not app.is_owner(p_tenant) then
    raise exception 'Vyplatit zálohu z karty zaměstnance smí jen majitel.'
      using errcode = 'insufficient_privilege';
  end if;

  if p_branch is null then
    raise exception 'Vyberte pobočku, na které zálohu vydáváte.'
      using errcode = 'check_violation';
  end if;

  if p_mesic is null then
    raise exception 'Vyberte měsíc, ke kterému záloha patří.'
      using errcode = 'check_violation';
  end if;

  return query
    select v.zaloha, v.varovani, v.vydelano_haleru, v.opakovane
    from public.vyplatit_zalohu(
      p_tenant   => p_tenant,
      p_employee => p_employee,
      p_castka   => p_castka,
      p_poznamka => p_poznamka,
      p_branch   => p_branch,
      p_klic     => p_klic,
      p_mesic    => p_mesic
    ) v;
end;
$$;

comment on function public.vyplatit_zalohu_z_karty(uuid, uuid, integer, text, uuid, uuid, date) is
  'Vyplacení zálohy z karty zaměstnance: jen majitel (app.is_owner), zápis '
  'dělá stávající vyplatit_zalohu se všemi svými pravidly. Obrazovka Zálohy '
  'se tím nemění — tam dál platí advances.manage.';

revoke all on function public.vyplatit_zalohu_z_karty(uuid, uuid, integer, text, uuid, uuid, date)
  from public, anon;
grant execute on function public.vyplatit_zalohu_z_karty(uuid, uuid, integer, text, uuid, uuid, date)
  to authenticated;
