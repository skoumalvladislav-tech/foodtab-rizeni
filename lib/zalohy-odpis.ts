/**
 * Záloha se odepisuje z odpracovaných dnů (13. 12. 2026).
 *
 * Zadání Šéfíka: „potřebuji u zadávání záloh aby se záloha odepisovala
 * z odpracovaných dnů - nastav to dle zkušeností z podobných aplikací“.
 *
 * Čísla dává databáze (migrace 20261211100000_zaloha_odpis.sql):
 *   * `zaloha_k_vyplaceni` — pro formulář výplaty: odpracované dny
 *     a výdělek měsíce, ke kterému záloha patří, zálohy za něj a převod
 *     z dřívějška,
 *   * `prevody_zaloh` — převod po lidech pro Výdělky a osobní kartu.
 * Tady se jen skládají do „zbývá“ — žádné násobení sazbou, žádný řetěz
 * přes měsíce (ten je jen v app.prevod_zaloh).
 *
 * ROZHODNOUT: (otázka 324) Zvolené je to, co dělají podobné aplikace
 * a mzdové programy, v opatrné podobě:
 *   1. Před vyplacením je vidět, kolik zbývá z odpracovaných dnů
 *      (vyděláno − zálohy měsíce − převod). Kdo chce víc, dostane
 *      varování a tlačítko „Vyplatit i tak“ — aplikace zálohu NEODMÍTNE
 *      (rozhodnutí 1. 9.: o penězích rozhoduje majitel). Jinak: tvrdá
 *      mez (zakázat zálohu nad „zbývá“), nebo mez v procentech výdělku
 *      (aplikace výplaty na počkání mívají 50–70 %).
 *   2. Co výdělek uzavřeného měsíce nepokryje, převede se a odečte
 *      v dalším („z dřívějška“) — ve Výdělcích ve „Zbývá“ a na osobní
 *      kartě v „Na výplatu po zálohách“. Jinak: nepřevádět a nechat jen
 *      „přeplaceno“ u měsíce, jako do 13. 12.
 *   3. Měsíc bez docházky se nepřevádí, převod z měsíce bez sazby se
 *      neodečte („nejde spočítat“) — aplikace nevymýšlí dluh, který
 *      nejde doložit.
 *   4. Vydávající (advances.manage) ve formuláři vidí výdělek měsíce,
 *      dřív ho viděl jen ve varování po vyplacení. Jinak: ukazovat mu
 *      jen „zbývá“, nebo nic.
 *
 * Mzdy a zálohy nikdy do jazykového modelu (pravidlo 8).
 */

/** Řádek z `public.zaloha_k_vyplaceni` — kontrakt DB → aplikace. */
export type OdpisZalohy = {
  /** Provozní dny s uzavřenou docházkou v měsíci zálohy. */
  dnu: number
  odpracovano_minut: number
  /** Výdělek z uzavřené docházky (jednotky sazeb firmy: čistá, nebo hrubá). */
  vydelano_haleru: number
  /** Některý odpracovaný den je bez sazby — výdělek je ve skutečnosti vyšší. */
  sazba_chybi: boolean
  /** Nestornované zálohy, které k měsíci PATŘÍ (ne podle dne výplaty). */
  zalohy_haleru: number
  /** Dluh z dřívějších měsíců. NULL = nejde spočítat (chybí sazba). */
  prevod_haleru: number | null
  /** Ve kterém měsíci chybí sazba, když převod spočítat nejde (RRRR-MM-DD). */
  prevod_nejde_od: string | null
}

const cislo = (x: unknown): number => {
  const n = Number(x ?? 0)
  return Number.isFinite(n) ? n : 0
}
const datum = (x: unknown): string | null => (typeof x === 'string' && x !== '' ? x.slice(0, 10) : null)

/** Řádek z databáze. Neznámý převod zůstane NULL — nula by tvrdila „žádný dluh“. */
export function naOdpis(r: Record<string, unknown>): OdpisZalohy {
  return {
    dnu: cislo(r.dnu),
    odpracovano_minut: cislo(r.odpracovano_minut),
    vydelano_haleru: cislo(r.vydelano_haleru),
    sazba_chybi: r.sazba_chybi === true,
    zalohy_haleru: cislo(r.zalohy_haleru),
    prevod_haleru: r.prevod_haleru === null || r.prevod_haleru === undefined ? null : cislo(r.prevod_haleru),
    prevod_nejde_od: datum(r.prevod_nejde_od),
  }
}

/**
 * Kolik zbývá: vyděláno minus zálohy minus převod, nikdy pod nulu.
 * Neznámý převod (NULL) se neodečítá — o tom, že chybí, se píše zvlášť.
 * Stejné pravidlo pro formulář, Výdělky i kartu, ať se nerozejdou.
 */
export function zbyvaPoZalohach(vydelanoHaleru: number, zalohyHaleru: number, prevodHaleru: number | null): number {
  return Math.max(0, vydelanoHaleru - zalohyHaleru - (prevodHaleru ?? 0))
}

/** Formulář: kolik z odpracovaných dnů zbývá na další zálohu. */
export function zbyvaZOdpracovanych(o: OdpisZalohy): number {
  return zbyvaPoZalohach(o.vydelano_haleru, o.zalohy_haleru, o.prevod_haleru)
}

/**
 * O kolik nová záloha přesáhne, co zbývá z odpracovaných dnů. 0 = vejde
 * se. Neplatná částka (NULL) se nehodnotí — o té rozhodne odeslání.
 * Nula a záporná částka nepřesáhnou nic samy: „zbývá“ je vždy ≥ 0
 * (podmínka navíc by nešla schválným rozbitím shodit).
 */
export function presahZalohy(o: OdpisZalohy, castkaHaleru: number | null): number {
  if (castkaHaleru === null) return 0
  return Math.max(0, castkaHaleru - zbyvaZOdpracovanych(o))
}

/**
 * Přeplatek: zálohy a převod nad výdělek, jinak 0. Rozhoduje
 * zaokrouhlená částka (jako `koruny()`), ať se neukáže „přeplaceno 0 Kč“.
 */
export function preplatekPoZalohach(vydelanoHaleru: number, zalohyHaleru: number, prevodHaleru: number | null): number {
  const haleru = zalohyHaleru + (prevodHaleru ?? 0) - vydelanoHaleru
  return Math.round(haleru / 100) > 0 ? haleru : 0
}

/** Převod jednoho člověka z `public.prevody_zaloh`. */
export type PrevodZaloh = {
  /** NULL = nejde spočítat. */
  prevod_haleru: number | null
  nejde_od: string | null
}

/**
 * Řádky `prevody_zaloh` po lidech. Kdo v nich není, převod nemá (0) —
 * funkce vrací jen lidi, u kterých něco je.
 */
export function naPrevody(radky: unknown): Map<string, PrevodZaloh> {
  const mapa = new Map<string, PrevodZaloh>()
  if (!Array.isArray(radky)) return mapa
  for (const r of radky as Record<string, unknown>[]) {
    if (typeof r?.employee_id !== 'string') continue
    mapa.set(r.employee_id, {
      prevod_haleru: r.prevod_haleru === null || r.prevod_haleru === undefined ? null : cislo(r.prevod_haleru),
      nejde_od: datum(r.nejde_od),
    })
  }
  return mapa
}
