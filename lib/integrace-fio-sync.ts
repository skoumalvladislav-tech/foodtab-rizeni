import 'server-only'

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { rozsifrovat } from './integrace-klice.ts'
import { nactiPosledniPohybyFio } from './integrace-fio.ts'
import { ZDROJ_BANKY_API } from './banka/konektor.ts'
import { zapsatVypis } from './banka/zapis.ts'

/**
 * Jedno provedení synchronizace JEDNOHO bankovního připojení (Fio).
 * Sdílené mezi naplánovanou úlohou (app/api/uloha/banka-synchronizace,
 * service_role, běží bez přihlášeného uživatele, loop přes VŠECHNA
 * připojení) a manuálním tlačítkem „Synchronizovat teď"
 * (app/[rozsah]/finance/integrace/banka/akce.ts, přihlášený uživatel
 * ověřený přes finance.manage, jen JEDNO připojení) — zadání:
 * „Manuální obnovení má respektovat stejný rate limit" jako ten
 * naplánovaný, takže appka nemá DRUHOU cestu k zápisu, jen druhé
 * tlačítko na STEJNOU cestu.
 *
 * Zámek souběhu (`synchronizace_behy`, partial unique index) hlídá,
 * aby dva souběžné běhy (dva cron workery, nebo cron + manuální
 * tlačítko zrovna ve stejné minutě) nezpracovaly stejné připojení
 * dvakrát zároveň.
 */

const MINUT_NEZ_JE_BEH_ZASEKNUTY = 10

function klientSluzby(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const klic = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !klic) return null
  return createClient(url, klic, { auth: { persistSession: false, autoRefreshToken: false } })
}

export type VysledekSynchronizace =
  | { stav: 'ok'; pocetNovychRadku: number }
  | { stav: 'preskoceno'; duvod: string }
  | { stav: 'chyba'; duvod: string }

export async function synchronizovatFioPripojeni(integracePripojeniId: string): Promise<VysledekSynchronizace> {
  const supabase = klientSluzby()
  if (!supabase) return { stav: 'chyba', duvod: 'Úloha není nastavená — chybí SUPABASE_SERVICE_ROLE_KEY.' }

  const { data: pripojeni, error: chybaPripojeni } = await supabase
    .from('integrace_pripojeni')
    .select('id, tenant_id, platebni_ucet_id')
    .eq('id', integracePripojeniId)
    // Jen Fio: připojení jiné banky by tu nenašlo token a níž by se
    // přepnulo na „chyba" (nález 11. 10. 2026, viz lib/banka-synchronizace.ts).
    .eq('oblast', 'banka')
    .eq('poskytovatel', 'fio')
    .is('odpojeno_kdy', null)
    .maybeSingle()

  if (chybaPripojeni || !pripojeni) return { stav: 'chyba', duvod: 'Připojení k Fio neexistuje nebo je odpojené.' }
  if (!pripojeni.platebni_ucet_id) return { stav: 'chyba', duvod: 'Připojení ještě nemá vybraný platební účet.' }

  // Zámek: jeden "bezi" řádek na připojení. Zaseknutý (starý) běh appka
  // sama uzavře jako timeout a zkusí to znovu — restart workeru uprostřed
  // běhu nesmí připojení navždy zamknout.
  const { data: starsiBezici } = await supabase
    .from('synchronizace_behy')
    .select('id, zahajeno_kdy')
    .eq('integrace_pripojeni_id', integracePripojeniId)
    .eq('stav', 'bezi')
    .maybeSingle()

  if (starsiBezici) {
    const stariMinut = (Date.now() - new Date(starsiBezici.zahajeno_kdy).getTime()) / 60_000
    if (stariMinut < MINUT_NEZ_JE_BEH_ZASEKNUTY) {
      return { stav: 'preskoceno', duvod: 'Synchronizace tohoto připojení už běží.' }
    }
    await supabase.from('synchronizace_behy').update({ stav: 'chyba', dokonceno_kdy: new Date().toISOString(), chyba: 'timeout — běh se nedokončil' }).eq('id', starsiBezici.id)
  }

  const { data: beh, error: chybaBehu } = await supabase
    .from('synchronizace_behy')
    .insert({ tenant_id: pripojeni.tenant_id, integrace_pripojeni_id: integracePripojeniId, stav: 'bezi' })
    .select('id')
    .single()

  if (chybaBehu || !beh) return { stav: 'preskoceno', duvod: 'Synchronizace tohoto připojení právě začala jinde.' }

  const dokoncit = async (vysledek: VysledekSynchronizace) => {
    await supabase.from('synchronizace_behy').update({
      stav: vysledek.stav === 'ok' ? 'hotovo' : 'chyba',
      dokonceno_kdy: new Date().toISOString(),
      pocet_novych_radku: vysledek.stav === 'ok' ? vysledek.pocetNovychRadku : null,
      chyba: vysledek.stav !== 'ok' ? vysledek.duvod : null,
    }).eq('id', beh.id)
    return vysledek
  }

  const { data: tajemstvi } = await supabase
    .from('integrace_tajemstvi')
    .select('sifra')
    .eq('pripojeni_id', integracePripojeniId)
    .maybeSingle()

  if (!tajemstvi) {
    await supabase.from('integrace_pripojeni').update({ stav: 'chyba', posledni_chyba: 'Chybí uložený token.' }).eq('id', integracePripojeniId).is('odpojeno_kdy', null)
    return dokoncit({ stav: 'chyba', duvod: 'Chybí uložený token.' })
  }

  let token: string
  try {
    token = rozsifrovat(tajemstvi.sifra).token
  } catch {
    await supabase.from('integrace_pripojeni').update({ stav: 'chyba', posledni_chyba: 'Uložený token se nepodařilo rozšifrovat.' }).eq('id', integracePripojeniId).is('odpojeno_kdy', null)
    return dokoncit({ stav: 'chyba', duvod: 'Uložený token se nepodařilo rozšifrovat.' })
  }

  const vysledekFio = await nactiPosledniPohybyFio(token)

  if (vysledekFio.stav === 'chyba') {
    await supabase.from('integrace_pripojeni').update({ stav: 'vyzaduje_pozornost', posledni_chyba: vysledekFio.duvod }).eq('id', integracePripojeniId).is('odpojeno_kdy', null)
    return dokoncit({ stav: 'chyba', duvod: vysledekFio.duvod })
  }

  // Dávka i pohyby v jedné transakci, zdroj bez jména banky
  // (lib/banka/zapis.ts, migrace 20261119100000).
  const zapis = await zapsatVypis(supabase, {
    tenantId: pripojeni.tenant_id,
    ucetId: pripojeni.platebni_ucet_id,
    zdroj: ZDROJ_BANKY_API,
    // Databáze zápis odmítne, když připojení mezitím někdo odpojil (14g).
    pripojeniId: integracePripojeniId,
    souborNazev: `fio-sync-${new Date().toISOString().slice(0, 10)}`,
    souborHash: `fio-${integracePripojeniId}-${Date.now()}`,
    pohyby: vysledekFio.radky,
  })
  if (zapis.stav === 'chyba') return dokoncit({ stav: 'chyba', duvod: `Import pohybů se nepodařilo zapsat: ${zapis.duvod}` })
  const pocetNovych = zapis.pocetNovych

  await supabase.from('bankovni_zustatky').insert({
    tenant_id: pripojeni.tenant_id,
    platebni_ucet_id: pripojeni.platebni_ucet_id,
    typ: 'knihovni',
    castka_haleru: vysledekFio.info.zustatekHaleru,
    mena: vysledekFio.info.mena,
    platny_k: new Date().toISOString(),
    zdroj: ZDROJ_BANKY_API,
    integrace_pripojeni_id: integracePripojeniId,
  })

  await supabase.from('integrace_pripojeni').update({
    stav: 'pripojeno',
    posledni_sync_kdy: new Date().toISOString(),
    posledni_sync_pocet_radku: pocetNovych,
    posledni_chyba: null,
  }).eq('id', integracePripojeniId).is('odpojeno_kdy', null)

  return dokoncit({ stav: 'ok', pocetNovychRadku: pocetNovych })
}

