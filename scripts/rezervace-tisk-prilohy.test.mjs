#!/usr/bin/env node
/**
 * Přílohy akcí v tisku přehledu (Šéfík 3. 12. 2026: nahraný Word nebo PDF
 * se má vytisknout jako příloha k akci).
 *
 * Pusť `node scripts/rezervace-tisk-prilohy.test.mjs`.
 *
 *   1. CO SE TISKNE (lib/rezervace-tisk-prilohy.ts): pořadí podle
 *      přehledu, stropy, co se netiskne a proč — nic potichu;
 *   2. PDF NA OBRÁZKY (lib/pdf-stranky.ts): skutečná pdf.js vykreslí
 *      skutečné PDF na skutečné plátno (@napi-rs/canvas, přichází s pdf.js);
 *   3. PŘÍPRAVA V PROHLÍŽEČI (lib/rezervace-tisk-priprava.ts): co se stahuje,
 *      jedna po druhé, strop stránek přes všechna PDF, chyba nezastaví tisk.
 *
 * Právo, stránku tisku a Word zkouší scripts/rezervace-tisk.test.mjs.
 * Jak to vypadá na papíře, ukazují snímky a PDF z Chromu v PR.
 */

import { MIME_DOCX } from '../lib/rezervace-prilohy.ts'
import { DELSI_STRANA, PrilohaNejde, meritkoStranky, strankyPdf } from '../lib/pdf-stranky.ts'
import {
  MAX_BAJTU_TISKU,
  MAX_PRILOH_TISKU,
  delkaNahledu,
  klicDne,
  pocetPriloh,
  popisPriloh,
  sestavitPrilohy,
} from '../lib/rezervace-tisk-prilohy.ts'
import { precistDocx } from '../lib/docx-nahled.ts'
import { MAX_STRAN_PDF } from '../lib/rezervace-tisk-prilohy.ts'
import { kPripraveVProhlizeci, pripravitPostupne } from '../lib/rezervace-tisk-priprava.ts'
import { vzorDocx, vzorPdf } from './vzorove-soubory.mjs'

let chyb = 0
const ok = (popis, podminka, zjisteno = '') => {
  if (!podminka) chyb++
  console.log(`  ${podminka ? 'OK   ' : 'CHYBA'} ${popis}${zjisteno === '' ? '' : ` — ${zjisteno}`}`)
}
/** Výjimka shodí jen tuhle kontrolu, ne celý test. */
async function zkus(popis, fn) {
  try {
    ok(popis, ...[await fn()].flat())
  } catch (e) {
    ok(popis, false, `vyhodilo: ${e?.message ?? e}`)
  }
}

/* ---------------------------------------------------------------------
 * 1. Co se tiskne
 * ------------------------------------------------------------------ */

