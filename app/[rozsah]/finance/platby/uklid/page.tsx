import type { ReactNode } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId } from '@/lib/firma'
import { zkusPristupFinanci } from '@/lib/finance-pristup'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { pristupKFakturam } from '@/lib/faktury-pristup'
import { hlaskaBrany } from '@/lib/faktury-brana'
import { pobockaFinanci } from '@/lib/finance-rozsah'
import { formatDatum } from '@/lib/faktury-format'
import {
  NAZVY_SKUPIN_UKLIDU,
  NEJVIC_NAJEDNOU,
  SKUPINY_UKLIDU,
  castkaSMenou,
  citelnaHlaska,
  formatCastky,
  menySouhrnu,
  nazevMeny,
  souhrnSkupin,
  textDuvodu,
  type RadekUklidu,
} from '@/lib/finance-uklid-faktur'
import Sdeleni from '@/app/sdeleni'
import SdeleniPobockyBezFirmy from '../../pobocka-bez-firmy'
import Nadpis from '../../../nadpis'
import Navigace from '../../navigace'
import { oznacitUhrazenePodleBanky } from './akce'

export const dynamic = 'force-dynamic'

/**
 * Finance → Platby → Úklid starých faktur (Finance Fáze 0, krok 9).
 *
 * Suchý běh nad otevřenými fakturami JAKÉHOKOLI stáří (automatika sahá
 * jen 180 dní zpět, staré faktury by sama nikdy nezavřela): co banka
 * potvrzuje jako zaplacené (jistá shoda kroku 2), co je jen návrh a co
 * zůstává nezaplacené; zvlášť duplicity, upomínky, faktury mimo schválený
 * stav, s částkou 0 a dobropisy. Roztřídění dělá JEN databáze
 * (public.uklid_faktur_suchy_beh) — stránka nic nepočítá ani nemění.
 *
 * Jediné tlačítko „Označit jako zaplacené" pošle seznam jistých faktur
 * a počet, který majitel sám napíše; databáze ke každé faktuře znovu
 * najde platbu a spáruje ji (…/uklid/akce.ts). Pravděpodobné se hromadně
 * NEoznačují.
 *
 * Jen za celou firmu (faktury pobočku nemají a pohyby společného
 * firemního účtu taky ne) a jen majitel — suchý běh i označení databáze
 * nikomu jinému nepustí. Hlášení do souboru (docs/hlaseni) dělá ze
 * stejných pravidel scripts/finance-sucha-uhrada.mjs.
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
} as const

const th = { padding: '10px 12px', fontWeight: 500 } as const
const td = { padding: '10px 12px' } as const
const cislo = { padding: '10px 12px', textAlign: 'right', fontFamily: 'ui-monospace, monospace', whiteSpace: 'nowrap' } as const

/** Kolik řádků pravděpodobných se ukáže (celý seznam je v hlášení). */
const NEJVIC_NAVRHU = 200

function faktur(n: number): string {
  return n === 1 ? 'faktura' : n >= 2 && n <= 4 ? 'faktury' : 'faktur'
}

function platba(r: RadekUklidu): string {
  if (!r.transakce) return '—'
  const c = r.transakce_castka_haleru == null ? '' : `, ${castkaSMenou(r.transakce_castka_haleru, r.transakce_mena)}`
  return `${formatDatum(r.transakce_datum)}${c}`
}

function Souhrn({ radky }: { radky: RadekUklidu[] }) {
  const s = souhrnSkupin(radky)
  const radkySouhrnu: { klic: string; skupina: string; pocet: number; mena: string; castka: string; zbyva: string }[] = []
  for (const sk of SKUPINY_UKLIDU) {
    const meny = menySouhrnu(s[sk])
    if (meny.length === 0) {
      radkySouhrnu.push({ klic: sk, skupina: NAZVY_SKUPIN_UKLIDU[sk], pocet: 0, mena: '', castka: '', zbyva: '' })
      continue
    }
    for (const m of meny) {
      const x = s[sk].meny[m]
      radkySouhrnu.push({
        klic: `${sk}-${m}`,
        skupina: NAZVY_SKUPIN_UKLIDU[sk],
        pocet: x.pocet,
        mena: nazevMeny(m),
        castka: formatCastky(x.castka),
        zbyva: formatCastky(x.zbyva),
      })
    }
  }
  const bez = radky.filter((r) => r.bez_splatnosti)
  return (
    <section style={{ ...karta, padding: 0, overflowX: 'auto' }} aria-label="Souhrn suchého běhu">
      <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: '13.5px' }}>
        <thead>
          <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
            <th style={th}>Skupina</th>
            <th style={{ ...th, textAlign: 'right' }}>Faktur</th>
            <th style={th}>Měna</th>
            <th style={{ ...th, textAlign: 'right' }}>Částka faktur</th>
            <th style={{ ...th, textAlign: 'right' }}>Zbývá zaplatit</th>
          </tr>
        </thead>
        <tbody>
          {radkySouhrnu.map((r) => (
            <tr key={r.klic} style={{ borderTop: '1px solid var(--line)' }}>
              <td style={td}>{r.skupina}</td>
              <td style={cislo}>{r.pocet}</td>
              <td style={td}>{r.mena || '—'}</td>
              <td style={cislo}>{r.castka || '—'}</td>
              <td style={cislo}>{r.zbyva || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ margin: 0, padding: '10px 12px', borderTop: '1px solid var(--line)', fontSize: '12.5px', color: 'var(--muted)' }}>
        Částky jsou v měně faktury; faktury bez měny se sčítají zvlášť (pro součty se berou jako Kč, jistou shodu ale
        nikdy nemají). Bez splatnosti: {bez.length}, z toho s částkou 0: {bez.filter((r) => r.castka_haleru === 0).length}.
      </p>
    </section>
  )
}

