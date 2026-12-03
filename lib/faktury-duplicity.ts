/**
 * Možné duplicity faktur (Finance Fáze 0, krok 7) — čisté funkce pro
 * obrazovku Faktury → Možné duplicity. Bez `server-only` — testuje
 * scripts/finance-duplicity.test.mjs.
 *
 * O tom, CO je duplicita, rozhoduje databáze (pravidlo při vložení
 * faktury a rozhodnutí člověka, migrace 20261125100000) a jedna definice
 * v lib/faktury-types.ts (stavDuplicity). Tady se jen skládají skupiny
 * „originál + kopie" vedle sebe a upozornění, čím se liší.
 */

import { stavDuplicity, type CastkaOtevrenych, type Faktura, type FakturaDuplicity, type RozhodnutiDuplicity, type RozpadOtevrenych } from './faktury-types.ts'
import { menaNeboCzk } from './finance-naklady-kategorie.ts'

export type ShodaDuplicity = 'soubor' | 'udaje'

export type RozhodnutiFaktury = {
  id: string
  rozhodnuti: RozhodnutiDuplicity | null
  original: string | null
  shoda: ShodaDuplicity | null
  vysvetleni: string | null
  kdy: string | null
}

const ROZHODNUTI: readonly string[] = ['mozna', 'je', 'neni']

/** Řádek dotazu na sloupce rozhodnutí → rozhodnutí; nečitelný řádek → null. */
export function rozhodnutiZRadku(r: Record<string, unknown> | null | undefined): RozhodnutiFaktury | null {
  if (!r || typeof r.id !== 'string') return null
  const roz = typeof r.duplicita_rozhodnuti === 'string' && ROZHODNUTI.includes(r.duplicita_rozhodnuti)
    ? (r.duplicita_rozhodnuti as RozhodnutiDuplicity) : null
  const shoda = r.duplicita_shoda === 'soubor' || r.duplicita_shoda === 'udaje' ? r.duplicita_shoda : null
  return {
    id: r.id,
    rozhodnuti: roz,
    original: typeof r.duplicita_original === 'string' ? r.duplicita_original : null,
    shoda,
    vysvetleni: typeof r.duplicita_vysvetleni === 'string' ? r.duplicita_vysvetleni : null,
    kdy: typeof r.duplicita_rozhodnuto_kdy === 'string' ? r.duplicita_rozhodnuto_kdy : null,
  }
}

export type KopieDuplicity = {
  faktura: Faktura
  /** 'mozna' čeká na rozhodnutí, 'je' člověk potvrdil. */
  stav: 'mozna' | 'je'
  shoda: ShodaDuplicity | null
  vysvetleni: string | null
  /** Čím se kopie liší od originálu (jiná částka = možná dobropis…). */
  upozorneni: string[]
}

export type SkupinaDuplicit = {
  /** id originálu, nebo 'bez-originalu:<id kopie>'. */
  klic: string
  original: Faktura | null
  kopie: KopieDuplicity[]
}

function cisloKlic(c: string | null | undefined): string | null {
  const k = (c ?? '').replace(/\s/g, '').toLowerCase()
  return k === '' ? null : k
}

/** Čím se kopie liší od originálu — věty pro obrazovku. */
export function rozdilyOdOriginalu(kopie: Faktura, original: Faktura | null): string[] {
  if (!original) return ['Originál se nenašel (smazaný, archivovaný nebo z jiného zápisu) — porovnejte s ostatními fakturami dodavatele.']
  const vety: string[] = []
  // Databáze nepustí „je" u posledního dokladu (app.faktura_zbyva_doklad).
  if (stavDuplicity(original) === 'je') {
    vety.push('Originál už je sám potvrzený jako duplicita — jeden z dokladů téhle faktury musí zůstat.'
      + (original.is_archived ? ' Je v archivu, rozhodnout o něm jinak jde až po Obnovit.' : ''))
  }
  if (menaNeboCzk(kopie.currency) !== menaNeboCzk(original.currency)) vety.push('Jiná měna.')
  else if (kopie.castka_haleru !== original.castka_haleru) {
    vety.push(cisloKlic(kopie.invoice_number) !== null && cisloKlic(kopie.invoice_number) === cisloKlic(original.invoice_number)
      ? 'Stejné číslo, jiná částka — může jít o dobropis nebo opravný doklad, ne o duplicitu.'
      : 'Jiná částka.')
  }
  if (cisloKlic(kopie.invoice_number) !== cisloKlic(original.invoice_number)) vety.push('Jiné číslo faktury.')
  if ((kopie.issue_date ?? null) !== (original.issue_date ?? null)) vety.push('Jiné datum vystavení.')
  if ((kopie.supplier ?? '').trim() !== (original.supplier ?? '').trim()) vety.push('Jinak zapsaný dodavatel.')
  return vety
}

/**
 * Skupiny „originál + kopie". Kopie = faktura, kterou jedna definice
 * označí za duplicitu ('mozna' nebo 'je'); originál podle odkazu
 * z rozhodnutí, u starých řádků (předpona bez odkazu) nejstarší faktura
 * se stejným textem dodavatele a číslem, která sama duplicitou není
 * (stejně jako stará spoušť). `rozhodnuti` = lib/faktury-duplicity-db.ts
 * (null = migrace ještě není — skupiny jen podle čísla).
 * Pořadí: nejdřív skupiny s kopií čekající na rozhodnutí, uvnitř podle
 * přijetí originálu.
 */
