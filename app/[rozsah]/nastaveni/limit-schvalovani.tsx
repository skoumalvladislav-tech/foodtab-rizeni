import { limitDoPole, NAZEV_PRAVA_SCHVALOVAT } from '@/lib/schvalovani'
import { ulozitLimitSchvalovani, zrusitLimitSchvalovani } from './schvalovani-akce'

/**
 * Limit a pobočky práva „Schvalovat nákupy a platby" (Finance Fáze 0,
 * krok 4) — u člověka v Lidech i u zařazení v Zařazeních.
 *
 * Kreslí se JEN tomu, kdo smí schvalování udělovat
 * (`smi_udelit_schvalovani`: majitel, nebo kdo sám schvaluje bez limitu
 * a za celou firmu). Zápis jde jen funkcí v databázi — ta to ověří znovu,
 * včetně toho, že si vlastní limit nikdo nemění.
 *
 * Bez řádku = bez limitu. U člověka řádek přebíjí zařazení (i když je
 * volnější). Limit platí jen pro částky v Kč — jinou měnu a nepřečtenou
 * částku schválí jen ten, kdo limit nemá.
 *
 * Formulář se předvyplní tím, co PLATÍ (u člověka bez vlastního řádku
 * limitem a pobočkami jeho zařazení) — uložení jen kvůli pobočce tak
 * limit ze zařazení neztratí. Prázdné pole „bez limitu“ projde jen se
 * zaškrtnutým „Bez limitu“ (akce ulozitLimitSchvalovani).
 */

export type LimitRadek = { limit_haleru: number | null; jen_pobocky: boolean; pobocky: string[] }

export default function LimitSchvalovani({
  rozsah,
  kam,
  id,
  nazev,
  radek,
  zeZarazeni,
  pobocky,
  zprava,
}: {
  rozsah: string
  kam: 'zamestnanec' | 'zarazeni'
  id: string
  nazev: string
  /** Vlastní řádek (u člověka výjimka, u zařazení jeho limit); null = žádný. */
  radek: LimitRadek | null
  /** Jen u člověka: limit z jeho zařazení, platí, když vlastní řádek nemá. */
  zeZarazeni?: LimitRadek | null
  pobocky: { id: string; nazev: string }[]
  /** Hláška po uložení: 'ulozen' | 'zrusen' | text chyby. */
  zprava?: { ok?: 'ulozen' | 'zrusen'; chyba?: string }
}) {
  const nazevPobocky = (b: string) => pobocky.find((p) => p.id === b)?.nazev ?? 'pobočka mimo váš dosah'
  const popsat = (r: LimitRadek | null | undefined): string => {
    if (!r) return 'bez limitu, všechny pobočky'
    const castka = r.limit_haleru === null ? 'bez limitu' : `do ${limitDoPole(r.limit_haleru)} Kč`
    const kde = r.jen_pobocky ? `jen ${r.pobocky.map(nazevPobocky).join(', ') || '(žádná pobočka)'}` : 'všechny pobočky'
    return `${castka}, ${kde}`
  }
  const platne = radek ?? (kam === 'zamestnanec' ? zeZarazeni ?? null : null)
  // Bez žádného řádku = bez limitu, všechny pobočky.
  const bezLimitu = (platne?.limit_haleru ?? null) === null

  return (
    <section id={`limit-${id}`} style={karta} aria-labelledby={`limit-nadpis-${id}`}>
      <h3 id={`limit-nadpis-${id}`} style={{ margin: '0 0 6px', fontSize: '15px', color: 'var(--ink)' }}>
        Limit schvalování — {nazev}
      </h3>
      <p style={popis}>
        Právo „{NAZEV_PRAVA_SCHVALOVAT}“ platí {kam === 'zamestnanec' ? 'u tohoto člověka' : 'u tohoto zařazení'}:{' '}
        <strong>{popsat(platne)}</strong>
        {kam === 'zamestnanec' && !radek ? ' (podle zařazení)' : ''}
        {kam === 'zamestnanec' && radek ? ' (vlastní nastavení, přebíjí zařazení)' : ''}.
        Limit platí jen pro částky v Kč — fakturu v cizí měně nebo s nepřečtenou částkou schválí jen ten, kdo limit nemá.
        Faktury pobočku nemají: s omezením na pobočky jde schvalovat jen párování plateb z účtů těch poboček.
      </p>

      {zprava?.ok ? (
        <p role="status" style={{ ...popis, color: 'var(--dobre)' }}>
          {zprava.ok === 'ulozen' ? 'Limit uložen — platí hned.' : 'Vlastní limit zrušen.'}
        </p>
      ) : null}
      {zprava?.chyba ? <p role="alert" style={{ ...popis, color: 'var(--bad)' }}>{zprava.chyba}</p> : null}

      <form action={ulozitLimitSchvalovani} style={{ display: 'grid', gap: '10px' }}>
        <input type="hidden" name="rozsah" value={rozsah} />
        <input type="hidden" name="kam" value={kam} />
        <input type="hidden" name="id" value={id} />
        <label style={{ display: 'grid', gap: '4px', fontSize: '13px', color: 'var(--muted)' }}>
          <span>Limit na jednu platbu (celou, ne její část) nebo fakturu (Kč)</span>
          <input
            type="text"
            name="limit"
            inputMode="decimal"
            defaultValue={limitDoPole(platne?.limit_haleru ?? null)}
            placeholder="bez limitu"
            style={pole}
          />
        </label>
        <label style={volba}>
          <input type="checkbox" name="bez_limitu" value="ano" defaultChecked={bezLimitu} />
          <span>Bez limitu (pole částky nechte prázdné)</span>
        </label>
        <label style={volba}>
          <input type="checkbox" name="jen_pobocky" value="ano" defaultChecked={platne?.jen_pobocky ?? false} />
          <span>Jen platby z účtů vybraných poboček</span>
        </label>
        <div style={{ display: 'grid', gap: '4px', paddingLeft: '26px' }}>
          {pobocky.map((b) => (
            <label key={b.id} style={volba}>
              <input type="checkbox" name="pobocka" value={b.id} defaultChecked={platne?.pobocky.includes(b.id) ?? false} />
              <span>{b.nazev}</span>
            </label>
          ))}
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button type="submit" className="ft-tl ft-tl-hlavni ft-tl-male">Uložit limit</button>
        </div>
      </form>
      {radek ? (
        <form action={zrusitLimitSchvalovani} style={{ marginTop: '8px' }}>
          <input type="hidden" name="rozsah" value={rozsah} />
          <input type="hidden" name="kam" value={kam} />
          <input type="hidden" name="id" value={id} />
          <button type="submit" className="ft-tl ft-tl-vedlejsi ft-tl-male">
            {kam === 'zamestnanec' ? 'Zrušit vlastní limit (platí zařazení)' : 'Zrušit limit (bez limitu)'}
          </button>
        </form>
      ) : null}
    </section>
  )
}

const karta = {
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-sm)',
  padding: '12px 14px',
  marginTop: '14px',
  maxWidth: '640px',
  scrollMarginTop: '80px',
} as const

const popis = { margin: '0 0 10px', fontSize: '13px', color: 'var(--muted)', lineHeight: 1.5 } as const

const pole = {
  width: '100%',
  maxWidth: '220px',
  padding: '8px 10px',
  fontSize: '15px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--line-2)',
  background: 'var(--paper)',
  color: 'var(--ink)',
  minHeight: '44px',
} as const

const volba = { display: 'flex', gap: '10px', alignItems: 'center', fontSize: '14px', color: 'var(--ink)', minHeight: '32px' } as const
