import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { pristupKFakturam, type PristupKFakturam } from '@/lib/faktury-pristup'
import { formatCastku } from '@/lib/faktury-format'
import { upozorneniIcaFirmy } from '@/lib/finance-kategorie-navrh'
import {
  castkyTextem,
  denPrijeti,
  dodavateleSIcemFirmy,
  hlaskaPotvrzeniSlouceni,
  jmenoNavrhu,
  KOMU_NOVY,
  MENA_ZAKLADNI,
  naNavrhy,
  navrhJmena,
  popisCileNavrhu,
  predvybranyNazev,
  upozorneniDodavateluSIcemFirmy,
  upozorneniNavrhu,
  vychoziKategorieSkupiny,
  type CastkaVMene,
  type NavrhSlouceni,
} from '@/lib/dodavatel-registr'
import { dodavateleRegistru } from '@/lib/dodavatel-registr-db'
import { pocet, prisudek } from '@/lib/sklonovani'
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
 * Kam se faktury přiřadí:
 *   * jistý cíl (dodavatel se stejným IČO v Kontaktech, jediný dodavatel
 *     z platných sloučení skupiny, u názvu ten, komu název patří) — jedno
 *     tlačítko;
 *   * rozhoduje člověk (n.volba: sporné IČO, nebo víc dodavatelů bez
 *     jistého cíle) — rovnocenná volba bez výchozí hodnoty mezi dodavateli
 *     skupiny a novým dodavatelem, jedno tlačítko; Enter nic neodešle.
 *     Pořadí sloučení nic neurčuje (omyl mohl být sloučený první);
 *   * ke skupině nepatří nikdo — nový dodavatel.
 * Formulář posílá `komu` vždy (volbaDodavatele) — zastaralou stránku
 * databáze odmítne, místo aby přiřadila jinam.
 * ROZHODNOUT (otázka 203): vybrat jde jen mezi dodavateli, kteří ke
 * skupině patří (app.registr_kandidati_skupiny), ne libovolného z Kontaktů.
 *
 * Potvrzená sloučení: platná (nevrácená) se načtou VŠECHNA po stránkách
 * — kdyby se bralo posledních N včetně vrácených, starší platné sloučení
 * by z obrazovky zmizelo a nešlo by vrátit. Ukáže se jich
 * SLOUCENI_NA_STRANCE, zbytek po „Ukázat všechna". Vrácených jen
 * posledních VRACENYCH.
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
/** Kolik platných sloučení ukázat bez „Ukázat všechna". */
const SLOUCENI_NA_STRANCE = 50
/** Kolik posledních vrácených sloučení ukázat. */
const VRACENYCH = 20
const STRANKA = 1000
const SLOUPCE_SLOUCENI = 'id, kontakt_id, kontakt_zalozen, oddeleno, skupina, nazvy, faktur, potvrzeno_kdy, vraceno_kdy'
const VZOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const faktur = (n: number) => pocet(n, 'faktura', 'faktury', 'faktur')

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
  oddeleno: boolean
  skupina: string
  nazvy: string[]
  faktur: number
  potvrzeno_kdy: string
  vraceno_kdy: string | null
}

type Otevrene = Extract<PristupKFakturam, { stav: 'ok' }>

/** Všechna platná (nevrácená) sloučení firmy, po stránkách. null = nepodařilo se. */
async function platnaSlouceni(p: Otevrene): Promise<Slouceni[] | null> {
  const vysledek: Slouceni[] = []
  for (let od = 0; ; od += STRANKA) {
    const { data, error } = await p.supabase
      .from('dodavatel_slouceni')
      .select(SLOUPCE_SLOUCENI)
      .eq('tenant_id', p.tenantId)
      .is('vraceno_kdy', null)
      .order('potvrzeno_kdy', { ascending: false })
      .order('id', { ascending: true })
      .range(od, od + STRANKA - 1)
    if (error) {
      console.error(error)
      return null
    }
    vysledek.push(...((data ?? []) as Slouceni[]))
    if (!data || data.length < STRANKA) break
  }
  return vysledek
}

