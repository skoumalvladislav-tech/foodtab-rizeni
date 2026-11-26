/**
 * Náklady podle kategorie — sestavení přehledu z řádků RPC
 * public.naklady_podle_kategorie (Finance Fáze 0, krok 5).
 *
 * O tom, CO se počítá (vynechané duplicity, Ke schválení, Odmítnuto,
 * archiv; upomínky, ke kontrole a faktury bez DUZP zvlášť; prázdná měna
 * = CZK), rozhoduje databáze. Tady se jen skládá obrazovka:
 *   * hlavní součet jen v CZK — jiné měny zvlášť a nahlas, nic se
 *     nepřepočítává kurzem;
 *   * kategorie seskupené po skupinách s mezisoučty (pořadí podle
 *     číselníku), bez kategorie = „Nezařazeno";
 *   * foodcost / beverage cost = součet kategorií cogs jídlo / nápoj
 *     v CZK (jen zobrazit);
 *   * ukazatel úplnosti: nezařazené, bez DUZP, s částkou 0, ke kontrole.
 */

export const MENA_HLAVNI = 'CZK'
export const NEZARAZENO = 'Nezařazeno'
export const NEZNAMA_SKUPINA = 'Kategorie mimo číselník'

export type OddilNakladu = 'naklad' | 'upominka' | 'ke_kontrole' | 'bez_duzp'

/** Řádek RPC public.naklady_podle_kategorie (bigint může přijít jako text). */
export type RadekNakladu = {
  oddil: OddilNakladu | string
  kategorie: string | null
  mena: string | null
  pocet: number | string
  castka_haleru: number | string | null
  nulovych: number | string
  s_navrhem: number | string
}

export type KategorieNakladu = {
  id: string
  skupina: string
  nazev: string
  cogs: 'jidlo' | 'napoj' | 'ne' | string
  ucet: string | null
  poradi: number
  aktivni: boolean
}

export type RadekKategorie = {
  id: string
  nazev: string
  cogs: string
  ucet: string | null
  aktivni: boolean
  pocet: number
  castkaHaleru: number
}

export type SkupinaNakladu = {
  skupina: string
  pocet: number
  castkaHaleru: number
  kategorie: RadekKategorie[]
}

export type CastkaVMene = { mena: string; pocet: number; castkaHaleru: number }

export type JinaMena = CastkaVMene & {
  radky: { nazev: string; pocet: number; castkaHaleru: number }[]
}

export type PrehledNakladu = {
  /** Kategorie v CZK po skupinách (jen ty s fakturami), pořadí podle číselníku. */
  skupiny: SkupinaNakladu[]
  /** Bez kategorie v CZK. */
  nezarazeno: { pocet: number; castkaHaleru: number; sNavrhem: number }
  /** Součet nákladů v CZK včetně nezařazených. */
  celkemHaleru: number
  pocetFaktur: number
  /** Součet kategorií s cogs = jídlo / nápoj (CZK). */
  foodcostHaleru: number
  beverageHaleru: number
  /** Náklady v jiných měnách — zvlášť, nikdy v hlavním součtu. */
  jineMeny: JinaMena[]
  /** Upomínky (stav „Upomínka…") — zvlášť, do součtu ne. */
  upominky: CastkaVMene[]
  uplnost: {
    nezarazenych: number
    /** Kolik peněz je bez kategorie — po měnách (CZK první), nic se nesčítá přes měny. */
    nezarazenoCastky: CastkaVMene[]
    bezDuzp: number
    bezDuzpCastky: CastkaVMene[]
    sNulovouCastkou: number
    keKontrole: number
    keKontroleCastky: CastkaVMene[]
    /** Nic z toho výš — přehled je úplný. */
    uplny: boolean
  }
}

