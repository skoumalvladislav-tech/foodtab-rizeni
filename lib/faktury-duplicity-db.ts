import 'server-only'

import { fakturyFirmy, type PristupKFakturam } from './faktury-pristup.ts'
import { naFaktury, SLOUPCE_FAKTURY, type RadekFaktury } from './faktury-sloupce.ts'
import { FILTR_DUPLICITY, type Faktura } from './faktury-types.ts'
import { rozhodnutiZRadku, type RozhodnutiFaktury } from './faktury-duplicity.ts'
import { sloupecNeexistuje } from './supabase/dotaz.ts'

/**
 * Čtení rozhodnutí o duplicitách (Finance Fáze 0, krok 7).
 *
 * Sloupce rozhodnutí (duplicita_rozhodnuti, duplicita_original, …) se čtou
 * ZVLÁŠŤ, ne v SLOUPCE_FAKTURY: kdyby se appka nasadila dřív než migrace
 * 20261125100000, sloupce by chyběly a spadl by každý seznam faktur.
 * Takhle spadne jen tenhle dotaz — chybějící sloupce znamenají „zatím
 * žádná rozhodnutí" a duplicity se ukážou podle příznaku a staré předpony
 * (jedna definice v lib/faktury-types.ts na rozhodnutí nezávisí: databáze
 * drží rozhodnutí v souladu se starými sloupci).
 */

type Otevrene = Extract<PristupKFakturam, { stav: 'ok' }>

const STRANKA = 1000
const DAVKA_ID = 200

function pridat(mapa: Map<string, RozhodnutiFaktury>, data: unknown) {
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    const x = rozhodnutiZRadku(r)
    if (x) mapa.set(x.id, x)
  }
}

/**
 * Faktura → rozhodnutí o duplicitě (jen faktury, které nějaké mají).
 * `jenFaktury` = jen tyhle faktury (stránka seznamu); bez něj všechny
 * faktury firmy s rozhodnutím. Prázdná mapa i tehdy, když migrace ještě
 * není nasazená (sloupce nejsou, tedy ani žádné rozhodnutí). `null` =
 * nepodařilo se načíst — rozhodnutí být můžou, jen je neznáme.
 */
export async function rozhodnutiDuplicit(p: Otevrene, jenFaktury?: readonly string[]): Promise<Map<string, RozhodnutiFaktury> | null> {
  const mapa = new Map<string, RozhodnutiFaktury>()
  try {
    if (jenFaktury) {
      for (let i = 0; i < jenFaktury.length; i += DAVKA_ID) {
        const { data, error } = await fakturyFirmy(p, 'id, duplicita_rozhodnuti, duplicita_original, duplicita_shoda, duplicita_vysvetleni, duplicita_rozhodnuto_kdy')
          .in('id', jenFaktury.slice(i, i + DAVKA_ID))
          .not('duplicita_rozhodnuti', 'is', null)
        if (sloupecNeexistuje(error)) return mapa
        if (error) {
          console.error(error)
          return null
        }
        pridat(mapa, data)
      }
      return mapa
    }
    for (let od = 0; ; od += STRANKA) {
      const { data, error } = await fakturyFirmy(p, 'id, duplicita_rozhodnuti, duplicita_original, duplicita_shoda, duplicita_vysvetleni, duplicita_rozhodnuto_kdy')
        .not('duplicita_rozhodnuti', 'is', null)
        .order('id', { ascending: true })
        .range(od, od + STRANKA - 1)
      if (sloupecNeexistuje(error)) return mapa
      if (error) {
        console.error(error)
        return null
      }
      pridat(mapa, data)
      if (!data || data.length < STRANKA) break
    }
    return mapa
  } catch (e) {
    console.error(e)
    return null
  }
}

/** Doplní fakturám rozhodnutí (bez mapy beze změny). */
export function doplnitRozhodnuti<T extends Faktura>(faktury: T[], mapa: ReadonlyMap<string, RozhodnutiFaktury> | null): T[] {
  if (!mapa) return faktury
  return faktury.map((f) => {
    const r = mapa.get(f.id)
    return r ? { ...f, duplicita_rozhodnuti: r.rozhodnuti } : f
  })
}

