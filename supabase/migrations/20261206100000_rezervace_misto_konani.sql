-- =====================================================================
-- Foodtab — Rezervace: místo konání akce (catering, stánek, jiné místo)
--
-- Šéfík 2. 12. 2026: „přidej možnost do rezervací při přidání akce
-- pobočku catering, stánek nebo napsat možnost".
--
-- CO SE TU DĚLÁ
--   * `rezervace.misto_konani` — kde se akce koná: `pobocka` (jako dosud),
--     `catering`, `stanek`, `jine`. `rezervace.misto_konani_text` —
--     upřesnění („Zámecký sál", „Farmářský trh"): u „jine" povinné,
--     u cateringu a stánku nepovinné, na pobočce prázdné.
--   * `rezervace_ulozit` znovu (opis z 20261027100000, jediné definice):
--     nové klíče `misto_konani` a `misto_konani_text`, česká hláška
--     dřív, než zápis odmítne omezení. Klíč, který nepřišel, se u úpravy
--     nemění (stejně jako ostatní).
--   * Upozornění na změnu akce (opis `app.rezervace_upozornit` a spouště
--     `trg_rezervace_upozornit_zmena` z 20261106100000): změna místa je
--     nová položka „co se změnilo" (`misto`) — kuchyně se musí dozvědět,
--     že akce jede ven. Tělo upozornění (`app.rezervace_upozorneni_telo`)
--     i akce v ranním souhrnu (`app.rezervace_souhrn_dne`, opis
--     z 20261107100000) nesou místo, jen když NENÍ pobočka. U akce na
--     pobočce a u každé rezervace jsou tělo i souhrn PŘESNĚ jako dřív
--     (`jsonb_strip_nulls`) — kroky 106 a 107 je porovnávají celé.
--
-- PROČ AKCE DÁL PATŘÍ POBOČCE (a místo je jen údaj navíc)
--   Šéfík psal o výběru v poli pobočky. Pobočku ale akce potřebuje dál:
--   kdo ji smí vidět a měnit (`rezervace.read/manage` na pobočce, RLS),
--   komu jde upozornění, do kterého kalendáře, Rozpisu a ranního souhrnu
--   patří, v jakém pásmu se počítá čas. Catering bez pobočky by nikdo
--   z provozu neviděl. Pobočka u cateringu = kdo ho zajišťuje (kuchyně,
--   lidé). Otázka 318 (docs/hlaseni/otazky.md).
--
-- CO SE SCHVÁLNĚ NEDĚLÁ
--   * Rezervace (`druh = 'rezervace'`) místo nemá — host přijde na
--     pobočku. Omezení to hlídá; `rezervace_ulozit` při přepnutí akce na
--     rezervaci místo vrátí na pobočku (formulář u rezervace pole nemá),
--     předchozí hodnota zůstane v auditu.
--   * Počty hostů (kalendář, okénko hostů v Rozpisu, ranní souhrn) se
--     NEMĚNÍ: hosté cateringu se počítají k pobočce jako dosud. Jestli je
--     odečíst, je otázka 319 — změnila by čísla na třech místech.
--   * Import (soubor, příjmové API `ftrez_`, Choice) místo nečte ani
--     nemění: `app.rezervace_zapsat_radky` bere jen vyjmenované klíče
--     a nová rezervace ze zdroje dostane výchozí `pobocka`. Do Choice se
--     nezapisuje nic (kontrakt: jen čtení).
--   * Seznam míst je v kódu, ne data firmy: Šéfík vyjmenoval tři
--     a „napsat možnost" pokrývá zbytek (vlastní text). Kdyby chtěl
--     vlastní seznam míst firmy (stálé stánky, adresy), je to nová
--     tabulka — otázka 320.
--   * Barva a zkratka v kalendáři zůstávají podle pobočky (PR #166);
--     místo se píše slovem vedle.
--
-- BEZPEČNOST
--   Tabulka se dál píše jen přes funkce (`revoke all`, zpátky jen
--   celotabulkový `select` — 20261027100000), nové sloupce jsou tím
--   čitelné pro `authenticated` pod stejnou RLS jako zbytek řádku.
--   `rezervace_ulozit` zůstává SECURITY DEFINER a právo se ptá stejně
--   (`rezervace.manage` na pobočce z ŘÁDKU, u nové z parametru). Místo
--   konání není osobní údaj hosta.
--
-- POŘADÍ S KÓDEM: na pořadí nezáleží, db push ale co nejdřív po nasazení.
--   * Nový kód, stará databáze: kalendář sloupce čte s náhradou (chybí-li,
--     akce se ukáže jako dřív, app/[rozsah]/rezervace/data.ts). Uložení
--     akce s jiným místem než pobočkou appka odmítne větou „Místo konání
--     půjde uložit po aktualizaci databáze" — stará `rezervace_ulozit`
--     by neznámé klíče tiše zahodila.
--   * Starý kód, nová databáze: starý formulář místo neposílá → nová akce
--     je na pobočce, úprava místo nechá; nové klíče v těle upozornění
--     a souhrnu stará appka přeskočí.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. SLOUPCE A OMEZENÍ
-- ---------------------------------------------------------------------

alter table public.rezervace
  add column misto_konani text not null default 'pobocka',
  add column misto_konani_text text not null default '';

alter table public.rezervace
  add constraint rezervace_misto_konani_hodnota
    check (misto_konani in ('pobocka', 'catering', 'stanek', 'jine')),
  add constraint rezervace_misto_konani_text_delka
    check (char_length(misto_konani_text) <= 120),
  add constraint rezervace_misto_konani_pobocka_bez_textu
    check (misto_konani <> 'pobocka' or misto_konani_text = ''),
  add constraint rezervace_misto_konani_jine_s_textem
    check (misto_konani <> 'jine' or btrim(misto_konani_text) <> ''),
  add constraint rezervace_misto_konani_jen_akce
    check (druh = 'akce' or misto_konani = 'pobocka');

comment on column public.rezervace.misto_konani is
  'Kde se AKCE koná: pobocka (výchozí), catering, stanek, jine. Rezervace je vždy '
  'na pobočce. Akce dál patří pobočce v branch_id (práva, kalendář, upozornění) — '
  'u cateringu je to pobočka, která ho zajišťuje. Patří Foodtabu, import ho nemění.';
comment on column public.rezervace.misto_konani_text is
  'Upřesnění místa konání („Zámecký sál"). U jine povinné, u cateringu a stánku '
  'nepovinné, na pobočce prázdné.';


-- ---------------------------------------------------------------------
-- 2. ULOŽENÍ — nové klíče misto_konani, misto_konani_text
--
-- Opis z 20261027100000. Změny: v_druh / v_misto / v_misto_text spočítané
-- jednou před zápisem, druh i místo se zapisují z nich. Nic jiného.
-- ---------------------------------------------------------------------

create or replace function public.rezervace_ulozit(
  p_tenant    uuid,
  p_rezervace uuid,
  p_branch    uuid,
  p_udaje     jsonb
)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  -- Údaje, které u importované rezervace patří zdroji.
  c_zdrojove constant text[] := array['stav', 'datum', 'od', 'do', 'pocet_osob',
                                      'jmeno_hosta', 'telefon', 'email'];
  v_r       public.rezervace;
  v_nova    boolean := p_rezervace is null;
  v_tenant  uuid;
  v_branch  uuid;
  v_datum   date;
  v_od      time;
  v_do      time;
  v_zacatek timestamptz;
  v_konec   timestamptz;
  v_id      uuid;
  v_telefon text;
  v_email   text;
  v_klic    uuid;
  v_druh    text;
  v_misto   text;
  v_misto_text text;

begin
  if p_udaje is null or jsonb_typeof(p_udaje) <> 'object' then
    raise exception 'Chybí údaje rezervace.' using errcode = 'check_violation';
  end if;

  if v_nova then
    if p_branch is null or not app.has_access(p_tenant, 'rezervace.manage', p_branch) then
      raise exception 'Na téhle pobočce rezervace zapisovat nemůžete.'
        using errcode = 'insufficient_privilege';
    end if;
    v_tenant := p_tenant;
    v_branch := p_branch;

    -- Číslo odeslání. Totéž odeslání podruhé vrátí rezervaci z prvního —
    -- řeší to `on conflict` u zápisu níž, JEDINÉ místo (i pro dvě
    -- odeslání naráz). Právo se ptá PRVNÍ (výš), takže kdo ho nemá, se
    -- nedozví, že číslo existuje.
    if nullif(btrim(p_udaje ->> 'klic'), '') is not null then
      begin
        v_klic := btrim(p_udaje ->> 'klic')::uuid;
      exception when invalid_text_representation then
        raise exception 'Číslo odeslání nemá správný tvar.' using errcode = 'check_violation';
      end;
    end if;
  else
    select * into v_r from public.rezervace
     where id = p_rezervace and tenant_id = p_tenant
       for update;
    if not found or not app.has_access(v_r.tenant_id, 'rezervace.manage', v_r.branch_id) then
      raise exception 'Tuhle rezervaci upravit nemůžete.'
        using errcode = 'insufficient_privilege';
    end if;
    v_tenant := v_r.tenant_id;
    -- Jiná pobočka z formuláře se nezahodí potichu: spoušť ji odmítne.
    v_branch := coalesce(p_branch, v_r.branch_id);

    if v_r.zdroj <> 'rucne' and p_udaje ?| c_zdrojove then
      raise exception 'Čas, počet osob, stav, jméno a kontakt se u rezervace z rezervačního systému mění tam, ne ve Foodtabu.'
        using errcode = 'check_violation';
    end if;
  end if;

  -- Čas: u nové povinný, u úpravy jen když přišel.
  if v_nova or p_udaje ? 'datum' or p_udaje ? 'od' or p_udaje ? 'do' then
    v_datum := app.rezervace_datum(p_udaje ->> 'datum');
    v_od    := app.rezervace_hodina(p_udaje ->> 'od');
    v_do    := app.rezervace_hodina(p_udaje ->> 'do');
    if v_datum is null or v_od is null then
      raise exception 'Vyplňte datum a čas začátku.' using errcode = 'check_violation';
    end if;
    v_zacatek := app.rezervace_okamzik(v_branch, v_datum, v_od);
    if v_do is not null then
      v_konec := app.rezervace_okamzik(v_branch, v_datum + case when v_do <= v_od then 1 else 0 end, v_do);
    end if;
  else
    v_zacatek := v_r.zacatek;
    v_konec   := v_r.konec;
  end if;

  -- Druh a místo konání (20261206100000). Místo patří Foodtabu, i u
  -- rezervace z rezervačního systému — jako druh nebo prostor. Klíč, který
  -- nepřišel, se u úpravy nemění.
  v_druh := case when v_nova or p_udaje ? 'druh'
                 then coalesce(nullif(btrim(p_udaje ->> 'druh'), ''), 'rezervace')
                 else v_r.druh end;
  v_misto := case when v_nova or p_udaje ? 'misto_konani'
                  then coalesce(nullif(btrim(p_udaje ->> 'misto_konani'), ''), 'pobocka')
                  else v_r.misto_konani end;
  v_misto_text := case when v_nova or p_udaje ? 'misto_konani_text'
                       then coalesce(btrim(p_udaje ->> 'misto_konani_text'), '')
                       else v_r.misto_konani_text end;
  -- Rezervace je vždycky na pobočce. Z akce s cateringem udělaná rezervace
  -- místo ztratí (formulář u rezervace pole nenabízí); v auditu zůstane.
  if v_druh <> 'akce' then
    v_misto := 'pobocka';
  end if;
  -- Na pobočce se místo nepíše: text, který zůstal z „Jiné…", by jinak
  -- visel neviditelně a vrátil se při přepnutí zpátky.
  if v_misto = 'pobocka' then
    v_misto_text := '';
  end if;
  -- Česká hláška dřív, než zápis odmítne omezení na tabulce.
  if v_misto not in ('pobocka', 'catering', 'stanek', 'jine') then
    raise exception 'Neznámé místo konání akce.' using errcode = 'check_violation';
  end if;
  if v_misto = 'jine' and v_misto_text = '' then
    raise exception 'Napište, kde se akce koná.' using errcode = 'check_violation';
  end if;
  if char_length(v_misto_text) > 120 then
    raise exception 'Místo konání je delší než 120 znaků.' using errcode = 'check_violation';
  end if;

  if v_nova then
    insert into public.rezervace (
      tenant_id, branch_id, druh, stav, nazev, jmeno_hosta, zacatek, konec, den,
      pocet_osob, prostor, typ_akce, menu, zaloha_hosta_haleru, zaloha_hosta_stav,
      zdroj, klic_odeslani, vytvoril, misto_konani, misto_konani_text
    ) values (
      v_tenant, v_branch,
      v_druh,
      coalesce(nullif(btrim(p_udaje ->> 'stav'), ''), 'potvrzeno'),
      coalesce(btrim(p_udaje ->> 'nazev'), ''),
      coalesce(btrim(p_udaje ->> 'jmeno_hosta'), ''),
      v_zacatek, v_konec,
      -- `den` dopočítá spoušť; tady jen aby prošlo `not null`.
      app.business_date(v_branch, v_zacatek),
      app.rezervace_cele_cislo(p_udaje ->> 'pocet_osob', 'počet osob'),
      coalesce(btrim(p_udaje ->> 'prostor'), ''),
      coalesce(btrim(p_udaje ->> 'typ_akce'), ''),
      coalesce(btrim(p_udaje ->> 'menu'), ''),
      app.rezervace_cele_cislo(p_udaje ->> 'zaloha_hosta_haleru', 'záloha'),
      coalesce(nullif(btrim(p_udaje ->> 'zaloha_hosta_stav'), ''), 'zadna'),
      'rucne',
      v_klic,
      app.muj_employee(v_tenant),
      v_misto,
      v_misto_text
    )
    on conflict (tenant_id, klic_odeslani) where klic_odeslani is not null do nothing
    returning id into v_id;

    -- Totéž číslo už je zapsané (dvojí ťuknutí, opakování po výpadku,
    -- nebo dvě odeslání naráz): vrátí se ta první rezervace. Číslo jiné
    -- pobočky se nevrací — to je chyba, ne opakování.
    if v_id is null then
      select r.id into v_id from public.rezervace r
       where r.tenant_id = v_tenant and r.klic_odeslani = v_klic and r.branch_id = v_branch;
      if v_id is null then
        raise exception 'Číslo odeslání patří jiné rezervaci.' using errcode = 'check_violation';
      end if;
      return v_id;
    end if;
  else
    update public.rezervace r set
      branch_id           = v_branch,
      druh                = v_druh,
      stav                = case when p_udaje ? 'stav' then coalesce(nullif(btrim(p_udaje ->> 'stav'), ''), r.stav) else r.stav end,
      nazev               = case when p_udaje ? 'nazev' then coalesce(btrim(p_udaje ->> 'nazev'), '') else r.nazev end,
      jmeno_hosta         = case when p_udaje ? 'jmeno_hosta' then coalesce(btrim(p_udaje ->> 'jmeno_hosta'), '') else r.jmeno_hosta end,
      zacatek             = v_zacatek,
      konec               = v_konec,
      pocet_osob          = case when p_udaje ? 'pocet_osob' then app.rezervace_cele_cislo(p_udaje ->> 'pocet_osob', 'počet osob') else r.pocet_osob end,
      prostor             = case when p_udaje ? 'prostor' then coalesce(btrim(p_udaje ->> 'prostor'), '') else r.prostor end,
      typ_akce            = case when p_udaje ? 'typ_akce' then coalesce(btrim(p_udaje ->> 'typ_akce'), '') else r.typ_akce end,
      menu                = case when p_udaje ? 'menu' then coalesce(btrim(p_udaje ->> 'menu'), '') else r.menu end,
      zaloha_hosta_haleru = case when p_udaje ? 'zaloha_hosta_haleru' then app.rezervace_cele_cislo(p_udaje ->> 'zaloha_hosta_haleru', 'záloha') else r.zaloha_hosta_haleru end,
      zaloha_hosta_stav   = case when p_udaje ? 'zaloha_hosta_stav' then coalesce(nullif(btrim(p_udaje ->> 'zaloha_hosta_stav'), ''), 'zadna') else r.zaloha_hosta_stav end,
      misto_konani        = v_misto,
      misto_konani_text   = v_misto_text
     where r.id = v_r.id
    returning r.id into v_id;
  end if;

  -- Kontakt (jen ruční rezervace — u importované sem nedojde, viz výš).
  -- Co nepřišlo, zůstává: úprava e-mailu nesmaže telefon.
  if p_udaje ? 'telefon' or p_udaje ? 'email' then
    select k.telefon, k.email into v_telefon, v_email
      from public.rezervace_kontakty k where k.rezervace_id = v_id;
    if p_udaje ? 'telefon' then
      v_telefon := coalesce(btrim(p_udaje ->> 'telefon'), '');
    end if;
    if p_udaje ? 'email' then
      v_email := lower(coalesce(btrim(p_udaje ->> 'email'), ''));
    end if;
    v_telefon := coalesce(v_telefon, '');
    v_email   := coalesce(v_email, '');
    if v_telefon = '' and v_email = '' then
      delete from public.rezervace_kontakty where rezervace_id = v_id;
    else
      insert into public.rezervace_kontakty (rezervace_id, tenant_id, branch_id, telefon, email)
      values (v_id, v_tenant, v_branch, v_telefon, v_email)
      on conflict (rezervace_id) do update
        set telefon = excluded.telefon, email = excluded.email, zmeneno_kdy = now();
    end if;
  end if;

  return v_id;
end $$;

comment on function public.rezervace_ulozit(uuid, uuid, uuid, jsonb) is
  'Založí ruční rezervaci (p_rezervace null) nebo upraví existující. U '
  'importované odmítne údaje, které patří zdroji. rezervace.manage na pobočce. '
  'Místo konání akce (misto_konani, misto_konani_text) od 20261206100000.';

revoke all on function public.rezervace_ulozit(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.rezervace_ulozit(uuid, uuid, uuid, jsonb) to authenticated;


-- ---------------------------------------------------------------------
-- 3. UPOZORNĚNÍ — změna místa konání akce a místo v těle
--
-- Opis z 20261106100000. Tělo: dva klíče navíc, jen mimo pobočku.
-- Spoušť: nová položka „co se změnilo" `misto` u akce (ve větvi změn
-- akce za menu). Podmínka spouště: místo konání v obou n-ticích — bez
-- toho by změna JEN místa spoušť vůbec nespustila.
-- ---------------------------------------------------------------------

create or replace function app.rezervace_upozorneni_telo(
  p_r     public.rezervace,
  p_nazev text,
  p_zmeny text[]
)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'rezervace_id',  p_r.id,
    'den',           p_r.den,
    'cas',           to_char(p_r.zacatek at time zone app.zona_pobocky(p_r.branch_id), 'HH24:MI'),
    'osob',          p_r.pocet_osob,
    'nazev',         nullif(btrim(p_nazev), ''),
    'pobocka',       b.name,
    'pobocka_slug',  b.slug,
    -- Místo konání akce mimo pobočku (20261206100000). Na pobočce klíče
    -- chybí — tělo je pak stejné jako dřív.
    'misto_konani',      nullif(p_r.misto_konani, 'pobocka'),
    'misto_konani_text', nullif(btrim(p_r.misto_konani_text), ''),
    'co_se_zmenilo', case when cardinality(p_zmeny) > 0 then to_jsonb(p_zmeny) end
  ))
    from public.branches b
   where b.id = p_r.branch_id
