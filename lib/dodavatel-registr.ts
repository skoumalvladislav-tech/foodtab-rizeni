/**
 * Registr dodavatelů (Finance Fáze 0, krok 6) — čisté funkce pro obrazovky
 * Faktur. Bez `server-only` — testuje scripts/finance-dodavatele.test.mjs.
 *
 * Registr = Kontakty (dodavatel = kontakt s „je dodavatel"). Faktura na
 * něj odkazuje sloupcem dodavatel_id; text dodavatele z dokladu se nikdy
 * nepřepisuje. Odkaz vzniká jen potvrzením návrhu sloučení (člověk) nebo
 * při vložení faktury podle názvu, který už člověk potvrdil (alias) —
 * rozhoduje databáze (migrace 20261124100000_registr_dodavatelu.sql).
 *
 * Karty dodavatelů a žebříčky ve Fakturách seskupují:
 *   * podle dodavatele z registru, když ho faktura má;
 *   * jinak podle přesného textu názvu (jako dřív).
 * Měny se nikdy nesčítají (prázdná měna = CZK) a do součtu karty se
 * nepočítají duplicity, upomínky, „Ke schválení" ani „Odmítnuto" —
 * stejný výčet jako přehled nákladů (app.naklady_oddil, krok 5).
 */

import { normalizovatIcoDodavatele, normalizovatNazevDodavatele } from './dodavatel-normalizace.ts'
import {
  dniPoSplatnosti,
  jeNezaplacena,
  PREDPONA_UPOMINKY,
  potrebujeKontrolu,
  STAV_KE_SCHVALENI,
  STAV_ODMITNUTO,
  stavDuplicity,
  type Faktura,
} from './faktury-types.ts'
import { menaNeboCzk } from './finance-naklady-kategorie.ts'
import { pocet } from './sklonovani.ts'

export const MENA_ZAKLADNI = 'CZK'

/** Nejvíc názvů v jednom potvrzení (CHECK dodavatel_slouceni.nazvy). */
export const NAZVU_NAJEDNOU = 500

/** Nejdelší alias (CHECK dodavatel_aliasy.alias). */
export const DELKA_ALIASU = 300

/** Nejdelší název nového dodavatele (kontrola v app.potvrdit_slouceni_dodavatelu). */
export const DELKA_NAZVU_DODAVATELE = 200

/**
 * Skupina faktury v návrzích sloučení — TATÁŽ definice jako
 * app.registr_skupina (shodu hlídá test nad příklady PRIKLADY_SKUPIN ze
 * scénáře krok116):
 *   'ico:12345678'  platné IČO, které není IČO firmy;
 *   'nazev:…'       jinak normalizovaný název (bez IČO, neplatné IČO,
 *                   IČO firmy);
 *   null            ani jedno.
 * `vlastniIco` = normalizované IČO firmy (vlastniIcoFirmy), neplatné = null.
 */
export function skupinaRegistru(
  vlastniIco: string | null,
  ico: string | null | undefined,
  nazev: string | null | undefined,
): string | null {
  const i = normalizovatIcoDodavatele(ico)
  if (i !== null && i !== vlastniIco) return `ico:${i}`
  const n = normalizovatNazevDodavatele(nazev)
  return n === null ? null : `nazev:${n}`
}

/** Tvar skupiny, který přijme potvrzení (IČO s platnou číslicí, nebo normalizovaný název). */
export function jePlatnaSkupina(skupina: string | null | undefined): boolean {
  if (typeof skupina !== 'string') return false
  if (skupina.startsWith('ico:')) return normalizovatIcoDodavatele(skupina.slice(4)) === skupina.slice(4)
  if (skupina.startsWith('nazev:')) {
    const n = skupina.slice(6)
    return n.length <= DELKA_ALIASU && normalizovatNazevDodavatele(n) === n
  }
  return false
}

