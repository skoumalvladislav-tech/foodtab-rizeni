#!/usr/bin/env node
/**
 * Spodní lišta na mobilu — Píchnout první a Zálohy místo Zaměstnanců.
 *
 * Pusť:
 *   node scripts/spodni-lista.test.mjs
 *
 * Zadání majitele 1. 12. 2026: zaměstnanci mají mít dole v liště
 * „zvýrazněné jako první" píchání příchodů a odchodů; kdo smí vydávat
 * zálohy, má v liště Zálohy místo Zaměstnanců.
 *
 * Tady se hlídá čistá funkce `lib/spodni-lista.ts` (co v liště je, v jakém
 * pořadí a co svítí). Že ji rám opravdu použije a že Zálohy dostane jen
 * ten s právem, hlídá scripts/nabidka.test.mjs (oddíl „Spodní lišta:
 * Píchnout a Zálohy") nad SKUTEČNOU nabídkou a vykresleným AppShell.
 *
 * Kontroly nesou očekávání v názvu; naměřené se připíše za ně.
 */

import { readFileSync } from 'node:fs'

import { aktivniVListe, DO_LISTY, PICHNUTI, slozListu } from '../lib/spodni-lista.ts'

let chyb = 0
function ma(nazev, dostal, cekal) {
  // undefined i null = „nic" (JSON.stringify(undefined) je undefined).
  const shoda = JSON.stringify(dostal ?? null) === JSON.stringify(cekal ?? null)
  if (!shoda) chyb++
  console.log(`  ${shoda ? 'OK   ' : 'CHYBA'} ${nazev}${shoda ? '' : ` → ${JSON.stringify(dostal)}`}`)
}

// Položky jako z nabidka.ts (jen co lišta potřebuje), v pořadí nabídky.
const P = (segment, kratky, ikona = 'hodiny', dalsi) => ({
  segment, nazev: kratky, kratky, ikona, hotovo: true, modul: 'provoz',
  ...(dalsi ? { dalsiSegmenty: dalsi } : {}),
})
const DNES = P('dnes', 'Dnes')
const SMENY = P('smeny', 'Směny', 'kalendar')
const DOCHAZKA = { ...P('dochazka', 'Docházka'), nazev: 'Moje docházka' }
const ZAMESTNANCI = P('dochazka/lide', 'Zaměstnanci', 'lide', ['dochazka/vydelky', 'dochazka/zalohy', 'dochazka/clovek'])
const VZKAZY = P('vzkazy-a-ukoly', 'Vzkazy', 'zprava', ['vzkazy', 'ukoly'])
const RECEPTURY = P('receptury', 'Recepty', 'kniha')
const ZALOHY = { ...P('dochazka/zalohy', 'Zálohy', 'mince'), nazev: 'Vyplatit zálohy' }

const RADOVY = [DNES, SMENY, DOCHAZKA, VZKAZY, RECEPTURY]
const VEDENI = [DNES, SMENY, DOCHAZKA, ZAMESTNANCI, VZKAZY, RECEPTURY]

const segmenty = (l) => l.map((p) => p.segment).join(' · ')

console.log('\n== Co je v liště ==')

{
  const l = slozListu(RADOVY, null)
  ma('řadový: Píchnout · Dnes · Směny · Vzkazy', segmenty(l), 'dochazka · dnes · smeny · vzkazy-a-ukoly')
  ma('  první je zvýrazněné, ostatní ne', l.map((p) => Boolean(p.zvyraznena)), [true, false, false, false])
  ma('  a jmenuje se Píchnout, s vlastní ikonou a celým názvem pro odečítač',
    [l[0].kratky, l[0].ikona, l[0].nazev], ['Píchnout', 'pichacka', 'Píchnout příchod nebo odchod'])
  ma('  vede pořád na Moje docházku (segment dochazka, hotová)', [l[0].segment, l[0].hotovo], ['dochazka', true])
  ma('  Docházka se v liště neopakuje', l.filter((p) => p.segment === 'dochazka').length, 1)
}

{
  const l = slozListu(VEDENI, null)
  ma('vidí Zaměstnance, zálohy nevyplácí: Píchnout · Dnes · Směny · Zaměstnanci',
    segmenty(l), 'dochazka · dnes · smeny · dochazka/lide')
}

