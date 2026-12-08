import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getContext } from '@/lib/authz'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { jeRozsahFirmy } from '../../jen-pro-firmu'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { fakturyFirmy, pristupKFakturam } from '@/lib/faktury-pristup'
import { hlaskaBrany } from '@/lib/faktury-brana'
import { naFaktury, odkazNaPrilohu, SLOUPCE_FAKTURY, type RadekFaktury } from '@/lib/faktury-sloupce'
import { formatCastku, formatDatum } from '@/lib/faktury-format'
import type { Faktura } from '@/lib/faktury-types'
import { upozorneniIcaFirmy } from '@/lib/finance-kategorie-navrh'
import { smiSpustitPrecteni } from '@/lib/faktury-precteni-davka'
import {
  CENA_VSTUP_USD_ZA_MTOK, CENA_VYSTUP_USD_ZA_MTOK, formatUsd, MAX_POCET_DAVKY, MAX_STRAN, odhadFronty, POCET_VZORKU,
  STRAN_DO_STROPU,
} from '@/lib/faktury-precteni-odhad'
import { cteniZnovuJeNastavene } from '@/lib/faktury-precteni-znovu'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../nadpis'
import StavZnacka from '../stav-znacka'
import {
  potvrditNavrhPrecteni, spustitPrecteni, zahoditNavrhPrecteni, zastavitPrecteni, type BehPrecteni,
} from './akce'
import PrubehCteni from './prubeh'

export const dynamic = 'force-dynamic'
// Kolo čtení (akce `pokracovatVCteni`) čeká na AI až desítky sekund.
export const maxDuration = 60

