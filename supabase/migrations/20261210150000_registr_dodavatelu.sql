-- =====================================================================
-- Finance Fáze 0, krok 6: jeden registr dodavatelů
-- =====================================================================
--
-- Zadání: docs/finance-faze0-zadani.md, oddíl 3, Krok 6 (zkouška 7).
-- Scénář: supabase/tests/krok116_scenar.sql.
--
-- PROČ: Kontakty a „dodavatelé" ve Fakturách byly dva registry. Kontakty
-- (20261003110000) zůstaly prázdné, protože faktury žily v oddělené
-- databázi — od 20261018100000 to neplatí. Faktury nesou dodavatele jen
-- jako text, takže každý zápis názvu (MAKRO … CR / ČR / s adresou) je
-- samostatný „dodavatel".
--
-- CO PŘIDÁVÁ (jen přidává — existující sloupce, CHECK, granty, politiky
-- a funkce se nemění; ostrá data se nepřepisují):
--
--   1. REGISTR = tabulka kontakty (dodavatel = kontakt s je_dodavatel).
--      Kontakty, Zakázky, Objednávky a Jiné platby na ni už odkazují —
--      druhá tabulka by udělala zase dva registry. Přibývá:
--        * unique (tenant_id, id) — cíl složeného cizího klíče z faktury.
--          Nad existujícími sloupci, ale nemůže spadnout: id je primární
--          klíč (zkouška 11);
--        * unikátní IČO DODAVATELE (normalizované, platné) mezi
--          nesmazanými dodavateli. Kontakt, který není dodavatel, dál
--          může mít IČO kohokoli (pobočka dodavatele jako odběratel…).
--          Před založením se ověří, že by na datech prošel — jinak
--          migrace spadne s hláškou, nic se nezapíše (otázka 200);
--        * spoušť: IČO vlastní firmy (tenants.ico) jako IČO dodavatele
--          nejde zapsat (otázky 103, 110) a kontakt nejde přesunout do
--          jiné firmy ani mu změnit id (jinak by ho správce Faktur — a už
--          dřív správce Financí — s vlastní druhou firmou odnesl i s tím,
--          co na něj ve firmě odkazuje); totéž pro kontaktní osoby
--          (kontakty_osoby — díra starší než krok 6, správa Financí);
--        * čtení i pro „Vidět přijaté faktury" (faktury.read) za celou
--          firmu a pro Nákup („Vidět objednávky a sklad", purchasing.read
--          — audit nakup/page.tsx:117), zápis i pro „Zadávat, schvalovat
--          a mazat faktury" (faktury.manage) za celou firmu — jen u čistých
--          dodavatelů (ne odběratel ani partner). Politiky finance.*
--          zůstávají beze změny.
--   2. dodavatel_aliasy — normalizované názvy (stejná normalizace jako
--      krok 5) patřící dodavateli. Jeden název = jeden dodavatel ve firmě.
--   3. dodavatel_slouceni — záznam každého potvrzeného sloučení (kdo,
--      kdy, které názvy, kolik faktur), podle něj jde přesně vrátit.
--   4. faktury.dodavatel_id (odkaz do registru) a faktury.dodavatel_slouceni
--      (kterým sloučením odkaz vznikl — návrat podle něj vrátí přesně ty
--      faktury, i ty, které se k dodavateli přiřadily samy podle názvu
--      až po sloučení). Oba nullable, složené cizí klíče (tenant_id, …),
--      takže řádek cizí firmy nejde nastavit ani klíčem služby.
--      Přihlášenému je spoušť při vložení vynuluje, UPDATE nemá.
--   5. Návrhy sloučení (jen čtení), potvrzení a návrat — security
--      definer RPC s vlastním filtrem firmy a právem.
--   6. Nová faktura se k dodavateli přiřadí sama JEN podle názvu, který
--      už člověk jednou potvrdil (alias), a jen když tomu IČO na dokladu
--      neodporuje (otázka 201): doklad bez IČO, IČO dodavatele, nebo
--      IČO, pod kterým člověk ten název potvrdil — nikdy IČO firmy.
--   7. IČO se novému dodavateli zapíše jen u nesporného IČO, jen tam, kde
--      člověk nevybíral mezi dodavateli skupiny, a jen když firma má
--      platné vlastní IČO (otázka 206). Jinak dodavatel vznikne
--      bez IČO a IČO zůstane jen v potvrzené dvojici název + IČO
--      (sloučení). Pojistka tak nezávisí na tom, jestli je tenants.ico
--      vyplněné: IČO firmy přečtené jako IČO dodavatele bývá sporné (víc
--      různých názvů), a když IČO firmy chybí, nepozná se vůbec.
--
-- CO SE SCHVÁLNĚ NEDĚLÁ (ať to nikdo „nedoplní"):
--   * Text faktury (dodavatel, dodavatel_ico) se NIKDY nepřepisuje —
--     převod jde vrátit do staré databáze (lib/faktury-prevod.ts,
--     MAPA_SLOUPCU) a porovnání převodu kontroluje text.
--   * Žádné hromadné přiřazení existujících faktur při migraci. Registr
--     je v ostré DB prázdný; přiřazení jsou jen návrhy, potvrzuje člověk.
--   * Bez shody IČO se nic nesloučí samo: návrh podle názvu spojuje jen
--      doklady s TÝMŽ normalizovaným názvem; různé názvy bez IČO zůstanou
--      různí dodavatelé. Vlastní IČO firmy nikdy neslouží jako klíč.
--      Sporné IČO (pod ním víc různých názvů — stejná definice jako
--      krok 5, app.dodavatel_ico_sporne) se navrhne jen s upozorněním,
--      jeho názvy nejsou předvybrané a do Kontaktů se nezapíše. U sporného
--      IČO — a všude, kde ke skupině patří víc dodavatelů bez jistého
--      cíle — databáze dodavatele NEVYBÍRÁ: člověk vybere jednoho
--      z dodavatelů, kteří ke skupině patří, nebo založí nového (otázky
--      207, 211); potvrzení bez výběru odmítne. Pořadí sloučení nic
--      neurčuje (omyl mohl být sloučený první).
--   * Výchozí kategorie z kroku 5 (dodavatel_kategorie) se nepřevádí —
--      registr ji čte podle klíče (lib/dodavatel-registr.ts).
--   * IBAN v registru zatím není (rozhodnutí 5: do audit_log nesmí; až
--      přibude, bude to samostatná tabulka s auditem bez čísla).
--   * Ruční volba LIBOVOLNÉHO dodavatele z Kontaktů zatím není (otázka
--      203) — vybrat jde jen mezi dodavateli, kteří ke skupině patří
--      (stejné IČO v Kontaktech, nevrácené sloučení téže skupiny, u názvu
--      ten, komu název patří — app.registr_kandidati_skupiny), nebo
--      založit nového.
--
-- Pořadí spouští na public.faktury při vložení (podle abecedy):
--   trg_faktury_brana              — přidělí id, hlídá stav převodu;
--   trg_faktury_dodavatel_hlida    — NOVÁ: přihlášenému vynuluje odkaz;
--   trg_faktury_dodavatel_registr  — NOVÁ: přiřazení podle potvrzeného názvu;
--   trg_faktury_hlida_uhradu, trg_faktury_kategorie_hlida,
--   trg_faktury_kategorie_navrh, trg_faktury_oznacit_duplicitu.
--
-- Zámky (pořadí z kroku 2): nejdřív zámek registru firmy, potom
-- advisory zámky faktur podle hashe, nakonec řádky (kontakt, aliasy,
-- faktury).


-- ---------------------------------------------------------------------
-- 1. Kontakty jako registr dodavatelů
-- ---------------------------------------------------------------------

-- Cíl složených cizích klíčů (faktura, alias, sloučení → kontakt TÉŽE
-- firmy). Nemůže spadnout: id je primární klíč.
alter table public.kontakty add constraint kontakty_firma_id unique (tenant_id, id);

-- ROZHODNOUT (otázka 200): unikátní IČO dodavatele. Původní migrace
-- kontaktů (20261003110000) nechala IČO záměrně neunikátní (centrála
-- a provozovna dodavatele jako dva kontakty); registr potřebuje jedno
-- IČO = jeden dodavatel, a proto unikátnost jen mezi DODAVATELI —
-- odběratel nebo partner se stejným IČO dál projde. Kontakty byly
-- v ostré DB při auditu (19.–25. 11.) prázdné; kdyby mezitím vznikli
-- dva dodavatelé se stejným IČO, migrace se zastaví s touhle hláškou
-- a nic se nezapíše — je potřeba jednoho z nich v Kontaktech smazat
-- nebo mu zrušit roli dodavatele a nasadit znovu. Na ostrých datech to
-- ověřené NENÍ (krok nesmí do ostré DB): před db push pustit jen čtecí
-- dotaz z bloku níž (select … having count(*) > 1) — když něco najde,
-- nejdřív Kontakty srovnat, jinak se nasazení zastaví tady a migrace
-- za ní (kroky 7–9) počkají.
do $$
declare
  v_pocet integer;
begin
  select count(*) into v_pocet
    from (select k.tenant_id, app.dodavatel_normalizovat_ico(k.ico)
            from public.kontakty k
           where k.je_dodavatel and k.deleted_at is null
             and app.dodavatel_normalizovat_ico(k.ico) is not null
           group by 1, 2
          having count(*) > 1) x;
  if v_pocet > 0 then
    raise exception 'Krok 6 (registr dodavatelů) nejde nasadit: v Kontaktech je % IČO, pod kterým je víc dodavatelů. Nejdřív je v Kontaktech srovnejte.', v_pocet;
  end if;
end $$;

-- Jeden dodavatel na IČO ve firmě (IČO bez mezer, předpony CZ a s platnou
-- kontrolní číslicí — app.dodavatel_normalizovat_ico z kroku 5). Neplatné
-- nebo prázdné IČO = NULL, takových dodavatelů může být víc (bez IČO jsou
-- běžní). Smazaný kontakt IČO uvolní.
create unique index kontakty_dodavatel_ico
  on public.kontakty (tenant_id, app.dodavatel_normalizovat_ico(ico))
  where je_dodavatel and deleted_at is null;

-- Kontakt nejde přesunout do jiné firmy ani mu změnit id — nikomu (vzor
-- app.faktury_brana). Politika kontakty_registr_uprava (a starší
-- kontakty_write) to jinak dovolí každému, kdo má správu i ve své druhé
-- firmě: USING projde přes starou firmu, WITH CHECK přes novou, a kontakt
-- by odešel i s adresou a poznámkou, zatímco objednávky, zakázky a Jiné
-- platby staré firmy by na něj dál odkazovaly (jejich cizí klíč vede jen
-- na id).
--
-- IČO vlastní firmy jako IČO dodavatele nejde zapsat (AI ho z dokladu
-- občas přečte místo dodavatelova). Hlídá se jen u dodavatele a jen
-- u platného IČO firmy (neplatné tenants.ico = prázdné — pak IČO
-- dodavateli nezapíše ani potvrzení sloučení, viz app.potvrdit_…).
-- Security definer: tenants.ico čte i za přihlášeného; firmu bere
-- z řádku.
create function app.kontakty_dodavatel_hlida()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id) then
    raise exception 'Kontakt nejde přesunout do jiné firmy ani mu změnit id.'
      using errcode = 'insufficient_privilege';
  end if;
  if new.je_dodavatel
     and app.dodavatel_normalizovat_ico(new.ico) is not null
     and app.dodavatel_normalizovat_ico(new.ico) = app.dodavatel_ico_firmy(new.tenant_id) then
    raise exception 'IČO vaší firmy nejde zapsat jako IČO dodavatele.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;

