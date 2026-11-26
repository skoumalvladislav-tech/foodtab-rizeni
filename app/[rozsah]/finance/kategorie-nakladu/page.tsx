import Link from 'next/link'
import { redirect } from 'next/navigation'

import { canSee } from '@/lib/authz'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { getServerSupabase } from '@/lib/supabase/server'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../nadpis'
import Navigace from '../navigace'
import { jeRozsahFirmy } from '../jen-pro-firmu'
import { nastavitAktivniKategorii, smazatKategorii, upravitKategorii, zalozitKategorii } from './akce'

export const dynamic = 'force-dynamic'

/**
 * Finance — Kategorie nákladů (číselník, Finance Fáze 0, krok 5).
 *
 * Výchozí sadu (22 kategorií v 7 skupinách) dostane každá firma při
 * založení (spoušť na tenants) a existující firmy z migrace. Kdo má
 * „Zadávat faktury a náklady" (finance.manage), kategorie přidá, přejmenuje, přesune do jiné
 * skupiny, nastaví druh (jídlo / nápoj / ostatní), účet pro účetní
 * a pořadí, nebo vypne. Použitou kategorii smazat nejde — jen vypnout
 * (rozhodne cizí klíč v databázi).
 */

type Kategorie = {
  id: string
  skupina: string
  nazev: string
  cogs: string
  ucet: string | null
  poradi: number
  aktivni: boolean
}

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

const popisek = { display: 'block', fontSize: '12.5px', color: 'var(--muted)', marginBottom: '4px' } as const

const DRUHY = [
  { hodnota: 'jidlo', nazev: 'Jídlo (foodcost)' },
  { hodnota: 'napoj', nazev: 'Nápoj (beverage cost)' },
  { hodnota: 'ne', nazev: 'Ostatní náklad' },
] as const

function PoleKategorie({ k, skupiny, idSeznamu }: { k?: Kategorie; skupiny: string[]; idSeznamu: string }) {
  return (
    <div style={{ display: 'grid', gap: '10px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))', flex: '1 1 520px' }}>
      <label>
        <span style={popisek}>Název</span>
        <input type="text" name="nazev" required maxLength={80} defaultValue={k?.nazev ?? ''} style={pole} />
      </label>
      <label>
        <span style={popisek}>Skupina</span>
        <input type="text" name="skupina" required maxLength={60} list={idSeznamu} defaultValue={k?.skupina ?? ''} style={pole} />
        <datalist id={idSeznamu}>
          {skupiny.map((s) => <option key={s} value={s} />)}
        </datalist>
      </label>
      <label>
        <span style={popisek}>Druh</span>
        <select name="cogs" defaultValue={k?.cogs ?? 'ne'} style={pole}>
          {DRUHY.map((d) => <option key={d.hodnota} value={d.hodnota}>{d.nazev}</option>)}
        </select>
      </label>
      <label>
        <span style={popisek}>Účet pro účetní (nepovinné)</span>
        <input type="text" name="ucet" maxLength={20} defaultValue={k?.ucet ?? ''} style={pole} />
      </label>
      <label>
        <span style={popisek}>Pořadí</span>
        <input type="number" name="poradi" min={0} max={100000} step={1} defaultValue={k ? String(k.poradi) : ''} placeholder="na konec" style={pole} />
      </label>
    </div>
  )
}