console.log('\n== 1. Co se tiskne a co ne ==\n')
{
  const P = (id, nazev, o = {}) => ({ id, nazev, cas: '18:00', popis: 'Akce', hoste: '20', misto: '', kontakt: '', telefon: '', poznamky: [], zrusena: false, ...o })
  const tisk = {
    nadpis: '', obdobi: '', rozsahTisku: '', vynechano: 0,
    oddily: [
      {
        pobocka: { id: 'b1', nazev: 'Pobočka A' }, souhrn: '',
        dny: [
          { den: '2026-12-04', nadpis: 'Pátek 4. prosince 2026', souhrn: '', poznamky: [], polozky: [P('a1', 'Svatba'), P('a2', 'Rezervace', { popis: '', kontakt: 'Host Vzor' })] },
          { den: '2026-12-05', nadpis: 'Sobota 5. prosince 2026', souhrn: '', poznamky: [], polozky: [P('a3', 'Ples', { zrusena: true, popis: 'Akce · Zrušená' })] },
        ],
      },
      { pobocka: { id: 'b2', nazev: 'Pobočka B' }, souhrn: '', dny: [{ den: '2026-12-04', nadpis: 'Pátek 4. prosince 2026', souhrn: '', poznamky: [], polozky: [P('b1', 'Oslava')] }] },
    ],
  }
  let n = 0
  const F = (rezervace_id, nazev, o = {}) => ({
    id: `p${String(++n).padStart(3, '0')}`, nazev, mime: 'application/pdf', velikost: 1000, nahrano: '2026-12-01T10:00:00+00:00', cesta: `tajna/cesta/${nazev}`,
    branch_id: 'b1', rezervace_id, den: null, ...o,
  })
  const RADKY = [
    F('b1', 'oslava.pdf', { branch_id: 'b2' }),
    F('a1', 'druhy.pdf', { nahrano: '2026-12-02T10:00:00+00:00' }),
    F('a1', 'menu.docx', { mime: MIME_DOCX }),
    F('a2', 'sál.jpg', { mime: 'image/jpeg' }),
    F('a3', 'ples.pdf'),
    F('nikde', 'cizi.pdf'),
    F(null, 'kapela.pdf', { den: '2026-12-04' }),
    F('a2', 'tabulka.xlsx', { mime: 'application/vnd.ms-excel' }),
  ]
  const v = sestavitPrilohy(tisk, RADKY, true)
  const nazvy = v.prilohy.map((p) => p.nazev).join(' | ')
  ok('pořadí jako v přehledu: den, akce podle času, v akci podle nahrání, pak další pobočka',
    nazvy === 'kapela.pdf | menu.docx | druhy.pdf | sál.jpg | tabulka.xlsx | ples.pdf | oslava.pdf', nazvy)
  ok('příloha akce, která v přehledu není, se netiskne', !nazvy.includes('cizi.pdf'))
  const jmeno = (x) => v.prilohy.find((p) => p.nazev === x)
  ok('druh: Word převádí server, PDF a fotku připraví prohlížeč',
    jmeno('menu.docx').druh === 'word' && jmeno('druhy.pdf').druh === 'pdf' && jmeno('sál.jpg').druh === 'foto')
  ok('na listu je akce, den, čas a pobočka', jmeno('menu.docx').kCemu === 'Svatba' && jmeno('menu.docx').udaje === 'Akce · Pátek 4. prosince 2026 · 18:00 · Pobočka A', jmeno('menu.docx').udaje)
  ok('u rezervace bez názvu je na listu jméno hosta', jmeno('sál.jpg').udaje.startsWith('Host Vzor · '), jmeno('sál.jpg').udaje)
  ok('zrušená akce: příloha se netiskne a řekne se proč', jmeno('ples.pdf').duvod === 'akce nebo rezervace se nekoná', jmeno('ples.pdf').duvod)
  ok('jiný typ (xlsx): netiskne se a řekne se proč', jmeno('tabulka.xlsx').duvod === 'tenhle typ souboru tisk neumí', jmeno('tabulka.xlsx').duvod)
  ok('ostatní se tisknou (bez důvodu)', v.prilohy.filter((p) => !p.duvod).length === 5)
  ok('cesta v úložišti do prohlížeče neodejde', !JSON.stringify(v.prilohy).includes('tajna'))
  ok('názvy u akce i u dne pobočky', v.kPolozce.get('a1')?.join() === 'menu.docx,druhy.pdf' && v.kDni.get(klicDne('b1', '2026-12-04'))?.join() === 'kapela.pdf' && !v.kDni.has(klicDne('b2', '2026-12-04')))

  const bez = sestavitPrilohy(tisk, RADKY, false)
  ok('bez příloh: netiskne se nic, ale názvy u akcí zůstanou', bez.prilohy.length === 0 && bez.kPolozce.get('a1')?.length === 2 && pocetPriloh(bez) === 7)
  ok('záhlaví řekne, kolik příloh je nebo kolik se vynechalo',
    popisPriloh(3, true) === '3 přílohy' && popisPriloh(1, false) === 'bez příloh (1 vynechaná)' && popisPriloh(0, true) === '' && popisPriloh(0, false) === '')

  const mnoho = Array.from({ length: MAX_PRILOH_TISKU + 2 }, (_, i) => F('a1', `m${i}.pdf`))
  const s = sestavitPrilohy(tisk, mnoho, true).prilohy
  ok('strop počtu: přes něj se netiskne, ale v seznamu zůstane s důvodem',
    s.length === MAX_PRILOH_TISKU + 2 && s.filter((p) => !p.duvod).length === MAX_PRILOH_TISKU && s.slice(-2).every((p) => p.duvod?.includes('kratší období')),
    `${s.filter((p) => !p.duvod).length} z ${s.length}`)
  const velke = [F('a1', 'x1.pdf', { velikost: MAX_BAJTU_TISKU - 1000 }), F('a1', 'x2.pdf', { velikost: 1001 }), F('a1', 'x3.pdf', { velikost: 1000 })]
  const b = sestavitPrilohy(tisk, velke, true).prilohy.map((p) => !p.duvod)
  ok('strop velikosti: co se nevejde, vynechá se, menší soubor za ním se ještě vejde', b.join() === 'true,false,true', b.join())

  const docx = precistDocx(vzorDocx(['Ahoj', [['ab', 'c'], ['d', 'e']]]))
  ok('délka Wordu počítá i text v tabulkách', delkaNahledu(docx) === 9, delkaNahledu(docx))
}

