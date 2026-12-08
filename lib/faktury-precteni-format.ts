/**
 * Formát ceny nového přečtení faktur (krok 8) — bez závislostí, použije
 * ho server i obrazovka v prohlížeči (lib/faktury-precteni-odhad.ts
 * potřebuje node:zlib).
 */

/** „12,34 USD" — mikro-USD na text pro obrazovku (nahoru na centy). */
export function formatUsd(mikro: number): string {
  const centy = Math.ceil(Math.max(0, mikro) / 10_000)
  const cele = Math.floor(centy / 100)
  return `${String(cele).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')},${String(centy % 100).padStart(2, '0')} USD`
}