revoke all on function app.kontakty_dodavatel_hlida() from public, anon, authenticated, service_role;

create trigger trg_kontakty_dodavatel_hlida
  before insert or update of ico, je_dodavatel, tenant_id, id on public.kontakty
  for each row execute function app.kontakty_dodavatel_hlida();

-- Totéž pro kontaktní osoby (díra starší než krok 6, 20261003110000):
-- politika kontakty_osoby_write pustí úpravu každému se správou Financí
-- ve staré i nové firmě a app.hlida_firmu_kontaktu ověří jen to, že nový
-- kontakt patří nové firmě. Osoba (jméno, telefon, e-mail) by tak odešla
-- s kontaktem své druhé firmy a audit by ji zapsal pod tu druhou. Osobu
-- jde dál přesunout k jinému kontaktu TÉŽE firmy; firmu ani id ne.
-- Funkci nic nečte — stačí práva volajícího.
create function app.kontakty_osoby_nepresouvat()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.tenant_id is distinct from old.tenant_id then
    raise exception 'Kontaktní osobu nejde přesunout do jiné firmy ani jí změnit id.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;

revoke all on function app.kontakty_osoby_nepresouvat() from public, anon, authenticated, service_role;

create trigger trg_kontakty_osoby_nepresouvat
  before update of tenant_id, id on public.kontakty_osoby
  for each row execute function app.kontakty_osoby_nepresouvat();

-- Čtení a zápis registru i pro Faktury a Nákup. Politiky kontakty_read
-- a kontakty_write (finance.*) zůstávají; nové se k nim přičítají (OR)
-- a pouštějí JEN DODAVATELE (je_dodavatel) — odběratelé a partneři
-- zůstávají jen pro Finance:
--   * faktury.read / faktury.manage jen ZA CELOU FIRMU (jako faktury);
--     zapsat a upravit jde jen ČISTÉHO dodavatele (ne zároveň odběratele
--     ani partnera — ty čtou Zakázky a Jiné platby a mění je jen
--     Finance); dodavatele, kterého zapíše nebo upraví, nemůže přepnout
--     na „není dodavatel" ani mu přidat jinou roli (with check);
--   * purchasing.read stejně jako finance.read v kontakty_read
--     (app.can_read_scoped s pobočkou NULL — kontakt pobočku nemá; Nákup
--     na pobočce potřebuje seznam dodavatelů k objednávce).
-- Tabulkové granty kontaktů se nemění (select, insert, update; delete
-- odebraný v 20261006120000 — mazání je jen označení).
create policy kontakty_registr_cteni_faktury on public.kontakty for select to authenticated
  using (je_dodavatel and tenant_id in (select app.firmy_s_pristupem('faktury.read')));
create policy kontakty_registr_cteni_nakup on public.kontakty for select to authenticated
  using (je_dodavatel and app.can_read_scoped(tenant_id, 'purchasing.read', null));
create policy kontakty_registr_vlozeni on public.kontakty for insert to authenticated
  with check (je_dodavatel and not je_odberatel and not je_partner
              and tenant_id in (select app.firmy_s_pristupem('faktury.manage')));
create policy kontakty_registr_uprava on public.kontakty for update to authenticated
  using (je_dodavatel and not je_odberatel and not je_partner
         and tenant_id in (select app.firmy_s_pristupem('faktury.manage')))
  with check (je_dodavatel and not je_odberatel and not je_partner
              and tenant_id in (select app.firmy_s_pristupem('faktury.manage')));


-- ---------------------------------------------------------------------
-- 2. Sloučení (záznam pro návrat) a aliasy názvů
-- ---------------------------------------------------------------------
--   skupina          'ico:12345678' nebo 'nazev:…' (app.registr_skupina);
--   nazvy            potvrzené normalizované názvy ('' = doklady bez
--                    čitelného názvu pod tímto IČO);
--   kontakt_zalozen  dodavatel vznikl tímhle sloučením (návrat ho označí
--                    jako smazaný, když už na něj nic neodkazuje);
--   oddeleno         člověk měl na výběr dodavatele, kteří ke skupině už
--                    patřili, a místo nich založil nového (p_novy) — jen
--                    záznam pro přehled Návrhů; cíl ani nabídku dodavatelů
--                    neurčuje.
-- ROZHODNOUT (otázka 210): oddělení nic neurčuje. Kdyby určovalo (cíl ze
-- sloučení jen bez oddělených, nebo nabídka bez oddělených), záleželo by
-- na pořadí sloučení: omyl sloučený jako první by zůstal cílem a hlavní
-- dodavatel založený místo něj by z nabídky vypadl (3. kolo kontroly).