/**
 * Vybrané názvy z formuláře návrhu: každý prázdný (doklady bez čitelného
 * názvu) nebo už normalizovaný; bez opakování. `null` = neplatný vstup
 * (podvržený formulář) — databáze by ho stejně odmítla.
 */
export function vybraneNazvy(hodnoty: readonly unknown[]): string[] | null {
  const vysledek: string[] = []
  for (const h of hodnoty) {
    if (typeof h !== 'string') return null
    if (h !== '' && (h.length > DELKA_ALIASU || normalizovatNazevDodavatele(h) !== h)) return null
    if (!vysledek.includes(h)) vysledek.push(h)
  }
  if (vysledek.length > NAZVU_NAJEDNOU) return null
  return vysledek
}

/* ------------------------------------------------------------ karty */

export type FakturaKarty = Pick<
  Faktura,
  'id' | 'supplier' | 'supplier_ico' | 'castka_haleru' | 'currency' | 'status' | 'is_duplicate' | 'received_at' | 'needs_review' | 'due_date'
  | 'duplicita_rozhodnuti'
> & {
  /** Dodavatel v registru (faktury.dodavatel_id), když ho faktura má. */
  supplier_id?: string | null
  is_archived?: boolean
}

export type DodavatelRegistru = { id: string; nazev: string; ico: string | null }

export type CastkaVMene = { mena: string; castkaHaleru: number }

export type KartaDodavatele = {
  /** 'id:<uuid>' (registr) nebo 'text:<název z dokladu>'. */
  klic: string
  dodavatelId: string | null
  jmeno: string
  ico: string | null
  /** Součty započtených faktur po měnách (haléře), CZK první — nikdy dohromady. */
  castky: CastkaVMene[]
  /** Započtené faktury. */
  pocet: number
  /** Doklady dodavatele, které se do karty nepočítají (duplicity, upomínky, Ke schválení, Odmítnuto). */
  vynechano: number
  keKontrole: number
  nezaplaceno: number
  poSplatnosti: number
  /** Nejstarší a nejnovější přijetí ZAPOČTENÉ faktury (ISO) — popisek období. */
  od: string | null
  do: string | null
  /** Kolik různých zápisů názvu z dokladů karta drží. */
  zapisuNazvu: number
}

/** Klíč karty: dodavatel z registru, jinak přesný text názvu; bez obojího null. */
export function klicKarty(f: Pick<FakturaKarty, 'supplier' | 'supplier_id'>): string | null {
  if (f.supplier_id) return `id:${f.supplier_id}`
  if (f.supplier) return `text:${f.supplier}`
  return null
}

/**
 * Měna pro součty: prázdná = CZK (živé tvary mají mena ''), velká písmena
 * — jako app.mena_nebo_czk v návrzích sloučení, ať karta i návrh sečtou
 * „czk" a „CZK" do jedné měny.
 */
export function menaFaktury(mena: string | null | undefined): string {
  return menaNeboCzk(mena)
}

/**
 * Počítá se faktura do karty dodavatele? Ne: archiv, duplicita — možná
 * i potvrzená, podle jedné definice (stavDuplicity v lib/faktury-types.ts:
 * příznak, předpona stavu „Duplicitní…", rozhodnutí; „Není duplicita" se
 * počítá) —, upomínka („Upomínka…"), „Ke schválení", „Odmítnuto". Doklad
 * ke kontrole se počítá (je to faktura, jen čeká na ruční kontrolu)
 * a karta ho ukáže štítkem.
 */
export function pocitaSeDoKarty(f: Pick<FakturaKarty, 'status' | 'is_duplicate' | 'is_archived' | 'duplicita_rozhodnuti'>): boolean {
  if (f.is_archived === true || stavDuplicity(f) !== null) return false
  const stav = (f.status ?? '').trim()
  if (stav === STAV_KE_SCHVALENI || stav === STAV_ODMITNUTO) return false
  if (stav.toLocaleLowerCase('cs').startsWith(PREDPONA_UPOMINKY.toLocaleLowerCase('cs'))) return false
  return true
}