{
  const l = slozListu(VEDENI, ZALOHY)
  ma('vyplácí zálohy: Píchnout · Dnes · Směny · Zálohy', segmenty(l), 'dochazka · dnes · smeny · dochazka/zalohy')
  ma('  Zálohy s krátkým názvem „Zálohy" a ikonou mince', [l[3].kratky, l[3].ikona], ['Zálohy', 'mince'])
  ma('  Zaměstnanci v liště nejsou (zůstávají pod Více)', l.some((p) => p.segment === 'dochazka/lide'), false)
  ma('  Zálohy nejsou zvýrazněné', Boolean(l[3].zvyraznena), false)
}

{
  // Zkratka je VÝMĚNA za Zaměstnance — kdo je v liště nemá, nic se nepřidá,
  // ani na volné místo (krátká nabídka: tři obrazovky, čtvrté místo volné).
  const l = slozListu([DNES, DOCHAZKA, VZKAZY], ZALOHY)
  ma('Zálohy bez Zaměstnanců v nabídce se do lišty nepřidají (ani na volné místo)', segmenty(l), 'dochazka · dnes · vzkazy-a-ukoly')
  ma('  ani u delší nabídky', segmenty(slozListu(RADOVY, ZALOHY)), 'dochazka · dnes · smeny · vzkazy-a-ukoly')
}

{
  // Úzký telefon: Píchnout nezabírá slot navíc.
  for (const [popis, vstup, zalohy] of [['řadový', RADOVY, null], ['vedení', VEDENI, null], ['vedení se zálohami', VEDENI, ZALOHY]]) {
    ma(`${popis}: v liště nejvýš ${DO_LISTY} obrazovky (pátý slot je Více)`, slozListu(vstup, zalohy).length <= DO_LISTY, true)
  }
  ma('DO_LISTY je 4', DO_LISTY, 4)
  const tri = slozListu([DNES, DOCHAZKA, VZKAZY], null)
  ma('tři obrazovky: Píchnout · Dnes · Vzkazy, nic se neztratí', segmenty(tri), 'dochazka · dnes · vzkazy-a-ukoly')
}

{
  // Píchnout se nepřesouvá jen tehdy, když je v první čtyřce — Docházka
  // na páté pozici se taky vytáhne dopředu.
  const pozde = slozListu([DNES, SMENY, VZKAZY, RECEPTURY, DOCHAZKA], null)
  ma('Docházka až pátá: stejně první jako Píchnout', segmenty(pozde), 'dochazka · dnes · smeny · vzkazy-a-ukoly')
}

{
  const bez = slozListu([DNES, SMENY, VZKAZY, RECEPTURY, P('rezervace', 'Rezervace')], null)
  ma('bez Moje docházky (není v nabídce): první čtyři beze změny', segmenty(bez), 'dnes · smeny · vzkazy-a-ukoly · receptury')
  ma('  a nic zvýrazněného', bez.some((p) => p.zvyraznena), false)
}

{
  const FIN = ['finance', 'finance/trzby', 'finance/cashflow', 'finance/platby', 'finance/zakazky'].map((s) => ({ ...P(s, s), modul: 'finance' }))
  const l = slozListu(FIN, ZALOHY)
  // Docházka ani Zaměstnanci ve Financích nejsou — funkce nemá co přesunout.
  ma('Finance: lišta beze změny (první čtyři), Píchnout ani Zálohy tam nejsou',
    segmenty(l), 'finance · finance/trzby · finance/cashflow · finance/platby')
  const nast = [P('nastaveni/firma', 'Firma'), P('moje-udaje', 'Údaje'), P('nastaveni/lide', 'Lidé'), P('nastaveni/smeny', 'Směny'), P('nastaveni/sablony', 'Šablony')]
  ma('Nastavení: beze změny', segmenty(slozListu(nast, ZALOHY)), 'nastaveni/firma · moje-udaje · nastaveni/lide · nastaveni/smeny')
}

{
  const vstup = [...VEDENI]
  const kopie = JSON.stringify(vstup)
  slozListu(vstup, ZALOHY)
  ma('vstup zůstane nezměněný (lišta je kopie)', JSON.stringify(vstup), kopie)
  ma('  a Moje docházka v nabídce se nepřejmenuje', DOCHAZKA.kratky, 'Docházka')
  ma('PICHNUTI je Píchnout / pichacka', [PICHNUTI.kratky, PICHNUTI.ikona], ['Píchnout', 'pichacka'])
}

console.log('\n== Co v liště svítí ==')

