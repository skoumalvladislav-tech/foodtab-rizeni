import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { pristupKFakturam } from '@/lib/faktury-pristup'
import { formatCastku } from '@/lib/faktury-format'
import { upozorneniIcaFirmy } from '@/lib/finance-kategorie-navrh'
import {
  castkyTextem,
  denPrijeti,
  MENA_ZAKLADNI,
  naNavrhy,
  navrhJmena,
  predvybranyNazev,
  upozorneniNavrhu,
  vychoziKategorieSkupiny,
  type CastkaVMene,
  type NavrhSlouceni,
} from '@/lib/dodavatel-registr'
import { dodavateleRegistru } from '@/lib/dodavatel-registr-db'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../../nadpis'
import { jeRozsahFirmy } from '../../../jen-pro-firmu'
import { potvrditSlouceni, vratitSlouceni } from '../../dodavatele-akce'

export const dynamic = 'force-dynamic'

/**
 * Faktury — Návrhy sloučení dodavatelů (Finance Fáze 0, krok 6).
 *
 * Faktury, které ještě nemají dodavatele z registru (Kontakty), seskupené
 * podle platného IČO (ne IČO vaší firmy), jinak podle normalizovaného
 * názvu — app.navrhy_slouceni_dodavatelu. Nic se neslučuje samo: návrh
 * potvrdí člověk s právem „Zadávat, schvalovat a mazat faktury" za celou
 * firmu (otázka 202), u skupiny podle IČO vybere názvy. Sporné IČO (pod
 * ním různé názvy) nemá nic předvybrané a nese upozornění. Text faktur se
 * nikdy nemění; každé sloučení jde vrátit (dole) přesně tak, jak bylo.
 *
 * Výchozí kategorie z Kategorií dodavatelů (krok 5) se nepřebírají —
 * stránka jen ukáže, co je u klíčů skupiny potvrzené.
 *
 * ROZHODNOUT (otázka 203): cíl sloučení vybírá databáze
 * (app.registr_cil_skupiny — dodavatel se stejným IČO, u názvu ten, komu
 * název patří); jinak vznikne nový dodavatel. Ručně vybrat existujícího
 * dodavatele z Kontaktů (třeba bez IČO) obrazovka neumí — kdyby to bylo
 * potřeba, přibude výběr a RPC dostane p_kontakt.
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
const varovani = { fontSize: '12.5px', color: 'var(--mosaz)' } as const

/** Kolik návrhů ukázat bez „Ukázat všechny". */
const NAVRHU_NA_STRANCE = 50

const faktur = (n: number) => `${n} ${n === 1 ? 'faktura' : n >= 2 && n <= 4 ? 'faktury' : 'faktur'}`

function castkyNavrhu(n: Pick<NavrhSlouceni, 'castkaCzk' | 'jineMeny'>): string {
  const castky: CastkaVMene[] = []
  if (n.castkaCzk !== 0 || n.jineMeny.length === 0) castky.push({ mena: MENA_ZAKLADNI, castkaHaleru: n.castkaCzk })
  castky.push(...n.jineMeny)
  return castkyTextem(castky, formatCastku)
}

function popisSkupiny(skupina: string): string {
  if (skupina.startsWith('ico:')) return `IČO ${skupina.slice(4)}`
  if (skupina.startsWith('nazev:')) return `název „${skupina.slice(6)}“`
  return skupina
}

type Slouceni = {
  id: string
  kontakt_id: string
  kontakt_zalozen: boolean
  skupina: string
  nazvy: string[]
  faktur: number
  potvrzeno_kdy: string
  vraceno_kdy: string | null
}

