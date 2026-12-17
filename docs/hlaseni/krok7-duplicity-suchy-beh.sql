-- Finance Fáze 0, krok 7 — SUCHÝ BĚH převodu staré předpony „Duplicitní - zkontrolovat (…)".
-- JEN SELECT: nic nezapisuje, nic nepřevádí. Popis a jak číst výsledek: krok7-duplicity-suchy-beh.md.
-- Pouští se AŽ PO nasazení migrace 20261210160000 (bere její funkce app.faktura_*).
-- Každý blok začíná řádkem -- @název a je to jediný příkaz SELECT/WITH (stejně jako audit-finance-faze0-sql.sql).
-- Scénář supabase/tests/krok117_scenar.sql tenhle soubor pouští (\ir) a hlídá, že se v public.faktury nic nezmění.

-- @predpony
-- Každý řádek se starou předponou: co by s ním udělal převod (příznak + „možná" + stav uvnitř předpony),
-- jaký originál by dostal (stejný soubor má přednost, pak stejný dodavatel + číslo) a kolik je řádků v kategorii.
with predpony as (
  select f.tenant_id, f.id, f.dodavatel, f.dodavatel_ico, f.dodavatel_id, f.cislo_faktury, f.castka_haleru, f.mena,
         f.datum_vystaveni, f.stav, f.duplicita, f.duplicita_rozhodnuti, f.archivovano, f.vytvoreno_kdy,
         app.faktura_vnitrni_stav(f.stav) as vnitrni,
         app.faktura_ma_platby(f.tenant_id, f.id) as ma_platby,
         app.faktura_otisk_souboru(f.tenant_id, f.priloha_cesta, f.odkaz_pdf) as otisk,
         app.faktura_cislo_klic(f.cislo_faktury) as klic
    from public.faktury f
   where (f.stav ilike 'Duplicitní%' or f.stav ilike 'Duplicitni%')
),
firmy as (
  select distinct tenant_id from predpony
),
ostatni as (
  select o.tenant_id, o.id, o.dodavatel, o.dodavatel_ico, o.dodavatel_id, o.vytvoreno_kdy,
         app.faktura_otisk_souboru(o.tenant_id, o.priloha_cesta, o.odkaz_pdf) as otisk,
         app.faktura_cislo_klic(o.cislo_faktury) as klic
    from public.faktury o
    join firmy using (tenant_id)
   where app.faktura_duplicita(o.duplicita_rozhodnuti, o.duplicita, o.stav) is null
),
s_originalem as (
  select p.*, o.id as original,
         case when o.id is null then null when p.otisk is not null and o.otisk = p.otisk then 'soubor' else 'udaje' end as shoda
    from predpony p
    left join lateral (
      select o.id, o.otisk
        from ostatni o
       where o.tenant_id = p.tenant_id and o.id <> p.id
         and ((p.otisk is not null and o.otisk = p.otisk)
              or (p.klic is not null and o.klic = p.klic
                  and app.faktura_stejny_dodavatel(p.tenant_id, p.dodavatel_id, p.dodavatel_ico, p.dodavatel,
                                                   o.dodavatel_id, o.dodavatel_ico, o.dodavatel)))
       order by (p.otisk is not null and o.otisk = p.otisk) desc, o.vytvoreno_kdy, o.id
       limit 1
    ) o on true
),
navrh as (
  select s.*,
         case
           when s.vnitrni is null then 'nečitelná předpona: ponechat, rozhodne člověk v Možných duplicitách'
           when s.duplicita_rozhodnuti = 'je' then 'rozhodnuto „je": ponechat (předpona zůstává)'
           when s.vnitrni in ('Uhrazeno', 'Částečně uhrazeno') and not s.ma_platby
             then 'příznak + „možná", stav Ke kontrole úhrady (zaplaceno bez platby, otázka 220)'
           else 'příznak + „možná", stav ' || s.vnitrni
         end as co_by_se_stalo,
         case
           when s.vnitrni is null or s.duplicita_rozhodnuti = 'je' then s.stav
           when s.vnitrni in ('Uhrazeno', 'Částečně uhrazeno') and not s.ma_platby then 'Ke kontrole úhrady'
           else s.vnitrni
         end as novy_stav
    from s_originalem s
)
select n.co_by_se_stalo,
       count(*) over (partition by n.co_by_se_stalo) as v_kategorii,
       count(*) over () as predpon_celkem,
       n.tenant_id, n.id, n.dodavatel, n.cislo_faktury, n.castka_haleru, n.mena, n.datum_vystaveni,
       n.stav, n.novy_stav, n.duplicita as uz_ma_priznak, n.archivovano, n.ma_platby,
       n.original, n.shoda,
       case when n.original is null and n.vnitrni is not null then 'originál nenalezen — ukáže se jako skupina bez originálu' end as poznamka
  from navrh n
 order by n.co_by_se_stalo, n.tenant_id, n.dodavatel, n.cislo_faktury, n.id;

-- @stejny_soubor_bez_oznaceni
-- Stejný soubor (otisk) u víc faktur jedné firmy, z nichž žádná není označená ani nemá předponu — stará
-- spoušť je nechytila (bez čísla, jiný zápis dodavatele). Nové pravidlo je při vložení chytí; tyhle
-- existující se samy neoznačí (otázka 222).
with otisky as (
  select f.tenant_id, f.id, f.dodavatel, f.cislo_faktury, f.castka_haleru, f.mena, f.stav, f.archivovano, f.vytvoreno_kdy,
         app.faktura_otisk_souboru(f.tenant_id, f.priloha_cesta, f.odkaz_pdf) as otisk,
         app.faktura_duplicita(f.duplicita_rozhodnuti, f.duplicita, f.stav) as dup
    from public.faktury f
),
skupiny as (
  select tenant_id, otisk
    from otisky
   where otisk is not null
   group by tenant_id, otisk
  having count(*) > 1 and count(*) filter (where dup is not null) = 0
)
select o.tenant_id, o.otisk, count(*) over (partition by o.tenant_id, o.otisk) as faktur_se_souborem,
       row_number() over (partition by o.tenant_id, o.otisk order by o.vytvoreno_kdy, o.id) = 1 as byl_by_original,
       o.id, o.dodavatel, o.cislo_faktury, o.castka_haleru, o.mena, o.stav, o.archivovano
  from otisky o
  join skupiny s using (tenant_id, otisk)
 order by o.tenant_id, o.otisk, o.vytvoreno_kdy, o.id;
