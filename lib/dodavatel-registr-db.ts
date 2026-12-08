import 'server-only'

import { fakturyFirmy, type PristupKFakturam } from './faktury-pristup.ts'
import type { DodavatelRegistru } from './dodavatel-registr.ts'

/**
 * Čtení registru dodavatelů pro obrazovky Faktur (Finance Fáze 0, krok 6).
 *
 * Odkaz faktury do registru (faktury.dodavatel_id) se čte ZVLÁŠŤ, ne
 * v SLOUPCE_FAKTURY: kdyby se appka nasadila dřív než migrace kroku 6,
 * sloupec by chyběl a spadl by každý seznam faktur. Takhle spadne jen
 * tenhle dotaz — obrazovka dostane `null` a seskupí podle textu jako dřív.
 */

type Otevrene = Extract<PristupKFakturam, { stav: 'ok' }>

const STRANKA = 1000
const DAVKA_ID = 200

type RadekOdkazu = { id: string; dodavatel_id: string | null }

function pridat(mapa: Map<string, string>, radky: unknown) {
  for (const r of (radky ?? []) as RadekOdkazu[]) {
    if (r && typeof r.id === 'string' && typeof r.dodavatel_id === 'string') mapa.set(r.id, r.dodavatel_id)
  }
}

/**
 * Faktura → dodavatel v registru. `jenFaktury` = jen tyhle faktury (stránka
 * seznamu); bez něj všechny přiřazené faktury firmy. `null` = nepodařilo se
 * (seskupit podle textu).
 */
export async function odkazyDoRegistru(p: Otevrene, jenFaktury?: readonly string[]): Promise<Map<string, string> | null> {
  const mapa = new Map<string, string>()
  try {
    if (jenFaktury) {
      for (let i = 0; i < jenFaktury.length; i += DAVKA_ID) {
        const { data, error } = await fakturyFirmy(p, 'id, dodavatel_id')
          .in('id', jenFaktury.slice(i, i + DAVKA_ID))
          .not('dodavatel_id', 'is', null)
        if (error) {
          console.error(error)
          return null
        }
        pridat(mapa, data)
      }
      return mapa
    }
    for (let od = 0; ; od += STRANKA) {
      const { data, error } = await fakturyFirmy(p, 'id, dodavatel_id')
        .not('dodavatel_id', 'is', null)
        .order('id', { ascending: true })
        .range(od, od + STRANKA - 1)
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

/**
 * Dodavatelé firmy z Kontaktů (i smazaní — faktura na ně může dál
 * odkazovat). RLS je pustí s „Vidět přijaté faktury", „Vidět tržby,
 * náklady a faktury" i „Vidět objednávky a sklad". Chyba = prázdná mapa
 * (karta pak vezme jméno z dokladů).
 */
export async function dodavateleRegistru(p: Otevrene, jenId?: readonly string[]): Promise<Map<string, DodavatelRegistru>> {
  const mapa = new Map<string, DodavatelRegistru>()
  const pridatRadky = (data: unknown) => {
    for (const r of (data ?? []) as { id: string; nazev: string; ico: string | null }[]) {
      if (r && typeof r.id === 'string') mapa.set(r.id, { id: r.id, nazev: r.nazev ?? '', ico: r.ico ?? null })
    }
  }
  try {
    if (jenId) {
      for (let i = 0; i < jenId.length; i += DAVKA_ID) {
        const { data, error } = await p.supabase
          .from('kontakty')
          .select('id, nazev, ico')
          .eq('tenant_id', p.tenantId)
          .eq('je_dodavatel', true)
          .in('id', jenId.slice(i, i + DAVKA_ID))
        if (error) {
          console.error(error)
          return mapa
        }
        pridatRadky(data)
      }
      return mapa
    }
    for (let od = 0; ; od += STRANKA) {
      const { data, error } = await p.supabase
        .from('kontakty')
        .select('id, nazev, ico')
        .eq('tenant_id', p.tenantId)
        .eq('je_dodavatel', true)
        .order('id', { ascending: true })
        .range(od, od + STRANKA - 1)
      if (error) {
        console.error(error)
        return mapa
      }
      pridatRadky(data)
      if (!data || data.length < STRANKA) break
    }
  } catch (e) {
    console.error(e)
  }
  return mapa
}

/** Doplní fakturám `supplier_id` z odkazů (bez odkazů = null u všech). */
export function doplnitOdkazy<T extends { id: string }>(faktury: readonly T[], odkazy: ReadonlyMap<string, string> | null): (T & { supplier_id: string | null })[] {
  return faktury.map((f) => ({ ...f, supplier_id: odkazy?.get(f.id) ?? null }))
}
