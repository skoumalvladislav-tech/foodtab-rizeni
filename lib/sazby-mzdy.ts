/**
 * Co znamená hodinová sazba lidí: hrubá, nebo čistá mzda (volba firmy,
 * Nastavení → Firma; migrace 20261205100000_sazby_v_cistem.sql).
 *
 * Zadání Šéfíka 1. 12. 2026: „taxy u zaměstnanců jsou v čistém, oprav
 * to“ — a volba ve firmě, ne pro celou aplikaci.
 *
 * Částky z databáze se NEMĚNÍ (minuty × sazba). Volba říká jen, jak je
 * pojmenovat a co z nich orientačně dopočítat (lib/mzda-orientacne.ts):
 *   hruba — výdělek je hrubá mzda, karta dopočítá čistou (dosavadní)
 *   cista — výdělek je čistá mzda, karta dopočítá hrubou a náklady
 *
 * ČISTÉ, BEZ IMPORTŮ: načítají ho i testy přímo (node). Čtení volby
 * z databáze je v app/[rozsah]/dochazka/nacti-sazby.ts.
 *
 * VÝCHOZÍ 'hruba' (otázka 311): dosavadní význam a opatrnější směr vůči
 * lidem — firma se sazbami v čistém, která volbu nenastaví, uvidí čistou
 * nižší, než lidé dostanou; opačně by aplikace slibovala víc.
 */
export type SazbyJsou = 'hruba' | 'cista'

export const VYCHOZI_SAZBY: SazbyJsou = 'hruba'

/** Hodnota z databáze. Cokoli jiného než 'cista' (i NULL) = výchozí. */
export function naSazbyJsou(v: unknown): SazbyJsou {
  return v === 'cista' ? 'cista' : 'hruba'
}

/** „hrubá mzda“ / „čistá mzda“ — do vět s malým písmenem. */
export function slovoMzdy(s: SazbyJsou): string {
  return s === 'cista' ? 'čistá mzda' : 'hrubá mzda'
}

/**
 * Vysvětlivka pod tabulkami Výdělků a Mého výdělku: co ty částky jsou.
 * Vrací kousky věty, aby šlo zvýraznit druh mzdy (<strong>).
 */
export function coJsouCastky(s: SazbyJsou): { pred: string; mzda: string; po: string } {
  return s === 'cista'
    ? {
        pred: 'Všechny částky jsou ',
        mzda: 'čistá mzda',
        po: ' podle hodinových sazeb, orientačně — na ruku; daně a odvody k ní platí firma navíc.',
      }
    : {
        pred: 'Všechny částky jsou ',
        mzda: 'hrubá mzda',
        po: ', orientačně — před daněmi a odvody.',
      }
}