$$;

revoke all on function app.rezervace_upozorneni_telo(public.rezervace, text, text[]) from public, anon, authenticated;

create or replace function app.rezervace_upozornit()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_import boolean;
  v_dnes   date;
  v_druh   text;
  v_komu   text;
  v_zmeny  text[] := '{}';
  v_nazev  text;
  v_klic   text;
  v_telo   jsonb;
  v_ja     uuid := auth.uid();
  v_u      record;
  -- Změna druhu: druhé upozornění vybraným na rezervace.
  v_druh2  text;
  v_zmeny2 text[] := '{}';
begin
  -- Zápis ze synchronizace nebo importu: nový importovaný řádek, nebo
  -- úprava, při které import přepsal razítko `importovano_kdy`.
  v_import := case when tg_op = 'INSERT' then new.zdroj <> 'rucne'
                   else new.importovano_kdy is distinct from old.importovano_kdy end;

  -- Minulé provozní dny se nehlásí (dopisování historie).
  v_dnes := app.business_date(new.branch_id, now());
  if new.den < v_dnes and (tg_op = 'INSERT' or old.den < v_dnes) then
    return null;
  end if;

  -- Proběhlá a „nedorazili“: o hotové věci se nic nehlásí — ani to, že
  -- proběhla, ani pozdější úprava (doplněný počet hostů), ani změna druhu.
  if new.stav in ('dokonceno', 'nedostavil_se') then
    return null;
  end if;

  -- První den připojení rezervačního systému: první načtení projde celé
  -- okno dopředu a nic z toho není novinka — nová, zrušená ani změněná.
  -- Počítá se od prvního načítání připojení (Choice zapisuje každé do
  -- synchronizace_behy), a kde se nenačítá, protože data posílá systém
  -- sám (příjmové API), od založení připojení. NE od první rezervace
  -- připojení: ta může přijít až za týden a byla by skutečně nová.
  --
  -- Načítání se počítá, jen když právě běží, nebo když doběhlo a na zdroj
  -- se opravdu zeptalo (vyplněný počet nových — lib/rezervace-choice-sync.ts,
  -- `dokoncit`). Nepovedený pokus (neplatný klíč, plná fronta) kalendář
  -- neprošel: kdyby první den posunul, první skutečné načtení po opravě
  -- by ohlásilo celý kalendář jako nový.
  if v_import and new.pripojeni_id is not null and coalesce(
       (select min(s.zahajeno_kdy) from public.synchronizace_behy s
         where s.integrace_pripojeni_id = new.pripojeni_id
           and (s.stav = 'bezi' or (s.stav = 'hotovo' and s.pocet_novych_radku is not null))),
       (select p.vytvoreno_kdy from public.integrace_pripojeni p
         where p.id = new.pripojeni_id)
     ) > now() - interval '24 hours' then
    return null;
  end if;

  -- Nová = zapsaná teď, nebo posunutá z minulého dne na dnešek či dál
  -- (překlep v datu opravený na skutečný den o ní nikomu neřekl).
  if tg_op = 'INSERT' or old.den < v_dnes then
    if new.stav = 'zrusena' then
      return null;
    end if;
    v_druh := case when new.druh = 'akce' then 'akce.nova' else 'rezervace.nova' end;
    v_komu := case when new.druh = 'akce' then 'akce' else 'rezervace' end;
  elsif new.stav = 'zrusena' then
    -- Změny už zrušené nikoho nezajímají.
    if old.stav = 'zrusena' then
      return null;
    end if;
    -- Zrušení jde těm, kdo o ní věděli — podle druhu PŘED uložením, i když
    -- se druh změnil zároveň.
    v_druh := case when old.druh = 'akce' then 'akce.zrusena' else 'rezervace.zrusena' end;
    v_komu := case when old.druh = 'akce' then 'akce' else 'rezervace' end;
  elsif new.druh = 'akce' and old.druh <> 'akce' then
    -- Z rezervace je akce: kuchyni nová akce. Vybraní na rezervace s ní
    -- počítali jako s rezervací — dostanou „z rezervace je akce“ (níž);
    -- další změny a zrušení už jdou jen kuchyni.
    v_druh := 'akce.nova';
    v_komu := 'akce';
    v_druh2 := 'rezervace.zmenena';
    v_zmeny2 := array['druh'];
  elsif old.druh = 'akce' and new.druh <> 'akce' then
    -- Z akce je rezervace: kuchyně s akcí počítala, musí to vědět. Pod
    -- názvem, který měla jako akce. Vybraným na rezervace přijde jako
    -- nová rezervace (níž) — o akci nevěděli a zrušení pak dostanou oni.
    v_druh2 := 'rezervace.nova';
    v_zmeny := array['druh'];
    v_nazev := coalesce(nullif(btrim(old.nazev), ''), nullif(btrim(old.typ_akce), ''));
    v_druh := 'akce.zmenena';
    v_komu := 'akce';
  elsif new.druh = 'akce' then
    if new.den <> old.den then
      v_zmeny := v_zmeny || 'den'::text;
    elsif new.zacatek <> old.zacatek or new.konec is distinct from old.konec then
      v_zmeny := v_zmeny || 'cas'::text;
    end if;
    if new.pocet_osob is distinct from old.pocet_osob then
      v_zmeny := v_zmeny || 'osob'::text;
    end if;
    if new.prostor <> old.prostor then
      v_zmeny := v_zmeny || 'prostor'::text;
    end if;
    if new.menu <> old.menu then
      v_zmeny := v_zmeny || 'menu'::text;
    end if;
    -- Místo konání (20261206100000): z pobočky na catering, jiný stánek…
    if new.misto_konani <> old.misto_konani or new.misto_konani_text <> old.misto_konani_text then
      v_zmeny := v_zmeny || 'misto'::text;
    end if;
    if new.nazev <> old.nazev or new.typ_akce <> old.typ_akce then
      v_zmeny := v_zmeny || 'nazev'::text;
    end if;
    -- Potvrzení předběžné nebo obnovení zrušené. (Zrušení má větev výš,
    -- „proběhla“ a „nedorazili“ zastavila podmínka nahoře.)
    if new.stav <> old.stav then
      v_zmeny := v_zmeny || 'stav'::text;
    end if;
    if cardinality(v_zmeny) = 0 then
      return null;
    end if;
    v_druh := 'akce.zmenena';
    v_komu := 'akce';
  elsif old.stav = 'zrusena' then
    -- Obnovená zrušená rezervace (teď čeká nebo potvrzená — zrušení
    -- i hotové zastavily větve výš): vybraní dostali „zrušená“ a bez
    -- upozornění by s ní nepočítali.
    v_druh := 'rezervace.nova';
    v_komu := 'rezervace';
  else
    return null;
  end if;

  -- Nová z rezervačního systému se jen započítá; upozornění pošle jednou
  -- za pobočku a dávku odložená spoušť níž (app.rezervace_upozornit_davku).
  -- Jen `externi`: nový řádek ze souboru (csv) sem nedojde, zastaví ho
  -- jediná podmínka u spouště při vložení (`when (new.zdroj <> 'csv')`).
  -- Kdyby ho tu jistil i tenhle řádek, kontrola „import ze souboru nic“
  -- by nešla shodit. Data zdroje ručně měnit nejde, takže `externi` tu
  -- znamená načtení ze zdroje.
  if v_druh = 'rezervace.nova' and new.zdroj = 'externi' then
    v_klic := 'foodtab_rezervace.nove_' || replace(new.branch_id::text, '-', '');
    perform set_config(v_klic, jsonb_build_object(
      'pocet', coalesce((nullif(current_setting(v_klic, true), '')::jsonb ->> 'pocet')::integer, 0) + 1,
      'id',    new.id
    )::text, true);
    return null;
  end if;

  if v_komu = 'akce' and v_nazev is null then
    v_nazev := coalesce(nullif(btrim(new.nazev), ''), nullif(btrim(new.typ_akce), ''));
  end if;

  begin
    v_telo := app.rezervace_upozorneni_telo(new, v_nazev, v_zmeny);

    for v_u in
      select p.user_id
        from app.rezervace_prijemci(new.tenant_id, new.branch_id, v_komu) p
       where p.user_id is distinct from v_ja
    loop
      perform app.notifikovat(
        new.tenant_id, v_u.user_id, v_druh, v_telo, 'normal',
        new.branch_id, null, 'rezervace', new.id, v_druh || ':' || new.id
      );
    end loop;

    if v_druh2 is not null then
      v_telo := app.rezervace_upozorneni_telo(new, null, v_zmeny2);
      for v_u in
        select p.user_id
          from app.rezervace_prijemci(new.tenant_id, new.branch_id, 'rezervace') p
         where p.user_id is distinct from v_ja
      loop
        perform app.notifikovat(
          new.tenant_id, v_u.user_id, v_druh2, v_telo, 'normal',
          new.branch_id, null, 'rezervace', new.id, v_druh2 || ':' || new.id
        );
      end loop;
    end if;
  exception when others then
    raise warning 'Upozornění k rezervaci % se nepodařilo poslat: % %', new.id, sqlstate, sqlerrm;
  end;

  return null;
