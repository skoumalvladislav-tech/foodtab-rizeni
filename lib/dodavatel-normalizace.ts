/**
 * Kdo je „tentýž dodavatel" — normalizace IČO a názvu (Finance Fáze 0,
 * krok 5).
 *
 * Databáze má TUTÉŽ definici (app.dodavatel_normalizovat_ico,
 * app.dodavatel_normalizovat_nazev, app.dodavatel_klic v migraci
 * 20261123100000_nakladove_kategorie.sql). Rozhoduje databáze — tady je
 * kopie jen pro obrazovky (seskupení, nápověda u návrhu). Shodu hlídá
 * scripts/finance-kategorie.test.mjs nad společnými příklady ze scénáře
 * krok115 a nad textem migrace.
 *
 * Doklady BEZ IČO jsou běžné (paragony, drobné nákupy, zahraniční
 * dodavatelé). Chybějící IČO není chyba: dodavatel se pak pozná jen
 * podle názvu a s jiným názvem se nikdy automaticky nesloučí.
 */

import { platneIco } from './faktury-prijem-kontrola.ts'

/**
 * Právní formy, které se z konce názvu odříznou (po převodu na malá
 * písmena bez diakritiky a interpunkce). Stejný výčet jako regulární
 * výraz v app.dodavatel_normalizovat_nazev — pořadí i zápis, test
 * porovnává text.
 */
export const PRAVNI_FORMY = [
  'spol s r o', 'spolecnost s rucenim omezenym', 'akciova spolecnost', 's r o', 'sro', 'a s', 'as',
  'v o s', 'vos', 'k s', 's p', 'z s', 'o p s', 'ops', 'z u', 'gmbh', 'ag', 'ltd', 'inc', 'spol', 'se', 'kg', 'co',
] as const

/** Regulární výraz odříznutí právní formy — tentýž text jako v migraci. */
export const VZOR_PRAVNI_FORMY = `(( |^)(${PRAVNI_FORMY.join('|')}))+$`

const PRAVNI_FORMA_NA_KONCI = new RegExp(VZOR_PRAVNI_FORMY)

/**
 * Mezery, které se z IČO vyhodí — VÝSLOVNÝ výčet, tentýž text jako
 * v app.dodavatel_normalizovat_ico (test porovnává text). Ne `\s`
 * a v databázi ne `[[:space:]]`: ty se liší (pevná mezera U+00A0 z Wordu
 * nebo webu je v JS mezera, v databázi podle jejího nastavení ne)
 * a obrazovka by pak ukazovala jiné IČO, než jaké platí v databázi.
 */
export const BILE_ZNAKY = '[\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u180e\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+'

const BILE_ZNAKY_VSECHNY = new RegExp(BILE_ZNAKY, 'g')

/**
 * IČO na porovnání: bez mezer a předpony CZ, doplněné nulami na osm
 * číslic, s platnou kontrolní číslicí. Jinak `null` („IČO nemáme").
 */
export function normalizovatIcoDodavatele(ico: string | null | undefined): string | null {
  if (typeof ico !== 'string') return null
  let s = ico.replace(BILE_ZNAKY_VSECHNY, '')
  if (s.slice(0, 2).toUpperCase() === 'CZ') s = s.slice(2)
  if (!/^\d{1,8}$/.test(s)) return null
  const c = s.padStart(8, '0')
  return platneIco(c) ? c : null
}

/**
 * Název na porovnání: bez diakritiky, malými písmeny, jen část před
 * první čárkou, jen a–z a 0–9 oddělené mezerou, bez právní formy na
 * konci. Prázdný výsledek = `null`.
 */
export function normalizovatNazevDodavatele(nazev: string | null | undefined): string | null {
  if (typeof nazev !== 'string') return null
  let v = nazev.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  v = v.replace(/[A-Z]/g, (z) => z.toLowerCase())
  v = v.split(',')[0]
  v = v.replace(/[^a-z0-9]+/g, ' ').trim()
  v = v.replace(PRAVNI_FORMA_NA_KONCI, '').trim()
  return v === '' ? null : v
}

/** Platný klíč dodavatele (tvar, který přijme app.nastavit_kategorii_dodavatele). */
export function jePlatnyKlicDodavatele(klic: string | null | undefined): boolean {
  if (typeof klic !== 'string') return false
  if (klic.startsWith('ico:')) return normalizovatIcoDodavatele(klic.slice(4)) === klic.slice(4)
  if (klic.startsWith('nazev:')) return klic.length <= 300 && normalizovatNazevDodavatele(klic.slice(6)) === klic.slice(6)
  return false
}

/**
 * Tvar klíče podle CHECK tabulky dodavatel_kategorie — tentýž text jako
 * v migraci (CHECK i app.dodavatel_klic_chyba při zrušení; test porovnává
 * text).
 */
export const VZOR_KLICE_DODAVATELE = '^(ico:[0-9]{8}|nazev:[a-z0-9]+( [a-z0-9]+)*)$'

const TVAR_KLICE = new RegExp(VZOR_KLICE_DODAVATELE)

/**
 * Klíč, který jde ZRUŠIT: jen tvar, ne dnešní normalizace. Zrušit se musí
 * dát i potvrzení uložené podle dřívější normalizace názvu nebo pod IČO,
 * které se mezitím stalo sporným či vlastním. Potvrzení nového klíče
 * hlídá přísnější jePlatnyKlicDodavatele.
 */
export function jeTvarKliceDodavatele(klic: string | null | undefined): boolean {
  return typeof klic === 'string' && klic.length <= 300 && TVAR_KLICE.test(klic)
}

/**
 * Vlastní IČO firmy pro upozornění na obrazovce: platné = normalizované,
 * jinak `null` (obrazovka pak řekne, že vlastní IČO ve firmě chybí nebo
 * je neplatné — dodavatele pod ním pak pozná jen podle sporného IČO).
 */
export function vlastniIcoFirmy(ico: string | null | undefined): string | null {
  return normalizovatIcoDodavatele(ico)
}