function pridatCastku(castky: Map<string, number>, mena: string, halere: number) {
  castky.set(mena, (castky.get(mena) ?? 0) + (Number.isFinite(halere) ? halere : 0))
}

/** Součty po měnách: CZK první, pak abecedně. */
export function seraditCastky(castky: Map<string, number>): CastkaVMene[] {
  return [...castky.entries()]
    .map(([mena, castkaHaleru]) => ({ mena, castkaHaleru }))
    .sort((a, b) => (a.mena === MENA_ZAKLADNI ? -1 : b.mena === MENA_ZAKLADNI ? 1 : a.mena.localeCompare(b.mena)))
}

/** Součet v CZK (pro řazení karet) — jiné měny se nepřepočítávají. */
export function castkaCzk(castky: readonly CastkaVMene[]): number {
  return castky.find((c) => c.mena === MENA_ZAKLADNI)?.castkaHaleru ?? 0
}

/**
 * Karty dodavatelů z faktur. `registr` = dodavatelé z Kontaktů podle id
 * (jméno a IČO karty); když tam dodavatel chybí (nevidí ho, nebo se
 * nepodařilo načíst), jméno se vezme z nejčastějšího názvu na dokladech.
 * Pořadí: součet v CZK, pak počet, pak jméno.
 */
export function seskupitPodleDodavatele(
  faktury: readonly FakturaKarty[],
  registr: ReadonlyMap<string, DodavatelRegistru> = new Map(),
): KartaDodavatele[] {
  type Rozpracovana = KartaDodavatele & { mapaCastek: Map<string, number>; nazvy: Map<string, number> }
  const karty = new Map<string, Rozpracovana>()
  for (const f of faktury) {
    const klic = klicKarty(f)
    if (!klic) continue
    let k = karty.get(klic)
    if (!k) {
      const r = f.supplier_id ? registr.get(f.supplier_id) : undefined
      k = {
        klic,
        dodavatelId: f.supplier_id ?? null,
        jmeno: r?.nazev ?? f.supplier ?? '',
        ico: r ? r.ico : null,
        castky: [],
        pocet: 0,
        vynechano: 0,
        keKontrole: 0,
        nezaplaceno: 0,
        poSplatnosti: 0,
        od: null,
        do: null,
        zapisuNazvu: 0,
        mapaCastek: new Map(),
        nazvy: new Map(),
      }
      karty.set(klic, k)
    }
    if (f.supplier) k.nazvy.set(f.supplier, (k.nazvy.get(f.supplier) ?? 0) + 1)
    if (!k.ico && f.supplier_ico && !(f.supplier_id && registr.has(f.supplier_id))) k.ico = f.supplier_ico
    if (!pocitaSeDoKarty(f)) {
      k.vynechano += 1
      continue
    }
    k.pocet += 1
    pridatCastku(k.mapaCastek, menaFaktury(f.currency), Number(f.castka_haleru ?? 0))
    if (potrebujeKontrolu(f)) k.keKontrole += 1
    if (jeNezaplacena(f)) {
      k.nezaplaceno += 1
      if (dniPoSplatnosti(f.due_date) > 0) k.poSplatnosti += 1
    }
    if (f.received_at) {
      if (k.od === null || f.received_at < k.od) k.od = f.received_at
      if (k.do === null || f.received_at > k.do) k.do = f.received_at
    }
  }
  const vysledek: KartaDodavatele[] = []
  for (const k of karty.values()) {
    const { mapaCastek, nazvy, ...karta } = k
    karta.castky = seraditCastky(mapaCastek)
    karta.zapisuNazvu = nazvy.size
    if (karta.dodavatelId && !registr.has(karta.dodavatelId)) {
      // Dodavatel z registru, který obrazovka nenačetla: nejčastější zápis.
      karta.jmeno = [...nazvy.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? karta.jmeno
    }
    vysledek.push(karta)
  }
  return vysledek.sort(
    (a, b) => castkaCzk(b.castky) - castkaCzk(a.castky) || b.pocet - a.pocet || a.jmeno.localeCompare(b.jmeno, 'cs'),
  )
}

const DEN = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'Europe/Prague' })

