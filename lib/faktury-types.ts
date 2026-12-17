import { menaNeboCzk } from './finance-naklady-kategorie.ts'

/**
 * Typy modulu Faktury — přeneseno ze samostatné appky faktury-app
 * (skoumalvladislav-tech/faktury-app, src/lib/types.ts).
 *
 * Od sloučení (docs/faktury-slouceni-navrh.md) žijí faktury v hlavní
 * databázi, tabulka `public.faktury` s českými sloupci. Tenhle typ
 * zůstává se starými jmény polí, aby se obrazovky nemusely přepisovat:
 * dotazy je dostávají jako aliasy (lib/faktury-sloupce.ts, SLOUPCE_FAKTURY).
 */
export type Faktura = {
  id: string
  received_at: string
  email_sender: string | null
  email_subject: string | null
  supplier: string
  supplier_ico: string | null
  invoice_number: string | null
  variable_symbol: string | null
  /** Celá částka v nejmenší jednotce měny (u CZK haléře) — tohle se počítá. */
  castka_haleru: number
  /** castka_haleru / 100 — jen pro zobrazení (naFakturu v lib/faktury-sloupce.ts). */
  amount: number
  currency: string
  issue_date: string | null
  duzp: string | null
  due_date: string | null
  supplier_account: string | null
  status: string
  needs_review: boolean
  onedrive_url: string | null
  pdf_url: string | null
  /** Soubor v soukromém kbelíku faktury-prilohy (kopie nebo ruční nahrání). */
  priloha_cesta: string | null
  is_archived: boolean
  is_duplicate: boolean
  /**
   * Rozhodnutí o duplicitě (krok 7) — NENÍ v SLOUPCE_FAKTURY (sloupec
   * přibyl migrací 20261210160000); doplní ho lib/faktury-duplicity-db.ts
   * tam, kde je třeba odlišit „je" od „možná".
   */
  duplicita_rozhodnuti?: RozhodnutiDuplicity | null
  review_note: string | null
  reminder_sent_at: string | null
  created_at: string
  updated_at: string
}

export const STAV_UHRAZENO = 'Uhrazeno'
export const STAV_NEUHRAZENO = 'Neuhrazeno'
export const STAV_CASTECNE = 'Částečně uhrazeno'
export const STAV_KE_KONTROLE = 'Ke kontrole úhrady'
export const STAV_KE_SCHVALENI = 'Ke schválení'

/**
 * Stavy, ve kterých může RUČNĚ zadaná faktura (Faktury → Nová) skončit,
 * a měny, které formulář nabízí (akce měnu ověřuje na serveru — formulář
 * jde poslat i podvržený).
 *
 * Stav formulář NEURČUJE (Finance Fáze 0, krok 4): rozhodne databáze
 * (`zalozit_fakturu`). S právem „Schvalovat nákupy a platby" a v limitu
 * „Ke kontrole úhrady", jinak „Ke schválení". „Neuhrazeno" už ruční
 * zadání nenabízí — ROZHODNOUT (otázka 165). Bez „Uhrazeno" a „Částečně
 * uhrazeno" (krok 2): zaplacenou fakturu udělá jen párování s platbou
 * nebo ruční úhrada s důvodem. Zaplaceno na místě = založit a pak
 * „Označit jako uhrazenou" s důvodem.
 */
export const STAVY_RUCNIHO_ZADANI: readonly string[] = ['Ke kontrole úhrady', 'Ke schválení']
export const MENY_RUCNIHO_ZADANI: readonly string[] = ['CZK', 'EUR', 'USD']
export const STAV_ODMITNUTO = 'Odmítnuto'

