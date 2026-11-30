-- =====================================================================
-- Foodtab — Změna rezervace, kterou má obsluha udělat v Choice
--
-- Zadání Šéfíka 30. 11. 2026: „když u rezervací od Choice v naší apce
-- upravím info k rezervaci, aby se zpětně propsalo do Choice“.
--
-- Do Choice to zapsat NEJDE: Choice Open API (open-api.choiceqr.com/docs,
-- Booking → Methods, ověřeno 30. 11. 2026) umí u rezervace jen načíst,
-- potvrdit (jen nově vytvořenou) a zrušit s důvodem. Čas, počet osob,
-- jméno, kontakt ani poznámku změnit neumí. Šéfík proto rozhodl:
--
--   „potřebuji dát notifikaci obsluze, která je v práci na pobočce, aby
--    udělal změnu na tabletu v Choice, když něco změním v naší apce
--    u rezervace“ a „při rozkliknutí notifikace otevřít apku, kde bude
--    vidět zpráva se změnou, která se má udělat“.
--
-- Odpovědi na otázky (30. 11. 2026):
--   * Změna čeká na Choice: Foodtab si ji uloží jako „čeká na změnu
--     v Choice“, údaje rezervace NEPŘEPÍŠE (patří Choice — přepsal by je
--     další běh načítání a rezervace by v kalendáři skákala tam a zpátky).
--   * Komu: kdo je píchnutý v práci na té pobočce A JE TO OBSLUHA.
--   * Nikdo v práci: upozornění dostane každý z obsluhy, kdo si na pobočce
--     píchne příchod, dokud změna není hotová.
--   * Hotovo: samo, až Foodtab změnu z Choice načte, + tlačítko „Hotovo
--     v Choice“ (pro to, co z Choice nenačítá — vzkaz obsluze).
--
-- Scénář: krok140. Obrazovky: detail rezervace (panel „Změnit v Choice“
-- a rámeček „Čeká na změnu v Choice“) a stránka změny
-- app/[rozsah]/rezervace/zmena/[id], kam vede upozornění i push.
--
-- ---------------------------------------------------------------------
-- „JE TO OBSLUHA“ = NOVÉ PRÁVO, NE NÁZEV POZICE
--
-- Rozhodnout podle pozice „Obsluha“ nebo „Číšník“ v kódu nejde (CLAUDE.md,
-- pravidla 1 a 2: pozice jsou data firmy, o přístupu rozhoduje jediné
-- místo). Proto nové právo `rezervace.zmeny_zdroje` — „Dostávat úkoly
-- změnit rezervaci v Choice“. Majitel ho zaškrtne u pozic, které u tabletu
-- Choice stojí. Příjemce = má to právo na pobočce A má tam právě otevřený
-- příchod (app.smena_ted — tentýž „je v práci“, podle kterého se dnes
-- pouští push).
--
-- Kdo to právo má, vidí na stránce změny jméno hosta, čas, počet osob
-- a — když se mění — NOVÝ telefon či e-mail. Bez toho by ho do Choice
-- nenapsal. Ostatní kontakty hostů dál vidí jen rezervace.manage. Právo
-- není „citlivé“ (sensitive by u obsluhy vyžadovalo druhý faktor).
--
-- ---------------------------------------------------------------------
-- JAK TO BĚŽÍ
--
--   1. Kdo zapisuje rezervace (`rezervace.manage`), vyplní u rezervace
--      z rezervačního systému „Změnit v Choice“ (public.rezervace_
--      pozadat_o_zmenu_zdroje). Formulář pošle všechny údaje; databáze si
--      sama spočítá, co se proti Choice liší. U rezervace je nejvýš JEDNA
--      čekající změna: nová žádost ji celou nahradí (stejná = nic se
--      neposílá znovu, prázdná = žádost se odvolá).
--   2. Hned dostane upozornění (důležité, tedy i push) každý příjemce,
--      kromě toho, kdo o změnu požádal (sám sobě se nepíše — jako u všech
--      upozornění k rezervacím). Komu přišlo, se pamatuje (doruceno_komu).
--   3. Kdo si na pobočce píchne příchod, dostane všechny čekající změny té
--      pobočky, které ještě nemá (spoušť na attendance_events). Push mu
--      odejde s plánovačem (nejvýš do čtvrthodiny); ve zvonečku ho má hned.
--   4. Načtení z Choice (spoušť po potvrzení dávky) změnu uzavře, když už
--      v Choice všechno sedí — a stáhne nepřečtená upozornění. Vzkaz
--      obsluze Foodtab z Choice nepozná: změna se vzkazem čeká na tlačítko.
--      Zrušení rezervace v Choice čekající změnu uzavře taky.
--   5. „Hotovo v Choice“ (public.rezervace_zmena_hotovo) smí obsluha
--      s právem i ten, kdo zapisuje; „Odvolat“ jen ten, kdo zapisuje.
--
-- Chyba v upozorňování NESMÍ shodit žádost, příchod ani načtení z Choice:
-- všechny tři cesty chytají výjimku a jen ji zalogují.
--
-- ---------------------------------------------------------------------
-- CO SE SCHVÁLNĚ NEDĚLÁ
--
--   * Do nadpisu (= push přes cizí službu na zamčenou obrazovku) nejde
--     jméno hosta ani kontakt: jen den, čas, počet osob, číslo rezervace
--     v Choice a CO se mění. Hodnoty ukáže až stránka změny v aplikaci.
--   * Žádný audit tabulky: v `zmeny` může být telefon a e-mail hosta
--     a rezervace_kontakty se neauditují ze stejného důvodu. Kdo žádal
--     a kdo vyřídil, je přímo v řádku.
--   * Konec rezervace („do“) se nežádá: Foodtab ho u Choice nezná
--     (docs/rezervace-choice.md, délka návštěvy).
--   * Minulé provozní dny se nedoručují (změnu v Choice po návštěvě nikdo
--     nedělá) a žádat o ně nejde.
--
-- NASAZUJE ŠÉFÍK (db push), NIKDY relace. Až PO nasazení kódu na Vercelu:
-- starý kód nové funkce nevolá, nový kód bez migrace ukáže chybu jen
-- v panelu „Změnit v Choice“.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. OPRÁVNĚNÍ
-- ---------------------------------------------------------------------