/** Datum přijetí (okamžik) jako den v Praze — „3. 1. 2026". */
export function denPrijeti(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return DEN.format(d)
}

/**
 * Popisek období karty — přesně podle započtených faktur (dřív stálo
 * „Od 1. 1. 2026" nad součtem všech nearchivovaných faktur).
 */
export function popisObdobi(od: string | null, do_: string | null): string {
  const a = denPrijeti(od)
  const b = denPrijeti(do_)
  if (!a || !b) return 'Žádná započtená faktura'
  return a === b ? `Přijato ${a}` : `Přijato ${a} – ${b}`
}

/** Součty po měnách jako text: „12 300,00 Kč · 50,00 €" — nikdy dohromady. */
export function castkyTextem(castky: readonly CastkaVMene[], format: (castka: number, mena: string) => string): string {
  if (castky.length === 0) return format(0, MENA_ZAKLADNI)
  return castky.map((c) => format(c.castkaHaleru / 100, c.mena)).join(' · ')
}

/**
 * Seznam faktur dodavatele: podle registru, jinak podle textu (jako dřív).
 * ROZHODNOUT (otázka 204): karta „jen podle textu" vede na seznam VŠECH
 * faktur s tím textem — i těch, které už patří dodavateli z registru
 * (jsou na jeho kartě). Počet v seznamu pak může být vyšší než na kartě.
 * Kdyby měl seznam ukázat jen nepřiřazené, přibude filtr
 * `dodavatel_id is null` (jen když je migrace kroku 6 nasazená).
 */
export function odkazNaFakturyDodavatele(rozsah: string, karta: Pick<KartaDodavatele, 'dodavatelId' | 'jmeno'>): string {
  const zaklad = `/${rozsah}/finance/faktury/seznam`
  if (karta.dodavatelId) return `${zaklad}?dodavatel_id=${encodeURIComponent(karta.dodavatelId)}`
  return `${zaklad}?dodavatel=${encodeURIComponent(karta.jmeno)}`
}

/* ----------------------------------------------------------- návrhy */

export type NazevNavrhu = {
  /** Normalizovaný název ('' = doklady bez čitelného názvu). */
  alias: string
  /** Nejčastější zápis z dokladů. */
  nazev: string
  pocet: number
  castkaCzk: number
  /** Název už patří cíli skupiny. */
  znamy: boolean
  /**
   * Název patří JINÉMU kontaktu — upozornění, nepředvybírá se. Jméno
   * dodavatele; '' = kontakt, který už není dodavatel (jeho jméno databáze
   * čtenáři Faktur neukáže).
   */
  jinyDodavatel: string | null
}

/** Dodavatel, který ke skupině patří (app.registr_kandidati_skupiny). */
export type KandidatNavrhu = { id: string; nazev: string }

export type NavrhSlouceni = {
  skupina: string | null
  ico: string | null
  /** Jistý cíl skupiny (app.registr_cil_skupiny); null = jistý cíl není. */
  kontaktId: string | null
  kontaktNazev: string | null
  pocet: number
  castkaCzk: number
  jineMeny: CastkaVMene[]
  icoSporne: boolean
  icoVlastni: boolean
  nazvy: NazevNavrhu[]
  /** Dodavatelé, kteří ke skupině patří — nabídka, když rozhoduje člověk. */
  kandidati: KandidatNavrhu[]
  /**
   * Rozhoduje člověk (app.registr_rozhoduje_clovek): sporné IČO, nebo víc
   * dodavatelů bez jistého cíle. Obrazovka nic nepředvybere a potvrzení
   * bez výběru databáze odmítne.
   */
  volba: boolean
}

const VZOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function cislo(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}

