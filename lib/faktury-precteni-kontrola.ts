/**
 * Kontrola nového přečtení faktury z fronty „ke kontrole" (Finance Fáze 0,
 * krok 8) — bez sítě a bez `server-only` (testuje se v CI).
 *
 * Výsledek je jen NÁVRH (public.faktury_navrhy_precteni): faktura se změní
 * až potvrzením člověka (app.potvrdit_navrh_precteni, stav nejvýš „Ke
 * schválení"). Návrh k potvrzení („navrh") vzniká jen tehdy, když nic
 * z níž uvedeného nesedí — jinak „ke_kontrole" s důvody a faktura zůstává
 * ve frontě.
 *
 * DŮVODY (návrh nejde potvrdit):
 *   * všechno, co hlásí kontrola příjmu (zkontrolovatVytezeni v
 *     lib/faktury-prijem-kontrola.ts — stejná pravidla jako při prvním
 *     čtení: neplatné IČO, částka, měna, datum, VS, účet, splatnost před
 *     vystavením, faktura na jinou firmu…) a důvody, které napsala AI;
 *   * druh dokladu není jistě faktura (dobropis, záloha, upomínka i nejistá
 *     faktura jdou k člověku);
 *   * chybí dodavatel (název i IČO) nebo částka není kladná;
 *   * IČO dodavatele = IČO vaší firmy (tenants.ico, jen platné);
 *   * rozpis DPH: sazby jen 0, 12 a 21 %, základ i DPH v celých haléřích,
 *     u sazby 0 bez DPH, součet základů a DPH = částka k úhradě ± 1 Kč
 *     (rozpisSedi — totéž pravidlo jako app.precteni_rozpis_sedi; shodu
 *     hlídají sdílené příklady PRIKLADY_ROZPISU ve scénáři krok118);
 *   * „celkem s DPH" se od částky k úhradě liší o víc než 1 Kč.
 *
 * POZNÁMKY (návrh jde potvrdit, člověk je uvidí):
 *   * chybí odběratel (ROZHODNOUT: (otázka 240) — při prvním příjmu je to důvod, ale
 *     doklad s ním přesto jde „Ke schválení", ne do ruční kontroly);
 *   * chybí datum vystavení, DUZP nebo splatnost (otázka 254);
 *   * účet dodavatele zatím neověřený schválenou fakturou (otázka 253);
 *   * sporné IČO — pod IČO je ve firmě víc různých dodavatelů (jen
 *     upozornění, k ničemu automatickému se nepoužije);
 *   * IČO firmy v nastavení chybí nebo je neplatné.
 *
 * Chybějící IČO dodavatele NENÍ důvod ani poznámka — kontroly IČO běží jen
 * nad vyplněným IČO.
 */

import { overitUcetDodavatele } from './faktury-prijem-jadro.ts'
import { platneIco, zkontrolovatVytezeni } from './faktury-prijem-kontrola.ts'
import type { VytezenyDoklad } from './faktury-prijem-typy.ts'
import { castkaNaHalere } from './faktury-prevod.ts'
import { upozorneniIcaFirmy } from './finance-kategorie-navrh.ts'

/** Řádek rozpisu DPH, jak ho vrátí AI (částky v jednotkách měny). */
export type RadekRozpisuAI = { sazbaProcent: number; zaklad: number; dph: number }

/** Řádek rozpisu v haléřích — tvar sloupce faktury_navrhy_precteni.rozpis_dph. */
export type RadekRozpisu = { sazba: number; zaklad: number; dph: number }

/** Co AI přečetla (lib/faktury-precteni-znovu.ts). */
export type PrecteniAI = {
  doklad: VytezenyDoklad
  rozpisDph: RadekRozpisuAI[]
  /** Celkem s DPH (před odečtením záloh), v jednotkách měny. */
  celkemSDph: number | null
}

/** Hodnoty návrhu — přesně klíče, které čte public.precteni_zapsat. */
export type HodnotyNavrhu = {
  typ_dokladu: string
  jistota_typu: string
  dodavatel: string | null
  dodavatel_ico: string | null
  odberatel: string | null
  odberatel_ico: string | null
  cislo_faktury: string | null
  variabilni_symbol: string | null
  castka_haleru: number | null
  mena: string | null
  datum_vystaveni: string | null
  duzp: string | null
  splatnost: string | null
  ucet_dodavatele: string | null
}

export type KontrolaPrecteni = {
  stav: 'navrh' | 'ke_kontrole'
  hodnoty: HodnotyNavrhu
  rozpis: RadekRozpisu[]
  duvody: string[]
  poznamky: string[]
}

export type KontextKontroly = {
  /** tenants.ico, jak je v nastavení (neplatné = prázdné + poznámka). */
  icoFirmy: string | null
  /** Dnešní datum RRRR-MM-DD (Praha). */
  dnes: string
  /** Účty z dřívějších schválených faktur téhož IČO (jako příjem). */
  uctyDodavatele(ico: string): Promise<string[]>
  /** Je IČO ve firmě sporné (víc různých názvů dodavatele, včetně tohoto)? */
  sporneIco(ico: string, nazev: string | null): Promise<boolean>
}

