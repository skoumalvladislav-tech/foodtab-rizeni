import Link from 'next/link'
import { redirect } from 'next/navigation'

import { canSee } from '@/lib/authz'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { pristupKFakturam } from '@/lib/faktury-pristup'
import { formatCastku, formatDatum } from '@/lib/faktury-format'
import { denVPasmu, ZONA_VYCHOZI } from '@/lib/cas'
import {
  MENA_HLAVNI,
  NEZARAZENO,
  obdobiZParametru,
  sestavPrehledNakladu,
  type CastkaVMene,
  type KategorieNakladu,
  type RadekNakladu,
} from '@/lib/finance-naklady-kategorie'
import { volbyKategorie } from '@/lib/finance-kategorie-navrh'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../../nadpis'
import { jeRozsahFirmy } from '../../../jen-pro-firmu'
import { nastavitKategoriiFaktury } from '../../kategorie-akce'

export const dynamic = 'force-dynamic'

/**
 * Faktury — Náklady podle kategorie (Finance Fáze 0, krok 5).
 *
 * Co se počítá, rozhoduje databáze (RPC naklady_podle_kategorie): bez
 * archivu, duplicit (příznak i stav „Duplicitní…"), „Ke schválení"
 * a „Odmítnuto"; upomínky, faktury ke kontrole a faktury bez DUZP zvlášť.
 * Hlavní součet jen v korunách (prázdná měna = CZK) — jiné měny zvlášť,
 * nic se nepřepočítává kurzem. Foodcost a beverage cost jsou součty
 * kategorií označených jídlo/nápoj, jen k zobrazení.
 *
 * Rozpad kategorie na faktury (RPC faktury_nakladu) bere tutéž definici
 * jako součet. Kdo smí faktury spravovat, tu fakturu zařadí ručně;
 * návrh z výchozí kategorie dodavatele se do kategorie nikdy nepromítne
 * sám.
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

const cisla = { fontFamily: 'ui-monospace, monospace', fontSize: '13px', textAlign: 'right' } as const
const tlumene = { fontSize: '12.5px', color: 'var(--muted)' } as const

type KategorieRadek = KategorieNakladu & { kod: string | null }

type FakturaRozpadu = {
  faktura: string
  dodavatel: string | null
  dodavatel_ico: string | null
  cislo_faktury: string | null
  duzp: string | null
  mena: string
  castka_haleru: number | string
  kategorie: string | null
  kategorie_navrh: string | null
}

const VZOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LIMIT_ROZPADU = 500

const castka = (haleru: number | string, mena: string = MENA_HLAVNI) => formatCastku(Number(haleru) / 100, mena)
const faktur = (n: number) => `${n} ${n === 1 ? 'faktura' : n >= 2 && n <= 4 ? 'faktury' : 'faktur'}`
/** Částky po měnách vedle sebe („1 234,00 Kč · 5,00 EUR") — přes měny se nesčítá. */
const castkyPoMenach = (c: readonly CastkaVMene[]) => c.map((x) => castka(x.castkaHaleru, x.mena)).join(' · ')
const COGS: Record<string, string> = { jidlo: 'jídlo', napoj: 'nápoj' }

function Stitek({ text }: { text: string }) {
  return (
    <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: 'var(--radius-full)', background: 'var(--sunken)', color: 'var(--muted)' }}>
      {text}
    </span>
  )
}