function text(v: unknown): string | null {
  return typeof v === 'string' ? v : null
}

/** Řádky RPC public.navrhy_slouceni_dodavatelu → tvar obrazovky (bigint může přijít jako text). */
export function naNavrhy(radky: readonly unknown[] | null | undefined): NavrhSlouceni[] {
  const vysledek: NavrhSlouceni[] = []
  for (const r of radky ?? []) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const meny = o.jine_meny && typeof o.jine_meny === 'object' ? (o.jine_meny as Record<string, unknown>) : {}
    const nazvy = Array.isArray(o.nazvy) ? o.nazvy : []
    const kandidati = Array.isArray(o.kandidati) ? o.kandidati : []
    vysledek.push({
      skupina: text(o.skupina),
      ico: text(o.ico),
      kontaktId: text(o.kontakt_id),
      kontaktNazev: text(o.kontakt_nazev),
      pocet: cislo(o.pocet),
      castkaCzk: cislo(o.castka_czk),
      jineMeny: seraditCastky(new Map(Object.entries(meny).map(([m, c]) => [m, cislo(c)]))),
      icoSporne: o.ico_sporne === true,
      icoVlastni: o.ico_vlastni === true,
      nazvy: nazvy
        .filter((n): n is Record<string, unknown> => !!n && typeof n === 'object')
        .map((n) => ({
          alias: text(n.alias) ?? '',
          nazev: text(n.nazev) ?? '',
          pocet: cislo(n.pocet),
          castkaCzk: cislo(n.castka_czk),
          znamy: n.znamy === true,
          jinyDodavatel: text(n.jiny_dodavatel),
        })),
      kandidati: kandidati
        .filter((k): k is Record<string, unknown> => !!k && typeof k === 'object')
        .map((k) => ({ id: text(k.id) ?? '', nazev: text(k.nazev) ?? '' }))
        .filter((k) => VZOR_UUID.test(k.id)),
      volba: o.volba === true,
    })
  }
  return vysledek
}

/** Hodnota volby „nový dodavatel" ve formuláři návrhu (pole komu). */
export const KOMU_NOVY = 'novy'

/**
 * Co člověk ve formuláři návrhu vybral (pole `komu`): dodavatele
 * z Kontaktů (id → p_kontakt), nebo nového dodavatele (p_novy s názvem).
 * Formulář posílá `komu` VŽDY — i jistý cíl a i „založit nového", kde
 * jiná možnost není — ať databáze přiřadí přesně tam, kam stránka
 * ukazovala, a zastaralou stránku odmítne.
 */
export function volbaDodavatele(
  komu: unknown,
  nazevNoveho: unknown,
): { kontakt: string; novy: null } | { kontakt: null; novy: string } | { chyba: string } {
  if (typeof komu !== 'string' || komu === '') {
    return { chyba: 'Vyberte, ke kterému dodavateli faktury patří, nebo založte nového.' }
  }
  if (komu === KOMU_NOVY) {
    const nazev = typeof nazevNoveho === 'string' ? nazevNoveho.trim() : ''
    if (nazev === '') return { chyba: 'Vyplňte název nového dodavatele.' }
    if (nazev.length > DELKA_NAZVU_DODAVATELE) {
      return { chyba: `Název nového dodavatele může mít nejvýš ${DELKA_NAZVU_DODAVATELE} znaků.` }
    }
    return { kontakt: null, novy: nazev }
  }
  if (!VZOR_UUID.test(komu)) return { chyba: 'Neplatný výběr dodavatele.' }
  return { kontakt: komu.toLowerCase(), novy: null }
}

/**
 * Nadpis karty návrhu. Kde rozhoduje člověk, NE jméno dodavatele (to by
 * ho předvybíralo) — nejčastější zápis z dokladů.
 */
export function jmenoNavrhu(navrh: Pick<NavrhSlouceni, 'volba' | 'kontaktNazev' | 'nazvy'>): string {
  const zDokladu = navrhJmena(navrh) || 'Doklady bez čitelného názvu'
  return navrh.volba ? zDokladu : navrh.kontaktNazev ?? zDokladu
}