export const SAZBY_DPH: readonly number[] = [0, 12, 21]
/** Tolerance součtu a „celkem s DPH" — 1 Kč. */
export const TOLERANCE_HALERU = 100
export const MAX_RADKU_ROZPISU = 10

const POZNAMKA_ODBERATEL = 'Nepoznal jsem odběratele'

/**
 * Sedí rozpis DPH (v haléřích) s částkou k úhradě? Totéž pravidlo jako
 * app.precteni_rozpis_sedi v migraci 20261126100000 — cokoli jiného než
 * pole 1–10 řádků s čísly = false.
 */
export function rozpisSedi(rozpis: unknown, castkaHaleru: number | null): boolean {
  if (!Array.isArray(rozpis) || typeof castkaHaleru !== 'number' || !Number.isFinite(castkaHaleru)) return false
  if (rozpis.length < 1 || rozpis.length > MAX_RADKU_ROZPISU) return false
  let soucet = 0
  for (const r of rozpis) {
    if (r === null || typeof r !== 'object' || Array.isArray(r)) return false
    const { sazba, zaklad, dph } = r as Record<string, unknown>
    if (typeof sazba !== 'number' || typeof zaklad !== 'number' || typeof dph !== 'number') return false
    if (![sazba, zaklad, dph].every(Number.isFinite)) return false
    if (!SAZBY_DPH.includes(sazba)) return false
    if (!Number.isInteger(zaklad) || !Number.isInteger(dph)) return false
    if (sazba === 0 && dph !== 0) return false
    soucet += zaklad + dph
  }
  return Math.abs(soucet - castkaHaleru) <= TOLERANCE_HALERU
}

const korun = (halere: number) =>
  `${halere < 0 ? '−' : ''}${Math.floor(Math.abs(halere) / 100)},${String(Math.abs(halere) % 100).padStart(2, '0')} Kč`

/** Rozpis z AI → haléře; řádek, který nejde převést přesně, dá důvod. */
function rozpisNaHalere(rozpis: RadekRozpisuAI[], pridat: (d: string) => void): RadekRozpisu[] {
  const vysledek: RadekRozpisu[] = []
  for (const r of Array.isArray(rozpis) ? rozpis : []) {
    const zaklad = castkaNaHalere(r?.zaklad)
    const dph = castkaNaHalere(r?.dph)
    const sazba = typeof r?.sazbaProcent === 'number' && Number.isFinite(r.sazbaProcent) ? r.sazbaProcent : NaN
    if (zaklad === null || dph === null || Number.isNaN(sazba)) {
      pridat('Rozpis DPH má částku, která není v celých haléřích — zkontrolujte ho ručně')
      continue
    }
    vysledek.push({ sazba, zaklad, dph })
  }
  return vysledek
}

