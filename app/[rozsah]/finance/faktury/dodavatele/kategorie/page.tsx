import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { pristupKFakturam } from '@/lib/faktury-pristup'
import {
  dodavatelCekaNaRozhodnuti,
  duvodOsireleVychozi,
  navrhnoutKategoriiDodavatele,
  predvolbaKategorieDodavatele,
  upozorneniIcaFirmy,
  upozorneniKIcu,
  volbyKategorie,
  type DodavatelPrehledu,
  type KategorieCiselniku,
} from '@/lib/finance-kategorie-navrh'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../../nadpis'
import { jeRozsahFirmy } from '../../../jen-pro-firmu'
import { potvrditKategoriiDodavatele, zaraditFakturyDodavatele, zrusitKategoriiDodavatele } from '../../kategorie-akce'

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
 * zařadí až tlačítko s počtem a otiskem sady ze suchého běhu — když se
 * sada mezitím změní (i při stejném počtu), databáze nic nezapíše.
 * Hromadně se zařazují jen faktury, které se počítají do nákladů, a ty,
 * kterým k tomu chybí jen DUZP (k_zarazeni). Výchozí pohled ukazuje jen
 * dodavatele, u kterých je co potvrdit nebo zařadit
 * (dodavatelCekaNaRozhodnuti): faktury k zařazení, nebo bez potvrzené
 * výchozí kategorie aspoň jedna faktura bez kategorie z přehledu nákladů
 * — i doklad ke kontrole. Zbylá duplicita, archiv nebo odmítnutá faktura
 * bez kategorie tam dodavatele nedrží.
 *
 * Výchozí kategorie, jejíž klíč dnes žádná faktura nemá, je dole zvlášť
 * s důvodem (duvodOsireleVychozi — i podle toho, jestli je kategorie
 * zapnutá) a jde jen zrušit.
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
  const smiPotvrdit = smiDotaz.data === true
  // Prázdné nebo neplatné IČO firmy = upozornění, ne tichý průchod.
  const upozorneniFirmy = firmaDotaz.error
    ? 'IČO firmy se nepodařilo načíst — nevíme, jestli je v nastavení platné.'
    : upozorneniIcaFirmy((firmaDotaz.data as { ico?: string | null } | null)?.ico ?? null)

  const radky = (dodavateleDotaz.data ?? []) as DodavatelPrehledu[]
  // Osiřelá potvrzení (klíč dnes nemá žádná faktura) zvlášť — jdou jen zrušit.
  const osirele = radky.filter((d) => d.osirela)
  const vsichni = radky.filter((d) => !d.osirela)
  const ukazatVse = sp.vse === '1'
  // Jen dodavatelé, u kterých je co potvrdit nebo zařadit — zbylá duplicita
  // nebo odmítnutá faktura bez kategorie je v seznamu nedrží.
  const dodavatele = ukazatVse ? vsichni : vsichni.filter(dodavatelCekaNaRozhodnuti)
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
        <p style={{ margin: 0, ...tlumene }}>
          Hromadně se zařazují faktury, které se počítají do nákladů, a faktury, kterým k tomu chybí jen DUZP
          (do součtu nákladů se bez DUZP nepočítají). Doklady ke kontrole, upomínky, duplicity, archiv
          a faktury ke schválení nebo odmítnuté zůstanou bez kategorie, jak jsou.
        </p>

        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', fontSize: '13px' }}>
          {ukazatVse
            ? <Link href={zaklad}>Jen dodavatelé, u kterých je co potvrdit nebo zařadit</Link>
            : <Link href={`${zaklad}?vse=1`}>Ukázat všechny dodavatele ({vsichni.length})</Link>}
          <Link href={`/${rozsah}/finance/faktury/prehledy/kategorie`}>Náklady podle kategorie →</Link>
        </div>

        {dodavatele.length === 0 ? (
          <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>
            {ukazatVse
              ? 'Zatím žádné faktury.'
              : 'U žádného dodavatele teď není co potvrdit ani hromadně zařadit. Faktury bez kategorie, které se hromadně nezařazují, uvidíte po kliknutí na „Ukázat všechny dodavatele“.'}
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
                        {` · ${faktur(d.pocet)}, bez kategorie ${d.bez_kategorie}, k hromadnému zařazení ${d.k_zarazeni}`}
                      </div>
                      {d.bez_kategorie > d.k_zarazeni ? (
                        <div style={tlumene}>
                          Ostatní faktury bez kategorie jsou doklady ke kontrole, upomínky, duplicity, archiv nebo
                          faktury ke schválení či odmítnuté — hromadně se nezařazují.
                        </div>
                      ) : null}
                      {upozorneni ? <div style={{ ...tlumene, color: 'var(--mosaz)' }}>{upozorneni}</div> : null}
                      {vychozi && !vychozi.aktivni && d.k_zarazeni > 0 ? (
                        <div style={{ ...tlumene, color: 'var(--mosaz)' }}>
                          Výchozí kategorie je vypnutá — faktury do ní zařadit nejde. Vyberte jinou, nebo ji
                          v Kategoriích nákladů zapněte.
                        </div>
                      ) : null}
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
                          <select name="kategorie" defaultValue={vychoziVolba} required style={{ ...pole, maxWidth: '280px' }}>
                            {/* Prázdná volba jen u nepotvrzeného dodavatele; zrušení má vlastní tlačítko.
                                Vypnutou výchozí kategorii výběr nabídne („(vypnutá)"), ať ji „Uložit" nezruší. */}
                            {d.kategorie_vychozi ? null : <option value="">— vyberte kategorii —</option>}
                            {volbyKategorie(kategorie, d.kategorie_vychozi).map((s) => (
                              <optgroup key={s.skupina} label={s.skupina}>
                                {s.volby.map((k) => (
                                  <option key={k.id} value={k.id}>{k.nazev}</option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        </label>
                        <button type="submit" className="ft-tl ft-tl-male">{d.kategorie_vychozi ? 'Uložit' : 'Potvrdit'}</button>
                      </form>
                      {d.kategorie_vychozi ? (
                        <form action={zrusitKategoriiDodavatele}>
                          <input type="hidden" name="klic" value={d.klic} />
                          <button type="submit" className="ft-tl ft-tl-male">Zrušit výchozí kategorii</button>
                        </form>
                      ) : null}
                      {vychozi?.aktivni && d.k_zarazeni > 0 ? (
                        <form action={zaraditFakturyDodavatele}>
                          <input type="hidden" name="klic" value={d.klic} />
                          <input type="hidden" name="pocet" value={d.k_zarazeni} />
                          <input type="hidden" name="otisk" value={d.otisk} />
                          <button type="submit" className="ft-tl ft-tl-hlavni ft-tl-male">
                            Zařadit {faktur(d.k_zarazeni)} do „{vychozi.nazev}“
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

        {osirele.length > 0 ? (
          <section style={{ ...karta, display: 'grid', gap: '10px', borderColor: 'var(--mosaz)' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>Výchozí kategorie bez dnešních faktur</h2>
            <p style={{ margin: 0, ...tlumene }}>
              Tyhle výchozí kategorie dnes nepatří žádné faktuře. U každé je napsané, jestli a kdy se ještě bude
              navrhovat novým dokladům. Když ji nechcete, zrušte ji.
            </p>
            <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '8px' }}>
              {osirele.map((d) => {
                const vychozi = d.kategorie_vychozi ? podleId.get(d.kategorie_vychozi) : undefined
                return (
                  <li key={d.klic ?? '(bez klíče)'} style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--line)', paddingBottom: '8px' }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: '14px' }}>{d.nazev || 'Dodavatel bez faktur'}</strong>
                      <div style={tlumene}>
                        {d.ico ? `IČO ${d.ico}` : 'bez IČO — dodavatel podle názvu'}
                        {` · výchozí: ${vychozi ? `${vychozi.nazev}${vychozi.aktivni ? '' : ' (vypnutá)'}` : '—'}`}
                      </div>
                      <div style={{ ...tlumene, color: 'var(--mosaz)' }}>{duvodOsireleVychozi(d, vychozi?.aktivni === true)}</div>
                    </div>
                    {smiPotvrdit && d.klic ? (
                      <form action={zrusitKategoriiDodavatele}>
                        <input type="hidden" name="klic" value={d.klic} />
                        <button type="submit" className="ft-tl ft-tl-male">Zrušit výchozí kategorii</button>
                      </form>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  )
}