/** Řádek pod nadpisem karty: kam se faktury přiřadí, nebo že vybírá člověk. */
export function popisCileNavrhu(navrh: Pick<NavrhSlouceni, 'volba' | 'kontaktId' | 'kontaktNazev' | 'kandidati'>): string {
  if (navrh.volba) {
    const jmena = navrh.kandidati.map((k) => `„${k.nazev}“`).join(', ')
    return `Na výběr: ${jmena ? `${jmena}, nebo nový dodavatel` : 'nový dodavatel'}. Nic není předvybrané — vyberte, ke kterému dodavateli faktury patří.`
  }
  if (navrh.kontaktId) return `Přiřadí se k dodavateli „${navrh.kontaktNazev ?? ''}“, který už v Kontaktech je.`
  return 'V Kontaktech vznikne nový dodavatel.'
}

/**
 * Je název v návrhu předvybraný? Ne u sporného IČO (pod ním je víc
 * různých dodavatelů — vybírá člověk) a ne u názvu, který patří jinému
 * dodavateli. Jinak ano.
 */
export function predvybranyNazev(navrh: Pick<NavrhSlouceni, 'icoSporne'>, nazev: Pick<NazevNavrhu, 'jinyDodavatel'>): boolean {
  return !navrh.icoSporne && nazev.jinyDodavatel === null
}

/** Návrh jména nového dodavatele: nejčastější zápis nejčastějšího názvu. */
export function navrhJmena(navrh: Pick<NavrhSlouceni, 'nazvy'>): string {
  const n = navrh.nazvy.find((x) => x.nazev.trim() !== '')
  return (n?.nazev ?? '').trim().slice(0, DELKA_NAZVU_DODAVATELE)
}

/** „Jeden název patří", „3 názvy patří", „5 názvů patří". */
function nazvyPatri(n: number): string {
  return n === 1 ? 'Jeden název patří' : `${pocet(n, 'název', 'názvy', 'názvů')} patří`
}

/** Upozornění k návrhu (obrazovka je ukáže nahlas). */
export function upozorneniNavrhu(navrh: Pick<NavrhSlouceni, 'icoSporne' | 'icoVlastni' | 'ico' | 'nazvy'>): string[] {
  const u: string[] = []
  if (navrh.icoSporne) {
    u.push(`Pod ${navrh.ico ? `IČO ${navrh.ico}` : 'tímto IČO'} jsou různé názvy — zkontrolujte, že jde opravdu o jednoho dodavatele. Nic není předvybrané.`)
  }
  if (navrh.icoVlastni) {
    u.push('Na některých dokladech je IČO vaší firmy — dodavatel se pozná jen podle názvu, IČO se do registru nezapíše.')
  }
  const cizi = navrh.nazvy.filter((n) => n.jinyDodavatel !== null && n.jinyDodavatel !== '')
  if (cizi.length > 0) {
    u.push(`${nazvyPatri(cizi.length)} jinému dodavateli — sloučí se jen faktury, jeho název zůstane u něj.`)
  }
  const nedodavatel = navrh.nazvy.filter((n) => n.jinyDodavatel === '')
  if (nedodavatel.length > 0) {
    u.push(`${nazvyPatri(nedodavatel.length)} kontaktu, který už není dodavatel — sloučí se jen faktury, název zůstane u toho kontaktu.`)
  }
  return u
}

/**
 * Hláška po potvrzení návrhu — jmenuje dodavatele, ke kterému se faktury
 * přiřadily (obrazovka ho dohledá podle id sloučení). Bez jména obecná.
 */
