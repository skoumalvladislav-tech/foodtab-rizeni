import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { jeRozsahFirmy } from '../../jen-pro-firmu'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { fakturyFirmy, pristupKFakturam } from '@/lib/faktury-pristup'
import { naFaktury, odkazNaPrilohu, SLOUPCE_FAKTURY, type RadekFaktury } from '@/lib/faktury-sloupce'
import { barvaDodavatele, inicialyDodavatele } from '@/lib/faktury-color'
import { formatCastku, formatDatum } from '@/lib/faktury-format'
import { doFrontyKeSchvaleni, FILTR_KE_SCHVALENI_V_DUPLICITACH, type Faktura } from '@/lib/faktury-types'
import { NAZEV_PRAVA_SCHVALOVAT, PROC_NESMI_SCHVALIT, smiSchvalitVice } from '@/lib/schvalovani'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../../nadpis'
import { odmitnoutAZapamatovat, odmitnoutFakturu, oznacitJakoUpominku, potvrditFakturu } from '../akce'

export const dynamic = 'force-dynamic'

/**
 * Faktury — fronta ke schválení.
 *
 * Přeneseno z faktury-app (src/app/schvaleni/page.tsx +
 * ApprovalActions.tsx). Bez `confirm()` v prohlížeči a bez toastu
 * s počtem přeřazených/vyřazených — Foodtab tenhle vzor nemá, počet
 * se místo toho ukáže jako obyčejná zpráva po přesměrování
 * (`?prerazeno=`).
 *
 * Od kroku 7 (Finance Fáze 0) fronta podle jedné definice
 * (`doFrontyKeSchvaleni`, lib/faktury-types.ts): bez archivu a bez
 * (možných) duplicit — ty čekají v Možných duplicitách; „Není duplicita"
 * je do fronty vrátí. „Není faktura – odmítnout a zapamatovat" odmítne jen
 * vybraný dokument, ostatní dokumenty dodavatele nechá.
 */

const karta = {
  background: 'var(--card)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-lg)',
  padding: '16px',
} as const

async function nactiCekajici(tenantId: string): Promise<{ cekajici: Faktura[]; vDuplicitach: number }> {
  const pristupFaktury = await pristupKFakturam(tenantId)
  if (pristupFaktury.stav !== 'ok') return { cekajici: [], vDuplicitach: 0 }
  const velikostStranky = 1000
  const vse: Faktura[] = []
  let od = 0
  for (;;) {
    const { data, error } = await doFrontyKeSchvaleni(fakturyFirmy(pristupFaktury, SLOUPCE_FAKTURY))
      .order('prijato_kdy', { ascending: false }).order('id', { ascending: true })
      .range(od, od + velikostStranky - 1)
    if (error) { console.error(error); break }
    if (!data || data.length === 0) break
    vse.push(...naFaktury(data as unknown as RadekFaktury[]))
    if (data.length < velikostStranky) break
    od += velikostStranky
  }
  const { count } = await fakturyFirmy(pristupFaktury, 'id', { count: 'exact', head: true })
    .eq('archivovano', false).or(FILTR_KE_SCHVALENI_V_DUPLICITACH)
  return { cekajici: vse, vDuplicitach: count ?? 0 }
}