create table public.dodavatel_slouceni (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  kontakt_id      uuid not null,
  kontakt_zalozen boolean not null,
  oddeleno        boolean not null default false,
  skupina         text not null check (char_length(skupina) <= 310
                                       and skupina ~ '^(ico:[0-9]{8}|nazev:[a-z0-9]+( [a-z0-9]+)*)$'),
  nazvy           text[] not null check (cardinality(nazvy) between 1 and 500),
  faktur          integer not null check (faktur >= 0),
  potvrdil        uuid references public.profiles(user_id) on delete set null,
  potvrzeno_kdy   timestamptz not null default now(),
  vratil          uuid references public.profiles(user_id) on delete set null,
  vraceno_kdy     timestamptz,
  constraint dodavatel_slouceni_firma_id unique (tenant_id, id),
  constraint dodavatel_slouceni_kontakt_fk foreign key (tenant_id, kontakt_id)
    references public.kontakty (tenant_id, id)
);

comment on table public.dodavatel_slouceni is
  'Potvrzená sloučení názvů dodavatele z Faktur do registru (Finance Fáze 0, krok 6). '
  'Zapisuje jen app.potvrdit_slouceni_dodavatelu, vrací app.vratit_slouceni_dodavatelu.';

create index dodavatel_slouceni_kontakt on public.dodavatel_slouceni (tenant_id, kontakt_id);

create table public.dodavatel_aliasy (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  kontakt_id    uuid not null,
  alias         text not null check (char_length(alias) <= 300 and alias ~ '^[a-z0-9]+( [a-z0-9]+)*$'),
  slouceni_id   uuid not null,
  vytvoreno_kdy timestamptz not null default now(),
  constraint dodavatel_aliasy_alias unique (tenant_id, alias),
  constraint dodavatel_aliasy_kontakt_fk foreign key (tenant_id, kontakt_id)
    references public.kontakty (tenant_id, id),
  constraint dodavatel_aliasy_slouceni_fk foreign key (tenant_id, slouceni_id)
    references public.dodavatel_slouceni (tenant_id, id)
);

comment on table public.dodavatel_aliasy is
  'Potvrzené názvy dodavatele (normalizované jako app.dodavatel_normalizovat_nazev). '
  'Jeden název patří ve firmě jednomu dodavateli. Zapisuje jen potvrzení sloučení.';

create index dodavatel_aliasy_kontakt on public.dodavatel_aliasy (tenant_id, kontakt_id);
create index dodavatel_aliasy_slouceni on public.dodavatel_aliasy (tenant_id, slouceni_id);

alter table public.dodavatel_slouceni enable row level security;
alter table public.dodavatel_aliasy enable row level security;

-- Čtení jako faktury (za celou firmu); názvy i pro Finance (vidí
-- Kontakty). Zápis jen RPC — přihlášený ani služba grant na zápis nemají.
create policy dodavatel_slouceni_select on public.dodavatel_slouceni for select to authenticated
  using (tenant_id in (select app.firmy_s_pristupem('faktury.read')));
create policy dodavatel_aliasy_select on public.dodavatel_aliasy for select to authenticated
  using (tenant_id in (select app.firmy_s_pristupem('faktury.read'))
         or app.can_read_scoped(tenant_id, 'finance.read', null));

revoke all on public.dodavatel_slouceni from anon, authenticated;
grant select on public.dodavatel_slouceni to authenticated;
revoke all on public.dodavatel_slouceni from service_role;
grant select on public.dodavatel_slouceni to service_role;
revoke all on public.dodavatel_aliasy from anon, authenticated;
grant select on public.dodavatel_aliasy to authenticated;
revoke all on public.dodavatel_aliasy from service_role;
grant select on public.dodavatel_aliasy to service_role;

create trigger trg_audit_dodavatel_slouceni
  after insert or update or delete on public.dodavatel_slouceni
  for each row execute function app.audit_zmenu('dodavatel_slouceni');
create trigger trg_audit_dodavatel_aliasy
  after insert or update or delete on public.dodavatel_aliasy
  for each row execute function app.audit_zmenu('dodavatel_alias');


-- ---------------------------------------------------------------------
-- 3. Odkaz z faktury do registru
-- ---------------------------------------------------------------------
-- Nullable, bez výchozí hodnoty a bez CHECK — existující řádky, příjem
-- z e-mailu i převod zůstávají beze změny (zkouška 11). NULL = faktura
-- zatím nepřiřazená (seskupuje se podle textu jako dřív).

alter table public.faktury add column dodavatel_id uuid;
alter table public.faktury add column dodavatel_slouceni uuid;

comment on column public.faktury.dodavatel_id is
  'Dodavatel v registru (kontakty). Nastavuje jen potvrzení sloučení a přiřazení podle '
  'potvrzeného názvu při vložení; text dodavatel/dodavatel_ico se nemění.';
comment on column public.faktury.dodavatel_slouceni is
  'Kterým sloučením odkaz na dodavatele vznikl — návrat sloučení podle něj vrátí přesně tyhle faktury.';

alter table public.faktury add constraint faktury_dodavatel_fk
  foreign key (tenant_id, dodavatel_id) references public.kontakty (tenant_id, id);
alter table public.faktury add constraint faktury_dodavatel_slouceni_fk
  foreign key (tenant_id, dodavatel_slouceni) references public.dodavatel_slouceni (tenant_id, id);

create index faktury_dodavatel_id on public.faktury (tenant_id, dodavatel_id) where dodavatel_id is not null;
create index faktury_dodavatel_slouceni on public.faktury (tenant_id, dodavatel_slouceni)
  where dodavatel_slouceni is not null;

