/**
 * Změna rezervace, kterou má obsluha udělat v Choice (migrace
 * 20261202100000, tabulka rezervace_zmeny_zdroje).
 *
 * Choice změnu rezervace přes rozhraní neumí (jen potvrdit a zrušit).
 * Foodtab ji proto pošle obsluze, která je v práci, a ta ji udělá na
 * tabletu. Tady je to, co z odpovědi databáze (`rezervace_zmena_zdroje`)
 * kreslí stránka změny a rámeček v detailu rezervace: řádky „v Choice
 * teď → změnit na“, popis vyřízení.
 *
 * Čistá funkce bez Reactu a databáze — test: scripts/rezervace-zmena.test.mjs.
 *
 * KONTAKT. Telefon a e-mail databáze pošle jen tomu, kdo je smí vidět
 * (zapisuje rezervace nebo je obsluha s právem); čtenář dostane `null`.
 * Tady se `null` ukáže jako „skryté“ — nikdy jako „nic“, to by lhalo.
 */

import { CO_ZMENIT_VE_ZDROJI, denZkraceny, vZdroji } from './upozorneni-text.ts'

export type StavZmenyVeZdroji = 'ceka' | 'hotovo' | 'zruseno'
export type VyrizeniZmeny = 'nacteno' | 'rucne' | 'odvolano' | 'zrusena_ve_zdroji'

export type ZmenaVeZdroji = {
  id: string
  rezervaceId: string
  /** Pobočka změny — podle ní se ověřuje právo, ne podle adresy. */
  branchId: string
  pobocka: string
  pobockaSlug: string
  zona: string
  den: string
  poskytovatel: string | null
  cislo: string
  stav: StavZmenyVeZdroji
  vyrizenoJak: VyrizeniZmeny | null
  zmeny: Record<string, unknown>
  puvodni: Record<string, unknown>
  aktualni: Record<string, unknown>
  splneno: Record<string, boolean>
  zadal: string | null
  zadanoKdy: string
  vyridil: string | null
  vyrizenoKdy: string | null
  /** Smí vidět kontakt (jinak je telefon a e-mail `null`). */
  kontakt: boolean
  smiHotovo: boolean
  smiOdvolat: boolean
  /** Smí otevřít detail rezervace (čte nebo zapisuje rezervace). */
  cteRezervace: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/
const DEN = /^\d{4}-\d{2}-\d{2}$/

const objekt = (x: unknown): Record<string, unknown> =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {}
const textNeboNull = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x : null)

/**
 * Odpověď `rezervace_zmena_zdroje` → typ pro obrazovku. NULL, když chybí
 * nebo nemá tvar (id, rezervace, pobočka, slug a stav musí sedět) — obrazovka
 * pak řekne „změna tu není“, nic si nedomýšlí.
 */
export function precistZmenu(x: unknown): ZmenaVeZdroji | null {
  const o = objekt(x)
  const stav = o.stav
  if (!UUID.test(String(o.id ?? '')) || !UUID.test(String(o.rezervace_id ?? '')) || !UUID.test(String(o.branch_id ?? ''))) return null
  if (!SLUG.test(String(o.pobocka_slug ?? '')) || !DEN.test(String(o.den ?? ''))) return null
  if (stav !== 'ceka' && stav !== 'hotovo' && stav !== 'zruseno') return null

  const splneno: Record<string, boolean> = {}
  for (const [k, v] of Object.entries(objekt(o.splneno))) splneno[k] = v === true
  const jak = o.vyrizeno_jak
  return {
    id: String(o.id),
    rezervaceId: String(o.rezervace_id),
    branchId: String(o.branch_id),
    pobocka: typeof o.pobocka === 'string' ? o.pobocka : '',
    pobockaSlug: String(o.pobocka_slug),
    zona: typeof o.zona === 'string' && o.zona ? o.zona : 'Europe/Prague',
    den: String(o.den),
    poskytovatel: textNeboNull(o.poskytovatel),
    cislo: typeof o.cislo === 'string' ? o.cislo.trim() : '',
    stav,
    vyrizenoJak: jak === 'nacteno' || jak === 'rucne' || jak === 'odvolano' || jak === 'zrusena_ve_zdroji' ? jak : null,
    zmeny: objekt(o.zmeny),
    puvodni: objekt(o.puvodni),
    aktualni: objekt(o.aktualni),
    splneno,
    zadal: textNeboNull(o.zadal),
    zadanoKdy: typeof o.zadano_kdy === 'string' ? o.zadano_kdy : '',
    vyridil: textNeboNull(o.vyridil),
    vyrizenoKdy: textNeboNull(o.vyrizeno_kdy),
    kontakt: o.kontakt === true,
    smiHotovo: o.smi_hotovo === true,
    smiOdvolat: o.smi_odvolat === true,
    cteRezervace: o.cte_rezervace === true,
  }
}

/** Pořadí řádků — jak je obsluha v Choice najde shora dolů. */
const PORADI = ['datum', 'od', 'pocet_osob', 'jmeno_hosta', 'telefon', 'email'] as const

export type RadekZmeny = {
  klic: string
  nazev: string
  /** Jak je to v Choice podle Foodtabu teď (poslední načtení). */
  ted: string
  /** Na co to změnit. */
  na: string
  /** V Choice už to tak je (Foodtab to načetl). */
  hotovo: boolean
}