export function hlaskaPotvrzeniSlouceni(dodavatel: string | null, zalozen: boolean): string {
  const komu = dodavatel && dodavatel.trim() !== ''
    ? `dodavateli „${dodavatel.trim()}“${zalozen ? ', kterého sloučení právě založilo v Kontaktech' : ''}`
    : 'dodavateli v registru'
  return `Faktury jsou přiřazené ${komu}. Sloučení jde vrátit dole na stránce.`
}

/**
 * Kontakty bez platného IČO firmy v nastavení: spoušť v databázi IČO vaší
 * firmy u dodavatele odmítne jen tehdy, když ho zná. Bez něj projde — a AI
 * ho občas přečte z faktury místo dodavatelova. `null` = IČO firmy platí.
 */
export function upozorneniKontaktuNaIcoFirmy(icoZNastaveni: string | null | undefined): string | null {
  if (normalizovatIcoDodavatele(icoZNastaveni)) return null
  const vyplneno = typeof icoZNastaveni === 'string' && icoZNastaveni.trim() !== ''
  return `${vyplneno ? 'IČO firmy v nastavení je neplatné (neprojde kontrolní číslicí)' : 'Firma nemá v nastavení vyplněné IČO'}`
    + ' — Kontakty proto nepoznají, když u dodavatele zapíšete IČO vaší firmy. Na fakturách ho AI občas přečte'
    + ' místo dodavatelova; IČO dodavatele opisujte z jeho údajů, ne z faktury.'
}

/**
 * Dodavatelé (aktivní, s rolí dodavatele), kteří mají v Kontaktech IČO
 * vaší firmy — zapsané dřív, než bylo IČO firmy v nastavení platné, nebo
 * před jeho změnou. Databáze jim faktury podle IČO nepřiřadí, jen o nich
 * nikdo neví. Neplatné IČO firmy = nikdo (porovnat není s čím).
 */
export function dodavateleSIcemFirmy<T extends { nazev: string; ico: string | null; je_dodavatel: boolean }>(
  kontakty: readonly T[],
  icoZNastaveni: string | null | undefined,
): T[] {
  const vlastni = normalizovatIcoDodavatele(icoZNastaveni)
  if (vlastni === null) return []
  return kontakty.filter((k) => k.je_dodavatel && normalizovatIcoDodavatele(k.ico) === vlastni)
}

/** Upozornění na dodavatele s IČO vaší firmy; `null` = žádný. */
export function upozorneniDodavateluSIcemFirmy(nazvy: readonly string[]): string | null {
  if (nazvy.length === 0) return null
  const jmena = nazvy.map((n) => `„${n}“`).join(', ')
  const jeden = nazvy.length === 1
  return `${jeden ? `Dodavatel ${jmena} má` : `Dodavatelé ${jmena} mají`} v Kontaktech IČO vaší firmy`
    + ` — nejspíš je omylem opsané z faktury. Faktury s tímto IČO se ${jeden ? 'k němu' : 'k nim'} samy nepřiřadí.`
    + ' Opravit IČO u kontaktu tady zatím nejde.'
}

/**
 * Výchozí kategorie z kroku 5 pro skupinu (dodavatel_kategorie podle
 * klíče): klíč skupiny a klíče jejích názvů ('nazev:…'). Registr je
 * nepřebírá — jen ukáže, co je potvrzené. Různé kategorie = konflikt.
 */
export function vychoziKategorieSkupiny(
  navrh: Pick<NavrhSlouceni, 'skupina' | 'nazvy'>,
  vychozi: ReadonlyMap<string, string>,
): { kategorie: string | null; konflikt: boolean } {
  const klice = new Set<string>()
  if (navrh.skupina) klice.add(navrh.skupina)
  for (const n of navrh.nazvy) if (n.alias !== '') klice.add(`nazev:${n.alias}`)
  const nalezene = new Set<string>()
  for (const k of klice) {
    const v = vychozi.get(k)
    if (v) nalezene.add(v)
  }
  if (nalezene.size === 1) return { kategorie: [...nalezene][0], konflikt: false }
  return { kategorie: null, konflikt: nalezene.size > 1 }
}