export async function zkontrolovatPrecteni(precteni: PrecteniAI, kontext: KontextKontroly): Promise<KontrolaPrecteni> {
  const duvody: string[] = []
  const poznamky: string[] = []
  const pridat = (d: string) => { if (!duvody.includes(d)) duvody.push(d) }
  const poznamenat = (p: string) => { if (!poznamky.includes(p)) poznamky.push(p) }

  // 1. Stejná kontrola jako při prvním příjmu (normalizace + důvody).
  const z = zkontrolovatVytezeni(precteni.doklad, { icoFirmy: kontext.icoFirmy, dnes: kontext.dnes })
  for (const d of z.duvodyKontroly) {
    if (d === POZNAMKA_ODBERATEL) poznamenat(d)
    else pridat(d)
  }
  if (precteni.doklad.vyzadujeKontrolu === true && z.duvodyKontroly.length === 0) {
    pridat('AI u dokladu žádá kontrolu, ale neřekla proč — zkontrolujte ho ručně')
  }

  // 2. Druh dokladu: návrh jen z jisté faktury. ROZHODNOUT: (otázka 244)
  if (z.typ !== 'faktura') {
    const popis: Record<string, string> = {
      dobropis: 'Dobropis — částku, znaménko a párování zkontrolujte ručně',
      zalohova_faktura: 'Zálohová faktura — není daňový doklad, zkontrolujte ji ručně',
      upominka: 'Upomínka — patří k dřívější faktuře, zkontrolujte ji ručně',
    }
    pridat(popis[z.typ] ?? 'Podle AI to není faktura — zkontrolujte, o jaký doklad jde')
  } else if (z.jistotaTypu !== 'vysoka') {
    pridat('AI si není jistá, že jde o fakturu — zkontrolujte ji ručně')
  }

  // 3. Dodavatel a částka.
  if (!z.dodavatelNazev && !z.dodavatelIco) pridat('Nepoznal jsem dodavatele')
  const castkaHaleru = z.castkaCelkem === null ? null : castkaNaHalere(z.castkaCelkem)
  if (z.castkaCelkem !== null && castkaHaleru === null) pridat('Částku k úhradě nejde převést na haléře — zkontrolujte ji')
  if (castkaHaleru !== null && castkaHaleru <= 0 && z.typ === 'faktura') pridat('Částka k úhradě není kladná')

  // 4. IČO — jen vyplněné. Vlastní IČO z nastavení firmy, neplatné = prázdné.
  const icoFirmy = typeof kontext.icoFirmy === 'string' && platneIco(kontext.icoFirmy.trim())
    ? kontext.icoFirmy.trim().padStart(8, '0')
    : null
  const upozorneniFirmy = upozorneniIcaFirmy(kontext.icoFirmy)
  if (upozorneniFirmy) poznamenat(upozorneniFirmy)
  if (z.dodavatelIco) {
    if (icoFirmy !== null && z.dodavatelIco === icoFirmy) {
      pridat(`IČO dodavatele (${z.dodavatelIco}) je IČO vaší firmy — nejspíš prohozený dodavatel a odběratel`)
    } else if (await kontext.sporneIco(z.dodavatelIco, z.dodavatelNazev)) {
      poznamenat(`Pod IČO ${z.dodavatelIco} je ve firmě víc různých dodavatelů (sporné IČO) — zkontrolujte, že dodavatel sedí`)
    }
  }

  // 5. Rozpis DPH a „celkem s DPH".
  const rozpis = rozpisNaHalere(precteni.rozpisDph, pridat)
  if (rozpis.length === 0) {
    pridat('AI nevrátila rozpis DPH — součet nejde ověřit')
  } else if (rozpis.length > MAX_RADKU_ROZPISU) {
    pridat(`Rozpis DPH má víc než ${MAX_RADKU_ROZPISU} řádků — zkontrolujte ho ručně`)
  } else {
    const ciziSazby = [...new Set(rozpis.map((r) => r.sazba).filter((s) => !SAZBY_DPH.includes(s)))]
    if (ciziSazby.length > 0) {
      // ROZHODNOUT: (otázka 241) zahraniční faktura s cizí sazbou jde ke kontrole.
      pridat(`Sazba DPH ${ciziSazby.join(', ')} % není česká sazba (0, 12, 21 %)`)
    }
    if (rozpis.some((r) => r.sazba === 0 && r.dph !== 0)) pridat('U sazby 0 % je vyčíslená DPH')
    if (castkaHaleru !== null) {
      const soucet = rozpis.reduce((s, r) => s + r.zaklad + r.dph, 0)
      if (Math.abs(soucet - castkaHaleru) > TOLERANCE_HALERU) {
        pridat(`Součet základů a DPH (${korun(soucet)}) nesedí s částkou k úhradě (${korun(castkaHaleru)}) — rozdíl je víc než 1 Kč`)
      }
    }
    if (duvody.length === 0 && !rozpisSedi(rozpis, castkaHaleru)) {
      // Pojistka: stejné pravidlo jako databáze (CHECK návrhu).
      pridat('Rozpis DPH nesedí s částkou k úhradě')
    }
  }
  const celkem = precteni.celkemSDph === null || precteni.celkemSDph === undefined ? null : castkaNaHalere(precteni.celkemSDph)
  if (celkem !== null && castkaHaleru !== null && Math.abs(celkem - castkaHaleru) > TOLERANCE_HALERU) {
    // ROZHODNOUT: (otázka 255) zaplacená záloha nebo zaokrouhlení — rozhodne člověk.
    pridat(`Celkem s DPH (${korun(celkem)}) se liší od částky k úhradě (${korun(castkaHaleru)}) o víc než 1 Kč — zaplacená záloha? Zkontrolujte ručně`)
  }

  // 6. Chybějící data jen jako poznámka. ROZHODNOUT: (otázka 254)
  if (!z.datumVystaveni) poznamenat('Chybí datum vystavení')
  if (!z.duzp) poznamenat('Chybí DUZP')
  if (!z.datumSplatnosti) poznamenat('Chybí datum splatnosti')

  // 7. Účet dodavatele: neověřený = poznámka, neplatný je důvod (bod 1). ROZHODNOUT: (otázka 253)
  if (z.ucetDodavatele) {
    const overeny = await overitUcetDodavatele({ ...z, duvodyKontroly: [] }, { uctyDodavatele: kontext.uctyDodavatele })
    for (const p of overeny.duvodyKontroly) poznamenat(p)
  }

  return {
    stav: duvody.length === 0 ? 'navrh' : 'ke_kontrole',
    hodnoty: {
      typ_dokladu: z.typ,
      jistota_typu: z.jistotaTypu,
      dodavatel: z.dodavatelNazev,
      dodavatel_ico: z.dodavatelIco,
      odberatel: z.odberatelNazev,
      odberatel_ico: z.odberatelIco,
      cislo_faktury: z.cisloDokladu,
      variabilni_symbol: z.variabilniSymbol,
      castka_haleru: castkaHaleru,
      mena: z.mena,
      datum_vystaveni: z.datumVystaveni,
      duzp: z.duzp,
      splatnost: z.datumSplatnosti,
      ucet_dodavatele: z.ucetDodavatele,
    },
    rozpis,
    duvody: duvody.slice(0, 30),
    poznamky: poznamky.slice(0, 30),
  }
}