function Jiste({ rozsah, radky }: { rozsah: string; radky: RadekUklidu[] }) {
  const jiste = radky.filter((r) => r.skupina === 'jiste')
  const davka = jiste.slice(0, NEJVIC_NAJEDNOU)
  return (
    <section style={{ ...karta, display: 'grid', gap: '12px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '15px' }}>{NAZVY_SKUPIN_UKLIDU.jiste} ({jiste.length})</h2>
        <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: 'var(--muted)' }}>
          Sedí VS, celá částka v téže měně, účet dodavatele a platba přišla z banky — a jednoznačně: žádná jiná faktura
          ani platba firmy nemá stejný VS a částku.
        </p>
      </div>
      {davka.length === 0 ? (
        <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>
          Banka zatím žádnou úhradu otevřené faktury jistě nepotvrzuje — buď v ní nejsou pohyby, nebo k fakturám nesedí.
        </p>
      ) : (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: '13.5px' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
                  <th style={th}>Dodavatel</th>
                  <th style={th}>Číslo</th>
                  <th style={th}>VS</th>
                  <th style={{ ...th, textAlign: 'right' }}>Částka</th>
                  <th style={th}>Splatnost</th>
                  <th style={th}>Platba v bance</th>
                </tr>
              </thead>
              <tbody>
                {davka.map((r) => (
                  <tr key={r.faktura} style={{ borderTop: '1px solid var(--line)' }}>
                    <td style={td}>{r.dodavatel || '—'}</td>
                    <td style={td}>{r.cislo_faktury || '—'}</td>
                    <td style={td}>{r.variabilni_symbol || '—'}</td>
                    <td style={cislo}>{castkaSMenou(r.castka_haleru, r.mena)}</td>
                    <td style={td}>{formatDatum(r.splatnost)}</td>
                    <td style={td}>{platba(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form action={oznacitUhrazenePodleBanky} style={{ display: 'grid', gap: '10px', borderTop: '1px solid var(--line-2)', paddingTop: '12px' }}>
            <input type="hidden" name="rozsah" value={rozsah} />
            {davka.map((r) => <input key={r.faktura} type="hidden" name="faktura" value={r.faktura} />)}
            <p style={{ margin: 0, fontSize: '13.5px' }}>
              Označí se {davka.length} {faktur(davka.length)} z tabulky výš: každá se spáruje se svou platbou z banky a stav
              „Uhrazeno“ spočítá appka sama. Celé, nebo nic — když se mezitím cokoli změní, neoznačí se žádná. Zpět to jde
              po jedné faktuře zrušením párování v Platbách.
            </p>
            {jiste.length > davka.length ? (
              <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)' }}>
                Najednou nejvýš {NEJVIC_NAJEDNOU} faktur — po označení se ukáže další dávka (zbývá {jiste.length - davka.length}).
              </p>
            ) : null}
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <label style={{ display: 'grid', gap: '4px', fontSize: '12.5px', color: 'var(--muted)' }}>
                Pro potvrzení napište počet faktur ({davka.length})
                <input type="text" name="potvrzeny_pocet" required inputMode="numeric" pattern="[0-9]*" autoComplete="off"
                  maxLength={6} style={{ ...pole, width: '160px' }} />
              </label>
              <button type="submit" className="ft-tl ft-tl-hlavni" style={{ alignSelf: 'end' }}>
                Označit {davka.length} jako zaplacené
              </button>
            </div>
          </form>
        </>
      )}
    </section>
  )
}

function Pravdepodobne({ rozsah, radky }: { rozsah: string; radky: RadekUklidu[] }) {
  const prav = radky.filter((r) => r.skupina === 'pravdepodobne')
  const ukazat = prav.slice(0, NEJVIC_NAVRHU)
  return (
    <section style={{ ...karta, display: 'grid', gap: '12px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '15px' }}>{NAZVY_SKUPIN_UKLIDU.pravdepodobne} ({prav.length})</h2>
        <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: 'var(--muted)' }}>
          Hromadně se neoznačují. Projděte je po jedné v <Link href={`/${rozsah}/finance/platby`}>Platbách</Link> (ruční
          párování) nebo v <Link href={`/${rozsah}/finance/platby/navrhy`}>Návrzích párování</Link>.
        </p>
      </div>
      {ukazat.length === 0 ? (
        <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Žádná.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: '13.5px' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
                <th style={th}>Dodavatel</th>
                <th style={th}>Číslo</th>
                <th style={th}>VS</th>
                <th style={{ ...th, textAlign: 'right' }}>Zbývá</th>
                <th style={th}>Splatnost</th>
                <th style={th}>Návrh platby</th>
                <th style={th}>Proč to není jisté</th>
              </tr>
            </thead>
            <tbody>
              {ukazat.map((r) => (
                <tr key={r.faktura} style={{ borderTop: '1px solid var(--line)' }}>
                  <td style={td}>{r.dodavatel || '—'}</td>
                  <td style={td}>{r.cislo_faktury || '—'}</td>
                  <td style={td}>{r.variabilni_symbol || '—'}</td>
                  <td style={cislo}>{castkaSMenou(r.zbyva_haleru, r.mena)}</td>
                  <td style={td}>{formatDatum(r.splatnost)}</td>
                  <td style={td}>{platba(r)}</td>
                  <td style={td}>{textDuvodu(r.duvod) || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {prav.length > ukazat.length ? (
        <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)' }}>
          Ukázáno {ukazat.length} z {prav.length} (nejdřív nejstarší splatnost).
        </p>
      ) : null}
    </section>
  )
}

export default async function UklidStarychFaktur({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ chyba?: string; oznaceno?: string }>
}) {
  const { rozsah } = await params
  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>
  const pristup = await zkusPristupFinanci(tenantId, 'finance.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'pobocka_bez_firmy') return <SdeleniPobockyBezFirmy rozsah={rozsah} />
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Úklid starých faktur je jen pro majitele firmy.</Sdeleni>
  }
  if (pobockaFinanci(pristup.scope)) {
    return (
      <Sdeleni nadpis="Úklid starých faktur je jen za celou firmu">
        Faktury pobočku nemají a platby ze společného firemního účtu taky ne — otevřete pohled Celá firma.
      </Sdeleni>
    )
  }
  // PO KROKU 4: app.smi_schvalit (nové právo schvalovat) místo majitele.
  // Tady jen kreslení — suchý běh i označení databáze pustí jen majitele.
  if (!pristup.ctx.jeMajitel) {
    return (
      <Sdeleni nadpis="Úklid starých faktur je jen pro majitele">
        Seznam faktur, které banka potvrzuje jako zaplacené, a jejich hromadné označení vidí jen majitel firmy.
      </Sdeleni>
    )
  }

  const { chyba, oznaceno } = await searchParams
  const pristupFaktury = await pristupKFakturam(tenantId)

  let radky: RadekUklidu[] = []
  let obsah: ReactNode
  if (pristupFaktury.stav !== 'ok') {
    obsah = <p role="status" style={{ margin: 0, fontSize: '13px', color: 'var(--pozor)' }}>{hlaskaBrany(pristupFaktury).text} Úklid faktur teď nejde.</p>
  } else {
    const { data, error } = await pristupFaktury.supabase.rpc('uklid_faktur_suchy_beh', { p_tenant: tenantId })
    if (error) {
      obsah = <p role="status" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>Suchý běh se nepodařilo načíst — zkuste stránku obnovit.</p>
    } else {
      radky = (data ?? []) as RadekUklidu[]
      obsah = radky.length === 0 ? (
        <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Žádná otevřená faktura — není co uklízet.</p>
      ) : (
        <>
          <Souhrn radky={radky} />
          <Jiste rozsah={rozsah} radky={radky} />
          <Pravdepodobne rozsah={rozsah} radky={radky} />
        </>
      )
    }
  }

  const pocetOznacenych = oznaceno !== undefined && /^\d+$/.test(oznaceno) ? Number(oznaceno) : null

  return (
    <Navigace rozsah={rozsah}>
      <Nadpis oci="Finance · Platby" popis="Otevřené faktury jakéhokoli stáří: co banka potvrzuje jako zaplacené, co je jen návrh a co zůstává nezaplacené. Nic se nemění, dokud neoznačíte.">
        Úklid starých faktur
      </Nadpis>
      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px', maxWidth: '1000px' }}>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <Link href={`/${rozsah}/finance/platby`} className="ft-tl ft-tl-male">← Platby</Link>
          <Link href={`/${rozsah}/finance/platby/navrhy`} className="ft-tl ft-tl-male">Návrhy párování</Link>
        </div>
        {chyba ? <p role="alert" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>{citelnaHlaska(chyba, radky)}</p> : null}
        {pocetOznacenych !== null ? (
          <p role="status" style={{ margin: 0, fontSize: '13px', color: 'var(--dobre)' }}>
            Označeno jako zaplacené: {pocetOznacenych} {faktur(pocetOznacenych)} — každá spárovaná se svou platbou z banky.
          </p>
        ) : null}
        {obsah}
      </div>
    </Navigace>
  )
}
