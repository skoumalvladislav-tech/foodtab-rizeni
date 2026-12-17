import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { jeRozsahFirmy } from '../../jen-pro-firmu'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { pristupKFakturam } from '@/lib/faktury-pristup'
import { hlaskaBrany } from '@/lib/faktury-brana'
import { odkazNaPrilohu } from '@/lib/faktury-sloupce'
import { formatCastku, formatDatum } from '@/lib/faktury-format'
import type { Faktura } from '@/lib/faktury-types'
import { seskupitDuplicity, type KopieDuplicity, type ShodaDuplicity, type SkupinaDuplicit } from '@/lib/faktury-duplicity'
import { fakturyKDuplicitam } from '@/lib/faktury-duplicity-db'
import { upozorneniIcaFirmy } from '@/lib/finance-kategorie-navrh'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../nadpis'
import { rozhodnoutDuplicitu } from '../akce'
import StavZnacka from '../stav-znacka'

export const dynamic = 'force-dynamic'

/**
 * Faktury → Možné duplicity (Finance Fáze 0, krok 7).
 *
 * Kopie vedle originálu (dodavatel, číslo, částka, datum, soubor, stav)
 * a rozhodnutí: „Je duplicita" (faktura zmizí ze součtů, párování
 * a upomínek, v evidenci zůstává) nebo „Není duplicita" s důvodem (vrátí
 * se mezi faktury, u staré předpony „Duplicitní - zkontrolovat (…)" do
 * stavu uvnitř). Nic se nemaže. Rozhoduje databáze
 * (`rozhodnout_duplicitu_faktury`, právo faktury.manage za celou firmu,
 * audit); bez práva stránka jen ukazuje.
 *
 * V menu Faktur není — vede sem karta na Přehledu, Přehledy, štítek
 * „Možná duplicita" v Seznamu, věta „navíc možné duplicity" v kalendáři
 * a upomínkách a Finance → Přehled (Pozornost).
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
  minHeight: '44px',
  width: '100%',
  boxSizing: 'border-box',
} as const

const POPIS_SHODY: Record<ShodaDuplicity, string> = {
  soubor: 'Stejný soubor (stejný otisk přílohy)',
  udaje: 'Stejný dodavatel, číslo, částka a datum vystavení',
}

const ZPRAVA_ROZHODNUTI: Record<string, string> = {
  je: 'Uloženo: je to duplicita. Ze součtů, párování a upomínek zmizela, v evidenci faktur zůstává.',
  neni: 'Uloženo: není to duplicita. Faktura se vrátila mezi faktury a počítá se.',
}

function Udaje({ f }: { f: Faktura }) {
  const odkaz = odkazNaPrilohu(f)
  return (
    <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 10px', fontSize: '13px' }}>
      <dt style={{ color: 'var(--muted)' }}>Dodavatel</dt>
      <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{f.supplier || 'Neznámý dodavatel'}{f.supplier_ico ? ` · IČO ${f.supplier_ico}` : ''}</dd>
      <dt style={{ color: 'var(--muted)' }}>Číslo</dt>
      <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{f.invoice_number || 'bez čísla'}</dd>
      <dt style={{ color: 'var(--muted)' }}>Částka</dt>
      <dd style={{ margin: 0, fontFamily: 'ui-monospace, monospace' }}>{formatCastku(f.amount, f.currency)}</dd>
      <dt style={{ color: 'var(--muted)' }}>Vystaveno</dt>
      <dd style={{ margin: 0 }}>{formatDatum(f.issue_date)}</dd>
      <dt style={{ color: 'var(--muted)' }}>Přijato</dt>
      <dd style={{ margin: 0 }}>{formatDatum(f.received_at)}</dd>
      <dt style={{ color: 'var(--muted)' }}>Stav</dt>
      <dd style={{ margin: 0 }}><StavZnacka stav={f.status} /></dd>
      <dt style={{ color: 'var(--muted)' }}>Soubor</dt>
      <dd style={{ margin: 0 }}>
        {odkaz ? <a href={odkaz} target="_blank" rel="noreferrer">Otevřít →</a> : null}
        {odkaz && f.onedrive_url ? ' · ' : null}
        {f.onedrive_url ? <a href={f.onedrive_url} target="_blank" rel="noreferrer">OneDrive</a> : null}
        {!odkaz && !f.onedrive_url ? <span style={{ color: 'var(--faint)' }}>bez souboru</span> : null}
      </dd>
    </dl>
  )
}

function Rozhodnuti({ rozsah, kopie }: { rozsah: string; kopie: KopieDuplicity }) {
  const id = kopie.faktura.id
  return (
    <div style={{ display: 'grid', gap: '10px', borderTop: '1px solid var(--line)', paddingTop: '10px' }}>
      {kopie.stav === 'mozna' ? (
        <form action={rozhodnoutDuplicitu} style={{ display: 'grid', gap: '6px' }}>
          <input type="hidden" name="rozsah" value={rozsah} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="rozhodnuti" value="je" />
          <label style={{ fontSize: '12.5px', color: 'var(--muted)' }}>
            Poznámka (nepovinná)
            <input name="vysvetleni" maxLength={500} style={pole} />
          </label>
          <button type="submit" className="ft-tl ft-tl-hlavni ft-tl-male">Je duplicita</button>
        </form>
      ) : null}
      <form action={rozhodnoutDuplicitu} style={{ display: 'grid', gap: '6px' }}>
        <input type="hidden" name="rozsah" value={rozsah} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="rozhodnuti" value="neni" />
        <label style={{ fontSize: '12.5px', color: 'var(--muted)' }}>
          Proč to duplicita není (povinné)
          <input name="vysvetleni" required minLength={5} maxLength={500} placeholder="např. jiná dodávka, dodavatel číslo zopakoval" style={pole} />
        </label>
        <button type="submit" className="ft-tl ft-tl-male">{kopie.stav === 'je' ? 'Přece jen není duplicita' : 'Není duplicita'}</button>
      </form>
    </div>
  )
}

function Skupina({ rozsah, skupina, smiRozhodovat }: { rozsah: string; skupina: SkupinaDuplicit; smiRozhodovat: boolean }) {
  return (
    <div style={{ ...karta, display: 'grid', gap: '12px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '12px' }}>
        <div style={{ display: 'grid', gap: '8px', alignContent: 'start' }}>
          <strong style={{ fontSize: '13px' }}>Originál</strong>
          {skupina.original ? (
            <Udaje f={skupina.original} />
          ) : (
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
              Originál se nenašel — mohl být smazaný, archivovaný nebo zapsaný jinak. Porovnejte s ostatními fakturami dodavatele v Seznamu.
            </p>
          )}
        </div>
        {skupina.kopie.map((k) => (
          <div key={k.faktura.id} style={{ display: 'grid', gap: '8px', alignContent: 'start', borderLeft: '3px solid var(--mosaz)', paddingLeft: '10px' }}>
            <strong style={{ fontSize: '13px', color: k.stav === 'mozna' ? 'var(--mosaz)' : 'var(--muted)' }}>
              {k.stav === 'mozna' ? 'Možná duplicita' : 'Duplicita (rozhodnuto)'}
            </strong>
            <Udaje f={k.faktura} />
            {k.shoda ? <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)' }}>Shoda: {POPIS_SHODY[k.shoda]}</p> : null}
            {k.vysvetleni ? <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)' }}>Poznámka: {k.vysvetleni}</p> : null}
            {k.upozorneni.length > 0 ? (
              <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '12.5px', color: 'var(--pozor)' }}>
                {k.upozorneni.map((u) => <li key={u}>{u}</li>)}
              </ul>
            ) : null}
            {smiRozhodovat ? <Rozhodnuti rozsah={rozsah} kopie={k} /> : null}
          </div>
        ))}
      </div>
    </div>
  )
}

export default async function FakturyDuplicity({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ rozhodnuto?: string; stav?: string; chyba?: string }>
}) {
  const { rozsah } = await params
  // Faktury pobočku nemají (oddělená databáze): na pobočce stránka nic
  // nenačte. Brána ve faktury/layout.tsx ji nezastaví — Next stránku
  // vykreslí souběžně a její data by poslal do prohlížeče (kontrola 14. 10.).
  if (!jeRozsahFirmy(rozsah)) return null
  const sp = await searchParams

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>

  const pristup = await zkusPristup(tenantId, 'faktury.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Faktury vidí ten, kdo má právo „Vidět přijaté faktury“.</Sdeleni>
  }
  const smiRozhodovat = (await zkusPristup(tenantId, 'faktury.manage', rozsah)).stav === 'ok'

  const pristupFaktury = await pristupKFakturam(tenantId)
  if (pristupFaktury.stav !== 'ok') {
    const h = hlaskaBrany(pristupFaktury)
    return <Sdeleni nadpis={h.nadpis}>{h.text}</Sdeleni>
  }

  const [nactene, firmaDotaz] = await Promise.all([
    fakturyKDuplicitam(pristupFaktury),
    // Na IČO firmy stojí porovnání dodavatele (vlastní IČO na dokladu se
    // jako IČO dodavatele nebere) — prázdné nebo neplatné = upozornění.
    pristupFaktury.supabase.from('tenants').select('ico').eq('id', tenantId).maybeSingle(),
  ])
  if (!nactene) {
    return <Sdeleni nadpis="Možné duplicity se nepodařilo načíst">Zkuste to za chvíli znovu.</Sdeleni>
  }
  if (firmaDotaz.error) console.error(firmaDotaz.error)
  const upozorneniFirmy = firmaDotaz.error
    ? 'IČO firmy se nepodařilo načíst — nevíme, jestli je v nastavení platné.'
    : upozorneniIcaFirmy((firmaDotaz.data as { ico?: string | null } | null)?.ico ?? null)
  const skupiny = seskupitDuplicity(nactene.duplicity, nactene.kandidati, nactene.rozhodnuti)
  const cekaji = skupiny.filter((s) => s.kopie.some((k) => k.stav === 'mozna'))
  const rozhodnute = skupiny.filter((s) => s.kopie.every((k) => k.stav === 'je'))
  const pocetCekajicich = cekaji.reduce((n, s) => n + s.kopie.filter((k) => k.stav === 'mozna').length, 0)

  return (
    <>
      <Nadpis
        oci="Faktury"
        popis="Faktury se stejným souborem, nebo se stejným dodavatelem, číslem, částkou a datem vystavení. Dokud nerozhodnete, do „Otevřeno k úhradě“ se nepočítají — ukazují se zvlášť. Nic se nemaže."
      >
        Možné duplicity
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '12px' }}>
        {sp.chyba ? <p role="alert" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>{sp.chyba}</p> : null}
        {sp.rozhodnuto && ZPRAVA_ROZHODNUTI[sp.rozhodnuto] ? (
          <p role="status" style={{ margin: 0, fontSize: '13px', color: 'var(--dobre)' }}>
            {ZPRAVA_ROZHODNUTI[sp.rozhodnuto]}
            {sp.rozhodnuto === 'neni' && sp.stav ? ` Stav: ${sp.stav}.` : ''}
          </p>
        ) : null}
        {!smiRozhodovat ? (
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
            Rozhodovat smí ten, kdo má právo „Zadávat, schvalovat a mazat faktury“ za celou firmu.
          </p>
        ) : null}
        {upozorneniFirmy ? (
          <p role="status" style={{ ...karta, margin: 0, fontSize: '13.5px', borderColor: 'var(--mosaz)' }}>
            {upozorneniFirmy}
          </p>
        ) : null}

        <h2 style={{ margin: '8px 0 0', fontSize: '16px' }}>
          Čeká na rozhodnutí{pocetCekajicich > 0 ? ` (${pocetCekajicich})` : ''}
        </h2>
        {cekaji.length === 0 ? (
          <div style={karta}>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>
              Žádná možná duplicita nečeká. <Link href={`/${rozsah}/finance/faktury/seznam`}>Seznam faktur →</Link>
            </p>
          </div>
        ) : (
          cekaji.map((s) => <Skupina key={s.klic} rozsah={rozsah} skupina={s} smiRozhodovat={smiRozhodovat} />)
        )}

        {rozhodnute.length > 0 ? (
          <>
            <h2 style={{ margin: '16px 0 0', fontSize: '16px' }}>Rozhodnuté duplicity ({rozhodnute.length})</h2>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
              Nepočítají se nikde. Když se rozhodnutí ukáže jako špatné, „Přece jen není duplicita“ s důvodem fakturu vrátí.
            </p>
            {rozhodnute.map((s) => <Skupina key={s.klic} rozsah={rozsah} skupina={s} smiRozhodovat={smiRozhodovat} />)}
          </>
        ) : null}
      </div>
    </>
  )
}