export function seskupitDuplicity(
  duplicity: readonly Faktura[],
  kandidati: readonly Faktura[],
  rozhodnuti: ReadonlyMap<string, RozhodnutiFaktury> | null,
): SkupinaDuplicit[] {
  const vse = new Map<string, Faktura>()
  for (const f of kandidati) vse.set(f.id, f)
  for (const f of duplicity) vse.set(f.id, f)

  const sRozhodnutim = (f: Faktura): Faktura => {
    const r = rozhodnuti?.get(f.id)
    return r ? { ...f, duplicita_rozhodnuti: r.rozhodnuti } : f
  }

  const skupiny = new Map<string, SkupinaDuplicit>()
  for (const surova of duplicity) {
    const f = sRozhodnutim(surova)
    const stav = stavDuplicity(f)
    if (stav === null) continue
    const r = rozhodnuti?.get(f.id) ?? null
    let original: Faktura | null = null
    if (r?.original && r.original !== f.id) original = vse.get(r.original) ?? null
    if (!original && !r?.original) {
      const klic = cisloKlic(f.invoice_number)
      if (klic !== null) {
        original = [...vse.values()]
          .filter((k) => k.id !== f.id && (k.supplier ?? '') === (f.supplier ?? '')
            && cisloKlic(k.invoice_number) === klic && stavDuplicity(sRozhodnutim(k)) === null)
          .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id))[0] ?? null
      }
    }
    const klicSkupiny = original ? original.id : `bez-originalu:${f.id}`
    let s = skupiny.get(klicSkupiny)
    if (!s) {
      s = { klic: klicSkupiny, original, kopie: [] }
      skupiny.set(klicSkupiny, s)
    }
    const upozorneni = rozdilyOdOriginalu(f, original ? sRozhodnutim(original) : null)
    // Originál, o kterém člověk řekl „není duplicita": může to být jiná
    // faktura se stejnými údaji — důvod musí být vidět, než kopii potvrdí.
    const rOriginalu = original ? rozhodnuti?.get(original.id) : null
    if (stav === 'mozna' && rOriginalu?.rozhodnuti === 'neni') {
      upozorneni.push(`U originálu jste zvolili „Není duplicita"${rOriginalu.vysvetleni ? ` (${rOriginalu.vysvetleni})` : ''} — „Je duplicita" tady potvrďte, jen když je tohle jeho kopie.`)
    }
    s.kopie.push({ faktura: f, stav, shoda: r?.shoda ?? null, vysvetleni: r?.vysvetleni ?? null, upozorneni })
  }

  const cekaNaRozhodnuti = (s: SkupinaDuplicit) => s.kopie.some((k) => k.stav === 'mozna')
  return [...skupiny.values()].sort((a, b) =>
    Number(cekaNaRozhodnuti(b)) - Number(cekaNaRozhodnuti(a))
    || (a.original?.received_at ?? a.kopie[0]?.faktura.received_at ?? '').localeCompare(b.original?.received_at ?? b.kopie[0]?.faktura.received_at ?? '')
    || a.klic.localeCompare(b.klic))
}

/**
 * Věta pod „Otevřeno k úhradě" a „Po splatnosti": „navíc možné duplicity
 * 1 200 Kč (2), upomínky 300 Kč (1)" — možné duplicity a upomínky se do
 * součtu nepočítají, ale nesmí zmizet. Nic navíc → null.
 */
export function vetaNavic(
  rozpad: Pick<RozpadOtevrenych<unknown>, 'mozna_duplicita' | 'upominka'>,
  format: (castka: number, mena: string) => string,
): string | null {
  const castky = (c: readonly CastkaOtevrenych[]) => c.map((x) => format(x.castkaHaleru / 100, x.mena)).join(' · ')
  const casti: string[] = []
  const d = rozpad.mozna_duplicita
  const u = rozpad.upominka
  if (d.faktury.length > 0) casti.push(`možné duplicity ${castky(d.castky)} (${d.faktury.length})`)
  if (u.faktury.length > 0) casti.push(`upomínky ${castky(u.castky)} (${u.faktury.length})`)
  return casti.length > 0 ? `navíc ${casti.join(', ')}` : null
}

/**
 * Počítá se faktura do měsíčních nákladů v Přehledech (podle duplicity)?
 * Potvrzená duplicita („je") ne, možná ano. Když se rozhodnutí nepodařilo
 * načíst, potvrzená vypadá jako možná (příznak mají obě) — pak se
 * nepočítá žádná označená, ať se potvrzená kopie nezapočítá podruhé.
 */
export function doNakladuPrehledu(f: FakturaDuplicity, rozhodnutiNactena: boolean): boolean {
  const stav = stavDuplicity(f)
  return rozhodnutiNactena ? stav !== 'je' : stav === null
}

/** Součty po měnách jako text (CZK první, nikdy dohromady); prázdné = 0 Kč. */
export function castkyOtevrenychTextem(castky: readonly CastkaOtevrenych[], format: (castka: number, mena: string) => string): string {
  if (castky.length === 0) return format(0, 'CZK')
  return castky.map((c) => format(c.castkaHaleru / 100, c.mena)).join(' · ')
}