/**
 * Je čas synchronizovat tohle připojení znovu? Čistá logika (žádné IO),
 * testovatelná bez databáze — `interval_synchronizace_minut` je
 * volitelný VLASTNÍ odstup per připojení (zadání §2), navíc k tomu, jak
 * často vůbec běží naplánovaná úloha (to řídí jen `.github/workflows/`,
 * appka to tady nezdvojuje).
 */
export function jeNaCaseSynchronizovat(
  posledniSyncKdy: string | null,
  intervalSynchronizaceMinut: number | null,
  ted: Date = new Date(),
): boolean {
  if (!posledniSyncKdy) return true
  if (intervalSynchronizaceMinut === null) return true
  const uplynuloMinut = (ted.getTime() - new Date(posledniSyncKdy).getTime()) / 60_000
  return uplynuloMinut >= intervalSynchronizaceMinut
}

/** Všechna aktivní Fio připojení napříč VŠEMI tenanty, u kterých už má smysl zkusit sync — appka je zpracuje jedno po druhém (appka je read-only, žádný paralelní zápis do stejné banky). */
export async function vsechnaAktivniFioPripojeni(): Promise<{ id: string }[]> {
  const supabase = klientSluzby()
  if (!supabase) return []

  const { data } = await supabase
    .from('integrace_pripojeni')
    .select('id, posledni_sync_kdy, interval_synchronizace_minut')
    .eq('oblast', 'banka')
    .eq('rezim', 'zakaznicky')
    .eq('poskytovatel', 'fio')
    .not('platebni_ucet_id', 'is', null)
    .is('odpojeno_kdy', null)

  const vsechna = (data ?? []) as { id: string; posledni_sync_kdy: string | null; interval_synchronizace_minut: number | null }[]
  return vsechna
    .filter((p) => jeNaCaseSynchronizovat(p.posledni_sync_kdy, p.interval_synchronizace_minut))
    .map((p) => ({ id: p.id }))
}
