/**
 * Jedno kolo nového přečtení faktur (Finance Fáze 0, krok 8) — řízení bez
 * IO a bez `server-only`: databázi, úložiště a AI dostává zvenku
 * (lib/faktury-precteni-sync.ts), takže se testuje s falešnými
 * (scripts/finance-precteni.test.mjs).
 *
 * Jedno kolo = nejvýš JEDEN doklad (stránka má 60 s, AI čte až desítky
 * sekund). Obrazovka volá kola za sebou, dokud je otevřená a běh běží.
 *
 * POŘADÍ A POJISTKY:
 *   1. Málo času do konce volání → nic nezabírá, „pokračovat".
 *   2. Zabrání (databáze): limit za minutu, počet, jen faktury se souborem,
 *      bez duplicity a bez platby, nikdy podruhé.
 *   3. Soubor ze soukromého úložiště; jiný než PDF/fotka, větší než 8 MB
 *      nebo s víc než MAX_STRAN stranami se AI NEPOSÍLÁ (přeskočeno).
 *   4. Rezervace horní meze ceny PŘED voláním AI — nevejde-li se do stropu,
 *      databáze běh zastaví a AI se nevolá.
 *   5. AI: bez klíče nebo chyba účtu → doklad se vrátí a běh se ZASTAVÍ
 *      (první chyba účtu, nikdy druhý pokus); dočasná chyba → doklad se
 *      vrátí (tři chyby po sobě běh zastaví databáze); trvalá → chyba
 *      u dokladu.
 *   6. Přečteno → kontrola (lib/faktury-precteni-kontrola.ts) → NÁVRH.
 *      Faktura se nemění.
 *   7. Výjimka kdekoli po zabrání: před voláním AI se doklad vrátí do
 *      fronty („vraceno"); po zavolání AI je to chyba u dokladu (AI se
 *      mohla zaplatit — automaticky se znovu nečte). Nepovede-li se ani
 *      to, položku po 10 minutách uzavře databáze (app.precteni_nedokoncene).
 *      Výjimka pak jde dál volajícímu.
 */

import { zkontrolovatPrecteni, type KontextKontroly, type RadekRozpisu, type HodnotyNavrhu } from './faktury-precteni-kontrola.ts'
import { cenaZaTokeny, odhadDokladu, typSouboru, type MimeDokladu } from './faktury-precteni-odhad.ts'
import type { PodkladZnovu, VysledekZnovu } from './faktury-precteni-znovu.ts'

/** Nejméně času, který musí zbýt, aby se kolo vůbec pustilo do dokladu. */
export const MIN_CAS_NA_DOKLAD_MS = 25_000
/** Rezerva na zápis výsledku po volání AI. */
export const REZERVA_ZAPISU_MS = 3_000
export const MAX_VELIKOST_SOUBORU = 8 * 1024 * 1024

export type Zabrani =
  | { vysledek: 'faktura'; faktura: string; soubor: string }
  | { vysledek: 'cekat'; cekatMs: number }
  | { vysledek: 'konec'; duvod: string }

/** Výsledek pro public.precteni_zapsat (klíče přesně podle databáze). */
export type ZapisVysledku =
  | {
      stav: 'navrh' | 'ke_kontrole'
      hodnoty: HodnotyNavrhu
      rozpis_dph: RadekRozpisu[]
      duvody: string[]
      poznamky: string[]
      model: string
      verze: string
      tokeny_vstup: number
      tokeny_vystup: number
      cena_mikro_usd: number
    }
  | { stav: 'chyba' | 'preskoceno' | 'vraceno'; duvod: string; tokeny_vstup: number; tokeny_vystup: number; cena_mikro_usd: number }

export type RepoPrecteni = {
  zabrat(beh: string): Promise<Zabrani>
  /** Soubor z úložiště; null = soubor v úložišti není. */
  stahnout(soubor: string): Promise<Uint8Array | null>
  rezervovat(beh: string, faktura: string, horniMikroUsd: number): Promise<boolean>
  zapsat(beh: string, faktura: string, vysledek: ZapisVysledku): Promise<void>
  zastavit(beh: string, duvod: string): Promise<void>
}