insert into public.permissions (key, module_key, label, sensitive, sort_order) values
  ('rezervace.zmeny_zdroje', 'provoz',
   'Dostávat úkoly „změnit rezervaci v Choice“, když jsem v práci (uvidí jméno hosta, čas a nový kontakt, když se mění)',
   false, 64)
on conflict (key) do update
  set module_key = excluded.module_key,
      label = excluded.label,
      sensitive = excluded.sensitive,
      sort_order = excluded.sort_order;


-- ---------------------------------------------------------------------
-- 2. TABULKA ČEKAJÍCÍCH ZMĚN
--
-- Klient na ni nesahá vůbec (čte a zapisuje jen definer funkce níž):
-- v `zmeny` a `puvodni` může být kontakt hosta a o tom, kdo ho uvidí,
-- rozhoduje public.rezervace_zmena_zdroje, ne politika řádku.
-- ---------------------------------------------------------------------

create table public.rezervace_zmeny_zdroje (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  branch_id     uuid not null references public.branches(id),
  rezervace_id  uuid not null references public.rezervace(id),
  -- Co se má v rezervačním systému změnit. Klíče: datum (RRRR-MM-DD na zdi
  -- pobočky), od (HH:MM), pocet_osob (číslo), jmeno_hosta, telefon, email,
  -- zrusit (true), vzkaz (text pro obsluhu). Jen to, co se proti zdroji liší.
  zmeny         jsonb not null check (jsonb_typeof(zmeny) = 'object' and zmeny <> '{}'::jsonb),
  -- Jak to bylo ve zdroji, když se o změnu žádalo („18:00 → 19:30“).
  puvodni       jsonb not null default '{}'::jsonb check (jsonb_typeof(puvodni) = 'object'),
  stav          text not null default 'ceka' check (stav in ('ceka', 'hotovo', 'zruseno')),
  -- nacteno = Foodtab změnu načetl ze zdroje; rucne = tlačítko „Hotovo“;
  -- odvolano = kdo zapisuje, žádost stáhl; zrusena_ve_zdroji = rezervaci
  -- mezitím zrušili v Choice.
  vyrizeno_jak  text check (vyrizeno_jak in ('nacteno', 'rucne', 'odvolano', 'zrusena_ve_zdroji')),
  -- Účty, kterým upozornění k TÉHLE podobě změny přišlo (aby příchod
  -- neposílal podruhé). Nová podoba ho vynuluje.
  doruceno_komu uuid[] not null default '{}',
  zadal         uuid references public.employees(id) on delete set null,
  zadano_kdy    timestamptz not null default now(),
  vyridil       uuid references public.employees(id) on delete set null,
  vyrizeno_kdy  timestamptz,
  check ((stav = 'ceka') = (vyrizeno_kdy is null)),
  check ((stav = 'ceka') = (vyrizeno_jak is null)),
  check (stav <> 'hotovo' or vyrizeno_jak in ('nacteno', 'rucne')),
  check (stav <> 'zruseno' or vyrizeno_jak in ('odvolano', 'zrusena_ve_zdroji'))
);

-- Nejvýš jedna čekající změna na rezervaci.
create unique index rezervace_zmeny_zdroje_ceka
  on public.rezervace_zmeny_zdroje (rezervace_id) where stav = 'ceka';
-- Příchod hledá čekající změny pobočky.
create index rezervace_zmeny_zdroje_pobocka
  on public.rezervace_zmeny_zdroje (tenant_id, branch_id) where stav = 'ceka';

comment on table public.rezervace_zmeny_zdroje is
  'Změna rezervace z rezervačního systému (Choice), kterou má obsluha udělat '
  'v tom systému. Údaje rezervace se tím nemění. Zapisují a čtou jen funkce '
  'rezervace_*zmen*. Viz 20261202100000.';

-- Druhá linie: firma a pobočka sedí s rezervací (táž spoušť jako u poznámek).
create trigger trg_rezervace_zmeny_zdroje_hlida
  before insert or update on public.rezervace_zmeny_zdroje
  for each row execute function app.rezervace_hlida_dite();