/**
 * Faktury → Přečíst frontu znovu (Finance Fáze 0, krok 8).
 *
 * Faktury ve frontě „ke kontrole", které mají soubor ve Foodtabu, přečte
 * AI znovu (rozšířené zadání s rozpisem DPH, lib/faktury-precteni-znovu.ts)
 * a výsledek zkontroluje (součet ±1 Kč, sazby, data, IČO jen vyplněné,
 * částka > 0). Výsledek je jen NÁVRH — faktura se nemění, dokud ho člověk
 * s právem „Zadávat, schvalovat a mazat faktury" nepotvrdí; potvrzení ji
 * dá nejvýš do „Ke schválení".
 *
 * Spouští jen majitel: nejdřív vzorek 20 faktur, dávka až po něm. Před
 * spuštěním obvyklý odhad i horní mez ceny; strop běhu je z horní meze.
 * Před každým dokladem se ze stropu rezervuje jeho horní mez (nevejde-li
 * se, čtení skončí); stál-li doklad víc než rezervace, nebo skutečná cena
 * dosáhla stropu, databáze čtení hned zastaví — strop tak může přerůst
 * nejvýš o ten jeden doklad. Faktury jen s odkazem na OneDrive se
 * nečtou — jsou vidět zvlášť. ROZHODNOUT: (otázka 256)
 *
 * V menu Faktur není — vede sem karta nad frontou „Nutná ruční kontrola"
 * v Seznamu.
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
  boxSizing: 'border-box',
} as const

const SLOUPCE_BEHU = 'id, druh, stav, duvod_zastaveni, max_pocet, zabrano, navrhu, ke_kontrole, chyb, preskoceno, strop_mikro_usd, odhad_mikro_usd, skutecne_mikro_usd, spusteno_kdy'

type Prehled = {
  ve_fronte: number
  se_souborem: number
  bez_souboru: number
  jen_onedrive: number
  k_precteni: number
  uz_ctene: number
  blokovane: number
}

type RadekRozpisu = { sazba: number; zaklad: number; dph: number }

type Navrh = {
  id: string
  faktura: string
  stav: 'navrh' | 'ke_kontrole'
  dodavatel: string | null
  dodavatel_ico: string | null
  odberatel: string | null
  odberatel_ico: string | null
  cislo_faktury: string | null
  variabilni_symbol: string | null
  castka_haleru: number | null
  mena: string | null
  datum_vystaveni: string | null
  duzp: string | null
  splatnost: string | null
  ucet_dodavatele: string | null
  rozpis_dph: RadekRozpisu[] | null
  duvody: string[] | null
  poznamky: string[] | null
}

type NeprectenaPolozka = { id: string; faktura: string; stav: 'chyba' | 'preskoceno'; duvod: string | null; hotovo_kdy: string | null }
type Neprectene = { pocet: number; polozky: NeprectenaPolozka[] }

const SLOUPCE_NAVRHU = 'id, faktura, stav, dodavatel, dodavatel_ico, odberatel, odberatel_ico, cislo_faktury, variabilni_symbol, castka_haleru, mena, datum_vystaveni, duzp, splatnost, ucet_dodavatele, rozpis_dph, duvody, poznamky'

const ZPRAVY: Record<string, string> = {
  vzorek: 'Vzorek 20 faktur se čte. Výsledky se objeví níž jako návrhy.',
  davka: 'Dávka se čte. Výsledky se objeví níž jako návrhy.',
  zastaveno: 'Čtení je zastavené. Návrhy, které už vznikly, zůstávají.',
  potvrzeno: 'Návrh je potvrzený — faktura je teď ve stavu „Ke schválení".',
  zahozeno: 'Návrh je zahozený. Faktura zůstala ve frontě, jak byla.',
}

function castkaNeboPomlcka(haleru: number | null, mena: string | null): string {
  return typeof haleru === 'number' ? formatCastku(haleru / 100, mena || 'CZK') : '–'
}

function Radek({ popis, ted, navrh }: { popis: string; ted: string; navrh: string }) {
  const jine = ted !== navrh
  return (
    <tr style={{ borderTop: '1px solid var(--line)' }}>
      <th scope="row" style={{ padding: '4px 8px', fontWeight: 500, color: 'var(--muted)', textAlign: 'left' }}>{popis}</th>
      <td style={{ padding: '4px 8px', overflowWrap: 'anywhere' }}>{ted}</td>
      <td style={{ padding: '4px 8px', overflowWrap: 'anywhere', fontWeight: jine ? 600 : 400 }}>{navrh}</td>
    </tr>
  )
}

function KartaNavrhu({ rozsah, n, f, smiSpravovat }: { rozsah: string; n: Navrh; f: Faktura | undefined; smiSpravovat: boolean }) {
  const odkaz = f ? odkazNaPrilohu(f) : null
  const rozpis = Array.isArray(n.rozpis_dph) ? n.rozpis_dph : []
  const duvody = n.duvody ?? []
  const poznamky = n.poznamky ?? []
  return (
    <div style={{ ...karta, display: 'grid', gap: '10px', borderLeft: `3px solid ${n.stav === 'navrh' ? 'var(--dobre)' : 'var(--mosaz)'}` }}>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'baseline' }}>
        <strong style={{ fontSize: '14px' }}>{n.dodavatel || f?.supplier || 'Neznámý dodavatel'}</strong>
        <span style={{ fontSize: '12.5px', color: n.stav === 'navrh' ? 'var(--dobre)' : 'var(--mosaz)' }}>
          {n.stav === 'navrh' ? 'Návrh sedí — stačí potvrdit' : 'Nesedí — potvrdit nejde'}
        </span>
        {f ? <StavZnacka stav={f.status} /> : null}
        {odkaz ? <a href={odkaz} target="_blank" rel="noreferrer" style={{ fontSize: '13px' }}>Otevřít soubor →</a> : null}
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', fontSize: '13px', width: '100%' }}>
          <thead>
            <tr style={{ color: 'var(--muted)', textAlign: 'left' }}>
              <th style={{ padding: '4px 8px', fontWeight: 500 }} />
              <th style={{ padding: '4px 8px', fontWeight: 500 }}>Teď u faktury</th>
              <th style={{ padding: '4px 8px', fontWeight: 500 }}>Přečteno znovu</th>
            </tr>
          </thead>
          <tbody>
            <Radek popis="Dodavatel" ted={f?.supplier || '–'} navrh={n.dodavatel || '–'} />
            <Radek popis="IČO dodavatele" ted={f?.supplier_ico || '–'} navrh={n.dodavatel_ico || '–'} />
            <Radek popis="Odběratel" ted="–" navrh={[n.odberatel, n.odberatel_ico ? `IČO ${n.odberatel_ico}` : null].filter(Boolean).join(' · ') || '–'} />
            <Radek popis="Číslo faktury" ted={f?.invoice_number || '–'} navrh={n.cislo_faktury || '–'} />
            <Radek popis="Variabilní symbol" ted={f?.variable_symbol || '–'} navrh={n.variabilni_symbol || '–'} />
            <Radek popis="Částka" ted={f ? castkaNeboPomlcka(f.castka_haleru, f.currency) : '–'} navrh={castkaNeboPomlcka(n.castka_haleru, n.mena)} />
            <Radek popis="Vystaveno" ted={formatDatum(f?.issue_date ?? null)} navrh={formatDatum(n.datum_vystaveni)} />
            <Radek popis="DUZP" ted={formatDatum(f?.duzp ?? null)} navrh={formatDatum(n.duzp)} />
            <Radek popis="Splatnost" ted={formatDatum(f?.due_date ?? null)} navrh={formatDatum(n.splatnost)} />
            <Radek popis="Účet dodavatele" ted={f?.supplier_account || '–'} navrh={n.ucet_dodavatele || '–'} />
          </tbody>
        </table>
      </div>

      {rozpis.length > 0 ? (
        <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)' }}>
          Rozpis DPH: {rozpis.map((r) => `${r.sazba} %: základ ${castkaNeboPomlcka(r.zaklad, n.mena)}, DPH ${castkaNeboPomlcka(r.dph, n.mena)}`).join(' · ')}
        </p>
      ) : null}
      {duvody.length > 0 ? (
        <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '12.5px', color: 'var(--pozor)' }}>
          {duvody.map((d) => <li key={d}>{d}</li>)}
        </ul>
      ) : null}
      {poznamky.length > 0 ? (
        <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '12.5px', color: 'var(--muted)' }}>
          {poznamky.map((d) => <li key={d}>{d}</li>)}
        </ul>
      ) : null}

      {smiSpravovat ? (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {n.stav === 'navrh' ? (
            <form action={potvrditNavrhPrecteni}>
              <input type="hidden" name="rozsah" value={rozsah} />
              <input type="hidden" name="navrh" value={n.id} />
              <button type="submit" className="ft-tl ft-tl-hlavni ft-tl-male">Potvrdit (do „Ke schválení")</button>
            </form>
          ) : (
            // Údaje faktury se v aplikaci opravit nedají (grant update jen na stav
            // a poznámku) a seznam neumí otevřít jednu fakturu podle id — vede
            // se do fronty a na ruční zadání. ROZHODNOUT: (otázka 258)
            <>
              <Link href={`/${rozsah}/finance/faktury/seznam?kontrola=1`} className="ft-tl ft-tl-male">
                Vyřídit ve frontě
              </Link>
              <Link href={`/${rozsah}/finance/faktury/nova`} className="ft-tl ft-tl-male">
                Zadat fakturu ručně
              </Link>
            </>
          )}
          <form action={zahoditNavrhPrecteni}>
            <input type="hidden" name="rozsah" value={rozsah} />
            <input type="hidden" name="navrh" value={n.id} />
            <button type="submit" className="ft-tl ft-tl-male">Zahodit návrh</button>
          </form>
        </div>
      ) : null}
    </div>
  )
}

export default async function FakturyPrecteni({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const { rozsah } = await params
  // Faktury pobočku nemají: na pobočce stránka nic nenačte. Brána
  // ve faktury/layout.tsx ji nezastaví (memory „Layout nezastaví stránku").
  if (!jeRozsahFirmy(rozsah)) return null
  const sp = await searchParams

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>

  const pristup = await zkusPristup(tenantId, 'faktury.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Faktury vidí ten, kdo má právo „Vidět přijaté faktury“.</Sdeleni>
  }
  const [spravce, kontext] = await Promise.all([zkusPristup(tenantId, 'faktury.manage', rozsah), getContext(tenantId)])
  const smiSpravovat = spravce.stav === 'ok'
  const jeMajitel = smiSpustitPrecteni(kontext)

  const p = await pristupKFakturam(tenantId)
  if (p.stav !== 'ok') {
    const h = hlaskaBrany(p)
    return <Sdeleni nadpis={h.nadpis}>{h.text}</Sdeleni>
  }

  const [prehledDotaz, behyDotaz, navrhyDotaz, firmaDotaz, vzorkyDotaz, neprectenoDotaz] = await Promise.all([
    p.supabase.rpc('precteni_prehled', { p_tenant: tenantId }),
    p.supabase.from('faktury_precteni_behy').select(SLOUPCE_BEHU).eq('tenant_id', tenantId)
      .order('spusteno_kdy', { ascending: false }).limit(5),
    p.supabase.from('faktury_navrhy_precteni').select(SLOUPCE_NAVRHU).eq('tenant_id', tenantId)
      .in('stav', ['navrh', 'ke_kontrole']).order('vytvoreno_kdy', { ascending: true }).limit(100),
    p.supabase.from('tenants').select('ico').eq('id', tenantId).maybeSingle(),
    // Dávka jde až po dokončeném vzorku (databáze to hlídá taky). ROZHODNOUT: (otázka 247)
    p.supabase.from('faktury_precteni_behy').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId)
      .eq('druh', 'vzorek').eq('stav', 'dokonceno'),
    // Co se nepřečetlo a faktura je POŘÁD ve frontě (vyřízené tu nejsou):
    // skutečný počet a nejnovějších 50.
    p.supabase.rpc('precteni_neprectene', { p_tenant: tenantId, p_limit: 50 }),
  ])
  if (neprectenoDotaz.error) console.error(neprectenoDotaz.error)
  const neprectene = (neprectenoDotaz.data ?? null) as Neprectene | null
  const neprecteno = neprectene && Array.isArray(neprectene.polozky) ? neprectene.polozky : []
  const neprectenoPocet = Number(neprectene?.pocet) || 0
  if (prehledDotaz.error || behyDotaz.error || navrhyDotaz.error) {
    console.error(prehledDotaz.error ?? behyDotaz.error ?? navrhyDotaz.error)
    return <Sdeleni nadpis="Frontu se nepodařilo načíst">Zkuste to za chvíli znovu. Pokud to trvá, databáze možná ještě nemá krok 8 (migraci).</Sdeleni>
  }
  const prehled = prehledDotaz.data as Prehled
  const behy = (behyDotaz.data ?? []) as unknown as (BehPrecteni & { spusteno_kdy: string })[]
  const navrhy = (navrhyDotaz.data ?? []) as unknown as Navrh[]
  const bezi = behy.find((b) => b.stav === 'bezi') ?? null
  const vzorekHotovy = (vzorkyDotaz.count ?? 0) > 0 || behy.some((b) => b.druh === 'vzorek' && b.stav === 'dokonceno')

  const idFaktur = [...new Set([...navrhy.map((n) => n.faktura), ...neprecteno.map((n) => n.faktura)])]
  const fakturyDotaz = idFaktur.length > 0
    ? await fakturyFirmy(p, SLOUPCE_FAKTURY).in('id', idFaktur)
    : { data: [], error: null }
  if (fakturyDotaz.error) console.error(fakturyDotaz.error)
  const faktury = new Map(naFaktury((fakturyDotaz.data ?? []) as unknown as RadekFaktury[]).map((f) => [f.id, f]))

  // Kolo čtení si IČO firmy načítá samo a bez něj nezačne
  // (lib/faktury-precteni-sync.ts) — tady jde jen o upozornění na obrazovce.
  const upozorneniFirmy = firmaDotaz.error
    ? 'IČO firmy se teď nepodařilo načíst — načtěte stránku znovu.'
    : upozorneniIcaFirmy((firmaDotaz.data as { ico?: string | null } | null)?.ico ?? null)

  const kPrecteni = Number(prehled.k_precteni) || 0
  const vzorek = odhadFronty(Math.min(POCET_VZORKU, kPrecteni))
  const celaFronta = odhadFronty(kPrecteni)
  const davka = odhadFronty(Math.min(kPrecteni, MAX_POCET_DAVKY))
  const aiNastavena = cteniZnovuJeNastavene()
  const otevreneNavrhy = navrhy.filter((n) => n.stav === 'navrh')
  const keKontrole = navrhy.filter((n) => n.stav === 'ke_kontrole')

  return (
    <>
      <Nadpis
        oci="Faktury"
        popis="AI přečte faktury z fronty ke kontrole znovu, podrobněji a s rozpisem DPH. Výsledek je jen návrh: faktura se změní, až ho potvrdíte, a i potom jde nejvýš do „Ke schválení“."
      >
        Přečíst frontu znovu
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '12px' }}>
        {sp.chyba ? <p role="alert" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>{sp.chyba}</p> : null}
        {Object.keys(ZPRAVY).filter((k) => sp[k] === '1' || sp.spusteno === k).map((k) => (
          <p key={k} role="status" style={{ margin: 0, fontSize: '13px', color: 'var(--dobre)' }}>{ZPRAVY[k]}</p>
        ))}
        {upozorneniFirmy ? (
          <p role="status" style={{ ...karta, margin: 0, fontSize: '13.5px', borderColor: 'var(--mosaz)' }}>
            {upozorneniFirmy}
          </p>
        ) : null}

        <div style={{ ...karta, display: 'grid', gap: '6px' }}>
          <h2 style={{ margin: 0, fontSize: '16px' }}>Fronta ke kontrole</h2>
          <p style={{ margin: 0, fontSize: '13.5px' }}>
            Ve frontě {prehled.ve_fronte} faktur · se souborem ve Foodtabu {prehled.se_souborem} · k přečtení {kPrecteni}
          </p>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
            Bez souboru {prehled.bez_souboru}{prehled.jen_onedrive > 0 ? ` (z toho ${prehled.jen_onedrive} jen s odkazem na OneDrive — ty AI nečte)` : ''}
            {' · '}už čtené {prehled.uz_ctene}
            {' · '}s platbou, možnou duplicitou nebo už schválené či zaplacené {prehled.blokovane} (ty se nečtou — návrh by stejně nešel potvrdit)
          </p>
          <p style={{ margin: 0, fontSize: '13px' }}>
            <Link href={`/${rozsah}/finance/faktury/seznam?kontrola=1`}>Fronta „Nutná ruční kontrola“ →</Link>
          </p>
        </div>

        <div style={{ ...karta, display: 'grid', gap: '6px' }}>
          <h2 style={{ margin: 0, fontSize: '16px' }}>Kolik to bude stát</h2>
          <p style={{ margin: 0, fontSize: '13.5px' }}>
            Celá fronta ({kPrecteni} faktur): obvykle kolem {formatUsd(celaFronta.bezneMikroUsd)}, nejvýš {formatUsd(celaFronta.horniMikroUsd)} (jednostránkové faktury).
          </p>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
            Počítá se cena modelu {CENA_VSTUP_USD_ZA_MTOK} USD za milion tokenů na vstupu a {CENA_VYSTUP_USD_ZA_MTOK} USD na výstupu.
            Rozpočet čtení se počítá z horní meze za {STRAN_DO_STROPU} strany na fakturu. Před každou fakturou se z něj odečte její horní mez;
            když se další nevejde, čtení skončí. Stála-li faktura víc, než se pro ni odečetlo, nebo skutečná cena dosáhla rozpočtu, čtení se
            hned zastaví — rozpočet tak může přerůst nejvýš o tu jednu fakturu.
            PDF delší než {MAX_STRAN} stran, nebo u kterého nejde zjistit počet stran, se nečte. Hromadné API (o polovinu levnější, obvykle kolem {formatUsd(celaFronta.bezneDavkoveMikroUsd)})
            se nepoužívá: výsledky vrací až po hodinách a nedá se zastavit po první chybě účtu.
          </p>
        </div>

        {!aiNastavena ? (
          <p role="status" style={{ ...karta, margin: 0, fontSize: '13.5px', borderColor: 'var(--mosaz)' }}>
            AI není na serveru nastavená (chybí klíč) — čtení by se hned zastavilo.
          </p>
        ) : null}

        {bezi ? (
          <div style={{ ...karta, display: 'grid', gap: '10px', borderColor: 'var(--mosaz)' }}>
            <h2 style={{ margin: 0, fontSize: '16px' }}>{bezi.druh === 'vzorek' ? 'Čte se vzorek' : 'Čte se dávka'}</h2>
            {jeMajitel ? (
              <PrubehCteni beh={bezi.id} pocatek={bezi} />
            ) : (
              <p style={{ margin: 0, fontSize: '13.5px' }}>
                Zabráno {bezi.zabrano} z {bezi.max_pocet} · návrhů {bezi.navrhu} · ke kontrole {bezi.ke_kontrole} · chyb {bezi.chyb} ·
                zaplaceno {formatUsd(bezi.skutecne_mikro_usd)} z rozpočtu {formatUsd(bezi.strop_mikro_usd)}. Čtení pohání obrazovka majitele.
              </p>
            )}
            {jeMajitel || smiSpravovat ? (
              <form action={zastavitPrecteni}>
                <input type="hidden" name="rozsah" value={rozsah} />
                <input type="hidden" name="beh" value={bezi.id} />
                <button type="submit" className="ft-tl ft-tl-male">Zastavit čtení</button>
              </form>
            ) : null}
          </div>
        ) : jeMajitel ? (
          kPrecteni === 0 ? (
            <div style={karta}>
              <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Ve frontě není nic, co by šlo přečíst.</p>
            </div>
          ) : !vzorekHotovy ? (
            <form action={spustitPrecteni} style={{ ...karta, display: 'grid', gap: '8px' }}>
              <h2 style={{ margin: 0, fontSize: '16px' }}>Nejdřív vzorek {vzorek.pocet} faktur</h2>
              <p style={{ margin: 0, fontSize: '13.5px' }}>
                Obvykle kolem {formatUsd(vzorek.bezneMikroUsd)}, nejvýš {formatUsd(vzorek.stropMikroUsd)} (rozpočet vzorku).
                Projděte výsledky; dávka na zbytek fronty jde až po dokončeném vzorku.
              </p>
              <input type="hidden" name="rozsah" value={rozsah} />
              <input type="hidden" name="druh" value="vzorek" />
              <input type="hidden" name="strop" value={vzorek.stropMikroUsd} />
              <input type="hidden" name="za_minutu" value="6" />
              <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13.5px' }}>
                <input type="checkbox" name="potvrzeno" value="ano" required />
                Souhlasím: {vzorek.pocet} faktur, nejvýš {formatUsd(vzorek.stropMikroUsd)}
              </label>
              <div><button type="submit" className="ft-tl ft-tl-hlavni ft-tl-male">Přečíst vzorek</button></div>
            </form>
          ) : (
            <form action={spustitPrecteni} style={{ ...karta, display: 'grid', gap: '8px' }}>
              <h2 style={{ margin: 0, fontSize: '16px' }}>Dávka: {davka.pocet} faktur</h2>
              <p style={{ margin: 0, fontSize: '13.5px' }}>
                Obvykle kolem {formatUsd(davka.bezneMikroUsd)}, nejvýš {formatUsd(davka.horniMikroUsd)} u jednostránkových;
                rozpočet čtení {formatUsd(davka.stropMikroUsd)}.
                {kPrecteni > MAX_POCET_DAVKY ? ` Jedno čtení má nejvýš ${MAX_POCET_DAVKY} faktur (rozpočet do 250 USD); zbytek přečte další dávka.` : ''}
              </p>
              <input type="hidden" name="rozsah" value={rozsah} />
              <input type="hidden" name="druh" value="davka" />
              <input type="hidden" name="pocet" value={davka.pocet} />
              <input type="hidden" name="strop" value={davka.stropMikroUsd} />
              <label style={{ fontSize: '13px', color: 'var(--muted)', display: 'grid', gap: '4px', maxWidth: '240px' }}>
                Faktur za minutu
                <input type="number" name="za_minutu" min={1} max={30} defaultValue={6} required style={pole} />
              </label>
              <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13.5px' }}>
                <input type="checkbox" name="potvrzeno" value="ano" required />
                Souhlasím: {davka.pocet} faktur, nejvýš {formatUsd(davka.stropMikroUsd)}
              </label>
              <div><button type="submit" className="ft-tl ft-tl-hlavni ft-tl-male">Přečíst dávku</button></div>
            </form>
          )
        ) : (
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
            Čtení spouští jen majitel firmy — stojí peníze za AI.
          </p>
        )}

        {behy.filter((b) => b.stav !== 'bezi').length > 0 ? (
          <div style={{ ...karta, display: 'grid', gap: '4px' }}>
            <h2 style={{ margin: 0, fontSize: '16px' }}>Poslední čtení</h2>
            {behy.filter((b) => b.stav !== 'bezi').map((b) => (
              <p key={b.id} style={{ margin: 0, fontSize: '13px' }}>
                {formatDatum(b.spusteno_kdy)} · {b.druh === 'vzorek' ? 'vzorek' : 'dávka'} · {b.stav === 'dokonceno' ? 'dokončeno' : 'zastaveno'}
                {' · '}zabráno {b.zabrano}, návrhů {b.navrhu}, ke kontrole {b.ke_kontrole}, chyb {b.chyb}, přeskočeno {b.preskoceno}
                {' · '}zaplaceno {formatUsd(b.skutecne_mikro_usd)}
                {b.duvod_zastaveni ? <span style={{ color: 'var(--muted)' }}> · {b.duvod_zastaveni}</span> : null}
              </p>
            ))}
          </div>
        ) : null}

        <h2 style={{ margin: '8px 0 0', fontSize: '16px' }}>Návrhy k potvrzení{otevreneNavrhy.length > 0 ? ` (${otevreneNavrhy.length})` : ''}</h2>
        {!smiSpravovat ? (
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
            Potvrdit nebo zahodit návrh smí ten, kdo má právo „Zadávat, schvalovat a mazat faktury“ za celou firmu.
          </p>
        ) : null}
        {otevreneNavrhy.length === 0 ? (
          <div style={karta}><p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Žádný návrh nečeká.</p></div>
        ) : (
          otevreneNavrhy.map((n) => <KartaNavrhu key={n.id} rozsah={rozsah} n={n} f={faktury.get(n.faktura)} smiSpravovat={smiSpravovat} />)
        )}

        {keKontrole.length > 0 ? (
          <>
            <h2 style={{ margin: '8px 0 0', fontSize: '16px' }}>Přečteno, ale nesedí ({keKontrole.length})</h2>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
              AI fakturu přečetla, ale kontrola našla důvod (součet, sazba, IČO…). Takový návrh potvrdit nejde a údaje faktury se
              v aplikaci opravit nedají. Faktura zůstává ve frontě: návrh zahoďte a fakturu vyřiďte tam (není to faktura, smazat),
              nebo ji podle souboru zadejte znovu ručně.
              {/* ROZHODNOUT: (otázka 258) „potvrdit s opravou" — člověk upraví hodnoty návrhu, stejné kontroly. */}
            </p>
            {keKontrole.map((n) => <KartaNavrhu key={n.id} rozsah={rozsah} n={n} f={faktury.get(n.faktura)} smiSpravovat={smiSpravovat} />)}
          </>
        ) : null}

        {neprecteno.length > 0 ? (
          <div style={{ ...karta, display: 'grid', gap: '6px' }}>
            <h2 style={{ margin: 0, fontSize: '16px' }}>Nepřečteno ({neprectenoPocet})</h2>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
              Tyhle faktury jsou pořád ve frontě tak, jak byly; automaticky se znovu nečtou. Zkontrolujte je ručně.
              {neprectenoPocet > neprecteno.length ? ` Ukazuje se posledních ${neprecteno.length}.` : ''}
            </p>
            <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', display: 'grid', gap: '4px' }}>
              {neprecteno.map((n) => {
                const f = faktury.get(n.faktura)
                const odkaz = f ? odkazNaPrilohu(f) : null
                return (
                  <li key={n.id}>
                    <strong>{f?.supplier || f?.invoice_number || 'Faktura bez dodavatele'}</strong>
                    {' · '}{n.stav === 'chyba' ? 'chyba čtení' : 'přeskočeno'}
                    {n.duvod ? <span style={{ color: 'var(--muted)' }}> · {n.duvod}</span> : null}
                    {odkaz ? <> · <a href={odkaz} target="_blank" rel="noreferrer">Otevřít soubor →</a></> : null}
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}
      </div>
    </>
  )
}
