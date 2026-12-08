-- =====================================================================
-- Foodtab — zálohu jde vyplatit i majiteli bez domovské pobočky
--
-- Rozhodnutí majitele 29. 11. 2026 (otázka 291): „beru si zálohy přes
-- foodtab". Rozdělení Docházky, docs/dochazka-menu-navrh.md, oddíl 4,
-- bod 9. Souvisí s otázkou 290: zálohy vedení se počítají do nákladů na
-- lidi (lib/naklady-lidi.ts) — a to jen tehdy, když se dají zapsat.
--
-- DOSUD (20260924120000_zalohy_vyplaceni_na_pobocce.sql) app.patri_k_zaloze
-- pouštěla člověka BEZ domovské pobočky jen tehdy, když to není majitel:
--   or (e.branch_id is null and not e.je_majitel)
-- s odůvodněním „zálohu si nebere". Majitel bez pobočky a bez směny se
-- proto v nabídce „Komu" nenabízel a výplata mu spadla na „na téhle
-- pobočce nepracuje".
--
-- NOVĚ: kdo nemá domovskou pobočku, patří k záloze na kterékoli pobočce
-- firmy — majitel stejně jako ostatní lidé „celé firmy". Nic jiného se
-- nemění: domovská pobočka, směna v okně, firma pobočky (join na
-- branches), smazaní lidé.
--
-- Funkce je jediné místo s tímhle pravidlem — volá ji nabídka
-- (public.lide_pro_zalohy) i výplata (public.vyplatit_zalohu), takže se
-- změní obojí najednou. Kdo smí zálohu vydat (advances.manage na pobočce
-- výdeje), se nemění.
--
-- POTVRZENÍ: kiosek majitele bez pobočky podle PINu nepozná
-- (app.pin_lide_pobocky se nemění, viz hlavička 20260924120000), takže
-- jeho záloha zůstane „nepotvrzená", dokud ji nepotvrdí v telefonu
-- (Moje docházka → Zálohy, public.potvrdit_moji_zalohu). Počítá se do
-- součtů i tak.
--
-- Scénář krok131. krok57 (oddíl e) tvrdil opak a mění se s touhle
-- migrací. Nic z toho do jazykového modelu (pravidlo 8).
-- =====================================================================

create or replace function app.patri_k_zaloze(
  p_tenant uuid,
  p_branch uuid,
  p_od     date,
  p_do     date
)
returns table (employee_id uuid)
language sql stable security definer set search_path = ''
as $$
  select e.id
  from public.employees e
  join public.branches b on b.id = p_branch and b.tenant_id = p_tenant
  where e.tenant_id = p_tenant
    and e.deleted_at is null
    and (
      e.branch_id = p_branch
      or exists (
        select 1 from public.shifts s
        where s.employee_id = e.id
          and s.branch_id = p_branch
          and s.shift_date between p_od and p_do
          and s.status <> 'cancelled'
      )
      -- Bez domovské pobočky (majitel i ostatní „celá firma"), otázka 291.
      or e.branch_id is null
    );
$$;

comment on function app.patri_k_zaloze(uuid, uuid, date, date) is
  'Komu jde na pobočce vyplatit zálohu: domovská pobočka, nezrušená směna '
  'tady v okně, nebo bez pobočky (i majitel, od 20261201110000). Jediné '
  'místo s tímhle pravidlem — volá ho nabídka (lide_pro_zalohy) i výplata '
  '(vyplatit_zalohu).';

revoke all on function app.patri_k_zaloze(uuid, uuid, date, date)
  from public, anon, authenticated;