alter table public.rezervace_zmeny_zdroje enable row level security;
-- Bez politiky: řádek nepustí ani grant, který by někdo omylem přidal.
revoke all on public.rezervace_zmeny_zdroje from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 3. POMOCNÉ FUNKCE
-- ---------------------------------------------------------------------

-- Jak je rezervace ve zdroji TEĎ — stejné klíče jako `zmeny`, plus stav.
-- Datum a čas na zdi pobočky (pravidlo 11), ne provozní den: obsluha
-- v Choice nastavuje datum a hodinu, ne uzávěrku.
create function app.rezervace_zmena_aktualni(p_rezervace uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'datum',       to_char(r.zacatek at time zone app.zona_pobocky(r.branch_id), 'YYYY-MM-DD'),
    'od',          to_char(r.zacatek at time zone app.zona_pobocky(r.branch_id), 'HH24:MI'),
    'pocet_osob',  r.pocet_osob,
    'jmeno_hosta', r.jmeno_hosta,
    'telefon',     coalesce(k.telefon, ''),
    'email',       coalesce(k.email, ''),
    'stav',        r.stav
  )
    from public.rezervace r
    left join public.rezervace_kontakty k on k.rezervace_id = r.id
   where r.id = p_rezervace
$$;

revoke all on function app.rezervace_zmena_aktualni(uuid) from public, anon, authenticated;


-- Sedí jeden údaj změny se zdrojem? Volně tam, kde Choice může zapsat
-- totéž jinak: jméno bez ohledu na velikost písmen a mezery, telefon jen
-- podle číslic (s předvolbou i bez — „777 123 456“ = „+420777123456“,
-- když má kratší aspoň 9 číslic), e-mail bez velikosti písmen.
-- Vzkaz zdroj nezná — nesedí nikdy (čeká na tlačítko).
create function app.rezervace_zmena_sedi(p_klic text, p_chci jsonb, p_akt jsonb)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v_a text;
  v_b text;
begin
  case p_klic
    when 'zrusit' then
      return p_akt ->> 'stav' = 'zrusena';
    when 'datum', 'od', 'pocet_osob' then
      return (p_akt ->> p_klic) is not distinct from (p_chci ->> p_klic);
    when 'jmeno_hosta' then
      return lower(regexp_replace(btrim(coalesce(p_akt ->> p_klic, '')), '\s+', ' ', 'g'))
           = lower(regexp_replace(btrim(coalesce(p_chci ->> p_klic, '')), '\s+', ' ', 'g'));
    when 'email' then
      return lower(btrim(coalesce(p_akt ->> p_klic, ''))) = lower(btrim(coalesce(p_chci ->> p_klic, '')));
    when 'telefon' then
      v_a := regexp_replace(coalesce(p_akt ->> p_klic, ''), '[^0-9]', '', 'g');
      v_b := regexp_replace(coalesce(p_chci ->> p_klic, ''), '[^0-9]', '', 'g');
      return v_a = v_b
          or (least(length(v_a), length(v_b)) >= 9
              and (right(v_a, length(v_b)) = v_b or right(v_b, length(v_a)) = v_a));
    else
      return false;
  end case;
end $$;

revoke all on function app.rezervace_zmena_sedi(text, jsonb, jsonb) from public, anon, authenticated;


-- Je celá změna ve zdroji hotová? Prázdná změna ne (nemá co splnit).
create function app.rezervace_zmena_splnena(p_zmeny jsonb, p_akt jsonb)
returns boolean
language sql immutable set search_path = ''
as $$
  select p_zmeny <> '{}'::jsonb
     and not exists (
       select 1 from jsonb_object_keys(p_zmeny) k
        where not app.rezervace_zmena_sedi(k, p_zmeny, p_akt)
     )
$$;

revoke all on function app.rezervace_zmena_splnena(jsonb, jsonb) from public, anon, authenticated;


-- Kdo má upozornění dostat: má právo `rezervace.zmeny_zdroje` na pobočce
-- a je tam TEĎ v práci (otevřený příchod v dnešním provozním dni —
-- app.smena_ted). Síto přes příchody pobočky od včerejška jen šetří
-- výpočet (app.smena_ted prochází celou docházku člověka); rozhoduje
-- app.smena_ted.
create function app.rezervace_zmeny_prijemci(p_tenant uuid, p_branch uuid)
returns table (user_id uuid)
language sql stable security definer set search_path = ''
as $$
  select distinct e.user_id
    from public.employees e
   where e.tenant_id = p_tenant
     and e.deleted_at is null
     and e.active
     and e.user_id is not null
     and exists (
       select 1 from public.attendance_events a
        where a.employee_id = e.id
          and a.tenant_id   = p_tenant
          and a.branch_id   = p_branch
          and a.kind        = 'in'
          and a.business_date >= app.business_date(p_branch, now()) - 1
     )
     and app.smena_ted(p_tenant, e.id) = p_branch
     and e.user_id in (
       select k.user_id from app.kdo_ma_pravo_na_pobocce(p_tenant, 'rezervace.zmeny_zdroje', p_branch) k
     )
$$;

revoke all on function app.rezervace_zmeny_prijemci(uuid, uuid) from public, anon, authenticated;

comment on function app.rezervace_zmeny_prijemci(uuid, uuid) is
  'Komu poslat „změňte rezervaci v Choice“: právo rezervace.zmeny_zdroje na '
  'pobočce a otevřený příchod tamtéž (app.smena_ted).';


