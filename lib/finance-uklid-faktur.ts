/**
 * Úklid starých faktur — Finance Fáze 0, krok 9.
 *
 * Čisté funkce a texty pro tři místa, která ukazují tentýž suchý běh:
 *
 *   * obrazovku Finance → Platby → Úklid starých faktur
 *     (app/[rozsah]/finance/platby/uklid/page.tsx) a její akci
 *     „Označit jako zaplacené" (…/uklid/akce.ts),
 *   * skript hlášení scripts/finance-sucha-uhrada.mjs (export čtecího
 *     dotazu docs/hlaseni/finance-sucha-uhrada.sql → docs/hlaseni/…md).
 *
 * Roztřídění faktur dělá JEN databáze (app.uklid_faktur_suchy_beh,
 * migrace 20261127100000; čtecí dotaz v docs je její kopie bez funkcí
 * Fáze 0). Tady jsou jen názvy skupin, důvody lidsky, součty a čtení
 * formuláře — nic se tu znovu nerozhoduje. Hromadné označení si jistou
 * platbu ke každé faktuře najde databáze sama a od appky bere jen
 * seznam faktur a počet, který člověk výslovně potvrdil.
 *
 * Soubor nesmí importovat nic přes `@/` ani `server-only`: načítá ho
 * i skript hlášení pod holým Node.
 */

/** Skupiny v pořadí, v jakém je vrací databáze i hlášení. */
export const SKUPINY_UKLIDU = [
  'jiste',
  'pravdepodobne',
  'nezaplaceno',
  'dobropis',
  'castka_0',
  'duplicita',
  'upominka',
  'mimo_schvalene',
] as const

export type SkupinaUklidu = (typeof SKUPINY_UKLIDU)[number]

export const NAZVY_SKUPIN_UKLIDU: Record<SkupinaUklidu, string> = {
  jiste: 'Jisté — banka potvrzuje úhradu',
  pravdepodobne: 'Pravděpodobné — návrh ke kontrole',
  nezaplaceno: 'Nezaplacené',
  dobropis: 'Dobropisy',
  castka_0: 'Částka 0 (nepřečtená)',
  duplicita: 'Duplicity',
  upominka: 'Upomínky',
  mimo_schvalene: 'Mimo schválený stav',
}

/**
 * Důvody z databáze lidsky: kódy app.posoudit_jistou_shodu (proč dvojice
 * NENÍ jistá shoda) a tři kódy suchého běhu. Že tu je každý kód, který
 * posoudit_jistou_shodu umí vrátit, hlídá scripts/finance-uklid-faktur.test.mjs.
 */
export const DUVODY_UKLIDU: Record<string, string> = {
  'vs+castka+ucet': 'VS, celá částka v téže měně, účet dodavatele a pohyb z banky sedí, jednoznačně',
  'castka+dodavatel+okno': 'Bez shody VS: stejná částka a dodavatel (účet nebo jméno) v okně kolem splatnosti',
  bez_platby: 'Banka žádnou odpovídající platbu nemá',
  platba: 'Platba nepatří této firmě',
  smer: 'Platba není odchozí',
  storno: 'Platba je stornovaná nebo je to storno',
  zdroj: 'Pohyb z výpisu, který banka nepotvrdila',
  faktura: 'Faktura nepatří této firmě',
  stav: 'Faktura není ve stavu Ke kontrole úhrady ani Neuhrazeno (např. zčásti zaplacená)',
  castka: 'Částka platby a faktury se liší',
  mena_prazdna: 'Faktura nebo platba nemá vyplněnou měnu — jistě jen s vyplněnou',
  mena: 'Platba je v jiné měně než faktura',
  vs: 'VS se neshoduje',
  ucet: 'Účet dodavatele u faktury chybí, je neplatný nebo jiný než u platby',
  okno: 'Platba víc než 30 dní před nebo 90 dní po vystavení faktury',
  sparovano: 'Platba nebo faktura už je spárovaná',
  zamitnuto: 'Tahle dvojice už byla jednou odmítnuta',
  jine_platby: 'Platba je úhradou v Jiných platbách',
  souper_faktura: 'Jiná faktura firmy má stejný VS a částku',
  souper_platba: 'Jiná platba firmy má stejný VS a částku',
  vracena: 'Platba se vrátila (příjem se stejným VS)',
}

/**
 * Kolik faktur jde hromadně označit jedním voláním — stejné číslo jako
 * v app.uklid_faktur_oznacit_uhrazene (rozhoduje databáze; tady jen
 * kvůli tomu, kolik jich obrazovka pošle najednou).
 */
