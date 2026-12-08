/**
 * Příprava příloh tisku v prohlížeči (app/[rozsah]/rezervace/tisk/prilohy.tsx)
 * jako čistá funkce, ať jde vyzkoušet bez prohlížeče
 * (scripts/rezervace-tisk-prilohy.test.mjs).
 *
 * - Prohlížeč připravuje jen PDF a fotky, které se tisknout mají. Word
 *   přichází hotový ze serveru; co má `duvod`, se nestahuje vůbec.
 * - Jedna po druhé, ať telefon nedrží v paměti několik PDF najednou.
 * - Strop stránek PDF (`MAX_STRAN_PDF`) platí pro CELÝ tisk: každé další
 *   PDF dostane jen to, co po předchozích zbylo. Fotka do něj nepočítá.
 * - Chyba jedné přílohy tisk nezastaví; řekne se slovy proč.
 */

import { PrilohaNejde } from './pdf-stranky.ts'
import { MAX_STRAN_PDF, type PrilohaTisku } from './rezervace-tisk-prilohy.ts'

export type StavPrilohy<S> = { stav: 'hotovo'; stranky: S[] } | { stav: 'chyba'; duvod: string }

/** Jen to, co teprve musí připravit prohlížeč. */
export const kPripraveVProhlizeci = (prilohy: readonly PrilohaTisku[]): PrilohaTisku[] =>
  prilohy.filter((p) => !p.duvod && (p.druh === 'pdf' || p.druh === 'foto'))

/**
 * Projde přílohy jednu po druhé. `nacti` dostane, kolik stránek PDF se
 * ještě vejde; `hotovo` se zavolá po každé příloze (i s chybou).
 * `zruseno` = stránka odešla nebo se obnovila — ptá se na to po každé
 * příloze; pak už se nic nehlásí a další příloha se nestahuje.
 */
export async function pripravitPostupne<S>(
  cekajici: readonly PrilohaTisku[],
  nacti: (p: PrilohaTisku, zbyvaStran: number) => Promise<S[]>,
  hotovo: (id: string, stav: StavPrilohy<S>) => void,
  zruseno: () => boolean,
): Promise<void> {
  let zbyvaStran = MAX_STRAN_PDF
  for (const p of cekajici) {
    let stav: StavPrilohy<S>
    try {
      const stranky = await nacti(p, zbyvaStran)
      if (p.druh === 'pdf') zbyvaStran -= stranky.length
      stav = { stav: 'hotovo', stranky }
    } catch (e) {
      stav = { stav: 'chyba', duvod: e instanceof PrilohaNejde ? e.message : 'soubor se nepodařilo načíst' }
    }
    if (zruseno()) return
    hotovo(p.id, stav)
  }
}
