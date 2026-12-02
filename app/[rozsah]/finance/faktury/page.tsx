import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { jeRozsahFirmy } from '../jen-pro-firmu'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { fakturyFirmy, pristupKFakturam } from '@/lib/faktury-pristup'
import { naFaktury, SLOUPCE_FAKTURY, type RadekFaktury } from '@/lib/faktury-sloupce'
import { barvaDodavatele } from '@/lib/faktury-color'
import { formatCastku, formatDatum } from '@/lib/faktury-format'
import {
  dniPoSplatnosti,
  jeVeFronteKeSchvaleni,
  rozpadOtevrenych,
  STAV_KE_SCHVALENI,
  stavDuplicity,
  type Faktura,
  potrebujeKontrolu,
} from '@/lib/faktury-types'
import { castkyOtevrenychTextem, vetaNavic } from '@/lib/faktury-duplicity'
import { doplnitRozhodnutiOznacenym } from '@/lib/faktury-duplicity-db'
import {
  castkyTextem,
  odkazNaFakturyDodavatele,
  seskupitPodleDodavatele,
  type DodavatelRegistru,
  type FakturaKarty,
} from '@/lib/dodavatel-registr'
import { dodavateleRegistru, doplnitOdkazy, odkazyDoRegistru } from '@/lib/dodavatel-registr-db'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../nadpis'
import StavZnacka from './stav-znacka'

export const dynamic = 'force-dynamic'

/**
 * Faktury — přehled (dashboard).
 *
 * Přeneseno z faktury-app (src/app/page.tsx) — zdroj dat
 * (`pristupKFakturam()` místo přímého klienta) a rám (Foodtabova
 * `Nadpis`/`Sdeleni` a vnořená navigace v layout.tsx místo vlastního
 * `Shell.tsx`).
 *
 * Od kroku 7 (Finance Fáze 0): „Otevřeno k úhradě", „Po splatnosti"
 * a fronta Ke schválení podle jedné definice (lib/faktury-types.ts) —
 * duplicita „je" nikde, možné duplicity a upomínky jako věta „navíc …";
 * součty po měnách (dřív se sčítalo dohromady v měně první faktury).
 */

const karta = {
  background: 'var(--card)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-lg)',
  padding: '16px',
} as const

async function nactiFaktury(tenantId: string): Promise<{ faktury: (Faktura & FakturaKarty)[]; registr: Map<string, DodavatelRegistru> }> {
  const pristupFaktury = await pristupKFakturam(tenantId)
  if (pristupFaktury.stav !== 'ok') return { faktury: [], registr: new Map() }
  // Supabase/PostgREST má strop 1000 řádků na odpověď (db.max_rows) — stránkuje
  // se přes .range() přes stejný filtrovaný/seřazený dotaz, dokud stránka
  // nepřijde kratší, a spojí se do jednoho pole. Stejný postup jako
  // v původní appce (getInvoices, src/app/page.tsx).
  const velikostStranky = 1000
  const vse: Faktura[] = []
  let od = 0
  for (;;) {
    const { data, error } = await fakturyFirmy(pristupFaktury, SLOUPCE_FAKTURY)
      .eq('archivovano', false)
      .order('prijato_kdy', { ascending: false })
      .order('id', { ascending: true })
      .range(od, od + velikostStranky - 1)
    if (error) {
      console.error(error)
      break
    }
    if (!data || data.length === 0) break
    vse.push(...naFaktury(data as unknown as RadekFaktury[]))
    if (data.length < velikostStranky) break
    od += velikostStranky
  }
  // Dodavatel z registru (krok 6) se čte zvlášť — když migrace ještě není
  // nebo dotaz spadne, žebříček je podle textu názvu jako dřív.
  const [odkazy, registr, sRozhodnutim] = await Promise.all([
    odkazyDoRegistru(pristupFaktury),
    dodavateleRegistru(pristupFaktury),
    doplnitRozhodnutiOznacenym(pristupFaktury, vse),
  ])
  return { faktury: doplnitOdkazy(sRozhodnutim, odkazy), registr }
}

function mesicKlic(datum: string): string {
  return datum.slice(0, 7)
}

