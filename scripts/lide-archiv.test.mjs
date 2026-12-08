#!/usr/bin/env node
/**
 * Lidé a Archiv — kdo kam patří (lib/lide-archiv.ts, 2. 12. 2026).
 *
 * Pusť `node scripts/lide-archiv.test.mjs`.
 *
 * `rozdelitLidi` je JEDINÉ místo, které rozhoduje, kdo je v Lidech a kdo
 * v Archivu — obě stránky ji volají. Kdyby se rozdělení rozbilo, člověk
 * by byl v obou seznamech, nebo v žádném. Co z toho stránky opravdu
 * vykreslí a co udělají tlačítka, ověřuje `scripts/prava-osob.test.mjs`
 * (oddíly 10 a 11) na skutečných stránkách; přesun samotný a jeho
 * pojistku databáze `supabase/tests/krok145_scenar.sql`.
 */

import { adresaModulu } from './vykreslit.mjs'

const { rozdelitLidi, popisekArchivu, adresaArchivu, adresaLidi } = await import(
  adresaModulu('lib/lide-archiv.ts', [])
)

let chyb = 0
const ma = (popis, sk, ce) => {
  const ok = JSON.stringify(sk) === JSON.stringify(ce)
  if (!ok) chyb++
  console.log(`  ${ok ? 'OK   ' : 'CHYBA'} ${popis}${ok ? '' : ` → ${JSON.stringify(sk)} ≠ ${JSON.stringify(ce)}`}`)
}

console.log('== Rozdělení na Lidi a Archiv ==')
{
  const lide = [
    { id: 'a', deleted_at: null },
    { id: 'b', deleted_at: '2026-09-20T08:00:00Z' },
    { id: 'c', deleted_at: null },
    { id: 'd', deleted_at: '2026-11-30T21:15:00Z' },
    { id: 'e', deleted_at: '2026-10-01T00:00:00Z' },
  ]
  const { zivi, archiv } = rozdelitLidi(lide)
  ma('živí: jen bez deleted_at, v pořadí, v jakém přišli', zivi.map((z) => z.id), ['a', 'c'])
  ma('Archiv: jen s deleted_at, poslední přesun nahoře', archiv.map((z) => z.id), ['d', 'e', 'b'])
  ma('nikdo se neztratil ani nezdvojil',
    [...zivi, ...archiv].map((z) => z.id).sort(), ['a', 'b', 'c', 'd', 'e'])
  ma('vstup zůstal nezměněný (stránka ho může číst dál)', lide.map((z) => z.id), ['a', 'b', 'c', 'd', 'e'])
  // Prázdný řetězec není datum přesunu — PostgREST ho nevrátí, ale
  // kdyby, člověk patří do Lidí, ne do Archivu bez data.
  ma('prázdné deleted_at = živý', rozdelitLidi([{ id: 'x', deleted_at: '' }]).zivi.length, 1)
  ma('prázdný vstup = dva prázdné seznamy', rozdelitLidi([]), { zivi: [], archiv: [] })
}

console.log('\n== Popisek odkazu do Archivu ==')
ma('0 → Archiv je prázdný', popisekArchivu(0), 'Archiv je prázdný')
ma('1 → 1 člověk', popisekArchivu(1), 'Archiv · 1 člověk')
ma('2 → 2 lidé', popisekArchivu(2), 'Archiv · 2 lidé')
ma('4 → 4 lidé', popisekArchivu(4), 'Archiv · 4 lidé')
ma('5 → 5 lidí', popisekArchivu(5), 'Archiv · 5 lidí')
ma('9 → 9 lidí', popisekArchivu(9), 'Archiv · 9 lidí')

console.log('\n== Adresy ==')
ma('Archiv ve firmě', adresaArchivu('firma'), '/firma/nastaveni/lide/archiv')
ma('Archiv na pobočce', adresaArchivu('centrum'), '/centrum/nastaveni/lide/archiv')
ma('Lidé ve firmě', adresaLidi('firma'), '/firma/nastaveni/lide')

console.log(chyb === 0 ? '\nVŠECHNO PROŠLO' : `\nSELHALO: ${chyb}`)
process.exit(chyb === 0 ? 0 : 1)
