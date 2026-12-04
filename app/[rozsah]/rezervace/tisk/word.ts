import 'server-only'

import { DokumentNecitelny, prazdnyNahled, precistDocx, type NahledDocx } from '@/lib/docx-nahled'
import { MAX_ZNAKU_WORDU, delkaNahledu, type PrilohaTisku } from '@/lib/rezervace-tisk-prilohy'

import { stahnoutPrilohu } from '../data'

/**
 * Dokumenty Word k tisku, převedené stejně jako v náhledu (lib/docx-nahled.ts).
 * Stahuje je uživatelský klient (`stahnoutPrilohu`), takže čtení hlídá
 * politika kbelíku. Jeden po druhém — v paměti je vždycky jen jeden.
 *
 * Co se nepodařilo přečíst, dostane `duvod` a vypíše se mezi netištěnými.
 */
export async function pripravitWordy(
  prilohy: readonly PrilohaTisku[],
  cesty: ReadonlyMap<string, string>,
): Promise<{ prilohy: PrilohaTisku[]; wordy: Map<string, NahledDocx> }> {
  const wordy = new Map<string, NahledDocx>()
  const hotove: PrilohaTisku[] = []
  let znaku = 0

  const precti = async (id: string): Promise<string | null> => {
    const bajty = await stahnoutPrilohu(cesty.get(id) ?? '')
    if (!bajty) return 'soubor se nepodařilo načíst'
    let nahled: NahledDocx
    try {
      nahled = precistDocx(bajty)
    } catch (e) {
      if (!(e instanceof DokumentNecitelny)) throw e
      return 'dokument se nepodařilo přečíst'
    }
    if (prazdnyNahled(nahled)) return 'v dokumentu není žádný text k vytištění'
    const delka = delkaNahledu(nahled)
    if (znaku + delka > MAX_ZNAKU_WORDU) return 'na jeden tisk je v dokumentech moc textu, vytiskněte kratší období'
    znaku += delka
    wordy.set(id, nahled)
    return null
  }

  for (const p of prilohy) {
    hotove.push(p.druh === 'word' && !p.duvod ? { ...p, duvod: await precti(p.id) } : p)
  }
  return { prilohy: hotove, wordy }
}
