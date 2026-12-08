/**
 * Zápis staženého nebo importovaného výpisu — jedna cesta pro všechny
 * banky i pro soubor (`importovat_vypis`, migrace 20261119100000).
 *
 * Dávka i pohyby vzniknou v JEDNÉ databázové transakci: když zápis
 * pohybů spadne, nezůstane po něm dávka, která by opakovaný import
 * téhož souboru odmítla jako „už importovaný". Dvojí import hlídá
 * databáze: řádek s id od banky se pozná podle id (u stejného zdroje);
 * řádek bez id se počítá podle obsahu — zapíše se tolik kusů, o kolik
 * jich je v souboru víc než na účtu (dvě stejné platby zůstanou dvě).
 * Pohyb stažený z banky se kvůli obsahu jiného řádku nikdy nezahodí:
 * buď „zabere" stejný řádek nahraného výpisu, nebo se zapíše.
 *
 * Pohyby z banky (`banka_api`) jdou funkcí `importovat_vypis_banky` s id
 * připojení: databáze v téže transakci zamkne připojení a zápis odmítne,
 * když ho někdo mezitím odpojil nebo když míří na jiný platební účet
 * (migrace 20261122100000, 14g; kontrola 7. kola, nález 0). Firmu
 * bere z připojení. Kontrola v appce před zápisem by okno jen zúžila.
 *
 * Bez `server-only` a bez vlastního klienta: klienta dává volající
 * (přihlášený u importu souboru, služba u úlohy), takže kód jde zkusit
 * s podstrčeným klientem (scripts/banka-konektor.test.mjs).
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { radkyProImport, ZDROJ_BANKY_API, type PohybBanky } from './konektor.ts'

/** Zdroje, které `importovat_vypis` přijme. */
export type ZdrojVypisu = typeof ZDROJ_BANKY_API | 'csv_banka' | 'csv_pokladna'

export type VysledekZapisu =
  | { stav: 'ok'; davkaId: string | null; pocetNovych: number }
  | { stav: 'chyba'; kod: string | null; duvod: string }

/** Stažení z banky nese připojení, ze kterého pohyby přišly; soubor ne. */
export type VstupVypisu = { tenantId: string; ucetId: string; souborNazev: string; souborHash: string; pohyby: readonly PohybBanky[] }
  & ({ zdroj: typeof ZDROJ_BANKY_API; pripojeniId: string } | { zdroj: Exclude<ZdrojVypisu, typeof ZDROJ_BANKY_API>; pripojeniId?: undefined })

export async function zapsatVypis(
  supabase: Pick<SupabaseClient, 'rpc'>,
  v: VstupVypisu,
): Promise<VysledekZapisu> {
  // Prázdné stažení nic nezakládá (stejně jako dřív) — dávka bez řádků by
  // jen zabrala hash.
  if (v.pohyby.length === 0) return { stav: 'ok', davkaId: null, pocetNovych: 0 }

  let odpoved
  if (v.zdroj === ZDROJ_BANKY_API) {
    if (!v.pripojeniId) return { stav: 'chyba', kod: null, duvod: 'Pohyby z banky se zapisují jen s připojením, ze kterého přišly.' }
    odpoved = await supabase.rpc('importovat_vypis_banky', {
      p_pripojeni: v.pripojeniId,
      p_ucet: v.ucetId,
      p_soubor_nazev: v.souborNazev,
      p_soubor_hash: v.souborHash,
      p_radky: radkyProImport(v.pohyby),
    })
  } else {
    odpoved = await supabase.rpc('importovat_vypis', {
      p_tenant: v.tenantId,
      p_ucet: v.ucetId,
      p_zdroj: v.zdroj,
      p_soubor_nazev: v.souborNazev,
      p_soubor_hash: v.souborHash,
      p_radky: radkyProImport(v.pohyby),
    })
  }
  const { data, error } = odpoved
  if (error) return { stav: 'chyba', kod: error.code ?? null, duvod: error.message }

  // Funkce vrací tabulku o jednom řádku.
  const radek = (Array.isArray(data) ? data[0] : data) as { davka_id?: unknown; pocet_novych?: unknown } | null | undefined
  const davkaId = typeof radek?.davka_id === 'string' ? radek.davka_id : null
  if (!davkaId) return { stav: 'chyba', kod: null, duvod: 'Databáze nevrátila dávku importu.' }
  return { stav: 'ok', davkaId, pocetNovych: Number(radek?.pocet_novych ?? 0) }
}

/**
 * Hláška, když se po připojení banky nezapsal první zůstatek.
 *
 * Připojení samo platí dál (je hotové dřív než zůstatek) — uživatel se
 * jen musí dozvědět, že zůstatek chybí a proč. Zůstatek smí zapsat jen
 * ten, kdo spravuje Finance za celou firmu (politika `bankovni_zustatky`
 * se tu nemění, otázka 122); kdo má jen právo na integrace, připojí
 * banku, ale zůstatek databáze odmítne (42501).
 *
 * `synchronizaceZapojena`: běží pro tuhle banku pravidelná synchronizace
 * (služba, ta zůstatek zapíše)? U banky, kterou úloha synchronizace
 * nestahuje, by slib „ukáže se po synchronizaci" nebyl pravda.
 */
export function hlaskaPrvnihoZustatku(
  chyba: { code?: string | null } | null | undefined,
  v: { synchronizaceZapojena: boolean },
): string {
  const proc = chyba?.code === '42501' ? ' — chybí právo spravovat Finance za celou firmu' : ''
  const dal = v.synchronizaceZapojena
    ? 'Ukáže se po první synchronizaci.'
    : 'Tahle banka se zatím sama nesynchronizuje, zůstatek se proto sám nedoplní.'
  return `Banka je připojená, první zůstatek se ale nezapsal${proc}. ${dal}`
}
