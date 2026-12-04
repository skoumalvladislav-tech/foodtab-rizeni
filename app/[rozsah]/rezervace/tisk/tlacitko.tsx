'use client'

import { useEffect } from 'react'

import Ikona from '../../ikona'
import { usePriprava } from './prilohy'

/** Okno tisku, až mají všechny obrázky data — bez nich by na papíře zůstalo prázdné místo. */
async function vytisknout() {
  const obrazky = [...document.querySelectorAll<HTMLImageElement>('.ds-tisk img')].filter((o) => !o.complete)
  await Promise.all(
    obrazky.map(
      (o) =>
        new Promise((hotovo) => {
          o.addEventListener('load', hotovo, { once: true })
          o.addEventListener('error', hotovo, { once: true })
        }),
    ),
  )
  window.print()
}

/**
 * „Vytisknout“ na tiskové stránce — otevře okno tisku prohlížeče.
 *
 * `hned`: přišlo se tlačítkem z kalendáře nebo z Rozpisu (`?hned=1`),
 * takže okno tisku se otevře samo, jednou. Parametr se pak z adresy
 * odebere, ať se po obnovení stránky nebo po změně voleb neotevírá znovu.
 *
 * Čeká na přílohy (PDF a fotky připravuje prohlížeč, prilohy.tsx). Kdo
 * čekat nechce, zaškrtne Bez příloh.
 */
export function TlacitkoTisku({ hned }: { hned: boolean }) {
  const { hotovo, celkem } = usePriprava()
  const pripraveno = hotovo >= celkem

  useEffect(() => {
    if (!hned) return
    const adresa = new URL(window.location.href)
    adresa.searchParams.delete('hned')
    window.history.replaceState(window.history.state, '', adresa.pathname + adresa.search)
  }, [hned])

  // Bez „už jsem tiskl“ v useRef: React ve vývoji pouští efekt dvakrát
  // (s úklidem mezi tím) a zámek by úklidem zrušený tisk už nepustil.
  // Jednou to zajistí úklid časovače; `pripraveno` se zpátky nevrací.
  useEffect(() => {
    if (!hned || !pripraveno) return
    // Až po vykreslení listu — jinak by náhled tisku mohl zachytit stránku bez písma.
    const casovac = window.setTimeout(() => void vytisknout(), 300)
    return () => window.clearTimeout(casovac)
  }, [hned, pripraveno])

  return (
    <button type="button" className="ft-tl ft-tl-male ft-tl-hlavni" disabled={!pripraveno} onClick={() => void vytisknout()}>
      <Ikona klic="tisk" velikost={15} /> {pripraveno ? 'Vytisknout' : `Připravují se přílohy (${hotovo} z ${celkem})…`}
    </button>
  )
}