/**
 * Faktury pro obrazovku Možné duplicity: nearchivované s příznakem nebo
 * starou předponou (možné i potvrzené) a k nim originály — podle odkazu
 * z rozhodnutí, u starých řádků bez odkazu faktury se stejným textem
 * dodavatele a číslem (podle staré spouště). Rozhodnutí se čtou i k originálům
 * (archivovaný originál mezi duplicitami není, ale může být potvrzený jako
 * duplicita — obrazovka to musí říct). `null` = nepodařilo se načíst.
 */
export async function fakturyKDuplicitam(p: Otevrene): Promise<{
  duplicity: Faktura[]
  kandidati: Faktura[]
  rozhodnuti: Map<string, RozhodnutiFaktury> | null
} | null> {
  try {
    const duplicity: Faktura[] = []
    for (let od = 0; ; od += STRANKA) {
      const { data, error } = await fakturyFirmy(p, SLOUPCE_FAKTURY)
        .eq('archivovano', false)
        .or(FILTR_DUPLICITY)
        .order('prijato_kdy', { ascending: true })
        .order('id', { ascending: true })
        .range(od, od + STRANKA - 1)
      if (error) {
        console.error(error)
        return null
      }
      duplicity.push(...naFaktury(data as unknown as RadekFaktury[]))
      if (!data || data.length < STRANKA) break
    }
    const rozhodnuti = await rozhodnutiDuplicit(p, duplicity.map((f) => f.id))

    // Originály: podle odkazu (nová pravidla) i podle čísla (staré řádky).
    const idOriginalu = new Set<string>()
    for (const r of rozhodnuti?.values() ?? []) if (r.original) idOriginalu.add(r.original)
    const cisla = new Set<string>()
    for (const f of duplicity) if (f.invoice_number && !rozhodnuti?.get(f.id)?.original) cisla.add(f.invoice_number)

    const kandidati = new Map<string, Faktura>()
    const ids = [...idOriginalu]
    for (let i = 0; i < ids.length; i += DAVKA_ID) {
      const { data, error } = await fakturyFirmy(p, SLOUPCE_FAKTURY).in('id', ids.slice(i, i + DAVKA_ID))
      if (error) {
        console.error(error)
        return null
      }
      for (const f of naFaktury(data as unknown as RadekFaktury[])) kandidati.set(f.id, f)
    }
    const seznamCisel = [...cisla]
    for (let i = 0; i < seznamCisel.length; i += DAVKA_ID) {
      const { data, error } = await fakturyFirmy(p, SLOUPCE_FAKTURY).in('cislo_faktury', seznamCisel.slice(i, i + DAVKA_ID))
      if (error) {
        console.error(error)
        return null
      }
      for (const f of naFaktury(data as unknown as RadekFaktury[])) kandidati.set(f.id, f)
    }
    if (rozhodnuti) {
      const znami = new Set(duplicity.map((f) => f.id))
      const originaly = await rozhodnutiDuplicit(p, [...kandidati.keys()].filter((id) => !znami.has(id)))
      for (const [id, r] of originaly ?? []) rozhodnuti.set(id, r)
    }
    return { duplicity, kandidati: [...kandidati.values()], rozhodnuti }
  } catch (e) {
    console.error(e)
    return null
  }
}

/**
 * Doplní rozhodnutí fakturám s příznakem duplicity (jen ty mohou být „je"
 * nebo „možná" podle rozhodnutí — databáze drží rozhodnutí v souladu
 * s příznakem). Když se rozhodnutí nepodaří načíst, faktury zůstanou bez
 * něj: označené se ukážou jako „možná", nic se nezapočítá navíc.
 */
export async function doplnitRozhodnutiOznacenym<T extends Faktura>(p: Otevrene, faktury: T[]): Promise<T[]> {
  return (await doplnitRozhodnutiOznacenymSeStavem(p, faktury)).faktury
}

/**
 * Totéž a navíc, jestli se rozhodnutí podařilo načíst. Kde se „možná"
 * počítá jinak než „je" (Přehledy nákladů), bez rozhodnutí nejde potvrzenou
 * duplicitu od možné odlišit — obrazovka pak musí být opatrná a říct to.
 */
export async function doplnitRozhodnutiOznacenymSeStavem<T extends Faktura>(
  p: Otevrene,
  faktury: T[],
): Promise<{ faktury: T[]; rozhodnutiNactena: boolean }> {
  const oznacene = faktury.filter((f) => f.is_duplicate === true).map((f) => f.id)
  const mapa = await rozhodnutiDuplicit(p, oznacene)
  return { faktury: doplnitRozhodnuti(faktury, mapa), rozhodnutiNactena: mapa !== null }
}