export const NEJVIC_NAJEDNOU = 200

/** Řádek suchého běhu, jak ho vrací public.uklid_faktur_suchy_beh. */
export type RadekUklidu = {
  faktura: string
  dodavatel: string | null
  cislo_faktury: string | null
  variabilni_symbol: string | null
  castka_haleru: number
  zbyva_haleru: number
  mena: string | null
  datum_vystaveni: string | null
  splatnost: string | null
  stav: string | null
  skupina: SkupinaUklidu
  duvod: string | null
  transakce: string | null
  transakce_datum: string | null
  transakce_castka_haleru: number | null
  transakce_mena: string | null
  pocet_kandidatu: number
  bez_splatnosti: boolean
}

export type SouhrnMeny = { pocet: number; castka: number; zbyva: number }
export type SouhrnSkupiny = { pocet: number; meny: Record<string, SouhrnMeny> }

/** Měna pro součty: velkými, bez mezer; prázdná zůstává prázdná (zvlášť). */
export function menaSouctu(mena: string | null | undefined): string {
  return String(mena ?? '').trim().toUpperCase()
}

/**
 * Souhrn po skupinách a měnách. Prázdná měna je vlastní klíč '' — nesčítá
 * se s CZK, i když se pro párování bere jako CZK (otázka 111). Neznámá
 * skupina = chyba (databáze by vrátila něco, s čím appka nepočítá).
 */
export function souhrnSkupin(
  radky: readonly Pick<RadekUklidu, 'skupina' | 'mena' | 'castka_haleru' | 'zbyva_haleru'>[],
): Record<SkupinaUklidu, SouhrnSkupiny> {
  const s = {} as Record<SkupinaUklidu, SouhrnSkupiny>
  for (const sk of SKUPINY_UKLIDU) s[sk] = { pocet: 0, meny: {} }
  for (const r of radky) {
    const sk = s[r.skupina]
    if (!sk) throw new Error(`Neznámá skupina ${JSON.stringify(r.skupina)}.`)
    sk.pocet++
    const m = menaSouctu(r.mena)
    const cil = (sk.meny[m] ??= { pocet: 0, castka: 0, zbyva: 0 })
    cil.pocet++
    cil.castka += r.castka_haleru
    cil.zbyva += r.zbyva_haleru
  }
  return s
}

/** Měny souhrnu seřazené: abecedně, prázdná na konec. */
export function menySouhrnu(skupina: SouhrnSkupiny): string[] {
  return Object.keys(skupina.meny).sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
}