-- Tělo upozornění. Žádné jméno hosta ani kontakt (nadpis jde do push) —
-- jen kdy, kolik, číslo ve zdroji a CO se mění (klíče, ne hodnoty).
create function app.rezervace_zmena_telo(p_zmena uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'zmena_id',     z.id,
    'rezervace_id', r.id,
    'den',          r.den,
    'cas',          to_char(r.zacatek at time zone app.zona_pobocky(r.branch_id), 'HH24:MI'),
    'osob',         r.pocet_osob,
    'pobocka',      b.name,
    'pobocka_slug', b.slug,
    'poskytovatel', r.poskytovatel,
    'cislo',        nullif(btrim(r.cislo_zdroje), ''),
    'co_zmenit',    (select jsonb_agg(k order by k) from jsonb_object_keys(z.zmeny) k)
  ))
    from public.rezervace_zmeny_zdroje z
    join public.rezervace r on r.id = z.rezervace_id
    join public.branches b on b.id = z.branch_id
   where z.id = p_zmena
$$;

revoke all on function app.rezervace_zmena_telo(uuid) from public, anon, authenticated;


-- Klíč slučování upozornění jedné změny (nová podoba nahradí nepřečtené).
create function app.rezervace_zmena_klic(p_zmena uuid)
returns text
language sql immutable set search_path = ''
as $$
  select 'rezervace.zmenit_ve_zdroji:' || p_zmena::text
$$;

revoke all on function app.rezervace_zmena_klic(uuid) from public, anon, authenticated;


