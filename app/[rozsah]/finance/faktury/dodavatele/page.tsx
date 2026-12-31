import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { jeRozsahFirmy } from '../../jen-pro-firmu'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { fakturyFirmy, pristupKFakturam } from '@/lib/faktury-pristup'
import { naFaktury, SLOUPCE_FAKTURY, type RadekFaktury } from '@/lib/faktury-sloupce'
import { barvaDodavatele, inicialyDodavatele } from '@/lib/faktury-color'
import { formatCastku, formatDatum } from '@/lib/faktury-format'
import type { Faktura } from '@/lib/faktury-types'
import {
  castkyTextem,
  odkazNaFakturyDodavatele,
  popisObdobi,
  seskupitPodleDodavatele,
  type DodavatelRegistru,
  type FakturaKarty,
} from '@/lib/dodavatel-registr'
import { dodavateleRegistru, doplnitOdkazy, odkazyDoRegistru } from '@/lib/dodavatel-registr-db'
import { pocet } from '@/lib/sklonovani'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../nadpis'

export const dynamic = 'force-dynamic'

/**
 * Faktury podle dodavatele. Přeneseno z faktury-app (src/app/dodavatele);
 * od kroku 6 Finance Fáze 0 je karta dodavatel z registru (Kontakty), když
 * ho faktura má, jinak přesný text názvu z dokladu jako dřív
 * (lib/dodavatel-registr.ts). Součty po měnách, nikdy dohromady; bez
 * duplicit, upomínek, „Ke schválení" a „Odmítnuto"; popisek období podle
 * započtených faktur (dřív stálo „Od 1. 1. 2026" nad vším).
 */

const pole = {
  padding: '6px 10px',
  border: '1px solid var(--line-2)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--paper)',
  color: 'inherit',
  fontSize: '13.5px',
  minHeight: '44px',
} as const

type Nactene = {
  faktury: FakturaKarty[]
  registr: Map<string, DodavatelRegistru>
  /** Odkazy do registru se podařilo načíst (jinak karty jen podle textu). */
  sRegistrem: boolean
}

async function nactiFaktury(tenantId: string): Promise<Nactene> {
  const pristupFaktury = await pristupKFakturam(tenantId)
  if (pristupFaktury.stav !== 'ok') return { faktury: [], registr: new Map(), sRegistrem: false }
  const velikostStranky = 1000
  const vse: Faktura[] = []
  let od = 0
  for (;;) {
    const { data, error } = await fakturyFirmy(pristupFaktury, SLOUPCE_FAKTURY).eq('archivovano', false)
      .order('prijato_kdy', { ascending: false }).order('id', { ascending: true })
      .range(od, od + velikostStranky - 1)
    if (error) { console.error(error); break }
    if (!data || data.length === 0) break
    vse.push(...naFaktury(data as unknown as RadekFaktury[]))
    if (data.length < velikostStranky) break
    od += velikostStranky
  }
  // Odkaz do registru se čte zvlášť (lib/dodavatel-registr-db.ts): když
  // migrace kroku 6 ještě není nebo dotaz spadne, karty jsou podle textu.
  const [odkazy, registr] = await Promise.all([odkazyDoRegistru(pristupFaktury), dodavateleRegistru(pristupFaktury)])
  return { faktury: doplnitOdkazy(vse, odkazy), registr, sRegistrem: odkazy !== null }
}

