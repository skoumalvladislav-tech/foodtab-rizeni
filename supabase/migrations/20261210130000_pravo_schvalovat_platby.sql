-- =====================================================================
-- Finance Fáze 0, krok 4: právo „Schvalovat nákupy a platby"
-- (finance.approve), limit částky, omezení na pobočky a záznam schválení
--
-- CO SE MĚNÍ
--
-- 1. Nové právo `finance.approve` v katalogu. ŽÁDNÉ zpětné dosazení:
--    po nasazení ho má jen majitel (otázka 99). Ostatním ho přidělí
--    majitel (nebo kdo sám schvaluje bez limitu) v Nastavení.
-- 2. `app.smi_schvalit(firma, částka, měna, pobočka)` — JEDINÉ místo,
--    které rozhoduje, jestli přihlášený smí schválit. Majitel vždy
--    (i s členstvím jen na pobočce). Ostatní: právo `finance.approve`
--    (rozsah členství rozhoduje jako všude: pobočka, nebo celá firma)
--    a případný LIMIT a OMEZENÍ NA POBOČKY z tabulky
--    `schvalovaci_limity` (výjimka u člověka přebíjí zařazení; žádný
--    řádek = bez limitu). Limit platí jen pro částku v Kč: jiná měna
--    nebo neznámá částka (NULL, u faktury i nula = nepřečtená) projde
--    jen tomu, kdo limit nemá.
--    Pruhy B a C (kroky 5–9) se na ni přepnou z `app.is_owner`.
-- 3. Párování a ruční úhrady jdou přes `app.smi_potvrdit_parovani`
--    (nově s měnou) a `app.smi_rucne_uhradit` — obě se ptají
--    `app.smi_schvalit`. Faktura nemá pobočku, takže ruční úhradu,
--    započtení dobropisu, „Vrátit mezi neuhrazené" a zrušení ruční
--    úhrady smí jen ten, kdo schvaluje bez limitu a bez omezení poboček
--    (ROZHODNOUT, otázka 162).
-- 4. Schválený stav faktury ({Ke kontrole úhrady, Neuhrazeno, Částečně
--    uhrazeno, Uhrazeno}) přímým zápisem přihlášený nezaloží ani do něj
--    fakturu nepřesune (spoušť trg_faktury_hlida_uhradu). Schválit jde
--    jen funkcí `schvalit_fakturu`, ručně založit funkcí
--    `zalozit_fakturu` (bez práva → „Ke schválení").
-- 5. Kdo smí PŘIDĚLIT `finance.approve` (zařazení, výjimka u člověka,
--    přeřazení na zařazení s tímhle právem, rozšíření rozsahu člověka,
--    který ho má) a nastavit limit: majitel, nebo kdo sám schvaluje bez
--    limitu a bez omezení poboček za celou firmu. Vlastní limit si nikdo
--    nemění.
-- 6. Každé schválení (a zrušení, které právo vyžaduje) se zapíše do
--    `schvalovaci_zaznamy`: kdo, kdy, kolik, co a podle čeho (majitel,
--    bez limitu, limit X). Čte jen majitel (Finance → Schválení).
-- 7. Objednávky dodavatelům: stav „schvaleno" a schvalovatele přímým
--    zápisem nikdo nenastaví; jen `schvalit_objednavku` s novým právem.
--    Přihlášený zakládá jen koncept, do stavů za schválením (odesláno,
--    přijato) nejde z konceptu přímo a položky mění jen u konceptu;
--    pobočku a dodavatele schválené objednávky nezmění.
--    Modul je vypnutý — nic dalšího se nestaví.
-- 8. Schválení oklikou (oddíl 14): limit u párování se měří na CELOU
--    platbu (ne na alokaci — po kouscích by šel obejít); platební účet
--    s platbami nebo s živým připojením banky přesune mezi pobočkami jen
--    ten, kdo smí schvalování udělit, a schvalovatel omezený na pobočky
--    nepřesune žádný; připojení banky na jiný účet přesměruje taky jen
--    ten, kdo smí schvalování udělit (schvalovatel omezený na pobočky
--    banku nepřipojí vůbec), a stejně tak změní bankovní účet, který
--    připojení čte, a znovu zapne odpojené připojení; limit
--    zařazení u člověka s výjimkou nezmizí přeřazením ani smazáním
--    zařazení; archivovanou schválenou fakturu obnoví jen
--    `obnovit_fakturu_z_archivu` s právem na její částku.
--
-- REDEFINICE EXISTUJÍCÍCH OBJEKTŮ (z posledních definic):
--   politiky position_permissions_insert/_update,
--   employee_permissions_insert/_update (20260909100000);
--   app.smi_pridelit, app.smi_pridelit_zamestnance (20260909100000);
--   app.smi_potvrdit_parovani (DROP 3 param. → nová se 4),
--   public.smi_potvrdit_parovani, app.smi_rucne_uhradit,
--   app.sparovat_platbu_s_fakturou, app.zrusit_parovani_faktury,
--   app.potvrdit_navrh_parovani, app.odmitnout_navrh_parovani,
--   app.posoudit_jistou_shodu, app.faktury_hlida_uhradu (20261210110000);
--   politika employee_permissions_delete (20260909100000).
--   Těla párovacích funkcí jsou přesná kopie z 20261210110000, změněné
--   jen řádky s právem (částka + měna) a hlášky.
-- NOVÉ SPOUŠTĚ NA EXISTUJÍCÍCH TABULKÁCH (nic se neredefinuje):
--   platebni_ucty (přesun účtu), positions, employees (limit zařazení),
--   faktury (obnova z archivu), objednavky_dodavatelum, objednavky_polozky,
--   integrace_pripojeni (cíl připojení banky, 14d).
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Právo v katalogu
-- ---------------------------------------------------------------------

insert into public.permissions (key, module_key, label, sensitive, sort_order) values
  ('finance.approve', 'finance', 'Schvalovat nákupy a platby', true, 202)
on conflict (key) do update
  set module_key = excluded.module_key,
      label      = excluded.label,
      sensitive  = excluded.sensitive,
      sort_order = excluded.sort_order;


-- ---------------------------------------------------------------------
-- 2. Cíle složených cizích klíčů (tenant_id, id)
-- ---------------------------------------------------------------------
-- `id` je primární klíč, takže dvojice je jedinečná vždycky — index nic
-- neodmítne, jen dovolí odkaz „řádek TÉŽE firmy" deklarativně.

create unique index if not exists branches_firma_id  on public.branches  (tenant_id, id);
create unique index if not exists employees_firma_id on public.employees (tenant_id, id);
create unique index if not exists positions_firma_id on public.positions (tenant_id, id);


-- ---------------------------------------------------------------------
-- 3. Limity schvalování (zařazení nebo člověk) a omezení na pobočky
-- ---------------------------------------------------------------------
-- Řádek NEPŘIDĚLUJE právo — to dělá position_permissions /
-- employee_permissions. Jen ho zužuje: limit částky v Kč (NULL = bez
-- limitu) a `jen_pobocky` (true = jen platby z účtů vyjmenovaných
-- poboček; faktury pobočku nemají, takže je takový člověk neschválí).
-- Výslovný příznak místo „má řádky poboček": smazaná pobočka tak nikdy
-- omezení nezruší.

create table public.schvalovaci_limity (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  employee_id   uuid,
  position_id   uuid,
  limit_haleru  bigint,
  jen_pobocky   boolean not null default false,
  zmenil        uuid,
  zmeneno_kdy   timestamptz not null default now(),
  constraint schvalovaci_limity_komu check ((employee_id is null) <> (position_id is null)),
  constraint schvalovaci_limity_kladny check (limit_haleru is null or limit_haleru >= 0),
  constraint schvalovaci_limity_firma_id unique (tenant_id, id),
  constraint schvalovaci_limity_zamestnanec_fk
    foreign key (tenant_id, employee_id) references public.employees (tenant_id, id) on delete cascade,
  constraint schvalovaci_limity_zarazeni_fk
    foreign key (tenant_id, position_id) references public.positions (tenant_id, id) on delete cascade
);

create unique index schvalovaci_limity_zamestnanec on public.schvalovaci_limity (employee_id) where employee_id is not null;
create unique index schvalovaci_limity_zarazeni on public.schvalovaci_limity (position_id) where position_id is not null;
create index schvalovaci_limity_firma on public.schvalovaci_limity (tenant_id);

comment on table public.schvalovaci_limity is
  'Limit a omezení na pobočky k právu finance.approve (zařazení nebo výjimka '
  'u člověka; člověk přebíjí zařazení, žádný řádek = bez limitu). Zapisují jen '
  'funkce nastavit_schvalovaci_limit a zrusit_schvalovaci_limit.';

create table public.schvalovaci_limity_pobocky (
  tenant_id  uuid not null,
  limit_id   uuid not null,
  branch_id  uuid not null,
  primary key (limit_id, branch_id),
  constraint schvalovaci_limity_pobocky_limit_fk
    foreign key (tenant_id, limit_id) references public.schvalovaci_limity (tenant_id, id) on delete cascade,
  constraint schvalovaci_limity_pobocky_pobocka_fk
    foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete cascade
);

create index schvalovaci_limity_pobocky_firma on public.schvalovaci_limity_pobocky (tenant_id);

alter table public.schvalovaci_limity enable row level security;
alter table public.schvalovaci_limity_pobocky enable row level security;

-- Čte jen správce nastavení za celou firmu (stejný, kdo vidí práva lidí
-- a zařazení). Jiná firma ani správce jen pobočky nevidí nic.
create policy schvalovaci_limity_read on public.schvalovaci_limity
  for select to authenticated
  using (app.has_access(tenant_id, 'settings.manage', null));

create policy schvalovaci_limity_pobocky_read on public.schvalovaci_limity_pobocky
  for select to authenticated
  using (app.has_access(tenant_id, 'settings.manage', null));

revoke all on public.schvalovaci_limity from anon, authenticated, service_role;
revoke all on public.schvalovaci_limity_pobocky from anon, authenticated, service_role;
grant select on public.schvalovaci_limity to authenticated, service_role;
grant select on public.schvalovaci_limity_pobocky to authenticated, service_role;

create trigger trg_audit_schvalovaci_limity
  after insert or update or delete on public.schvalovaci_limity
  for each row execute function app.audit_zmenu('schvalovaci_limit');
create trigger trg_audit_schvalovaci_limity_pobocky
  after insert or update or delete on public.schvalovaci_limity_pobocky
  for each row execute function app.audit_zmenu('schvalovaci_limit_pobocka');


-- ---------------------------------------------------------------------
-- 4. Záznam schválení
-- ---------------------------------------------------------------------
-- Bez cizích klíčů na fakturu a předmět: záznam musí přežít smazání
-- faktury i párování. Zapisují jen funkce níž (spouště a RPC).

create table public.schvalovaci_zaznamy (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  kdy           timestamptz not null default now(),
  kdo           uuid not null,
  akce          text not null,
  faktura_id    uuid,
  predmet_id    uuid,
  castka_haleru bigint,
  mena          text,
  branch_id     uuid,
  podle         text not null,
  limit_haleru  bigint,
  jen_pobocky   boolean not null default false,
  constraint schvalovaci_zaznamy_akce check (akce in (
    'faktura_zalozena', 'faktura_schvalena', 'faktura_obnovena', 'parovani_potvrzeno', 'parovani_zruseno',
    'rucni_uhrada', 'rucni_uhrada_zrusena', 'objednavka_schvalena')),
  -- `vypis_banky`: jistá shoda pohybu, který přišel z banky (synchronizace
  -- nebo řádek výpisu potvrzený bankou) — spustil ji přihlášený, ale právo
  -- schvalovat se na ni neptá (krok 2). `bez_prava`: zrušení, které právo
  -- nechce (storno platby a podobně).
  constraint schvalovaci_zaznamy_podle check (podle in ('majitel', 'bez_limitu', 'limit', 'bez_prava', 'vypis_banky'))
);

create index schvalovaci_zaznamy_firma_kdy on public.schvalovaci_zaznamy (tenant_id, kdy desc);

alter table public.schvalovaci_zaznamy enable row level security;

create policy schvalovaci_zaznamy_read on public.schvalovaci_zaznamy
  for select to authenticated
  using (app.is_owner(tenant_id));

revoke all on public.schvalovaci_zaznamy from anon, authenticated, service_role;
grant select on public.schvalovaci_zaznamy to authenticated, service_role;


-- ---------------------------------------------------------------------
-- 5. Kdo smí schválit — JEDNO místo
-- ---------------------------------------------------------------------

-- Pravidlo přihlášeného: výjimka u člověka, jinak řádek jeho zařazení.
-- Firma a `deleted_at` jen v app.zamestnanec (definer — druhá linie tu
-- není); řádek limitu patří firmě zaměstnance přes spojení na tenant_id.
create function app.schvalovaci_pravidlo(p_tenant uuid)
returns table (limit_id uuid, limit_haleru bigint, jen_pobocky boolean)
language sql stable security definer set search_path = ''
as $$
  select o.id, o.limit_haleru, o.jen_pobocky
    from public.employees e
    join public.schvalovaci_limity o
      on o.tenant_id = e.tenant_id
     and (o.employee_id = e.id or (o.employee_id is null and o.position_id = e.position_id))
   where e.id = app.zamestnanec(p_tenant, (select auth.uid()))
   order by (o.employee_id is not null) desc
   limit 1
$$;

-- Má přihlášený právo vůbec (bez ohledu na částku)? Majitel vždy, když
-- firma má modul Finance; jinak has_access — včetně rozsahu členství.
create function app.ma_pravo_schvalovat(p_tenant uuid, p_branch_id uuid default null)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    when app.is_owner(p_tenant) then app.pravo_zive(p_tenant, 'finance.approve')
    else coalesce(app.has_access(p_tenant, 'finance.approve', p_branch_id), false)
  end
$$;

-- Smí přihlášený schválit tuhle částku (v nejmenší jednotce měny),
-- v téhle měně, na téhle pobočce (NULL = věc bez pobočky: faktura,
-- firemní účet)? Prázdná měna = CZK; NULL měna nebo NULL částka =
-- neznámé → projde jen bez limitu.
create function app.smi_schvalit(p_tenant uuid, p_castka_haleru bigint, p_mena text, p_branch_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.ma_pravo_schvalovat(p_tenant, p_branch_id)
     and (app.is_owner(p_tenant)
          or coalesce((
               select (r.limit_haleru is null
                       or (p_castka_haleru is not null and p_mena is not null
                           and app.mena_nebo_czk(p_mena) = 'CZK'
                           and abs(p_castka_haleru) <= r.limit_haleru))
                  and (not r.jen_pobocky
                       or exists (select 1 from public.schvalovaci_limity_pobocky b
                                   where b.limit_id = r.limit_id and b.branch_id = p_branch_id))
                 from app.schvalovaci_pravidlo(p_tenant) r), true))
$$;

comment on function app.smi_schvalit(uuid, bigint, text, uuid) is
  'Jediné místo práva „Schvalovat nákupy a platby": majitel vždy, jinak '
  'finance.approve (rozsah členství) a limit/pobočky ze schvalovaci_limity. '
  'Limit jen pro Kč; NULL částka/měna = neznámé → jen bez limitu.';

-- Kdo smí právo a limity PŘIDĚLOVAT: majitel, nebo kdo sám schvaluje bez
-- limitu a bez omezení poboček za celou firmu.
create function app.smi_udelit_schvalovani(p_tenant uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_owner(p_tenant) or app.smi_schvalit(p_tenant, null, null, null)
$$;

revoke all on function app.schvalovaci_pravidlo(uuid) from public, anon, authenticated, service_role;
revoke all on function app.ma_pravo_schvalovat(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.smi_schvalit(uuid, bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function app.smi_udelit_schvalovani(uuid) from public, anon, authenticated, service_role;
grant execute on function app.ma_pravo_schvalovat(uuid, uuid) to authenticated, service_role;
grant execute on function app.smi_schvalit(uuid, bigint, text, uuid) to authenticated, service_role;
grant execute on function app.smi_udelit_schvalovani(uuid) to authenticated, service_role;

-- Pro obrazovky: smí přihlášený schválit tyhle položky? Pole stejně
-- dlouhá; rozhoduje app.smi_schvalit (appka si pravidlo neopisuje).
create function public.smi_schvalit_vice(p_tenant uuid, p_castky bigint[], p_meny text[], p_pobocky uuid[])
returns boolean[]
language sql stable security invoker set search_path = ''
as $$
  select coalesce(array_agg(app.smi_schvalit(p_tenant, c.castka, c.mena, c.pobocka) order by c.n), '{}')
    from unnest(p_castky, p_meny, p_pobocky) with ordinality as c(castka, mena, pobocka, n)
$$;

create function public.smi_udelit_schvalovani(p_tenant uuid)
returns boolean
language sql stable security invoker set search_path = ''
as $$
  select app.smi_udelit_schvalovani(p_tenant)
$$;

revoke all on function public.smi_schvalit_vice(uuid, bigint[], text[], uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.smi_udelit_schvalovani(uuid) from public, anon, authenticated, service_role;
grant execute on function public.smi_schvalit_vice(uuid, bigint[], text[], uuid[]) to authenticated;
grant execute on function public.smi_udelit_schvalovani(uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 6. Kdo smí právo přidělit — strop v politikách a při přeřazení
-- ---------------------------------------------------------------------
-- Politiky z 20260909100000 beze změny + jedna podmínka: řádek
-- s `finance.approve` (přidělení i odepření) zapíše jen
-- app.smi_udelit_schvalovani. U výjimek člověka i SMAZÁNÍ a přepsání
-- ODEPŘENÍ (`granted = false`): smazat odepření = vrátit člověku právo
-- z jeho zařazení, tedy přidělit. Mazání u zařazení a mazání přidělení
-- beze změny — odebrání nikoho nepovyšuje.

drop policy position_permissions_insert on public.position_permissions;
drop policy position_permissions_update on public.position_permissions;
drop policy employee_permissions_insert on public.employee_permissions;
drop policy employee_permissions_update on public.employee_permissions;
drop policy employee_permissions_delete on public.employee_permissions;

create policy position_permissions_insert on public.position_permissions
  for insert to authenticated
  with check (
    app.has_access(tenant_id, 'settings.manage', null)
    and (app.has_access(tenant_id, permission_key, null)
         or not app.pravo_zive(tenant_id, permission_key))
    and (permission_key <> 'finance.approve' or app.smi_udelit_schvalovani(tenant_id))
  );

create policy position_permissions_update on public.position_permissions
  for update to authenticated
  using (app.has_access(tenant_id, 'settings.manage', null))
  with check (
    app.has_access(tenant_id, 'settings.manage', null)
    and (app.has_access(tenant_id, permission_key, null)
         or not app.pravo_zive(tenant_id, permission_key))
    and (permission_key <> 'finance.approve' or app.smi_udelit_schvalovani(tenant_id))
  );

create policy employee_permissions_insert on public.employee_permissions
  for insert to authenticated
  with check (
    app.has_access(tenant_id, 'settings.manage', null)
    -- `granted = false` právo BERE. Strop se na něj neptá.
    and (not granted
         or app.has_access(tenant_id, permission_key, null)
         or not app.pravo_zive(tenant_id, permission_key))
    and (permission_key <> 'finance.approve' or app.smi_udelit_schvalovani(tenant_id))
  );

create policy employee_permissions_update on public.employee_permissions
  for update to authenticated
  -- KROK 4: přepsat odepření schvalování (granted = false → true nebo
  -- na jiné právo) vrací právo — smí jen ten, kdo ho smí udělit.
  using (
    app.has_access(tenant_id, 'settings.manage', null)
    and (permission_key <> 'finance.approve' or granted or app.smi_udelit_schvalovani(tenant_id))
  )
  with check (
    app.has_access(tenant_id, 'settings.manage', null)
    and (not granted
         or app.has_access(tenant_id, permission_key, null)
         or not app.pravo_zive(tenant_id, permission_key))
    and (permission_key <> 'finance.approve' or app.smi_udelit_schvalovani(tenant_id))
  );

-- Smazat výjimku: beze změny (20260909100000), jen odepření schvalování
-- smaže ten, kdo smí schvalování udělit — smazáním by se člověku vrátilo
-- právo z jeho zařazení.
create policy employee_permissions_delete on public.employee_permissions
  for delete to authenticated
  using (
    app.has_access(tenant_id, 'settings.manage', null)
    and (permission_key <> 'finance.approve' or granted or app.smi_udelit_schvalovani(tenant_id))
  );

-- Přeřadit člověka na zařazení s `finance.approve` (nebo pozvat na ně)
-- znamená právo přidělit. Tělo z 20260909100000 beze změny, přibyla
-- poslední podmínka.
create or replace function app.smi_pridelit(
  p_tenant   uuid,
  p_position uuid,
  p_scope    text,
  p_branches uuid[] default '{}'
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    -- Firemní rozsah — a taky rozsah bez vyjmenovaných poboček. Kdo
    -- neřekne kam, žádá o všude: ptáme se proto na firemní úroveň.
    -- Beze změny oproti 20260901110000, včetně důvodu.
    when p_scope = 'tenant' or coalesce(array_length(p_branches, 1), 0) = 0
    then not exists (
      select 1 from app.ziva_prava_zarazeni(p_tenant, p_position) k
      where not app.has_access(p_tenant, k, null)
    )
    else not exists (
      select 1
      from app.ziva_prava_zarazeni(p_tenant, p_position) k
      cross join unnest(p_branches) as b(id)
      where not app.has_access(p_tenant, k, b.id)
    )
  end
  -- KROK 4: zařazení se schvalováním přidělí jen ten, kdo smí schvalování udělit.
  and (not exists (select 1 from app.ziva_prava_zarazeni(p_tenant, p_position) k
                    where k = 'finance.approve')
       or app.smi_udelit_schvalovani(p_tenant));
$$;

-- Rozšířit rozsah člověku se schvalováním (pobočka → celá firma) mu dává
-- schvalovat víc. Tělo z 20260909100000 beze změny, přibyla poslední
-- podmínka.
create or replace function app.smi_pridelit_zamestnance(
  p_tenant   uuid,
  p_employee uuid,
  p_scope    text,
  p_branches uuid[] default '{}'
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    -- Majitele jmenuje jen majitel. Po položkách to porovnat nejde:
    -- majitel katalog práv obchází.
    when exists (
      select 1 from public.employees e
      where e.id = p_employee and e.tenant_id = p_tenant
        and e.deleted_at is null and e.je_majitel
    )
    then app.is_owner(p_tenant)
    when p_scope = 'tenant' or coalesce(array_length(p_branches, 1), 0) = 0
    then not exists (
      select 1 from app.ziva_prava_cloveka(p_tenant, p_employee) k
      where not app.has_access(p_tenant, k, null)
    )
    else not exists (
      select 1
      from app.ziva_prava_cloveka(p_tenant, p_employee) k
      cross join unnest(p_branches) as b(id)
      where not app.has_access(p_tenant, k, b.id)
    )
  end
  -- KROK 4: rozsah člověku se schvalováním mění jen ten, kdo smí schvalování udělit.
  and (not exists (select 1 from app.ziva_prava_cloveka(p_tenant, p_employee) k
                    where k = 'finance.approve')
       or app.smi_udelit_schvalovani(p_tenant));
$$;


-- ---------------------------------------------------------------------
-- 7. Párování a ruční úhrady se ptají app.smi_schvalit
-- ---------------------------------------------------------------------
-- Tři parametry → čtyři (měna). Jediné zbylé volání se třemi argumenty
-- (app.rucne_uhradit_fakturu s pohybem — úhrada platby v jiné měně
-- z návrhu) dostane měnu NULL = neznámou: projde jen schvalovatel bez
-- limitu, stejně jako každá ruční úhrada (otázka 162). Jistá shoda
-- z dávky výpisu měnu dostává (oddíl 8b).
drop function app.smi_potvrdit_parovani(uuid, uuid, bigint);

create function app.smi_potvrdit_parovani(
  p_tenant        uuid,
  p_branch        uuid default null,
  p_castka_haleru bigint default null,
  p_mena          text default null
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(app.has_access(p_tenant, 'finance.manage', p_branch), false)
     and coalesce(app.has_access(p_tenant, 'faktury.read', null), false)
     and app.smi_schvalit(p_tenant, p_castka_haleru, p_mena, p_branch)
$$;

revoke all on function app.smi_potvrdit_parovani(uuid, uuid, bigint, text) from public, anon, authenticated, service_role;
grant execute on function app.smi_potvrdit_parovani(uuid, uuid, bigint, text) to authenticated, service_role;

-- ROZHODNOUT (otázka 161): majitel schvaluje vždy (app.smi_schvalit), ale
-- párovat dál smí jen s právem k účtu a Fakturami za CELOU firmu
-- (has_access, jako v kroku 2) — majitel s členstvím jen na pobočce tak
-- nepáruje. Kdyby měl, stačí tu u majitele has_access přeskočit.

-- Pro obrazovky: smí párovat ASPOŇ NĚCO (právo k účtu, Faktury, právo
-- schvalovat — částku a pobočku konkrétní platby rozhodne databáze při
-- potvrzení a appka přes smi_schvalit_vice).
create function app.smi_potvrdit_parovani_vubec(p_tenant uuid, p_branch uuid default null)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(app.has_access(p_tenant, 'finance.manage', p_branch), false)
     and coalesce(app.has_access(p_tenant, 'faktury.read', null), false)
     and app.ma_pravo_schvalovat(p_tenant, p_branch)
$$;

revoke all on function app.smi_potvrdit_parovani_vubec(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.smi_potvrdit_parovani_vubec(uuid, uuid) to authenticated, service_role;

create or replace function public.smi_potvrdit_parovani(p_tenant uuid, p_branch uuid default null)
returns boolean
language sql stable security invoker set search_path = ''
as $$
  select app.smi_potvrdit_parovani_vubec(p_tenant, p_branch)
$$;

-- Ruční „zaplaceno", započtení dobropisu, „Vrátit mezi neuhrazené"
-- a zrušení ruční úhrady: správce Faktur za celou firmu (jako dosud)
-- A schvalovatel bez limitu a bez omezení poboček — faktura pobočku
-- nemá a funkce kroku 2 částku do práva nepředávají. ROZHODNOUT
-- (otázka 162): s limitem by šlo pustit ruční úhradu do výše limitu,
-- to by ale znamenalo předefinovat celé rucne_uhradit_fakturu.
create or replace function app.smi_rucne_uhradit(p_tenant uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(app.has_access(p_tenant, 'faktury.manage', null), false)
     and app.smi_schvalit(p_tenant, null, null, null)
$$;


-- ---------------------------------------------------------------------
-- 8. Párování s částkou A MĚNOU (přesné kopie z 20261210110000)
-- ---------------------------------------------------------------------
-- Změněné jen řádky s právem: app.smi_potvrdit_parovani dostává částku
-- CELÉ PLATBY (ne alokace ani návrhu — po kouscích by šel limit obejít)
-- a měnu platby (limit platí jen pro Kč); zrušení i odmítnutí totéž.
-- Hlášky začínají stejně jako dřív.

create or replace function app.sparovat_platbu_s_fakturou(
  p_tenant        uuid,
  p_transakce     uuid,
  p_faktura       uuid,
  p_castka_haleru integer,
  p_jistota       numeric default null
)
returns table (alokovano_celkem_haleru bigint, plne_uhrazeno boolean, prebytek_haleru bigint, stav_faktury text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_hash_transakce   bigint := hashtextextended(p_transakce::text, 0);
  v_hash_faktura     bigint := hashtextextended(p_faktura::text, 0);
  v_t                record;
  v_f                record;
  v_soucet_transakce bigint;
  v_novy_soucet      bigint;
  v_castka           bigint;
  v_stav             text;
  v_navrh            uuid;
  v_cesta            text;
  v_nic              text;
begin
  if p_castka_haleru is null or p_castka_haleru <= 0 then
    raise exception 'Alokovaná částka musí být kladná.' using errcode = 'check_violation';
  end if;

  if v_hash_transakce <= v_hash_faktura then
    perform pg_advisory_xact_lock(v_hash_transakce);
    perform pg_advisory_xact_lock(v_hash_faktura);
  else
    perform pg_advisory_xact_lock(v_hash_faktura);
    perform pg_advisory_xact_lock(v_hash_transakce);
  end if;

  select u.branch_id, t.castka_haleru, t.smer, t.mena, t.storno_of, t.zdroj into v_t
    from public.transakce t
    join public.platebni_ucty u on u.id = t.ucet_id
   where t.id = p_transakce and t.tenant_id = p_tenant;

  if not found then
    raise exception 'Transakce nepatří této firmě.' using errcode = 'check_violation';
  end if;

  -- Jediné místo práva párovat — žádná druhá podmínka vedle, ať se
  -- cesty nerozejdou. Hláška začíná jako dřív („Nemáte oprávnění
  -- párovat…"), ať ji krok99 a appka poznají. KROK 4: s částkou A MĚNOU
  -- platby (limit schvalování platí jen pro Kč) a pobočkou účtu.
  -- Částka je CELÁ PLATBA, ne alokace: jednu platbu jde se stejnou
  -- fakturou spárovat po kouscích (index hlídá jen otevřené návrhy),
  -- takže limit na alokaci by šlo obejít rozdělením — platba 60 000 Kč
  -- by prošla jako dvakrát 30 000 Kč. Stejně jako jistá shoda z dávky
  -- (app.posoudit_jistou_shodu) — ROZHODNOUT (otázka 166).
  if not app.smi_potvrdit_parovani(p_tenant, v_t.branch_id, abs(v_t.castka_haleru)::bigint, app.mena_nebo_czk(v_t.mena)) then
    raise exception 'Nemáte oprávnění párovat platby s fakturami — smí to ten, kdo má právo „Zadávat faktury a náklady" k účtu, právo „Vidět přijaté faktury" za celou firmu a právo „Schvalovat nákupy a platby" na tuto částku a pobočku účtu.'
      using errcode = 'insufficient_privilege';
  end if;
  -- Stav převodu až po kontrole práv (hláška by ho jinak prozradila).
  if app.faktury_stav_prevodu(p_tenant) is distinct from 'dokonceno' then
    raise exception 'Faktury pro tuto firmu nejsou otevřené.' using errcode = 'insufficient_privilege';
  end if;

  -- Platba zapsaná rukou (zdroj 'rucni') nebo z pokladny není výpis
  -- z banky: spárovat ji s fakturou znamená „zaplaceno mimo výpis", tedy
  -- totéž jako ruční úhrada — smí jen správce Faktur (app.smi_rucne_uhradit).
  -- POZOR, tohle zavírá jen nejkratší cestu (jeden ruční zápis platby).
  -- Výpis z banky (csv_banka) i bez potvrzení banky dál páruje každý, kdo
  -- párovat smí — a výpis si nahraje každý se Správou financí, tedy i ten,
  -- kdo jen páruje. Vymyšleným výpisem si tak fakturu „zaplatit" může
  -- (ručně tady, i automaticky jistou shodou z vlastní dávky,
  -- app.sparovat_jiste_z_davky — tak to chce zadání kroku 2, bod 1).
  -- Zůstane po tom stopa: dávka s autorem (import_davky.nahral), párování
  -- s tím, kdo ho potvrdil (platby_faktury.potvrdil), a záznam v auditu.
  -- ROZHODNOUT (otázka 148): zavřít to úplně jde jen zúžením na
  -- app.pohyb_potvrzeny_bankou (nebo správce Faktur) TADY i v jisté shodě
  -- z dávky (app.posoudit_jistou_shodu s p_davka) — pak ale výpis účtu
  -- bez napojené banky spáruje jen správce Faktur.
  if coalesce(v_t.zdroj, '') not in ('banka_api', 'csv_banka') and not app.smi_rucne_uhradit(p_tenant) then
    raise exception 'Platbu zapsanou ručně (ne z výpisu banky) spáruje s fakturou jen ten, kdo spravuje přijaté faktury za celou firmu — je to jako ruční úhrada.'
      using errcode = 'insufficient_privilege';
  end if;

  if v_t.storno_of is not null
     or exists (select 1 from public.transakce s where s.storno_of = p_transakce) then
    raise exception 'Stornovanou platbu (ani samotné storno) s fakturou spárovat nejde.' using errcode = 'check_violation';
  end if;

  select f.castka_haleru, f.mena, f.stav, f.archivovano, f.duplicita into v_f
    from public.faktury f
   where f.id = p_faktura and f.tenant_id = p_tenant
     for no key update;

  if not found then
    raise exception 'Faktura nepatří této firmě.' using errcode = 'check_violation';
  end if;

  if v_f.archivovano or v_f.duplicita or v_f.stav is null
     or v_f.stav not in ('Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno') then
    raise exception 'Spárovat jde jen fakturu schválenou k úhradě (Ke kontrole úhrady, Neuhrazeno, Částečně uhrazeno) — ne neschválenou, odmítnutou, duplicitní, upomínku ani archivovanou (stav: %).', v_f.stav
      using errcode = 'check_violation';
  end if;
  if coalesce(v_f.castka_haleru, 0) = 0 then
    raise exception 'Faktura nemá přečtenou částku — spárovat ji zatím nejde.' using errcode = 'check_violation';
  end if;

  -- Přijatá faktura se platí ODCHOZÍ platbou; příchozí peníze patří Jiným
  -- platbám — kromě vratky k dobropisu (záporná částka).
  if v_f.castka_haleru > 0 and v_t.smer is distinct from 'vydaj' then
    raise exception 'S přijatou fakturou jde spárovat jen odchozí platbu (výdaj).' using errcode = 'check_violation';
  end if;
  if v_f.castka_haleru < 0 and v_t.smer is distinct from 'prijem' then
    raise exception 'Dobropis jde spárovat jen s příchozí platbou (vratkou od dodavatele).' using errcode = 'check_violation';
  end if;

  if app.mena_nebo_czk(v_t.mena) <> app.mena_nebo_czk(v_f.mena) then
    raise exception 'Platba je v jiné měně než faktura (% / %) — zapište ji jako ruční úhradu v měně faktury.',
      app.mena_nebo_czk(v_t.mena), app.mena_nebo_czk(v_f.mena)
      using errcode = 'check_violation';
  end if;

  select coalesce(sum(p.castka_haleru), 0) into v_soucet_transakce
    from public.platby_faktury p
   where p.transakce_id = p_transakce and p.stav = 'potvrzeno';

  -- Z jedné platby nejde rozdělit víc, než kolik nese (přeplatek FAKTURY
  -- dovolený — s varováním a v auditu).
  if v_soucet_transakce + p_castka_haleru > v_t.castka_haleru then
    raise exception 'Alokace přesahuje částku platby (% + % > %).',
      v_soucet_transakce, p_castka_haleru, v_t.castka_haleru using errcode = 'check_violation';
  end if;

  v_castka := abs(v_f.castka_haleru);
  v_novy_soucet := app.uhrazeno_faktury(p_tenant, p_faktura) + p_castka_haleru;

  -- Otevřený návrh téže dvojice se potvrdí (žádný druhý řádek).
  v_cesta := current_setting('foodtab.faktury_cesta', true);
  v_nic := set_config('foodtab.faktury_cesta', 'nova', true);
  update public.platby_faktury
     set stav = 'potvrzeno', castka_haleru = p_castka_haleru, jistota = coalesce(p_jistota, jistota),
         potvrzeno_kdy = now(), zpusob = 'rucne',
         potvrdil = (select pr.user_id from public.profiles pr where pr.user_id = (select auth.uid()))
   where tenant_id = p_tenant and transakce_id = p_transakce and faktura = p_faktura and stav = 'navrzeno'
  returning id into v_navrh;
  if v_navrh is null then
    insert into public.platby_faktury
      (tenant_id, transakce_id, faktura, castka_haleru, jistota, stav, potvrzeno_kdy, potvrdil, zpusob)
    values
      (p_tenant, p_transakce, p_faktura, p_castka_haleru, p_jistota, 'potvrzeno', now(),
       (select pr.user_id from public.profiles pr where pr.user_id = (select auth.uid())), 'rucne');
  end if;
  v_nic := set_config('foodtab.faktury_cesta', coalesce(v_cesta, ''), true);

  v_stav := app.prepocitat_stav_faktury(p_tenant, p_faktura);

  perform app.audit(p_tenant, 'finance.platba_alokovana', 'platby_faktury', p_faktura::text, v_t.branch_id,
                    null, jsonb_build_object(
                      'transakce_id', p_transakce, 'castka_haleru', p_castka_haleru,
                      'z_navrhu', v_navrh is not null,
                      'preplatek', v_novy_soucet > v_castka,
                      'prebytek_haleru', greatest(0, v_novy_soucet - v_castka),
                      'stav_faktury', v_stav));

  return query select
    v_novy_soucet,
    v_novy_soucet >= v_castka,
    greatest(0, v_novy_soucet - v_castka)::bigint,
    v_stav;
end $$;

create or replace function app.zrusit_parovani_faktury(p_tenant uuid, p_alokace uuid, p_duvod text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_branch   uuid;
  v_parovani text;
  v_castka   bigint;
  v_mena     text;
begin
  -- Zamknout řádek párování: dvojí kliknutí počká a uvidí, že už je zrušené.
  -- KROK 4: částka CELÉ platby (ne alokace) — stejně jako při párování.
  select u.branch_id, p.stav, abs(t.castka_haleru)::bigint, t.mena into v_branch, v_parovani, v_castka, v_mena
    from public.platby_faktury p
    join public.transakce t on t.id = p.transakce_id
    join public.platebni_ucty u on u.id = t.ucet_id
   where p.id = p_alokace and p.tenant_id = p_tenant
     for update of p;

  if not found then
    raise exception 'Párování nepatří této firmě.' using errcode = 'check_violation';
  end if;

  -- KROK 4: rušit smí ten, kdo by to párování směl potvrdit (částka,
  -- měna, pobočka účtu) — ROZHODNOUT (otázka 163): nejopatrnější varianta.
  if not app.smi_potvrdit_parovani(p_tenant, v_branch, v_castka, app.mena_nebo_czk(v_mena)) then
    raise exception 'Rušit párování s fakturami smí ten, kdo má právo „Zadávat faktury a náklady" k účtu, právo „Vidět přijaté faktury" za celou firmu a právo „Schvalovat nákupy a platby" na tuto částku a pobočku účtu.'
      using errcode = 'insufficient_privilege';
  end if;
  if app.faktury_stav_prevodu(p_tenant) is distinct from 'dokonceno' then
    raise exception 'Faktury pro tuto firmu nejsou otevřené.' using errcode = 'insufficient_privilege';
  end if;
  if v_parovani is distinct from 'potvrzeno' then
    raise exception 'Párování už není potvrzené (stav: %) — není co rušit.', v_parovani
      using errcode = 'check_violation';
  end if;

  return app.zrusit_parovani_interne(p_tenant, p_alokace, 'finance.platba_zrusena', p_duvod, v_branch);
end $$;

create or replace function app.potvrdit_navrh_parovani(p_tenant uuid, p_navrh uuid)
returns table (alokovano_celkem_haleru bigint, plne_uhrazeno boolean, prebytek_haleru bigint, stav_faktury text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_p      record;
  v_branch uuid;
  v_mena   text;
  v_platba bigint;
begin
  select p.transakce_id, p.faktura, p.castka_haleru, p.jistota, p.duvod, p.stav into v_p
    from public.platby_faktury p
   where p.id = p_navrh and p.tenant_id = p_tenant;
  if not found then
    raise exception 'Návrh nepatří této firmě.' using errcode = 'check_violation';
  end if;
  select u.branch_id, t.mena, abs(t.castka_haleru)::bigint into v_branch, v_mena, v_platba
    from public.transakce t join public.platebni_ucty u on u.id = t.ucet_id
   where t.id = v_p.transakce_id;
  -- KROK 4: částka CELÉ platby (ne návrhu) A MĚNA platby, pobočka účtu
  -- (app.smi_schvalit) — stejně jako při ručním párování.
  if not app.smi_potvrdit_parovani(p_tenant, v_branch, v_platba, app.mena_nebo_czk(v_mena)) then
    raise exception 'Nemáte oprávnění potvrzovat párování plateb s fakturami — chybí právo „Schvalovat nákupy a platby" na tuto částku a pobočku účtu.' using errcode = 'insufficient_privilege';
  end if;
  if v_p.stav is distinct from 'navrzeno' then
    raise exception 'Návrh už není otevřený (stav: %).', v_p.stav using errcode = 'check_violation';
  end if;
  if v_p.duvod = 'jina_mena' then
    raise exception 'Platba je v jiné měně než faktura — potvrďte ji jako ruční úhradu v měně faktury.' using errcode = 'check_violation';
  end if;
  if v_p.faktura is null then
    raise exception 'Návrh nemá fakturu.' using errcode = 'check_violation';
  end if;
  -- Faktura se mezitím mohla zčásti zaplatit: návrh nesmí nést víc, než zbývá.
  if v_p.castka_haleru > (select abs(f.castka_haleru) from public.faktury f where f.id = v_p.faktura)
                         - app.uhrazeno_faktury(p_tenant, v_p.faktura) then
    raise exception 'Faktura je mezitím zčásti zaplacená a návrh je vyšší, než zbývá — spárujte ji ručně.' using errcode = 'check_violation';
  end if;

  return query select * from app.sparovat_platbu_s_fakturou(p_tenant, v_p.transakce_id, v_p.faktura, v_p.castka_haleru, v_p.jistota);
end $$;

create or replace function app.odmitnout_navrh_parovani(p_tenant uuid, p_navrh uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_p      record;
  v_branch uuid;
  v_mena   text;
  v_platba bigint;
  v_cesta  text;
  v_nic    text;
begin
  select p.transakce_id, p.faktura, p.stav, p.duvod, p.castka_haleru into v_p
    from public.platby_faktury p
   where p.id = p_navrh and p.tenant_id = p_tenant
     for update;
  if not found then
    raise exception 'Návrh nepatří této firmě.' using errcode = 'check_violation';
  end if;
  select u.branch_id, t.mena, abs(t.castka_haleru)::bigint into v_branch, v_mena, v_platba
    from public.transakce t join public.platebni_ucty u on u.id = t.ucet_id
   where t.id = v_p.transakce_id;
  -- KROK 4: odmítnout smí ten, kdo by návrh směl potvrdit (částka celé
  -- platby, měna a pobočka) — jedno místo práva pro obě tlačítka.
  if not app.smi_potvrdit_parovani(p_tenant, v_branch, v_platba, app.mena_nebo_czk(v_mena)) then
    raise exception 'Nemáte oprávnění odmítat návrhy párování.' using errcode = 'insufficient_privilege';
  end if;
  if v_p.stav is distinct from 'navrzeno' then
    raise exception 'Návrh už není otevřený (stav: %).', v_p.stav using errcode = 'check_violation';
  end if;

  v_cesta := current_setting('foodtab.faktury_cesta', true);
  v_nic := set_config('foodtab.faktury_cesta', 'nova', true);
  update public.platby_faktury set stav = 'zamitnuto' where id = p_navrh;
  v_nic := set_config('foodtab.faktury_cesta', coalesce(v_cesta, ''), true);

  perform app.audit(p_tenant, 'finance.navrh_parovani_odmitnut', 'platby_faktury', coalesce(v_p.faktura::text, p_navrh::text), v_branch,
                    null, jsonb_build_object('navrh_id', p_navrh, 'transakce_id', v_p.transakce_id, 'duvod', v_p.duvod));
end $$;


-- ---------------------------------------------------------------------
-- 8b. Jistá shoda z dávky výpisu: právo s měnou platby
-- ---------------------------------------------------------------------
-- Přesná kopie z 20261210110000, změněný jen řádek práva u dávky, kterou
-- nahrál člověk: app.smi_potvrdit_parovani dostává i MĚNU platby. Bez ní
-- by byla měna NULL = neznámá a člověk s limitem by z vlastní dávky jistě
-- nespároval nic, ani platbu hluboko pod limitem. Zadání kroku 4: dávce
-- se věří jen tehdy, když pro nahrávajícího app.smi_schvalit platí
-- u KAŽDÉ párované platby (částka, měna, pobočka účtu) — posuzuje se tu
-- po platbách, takže platba nad limit (nebo z účtu pobočky, na kterou
-- nesmí, nebo z firemního účtu bez pobočky u omezení na pobočky) jistě
-- nespáruje a zůstane pro návrh. Platba bez měny jistá není nikdy
-- (níž, „mena_prazdna"). ROZHODNOUT (otázka 164): po platbách, ne „celá
-- dávka, nebo nic" — přísnější varianta by nahrávajícímu s limitem
-- nespárovala jistě nic, jakmile by ve výpisu byla jediná větší platba.

create or replace function app.posoudit_jistou_shodu(p_tenant uuid, p_transakce uuid, p_faktura uuid, p_davka uuid default null)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_t      record;
  v_f      record;
  v_vs     text;
  v_iban   text;
  v_datum  date;
begin
  select t.id, t.castka_haleru, t.smer, t.mena, t.vs, t.protiucet, t.zdroj, t.storno_of, t.import_davka_id,
         t.datum, u.branch_id
    into v_t
    from public.transakce t
    join public.platebni_ucty u on u.id = t.ucet_id
   where t.id = p_transakce and t.tenant_id = p_tenant;
  if not found then
    return 'platba';
  end if;
  if v_t.smer <> 'vydaj' then
    return 'smer';
  end if;
  if v_t.storno_of is not null or exists (select 1 from public.transakce s where s.storno_of = v_t.id) then
    return 'storno';
  end if;

  -- Zdroj: z banky, řádek výpisu potvrzený bankou (= platba z banky,
  -- věří se mu stejně jako banka_api i v úloze bez přihlášeného — zadání
  -- kroku 2 po kroku 1), nebo dávka, kterou právě nahrál člověk s právem
  -- potvrzovat párování. NEpotvrzený výpis úloha (bez přihlášeného) nikdy.
  -- Dávce člověka se věří tak, jak chce zadání (bod 1) — ROZHODNOUT
  -- (otázka 148): výpis si může vymyslet i ten, kdo jen páruje.
  if v_t.zdroj = 'banka_api' then
    null;
  elsif v_t.zdroj = 'csv_banka'
        and exists (select 1 from public.transakce_potvrzeni_banky b
                     where b.transakce_id = v_t.id and b.tenant_id = p_tenant) then
    null;
  elsif v_t.zdroj = 'csv_banka' and p_davka is not null and v_t.import_davka_id = p_davka
        and (select auth.uid()) is not null
        and exists (select 1 from public.import_davky d
                     where d.id = p_davka and d.tenant_id = p_tenant and d.nahral = (select auth.uid()))
        -- KROK 4: právo schvalovat na ČÁSTKU A MĚNU téhle platby a pobočku
        -- jejího účtu (app.smi_schvalit) — s limitem jen platby v limitu.
        and app.smi_potvrdit_parovani(p_tenant, v_t.branch_id, v_t.castka_haleru, app.mena_nebo_czk(v_t.mena)) then
    null;
  else
    return 'zdroj';
  end if;

  select f.castka_haleru, f.mena, f.stav, f.archivovano, f.duplicita, f.variabilni_symbol, f.ucet_dodavatele,
         f.datum_vystaveni, f.duzp
    into v_f
    from public.faktury f
   where f.id = p_faktura and f.tenant_id = p_tenant;
  if not found then
    return 'faktura';
  end if;
  if v_f.archivovano or v_f.duplicita or v_f.stav is null or v_f.stav not in ('Ke kontrole úhrady', 'Neuhrazeno') then
    return 'stav';
  end if;
  if coalesce(v_f.castka_haleru, 0) <= 0 then
    return 'castka';
  end if;

  -- Měna: obě vyplněné a stejné. Prázdná nikdy jistě (otázka 111).
  if btrim(coalesce(v_t.mena, '')) = '' or btrim(coalesce(v_f.mena, '')) = '' then
    return 'mena_prazdna';
  end if;
  if upper(btrim(v_t.mena)) <> upper(btrim(v_f.mena)) then
    return 'mena';
  end if;
  if v_t.castka_haleru <> v_f.castka_haleru then
    return 'castka';
  end if;

  v_vs := app.normalizovat_vs(v_t.vs);
  if v_vs is null or v_vs is distinct from app.normalizovat_vs(v_f.variabilni_symbol) then
    return 'vs';
  end if;

  v_iban := app.normalizovat_ucet(v_t.protiucet);
  if v_iban is null or v_iban is distinct from app.normalizovat_ucet(v_f.ucet_dodavatele) then
    return 'ucet';
  end if;

  -- Okno jako automatika v TS: nejvýš 30 dní před a 90 dní po faktuře.
  v_datum := coalesce(v_f.datum_vystaveni, v_f.duzp);
  if v_datum is null or v_t.datum < v_datum - 30 or v_t.datum > v_datum + 90 then
    return 'okno';
  end if;

  if exists (select 1 from public.platby_faktury p
              where p.stav = 'potvrzeno' and (p.transakce_id = p_transakce or p.faktura = p_faktura))
     or exists (select 1 from public.faktury_rucni_uhrady r
                 where r.zruseno_kdy is null and (r.faktura = p_faktura or r.transakce_id = p_transakce)) then
    return 'sparovano';
  end if;
  if exists (select 1 from public.platby_faktury p
              where p.transakce_id = p_transakce and p.faktura = p_faktura and p.stav = 'zamitnuto') then
    return 'zamitnuto';
  end if;
  if exists (select 1 from public.jine_platby z where z.uhrada_transakce_id = p_transakce) then
    return 'jine_platby';
  end if;

  -- Soupeři i mezi vyřízenými: jiná faktura firmy (jakýkoli stav, archiv,
  -- duplicita) se stejným VS a stejnou částkou, nebo s nepřečtenou.
  if exists (select 1 from public.faktury g
              where g.tenant_id = p_tenant and g.id <> p_faktura
                and app.normalizovat_vs(g.variabilni_symbol) = v_vs
                and (abs(coalesce(g.castka_haleru, 0)) = v_t.castka_haleru or coalesce(g.castka_haleru, 0) = 0)) then
    return 'souper_faktura';
  end if;
  -- … a jiný výdaj firmy se stejným VS a částkou (i spárovaný).
  if exists (select 1 from public.transakce s
              where s.tenant_id = p_tenant and s.id <> p_transakce and s.smer = 'vydaj'
                and s.castka_haleru = v_t.castka_haleru
                and app.normalizovat_vs(s.vs) = v_vs
                and s.storno_of is null
                and not exists (select 1 from public.transakce x where x.storno_of = s.id)) then
    return 'souper_platba';
  end if;
  -- Vrácená platba: příjem se stejným VS do 30 dní, částka nejvýš o 3 % menší.
  if exists (select 1 from public.transakce s
              where s.tenant_id = p_tenant and s.smer = 'prijem'
                and s.datum between v_t.datum and v_t.datum + 30
                and s.castka_haleru between floor(v_t.castka_haleru * 0.97) and v_t.castka_haleru
                and app.normalizovat_vs(s.vs) = v_vs) then
    return 'vracena';
  end if;

  return null;
end $$;

-- ---------------------------------------------------------------------
-- 9. Spoušť: do schváleného stavu jen schválením
-- ---------------------------------------------------------------------
-- Tělo z 20261210110000 + schválené stavy. Přihlášený (přímý zápis přes
-- REST) nesmí: založit fakturu ve schváleném stavu, přesunout ji do
-- schváleného stavu odjinud, ani ji přesunout mezi dvěma schválenými
-- (Ke kontrole úhrady ↔ Neuhrazeno). Ven ze schváleného stavu (Odmítnuto,
-- Upomínka, Ke schválení) smí dál — ne u faktury s platbou. Funkce
-- (definer, schvalit_fakturu, zalozit_fakturu, párování) a služba sem
-- nespadají: rozhoduje current_user.
--
-- Po sloučení s kroky 5–8 (kontrola sloučení, 13. 12.): přihlášený navíc
-- zapíše (INSERT i změna stavu) JEN stav ze seznamu v_rucni — „Ke
-- schválení", „Odmítnuto" a „Upomínka…". Přehledy (app.naklady_oddil,
-- STAVY_MIMO_OTEVRENE v lib/faktury-types.ts) vyřazují jen vyjmenované
-- neschválené stavy; cokoli jiného — „Neuhrazeno " s mezerou,
-- „Schváleno", „Nutná ruční kontrola (…)" — by počítaly jako schválený
-- náklad nebo jako otevřené k úhradě, aniž to kdo schválil. „Nutnou ruční
-- kontrolu" zapisuje příjem dokladů (služba); přihlášený ji jen přepíše
-- na jinou „Nutnou ruční kontrolu (…)" (zůstává ve frontě kontroly,
-- krok118), odjinud do ní ne. Stav, který se nemění (staré řádky
-- z převodu), spoušť nehlídá. ROZHODNOUT: otázka 283.
create or replace function app.faktury_hlida_uhradu()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_placene    constant text[] := array['Uhrazeno', 'Částečně uhrazeno'];
  v_schvalene  constant text[] := array['Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno', 'Uhrazeno'];
  v_rucni      constant text[] := array['Ke schválení', 'Odmítnuto'];
  v_prihlaseny constant boolean := current_user in ('authenticated', 'anon');
  v_byla       boolean;
  v_bude       boolean;
begin
  if tg_op = 'INSERT' then
    new.stav_pred_uhradou := null;
    if v_prihlaseny and coalesce(new.stav, '') = any (v_placene) then
      raise exception 'Fakturu nejde založit jako „%". Zaplacenou ji udělá spárování s platbou nebo ruční úhrada s důvodem.', new.stav
        using errcode = 'insufficient_privilege';
    end if;
    if v_prihlaseny and coalesce(new.stav, '') = any (v_schvalene) then
      raise exception 'Fakturu nejde založit rovnou jako „%". Schválenou ji založí jen ruční zadání v appce tomu, kdo má právo „Schvalovat nákupy a platby" — jinak se uloží jako „Ke schválení".', new.stav
        using errcode = 'insufficient_privilege';
    end if;
    if v_prihlaseny and not (coalesce(new.stav, '') = any (v_rucni) or coalesce(new.stav, '') like 'Upomínka%') then
      raise exception 'Stav „%" přihlášený nezapíše — ručně jde faktura jen do „Ke schválení", „Odmítnuto" nebo „Upomínka…". Schválenou ji udělá schválení, zaplacenou párování nebo ruční úhrada.', new.stav
        using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;

  if new.stav is not distinct from old.stav then
    return new;
  end if;

  v_byla := coalesce(old.stav, '') = any (v_placene);
  v_bude := coalesce(new.stav, '') = any (v_placene);

  if v_prihlaseny then
    if v_byla or v_bude then
      raise exception 'Stav „%" mění jen párování s platbou, ruční úhrada s důvodem nebo „Vrátit mezi neuhrazené".',
        case when v_bude then new.stav else old.stav end
        using errcode = 'insufficient_privilege';
    end if;
    if coalesce(new.stav, '') = any (v_schvalene) then
      raise exception 'Do stavu „%" fakturu posune jen schválení (tlačítko v appce, právo „Schvalovat nákupy a platby").', new.stav
        using errcode = 'insufficient_privilege';
    end if;
    if not (coalesce(new.stav, '') = any (v_rucni) or coalesce(new.stav, '') like 'Upomínka%'
            or (coalesce(new.stav, '') like 'Nutná ruční kontrola%' and coalesce(old.stav, '') like 'Nutná ruční kontrola%')) then
      raise exception 'Stav „%" přihlášený nezapíše — ručně jde faktura jen do „Ke schválení", „Odmítnuto" nebo „Upomínka…". Schválenou ji udělá schválení, zaplacenou párování nebo ruční úhrada.', new.stav
        using errcode = 'insufficient_privilege';
    end if;
    if app.faktura_ma_platby(old.tenant_id, old.id) then
      raise exception 'Faktura má spárovanou platbu nebo ruční úhradu — stav jde změnit až po jejich zrušení.'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  if v_bude and not v_byla then
    new.stav_pred_uhradou := old.stav;
  elsif v_byla and not v_bude then
    new.stav_pred_uhradou := null;
  end if;
  return new;
end $$;


-- ---------------------------------------------------------------------
-- 10. Schválení a ruční založení faktury
-- ---------------------------------------------------------------------
-- Cílový stav volající neurčuje: schválení je vždy „Ke kontrole úhrady".

create function app.schvalit_fakturu(p_tenant uuid, p_faktura uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_schvalene constant text[] := array['Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno', 'Uhrazeno'];
  v_f         record;
begin
  if not coalesce(app.has_access(p_tenant, 'faktury.manage', null), false) then
    raise exception 'Faktury schvaluje ten, kdo má právo „Zadávat, schvalovat a mazat faktury" za celou firmu a právo „Schvalovat nákupy a platby".'
      using errcode = 'insufficient_privilege';
  end if;
  if app.faktury_stav_prevodu(p_tenant) is distinct from 'dokonceno' then
    raise exception 'Faktury pro tuto firmu nejsou otevřené.' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_faktura::text, 0));

  select f.stav, f.castka_haleru, f.mena, f.archivovano, f.duplicita into v_f
    from public.faktury f
   where f.id = p_faktura and f.tenant_id = p_tenant
     for no key update;
  if not found then
    raise exception 'Faktura nepatří této firmě.' using errcode = 'check_violation';
  end if;

  -- Faktura nemá pobočku; částka 0 = nepřečtená (neznámá).
  if not app.smi_schvalit(p_tenant, nullif(v_f.castka_haleru, 0), app.mena_nebo_czk(v_f.mena), null) then
    raise exception 'Nemáte oprávnění schválit tuto fakturu — chybí právo „Schvalovat nákupy a platby" za celou firmu, nebo je nad váš limit (limit platí jen pro faktury v Kč s přečtenou částkou).'
      using errcode = 'insufficient_privilege';
  end if;
  if coalesce(v_f.stav, '') = any (v_schvalene) then
    raise exception 'Faktura už je schválená (stav: %).', v_f.stav using errcode = 'check_violation';
  end if;
  -- Po sloučení s krokem 7 (kontrola sloučení, 13. 12.): (možná) duplicita
  -- — příznak duplicita (u „mozna" i „je" ho drží CHECK kroku 7), nebo
  -- stará předpona stavu — se neschvaluje. Předponu smí odstranit jen
  -- rozhodnutí „Není duplicita" s důvodem (rozhodnout_duplicitu_faktury),
  -- které stav po rozhodnutí samo měří právem schvalovat. Uvnitř téhle
  -- definer funkce by spoušť faktury_duplicita_hlida (security invoker)
  -- odstranění předpony nezastavila. Archivovaná faktura se taky
  -- neschvaluje: nejdřív Obnovit.
  if coalesce(v_f.duplicita, false) or coalesce(v_f.stav, '') ilike 'Duplicitní%' or coalesce(v_f.stav, '') ilike 'Duplicitni%' then
    raise exception 'Faktura je možná duplicita — schválit ji nejde. Rozhodněte o ní v Možných duplicitách (a když duplicita není, zvolte „Není duplicita").'
      using errcode = 'check_violation';
  end if;
  if coalesce(v_f.archivovano, false) then
    raise exception 'Faktura je v archivu — schválit jde až po obnovení.' using errcode = 'check_violation';
  end if;
  -- ROZHODNOUT (otázka 284): „Upomínka…" se schválit dá (appka ji ve frontě
  -- nemá; zákaz jen tady by obešel přechod Upomínka → Ke schválení).
  if app.faktura_ma_platby(p_tenant, p_faktura) then
    raise exception 'Faktura má spárovanou platbu nebo ruční úhradu — nejdřív je zrušte.' using errcode = 'check_violation';
  end if;

  update public.faktury
     set stav = 'Ke kontrole úhrady',
         poznamka_kontroly = case when stav = 'Ke schválení' then null else poznamka_kontroly end
   where id = p_faktura and tenant_id = p_tenant;

  return 'Ke kontrole úhrady';
end $$;

create function public.schvalit_fakturu(p_tenant uuid, p_faktura uuid)
returns text
language sql security invoker set search_path = ''
as $$
  select app.schvalit_fakturu(p_tenant, p_faktura)
$$;

-- Ruční zadání (papírový doklad). S právem a v limitu → „Ke kontrole
-- úhrady" (zapíše se schválení), jinak „Ke schválení". IČO, VS i číslo
-- faktury jsou nepovinné — doklad bez IČO je běžný (paragon, zahraniční
-- dodavatel) a nic neblokuje.
create function app.zalozit_fakturu(
  p_tenant            uuid,
  p_dodavatel         text,
  p_dodavatel_ico     text,
  p_cislo_faktury     text,
  p_variabilni_symbol text,
  p_castka_haleru     integer,
  p_mena              text,
  p_datum_vystaveni   date,
  p_duzp              date,
  p_splatnost         date,
  p_ucet_dodavatele   text,
  p_odkaz_onedrive    text,
  p_priloha_cesta     text
)
returns table (faktura_id uuid, stav_faktury text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_mena  text := upper(btrim(coalesce(p_mena, '')));
  v_id    uuid;
  v_stav  text;
  v_cesta text := nullif(btrim(coalesce(p_priloha_cesta, '')), '');
begin
  if not coalesce(app.has_access(p_tenant, 'faktury.manage', null), false) then
    raise exception 'Fakturu ručně zadá ten, kdo má právo „Zadávat, schvalovat a mazat faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  if app.faktury_stav_prevodu(p_tenant) is distinct from 'dokonceno' then
    raise exception 'Faktury pro tuto firmu nejsou otevřené.' using errcode = 'insufficient_privilege';
  end if;
  if btrim(coalesce(p_dodavatel, '')) = '' or p_castka_haleru is null then
    raise exception 'Vyplňte dodavatele a částku.' using errcode = 'check_violation';
  end if;
  if v_mena = '' then
    v_mena := 'CZK';
  end if;
  if v_mena not in ('CZK', 'EUR', 'USD') then
    raise exception 'Neplatná měna faktury (%).', v_mena using errcode = 'check_violation';
  end if;
  -- Příloha jen z vlastní složky ručního nahrání téže firmy (jméno = uuid).
  if v_cesta is not null
     and v_cesta !~ ('^' || p_tenant::text || '/rucne/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|webp)$') then
    raise exception 'Příloha musí být soubor nahraný k ruční faktuře této firmy.' using errcode = 'check_violation';
  end if;

  insert into public.faktury
    (tenant_id, prijato_kdy, email_odesilatel, email_predmet, dodavatel, dodavatel_ico, cislo_faktury,
     variabilni_symbol, castka_haleru, mena, datum_vystaveni, duzp, splatnost, ucet_dodavatele,
     stav, ke_kontrole, odkaz_onedrive, priloha_cesta, archivovano)
  values
    (p_tenant, now(), null, 'Ručně zadáno v appce', btrim(p_dodavatel),
     nullif(btrim(coalesce(p_dodavatel_ico, '')), ''),
     nullif(btrim(coalesce(p_cislo_faktury, '')), ''),
     nullif(btrim(coalesce(p_variabilni_symbol, '')), ''),
     p_castka_haleru, v_mena, p_datum_vystaveni, p_duzp, p_splatnost,
     nullif(btrim(coalesce(p_ucet_dodavatele, '')), ''),
     case when app.smi_schvalit(p_tenant, nullif(p_castka_haleru, 0), v_mena, null)
          then 'Ke kontrole úhrady' else 'Ke schválení' end,
     false,
     nullif(btrim(coalesce(p_odkaz_onedrive, '')), ''),
     v_cesta, false)
  returning id, stav into v_id, v_stav;

  return query select v_id, v_stav;
end $$;

create function public.zalozit_fakturu(
  p_tenant            uuid,
  p_dodavatel         text,
  p_dodavatel_ico     text,
  p_cislo_faktury     text,
  p_variabilni_symbol text,
  p_castka_haleru     integer,
  p_mena              text,
  p_datum_vystaveni   date,
  p_duzp              date,
  p_splatnost         date,
  p_ucet_dodavatele   text,
  p_odkaz_onedrive    text,
  p_priloha_cesta     text
)
returns table (faktura_id uuid, stav_faktury text)
language sql security invoker set search_path = ''
as $$
  select * from app.zalozit_fakturu(p_tenant, p_dodavatel, p_dodavatel_ico, p_cislo_faktury, p_variabilni_symbol,
                                    p_castka_haleru, p_mena, p_datum_vystaveni, p_duzp, p_splatnost,
                                    p_ucet_dodavatele, p_odkaz_onedrive, p_priloha_cesta)
$$;

revoke all on function app.schvalit_fakturu(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.schvalit_fakturu(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.zalozit_fakturu(uuid, text, text, text, text, integer, text, date, date, date, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.zalozit_fakturu(uuid, text, text, text, text, integer, text, date, date, date, text, text, text) from public, anon, authenticated, service_role;
grant execute on function app.schvalit_fakturu(uuid, uuid) to authenticated;
grant execute on function public.schvalit_fakturu(uuid, uuid) to authenticated;
grant execute on function app.zalozit_fakturu(uuid, text, text, text, text, integer, text, date, date, date, text, text, text) to authenticated;
grant execute on function public.zalozit_fakturu(uuid, text, text, text, text, integer, text, date, date, date, text, text, text) to authenticated;


-- ---------------------------------------------------------------------
-- 11. Záznam schválení — spouště na místech, kde schválení vzniká
-- ---------------------------------------------------------------------
-- Zapisuje se jen za PŘIHLÁŠENÉHO (auth.uid()): přímý zápis do
-- schváleného stavu přihlášený nemá (spoušť výš), takže každý takový
-- zápis přišel z funkce, která právo ověřila. Služba (příjem faktur,
-- převod, automatika) se nezapisuje — to není schválení člověkem.

create function app.zapsat_schvaleni(
  p_tenant      uuid,
  p_akce        text,
  p_faktura     uuid,
  p_predmet     uuid,
  p_castka      bigint,
  p_mena        text,
  p_branch      uuid,
  p_vypis_banky boolean default false
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_kdo   uuid := (select auth.uid());
  v_r     record;
  v_podle text;
begin
  if v_kdo is null then
    return;
  end if;
  select r.limit_haleru, r.jen_pobocky into v_r from app.schvalovaci_pravidlo(p_tenant) r;
  v_podle := case
    -- Jistá shoda pohybu z banky: právo se na ni neptá (krok 2), záznam
    -- to musí říct, ne „bez práva" ani limit toho, kdo ji spustil.
    when p_vypis_banky then 'vypis_banky'
    when app.is_owner(p_tenant) then 'majitel'
    when not app.ma_pravo_schvalovat(p_tenant, p_branch) then 'bez_prava'
    when v_r.limit_haleru is not null then 'limit'
    else 'bez_limitu'
  end;
  insert into public.schvalovaci_zaznamy
    (tenant_id, kdo, akce, faktura_id, predmet_id, castka_haleru, mena, branch_id, podle, limit_haleru, jen_pobocky)
  values
    (p_tenant, v_kdo, p_akce, p_faktura, p_predmet, p_castka, p_mena, p_branch, v_podle,
     case when v_podle = 'limit' then v_r.limit_haleru end,
     v_podle in ('limit', 'bez_limitu') and coalesce(v_r.jen_pobocky, false));
end $$;

revoke all on function app.zapsat_schvaleni(uuid, text, uuid, uuid, bigint, text, uuid, boolean) from public, anon, authenticated, service_role;

create function app.schvaleni_z_faktury()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_schvalene constant text[] := array['Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno', 'Uhrazeno'];
begin
  if coalesce(new.stav, '') = any (v_schvalene)
     and (tg_op = 'INSERT' or not (coalesce(old.stav, '') = any (v_schvalene))) then
    perform app.zapsat_schvaleni(new.tenant_id,
      case when tg_op = 'INSERT' then 'faktura_zalozena' else 'faktura_schvalena' end,
      new.id, new.id, nullif(new.castka_haleru, 0)::bigint, app.mena_nebo_czk(new.mena), null);
  end if;
  return null;
end $$;

create function app.schvaleni_z_parovani()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_akce   text;
  v_mena   text;
  v_branch uuid;
  v_banka  boolean;
begin
  if (select auth.uid()) is null then
    return null;
  end if;
  if new.stav = 'potvrzeno' and (tg_op = 'INSERT' or old.stav is distinct from 'potvrzeno') then
    v_akce := 'parovani_potvrzeno';
  elsif tg_op = 'UPDATE' and old.stav = 'potvrzeno' and new.stav is distinct from 'potvrzeno' then
    v_akce := 'parovani_zruseno';
  else
    return null;
  end if;
  -- Automatická jistá shoda pohybu z banky (synchronizace nebo řádek
  -- výpisu potvrzený bankou) právo schvalovat nechce (krok 2) — záznam
  -- to řekne (`vypis_banky`), ne „bez práva".
  select app.mena_nebo_czk(t.mena), u.branch_id,
         v_akce = 'parovani_potvrzeno' and new.zpusob = 'automaticky'
         and (t.zdroj = 'banka_api'
              or exists (select 1 from public.transakce_potvrzeni_banky b
                          where b.transakce_id = t.id and b.tenant_id = t.tenant_id))
    into v_mena, v_branch, v_banka
    from public.transakce t
    join public.platebni_ucty u on u.id = t.ucet_id
   where t.id = new.transakce_id and t.tenant_id = new.tenant_id;
  perform app.zapsat_schvaleni(new.tenant_id, v_akce, new.faktura, new.id, new.castka_haleru, v_mena, v_branch,
                               coalesce(v_banka, false));
  return null;
end $$;

create function app.schvaleni_z_rucni_uhrady()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_akce   text;
  v_mena   text;
  v_branch uuid;
begin
  if (select auth.uid()) is null then
    return null;
  end if;
  if tg_op = 'INSERT' then
    v_akce := 'rucni_uhrada';
  elsif old.zruseno_kdy is null and new.zruseno_kdy is not null then
    v_akce := 'rucni_uhrada_zrusena';
  else
    return null;
  end if;
  select app.mena_nebo_czk(f.mena) into v_mena
    from public.faktury f where f.id = new.faktura and f.tenant_id = new.tenant_id;
  select u.branch_id into v_branch
    from public.platebni_ucty u where u.id = new.ucet_id and u.tenant_id = new.tenant_id;
  perform app.zapsat_schvaleni(new.tenant_id, v_akce, new.faktura, new.id, new.castka_haleru, v_mena, v_branch);
  return null;
end $$;

revoke all on function app.schvaleni_z_faktury() from public, anon, authenticated, service_role;
revoke all on function app.schvaleni_z_parovani() from public, anon, authenticated, service_role;
revoke all on function app.schvaleni_z_rucni_uhrady() from public, anon, authenticated, service_role;

create trigger trg_faktury_schvaleni_zaznam
  after insert or update of stav on public.faktury
  for each row execute function app.schvaleni_z_faktury();

create trigger trg_platby_faktury_schvaleni_zaznam
  after insert or update of stav on public.platby_faktury
  for each row execute function app.schvaleni_z_parovani();

create trigger trg_faktury_rucni_uhrady_schvaleni_zaznam
  after insert or update of zruseno_kdy on public.faktury_rucni_uhrady
  for each row execute function app.schvaleni_z_rucni_uhrady();


-- ---------------------------------------------------------------------
-- 12. Limity — jen funkcemi
-- ---------------------------------------------------------------------
-- Nastavit limit (a pobočky) zařazení nebo člověku smí správce nastavení
-- za celou firmu, který sám schvalování smí udělit. Vlastní limit nikdo
-- (ani přes své zařazení — majitel limit nemá, jeho zařazení mu ho
-- nedá, proto u něj zařazení nevadí).

create function app.hlidat_schvalovaci_limit(p_tenant uuid, p_zamestnanec uuid, p_zarazeni uuid)
returns void
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ja uuid := app.zamestnanec(p_tenant, (select auth.uid()));
begin
  if not coalesce(app.has_access(p_tenant, 'settings.manage', null), false)
     or not app.smi_udelit_schvalovani(p_tenant) then
    raise exception 'Limity schvalování nastavuje jen majitel nebo ten, kdo sám schvaluje bez limitu a bez omezení poboček (a spravuje nastavení firmy).'
      using errcode = 'insufficient_privilege';
  end if;
  if (p_zamestnanec is null) = (p_zarazeni is null) then
    raise exception 'Limit patří buď zařazení, nebo jednomu člověku.' using errcode = 'check_violation';
  end if;
  if p_zamestnanec is not null and not exists (
       select 1 from public.employees e where e.id = p_zamestnanec and e.tenant_id = p_tenant and e.deleted_at is null) then
    raise exception 'Člověk nepatří této firmě.' using errcode = 'check_violation';
  end if;
  if p_zarazeni is not null and not exists (
       select 1 from public.positions p where p.id = p_zarazeni and p.tenant_id = p_tenant) then
    raise exception 'Zařazení nepatří této firmě.' using errcode = 'check_violation';
  end if;
  if p_zamestnanec is not null and p_zamestnanec = v_ja then
    raise exception 'Vlastní limit schvalování si nikdo nemění — nastaví ho majitel nebo jiný schvalovatel bez limitu.'
      using errcode = 'insufficient_privilege';
  end if;
  if p_zarazeni is not null and not app.is_owner(p_tenant)
     and exists (select 1 from public.employees e where e.id = v_ja and e.position_id = p_zarazeni) then
    raise exception 'Limit vlastního zařazení si nikdo nemění — platí i pro vás. Nastaví ho majitel.'
      using errcode = 'insufficient_privilege';
  end if;
end $$;

create function app.nastavit_schvalovaci_limit(
  p_tenant       uuid,
  p_zamestnanec  uuid,
  p_zarazeni     uuid,
  p_limit_haleru bigint,
  p_jen_pobocky  boolean,
  p_pobocky      uuid[]
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id     uuid;
  v_pred   jsonb;
  v_pobocky uuid[] := coalesce(p_pobocky, '{}');
begin
  perform app.hlidat_schvalovaci_limit(p_tenant, p_zamestnanec, p_zarazeni);
  if p_limit_haleru is not null and p_limit_haleru < 0 then
    raise exception 'Limit nesmí být záporný.' using errcode = 'check_violation';
  end if;
  if coalesce(p_jen_pobocky, false) and coalesce(array_length(v_pobocky, 1), 0) = 0 then
    raise exception 'Vyberte aspoň jednu pobočku, nebo omezení na pobočky vypněte.' using errcode = 'check_violation';
  end if;
  if not coalesce(p_jen_pobocky, false) and coalesce(array_length(v_pobocky, 1), 0) > 0 then
    raise exception 'Pobočky dávají smysl jen s omezením na pobočky.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from unnest(v_pobocky) b(id)
              where not exists (select 1 from public.branches x
                                 where x.id = b.id and x.tenant_id = p_tenant and x.deleted_at is null)) then
    raise exception 'Pobočka nepatří této firmě.' using errcode = 'check_violation';
  end if;

  select o.id, to_jsonb(o) into v_id, v_pred
    from public.schvalovaci_limity o
   where o.tenant_id = p_tenant
     and (o.employee_id = p_zamestnanec or o.position_id = p_zarazeni)
     for update;

  if v_id is null then
    insert into public.schvalovaci_limity (tenant_id, employee_id, position_id, limit_haleru, jen_pobocky, zmenil, zmeneno_kdy)
    values (p_tenant, p_zamestnanec, p_zarazeni, p_limit_haleru, coalesce(p_jen_pobocky, false), (select auth.uid()), now())
    returning id into v_id;
  else
    update public.schvalovaci_limity
       set limit_haleru = p_limit_haleru, jen_pobocky = coalesce(p_jen_pobocky, false),
           zmenil = (select auth.uid()), zmeneno_kdy = now()
     where id = v_id;
  end if;

  delete from public.schvalovaci_limity_pobocky where limit_id = v_id and tenant_id = p_tenant;
  insert into public.schvalovaci_limity_pobocky (tenant_id, limit_id, branch_id)
  select distinct p_tenant, v_id, b.id from unnest(v_pobocky) b(id);

  perform app.audit(p_tenant, 'opravneni.schvalovaci_limit', 'schvalovaci_limity', v_id::text, null, v_pred,
                    jsonb_build_object('employee_id', p_zamestnanec, 'position_id', p_zarazeni,
                                       'limit_haleru', p_limit_haleru, 'jen_pobocky', coalesce(p_jen_pobocky, false),
                                       'pobocky', to_jsonb(v_pobocky)));
  return v_id;
end $$;

-- Zrušit řádek = bez limitu (u člověka: platí zase řádek zařazení).
create function app.zrusit_schvalovaci_limit(p_tenant uuid, p_zamestnanec uuid, p_zarazeni uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_pred jsonb;
  v_id   uuid;
begin
  perform app.hlidat_schvalovaci_limit(p_tenant, p_zamestnanec, p_zarazeni);
  delete from public.schvalovaci_limity o
   where o.tenant_id = p_tenant
     and (o.employee_id = p_zamestnanec or o.position_id = p_zarazeni)
  returning o.id, to_jsonb(o) into v_id, v_pred;
  if v_id is null then
    return false;
  end if;
  perform app.audit(p_tenant, 'opravneni.schvalovaci_limit_zrusen', 'schvalovaci_limity', v_id::text, null, v_pred, null);
  return true;
end $$;

create function public.nastavit_schvalovaci_limit(
  p_tenant       uuid,
  p_zamestnanec  uuid,
  p_zarazeni     uuid,
  p_limit_haleru bigint,
  p_jen_pobocky  boolean,
  p_pobocky      uuid[]
)
returns uuid
language sql security invoker set search_path = ''
as $$
  select app.nastavit_schvalovaci_limit(p_tenant, p_zamestnanec, p_zarazeni, p_limit_haleru, p_jen_pobocky, p_pobocky)
$$;

create function public.zrusit_schvalovaci_limit(p_tenant uuid, p_zamestnanec uuid, p_zarazeni uuid)
returns boolean
language sql security invoker set search_path = ''
as $$
  select app.zrusit_schvalovaci_limit(p_tenant, p_zamestnanec, p_zarazeni)
$$;

revoke all on function app.hlidat_schvalovaci_limit(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.nastavit_schvalovaci_limit(uuid, uuid, uuid, bigint, boolean, uuid[]) from public, anon, authenticated, service_role;
revoke all on function app.zrusit_schvalovaci_limit(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.nastavit_schvalovaci_limit(uuid, uuid, uuid, bigint, boolean, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.zrusit_schvalovaci_limit(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.nastavit_schvalovaci_limit(uuid, uuid, uuid, bigint, boolean, uuid[]) to authenticated;
grant execute on function app.zrusit_schvalovaci_limit(uuid, uuid, uuid) to authenticated;
grant execute on function public.nastavit_schvalovaci_limit(uuid, uuid, uuid, bigint, boolean, uuid[]) to authenticated;
grant execute on function public.zrusit_schvalovaci_limit(uuid, uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 13. Objednávky dodavatelům: schválení jen funkcí s právem
-- ---------------------------------------------------------------------
-- Politika objednavky_write (20261003200000) pouští celý řádek každému
-- s purchasing.manage — i stav „schvaleno" a cizího schvalovatele.
-- SECURITY INVOKER: rozhoduje current_user (funkce níž je definer).
--
-- Stavy PO schválení (odeslano, castecne_prijato, prijato) jsou za
-- schválením: přímým zápisem do nich jde jen ze schválené objednávky,
-- ne z konceptu ani ze zrušené — jinak by se schválení dalo přeskočit.
-- Přihlášený zakládá jen koncept. Položky jdou měnit jen u konceptu
-- (spoušť na objednavky_polozky níž) — schválená částka tak platí.
-- Pobočku a dodavatele schválené objednávky přihlášený nemění (oprava po
-- kontrole 29. 11.: přesunem na jinou pobočku by schválení platilo tam,
-- kde schvalovatel právo nemá).

create function app.objednavky_hlida_schvaleni()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_za_schvalenim constant text[] := array['schvaleno', 'odeslano', 'castecne_prijato', 'prijato'];
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.stav is distinct from 'koncept' or new.schvalil is not null or new.schvaleno_kdy is not null then
      raise exception 'Objednávku nejde založit jako schválenou ani rovnou odeslanou — založí se jako koncept a schválí ji jen ten, kdo má právo „Schvalovat nákupy a platby" (tlačítko Schválit).'
        using errcode = 'insufficient_privilege';
    end if;
  elsif (new.stav = 'schvaleno' and old.stav is distinct from 'schvaleno')
        or (new.stav = any (v_za_schvalenim) and not (coalesce(old.stav, '') = any (v_za_schvalenim)))
        or new.schvalil is distinct from old.schvalil
        or new.schvaleno_kdy is distinct from old.schvaleno_kdy then
    raise exception 'Objednávku schválí jen ten, kdo má právo „Schvalovat nákupy a platby" (tlačítko Schválit) — přímým zápisem ne, ani přeskočením schválení.'
      using errcode = 'insufficient_privilege';
  -- Schválení platí pro pobočku a dodavatele, pro které bylo dané
  -- (schvalit_objednavku se ptá app.smi_schvalit na pobočku objednávky).
  -- Schválenou objednávku proto přihlášený nepřesune na jinou pobočku
  -- (ani „bez pobočky"), k jinému dodavateli ani do jiné firmy; vrátit
  -- ji do konceptu (nebo zrušit) a změnit pak jde — znovu se schvaluje.
  elsif coalesce(old.stav, '') = any (v_za_schvalenim)
        and new.stav = any (v_za_schvalenim)
        and (new.branch_id is distinct from old.branch_id
             or new.kontakt_id is distinct from old.kontakt_id
             or new.tenant_id is distinct from old.tenant_id) then
    raise exception 'Schválenou objednávku nejde přesunout na jinou pobočku ani dát jinému dodavateli — schválení platí jen pro tu, pro kterou bylo dané. Vraťte ji do konceptu a nechte ji schválit znovu.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

revoke all on function app.objednavky_hlida_schvaleni() from public, anon, authenticated, service_role;

create trigger trg_objednavky_hlida_schvaleni
  before insert or update on public.objednavky_dodavatelum
  for each row execute function app.objednavky_hlida_schvaleni();

-- Stav objednávky pro spoušť položek: definer (přihlášený objednávku
-- přes RLS vidět nemusí), firmu filtruje sám, `for share` počká na
-- souběžné schválení (to drží řádek `for update`) a uvidí jeho výsledek.
create function app.stav_objednavky_pro_polozky(p_tenant uuid, p_objednavka uuid)
returns text
language sql security definer set search_path = ''
as $$
  select o.stav from public.objednavky_dodavatelum o
   where o.id = p_objednavka and o.tenant_id = p_tenant
     for share
$$;

revoke all on function app.stav_objednavky_pro_polozky(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.stav_objednavky_pro_polozky(uuid, uuid) to authenticated;

-- Položky (množství, cena) mění přihlášený jen u konceptu. Příjem zboží
-- (public.zapsat_prijem_zbozi) je definer a sem nespadá. SECURITY
-- INVOKER: rozhoduje current_user.
create function app.objednavky_polozky_hlida_schvaleni()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_stav text;
begin
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    v_stav := app.stav_objednavky_pro_polozky(old.tenant_id, old.objednavka_id);
    -- Smazání celé objednávky: řádek objednávky už v té chvíli není
    -- (NULL) — položky jdou s ní.
    if (tg_op = 'UPDATE' or v_stav is not null) and v_stav is distinct from 'koncept' then
      raise exception 'Položky jde měnit jen u konceptu objednávky — po schválení platí schválená částka.'
        using errcode = 'insufficient_privilege';
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE')
     and app.stav_objednavky_pro_polozky(new.tenant_id, new.objednavka_id) is distinct from 'koncept' then
    raise exception 'Položky jde měnit jen u konceptu objednávky — po schválení platí schválená částka.'
      using errcode = 'insufficient_privilege';
  end if;
  return coalesce(new, old);
end $$;

revoke all on function app.objednavky_polozky_hlida_schvaleni() from public, anon, authenticated, service_role;

create trigger trg_objednavky_polozky_hlida_schvaleni
  before insert or update or delete on public.objednavky_polozky
  for each row execute function app.objednavky_polozky_hlida_schvaleni();

create function app.schvalit_objednavku(p_tenant uuid, p_objednavka uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_o      record;
  v_castka bigint;
  v_pocet  integer;
  v_nulove integer;
begin
  select o.branch_id, o.stav into v_o
    from public.objednavky_dodavatelum o
   where o.id = p_objednavka and o.tenant_id = p_tenant
     for update;
  if not found then
    raise exception 'Objednávka nepatří této firmě.' using errcode = 'check_violation';
  end if;
  if not coalesce(app.has_access(p_tenant, 'purchasing.manage', v_o.branch_id), false) then
    raise exception 'Objednávky spravuje ten, kdo má právo „Objednávat a přijímat zboží".' using errcode = 'insufficient_privilege';
  end if;
  -- Objednávka nemá měnu — ceny položek jsou v haléřích (Kč). Položky
  -- po schválení přihlášený nezmění (spoušť výš), takže schválená částka
  -- platí. Položka s cenou 0 = cena neznámá: celou objednávku pak schválí
  -- jen ten, kdo limit nemá (stejně jako nepřečtenou fakturu).
  select coalesce(sum(round(p.mnozstvi_objednano * p.cena_za_jednotku_haleru)), 0)::bigint,
         count(*), count(*) filter (where p.cena_za_jednotku_haleru = 0)
    into v_castka, v_pocet, v_nulove
    from public.objednavky_polozky p
   where p.objednavka_id = p_objednavka and p.tenant_id = p_tenant;
  if v_pocet = 0 then
    raise exception 'Objednávka nemá žádnou položku — není co schválit.' using errcode = 'check_violation';
  end if;
  if not app.smi_schvalit(p_tenant, case when v_nulove = 0 then v_castka end, 'CZK', v_o.branch_id) then
    raise exception 'Nemáte oprávnění schválit tuto objednávku — chybí právo „Schvalovat nákupy a platby" pro tuto pobočku, nebo je nad váš limit.'
      using errcode = 'insufficient_privilege';
  end if;
  if v_o.stav is distinct from 'koncept' then
    raise exception 'Schválit jde jen koncept objednávky (stav: %).', v_o.stav using errcode = 'check_violation';
  end if;

  update public.objednavky_dodavatelum
     set stav = 'schvaleno',
         schvalil = (select pr.user_id from public.profiles pr where pr.user_id = (select auth.uid())),
         schvaleno_kdy = now(),
         updated_at = now()
   where id = p_objednavka and tenant_id = p_tenant;

  perform app.zapsat_schvaleni(p_tenant, 'objednavka_schvalena', null, p_objednavka,
                               case when v_nulove = 0 then v_castka end, 'CZK', v_o.branch_id);
end $$;

create function public.schvalit_objednavku(p_tenant uuid, p_objednavka uuid)
returns void
language sql security invoker set search_path = ''
as $$
  select app.schvalit_objednavku(p_tenant, p_objednavka)
$$;

revoke all on function app.schvalit_objednavku(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.schvalit_objednavku(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.schvalit_objednavku(uuid, uuid) to authenticated;
grant execute on function public.schvalit_objednavku(uuid, uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 14. Schválení oklikou — zavřené cesty
-- ---------------------------------------------------------------------
-- Spouště níž rozhodují podle role (current_user), proto SECURITY
-- INVOKER; co potřebují vidět bez ohledu na RLS, čtou malé definer
-- funkce, které si firmu filtrují samy.

-- 14a. Přesun platebního účtu mezi pobočkami.
-- Omezení schvalování na pobočky (a „platbu firemního účtu bez pobočky
-- páruje jen schvalovatel bez omezení") se rozhoduje podle POBOČKY ÚČTU
-- platby. Tu mění přímým zápisem každý s finance.manage za celou firmu
-- (politika platebni_ucty_update, krok 3). Bez zábrany by si
-- schvalovatel omezený na pobočku firemní účet přesunul na svou pobočku,
-- spároval a vrátil zpět. Proto přihlášený:
--   * účet, který UŽ MÁ PLATBY nebo na který míří živé připojení banky,
--     přesune jen s app.smi_udelit_schvalovani (majitel, nebo
--     schvalovatel bez limitu a bez omezení poboček) — přesunem se mění,
--     které pobočce platby patří, i kdo je schvaluje;
--   * kdo sám schvaluje jen na vybraných pobočkách, nepřesune žádný účet
--     (ani prázdný — firemní účet je dnes bez plateb, než se napojí banka).
-- Prázdný účet bez živého připojení dál přesune správce financí za celou
-- firmu (krok 3: oprava účtu ze smazané pobočky). Kam míří připojení
-- banky, hlídá 14d. ROZHODNOUT (otázka 167): správce bez
-- práva schvalovat tak může prázdný firemní účet přesunout na pobočku,
-- kde schvaluje někdo jiný (domluva dvou lidí); banku k němu ale znovu
-- připojí jen ten, kdo projde souhlasem v bance, nebo majitel (14d,
-- otázka 168). Přísnější varianta = každý přesun účtu jen
-- s app.smi_udelit_schvalovani.

create function app.schvalovani_ucet_ma_platby(p_tenant uuid, p_ucet uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.transakce t where t.ucet_id = p_ucet and t.tenant_id = p_tenant)
$$;

-- Na účet míří živé připojení banky (jedna definice „živého": krok 3,
-- app.pripojeni_je_zive). Takový účet platby dostane s příští
-- synchronizací — přesunem by se změnilo, které pobočce patří, stejně
-- jako u účtu, který platby už má (oprava po kontrole 29. 11.: jinak
-- by šlo banku připojit k firemnímu účtu a ten před první
-- synchronizací přesunout na pobočku).
create function app.schvalovani_ucet_ma_zive_pripojeni(p_tenant uuid, p_ucet uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.integrace_pripojeni c
                  where c.platebni_ucet_id = p_ucet and c.tenant_id = p_tenant
                    and app.pripojeni_je_zive(c.stav, c.odpojeno_kdy))
$$;

create function app.schvaluje_jen_na_pobockach(p_tenant uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not app.is_owner(p_tenant)
     and exists (select 1 from app.schvalovaci_pravidlo(p_tenant) r where r.jen_pobocky)
$$;

revoke all on function app.schvalovani_ucet_ma_platby(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.schvalovani_ucet_ma_zive_pripojeni(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.schvaluje_jen_na_pobockach(uuid) from public, anon, authenticated, service_role;
grant execute on function app.schvalovani_ucet_ma_platby(uuid, uuid) to authenticated;
grant execute on function app.schvalovani_ucet_ma_zive_pripojeni(uuid, uuid) to authenticated;
grant execute on function app.schvaluje_jen_na_pobockach(uuid) to authenticated;

create function app.platebni_ucty_hlida_presun_schvalovani()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') or new.branch_id is not distinct from old.branch_id then
    return new;
  end if;
  if app.smi_udelit_schvalovani(old.tenant_id) then
    return new;
  end if;
  if app.schvaluje_jen_na_pobockach(old.tenant_id) then
    raise exception 'Kdo schvaluje platby jen na vybraných pobočkách, platební účty mezi pobočkami nepřesouvá — účet přesune majitel.'
      using errcode = 'insufficient_privilege';
  end if;
  if app.schvalovani_ucet_ma_platby(old.tenant_id, old.id)
     or app.schvalovani_ucet_ma_zive_pripojeni(old.tenant_id, old.id) then
    raise exception 'Účet už má platby nebo na něj míří připojení banky — přesunem by se změnilo, které pobočce platby patří a kdo je smí schvalovat. Přesune ho majitel nebo ten, kdo má právo „Schvalovat nákupy a platby" bez limitu a za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

revoke all on function app.platebni_ucty_hlida_presun_schvalovani() from public, anon, authenticated, service_role;

create trigger trg_platebni_ucty_hlida_presun_schvalovani
  before update of branch_id on public.platebni_ucty
  for each row execute function app.platebni_ucty_hlida_presun_schvalovani();

-- 14b. Limit zařazení nezmizí rukou toho, kdo schvalování neuděluje.
-- Kdo má právo jako výjimku u sebe a vlastní řádek limitu nemá, tomu
-- platí limit (a pobočky) jeho zařazení (app.schvalovaci_pravidlo).
-- Zmizel by, kdyby člověka někdo přeřadil (stačí people.manage) nebo
-- zařazení smazal (settings.manage; řádek limitu jde kaskádou pryč) —
-- a člověk by schvaloval bez limitu. Proto přihlášený:
--   * zařazení s limitem schvalování smaže jen s app.smi_udelit_schvalovani;
--   * člověka s výjimkou finance.approve bez vlastního limitu přeřadí ze
--     zařazení s limitem jen s app.smi_udelit_schvalovani.
-- Přeřazení NA zařazení se schvalováním hlídá app.smi_pridelit (oddíl 6).

create function app.zarazeni_ma_schvalovaci_limit(p_tenant uuid, p_zarazeni uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.schvalovaci_limity o
                  where o.tenant_id = p_tenant and o.position_id = p_zarazeni)
$$;

create function app.prerazeni_bere_schvalovaci_limit(p_tenant uuid, p_zamestnanec uuid, p_zarazeni uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.zarazeni_ma_schvalovaci_limit(p_tenant, p_zarazeni)
     and not exists (select 1 from public.schvalovaci_limity o
                      where o.tenant_id = p_tenant and o.employee_id = p_zamestnanec)
     and exists (select 1 from public.employee_permissions ep
                  where ep.tenant_id = p_tenant and ep.employee_id = p_zamestnanec
                    and ep.permission_key = 'finance.approve' and ep.granted)
$$;

revoke all on function app.zarazeni_ma_schvalovaci_limit(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.prerazeni_bere_schvalovaci_limit(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.zarazeni_ma_schvalovaci_limit(uuid, uuid) to authenticated;
grant execute on function app.prerazeni_bere_schvalovaci_limit(uuid, uuid, uuid) to authenticated;

create function app.zarazeni_hlida_schvalovaci_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and app.zarazeni_ma_schvalovaci_limit(old.tenant_id, old.id)
     and not app.smi_udelit_schvalovani(old.tenant_id) then
    raise exception 'Zařazení má limit schvalování plateb — smaže ho jen majitel nebo ten, kdo má právo „Schvalovat nákupy a platby" bez limitu a za celou firmu. Lidem s výjimkou by jinak limit zmizel.'
      using errcode = 'insufficient_privilege';
  end if;
  return old;
end $$;

create function app.zamestnanci_hlida_schvalovaci_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.position_id is distinct from old.position_id
     and old.position_id is not null
     and app.prerazeni_bere_schvalovaci_limit(old.tenant_id, old.id, old.position_id)
     and not app.smi_udelit_schvalovani(old.tenant_id) then
    raise exception 'Člověk má právo „Schvalovat nákupy a platby" jako výjimku a limit podle zařazení — přeřazením by limit ztratil. Přeřadí ho majitel nebo ten, kdo má toto právo bez limitu a za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

revoke all on function app.zarazeni_hlida_schvalovaci_limit() from public, anon, authenticated, service_role;
revoke all on function app.zamestnanci_hlida_schvalovaci_limit() from public, anon, authenticated, service_role;

create trigger trg_positions_hlida_schvalovaci_limit
  before delete on public.positions
  for each row execute function app.zarazeni_hlida_schvalovaci_limit();

create trigger trg_employees_hlida_schvalovaci_limit
  before update of position_id on public.employees
  for each row execute function app.zamestnanci_hlida_schvalovaci_limit();

-- 14c. Obnovení archivované faktury ve schváleném stavu.
-- Archiv vyřazuje fakturu z placení (spárovat ani ručně uhradit ji
-- nejde). Obnovit (archivovano true → false) fakturu ve schváleném stavu
-- ji vrací mezi faktury k úhradě — to je schválení. Přihlášený to
-- přímým zápisem nesmí; jde to jen funkcí obnovit_fakturu_z_archivu
-- s právem na částku faktury (a zapíše se do záznamu schválení).
-- Archivace a obnova neschválené faktury (Ke schválení, Nutná ruční
-- kontrola, Upomínka…) dál přímo.

create function app.faktury_hlida_obnovu_schvalene()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_schvalene constant text[] := array['Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno', 'Uhrazeno'];
begin
  -- Platí i pro duplicitu (příznak): „Přece jen není duplicita" u dokladu
  -- bez předpony stav nemění, takže obnova + „není" by bez téhle brány
  -- vrátila schválenou fakturu k placení (kontrola sloučení 13. 12.,
  -- krok114 12d2).
  if current_user in ('authenticated', 'anon')
     and coalesce(old.archivovano, false) and not coalesce(new.archivovano, false)
     and coalesce(new.stav, '') = any (v_schvalene) then
    raise exception 'Archivovanou fakturu ve stavu „%" obnoví jen tlačítko Obnovit tomu, kdo má právo „Schvalovat nákupy a platby" na její částku — obnovou se vrací k úhradě.', new.stav
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

revoke all on function app.faktury_hlida_obnovu_schvalene() from public, anon, authenticated, service_role;

create trigger trg_faktury_hlida_obnovu_schvalene
  before update of archivovano on public.faktury
  for each row execute function app.faktury_hlida_obnovu_schvalene();

create function app.obnovit_fakturu_z_archivu(p_tenant uuid, p_faktura uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_schvalene constant text[] := array['Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno', 'Uhrazeno'];
  v_f         record;
begin
  if not coalesce(app.has_access(p_tenant, 'faktury.manage', null), false) then
    raise exception 'Fakturu z archivu obnoví ten, kdo má právo „Zadávat, schvalovat a mazat faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  if app.faktury_stav_prevodu(p_tenant) is distinct from 'dokonceno' then
    raise exception 'Faktury pro tuto firmu nejsou otevřené.' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_faktura::text, 0));

  select f.stav, f.castka_haleru, f.mena, f.archivovano into v_f
    from public.faktury f
   where f.id = p_faktura and f.tenant_id = p_tenant
     for no key update;
  if not found then
    raise exception 'Faktura nepatří této firmě.' using errcode = 'check_violation';
  end if;
  if not coalesce(v_f.archivovano, false) then
    return v_f.stav;
  end if;

  -- Faktura nemá pobočku; částka 0 = nepřečtená (neznámá). I u duplicity:
  -- viz app.faktury_hlida_obnovu_schvalene.
  if coalesce(v_f.stav, '') = any (v_schvalene)
     and not app.smi_schvalit(p_tenant, nullif(v_f.castka_haleru, 0), app.mena_nebo_czk(v_f.mena), null) then
    raise exception 'Nemáte oprávnění obnovit tuto fakturu — je schválená k úhradě (stav „%") a obnovou se k úhradě vrací. Smí to ten, kdo má právo „Schvalovat nákupy a platby" na její částku za celou firmu.', v_f.stav
      using errcode = 'insufficient_privilege';
  end if;

  update public.faktury set archivovano = false where id = p_faktura and tenant_id = p_tenant;

  if coalesce(v_f.stav, '') = any (v_schvalene) then
    perform app.zapsat_schvaleni(p_tenant, 'faktura_obnovena', p_faktura, p_faktura,
                                 nullif(v_f.castka_haleru, 0)::bigint, app.mena_nebo_czk(v_f.mena), null);
  end if;
  return v_f.stav;
end $$;

create function public.obnovit_fakturu_z_archivu(p_tenant uuid, p_faktura uuid)
returns text
language sql security invoker set search_path = ''
as $$
  select app.obnovit_fakturu_z_archivu(p_tenant, p_faktura)
$$;

revoke all on function app.obnovit_fakturu_z_archivu(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.obnovit_fakturu_z_archivu(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.obnovit_fakturu_z_archivu(uuid, uuid) to authenticated;
grant execute on function public.obnovit_fakturu_z_archivu(uuid, uuid) to authenticated;

-- 14d. Kam míří připojení banky a co čte (bankovní strana připojení).
-- Synchronizace (služba) zapisuje pohyby `banka_api` na účet, kam míří
-- připojení (integrace_pripojeni.platebni_ucet_id), a párování se ptá
-- na pobočku TOHO účtu. Odkud pohyby bere, určuje bankovní strana:
--   * poskytovatel (který konektor čte a jakými klíči) a oblast (tu
--     hlídá trg_hlida_oblast_banky, krok 1);
--   * KB: externi_ucet.account_id s tokenem připojení (souhlas jednoho
--     klienta KB může pokrývat víc účtů — firemní i pobočky);
--   * Salt Edge: connection_id a account_id jen klíčem aplikace,
--     vlastní přístup k bance připojení nemá;
--   * Enable Banking: account_uid klíčem aplikace;
--   * Fio: cislo_uctu a kod_banky — synchronizace čte jen token
--     v integrace_tajemstvi, číslo účtu je to, k čemu token patří;
--   * údaje ze souhlasu, podle kterých se účet vybírá a hlídá, že ho
--     nečte jiné připojení: seznam účtů ze souhlasu (ucty), IBAN, měna,
--     kdo souhlas v bance dal (souhlas_dal) a kdo pokus o připojení
--     zahájil (zahajil — jen jemu patří návrat z banky);
--   * přístup k bance v integrace_tajemstvi (token Fio, klíče a souhlas
--     KB) — ukládá ho jen server (14f).
-- Cíl i bankovní stranu dřív měnil přímým zápisem každý s
-- integrace.manage (politika integrace_pripojeni_write, 20261007110000,
-- grant UPDATE na celou tabulku) a připojení za celou firmu smí ke
-- kterémukoli účtu firmy (krok 1). Čtyři kola kontroly (29. 11. – 2. 12.)
-- našla pokaždé jiný sloupec nebo přechod, kterým připojení účtu
-- pobočky začalo číst bankovní účet firmy a schvalovatel pobočky platby
-- firmy spároval: přesměrování cíle, přepis klíčů, opětovné zapnutí
-- odpojeného, první výběr účtu z cizího souhlasu, změna poskytovatele
-- a přidělení spojení Salt Edge webhookem. Proto pravidlo pro CELOU
-- bankovní stranu: přihlášený (authenticated/anon) bez
-- app.smi_udelit_schvalovani ji nezapíše vůbec — ani první výběr
-- z prázdného. Zapisuje ji server: návrat z banky jako služba (souhlas,
-- seznam účtů, kdo souhlas dal) a první výběr účtu funkce
-- vybrat_bankovni_ucet (níž), která ověří, kdo vybírá a co.
-- Konkrétně přihlášený:
--   * poskytovatele bankovního připojení nezmění nikdo, ani majitel —
--     appka ho u založeného připojení nemění nikdy (odpojí a založí);
--   * cíl už založeného připojení změní — i na „žádný účet" — jen
--     s app.smi_udelit_schvalovani; appka cíl nemění nikdy;
--   * klíče bankovní strany (connection_id, consent_id, account_id,
--     account_uid, cislo_uctu, kod_banky, ucty, iban, mena, souhlas_dal,
--     zahajil) nezapíše, nezmění ani nesmaže — jen
--     s app.smi_udelit_schvalovani; nové připojení zakládá s prázdnou
--     bankovní stranou, bez výjimky (ani měnu — Fio dokončí server
--     funkcí banka_dokoncit_fio, 14f);
--     ROZHODNOUT (otázka 171) — výčet klíčů a zámek poskytovatele;
--   * odpojené připojení (app.pripojeni_je_zive) znovu nezapne — jen
--     s app.smi_udelit_schvalovani; appka to nedělá nikdy. Odpojit smí
--     dál každý s integrace.manage (čtení tím jen ubývá), přímý zápis ale
--     neodvolá souhlas u banky a nesmaže tajemství; odpojení v appce
--     tajemství smaže a u Salt Edge souhlas odvolá —
--     ROZHODNOUT (otázka 173);
--   * kdo sám schvaluje jen na vybraných pobočkách, banku k platebnímu
--     účtu nepřipojí vůbec (stejně jako účet nepřesune, 14a) — ani v ní
--     nevybere bankovní účet.
-- Pro každého (i majitele a službu): jeden bankovní účet čte nejvýš
-- jedno živé připojení firmy — dvě by tytéž pohyby zapsala na dva
-- platební účty, každý třeba jiné pobočky. Databázová obdoba
-- ucetKbJinde (lib/kb-adaa-ucty.ts): stejný klíč účtu u stejného
-- poskytovatele, nebo stejný IBAN se stejnou měnou u kteréhokoli —
-- IBAN uložený, nebo odvozený z českého čísla účtu a kódu banky (Fio),
-- takže Fio, KB, Enable Banking i Salt Edge s IBAN se navzájem vidí
-- (account_id KB se napříč registracemi aplikace může lišit). Hlídá se
-- při založení, oživení a při každé změně toho, co účet určuje
-- (poskytovatel, klíč účtu, IBAN, měna) — ne při běžné synchronizaci,
-- aby dvojice z doby před migrací nezastavila stahování.
-- ROZHODNOUT (otázka 172).
-- Ostatní klíče externi_ucet (postup stahování, platnost souhlasu,
-- registrace, návratová adresa, pokus) jsou provoz — mění je appka
-- i služba a nehlídají se.
-- Pro každého platí ještě dvě pravidla (kontrola 3. 12.):
--   * id a firmu připojení nezmění nikdo (spoušť
--     trg_hlida_totoznost_pripojeni níž): podle id najde server uložený
--     přístup i připojení, do kterého návrat z banky zapíše souhlas —
--     přehozením id dvou čekajících připojení by souhlas zahájený pro
--     firemní účet dokončil připojení účtu pobočky;
--   * odpojení banky je stav i čas odpojení najednou — půlku odpojení
--     appka neukáže ani nestahuje, ale bankovní i platební účet by dál
--     zabírala. Odpojené připojení proto půlkou neoživí ani služba
--     (pozdní zápis synchronizace, která začala před odpojením)
--     a přihlášený půlku nezapíše vůbec — ROZHODNOUT (otázka 178).
-- ROZHODNOUT (otázka 168): nové připojení k účtu pobočky dál založí
-- správce integrací bez práva schvalovat — čekající, s prázdnou
-- bankovní stranou. Bankovní stranu pak doplní jen server:
--   * KB, Enable Banking: pokus zahájí server (zahajil, pokus) a návrat
--     z banky přijme jen od toho, kdo ho zahájil, s posledním pokusem;
--     účet pak vybere jen ten, kdo souhlas v bance sám dal (souhlas_dal
--     zapíše server jen zahajiteli), nebo app.smi_udelit_schvalovani;
--     jen účet ze seznamu, který vrátila banka, a nečtený jiným živým
--     připojením;
--   * Fio: číslo účtu a token zapíše server (banka_dokoncit_fio) za
--     toho, kdo token ověřený u Fio vložil — token je souhlas; účet
--     nesmí číst jiné živé připojení;
--   * Salt Edge zaznamenaný souhlas nemá (webhook přichází bez
--     přihlášeného), účet v něm vybere jen app.smi_udelit_schvalovani;
--     webhook spojení čekajícím připojením nepřiděluje vůbec
--     (otázka 169).
-- Účet, na který živé připojení míří, přesune jen ten, kdo smí
-- schvalování udělit (14a). Služba (synchronizace, návrat z banky,
-- webhook) se pravidly přihlášeného nehlídá. Jiné oblasti než banka
-- (pokladna, e-mail) mají v externi_ucet vlastní klíče a hlídá se
-- u nich jen cíl jako dřív.
-- Jméno spouště ji řadí za kontrolu firmy a vypnutého účtu (spouště
-- téže chvíle běží podle abecedy) — chyba dat se ohlásí dřív než
-- chybějící právo. SECURITY INVOKER: rozhoduje current_user.

-- Hodnota klíče bankovní strany: prázdná = NULL (seznam jako text JSON).
create function app.schvalovani_klic_banky(p_externi jsonb, p_klic text)
returns text
language sql immutable set search_path = ''
as $$
  select nullif(btrim(coalesce(p_externi ->> p_klic, '')), '')
$$;

-- „Živé připojení" má jednu definici (app.pripojeni_je_zive, krok 3),
-- přihlášený ji ale volat nesmí — spoušť běží s jeho právy, proto
-- obal s právy vlastníka (nic nečte, jen předá hodnoty).
create function app.schvalovani_pripojeni_zive(p_stav text, p_odpojeno_kdy timestamptz)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.pripojeni_je_zive(p_stav, p_odpojeno_kdy)
$$;

-- IBAN bankovního účtu připojení: uložený (bez mezer, velkými), jinak
-- odvozený z českého čísla účtu (předčíslí-číslo) a kódu banky — Fio
-- IBAN neukládá. NULL = účet IBAN nemá (Salt Edge bez extra.iban,
-- čekající připojení). Kontrolní číslice podle ISO 13616 (mod 97).
create function app.schvalovani_iban_banky(p_externi jsonb)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v_iban  constant text := upper(regexp_replace(coalesce(p_externi ->> 'iban', ''), '\s', '', 'g'));
  v_cislo constant text := regexp_replace(coalesce(p_externi ->> 'cislo_uctu', ''), '\s', '', 'g');
  v_kod   constant text := btrim(coalesce(p_externi ->> 'kod_banky', ''));
  v_bban  text;
begin
  if v_iban <> '' then
    return v_iban;
  end if;
  if v_kod !~ '^[0-9]{4}$' or v_cislo !~ '^([0-9]{1,6}-)?[0-9]{1,10}$' then
    return null;
  end if;
  v_bban := v_kod
            || lpad(case when strpos(v_cislo, '-') > 0 then split_part(v_cislo, '-', 1) else '' end, 6, '0')
            || lpad(case when strpos(v_cislo, '-') > 0 then split_part(v_cislo, '-', 2) else v_cislo end, 10, '0');
  -- CZ = 12 35, kontrolní číslice 98 − (BBAN ‖ 123500) mod 97.
  return 'CZ' || lpad((98 - ((v_bban || '123500')::numeric % 97))::int::text, 2, '0') || v_bban;
end $$;

-- Co určuje, který bankovní účet připojení čte: poskytovatel, klíč účtu,
-- IBAN a měna. Změna kteréhokoli = obdoba ucetKbJinde se ptá znovu.
create function app.schvalovani_ucet_banky(p_poskytovatel text, p_externi jsonb)
returns text[]
language sql immutable set search_path = ''
as $$
  select array[p_poskytovatel,
               app.schvalovani_klic_banky(p_externi, 'account_id'),
               app.schvalovani_klic_banky(p_externi, 'account_uid'),
               app.schvalovani_iban_banky(p_externi),
               upper(coalesce(app.schvalovani_klic_banky(p_externi, 'mena'), 'CZK'))]
$$;

-- Čte bankovní účet (klíč účtu u stejného poskytovatele, nebo IBAN se
-- stejnou měnou u kteréhokoli) jiné živé připojení téže firmy? Jen když
-- je živé i to, na které se ptáme. S právy vlastníka: přihlášenému by
-- RLS ukázala jen připojení, která smí spravovat. Vrací jen ano/ne.
create function app.bankovni_ucet_cte_jine_pripojeni(
  p_tenant uuid, p_pripojeni uuid, p_poskytovatel text,
  p_stav text, p_odpojeno_kdy timestamptz, p_externi jsonb)
returns boolean
language sql stable security definer set search_path = ''
as $$
  with u as (
    select app.schvalovani_klic_banky(p_externi, 'account_id')  as account_id,
           app.schvalovani_klic_banky(p_externi, 'account_uid') as account_uid,
           app.schvalovani_iban_banky(p_externi) as iban,
           upper(coalesce(app.schvalovani_klic_banky(p_externi, 'mena'), 'CZK')) as mena
  )
  select app.pripojeni_je_zive(p_stav, p_odpojeno_kdy)
     and exists (
       select 1
         from public.integrace_pripojeni c, u
        where c.tenant_id = p_tenant
          and c.id is distinct from p_pripojeni
          and c.oblast = 'banka'
          and app.pripojeni_je_zive(c.stav, c.odpojeno_kdy)
          and (   (c.poskytovatel = p_poskytovatel and u.account_id is not null
                   and app.schvalovani_klic_banky(c.externi_ucet, 'account_id') = u.account_id)
               or (c.poskytovatel = p_poskytovatel and u.account_uid is not null
                   and app.schvalovani_klic_banky(c.externi_ucet, 'account_uid') = u.account_uid)
               or (u.iban is not null
                   and app.schvalovani_iban_banky(c.externi_ucet) = u.iban
                   and upper(coalesce(app.schvalovani_klic_banky(c.externi_ucet, 'mena'), 'CZK')) = u.mena)))
$$;

revoke all on function app.schvalovani_klic_banky(jsonb, text) from public, anon, authenticated, service_role;
revoke all on function app.schvalovani_iban_banky(jsonb) from public, anon, authenticated, service_role;
revoke all on function app.schvalovani_ucet_banky(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function app.schvalovani_pripojeni_zive(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function app.bankovni_ucet_cte_jine_pripojeni(uuid, uuid, text, text, timestamptz, jsonb) from public, anon, authenticated, service_role;
-- Spoušť počítá bankovní stranu i pod službou (pravidlo „jeden účet —
-- jedno živé připojení" platí pro každého), proto i service_role.
grant execute on function app.schvalovani_klic_banky(jsonb, text) to authenticated, service_role;
grant execute on function app.schvalovani_iban_banky(jsonb) to authenticated, service_role;
grant execute on function app.schvalovani_ucet_banky(text, jsonb) to authenticated, service_role;
grant execute on function app.schvalovani_pripojeni_zive(text, timestamptz) to authenticated, service_role;
grant execute on function app.bankovni_ucet_cte_jine_pripojeni(uuid, uuid, text, text, timestamptz, jsonb) to authenticated, service_role;

-- Totožnost připojení: id a firma se nemění, pro nikoho a u žádné
-- oblasti (tajemství, pokus i prodeje pokladny na id ukazují). Stejný
-- vzor jako app.hlida_oblast_banky (krok 1). Appka je nemění nikdy.
create function app.hlida_totoznost_pripojeni()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id then
    raise exception 'Identifikátor ani firmu připojení nejde změnit — patří k nim uložený přístup a rozdělaný návrat z banky. Připojení odpojte a založte znovu.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

comment on function app.hlida_totoznost_pripojeni() is
  'Spoušť: id a firma připojení se nemění (podle id server hledá uložený '
  'přístup i připojení, které dokončuje návrat z banky).';

revoke all on function app.hlida_totoznost_pripojeni() from public, anon, authenticated, service_role;

create trigger trg_hlida_totoznost_pripojeni
  before update of id, tenant_id on public.integrace_pripojeni
  for each row execute function app.hlida_totoznost_pripojeni();

create function app.integrace_pripojeni_hlida_cil_schvalovani()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_banka     constant boolean := new.oblast = 'banka' or (tg_op = 'UPDATE' and old.oblast = 'banka');
  v_prihlasen constant boolean := current_user in ('authenticated', 'anon');
  v_cil       boolean := false;  -- mění se platební účet, kam připojení zapisuje
  v_posk      boolean := false;  -- jiný poskytovatel = jiný konektor, jiné klíče
  v_spojeni   boolean := false;  -- spojení s bankou (connection_id, consent_id)
  v_zmena     boolean := false;  -- vybraný bankovní účet → jiný nebo žádný
  v_prvni     boolean := false;  -- bankovní účet poprvé
  v_souhlas   boolean := false;  -- údaje ze souhlasu (seznam účtů, IBAN, měna, kdo ho dal, kdo pokus zahájil)
  v_ozilo     boolean := false;  -- odpojené připojení znovu živé
  v_oziveni   boolean := false;  -- … a míří na platební účet
  v_ucet      boolean := false;  -- změnilo se, který bankovní účet připojení čte
  v_pul       boolean := false;  -- odpojené jen napůl (stav bez času, nebo naopak)
  v_klic      text;
begin
  if tg_op = 'INSERT' then
    v_cil := new.platebni_ucet_id is not null;
  else
    v_cil := new.platebni_ucet_id is distinct from old.platebni_ucet_id;
  end if;

  if v_banka then
    -- Bankovní strana je objekt — pro každého, i službu (kontrola 7. kola,
    -- nález 1). V poli nebo skaláru `->>` žádný klíč nevidí: pravidla
    -- níž by mlčela a `externi_ucet || {…}` (banka_dokoncit_fio) by
    -- z pole udělalo pole s objektem, ve kterém obdoba ucetKbJinde číslo
    -- účtu nenajde — tentýž bankovní účet by četla dvě živá připojení.
    -- Hlídá se při založení i každé změně, kterou spoušť sleduje;
    -- staré řádky jiného tvaru vypíše docs/finance-faze0-k4-pred-nasazenim.sql.
    if new.oblast = 'banka' and jsonb_typeof(new.externi_ucet) is distinct from 'object' then
      raise exception 'Údaje připojení banky (externi_ucet) musí být objekt — v poli ani v jednoduché hodnotě by databáze bankovní účet nepoznala.'
        using errcode = 'check_violation';
    end if;
    v_pul := (new.stav = 'odpojeno') is distinct from (new.odpojeno_kdy is not null);
    if tg_op = 'UPDATE' then
      v_posk := new.poskytovatel is distinct from old.poskytovatel;
      v_ozilo := not app.schvalovani_pripojeni_zive(old.stav, old.odpojeno_kdy)
                 and app.schvalovani_pripojeni_zive(new.stav, new.odpojeno_kdy);
      v_oziveni := v_ozilo and new.platebni_ucet_id is not null;
      v_ucet := app.schvalovani_ucet_banky(new.poskytovatel, new.externi_ucet)
                is distinct from app.schvalovani_ucet_banky(old.poskytovatel, old.externi_ucet);
    end if;
    foreach v_klic in array array['connection_id', 'consent_id'] loop
      if tg_op = 'INSERT' then
        v_spojeni := v_spojeni or app.schvalovani_klic_banky(new.externi_ucet, v_klic) is not null;
      else
        v_spojeni := v_spojeni or app.schvalovani_klic_banky(new.externi_ucet, v_klic)
                                   is distinct from app.schvalovani_klic_banky(old.externi_ucet, v_klic);
      end if;
    end loop;
    foreach v_klic in array array['account_id', 'account_uid', 'cislo_uctu', 'kod_banky'] loop
      if tg_op = 'INSERT' or app.schvalovani_klic_banky(old.externi_ucet, v_klic) is null then
        v_prvni := v_prvni or app.schvalovani_klic_banky(new.externi_ucet, v_klic) is not null;
      else
        v_zmena := v_zmena or app.schvalovani_klic_banky(new.externi_ucet, v_klic)
                                 is distinct from app.schvalovani_klic_banky(old.externi_ucet, v_klic);
      end if;
    end loop;
    foreach v_klic in array array['ucty', 'iban', 'mena', 'souhlas_dal', 'zahajil'] loop
      if tg_op = 'INSERT' then
        v_souhlas := v_souhlas or app.schvalovani_klic_banky(new.externi_ucet, v_klic) is not null;
      else
        v_souhlas := v_souhlas or app.schvalovani_klic_banky(new.externi_ucet, v_klic)
                                   is distinct from app.schvalovani_klic_banky(old.externi_ucet, v_klic);
      end if;
    end loop;
  end if;

  -- Pravidla přihlášeného. Služba, superuživatel a funkce s právy
  -- vlastníka (vybrat_bankovni_ucet) je nemají — rozhoduje current_user.
  if v_prihlasen then
    if v_posk then
      raise exception 'Poskytovatele připojení banky nejde změnit — četl by jiný konektor podle jiných klíčů. Připojení odpojte a založte znovu.'
        using errcode = 'insufficient_privilege';
    end if;
    if (v_cil or v_spojeni or v_zmena or v_prvni or v_souhlas or v_oziveni)
       and not (app.smi_udelit_schvalovani(new.tenant_id)
                and (tg_op = 'INSERT' or app.smi_udelit_schvalovani(old.tenant_id))) then
      if app.schvaluje_jen_na_pobockach(new.tenant_id) then
        raise exception 'Kdo schvaluje platby jen na vybraných pobočkách, banku k platebnímu účtu nepřipojuje, připojení nepřesměruje, nevybírá v něm bankovní účet ani ho znovu nezapíná — banku připojí majitel.'
          using errcode = 'insufficient_privilege';
      end if;
      if tg_op = 'UPDATE' and v_cil then
        raise exception 'Připojení banky nejde přesměrovat na jiný platební účet — změnilo by se, kam chodí platby z banky a kdo je smí schvalovat. Přesměruje ho majitel nebo ten, kdo má právo „Schvalovat nákupy a platby" bez limitu a za celou firmu; jinak připojení odpojte a založte znovu.'
          using errcode = 'insufficient_privilege';
      end if;
      if v_spojeni then
        raise exception 'Spojení s bankou zapisuje jen návrat z banky — přímým zápisem nejde nastavit ani změnit, připojení by jinak četlo jiný bankovní účet. Změní ho majitel nebo ten, kdo má právo „Schvalovat nákupy a platby" bez limitu a za celou firmu.'
          using errcode = 'insufficient_privilege';
      end if;
      if v_zmena then
        raise exception 'Bankovní účet připojení nejde změnit — změnilo by se, odkud chodí platby z banky a kdo je smí schvalovat. Změní ho majitel nebo ten, kdo má právo „Schvalovat nákupy a platby" bez limitu a za celou firmu; jinak připojení odpojte a založte znovu.'
          using errcode = 'insufficient_privilege';
      end if;
      if tg_op = 'INSERT' and (v_prvni or v_souhlas) then
        raise exception 'Připojení banky se zakládá s prázdnou bankovní stranou — bankovní účet, údaje ze souhlasu ani měnu přímo nezapíšete; doplní je server po návratu z banky nebo po ověření tokenu.'
          using errcode = 'insufficient_privilege';
      end if;
      if v_prvni then
        raise exception 'Bankovní účet připojení se přímým zápisem nevybírá — vybere ho appka za toho, kdo připojení sám potvrdil v bance, nebo majitel či ten, kdo má právo „Schvalovat nákupy a platby" bez limitu a za celou firmu.'
          using errcode = 'insufficient_privilege';
      end if;
      if v_souhlas then
        raise exception 'Seznam účtů ze souhlasu, IBAN, měnu, kdo souhlas v bance dal ani kdo pokus zahájil nejde přímým zápisem změnit — zapisuje je jen server.'
          using errcode = 'insufficient_privilege';
      end if;
      if v_oziveni then
        raise exception 'Odpojené připojení banky nejde znovu zapnout — s uloženým přístupem by platby z banky chodily na účet, kam teď míří. Zapne ho majitel nebo ten, kdo má právo „Schvalovat nákupy a platby" bez limitu a za celou firmu; jinak banku připojte znovu.'
          using errcode = 'insufficient_privilege';
      end if;
      -- Zbývá nové připojení k účtu s prázdnou bankovní stranou (otázka 168).
    end if;
  end if;

  -- Odpojení je stav i čas odpojení najednou. Půlka je podle
  -- app.pripojeni_je_zive živá (účet zabírá), ale appka ji neukáže ani
  -- nestahuje — účet by nešel znovu připojit, přesunout ani vypnout.
  -- Oživit odpojené napůl nesmí nikdo, ani služba; přihlášený půlku
  -- nezapíše vůbec. ROZHODNOUT (otázka 178).
  if v_pul and (v_ozilo or v_prihlasen) then
    raise exception 'Připojení banky se odpojuje i zapíná celé — stav „odpojeno" a čas odpojení patří k sobě.'
      using errcode = 'check_violation';
  end if;

  -- Jeden bankovní účet — jedno živé připojení firmy. Pro každého, i pro
  -- majitele a službu (otázka 172): při založení, oživení a změně toho,
  -- co účet určuje (poskytovatel, klíč účtu, IBAN i odvozený z čísla
  -- účtu, měna). Běžná synchronizace (postup stahování, stav) se neptá.
  -- ROZHODNOUT (otázka 177): dvojice z doby před migrací spoušť nemění
  -- ani neodpojí; před db push je vypíše docs/finance-faze0-k4-pred-nasazenim.sql.
  if v_banka and new.oblast = 'banka' and (tg_op = 'INSERT' or v_ozilo or v_ucet) then
    -- Souběh: dvě transakce (dvě dokončení Fio, výběr účtu a návrat
    -- z banky) by se zeptaly dřív, než jedna z nich zapíše, a prošly by
    -- obě. Zámek na firmu je seřadí — druhá čeká, až první skončí,
    -- a dotaz níž (nový snímek dat) její zápis už vidí. Kontrola 7. kola,
    -- nález 1.
    perform pg_advisory_xact_lock(hashtextextended('integrace_pripojeni:banka_ucet:' || new.tenant_id::text, 0));
    if app.bankovni_ucet_cte_jine_pripojeni(new.tenant_id, new.id, new.poskytovatel,
                                            new.stav, new.odpojeno_kdy, new.externi_ucet) then
      raise exception 'Tenhle bankovní účet už čte jiné živé připojení firmy — dvě připojení by tytéž platby z banky zapsala na dva platební účty. Nejdřív odpojte to druhé.'
        using errcode = 'unique_violation';
    end if;
  end if;
  return new;
end $$;

revoke all on function app.integrace_pripojeni_hlida_cil_schvalovani() from public, anon, authenticated, service_role;

create trigger trg_schvalovani_cil_pripojeni
  before insert or update of platebni_ucet_id, externi_ucet, stav, odpojeno_kdy, poskytovatel on public.integrace_pripojeni
  for each row execute function app.integrace_pripojeni_hlida_cil_schvalovani();

-- 14e. První výběr bankovního účtu v připojení (KB, Enable Banking).
-- Jediná cesta, kterou bankovní účet vybere přihlášený bez
-- app.smi_udelit_schvalovani (přímý zápis spoušť 14d odmítne). Volá ji
-- appka (výběr účtu na stránce Banka, návraty z KB a Enable Banking);
-- přes /rest/v1/rpc ji může zavolat kdokoli, proto ověřuje sama:
--   * integrace.manage k pobočce připojení; připojení banky a živé;
--   * kdo schvaluje jen na vybraných pobočkách, nevybírá (42501, stejná
--     věta jako spoušť — appka ji převede hlaskaPripojeniBanky);
--   * účet ještě vybraný není (změnu vybraného hlídá 14d);
--   * vybírá ten, kdo připojení sám potvrdil v bance (souhlas_dal zapsal
--     server při návratu z banky jako služba), nebo
--     app.smi_udelit_schvalovani — ROZHODNOUT (otázka 170);
--   * účet je v seznamu, který vrátila banka (ucty zapisuje jen server,
--     přihlášený bez práva ho nezmění — 14d);
--   * účet nečte jiné živé připojení firmy (spoušť 14d, 23505).
-- Salt Edge účet takhle nevybírá (souhlas_dal ani seznam účtů nemá):
-- vybratUcetSaltEdge v appce smí jen app.smi_udelit_schvalovani a seznam
-- si bere živě od Salt Edge.
create function app.vybrat_bankovni_ucet(p_tenant uuid, p_pripojeni uuid, p_ucet text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   constant uuid := auth.uid();
  v_c     record;
  v_klic  text;
  v_vyber jsonb;
begin
  select c.branch_id, c.oblast, c.poskytovatel, c.stav, c.odpojeno_kdy, c.externi_ucet
    into v_c
    from public.integrace_pripojeni c
   where c.id = p_pripojeni and c.tenant_id = p_tenant
     for update;
  if not found then
    raise exception 'Nemáte oprávnění spravovat tohle připojení banky.'
      using errcode = 'insufficient_privilege';
  end if;
  if v_c.oblast is distinct from 'banka' or v_uid is null
     or not coalesce(app.has_access(p_tenant, 'integrace.manage', v_c.branch_id), false) then
    raise exception 'Nemáte oprávnění spravovat tohle připojení banky.'
      using errcode = 'insufficient_privilege';
  end if;
  v_klic := case v_c.poskytovatel when 'kb_adaa' then 'account_id'
                                  when 'enablebanking' then 'account_uid' end;
  if v_klic is null then
    raise exception 'U tohoto připojení se bankovní účet takhle nevybírá.'
      using errcode = 'check_violation';
  end if;
  if not app.pripojeni_je_zive(v_c.stav, v_c.odpojeno_kdy) then
    raise exception 'Připojení je odpojené — banku připojte znovu.'
      using errcode = 'check_violation';
  end if;
  if app.schvaluje_jen_na_pobockach(p_tenant) then
    raise exception 'Kdo schvaluje platby jen na vybraných pobočkách, banku k platebnímu účtu nepřipojuje, připojení nepřesměruje, nevybírá v něm bankovní účet ani ho znovu nezapíná — banku připojí majitel.'
      using errcode = 'insufficient_privilege';
  end if;
  if app.schvalovani_klic_banky(v_c.externi_ucet, 'account_id') is not null
     or app.schvalovani_klic_banky(v_c.externi_ucet, 'account_uid') is not null then
    raise exception 'Bankovní účet už je u tohoto připojení vybraný — jiný vyberete, když připojení odpojíte a připojíte znovu.'
      using errcode = 'check_violation';
  end if;
  if app.schvalovani_klic_banky(v_c.externi_ucet, 'souhlas_dal') is distinct from v_uid::text
     and not app.smi_udelit_schvalovani(p_tenant) then
    raise exception 'Bankovní účet vybere ten, kdo připojení sám potvrdil v bance, nebo majitel či ten, kdo má právo „Schvalovat nákupy a platby" bez limitu a za celou firmu — souhlas v bance tu dal někdo jiný.'
      using errcode = 'insufficient_privilege';
  end if;
  select u into v_vyber
    from jsonb_array_elements(case when jsonb_typeof(v_c.externi_ucet -> 'ucty') = 'array'
                                   then v_c.externi_ucet -> 'ucty' else '[]'::jsonb end) u
   where app.schvalovani_klic_banky(u, v_klic) = btrim(coalesce(p_ucet, ''))
   limit 1;
  if v_vyber is null then
    raise exception 'Vyberte účet ze seznamu, který vrátila banka.'
      using errcode = 'check_violation';
  end if;

  update public.integrace_pripojeni
     set externi_ucet = (externi_ucet - 'stazeno_do' - 'iban' - 'mena' - 'nazev_uctu')
                        || jsonb_strip_nulls(jsonb_build_object(
                             v_klic, app.schvalovani_klic_banky(v_vyber, v_klic),
                             'iban', app.schvalovani_klic_banky(v_vyber, 'iban'),
                             'mena', app.schvalovani_klic_banky(v_vyber, 'mena'),
                             'nazev_uctu', app.schvalovani_klic_banky(v_vyber, 'nazev'))),
         stav = 'pripojeno',
         posledni_chyba = null
   where id = p_pripojeni and tenant_id = p_tenant;
  return 'pripojeno';
end $$;

create function public.vybrat_bankovni_ucet(p_tenant uuid, p_pripojeni uuid, p_ucet text)
returns text
language sql security invoker set search_path = ''
as $$
  select app.vybrat_bankovni_ucet(p_tenant, p_pripojeni, p_ucet)
$$;

revoke all on function app.vybrat_bankovni_ucet(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.vybrat_bankovni_ucet(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function app.vybrat_bankovni_ucet(uuid, uuid, text) to authenticated;
grant execute on function public.vybrat_bankovni_ucet(uuid, uuid, text) to authenticated;

-- 14f. Přístup k bance (integrace_tajemstvi) a Fio ukládá jen server.
-- U Fio je bankovní stranou TOKEN: synchronizace čte jen token
-- (lib/integrace-fio-sync.ts), cislo_uctu je jen popis. Kontrola 2. 12.
-- (kolo 4, nález 0): integrace_uloz_tajemstvi pod přihlášeným přepsala
-- token bankovního připojení komukoli s integrace.manage k pobočce
-- připojení — mimo spoušť 14d, připojení účtu pobočky pak četlo jiný
-- bankovní účet. Proto:
--   * app.integrace_uloz_tajemstvi (20261007110000) bankovní připojení
--     odmítne každému přihlášenému, i majiteli (42501) — pokladna,
--     e-mail a rezervace beze změny. Redefinice cizí funkce, stejný
--     podpis, práva i granty;
--   * app.banka_uloz_tajemstvi — jen service_role: server ho volá až po
--     ověření práva pod přihlášeným (integrace_overit_spravu) a po
--     kontrole, že návrat z banky patří tomu, kdo pokus zahájil
--     (lib/banka/strana-pripojeni.ts); kdo, jde do auditu;
--   * app.banka_dokoncit_fio — jen service_role: čekající připojení Fio
--     s prázdnou bankovní stranou doplní číslem účtu z ověřeného tokenu,
--     kdo token vložil (souhlas_dal, zahajil), stavem a tokenem — v jedné
--     transakci. Spoušť 14d (obdoba) odmítne účet, který čte jiné živé
--     připojení firmy (23505), i podle IBAN odvozeného z čísla účtu.
-- ROZHODNOUT (otázka 174) — Fio přes server; (otázka 175) — tajemství
-- banky jen server.
create or replace function app.integrace_uloz_tajemstvi(
  p_pripojeni uuid,
  p_sifra     text,
  p_otisk     text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid;
  v_branch uuid;
  v_oblast text;
begin
  select c.tenant_id, c.branch_id, c.oblast into v_tenant, v_branch, v_oblast
    from public.integrace_pripojeni c
   where c.id = p_pripojeni and c.odpojeno_kdy is null;

  if v_tenant is null or not app.has_access(v_tenant, 'integrace.manage', v_branch) then
    raise exception 'Nemáte oprávnění ukládat přístupové údaje.'
      using errcode = 'insufficient_privilege';
  end if;
  if v_oblast = 'banka' then
    raise exception 'Přístup k bance ukládá jen server po ověření u banky — přímo ho uložit ani přepsat nejde.'
      using errcode = 'insufficient_privilege';
  end if;

  insert into public.integrace_tajemstvi (pripojeni_id, tenant_id, sifra, otisk)
  values (p_pripojeni, v_tenant, p_sifra, p_otisk)
  on conflict (pripojeni_id) do update
    set sifra = excluded.sifra,
        otisk = excluded.otisk,
        verze_klice = public.integrace_tajemstvi.verze_klice + 1,
        rotovano_kdy = now();

  perform app.audit(v_tenant, 'finance.klic_ulozen', 'integrace_pripojeni',
                    p_pripojeni::text, v_branch, null,
                    jsonb_build_object('otisk', p_otisk));
end $$;

create function app.banka_uloz_tajemstvi(
  p_tenant uuid, p_pripojeni uuid, p_kdo uuid, p_sifra text, p_otisk text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_branch uuid;
begin
  select c.branch_id into v_branch
    from public.integrace_pripojeni c
   where c.id = p_pripojeni and c.tenant_id = p_tenant
     and c.oblast = 'banka' and c.odpojeno_kdy is null
     for update;
  if not found or p_kdo is null or btrim(coalesce(p_sifra, '')) = '' then
    raise exception 'Přístup k bance nejde uložit — připojení neexistuje, je odpojené, nebo chybí údaje.'
      using errcode = 'check_violation';
  end if;

  insert into public.integrace_tajemstvi (pripojeni_id, tenant_id, sifra, otisk)
  values (p_pripojeni, p_tenant, p_sifra, p_otisk)
  on conflict (pripojeni_id) do update
    set sifra = excluded.sifra,
        otisk = excluded.otisk,
        verze_klice = public.integrace_tajemstvi.verze_klice + 1,
        rotovano_kdy = now();

  perform app.audit(p_tenant, 'finance.klic_ulozen', 'integrace_pripojeni',
                    p_pripojeni::text, v_branch, null,
                    jsonb_build_object('otisk', p_otisk, 'kdo', p_kdo));
end $$;

create function app.banka_dokoncit_fio(
  p_tenant uuid, p_pripojeni uuid, p_kdo uuid,
  p_cislo_uctu text, p_kod_banky text, p_mena text,
  p_sifra text, p_otisk text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_c record;
begin
  select c.oblast, c.poskytovatel, c.odpojeno_kdy, c.externi_ucet
    into v_c
    from public.integrace_pripojeni c
   where c.id = p_pripojeni and c.tenant_id = p_tenant
     for update;
  if not found or v_c.oblast is distinct from 'banka' or v_c.poskytovatel is distinct from 'fio'
     or v_c.odpojeno_kdy is not null then
    raise exception 'Připojení Fio neexistuje nebo je odpojené — připojte účet znovu.'
      using errcode = 'check_violation';
  end if;
  if exists (select 1
               from unnest(array['connection_id', 'consent_id', 'account_id', 'account_uid',
                                 'cislo_uctu', 'kod_banky', 'ucty', 'iban', 'mena',
                                 'souhlas_dal', 'zahajil']) k
              where app.schvalovani_klic_banky(v_c.externi_ucet, k) is not null) then
    raise exception 'Připojení Fio už účet má — jiný účet připojíte novým připojením.'
      using errcode = 'check_violation';
  end if;
  if p_kdo is null or btrim(coalesce(p_cislo_uctu, '')) = '' or btrim(coalesce(p_kod_banky, '')) = '' then
    raise exception 'Fio nevrátilo číslo účtu — token zkuste ověřit znovu.'
      using errcode = 'check_violation';
  end if;

  update public.integrace_pripojeni
     set externi_ucet = externi_ucet || jsonb_strip_nulls(jsonb_build_object(
                          'cislo_uctu', btrim(p_cislo_uctu),
                          'kod_banky', btrim(p_kod_banky),
                          'mena', nullif(upper(btrim(coalesce(p_mena, ''))), ''),
                          'souhlas_dal', p_kdo::text,
                          'zahajil', p_kdo::text)),
         stav = 'pripojeno',
         posledni_chyba = null,
         posledni_test_kdy = now(),
         posledni_test_ok = true
   where id = p_pripojeni and tenant_id = p_tenant;

  perform app.banka_uloz_tajemstvi(p_tenant, p_pripojeni, p_kdo, p_sifra, p_otisk);
  return 'pripojeno';
end $$;

create function public.banka_uloz_tajemstvi(
  p_tenant uuid, p_pripojeni uuid, p_kdo uuid, p_sifra text, p_otisk text)
returns void
language sql security invoker set search_path = ''
as $$
  select app.banka_uloz_tajemstvi(p_tenant, p_pripojeni, p_kdo, p_sifra, p_otisk)
$$;

create function public.banka_dokoncit_fio(
  p_tenant uuid, p_pripojeni uuid, p_kdo uuid,
  p_cislo_uctu text, p_kod_banky text, p_mena text,
  p_sifra text, p_otisk text)
returns text
language sql security invoker set search_path = ''
as $$
  select app.banka_dokoncit_fio(p_tenant, p_pripojeni, p_kdo, p_cislo_uctu, p_kod_banky, p_mena, p_sifra, p_otisk)
$$;

revoke all on function app.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function app.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function app.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text) to service_role;
grant execute on function public.banka_uloz_tajemstvi(uuid, uuid, uuid, text, text) to service_role;
grant execute on function app.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text) to service_role;
grant execute on function public.banka_dokoncit_fio(uuid, uuid, uuid, text, text, text, text, text) to service_role;

-- 14g. Pohyby z banky zapíše synchronizace jen za ŽIVÉ připojení, které
-- míří na tentýž platební účet (kontrola 7. kola, nález 0).
-- Synchronizace si na začátku přečte platebni_ucet_id a pak stahuje
-- z banky (u KB až desítky sekund). Kdo připojení mezitím odpojí, smí
-- prázdný účet přesunout na pobočku (14a, otázka 167) — pozdní zápis by
-- pak pohyby bankovního účtu firmy uložil u pobočky jako banka_api
-- (důvěryhodné, páruje je schvalovatel pobočky). Kontrola v appce před
-- zápisem by okno jen zúžila. Proto zápis z banky jde JEN touto funkcí,
-- která v téže transakci jako zápis:
--   * zamkne řádek připojení (for share) — odpojení, přesměrování nebo
--     změna bankovní strany počká, až zápis doběhne, a přesun účtu pak
--     už platby vidí (14a); odpojení, které doběhlo dřív, zápis vidí;
--   * odmítne připojení odpojené (app.pripojeni_je_zive), jiné oblasti,
--     a připojení, které míří na jiný platební účet, než který si běh
--     přečetl na začátku.
-- Firmu bere z připojení. Starou cestu (importovat_vypis,
-- importovat_transakce) služba volat nesmí — revoke od service_role;
-- přihlášený je dál volá pro nahraný výpis (banka_api mu odmítnou samy).
-- S právy vlastníka (pro spouště je to zápis služby jako dřív), volá jen
-- service_role. ROZHODNOUT (otázka 179).
create function app.importovat_vypis_banky(
  p_pripojeni uuid, p_ucet uuid, p_soubor_nazev text, p_soubor_hash text, p_radky jsonb)
returns table (davka_id uuid, pocet_novych integer)
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant   uuid;
  v_ucet     uuid;
  v_oblast   text;
  v_stav     text;
  v_odpojeno timestamptz;
begin
  select c.tenant_id, c.platebni_ucet_id, c.oblast, c.stav, c.odpojeno_kdy
    into v_tenant, v_ucet, v_oblast, v_stav, v_odpojeno
    from public.integrace_pripojeni c
   where c.id = p_pripojeni
     for share;
  if not found or v_oblast is distinct from 'banka' or not app.pripojeni_je_zive(v_stav, v_odpojeno) then
    raise exception 'Připojení banky je odpojené nebo neexistuje — pohyby stažené před odpojením se nezapíší.'
      using errcode = 'check_violation';
  end if;
  if p_ucet is null or v_ucet is distinct from p_ucet then
    raise exception 'Připojení banky mezitím míří na jiný platební účet — pohyby se nezapíší, stáhne je příští synchronizace.'
      using errcode = 'check_violation';
  end if;
  return query
    select v.davka_id, v.pocet_novych
      from public.importovat_vypis(v_tenant, p_ucet, 'banka_api', p_soubor_nazev, p_soubor_hash, p_radky) v;
end $$;

comment on function app.importovat_vypis_banky(uuid, uuid, text, text, jsonb) is
  'Zápis stažení z banky (banka_api): jen za živé připojení, které míří na '
  'daný platební účet; řádek připojení zamkne do konce zápisu (for share). '
  'Jediná cesta služby k pohybům z banky.';

create function public.importovat_vypis_banky(
  p_pripojeni uuid, p_ucet uuid, p_soubor_nazev text, p_soubor_hash text, p_radky jsonb)
returns table (davka_id uuid, pocet_novych integer)
language sql security invoker set search_path = ''
as $$
  select * from app.importovat_vypis_banky(p_pripojeni, p_ucet, p_soubor_nazev, p_soubor_hash, p_radky)
$$;

revoke all on function app.importovat_vypis_banky(uuid, uuid, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.importovat_vypis_banky(uuid, uuid, text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function app.importovat_vypis_banky(uuid, uuid, text, text, jsonb) to service_role;
grant execute on function public.importovat_vypis_banky(uuid, uuid, text, text, jsonb) to service_role;
-- Stará cesta: přihlášený dál (nahraný výpis), služba už ne.
revoke execute on function public.importovat_vypis(uuid, uuid, text, text, text, jsonb) from service_role;
revoke execute on function public.importovat_transakce(uuid, uuid, uuid, text, jsonb) from service_role;