/** Hodnota údaje do věty. `null` u kontaktu = skryté, prázdné = „(prázdné)“. */
export function hodnotaUdaje(klic: string, hodnota: unknown): string {
  if (hodnota === null && (klic === 'telefon' || klic === 'email')) return 'skryté'
  if (hodnota === null || hodnota === undefined || hodnota === '') return '(prázdné)'
  if (klic === 'datum' && typeof hodnota === 'string' && DEN.test(hodnota)) return `${denZkraceny(hodnota)} ${hodnota.slice(0, 4)}`
  if (klic === 'pocet_osob') {
    const n = Number(hodnota)
    return Number.isFinite(n) ? `${n} ${n === 1 ? 'osoba' : n >= 2 && n <= 4 ? 'osoby' : 'osob'}` : String(hodnota)
  }
  return String(hodnota)
}

/**
 * Řádky „co změnit“ (bez zrušení a vzkazu — ty se kreslí zvlášť).
 * `ted` je to, co Foodtab z Choice načetl naposledy; když je ve změně
 * údaj, který se mezitím v Choice změnil jinak, obsluha to vidí.
 */
export function radkyZmeny(z: Pick<ZmenaVeZdroji, 'zmeny' | 'aktualni' | 'splneno'>): RadekZmeny[] {
  return PORADI.filter((k) => k in z.zmeny).map((k) => ({
    klic: k,
    nazev: CO_ZMENIT_VE_ZDROJI[k],
    ted: hodnotaUdaje(k, z.aktualni[k]),
    na: hodnotaUdaje(k, z.zmeny[k]),
    hotovo: z.splneno[k] === true,
  }))
}

export function rusiSe(z: Pick<ZmenaVeZdroji, 'zmeny'>): boolean {
  return z.zmeny.zrusit === true
}

export function vzkazZmeny(z: Pick<ZmenaVeZdroji, 'zmeny'>): string {
  return typeof z.zmeny.vzkaz === 'string' ? z.zmeny.vzkaz.trim() : ''
}

/** „Změnit v Choice“ / „Zrušit v Choice“ — nadpis rámečku i stránky. */
export function nadpisZmeny(z: Pick<ZmenaVeZdroji, 'zmeny' | 'poskytovatel'>): string {
  return `${rusiSe(z) ? 'Zrušit' : 'Změnit'} ${vZdroji(z.poskytovatel)}`
}

export type UdajeZeZdroje = {
  datum: string
  od: string
  pocet_osob: string
  jmeno_hosta: string
  telefon: string
  email: string
}

/**
 * Předvyplnění formuláře „Změnit v Choice“: hodnoty z Choice, přes ně
 * čekající změna. Kdo formulář jen otevře a odešle, pošle tedy tutéž
 * žádost (databáze ji pozná jako stejnou a znovu nic nepošle).
 *
 * Skrytý kontakt (`null` — tenhle formulář vidí jen ten, kdo kontakt
 * smí, ale pro jistotu) se nepředvyplní hodnotou ze změny: zůstane
 * hodnota ze zdroje, ať se odesláním nesmaže.
 */
export function hodnotyFormulareZmeny(
  zdroj: UdajeZeZdroje,
  cekajici: Pick<ZmenaVeZdroji, 'zmeny'> | null,
): UdajeZeZdroje & { zrusit: boolean; vzkaz: string } {
  const z = cekajici?.zmeny ?? {}
  const text = (klic: keyof UdajeZeZdroje): string => {
    const v = z[klic]
    if (typeof v === 'string') return v
    if (typeof v === 'number' && Number.isFinite(v)) return String(v)
    return zdroj[klic]
  }
  return {
    datum: text('datum'),
    od: text('od'),
    pocet_osob: text('pocet_osob'),
    jmeno_hosta: text('jmeno_hosta'),
    telefon: text('telefon'),
    email: text('email'),
    zrusit: z.zrusit === true,
    vzkaz: typeof z.vzkaz === 'string' ? z.vzkaz : '',
  }
}

export const NAZVY_STAVU_ZMENY: Record<StavZmenyVeZdroji, string> = {
  ceka: 'Čeká na obsluhu',
  hotovo: 'Hotovo',
  zruseno: 'Neplatí',
}

/**
 * Jak se změna vyřídila — věta pod rámečkem. `kdy` je už naformátovaný
 * okamžik (v pásmu pobočky, lib/cas.ts) — tahle funkce s hodinami nepočítá.
 */
export function popisVyrizeni(z: Pick<ZmenaVeZdroji, 'stav' | 'vyrizenoJak' | 'vyridil' | 'poskytovatel'>, kdy: string): string {
  const k = kdy ? ` ${kdy}` : ''
  const kde = vZdroji(z.poskytovatel)
  switch (z.vyrizenoJak) {
    case 'nacteno':
      return `Hotovo — Foodtab změnu načetl ${kde}${k}.`
    case 'rucne':
      return `Hotovo — ${z.vyridil ? `potvrdil(a) ${z.vyridil}` : 'potvrzeno tlačítkem'}${k}.`
    case 'odvolano':
      return `Žádost je odvolaná${z.vyridil ? ` (${z.vyridil})` : ''}${k}. Nic neměňte.`
    case 'zrusena_ve_zdroji':
      return `Rezervaci mezitím zrušili ${kde}${k} — změna už neplatí.`
    default:
      return z.stav === 'ceka' ? '' : 'Změna je uzavřená.'
  }
}