/* ---------------------------------------------------------------------
 * 2. PDF na obrázky
 * ------------------------------------------------------------------ */

console.log('\n== 2. PDF na obrázky (skutečná pdf.js) ==\n')
{
  const { createCanvas } = await import('@napi-rs/canvas')
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  let naPlatne = 0
  const vykreslit = (data, nejvicStran = 10, vic = {}) => {
    naPlatne = 0
    // Kopie: pdf.js si data předaná k vykreslení vezme a původní pole vyprázdní.
    return strankyPdf(pdfjs, data.slice(), {
      nejvicStran,
      platno: (s, v) => {
        naPlatne++
        return createCanvas(s, v)
      },
      // Podíl tmavých bodů — bílý papír by dal nulu.
      naObrazek: async (p) => {
        const { data: body } = p.getContext('2d').getImageData(0, 0, p.width, p.height)
        let tmavych = 0
        for (let i = 0; i < body.length; i += 4) if (body[i] < 100) tmavych++
        return tmavych / (body.length / 4)
      },
      ...vic,
    })
  }
  const duvod = async (data, nejvicStran) => {
    try {
      await vykreslit(data, nejvicStran)
      return 'prošlo'
    } catch (e) {
      return e instanceof PrilohaNejde ? e.message : `JINÁ VÝJIMKA: ${e?.message}`
    }
  }
  const TRI = vzorPdf([{ text: 'Strana 1' }, { text: 'Strana 2' }, { sirka: 842, vyska: 595, text: 'Na sirku' }])

  await zkus('tři stránky PDF = tři obrázky a na každém se něco vykreslilo', async () => {
    const s = await vykreslit(TRI)
    return [s.length === 3 && s.every((x) => x.obrazek > 0.01 && x.obrazek < 0.2), s.map((x) => x.obrazek.toFixed(3)).join(', ')]
  })
  await zkus('A4 má dost bodů na čitelný tisk a stránka na šířku se otočí na výšku', async () => {
    const s = await vykreslit(TRI)
    return [s.every((x) => x.vyska === DELSI_STRANA && x.sirka < x.vyska), s.map((x) => `${x.sirka}×${x.vyska}`).join(', ')]
  })
  await zkus('víc stránek, než se vejde: nevykreslí se ŽÁDNÁ a řekne se proč', async () => {
    const d = await duvod(TRI, 2)
    return [d === 'má 3 strany a na tenhle tisk se jich vejde už jen 2' && naPlatne === 0, d]
  })
  await zkus('přesně na strop se tiskne celé', async () => (await vykreslit(TRI, 3)).length === 3)
  await zkus('PDF zamčené heslem: řekne se to slovem', async () => {
    const d = await duvod(vzorPdf([{}], { zamcene: true }))
    return [d === 'PDF je zamčené heslem', d]
  })
  await zkus('soubor, který není PDF: věta pro člověka, ne výjimka', async () => {
    const d = await duvod(new Uint8Array(Buffer.from('tohle není PDF')))
    return [d === 'PDF se nepodařilo přečíst', d]
  })
  ok('plakát se zmenší, vizitka se nezvětší přes 4×', meritkoStranky(2384, 3370) < 1 && meritkoStranky(155, 241) === 4)
  // Kód z cizího PDF se nesmí spustit (CVE-2024-4367 šla přes eval ve fontech).
  await zkus('pdf.js dostane zákaz spouštět kód ze souboru', async () => {
    let volby
    await strankyPdf({ getDocument: (o) => ((volby = o), pdfjs.getDocument(o)) }, vzorPdf([{}]), { nejvicStran: 5, platno: createCanvas, naObrazek: async () => 1 })
    return volby?.isEvalSupported === false
  })
}

/* ---------------------------------------------------------------------
 * 3. Příprava v prohlížeči
 * ------------------------------------------------------------------ */

