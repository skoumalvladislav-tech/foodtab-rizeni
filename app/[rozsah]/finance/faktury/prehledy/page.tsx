import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { jeRozsahFirmy } from '../../jen-pro-firmu'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { fakturyFirmy, pristupKFakturam } from '@/lib/faktury-pristup'
import { naFaktury, SLOUPCE_FAKTURY, type RadekFaktury } from '@/lib/faktury-sloupce'
import { barvaDodavatele } from '@/lib/faktury-color'
import { formatCastku } from '@/lib/faktury-format'
import { STAV_KE_SCHVALENI, STAV_ODMITNUTO, stavDuplicity, type Faktura } from '@/lib/faktury-types'
import { doplnitRozhodnutiOznacenymSeStavem } from '@/lib/faktury-duplicity-db'
import { doNakladuPrehledu } from '@/lib/faktury-duplicity'
import {
  castkyTextem,
  odkazNaFakturyDodavatele,
  popisObdobi,
  seskupitPodleDodavatele,
  type DodavatelRegistru,
  type FakturaKarty,
} from '@/lib/dodavatel-registr'
import { dodavateleRegistru, doplnitOdkazy, odkazyDoRegistru } from '@/lib/dodavatel-registr-db'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../nadpis'
import PoslatUcetnimu from '../poslat-ucetnimu'

export const dynamic = 'force-dynamic'

/**
 * Faktury — přehledy nákladů a export dat.
 *
 * Přeneseno z faktury-app (src/app/prehledy/page.tsx), beze změny logiky
 * (měsíční vývoj podle DUZP, žebříček dodavatelů, export pro účetního).
 * Odkazy na CSV export vedou na `/api/faktury/export`.
 */

const karta = {
  background: 'var(--card)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-lg)',
  padding: '16px',
} as const

async function nactiFaktury(tenantId: string): Promise<{
  faktury: (Faktura & FakturaKarty)[]
  registr: Map<string, DodavatelRegistru>
  rozhodnutiNactena: boolean
}> {
  const pristupFaktury = await pristupKFakturam(tenantId)
  if (pristupFaktury.stav !== 'ok') return { faktury: [], registr: new Map(), rozhodnutiNactena: true }
  const velikostStranky = 1000
  const vse: Faktura[] = []
  let od = 0
  for (;;) {
    const { data, error } = await fakturyFirmy(pristupFaktury, SLOUPCE_FAKTURY).eq('archivovano', false)
      .order('id', { ascending: true })
      .range(od, od + velikostStranky - 1)
    if (error) { console.error(error); break }
    if (!data || data.length === 0) break
    vse.push(...naFaktury(data as unknown as RadekFaktury[]))
    if (data.length < velikostStranky) break
    od += velikostStranky
  }
  // Dodavatel z registru (krok 6) se čte zvlášť — když migrace ještě není
  // nebo dotaz spadne, žebříček je podle textu názvu jako dřív.
  // Rozhodnutí o duplicitách (krok 7) taky zvlášť — bez nich nejde potvrzenou
  // duplicitu odlišit od možné (doNakladuPrehledu v lib/faktury-duplicity.ts).
  const [odkazy, registr, sRozhodnutim] = await Promise.all([
    odkazyDoRegistru(pristupFaktury),
    dodavateleRegistru(pristupFaktury),
    doplnitRozhodnutiOznacenymSeStavem(pristupFaktury, vse),
  ])
  return { faktury: doplnitOdkazy(sRozhodnutim.faktury, odkazy), registr, rozhodnutiNactena: sRozhodnutim.rozhodnutiNactena }
}

function mesicZDuzp(duzp: string | null): string | null {
  return duzp ? duzp.slice(0, 7) : null
}

function nazevMesice(mesic: string): string {
  const d = new Date(`${mesic}-01T00:00:00`)
  if (Number.isNaN(d.getTime())) return mesic
  const popis = new Intl.DateTimeFormat('cs-CZ', { month: 'long', year: 'numeric' }).format(d)
  return popis.charAt(0).toUpperCase() + popis.slice(1)
}

function tentoMesic(): string {
  return new Date().toISOString().slice(0, 7)
}
function minulyMesic(): string {
  const d = new Date()
  d.setDate(1)
  d.setMonth(d.getMonth() - 1)
  return d.toISOString().slice(0, 7)
}