-- Přihlášený má na faktury tabulkový INSERT (formulář „Nová faktura") —
-- grant se nezužuje (zkouška 11, vzor kroku 5). Spoušť mu oba sloupce
-- z jeho řádku vynuluje; UPDATE těch sloupců nemá (sloupcový grant).
-- Security invoker: rozhoduje role volajícího (current_user).
create function app.faktury_dodavatel_hlida()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.dodavatel_id := null;
    new.dodavatel_slouceni := null;
  end if;
  return new;
end
$$;

revoke all on function app.faktury_dodavatel_hlida() from public, anon, authenticated, service_role;

create trigger trg_faktury_dodavatel_hlida
  before insert on public.faktury
  for each row execute function app.faktury_dodavatel_hlida();

-- Přiřazení nové faktury podle POTVRZENÉHO názvu (alias) — pro všechny
-- role (příjem z e-mailu jako služba, ruční zápis, převod). Jen když:
--   * normalizovaný název faktury je alias aktivního dodavatele, a
--   * IČO na dokladu tomu neodporuje: doklad bez platného IČO, nebo IČO,
--     které není IČO firmy a je buď IČO dodavatele v Kontaktech, nebo
--     IČO skupiny, pod kterou člověk ten název potvrdil (sloučení
--     'ico:…', které alias přidalo — dodavatel ze sporného IČO nebo
--     z doby bez IČO firmy IČO v Kontaktech nemá). Faktura pak odkazuje
--     na to sloučení, takže ho návrat vrátí s ostatními.
-- Nový název pod známým IČO, jiné IČO u známého názvu, IČO firmy — nic;
-- faktura zůstane nepřiřazená a objeví se v Návrzích sloučení.
-- Podmínka „není IČO firmy" NENÍ nadbytečná: dodavatel nebo potvrzená
-- dvojice s IČO, které se až později stane IČO firmy (tenants.ico se
-- opraví), by jinak dál sbíraly doklady s IČO firmy na místě dodavatele.
-- ROZHODNOUT (otázka 201): přiřazení podle potvrzeného názvu je
-- automatické. Kdyby i tohle měl potvrzovat člověk, zruší se jen tahle
-- spoušť (návrhy ji nepotřebují).
--
-- JAKÁKOLI chyba = faktura bez odkazu a varování v logu; vložení faktury
-- nikdy neshodí (příjem se nemění). Řádek aliasu se zamkne (key share):
-- souběžný návrat sloučení ho smaže až po vložení a faktura se vrátí
-- s ostatními.
-- Security definer: aliasy a kontakty musí vidět i za přihlášeného bez
-- práva na Kontakty — firmu filtruje sama (new.tenant_id).
create function app.faktury_dodavatel_registr()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_ico      text;
  v_kontakt  uuid;
  v_slouceni uuid;
begin
  if new.dodavatel_id is not null then
    return new;
  end if;
  begin
    v_ico := app.dodavatel_normalizovat_ico(new.dodavatel_ico);
    select k.id, a.slouceni_id into v_kontakt, v_slouceni
      from public.dodavatel_aliasy a
      join public.kontakty k on k.tenant_id = a.tenant_id and k.id = a.kontakt_id
     where a.tenant_id = new.tenant_id
       and a.alias = app.dodavatel_normalizovat_nazev(new.dodavatel)
       and k.je_dodavatel
       and k.deleted_at is null
       and (v_ico is null
            or (v_ico is distinct from app.dodavatel_ico_firmy(new.tenant_id)
                and (v_ico = app.dodavatel_normalizovat_ico(k.ico)
                     or exists (select 1 from public.dodavatel_slouceni s
                                 where s.tenant_id = a.tenant_id and s.id = a.slouceni_id
                                   and s.skupina = 'ico:' || v_ico))))
       for key share of a;
    new.dodavatel_id := v_kontakt;
    new.dodavatel_slouceni := v_slouceni;
  exception when others then
    raise warning 'Přiřazení faktury k dodavateli z registru se nepovedlo (% %), faktura se uloží bez něj.', sqlstate, sqlerrm;
    new.dodavatel_id := null;
    new.dodavatel_slouceni := null;
  end;
  return new;
end
$$;

revoke all on function app.faktury_dodavatel_registr() from public, anon, authenticated, service_role;

create trigger trg_faktury_dodavatel_registr
  before insert on public.faktury
  for each row execute function app.faktury_dodavatel_registr();


-- ---------------------------------------------------------------------
-- 4. Návrhy sloučení, potvrzení, návrat
-- ---------------------------------------------------------------------

-- Skupina faktury v návrzích — JEDNA definice (návrhy i potvrzení):
--   'ico:12345678'  platné IČO, které není IČO firmy;
--   'nazev:…'       jinak normalizovaný název (bez IČO, neplatné IČO,
--                   IČO firmy);
--   NULL            ani jedno (doklad bez názvu i IČO) — nikam nepatří.
-- Na rozdíl od klíče kroku 5 (app.dodavatel_klic) zůstává sporné IČO
-- skupinou podle IČO: rozhoduje člověk, návrh nese upozornění a sporné
-- názvy nejsou předvybrané. p_vlastni = app.dodavatel_ico_firmy (jednou
-- za dotaz).
create function app.registr_skupina(p_vlastni text, p_ico text, p_nazev text)
returns text
language sql immutable set search_path = ''
as $$
  select case
           when app.dodavatel_normalizovat_ico(p_ico) is not null
                and app.dodavatel_normalizovat_ico(p_ico) is distinct from p_vlastni
             then 'ico:' || app.dodavatel_normalizovat_ico(p_ico)
           when app.dodavatel_normalizovat_nazev(p_nazev) is not null
             then 'nazev:' || app.dodavatel_normalizovat_nazev(p_nazev)
         end
$$;

-- Kdo slučuje dodavatele a vrací sloučení: „Zadávat, schvalovat a mazat
-- faktury" (faktury.manage) za celou firmu (otázka 103). Jediné místo —
-- RPC i obrazovka se ptají tady.
-- ROZHODNOUT (otázka 202): ne jen majitel (krok 5 má u kategorií
-- majitele) — sloučení mění jen seskupení faktur, ne peníze, a jde vrátit.
create function app.smi_spravovat_dodavatele(p_tenant uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_tenant is not null
     and coalesce(app.has_access(p_tenant, 'faktury.manage', null), false)
$$;

-- Dodavatel v registru, kam skupina JISTĚ patří (aktivní dodavatel firmy):
--   u IČO ten se stejným IČO v Kontaktech; když takový není, ten, do
--     kterého člověk tuhle skupinu IČO už sloučil — jen když je to jediný
--     dodavatel ze VŠECH nevrácených sloučení skupiny, i těch, kde člověk
--     založil nového místo nabízeného (oddeleno). Dva různí = cíl není:
--     který z nich je „ten pravý", z pořadí sloučení nepoznat — omylem
--     přečtený cizí název mohl být sloučený první a hlavní dodavatel až
--     po něm (3. kolo kontroly);
--   u názvu ten, komu název patří.
-- Kde cíl není, nebo je IČO sporné, rozhoduje člověk mezi dodavateli
-- skupiny (app.registr_kandidati_skupiny, app.registr_rozhoduje_clovek).
create function app.registr_cil_skupiny(p_tenant uuid, p_skupina text)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select case
           when p_skupina like 'ico:%' then
             coalesce(
               (select k.id from public.kontakty k
                 where k.tenant_id = p_tenant and k.je_dodavatel and k.deleted_at is null
                   and app.dodavatel_normalizovat_ico(k.ico) = substr(p_skupina, 5)),
               (select min(s.kontakt_id::text)::uuid
                  from public.dodavatel_slouceni s
                  join public.kontakty k on k.tenant_id = s.tenant_id and k.id = s.kontakt_id
                 where s.tenant_id = p_tenant and s.skupina = p_skupina and s.vraceno_kdy is null
                   and k.je_dodavatel and k.deleted_at is null
                having count(distinct s.kontakt_id) = 1))
           when p_skupina like 'nazev:%' then
             (select k.id from public.dodavatel_aliasy a
                join public.kontakty k on k.tenant_id = a.tenant_id and k.id = a.kontakt_id
               where a.tenant_id = p_tenant and a.alias = substr(p_skupina, 7)
                 and k.je_dodavatel and k.deleted_at is null)
         end
$$;

-- Dodavatelé, kteří ke skupině patří — nabídka, ze které člověk vybírá,
-- a jediní, které potvrzení přijme jako vybraného (p_kontakt). Aktivní
-- dodavatelé firmy:
--   u IČO ten se stejným IČO v Kontaktech a každý, do koho byla skupina
--     sloučena nevráceným sloučením — i když tam člověk založil nového
--     místo nabízeného (pořadí sloučení nerozhoduje);
--   u názvu ten, komu název patří.
-- Ne libovolný kontakt z Kontaktů (otázka 203). Seřazení podle jména.
create function app.registr_kandidati_skupiny(p_tenant uuid, p_skupina text)
returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(k.id order by k.nazev, k.id), '{}')
    from public.kontakty k
   where k.tenant_id = p_tenant and k.je_dodavatel and k.deleted_at is null
     and k.id in (select x.id from public.kontakty x
                   where p_skupina like 'ico:%' and x.tenant_id = p_tenant
                     and x.je_dodavatel and x.deleted_at is null
                     and app.dodavatel_normalizovat_ico(x.ico) = substr(p_skupina, 5)
                  union
                  select s.kontakt_id from public.dodavatel_slouceni s
                   where p_skupina like 'ico:%' and s.tenant_id = p_tenant
                     and s.skupina = p_skupina and s.vraceno_kdy is null
                  union
                  select a.kontakt_id from public.dodavatel_aliasy a
                   where p_skupina like 'nazev:%' and a.tenant_id = p_tenant
                     and a.alias = substr(p_skupina, 7))
$$;

-- Rozhoduje člověk? Ano, když ke skupině patří aspoň jeden dodavatel
-- a cíl není jistý: IČO je sporné, nebo je dodavatelů víc a žádný nemá
-- to IČO v Kontaktech. Obrazovka pak nabídne rovnocennou volbu bez
-- výchozí hodnoty (dodavatelé skupiny a nový dodavatel) a potvrzení bez
-- výběru odmítne. JEDNA definice — návrhy i potvrzení.
-- ROZHODNOUT (otázka 211): u sporného IČO nic nepředvybírat ani tam, kde
-- ke skupině patří jediný dodavatel.
create function app.registr_rozhoduje_clovek(p_kandidati uuid[], p_cil uuid, p_sporne boolean)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(cardinality(p_kandidati), 0) > 0 and (coalesce(p_sporne, false) or p_cil is null)
$$;

-- Sporné IČO skupiny — JEDNA definice (návrhy i potvrzení):
--   * krok 5 (app.dodavatel_ico_sporne): pod IČO jsou ve firmě faktury
--     aspoň od dvou různých názvů — přiřazené i nepřiřazené; nebo
--   * cíl skupiny už má potvrzené názvy a mezi nepřiřazenými fakturami
--     pod IČO je název, který mu nepatří (registr zná dodavatele pod
--     jiným jménem).
-- Doklady bez čitelného názvu se nepočítají. Hledá přes index
-- faktury_dodavatel_ico_norm (krok 5), ne přes celou firmu.
create function app.registr_ico_sporne(p_tenant uuid, p_ico text, p_kontakt uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.dodavatel_ico_sporne(p_tenant, p_ico)
      or (p_kontakt is not null
          and exists (select 1 from public.dodavatel_aliasy a
                       where a.tenant_id = p_tenant and a.kontakt_id = p_kontakt)
          and exists (select 1 from public.faktury g
                       where g.tenant_id = p_tenant
                         and g.dodavatel_ico is not null
                         and app.dodavatel_normalizovat_ico(g.dodavatel_ico) = p_ico
                         and g.dodavatel_id is null
                         and app.dodavatel_normalizovat_nazev(g.dodavatel) is not null
                         and not exists (select 1 from public.dodavatel_aliasy a
                                          where a.tenant_id = p_tenant and a.kontakt_id = p_kontakt
                                            and a.alias = app.dodavatel_normalizovat_nazev(g.dodavatel))))
$$;

-- Návrhy sloučení: nepřiřazené faktury firmy po skupinách. Jen čtení.
--   kontakt_id   dodavatel v registru, kam skupina jistě patří
--                (app.registr_cil_skupiny; NULL = jistý cíl není);
--   kandidati    dodavatelé, kteří ke skupině patří [{id, nazev}] —
--                nabídka, když rozhoduje člověk (app.registr_kandidati_…);
--   volba        rozhoduje člověk (app.registr_rozhoduje_clovek): obrazovka
--                nic nepředvybere a potvrzení bez výběru odmítne;
--   ico_sporne   u skupiny podle IČO: app.registr_ico_sporne;
--   ico_vlastni  u skupiny podle názvu: některý doklad nese IČO firmy;
--   nazvy        po názvech: alias ('' = bez čitelného názvu), nejčastější
--                zápis, počet, součet v CZK, znamy (už alias cíle),
--                jiny_dodavatel (název patří jinému dodavateli — jeho
--                jméno; '' = kontaktu, který už není dodavatel: jeho jméno
--                čtenář Faktur v Kontaktech nevidí, tak ho nevidí ani tady —
--                funkce běží s právy vlastníka a RLS v ní neplatí);
--   castka_czk   součet v CZK (prázdná měna = CZK), jine_meny zvlášť —
--                měny se nesčítají.
-- Řádek se skupinou NULL = doklady bez názvu i IČO (jen počet).
create function app.navrhy_slouceni_dodavatelu(p_tenant uuid)
returns table (skupina text, ico text, kontakt_id uuid, kontakt_nazev text,
               pocet integer, castka_czk bigint, jine_meny jsonb,
               ico_sporne boolean, ico_vlastni boolean, nazvy jsonb,
               kandidati jsonb, volba boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_vlastni text;
begin
  if p_tenant is null
     or not (coalesce(app.has_access(p_tenant, 'faktury.read', null), false)
             or coalesce(app.has_access(p_tenant, 'faktury.manage', null), false)) then
    raise exception 'Nemáte oprávnění „Vidět přijaté faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  v_vlastni := app.dodavatel_ico_firmy(p_tenant);

  return query
  -- Normalizace jednou za dvojici (IČO, název), ne za fakturu. Chybějící
  -- IČO jako '' (normalizuje se stejně), ať jde spojení přes rovnost.
  with paru as materialized (
    select p.ico_k, p.nazev_raw,
           app.registr_skupina(v_vlastni, p.ico_k, p.nazev_raw) as sk,
           coalesce(app.dodavatel_normalizovat_nazev(p.nazev_raw), '') as n,
           app.dodavatel_normalizovat_ico(p.ico_k) as ico_n
      from (select distinct coalesce(f.dodavatel_ico, '') as ico_k, f.dodavatel as nazev_raw
              from public.faktury f
             where f.tenant_id = p_tenant and f.dodavatel_id is null) p
  ),
  radky as (
    select pa.sk, pa.n, pa.ico_n, f.dodavatel as nazev_f, f.castka_haleru::bigint as castka,
           app.mena_nebo_czk(f.mena) as mena
      from public.faktury f
      join paru pa on pa.nazev_raw = f.dodavatel
                  and pa.ico_k = coalesce(f.dodavatel_ico, '')
     where f.tenant_id = p_tenant and f.dodavatel_id is null
  ),
  skupiny as (
    select r.sk,
           count(*)::integer as pocet_s,
           coalesce(sum(r.castka) filter (where r.mena = 'CZK'), 0)::bigint as czk_s,
           coalesce(bool_or(r.ico_n = v_vlastni), false) as vlastni_s
      from radky r
     where r.sk is not null
     group by r.sk
  ),
  cile as (
    select s.sk, c.kid, d.kand,
           (s.sk like 'ico:%' and app.registr_ico_sporne(p_tenant, substr(s.sk, 5), c.kid)) as sporne
      from skupiny s
      cross join lateral (select app.registr_cil_skupiny(p_tenant, s.sk) as kid) c
      cross join lateral (select app.registr_kandidati_skupiny(p_tenant, s.sk) as kand) d
  ),
  meny as (
    select x.sk, jsonb_object_agg(x.mena, x.soucet order by x.mena) as jine
      from (select r.sk, r.mena, sum(r.castka)::bigint as soucet
              from radky r
             where r.sk is not null and r.mena <> 'CZK'
             group by r.sk, r.mena) x
     group by x.sk
  ),
  jmena as (
    select r.sk, r.n,
           mode() within group (order by r.nazev_f) as nazev_n,
           count(*)::integer as pocet_n,
           coalesce(sum(r.castka) filter (where r.mena = 'CZK'), 0)::bigint as czk_n
      from radky r
     where r.sk is not null
     group by r.sk, r.n
  ),
  jmena_cil as (
    select j.sk, j.n, j.nazev_n, j.pocet_n, j.czk_n, c.kid,
           a.kontakt_id as vlastnik,
           case when a.kontakt_id is null then null
                when k2.je_dodavatel then k2.nazev
                else '' end as vlastnik_nazev
      from jmena j
      join cile c on c.sk = j.sk
      left join public.dodavatel_aliasy a on a.tenant_id = p_tenant and a.alias = j.n
      left join public.kontakty k2 on k2.tenant_id = a.tenant_id and k2.id = a.kontakt_id
  )
  select s.sk,
         case when s.sk like 'ico:%' then substr(s.sk, 5) end,
         c.kid,
         k.nazev,
         s.pocet_s,
         s.czk_s,
         coalesce(m.jine, '{}'::jsonb),
         c.sporne,
         (s.sk like 'nazev:%' and s.vlastni_s),
         (select jsonb_agg(jsonb_build_object(
                   'alias', j.n,
                   'nazev', j.nazev_n,
                   'pocet', j.pocet_n,
                   'castka_czk', j.czk_n,
                   'znamy', coalesce(j.vlastnik = j.kid, false),
                   'jiny_dodavatel', case when j.vlastnik is distinct from j.kid then j.vlastnik_nazev end)
                 order by j.pocet_n desc, j.n)
            from jmena_cil j
           where j.sk = s.sk),
         (select coalesce(jsonb_agg(jsonb_build_object('id', kk.id, 'nazev', kk.nazev) order by x.poradi), '[]'::jsonb)
            from unnest(c.kand) with ordinality as x(kid, poradi)
            join public.kontakty kk on kk.tenant_id = p_tenant and kk.id = x.kid),
         app.registr_rozhoduje_clovek(c.kand, c.kid, c.sporne)
    from skupiny s
    join cile c on c.sk = s.sk
    left join public.kontakty k on k.tenant_id = p_tenant and k.id = c.kid
    left join meny m on m.sk = s.sk
  union all
  select null::text, null::text, null::uuid, null::text,
         count(*)::integer,
         coalesce(sum(r.castka) filter (where r.mena = 'CZK'), 0)::bigint,
         '{}'::jsonb, false, false, '[]'::jsonb, '[]'::jsonb, false
    from radky r
   where r.sk is null
  having count(*) > 0
   order by 5 desc, 1;
end
$$;

-- Potvrzení návrhu: faktury skupiny s vybranými názvy se přiřadí
-- dodavateli v registru (vybranému, jistému cíli skupiny, nebo novému
-- p_nazev), nové názvy se zapíšou jako aliasy. Text faktur se nemění.
--   p_skupina  'ico:…' nebo 'nazev:…' (jako v návrzích);
--   p_nazvy    u skupiny podle IČO vybrané normalizované názvy ('' =
--              doklady bez čitelného názvu); u skupiny podle názvu se
--              nečte (je to ten jeden název);
--   p_nazev    název nového dodavatele;
--   p_kontakt  dodavatel, kterého člověk vybral — jen z dodavatelů
--              skupiny (app.registr_kandidati_skupiny); kde cíl určuje IČO
--              nebo potvrzený název (člověk nerozhoduje), jen ten cíl —
--              obrazovka ho posílá, ať zastaralá stránka nepřiřadí jinam,
--              než co člověk viděl;
--   p_novy     true = založit nového dodavatele p_nazev — kde rozhoduje
--              člověk (sporné IČO, víc dodavatelů bez jistého cíle), nebo
--              kde ke skupině nepatří nikdo; kde cíl určuje IČO nebo
--              potvrzený název, odmítne (otázka 207). Když člověk měl na
--              výběr, zapíše se sloučení jako oddělení (oddeleno — jen
--              záznam, nic neurčuje).
-- Kde rozhoduje člověk (app.registr_rozhoduje_clovek), musí přijít
-- p_kontakt nebo p_novy — databáze za něj nevybere (pořadí sloučení
-- neříká, kdo je hlavní dodavatel). Kde nerozhoduje a nepřijde nic,
-- použije se jistý cíl, jinak vznikne nový dodavatel.
-- Přiřadí VŠECHNY dnes nepřiřazené faktury skupiny s vybranými názvy —
-- rozhodnutí je „tenhle název pod tímhle IČO je tenhle dodavatel", ne
-- konkrétní sada faktur. Název, který už patří JINÉMU dodavateli, se
-- u skupiny podle IČO jen přiřadí podle IČO (alias zůstane, kde byl).
-- Nový dodavatel dostane IČO skupiny jen u nesporného IČO, jen když ke
-- skupině nepatří jiný dodavatel (jinak by se nový stal jistým cílem
-- místo těch, mezi kterými člověk volil) a jen když má firma platné
-- vlastní IČO (otázka 206) — jinak by IČO firmy přečtené na dokladu
-- (nepoznané, dokud tenants.ico neplatí) nebo cizí IČO trvale obsadilo
-- dodavatele (jedno IČO = jeden dodavatel) a stalo se cílem celé
-- skupiny. Dvojice název + IČO zůstane v záznamu sloučení a nové faktury
-- se podle ní přiřadí i bez IČO v Kontaktech.
-- ROZHODNOUT (otázka 206): IČO se novému dodavateli nezapíše u sporného
-- IČO, u skupiny s volbou ani u firmy bez platného tenants.ico. Kdyby se
-- mělo zapsat vždy, stačí v insertu níž vrátit v_ico — pak ale IČO firmy
-- přečtené na dokladu obsadí dodavatele a stane se cílem celé skupiny.
-- ROZHODNOUT (otázka 207): nového dodavatele (p_novy) jde založit jen
-- tam, kde rozhoduje člověk, nebo kde ke skupině nikdo nepatří.
create function app.potvrdit_slouceni_dodavatelu(p_tenant uuid, p_skupina text, p_nazvy text[], p_nazev text,
                                                 p_novy boolean default false, p_kontakt uuid default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_autor     uuid := (select pr.user_id from public.profiles pr where pr.user_id = (select auth.uid()));
  v_vlastni   text;
  v_ico       text;
  v_nazvy     text[];
  v_n         text;
  v_ids       uuid[];
  v_hash      bigint;
  v_kontakt   uuid;
  v_kandidati uuid[];
  v_volba     boolean := false;
  v_sporne    boolean := false;
  v_zalozen   boolean := false;
  v_oddeleno  boolean := false;
  v_nazev     text;
  v_slouceni  uuid;
  v_vlastnik  uuid;
  v_zmeneno   integer;
  v_omezeni   text;
begin
  if not app.smi_spravovat_dodavatele(p_tenant) then
    raise exception 'Dodavatele slučuje ten, kdo má právo „Zadávat, schvalovat a mazat faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;
  v_vlastni := app.dodavatel_ico_firmy(p_tenant);

  if coalesce(p_skupina, '') like 'ico:%' then
    v_ico := substr(p_skupina, 5);
    if app.dodavatel_normalizovat_ico(v_ico) is distinct from v_ico then
      raise exception 'Neplatné IČO skupiny.' using errcode = 'check_violation';
    end if;
    if v_ico = v_vlastni then
      raise exception 'IČO vaší firmy nejde použít jako IČO dodavatele — tyhle doklady se slučují jen podle názvu.'
        using errcode = 'check_violation';
    end if;
    select coalesce(array_agg(distinct x), '{}') into v_nazvy from unnest(coalesce(p_nazvy, '{}')) as x;
    if cardinality(v_nazvy) = 0 then
      raise exception 'Vyberte aspoň jeden název.' using errcode = 'check_violation';
    end if;
    if cardinality(v_nazvy) > 500 then
      raise exception 'Najednou jde sloučit nejvýš 500 názvů.' using errcode = 'check_violation';
    end if;
    foreach v_n in array v_nazvy loop
      if v_n is null or (v_n <> '' and app.dodavatel_normalizovat_nazev(v_n) is distinct from v_n) then
        raise exception 'Neplatný název dodavatele.' using errcode = 'check_violation';
      end if;
      if char_length(v_n) > 300 then
        raise exception 'Název dodavatele je delší než 300 znaků — takový jde přiřadit jen ručně.'
          using errcode = 'check_violation';
      end if;
    end loop;
  elsif coalesce(p_skupina, '') like 'nazev:%' then
    v_n := substr(p_skupina, 7);
    if app.dodavatel_normalizovat_nazev(v_n) is distinct from v_n then
      raise exception 'Neplatný název skupiny.' using errcode = 'check_violation';
    end if;
    if char_length(v_n) > 300 then
      raise exception 'Název dodavatele je delší než 300 znaků — takový jde přiřadit jen ručně.'
        using errcode = 'check_violation';
    end if;
    v_nazvy := array[v_n];
  else
    raise exception 'Neplatná skupina.' using errcode = 'check_violation';
  end if;

  -- Zámek registru firmy: dvě potvrzení téže firmy nezaloží dva dodavatele.
  perform pg_advisory_xact_lock(hashtextextended('registr_dodavatelu:' || p_tenant::text, 0));

  select coalesce(array_agg(f.id order by f.id), '{}') into v_ids
    from public.faktury f
   where f.tenant_id = p_tenant
     and f.dodavatel_id is null
     and app.registr_skupina(v_vlastni, f.dodavatel_ico, f.dodavatel) = p_skupina
     and coalesce(app.dodavatel_normalizovat_nazev(f.dodavatel), '') = any (v_nazvy);
  if cardinality(v_ids) = 0 then
    raise exception 'Mezi nepřiřazenými fakturami už žádná z vybraných není — načtěte stránku znovu.'
      using errcode = 'check_violation';
  end if;

  -- Zámky faktur v pořadí podle hashe (jako párování), pak řádky.
  for v_hash in
    select distinct hashtextextended(i::text, 0) from unnest(v_ids) as i order by 1
  loop
    perform pg_advisory_xact_lock(v_hash);
  end loop;

  v_kontakt := app.registr_cil_skupiny(p_tenant, p_skupina);
  v_kandidati := app.registr_kandidati_skupiny(p_tenant, p_skupina);
  if v_ico is not null then
    v_sporne := app.registr_ico_sporne(p_tenant, v_ico, v_kontakt);
  end if;
  v_volba := app.registr_rozhoduje_clovek(v_kandidati, v_kontakt, v_sporne);
  if p_kontakt is not null and coalesce(p_novy, false) then
    raise exception 'Vyberte buď dodavatele z Kontaktů, nebo nového — ne obojí.' using errcode = 'check_violation';
  end if;
  if p_kontakt is not null then
    -- Vybraný dodavatel jen z dodavatelů skupiny; kde člověk nerozhoduje,
    -- jen jistý cíl (zastaralá stránka nepřiřadí jinam, než ukázala).
    if not (p_kontakt = any (v_kandidati)) then
      raise exception 'Vybraný dodavatel k téhle skupině nepatří nebo se mezitím změnil — načtěte stránku znovu.'
        using errcode = 'check_violation';
    end if;
    if not v_volba and p_kontakt is distinct from v_kontakt then
      raise exception 'Jiného dodavatele než navrženého jde vybrat jen u sporného IČO — tady ho určuje IČO nebo potvrzený název. Načtěte stránku znovu.'
        using errcode = 'check_violation';
    end if;
    v_kontakt := p_kontakt;
  elsif coalesce(p_novy, false) then
    if v_kontakt is not null and not v_volba then
      raise exception 'Nového dodavatele místo navrženého jde založit jen u sporného IČO — tady cíl určuje IČO nebo potvrzený název. Načtěte stránku znovu.'
        using errcode = 'check_violation';
    end if;
    v_kontakt := null;
    v_oddeleno := v_volba;
  elsif v_volba then
    raise exception 'Ke skupině patří víc možných dodavatelů nebo je IČO sporné — vyberte, ke kterému dodavateli faktury patří, nebo založte nového.'
      using errcode = 'check_violation';
  end if;
  -- Skupina podle názvu, jehož alias patří smazanému dodavateli (nebo
  -- kontaktu, který už není dodavatel): bez člověka se neví, komu název
  -- patří. U skupiny podle IČO se takový název jen přiřadí podle IČO
  -- (alias zůstane, kde byl).
  if v_kontakt is null and v_ico is null
     and exists (select 1 from public.dodavatel_aliasy a where a.tenant_id = p_tenant and a.alias = v_nazvy[1]) then
    raise exception 'Název „%" patří dodavateli, který je v Kontaktech smazaný nebo už není dodavatel. Vraťte sloučení, které ho tam přidalo.', v_nazvy[1]
      using errcode = 'check_violation';
  end if;
  if v_kontakt is not null then
    -- Cíl zamknout (úprava v Kontaktech počká) a ověřit, že pořád platí.
    perform 1 from public.kontakty k
     where k.tenant_id = p_tenant and k.id = v_kontakt and k.je_dodavatel and k.deleted_at is null
       for no key update;
    if not found then
      raise exception 'Dodavatel se mezitím v Kontaktech změnil — načtěte stránku znovu.'
        using errcode = 'check_violation';
    end if;
  else
    v_nazev := btrim(coalesce(p_nazev, ''));
    if char_length(v_nazev) not between 1 and 200 then
      raise exception 'Vyplňte název nového dodavatele (nejvýš 200 znaků).' using errcode = 'check_violation';
    end if;
    begin
      insert into public.kontakty (tenant_id, nazev, ico, je_dodavatel, created_by)
      values (p_tenant, v_nazev,
              case when not v_sporne and not v_volba and v_vlastni is not null then v_ico end,
              true, v_autor)
      returning id into v_kontakt;
    exception when unique_violation then
      get stacked diagnostics v_omezeni = constraint_name;
      if v_omezeni = 'kontakty_dodavatel_ico' then
        raise exception 'Dodavatel s tímto IČO mezitím v Kontaktech vznikl — načtěte stránku znovu.'
          using errcode = 'check_violation';
      end if;
      raise exception 'V Kontaktech už je kontakt „%". Zvolte jiný název nového dodavatele.', v_nazev
        using errcode = 'check_violation';
    end;
    v_zalozen := true;
  end if;

  insert into public.dodavatel_slouceni (tenant_id, kontakt_id, kontakt_zalozen, oddeleno, skupina, nazvy, faktur, potvrdil)
  values (p_tenant, v_kontakt, v_zalozen, v_oddeleno, p_skupina, v_nazvy, cardinality(v_ids), v_autor)
  returning id into v_slouceni;

  -- Aliasy zapisuje a maže jen potvrzení a návrat — oba pod zámkem
  -- registru, takže čtení bez zámku řádku stačí (zámek řádku by čekal na
  -- vkládání faktur, které si alias drží „key share").
  foreach v_n in array v_nazvy loop
    continue when v_n = '';
    select a.kontakt_id into v_vlastnik
      from public.dodavatel_aliasy a
     where a.tenant_id = p_tenant and a.alias = v_n;
    if not found then
      insert into public.dodavatel_aliasy (tenant_id, kontakt_id, alias, slouceni_id)
      values (p_tenant, v_kontakt, v_n, v_slouceni);
    end if;
  end loop;

  update public.faktury f
     set dodavatel_id = v_kontakt, dodavatel_slouceni = v_slouceni
   where f.tenant_id = p_tenant and f.id = any (v_ids) and f.dodavatel_id is null;
  get diagnostics v_zmeneno = row_count;
  if v_zmeneno <> cardinality(v_ids) then
    raise exception 'Faktury se mezitím změnily — načtěte stránku znovu.' using errcode = 'check_violation';
  end if;

  return v_slouceni;
end
$$;

-- Návrat sloučení: aliasy, které sloučení přidalo, zmizí; faktury, které
-- odkazují na sloučení (i ty přiřazené podle jeho názvu až později), se
-- vrátí na nepřiřazené. Dodavatel založený sloučením (tímhle nebo
-- dřívějším) se označí jako smazaný, když na něj už nic neodkazuje
-- (faktury, názvy, jiné nevrácené sloučení, objednávky, zakázky, Jiné
-- platby, kontaktní osoby) a když je to pořád ČISTÝ dodavatel — jinak
-- zůstane a výsledek to řekne. Funkce běží s právy vlastníka (RLS v ní
-- neplatí), takže hranici politik kontakty_registr_* drží sama: kontakt,
-- ze kterého Finance mezitím udělala i odběratele nebo partnera (nebo už
-- jen odběratele), zůstane — Zakázky a Jiné platby by o něj přišly
-- a Kontakty smazaný kontakt obnovit neumí. Zůstane i kontakt, kterému
-- Finance vzala roli dodavatele (správa Faktur ho nevidí ani nemění).
-- ROZHODNOUT (otázka 208): čistého dodavatele, kterému Finance mezitím
-- jen změnila název nebo poznámku, návrat dál odebere — Kontakty nemají
-- spolehlivý čas poslední úpravy (updated_at nehlídá žádná spoušť). Kdyby
-- měl zůstat každý kontakt, na který Finance sáhla, přibude spoušť na
-- updated_at a podmínka níž.
create function app.vratit_slouceni_dodavatelu(p_tenant uuid, p_slouceni uuid)
returns table (faktur integer, dodavatel_odebran boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_autor   uuid := (select pr.user_id from public.profiles pr where pr.user_id = (select auth.uid()));
  v_s       public.dodavatel_slouceni;
  v_ids     uuid[];
  v_hash    bigint;
  v_vraceno integer;
  v_odebran boolean := false;
begin
  if not app.smi_spravovat_dodavatele(p_tenant) then
    raise exception 'Sloučení dodavatelů vrací ten, kdo má právo „Zadávat, schvalovat a mazat faktury" za celou firmu.'
      using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('registr_dodavatelu:' || p_tenant::text, 0));

  -- „No key update": souběžné vložení faktury, které sloučení přiřazuje
  -- (cizí klíč dodavatel_slouceni = key share), na řádek nečeká — jinak
  -- by se s mazáním aliasu níž zablokovaly navzájem.
  select * into v_s
    from public.dodavatel_slouceni s
   where s.tenant_id = p_tenant and s.id = p_slouceni
     for no key update;
  if not found then
    raise exception 'Sloučení nenalezeno.' using errcode = 'check_violation';
  end if;
  if v_s.vraceno_kdy is not null then
    raise exception 'Sloučení už je vrácené.' using errcode = 'check_violation';
  end if;

  -- Nejdřív aliasy: souběžné vložení faktury, které si alias zamklo,
  -- se dokončí dřív, a její odkaz pak výběr níž už uvidí.
  delete from public.dodavatel_aliasy a where a.tenant_id = p_tenant and a.slouceni_id = p_slouceni;

  select coalesce(array_agg(f.id order by f.id), '{}') into v_ids
    from public.faktury f
   where f.tenant_id = p_tenant and f.dodavatel_slouceni = p_slouceni;
  for v_hash in
    select distinct hashtextextended(i::text, 0) from unnest(v_ids) as i order by 1
  loop
    perform pg_advisory_xact_lock(v_hash);
  end loop;
  update public.faktury f
     set dodavatel_id = null, dodavatel_slouceni = null
   where f.tenant_id = p_tenant and f.id = any (v_ids) and f.dodavatel_slouceni = p_slouceni;
  get diagnostics v_vraceno = row_count;

  update public.dodavatel_slouceni s
     set vraceno_kdy = now(), vratil = v_autor
   where s.tenant_id = p_tenant and s.id = p_slouceni;

  if exists (select 1 from public.dodavatel_slouceni z
              where z.tenant_id = p_tenant and z.kontakt_id = v_s.kontakt_id and z.kontakt_zalozen)
     and not exists (select 1 from public.dodavatel_slouceni z
                      where z.tenant_id = p_tenant and z.kontakt_id = v_s.kontakt_id and z.vraceno_kdy is null)
     and not exists (select 1 from public.faktury f where f.tenant_id = p_tenant and f.dodavatel_id = v_s.kontakt_id)
     and not exists (select 1 from public.dodavatel_aliasy a where a.tenant_id = p_tenant and a.kontakt_id = v_s.kontakt_id)
     and not exists (select 1 from public.objednavky_dodavatelum o where o.kontakt_id = v_s.kontakt_id)
     and not exists (select 1 from public.zakazky z where z.kontakt_id = v_s.kontakt_id)
     and not exists (select 1 from public.jine_platby j where j.kontakt_id = v_s.kontakt_id)
     and not exists (select 1 from public.kontakty_osoby o where o.kontakt_id = v_s.kontakt_id) then
    update public.kontakty k
       set deleted_at = now(), updated_at = now()
     where k.tenant_id = p_tenant and k.id = v_s.kontakt_id and k.deleted_at is null
       and k.je_dodavatel and not k.je_odberatel and not k.je_partner;
    v_odebran := found;
  end if;

  return query select v_vraceno, v_odebran;
end
$$;

revoke all on function app.registr_skupina(text, text, text) from public, anon, authenticated, service_role;
revoke all on function app.smi_spravovat_dodavatele(uuid) from public, anon, authenticated, service_role;
revoke all on function app.registr_cil_skupiny(uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.registr_kandidati_skupiny(uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.registr_rozhoduje_clovek(uuid[], uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function app.registr_ico_sporne(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function app.navrhy_slouceni_dodavatelu(uuid) from public, anon, authenticated, service_role;
revoke all on function app.potvrdit_slouceni_dodavatelu(uuid, text, text[], text, boolean, uuid) from public, anon, authenticated, service_role;
revoke all on function app.vratit_slouceni_dodavatelu(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.smi_spravovat_dodavatele(uuid) to authenticated;
grant execute on function app.navrhy_slouceni_dodavatelu(uuid) to authenticated;
grant execute on function app.potvrdit_slouceni_dodavatelu(uuid, text, text[], text, boolean, uuid) to authenticated;
grant execute on function app.vratit_slouceni_dodavatelu(uuid, uuid) to authenticated;

-- Veřejné obálky pro PostgREST (s právy volajícího; právo a firmu
-- ověřuje app.*).
create function public.smi_spravovat_dodavatele(p_tenant uuid)
returns boolean
language sql stable security invoker set search_path = ''
as $$ select app.smi_spravovat_dodavatele(p_tenant) $$;

create function public.navrhy_slouceni_dodavatelu(p_tenant uuid)
returns table (skupina text, ico text, kontakt_id uuid, kontakt_nazev text,
               pocet integer, castka_czk bigint, jine_meny jsonb,
               ico_sporne boolean, ico_vlastni boolean, nazvy jsonb,
               kandidati jsonb, volba boolean)
language sql stable security invoker set search_path = ''
as $$ select * from app.navrhy_slouceni_dodavatelu(p_tenant) $$;

create function public.potvrdit_slouceni_dodavatelu(p_tenant uuid, p_skupina text, p_nazvy text[], p_nazev text,
                                                    p_novy boolean default false, p_kontakt uuid default null)
returns uuid
language sql volatile security invoker set search_path = ''
as $$ select app.potvrdit_slouceni_dodavatelu(p_tenant, p_skupina, p_nazvy, p_nazev, p_novy, p_kontakt) $$;

create function public.vratit_slouceni_dodavatelu(p_tenant uuid, p_slouceni uuid)
returns table (faktur integer, dodavatel_odebran boolean)
language sql volatile security invoker set search_path = ''
as $$ select * from app.vratit_slouceni_dodavatelu(p_tenant, p_slouceni) $$;

revoke all on function public.smi_spravovat_dodavatele(uuid) from public, anon, authenticated, service_role;
revoke all on function public.navrhy_slouceni_dodavatelu(uuid) from public, anon, authenticated, service_role;
revoke all on function public.potvrdit_slouceni_dodavatelu(uuid, text, text[], text, boolean, uuid) from public, anon, authenticated, service_role;
revoke all on function public.vratit_slouceni_dodavatelu(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.smi_spravovat_dodavatele(uuid) to authenticated;
grant execute on function public.navrhy_slouceni_dodavatelu(uuid) to authenticated;
grant execute on function public.potvrdit_slouceni_dodavatelu(uuid, text, text[], text, boolean, uuid) to authenticated;
grant execute on function public.vratit_slouceni_dodavatelu(uuid, uuid) to authenticated;
