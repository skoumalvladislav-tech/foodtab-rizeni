/**
 * Ke kterému měsíci záloha patří (1. 12. 2026, migrace
 * 20261203100000_zalohy_mesic.sql).
 *
 * „U vyplácení záloh přidej možnost, aby se vydaná záloha vztahovala
 * k určitému měsíci." Záloha za listopad vyplacená 2. prosince se ve
 * Výdělcích, v Mém účtu i v nákladech počítá v listopadu.
 *
 * Měsíc je vždycky PRVNÍ DEN měsíce ve tvaru YYYY-MM-01, stejně jako
 * sloupec `advances.mesic`. Smí to být měsíc výplaty, předchozí nebo
 * následující (otázka 298). Rozhoduje databáze; tady jsou jen
 * pomůcky pro obrazovku — co nabídnout a co napsat.
 *
 * Čisté funkce bez serveru, aby na ně šlo sáhnout kontrolou
 * (scripts/zalohy-mesic.test.mjs).
 */
import { nazevMesice } from './mzdy.ts'

/** Měsíc dne: „2026-12-02“ → „2026-12-01“. */
export function mesicDne(den: string): string {
  return `${den.slice(0, 7)}-01`
}

/** Měsíc posunutý o `o` měsíců: („2026-12-01“, 1) → „2027-01-01“. */
export function posunMesic(mesic: string, o: number): string {
  const rok = Number(mesic.slice(0, 4))
  const m = Number(mesic.slice(5, 7)) - 1 + o
  const r = rok + Math.floor(m / 12)
  const mm = ((m % 12) + 12) % 12
  return `${r}-${String(mm + 1).padStart(2, '0')}-01`
}

/** „2026-11-01“ → „listopad 2026“. */
export function popisMesice(mesic: string): string {
  return `${nazevMesice(mesic)} ${mesic.slice(0, 4)}`
}

/**
 * Měsíce, ke kterým jde zálohu vyplacenou v den `denVyplaty` přiřadit:
 * předchozí, měsíc výplaty, následující. Pořadí je pořadí v nabídce.
 */
export function mesiceKVyberu(denVyplaty: string): { hodnota: string; popis: string }[] {
  const ted = mesicDne(denVyplaty)
  return [-1, 0, 1].map((o) => {
    const hodnota = posunMesic(ted, o)
    return { hodnota, popis: popisMesice(hodnota) }
  })
}

const MESIC = /^\d{4}-(0[1-9]|1[0-2])-01$/

/**
 * Měsíc z formuláře, jen když vypadá jako první den měsíce. Cokoli
 * jiného je `null` — a o rozsahu (±1 měsíc) rozhoduje databáze.
 */
export function mesicZFormulare(vstup: unknown): string | null {
  const text = String(vstup ?? '').trim()
  return MESIC.test(text) ? text : null
}

/**
 * Měsíc, ke kterému řádek zálohy patří. Řádek bez `mesic` (databáze
 * před nasazením migrace) patří k měsíci dne výplaty — přesně tak se
 * počítal dřív.
 */
export function mesicZalohy(z: { business_date: string; mesic?: string | null }): string {
  return z.mesic ? mesicDne(z.mesic) : mesicDne(z.business_date)
}

/** Patří záloha k jinému měsíci, než ve kterém se vyplatila? */
export function jinyMesicNezVyplata(z: { business_date: string; mesic?: string | null }): boolean {
  return mesicZalohy(z) !== mesicDne(z.business_date)
}

/**
 * Zálohy, které se počítají ZA MĚSÍC: nestornované a k němu patřící.
 *
 * Jedno místo pro součet „za prosinec" na obrazovce Zálohy a pro okénko
 * „Vyplaceno na zálohách" na kartě zaměstnance (3. 12. 2026). Databáze
 * počítá totéž (mzdova_karta, vydelky_prehled; hlídá krok146).
 */
export function zalohyZaMesic<
  T extends { stav: string; business_date: string; mesic?: string | null },
>(zalohy: T[], mesic: string): T[] {
  return zalohy.filter((z) => z.stav !== 'stornovana' && mesicZalohy(z) === mesic)
}

/** Poslední den měsíce: „2026-12-01“ → „2026-12-31“. */
export function konecMesice(mesic: string): string {
  const den = new Date(Date.UTC(Number(mesic.slice(0, 4)), Number(mesic.slice(5, 7)), 0))
  return den.toISOString().slice(0, 10)
}

/**
 * Okénko „Vyplaceno na zálohách“ na kartě zaměstnance: kolik záloh za
 * měsíc a kolik jich čeká na potvrzení.
 *
 * ČÁSTKU dává databáze (`mzdova_karta.zalohy_haleru`) — tu samou, kterou
 * odečítá řádek „Na výplatu po zálohách“ na téže kartě. Počet je
 * z `zalohy_pobocky`, tedy z toho, co ukazují Zálohy. Kdo část poboček
 * nevidí, dostane záloh míň, než kolik dělá částka — pak se počet neřekne
 * (`null`), místo aby k celé částce tvrdil neúplné číslo.
 */
export function souhrnZaloh<
  T extends { stav: string; business_date: string; mesic?: string | null; castka_haleru: number },
>(zalohy: T[], mesic: string, celkemHaleru: number): { pocet: number; nepotvrzenych: number } | null {
  const za = zalohyZaMesic(zalohy, mesic)
  if (za.reduce((s, z) => s + z.castka_haleru, 0) !== celkemHaleru) return null
  return { pocet: za.length, nepotvrzenych: za.filter((z) => z.stav === 'nepotvrzena').length }
}

/**
 * „Počítá se za listopad 2026" — jen když se záloha počítá jinde, než
 * kdy se vyplatila. Jinak `null`: u běžné zálohy by věta jen překážela.
 */
export function poznamkaMesice(z: { business_date: string; mesic?: string | null }): string | null {
  return jinyMesicNezVyplata(z) ? `Počítá se za ${popisMesice(mesicZalohy(z))}.` : null
}

/**
 * Jde ještě měsíc změnit? Do konce měsíce, který následuje po výplatě
 * (otázka 299) — stejné pravidlo jako v `zmenit_mesic_zalohy`. Tady jen
 * kvůli tomu, aby se nekreslilo tlačítko, které stejně neprojde.
 */
export function lzeMenitMesic(denVyplaty: string, dnes: string): boolean {
  return dnes < posunMesic(mesicDne(denVyplaty), 2)
}
