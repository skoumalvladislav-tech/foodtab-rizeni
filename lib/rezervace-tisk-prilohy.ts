/**
 * Přílohy v tisku přehledu akcí (Šéfík 3. 12. 2026: „když je u akce
 * příloha, tzn. nahraný Word nebo PDF s podrobnostmi, aby se tato příloha
 * také vytiskla jako příloha k akci“).
 *
 * Tisknou se ZA přehledem, ne za každou akcí: přehled zůstane vcelku
 * (na zeď kuchyně) a přílohy jdou v pořadí, v jakém jsou akce v přehledu.
 * Která k čemu patří, je napsané na každém listu i u akce v přehledu.
 *
 * Nic se nevynechá potichu. Co se nevytiskne (strop, zrušená akce, typ,
 * který tisknout neumíme), má `duvod` a vypíše se na konci přehledu.
 *
 * Tady se jen rozhoduje, co se tiskne. Kdo přílohu smí otevřít, rozhodla
 * databáze (RLS `rezervace_prilohy_cist`) a znovu to ověří
 * /api/rezervace/soubor/[id], odkud si prohlížeč PDF a fotky bere.
 *
 * Čistý modul (žádné IO), testuje ho scripts/rezervace-tisk-prilohy.test.mjs.
 */

import { MIME_DOCX, jeObrazek, velikostText } from './rezervace-prilohy.ts'
import type { Tisk } from './rezervace-tisk.ts'
import { pocet } from './sklonovani.ts'
import type { Blok, NahledDocx } from './docx-nahled.ts'

/*
 * Stropy na JEDEN tisk, ať měsíc plný akcí nepoloží server ani prohlížeč
 * (telefon). Co se nevejde, se netiskne celé — půlka smlouvy na papíře
 * vypadá jako celá.
 */

/** Kolik příloh se nejvýš vytiskne. */
export const MAX_PRILOH_TISKU = 40
/** Kolik bajtů se kvůli tisku nejvýš stáhne. */
export const MAX_BAJTU_TISKU = 80 * 1024 * 1024
/** Kolik stránek PDF se nejvýš vykreslí. */
export const MAX_STRAN_PDF = 100
/** Kolik znaků textu z Wordu se nejvýš vytiskne (zhruba 120 stran). */
export const MAX_ZNAKU_WORDU = 300_000

/** Řádek `rezervace_prilohy`, jak ho načte stránka tisku. `cesta` zůstává na serveru. */
export type PrilohaRadek = {
  id: string
  nazev: string
  mime: string
  velikost: number
  nahrano: string
  cesta: string
  branch_id: string
  /** Příloha je buď k rezervaci, nebo ke dni pobočky (CHECK v databázi). */
  rezervace_id: string | null
  den: string | null
}

/** Word převede server, PDF a fotku připraví prohlížeč. */
export type DruhPrilohy = 'word' | 'pdf' | 'foto'

export type PrilohaTisku = {
  id: string
  nazev: string
  druh: DruhPrilohy | null
  /** „Firemní večírek Alfa“ / „Den“ */
  kCemu: string
  /** „Akce · Předběžná · Pátek 27. listopadu 2026 · 17:00–23:00 · Bernard Bar“ */
  udaje: string
  /** Proč se netiskne; `null` = tiskne se. */
  duvod: string | null
}

export type PrilohyTisku = {
  /** V pořadí přehledu: pobočka, den (nejdřív přílohy dne), pak akce podle času. */
  prilohy: PrilohaTisku[]
  /** Názvy souborů k položce přehledu (id rezervace). */
  kPolozce: Map<string, string[]>
  /** Názvy souborů ke dni, klíč `klicDne`. */
  kDni: Map<string, string[]>
}

export const klicDne = (pobocka: string, den: string) => `${pobocka}|${den}`

export function druhPrilohy(mime: string): DruhPrilohy | null {
  if (mime === MIME_DOCX) return 'word'
  if (mime === 'application/pdf') return 'pdf'
  return jeObrazek(mime) ? 'foto' : null
}