{
  const sZalohami = slozListu(VEDENI, ZALOHY)
  const bezZaloh = slozListu(VEDENI, null)
  // `zde` počítá rám nad CELOU nabídkou (polozkaNaCeste, nejdelší shoda).
  const ZDE = { dochazka: DOCHAZKA, lide: ZAMESTNANCI, dnes: DNES }
  ma('/dochazka: svítí Píchnout', aktivniVListe('dochazka', sZalohami, ZDE.dochazka), 'dochazka')
  ma('/dnes: svítí Dnes', aktivniVListe('dnes', sZalohami, ZDE.dnes), 'dnes')
  ma('/dochazka/zalohy se Zálohami v liště: svítí Zálohy', aktivniVListe('dochazka/zalohy', sZalohami, ZDE.lide), 'dochazka/zalohy')
  ma('/dochazka/zalohy/nova (podstránka): svítí Zálohy', aktivniVListe('dochazka/zalohy/nova', sZalohami, ZDE.lide), 'dochazka/zalohy')
  ma('/dochazka/zalohy bez Záloh v liště: svítí Zaměstnanci', aktivniVListe('dochazka/zalohy', bezZaloh, ZDE.lide), 'dochazka/lide')
  ma('/dochazka/lide se Zálohami v liště: nesvítí nic (Zaměstnanci jsou pod Více)', aktivniVListe('dochazka/lide', sZalohami, ZDE.lide), null)
  ma('/dochazka/vydelky se Zálohami v liště: nesvítí nic, ani Píchnout', aktivniVListe('dochazka/vydelky', sZalohami, ZDE.lide), null)
  ma('/dochazka/clovek/x: Píchnout nesvítí', aktivniVListe('dochazka/clovek/x', sZalohami, ZDE.lide), null)
  ma('mimo rozsah (segment null): nesvítí nic', aktivniVListe(null, sZalohami, undefined), null)
  // I kdyby rám měl poznanou položku bez segmentu — výjimka by shodila
  // celou lištu. Obaleno, ať výjimka neschová další kontroly.
  const bezSegmentu = (() => { try { return aktivniVListe(null, sZalohami, ZDE.dochazka) } catch (e) { return 'výjimka: ' + e.message } })()
  ma('segment null i s poznanou položkou: nesvítí nic (bez výjimky)', bezSegmentu, null)
  // Shoda po celých segmentech: /dochazka/zalohyX nejsou Zálohy (rám tam
  // pozná Moje docházku, ta v téhle liště není).
  ma('/dochazka/zalohyX (jen začíná stejně): Zálohy nesvítí', aktivniVListe('dochazka/zalohyX', [DNES, ZALOHY], ZDE.dochazka), null)
}

console.log('\n== Vzhled tlačítka (app/globals.css) ==')

{
  // Kruh pod ikonou Píchnout: mosazná plocha s tmavou ikonou, a vejde se
  // do lišty 62 px i s nápisem (kruh + mezera 3 + písmo 10 px).
  const css = readFileSync('app/globals.css', 'utf8').replace(/\r\n/g, '\n')
  const zacatek = css.indexOf('.ft-mob-pichnout-kruh {')
  const kruh = zacatek < 0 ? '' : css.slice(zacatek, css.indexOf('}', zacatek))
  const px = (vlastnost) => Number(kruh.match(new RegExp(`[\\s;]${vlastnost}: (\\d+)px`))?.[1] ?? NaN)
  ma('kruh: pravidlo .ft-mob-pichnout-kruh je', zacatek > 0, true)
  ma('  mosazná plocha (--mosaz-sv) a ikona --mosaz-ink',
    kruh.includes('background: var(--mosaz-sv)') && kruh.includes('color: var(--mosaz-ink)'), true)
  ma('  kulatý (border-radius 50 %)', kruh.includes('border-radius: 50%'), true)
  ma('  28–40 px, vejde se do lišty s nápisem' + ` (${px('width')} × ${px('height')})`,
    [px('width'), px('height')].every((v) => v >= 28 && v <= 40), true)
  const lista = css.indexOf('.ft-mob-bottom {')
  const marketing = css.indexOf('/* ---- Marketing: vlastní sloupec')
  ma('  pravidlo je u mobilní lišty (za .ft-mob-bottom, ve stejném @media)',
    lista > 0 && zacatek > lista && zacatek < marketing, true)
  ma('odkaz Píchnout: nápis tučně a tmavě (ne vybledlý jako ostatní)',
    /\.ft-mob-bottom a\.ft-mob-pichnout \{[^}]*color: var\(--ink\);[^}]*font-weight: 600/.test(css), true)
}

console.log(chyb === 0 ? '\nVŠECHNY KONTROLY PROŠLY\n' : `\n${chyb} KONTROL SPADLO\n`)
process.exit(chyb === 0 ? 0 : 1)
