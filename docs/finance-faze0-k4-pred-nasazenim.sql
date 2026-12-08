-- Finance Fáze 0, krok 4 — kontrola PŘED db push migrace 20261122100000.
-- JEN ČTENÍ (žádný zápis). Tři dotazy: dvojice (otázka 177), připojení
-- odpojená jen napůl (otázka 178) a bankovní strana jiného tvaru než
-- objekt (otázka 172, doplněno 7. 12. 2026).
--
-- 1) DVOJICE
--
-- Spoušť 14d nově hlídá „jeden bankovní účet — jedno živé připojení
-- firmy" pro každého (i majitele a službu) při založení, oživení a změně
-- toho, co bankovní účet určuje: poskytovatel, klíč účtu, IBAN (i odvozený
-- z čísla účtu Fio) a měna. Dvojice, které už v databázi jsou, migrace
-- nezmění — ale u nich by pak odmítla každou změnu bankovního účtu
-- i opětovné zapnutí (23505) a obě připojení by dál zapisovala tytéž
-- platby na dva platební účty.
--
-- Očekávaný výsledek: ŽÁDNÝ řádek. Jinak jedno připojení z dvojice
-- odpojit (appka: Finance → Integrace → Banka → Odpojit) a teprve pak
-- db push. Výstup obsahuje jen id a názvy připojení, ne tokeny ani čísla
-- účtů. IBAN se tu odvozuje stejně jako app.schvalovani_iban_banky
-- (ta před nasazením ještě neexistuje).
with c as (
  select p.id, p.tenant_id, p.nazev, p.poskytovatel,
         nullif(btrim(coalesce(p.externi_ucet ->> 'account_id', '')), '')  as account_id,
         nullif(btrim(coalesce(p.externi_ucet ->> 'account_uid', '')), '') as account_uid,
         upper(regexp_replace(coalesce(p.externi_ucet ->> 'iban', ''), '\s', '', 'g')) as iban_ulozeny,
         regexp_replace(coalesce(p.externi_ucet ->> 'cislo_uctu', ''), '\s', '', 'g') as cislo,
         btrim(coalesce(p.externi_ucet ->> 'kod_banky', '')) as kod,
         upper(coalesce(nullif(btrim(coalesce(p.externi_ucet ->> 'mena', '')), ''), 'CZK')) as mena
    from public.integrace_pripojeni p
   where p.oblast = 'banka'
     and (p.odpojeno_kdy is null or p.stav is distinct from 'odpojeno')
), u as (
  select c.*,
         case
           when c.iban_ulozeny <> '' then c.iban_ulozeny
           when c.kod ~ '^[0-9]{4}$' and c.cislo ~ '^([0-9]{1,6}-)?[0-9]{1,10}$' then
             'CZ' || lpad((98 - ((b.bban || '123500')::numeric % 97))::int::text, 2, '0') || b.bban
         end as iban
    from c
    cross join lateral (
      select c.kod
             || lpad(case when strpos(c.cislo, '-') > 0 then split_part(c.cislo, '-', 1) else '' end, 6, '0')
             || lpad(case when strpos(c.cislo, '-') > 0 then split_part(c.cislo, '-', 2) else c.cislo end, 10, '0') as bban
    ) b
)
select a.tenant_id,
       a.id as pripojeni_a, a.nazev as nazev_a, a.poskytovatel as poskytovatel_a,
       b.id as pripojeni_b, b.nazev as nazev_b, b.poskytovatel as poskytovatel_b,
       case
         when a.poskytovatel = b.poskytovatel and a.account_id is not null and a.account_id = b.account_id then 'týž klíč účtu (account_id)'
         when a.poskytovatel = b.poskytovatel and a.account_uid is not null and a.account_uid = b.account_uid then 'týž klíč účtu (account_uid)'
         else 'týž IBAN a měna'
       end as proc
  from u a
  join u b on b.tenant_id = a.tenant_id and b.id > a.id
 where (a.poskytovatel = b.poskytovatel and a.account_id is not null and a.account_id = b.account_id)
    or (a.poskytovatel = b.poskytovatel and a.account_uid is not null and a.account_uid = b.account_uid)
    or (a.iban is not null and a.iban = b.iban and a.mena = b.mena)
 order by a.tenant_id, a.id, b.id;

-- 2) PŘIPOJENÍ BANKY ODPOJENÁ JEN NAPŮL (otázka 178)
--
-- Odpojení je stav „odpojeno" i čas odpojení najednou. Do téhle opravy
-- mohl pozdní zápis synchronizace odpojenému připojení vrátit stav
-- („připojeno" s vyplněným časem odpojení): appka ho neukáže ani
-- nestahuje, ale jeho bankovní i platební účet databáze po nasazení dál
-- počítá jako obsazený. Migrace takové řádky nemění, jen nedovolí nové.
--
-- Očekávaný výsledek: ŽÁDNÝ řádek. Jinak je po odsouhlasení jednorázově
-- doplnit na celé odpojení (stav = 'odpojeno', chybějící čas = now()) —
-- databáze takovou opravu pustí i po nasazení.
select p.tenant_id, p.id as pripojeni, p.nazev, p.poskytovatel, p.stav, p.odpojeno_kdy
  from public.integrace_pripojeni p
 where p.oblast = 'banka'
   and (p.stav = 'odpojeno') is distinct from (p.odpojeno_kdy is not null)
 order by p.tenant_id, p.id;

-- 3) BANKOVNÍ STRANA, KTERÁ NENÍ OBJEKT (otázka 172, kontrola 7. kola, nález 1)
--
-- Spoušť 14d nově chce u připojení banky externi_ucet jako objekt (pro
-- každého, i službu): v poli nebo jednoduché hodnotě by bankovní účet
-- nenašla a tentýž účet by mohla číst dvě živá připojení (dotaz 1 takový
-- řádek taky nevidí). Řádek jiného tvaru migrace nemění, ale každá jeho
-- změna, kterou spoušť sleduje (stav, odpojení, bankovní strana), pak
-- spadne — ani synchronizace, ani odpojení appkou by neprošly.
--
-- Očekávaný výsledek: ŽÁDNÝ řádek. Jinak takové připojení před db push
-- odpojit a připojit znovu (nebo po odsouhlasení opravit tvar ručně).
-- Výstup nese jen id, název, poskytovatele, stav a typ hodnoty — ne obsah.
select p.tenant_id, p.id as pripojeni, p.nazev, p.poskytovatel, p.stav,
       coalesce(jsonb_typeof(p.externi_ucet), 'NULL') as tvar
  from public.integrace_pripojeni p
 where p.oblast = 'banka'
   and jsonb_typeof(p.externi_ucet) is distinct from 'object'
 order by p.tenant_id, p.id;