export default async function FakturyPrehledy({ params }: { params: Promise<{ rozsah: string }> }) {
  const { rozsah } = await params
  // Faktury pobočku nemají (oddělená databáze): na pobočce stránka nic
  // nenačte. Brána ve faktury/layout.tsx ji nezastaví — Next stránku
  // vykreslí souběžně a její data by poslal do prohlížeče (kontrola 14. 10.).
  if (!jeRozsahFirmy(rozsah)) return null

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>

  const pristup = await zkusPristup(tenantId, 'faktury.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Faktury vidí ten, kdo má právo „Vidět přijaté faktury“.</Sdeleni>
  }

  const { faktury: vsechny, registr, rozhodnutiNactena } = await nactiFaktury(tenantId)
  const cekaNaSchvaleni = vsechny.filter((f) => f.status === STAV_KE_SCHVALENI)
  // Dokumenty čekající na schválení a odmítnuté (AI vyhodnotila, že nejde
  // o fakturu) se do přehledu nákladů nepočítají; potvrzená duplicita
  // („Je duplicita", krok 7) taky ne — jedna definice v lib/faktury-types.ts.
  // Bez načteného rozhodnutí se nepočítá žádná označená (a řekne se to).
  const faktury = vsechny.filter((f) => f.status !== STAV_KE_SCHVALENI && f.status !== STAV_ODMITNUTO && doNakladuPrehledu(f, rozhodnutiNactena))
  const vynechaneOznacene = rozhodnutiNactena ? 0 : vsechny.filter((f) => stavDuplicity(f) !== null).length
  const mena = faktury[0]?.currency ?? 'CZK'

  const podleMesice = new Map<string, { celkem: number; pocet: number }>()
  for (const f of faktury) {
    const m = mesicZDuzp(f.duzp)
    if (!m) continue
    const aktualni = podleMesice.get(m) ?? { celkem: 0, pocet: 0 }
    aktualni.celkem += Number(f.amount || 0)
    aktualni.pocet += 1
    podleMesice.set(m, aktualni)
  }
  const mesice = Array.from(podleMesice.entries()).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12)
  const maxMesicniCelkem = Math.max(1, ...mesice.map(([, v]) => v.celkem))
  const celkemSledovano = mesice.reduce((s, [, v]) => s + v.celkem, 0)
  const prumerNaMesic = mesice.length ? celkemSledovano / mesice.length : 0

  // Žebříček dodavatelů: dodavatel z registru, jinak text názvu; součty po
  // měnách (nikdy dohromady), bez duplicit, upomínek, „Ke schválení"
  // a „Odmítnuto" (lib/dodavatel-registr.ts). Období podle započtených faktur.
  const podleDodavatele = seskupitPodleDodavatele(vsechny, registr).filter((k) => k.pocet > 0)
  const nejvyssiOdber = podleDodavatele.slice(0, 8)
  const obdobiOdberu = podleDodavatele.reduce<{ od: string | null; do: string | null }>(
    (o, k) => ({
      od: k.od && (!o.od || k.od < o.od) ? k.od : o.od,
      do: k.do && (!o.do || k.do > o.do) ? k.do : o.do,
    }),
    { od: null, do: null },
  )

  // Možné duplicity čekající na rozhodnutí (příznak i stará předpona, krok 7).
  const duplicity = vsechny.filter((f) => stavDuplicity(f) === 'mozna')

  const exportZaklad = `/api/faktury/export?rozsah=${encodeURIComponent(rozsah)}`

  return (
    <>
      <Nadpis
        oci="Faktury"
        popis="Měsíční vývoj nákladů podle DUZP, žebříček dodavatelů a export pro účetního. Počítáno z nearchivovaných faktur."
      >
        Náklady a export dat
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px' }}>
        <p style={{ margin: 0, fontSize: '13.5px', display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
          <Link href={`/${rozsah}/finance/faktury/prehledy/kategorie`}>Náklady podle kategorie →</Link>
          <Link href={`/${rozsah}/finance/faktury/dodavatele/kategorie`}>Kategorie dodavatelů →</Link>
          <Link href={`/${rozsah}/finance/faktury/dodavatele/navrhy`}>Návrhy sloučení dodavatelů →</Link>
        </p>
        {vynechaneOznacene > 0 ? (
          <p role="status" style={{ ...karta, margin: 0, fontSize: '13.5px', borderColor: 'var(--mosaz)' }}>
            Rozhodnutí o duplicitách se nepodařilo načíst, takže nejde poznat potvrzenou duplicitu od možné.
            Do nákladů se proto nepočítá žádná faktura označená jako duplicita ({vynechaneOznacene}) — zkuste stránku načíst znovu.
          </p>
        ) : null}
        <div style={{ display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))' }}>
          <div style={karta}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Celkem sledováno</span>
            <div style={{ fontSize: '20px', marginTop: '4px' }}>{formatCastku(celkemSledovano, mena)}</div>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>{mesice.length} {mesice.length === 1 ? 'měsíc' : mesice.length < 5 ? 'měsíce' : 'měsíců'}</span>
          </div>
          <div style={karta}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Průměr za měsíc</span>
            <div style={{ fontSize: '20px', marginTop: '4px' }}>{formatCastku(prumerNaMesic, mena)}</div>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>za sledované měsíce</span>
          </div>
          <div style={karta}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Aktivních dodavatelů</span>
            <div style={{ fontSize: '20px', marginTop: '4px' }}>{podleDodavatele.length}</div>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>celkem, z nearchivovaných faktur</span>
          </div>
          <div style={{ ...karta, borderColor: duplicity.length > 0 ? 'var(--mosaz)' : undefined }}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Možné duplicity</span>
            <div style={{ fontSize: '20px', marginTop: '4px', color: duplicity.length > 0 ? 'var(--mosaz)' : undefined }}>{duplicity.length}</div>
            <span style={{ fontSize: '12px' }}>
              {duplicity.length > 0 ? <Link href={`/${rozsah}/finance/faktury/duplicity`}>Rozhodnout →</Link> : <span style={{ color: 'var(--muted)' }}>nic k řešení</span>}
            </span>
          </div>
          <div style={{ ...karta, borderColor: cekaNaSchvaleni.length > 0 ? 'var(--mosaz)' : undefined }}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Čeká na schválení</span>
            <div style={{ fontSize: '20px', marginTop: '4px', color: cekaNaSchvaleni.length > 0 ? 'var(--mosaz)' : undefined }}>{cekaNaSchvaleni.length}</div>
            <span style={{ fontSize: '12px' }}>
              {cekaNaSchvaleni.length > 0 ? <Link href={`/${rozsah}/finance/faktury/schvaleni`}>Zkontrolovat →</Link> : <span style={{ color: 'var(--muted)' }}>nic k řešení</span>}
            </span>
          </div>
        </div>

        <div style={{ display: 'grid', gap: '16px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))' }}>
          <section style={{ ...karta, display: 'grid', gap: '10px' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>Měsíční náklady (podle DUZP)</h2>
            {mesice.length === 0 ? (
              <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Zatím žádná data s vyplněným DUZP.</p>
            ) : (
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '8px' }}>
                {mesice.map(([mesic, stat]) => (
                  <li key={mesic}>
                    <Link
                      href={`/${rozsah}/finance/faktury/seznam?mesic=${mesic}`}
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', textDecoration: 'none', color: 'inherit' }}
                    >
                      <span style={{ width: '110px', flex: 'none', fontSize: '13px' }}>{nazevMesice(mesic)}</span>
                      <span style={{ flex: 1, height: '8px', borderRadius: 'var(--radius-full)', background: 'var(--bg)', overflow: 'hidden' }}>
                        <span style={{ display: 'block', height: '100%', borderRadius: 'var(--radius-full)', background: 'var(--mosaz)', width: `${Math.max(3, (stat.celkem / maxMesicniCelkem) * 100)}%` }} />
                      </span>
                      <span style={{ width: '110px', flex: 'none', textAlign: 'right', fontFamily: 'ui-monospace, monospace', fontSize: '13px' }}>{formatCastku(stat.celkem, mena)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section style={{ ...karta, display: 'grid', gap: '10px' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>Nejvyšší odběr celkem</h2>
            {nejvyssiOdber.length > 0 ? (
              <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)' }}>{popisObdobi(obdobiOdberu.od, obdobiOdberu.do)} · po měnách, bez duplicit a upomínek</p>
            ) : null}
            {nejvyssiOdber.length === 0 ? (
              <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Zatím žádní dodavatelé.</p>
            ) : (
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '8px' }}>
                {nejvyssiOdber.map((d) => (
                  <li key={d.klic}>
                    <Link
                      href={odkazNaFakturyDodavatele(rozsah, d)}
                      style={{ display: 'flex', alignItems: 'center', gap: '8px', textDecoration: 'none', color: 'inherit' }}
                    >
                      <span style={{ width: '8px', height: '8px', borderRadius: 'var(--radius-full)', background: barvaDodavatele(d.jmeno), flex: 'none' }} />
                      <strong style={{ flex: 1, minWidth: 0, fontSize: '14px', overflowWrap: 'anywhere' }}>{d.jmeno}</strong>
                      <span style={{ textAlign: 'right' }}>
                        <span style={{ display: 'block', fontFamily: 'ui-monospace, monospace' }}>{castkyTextem(d.castky, formatCastku)}</span>
                        <small style={{ color: 'var(--muted)' }}>{d.pocet} {d.pocet === 1 ? 'faktura' : d.pocet >= 2 && d.pocet <= 4 ? 'faktury' : 'faktur'}</small>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section style={karta}>
          <p style={{ margin: '0 0 6px', fontSize: '11px', letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--muted)' }}>Export pro účetního</p>
          <p style={{ margin: '0 0 14px', fontSize: '13px', color: 'var(--muted)' }}>CSV se středníkem jako oddělovačem (Excel/Pohoda/Money S3 kompatibilní), v kódování UTF-8.</p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <a href={exportZaklad} className="ft-tl ft-tl-male">Export vše (nearchivované)</a>
            <a href={`${exportZaklad}&mesic=${tentoMesic()}`} className="ft-tl ft-tl-male">Jen tento měsíc</a>
            <a href={`${exportZaklad}&mesic=${minulyMesic()}`} className="ft-tl ft-tl-male">Jen minulý měsíc</a>
            <a href={`${exportZaklad}&kontrola=1`} className="ft-tl ft-tl-male">Jen nutná kontrola</a>
            <a href={`${exportZaklad}&archiv=1`} className="ft-tl ft-tl-male">Export archivu</a>
          </div>
        </section>

        <PoslatUcetnimu rozsah={rozsah} />
      </div>
    </>
  )
}