const podleNahrani = (a: PrilohaRadek, b: PrilohaRadek) =>
  Date.parse(a.nahrano) - Date.parse(b.nahrano) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * Přílohy k tomu, co v přehledu JE: co přehled vynechal (jen akce, bez
 * zrušených), tomu se netiskne ani příloha. `tisknout` = volba „Bez
 * příloh“ je vypnutá; s ní se vypíšou jen názvy u akcí.
 */
export function sestavitPrilohy(tisk: Tisk, radky: readonly PrilohaRadek[], tisknout: boolean): PrilohyTisku {
  const kPolozce = new Map<string, string[]>()
  const kDni = new Map<string, string[]>()
  const prilohy: PrilohaTisku[] = []
  const serazene = [...radky].sort(podleNahrani)
  let tiskne = 0
  let bajtu = 0

  const pridej = (r: PrilohaRadek, kCemu: string, udaje: string, nekonaSe: boolean) => {
    if (!tisknout) return
    const druh = druhPrilohy(r.mime)
    let duvod: string | null = null
    if (nekonaSe) duvod = 'akce nebo rezervace se nekoná'
    else if (!druh) duvod = 'tenhle typ souboru tisk neumí'
    else if (tiskne >= MAX_PRILOH_TISKU) duvod = `na jeden tisk je nejvýš ${MAX_PRILOH_TISKU} příloh, vytiskněte kratší období`
    else if (bajtu + r.velikost > MAX_BAJTU_TISKU) {
      duvod = `přílohy mají dohromady víc než ${velikostText(MAX_BAJTU_TISKU)}, vytiskněte kratší období`
    } else {
      tiskne += 1
      bajtu += r.velikost
    }
    prilohy.push({ id: r.id, nazev: r.nazev, druh, kCemu, udaje, duvod })
  }

  for (const o of tisk.oddily) {
    for (const d of o.dny) {
      const keDni = serazene.filter((r) => r.den === d.den && r.branch_id === o.pobocka.id)
      if (keDni.length > 0) kDni.set(klicDne(o.pobocka.id, d.den), keDni.map((r) => r.nazev))
      for (const r of keDni) pridej(r, 'Ke dni', [d.nadpis, o.pobocka.nazev].join(' · '), false)
      for (const p of d.polozky) {
        const jeji = serazene.filter((r) => r.rezervace_id === p.id)
        if (jeji.length === 0) continue
        kPolozce.set(p.id, jeji.map((r) => r.nazev))
        const udaje = [p.popis, p.nazev === 'Rezervace' ? p.kontakt : '', d.nadpis, p.cas, o.pobocka.nazev].filter(Boolean).join(' · ')
        for (const r of jeji) pridej(r, p.nazev, udaje, p.zrusena)
      }
    }
  }
  return { prilohy, kPolozce, kDni }
}

/** Kolik znaků textu náhled Wordu má (i v tabulkách) — do `MAX_ZNAKU_WORDU`. */
export function delkaNahledu(n: Pick<NahledDocx, 'bloky'>): number {
  const bloku = (bloky: readonly Blok[]): number =>
    bloky.reduce(
      (s, b) =>
        s +
        (b.druh === 'tabulka'
          ? b.radky.reduce((r, radek) => r + radek.reduce((c, bunka) => c + bloku(bunka.bloky), 0), 0)
          : b.useky.reduce((u, usek) => u + usek.text.length, 0)),
      0,
    )
  return bloku(n.bloky)
}

/**
 * Věta do záhlaví přehledu: „3 přílohy“ / „bez příloh (3 vynechané)“.
 * `celkem` = kolik příloh k přehledu patří; `''` = žádná.
 */
export function popisPriloh(celkem: number, tisknout: boolean): string {
  if (celkem === 0) return ''
  return tisknout ? pocet(celkem, 'příloha', 'přílohy', 'příloh') : `bez příloh (${pocet(celkem, 'vynechaná', 'vynechané', 'vynechaných')})`
}

/** Kolik příloh je u položek a dnů přehledu, ať se tisknou, nebo ne. */
export function pocetPriloh(p: { kPolozce: ReadonlyMap<string, string[]>; kDni: ReadonlyMap<string, string[]> }): number {
  let n = 0
  for (const m of [p.kPolozce, p.kDni]) for (const nazvy of m.values()) n += nazvy.length
  return n
}