export default async function FakturyDodavatele({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ hledat?: string }>
}) {
  const { rozsah } = await params
  // Faktury pobočku nemají (oddělená databáze): na pobočce stránka nic
  // nenačte. Brána ve faktury/layout.tsx ji nezastaví — Next stránku
  // vykreslí souběžně a její data by poslal do prohlížeče (kontrola 14. 10.).
  if (!jeRozsahFirmy(rozsah)) return null
  const { hledat } = await searchParams

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>

  const pristup = await zkusPristup(tenantId, 'faktury.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Faktury vidí ten, kdo má právo „Vidět přijaté faktury“.</Sdeleni>
  }

  const nactene = await nactiFaktury(tenantId)
  const dotaz = (hledat ?? '').trim()

  let dodavatele = seskupitPodleDodavatele(nactene.faktury, nactene.registr)
  if (dotaz) {
    const q = dotaz.toLocaleLowerCase('cs')
    dodavatele = dodavatele.filter((d) => d.jmeno.toLocaleLowerCase('cs').includes(q) || (d.ico ?? '').includes(q))
  }

  return (
    <>
      <Nadpis
        oci="Faktury"
        popis={`${dodavatele.length} ${dodavatele.length === 1 ? 'dodavatel' : 'dodavatelů'}. Klikněte na kartu pro historii faktur a celkový odběr.`}
      >
        Podle dodavatele
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px' }}>
        <div style={{ display: 'flex', gap: '12px 20px', flexWrap: 'wrap', alignItems: 'center' }}>
          <form action={`/${rozsah}/finance/faktury/dodavatele`} method="get" style={{ flex: '1 1 240px', maxWidth: '320px' }}>
            <input
              type="text"
              name="hledat"
              placeholder="Hledat dodavatele nebo IČO…"
              aria-label="Hledat dodavatele nebo IČO"
              defaultValue={dotaz}
              style={{ ...pole, width: '100%' }}
            />
          </form>
          <Link href={`/${rozsah}/finance/faktury/dodavatele/navrhy`} style={{ fontSize: '13.5px', minHeight: '44px', display: 'inline-flex', alignItems: 'center' }}>
            Návrhy sloučení dodavatelů →
          </Link>
        </div>
        <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)', maxWidth: '72ch' }}>
          Součty jsou po měnách a bez duplicit, upomínek a dokladů ke schválení nebo odmítnutých.
          {nactene.sRegistrem ? '' : ' Registr dodavatelů se teď nepodařilo načíst — karty jsou podle názvu z dokladu.'}
        </p>

        {dodavatele.length === 0 ? (
          <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>
            {dotaz ? 'Žádný dodavatel neodpovídá hledání.' : 'Zatím žádné faktury s vyplněným dodavatelem.'}
          </p>
        ) : (
          <div style={{ display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fill, minmax(min(260px, 100%), 1fr))' }}>
            {dodavatele.map((d) => {
              const barva = barvaDodavatele(d.jmeno)
              let stitek = { bg: 'var(--dobre-bg)', barva: 'var(--dobre)', text: 'V pořádku' }
              if (d.keKontrole > 0) stitek = { bg: 'var(--pozor-bg)', barva: 'var(--pozor)', text: `${d.keKontrole} ke kontrole` }
              else if (d.poSplatnosti > 0) stitek = { bg: 'var(--bad-bg)', barva: 'var(--bad)', text: d.poSplatnosti === 1 ? 'Po splatnosti' : `${d.poSplatnosti} po splatnosti` }
              else if (d.nezaplaceno > 0) stitek = { bg: 'var(--sunken)', barva: 'var(--muted)', text: `${d.nezaplaceno} neuhrazené` }
              const podpis = [
                d.ico ? `IČO ${d.ico}` : null,
                d.dodavatelId ? 'z registru' : 'podle názvu z dokladu',
                d.zapisuNazvu > 1 ? pocet(d.zapisuNazvu, 'zápis názvu', 'zápisy názvu', 'zápisů názvu') : null,
              ].filter(Boolean).join(' · ')

              return (
                <Link
                  key={d.klic}
                  href={odkazNaFakturyDodavatele(rozsah, d)}
                  style={{
                    display: 'block', textDecoration: 'none', color: 'inherit',
                    background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 'var(--radius-lg)', overflow: 'hidden',
                  }}
                >
                  <div style={{ height: '4px', background: barva }} />
                  <div style={{ padding: '14px', display: 'grid', gap: '10px' }}>
                    <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                      <span style={{ width: '32px', height: '32px', borderRadius: 'var(--radius-full)', background: barva, color: '#fff', fontSize: '12px', display: 'grid', placeItems: 'center', flex: 'none' }}>
                        {inicialyDodavatele(d.jmeno)}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <h3 style={{ margin: 0, fontSize: '14.5px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.jmeno}</h3>
                        <div style={{ fontSize: '12px', color: 'var(--muted)' }}>{podpis}</div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 0 }}>
                        <span style={{ display: 'block', fontSize: '11.5px', color: 'var(--muted)' }}>{popisObdobi(d.od, d.do)}</span>
                        <strong style={{ fontFamily: 'ui-monospace, monospace', overflowWrap: 'anywhere' }}>{castkyTextem(d.castky, formatCastku)}</strong>
                      </div>
                      <div>
                        <span style={{ display: 'block', fontSize: '11.5px', color: 'var(--muted)' }}>Faktur</span>
                        <strong style={{ fontFamily: 'ui-monospace, monospace' }}>{d.pocet}</strong>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: 'var(--radius-full)', background: stitek.bg, color: stitek.barva }}>{stitek.text}</span>
                      <span style={{ fontSize: '11.5px', color: 'var(--muted)' }}>
                        {[d.do ? `poslední ${formatDatum(d.do)}` : null, d.vynechano > 0 ? `mimo součet ${d.vynechano}` : null].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </>
  )
}
