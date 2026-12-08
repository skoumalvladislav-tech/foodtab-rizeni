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
 *   * AI žádá kontrolu bez důvodu a chybí údaj, který na dokladu být musí
 *     (dodavatel, číslo, částka, měna) — nebo nechybí nic;
 *   * druh dokladu není jistě faktura (dobropis, záloha, upomínka i nejistá
 *     faktura jdou k člověku);
 *   * chybí dodavatel (název i IČO) nebo částka není kladná;
 *   * chybí číslo faktury, nebo je jen IČO dodavatele bez názvu — hlídá se
 *     sám, AŤ AI KONTROLU ŽÁDÁ, NEBO NE (zadání říká AI, že údaj, který na
 *     dokladu není, vrátí bez důvodu; faktura bez čísla by jinak prošla do
 *     „Ke schválení" mimo pravidlo duplicit kroku 7, které bez čísla podle
 *     údajů nic nenajde). ROZHODNOUT: (otázka 259)
 *   * IČO dodavatele = IČO vaší firmy (tenants.ico normalizované jako
 *     všude jinde, jen platné);
 *   * rozpis DPH: sazby jen 0, 12 a 21 %, základ i DPH v celých haléřích,
 *     u sazby 0 bez DPH, DPH řádku = základ × sazba ± 1 Kč, součet
 *     základů a DPH = částka k úhradě ± 1 Kč (rozpisSedi — totéž pravidlo
 *     jako app.precteni_rozpis_sedi; shodu hlídají sdílené příklady
 *     PRIKLADY_ROZPISU ve scénáři krok118);
 *   * „celkem s DPH" se od částky k úhradě liší o víc než 1 Kč.
 *
 * POZNÁMKY (návrh jde potvrdit, člověk je uvidí):
 *   * chybí odběratel (ROZHODNOUT: (otázka 240) — při prvním příjmu je to důvod, ale
 *     doklad s ním přesto jde „Ke schválení", ne do ruční kontroly);
 *   * chybí datum vystavení, DUZP nebo splatnost (otázka 254);
 *   * AI žádá kontrolu bez důvodu, ale chybí jen údaje, které na dokladu
 *     být nemusí (IČO, odběratel, data, VS, účet — otázky 240 a 254);
 *   * účet dodavatele zatím neověřený schválenou fakturou (otázka 253);
 *   * měna na dokladu není a kontrola příjmu doplnila CZK podle platného
 *     IČO dodavatele (stejné pravidlo jako příjem; prázdná měna = CZK,
 *     otázka 111 — člověk to při potvrzení vidí). Bez IČO je chybějící
 *     měna důvod (kontrola příjmu). ROZHODNOUT: (otázka 259)
 * Sporné IČO (víc různých dodavatelů pod IČO) přidává do poznámek
 * databáze sama (public.precteni_zapsat, app.dodavatel_ico_sporne — jediná
 * definice). Neplatné nebo chybějící IČO firmy ukazuje obrazovka nahoře,
 * ne každý návrh.
 *
 * Chybějící IČO dodavatele NENÍ důvod ani poznámka — kontroly IČO běží jen
 * nad vyplněným IČO.
 */

import { normalizovatIcoDodavatele } from './dodavatel-normalizace.ts'
import { overitUcetDodavatele } from './faktury-prijem-jadro.ts'
import { zkontrolovatVytezeni } from './faktury-prijem-kontrola.ts'
import type { VytezenyDoklad } from './faktury-prijem-typy.ts'
import { castkaNaHalere } from './faktury-prevod.ts'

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
  /** tenants.ico, jak je v nastavení (normalizuje se; neplatné = prázdné). */
  icoFirmy: string | null
  /** Dnešní datum RRRR-MM-DD (Praha). */
  dnes: string
  /** Účty z dřívějších schválených faktur téhož IČO (jako příjem). */
  uctyDodavatele(ico: string): Promise<string[]>
}

export const SAZBY_DPH: readonly number[] = [0, 12, 21]
/** Tolerance součtu, DPH řádku a „celkem s DPH" — 1 Kč. */
export const TOLERANCE_HALERU = 100
export const MAX_RADKU_ROZPISU = 10

const POZNAMKA_ODBERATEL = 'Nepoznal jsem odběratele'

/**
 * Údaje, které na dokladu být nemusí (účtenky, drobné nákupy, zahraniční
 * dodavatelé) — když AI žádá kontrolu bez důvodu a chybí jen tyhle, je to
 * poznámka, ne důvod (otázky 240 a 254). Ostatní (dodavatel, číslo,
 * částka, měna) na faktuře být musí — jejich chybění hlídá i bod 3b sám,
 * bez ohledu na to, jestli AI kontrolu žádá.
 */