export default async function KategorieNakladu({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ chyba?: string }>
}) {
  const { rozsah } = await params
  // Na pobočce kreslí obrazovku layout (JenProFirmu) — stránka nic
  // nenačítá ani nevrací, ani když ji Next vyrenderuje souběžně s ním.
  if (!jeRozsahFirmy(rozsah)) return null

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>

  const pristup = await zkusPristup(tenantId, 'finance.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Kategorie nákladů vidí ten, kdo má právo „Vidět tržby, náklady a faktury“.</Sdeleni>
  }

  const { chyba } = await searchParams
  const smiPsat = canSee(pristup.ctx, 'finance.manage')

  const supabase = await getServerSupabase()
  const { data, error } = await supabase
    .from('nakladove_kategorie')
    .select('id, skupina, nazev, cogs, ucet, poradi, aktivni')
    .eq('tenant_id', tenantId)
    .order('poradi', { ascending: true })
    .order('nazev', { ascending: true })
  if (error) console.error(error)
  const kategorie = (data ?? []) as Kategorie[]

  const skupiny: string[] = []
  for (const k of kategorie) if (!skupiny.includes(k.skupina)) skupiny.push(k.skupina)
  const aktivnich = kategorie.filter((k) => k.aktivni).length

  return (
    <Navigace rozsah={rozsah}>
      <Nadpis
        oci="Finance"
        popis={`${aktivnich} zapnutých kategorií v ${skupiny.length} skupinách. Podle nich se třídí náklady z faktur.`}
      >
        Kategorie nákladů
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px', maxWidth: '1000px' }}>
        {chyba ? <p role="alert" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>{chyba}</p> : null}

        <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
          Použitou kategorii nejde smazat, jen vypnout — staré faktury ji drží, nové ji už nenabízejí.{' '}
          <Link href={`/${rozsah}/finance/faktury/prehledy/kategorie`}>Náklady podle kategorie →</Link>
        </p>

        {error ? (
          <p style={{ margin: 0, fontSize: '14px', color: 'var(--bad)' }}>Kategorie se nepodařilo načíst.</p>
        ) : kategorie.length === 0 ? (
          <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Zatím žádné kategorie.</p>
        ) : (
          skupiny.map((s) => (
            <section key={s} style={{ ...karta, display: 'grid', gap: '12px' }}>
              <h2 style={{ margin: 0, fontSize: '15px' }}>{s}</h2>
              {kategorie.filter((k) => k.skupina === s).map((k) => (
                <div key={k.id} style={{ display: 'grid', gap: '8px', borderTop: '1px solid var(--line)', paddingTop: '10px', opacity: k.aktivni ? 1 : 0.7 }}>
                  {smiPsat ? (
                    <>
                      <form action={upravitKategorii} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                        <input type="hidden" name="id" value={k.id} />
                        <PoleKategorie k={k} skupiny={skupiny} idSeznamu={`skupiny-${k.id}`} />
                        <button type="submit" className="ft-tl ft-tl-male">Uložit</button>
                      </form>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                        {!k.aktivni ? <span style={{ fontSize: '12.5px', color: 'var(--muted)' }}>Vypnutá</span> : null}
                        <form action={nastavitAktivniKategorii}>
                          <input type="hidden" name="id" value={k.id} />
                          <input type="hidden" name="aktivni" value={k.aktivni ? '0' : '1'} />
                          <button type="submit" className="ft-tl ft-tl-vedlejsi ft-tl-male">{k.aktivni ? 'Vypnout' : 'Zapnout'}</button>
                        </form>
                        <form action={smazatKategorii}>
                          <input type="hidden" name="id" value={k.id} />
                          <button type="submit" className="ft-tl ft-tl-male">Smazat</button>
                        </form>
                      </div>
                    </>
                  ) : (
                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'baseline', fontSize: '13.5px' }}>
                      <strong>{k.nazev}</strong>
                      <span style={{ color: 'var(--muted)' }}>{DRUHY.find((d) => d.hodnota === k.cogs)?.nazev ?? k.cogs}</span>
                      {k.ucet ? <span style={{ color: 'var(--muted)' }}>účet {k.ucet}</span> : null}
                      {!k.aktivni ? <span style={{ color: 'var(--muted)' }}>vypnutá</span> : null}
                    </div>
                  )}
                </div>
              ))}
            </section>
          ))
        )}

        {smiPsat ? (
          <form action={zalozitKategorii} style={{ ...karta, display: 'grid', gap: '12px' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>Nová kategorie</h2>
            <PoleKategorie skupiny={skupiny} idSeznamu="skupiny-nova" />
            <div>
              <button type="submit" className="ft-tl ft-tl-hlavni">Přidat kategorii</button>
            </div>
          </form>
        ) : null}
      </div>
    </Navigace>
  )
}
