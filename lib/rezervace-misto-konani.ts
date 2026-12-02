/**
 * Místo konání akce — na pobočce, catering, stánek, nebo jinde (vlastní
 * text). Šéfík 2. 12. 2026: „přidej možnost do rezervací při přidání akce
 * pobočku catering, stánek nebo napsat možnost“.
 *
 * Akce dál PATŘÍ POBOČCE (`branch_id`): ta určuje, kdo ji vidí a mění, komu
 * jde upozornění a do kterého kalendáře, Rozpisu a souhrnu patří. Místo
 * konání je údaj navíc — u cateringu pobočka znamená, kdo ho zajišťuje.
 * Hodnoty drží databáze (CHECK v 20261206100000_rezervace_misto_konani.sql),
 * tady jsou slova a jeden popis pro všechna místa, kde se akce ukazuje
 * (kalendář, detail, tisk, ranní souhrn, upozornění).
 *
 * Čistý modul (žádné IO, importy s příponou `.ts`), ať ho jde pustit Nodem
 * a použít v serverové i klientské komponentě. Test:
 * scripts/rezervace-misto-konani.test.mjs.
 */

export type MistoKonani = 'pobocka' | 'catering' | 'stanek' | 'jine'

export const MISTA_KONANI: readonly MistoKonani[] = ['pobocka', 'catering', 'stanek', 'jine']

/** Volby ve formuláři akce. */
export const NAZVY_MIST_KONANI: Record<MistoKonani, string> = {
  pobocka: 'Na pobočce',
  catering: 'Catering',
  stanek: 'Stánek',
  jine: 'Jiné…',
}

/** Délka upřesnění — stejná jako CHECK `rezervace_misto_konani_text_delka`. */
export const MAX_MISTO_KONANI_TEXT = 120

/** Co z řádku rezervace potřebuje popis místa konání. Chybějící sloupec (databáze před db push) = na pobočce. */
export type MistoKonaniRadku = {
  druh?: string
  misto_konani?: string | null
  misto_konani_text?: string | null
}

/** Hodnota ze sloupce nebo z těla upozornění; cokoli neznámého je pobočka (jako před db push). */
export function mistoKonaniZ(hodnota: unknown): MistoKonani {
  return typeof hodnota === 'string' && (MISTA_KONANI as readonly string[]).includes(hodnota) ? (hodnota as MistoKonani) : 'pobocka'
}

/**
 * Krátký popis místa konání akce mimo pobočku — `''` u akce na pobočce
 * a u každé rezervace (ta je vždycky na pobočce, i kdyby jí v datech něco
 * zůstalo):
 *
 *   catering         „Catering“ / „Catering: Firma ABC“
 *   stanek           „Stánek“ / „Stánek: Farmářský trh“
 *   jine             „Jinde: Zámecký sál“
 *
 * „Jinde:“ u vlastního textu, ať se v řádku „30 os. · Salonek · …“ nesplete
 * s prostorem na pobočce. Jiné bez textu (databáze ho nedovolí) = „Jinde“.
 */
export function popisMistaKonani(r: MistoKonaniRadku): string {
  if (r.druh !== undefined && r.druh !== 'akce') return ''
  const misto = mistoKonaniZ(r.misto_konani)
  const text = typeof r.misto_konani_text === 'string' ? r.misto_konani_text.trim() : ''
  if (misto === 'pobocka') return ''
  const nazev = misto === 'jine' ? 'Jinde' : NAZVY_MIST_KONANI[misto]
  return text ? `${nazev}: ${text}` : nazev
}

/**
 * Jen druh místa bez upřesnění („Catering“, „Stánek“, „Jinde“) — do míst,
 * kam se celý popis nevejde (buňka měsíce, štítek v seznamu dne). `''`
 * na pobočce a u rezervace.
 */
export function druhMistaKratce(r: MistoKonaniRadku): string {
  if (!jeMimoPobocku(r)) return ''
  const misto = mistoKonaniZ(r.misto_konani)
  return misto === 'jine' ? 'Jinde' : NAZVY_MIST_KONANI[misto]
}

/** Koná se akce mimo pobočku? */
export function jeMimoPobocku(r: MistoKonaniRadku): boolean {
  return popisMistaKonani(r) !== ''
}

/**
 * Řádek „Místo konání“ v detailu akce: mimo pobočku popis, na pobočce
 * „Na pobočce (Centrum)“. U rezervace `null` (řádek se
 * neukazuje).
 */
export function mistoKonaniVDetailu(r: MistoKonaniRadku, nazevPobocky: string): string | null {
  if (r.druh !== 'akce') return null
  const mimo = popisMistaKonani(r)
  if (mimo) return mimo
  return nazevPobocky.trim() ? `Na pobočce (${nazevPobocky.trim()})` : 'Na pobočce'
}

/**
 * Formulář akce: přečte místo konání a zkontroluje ho stejně jako databáze
 * (`rezervace_ulozit`), ať se chyba řekne česky dřív, než tam dojde.
 * U rezervace vždycky pobočka bez textu — pole se jí nenabízí.
 */
export function precistMistoKonani(
  druh: string,
  misto: string,
  text: string,
): { misto_konani: MistoKonani; misto_konani_text: string; chyby: string[] } {
  if (druh !== 'akce') return { misto_konani: 'pobocka', misto_konani_text: '', chyby: [] }
  const m = misto.trim() || 'pobocka'
  const chyby: string[] = []
  if (!(MISTA_KONANI as readonly string[]).includes(m)) {
    return { misto_konani: 'pobocka', misto_konani_text: '', chyby: ['Neznámé místo konání akce.'] }
  }
  const t = m === 'pobocka' ? '' : text.trim()
  if (m === 'jine' && t === '') chyby.push('Napište, kde se akce koná.')
  if (t.length > MAX_MISTO_KONANI_TEXT) chyby.push(`Místo konání je delší než ${MAX_MISTO_KONANI_TEXT} znaků.`)
  return { misto_konani: m as MistoKonani, misto_konani_text: t, chyby }
}
