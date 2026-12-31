import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { jeRozsahFirmy } from '../../jen-pro-firmu'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../nadpis'
import { zalozitFakturu } from '../akce'
import { MENY_RUCNIHO_ZADANI } from '@/lib/faktury-types'
import { NAZEV_PRAVA_SCHVALOVAT } from '@/lib/schvalovani'

export const dynamic = 'force-dynamic'

/**
 * Faktury — ruční zadání.
 *
 * Přeneseno z faktury-app (src/app/faktury/nova/page.tsx) — pro doklady
 * mimo e-mailový příjem (papírový doklad, platba na místě). Odkaz na
 * tuhle stránku je jen tlačítko na Přehledu (`+ Zadat fakturu ručně"),
 * ne položka levého sloupce — stejně jako v originále.
 */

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
  width: '100%',
  minHeight: '44px',
} as const

const popisek = { display: 'block', fontSize: '13px', color: 'var(--muted)', marginBottom: '4px' } as const


export default async function FakturyNova({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ chyba?: string }>
}) {
  const { rozsah } = await params
  // Faktury pobočku nemají (oddělená databáze): na pobočce stránka nic
  // nenačte. Brána ve faktury/layout.tsx ji nezastaví — Next stránku
  // vykreslí souběžně a její data by poslal do prohlížeče (kontrola 14. 10.).
  if (!jeRozsahFirmy(rozsah)) return null
  const { chyba } = await searchParams

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>

  const pristup = await zkusPristup(tenantId, 'faktury.manage', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Zadávat faktury smí ten, kdo má právo „Zadávat, schvalovat a mazat faktury“.</Sdeleni>
  }

  return (
    <>
      <Nadpis
        oci="Faktury"
        popis="Pro doklady mimo e-mailový příjem — papírový doklad nebo platba na místě. Položky s * jsou povinné."
        vpravo={<Link href={`/${rozsah}/finance/faktury`} className="ft-tl">← Zpět na faktury</Link>}
      >
        Zadat fakturu ručně
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', maxWidth: '640px' }}>
        {chyba ? (
          <p style={{ margin: '0 0 12px', fontSize: '13px', color: 'var(--bad)' }}>
            Fakturu se nepodařilo uložit: {chyba}
          </p>
        ) : null}

        <form action={zalozitFakturu} encType="multipart/form-data" style={{ ...karta, display: 'grid', gap: '14px' }}>
          <input type="hidden" name="rozsah" value={rozsah} />

          <label>
            <span style={popisek}>Vyfotit / nahrát fakturu</span>
            <input type="file" name="fotografie" accept="image/jpeg,image/png,image/webp,application/pdf" style={pole} />
            <small style={{ display: 'block', marginTop: '6px', fontSize: '12px', color: 'var(--muted)' }}>
              Volitelné — JPEG, PNG, WebP nebo PDF do 1 MB (větší fotku zmenšete). Uloží se k faktuře (neveřejně, otevře ho jen ten, kdo vidí Faktury).
            </small>
          </label>

          <label>
            <span style={popisek}>Dodavatel *</span>
            <input type="text" name="supplier" required placeholder="např. Bidfood Czech Republic" style={pole} />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: '12px' }}>
            <label>
              <span style={popisek}>IČO dodavatele</span>
              <input type="text" name="supplier_ico" placeholder="12345678" style={pole} />
            </label>
            <label>
              <span style={popisek}>Číslo účtu dodavatele</span>
              <input type="text" name="supplier_account" placeholder="123456789/0100" style={pole} />
            </label>
            <label>
              <span style={popisek}>Číslo faktury</span>
              <input type="text" name="invoice_number" style={pole} />
            </label>
            <label>
              <span style={popisek}>Variabilní symbol</span>
              <input type="text" name="variable_symbol" style={pole} />
            </label>
            <label>
              <span style={popisek}>Částka *</span>
              <input type="number" name="amount" step="0.01" min="0" required placeholder="0.00" style={pole} />
            </label>
            <label>
              <span style={popisek}>Měna</span>
              <select name="currency" defaultValue="CZK" style={pole}>
                {MENY_RUCNIHO_ZADANI.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
            <label>
              <span style={popisek}>Datum vystavení</span>
              <input type="date" name="issue_date" style={pole} />
            </label>
            <label>
              <span style={popisek}>DUZP</span>
              <input type="date" name="duzp" style={pole} />
            </label>
            <label>
              <span style={popisek}>Splatnost</span>
              <input type="date" name="due_date" style={pole} />
            </label>
          </div>

          <label>
            <span style={popisek}>Odkaz na PDF (OneDrive, volitelné)</span>
            <input type="url" name="onedrive_url" placeholder="https://..." style={pole} />
          </label>

          {/* Krok 4: stav určí databáze (zalozit_fakturu), ne formulář. */}
          <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)' }}>
            Kdo má právo „{NAZEV_PRAVA_SCHVALOVAT}“ a částka se vejde do jeho limitu, uloží fakturu rovnou
            schválenou (Ke kontrole úhrady). Jinak počká ve frontě ke schválení. IČO, číslo faktury
            i variabilní symbol jsou nepovinné — doklad bez IČO se uloží stejně.
          </p>

          <div style={{ display: 'flex', gap: '10px', borderTop: '1px solid var(--line)', paddingTop: '14px' }}>
            <button type="submit" className="ft-tl ft-tl-hlavni">Uložit fakturu</button>
            <Link href={`/${rozsah}/finance/faktury`} className="ft-tl">Zrušit</Link>
          </div>
        </form>
      </div>
    </>
  )
}