end $$;

revoke all on function app.rezervace_upozornit() from public, anon, authenticated;

comment on function app.rezervace_upozornit() is
  'Spoušť: upozornění vybraným lidem při nové, změněné a zrušené akci a při '
  'nové a zrušené rezervaci. Viz hlavička 20261106100000 a 20261206100000 (místo konání).';

drop trigger trg_rezervace_upozornit_zmena on public.rezervace;

create trigger trg_rezervace_upozornit_zmena
  after update on public.rezervace
  for each row
  when (
    (new.stav, new.druh, new.zacatek, new.konec, new.pocet_osob,
     new.prostor, new.menu, new.nazev, new.typ_akce,
     new.misto_konani, new.misto_konani_text)
      is distinct from
    (old.stav, old.druh, old.zacatek, old.konec, old.pocet_osob,
     old.prostor, old.menu, old.nazev, old.typ_akce,
     old.misto_konani, old.misto_konani_text)
    -- Import ze souboru nic nehlásí ani při změně; ruční úprava řádku
    -- z CSV (třeba „udělat z ní akci“) ano.
    and not (new.zdroj = 'csv' and new.importovano_kdy is distinct from old.importovano_kdy)
  )
  execute function app.rezervace_upozornit();


-- ---------------------------------------------------------------------
-- 4. RANNÍ SOUHRN — u akce mimo pobočku i místo konání
--
-- PŘEPISUJE app.rezervace_souhrn_dne (poslední opis 20261107100000).
-- Beze změny až na dva klíče u akce (`misto_konani`, `misto_konani_text`,
-- jen mimo pobočku) a dva sloupce ve výběru akcí. Počty hostů zůstávají
-- (otázka 319). Do push jde jen nadpis (čísla a časy) — místo ne.
-- ---------------------------------------------------------------------

