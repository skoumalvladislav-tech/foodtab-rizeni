import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { pristupKFakturam } from '@/lib/faktury-pristup'
import {
  navrhnoutKategoriiDodavatele,
  predvolbaKategorieDodavatele,
  upozorneniIcaFirmy,
  upozorneniKIcu,
  type DodavatelPrehledu,
  type KategorieCiselniku,
} from '@/lib/finance-kategorie-navrh'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../../nadpis'
import { jeRozsahFirmy } from '../../../jen-pro-firmu'
import { potvrditKategoriiDodavatele, zaraditFakturyDodavatele } from '../../kategorie-akce'

export const dynamic = 'force-dynamic'

/**
 * Faktury — Kategorie dodavatelů (Finance Fáze 0, krok 5).
 *
 * Dodavatel = IČO, nebo — když IČO chybí, je naše vlastní nebo je pod ním
 * víc různých dodavatelů — normalizovaný název (doklady bez IČO jsou
 * běžné a nejsou chyba). Rozhoduje databáze (app.dodavatel_klic).
 *
 * Návrh výchozí kategorie (historie, název) jen navrhuje. Majitel ho
 * potvrdí; potvrzená kategorie se pak NOVÝM fakturám nabízí jako návrh
 * (kategorie_navrh), do kategorie se sama nepromítne. Existující faktury
 * zařadí až tlačítko s počtem ze suchého běhu — když se počet mezitím
 * změní, databáze nic nezapíše.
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

const tlumene = { fontSize: '12.5px', color: 'var(--muted)' } as const
const skryte = { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' } as const

const faktur = (n: number) => `${n} ${n === 1 ? 'faktura' : n >= 2 && n <= 4 ? 'faktury' : 'faktur'}`

export default async function KategorieDodavatelu({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ vse?: string; chyba?: string; hotovo?: string }>
}) {
  const { rozsah } = await params
  // Faktury pobočku nemají: na pobočce stránka nic nenačte (brána ve
  // faktury/layout.tsx stránku nezastaví — data by šla do prohlížeče).
  if (!jeRozsahFirmy(rozsah)) return null

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>

  const pristup = await zkusPristup(tenantId, 'faktury.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Dodavatele vidí ten, kdo má právo „Vidět přijaté faktury“.</Sdeleni>
  }

  const p = await pristupKFakturam(tenantId)
  if (p.stav !== 'ok') return null

  const sp = await searchParams
  const [dodavateleDotaz, kategorieDotaz, smiDotaz, firmaDotaz] = await Promise.all([
    p.supabase.rpc('kategorie_dodavatelu', { p_tenant: tenantId }),
    p.supabase
      .from('nakladove_kategorie')
      .select('id, skupina, nazev, kod, aktivni, poradi')
      .eq('tenant_id', tenantId)
      .order('poradi', { ascending: true })
      .order('nazev', { ascending: true }),
    // Kdo potvrzuje, rozhoduje databáze (otázka 180) — tlačítka jen tomu,
    // komu to databáze dovolí; RPC to stejně ověří znovu.
    p.supabase.rpc('smi_potvrdit_kategorii_dodavatele', { p_tenant: tenantId }),
    p.supabase.from('tenants').select('ico').eq('id', tenantId).maybeSingle(),
  ])

  if (dodavateleDotaz.error || kategorieDotaz.error) {
    console.error(dodavateleDotaz.error ?? kategorieDotaz.error)
    return <Sdeleni nadpis="Dodavatele se nepodařilo načíst">Zkuste stránku načíst znovu.</Sdeleni>
  }

  const kategorie = (kategorieDotaz.data ?? []) as (KategorieCiselniku & { poradi: number })[]
  const podleId = new Map(kategorie.map((k) => [k.id, k]))
  const aktivni = kategorie.filter((k) => k.aktivni)
  const skupiny = [...new Set(aktivni.map((k) => k.skupina))]
  const smiPotvrdit = smiDotaz.data === true
  // Prázdné nebo neplatné IČO firmy = upozornění, ne tichý průchod.
  const upozorneniFirmy = firmaDotaz.error
    ? 'IČO firmy se nepodařilo načíst — nevíme, jestli je v nastavení platné.'
    : upozorneniIcaFirmy((firmaDotaz.data as { ico?: string | null } | null)?.ico ?? null)

  const vsichni = (dodavateleDotaz.data ?? []) as DodavatelPrehledu[]
  const ukazatVse = sp.vse === '1'
  const dodavatele = ukazatVse ? vsichni : vsichni.filter((d) => d.bez_kategorie > 0)
  const zaklad = `/${rozsah}/finance/faktury/dodavatele/kategorie`

  return (
    <>
      <Nadpis
        oci="Faktury · Dodavatelé"
        popis="Výchozí kategorie nákladů po dodavatelích. Návrh je jen návrh — potvrzuje majitel; faktury se zařadí až tlačítkem s počtem."
      >
        Kategorie dodavatelů
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px', maxWidth: '1000px' }}>
        {sp.chyba ? <p role="alert" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>{sp.chyba}</p> : null}
        {sp.hotovo ? <p role="status" style={{ margin: 0, fontSize: '13px', color: 'var(--dobre)' }}>{sp.hotovo}</p> : null}

        {upozorneniFirmy ? (
          <p role="status" style={{ ...karta, margin: 0, fontSize: '13.5px', borderColor: 'var(--mosaz)' }}>
            {upozorneniFirmy}
          </p>
        ) : null}

        {!smiPotvrdit ? (
          <p style={{ margin: 0, ...tlumene }}>Výchozí kategorii dodavatele a zařazení jeho faktur potvrzuje majitel. Návrhy tu vidíte jen pro informaci.</p>
        ) : null}

        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', fontSize: '13px' }}>
          {ukazatVse
            ? <Link href={zaklad}>Jen dodavatelé s nezařazenými fakturami</Link>
            : <Link href={`${zaklad}?vse=1`}>Ukázat všechny dodavatele ({vsichni.length})</Link>}
          <Link href={`/${rozsah}/finance/faktury/prehledy/kategorie`}>Náklady podle kategorie →</Link>
        </div>

        {dodavatele.length === 0 ? (
          <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>
            {ukazatVse ? 'Zatím žádné faktury.' : 'Všechny faktury mají kategorii.'}
          </p>
        ) : (
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '10px' }}>
            {dodavatele.map((d) => {
              const navrh = navrhnoutKategoriiDodavatele(d, kategorie)
              const vychozi = d.kategorie_vychozi ? podleId.get(d.kategorie_vychozi) : undefined
              const upozorneni = upozorneniKIcu(d)
              const vychoziVolba = predvolbaKategorieDodavatele(d.kategorie_vychozi, navrh)
              return (
                <li key={d.klic ?? '(bez klíče)'} style={{ ...karta, display: 'grid', gap: '8px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: '14px' }}>{d.nazev || 'Doklady bez názvu dodavatele'}</strong>
                      <div style={tlumene}>
                        {d.ico ? `IČO ${d.ico}` : 'bez IČO — dodavatel podle názvu'}
                        {` · ${faktur(d.pocet)}, z toho bez kategorie ${d.bez_kategorie}`}
                      </div>
                      {upozorneni ? <div style={{ ...tlumene, color: 'var(--mosaz)' }}>{upozorneni}</div> : null}
                    </div>
                    <div style={{ textAlign: 'right', fontSize: '13px' }}>
                      <div>Výchozí: <strong>{vychozi ? `${vychozi.nazev}${vychozi.aktivni ? '' : ' (vypnutá)'}` : '—'}</strong></div>
                      {navrh && navrh.kategorieId !== d.kategorie_vychozi ? (
                        <div style={tlumene}>Návrh: {podleId.get(navrh.kategorieId)?.nazev} ({navrh.duvod})</div>
                      ) : null}
                    </div>
                  </div>

                  {smiPotvrdit && d.klic ? (
                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <form action={potvrditKategoriiDodavatele} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <input type="hidden" name="klic" value={d.klic} />
                        <label>
                          <span style={skryte}>Výchozí kategorie dodavatele</span>
                          <select name="kategorie" defaultValue={vychoziVolba} style={{ ...pole, maxWidth: '280px' }}>
                            <option value="">— bez výchozí kategorie —</option>
                            {skupiny.map((s) => (
                              <optgroup key={s} label={s}>
                                {aktivni.filter((k) => k.skupina === s).map((k) => (
                                  <option key={k.id} value={k.id}>{k.nazev}</option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        </label>
                        <button type="submit" className="ft-tl ft-tl-male">{d.kategorie_vychozi ? 'Uložit' : 'Potvrdit'}</button>
                      </form>
                      {vychozi?.aktivni && d.bez_kategorie > 0 ? (
                        <form action={zaraditFakturyDodavatele}>
                          <input type="hidden" name="klic" value={d.klic} />
                          <input type="hidden" name="pocet" value={d.bez_kategorie} />
                          <button type="submit" className="ft-tl ft-tl-hlavni ft-tl-male">
                            Zařadit {faktur(d.bez_kategorie)} do „{vychozi.nazev}“
                          </button>
                        </form>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </>
  )
}