export type AiPrecteni = (podklad: PodkladZnovu, moznosti: { casovyLimitMs: number }) => Promise<VysledekZnovu>

export type VysledekKola =
  | { stav: 'pokracovat'; faktura: string | null; vysledek: ZapisVysledku['stav'] | null; cekatMs: number }
  | { stav: 'konec'; duvod: string }
  | { stav: 'zastaveno'; duvod: string }

export const DUVOD_BEZ_KLICE = 'AI není nastavená (na serveru chybí ANTHROPIC_API_KEY) — čtení se zastavilo.'

export const DUVOD_SPADLO_PO_AI = 'Čtení dokladu spadlo po zavolání AI — doklad se automaticky znovu nečte, zkontrolujte ho ručně.'
export const DUVOD_SPADLO_PRED_AI = 'Kolo čtení spadlo dřív, než se zavolala AI — doklad se vrátil do fronty.'

const bezCeny = { tokeny_vstup: 0, tokeny_vystup: 0, cena_mikro_usd: 0 }

export async function zpracovatKolo(
  beh: string,
  z: { repo: RepoPrecteni; ai: AiPrecteni; kontrola: KontextKontroly; ted: () => number; konecMs: number },
): Promise<VysledekKola> {
  if (z.konecMs - z.ted() < MIN_CAS_NA_DOKLAD_MS) return { stav: 'pokracovat', faktura: null, vysledek: null, cekatMs: 0 }

  const zabrano = await z.repo.zabrat(beh)
  if (zabrano.vysledek === 'konec') return { stav: 'konec', duvod: zabrano.duvod }
  if (zabrano.vysledek === 'cekat') return { stav: 'pokracovat', faktura: null, vysledek: null, cekatMs: zabrano.cekatMs }
  const { faktura } = zabrano

  // Kde kolo je — podle toho se při výjimce doklad vrátí, nebo uzavře chybou.
  const stav: { aiVolana: boolean; tokeny: typeof bezCeny } = { aiVolana: false, tokeny: bezCeny }
  try {
    return await dokoncitKolo(beh, faktura, zabrano.soubor, z, stav)
  } catch (e) {
    // Text výjimky (databáze, úložiště) do důvodu nejde — obrazovka ho ukazuje; jen do logu volajícího.
    try {
      await z.repo.zapsat(beh, faktura, stav.aiVolana
        ? { stav: 'chyba', duvod: DUVOD_SPADLO_PO_AI, ...stav.tokeny }
        : { stav: 'vraceno', duvod: DUVOD_SPADLO_PRED_AI, ...bezCeny })
    } catch {
      // Zápis nejde (třeba databáze) — položku uzavře app.precteni_nedokoncene.
    }
    throw e
  }
}