export default async function FakturyPrehled({ params }: { params: Promise<{ rozsah: string }> }) {
  const { rozsah } = await params
  // Faktury pobočku nemají (oddělená databáze): na pobočce stránka nic
  // nenačte. Brána ve faktury/layout.tsx ji nezastaví — Next stránku
  // vykreslí souběžně a její data by poslal do prohlížeče (kontrola 14. 10.).
  if (!jeRozsahFirmy(rozsah)) return null

  const tenantId = await getCurrentTenantId()
  if (!tenantId) {
    return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>
  }

  const pristup = await zkusPristup(tenantId, 'faktury.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') {
    return (
      <Sdeleni nadpis="Na tohle nemáte oprávnění">
        Faktury vidí ten, kdo má právo „Vidět přijaté faktury“.
      </Sdeleni>
    )
  }

  const { faktury, registr } = await nactiFaktury(tenantId)

  // Fronta Ke schválení bez (možných) duplicit — ty čekají v Možných duplicitách.
  const cekaNaSchvaleni = faktury.filter(jeVeFronteKeSchvaleni)
  const moznychDuplicit = faktury.filter((f) => stavDuplicity(f) === 'mozna').length
  // Dokumenty čekající na schválení se nepočítají do žádného přehledu ani
  // seznamu, dokud je člověk ručně nepotvrdí jako fakturu.
  const viditelne = faktury.filter((f) => f.status !== STAV_KE_SCHVALENI)

  const otevrene = rozpadOtevrenych(faktury)
  const poSplatnostiRozpad = rozpadOtevrenych(faktury.filter((f) => dniPoSplatnosti(f.due_date) > 0))
  const nezaplacene = otevrene.otevreno.faktury
  const poSplatnosti = poSplatnostiRozpad.otevreno.faktury
  const navicOtevreno = vetaNavic(otevrene, formatCastku)
  const navicPoSplatnosti = vetaNavic(poSplatnostiRozpad, formatCastku)
  const kKontrole = faktury.filter(potrebujeKontrolu)

  const tentoMesic = mesicKlic(new Date().toISOString())
  const prijateTentoMesic = viditelne.filter((f) => mesicKlic(f.received_at) === tentoMesic)

  // Dodavatel = dodavatel z registru, když ho faktura má, jinak text názvu;
  // počítají se jen faktury, které se počítají i do karet dodavatelů (bez
  // duplicit, upomínek, „Ke schválení" a „Odmítnuto") — lib/dodavatel-registr.ts.
  const pred90Dny = new Date()
  pred90Dny.setDate(pred90Dny.getDate() - 90)
  const aktivniDodavatele = seskupitPodleDodavatele(
    faktury.filter((f) => new Date(f.received_at) >= pred90Dny),
    registr,
  ).filter((k) => k.pocet > 0)

  const posledni = viditelne.slice(0, 6)

  const pred30Dny = new Date()
  pred30Dny.setDate(pred30Dny.getDate() - 30)
  // Součty po měnách (nikdy dohromady), řazení podle CZK.
  const nejvyssiOdber = seskupitPodleDodavatele(
    faktury.filter((f) => new Date(f.received_at) >= pred30Dny),
    registr,
  )
    .filter((k) => k.pocet > 0)
    .slice(0, 6)

  return (
    <>
      <Nadpis
        oci="Faktury"
        popis="Stav faktur ve všech schránkách."
        vpravo={
          <Link href={`/${rozsah}/finance/faktury/nova`} className="ft-tl ft-tl-hlavni">
            + Zadat fakturu ručně
          </Link>
        }
      >
        Přehled
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px' }}>
        {cekaNaSchvaleni.length > 0 ? (
          <div style={{ ...karta, borderColor: 'var(--mosaz)' }}>
            <strong style={{ fontSize: '15px' }}>
              {cekaNaSchvaleni.length}{' '}
              {cekaNaSchvaleni.length === 1 ? 'dokument čeká' : 'dokumentů čeká'} na schválení
            </strong>
            <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--muted)' }}>
              AI si není jistá, že jde o fakturu (může jít třeba o výplatní pásku). Nepočítají se
              do žádných přehledů, dokud je nepotvrdíte.{' '}
              <Link href={`/${rozsah}/finance/faktury/schvaleni`}>Zobrazit →</Link>
            </p>
          </div>
        ) : null}

        {moznychDuplicit > 0 ? (
          <div style={{ ...karta, borderColor: 'var(--mosaz)' }}>
            <strong style={{ fontSize: '15px' }}>
              {moznychDuplicit === 1 ? '1 možná duplicita čeká' : `${moznychDuplicit} možných duplicit čeká`} na rozhodnutí
            </strong>
            <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--muted)' }}>
              Stejný soubor, nebo stejný dodavatel, číslo, částka a datum. Do „Otevřeno k úhradě“ se nepočítají,
              dokud nerozhodnete — nic se nemaže.{' '}
              <Link href={`/${rozsah}/finance/faktury/duplicity`}>Rozhodnout →</Link>
            </p>
          </div>
        ) : null}

        {kKontrole.length > 0 ? (
          <div style={{ ...karta, borderColor: 'var(--mosaz)' }}>
            <strong style={{ fontSize: '15px' }}>
              {kKontrole.length} {kKontrole.length === 1 ? 'faktura čeká' : 'faktur čeká'} na ruční
              kontrolu
            </strong>
            <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--muted)' }}>
              AI se u nich nepodařilo bezpečně vytáhnout údaje nebo šlo o obrázek místo PDF.{' '}
              <Link href={`/${rozsah}/finance/faktury/seznam?kontrola=1`}>Zobrazit →</Link>
            </p>
          </div>
        ) : null}

        <div style={{ display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))' }}>
          <div style={karta}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Otevřeno k úhradě</span>
            <div style={{ fontSize: '22px', marginTop: '4px' }}>{castkyOtevrenychTextem(otevrene.otevreno.castky, formatCastku)}</div>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>{nezaplacene.length} faktur</span>
            {navicOtevreno ? <span style={{ display: 'block', fontSize: '12px', color: 'var(--muted)' }}>{navicOtevreno}</span> : null}
          </div>
          <div style={{ ...karta, borderColor: poSplatnosti.length > 0 ? 'var(--mosaz)' : undefined }}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Po splatnosti</span>
            <div style={{ fontSize: '22px', marginTop: '4px', color: poSplatnosti.length > 0 ? 'var(--mosaz)' : undefined }}>
              {castkyOtevrenychTextem(poSplatnostiRozpad.otevreno.castky, formatCastku)}
            </div>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>{poSplatnosti.length} faktur</span>
            {navicPoSplatnosti ? <span style={{ display: 'block', fontSize: '12px', color: 'var(--muted)' }}>{navicPoSplatnosti}</span> : null}
          </div>
          <div style={karta}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Přijato tento měsíc</span>
            <div style={{ fontSize: '22px', marginTop: '4px' }}>{prijateTentoMesic.length}</div>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>faktur</span>
          </div>
          <div style={karta}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Aktivních dodavatelů</span>
            <div style={{ fontSize: '22px', marginTop: '4px' }}>{aktivniDodavatele.length}</div>
            <span style={{ fontSize: '12px', color: 'var(--muted)' }}>za posledních 90 dní</span>
          </div>
        </div>

        <div style={{ display: 'grid', gap: '16px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))' }}>
          <section style={{ ...karta, display: 'grid', gap: '10px' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>Poslední přijaté</h2>
            {posledni.length === 0 ? (
              <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>
                Zatím žádné faktury — jakmile n8n workflow zapíše první záznam, objeví se tady.
              </p>
            ) : (
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '8px' }}>
                {posledni.map((f) => (
                  <li key={f.id}>
                    <Link
                      href={`/${rozsah}/finance/faktury/seznam`}
                      style={{ display: 'flex', alignItems: 'center', gap: '8px', textDecoration: 'none', color: 'inherit' }}
                    >
                      <span style={{ width: '8px', height: '8px', borderRadius: 'var(--radius-full)', background: barvaDodavatele(f.supplier), flex: 'none' }} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <strong style={{ fontSize: '14px' }}>{f.supplier || '–'}</strong>
                        <br />
                        <small style={{ color: 'var(--muted)' }}>
                          {f.invoice_number || 'bez čísla'} · {formatDatum(f.received_at)}
                        </small>
                      </span>
                      <span style={{ textAlign: 'right' }}>
                        <span style={{ display: 'block', fontFamily: 'ui-monospace, monospace' }}>
                          {formatCastku(f.amount, f.currency)}
                        </span>
                        <StavZnacka stav={f.status} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section style={{ ...karta, display: 'grid', gap: '10px' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>Nejvyšší odběr — 30 dní</h2>
            {nejvyssiOdber.length === 0 ? (
              <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>
                Za posledních 30 dní zatím žádné faktury.
              </p>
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
                        <span style={{ display: 'block', fontFamily: 'ui-monospace, monospace' }}>
                          {castkyTextem(d.castky, formatCastku)}
                        </span>
                        <small style={{ color: 'var(--muted)' }}>{d.pocet} {d.pocet === 1 ? 'faktura' : d.pocet >= 2 && d.pocet <= 4 ? 'faktury' : 'faktur'}</small>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  )
}