export default async function NakladyPodleKategorie({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ obdobi?: string; kategorie?: string; chyba?: string }>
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
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Náklady vidí ten, kdo má právo „Vidět přijaté faktury“.</Sdeleni>
  }

  // Faktury zavřené (stěhují se, nezapnuto) — vysvětlí to faktury/layout.tsx.
  const p = await pristupKFakturam(tenantId)
  if (p.stav !== 'ok') return null

  const sp = await searchParams
  const { data: firma } = await p.supabase.from('tenants').select('timezone').eq('id', tenantId).maybeSingle()
  const zona = (firma as { timezone?: string | null } | null)?.timezone || ZONA_VYCHOZI
  const dnes = denVPasmu(new Date(), zona)
  const obdobi = obdobiZParametru(sp.obdobi, dnes)

  const rozbalena = sp.kategorie === 'nezarazeno' || (sp.kategorie && VZOR_UUID.test(sp.kategorie)) ? sp.kategorie : null

  const [radkyDotaz, kategorieDotaz, rozpadDotaz] = await Promise.all([
    p.supabase.rpc('naklady_podle_kategorie', { p_tenant: tenantId, p_od: obdobi.od, p_do: obdobi.do }),
    p.supabase
      .from('nakladove_kategorie')
      .select('id, skupina, nazev, cogs, ucet, poradi, aktivni, kod')
      .eq('tenant_id', tenantId)
      .order('poradi', { ascending: true })
      .order('nazev', { ascending: true }),
    rozbalena
      ? p.supabase.rpc('faktury_nakladu', {
          p_tenant: tenantId,
          p_od: obdobi.od,
          p_do: obdobi.do,
          p_kategorie: rozbalena === 'nezarazeno' ? null : rozbalena,
        })
      : Promise.resolve({ data: null, error: null }),
  ])

  if (radkyDotaz.error || kategorieDotaz.error) {
    console.error(radkyDotaz.error ?? kategorieDotaz.error)
    return <Sdeleni nadpis="Přehled se nepodařilo načíst">Zkuste stránku načíst znovu.</Sdeleni>
  }

  const kategorie = (kategorieDotaz.data ?? []) as KategorieRadek[]
  const prehled = sestavPrehledNakladu((radkyDotaz.data ?? []) as RadekNakladu[], kategorie)
  const rozpad = ((rozpadDotaz.data ?? []) as FakturaRozpadu[])
  const podleId = new Map(kategorie.map((k) => [k.id, k]))
  const smiZaradit = canSee(pristup.ctx, 'faktury.manage')
  const smiCiselnik = canSee(pristup.ctx, 'finance.read')

  const zaklad = `/${rozsah}/finance/faktury/prehledy/kategorie`
  const adresa = (o: string, k?: string | null) => `${zaklad}?obdobi=${encodeURIComponent(o)}${k ? `&kategorie=${encodeURIComponent(k)}` : ''}`
  const rok = Number(dnes.slice(0, 4))
  const nazevRozbalene = rozbalena === 'nezarazeno' ? NEZARAZENO : rozbalena ? podleId.get(rozbalena)?.nazev ?? 'Kategorie' : null

  return (
    <>
      <Nadpis
        oci="Faktury · Přehledy"
        popis="Náklady podle kategorie za období podle DUZP. Hlavní součet jen v korunách; jiné měny a upomínky zvlášť, duplicity, neschválené a odmítnuté doklady se nepočítají."
      >
        Náklady podle kategorie
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px' }}>
        {sp.chyba ? <p role="alert" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>{sp.chyba}</p> : null}

        <section style={{ ...karta, display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <strong style={{ fontSize: '15px', marginRight: '8px' }}>Období: {obdobi.popis}</strong>
          <Link href={adresa(String(rok))} className="ft-tl ft-tl-male">Letos</Link>
          <Link href={adresa(String(rok - 1))} className="ft-tl ft-tl-male">Loni</Link>
          <Link href={adresa(dnes.slice(0, 7))} className="ft-tl ft-tl-male">Tento měsíc</Link>
          <form action={zaklad} method="get" style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <label style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '13px' }}>
              <span>Měsíc</span>
              <input type="month" name="obdobi" defaultValue={obdobi.klic.length === 7 ? obdobi.klic : ''} style={pole} />
            </label>
            <button type="submit" className="ft-tl ft-tl-male">Zobrazit</button>
          </form>
        </section>

        <div style={{ display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(190px, 100%), 1fr))' }}>
          <div style={karta}>
            <span style={tlumene}>Náklady celkem (Kč)</span>
            <div style={{ fontSize: '20px', marginTop: '4px' }}>{castka(prehled.celkemHaleru)}</div>
            <span style={tlumene}>{faktur(prehled.pocetFaktur)}</span>
          </div>
          <div style={karta}>
            <span style={tlumene}>Foodcost (kategorie jídlo)</span>
            <div style={{ fontSize: '20px', marginTop: '4px' }}>{castka(prehled.foodcostHaleru)}</div>
            <span style={tlumene}>jen součet nákupu, bez tržeb</span>
          </div>
          <div style={karta}>
            <span style={tlumene}>Beverage cost (kategorie nápoj)</span>
            <div style={{ fontSize: '20px', marginTop: '4px' }}>{castka(prehled.beverageHaleru)}</div>
            <span style={tlumene}>jen součet nákupu, bez tržeb</span>
          </div>
          <div style={{ ...karta, borderColor: prehled.uplnost.uplny ? undefined : 'var(--mosaz)' }}>
            <span style={tlumene}>Úplnost přehledu</span>
            <div style={{ fontSize: '20px', marginTop: '4px', color: prehled.uplnost.uplny ? undefined : 'var(--mosaz)' }}>
              {prehled.uplnost.uplny ? 'Úplný' : 'Neúplný'}
            </div>
            <span style={tlumene}>{prehled.uplnost.uplny ? 'vše zařazeno a zkontrolováno' : 'podrobnosti níže'}</span>
          </div>
        </div>

        {!prehled.uplnost.uplny ? (
          <section style={{ ...karta, display: 'grid', gap: '6px', fontSize: '13.5px' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>Co v přehledu chybí</h2>
            {prehled.uplnost.nezarazenych > 0 ? (
              <div>
                <Link href={adresa(obdobi.klic, 'nezarazeno')}>{faktur(prehled.uplnost.nezarazenych)} bez kategorie</Link>
                {` (${castkyPoMenach(prehled.uplnost.nezarazenoCastky)})`}
                {' '}— v součtu jsou jako „{NEZARAZENO}“.
              </div>
            ) : null}
            {/* ROZHODNOUT (otázka 188): DUZP u uložené faktury dnes doplnit nejde (žádná akce ani grant) —
                text proto nic takového neslibuje. Až přibude doplnění DUZP s auditem, odkázat sem. */}
            {prehled.uplnost.bezDuzp > 0 ? (
              <div>
                {faktur(prehled.uplnost.bezDuzp)} bez DUZP ({castkyPoMenach(prehled.uplnost.bezDuzpCastky)})
                {' '}— do součtu se nepočítají, protože bez DUZP není jisté, do kterého období patří.
                {' '}DUZP se u uložené faktury v aplikaci zatím doplnit nedá.
              </div>
            ) : null}
            {prehled.uplnost.sNulovouCastkou > 0 ? (
              <div>{faktur(prehled.uplnost.sNulovouCastkou)} s částkou 0 — zkontrolujte, jestli se částka přečetla správně.</div>
            ) : null}
            {prehled.uplnost.keKontrole > 0 ? (
              <div>
                {faktur(prehled.uplnost.keKontrole)} čeká na ruční kontrolu ({castkyPoMenach(prehled.uplnost.keKontroleCastky)})
                {' '}— do součtu se nepočítají, dokud je nezkontrolujete
                {' '}(<Link href={`/${rozsah}/finance/faktury/seznam`}>seznam faktur</Link>).
              </div>
            ) : null}
          </section>
        ) : null}

        <section style={{ ...karta, display: 'grid', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', alignItems: 'baseline' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>Podle kategorie (Kč)</h2>
            <span style={{ display: 'flex', gap: '12px', fontSize: '13px', flexWrap: 'wrap' }}>
              <Link href={`/${rozsah}/finance/faktury/dodavatele/kategorie`}>Kategorie dodavatelů →</Link>
              {smiCiselnik ? <Link href={`/${rozsah}/finance/kategorie-nakladu`}>Číselník kategorií →</Link> : null}
            </span>
          </div>

          {prehled.pocetFaktur === 0 ? (
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Za tohle období žádné náklady v korunách.</p>
          ) : null}

          {prehled.skupiny.map((s) => (
            <div key={s.skupina} style={{ display: 'grid', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', borderBottom: '1px solid var(--line)', paddingBottom: '4px' }}>
                <strong style={{ fontSize: '14px' }}>{s.skupina}</strong>
                <strong style={cisla}>{castka(s.castkaHaleru)}</strong>
              </div>
              {s.kategorie.map((k) => (
                <Link
                  key={k.id}
                  href={adresa(obdobi.klic, k.id)}
                  style={{ display: 'flex', gap: '10px', alignItems: 'center', textDecoration: 'none', color: 'inherit', padding: '4px 0', minHeight: '32px' }}
                >
                  <span style={{ flex: 1, fontSize: '13.5px', display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {k.nazev}
                    {COGS[k.cogs] ? <Stitek text={COGS[k.cogs]} /> : null}
                    {k.ucet ? <span style={tlumene}>účet {k.ucet}</span> : null}
                    {!k.aktivni ? <Stitek text="vypnutá" /> : null}
                  </span>
                  <span style={tlumene}>{faktur(k.pocet)}</span>
                  <span style={{ ...cisla, width: '130px', flex: 'none' }}>{castka(k.castkaHaleru)}</span>
                </Link>
              ))}
            </div>
          ))}

          {prehled.nezarazeno.pocet > 0 ? (
            <Link
              href={adresa(obdobi.klic, 'nezarazeno')}
              style={{ display: 'flex', gap: '10px', alignItems: 'center', textDecoration: 'none', color: 'inherit', borderTop: '1px solid var(--line)', paddingTop: '8px' }}
            >
              <strong style={{ flex: 1, fontSize: '14px', color: 'var(--mosaz)' }}>{NEZARAZENO}</strong>
              <span style={tlumene}>
                {faktur(prehled.nezarazeno.pocet)}
                {prehled.nezarazeno.sNavrhem > 0 ? ` · ${prehled.nezarazeno.sNavrhem} s návrhem` : ''}
              </span>
              <span style={{ ...cisla, width: '130px', flex: 'none' }}>{castka(prehled.nezarazeno.castkaHaleru)}</span>
            </Link>
          ) : null}

          {prehled.pocetFaktur > 0 ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', borderTop: '2px solid var(--line-2)', paddingTop: '8px' }}>
              <strong>Celkem</strong>
              <strong style={cisla}>{castka(prehled.celkemHaleru)}</strong>
            </div>
          ) : null}
        </section>

        {prehled.jineMeny.length > 0 ? (
          <section style={{ ...karta, display: 'grid', gap: '10px' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>Jiné měny — nesčítají se s korunami</h2>
            {prehled.jineMeny.map((m) => (
              <div key={m.mena} style={{ display: 'grid', gap: '4px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <strong style={{ fontSize: '14px' }}>{m.mena} · {faktur(m.pocet)}</strong>
                  <strong style={cisla}>{castka(m.castkaHaleru, m.mena)}</strong>
                </div>
                {m.radky.map((r) => (
                  <div key={r.nazev} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px' }}>
                    <span>{r.nazev} <span style={tlumene}>({faktur(r.pocet)})</span></span>
                    <span style={cisla}>{castka(r.castkaHaleru, m.mena)}</span>
                  </div>
                ))}
              </div>
            ))}
          </section>
        ) : null}

        {prehled.upominky.length > 0 ? (
          <section style={{ ...karta, display: 'grid', gap: '6px' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>Upomínky — do součtu se nepočítají</h2>
            {prehled.upominky.map((u) => (
              <div key={u.mena} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13.5px' }}>
                <span>{faktur(u.pocet)} ({u.mena})</span>
                <span style={cisla}>{castka(u.castkaHaleru, u.mena)}</span>
              </div>
            ))}
          </section>
        ) : null}

        {nazevRozbalene ? (
          <section style={{ ...karta, display: 'grid', gap: '10px' }} id="faktury">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', alignItems: 'baseline' }}>
              <h2 style={{ margin: 0, fontSize: '15px' }}>Faktury: {nazevRozbalene}</h2>
              <Link href={adresa(obdobi.klic)} style={{ fontSize: '13px' }}>Zavřít</Link>
            </div>
            {rozpadDotaz.error ? (
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>Faktury se nepodařilo načíst.</p>
            ) : rozpad.length === 0 ? (
              <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Žádné faktury.</p>
            ) : (
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: '8px' }}>
                {rozpad.map((f) => {
                  const navrh = f.kategorie_navrh ? podleId.get(f.kategorie_navrh) : undefined
                  const vychozi = f.kategorie ?? (navrh?.aktivni ? navrh.id : '')
                  return (
                    <li key={f.faktura} style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--line)', paddingBottom: '8px' }}>
                      <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                        <strong style={{ fontSize: '14px' }}>{f.dodavatel || 'Bez názvu dodavatele'}</strong>
                        <div style={tlumene}>
                          {f.dodavatel_ico ? `IČO ${f.dodavatel_ico}` : 'bez IČO'}
                          {f.cislo_faktury ? ` · č. ${f.cislo_faktury}` : ''}
                          {` · DUZP ${formatDatum(f.duzp)}`}
                          {!f.kategorie && navrh ? ` · návrh: ${navrh.nazev}` : ''}
                        </div>
                      </div>
                      <span style={{ ...cisla, width: '130px', flex: 'none' }}>{castka(f.castka_haleru, f.mena)}</span>
                      {smiZaradit ? (
                        <form action={nastavitKategoriiFaktury} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <input type="hidden" name="faktura" value={f.faktura} />
                          <input type="hidden" name="obdobi" value={obdobi.klic} />
                          <input type="hidden" name="rozbalena" value={rozbalena ?? ''} />
                          <label>
                            <span style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Kategorie faktury</span>
                            <select name="kategorie" defaultValue={vychozi} style={{ ...pole, maxWidth: '260px' }}>
                              <option value="">{NEZARAZENO}</option>
                              {/* I vypnutá kategorie, kterou faktura drží — jinak by „Uložit" bez změny výběru kategorii zrušil. */}
                              {volbyKategorie(kategorie, f.kategorie).map((s) => (
                                <optgroup key={s.skupina} label={s.skupina}>
                                  {s.volby.map((k) => (
                                    <option key={k.id} value={k.id}>{k.nazev}</option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                          </label>
                          <button type="submit" className="ft-tl ft-tl-male">{!f.kategorie && navrh?.aktivni ? 'Potvrdit' : 'Uložit'}</button>
                        </form>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            )}
            {rozpad.length >= LIMIT_ROZPADU ? (
              <p style={{ margin: 0, ...tlumene }}>Zobrazeno prvních {LIMIT_ROZPADU} faktur — zužte období.</p>
            ) : null}
          </section>
        ) : null}
      </div>
    </>
  )
}