-- Stáhnout nepřečtená upozornění změny všem, komu přišla (i s čekajícím
-- push). Přečtená zůstanou v historii — stránka změny řekne, že je hotová.
create function app.rezervace_zmena_stahnout(p_zmena uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_tenant uuid;
  v_komu   uuid[];
  v_u      uuid;
begin
  select z.tenant_id, z.doruceno_komu into v_tenant, v_komu
    from public.rezervace_zmeny_zdroje z where z.id = p_zmena;
  if not found then
    return;
  end if;
  foreach v_u in array v_komu loop
    perform app.zrusit_neprectene(v_tenant, v_u, app.rezervace_zmena_klic(p_zmena));
  end loop;
end $$;

revoke all on function app.rezervace_zmena_stahnout(uuid) from public, anon, authenticated;


-- Poslat čekající změnu příjemcům, kteří ji ještě nemají. Vrací, kolika
-- přišla. Minulý provozní den nic (rezervace už proběhla).
create function app.rezervace_zmena_dorucit(p_zmena uuid)
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_z     public.rezervace_zmeny_zdroje;
  v_den   date;
  v_autor uuid;
  v_telo  jsonb;
  v_u     record;
  v_komu  uuid[];
begin
  select z.* into v_z from public.rezervace_zmeny_zdroje z where z.id = p_zmena for update;
  if not found or v_z.stav <> 'ceka' then
    return 0;
  end if;

  select r.den into v_den from public.rezervace r where r.id = v_z.rezervace_id;
  if v_den < app.business_date(v_z.branch_id, now()) then
    return 0;
  end if;

  select e.user_id into v_autor from public.employees e where e.id = v_z.zadal;
  v_telo := app.rezervace_zmena_telo(v_z.id);
  v_komu := v_z.doruceno_komu;

  for v_u in
    select p.user_id
      from app.rezervace_zmeny_prijemci(v_z.tenant_id, v_z.branch_id) p
     where p.user_id is distinct from v_autor
       and not (p.user_id = any (v_z.doruceno_komu))
  loop
    if app.notifikovat(
         v_z.tenant_id, v_u.user_id, 'rezervace.zmenit_ve_zdroji', v_telo, 'important',
         v_z.branch_id, null, 'rezervace_zmena', v_z.id, app.rezervace_zmena_klic(v_z.id)
       ) is not null then
      v_komu := v_komu || v_u.user_id;
    end if;
  end loop;

  if cardinality(v_komu) > cardinality(v_z.doruceno_komu) then
    update public.rezervace_zmeny_zdroje set doruceno_komu = v_komu where id = v_z.id;
  end if;
  return cardinality(v_komu) - cardinality(v_z.doruceno_komu);
end $$;

revoke all on function app.rezervace_zmena_dorucit(uuid) from public, anon, authenticated;

comment on function app.rezervace_zmena_dorucit(uuid) is
  'Pošle čekající změnu rezervace (rezervace_zmeny_zdroje) obsluze v práci, '
  'která ji ještě nemá. Viz 20261202100000.';


-- Zaměstnanec přihlášeného ve firmě (nebo NULL).
create function app.rezervace_zmena_ja(p_tenant uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select e.id from public.employees e
   where e.tenant_id = p_tenant and e.user_id = auth.uid() and e.deleted_at is null
   order by e.created_at
   limit 1
$$;

revoke all on function app.rezervace_zmena_ja(uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 4. POŽÁDAT O ZMĚNU (kdo zapisuje rezervace)
--
-- `p_udaje` je to, co je ve formuláři „Změnit v Choice“ (všechno jako
-- text): datum, od, pocet_osob, jmeno_hosta, telefon, email, zrusit
-- ('1'/'true'), vzkaz. Chybějící klíč = ten údaj se nemění. Neznámý klíč
-- = chyba (ať se překlep ve formuláři nepropadne potichu).
--
-- Vrací id čekající změny, nebo NULL, když se proti zdroji nic neliší
-- (případná dosavadní žádost se tím odvolá).
-- ---------------------------------------------------------------------

create function public.rezervace_pozadat_o_zmenu_zdroje(
  p_tenant    uuid,
  p_rezervace uuid,
  p_udaje     jsonb
)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  c_klice  constant text[] := array['datum', 'od', 'pocet_osob', 'jmeno_hosta', 'telefon', 'email', 'zrusit', 'vzkaz'];
  v_r      public.rezervace;
  v_akt    jsonb;
  v_chci   jsonb := '{}'::jsonb;
  v_zmeny  jsonb := '{}'::jsonb;
  v_puv    jsonb := '{}'::jsonb;
  v_k      text;
  v_text   text;
  v_cislo  integer;
  v_z      public.rezervace_zmeny_zdroje;
  v_id     uuid;
begin
  if p_udaje is null or jsonb_typeof(p_udaje) <> 'object' then
    raise exception 'Změna nemá správný tvar.' using errcode = 'check_violation';
  end if;
  select k into v_k from jsonb_object_keys(p_udaje) k where not (k = any (c_klice)) limit 1;
  if v_k is not null then
    raise exception 'Neznámý údaj „%“.', v_k using errcode = 'check_violation';
  end if;

  select r.* into v_r from public.rezervace r where r.id = p_rezervace and r.tenant_id = p_tenant;
  if not found then
    raise exception 'Rezervace neexistuje.' using errcode = 'P0002';
  end if;
  -- Firma je ověřená řádkem výš: has_access s firemním členstvím pustí
  -- jakékoli id pobočky, tahle pobočka ale patří firmě rezervace.
  if not app.has_access(p_tenant, 'rezervace.manage', v_r.branch_id) then
    raise exception 'Na tohle nemáte oprávnění.' using errcode = '42501';
  end if;
  if v_r.zdroj <> 'externi' then
    raise exception 'Rezervace nepřišla z rezervačního systému — upravte ji rovnou ve Foodtabu.' using errcode = 'check_violation';
  end if;
  if v_r.stav = 'zrusena' then
    raise exception 'Rezervace je v rezervačním systému zrušená — měnit už není co.' using errcode = 'check_violation';
  end if;
  if v_r.stav in ('dokonceno', 'nedostavil_se') or v_r.den < app.business_date(v_r.branch_id, now()) then
    raise exception 'Rezervace už proběhla — v rezervačním systému ji měnit nemá smysl.' using errcode = 'check_violation';
  end if;

  -- Souběžné žádosti k téže rezervaci jdou popořadě (načítání ze zdroje
  -- řádek rezervace nezamyká — to by čekalo na celou dávku).
  perform pg_advisory_xact_lock(hashtextextended('rezervace_zmena:' || p_rezervace::text, 0));

  -- Kontrola a sjednocení tvaru. Prázdné datum, čas, počet či jméno =
  -- „nemění se“ (pole se nevyplnilo); prázdný telefon či e-mail = smazat.
  if p_udaje ? 'datum' and btrim(coalesce(p_udaje ->> 'datum', '')) <> '' then
    v_chci := v_chci || jsonb_build_object('datum', to_char(app.rezervace_datum(p_udaje ->> 'datum'), 'YYYY-MM-DD'));
  end if;
  if p_udaje ? 'od' and btrim(coalesce(p_udaje ->> 'od', '')) <> '' then
    v_chci := v_chci || jsonb_build_object('od', to_char(app.rezervace_hodina(p_udaje ->> 'od'), 'HH24:MI'));
  end if;
  if p_udaje ? 'pocet_osob' and btrim(coalesce(p_udaje ->> 'pocet_osob', '')) <> '' then
    v_cislo := app.rezervace_cele_cislo(p_udaje ->> 'pocet_osob', 'Počet osob');
    if v_cislo not between 1 and 10000 then
      raise exception 'Počet osob musí být 1 až 10 000.' using errcode = 'check_violation';
    end if;
    v_chci := v_chci || jsonb_build_object('pocet_osob', v_cislo);
  end if;
  if p_udaje ? 'jmeno_hosta' and btrim(coalesce(p_udaje ->> 'jmeno_hosta', '')) <> '' then
    v_text := btrim(p_udaje ->> 'jmeno_hosta');
    if char_length(v_text) > 120 then
      raise exception 'Jméno je delší než 120 znaků.' using errcode = 'check_violation';
    end if;
    v_chci := v_chci || jsonb_build_object('jmeno_hosta', v_text);
  end if;
  if p_udaje ? 'telefon' then
    v_text := btrim(coalesce(p_udaje ->> 'telefon', ''));
    if v_text <> '' and v_text !~ '^[+0-9][0-9 ()/-]{2,39}$' then
      raise exception 'Telefon obsahuje nepovolené znaky nebo je moc dlouhý.' using errcode = 'check_violation';
    end if;
    v_chci := v_chci || jsonb_build_object('telefon', v_text);
  end if;
  if p_udaje ? 'email' then
    v_text := btrim(coalesce(p_udaje ->> 'email', ''));
    if char_length(v_text) > 254 or (v_text <> '' and v_text !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
      raise exception 'E-mail nemá správný tvar.' using errcode = 'check_violation';
    end if;
    v_chci := v_chci || jsonb_build_object('email', v_text);
  end if;
  if lower(coalesce(p_udaje ->> 'zrusit', '')) in ('1', 'true', 'on', 'ano') then
    v_chci := v_chci || jsonb_build_object('zrusit', true);
  end if;
  v_text := btrim(coalesce(p_udaje ->> 'vzkaz', ''));
  if char_length(v_text) > 1000 then
    raise exception 'Vzkaz pro obsluhu je delší než 1000 znaků.' using errcode = 'check_violation';
  end if;

  -- Co se proti zdroji opravdu liší. Zrušení přebije ostatní změny
  -- (u zrušené rezervace se čas nemění); vzkaz platí vždy.
  v_akt := app.rezervace_zmena_aktualni(v_r.id);
  if v_chci ? 'zrusit' then
    v_zmeny := jsonb_build_object('zrusit', true);
    v_puv := jsonb_build_object('stav', v_akt -> 'stav');
  else
    foreach v_k in array array['datum', 'od', 'pocet_osob', 'jmeno_hosta', 'telefon', 'email'] loop
      if v_chci ? v_k and not app.rezervace_zmena_sedi(v_k, v_chci, v_akt) then
        v_zmeny := v_zmeny || jsonb_build_object(v_k, v_chci -> v_k);
        v_puv := v_puv || jsonb_build_object(v_k, v_akt -> v_k);
      end if;
    end loop;
  end if;
  if v_text <> '' then
    v_zmeny := v_zmeny || jsonb_build_object('vzkaz', v_text);
  end if;

  select z.* into v_z from public.rezervace_zmeny_zdroje z
   where z.rezervace_id = v_r.id and z.stav = 'ceka'
   for update;

  -- Nic se neliší: dosavadní žádost (byla-li) se odvolá.
  if v_zmeny = '{}'::jsonb then
    if v_z.id is not null then
      perform app.rezervace_zmena_stahnout(v_z.id);
      update public.rezervace_zmeny_zdroje
         set stav = 'zruseno', vyrizeno_jak = 'odvolano',
             vyridil = app.rezervace_zmena_ja(p_tenant), vyrizeno_kdy = now()
       where id = v_z.id;
    end if;
    return null;
  end if;

  -- Stejná žádost znovu (dvojí ťuknutí, uložení beze změny): nic.
  if v_z.id is not null and v_z.zmeny = v_zmeny then
    return v_z.id;
  end if;

  if v_z.id is not null then
    -- Nová podoba: nepřečtená upozornění na starou se stáhnou a nová jde
    -- znovu všem, kdo jsou teď v práci.
    perform app.rezervace_zmena_stahnout(v_z.id);
    update public.rezervace_zmeny_zdroje
       set zmeny = v_zmeny, puvodni = v_puv, doruceno_komu = '{}',
           zadal = app.rezervace_zmena_ja(p_tenant), zadano_kdy = now()
     where id = v_z.id;
    v_id := v_z.id;
  else
    insert into public.rezervace_zmeny_zdroje (tenant_id, branch_id, rezervace_id, zmeny, puvodni, zadal)
    values (p_tenant, v_r.branch_id, v_r.id, v_zmeny, v_puv, app.rezervace_zmena_ja(p_tenant))
    returning id into v_id;
  end if;

  begin
    perform app.rezervace_zmena_dorucit(v_id);
  exception when others then
    raise warning 'Změnu rezervace % se nepodařilo poslat obsluze: % %', v_id, sqlstate, sqlerrm;
  end;

  return v_id;
end $$;

revoke all on function public.rezervace_pozadat_o_zmenu_zdroje(uuid, uuid, jsonb) from public, anon;
grant execute on function public.rezervace_pozadat_o_zmenu_zdroje(uuid, uuid, jsonb) to authenticated;

comment on function public.rezervace_pozadat_o_zmenu_zdroje(uuid, uuid, jsonb) is
  'Uloží změnu rezervace z rezervačního systému, kterou má obsluha udělat '
  'v tom systému, a pošle ji obsluze v práci. Jen rezervace.manage. Údaje '
  'rezervace nemění. Viz 20261202100000.';


-- ---------------------------------------------------------------------
-- 5. HOTOVO A ODVOLAT
-- ---------------------------------------------------------------------

create function public.rezervace_zmena_hotovo(p_tenant uuid, p_zmena uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_z public.rezervace_zmeny_zdroje;
begin
  select z.* into v_z from public.rezervace_zmeny_zdroje z
   where z.id = p_zmena and z.tenant_id = p_tenant
   for update;
  if not found then
    raise exception 'Změna neexistuje.' using errcode = 'P0002';
  end if;
  if not (app.has_access(p_tenant, 'rezervace.zmeny_zdroje', v_z.branch_id)
          or app.has_access(p_tenant, 'rezervace.manage', v_z.branch_id)) then
    raise exception 'Na tohle nemáte oprávnění.' using errcode = '42501';
  end if;
  -- Už vyřízená (třeba ji mezitím načetl Foodtab ze zdroje): nic, ať druhé
  -- ťuknutí nehlásí chybu.
  if v_z.stav <> 'ceka' then
    return;
  end if;

  perform app.rezervace_zmena_stahnout(v_z.id);
  update public.rezervace_zmeny_zdroje
     set stav = 'hotovo', vyrizeno_jak = 'rucne',
         vyridil = app.rezervace_zmena_ja(p_tenant), vyrizeno_kdy = now()
   where id = v_z.id;
end $$;

revoke all on function public.rezervace_zmena_hotovo(uuid, uuid) from public, anon;
grant execute on function public.rezervace_zmena_hotovo(uuid, uuid) to authenticated;


create function public.rezervace_zmena_odvolat(p_tenant uuid, p_zmena uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_z public.rezervace_zmeny_zdroje;
begin
  select z.* into v_z from public.rezervace_zmeny_zdroje z
   where z.id = p_zmena and z.tenant_id = p_tenant
   for update;
  if not found then
    raise exception 'Změna neexistuje.' using errcode = 'P0002';
  end if;
  if not app.has_access(p_tenant, 'rezervace.manage', v_z.branch_id) then
    raise exception 'Na tohle nemáte oprávnění.' using errcode = '42501';
  end if;
  if v_z.stav <> 'ceka' then
    return;
  end if;

  perform app.rezervace_zmena_stahnout(v_z.id);
  update public.rezervace_zmeny_zdroje
     set stav = 'zruseno', vyrizeno_jak = 'odvolano',
         vyridil = app.rezervace_zmena_ja(p_tenant), vyrizeno_kdy = now()
   where id = v_z.id;
end $$;

revoke all on function public.rezervace_zmena_odvolat(uuid, uuid) from public, anon;
grant execute on function public.rezervace_zmena_odvolat(uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 6. ČTENÍ PRO OBRAZOVKU
--
-- Jedna změna podle id (stránka změny, kam vede upozornění), nebo
-- čekající změna rezervace (detail rezervace). NULL = není, nebo ji
-- přihlášený vidět nesmí — obrazovka v obou případech řekne totéž.
--
-- Vidí ji, kdo na pobočce rezervace čte, zapisuje, nebo má právo
-- rezervace.zmeny_zdroje. Telefon a e-mail (ve změně, v původním i v tom,
-- jak je to teď) jen rezervace.manage a rezervace.zmeny_zdroje — čtenář
-- místo nich dostane null („kontakt se mění“, ale ne jaký).
-- ---------------------------------------------------------------------

create function public.rezervace_zmena_zdroje(p_tenant uuid, p_zmena uuid, p_rezervace uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_z        public.rezervace_zmeny_zdroje;
  v_r        public.rezervace;
  v_zapis    boolean;
  v_obsluha  boolean;
  v_cte      boolean;
  v_akt      jsonb;
  v_zmeny    jsonb;
  v_puv      jsonb;
  v_splneno  jsonb;
begin
  if p_zmena is not null then
    select z.* into v_z from public.rezervace_zmeny_zdroje z
     where z.id = p_zmena and z.tenant_id = p_tenant;
  else
    select z.* into v_z from public.rezervace_zmeny_zdroje z
     where z.rezervace_id = p_rezervace and z.tenant_id = p_tenant and z.stav = 'ceka';
  end if;
  if v_z.id is null then
    return null;
  end if;

  v_zapis   := app.has_access(p_tenant, 'rezervace.manage', v_z.branch_id);
  v_obsluha := app.has_access(p_tenant, 'rezervace.zmeny_zdroje', v_z.branch_id);
  v_cte     := app.has_access(p_tenant, 'rezervace.read', v_z.branch_id);
  if not (v_zapis or v_obsluha or v_cte) then
    return null;
  end if;

  select r.* into v_r from public.rezervace r where r.id = v_z.rezervace_id;
  v_akt   := app.rezervace_zmena_aktualni(v_r.id);
  v_zmeny := v_z.zmeny;
  v_puv   := v_z.puvodni;

  select coalesce(jsonb_object_agg(k, app.rezervace_zmena_sedi(k, v_zmeny, v_akt)), '{}'::jsonb)
    into v_splneno
    from jsonb_object_keys(v_zmeny) k
   where k <> 'vzkaz';

  if not (v_zapis or v_obsluha) then
    v_akt := v_akt || jsonb_build_object('telefon', null, 'email', null);
    if v_zmeny ? 'telefon' then v_zmeny := v_zmeny || jsonb_build_object('telefon', null); end if;
    if v_zmeny ? 'email'   then v_zmeny := v_zmeny || jsonb_build_object('email', null); end if;
    if v_puv ? 'telefon'   then v_puv := v_puv || jsonb_build_object('telefon', null); end if;
    if v_puv ? 'email'     then v_puv := v_puv || jsonb_build_object('email', null); end if;
  end if;

  return jsonb_build_object(
    'id',            v_z.id,
    'rezervace_id',  v_r.id,
    'branch_id',     v_z.branch_id,
    'pobocka',       (select b.name from public.branches b where b.id = v_z.branch_id),
    'pobocka_slug',  (select b.slug from public.branches b where b.id = v_z.branch_id),
    'zona',          app.zona_pobocky(v_z.branch_id),
    'den',           v_r.den,
    'druh',          v_r.druh,
    'nazev',         v_r.nazev,
    'poskytovatel',  v_r.poskytovatel,
    'cislo',         v_r.cislo_zdroje,
    'stav',          v_z.stav,
    'vyrizeno_jak',  v_z.vyrizeno_jak,
    'zmeny',         v_zmeny,
    'puvodni',       v_puv,
    'aktualni',      v_akt,
    'splneno',       v_splneno,
    'zadal',         (select e.full_name from public.employees e where e.id = v_z.zadal),
    'zadano_kdy',    v_z.zadano_kdy,
    'vyridil',       (select e.full_name from public.employees e where e.id = v_z.vyridil),
    'vyrizeno_kdy',  v_z.vyrizeno_kdy,
    'kontakt',       v_zapis or v_obsluha,
    'smi_hotovo',    (v_zapis or v_obsluha) and v_z.stav = 'ceka',
    'smi_odvolat',   v_zapis and v_z.stav = 'ceka',
    'cte_rezervace', v_zapis or v_cte
  );
end $$;

revoke all on function public.rezervace_zmena_zdroje(uuid, uuid, uuid) from public, anon;
grant execute on function public.rezervace_zmena_zdroje(uuid, uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 7. PŘÍCHOD — čekající změny pobočky tomu, kdo právě přišel
--
-- Jen příchod (`in`). Ruční zápis příchodu do minulosti nikomu nic
-- nepošle: příjemce musí mít otevřený příchod V DNEŠNÍM provozním dni
-- (app.rezervace_zmeny_prijemci → app.smena_ted). Kdo změnu už má
-- (doruceno_komu), tomu druhý příchod nic nepošle.
-- ---------------------------------------------------------------------

create function app.rezervace_zmeny_po_prichodu()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  begin
    -- Minulý den vyřadí app.rezervace_zmena_dorucit (jediné místo toho
    -- pravidla — scénář krok140 ho hlídá právě přes příchod).
    for v_id in
      select z.id
        from public.rezervace_zmeny_zdroje z
       where z.tenant_id = new.tenant_id
         and z.branch_id = new.branch_id
         and z.stav = 'ceka'
       order by z.zadano_kdy, z.id
    loop
      perform app.rezervace_zmena_dorucit(v_id);
    end loop;
  exception when others then
    raise warning 'Čekající změny rezervací pobočky % se po příchodu nepodařilo poslat: % %', new.branch_id, sqlstate, sqlerrm;
  end;
  return null;
end $$;

revoke all on function app.rezervace_zmeny_po_prichodu() from public, anon, authenticated;

create trigger trg_rezervace_zmeny_po_prichodu
  after insert on public.attendance_events
  for each row
  when (new.kind = 'in')
  execute function app.rezervace_zmeny_po_prichodu();


-- ---------------------------------------------------------------------
-- 8. NAČTENÍ ZE ZDROJE — hotová změna se uzavře sama
--
-- Odložená na konec transakce: načítání zapisuje kontakt AŽ PO řádku
-- rezervace (app.rezervace_zapsat_radky), takže telefon by se porovnal
-- se starým. Spouští ji jen změna ze zdroje (`importovano_kdy` přepisuje
-- jen načítání, a jen když se něco změnilo) — uložení obsluhy ne.
-- Řádek bez čekající změny skončí jedním dotazem do indexu.
-- ---------------------------------------------------------------------

create function app.rezervace_zmeny_po_nacteni()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_z   public.rezervace_zmeny_zdroje;
  v_akt jsonb;
begin
  select z.* into v_z from public.rezervace_zmeny_zdroje z
   where z.rezervace_id = new.id and z.stav = 'ceka'
   for update;
  if not found then
    return null;
  end if;

  begin
    v_akt := app.rezervace_zmena_aktualni(new.id);
    if v_akt ->> 'stav' = 'zrusena' and not (v_z.zmeny ? 'zrusit') then
      -- Rezervaci zrušili v Choice: měnit čas zrušené nemá smysl.
      perform app.rezervace_zmena_stahnout(v_z.id);
      update public.rezervace_zmeny_zdroje
         set stav = 'zruseno', vyrizeno_jak = 'zrusena_ve_zdroji', vyrizeno_kdy = now()
       where id = v_z.id;
    elsif app.rezervace_zmena_splnena(v_z.zmeny, v_akt) then
      perform app.rezervace_zmena_stahnout(v_z.id);
      update public.rezervace_zmeny_zdroje
         set stav = 'hotovo', vyrizeno_jak = 'nacteno', vyrizeno_kdy = now()
       where id = v_z.id;
    end if;
  exception when others then
    raise warning 'Čekající změnu rezervace % se po načtení nepodařilo vyhodnotit: % %', new.id, sqlstate, sqlerrm;
  end;
  return null;
end $$;

revoke all on function app.rezervace_zmeny_po_nacteni() from public, anon, authenticated;

create constraint trigger trg_rezervace_zmeny_po_nacteni
  after update on public.rezervace
  deferrable initially deferred
  for each row
  when (new.zdroj = 'externi' and new.importovano_kdy is distinct from old.importovano_kdy)
  execute function app.rezervace_zmeny_po_nacteni();
