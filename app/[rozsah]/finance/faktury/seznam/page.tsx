import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { jeRozsahFirmy } from '../../jen-pro-firmu'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { fakturyFirmy, pristupKFakturam } from '@/lib/faktury-pristup'
import { hlaskaBrany } from '@/lib/faktury-brana'
import { naFaktury, odkazNaPrilohu, SLOUPCE_FAKTURY, type RadekFaktury } from '@/lib/faktury-sloupce'
import { barvaDodavatele, inicialyDodavatele } from '@/lib/faktury-color'
import { formatCastku, formatDatum } from '@/lib/faktury-format'
import { bezDuplicit, STAV_CASTECNE, STAV_ODMITNUTO, STAV_UHRAZENO, stavDuplicity } from '@/lib/faktury-types'
import { menaNeboCzk, smiOznacitUhrazenou, STAVY_PRO_RUCNI_UHRAZENI, zbyvaZaplatit } from '@/lib/finance-parovani'
import { dodavatelIdZAdresy, pouzitFiltry, type FakturyFiltry } from '@/lib/faktury-filtry'
import { PROC_NESMI_OBNOVIT, PROC_NESMI_RUCNE, smiSchvalit, smiSchvalitVice, STAVY_SCHVALENE } from '@/lib/schvalovani'
import { dodavateleRegistru, odkazyDoRegistru } from '@/lib/dodavatel-registr-db'
import { doplnitRozhodnuti, rozhodnutiDuplicit } from '@/lib/faktury-duplicity-db'
import Sdeleni from '@/app/sdeleni'
import Ikona from '../../../ikona'
import Nadpis from '../../../nadpis'
import {
  archivovatFakturu, obnovitFakturu, odmitnoutAZapamatovat, oznacitUhrazenou, smazatFakturu, vratitNeuhrazenou,
  zapocitatDobropis, zrusitRucniUhradu,
} from '../akce'
import StavZnacka from '../stav-znacka'

export const dynamic = 'force-dynamic'

/**
 * Faktury — seznam.
 *
 * Přeneseno z faktury-app (src/app/faktury/page.tsx) — filtrování,
 * DB-side stránkování (100/stránka) a měsíční chipy beze změny logiky,
 * jen zdroj dat a rám. CSV export (`/api/export` v originále) zatím
 * chybí — viz `docs/hlaseni/faktury-slouceni-stav-2026-09-15.md`.
 */

const STAVY = ['Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno', 'Uhrazeno', STAV_ODMITNUTO]
const NA_STRANU = 100

const karta = {
  background: 'var(--card)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-lg)',
  padding: '16px',
} as const

const pole = {
  padding: '6px 10px',
  border: '1px solid var(--line-2)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--paper)',
  color: 'inherit',
  fontSize: '13.5px',
  minHeight: '44px',
} as const

type RucniUhrada = { id: string; faktura: string; castka_haleru: number; duvod: string; zapocet_id: string | null; transakce_id: string | null }
type FakturaKZapocteni = { id: string; dodavatel: string | null; cislo_faktury: string | null; castka_haleru: number; mena: string | null }

const polickoNabidky = {
  padding: '6px 8px',
  border: '1px solid var(--line-2)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--paper)',
  color: 'inherit',
  font: 'inherit',
  minHeight: '36px',
} as const

const tlacitkoNabidky = { border: 0, background: 'none', cursor: 'pointer', font: 'inherit', textAlign: 'left' } as const

/** Haléře do políčka formuláře: „1234,50". */
function doPole(haleru: number): string {
  return (haleru / 100).toFixed(2).replace('.', ',')
}

function pluralFaktur(n: number): string {
  if (n === 1) return 'faktura'
  if (n >= 2 && n <= 4) return 'faktury'
  return 'faktur'
}

