/**
 * Lidé a Archiv (2. 12. 2026).
 *
 * ---------------------------------------------------------------------
 * PROČ TO EXISTUJE
 *
 * Zadání majitele: „potřebuji aby při vymazání zaměstnance z registru se
 * člověk odebral i ze seznamu lidé, přesunul bych ho do archivu".
 *
 * Smazání v Nastavení → Lidé bylo od začátku jen označení (`deleted_at`)
 * a spoušť `app.clenstvi_podle_zaznamu` (20260925150000, oddíl 7) při
 * něm pozastaví členství. Stránka Lidé ale načítala VŠECHNY záznamy
 * a smazané kreslila jen zašedle (průhlednost 0,5) s tlačítkem Obnovit
 * — „smazaný" člověk tak v seznamu zůstával napořád (2. 12. 2026 v živé
 * databázi 9 lidí vedle 26 živých).
 *
 * Archiv je TÝŽ údaj, jen jinak ukázaný: `deleted_at` vyplněné = člověk
 * je v Archivu. Žádný nový sloupec, žádné mazání řádků. Kdo co kde
 * kreslí, rozhoduje TAHLE jedna funkce — Lidé i Archiv ji volají, takže
 * se nemůže stát, že by člověk byl v obou seznamech, nebo v žádném.
 */

/** Cokoli, co nese `deleted_at` — záznam z `employees`. */
export type SeZnackouArchivu = { deleted_at: string | null }

/**
 * Rozdělí záznamy na živé (Lidé) a archivované (Archiv).
 *
 * Živí zůstávají v pořadí, v jakém přišli (stránka je řadí podle jména
 * už v dotazu). Archiv je od posledního přesunu — kdo tam spadl dnes,
 * hledá se nahoře.
 */
export function rozdelitLidi<T extends SeZnackouArchivu>(lide: readonly T[]): {
  zivi: T[]
  archiv: T[]
} {
  const zivi: T[] = []
  const archiv: T[] = []
  for (const clovek of lide) {
    if (clovek.deleted_at) archiv.push(clovek)
    else zivi.push(clovek)
  }
  archiv.sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)))
  return { zivi, archiv }
}

/** Adresa Archivu v daném rozsahu (firma nebo pobočka). */
export function adresaArchivu(rozsah: string): string {
  return `/${rozsah}/nastaveni/lide/archiv`
}

/** Adresa Lidí v daném rozsahu. */
export function adresaLidi(rozsah: string): string {
  return `/${rozsah}/nastaveni/lide`
}

/**
 * „Archiv · 3 lidé" — odkaz z Lidí. Prázdný archiv se pořád ukazuje
 * („Archiv je prázdný"), ať je vidět, kam člověk po přesunu odejde.
 */
export function popisekArchivu(pocet: number): string {
  if (pocet <= 0) return 'Archiv je prázdný'
  if (pocet === 1) return 'Archiv · 1 člověk'
  if (pocet >= 2 && pocet <= 4) return `Archiv · ${pocet} lidé`
  return `Archiv · ${pocet} lidí`
}