/* ------------------------------------------------------------------
 * DUPLICITY A OTEVŘENÉ FAKTURY (Finance Fáze 0, krok 7) — JEDNA definice
 * pro celou appku. Fronta Ke schválení, Přehled (Otevřeno k úhradě, Po
 * splatnosti), kalendář, upomínky, Platby, Pozornost, počty v menu Faktur
 * (faktury/layout.tsx), karty dodavatelů a počet po splatnosti na Dnes
 * berou tyhle funkce — nikde jinde se výčet stavů nepíše znovu (hlídá
 * scripts/finance-duplicity.test.mjs).
 *
 * Duplicita (stavDuplicity):
 *   'je'     člověk potvrdil („Je duplicita") — nepočítá se nikde;
 *   'mozna'  označilo pravidlo (duplicita_rozhodnuti 'mozna'), příznak
 *            `duplicita`, nebo stará předpona stavu „Duplicitní…" (do
 *            kroku 7) — dokud o ní člověk nerozhodne, ukazuje se ZVLÁŠŤ;
 *   null     není — i když má příznak nebo předponu, rozhodnutí „Není
 *            duplicita" vyhrává.
 * TATÁŽ definice jako app.faktura_duplicita v databázi (migrace
 * 20261210160000); shodu hlídá test nad příklady PRIKLADY_DUPLICITY ze
 * scénáře krok117.
 *
 * Databáze drží rozhodnutí v souladu se starými sloupci (CHECK
 * faktury_duplicita_souhlasi: 'mozna'/'je' ⇒ příznak, 'neni' ⇒ bez
 * příznaku i předpony; NOT VALID — hlídá každý nový zápis, dnešní řádky
 * rozhodnutí ještě nemají). Když převod ze staré databáze přepíše příznak
 * nebo předponu tak, že s rozhodnutím nesouhlasí, rozhodnutí se zapomene
 * (spoušť app.faktury_duplicita_hlida). Proto stačí filtr nad starými
 * sloupci (bezDuplicit, jenOtevreneKUhrade) — platí i před nasazením
 * migrace. Sloupec rozhodnutí se čte zvlášť jen tam, kde je třeba odlišit
 * „je" od „možná" (lib/faktury-duplicity-db.ts); kde se nenačte, nejde
 * potvrzenou duplicitu od možné odlišit (doNakladuPrehledu).
 * ------------------------------------------------------------------ */

export const PREDPONA_DUPLICITY = 'Duplicitní'
/**
 * Stará databáze Faktur (n8n) psala tutéž předponu i BEZ diakritiky:
 * „Duplicitni - zkontrolovat (…)" (215 živých řádků, dotaz 3.9 zkoušky 11,
 * 16. 12.). Obě podoby jsou JEDNA předpona — jePredponaDuplicity; SQL
 * totéž (`ilike 'Duplicitní%' or ilike 'Duplicitni%'`, app.faktura_duplicita).
 * ROZHODNOUT (otázka 285): data se nepřevádějí, kód čte obě podoby.
 */
export const PREDPONA_DUPLICITY_BEZ_DIAKRITIKY = 'Duplicitni'
export const PREDPONA_UPOMINKY = 'Upomínka'

export type RozhodnutiDuplicity = 'mozna' | 'je' | 'neni'
export type Duplicita = 'mozna' | 'je'

/** Faktura, jak ji potřebuje definice duplicity (rozhodnutí jen když je načtené). */
export type FakturaDuplicity = {
  status: string | null
  is_duplicate?: boolean | null
  duplicita_rozhodnuti?: string | null
}

/** Faktura, jak ji potřebuje definice otevřených (dotaz musí načíst SLOUPCE_OTEVRENYCH). */
export type FakturaOtevrena = FakturaDuplicity & { is_archived?: boolean | null }

/**
 * Sloupce, bez kterých jeNezaplacena / slozkaOtevrenych nerozhodne —
 * každý dotaz, jehož řádky jdou do nich, je musí načíst (hlídá test).
 */
export const SLOUPCE_OTEVRENYCH = 'status:stav, is_duplicate:duplicita, is_archived:archivovano'

/** ILIKE 'předpona%' z SQL: bez ohledu na velikost písmen, BEZ ořezání mezer. */
function zacina(stav: string | null | undefined, predpona: string): boolean {
  return (stav ?? '').toLocaleLowerCase('cs').startsWith(predpona.toLocaleLowerCase('cs'))
}

/** Stará předpona duplicity v obou podobách (s diakritikou i bez). */
export function jePredponaDuplicity(stav: string | null | undefined): boolean {
  return zacina(stav, PREDPONA_DUPLICITY) || zacina(stav, PREDPONA_DUPLICITY_BEZ_DIAKRITIKY)
}

/** btrim() z SQL — jen mezery (ne tabulátory a konce řádků jako String.trim). */
function orezatMezery(s: string): string {
  return s.replace(/^ +| +$/g, '')
}

export function stavDuplicity(f: FakturaDuplicity): Duplicita | null {
  if (f.duplicita_rozhodnuti === 'neni') return null
  if (f.duplicita_rozhodnuti === 'je') return 'je'
  if (f.duplicita_rozhodnuti === 'mozna' || f.is_duplicate === true || jePredponaDuplicity(f.status)) return 'mozna'
  return null
}

const VZOR_PREDPONY = /^Duplicitn[ií] - zkontrolovat \(([\s\S]*)\)$/

