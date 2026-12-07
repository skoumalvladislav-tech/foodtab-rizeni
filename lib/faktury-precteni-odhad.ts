/**
 * Odhad ceny nového přečtení faktury přes AI (Finance Fáze 0, krok 8) —
 * čistá logika bez sítě a bez `server-only` (testuje se v CI).
 *
 * Ceny Claude Opus 5.5 (stejný model jako příjem, lib/faktury-prijem-ai.ts):
 *   vstup 4 USD / milion tokenů, výstup 20 USD / milion tokenů;
 *   Message Batches −50 % (jen pro informaci — čte se synchronně, viz
 *   lib/faktury-precteni-znovu.ts).
 *
 * Částky jsou v mikro-USD (1 USD = 1 000 000), celá čísla: tokeny × cena
 * za milion tokenů v USD = mikro-USD. Databáze počítá rozpočet běhu ve
 * stejných jednotkách (faktury_precteni_behy.strop_mikro_usd).
 *
 * DVA ODHADY:
 *   * běžný — co doklad obvykle stojí (strana PDF ≈ 1 500 tokenů textu
 *     + ≈ 3 000 obrázku, odpověď ≈ 3 000 tokenů);
 *   * horní mez — nejhorší případ, ze kterého se počítá STROP běhu
 *     a rezervace před každým voláním (strana ≤ 3 000 textu + 4 784
 *     obrázku, odpověď = celý limit 16 000 tokenů). Strop tak nepřekročí
 *     ani nejdražší možný doklad.
 *
 * Obrázek: delší strana se zmenší na nejvýš 2 576 px, tokeny = ⌈š/28⌉ ×
 * ⌈v/28⌉, nejvýš 4 784. Neznámé rozměry = horní mez.
 */

import { inflateSync } from 'node:zlib'

export const CENA_VSTUP_USD_ZA_MTOK = 4
export const CENA_VYSTUP_USD_ZA_MTOK = 20
/** Message Batches: polovina ceny (jen informace na obrazovce). */
export const SLEVA_DAVKOVEHO_API = 0.5

/** Systémové zadání + zpráva k dokladu. */
export const REZIE_TOKENU = { bezne: 1_500, horni: 2_000 } as const
/** Jedna strana PDF: text + obrázek strany. */
export const TOKENY_STRANY_PDF = { bezne: 1_500 + 3_000, horni: 3_000 + 4_784 } as const
/** Odpověď: obvykle 1 500–3 000 tokenů, horní mez = max_tokens volání. */
export const TOKENY_ODPOVEDI = { bezne: 3_000, horni: 16_000 } as const

export const MAX_HRANA_OBRAZKU = 2_576
export const STRANA_DLAZDICE = 28
export const MAX_TOKENU_OBRAZKU = 4_784

/**
 * Delší PDF AI nečte (doklad se přeskočí s důvodem a zůstane ve frontě).
 * Neznámý počet stran = počítá se horní mez za MAX_STRAN stran.
 * ROZHODNOUT: (otázka 249) 20 stran; faktura restaurace má 1–3.
 */
export const MAX_STRAN = 20

/**
 * Kolik stran se počítá do STROPU běhu na jeden doklad. Delší doklad si
 * při rezervaci vezme víc a poslední doklad běhu se do stropu nemusí vejít
 * — běh pak skončí „Došel rozpočet" (nikdy nepřekročí strop).
 * ROZHODNOUT: (otázka 249) 2 strany na doklad.
 */
export const STRAN_DO_STROPU = 2

/** Strop jednoho běhu v databázi (CHECK faktury_precteni_behy_strop). */
export const MAX_STROP_MIKRO_USD = 250_000_000

export type MimeDokladu = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp'

export type OdhadDokladu = {
  /** Počet stran PDF (obrázek = 1), null = nejde zjistit. */
  stran: number | null
  tokenyVstupBezne: number
  tokenyVstupHorni: number
  bezneMikroUsd: number
  horniMikroUsd: number
  /** Neprázdné = doklad se AI neposílá (příliš mnoho stran). */
  preskocit: string | null
}

/** Cena za tokeny v mikro-USD (celé číslo, zaokrouhleno nahoru). */
export function cenaZaTokeny(vstup: number, vystup: number, davkove = false): number {
  const v = Math.max(0, Math.floor(Number.isFinite(vstup) ? vstup : 0))
  const o = Math.max(0, Math.floor(Number.isFinite(vystup) ? vystup : 0))
  const plna = v * CENA_VSTUP_USD_ZA_MTOK + o * CENA_VYSTUP_USD_ZA_MTOK
  return davkove ? Math.ceil(plna * SLEVA_DAVKOVEHO_API) : plna
}