const cislo = (v: number | string | null | undefined): number => {
  const n = typeof v === 'number' ? v : Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

/** Prázdná měna = CZK (jako app.mena_nebo_czk). */
export function menaNeboCzk(mena: string | null | undefined): string {
  const m = (mena ?? '').trim().toUpperCase()
  return m === '' ? MENA_HLAVNI : m
}

function pridat(mapa: Map<string, CastkaVMene>, mena: string, pocet: number, castka: number) {
  const a = mapa.get(mena) ?? { mena, pocet: 0, castkaHaleru: 0 }
  a.pocet += pocet
  a.castkaHaleru += castka
  mapa.set(mena, a)
}

/** Částky po měnách: koruny první, ostatní podle kódu. */
function poMenach(mapa: Map<string, CastkaVMene>): CastkaVMene[] {
  return [...mapa.values()].sort((a, b) =>
    (a.mena === MENA_HLAVNI ? -1 : b.mena === MENA_HLAVNI ? 1 : a.mena.localeCompare(b.mena)))
}

export function sestavPrehledNakladu(
  radky: readonly RadekNakladu[],
  kategorie: readonly KategorieNakladu[],
): PrehledNakladu {
  const podleId = new Map(kategorie.map((k) => [k.id, k]))
  const vKorunach = new Map<string, RadekKategorie>()
  const neznameVKorunach = new Map<string, RadekKategorie>()
  const nezarazeno = { pocet: 0, castkaHaleru: 0, sNavrhem: 0 }
  const jine = new Map<string, JinaMena>()
  const upominky = new Map<string, CastkaVMene>()
  const nezarazenoPoMenach = new Map<string, CastkaVMene>()
  const bezDuzpPoMenach = new Map<string, CastkaVMene>()
  const keKontrolePoMenach = new Map<string, CastkaVMene>()
  let bezDuzp = 0
  let keKontrole = 0
  let nezarazenych = 0
  let sNulovouCastkou = 0

  for (const r of radky) {
    const mena = menaNeboCzk(r.mena)
    const pocet = cislo(r.pocet)
    const castka = cislo(r.castka_haleru)
    if (r.oddil === 'upominka') {
      pridat(upominky, mena, pocet, castka)
      continue
    }
    if (r.oddil === 'ke_kontrole') {
      keKontrole += pocet
      pridat(keKontrolePoMenach, mena, pocet, castka)
      continue
    }
    if (r.oddil === 'bez_duzp') {
      bezDuzp += pocet
      pridat(bezDuzpPoMenach, mena, pocet, castka)
      continue
    }
    if (r.oddil !== 'naklad') continue

    sNulovouCastkou += cislo(r.nulovych)
    if (r.kategorie === null) {
      nezarazenych += pocet
      pridat(nezarazenoPoMenach, mena, pocet, castka)
    }

    if (mena !== MENA_HLAVNI) {
      const j = jine.get(mena) ?? { mena, pocet: 0, castkaHaleru: 0, radky: [] }
      j.pocet += pocet
      j.castkaHaleru += castka
      const nazev = r.kategorie === null ? NEZARAZENO : (podleId.get(r.kategorie)?.nazev ?? NEZNAMA_SKUPINA)
      const radek = j.radky.find((x) => x.nazev === nazev)
      if (radek) { radek.pocet += pocet; radek.castkaHaleru += castka } else j.radky.push({ nazev, pocet, castkaHaleru: castka })
      jine.set(mena, j)
      continue
    }

    if (r.kategorie === null) {
      nezarazeno.pocet += pocet
      nezarazeno.castkaHaleru += castka
      nezarazeno.sNavrhem += cislo(r.s_navrhem)
      continue
    }
    const k = podleId.get(r.kategorie)
    const cil = k ? vKorunach : neznameVKorunach
    const a = cil.get(r.kategorie) ?? {
      id: r.kategorie,
      nazev: k?.nazev ?? NEZNAMA_SKUPINA,
      cogs: k?.cogs ?? 'ne',
      ucet: k?.ucet ?? null,
      aktivni: k?.aktivni ?? false,
      pocet: 0,
      castkaHaleru: 0,
    }
    a.pocet += pocet
    a.castkaHaleru += castka
    cil.set(r.kategorie, a)
  }

  // Skupiny v pořadí číselníku (nejnižší pořadí kategorie ve skupině).
  const poradiSkupiny = new Map<string, number>()
  for (const k of kategorie) {
    const p = poradiSkupiny.get(k.skupina)
    if (p === undefined || k.poradi < p) poradiSkupiny.set(k.skupina, k.poradi)
  }
  const skupiny = new Map<string, SkupinaNakladu>()
  for (const r of vKorunach.values()) {
    const k = podleId.get(r.id)!
    const s = skupiny.get(k.skupina) ?? { skupina: k.skupina, pocet: 0, castkaHaleru: 0, kategorie: [] }
    s.pocet += r.pocet
    s.castkaHaleru += r.castkaHaleru
    s.kategorie.push(r)
    skupiny.set(k.skupina, s)
  }
  const serazene = [...skupiny.values()].sort((a, b) =>
    (poradiSkupiny.get(a.skupina) ?? 0) - (poradiSkupiny.get(b.skupina) ?? 0) || a.skupina.localeCompare(b.skupina, 'cs'))
  for (const s of serazene) {
    s.kategorie.sort((a, b) =>
      (podleId.get(a.id)?.poradi ?? 0) - (podleId.get(b.id)?.poradi ?? 0) || a.nazev.localeCompare(b.nazev, 'cs'))
  }
  if (neznameVKorunach.size > 0) {
    const radkyNezname = [...neznameVKorunach.values()]
    serazene.push({
      skupina: NEZNAMA_SKUPINA,
      pocet: radkyNezname.reduce((s, r) => s + r.pocet, 0),
      castkaHaleru: radkyNezname.reduce((s, r) => s + r.castkaHaleru, 0),
      kategorie: radkyNezname,
    })
  }

  const vsechnyKategorie = serazene.flatMap((s) => s.kategorie)
  const celkemKategorie = vsechnyKategorie.reduce((s, r) => s + r.castkaHaleru, 0)
  const pocetKategorie = vsechnyKategorie.reduce((s, r) => s + r.pocet, 0)
  const soucetCogs = (cogs: string) => vsechnyKategorie.filter((r) => r.cogs === cogs).reduce((s, r) => s + r.castkaHaleru, 0)

  return {
    skupiny: serazene,
    nezarazeno,
    celkemHaleru: celkemKategorie + nezarazeno.castkaHaleru,
    pocetFaktur: pocetKategorie + nezarazeno.pocet,
    foodcostHaleru: soucetCogs('jidlo'),
    beverageHaleru: soucetCogs('napoj'),
    jineMeny: [...jine.values()].sort((a, b) => a.mena.localeCompare(b.mena)),
    upominky: poMenach(upominky),
    uplnost: {
      nezarazenych,
      nezarazenoCastky: poMenach(nezarazenoPoMenach),
      bezDuzp,
      bezDuzpCastky: poMenach(bezDuzpPoMenach),
      sNulovouCastkou,
      keKontrole,
      keKontroleCastky: poMenach(keKontrolePoMenach),
      uplny: nezarazenych === 0 && bezDuzp === 0 && sNulovouCastkou === 0 && keKontrole === 0,
    },
  }
}

/** Období přehledu z adresy: `2025` (rok) nebo `2025-03` (měsíc). */
export type ObdobiNakladu = { od: string; do: string; popis: string; klic: string }

const MESICE = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec']

/**
 * Období z parametru `obdobi`; neplatné nebo prázdné = letošní rok
 * (`dnes` ve tvaru YYYY-MM-DD v časovém pásmu firmy).
 */
export function obdobiZParametru(parametr: string | null | undefined, dnes: string): ObdobiNakladu {
  const p = (parametr ?? '').trim()
  const mesic = /^(\d{4})-(\d{2})$/.exec(p)
  if (mesic) {
    const rok = Number(mesic[1])
    const m = Number(mesic[2])
    if (rok >= 2000 && rok <= 2100 && m >= 1 && m <= 12) {
      const posledni = new Date(Date.UTC(rok, m, 0)).getUTCDate()
      return {
        od: `${mesic[1]}-${mesic[2]}-01`,
        do: `${mesic[1]}-${mesic[2]}-${String(posledni).padStart(2, '0')}`,
        popis: `${MESICE[m - 1]} ${rok}`,
        klic: p,
      }
    }
  }
  const rokP = /^(\d{4})$/.exec(p)
  const rok = rokP && Number(rokP[1]) >= 2000 && Number(rokP[1]) <= 2100 ? rokP[1] : dnes.slice(0, 4)
  return { od: `${rok}-01-01`, do: `${rok}-12-31`, popis: `rok ${rok}`, klic: rok }
}
