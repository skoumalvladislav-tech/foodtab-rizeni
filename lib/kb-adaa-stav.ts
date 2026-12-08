import 'server-only'

import { podepsatText, podpisSedi } from './integrace-klice.ts'

/**
 * `state` pro návraty z Komerční banky (registrace aplikace a souhlas)
 * a z Enable Banking (souhlas).
 * Nese id rozjetého připojení, rozsah stránky a fázi, podepsané klíčem
 * appky — návratová adresa podle podpisu pozná, že pokus vydala appka,
 * a nepustí ho po vypršení. Stejný tvar jako u Dotykačky
 * (`…/pokladna/dotykacka/page.tsx`).
 */

/** `enablebanking` = návrat z Enable Banking: id připojení a pokus už nejdou z nepodepsané adresy (kontrola 2. 12., kolo 4). */
export type FazeKb = 'registrace' | 'souhlas' | 'enablebanking'
/** `k` = pokus o připojení (`externi_ucet.pokus`): návrat ze staršího pokusu se pozná a nic nerozbije. */
export type StavKb = { p: string; r: string; f: FazeKb; e: number; k?: string }

/** Přihlášení KB Klíčem a výběr účtů zabere pár minut; 30 minut stačí s rezervou. */
const PLATNOST_S = 30 * 60

/** Jen pro rozbor adresy — skutečný server dodá návratová adresa (`request.url`). */
const ZAKLAD_ROZBORU = 'https://appka.invalid'

/**
 * Rozsah, pod kterým se po návratu z banky otevře stránka Banka — jen
 * vnitřní cesta appky. Adresa `/<rozsah>/finance/integrace/banka` se
 * vyřeší (`new URL`) a rozsah projde, jen když vyjde stejný server
 * a nezměněná cesta. Prefix cesty není hranice: `/cizi.test` (z adresy
 * by bylo `//cizi.test`, jiný server), zpětné lomítko, `..`, `%2e%2e`,
 * tabulátor a nový řádek (prohlížeč je z adresy vypustí), otazník
 * i mřížka by cestu změnily. `null` = úvodní stránka appky.
 * Kontrola 7. kola, nález 2: rozsah přichází z formuláře beze změny
 * a podepsaný `state` by jinak vedl odkaz appky na cizí server.
 */
export function rozsahNavratu(rozsah: unknown): string | null {
  if (typeof rozsah !== 'string') return null
  const cesta = `/${rozsah}/finance/integrace/banka`
  try {
    const url = new URL(cesta, ZAKLAD_ROZBORU)
    return url.origin === ZAKLAD_ROZBORU && url.pathname === cesta ? rozsah : null
  } catch {
    return null
  }
}

/** Kam po návratu z banky: stránka Banka v rozsahu, jinak úvodní stránka appky (nikdy jiný server). */
export function adresaNavratu(rozsah: unknown, parametry: Record<string, string>, zaklad: string): URL {
  const r = rozsahNavratu(rozsah)
  return new URL(r === null ? '/' : `/${r}/finance/integrace/banka?${new URLSearchParams(parametry)}`, zaklad)
}

export function vytvoritStavKb(pripojeniId: string, rozsah: string, faze: FazeKb, pokus?: string): string {
  // Rozsah, který by vedl mimo appku, se do state nepodepíše (prázdný = úvod).
  const r = rozsahNavratu(rozsah) ?? ''
  const obsah = Buffer.from(JSON.stringify({ p: pripojeniId, r, f: faze, e: Math.floor(Date.now() / 1000) + PLATNOST_S, k: pokus } satisfies StavKb)).toString('base64url')
  return `${obsah}.${podepsatText(obsah)}`
}

export function precistStavKb(state: string | null): StavKb | null {
  if (!state) return null
  const [obsah, podpis] = state.split('.')
  if (!obsah || !podpis) return null
  try {
    if (!podpisSedi(obsah, podpis)) return null
    const s = JSON.parse(Buffer.from(obsah, 'base64url').toString('utf8')) as StavKb
    if (typeof s.p !== 'string' || typeof s.r !== 'string' || (s.f !== 'registrace' && s.f !== 'souhlas' && s.f !== 'enablebanking') || typeof s.e !== 'number' || (s.k !== undefined && typeof s.k !== 'string')) return null
    if (s.e < Math.floor(Date.now() / 1000)) return null
    // I podepsaný state z doby před opravou: rozsah jen jako vnitřní cesta appky.
    if (s.r !== '' && rozsahNavratu(s.r) === null) return null
    return s
  } catch {
    return null
  }
}