console.log('\n== 3. Příprava v prohlížeči ==\n')
{
  const P = (id, druh, duvod = null) => ({ id, nazev: `${id}.x`, druh, kCemu: 'Akce', udaje: '', duvod })
  const vse = [P('w', 'word'), P('a', 'pdf'), P('f', 'foto'), P('z', 'pdf', 'akce nebo rezervace se nekoná'), P('x', null, 'tenhle typ souboru tisk neumí'), P('b', 'pdf')]
  const vyber = kPripraveVProhlizeci(vse).map((p) => p.id).join()
  ok('prohlížeč stahuje jen PDF a fotky, které se tisknou (Word ani vynechané ne)', vyber === 'a,f,b', vyber)

  // Kolik „stránek“ která příloha má; PDF delší, než zbývá, vyhodí jako strankyPdf.
  const delky = { a: 60, f: 1, b: 70, c: 10 }
  const beh = async (prilohy, o = {}) => {
    const zbyva = {}
    const stavy = []
    let naraz = 0
    let nejvicNaraz = 0
    await pripravitPostupne(
      prilohy,
      async (p, zbyvaStran) => {
        zbyva[p.id] = zbyvaStran
        if (o.odejitPri === p.id) o.odejit()
        naraz++
        nejvicNaraz = Math.max(nejvicNaraz, naraz)
        await new Promise((r) => setTimeout(r, 2))
        naraz--
        if (o.chyba?.[p.id]) throw o.chyba[p.id]
        const n = delky[p.id]
        if (p.druh === 'pdf' && n > zbyvaStran) throw new PrilohaNejde(`má ${n} stran, vejde se ${zbyvaStran}`)
        return Array.from({ length: n }, (_, i) => i)
      },
      (id, stav) => stavy.push([id, stav]),
      o.zruseno ?? (() => false),
    )
    return { zbyva, stavy, nejvicNaraz }
  }

  await zkus('strop stránek platí pro celý tisk: druhé PDF dostane jen zbytek, fotka do něj nepočítá', async () => {
    const { zbyva } = await beh([P('a', 'pdf'), P('f', 'foto'), P('b', 'pdf')])
    return [zbyva.a === MAX_STRAN_PDF && zbyva.f === MAX_STRAN_PDF - 60 && zbyva.b === MAX_STRAN_PDF - 60, JSON.stringify(zbyva)]
  })
  await zkus('PDF, které se už nevejde, je chyba s důvodem; další menší se ještě vytiskne', async () => {
    const { stavy } = await beh([P('a', 'pdf'), P('b', 'pdf'), P('c', 'pdf')])
    const s = Object.fromEntries(stavy)
    return [
      s.a?.stav === 'hotovo' && s.b?.stav === 'chyba' && s.b.duvod === 'má 70 stran, vejde se 40' && s.c?.stav === 'hotovo' && s.c.stranky.length === 10,
      JSON.stringify(stavy.map(([id, x]) => [id, x.stav, x.duvod])),
    ]
  })
  await zkus('jedna po druhé, nikdy dvě naráz', async () => {
    const { nejvicNaraz } = await beh([P('a', 'pdf'), P('f', 'foto'), P('c', 'pdf')])
    return [nejvicNaraz === 1, nejvicNaraz]
  })
  await zkus('chyba jedné přílohy tisk nezastaví a řekne se slovy (cizí výjimka obecně)', async () => {
    const { stavy } = await beh([P('a', 'pdf'), P('f', 'foto'), P('c', 'pdf')], {
      chyba: { a: new PrilohaNejde('PDF je zamčené heslem'), f: new TypeError('Failed to fetch') },
    })
    const s = Object.fromEntries(stavy)
    return [stavy.length === 3 && s.a?.duvod === 'PDF je zamčené heslem' && s.f?.duvod === 'soubor se nepodařilo načíst' && s.c?.stav === 'hotovo', JSON.stringify(stavy)]
  })
  await zkus('odchod ze stránky během stahování: nic se nehlásí a další se nestahuje', async () => {
    let odesel = false
    const { stavy, zbyva } = await beh([P('a', 'pdf'), P('c', 'pdf')], { odejitPri: 'a', zruseno: () => odesel, odejit: () => (odesel = true) })
    return [stavy.length === 0 && zbyva.a !== undefined && zbyva.c === undefined, JSON.stringify({ stavy: stavy.map((x) => x[0]), zbyva })]
  })
}

console.log(chyb === 0 ? '\nHotovo — všechno prošlo.\n' : `\nCHYB: ${chyb}\n`)
process.exit(chyb === 0 ? 0 : 1)