/** Celé číslo v setinách → „1 234,56" (přesně, bez zaokrouhlení). */
export function formatCastky(setiny: number): string {
  if (typeof setiny !== 'number' || !Number.isSafeInteger(setiny)) {
    throw new Error(`částka: čekal jsem celé číslo, je tam ${JSON.stringify(setiny)}.`)
  }
  const zapor = setiny < 0
  const a = Math.abs(setiny)
  const cele = String(Math.trunc(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  const des = String(a % 100).padStart(2, '0')
  return `${zapor ? '-' : ''}${cele},${des}`
}

/**
 * Poznámka pod souhrnem (obrazovka i hlášení): faktury bez měny se
 * SČÍTAJÍ zvlášť — jako Kč se berou jen pro párování a stav po párování,
 * které potvrdil člověk (otázka 111).
 */
export const POZNAMKA_BEZ_MENY =
  'Částky jsou v měně faktury; faktury bez měny se sčítají zvlášť (jako Kč se berou jen pro párování a stav, jistou shodu ale nikdy nemají).'

/**
 * Kam s pravděpodobnými (obrazovka i hlášení). Ruční párování v Platbách
 * nabízí jen nejnovější pohyby (stránka Plateb jich načítá 30) — starou
 * platbu v něm člověk nenajde; Návrhy párování („Najít návrhy") projdou
 * všechny pohyby, ale mají vlastní pravidlo, takže tam každá faktura
 * odsud být nemusí. ROZHODNOUT (otázka 266): tlačítko „Spárovat s touto
 * platbou" přímo u řádku.
 */
export const PRAVDEPODOBNE_KAM =
  'Tlačítko Najít návrhy projde všechny pohyby z banky, i staré; Návrhy párování mají ale vlastní pravidlo, takže tam nemusí být každá faktura odsud. Ruční párování v Platbách nabízí jen nejnovější pohyby — starou platbu v něm nenajdete.'

export function nazevMeny(mena: string | null | undefined): string {
  const m = menaSouctu(mena)
  if (m === '') return 'bez měny (při párování jako Kč)'
  if (m === 'CZK') return 'Kč'
  return m
}

export function castkaSMenou(setiny: number, mena: string | null | undefined): string {
  const m = menaSouctu(mena)
  return `${formatCastky(setiny)} ${m === '' ? 'Kč (bez měny)' : m === 'CZK' ? 'Kč' : m}`
}

export function textDuvodu(kod: string | null | undefined): string {
  if (kod == null) return ''
  return DUVODY_UKLIDU[kod] ?? `kód ${kod}`
}

/** Id jistých faktur po dávkách, které projdou jedním voláním. */
export function davkyJistych(radky: readonly Pick<RadekUklidu, 'skupina' | 'faktura'>[]): string[][] {
  const ids = radky.filter((r) => r.skupina === 'jiste').map((r) => r.faktura)
  const davky: string[][] = []
  for (let i = 0; i < ids.length; i += NEJVIC_NAJEDNOU) davky.push(ids.slice(i, i + NEJVIC_NAJEDNOU))
  return davky
}

/* ------------------------------------------------- formulář hromadného označení */

const VZOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type OznaceniZFormulare =
  | { stav: 'ok'; faktury: string[]; potvrzenyPocet: number }
  | { stav: 'chyba'; text: string }

/**
 * Formulář „Označit jako zaplacené" → co poslat databázi.
 *
 * Jen tvar: id musí být uuid (jinak by spadl už převod v databázi
 * s nesrozumitelnou hláškou) a potvrzený počet celé číslo napsané
 * člověkem. Jestli počet sedí, jestli se id neopakují, kolik jich smí
 * být a jestli je každá faktura pořád jistá, rozhoduje JEN databáze
 * (app.uklid_faktur_oznacit_uhrazene) — druhá kopie téhož pravidla tady
 * by nešla shodit a mohla by se rozejít.
 */
export function prectiOznaceni(faktury: readonly unknown[], potvrzeno: unknown): OznaceniZFormulare {
  const ids = faktury.map((f) => String(f ?? '').trim())
  if (ids.length === 0) return { stav: 'chyba', text: 'Seznam faktur je prázdný — není co označit.' }
  if (ids.some((id) => !VZOR_UUID.test(id))) {
    return { stav: 'chyba', text: 'Seznam faktur je poškozený — obnovte stránku a zkuste to znovu. Nic se neoznačilo.' }
  }
  const text = String(potvrzeno ?? '').trim()
  if (!/^\d{1,6}$/.test(text)) {
    return { stav: 'chyba', text: 'Pro potvrzení napište počet faktur číslem. Nic se neoznačilo.' }
  }
  return { stav: 'ok', faktury: ids, potvrzenyPocet: Number(text) }
}

export const OZNACENI_SELHALO = 'Označení se nepodařilo — nic se neoznačilo. Zkuste stránku obnovit a pustit to znovu.'

/**
 * Chyba databáze → text pro člověka. Stejné pravidlo jako hlaskaProLidi
 * v app/[rozsah]/finance/platby/akce.ts: vlastní hlášky funkcí (kontrola
 * 23514, oprávnění 42501, raise P0001) jsou psané pro člověka a projdou,
 * pokud v nich není technický text; cokoli jiného (výpadek, časový limit)
 * dostane obecnou větu — nic se neoznačilo, funkce je celé nebo nic.
 */
export function hlaskaOznaceni(error: { code?: string | null; message?: string | null } | null | undefined): string {
  const zprava = String(error?.message ?? '').trim()
  const vlastni = (error?.code === '23514' || error?.code === '42501' || error?.code === 'P0001')
    && zprava !== '' && !/violates|relation|constraint|function|column/i.test(zprava)
  return vlastni ? zprava : OZNACENI_SELHALO
}

/**
 * V hlášce nahradí id faktury tím, co člověk pozná (dodavatel a číslo),
 * když je faktura v suchém běhu. Jiné id nechá být.
 */
export function citelnaHlaska(text: string, radky: readonly Pick<RadekUklidu, 'faktura' | 'dodavatel' | 'cislo_faktury'>[]): string {
  const podleId = new Map(radky.map((r) => [r.faktura.toLowerCase(), r]))
  return text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) => {
    const r = podleId.get(id.toLowerCase())
    if (!r) return id
    const nazev = [r.dodavatel?.trim(), r.cislo_faktury?.trim()].filter(Boolean).join(' ')
    return nazev ? `„${nazev}"` : id
  })
}
