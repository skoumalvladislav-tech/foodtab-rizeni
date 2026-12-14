#!/usr/bin/env node
/**
 * Moje docházka → Výdělek a Zálohy, Výdělky → Po dnech.
 *
 * Do 29. 11. 2026 jedna záložka Můj účet (24. 9. 2026 večer). Od
 * rozdělení Docházky (docs/dochazka-menu-navrh.md) jsou to dvě záložky
 * Moje docházky nad toutéž funkcí muj_pracovni_ucet a úseky po dnech
 * jsou na Moje docházce (moje-useky.tsx).
 *
 * Pusť `node scripts/ucet.test.mjs` (Node 22.6+ s odstraňováním typů;
 * na starším `node --experimental-strip-types scripts/ucet.test.mjs`).
 *
 * ---------------------------------------------------------------------
 * CO SE TU OVĚŘUJE — VYKRESLENÍM, NE ČTENÍM ZDROJÁKU
 *
 *   1. ucet.tsx v obou režimech se stub daty: Výdělek bez záloh, Zálohy
 *      bez výdělku po dnech; „bez sazby“ místo „0 Kč“, průběžný
 *      zůstatek, záporný zůstatek slovy, stav záloh, přehledové karty,
 *      a co zmizí při „jen_ukazat“ a „neukazovat“
 *   2. Po dnech (po-dnech.tsx): buňky dnů, „bez sazby“, štítky, Celkem,
 *      nenasazená databáze
 *   3. Které záložky se kreslí (zalozky-prava.ts) s podstrčenou
 *      databází — obě sady, každé právo svou záložku — a lišta kreslí
 *      jen sadu aktivní záložky
 *   4. STRÁNKY Výdělek a Zálohy (ucet/stranka.tsx) s podstrčeným
 *      serverem: ptá se na SVŮJ záznam, bez záznamu se databáze nezeptá,
 *      funkce nedostane žádný parametr zaměstnance, měsíc z provozního
 *      dne (ne z hodin serveru), běžící × uzavřený měsíc, do budoucna se
 *      nechodí, zálohy k potvrzení jen v Zálohách a i při „neukazovat“,
 *      volba firmy u prázdného měsíce z nastavení, nenasazeno se promine,
 *      jiná chyba ne; tenké stránky předají správný režim; přesměrování
 *      staré adresy; Moje úseky (komponenta + zapojení na Moje docházce)
 *   Ve štítcích ani vysvětlivkách není, ČÍM se záloha potvrdila (PIN,
 *   telefon, majitel — od migrace zalohy_potvrzeni): řádek to nenese.
 *   5. Kontrakt s migrací: jména parametrů a sloupců obou funkcí se
 *      vezmou z 20260925130000 a řádek z nich projde až do buněk
 *
 * ---------------------------------------------------------------------
 * ČEHO SE TÍM NEDOSÁHNE
 *
 * Že databáze vrátí jen MŮJ účet a že součty sedí se mzdou, tohle
 * neověří — to hlídá supabase/tests/krok59_scenar.sql (a workflow
 * Databáze na opravdovém PostgreSQL). Vzhled (karty místo tabulky pod
 * 560 px obsahu, tmavý režim) taky ne; na to je snímek obrazovky.
 */

import fs from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { nactiKomponentu, nactiModul } from './vykreslit.mjs'

let chyb = 0
const ma = (popis, sk, ce) => {
  const ok = sk === ce
  if (!ok) chyb++
  console.log(`  ${ok ? 'OK   ' : 'CHYBA'} ${popis}${ok ? '' : ` → ${JSON.stringify(sk)} ≠ ${JSON.stringify(ce)}`}`)
}

const KOREN = new URL('..', import.meta.url)
const REACT = JSON.stringify(import.meta.resolve('react'))
const js = (kod) => 'data:text/javascript,' + encodeURIComponent(kod)

/** Odkaz mimo Next: obyčejné <a>. */
const ODKAZ = js(
  `import { createElement } from ${REACT}\n` +
    'export default function Link({ href, children, ...z }) {\n' +
    '  return createElement("a", { href, ...z }, children)\n' +
    '}\n',
)

/** Text z HTML: bez značek, pevné mezery na obyčejné. */
const text = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/[  ]/g, ' ')
    .replace(/—nic/g, '—')
    .replace(/\s+/g, ' ')
    .trim()

/** „0 Kč“ jako samostatná částka — ne konec „10 Kč“ ani „1 000 Kč“. */
const nulaKorun = (html) => /(?<![\d\s ])0[\s ]Kč/.test(html)

/** Buňky řádku dne (bez sloupce Den), jako text. */
function radek(html, den) {
  const m = html.match(new RegExp(`<tr[^>]*data-den="${den}"[^>]*>([\\s\\S]*?)</tr>`))
  if (!m) return null
  return [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => text(x[1]))
}

/** Hodnoty z karty dne na telefonu (dd), jako text. */
function karta(html, den) {
  const m = html.match(new RegExp(`<li[^>]*data-den="${den}"[^>]*>([\\s\\S]*?)</li>`))
  if (!m) return null
  return [...m[1].matchAll(/<dd>([\s\S]*?)<\/dd>/g)].map((x) => text(x[1]))
}

/** Záhlaví sloupců tabulky. */
const zahlavi = (html) =>
  [...(html.match(/<thead>([\s\S]*?)<\/thead>/)?.[1] ?? '').matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
    text(m[1]),
  )