export default async function FakturySeznam({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{
    stav?: string; mesic?: string; kontrola?: string; archiv?: string
    dodavatel?: string; dodavatel_id?: string; hledat?: string; duplicity?: string; strana?: string; odmitnuto?: string; chyba?: string
  }>
}) {
  const { rozsah } = await params
  // Faktury pobočku nemají (oddělená databáze): na pobočce stránka nic
  // nenačte. Brána ve faktury/layout.tsx ji nezastaví — Next stránku
  // vykreslí souběžně a její data by poslal do prohlížeče (kontrola 14. 10.).
  if (!jeRozsahFirmy(rozsah)) return null
  const sp = await searchParams

  const tenantId = await getCurrentTenantId()
  if (!tenantId) {
    return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>
  }

  const pristup = await zkusPristup(tenantId, 'faktury.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Faktury vidí ten, kdo má právo „Vidět přijaté faktury“.</Sdeleni>
  }
  const smiSpravovat = (await zkusPristup(tenantId, 'faktury.manage', rozsah)).stav === 'ok'

  const filtry: FakturyFiltry = {
    archiv: sp.archiv === '1',
    stav: sp.stav,
    kontrola: sp.kontrola === '1',
    mesic: sp.mesic,
    dodavatel: sp.dodavatel,
    // Dodavatel z registru (karty dodavatelů, krok 6) — všechny zápisy názvu.
    dodavatelId: dodavatelIdZAdresy(sp.dodavatel_id),
    hledat: (sp.hledat ?? '').trim(),
    duplicity: sp.duplicity === '1',
  }
  const pozadovanaStrana = Math.max(1, parseInt(sp.strana ?? '1', 10) || 1)

  const pristupFaktury = await pristupKFakturam(tenantId)
  if (pristupFaktury.stav !== 'ok') {
    const h = hlaskaBrany(pristupFaktury)
    return <Sdeleni nadpis={h.nadpis}>{h.text}</Sdeleni>
  }
  const od = (pozadovanaStrana - 1) * NA_STRANU
  // Krok 4: ruční úhrada, započtení dobropisu, jejich zrušení i „Vrátit
  // mezi neuhrazené" pouští databáze (app.smi_rucne_uhradit) jen tomu,
  // kdo schvaluje bez limitu a za celou firmu — částka ručně zapsané
  // úhrady se nedá svázat s limitem (ROZHODNOUT, otázka 162).
  const smiRucne = smiSpravovat
    ? await smiSchvalit(pristupFaktury.supabase, tenantId, { castkaHaleru: null, mena: null, pobockaId: null })
    : false

  let dotazDat = fakturyFirmy(pristupFaktury, SLOUPCE_FAKTURY)
    .order('duzp', { ascending: false, nullsFirst: false }).order('id', { ascending: true })
  dotazDat = pouzitFiltry(dotazDat, filtry)

  let dotazPoctu = fakturyFirmy(pristupFaktury, 'id', { count: 'exact', head: true })
  dotazPoctu = pouzitFiltry(dotazPoctu, filtry)

  const [{ data, error }, { count }, { count: archivovanychCelkem }] = await Promise.all([
    dotazDat.range(od, od + NA_STRANU - 1),
    dotazPoctu,
    fakturyFirmy(pristupFaktury, 'id', { count: 'exact', head: true }).eq('archivovano', true),
  ])

  if (error) console.error(error)
  const nactene = naFaktury(data as unknown as RadekFaktury[] | null)
  const celkem = count ?? 0
  const celkemStran = Math.max(1, Math.ceil(celkem / NA_STRANU))
  const aktualniStrana = Math.min(pozadovanaStrana, celkemStran)

  // Registr dodavatelů (krok 6) zvlášť: odkaz řádku na dodavatele z registru
  // a jméno do nadpisu. Když se nepodaří, odkazy jsou podle textu jako dřív.
  // Rozhodnutí o duplicitě (krok 7) taky zvlášť — „je" vs. „možná" u štítku;
  // bez něj (migrace ještě není) jsou všechny označené „možná".
  const [odkazyRadku, dodavatelFiltru, rozhodnutiRadku] = await Promise.all([
    nactene.length > 0 ? odkazyDoRegistru(pristupFaktury, nactene.map((f) => f.id)) : Promise.resolve(null),
    filtry.dodavatelId ? dodavateleRegistru(pristupFaktury, [filtry.dodavatelId]) : Promise.resolve(null),
    nactene.length > 0 ? rozhodnutiDuplicit(pristupFaktury, nactene.map((f) => f.id)) : Promise.resolve(null),
  ])
  const radky = doplnitRozhodnuti(nactene, rozhodnutiRadku)
  const jmenoDodavatele = filtry.dodavatelId
    ? (dodavatelFiltru?.get(filtry.dodavatelId)?.nazev || 'Dodavatel z Kontaktů')
    : filtry.dodavatel

  // Ruční úhrady, zbytek k zaplacení a faktury k započtení dobropisu —
  // jen pro řádky téhle stránky a jen pro správce (formuláře v nabídce
  // řádku). Párování čte jen ten, kdo vidí platbu (pravidla Plateb):
  // bez práva na Finance může zbytek vyjít vyšší — databáze víc než
  // zbytek stejně nepustí a řekne, kolik zbývá (rucne_uhradit_fakturu).
  const uhrazeno = new Map<string, number>()
  const aktivniUhrady = new Map<string, RucniUhrada[]>()
  const kZapocteni = new Map<string, FakturaKZapocteni[]>()
  if (smiSpravovat && radky.length > 0) {
    const idRadku = radky.map((f) => f.id)
    const [parovaniRes, uhradyRes] = await Promise.all([
      pristupFaktury.supabase.from('platby_faktury').select('faktura, castka_haleru')
        .eq('tenant_id', tenantId).eq('stav', 'potvrzeno').in('faktura', idRadku),
      pristupFaktury.supabase.from('faktury_rucni_uhrady').select('id, faktura, castka_haleru, duvod, zapocet_id, transakce_id')
        .eq('tenant_id', tenantId).is('zruseno_kdy', null).in('faktura', idRadku).order('zapsano_kdy', { ascending: true }),
    ])
    for (const a of (parovaniRes.data ?? []) as { faktura: string; castka_haleru: number }[]) {
      uhrazeno.set(a.faktura, (uhrazeno.get(a.faktura) ?? 0) + a.castka_haleru)
    }
    for (const u of (uhradyRes.data ?? []) as RucniUhrada[]) {
      uhrazeno.set(u.faktura, (uhrazeno.get(u.faktura) ?? 0) + u.castka_haleru)
      aktivniUhrady.set(u.faktura, [...(aktivniUhrady.get(u.faktura) ?? []), u])
    }

    // Dobropis → otevřené kladné faktury téhož dodavatele (stejné IČO nebo
    // stejné jméno) ve stejné měně. Jen nabídka: dodavatele, měnu i zbytky
    // ověří databáze znovu (zapocitat_dobropis).
    for (const d of radky.filter((f) => f.castka_haleru < 0 && smiOznacitUhrazenou(f.status) && !f.is_archived && stavDuplicity(f) === null)) {
      const ico = (d.supplier_ico ?? '').trim()
      const jmeno = (d.supplier ?? '').trim()
      const otevreneFaktury = () => bezDuplicit(fakturyFirmy(pristupFaktury, 'id, dodavatel, cislo_faktury, castka_haleru, mena')
        .gt('castka_haleru', 0).in('stav', [...STAVY_PRO_RUCNI_UHRAZENI]).eq('archivovano', false))
        .neq('id', d.id).order('splatnost', { ascending: true, nullsFirst: false }).limit(30)
      const [podleIco, podleJmena] = await Promise.all([
        ico ? otevreneFaktury().eq('dodavatel_ico', ico) : Promise.resolve({ data: [] }),
        jmeno ? otevreneFaktury().ilike('dodavatel', jmeno.replace(/[%_\\]/g, (z) => `\\${z}`)) : Promise.resolve({ data: [] }),
      ])
      const nalezene = new Map<string, FakturaKZapocteni>()
      for (const k of [...(podleIco.data ?? []), ...(podleJmena.data ?? [])] as unknown as FakturaKZapocteni[]) {
        if (menaNeboCzk(k.mena) === menaNeboCzk(d.currency)) nalezene.set(k.id, k)
      }
      if (nalezene.size > 0) kZapocteni.set(d.id, [...nalezene.values()])
    }
  }

  // Krok 4: archivovanou fakturu ve schváleném stavu obnovení vrací
  // k úhradě — databáze to pustí jen s právem „Schvalovat nákupy
  // a platby" na její částku (obnovit_fakturu_z_archivu). Faktura
  // pobočku nemá. Tlačítko podle toho jen zamkne — rozhoduje databáze.
  const smiObnovit = new Map<string, boolean>()
  const kObnoveni = smiSpravovat ? radky.filter((f) => f.is_archived && STAVY_SCHVALENE.includes(f.status ?? '')) : []
  if (kObnoveni.length > 0) {
    const ano = await smiSchvalitVice(pristupFaktury.supabase, tenantId, kObnoveni.map((f) => ({
      castkaHaleru: f.castka_haleru,
      mena: f.currency ?? '',
      pobockaId: null,
    })))
    kObnoveni.forEach((f, i) => smiObnovit.set(f.id, ano[i] === true))
  }
  const obnovitNejde = (f: { id: string; is_archived: boolean; status: string | null }) =>
    f.is_archived && STAVY_SCHVALENE.includes(f.status ?? '') && !smiObnovit.get(f.id)

  // Měsíce DUZP pro chipy — nezávisle na ostatních filtrech, čte se jen sloupec duzp.
  const mesicniDotaz = fakturyFirmy(pristupFaktury, 'duzp').eq('archivovano', filtry.archiv)
  const { data: mesicniData } = filtry.archiv || filtry.stav === STAV_ODMITNUTO
    ? await mesicniDotaz
    : await mesicniDotaz.neq('stav', STAV_ODMITNUTO)
  const mesice = Array.from(new Set(
    ((mesicniData ?? []) as unknown as { duzp: string | null }[]).map((r) => r.duzp?.slice(0, 7)).filter((x): x is string => Boolean(x)),
  )).sort((a, b) => b.localeCompare(a))

  // Nad frontou „Nutná ruční kontrola" karta nového přečtení (krok 8):
  // kolik návrhů čeká na potvrzení. Bez migrace (nebo při chybě) bez počtu.
  const navrhyPrecteni = filtry.kontrola && !filtry.archiv
    ? await pristupFaktury.supabase.from('faktury_navrhy_precteni').select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId).eq('stav', 'navrh')
    : null
  const cekaNavrhu = navrhyPrecteni && !navrhyPrecteni.error ? (navrhyPrecteni.count ?? 0) : 0

  const zaklad = `/${rozsah}/finance/faktury/seznam`
  function stavPole(prepis: Partial<Record<'stav' | 'mesic' | 'kontrola' | 'archiv' | 'dodavatel' | 'dodavatel_id' | 'hledat' | 'duplicity', string | undefined>>) {
    const p = new URLSearchParams()
    const hodnoty = {
      stav: 'stav' in prepis ? prepis.stav : filtry.stav,
      mesic: 'mesic' in prepis ? prepis.mesic : filtry.mesic,
      kontrola: 'kontrola' in prepis ? prepis.kontrola : (filtry.kontrola ? '1' : undefined),
      archiv: 'archiv' in prepis ? prepis.archiv : (filtry.archiv ? '1' : undefined),
      dodavatel: 'dodavatel' in prepis ? prepis.dodavatel : filtry.dodavatel,
      dodavatel_id: 'dodavatel_id' in prepis ? prepis.dodavatel_id : filtry.dodavatelId,
      hledat: 'hledat' in prepis ? prepis.hledat : (filtry.hledat || undefined),
      duplicity: 'duplicity' in prepis ? prepis.duplicity : (filtry.duplicity ? '1' : undefined),
    }
    for (const [k, v] of Object.entries(hodnoty)) if (v) p.set(k, v)
    const qs = p.toString()
    return qs ? `${zaklad}?${qs}` : zaklad
  }
  function stranaOdkaz(cil: number) {
    const p = new URLSearchParams(stavPole({}).split('?')[1])
    if (cil > 1) p.set('strana', String(cil))
    const qs = p.toString()
    return qs ? `${zaklad}?${qs}` : zaklad
  }

  const nadpis = filtry.archiv ? 'Archivované faktury' : jmenoDodavatele || 'Všechny faktury'
  const popis = filtry.dodavatelId
    ? `Faktury dodavatele ${jmenoDodavatele} z Kontaktů (všechny zápisy názvu na dokladech). ${celkem} ${pluralFaktur(celkem)}.`
    : filtry.dodavatel
      ? `Faktury od dodavatele ${filtry.dodavatel}. ${celkem} ${pluralFaktur(celkem)}.`
      : `${celkem} ${pluralFaktur(celkem)}${filtry.archiv ? '' : ' od 1. 1. 2026'}.`

  return (
    <>
      <Nadpis oci="Faktury" popis={popis}>{nadpis}</Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px' }}>
        {sp.odmitnuto ? (
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--mosaz)' }}>
            Doklad je odmítnutý a v archivu. Ostatní faktury dodavatele zůstaly, jak byly.
          </p>
        ) : null}

        {sp.chyba ? <p role="alert" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>{sp.chyba}</p> : null}

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {filtry.dodavatel || filtry.dodavatelId ? (
            <Link href={stavPole({ dodavatel: undefined, dodavatel_id: undefined })} className="ft-tl ft-tl-male">← Všichni dodavatelé</Link>
          ) : null}
          <Link
            href={stavPole({ archiv: filtry.archiv ? undefined : '1', stav: undefined, kontrola: undefined, mesic: undefined, dodavatel: undefined, dodavatel_id: undefined })}
            className="ft-tl ft-tl-male"
          >
            {filtry.archiv ? '← Zpět na faktury' : `Archivované (${archivovanychCelkem ?? 0})`}
          </Link>
        </div>

        {!filtry.archiv ? (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <Link href={stavPole({ stav: undefined, kontrola: undefined })} className="ft-tl ft-tl-male" style={!filtry.stav && !filtry.kontrola ? { borderColor: 'var(--mosaz)' } : undefined}>Vše</Link>
            {STAVY.map((s) => (
              <Link key={s} href={stavPole({ stav: s, kontrola: undefined })} className="ft-tl ft-tl-male" style={filtry.stav === s ? { borderColor: 'var(--mosaz)' } : undefined}>{s}</Link>
            ))}
            <Link href={stavPole({ stav: undefined, kontrola: '1' })} className="ft-tl ft-tl-male" style={filtry.kontrola ? { borderColor: 'var(--mosaz)' } : undefined}>Nutná ruční kontrola</Link>
            <Link href={stavPole({ duplicity: filtry.duplicity ? undefined : '1' })} className="ft-tl ft-tl-male" style={filtry.duplicity ? { borderColor: 'var(--mosaz)' } : undefined}>Duplicitní</Link>

            <form action={zaklad} method="get" style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
              {filtry.stav ? <input type="hidden" name="stav" value={filtry.stav} /> : null}
              {filtry.mesic ? <input type="hidden" name="mesic" value={filtry.mesic} /> : null}
              {filtry.kontrola ? <input type="hidden" name="kontrola" value="1" /> : null}
              {filtry.dodavatel ? <input type="hidden" name="dodavatel" value={filtry.dodavatel} /> : null}
              {filtry.dodavatelId ? <input type="hidden" name="dodavatel_id" value={filtry.dodavatelId} /> : null}
              <input type="text" name="hledat" placeholder="Hledat…" defaultValue={filtry.hledat} style={pole} />
              <button type="submit" className="ft-tl ft-tl-male">Hledat</button>
            </form>
          </div>
        ) : null}

        {mesice.length > 0 ? (
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', color: 'var(--faint)' }}>Měsíc DUZP:</span>
            <Link href={stavPole({ mesic: undefined })} className="ft-tl ft-tl-male" style={!filtry.mesic ? { borderColor: 'var(--mosaz)' } : undefined}>všechny</Link>
            {mesice.map((m) => (
              <Link key={m} href={stavPole({ mesic: m })} className="ft-tl ft-tl-male" style={filtry.mesic === m ? { borderColor: 'var(--mosaz)' } : undefined}>{m}</Link>
            ))}
          </div>
        ) : null}

        {navrhyPrecteni ? (
          <div style={{ ...karta, display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center', borderColor: 'var(--mosaz)' }}>
            <p style={{ margin: 0, fontSize: '13.5px', flex: '1 1 260px' }}>
              Faktury z fronty, které mají soubor ve Foodtabu, může AI přečíst znovu — výsledek je jen návrh k potvrzení.
              {cekaNavrhu > 0 ? ` Čeká ${cekaNavrhu} ${cekaNavrhu === 1 ? 'návrh' : cekaNavrhu < 5 ? 'návrhy' : 'návrhů'}.` : ''}
            </p>
            <Link href={`/${rozsah}/finance/faktury/precteni`} className="ft-tl ft-tl-male">Přečíst frontu znovu →</Link>
          </div>
        ) : null}

        {radky.length === 0 ? (
          <div style={karta}>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>
              {filtry.archiv ? 'Žádné archivované faktury.' : 'Žádné faktury neodpovídají filtru.'}
            </p>
          </div>
        ) : (
          <div style={{ ...karta, padding: 0, overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: '13.5px' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
                  <th style={{ padding: '10px 12px', fontWeight: 500 }}>Dodavatel</th>
                  <th style={{ padding: '10px 12px', fontWeight: 500 }}>Č. faktury</th>
                  <th style={{ padding: '10px 12px', fontWeight: 500, textAlign: 'right' }}>Částka</th>
                  <th style={{ padding: '10px 12px', fontWeight: 500 }}>DUZP</th>
                  <th style={{ padding: '10px 12px', fontWeight: 500 }}>Splatnost</th>
                  <th style={{ padding: '10px 12px', fontWeight: 500 }}>Stav</th>
                  <th style={{ padding: '10px 12px', fontWeight: 500 }}>Soubor</th>
                  {smiSpravovat ? <th style={{ padding: '10px 12px' }} /> : null}
                </tr>
              </thead>
              <tbody>
                {radky.map((f) => (
                  <tr key={f.id} style={{ borderTop: '1px solid var(--line)' }}>
                    <td style={{ padding: '10px 12px' }}>
                      <Link
                        href={odkazyRadku?.get(f.id)
                          ? stavPole({ dodavatel_id: odkazyRadku.get(f.id), dodavatel: undefined })
                          : stavPole({ dodavatel: f.supplier || undefined, dodavatel_id: undefined })}
                        style={{ display: 'flex', alignItems: 'center', gap: '8px', textDecoration: 'none', color: 'inherit' }}>
                        <span style={{ width: '22px', height: '22px', borderRadius: 'var(--radius-full)', background: barvaDodavatele(f.supplier), color: '#fff', fontSize: '10px', display: 'grid', placeItems: 'center', flex: 'none' }}>
                          {inicialyDodavatele(f.supplier)}
                        </span>
                        {f.supplier || '–'}
                      </Link>
                    </td>
                    <td style={{ padding: '10px 12px', fontFamily: 'ui-monospace, monospace' }}>{f.invoice_number || '–'}</td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'ui-monospace, monospace' }}>{formatCastku(f.amount, f.currency)}</td>
                    <td style={{ padding: '10px 12px', fontFamily: 'ui-monospace, monospace' }}>{formatDatum(f.duzp)}</td>
                    <td style={{ padding: '10px 12px', fontFamily: 'ui-monospace, monospace' }}>{formatDatum(f.due_date)}</td>
                    <td style={{ padding: '10px 12px' }}>
                      <StavZnacka stav={f.status} />
                      {stavDuplicity(f) === 'je' ? (
                        <span title="Potvrzená duplicita — nepočítá se do součtů, párování ani upomínek" style={{ marginLeft: '4px', fontSize: '11px', padding: '2px 6px', borderRadius: 'var(--radius-full)', background: 'var(--bad-bg)', color: 'var(--bad)' }}>
                          Duplicita
                        </span>
                      ) : stavDuplicity(f) === 'mozna' && f.is_archived ? (
                        // Bez odkazu: Možné duplicity archivované faktury neukazují.
                        <span title="Možná duplicita v archivu — rozhodnete o ní po Obnovit" style={{ marginLeft: '4px', fontSize: '11px', padding: '2px 6px', borderRadius: 'var(--radius-full)', background: 'var(--bad-bg)', color: 'var(--bad)' }}>
                          Možná duplicita
                        </span>
                      ) : stavDuplicity(f) === 'mozna' ? (
                        <Link href={`/${rozsah}/finance/faktury/duplicity`} title="Možná duplicita — rozhodněte v Možných duplicitách" style={{ marginLeft: '4px', fontSize: '11px', padding: '2px 6px', borderRadius: 'var(--radius-full)', background: 'var(--bad-bg)', color: 'var(--bad)', textDecoration: 'none' }}>
                          Možná duplicita
                        </Link>
                      ) : null}
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      {odkazNaPrilohu(f) ? <a href={odkazNaPrilohu(f) ?? undefined} target="_blank" rel="noreferrer">PDF</a> : null}
                      {odkazNaPrilohu(f) && f.onedrive_url ? ' · ' : null}
                      {f.onedrive_url ? <a href={f.onedrive_url} target="_blank" rel="noreferrer">OneDrive</a> : null}
                      {!odkazNaPrilohu(f) && !f.onedrive_url ? '–' : null}
                    </td>
                    {smiSpravovat ? (
                      <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                        {/*
                          Kebab menu — UX redesign, oddíl 41: víc
                          tlačítek natěsno v jedné buňce se sbalí do
                          "•••" (stejný vzor jako Nastavení → Lidé).
                        */}
                        <details className="ft-kebab">
                          <summary aria-label={`Akce pro fakturu ${f.invoice_number || f.id}`}>
                            <Ikona klic="tecky" />
                          </summary>
                          <div className="ft-kebab-panel">
                            {!smiRucne && (f.status === STAV_UHRAZENO || f.status === STAV_CASTECNE || smiOznacitUhrazenou(f.status)
                              || (aktivniUhrady.get(f.id) ?? []).length > 0) ? (
                              <small style={{ display: 'block', padding: '6px 10px', fontSize: '12px', color: 'var(--mosaz)', maxWidth: '260px' }}>
                                {PROC_NESMI_RUCNE}
                              </small>
                            ) : null}
                            {f.status === STAV_UHRAZENO || f.status === STAV_CASTECNE ? (
                              <form action={vratitNeuhrazenou}>
                                <input type="hidden" name="rozsah" value={rozsah} />
                                <input type="hidden" name="id" value={f.id} />
                                <button type="submit" className="ft-kebab-polozka" style={tlacitkoNabidky} disabled={!smiRucne} title={smiRucne ? undefined : PROC_NESMI_RUCNE}>
                                  Vrátit mezi neuhrazené
                                </button>
                              </form>
                            ) : null}
                            {smiOznacitUhrazenou(f.status) && zbyvaZaplatit(f.castka_haleru, uhrazeno.get(f.id) ?? 0) > 0 ? (
                              // Ruční úhrada: částka v měně faktury (předvyplněný zbytek,
                              // u dobropisu kladně) a důvod (zůstane i s autorem).
                              <form action={oznacitUhrazenou} style={{ display: 'grid', gap: '6px', padding: '6px 10px' }}>
                                <input type="hidden" name="rozsah" value={rozsah} />
                                <input type="hidden" name="id" value={f.id} />
                                <input
                                  type="text"
                                  name="castka"
                                  required
                                  inputMode="decimal"
                                  defaultValue={doPole(zbyvaZaplatit(f.castka_haleru, uhrazeno.get(f.id) ?? 0))}
                                  aria-label={`Uhrazená částka (${f.currency || 'CZK'})`}
                                  style={polickoNabidky}
                                />
                                <input
                                  type="text"
                                  name="duvod"
                                  required
                                  minLength={5}
                                  maxLength={300}
                                  placeholder="Proč zaplaceno mimo výpis"
                                  aria-label="Důvod ruční úhrady"
                                  style={polickoNabidky}
                                />
                                <button type="submit" className="ft-kebab-polozka" style={tlacitkoNabidky} disabled={!smiRucne} title={smiRucne ? undefined : PROC_NESMI_RUCNE}>
                                  {f.castka_haleru < 0 ? 'Označit dobropis jako vyrovnaný' : 'Označit jako uhrazenou'}
                                </button>
                              </form>
                            ) : null}
                            {(kZapocteni.get(f.id) ?? []).length > 0 ? (
                              // Dobropis proti otevřené faktuře téhož dodavatele.
                              <form action={zapocitatDobropis} style={{ display: 'grid', gap: '6px', padding: '6px 10px' }}>
                                <input type="hidden" name="rozsah" value={rozsah} />
                                <input type="hidden" name="id" value={f.id} />
                                <select name="faktura" required aria-label="Faktura, proti které se dobropis započte" style={polickoNabidky}>
                                  {(kZapocteni.get(f.id) ?? []).map((k) => (
                                    <option key={k.id} value={k.id}>
                                      {`${k.cislo_faktury || 'bez čísla'} · ${formatCastku(k.castka_haleru / 100, k.mena || 'CZK')}`}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  name="castka"
                                  required
                                  inputMode="decimal"
                                  defaultValue={doPole(zbyvaZaplatit(f.castka_haleru, uhrazeno.get(f.id) ?? 0))}
                                  aria-label={`Započítaná částka (${f.currency || 'CZK'})`}
                                  style={polickoNabidky}
                                />
                                <input
                                  type="text"
                                  name="duvod"
                                  required
                                  minLength={5}
                                  maxLength={300}
                                  placeholder="Důvod započtení"
                                  aria-label="Důvod započtení dobropisu"
                                  style={polickoNabidky}
                                />
                                <button type="submit" className="ft-kebab-polozka" style={tlacitkoNabidky} disabled={!smiRucne} title={smiRucne ? undefined : PROC_NESMI_RUCNE}>
                                  Započíst proti faktuře
                                </button>
                              </form>
                            ) : null}
                            {(aktivniUhrady.get(f.id) ?? []).map((u) => (
                              // Zrušení jedné ruční úhrady (započtení zruší databáze celé, oba doklady).
                              <form key={u.id} action={zrusitRucniUhradu} style={{ display: 'grid', gap: '6px', padding: '6px 10px', borderTop: '1px solid var(--line)' }}>
                                <input type="hidden" name="rozsah" value={rozsah} />
                                <input type="hidden" name="uhrada_id" value={u.id} />
                                <span style={{ fontSize: '12.5px', color: 'var(--muted)' }}>
                                  {u.zapocet_id ? 'Započtení dobropisu' : 'Ruční úhrada'} {formatCastku(u.castka_haleru / 100, f.currency)} — {u.duvod}
                                </span>
                                <input
                                  type="text"
                                  name="duvod"
                                  required
                                  minLength={5}
                                  maxLength={300}
                                  placeholder="Proč rušíte"
                                  aria-label="Důvod zrušení ruční úhrady"
                                  style={polickoNabidky}
                                />
                                <button type="submit" className="ft-kebab-polozka" style={tlacitkoNabidky} disabled={!smiRucne} title={smiRucne ? undefined : PROC_NESMI_RUCNE}>
                                  {u.zapocet_id ? 'Zrušit započtení' : 'Zrušit ruční úhradu'}
                                </button>
                              </form>
                            ))}
                            {obnovitNejde(f) ? (
                              <small style={{ display: 'block', padding: '6px 10px', fontSize: '12px', color: 'var(--mosaz)', maxWidth: '260px' }}>
                                {PROC_NESMI_OBNOVIT}
                              </small>
                            ) : null}
                            <form action={f.is_archived ? obnovitFakturu : archivovatFakturu}>
                              <input type="hidden" name="rozsah" value={rozsah} />
                              <input type="hidden" name="id" value={f.id} />
                              <button type="submit" className="ft-kebab-polozka" style={{ border: 0, background: 'none', cursor: 'pointer', font: 'inherit', textAlign: 'left' }}
                                disabled={obnovitNejde(f)} title={obnovitNejde(f) ? PROC_NESMI_OBNOVIT : undefined}>
                                {f.is_archived ? 'Obnovit' : 'Archivovat'}
                              </button>
                            </form>
                            {stavDuplicity(f) !== null && f.is_archived ? (
                              // Možné duplicity ukazují jen nearchivované faktury — odkaz by
                              // vedl na stránku, kde tahle není. Rozhoduje se až po Obnovit.
                              // ROZHODNOUT (otázka 239): jinak ukázat v Možných duplicitách
                              // i archivované (fakturyKDuplicitam bez filtru archivu, se štítkem).
                              <span className="ft-kebab-polozka" style={{ color: 'var(--muted)', cursor: 'default' }}>
                                V archivu — o duplicitě rozhodnete po Obnovit
                              </span>
                            ) : stavDuplicity(f) !== null ? (
                              // Duplicita se nemaže ani neodmítá — rozhoduje se o ní (krok 7).
                              <Link href={`/${rozsah}/finance/faktury/duplicity`} className="ft-kebab-polozka">
                                Rozhodnout o duplicitě
                              </Link>
                            ) : (
                              <form action={smazatFakturu}>
                                <input type="hidden" name="rozsah" value={rozsah} />
                                <input type="hidden" name="id" value={f.id} />
                                <button type="submit" className="ft-kebab-polozka" style={{ border: 0, background: 'none', cursor: 'pointer', font: 'inherit', textAlign: 'left' }}>
                                  Smazat
                                </button>
                              </form>
                            )}
                            {!f.is_archived && f.status !== STAV_ODMITNUTO && stavDuplicity(f) === null ? (
                              <form action={odmitnoutAZapamatovat}>
                                <input type="hidden" name="rozsah" value={rozsah} />
                                <input type="hidden" name="id" value={f.id} />
                                <input type="hidden" name="druh" value="not_invoice" />
                                <button
                                  type="submit"
                                  className="ft-kebab-polozka"
                                  style={{ border: 0, background: 'none', cursor: 'pointer', font: 'inherit', textAlign: 'left' }}
                                  title="Odmítnout jen tenhle doklad jako „není faktura“ (do archivu, nic se nemaže) a zapamatovat pro AI — ostatní faktury dodavatele zůstávají"
                                >
                                  Není faktura
                                </button>
                              </form>
                            ) : null}
                          </div>
                        </details>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {celkemStran > 1 ? (
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', justifyContent: 'center' }}>
            {aktualniStrana > 1 ? (
              <Link href={stranaOdkaz(aktualniStrana - 1)} className="ft-tl ft-tl-male">← Předchozí</Link>
            ) : <span style={{ opacity: 0.4 }}>← Předchozí</span>}
            <span style={{ fontSize: '12.5px', color: 'var(--muted)', fontFamily: 'ui-monospace, monospace' }}>
              Stránka {aktualniStrana} z {celkemStran}
            </span>
            {aktualniStrana < celkemStran ? (
              <Link href={stranaOdkaz(aktualniStrana + 1)} className="ft-tl ft-tl-male">Další →</Link>
            ) : <span style={{ opacity: 0.4 }}>Další →</span>}
          </div>
        ) : null}
      </div>
    </>
  )
}