/**
 * Stav bez staré předpony „Duplicitní - zkontrolovat (…)" (i vnořené).
 * Předpona jiného tvaru → null (nejde přečíst, co bylo uvnitř); prázdný
 * stav → null. TATÁŽ definice jako app.faktura_vnitrni_stav (příklady
 * PRIKLADY_VNITRNIHO_STAVU ve scénáři krok117).
 */
export function vnitrniStav(stav: string | null | undefined): string | null {
  let v = orezatMezery(stav ?? '')
  let n = 0
  while (jePredponaDuplicity(v)) {
    const m = n >= 5 ? null : VZOR_PREDPONY.exec(v)
    if (!m) return null
    v = orezatMezery(m[1])
    n += 1
  }
  return v === '' ? null : v
}

/** Stavy, které do otevřených nepatří nikdy (zaplacená, neschválená, odmítnutá). */
export const STAVY_MIMO_OTEVRENE: readonly string[] = [STAV_UHRAZENO, STAV_KE_SCHVALENI, STAV_ODMITNUTO]

export type SlozkaOtevrenych = 'otevreno' | 'mozna_duplicita' | 'upominka'

/**
 * Kam faktura patří v „Otevřeno k úhradě", „Po splatnosti", kalendáři
 * a upomínkách:
 *   'otevreno'         počítá se (nezaplacená, ne duplicita, ne upomínka);
 *   'mozna_duplicita'  ZVLÁŠŤ („navíc možné duplicity") — dokud o ní člověk
 *                      nerozhodne; jen když by bez předpony byla otevřená;
 *   'upominka'         ZVLÁŠŤ („upomínky") — upomínka k už evidované faktuře;
 *   null               nikam: archiv, „Je duplicita", zaplacená, „Ke
 *                      schválení", „Odmítnuto".
 */
export function slozkaOtevrenych(f: FakturaOtevrena): SlozkaOtevrenych | null {
  if (f.is_archived === true) return null
  const dup = stavDuplicity(f)
  if (dup === 'je') return null
  const stav = dup === 'mozna' && jePredponaDuplicity(f.status) ? vnitrniStav(f.status) : (f.status ?? '')
  if (stav !== null && STAVY_MIMO_OTEVRENE.includes(stav)) return null
  if (dup === 'mozna') return 'mozna_duplicita'
  if (zacina(stav, PREDPONA_UPOMINKY)) return 'upominka'
  return 'otevreno'
}

/**
 * Faktura se počítá jako nezaplacená (Otevřeno k úhradě, Po splatnosti,
 * kalendář, upomínky, nabídka k ručnímu párování). Neschválené
 * („Ke schválení"), odmítnuté, archivované, duplicity (i možné) a upomínky
 * ne — možné duplicity a upomínky se ukazují zvlášť (slozkaOtevrenych).
 */
export function jeNezaplacena(f: FakturaOtevrena): boolean {
  return slozkaOtevrenych(f) === 'otevreno'
}

/** Ve frontě Ke schválení: „Ke schválení", ne archiv, ne (možná) duplicita — ta čeká v Možných duplicitách. */
export function jeVeFronteKeSchvaleni(f: FakturaOtevrena): boolean {
  return f.status === STAV_KE_SCHVALENI && f.is_archived !== true && stavDuplicity(f) === null
}

export type CastkaOtevrenych = { mena: string; castkaHaleru: number }
export type RozpadOtevrenych<T> = Record<SlozkaOtevrenych, { faktury: T[]; castky: CastkaOtevrenych[] }>

/**
 * Otevřené faktury po složkách se součty po měnách (prázdná měna = CZK,
 * CZK první, nikdy dohromady). Možné duplicity a upomínky jsou ve vlastní
 * složce — obrazovka je ukáže jako „navíc možné duplicity X, upomínky Y".
 */
export function rozpadOtevrenych<T extends FakturaOtevrena & Pick<Faktura, 'castka_haleru' | 'currency'>>(
  faktury: readonly T[],
): RozpadOtevrenych<T> {
  const mapy: Record<SlozkaOtevrenych, Map<string, number>> = {
    otevreno: new Map(), mozna_duplicita: new Map(), upominka: new Map(),
  }
  const vysledek: RozpadOtevrenych<T> = {
    otevreno: { faktury: [], castky: [] }, mozna_duplicita: { faktury: [], castky: [] }, upominka: { faktury: [], castky: [] },
  }
  for (const f of faktury) {
    const s = slozkaOtevrenych(f)
    if (s === null) continue
    vysledek[s].faktury.push(f)
    const mena = menaNeboCzk(f.currency)
    const halere = Number.isFinite(f.castka_haleru) ? f.castka_haleru : 0
    mapy[s].set(mena, (mapy[s].get(mena) ?? 0) + halere)
  }
  for (const s of Object.keys(mapy) as SlozkaOtevrenych[]) {
    vysledek[s].castky = [...mapy[s].entries()]
      .map(([mena, castkaHaleru]) => ({ mena, castkaHaleru }))
      .sort((a, b) => (a.mena === 'CZK' ? -1 : b.mena === 'CZK' ? 1 : a.mena.localeCompare(b.mena)))
  }
  return vysledek
}