export default async function FakturySchvaleni({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ prerazeno?: string; chyba?: string; zalozeno?: string }>
}) {
  const { rozsah } = await params
  // Faktury pobočku nemají (oddělená databáze): na pobočce stránka nic
  // nenačte. Brána ve faktury/layout.tsx ji nezastaví — Next stránku
  // vykreslí souběžně a její data by poslal do prohlížeče (kontrola 14. 10.).
  if (!jeRozsahFirmy(rozsah)) return null
  const sp = await searchParams

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>

  const pristup = await zkusPristup(tenantId, 'faktury.manage', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Schvalovat smí ten, kdo má právo „Zadávat, schvalovat a mazat faktury“.</Sdeleni>
  }

  const { cekajici, vDuplicitach } = await nactiCekajici(tenantId)
  // Krok 4: „Je to faktura" = schválení. Zamčené tam, kde by ho databáze
  // (schvalit_fakturu) odmítla — faktura nemá pobočku, nepřečtená částka
  // (0) jde jen schvalovateli bez limitu.
  const pristupFaktury = await pristupKFakturam(tenantId)
  const smi = pristupFaktury.stav === 'ok'
    ? await smiSchvalitVice(pristupFaktury.supabase, tenantId, cekajici.map((f) => ({
      castkaHaleru: f.castka_haleru || null, mena: f.currency ?? '', pobockaId: null,
    })))
    : cekajici.map(() => false)

  return (
    <>
      <Nadpis
        oci="Faktury"
        popis="Nové dokumenty, u kterých si AI není jistá, že jde skutečně o fakturu, a ruční zadání, která ještě nikdo neschválil. Dokud je neschválíte, nepočítají se do žádných součtů ani přehledů."
      >
        Fronta ke schválení
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', maxWidth: '720px', display: 'grid', gap: '12px' }}>
        {sp.chyba ? <p role="alert" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>{sp.chyba}</p> : null}

        {sp.zalozeno === 'ke-schvaleni' ? (
          <p role="status" style={{ margin: 0, fontSize: '13px', color: 'var(--mosaz)' }}>
            Faktura je uložená a čeká tady na schválení — na její částku nemáte právo „{NAZEV_PRAVA_SCHVALOVAT}“
            (nebo je nad váš limit). Schválí ji majitel nebo ten, komu právo přidělil.
          </p>
        ) : null}

        {sp.prerazeno ? (
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--mosaz)' }}>
            Zároveň přeřazeno jako upomínka {sp.prerazeno} dalších dokumentů od stejného dodavatele.
          </p>
        ) : null}

        {vDuplicitach > 0 ? (
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
            {vDuplicitach === 1 ? '1 další dokument je označený' : `Další dokumenty (${vDuplicitach}) jsou označené`} jako (možná) duplicita — rozhoduje se o nich v Možných duplicitách, po „Není duplicita“ se vrátí sem.{' '}
            <Link href={`/${rozsah}/finance/faktury/duplicity`}>Možné duplicity →</Link>
          </p>
        ) : null}

        {cekajici.length === 0 ? (
          <div style={karta}>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Žádné dokumenty nečekají na schválení.</p>
          </div>
        ) : (
          cekajici.map((f, i) => (
            <div key={f.id} style={{ ...karta, display: 'grid', gap: '10px' }}>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
                <span style={{ width: '32px', height: '32px', borderRadius: 'var(--radius-full)', background: barvaDodavatele(f.supplier), color: '#fff', fontSize: '12px', display: 'grid', placeItems: 'center', flex: 'none' }}>
                  {inicialyDodavatele(f.supplier)}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ fontSize: '14.5px' }}>{f.supplier || 'Neznámý dodavatel'}</strong>
                  <br />
                  <small style={{ color: 'var(--muted)' }}>
                    {f.invoice_number || 'bez čísla'} · přijato {formatDatum(f.received_at)}
                    {f.email_subject ? ` · ${f.email_subject}` : ''}
                  </small>
                </div>
                <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: '15px' }}>{formatCastku(f.amount, f.currency)}</span>
              </div>

              {f.review_note ? (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--mosaz)' }}>
                  <strong>Proč se AI zeptala:</strong> {f.review_note}
                </p>
              ) : null}

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', fontSize: '13px' }}>
                {odkazNaPrilohu(f) ? <a href={odkazNaPrilohu(f) ?? undefined} target="_blank" rel="noreferrer">Otevřít PDF →</a> : null}
                {f.onedrive_url ? <a href={f.onedrive_url} target="_blank" rel="noreferrer">OneDrive</a> : null}
                {!odkazNaPrilohu(f) && !f.onedrive_url ? <span style={{ color: 'var(--faint)' }}>Bez přiloženého souboru</span> : null}
              </div>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', borderTop: '1px solid var(--line)', paddingTop: '10px' }}>
                <form action={potvrditFakturu}>
                  <input type="hidden" name="rozsah" value={rozsah} />
                  <input type="hidden" name="id" value={f.id} />
                  <button
                    type="submit"
                    className="ft-tl ft-tl-hlavni ft-tl-male"
                    disabled={!smi[i]}
                    aria-describedby={smi[i] ? undefined : `proc-${f.id}`}
                  >
                    ✓ Je to faktura — schválit
                  </button>
                </form>
                <form action={odmitnoutFakturu}>
                  <input type="hidden" name="rozsah" value={rozsah} />
                  <input type="hidden" name="id" value={f.id} />
                  <button type="submit" className="ft-tl ft-tl-male">✕ Není to faktura</button>
                </form>
              </div>
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', fontSize: '12.5px' }}>
                <form action={odmitnoutAZapamatovat}>
                  <input type="hidden" name="rozsah" value={rozsah} />
                  <input type="hidden" name="id" value={f.id} />
                  <input type="hidden" name="druh" value="not_invoice" />
                  <button type="submit" style={{ background: 'none', border: 0, padding: 0, color: 'var(--muted)', textDecoration: 'underline', cursor: 'pointer' }}>
                    Není faktura – odmítnout a zapamatovat
                  </button>
                </form>
                <form action={odmitnoutAZapamatovat}>
                  <input type="hidden" name="rozsah" value={rozsah} />
                  <input type="hidden" name="id" value={f.id} />
                  <input type="hidden" name="druh" value="not_supplier" />
                  <button type="submit" style={{ background: 'none', border: 0, padding: 0, color: 'var(--muted)', textDecoration: 'underline', cursor: 'pointer' }}>
                    Dodavatel neplatný – odmítnout a zapamatovat
                  </button>
                </form>
                <form action={oznacitJakoUpominku}>
                  <input type="hidden" name="rozsah" value={rozsah} />
                  <input type="hidden" name="id" value={f.id} />
                  <button type="submit" style={{ background: 'none', border: 0, padding: 0, color: 'var(--muted)', textDecoration: 'underline', cursor: 'pointer' }}>
                    Je to upomínka, zapamatovat a uložit
                  </button>
                </form>
              </div>
              {smi[i] ? null : (
                <small id={`proc-${f.id}`} style={{ color: 'var(--mosaz)', fontSize: '12px' }}>{PROC_NESMI_SCHVALIT}</small>
              )}
              <small style={{ color: 'var(--faint)', fontSize: '11px' }}>
                „Odmítnout a zapamatovat“ odmítne jen tenhle dokument (zůstane v archivu) a AI se
                z něj příště poučí; ostatní faktury od stejného dodavatele zůstávají, jak jsou.
              </small>
            </div>
          ))
        )}
      </div>
    </>
  )
}