export default async function NavrhySlouceni({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ vse?: string; slouceni?: string; chyba?: string; hotovo?: string; potvrzeno?: string }>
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
  const [navrhyDotaz, smiDotaz, firmaDotaz, platna, vracenaDotaz, vychoziDotaz, kategorieDotaz, sIcemDotaz] = await Promise.all([
    p.supabase.rpc('navrhy_slouceni_dodavatelu', { p_tenant: tenantId }),
    // Kdo slučuje, rozhoduje databáze (otázka 202) — tlačítka jen tomu,
    // komu to databáze dovolí; RPC to stejně ověří znovu.
    p.supabase.rpc('smi_spravovat_dodavatele', { p_tenant: tenantId }),
    p.supabase.from('tenants').select('ico').eq('id', tenantId).maybeSingle(),
    platnaSlouceni(p),
    p.supabase
      .from('dodavatel_slouceni')
      .select(SLOUPCE_SLOUCENI)
      .eq('tenant_id', tenantId)
      .not('vraceno_kdy', 'is', null)
      .order('vraceno_kdy', { ascending: false })
      .limit(VRACENYCH),
    p.supabase.from('dodavatel_kategorie').select('klic, kategorie').eq('tenant_id', tenantId),
    p.supabase.from('nakladove_kategorie').select('id, nazev, aktivni').eq('tenant_id', tenantId),
    // Dodavatelé s IČO firmy (zapsaní, než IČO firmy v nastavení platilo).
    p.supabase
      .from('kontakty')
      .select('nazev, ico, je_dodavatel')
      .eq('tenant_id', tenantId)
      .eq('je_dodavatel', true)
      .is('deleted_at', null)
      .not('ico', 'is', null),
  ])

  if (navrhyDotaz.error) {
    console.error(navrhyDotaz.error)
    return <Sdeleni nadpis="Návrhy se nepodařilo načíst">Zkuste stránku načíst znovu.</Sdeleni>
  }
  if (vracenaDotaz.error) console.error(vracenaDotaz.error)
  if (vychoziDotaz.error || kategorieDotaz.error) console.error(vychoziDotaz.error ?? kategorieDotaz.error)

  const smi = smiDotaz.data === true
  // Prázdné nebo neplatné IČO firmy = upozornění, ne tichý průchod.
  const icoFirmy = (firmaDotaz.data as { ico?: string | null } | null)?.ico ?? null
  const upozorneniFirmy = firmaDotaz.error
    ? 'IČO firmy se nepodařilo načíst — nevíme, jestli je v nastavení platné.'
    : upozorneniIcaFirmy(icoFirmy)
  if (sIcemDotaz.error) console.error(sIcemDotaz.error)
  const upozorneniSIcem = upozorneniDodavateluSIcemFirmy(
    dodavateleSIcemFirmy((sIcemDotaz.data ?? []) as { nazev: string; ico: string | null; je_dodavatel: boolean }[], icoFirmy)
      .map((k) => k.nazev),
  )

  const vsechny = naNavrhy(navrhyDotaz.data as unknown[])
  const navrhy = vsechny.filter((n) => n.skupina !== null)
  const bezSkupiny = vsechny.find((n) => n.skupina === null)
  const ukazatVse = sp.vse === '1'
  const ukazane = ukazatVse ? navrhy : navrhy.slice(0, NAVRHU_NA_STRANCE)

  const vychozi = new Map(((vychoziDotaz.data ?? []) as { klic: string; kategorie: string }[]).map((r) => [r.klic, r.kategorie]))
  const kategorie = new Map(((kategorieDotaz.data ?? []) as { id: string; nazev: string; aktivni: boolean }[]).map((k) => [k.id, k]))

  const vsechnaSlouceni = sp.slouceni === 'vse'
  const ukazanaPlatna = (platna ?? []).slice(0, vsechnaSlouceni ? undefined : SLOUCENI_NA_STRANCE)
  const vracena = (vracenaDotaz.data ?? []) as Slouceni[]
  // Právě potvrzené sloučení (akce vrací jeho id): hláška jmenuje dodavatele,
  // ke kterému se faktury přiřadily — platná sloučení jsou načtená všechna.
  const idPotvrzeneho = typeof sp.potvrzeno === 'string' && VZOR_UUID.test(sp.potvrzeno) ? sp.potvrzeno.toLowerCase() : null
  const potvrzene = idPotvrzeneho ? (platna ?? []).find((s) => s.id === idPotvrzeneho) ?? null : null
  const dodavatele = await dodavateleRegistru(p, [
    ...new Set([...ukazanaPlatna, ...vracena, ...(potvrzene ? [potvrzene] : [])].map((s) => s.kontakt_id)),
  ])
  const hotovo = typeof sp.potvrzeno === 'string'
    ? hlaskaPotvrzeniSlouceni(potvrzene ? dodavatele.get(potvrzene.kontakt_id)?.nazev ?? null : null, potvrzene?.kontakt_zalozen === true)
    : sp.hotovo ?? null
  const zaklad = `/${rozsah}/finance/faktury/dodavatele/navrhy`
  const adresa = (vse: boolean, slouceniVse: boolean) => {
    const q = new URLSearchParams()
    if (vse) q.set('vse', '1')
    if (slouceniVse) q.set('slouceni', 'vse')
    const t = q.toString()
    return t ? `${zaklad}?${t}` : zaklad
  }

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
        {hotovo ? <p role="status" style={{ margin: 0, fontSize: '13px', color: 'var(--dobre)' }}>{hotovo}</p> : null}

        {upozorneniFirmy ? (
          <p role="status" style={{ ...karta, margin: 0, fontSize: '13.5px', borderColor: 'var(--mosaz)' }}>
            {upozorneniFirmy}
          </p>
        ) : null}
        {upozorneniSIcem ? (
          <p role="status" style={{ ...karta, margin: 0, fontSize: '13.5px', borderColor: 'var(--mosaz)' }}>
            {upozorneniSIcem}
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
              ? <Link href={adresa(false, vsechnaSlouceni)}>Jen {NAVRHU_NA_STRANCE} největších</Link>
              : <Link href={adresa(true, vsechnaSlouceni)}>Ukázat všechny návrhy ({navrhy.length})</Link>)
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
              const jmeno = jmenoNavrhu(n)
              return (
                <li key={skupina} style={{ ...karta, display: 'grid', gap: '8px', borderColor: n.icoSporne ? 'var(--mosaz)' : 'var(--line)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: '14px', overflowWrap: 'anywhere' }}>{jmeno}</strong>
                      <div style={tlumene}>
                        {podleIco ? `IČO ${n.ico}` : 'bez IČO — podle názvu'}
                        {` · ${faktur(n.pocet)} bez dodavatele z Kontaktů`}
                      </div>
                      <div style={n.volba ? varovani : tlumene}>{popisCileNavrhu(n)}</div>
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
                      {/* Enter v poli nového dodavatele odešle formulář PRVNÍM tlačítkem
                          (HTML). Kde rozhoduje člověk, nemá Enter odeslat nic — zakázané
                          skryté tlačítko jako první ho vypne a rozhoduje jen kliknutí. */}
                      {n.volba ? (
                        <button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />
                      ) : null}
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
                                  {x.znamy ? (n.volba ? ` · název patří dodavateli „${n.kontaktNazev ?? ''}“` : ' · název už tomuto dodavateli patří') : ''}
                                  {x.jinyDodavatel ? ` · název patří dodavateli „${x.jinyDodavatel}“` : ''}
                                  {x.jinyDodavatel === '' ? ' · název patří kontaktu, který už není dodavatel' : ''}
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
                      {/* Kde rozhoduje člověk: rovnocenná volba bez výchozí hodnoty mezi
                          dodavateli skupiny a novým dodavatelem. Pořadí sloučení nic
                          neurčuje — první sloučený mohl být omyl. */}
                      {n.volba ? (
                        <fieldset style={{ margin: 0, padding: 0, border: 0, display: 'grid', gap: '2px' }}>
                          <legend style={{ ...tlumene, padding: 0, marginBottom: '4px' }}>Ke kterému dodavateli vybrané faktury patří?</legend>
                          {n.kandidati.map((k) => (
                            <label key={k.id} style={{ display: 'flex', gap: '8px', alignItems: 'center', minHeight: '44px', fontSize: '13.5px' }}>
                              <input type="radio" name="komu" value={k.id} required style={{ width: '18px', height: '18px', flex: 'none' }} />
                              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{`K dodavateli „${k.nazev}“`}</span>
                            </label>
                          ))}
                          <label style={{ display: 'flex', gap: '8px', alignItems: 'center', minHeight: '44px', fontSize: '13.5px' }}>
                            <input type="radio" name="komu" value={KOMU_NOVY} required style={{ width: '18px', height: '18px', flex: 'none' }} />
                            <span>K novému dodavateli</span>
                          </label>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'end' }}>
                            <label style={{ display: 'grid', gap: '4px', flex: '1 1 240px', maxWidth: '420px' }}>
                              <span style={tlumene}>Název nového dodavatele v Kontaktech (jen když vyberete nového)</span>
                              <input type="text" name="nazev_noveho" defaultValue={navrhJmena({ nazvy: n.nazvy.filter((x) => !x.znamy) })} maxLength={200} style={pole} />
                            </label>
                            <button type="submit" className="ft-tl ft-tl-hlavni ft-tl-male">Přiřadit vybranému dodavateli</button>
                          </div>
                        </fieldset>
                      ) : (
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'end' }}>
                          {n.kontaktId ? (
                            <input type="hidden" name="komu" value={n.kontaktId} />
                          ) : (
                            <>
                              <input type="hidden" name="komu" value={KOMU_NOVY} />
                              <label style={{ display: 'grid', gap: '4px', flex: '1 1 240px', maxWidth: '420px' }}>
                                <span style={tlumene}>Název nového dodavatele v Kontaktech</span>
                                <input type="text" name="nazev_noveho" defaultValue={navrhJmena(n)} required maxLength={200} style={pole} />
                              </label>
                            </>
                          )}
                          <button type="submit" className="ft-tl ft-tl-hlavni ft-tl-male">
                            {podleIco
                              ? (n.kontaktId ? `Přiřadit vybrané k „${n.kontaktNazev}“` : 'Založit dodavatele a přiřadit vybrané')
                              : (n.kontaktId ? `Přiřadit ${faktur(n.pocet)} k „${n.kontaktNazev}“` : `Založit dodavatele a přiřadit ${faktur(n.pocet)}`)}
                          </button>
                        </div>
                      )}
                    </form>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}

        {bezSkupiny ? (
          <p style={{ margin: 0, ...tlumene }}>
            {`${faktur(bezSkupiny.pocet)} ${prisudek(bezSkupiny.pocet, 'nemá', 'nemají', 'nemá')} platné IČO ani čitelný název dodavatele — takové doklady se do registru přiřadit nedají.`}
          </p>
        ) : null}

        <section style={{ ...karta, display: 'grid', gap: '10px' }}>
          <h2 style={{ margin: 0, fontSize: '15px' }}>Potvrzená sloučení</h2>
          {platna === null ? (
            <p style={{ margin: 0, ...tlumene }}>Sloučení se nepodařilo načíst — zkuste stránku načíst znovu.</p>
          ) : platna.length === 0 ? (
            <p style={{ margin: 0, ...tlumene }}>Zatím žádné.</p>
          ) : (
            <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '8px' }}>
              {ukazanaPlatna.map((s) => (
                <li key={s.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', alignItems: 'center', borderTop: '1px solid var(--line)', paddingTop: '8px' }}>
                  <div style={{ minWidth: 0, fontSize: '13.5px' }}>
                    <strong style={{ overflowWrap: 'anywhere' }}>{dodavatele.get(s.kontakt_id)?.nazev ?? 'Dodavatel z Kontaktů'}</strong>
                    <div style={tlumene}>
                      {`${popisSkupiny(s.skupina)} · ${pocet(s.nazvy.length, 'název', 'názvy', 'názvů')} · při potvrzení ${faktur(s.faktur)} · ${denPrijeti(s.potvrzeno_kdy) ?? ''}`}
                      {s.kontakt_zalozen ? ' · dodavatele založilo sloučení' : ''}
                      {s.oddeleno ? ' · nový dodavatel místo nabízených' : ''}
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
          {platna && platna.length > SLOUCENI_NA_STRANCE ? (
            <div style={{ fontSize: '13px' }}>
              {vsechnaSlouceni
                ? <Link href={adresa(ukazatVse, false)}>Jen {SLOUCENI_NA_STRANCE} posledních</Link>
                : <Link href={adresa(ukazatVse, true)}>Ukázat všechna potvrzená sloučení ({platna.length})</Link>}
            </div>
          ) : null}
          {vracenaDotaz.error ? (
            <p style={{ margin: 0, ...tlumene }}>Vrácená sloučení se nepodařilo načíst.</p>
          ) : null}
          {vracena.length > 0 ? (
            <details>
              <summary style={{ ...tlumene, cursor: 'pointer', minHeight: '44px', display: 'flex', alignItems: 'center' }}>{`Vrácená sloučení (${vracena.length === VRACENYCH ? `posledních ${VRACENYCH}` : vracena.length})`}</summary>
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