export default async function NavrhySlouceni({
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
  const [navrhyDotaz, smiDotaz, firmaDotaz, slouceniDotaz, vychoziDotaz, kategorieDotaz] = await Promise.all([
    p.supabase.rpc('navrhy_slouceni_dodavatelu', { p_tenant: tenantId }),
    // Kdo slučuje, rozhoduje databáze (otázka 202) — tlačítka jen tomu,
    // komu to databáze dovolí; RPC to stejně ověří znovu.
    p.supabase.rpc('smi_spravovat_dodavatele', { p_tenant: tenantId }),
    p.supabase.from('tenants').select('ico').eq('id', tenantId).maybeSingle(),
    p.supabase
      .from('dodavatel_slouceni')
      .select('id, kontakt_id, kontakt_zalozen, skupina, nazvy, faktur, potvrzeno_kdy, vraceno_kdy')
      .eq('tenant_id', tenantId)
      .order('potvrzeno_kdy', { ascending: false })
      .limit(100),
    p.supabase.from('dodavatel_kategorie').select('klic, kategorie').eq('tenant_id', tenantId),
    p.supabase.from('nakladove_kategorie').select('id, nazev, aktivni').eq('tenant_id', tenantId),
  ])

  if (navrhyDotaz.error) {
    console.error(navrhyDotaz.error)
    return <Sdeleni nadpis="Návrhy se nepodařilo načíst">Zkuste stránku načíst znovu.</Sdeleni>
  }
  if (slouceniDotaz.error) console.error(slouceniDotaz.error)
  if (vychoziDotaz.error || kategorieDotaz.error) console.error(vychoziDotaz.error ?? kategorieDotaz.error)

  const smi = smiDotaz.data === true
  // Prázdné nebo neplatné IČO firmy = upozornění, ne tichý průchod.
  const upozorneniFirmy = firmaDotaz.error
    ? 'IČO firmy se nepodařilo načíst — nevíme, jestli je v nastavení platné.'
    : upozorneniIcaFirmy((firmaDotaz.data as { ico?: string | null } | null)?.ico ?? null)

  const vsechny = naNavrhy(navrhyDotaz.data as unknown[])
  const navrhy = vsechny.filter((n) => n.skupina !== null)
  const bezSkupiny = vsechny.find((n) => n.skupina === null)
  const ukazatVse = sp.vse === '1'
  const ukazane = ukazatVse ? navrhy : navrhy.slice(0, NAVRHU_NA_STRANCE)

  const vychozi = new Map(((vychoziDotaz.data ?? []) as { klic: string; kategorie: string }[]).map((r) => [r.klic, r.kategorie]))
  const kategorie = new Map(((kategorieDotaz.data ?? []) as { id: string; nazev: string; aktivni: boolean }[]).map((k) => [k.id, k]))

  const slouceni = (slouceniDotaz.data ?? []) as Slouceni[]
  const platna = slouceni.filter((s) => s.vraceno_kdy === null)
  const vracena = slouceni.filter((s) => s.vraceno_kdy !== null).slice(0, 20)
  const dodavatele = await dodavateleRegistru(p, [...new Set(slouceni.map((s) => s.kontakt_id))])
  const zaklad = `/${rozsah}/finance/faktury/dodavatele/navrhy`

  return (
    <>
      <Nadpis
        oci="Faktury · Dodavatelé"
        popis="Faktury, které ještě nemají dodavatele z Kontaktů, seskupené podle IČO, jinak podle názvu. Nic se neslučuje samo a každé sloučení jde vrátit."
      >
        Návrhy sloučení
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px', maxWidth: '1000px' }}>
        {sp.chyba ? <p role="alert" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>{sp.chyba}</p> : null}
        {sp.hotovo ? <p role="status" style={{ margin: 0, fontSize: '13px', color: 'var(--dobre)' }}>{sp.hotovo}</p> : null}

        {upozorneniFirmy ? (
          <p role="status" style={{ ...karta, margin: 0, fontSize: '13.5px', borderColor: 'var(--mosaz)' }}>
            {upozorneniFirmy}
          </p>
        ) : null}

        {!smi ? (
          <p style={{ margin: 0, ...tlumene }}>
            Dodavatele slučuje ten, kdo má právo „Zadávat, schvalovat a mazat faktury“ za celou firmu. Návrhy tu vidíte jen pro informaci.
          </p>
        ) : null}
        <p style={{ margin: 0, ...tlumene, maxWidth: '72ch' }}>
          Sloučení přiřadí faktury dodavateli v Kontaktech; název a IČO na faktuře zůstanou, jak přišly. Nové faktury se
          stejným názvem (a IČO, když ho mají) se pak tomu dodavateli přiřadí samy. Výchozí kategorie nákladů se sloučením
          nemění.
        </p>

        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', fontSize: '13px' }}>
          <Link href={`/${rozsah}/finance/faktury/dodavatele`}>← Podle dodavatele</Link>
          {navrhy.length > NAVRHU_NA_STRANCE
            ? (ukazatVse
              ? <Link href={zaklad}>Jen {NAVRHU_NA_STRANCE} největších</Link>
              : <Link href={`${zaklad}?vse=1`}>Ukázat všechny návrhy ({navrhy.length})</Link>)
            : null}
        </div>

        {navrhy.length === 0 ? (
          <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>
            Všechny faktury s IČO nebo názvem dodavatele už mají dodavatele z Kontaktů.
          </p>
        ) : (
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '10px' }}>
            {ukazane.map((n) => {
              const skupina = n.skupina as string
              const podleIco = skupina.startsWith('ico:')
              const upozorneni = upozorneniNavrhu(n)
              const vk = vychoziKategorieSkupiny(n, vychozi)
              const nazevKategorie = vk.kategorie ? kategorie.get(vk.kategorie)?.nazev ?? null : null
              const jmeno = n.kontaktNazev ?? (navrhJmena(n) || 'Doklady bez čitelného názvu')
              return (
                <li key={skupina} style={{ ...karta, display: 'grid', gap: '8px', borderColor: n.icoSporne ? 'var(--mosaz)' : 'var(--line)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: '14px', overflowWrap: 'anywhere' }}>{jmeno}</strong>
                      <div style={tlumene}>
                        {podleIco ? `IČO ${n.ico}` : 'bez IČO — podle názvu'}
                        {` · ${faktur(n.pocet)} bez dodavatele z Kontaktů`}
                      </div>
                      <div style={tlumene}>
                        {n.kontaktId
                          ? `Přiřadí se k dodavateli „${n.kontaktNazev}“, který už v Kontaktech je.`
                          : 'V Kontaktech vznikne nový dodavatel.'}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', fontSize: '13px', fontFamily: 'ui-monospace, monospace', overflowWrap: 'anywhere' }}>
                      {castkyNavrhu(n)}
                    </div>
                  </div>

                  {upozorneni.map((u) => <div key={u} role="note" style={varovani}>{u}</div>)}
                  {vk.konflikt ? (
                    <div style={varovani}>Názvy v téhle skupině mají v Kategoriích dodavatelů různé výchozí kategorie — sloučení je nesjednotí.</div>
                  ) : nazevKategorie ? (
                    <div style={tlumene}>Výchozí kategorie (Kategorie dodavatelů): {nazevKategorie} — sloučením se nemění.</div>
                  ) : null}

                  {smi ? (
                    <form action={potvrditSlouceni} style={{ display: 'grid', gap: '8px' }}>
                      <input type="hidden" name="skupina" value={skupina} />
                      {podleIco ? (
                        <fieldset style={{ margin: 0, padding: 0, border: 0, display: 'grid', gap: '2px' }}>
                          <legend style={{ ...tlumene, padding: 0, marginBottom: '4px' }}>Které názvy jsou tenhle dodavatel?</legend>
                          {n.nazvy.map((x) => (
                            <label key={x.alias} style={{ display: 'flex', gap: '8px', alignItems: 'center', minHeight: '44px', fontSize: '13.5px' }}>
                              <input type="checkbox" name="nazev" value={x.alias} defaultChecked={predvybranyNazev(n, x)} style={{ width: '18px', height: '18px', flex: 'none' }} />
                              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                                {x.nazev || 'Doklady bez čitelného názvu'}
                                <span style={tlumene}>
                                  {` · ${faktur(x.pocet)}`}
                                  {x.znamy ? ' · název už tomuto dodavateli patří' : ''}
                                  {x.jinyDodavatel ? ` · název patří dodavateli „${x.jinyDodavatel}“` : ''}
                                </span>
                              </span>
                            </label>
                          ))}
                        </fieldset>
                      ) : (
                        <div style={tlumene}>
                          Zápis na dokladech: {n.nazvy.map((x) => x.nazev).filter(Boolean).join(', ') || '—'}
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'end' }}>
                        {n.kontaktId ? null : (
                          <label style={{ display: 'grid', gap: '4px', flex: '1 1 240px', maxWidth: '420px' }}>
                            <span style={tlumene}>Název nového dodavatele v Kontaktech</span>
                            <input type="text" name="nazev_noveho" defaultValue={navrhJmena(n)} required maxLength={200} style={pole} />
                          </label>
                        )}
                        <button type="submit" className="ft-tl ft-tl-hlavni ft-tl-male">
                          {podleIco
                            ? (n.kontaktId ? `Přiřadit vybrané k „${n.kontaktNazev}“` : 'Založit dodavatele a přiřadit vybrané')
                            : (n.kontaktId ? `Přiřadit ${faktur(n.pocet)} k „${n.kontaktNazev}“` : `Založit dodavatele a přiřadit ${faktur(n.pocet)}`)}
                        </button>
                      </div>
                    </form>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}

        {bezSkupiny ? (
          <p style={{ margin: 0, ...tlumene }}>
            {faktur(bezSkupiny.pocet)} nemá platné IČO ani čitelný název dodavatele — do registru se přiřadit nedají.
          </p>
        ) : null}

        <section style={{ ...karta, display: 'grid', gap: '10px' }}>
          <h2 style={{ margin: 0, fontSize: '15px' }}>Potvrzená sloučení</h2>
          {slouceniDotaz.error ? (
            <p style={{ margin: 0, ...tlumene }}>Sloučení se nepodařilo načíst — zkuste stránku načíst znovu.</p>
          ) : platna.length === 0 ? (
            <p style={{ margin: 0, ...tlumene }}>Zatím žádné.</p>
          ) : (
            <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '8px' }}>
              {platna.map((s) => (
                <li key={s.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', alignItems: 'center', borderTop: '1px solid var(--line)', paddingTop: '8px' }}>
                  <div style={{ minWidth: 0, fontSize: '13.5px' }}>
                    <strong style={{ overflowWrap: 'anywhere' }}>{dodavatele.get(s.kontakt_id)?.nazev ?? 'Dodavatel z Kontaktů'}</strong>
                    <div style={tlumene}>
                      {`${popisSkupiny(s.skupina)} · ${s.nazvy.length === 1 ? '1 název' : `${s.nazvy.length} názvy`} · při potvrzení ${faktur(s.faktur)} · ${denPrijeti(s.potvrzeno_kdy) ?? ''}`}
                      {s.kontakt_zalozen ? ' · dodavatele založilo sloučení' : ''}
                    </div>
                  </div>
                  {smi ? (
                    <form action={vratitSlouceni}>
                      <input type="hidden" name="slouceni" value={s.id} />
                      <button type="submit" className="ft-tl ft-tl-male">Vrátit sloučení</button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {vracena.length > 0 ? (
            <details>
              <summary style={{ ...tlumene, cursor: 'pointer', minHeight: '44px', display: 'flex', alignItems: 'center' }}>Vrácená sloučení ({vracena.length})</summary>
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '6px' }}>
                {vracena.map((s) => (
                  <li key={s.id} style={tlumene}>
                    {`${dodavatele.get(s.kontakt_id)?.nazev ?? 'Dodavatel z Kontaktů'} · ${popisSkupiny(s.skupina)} · potvrzeno ${denPrijeti(s.potvrzeno_kdy) ?? ''}, vráceno ${denPrijeti(s.vraceno_kdy) ?? ''}`}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
      </div>
    </>
  )
}