const MUZE_CHYBET: Readonly<Record<string, string>> = {
  dodavatelIco: 'IČO dodavatele',
  odberatelNazev: 'odběratel',
  odberatelIco: 'IČO odběratele',
  datumVystaveni: 'datum vystavení',
  duzp: 'DUZP',
  datumSplatnosti: 'splatnost',
  variabilniSymbol: 'variabilní symbol',
  ucetDodavatele: 'účet dodavatele',
}
const MUSI_BYT = ['dodavatelNazev', 'cisloDokladu', 'castkaCelkem', 'mena'] as const

/** Zaokrouhlení na celé haléře od nuly (jako round() v PostgreSQL). */
const naHalere = (x: number) => Math.sign(x) * Math.round(Math.abs(x))

/** DPH řádku odpovídá základu × sazbě (± 1 Kč)? Řádek v haléřích. */
export function dphRadkuSedi(r: RadekRozpisu): boolean {
  return Math.abs(r.dph - naHalere((r.zaklad * r.sazba) / 100)) <= TOLERANCE_HALERU
}

/**
 * Sedí rozpis DPH (v haléřích) s částkou k úhradě? Totéž pravidlo jako
 * app.precteni_rozpis_sedi v migraci 20261210170000 — cokoli jiného než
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
    if (!dphRadkuSedi({ sazba, zaklad, dph })) return false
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
  // AI žádá kontrolu a neřekla proč: chybí-li jen údaje, které na dokladu
  // být nemusí, je to poznámka; chybí-li povinný údaj (nebo nic), důvod.
  // ROZHODNOUT: (otázka 240)
  if (precteni.doklad.vyzadujeKontrolu === true && z.duvodyKontroly.every((d) => d === POZNAMKA_ODBERATEL)) {
    const chybiPovinne = MUSI_BYT.filter((k) => z[k] === null)
    const chybiJen = Object.keys(MUZE_CHYBET).filter((k) => z[k as keyof typeof z] === null).map((k) => MUZE_CHYBET[k])
    if (chybiPovinne.length > 0 || chybiJen.length === 0) {
      pridat('AI u dokladu žádá kontrolu, ale neřekla proč — zkontrolujte ho ručně')
    } else {
      poznamenat(`AI žádala kontrolu bez důvodu; chybí jen ${chybiJen.join(', ')} — zkontrolujte, že na dokladu opravdu nejsou`)
    }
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

  // 3b. Povinné údaje faktury hlídá kód, ne příznak AI: zadání říká, že
  // údaj, který na dokladu není, AI vrátí bez důvodu a bez žádosti o
  // kontrolu. Číslo faktury a název dodavatele bez něj návrh nemá; měnu
  // doplněnou podle IČO uvidí člověk v poznámce. ROZHODNOUT: (otázka 259)
  if (!z.cisloDokladu) {
    pridat('Na dokladu jsem nenašel číslo faktury — bez něj nejde ověřit duplicitu ani spárovat platbu, zkontrolujte doklad ručně')
  }
  if (!z.dodavatelNazev && z.dodavatelIco) {
    pridat(`Na dokladu jsem nenašel název dodavatele, jen IČO ${z.dodavatelIco} — zkontrolujte dodavatele ručně`)
  }
  const menaNaDokladu = typeof precteni.doklad.mena === 'string' && precteni.doklad.mena.trim() !== ''
  if (!menaNaDokladu && z.mena === 'CZK') {
    poznamenat('Měna na dokladu není uvedená — počítá se v korunách (CZK) podle IČO dodavatele, zkontrolujte, že to sedí')
  }

  // 4. IČO — jen vyplněné. Vlastní IČO z nastavení firmy normalizované
  // stejně jako všude jinde (mezery, CZ, nuly; neplatné = prázdné). Sporné
  // IČO doplní do poznámek databáze (public.precteni_zapsat).
  const icoFirmy = normalizovatIcoDodavatele(kontext.icoFirmy)
  const icoDodavatele = normalizovatIcoDodavatele(z.dodavatelIco)
  if (icoDodavatele !== null && icoFirmy !== null && icoDodavatele === icoFirmy) {
    pridat(`IČO dodavatele (${icoDodavatele}) je IČO vaší firmy — nejspíš prohozený dodavatel a odběratel`)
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
    for (const r of rozpis) {
      // ROZHODNOUT: (otázka 241) DPH řádku = základ × sazba ± 1 Kč.
      if (r.sazba > 0 && SAZBY_DPH.includes(r.sazba) && !dphRadkuSedi(r)) {
        pridat(`DPH ${korun(r.dph)} u sazby ${r.sazba} % neodpovídá základu ${korun(r.zaklad)} (čekal bych ${korun(naHalere((r.zaklad * r.sazba) / 100))}) — rozdíl je víc než 1 Kč`)
      }
    }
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