/** Tokeny obrázku po zmenšení delší strany na MAX_HRANA_OBRAZKU. */
export function tokenyObrazku(sirka: number, vyska: number): number {
  if (!(sirka > 0) || !(vyska > 0) || !Number.isFinite(sirka) || !Number.isFinite(vyska)) return MAX_TOKENU_OBRAZKU
  const delsi = Math.max(sirka, vyska)
  const meritko = delsi > MAX_HRANA_OBRAZKU ? MAX_HRANA_OBRAZKU / delsi : 1
  const s = Math.max(1, Math.round(sirka * meritko))
  const v = Math.max(1, Math.round(vyska * meritko))
  return Math.min(MAX_TOKENU_OBRAZKU, Math.ceil(s / STRANA_DLAZDICE) * Math.ceil(v / STRANA_DLAZDICE))
}

const u16be = (d: Uint8Array, i: number) => (d[i] << 8) | d[i + 1]
const u16le = (d: Uint8Array, i: number) => d[i] | (d[i + 1] << 8)
const u24le = (d: Uint8Array, i: number) => d[i] | (d[i + 1] << 8) | (d[i + 2] << 16)
const u32be = (d: Uint8Array, i: number) => ((d[i] << 24) >>> 0) + ((d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3])

/** Typ souboru podle obsahu (ne podle přípony ani hlavičky). null = nepodporovaný. */
export function typSouboru(d: Uint8Array): MimeDokladu | null {
  if (d.length >= 5 && d[0] === 0x25 && d[1] === 0x50 && d[2] === 0x44 && d[3] === 0x46 && d[4] === 0x2d) return 'application/pdf'
  if (d.length >= 8 && d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47) return 'image/png'
  if (d.length >= 3 && d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) return 'image/jpeg'
  if (d.length >= 12 && d[0] === 0x52 && d[1] === 0x49 && d[2] === 0x46 && d[3] === 0x46
      && d[8] === 0x57 && d[9] === 0x45 && d[10] === 0x42 && d[11] === 0x50) return 'image/webp'
  return null
}

/** Rozměry obrázku z hlavičky (PNG, JPEG, WebP). null = nejde přečíst. */
export function rozmeryObrazku(d: Uint8Array, mime: MimeDokladu): { sirka: number; vyska: number } | null {
  try {
    if (mime === 'image/png') {
      if (d.length < 24) return null
      return platne(u32be(d, 16), u32be(d, 20))
    }
    if (mime === 'image/jpeg') {
      let i = 2
      while (i + 9 < d.length) {
        if (d[i] !== 0xff) { i++; continue }
        const znacka = d[i + 1]
        if (znacka === 0xff) { i++; continue }
        if (znacka === 0xd8 || znacka === 0x01 || (znacka >= 0xd0 && znacka <= 0xd7)) { i += 2; continue }
        const delka = u16be(d, i + 2)
        // SOF0–SOF15 kromě DHT (C4), JPG (C8) a DAC (CC).
        if (znacka >= 0xc0 && znacka <= 0xcf && znacka !== 0xc4 && znacka !== 0xc8 && znacka !== 0xcc) {
          return platne(u16be(d, i + 7), u16be(d, i + 5))
        }
        if (delka < 2) return null
        i += 2 + delka
      }
      return null
    }
    if (mime === 'image/webp') {
      if (d.length < 30) return null
      const blok = String.fromCharCode(d[12], d[13], d[14], d[15])
      if (blok === 'VP8 ') return platne(u16le(d, 26) & 0x3fff, u16le(d, 28) & 0x3fff)
      if (blok === 'VP8L') {
        const b = d[21] | (d[22] << 8) | (d[23] << 16) | (d[24] << 24)
        return platne((b & 0x3fff) + 1, ((b >>> 14) & 0x3fff) + 1)
      }
      if (blok === 'VP8X') return platne(u24le(d, 24) + 1, u24le(d, 27) + 1)
      return null
    }
    return null
  } catch {
    return null
  }
}

function platne(sirka: number, vyska: number): { sirka: number; vyska: number } | null {
  return sirka > 0 && vyska > 0 && sirka < 100_000 && vyska < 100_000 ? { sirka, vyska } : null
}

const latin1 = (d: Uint8Array) => {
  let s = ''
  const KROK = 0x8000
  for (let i = 0; i < d.length; i += KROK) s += String.fromCharCode(...d.subarray(i, i + KROK))
  return s
}

/**
 * Počet stran PDF: /Count kořenového /Type /Pages (největší), i ve
 * zkomprimovaných proudech objektů (/ObjStm, FlateDecode); jinak počet
 * objektů /Type /Page. null = nejde zjistit (počítá se horní mez).
 */
export function pocetStranPdf(d: Uint8Array): number | null {
  const texty = [latin1(d)]
  const hlavni = texty[0]
  const vzorProudu = /<<((?:(?!>>\s*stream)[\s\S]){0,800}?)>>\s*stream\r?\n/g
  let m: RegExpExecArray | null
  let proudu = 0
  while ((m = vzorProudu.exec(hlavni)) !== null && proudu < 200) {
    const slovnik = m[1]
    if (!/\/Type\s*\/ObjStm/.test(slovnik) || !/\/FlateDecode/.test(slovnik)) continue
    const zacatek = m.index + m[0].length
    const konec = hlavni.indexOf('endstream', zacatek)
    if (konec < 0) continue
    proudu++
    try {
      const obsah = inflateSync(d.subarray(zacatek, konec))
      texty.push(latin1(new Uint8Array(obsah.buffer, obsah.byteOffset, obsah.byteLength)))
    } catch {
      // Poškozený nebo jinak zakódovaný proud — počet stran zkusí zbytek.
    }
  }
  let nejvic = 0
  for (const t of texty) {
    for (const p of t.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)) {
      const n = Number(p[1] ?? p[2])
      if (Number.isSafeInteger(n) && n > nejvic) nejvic = n
    }
  }
  if (nejvic > 0) return nejvic
  let stran = 0
  for (const t of texty) stran += (t.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length
  return stran > 0 ? stran : null
}

