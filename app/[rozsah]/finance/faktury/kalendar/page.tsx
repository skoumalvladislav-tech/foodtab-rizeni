import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { jeRozsahFirmy } from '../../jen-pro-firmu'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { fakturyFirmy, pristupKFakturam } from '@/lib/faktury-pristup'
import { naFaktury, SLOUPCE_FAKTURY, type RadekFaktury } from '@/lib/faktury-sloupce'
import { barvaDodavatele, inicialyDodavatele } from '@/lib/faktury-color'
import { formatCastku, formatDatum } from '@/lib/faktury-format'
import { dniPoSplatnosti, rozpadOtevrenych, type Faktura, type RozpadOtevrenych } from '@/lib/faktury-types'
import { castkyOtevrenychTextem, vetaNavic } from '@/lib/faktury-duplicity'
import { doplnitRozhodnutiOznacenym } from '@/lib/faktury-duplicity-db'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../nadpis'
import StavZnacka from '../stav-znacka'

export const dynamic = 'force-dynamic'

/**
 * Faktury — kalendář splatností.
 *
 * Přeneseno z faktury-app (src/app/kalendar/page.tsx) — nezaplacené
 * faktury s vyplněnou splatností, řazené podle dodavatele a pak podle
 * data. Od kroku 7 (Finance Fáze 0) bez archivu a podle jedné definice
 * otevřených (lib/faktury-types.ts): duplicita „je" nikde, možné
 * duplicity a upomínky jen jako věta „navíc …" pod součtem. Součty po
 * měnách, nikdy dohromady.
 */

const karta = {
  background: 'var(--card)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-lg)',
  padding: '16px',
} as const

async function nactiNezaplacene(tenantId: string): Promise<RozpadOtevrenych<Faktura>> {
  const pristupFaktury = await pristupKFakturam(tenantId)
  if (pristupFaktury.stav !== 'ok') return rozpadOtevrenych<Faktura>([])
  const velikostStranky = 1000
  const vse: Faktura[] = []
  let od = 0
  for (;;) {
    const { data, error } = await fakturyFirmy(pristupFaktury, SLOUPCE_FAKTURY).eq('archivovano', false).not('splatnost', 'is', null)
      .order('dodavatel', { ascending: true }).order('splatnost', { ascending: true }).order('id', { ascending: true })
      .range(od, od + velikostStranky - 1)
    if (error) { console.error(error); break }
    if (!data || data.length === 0) break
    vse.push(...naFaktury(data as unknown as RadekFaktury[]))
    if (data.length < velikostStranky) break
    od += velikostStranky
  }
  return rozpadOtevrenych(await doplnitRozhodnutiOznacenym(pristupFaktury, vse))
}

export default async function FakturyKalendar({ params }: { params: Promise<{ rozsah: string }> }) {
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

  const rozpad = await nactiNezaplacene(tenantId)
  const faktury = rozpad.otevreno.faktury
  const navic = vetaNavic(rozpad, formatCastku)
  const poSplatnosti = faktury.filter((f) => dniPoSplatnosti(f.due_date) > 0).length

  return (
    <>
      <Nadpis oci="Faktury" popis="Seřazeno podle dodavatele, pak podle data splatnosti.">
        Kalendář splatností
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px' }}>
        <div style={{ display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))' }}>
          <div style={karta}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Celkem neuhrazeno</span>
            <div style={{ fontSize: '20px', marginTop: '4px' }}>{castkyOtevrenychTextem(rozpad.otevreno.castky, formatCastku)}</div>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>{faktury.length} faktur</span>
            {navic ? (
              <span style={{ display: 'block', fontSize: '12px', color: 'var(--muted)' }}>
                {navic} — <Link href={`/${rozsah}/finance/faktury/duplicity`}>Možné duplicity</Link>
              </span>
            ) : null}
          </div>
          <div style={karta}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Počet faktur</span>
            <div style={{ fontSize: '20px', marginTop: '4px' }}>{faktury.length}</div>
          </div>
          <div style={{ ...karta, borderColor: poSplatnosti > 0 ? 'var(--mosaz)' : undefined }}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Po splatnosti</span>
            <div style={{ fontSize: '20px', marginTop: '4px', color: poSplatnosti > 0 ? 'var(--mosaz)' : undefined }}>{poSplatnosti}</div>
          </div>
        </div>

        {faktury.length === 0 ? (
          <div style={karta}>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Žádné neuhrazené faktury.</p>
          </div>
        ) : (
          <div style={{ ...karta, padding: 0, overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: '13.5px' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
                  <th style={{ padding: '10px 12px', fontWeight: 500 }}>Dodavatel</th>
                  <th style={{ padding: '10px 12px', fontWeight: 500, textAlign: 'right' }}>Částka</th>
                  <th style={{ padding: '10px 12px', fontWeight: 500 }}>Splatnost</th>
                  <th style={{ padding: '10px 12px', fontWeight: 500 }}>Po splatnosti</th>
                  <th style={{ padding: '10px 12px', fontWeight: 500 }}>Stav</th>
                </tr>
              </thead>
              <tbody>
                {faktury.map((f) => {
                  const dni = dniPoSplatnosti(f.due_date)
                  return (
                    <tr key={f.id} style={{ borderTop: '1px solid var(--line)' }}>
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ width: '22px', height: '22px', borderRadius: 'var(--radius-full)', background: barvaDodavatele(f.supplier), color: '#fff', fontSize: '10px', display: 'grid', placeItems: 'center', flex: 'none' }}>
                            {inicialyDodavatele(f.supplier)}
                          </span>
                          {f.supplier || '–'}
                        </div>
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'ui-monospace, monospace' }}>{formatCastku(f.amount, f.currency)}</td>
                      <td style={{ padding: '10px 12px', fontFamily: 'ui-monospace, monospace' }}>{formatDatum(f.due_date)}</td>
                      <td style={{ padding: '10px 12px', fontFamily: 'ui-monospace, monospace' }}>
                        {dni > 0 ? <span style={{ color: 'var(--bad)', fontWeight: 600 }}>{dni} dní</span> : '–'}
                      </td>
                      <td style={{ padding: '10px 12px' }}><StavZnacka stav={f.status} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
