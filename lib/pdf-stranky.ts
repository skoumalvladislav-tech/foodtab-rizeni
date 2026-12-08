/**
 * Stránky PDF jako obrázky — jediný způsob, jak dostat PDF na papír spolu
 * se stránkou Foodtabu. `<iframe>` ani `<embed>` s PDF Chrome do tisku
 * stránky nevloží (zůstane prázdný rámeček), a složit jedno PDF na
 * serveru by znamenalo překreslit do PDF i přehled.
 *
 * Kreslí pdf.js (pdfjs-dist, Mozilla). Verze 4.10.38 schválně: má
 * dekodéry skenů (JBIG2, JPEG 2000) v sobě, od řady 5 se stahují zvlášť
 * a bez nich by naskenovaná smlouva vyšla prázdná. `isEvalSupported:
 * false` = z cizího souboru se nespustí žádný kód.
 *
 * pdf.js i plátno dostává modul zvenku: v prohlížeči
 * app/[rozsah]/rezervace/tisk/prilohy.tsx, v testu Node
 * (scripts/rezervace-tisk-prilohy.test.mjs) nad skutečným PDF.
 */

import type * as Pdfjs from 'pdfjs-dist'

import { pocet } from './sklonovani.ts'

/** Příloha nejde vytisknout. `message` je věta pro člověka, začíná malým písmenem. */
export class PrilohaNejde extends Error {}

/**
 * Delší strana obrázku v bodech. A4 na výšku se tiskne asi 25 cm vysoká,
 * takže je to něco přes 200 bodů na palec — drobné písmo je čitelné
 * a obrázek má do 4 milionů bodů (telefon unese 16).
 */
export const DELSI_STRANA = 2200

/** Měřítko vykreslení; plakát se zmenší, vizitka se nezvětší přes 4×. */
export function meritkoStranky(sirka: number, vyska: number): number {
  return Math.min(DELSI_STRANA / Math.max(sirka, vyska), 4)
}

export type StrankaPdf<T> = { obrazek: T; sirka: number; vyska: number }

/**
 * Vykreslí všechny stránky PDF, jednu po druhé na jedno plátno (v paměti
 * je vždycky jen jedna). Víc stránek než `nejvicStran` = nevykreslí se
 * ŽÁDNÁ: půlka smlouvy na papíře vypadá jako celá.
 *
 * Stránka na šířku se otočí o 90°, ať na papíru na výšku zabere celý list.
 */
export async function strankyPdf<P extends HTMLCanvasElement, T>(
  pdfjs: Pick<typeof Pdfjs, 'getDocument'>,
  data: Uint8Array,
  {
    nejvicStran,
    platno,
    naObrazek,
    signal,
  }: {
    nejvicStran: number
    platno: (sirka: number, vyska: number) => P
    naObrazek: (platno: P) => Promise<T>
    signal?: AbortSignal
  },
): Promise<StrankaPdf<T>[]> {
  const ukol = pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false, verbosity: 0 })
  const zrusit = () => void ukol.destroy()
  signal?.addEventListener('abort', zrusit, { once: true })
  try {
    const pdf = await ukol.promise
    if (pdf.numPages > nejvicStran) {
      throw new PrilohaNejde(
        nejvicStran > 0
          ? `má ${pocet(pdf.numPages, 'stranu', 'strany', 'stran')} a na tenhle tisk se jich vejde už jen ${nejvicStran}`
          : 'na tenhle tisk se už další stránky PDF nevejdou',
      )
    }
    const stranky: StrankaPdf<T>[] = []
    for (let i = 1; i <= pdf.numPages; i++) {
      const strana = await pdf.getPage(i)
      const puvodni = strana.getViewport({ scale: 1 })
      const viewport = strana.getViewport({
        scale: meritkoStranky(puvodni.width, puvodni.height),
        rotation: puvodni.width > puvodni.height ? (strana.rotate + 90) % 360 : strana.rotate,
      })
      const sirka = Math.max(1, Math.round(viewport.width))
      const vyska = Math.max(1, Math.round(viewport.height))
      const p = platno(sirka, vyska)
      const kresba = p.getContext('2d')
      if (!kresba) throw new PrilohaNejde('na vykreslení stránek nestačila paměť')
      // `print` = co má být na papíře (i vyplněná pole formuláře), a bez
      // čekání na překreslení obrazovky — vykreslí se i v kartě na pozadí.
      await strana.render({ canvasContext: kresba, viewport, intent: 'print' }).promise
      stranky.push({ obrazek: await naObrazek(p), sirka, vyska })
      strana.cleanup()
    }
    return stranky
  } catch (e) {
    if (e instanceof PrilohaNejde) throw e
    const jmeno = e instanceof Error ? e.name : ''
    if (jmeno === 'PasswordException') throw new PrilohaNejde('PDF je zamčené heslem')
    throw new PrilohaNejde('PDF se nepodařilo přečíst', { cause: e })
  } finally {
    signal?.removeEventListener('abort', zrusit)
    // Bez čekání: nad poškozeným PDF nemusí úklid nikdy skončit.
    ukol.destroy().catch(() => {})
  }
}
