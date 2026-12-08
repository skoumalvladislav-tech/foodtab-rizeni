-- =====================================================================
-- Foodtab — hodinové sazby v čistém, nebo v hrubém (volba firmy)
--
-- Zadání Šéfíka 1. 12. 2026 (po nasazení osobní karty): „taxy
-- u zaměstnanců jsou v čistém, oprav to“. Na otázku, jak to udělat pro
-- další firmy, zvolil „Volba ve firmě“: v Nastavení → Firma „Sazby
-- zadáváme v čistém / v hrubém“, jeho firma v čistém.
--
-- ---------------------------------------------------------------------
-- CO SE PŘIDÁVÁ
--
--  * `tenant_settings.sazby_jsou` — 'hruba' | 'cista'. Říká, CO hodinová
--    sazba člověka znamená. Částky v databázi (app.earnings, plán,
--    vydelky_prehled, mzdova_karta) se NEMĚNÍ ani o haléř: pořád je to
--    minuty × sazba. Mění se jen to, jak je aplikace pojmenuje a co
--    z nich orientačně dopočítá:
--      hruba — výdělek je hrubá mzda; karta dopočítá čistou (jako dosud)
--      cista — výdělek je čistá mzda (na ruku); karta dopočítá hrubou
--              zpětně a z ní náklady zaměstnavatele
--  * `nastavit_sazby_jsou` — zápis přes funkci s kontrolou práva
--    a záznamem do auditu, stejně jako `nastavit_smeny_formular`.
--    Přímý zápis do `tenant_settings` nemá `authenticated` grant.
--
-- ---------------------------------------------------------------------
-- VÝCHOZÍ 'hruba' — A PROČ ŠÉFÍKOVA FIRMA DOSTANE 'cista' TADY
--
-- Výchozí hodnota je dosavadní význam: firma, která volbu neotevře, vidí
-- všechno jako dřív. Je to i opatrnější směr vůči lidem (lidé si čísla
-- čtou jako slib): firma se sazbami v čistém, která volbu nenastaví,
-- uvidí na kartě čistou NIŽŠÍ, než dostanou; opačná chyba by slibovala
-- víc. Otázka 311.
--
-- Ke dni migrace je v ostré databázi jediná firma a má řádek nastavení
-- (ověřeno čtením 1. 12. 2026: 1 firma, 1 řádek, 0 firem bez řádku).
-- Šéfík řekl, že jeho sazby jsou v čistém — proto `update` všech
-- existujících řádků. Firmy bez řádku (v ostré žádná) i nové firmy mají
-- výchozí 'hruba'. V CI běží migrace nad prázdnou databází, `update`
-- tam nemá co změnit.
--
-- ---------------------------------------------------------------------
-- CO SE SCHVÁLNĚ NEDĚLÁ
--
--  * Žádná funkce s penězi se nemění. Kdyby volba měnila čísla v SQL,
--    přepnutí by tiše změnilo Výdělky i Finance zpětně.
--  * Grant je jen PŘIDÁNÍ na nový sloupec. Žádný `revoke` ani přepsání
--    celého výčtu — právě to shodilo Nastavení → Firma 19. 9.
--  * Finance (Náklady na lidi) berou výdělek jako náklad. U sazeb
--    v čistém je skutečný náklad vyšší o daň a odvody. Finance tahle
--    migrace nemění (hlášení, otázka 313).
--
-- Mzdy, docházka a zálohy nikdy do jazykového modelu (pravidlo 8).
-- Nasazuje Šéfík. Aplikace bez téhle migrace funguje jako dřív
-- (čte výchozí 'hruba').
-- =====================================================================

alter table public.tenant_settings
  add column if not exists sazby_jsou text not null default 'hruba'
    check (sazby_jsou in ('hruba', 'cista'));

comment on column public.tenant_settings.sazby_jsou is
  'Co znamená hodinová sazba lidí: hruba = hrubá mzda (výchozí), cista = čistá '
  '(na ruku). Částky v databázi se nemění; aplikace podle toho pojmenuje výdělek '
  'a na osobní kartě dopočítá čistou z hrubé, nebo hrubou z čisté.';

-- Jen PŘIDÁNÍ grantu (viz hlavička). Číst smí každý člen firmy
-- (politika tenant_settings_select) — nápisy na Můj výdělek ho potřebují.
grant select (sazby_jsou) on public.tenant_settings to authenticated;

-- Šéfíkova firma (jediná v ostré databázi, viz hlavička).
update public.tenant_settings set sazby_jsou = 'cista';


create or replace function public.nastavit_sazby_jsou(
  p_tenant uuid,
  p_sazby  text
)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare v_drive text;
begin
  if not app.has_access(p_tenant, 'settings.manage') then
    raise exception 'Nastavení firmy mění jen ten, kdo na to má oprávnění.'
      using errcode = 'insufficient_privilege';
  end if;

  if p_sazby is null or p_sazby not in ('hruba', 'cista') then
    raise exception 'Sazby jsou buď v hrubém, nebo v čistém.'
      using errcode = 'invalid_parameter_value';
  end if;

  select s.sazby_jsou into v_drive
    from public.tenant_settings s
   where s.tenant_id = p_tenant;

  insert into public.tenant_settings (tenant_id, sazby_jsou)
  values (p_tenant, p_sazby)
  on conflict (tenant_id) do update
    set sazby_jsou = excluded.sazby_jsou;

  perform app.audit(
    p_tenant      => p_tenant,
    p_action      => 'settings.sazby_jsou',
    p_entity_type => 'tenant_settings',
    p_entity_id   => p_tenant::text,
    p_before      => jsonb_build_object('sazby_jsou', coalesce(v_drive, 'hruba')),
    p_after       => jsonb_build_object('sazby_jsou', p_sazby)
  );
end;
$$;

comment on function public.nastavit_sazby_jsou(uuid, text) is
  'Hodinové sazby lidí v hrubém, nebo v čistém (Nastavení → Firma, settings.manage). '
  'Částky v databázi nemění, jen jejich význam. Zapisuje se do auditu.';

revoke all on function public.nastavit_sazby_jsou(uuid, text) from public, anon;
grant execute on function public.nastavit_sazby_jsou(uuid, text) to authenticated;