/** Přehledové karty: titulek → hodnota a popisy. */
function karty(html) {
  const ven = {}
  for (const a of html.matchAll(/<article class="ds-kpi">([\s\S]*?)<\/article>/g)) {
    const titulek = text((a[1].match(/<h2 class="ds-kpi-titulek">([\s\S]*?)<\/h2>/) ?? ['', ''])[1])
    const hodnota = text((a[1].match(/<p class="ds-kpi-hodnota[^"]*">([\s\S]*?)<\/p>/) ?? ['', ''])[1])
    const popisy = [...a[1].matchAll(/<p class="ds-kpi-popis"([^>]*)>([\s\S]*?)<\/p>/g)].map((p) => ({
      text: text(p[2]),
      spatne: p[1].includes('data-tone="bad"'),
    }))
    ven[titulek] = { hodnota, popisy }
  }
  return ven
}
const varovani = (k) => (k?.popisy ?? []).filter((p) => p.spatne).map((p) => p.text)

console.log('\n== Detektory samy umějí spadnout ==')
ma('„0 Kč“ pozná', nulaKorun('0 Kč'), true)
ma('„10 Kč“ za nulu nepovažuje', nulaKorun('10 Kč'), false)
ma('radek() najde řádek i s buňkou, která má třídu',
  JSON.stringify(radek('<tr data-den="x"><th>a</th><td>1</td><td class="c">2</td></tr>', 'x')), '["1","2"]')

/* ======================================================================
   1. MŮJ VÝDĚLEK A MOJE ZÁLOHY — kreslicí část (ucet.tsx, `rezim`)
   ====================================================================== */

const Ucet = await nactiKomponentu('app/[rozsah]/dochazka/ucet/ucet.tsx', [['next/link', ODKAZ]])

const den = (r) => ({
  odpracovano_minut: 0,
  hodinova_haleru: null,
  vydelano_haleru: null,
  sazba_chybi: false,
  zalohy_haleru: 0,
  zaloh: 0,
  zaloh_nepotvrzenych: 0,
  zustatek_haleru: 0,
  zustatek_neuplny: false,
  zobrazeni: 'odecitat',
  ...r,
})

// Tatáž čísla jako Zuzana v krok59 (bez dne 7. 5.): dvě zálohy v jeden
// den, den jen se zálohou, změna sazby.
const ZUZANA = [
  den({ den: '2026-05-04', odpracovano_minut: 480, hodinova_haleru: 20000, vydelano_haleru: 160000,
    zalohy_haleru: 70000, zaloh: 2, zaloh_nepotvrzenych: 1, zustatek_haleru: 90000 }),
  den({ den: '2026-05-05', odpracovano_minut: 270, hodinova_haleru: 20000, vydelano_haleru: 90000,
    zustatek_haleru: 180000 }),
  den({ den: '2026-05-10', zalohy_haleru: 30000, zaloh: 1, zaloh_nepotvrzenych: 1, zustatek_haleru: 150000 }),
  den({ den: '2026-05-20', odpracovano_minut: 360, hodinova_haleru: 26000, vydelano_haleru: 156000,
    zustatek_haleru: 306000 }),
]

// Tomáš: první den bez sazby, záloha ten den → zůstatek záporný.
const TOMAS = [
  den({ den: '2026-05-04', odpracovano_minut: 240, sazba_chybi: true, zalohy_haleru: 10000, zaloh: 1,
    zaloh_nepotvrzenych: 1, zustatek_haleru: -10000, zustatek_neuplny: true }),
  den({ den: '2026-05-21', odpracovano_minut: 120, hodinova_haleru: 15000, vydelano_haleru: 30000,
    zustatek_haleru: 20000, zustatek_neuplny: true }),
]

// Volbu firmy posílá stránka; s řádky je to jejich `zobrazeni`.
const ucet = (rezim, radky, obdobi = 'tento', zobrazeni = radky[0]?.zobrazeni ?? 'odecitat', sazby = 'hruba') => {
  const zaklad = rezim === 'vydelek' ? 'muj-vydelek' : 'moje-zalohy'
  return renderToStaticMarkup(
    createElement(Ucet, {
      rezim,
      radky,
      zobrazeni,
      sazby,
      mesic: '2026-05-01',
      obdobi,
      predchozi: { href: `/cerna-perla/dochazka/${zaklad}?mesic=2026-04`, mesic: '2026-04-01' },
      nasledujici: obdobi === 'tento' ? null : { href: `/cerna-perla/dochazka/${zaklad}?mesic=2026-06`, mesic: '2026-06-01' },
    }),
  )
}
const vyd = (radky, obdobi, zobrazeni) => ucet('vydelek', radky, obdobi, zobrazeni)
const zal = (radky, obdobi, zobrazeni) => ucet('zalohy', radky, obdobi, zobrazeni)

console.log('\n== Můj výdělek: dny ==')
const hV = vyd(ZUZANA)
ma('sloupce: Den · Odpracováno · Výdělek (žádné zálohy)', zahlavi(hV).join(' · '), 'Den · Odpracováno · Výdělek')
ma('4. 5.: hodiny a výdělek se sazbou', JSON.stringify(radek(hV, '2026-05-04')), JSON.stringify(['8 h 0 min', '1 600 Kč200 Kč/h']))
ma('20. 5.: nová sazba ke dni', JSON.stringify(radek(hV, '2026-05-20')), JSON.stringify(['6 h 0 min', '1 560 Kč260 Kč/h']))
ma('den jen se zálohou (10. 5.) ve Výdělku není', radek(hV, '2026-05-10'), null)
ma('den je popsaný zkratkou dne v týdnu', /<th scope="row">po 4\. 5\.<\/th>/.test(hV), true)
ma('telefon: karta dne říká totéž co tabulka', JSON.stringify(karta(hV, '2026-05-04')), JSON.stringify(radek(hV, '2026-05-04')))
ma('ve Výdělku žádná částka zálohy ani její stav', /700 Kč|nepotvrzen/.test(text(hV)), false)

console.log('\n== Moje zálohy: dny ==')
const hZ = zal(ZUZANA)
ma('sloupce: Den · Zálohy · Zůstatek', zahlavi(hZ).join(' · '), 'Den · Zálohy · Zůstatek')
ma('4. 5.: dvě zálohy (jedna čeká) a zůstatek',
  JSON.stringify(radek(hZ, '2026-05-04')), JSON.stringify(['700 Kč1 nepotvrzená', '900 Kč']))
ma('den jen se zálohou je tu', JSON.stringify(radek(hZ, '2026-05-10')), JSON.stringify(['300 Kčnepotvrzená', '1 500 Kč']))
ma('den bez zálohy (5. 5.) v Zálohách není', radek(hZ, '2026-05-05'), null)
ma('telefon: karta dne říká totéž co tabulka', JSON.stringify(karta(hZ, '2026-05-04')), JSON.stringify(radek(hZ, '2026-05-04')))
ma('potvrzená záloha má slovo „potvrzená“ — ne čím (PIN, telefon, majitel)',
  radek(zal([den({ den: '2026-05-02', zalohy_haleru: 5000, zaloh: 1, zustatek_haleru: -5000 })]), '2026-05-02')?.[0],
  '50 Kčpotvrzená')
/*
  Od 25. 9. 2026 se záloha potvrzuje PINem na tabletu, v telefonu, nebo
  za zaměstnance majitelem (migrace zalohy_potvrzeni). Řádek účtu způsob nenese,
  takže účet nesmí tvrdit žádný — ani ve štítcích, ani ve vysvětlivkách.
*/
ma('o způsobu potvrzení nic netvrdí (nikde „PIN“, ani ve Výdělku)', /PIN/.test(text(hZ) + text(hV)), false)

console.log('\n== Přehledové karty ==')
const kV = karty(hV)
ma('Výdělek: jen karta Vyděláno', Object.keys(kV).join(' | '), 'Vyděláno do dneška')
ma('vyděláno = součet dnů', kV['Vyděláno do dneška']?.hodnota, '4 060 Kč')
ma('… z hodin', kV['Vyděláno do dneška']?.popisy[0]?.text, '18 h 30 min uzavřené docházky')
ma('… hrubá mzda, orientačně', kV['Vyděláno do dneška']?.popisy[1]?.text, 'hrubá mzda, orientačně')
ma('minulý měsíc: „Vyděláno za měsíc“', Object.keys(karty(vyd(ZUZANA, 'minuly'))).join(' | '), 'Vyděláno za měsíc')
const kZ = karty(hZ)
ma('Zálohy (odecitat): karty Zálohy a Zbývá', Object.keys(kZ).join(' | '), 'Zálohy | Zbývá k výplatě')
ma('zálohy = součet', kZ['Zálohy']?.hodnota, '1 000 Kč')
ma('… a kolik čeká na potvrzení', kZ['Zálohy']?.popisy.map((p) => p.text).join(' / '), '3 zálohy / 2 čekají na potvrzení')
ma('zbývá = zůstatek posledního dne', kZ['Zbývá k výplatě']?.hodnota, '3 060 Kč')
ma('… a od čeho se odečítá (vyděláno ze všech dnů)',
  kZ['Zbývá k výplatě']?.popisy.map((p) => p.text).join(' / '),
  'hrubá mzda minus zálohy, před daněmi a odvody / vyděláno 4 060 Kč')

console.log('\n== Bez sazby: „bez sazby“, nikdy „0 Kč“ ==')
const hTV = vyd(TOMAS)
const hTZ = zal(TOMAS)
ma('Výdělek, den bez sazby: „bez sazby“', JSON.stringify(radek(hTV, '2026-05-04')), JSON.stringify(['4 h 0 min', 'bez sazby']))
ma('v řádku bez sazby není „0 Kč“', nulaKorun(hTV.match(/<tr[^>]*data-den="2026-05-04"[\s\S]*?<\/tr>/)?.[0] ?? '0 Kč'), false)
ma('Výdělek, další den se sazbou', JSON.stringify(radek(hTV, '2026-05-21')), JSON.stringify(['2 h 0 min', '300 Kč150 Kč/h']))
ma('Zálohy, ten den: záloha a zůstatek „napřed“ se štítkem „část bez sazby“',
  JSON.stringify(radek(hTZ, '2026-05-04')), JSON.stringify(['100 Kčnepotvrzená', 'zálohy napřed 100 Kččást bez sazby']))
ma('záporný zůstatek slovy, ne „-100 Kč“', /-100|−100/.test(text(hTZ)), false)
const kTV = karty(hTV)
ma('karta vyděláno: částka se sazbou a varování', `${kTV['Vyděláno do dneška']?.hodnota} | ${varovani(kTV['Vyděláno do dneška'])}`,
  '300 Kč | 1 den bez sazby — v součtu chybí')
ma('karta zbývá: varování, že skutečně zbývá víc', varovani(karty(hTZ)['Zbývá k výplatě']).join(' / '), 'část dnů bez sazby — skutečně zbývá víc')
ma('jen dny bez sazby: vyděláno „bez sazby“', karty(vyd([TOMAS[0]]))['Vyděláno do dneška']?.hodnota, 'bez sazby')
ma('… i zbývá „bez sazby“', karty(zal([TOMAS[0]]))['Zbývá k výplatě']?.hodnota, 'bez sazby')
ma('… a v obou záložkách není „0 Kč“', nulaKorun(vyd([TOMAS[0]])) || nulaKorun(zal([TOMAS[0]])), false)

console.log('\n== Zálohy předběhly výdělek ==')
const PREDBEHL = [
  den({ den: '2026-05-02', odpracovano_minut: 60, hodinova_haleru: 20000, vydelano_haleru: 20000, zustatek_haleru: 20000 }),
  den({ den: '2026-05-03', zalohy_haleru: 70000, zaloh: 1, zustatek_haleru: -50000 }),
]
const kP = karty(zal(PREDBEHL))
ma('zbývá 0 Kč, ne záporné číslo', kP['Zbývá k výplatě']?.hodnota, '0 Kč')
ma('… a varování, o kolik', varovani(kP['Zbývá k výplatě']).join(' / '), 'zálohy předběhly výdělek o 500 Kč')
ma('den: „zálohy napřed 500 Kč“', radek(zal(PREDBEHL), '2026-05-03')?.[1], 'zálohy napřed 500 Kč')
const kHaler = karty(zal([den({ den: '2026-05-03', zalohy_haleru: 40, zaloh: 1, zustatek_haleru: -40 })]))
ma('přesah pod 50 haléřů: žádné „předběhly o 0 Kč“', varovani(kHaler['Zbývá k výplatě']).length, 0)

console.log('\n== Volba firmy: jen_ukazat a neukazovat ==')
const JEN = ZUZANA.map((r) => ({ ...r, zobrazeni: 'jen_ukazat', zustatek_haleru: null }))
const hJen = zal(JEN)
ma('jen_ukazat, Zálohy: bez sloupce Zůstatek', zahlavi(hJen).join(' · '), 'Den · Zálohy')
ma('… bez karty Zbývá', Object.keys(karty(hJen)).join(' | '), 'Zálohy')
ma('… a řekne proč', text(hJen).includes('Zálohy se tu od výdělku neodečítají — tak to firma nastavila.'), true)
ma('… a „zbývá“ nikde', /zbývá/i.test(text(hJen).replace('Zálohy se tu od výdělku neodečítají', '')), false)
ma('jen_ukazat, Výdělek: odkaz na Zálohy bez „co zbývá“',
  `${text(vyd(JEN)).includes('Zálohy jsou v záložce Zálohy.')} / ${/zbývá/i.test(text(vyd(JEN)))}`, 'true / false')
ma('odecitat, Výdělek: odkaz na Zálohy i s „co zbývá“',
  text(hV).includes('Zálohy a to, co zbývá k výplatě, jsou v záložce Zálohy.'), true)
const NIC = ZUZANA.filter((r) => r.hodinova_haleru !== null).map((r) => ({
  ...r, zobrazeni: 'neukazovat', zalohy_haleru: null, zaloh: null, zaloh_nepotvrzenych: null, zustatek_haleru: null,
}))
const hNicV = vyd(NIC)
ma('neukazovat, Výdělek: Den · Odpracováno · Výdělek a karta Vyděláno',
  `${zahlavi(hNicV).join(' · ')} | ${Object.keys(karty(hNicV)).join(' | ')}`, 'Den · Odpracováno · Výdělek | Vyděláno do dneška')
ma('… a o zálohách ani slovo (ani odkaz na záložku)', /zálohy|zálohách/i.test(text(hNicV)), false)
const hNicZ = zal(NIC)
ma('neukazovat, Zálohy: jen věta, že je firma neukazuje',
  text(hNicZ).includes('Přehled záloh tu firma neukazuje'), true)
ma('… žádná tabulka ani karta', `${hNicZ.includes('<table')} / ${hNicZ.includes('ds-kpi')}`, 'false / false')
ma('… a nic o zůstatku ani o tom, co zálohy jsou', /Zůstatek je výdělek|nestornované zálohy/.test(text(hNicZ)), false)

console.log('\n== Prázdný měsíc ==')
const prazdnyV = vyd([])
ma('Výdělek: věta, ne tabulka, žádné karty s nulou', `${prazdnyV.includes('<table')} / ${prazdnyV.includes('ds-kpi')}`, 'false / false')
ma('… „žádná uzavřená docházka“, a kdo je v práci, přičte se po odchodu',
  text(prazdnyV).includes('žádná uzavřená docházka. Kdo je právě v práci, přičte se po odchodu.'), true)
ma('… v uzavřeném měsíci bez „přičte se“', text(vyd([], 'minuly')).includes('přičte se'), false)
const prazdnyZ = text(zal([]))
ma('Zálohy: „žádná záloha není“ a vysvětlivka o zůstatku',
  `${prazdnyZ.includes('Za květen tu žádná záloha není.')} / ${prazdnyZ.includes('Zůstatek je výdělek')}`, 'true / true')
ma('… o odchodu tu nic', prazdnyZ.includes('přičte se'), false)
// Při „neukazovat“ databáze vynechá dny jen se zálohou — prázdný měsíc
// může mít zálohu, jen schovanou. Volba přijde od stránky, ne z řádků.
const prazdnyNic = text(zal([], 'tento', 'neukazovat'))
ma('neukazovat, prázdný měsíc: netvrdí, že žádná záloha není', prazdnyNic.includes('žádná záloha'), false)
ma('… jen věta, že je firma neukazuje', prazdnyNic.includes('Přehled záloh tu firma neukazuje'), true)

console.log('\n== Vysvětlivky ==')
ma('hrubá mzda (v obou)', hV.includes('<strong>hrubá mzda</strong>') && hZ.includes('<strong>hrubá mzda</strong>'), true)

console.log('\n== Sazby v čistém (volba firmy, 20261205100000) ==')
// Volba mění jen nápisy: částky z databáze jsou tytéž (minuty × sazba).
const hVC = ucet('vydelek', ZUZANA, 'tento', undefined, 'cista')
const hZC = ucet('zalohy', ZUZANA, 'tento', undefined, 'cista')
const kVC = karty(hVC)
const kZC = karty(hZC)
ma('částky stejné jako v hrubém (vyděláno 4 060 Kč, zbývá 3 060 Kč, řádek 4. 5.)',
  `${kVC['Vyděláno do dneška']?.hodnota} / ${kZC['Zbývá k výplatě']?.hodnota} / ${JSON.stringify(radek(hVC, '2026-05-04')) === JSON.stringify(radek(hV, '2026-05-04'))}`,
  '4 060 Kč / 3 060 Kč / true')
ma('Vyděláno: čistá mzda, orientačně', kVC['Vyděláno do dneška']?.popisy[1]?.text, 'čistá mzda, orientačně')
ma('Zbývá: čistá mzda minus zálohy, na ruku',
  kZC['Zbývá k výplatě']?.popisy.map((p) => p.text).join(' / '), 'čistá mzda minus zálohy, na ruku / vyděláno 4 060 Kč')
ma('vysvětlivka v obou: čistá mzda, daně a odvody k ní platí firma navíc',
  hVC.includes('<strong>čistá mzda</strong>') && hZC.includes('<strong>čistá mzda</strong>') &&
    text(hZC).includes('daně a odvody k ní platí firma navíc'), true)
ma('… a slovo „hrubá“ tam nikde není', /hrub/i.test(text(hVC) + text(hZC)), false)
ma('Výdělek: noc patří ke dni, kdy směna začala', text(hV).includes('Noc po půlnoci patří do provozního dne'), true)
ma('šipka dopředu v běžícím měsíci není', /Následující měsíc/.test(hV), false)
ma('v minulém je, na téže záložce', /href="\/cerna-perla\/dochazka\/muj-vydelek\?mesic=2026-06"[^>]*aria-label="Následující měsíc: červen 2026"/.test(vyd(ZUZANA, 'minuly')), true)

/* ======================================================================
   2. VÝDĚLKY → PO DNECH
   ====================================================================== */

const PoDnech = await nactiKomponentu('app/[rozsah]/dochazka/vydelky/po-dnech.tsx', [['next/link', ODKAZ]])
const DNY = [
  { den: '2026-05-04', lidi: 3, odpracovano_minut: 1020, mzdy_haleru: 250000, bez_sazby_lidi: 1,
    zalohy_haleru: 100000, zaloh: 4, zaloh_nepotvrzenych: 3 },
  { den: '2026-05-10', lidi: 0, odpracovano_minut: 0, mzdy_haleru: null, bez_sazby_lidi: 0,
    zalohy_haleru: 30000, zaloh: 1, zaloh_nepotvrzenych: 1 },
  { den: '2026-05-12', lidi: 1, odpracovano_minut: 1, mzdy_haleru: 167, bez_sazby_lidi: 0,
    zalohy_haleru: 0, zaloh: 0, zaloh_nepotvrzenych: 0 },
  { den: '2026-05-30', lidi: 1, odpracovano_minut: 240, mzdy_haleru: null, bez_sazby_lidi: 1,
    zalohy_haleru: 0, zaloh: 0, zaloh_nepotvrzenych: 0 },
]
const poDnech = (radky, sazby = 'hruba') => renderToStaticMarkup(createElement(PoDnech, { radky, mesic: '2026-05-01', sazby }))
const hD = poDnech(DNY)

console.log('\n== Po dnech ==')
ma('sloupce', zahlavi(hD).join(' · '), 'Den · Lidé · Odpracováno · Mzdy (hrubě) · Zálohy')
const hDC = poDnech(DNY, 'cista')
ma('sazby v čistém: „Mzdy (čistě)“, částky stejné',
  `${zahlavi(hDC).join(' · ')} / ${JSON.stringify(radek(hDC, '2026-05-04')) === JSON.stringify(radek(hD, '2026-05-04'))}`,
  'Den · Lidé · Odpracováno · Mzdy (čistě) · Zálohy / true')
ma('4. 5.: lidé, hodiny, mzdy se štítkem bez sazby, zálohy s čekajícími',
  JSON.stringify(radek(hD, '2026-05-04')), JSON.stringify(['3 lidé', '17 h 0 min', '2 500 Kč+ 1 člověk bez sazby', '1 000 Kč3 nepotvrzené']))
ma('den jen se zálohou: pomlčky, ne nuly',
  JSON.stringify(radek(hD, '2026-05-10')), JSON.stringify(['—', '—', '—', '300 Kč1 nepotvrzená']))
ma('den jen s lidmi bez sazby: „bez sazby“, ne „0 Kč“',
  JSON.stringify(radek(hD, '2026-05-30')), JSON.stringify(['1 člověk', '4 h 0 min', 'bez sazby', '—']))
ma('haléře: 167 haléřů jsou 2 Kč', radek(hD, '2026-05-12')?.[2], '2 Kč')
ma('Celkem: lidé se nesčítají, minuty, mzdy dnů se sazbou, zálohy',
  JSON.stringify(radek(hD, 'celkem')), JSON.stringify(['—', '21 h 1 min', '2 502 Kččást bez sazby', '1 300 Kč4 nepotvrzené']))
ma('Celkem je v patičce tabulky', /<tfoot>\s*<tr data-den="celkem">/.test(hD), true)
ma('telefon: karta dne = řádek tabulky', JSON.stringify(karta(hD, '2026-05-04')), JSON.stringify(radek(hD, '2026-05-04')))
ma('telefon: i Celkem', JSON.stringify(karta(hD, 'celkem')), JSON.stringify(radek(hD, 'celkem')))
ma('nikde „0 Kč“', nulaKorun(hD), false)
ma('o způsobu potvrzení nic netvrdí (nikde „PIN“)', /PIN/.test(text(hD)), false)
ma('pět a víc: „5 nepotvrzených“',
  radek(poDnech([{ ...DNY[1], zalohy_haleru: 60000, zaloh: 6, zaloh_nepotvrzenych: 5 }]), '2026-05-10')?.[3],
  '600 Kč5 nepotvrzených')
ma('jen dny bez sazby: Celkem „bez sazby“', radek(poDnech([DNY[3]]), 'celkem')?.[2], 'bez sazby')
ma('nenasazeno: věta, ne tabulka', text(poDnech(null)).includes('Přehled po dnech bude dostupný po nasazení databáze.'), true)
ma('prázdný měsíc: věta', text(poDnech([])).includes('Za květen zatím žádná uzavřená docházka ani záloha.'), true)
ma('prázdný měsíc: žádná tabulka', poDnech([]).includes('<table'), false)

/* ======================================================================
   3. ZÁLOŽKY — dvě sady (Moje docházka · Zaměstnanci), 29. 11. 2026
   ====================================================================== */

/** Dotaz na tabulku: zapíše si řetěz a na konci vrátí výsledek. */
const DOTAZ_TABULKY = js(
  'export function dotaz(tabulka) {\n' +
    '  const zapis = [["from", tabulka]]; globalThis.__db.dotazy.push(zapis);\n' +
    '  const o = {\n' +
    '    select: (s) => (zapis.push(["select", s]), o),\n' +
    '    eq: (k, v) => (zapis.push(["eq", k, v]), o),\n' +
    '    is: (k, v) => (zapis.push(["is", k, v]), o),\n' +
    '    limit: async (n) => (zapis.push(["limit", n]), globalThis.__db.tabulka(tabulka, zapis)),\n' +
    '    maybeSingle: async () => (zapis.push(["maybeSingle"]), globalThis.__db.tabulka(tabulka, zapis)),\n' +
    '  };\n' +
    '  return o;\n' +
    '}\n',
)
const SERVER = js(
  `import { dotaz } from ${JSON.stringify(DOTAZ_TABULKY)};\n` +
    'export async function getServerSupabase() {\n' +
    '  return {\n' +
    '    from: dotaz,\n' +
    '    rpc: async (jmeno, args) => (globalThis.__db.rpc.push([jmeno, args]), globalThis.__db.odpoved(jmeno)),\n' +
    '  };\n' +
    '}\n',
)
const AUTHZ = js(
  'export async function getUser() { return globalThis.__db.user }\n' +
    'export async function getContext() { return globalThis.__db.ctx }\n' +
    'export async function hasAccess(t, pravo, pobocka) { return globalThis.__db.pravo(pravo, pobocka) }\n',
)

/** Zálohy k potvrzení, jak je vrací public.moje_nepotvrzene_zalohy. */
const K_POTVRZENI = [{ id: 'z1', castka_haleru: 50000, business_date: '2026-05-20', vyplaceno_kdy: '2026-05-20T10:00:00Z', vydal: 'Vedoucí Věra', pobocka: 'Černá Perla' }]
/**
 * Osobní karta (1. 12. 2026), jak ji vrací public.mzdova_karta: HPP,
 * 92 h odpracováno + 40 h v Rozpisu, 18 400 + 8 000 Kč, zálohy 5 000 Kč.
 * Předpoklad 26 400 Kč → orientačně čistá 19 377 Kč (scripts/mzdova-karta).
 */
const KARTA = [{
  employee_id: 'e1', vlastni: true, uvazek: 'hpp',
  odpracovano_minut: 5520, vydelano_haleru: 1840000, sazba_chybi: false,
  plan_minut: 2400, plan_haleru: 800000, plan_sazba_chybi: false, plan_smen: 5,
  zalohy_haleru: 500000, zobrazeni: 'odecitat',
}]

function db(n = {}) {
  globalThis.__db = {
    user: { id: 'u1' },
    ctx: { branches: [{ id: 'B1', name: 'Černá Perla' }, { id: 'B2', name: 'Bernard' }] },
    pravo: () => false,
    zaznam: [{ id: 'e1', branch_id: 'B1' }],
    chybaZaznamu: null,
    // Řádek tenant_settings; null = firma nastavení nemá (výchozí).
    nastaveni: null,
    // Co vrátí nactiSazbyJsou (volba firmy).
    sazby: 'hruba',
    chybaNastaveni: null,
    odpoved: (jmeno) =>
      jmeno === 'moje_nepotvrzene_zalohy'
        ? { data: K_POTVRZENI, error: null }
        : jmeno === 'mzdova_karta'
          ? { data: KARTA, error: null }
          : { data: ZUZANA, error: null },
    dotazy: [],
    rpc: [],
    volani: [],
    ...n,
  }
  const d = globalThis.__db
  globalThis.__db.tabulka = (t) =>
    t === 'employees'
      ? { data: d.chybaZaznamu ? null : d.zaznam, error: d.chybaZaznamu }
      : t === 'tenant_settings'
        ? { data: d.chybaNastaveni ? null : d.nastaveni, error: d.chybaNastaveni }
        : { data: null, error: { message: 'neznámá tabulka ' + t } }
}
/** Zapsané dotazy na tabulku (řetěz from/select/eq/…), jako JSON. */
const dotazyNa = (tabulka, dotazy = globalThis.__db.dotazy) =>
  dotazy.filter((z) => z[0]?.[1] === tabulka).map((z) => JSON.stringify(z))
db()

const pravaZalozek = await nactiModul('app/[rozsah]/dochazka/zalozky-prava.ts', [
  ['@/lib/authz', AUTHZ],
  ['@/lib/supabase/server', SERVER],
])

console.log('\n== Záložky: kdo co vidí (zalozky-prava.ts) ==')
ma('číšník se záznamem: Docházka · Výdělek · Zálohy', (await pravaZalozek.default('t1', 'B1')).join(','), 'dochazka,muj-vydelek,moje-zalohy')
const dotazZaznamu = JSON.stringify(globalThis.__db.dotazy[0])
ma('ptá se na SVŮJ záznam v TÉHLE firmě, nesmazaný',
  ['["from","employees"]', '["eq","tenant_id","t1"]', '["eq","user_id","u1"]', '["is","deleted_at",null]'].every((k) =>
    dotazZaznamu.includes(k)), true)
db({ zaznam: [] })
ma('bez záznamu: jen Docházka (lišta se pak nekreslí)', (await pravaZalozek.default('t1', 'B1')).join(','), 'dochazka')
db({ chybaZaznamu: { message: 'spojení spadlo' } })
ma('chyba dotazu: Výdělek ani Zálohy se nekreslí (při nejistotě ne)', (await pravaZalozek.default('t1', 'B1')).join(','), 'dochazka')
db({ user: null })
ma('nepřihlášený: bez Výdělku a databáze se ani nezeptá',
  `${(await pravaZalozek.default('t1', 'B1')).join(',')} / ${globalThis.__db.dotazy.length}`, 'dochazka / 0')
db({ pravo: () => true })
ma('majitel se záznamem: všech šest v pořadí', (await pravaZalozek.default('t1', null)).join(','),
  'dochazka,muj-vydelek,moje-zalohy,lide,vydelky,zalohy')
// Každé právo otevře právě svou záložku Zaměstnanců, v rozsahu z adresy.
const jen = async (klic, pobocka = 'B1') => {
  db({ zaznam: [], pravo: (p, b) => p === klic && b === pobocka })
  return (await pravaZalozek.default('t1', 'B1')).join(',')
}
ma('jen attendance.read na pobočce → Docházka lidí', await jen('attendance.read'), 'dochazka,lide')
ma('jen payroll.read na pobočce → Výdělky (a Zálohy jen s firmou)', await jen('payroll.read'), 'dochazka,vydelky')
ma('jen advances.manage na pobočce → Zálohy lidí', await jen('advances.manage'), 'dochazka,zalohy')
ma('payroll.read ZA FIRMU (na pobočce ne) → Zálohy lidí, Výdělky ne', await jen('payroll.read', null), 'dochazka,zalohy')
ma('attendance.read jen za firmu nestačí na pobočce', await jen('attendance.read', null), 'dochazka')

const Zalozky = await nactiKomponentu('app/[rozsah]/dochazka/zalozky.tsx', [['next/link', ODKAZ]])
const VSECHNY = ['dochazka', 'muj-vydelek', 'moje-zalohy', 'lide', 'vydelky', 'zalohy']
const lista = (viditelne, aktivni = 'muj-vydelek', mesic = null) =>
  renderToStaticMarkup(createElement(Zalozky, { rozsah: 'cerna-perla', aktivni, viditelne, mesic }))
const odkazy = (h) => [...h.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
ma('Moje docházka: jen svoje tři, i s měsícem',
  odkazy(lista(VSECHNY, 'muj-vydelek', '2026-05')).join(' '),
  '/cerna-perla/dochazka?mesic=2026-05 /cerna-perla/dochazka/muj-vydelek?mesic=2026-05 /cerna-perla/dochazka/moje-zalohy?mesic=2026-05')
ma('Zaměstnanci: jen jejich tři; Zálohy lidí bez měsíce',
  odkazy(lista(VSECHNY, 'lide', '2026-05')).join(' '),
  '/cerna-perla/dochazka/lide?mesic=2026-05 /cerna-perla/dochazka/vydelky?mesic=2026-05 /cerna-perla/dochazka/zalohy')
ma('lišta se jmenuje podle sady', `${/aria-label="Moje docházka"/.test(lista(VSECHNY))} / ${/aria-label="Zaměstnanci"/.test(lista(VSECHNY, 'vydelky'))}`,
  'true / true')
ma('Výdělek je aktivní', /href="\/cerna-perla\/dochazka\/muj-vydelek" aria-current="page"/.test(lista(VSECHNY)), true)
ma('Zálohy z Moje docházky jsou aktivní a lišta má popisek „Zálohy“',
  /href="\/cerna-perla\/dochazka\/moje-zalohy" aria-current="page"/.test(lista(VSECHNY, 'moje-zalohy')) &&
    text(lista(VSECHNY, 'moje-zalohy')).includes('Zálohy'), true)
ma('jediná záložka v sadě: lišta se nekreslí', lista(['dochazka', 'lide'], 'lide'), '')

/* ======================================================================
   4. STRÁNKY MŮJ VÝDĚLEK A MOJE ZÁLOHY (ucet/stranka.tsx)
   ====================================================================== */

const NAVIGACE = js(
  'export function redirect(adresa) { throw Object.assign(new Error("NEXT_REDIRECT"), { adresa }) }\n' +
    'export function notFound() { throw new Error("NEXT_NOT_FOUND") }\n',
)
const FIRMA = js(
  'export async function getCurrentTenantId() { return "t1" }\n' +
    'export function bezpecnyRozsah(ctx, rozsah) {\n' +
    '  globalThis.__db.volani.push(["rozsah", rozsah]);\n' +
    '  if (rozsah === "firma") return { level: "tenant", branchId: null, branchName: "Foodtab", branchSlug: "firma" };\n' +
    '  if (rozsah === "cerna-perla") return { level: "branch", branchId: "B1", branchName: "Černá Perla", branchSlug: "cerna-perla" };\n' +
    '  return null;\n' +
    '}\n',
)
const PROVOZNI_DEN = js(
  'export async function provozniDen(pobocka) {\n' +
    '  globalThis.__db.volani.push(["provozniDen", pobocka]);\n' +
    '  return "den" in globalThis.__db ? globalThis.__db.den : "2026-05-24";\n' +
    '}\n',
)
const DOTAZ = js(
  'export class DotazSelhal extends Error { constructor(p, c) { super("Dotaz " + p + " selhal: " + c.message) } }\n' +
    'export function funkceNeexistuje(c) { return c?.code === "PGRST202" || c?.code === "42883" }\n',
)
const PRAVA_ZALOZEK = js(
  'export default async function zalozkyDochazky(t, pobocka) {\n' +
    '  globalThis.__db.volani.push(["zalozky", pobocka]);\n' +
    '  return ["dochazka", "muj-vydelek", "moje-zalohy"];\n' +
    '}\n',
)
// Serverová akce se tu nevolá — jen se předá formuláři.
const AKCE_ZALOH = js('export async function potvrditMojiZalohu() {}\n')
/*
  Volba firmy „sazby v čistém / v hrubém“ (20261205100000). Skutečné čtení
  z databáze (chybějící sloupec, jiná chyba) hlídá sazby-mzdy.test.mjs;
  tady jen, že se stránka ptá a nápisy se podle odpovědi řídí.
*/
const NACTI_SAZBY = js(
  'export async function nactiSazbyJsou(supabase, tenant) {\n' +
    '  globalThis.__db.volani.push(["sazby", tenant]);\n' +
    '  return globalThis.__db.sazby;\n' +
    '}\n',
)

const Stranka = await nactiKomponentu('app/[rozsah]/dochazka/ucet/stranka.tsx', [
  ['next/navigation', NAVIGACE],
  ['next/link', ODKAZ],
  ['@/lib/authz', AUTHZ],
  ['@/lib/firma', FIRMA],
  ['@/lib/provozni-den', PROVOZNI_DEN],
  ['@/lib/supabase/dotaz', DOTAZ],
  ['@/lib/supabase/server', SERVER],
  ['../zalozky-prava', PRAVA_ZALOZEK],
  ['../zalohy/akce', AKCE_ZALOH],
  ['../nacti-sazby', NACTI_SAZBY],
  ['../nacti-prevody', js('export async function nactiPrevody() { return new Map() }\n')],
])

async function stranka({ rozsah = 'cerna-perla', rezim = 'vydelek', mesic, ...n } = {}) {
  db(n)
  let html = ''
  let chyba = null
  try {
    html = renderToStaticMarkup(await Stranka({ rozsah, rezim, mesicParam: mesic }))
  } catch (e) {
    chyba = e
  }
  return { html, chyba, rpc: globalThis.__db.rpc, volani: globalThis.__db.volani, dotazy: globalThis.__db.dotazy }
}
const ucetRpc = (r) => r.rpc.find((x) => x[0] === 'muj_pracovni_ucet')

console.log('\n== Stránky Moje docházka → Výdělek / Zálohy: kdo ==')
const nepr = await stranka({ user: null })
ma('nepřihlášený → přihlášení', nepr.chyba?.adresa, '/prihlaseni')
const bezZ = await stranka({ zaznam: [] })
ma('bez zaměstnaneckého záznamu: vysvětlení', text(bezZ.html).includes('Zatím nemáte zaměstnanecký záznam.'), true)
ma('… a databáze se VŮBEC na nic nezeptá (ani na volbu sazeb)', `${bezZ.rpc.length} / ${bezZ.volani.some((v) => v[0] === 'sazby')}`, '0 / false')
const bezZZal = await stranka({ rezim: 'zalohy', zaznam: [] })
ma('… ani v Zálohách (ani na zálohy k potvrzení)', bezZZal.rpc.length, 0)
const cizi = await stranka({ rozsah: 'cizi-pobocka' })
ma('cizí rozsah z adresy: „Sem nemáte přístup“ a žádný dotaz',
  `${text(cizi.html).includes('Sem nemáte přístup')} / ${cizi.rpc.length}`, 'true / 0')

console.log('\n== Výdělek: co se ptá databáze ==')
const s = await stranka()
ma('volá muj_pracovni_ucet a mzdova_karta (zálohy k potvrzení ne)', s.rpc.map((r) => r[0]).join(','), 'muj_pracovni_ucet,mzdova_karta')
ma('jen firma a měsíc — ŽÁDNÝ parametr zaměstnance', JSON.stringify(ucetRpc(s)?.[1]), JSON.stringify({ p_tenant: 't1', p_mesic: '2026-05-01' }))
// Osobní karta (1. 12. 2026): svoje karta bez parametru zaměstnance —
// kdo je „já“, ví databáze; s parametrem by se dala prosit o cizí.
ma('karta: taky jen firma a měsíc — ŽÁDNÝ parametr zaměstnance',
  JSON.stringify(s.rpc.find((r) => r[0] === 'mzdova_karta')?.[1]), JSON.stringify({ p_tenant: 't1', p_mesic: '2026-05-01' }))
ma('volbu „sazby v čistém / v hrubém“ čte stránka pro TUHLE firmu',
  JSON.stringify(s.volani.filter((v) => v[0] === 'sazby')), '[["sazby","t1"]]')
const sC = await stranka({ sazby: 'cista' })
ma('sazby v čistém: Vyděláno „čistá mzda“, karta dopočítá hrubou z čisté',
  `${karty(sC.html)['Vyděláno do dneška']?.popisy[1]?.text} / ${/data-sazby="cista"/.test(sC.html)} / ${text(sC.html).includes('dopočítaná z čisté')}`,
  'čistá mzda, orientačně / true / true')
ma('v hrubém (výchozí) karta hrubou nedopočítává',
  `${/data-sazby="hruba"/.test(s.html)} / ${text(s.html).includes('dopočítaná z čisté')}`, 'true / false')
ma('karta „Květen 2026 v číslech“ je na Výdělku s čísly z databáze (předpoklad 26 400, čistá 19 377)',
  `${text(s.html).includes('Květen 2026 v číslech')} / ${/Předpoklad za měsíc\s*26\s400\sKč/.test(text(s.html))} / ${/Čistá mzda\s*19\s377\sKč/.test(text(s.html))}`,
  'true / true / true')
// Začátek měsíce: uzavřená docházka žádná, plán z Rozpisu už ano.
const sBezDnu = await stranka({ odpoved: (j) => (j === 'mzdova_karta' ? { data: KARTA, error: null } : { data: [], error: null }) })
ma('měsíc bez uzavřených dnů: karta tam je (plán z Rozpisu už může být)',
  `${sBezDnu.chyba} / ${sBezDnu.html.includes('data-karta="mesic-v-cislech"')}`, 'null / true')
ma('tabulka dnů je Výdělek (bez záloh)', JSON.stringify(radek(s.html, '2026-05-04')), JSON.stringify(['8 h 0 min', '1 600 Kč200 Kč/h']))
ma('jeden nadpis „Moje docházka“', (s.html.match(/<h1[\s>]/g) ?? []).length === 1 && />Moje docházka<\/h1>/.test(s.html), true)
ma('záložky dostaly pobočku z rozsahu a Výdělek je aktivní',
  `${JSON.stringify(s.volani.find((v) => v[0] === 'zalozky'))} / ${/href="\/cerna-perla\/dochazka\/muj-vydelek" aria-current="page"/.test(s.html)}`,
  '["zalozky","B1"] / true')
/*
  Stránka se na záznam ptá SAMA (záložky jsou tu podstrčené). Podstrčená
  databáze vrací záznam bez ohledu na filtry, takže bez téhle kontroly by
  prošla i stránka, která se ptá na kohokoli: vedoucí bez vlastního
  záznamu by pak místo vysvětlení dostal prázdný účet a kotvu provozního
  dne z cizí pobočky. Nejdřív se ověří, že dotaz na employees je právě
  jeden — prázdný výběr by jinak prošel „všemi“ podmínkami.
*/
const zaznamStranky = dotazyNa('employees', s.dotazy)
ma('stránka se ptá na SVŮJ záznam v TÉHLE firmě, nesmazaný (jeden dotaz)',
  `${zaznamStranky.length} / ${['["eq","tenant_id","t1"]', '["eq","user_id","u1"]', '["is","deleted_at",null]']
    .every((k) => zaznamStranky[0]?.includes(k))}`, '1 / true')

console.log('\n== Zálohy: k potvrzení nahoře, pak přehled ==')
const sZ = await stranka({ rezim: 'zalohy' })
ma('ptá se na zálohy k potvrzení jen s firmou (kdo je „já“, ví databáze)',
  JSON.stringify(sZ.rpc.find((r) => r[0] === 'moje_nepotvrzene_zalohy')?.[1]), JSON.stringify({ p_tenant: 't1' }))
ma('… a na účet za tentýž měsíc', JSON.stringify(ucetRpc(sZ)?.[1]), JSON.stringify({ p_tenant: 't1', p_mesic: '2026-05-01' }))
ma('… volbu sazeb čte i v Zálohách (vysvětlivka a „Zbývá k výplatě“)',
  JSON.stringify(sZ.volani.filter((v) => v[0] === 'sazby')), '[["sazby","t1"]]')
ma('v Zálohách se na osobní kartu neptá a karta tam není',
  `${sZ.rpc.some((r) => r[0] === 'mzdova_karta')} / ${sZ.html.includes('data-karta="mesic-v-cislech"')}`, 'false / false')
ma('tabulka dnů je Zálohy', JSON.stringify(radek(sZ.html, '2026-05-04')), JSON.stringify(['700 Kč1 nepotvrzená', '900 Kč']))
const KARTA_K_POTVRZENI = 'aria-label="Zálohy k potvrzení"'
ma('záloha k potvrzení je na stránce (500 Kč) a NAD přehledem',
  /Máte nepotvrzenou zálohu\s*500 Kč/.test(text(sZ.html)) &&
    sZ.html.indexOf(KARTA_K_POTVRZENI) > 0 && sZ.html.indexOf(KARTA_K_POTVRZENI) < sZ.html.indexOf('ds-vy-tabulka'), true)
ma('… a ve Výdělku žádná není', s.html.includes(KARTA_K_POTVRZENI), false)
ma('Zálohy jsou aktivní záložka a měsíc vede na Zálohy',
  /href="\/cerna-perla\/dochazka\/moje-zalohy" aria-current="page"/.test(sZ.html) &&
    /href="\/cerna-perla\/dochazka\/moje-zalohy\?mesic=2026-04"/.test(sZ.html), true)
const sZNic = await stranka({
  rezim: 'zalohy',
  odpoved: (j) => (j === 'moje_nepotvrzene_zalohy' ? { data: K_POTVRZENI, error: null } : { data: NIC, error: null }),
})
ma('firma zálohy neukazuje: potvrdit převzetí jde pořád (otázka 295)',
  `${/Máte nepotvrzenou zálohu\s*500 Kč/.test(text(sZNic.html))} / ${text(sZNic.html).includes('Přehled záloh tu firma neukazuje')}`, 'true / true')
const sZBezFce = await stranka({
  rezim: 'zalohy',
  odpoved: (j) => (j === 'moje_nepotvrzene_zalohy' ? { data: null, error: { code: 'PGRST202', message: 'x' } } : { data: ZUZANA, error: null }),
})
ma('nenasazené zálohy k potvrzení: přehled zůstane', `${sZBezFce.chyba} / ${sZBezFce.html.includes('ds-vy-tabulka')}`, 'null / true')
const sZPorucha = await stranka({
  rezim: 'zalohy',
  odpoved: (j) => (j === 'moje_nepotvrzene_zalohy' ? { data: null, error: { code: '42501', message: 'permission denied' } } : { data: ZUZANA, error: null }),
})
ma('jiná chyba záloh k potvrzení se NEZAMETE — spadne', sZPorucha.chyba instanceof Error && !sZPorucha.chyba.adresa, true)

console.log('\n== Měsíc z provozního dne, ne z hodin serveru ==')
// Provozní den je schválně jiný měsíc, než jaký ukazují hodiny počítače.
const rijen = await stranka({ den: '2026-10-01' })
ma('provozní den 1. 10. → říjen', ucetRpc(rijen)?.[1]?.p_mesic, '2026-10-01')
ma('provozní den pobočky z adresy', JSON.stringify(rijen.volani.find((v) => v[0] === 'provozniDen')), '["provozniDen","B1"]')
const firmaSPob = await stranka({ rozsah: 'firma', zaznam: [{ id: 'e1', branch_id: 'B2' }] })
ma('/firma: kotva je domovská pobočka člověka', JSON.stringify(firmaSPob.volani.find((v) => v[0] === 'provozniDen')), '["provozniDen","B2"]')
const majitel = await stranka({ rozsah: 'firma', zaznam: [{ id: 'e0', branch_id: null }] })
ma('majitel bez pobočky na /firma: první pobočka firmy', JSON.stringify(majitel.volani.find((v) => v[0] === 'provozniDen')), '["provozniDen","B1"]')
ma('… a účet dostane', ucetRpc(majitel)?.[0], 'muj_pracovni_ucet')
const duben = await stranka({ mesic: '2026-04' })
ma('?mesic=2026-04 → duben', ucetRpc(duben)?.[1]?.p_mesic, '2026-04-01')
ma('… a šipka dopředu vede na květen téže záložky', /href="\/cerna-perla\/dochazka\/muj-vydelek\?mesic=2026-05"/.test(duben.html), true)
ma('… uzavřený měsíc: „uzavřený měsíc“ a karta „Vyděláno za měsíc“',
  `${text(duben.html).includes('uzavřený měsíc')} / ${Object.keys(karty(duben.html))[0]}`, 'true / Vyděláno za měsíc')
ma('běžící měsíc: „běžící měsíc — do dneška“ a karta „Vyděláno do dneška“',
  `${text(s.html).includes('běžící měsíc — do dneška')} / ${Object.keys(karty(s.html))[0]}`, 'true / Vyděláno do dneška')
ma('v běžícím měsíci šipka dopředu není', /Následující měsíc/.test(s.html), false)
ma('budoucí měsíc z adresy → běžící', ucetRpc(await stranka({ mesic: '2026-12' }))?.[1]?.p_mesic, '2026-05-01')
ma('nesmysl z adresy → běžící', ucetRpc(await stranka({ mesic: '2026-13' }))?.[1]?.p_mesic, '2026-05-01')
ma('přes Silvestra dozadu', /mesic=2025-12/.test((await stranka({ mesic: '2026-01' })).html), true)
// provozniDen vrátí null → věta, ne měsíc z hodin serveru.
const bezDne = await stranka({ den: null })
ma('bez provozního dne: věta a žádný dotaz na účet',
  `${text(bezDne.html).includes('Nepodařilo se zjistit provozní den.')} / ${bezDne.rpc.length}`, 'true / 0')

console.log('\n== Tenké stránky: každá adresa svůj režim ==')
/*
  muj-vydelek/page.tsx a moje-zalohy/page.tsx jen předají adresu
  sdílené stránce. Prohozený režim by tsc nechytil (obě hodnoty jsou
  platné) a člověk by na Zálohách viděl výdělek.
*/
const STRANKA_ZAZNAM = js(
  'export default function StrankaUctu(p) { globalThis.__predano = p; return null }\n',
)
for (const [cesta, rezim] of [['muj-vydelek', 'vydelek'], ['moje-zalohy', 'zalohy']]) {
  const Tenka = await nactiKomponentu(`app/[rozsah]/dochazka/${cesta}/page.tsx`, [['../ucet/stranka', STRANKA_ZAZNAM]])
  globalThis.__predano = null
  const vystup = await Tenka({
    params: Promise.resolve({ rozsah: 'cerna-perla' }),
    searchParams: Promise.resolve({ mesic: '2026-04', zaloha: 'potvrzeno', duvod: 'x' }),
  })
  // Stránka vrátí prvek <StrankaUctu …/>; vykreslením se zavolá podstrčená.
  renderToStaticMarkup(vystup)
  const p = globalThis.__predano ?? {}
  ma(`/${cesta}: rezim „${rezim}“, rozsah a měsíc z adresy`, `${p.rezim} / ${p.rozsah} / ${p.mesicParam}`, `${rezim} / cerna-perla / 2026-04`)
}

console.log('\n== Starý odkaz /dochazka/ucet ==')
// Push a záložky v prohlížeči nesou starou adresu; ucet/page.tsx už není.
const nastaveniNext = fs.readFileSync(new URL('next.config.ts', KOREN), 'utf8')
ma('next.config: /:rozsah/dochazka/ucet → /:rozsah/dochazka/muj-vydelek (dočasně)',
  /source:\s*"\/:rozsah\/dochazka\/ucet",\s*destination:\s*"\/:rozsah\/dochazka\/muj-vydelek",\s*permanent:\s*false/.test(nastaveniNext), true)
ma('… a stránka ucet/page.tsx už neexistuje (jinak by přesměrování nebylo potřeba hlídat)',
  fs.existsSync(new URL('app/[rozsah]/dochazka/ucet/page.tsx', KOREN)), false)

console.log('\n== Moje úseky po dnech (od 29. 11. na Moje docházce) — jen pro čtení ==')
/*
  Úsek, který vedoucí upravil: odchod ručně, starý odchod přeškrtnutý.
  Sloupce jako public.useky_cloveka (kontrakt hlídá
  scripts/dochazka-cloveka.test.mjs). Kreslí se skutečná komponenta nad
  řádky převedenými stejnými funkcemi, jaké volá stránka.
*/
const USEK = {
  druh: 'usek', den: '2026-05-04', poradi: 1, udalost_druh: null,
  prichod_id: 'p1', prichod: '2026-05-04T08:00:00Z', prichod_pobocka: 'B1', prichod_zona: 'Europe/Prague',
  prichod_zdroj: 'kod', prichod_poznamka: null, prichod_zadal: null, prichod_nahrazuje: null,
  prichod_mimo_rozpis: false, prichod_uzavreno: null,
  odchod_id: 'o2', odchod: '2026-05-04T16:00:00Z', odchod_pobocka: 'B1', odchod_zona: 'Europe/Prague',
  odchod_zdroj: 'rucne', odchod_poznamka: 'zapomněl se odpíchnout', odchod_zadal: 'Vedoucí Věra',
  odchod_nahrazuje: 'o1', odchod_mimo_rozpis: false, odchod_uzavreno: null,
  prestavky_sekund: 0, pausal_minut: 30, hrubych_sekund: 28800, cistych_sekund: 27000,
  stornovano_kdy: null, stornoval_jmeno: null, duvod_storna: null, nahrazeno: false,
  den_minut: 450, smi_spravovat: false,
}
const STORNO = {
  ...USEK, druh: 'stornovano', poradi: null, udalost_druh: 'out', prichod_id: null, prichod: null,
  odchod_id: 'o1', odchod: '2026-05-04T14:00:00Z', odchod_zdroj: 'kod', odchod_poznamka: null, odchod_zadal: null,
  odchod_nahrazuje: null, stornovano_kdy: '2026-05-05T09:00:00Z', stornoval_jmeno: 'Vedoucí Věra',
  duvod_storna: 'Oprava úseku: zapomněl se odpíchnout', nahrazeno: true,
}
const useky = await nactiModul('lib/useky-dochazky.ts')
const MojeUseky = await nactiKomponentu('app/[rozsah]/dochazka/moje-useky.tsx', [['next/link', ODKAZ]])
const dnyUseku = useky.seskupitPoDnech([USEK, STORNO].map(useky.naRadekUseku).filter((r) => r !== null))
const oddil = renderToStaticMarkup(createElement(MojeUseky, { useky: dnyUseku, dnes: '2026-05-24', pobocky: { B1: 'Černá Perla' } }))
ma('převod řádků: jeden den s úsekem', dnyUseku.length, 1)
ma('oddíl Moje úseky se kreslí', /<section[^>]*aria-label="Moje úseky po dnech"/.test(oddil), true)
ma('den v rozbalovátku s tím, že byl upraven', /<details class="ds-uc-muj-den" data-den="2026-05-04"><summary><span>Po 4\. 5\.<\/span><span>7 h 30 min · upraveno<\/span>/.test(oddil.replace(/ /g, ' ')), true)
ma('vidí, kdo a proč odchod upravil', text(oddil).includes('Odchod ručně · Vedoucí Věra: zapomněl se odpíchnout'), true)
ma('starý odchod přeškrtnutý s důvodem', /<s>16:00 odchod · kód<\/s>/.test(oddil) && text(oddil).includes('Nahrazeno opravou'), true)
ma('jen pro čtení: žádné tlačítko ani formulář', /<button|<form/.test(oddil), false)
ma('bez úseků se oddíl nekreslí', renderToStaticMarkup(createElement(MojeUseky, { useky: [] })), '')
ma('o penězích tu nic (Moje docházka je bez peněz)', /Kč/.test(text(oddil)), false)
/*
  Zapojení na Moje docházce (page.tsx má desítky závislostí; tady jen to,
  na čem oddíl stojí): úseky SVÉHO záznamu za měsíc obrazovky, nenasazená
  funkce oddíl vynechá větou, jiná chyba padá. Kontroly čtou zdroják, proto
  každá hledá celý příkaz — vyříznutí by jinak prošlo nad prázdnem.
*/
const mojeDochazka = fs.readFileSync(new URL('app/[rozsah]/dochazka/page.tsx', KOREN), 'utf8').replace(/\r\n/g, '\n')
ma('Moje docházka se ptá useky_cloveka se SVÝM záznamem a měsícem obrazovky',
  /supabase\.rpc\("useky_cloveka", \{\s*p_tenant: tenantId,\s*p_employee: ja\.id,\s*p_mesic: mesic,\s*\}\)/.test(mojeDochazka), true)
ma('… jiná chyba než nenasazená funkce padá',
  /if \(usekyChyba && !funkceNeexistuje\(usekyChyba\)\) throw new DotazSelhal\("moje úseky", usekyChyba\);/.test(mojeDochazka), true)
ma('… nenasazená funkce: věta místo oddílu',
  /mojeUseky === null \? \([\s\S]{0,200}Docházka po dnech bude dostupná po nasazení databáze\./.test(mojeDochazka), true)
ma('… a Moje docházka už nezná žádnou mzdovou funkci',
  /muj_vyplatni_prehled|my_earnings|muj_pracovni_ucet/.test(mojeDochazka), false)

console.log('\n== Nenasazená databáze a poruchy ==')
const nenasazeno = await stranka({ odpoved: () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }) })
ma('věta o nasazení', text(nenasazeno.html).includes('Pracovní účet bude dostupný po nasazení databáze.'), true)
ma('a nic nespadlo', nenasazeno.chyba, null)
const porucha = await stranka({ odpoved: () => ({ data: null, error: { code: '42501', message: 'permission denied' } }) })
ma('jiná chyba se NEZAMETE — spadne', porucha.chyba instanceof Error && !porucha.chyba.adresa, true)
// Osobní karta má vlastní migraci (20261204100000): nenasazená jen ona
// nesmí shodit účet; jiná chyba karty se nezamete (chybějící karta by
// vypadala jako „nic“).
const jenKarta = (chyba) => (j) =>
  j === 'mzdova_karta' ? { data: null, error: chyba } : { data: ZUZANA, error: null }
const kartaNenasazena = await stranka({ odpoved: jenKarta({ code: 'PGRST202', message: 'Could not find the function' }) })
ma('nenasazená jen karta: účet bez karty, nic nespadlo',
  `${kartaNenasazena.chyba} / ${kartaNenasazena.html.includes('ds-vy-tabulka')} / ${kartaNenasazena.html.includes('data-karta="mesic-v-cislech"')}`,
  'null / true / false')
const kartaPorucha = await stranka({ odpoved: jenKarta({ code: '42501', message: 'permission denied' }) })
ma('jiná chyba karty se NEZAMETE — spadne', kartaPorucha.chyba instanceof Error && /osobní karta/.test(kartaPorucha.chyba.message), true)
const zaznamSpadl = await stranka({ chybaZaznamu: { message: 'spojení spadlo' } })
ma('chyba dotazu na záznam se NEZAMETE — spadne', zaznamSpadl.chyba instanceof Error, true)

console.log('\n== Volba firmy, když řádky nejsou ==')
/*
  Při „neukazovat“ databáze vynechá dny jen se zálohou. Kdo měl v měsíci
  jen zálohu, dostane nula řádků — a z nich se volba firmy nepozná.
*/
const prazdne = (j) => (j === 'moje_nepotvrzene_zalohy' ? { data: [], error: null } : { data: [], error: null })
const bezRadkuNic = await stranka({ rezim: 'zalohy', odpoved: prazdne, nastaveni: { zalohy_zobrazeni: 'neukazovat' } })
const dotazNastaveni = dotazyNa('tenant_settings', bezRadkuNic.dotazy)
ma('prázdný měsíc: volbu si stránka přečte z nastavení TÉHLE firmy (jeden dotaz)',
  `${dotazNastaveni.length} / ${['["select","zalohy_zobrazeni"]', '["eq","tenant_id","t1"]'].every((k) => dotazNastaveni[0]?.includes(k))}`,
  '1 / true')
ma('… a při „neukazovat“ netvrdí, že žádná záloha není',
  `${text(bezRadkuNic.html).includes('žádná záloha')} / ${text(bezRadkuNic.html).includes('Přehled záloh tu firma neukazuje')}`,
  'false / true')
const bezRadkuVychozi = await stranka({ rezim: 'zalohy', odpoved: prazdne, nastaveni: null })
ma('firma bez řádku nastavení: výchozí „odecitat“ („žádná záloha není“ a zůstatek)',
  `${text(bezRadkuVychozi.html).includes('Za květen tu žádná záloha není.')} / ${text(bezRadkuVychozi.html).includes('Zůstatek je výdělek')}`,
  'true / true')
const nastaveniSpadlo = await stranka({ odpoved: prazdne, chybaNastaveni: { message: 'spojení spadlo' } })
ma('chyba dotazu na nastavení se NEZAMETE — spadne', nastaveniSpadlo.chyba instanceof Error, true)
const sRadkyNic = await stranka({ odpoved: () => ({ data: NIC, error: null }), nastaveni: { zalohy_zobrazeni: 'odecitat' } })
ma('s řádky platí volba, kterou databáze uplatnila (z řádků): Výdělek bez odkazu na Zálohy',
  `${zahlavi(sRadkyNic.html).join(' · ')} / ${text(sRadkyNic.html).includes('záložce Zálohy')}`, 'Den · Odpracováno · Výdělek / false')

/* ======================================================================
   5. KONTRAKT S MIGRACÍ
   ====================================================================== */

console.log('\n== Kontrakt s migrací ==')
/*
  Aplikace a databáze se domlouvají jen jmény. Překlep ve jméně sloupce
  by tsc nechytil (řádek z RPC je Record<string, unknown>) a stránka by
  tiše ukázala pomlčku. Jména se proto vezmou přímo z migrace; scénář
  krok59 hlídá tutéž hlavičku z druhé strany (pg_get_function_result).
*/
const migrace = fs.readFileSync(new URL('supabase/migrations/20260925130000_ucet_a_naklady.sql', KOREN), 'utf8')
const hlavicka = (fn) =>
  migrace.match(new RegExp(`create or replace function public\\.${fn}\\(([^)]*)\\)\\s*returns table \\(([^)]*)\\)`))
const jmena = (seznam) => (seznam ?? '').split(',').map((x) => x.trim().split(/\s+/)[0]).filter(Boolean)
const serazeno = (pole) => [...pole].sort().join(',')

const hU = hlavicka('muj_pracovni_ucet')
const PAR_U = jmena(hU?.[1])
const SL_U = jmena(hU?.[2])
ma('muj_pracovni_ucet: z migrace 2 parametry a 11 sloupců', `${PAR_U.length}/${SL_U.length}`, '2/11')
ma('stránka posílá právě parametry funkce', serazeno(Object.keys(ucetRpc(s)?.[1] ?? {})), serazeno(PAR_U))
ma('podstrčené řádky účtu mají právě sloupce funkce', serazeno(Object.keys(ZUZANA[0])), serazeno(SL_U))

// Každý sloupec jiná hodnota — záměna dvou sloupců by se prozradila.
const HODNOTY_U = {
  den: '2026-05-07', odpracovano_minut: 61, hodinova_haleru: 12300, vydelano_haleru: 12500, sazba_chybi: false,
  zalohy_haleru: 22200, zaloh: 3, zaloh_nepotvrzenych: 2, zustatek_haleru: 44400, zustatek_neuplny: true,
  zobrazeni: 'odecitat',
}
const zDb = Object.fromEntries(SL_U.map((x) => [x, HODNOTY_U[x]]))
const kontrakt = await stranka({ odpoved: () => ({ data: [zDb], error: null }) })
const kontraktZ = await stranka({
  rezim: 'zalohy',
  odpoved: (j) => (j === 'moje_nepotvrzene_zalohy' ? { data: [], error: null } : { data: [zDb], error: null }),
})
// Obě záložky dohromady musí ukázat každý sloupec — Výdělek svou půlku, Zálohy svou.
ma('řádek z databáze dojde do buněk celý (Výdělek: odpracováno · výdělek + sazba | Zálohy: zálohy + stav · zůstatek + štítek)',
  `${JSON.stringify(radek(kontrakt.html, '2026-05-07'))} | ${JSON.stringify(radek(kontraktZ.html, '2026-05-07'))}`,
  `${JSON.stringify(['1 h 1 min', '125 Kč123 Kč/h'])} | ${JSON.stringify(['222 Kč2 nepotvrzené', '444 Kččást bez sazby'])}`)

const hD2 = hlavicka('vydelky_po_dnech')
const PAR_D = jmena(hD2?.[1])
const SL_D = jmena(hD2?.[2])
ma('vydelky_po_dnech: 3 parametry (jako vydelky_prehled) a 8 sloupců', `${PAR_D.join(',')}/${SL_D.length}`, 'p_tenant,p_branch,p_mesic/8')
ma('podstrčené dny mají právě sloupce funkce', serazeno(Object.keys(DNY[0])), serazeno(SL_D))

// Osobní karta (migrace 20261204100000): podstrčený řádek nesmí mít
// sloupec, který funkce nevrací — jinak karta nahoře měří vymyšlené.
const hK = fs.readFileSync(new URL('supabase/migrations/20261204100000_mzdova_karta.sql', KOREN), 'utf8')
  .match(/create function public\.mzdova_karta\(([^)]*)\)\s*returns table \(([^)]*)\)/)
ma('mzdova_karta: z migrace 3 parametry a 12 sloupců', `${jmena(hK?.[1]).length}/${jmena(hK?.[2]).length}`, '3/12')
ma('podstrčená karta má právě sloupce funkce', serazeno(Object.keys(KARTA[0])), serazeno(jmena(hK?.[2])))

console.log(`\n${chyb === 0 ? 'VŠECHNO PROŠLO' : `CHYB: ${chyb}`}`)
process.exit(chyb === 0 ? 0 : 1)