/* Filtry pro dotaz na public.faktury (česká jména sloupců) — TOTÉŽ co
 * funkce výš, jen na serveru (počty v menu, Dnes). Typ dotazu je volný jako
 * v lib/faktury-filtry.ts (pouzitFiltry). */

/** Bez (možných) duplicit a „je": bez příznaku a bez staré předpony. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function bezDuplicit(dotaz: any): any {
  return dotaz.eq('duplicita', false).not('stav', 'ilike', `${PREDPONA_DUPLICITY}%`)
    .not('stav', 'ilike', `${PREDPONA_DUPLICITY_BEZ_DIAKRITIKY}%`)
}

/** Totéž co jeNezaplacena — jen otevřené k úhradě (bez archivu, duplicit, upomínek, zaplacených, neschválených, odmítnutých). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function jenOtevreneKUhrade(dotaz: any): any {
  return bezDuplicit(dotaz.eq('archivovano', false))
    .not('stav', 'ilike', `${PREDPONA_UPOMINKY}%`)
    .not('stav', 'in', `(${STAVY_MIMO_OTEVRENE.map((s) => `"${s}"`).join(',')})`)
}

/** Totéž co jeVeFronteKeSchvaleni — fronta Ke schválení. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function doFrontyKeSchvaleni(dotaz: any): any {
  return bezDuplicit(dotaz.eq('stav', STAV_KE_SCHVALENI).eq('archivovano', false))
}

/** `.or(...)` pro seznam „Duplicitní": možné i potvrzené duplicity (příznak nebo stará předpona). */
export const FILTR_DUPLICITY =
  `duplicita.is.true,stav.ilike."${PREDPONA_DUPLICITY}%",stav.ilike."${PREDPONA_DUPLICITY_BEZ_DIAKRITIKY}%"`

/**
 * Pro `.or()`: dokumenty „Ke schválení", které místo fronty čekají
 * v Možných duplicitách — s příznakem, nebo se starou předponou kolem
 * stavu Ke schválení (počet pod frontou Ke schválení).
 */
export const FILTR_KE_SCHVALENI_V_DUPLICITACH =
  `and(stav.eq."${STAV_KE_SCHVALENI}",duplicita.is.true),stav.ilike."${PREDPONA_DUPLICITY} - zkontrolovat (${STAV_KE_SCHVALENI})",` +
  `stav.ilike."${PREDPONA_DUPLICITY_BEZ_DIAKRITIKY} - zkontrolovat (${STAV_KE_SCHVALENI})"`

/**
 * „Nutná ruční kontrola (…)" je PŘEDPONA stavu, kterou píše n8n i nový
 * příjem z e-mailu. Sloupec `needs_review` měl být podle schema.sql
 * počítaný ze stavu, ale v živé databázi je to obyčejný sloupec a n8n ho
 * nikdy nenastavil (7.10.2026: false u všech řádků, i u stovek „Nutná
 * ruční kontrola"). Kontrola proto platí podle obou — co by se dívalo jen
 * na `needs_review`, ukazovalo by vždycky nulu.
 */
export const PREDPONA_RUCNI_KONTROLY = 'Nutná ruční kontrola'

/** Totéž jako `potrebujeKontrolu`, pro `.or(...)` v dotazu na `public.faktury` (česká jména sloupců). */
export const FILTR_KE_KONTROLE = `ke_kontrole.is.true,stav.like."${PREDPONA_RUCNI_KONTROLY}%"`

export function potrebujeKontrolu(faktura: Pick<Faktura, 'needs_review' | 'status'>): boolean {
  return faktura.needs_review === true || (faktura.status ?? '').startsWith(PREDPONA_RUCNI_KONTROLY)
}

export function dniPoSplatnosti(splatnost: string | null): number {
  if (!splatnost) return 0
  const d = new Date(splatnost + 'T00:00:00')
  const dnes = new Date()
  dnes.setHours(0, 0, 0, 0)
  const rozdil = Math.floor((dnes.getTime() - d.getTime()) / 86400000)
  return rozdil > 0 ? rozdil : 0
}