create or replace function app.rezervace_souhrn_dne(
  p_ted    timestamptz default now(),
  p_tenant uuid        default null
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  c_od         constant time := time '08:00';
  c_do         constant time := time '16:00';
  -- Kolik akcí jedné pobočky jde do těla upozornění (počet `akci` je vždy celý).
  c_akci_max   constant integer := 20;
  v_t          record;
  v_b          record;
  v_u          record;
  v_zona       text;
  v_den        date;
  v_pobocka    jsonb;
  v_pobocky    jsonb;
  v_souhrn     jsonb;
  v_id         uuid;
  v_pob_firmy  integer;
  v_upo_firmy  integer;
  v_pobocek    integer := 0;
  v_upozorneni integer := 0;
  v_chyb       integer := 0;
begin
  delete from public.rezervace_souhrn_dne s
   where s.den < (p_ted at time zone 'UTC')::date - 90;

  for v_t in
    select t.id from public.tenants t
     where t.deleted_at is null
       and (p_tenant is null or t.id = p_tenant)
     order by t.id
  loop
    begin
      -- Pobočky téhle firmy, kterým právě začal čas souhrnu, a jejich čísla:
      -- { "<branch_id>": { pobocka, slug, den, rezervaci, hostu, bez_poctu, akci, akce[] } }
      v_pobocky := '{}'::jsonb;
      v_pob_firmy := 0;
      v_upo_firmy := 0;

      for v_b in
        select b.id, b.name, b.slug
          from public.branches b
         where b.tenant_id = v_t.id
           and b.active
           and b.deleted_at is null
         order by b.name, b.id
      loop
        v_zona := app.zona_pobocky(v_b.id);
        v_den  := app.business_date(v_b.id, p_ted);

        -- Hodina na zdi pobočky v JEJÍM provozním dni (CLAUDE.md, pravidla
        -- 10–11). Ve 2:00 po půlnoci je provozní den ještě včerejší a jeho
        -- okno skončilo v 16:00 — nic. Den, který začíná později než v osm,
        -- se pošle od svého začátku: do té doby je provozní den včerejší.
        if p_ted <  (v_den + c_od) at time zone v_zona
           or p_ted >= (v_den + c_do) at time zone v_zona then
          continue;
        end if;

        select jsonb_build_object(
                 'pobocka',   v_b.name,
                 'slug',      v_b.slug,
                 'den',       v_den,
                 -- Stejně jako souhrnDne (lib/rezervace-kalendar.ts) v kalendáři
                 -- a okénko hostů v Rozpisu: hosté rezervací I akcí.
                 'rezervaci', count(*) filter (where r.druh = 'rezervace'),
                 'akci',      count(*) filter (where r.druh = 'akce'),
                 'hostu',     coalesce(sum(r.pocet_osob), 0),
                 'bez_poctu', count(*) filter (where r.pocet_osob is null),
                 'akce',      coalesce((
                    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                             'cas',     to_char(a.zacatek at time zone v_zona, 'HH24:MI'),
                             'nazev',   coalesce(nullif(btrim(a.nazev), ''), nullif(btrim(a.typ_akce), ''), 'Akce'),
                             'osob',    a.pocet_osob,
                             'prostor', nullif(btrim(a.prostor), ''),
                             -- Stoly a přání hosta ze zdroje a kdo napsal prostor
                             -- (20261107100000). Místo do řádku skládá appka stejně
                             -- jako kalendář (lib/rezervace-misto.ts, popisSouhrnuDne).
                             'stoly',   nullif(btrim(a.misto_zdroje), ''),
                             'prani',   nullif(btrim(a.prani_zdroje), ''),
                             'prostor_ze_zdroje', a.prostor_ze_zdroje,
                             -- Místo konání mimo pobočku (20261206100000); na
                             -- pobočce klíče chybí a akce vypadá jako dřív.
                             'misto_konani',      nullif(a.misto_konani, 'pobocka'),
                             'misto_konani_text', nullif(btrim(a.misto_konani_text), '')
                           )) order by a.zacatek, a.id)
                      from (
                        select x.zacatek, x.id, x.nazev, x.typ_akce, x.pocet_osob, x.prostor,
                               x.misto_zdroje, x.prani_zdroje, x.prostor_ze_zdroje,
                               x.misto_konani, x.misto_konani_text
                          from public.rezervace x
                         where x.branch_id = v_b.id
                           and x.den       = v_den
                           and x.druh      = 'akce'
                           and x.stav not in ('zrusena', 'nedostavil_se')
                         order by x.zacatek, x.id
                         limit c_akci_max
                      ) a
                  ), '[]'::jsonb)
               )
          into v_pobocka
          from public.rezervace r
         where r.branch_id = v_b.id
           and r.den       = v_den
           -- pocitaSeDoHostu (lib/rezervace-typy.ts): zrušení a nedorazivší
           -- nepřijdou. Shodu hlídá scripts/upozorneni.test.mjs.
           and r.stav not in ('zrusena', 'nedostavil_se');

        insert into public.rezervace_souhrn_dne (tenant_id, branch_id, den, rezervaci, hostu, akci)
        values (v_t.id, v_b.id, v_den,
                (v_pobocka->>'rezervaci')::integer,
                (v_pobocka->>'hostu')::integer,
                (v_pobocka->>'akci')::integer)
        on conflict (branch_id, den) do nothing;

        -- Už vyhodnoceno dřívějším (nebo souběžným) během.
        if not found then
          continue;
        end if;

        v_pobocky := v_pobocky || jsonb_build_object(v_b.id::text, v_pobocka);
        v_pob_firmy := v_pob_firmy + 1;
      end loop;

      if v_pob_firmy > 0 then
        -- Komu z těch poboček souhrn chodí: vybraní (Rezervace → Upozornění),
        -- a kde nikdo vybraný není, všichni, kdo rezervace pobočky vidí.
        for v_u in
          select k.user_id, array_agg(distinct p.key order by p.key) as pobocky
            from jsonb_each(v_pobocky) p
           cross join lateral app.rezervace_prijemci(v_t.id, p.key::uuid, 'souhrn') k
           group by k.user_id
        loop
          select jsonb_agg(v_pobocky -> s.klic order by v_pobocky -> s.klic ->> 'pobocka', s.klic)
            into v_souhrn
            from unnest(v_u.pobocky) as s(klic);

          -- Na žádné z jeho poboček nic není → nic se neposílá (hlavička).
          if not exists (
            select 1 from jsonb_array_elements(v_souhrn) e
             where (e->>'rezervaci')::integer > 0 or (e->>'akci')::integer > 0
          ) then
            continue;
          end if;

          v_id := app.notifikovat(
            v_t.id,
            v_u.user_id,
            'rezervace.souhrn_dne',
            jsonb_build_object('den', v_souhrn -> 0 ->> 'den', 'souhrn', v_souhrn),
            'normal',
            case when cardinality(v_u.pobocky) = 1 then v_u.pobocky[1]::uuid end,
            null,
            'rezervace_souhrn',
            null,
            -- Klíč podle SADY poboček, bez dne: dnešní souhrn nahradí
            -- včerejší nepřečtený (a zruší jeho čekající push), ale souhrn
            -- pobočky v jiném pásmu, který přijde o hodinu později, ten
            -- první nesmaže.
            'rezervace.souhrn_dne:' || md5(array_to_string(v_u.pobocky, ','))
          );

          if v_id is not null then
            v_upo_firmy := v_upo_firmy + 1;
          end if;
        end loop;
      end if;

      v_pobocek := v_pobocek + v_pob_firmy;
      v_upozorneni := v_upozorneni + v_upo_firmy;
    exception when others then
      v_chyb := v_chyb + 1;
      raise warning 'Ranní souhrn rezervací firmy % selhal: % %', v_t.id, sqlstate, sqlerrm;
    end;
  end loop;

  return jsonb_build_object('pobocek', v_pobocek, 'upozorneni', v_upozorneni, 'chyb', v_chyb);
end $$;

revoke all on function app.rezervace_souhrn_dne(timestamptz, uuid) from public, anon, authenticated, service_role;