async function dokoncitKolo(
  beh: string,
  faktura: string,
  soubor: string,
  z: { repo: RepoPrecteni; ai: AiPrecteni; kontrola: KontextKontroly; ted: () => number; konecMs: number },
  stav: { aiVolana: boolean; tokeny: typeof bezCeny },
): Promise<VysledekKola> {
  const vratit = async (duvod: string) => {
    await z.repo.zapsat(beh, faktura, { stav: 'vraceno', duvod, ...bezCeny })
  }
  const preskocit = async (duvod: string): Promise<VysledekKola> => {
    await z.repo.zapsat(beh, faktura, { stav: 'preskoceno', duvod, ...bezCeny })
    return { stav: 'pokracovat', faktura, vysledek: 'preskoceno', cekatMs: 0 }
  }

  let data: Uint8Array | null
  try {
    data = await z.repo.stahnout(soubor)
  } catch {
    await vratit('Soubor faktury se nepodařilo stáhnout z úložiště.')
    return { stav: 'pokracovat', faktura, vysledek: 'vraceno', cekatMs: 0 }
  }
  if (data === null) return preskocit('Soubor faktury v úložišti Foodtabu není.')
  if (data.length === 0) return preskocit('Soubor faktury je prázdný.')
  if (data.length > MAX_VELIKOST_SOUBORU) {
    return preskocit(`Soubor je na čtení přes AI moc velký (${Math.round(data.length / 1024 / 1024)} MB, nejvýš 8 MB).`)
  }
  const mime: MimeDokladu | null = typSouboru(data)
  if (mime === null) return preskocit('Soubor není PDF ani fotka (JPEG, PNG, WebP) — AI ho nepřečte.')

  const odhad = odhadDokladu(data, mime)
  if (odhad.preskocit) return preskocit(odhad.preskocit)

  // Rezervace horní meze PŘED voláním AI. false = strop by se překročil
  // (databáze běh zastavila a položku smazala) nebo běh už neběží.
  if (!(await z.repo.rezervovat(beh, faktura, odhad.horniMikroUsd))) {
    return { stav: 'zastaveno', duvod: 'Došel rozpočet nebo se čtení zastavilo — další doklad by mohl strop překročit, AI se nevolala.' }
  }

  const casovyLimitMs = Math.max(1_000, z.konecMs - z.ted() - REZERVA_ZAPISU_MS)
  stav.aiVolana = true
  const r = await z.ai({ data, mime }, { casovyLimitMs })

  if (r.stav === 'bez_klice' || r.stav === 'ucet') {
    const duvod = r.stav === 'bez_klice' ? DUVOD_BEZ_KLICE : r.duvod
    await vratit(duvod)
    await z.repo.zastavit(beh, duvod)
    return { stav: 'zastaveno', duvod }
  }
  const cena = cenaZaTokeny(r.tokenyVstup, r.tokenyVystup)
  const tokeny = { tokeny_vstup: r.tokenyVstup, tokeny_vystup: r.tokenyVystup, cena_mikro_usd: cena }
  stav.tokeny = tokeny
  if (r.stav === 'chyba') {
    await z.repo.zapsat(beh, faktura, { stav: r.docasna ? 'vraceno' : 'chyba', duvod: r.duvod, ...tokeny })
    return { stav: 'pokracovat', faktura, vysledek: r.docasna ? 'vraceno' : 'chyba', cekatMs: 0 }
  }

  const k = await zkontrolovatPrecteni(r.precteni, z.kontrola)
  await z.repo.zapsat(beh, faktura, {
    stav: k.stav,
    hodnoty: k.hodnoty,
    rozpis_dph: k.rozpis,
    duvody: k.duvody,
    poznamky: k.poznamky,
    model: r.model,
    verze: r.verze,
    ...tokeny,
  })
  return { stav: 'pokracovat', faktura, vysledek: k.stav, cekatMs: 0 }
}

/**
 * Kdo smí čtení SPUSTIT (a pokračovat v něm — každé kolo stojí peníze):
 * jen majitel firmy. Správce faktur smí běh zastavit a návrhy potvrdit,
 * spustit ne. Databáze to rozhoduje znovu (app.precteni_zalozit_beh,
 * app.is_owner). ROZHODNOUT: (otázka 251).
 */
export function smiSpustitPrecteni(kontext: { jeMajitel: boolean } | null | undefined): boolean {
  return kontext?.jeMajitel === true
}

/**
 * Soubor faktury smí být jen ve složce firmy (`<firma>/…`), bez „..",
 * „." a prázdných částí. Cestu vrací databáze z řádku faktury
 * (app.precteni_soubor hlídá totéž); tady je to druhá linie před
 * stažením klientem služby (lib/faktury-precteni-sync.ts).
 */
export function souborFirmy(tenantId: string, soubor: string): boolean {
  if (typeof tenantId !== 'string' || typeof soubor !== 'string' || tenantId === '') return false
  return soubor.startsWith(`${tenantId}/`) && !soubor.split('/').some((c) => c === '..' || c === '.' || c === '')
}