/** Odhad jednoho dokladu podle jeho obsahu. */
export function odhadDokladu(data: Uint8Array, mime: MimeDokladu): OdhadDokladu {
  if (mime === 'application/pdf') {
    const stran = pocetStranPdf(data)
    if (stran !== null && stran > MAX_STRAN) {
      return {
        stran, tokenyVstupBezne: 0, tokenyVstupHorni: 0, bezneMikroUsd: 0, horniMikroUsd: 0,
        preskocit: `Doklad má ${stran} stran — AI čte nejvýš ${MAX_STRAN} (cena). Zkontrolujte ho ručně.`,
      }
    }
    return odhadPdf(stran)
  }
  const r = rozmeryObrazku(data, mime)
  const obrazek = r ? tokenyObrazku(r.sirka, r.vyska) : MAX_TOKENU_OBRAZKU
  const bezne = REZIE_TOKENU.bezne + obrazek
  const horni = REZIE_TOKENU.horni + (r ? obrazek : MAX_TOKENU_OBRAZKU)
  return {
    stran: 1,
    tokenyVstupBezne: bezne,
    tokenyVstupHorni: horni,
    bezneMikroUsd: cenaZaTokeny(bezne, TOKENY_ODPOVEDI.bezne),
    horniMikroUsd: cenaZaTokeny(horni, TOKENY_ODPOVEDI.horni),
    preskocit: null,
  }
}

/** Odhad PDF o daném počtu stran (null = neznámý → horní mez MAX_STRAN stran, běžný 1 strana). */
export function odhadPdf(stran: number | null): OdhadDokladu {
  const bezneStran = stran ?? 1
  const horniStran = stran ?? MAX_STRAN
  const bezne = REZIE_TOKENU.bezne + bezneStran * TOKENY_STRANY_PDF.bezne
  const horni = REZIE_TOKENU.horni + horniStran * TOKENY_STRANY_PDF.horni
  return {
    stran,
    tokenyVstupBezne: bezne,
    tokenyVstupHorni: horni,
    bezneMikroUsd: cenaZaTokeny(bezne, TOKENY_ODPOVEDI.bezne),
    horniMikroUsd: cenaZaTokeny(horni, TOKENY_ODPOVEDI.horni),
    preskocit: null,
  }
}

export type OdhadFronty = {
  pocet: number
  bezneMikroUsd: number
  horniMikroUsd: number
  /** Totéž přes Message Batches (−50 %) — jen informace. */
  bezneDavkoveMikroUsd: number
  /** Strop běhu: horní mez za STRAN_DO_STROPU stran na doklad, nejvýš MAX_STROP_MIKRO_USD. */
  stropMikroUsd: number
}

/** Odhad pro `pocet` dokladů (PDF, počet stran z obrazovky nejde zjistit — počítá se 1 běžně, STRAN_DO_STROPU do stropu). */
export function odhadFronty(pocet: number): OdhadFronty {
  const n = Math.max(0, Math.floor(Number.isFinite(pocet) ? pocet : 0))
  const jedna = odhadPdf(1)
  const doStropu = odhadPdf(STRAN_DO_STROPU)
  return {
    pocet: n,
    bezneMikroUsd: n * jedna.bezneMikroUsd,
    horniMikroUsd: n * jedna.horniMikroUsd,
    bezneDavkoveMikroUsd: Math.ceil(n * jedna.bezneMikroUsd * SLEVA_DAVKOVEHO_API),
    stropMikroUsd: Math.min(MAX_STROP_MIKRO_USD, n * doStropu.horniMikroUsd),
  }
}

// Formát ceny je zvlášť (bez node:zlib), ať ho může použít i obrazovka v prohlížeči.
export { formatUsd } from './faktury-precteni-format.ts'

/** Vzorek má vždy nejvýš 20 faktur (app.precteni_zalozit_beh). */
export const POCET_VZORKU = 20

/**
 * Nejvíc faktur v jedné dávce: aby se strop (STRAN_DO_STROPU stran na
 * doklad, horní mez) vešel do MAX_STROP_MIKRO_USD — dnes 640. Databáze
 * pustí až 1000, ale strop přes 250 USD ne. ROZHODNOUT: (otázka 248).
 */
export const MAX_POCET_DAVKY = Math.min(1_000, Math.floor(MAX_STROP_MIKRO_USD / odhadPdf(STRAN_DO_STROPU).horniMikroUsd))
