/**
 * Zaměstnanci → Docházka (rozdělení Docházky 29. 11. 2026,
 * docs/dochazka-menu-navrh.md). Hlídá se:
 *
 *   1. Staré odkazy na přehled lidí (`/…/dochazka?doplnit=…`, `?osoba=`,
 *      `?storno=`) míří na `/…/dochazka/lide` i s parametry. Výsledek
 *      píchnutí (`?chyba=…&text=…` bez nich) zůstane u píchačky.
 *   2. Otevřený příchod je „teď v práci“, nebo „neukončený“, podle
 *      PROVOZNÍHO DNE POBOČKY ZÁZNAMU (pravidlo 11), ne podle jednoho dne
 *      pro všechny. Pobočka bez známého dne není ani jedno.
 *   3. Náklady na lidi (otázka 290): po lidech to větší z vyděláno
 *      a záloh — jedna funkce pro Výdělky i Finance.
 *   4. Kreslicí kousky stránky (Po lidech, Teď v práci, nejisté příchody)
 *      se VYKRESLÍ a čte se z hotového HTML.
 *
 * Volají se skutečné funkce z lib/ a skutečné komponenty — kontrola,
 * která si výsledek sestaví vedle, projde i nad rozbitým kódem.
 *
 *   node scripts/dochazka-lide.test.mjs
 *
 * Docházka a mzdy nikdy do jazykového modelu (pravidlo 8); tady jsou
 * jen vymyšlená jména.
 */
import fs from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { nactiModul } from './vykreslit.mjs'

const lide = await import('../lib/dochazka-lide.ts')
const naklady = await import('../lib/naklady-lidi.ts')

let chyb = 0
function ma(nazev, dostal, cekal) {
  // Název pevně, naměřené až za ním: rozbití kontrolu nepřejmenuje.
  if (dostal === cekal) console.log(`  OK    ${nazev}`)
  else {
    chyb++
    console.log(`  CHYBA ${nazev}\n        čekal:  ${JSON.stringify(cekal)}\n        dostal: ${JSON.stringify(dostal)}`)
  }
}
/** Riziková kontrola: výjimka nesmí schovat ty další. */
async function zkus(nazev, fn) {
  try {
    await fn()
  } catch (e) {
    chyb++
    console.log(`  CHYBA ${nazev}: výjimka ${e?.message ?? e}`)
  }
}

const KOREN = new URL('..', import.meta.url)
const REACT = JSON.stringify(import.meta.resolve('react'))
const js = (kod) => 'data:text/javascript,' + encodeURIComponent(kod)
const ODKAZ = js(
  `import { createElement } from ${REACT}\n` +
    'export default function Link({ href, children, ...z }) {\n' +
    '  return createElement("a", { href, ...z }, children)\n' +
    '}\n',
)
const text = (html) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/[  ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

// ---------------------------------------------------------------------
console.log('\n== 1. Starý odkaz na přehled lidí → Zaměstnanci ==')

const stary = (p) => lide.adresaZeStarehoOdkazu('cerna-perla', p)

ma('zapomenutý odchod z upozornění: i se dnem',
  stary({ doplnit: 'e1', den: '2026-11-28' }), '/cerna-perla/dochazka/lide?doplnit=e1&den=2026-11-28')
ma('boční panel z Rozpisu', stary({ osoba: 'e2' }), '/cerna-perla/dochazka/lide?osoba=e2')
ma('výsledek storna s hláškou', stary({ osoba: 'e2', storno: 'chyba', text: 'Nešlo to.' }),
  '/cerna-perla/dochazka/lide?osoba=e2&storno=chyba&text=Ne%C5%A1lo+to.')
ma('samotné storno taky (bez osoby)', stary({ storno: 'ok' }), '/cerna-perla/dochazka/lide?storno=ok')
ma('výsledek píchnutí (chyba + text) zůstane u píchačky', stary({ chyba: 'kod', text: 'Kód mezitím vypršel' }), null)
ma('samotný den nebo text nikam nevede', stary({ den: '2026-11-28', text: 'x' }), null)
ma('měsíc Moje docházky taky ne', stary({ mesic: '2026-10' }), null)
ma('prázdná hodnota se nepočítá', stary({ doplnit: '', osoba: '' }), null)
ma('cizí parametry se nepřenesou (jen ty, co patřily přehledu)',
  stary({ doplnit: 'e1', mesic: '2026-10', chyba: 'kod', z: 'https://zlo.example' }), '/cerna-perla/dochazka/lide?doplnit=e1')
ma('pole z adresy (?osoba=a&osoba=b): bere se první', stary({ osoba: ['e3', 'e4'] }), '/cerna-perla/dochazka/lide?osoba=e3')
ma('hodnota se zakóduje, do cesty nepronikne', stary({ osoba: '../../zlo?x=1' }),
  '/cerna-perla/dochazka/lide?osoba=..%2F..%2Fzlo%3Fx%3D1')
ma('firma', lide.adresaZeStarehoOdkazu('firma', { doplnit: 'e1', den: '2026-11-28' }),
  '/firma/dochazka/lide?doplnit=e1&den=2026-11-28')

// ---------------------------------------------------------------------
console.log('\n== 2. Otevřené příchody: v práci, neukončené, nejisté ==')

/*
  Dvě pobočky s JINÝM dnešním provozním dnem: A je už 29. 11., B (jiné
  pásmo nebo pozdější začátek dne) ještě 28. 11. Příchod z 28. 11. je
  na A zapomenutý odchod, na B člověk v práci. Jeden den pro všechny by
  jeden z nich zařadil špatně.
*/
const P = (employee_id, jmeno, branch_id, business_date, zacatek) =>
  ({ employee_id, jmeno, branch_id, business_date, zacatek, moje: false })
const RADKY = [
  P('e1', 'Ota', 'A', '2026-11-28', '2026-11-28T08:00:00Z'),
  P('e2', 'Běla', 'B', '2026-11-28', '2026-11-28T21:00:00Z'),
  P('e3', 'Ada', 'A', '2026-11-29', '2026-11-29T07:00:00Z'),
  P('e4', 'Cyril', 'A', '2026-11-29', '2026-11-29T06:30:00Z'),
  P('e5', 'Dan', 'A', '2026-11-20', '2026-11-20T09:00:00Z'),
  P('e6', 'Eva', 'C', '2026-11-27', '2026-11-27T09:00:00Z'),
  P('e7', 'Čeněk', 'D', '2026-11-26', '2026-11-26T09:00:00Z'),
  P('e8', 'Filip', 'A', '2026-11-30', '2026-11-29T23:59:59Z'),
]
const DNY = new Map([['A', '2026-11-29'], ['B', '2026-11-28'], ['C', null]])
const r = lide.roztriditOtevrene(RADKY, DNY)
const jmena = (pole) => pole.map((x) => x.jmeno).join(',')

ma('v práci: dnešní den SVÉ pobočky, kdo přišel dřív, je nahoře', jmena(r.vPraci), 'Běla,Cyril,Ada,Filip')
ma('neukončené: starší než dnešek své pobočky, nejčerstvější nahoře', jmena(r.neukoncene), 'Ota,Dan')
ma('nejisté: pobočka bez známého dne (null i úplně chybějící)', jmena(r.nejiste), 'Eva,Čeněk')
ma('tentýž den 28. 11.: na A zapomenutý, na B v práci',
  `${r.neukoncene.some((x) => x.employee_id === 'e1')}/${r.vPraci.some((x) => x.employee_id === 'e2')}`, 'true/true')
ma('den v budoucnosti (hodiny se rozešly) je v práci, ne zapomenutý', r.vPraci.some((x) => x.employee_id === 'e8'), true)
ma('nikdo se neztratí ani nezdvojí',
  [...r.vPraci, ...r.neukoncene, ...r.nejiste].map((x) => x.employee_id).sort().join(','), 'e1,e2,e3,e4,e5,e6,e7,e8')
ma('vstup zůstane, jak byl (třídí se kopie)', RADKY.map((x) => x.employee_id).join(','), 'e1,e2,e3,e4,e5,e6,e7,e8')

const stejnyDen = lide.roztriditOtevrene(
  [P('x1', 'Zuzana', 'A', '2026-11-20', 'a'), P('x2', 'Adam', 'A', '2026-11-20', 'b'), P('x3', 'Čestmír', 'A', '2026-11-20', 'c')],
  DNY,
)
ma('neukončené ve stejný den: podle jména česky (Č za C, před D)', jmena(stejnyDen.neukoncene), 'Adam,Čestmír,Zuzana')

const posun = (den, o) => {
  const d = new Date(`${den}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + o)
  return d.toISOString().slice(0, 10)
}
ma('rozpětí na firmě: od nejstaršího dneška −30 do nejpozdějšího',
  JSON.stringify(lide.rozpetiOtevrenych(DNY, posun)), JSON.stringify({ od: '2026-10-29', do: '2026-11-29' }))
ma('… pobočky bez dne se nepočítají (ani jako nejstarší)',
  JSON.stringify(lide.rozpetiOtevrenych(new Map([['A', '2026-11-29'], ['C', null]]), posun)),
  JSON.stringify({ od: '2026-10-30', do: '2026-11-29' }))
ma('bez známého dne se nemá smysl ptát', lide.rozpetiOtevrenych(new Map([['C', null]]), posun), null)
ma('bez poboček taky ne', lide.rozpetiOtevrenych(new Map(), posun), null)

// ---------------------------------------------------------------------
console.log('\n== 3. Náklady na lidi: po lidech to větší z vyděláno a záloh ==')

const R = (vydelano_haleru, zalohy_haleru, sazba_chybi = false) => ({ vydelano_haleru, zalohy_haleru, sazba_chybi })
ma('se sazbou: záloha je kus mzdy, nepřičítá se', naklady.nakladCloveka(R(100000, 30000)), 100000)
ma('bez sazby (majitel): jen zálohy', naklady.nakladCloveka(R(0, 50000, true)), 50000)
ma('vybral si víc, než vydělal: odešlo, co si vybral', naklady.nakladCloveka(R(20000, 35000)), 35000)
ma('čísla jako text (bigint z PostgRESTu)', naklady.nakladCloveka(R('120000', '5000')), 120000)
ma('nesmysl ani null nic nepřičtou', naklady.nakladCloveka(R(null, 'x')), 0)

/*
  Tři lidé: majitel bez sazby 0 / 50 000, číšník 100 000 / 30 000,
  brigádník 20 000 / 35 000. Po lidech 50 000 + 100 000 + 35 000 =
  185 000. Jinak spočítané: max ze součtů = 120 000 (zálohy majitele
  zmizí pod mzdou číšníka), vyděláno + zálohy = 235 000 (záloha se
  sazbou dvakrát).
*/
const s = naklady.soucetNakladuLidi([R(0, 50000, true), R(100000, 30000), R(20000, 35000), R(0, 0, true), R(0, 0)])
ma('součet po lidech', s.haleru, 185000)
ma('… lidí s nákladem (nuly se nepočítají)', s.lidi, 3)
ma('… u kolika rozhodly zálohy', s.zeZaloh, 2)
ma('… kolik má dny bez sazby (i ten s nulou)', s.bezSazby, 2)
ma('prázdný měsíc', JSON.stringify(naklady.soucetNakladuLidi([])), JSON.stringify({ haleru: 0, lidi: 0, zeZaloh: 0, bezSazby: 0 }))

const financeKpi = fs.readFileSync(new URL('lib/finance-kpi.ts', KOREN), 'utf8')
ma('Finance počítají totéž číslo (soucetNakladuLidi nad vydelky_prehled), ne vlastní součet mezd',
  /rpc\('vydelky_prehled'[\s\S]{0,200}?return soucetNakladuLidi\(\(data \?\? \[\]\) as RadekNakladuLidi\[\]\)\.haleru/.test(financeKpi) &&
    !/reduce\(\(s, r\) => s \+ Number\(r\.vydelano_haleru\)/.test(financeKpi), true)
const tabulka = fs.readFileSync(new URL('app/[rozsah]/dochazka/vydelky/tabulka-vydelku.tsx', KOREN), 'utf8')
ma('… a Výdělky taky', /soucetNakladuLidi\(serazene\)/.test(tabulka), true)

// ---------------------------------------------------------------------
console.log('\n== 4. Kreslicí kousky stránky Zaměstnanci → Docházka ==')

await zkus('vykreslení po-lidech.tsx', async () => {
  const m = await nactiModul('app/[rozsah]/dochazka/lide/po-lidech.tsx', [['next/link', ODKAZ]])
  const kresli = (C, props) => renderToStaticMarkup(createElement(C, props))

  const LIDE = [
    { id: 'e1', jmeno: 'Ota', pobocka: 'Pobočka A', minut: 780, dnu: 4, neukoncenych: 1, vPraci: false },
    { id: 'e2', jmeno: 'Majitel', pobocka: null, minut: 0, dnu: 0, neukoncenych: 0, vPraci: true },
  ]
  const zaklad = { lide: LIDE, rozsah: 'firma', mesic: '2026-11-01', predchozi: null, nasledujici: null }
  const firma = kresli(m.PoLidech, { ...zaklad, sHodinami: true, sPobockou: true })
  const zahlavi = [...(firma.match(/<thead>([\s\S]*?)<\/thead>/)?.[1] ?? '').matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((x) => x[1])
  ma('firma: sloupce Jméno · Pobočka · Odpracováno · Dní · Neukončené', zahlavi.join(' · '), 'Jméno · Pobočka · Odpracováno · Dní · Neukončené')
  const radek = (html, id) => {
    const t = html.match(new RegExp(`<tr[^>]*data-clovek="${id}"[^>]*>([\\s\\S]*?)</tr>`))?.[1] ?? ''
    return [...t.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => text(x[1]).replace(/— nic/g, '—')).join(' | ')
  }
  ma('řádek s hodinami a neukončeným', radek(firma, 'e1'), 'Pobočka A | 13 h 0 min | 4 | 1 příchod bez odchodu')
  ma('nuly jako pomlčka (nula by tvrdila výsledek), bez pobočky = celá firma', radek(firma, 'e2'), 'celá firma | — | — | —')
  // Odkaz je dvakrát (tabulka na počítači, karta na telefonu): hlídá se
  // každé místo zvlášť, jinak by jedno rozbité podržel ten druhý.
  const SPRAVNY = 'href="/firma/dochazka/clovek/e1?mesic=2026-11&amp;z=zamestnanci"'
  const vRadku = firma.match(/<tr[^>]*data-clovek="e1"[^>]*>[\s\S]*?<\/tr>/)?.[0] ?? ''
  const vKarte = firma.match(/<li[^>]*data-clovek="e1"[^>]*>[\s\S]*?<\/li>/)?.[0] ?? ''
  ma('jméno vede na docházku člověka i s měsícem a odkud: v tabulce i v kartě',
    `${vRadku.includes(SPRAVNY)}/${vKarte.includes(SPRAVNY)}`, 'true/true')
  ma('teď v práci je u jména vidět', /data-clovek="e2"[\s\S]*?teď v práci/.test(firma) && !/data-clovek="e1"[^]*?<\/tr>/.exec(firma)?.[0].includes('teď v práci'), true)
  ma('telefon: karty se stejnými buňkami', (firma.match(/<li class="ds-vy-karta" data-clovek=/g) ?? []).length, 2)

  const pobocka = kresli(m.PoLidech, { ...zaklad, rozsah: 'cerna-perla', sHodinami: true, sPobockou: false })
  ma('pobočka: bez sloupce Pobočka', !/<th[^>]*>Pobočka<\/th>/.test(pobocka) && /<th[^>]*>Odpracováno<\/th>/.test(pobocka), true)

  const bezFunkce = kresli(m.PoLidech, { ...zaklad, sHodinami: false, sPobockou: true })
  ma('nenasazená funkce: žádné hodiny, ale vysvětlení proč',
    !/Odpracováno/.test(bezFunkce) && text(bezFunkce).includes('přibudou po nasazení databáze'), true)
  ma('prázdný měsíc: věta místo prázdné tabulky',
    text(kresli(m.PoLidech, { ...zaklad, lide: [], sHodinami: true, sPobockou: true })).includes('Za listopad tu nikdo nemá docházku'), true)

  const ted = kresli(m.TedVPraci, {
    rozsah: 'firma',
    lide: [{ employee_id: 'e2', jmeno: 'Majitel', zacatek: '2026-11-29T06:30:00Z', pobockaNazev: 'Pobočka A', zona: 'Europe/Prague' }],
  })
  ma('teď v práci: počet v nadpisu', /Teď v práci · 1\b/.test(text(ted)), true)
  ma('… čas příchodu v pásmu pobočky (6:30 UTC = 07:30 v Praze)', text(ted).match(/od [^·]+· Pobočka A/)?.[0], 'od 07:30 · Pobočka A')
  ma('… prázdné: věta', text(kresli(m.TedVPraci, { rozsah: 'firma', lide: [] })).includes('Teď nikdo nemá otevřený příchod.'), true)

  const nejiste = text(kresli(m.NejistePrichody, { radky: [{ employee_id: 'e6', jmeno: 'Eva', business_date: '2026-11-27', pobockaNazev: 'Pobočka C' }] }))
  ma('nejisté příchody: řekne to nahlas, se jménem a dnem', nejiste.includes('nepodařilo zjistit provozní den') && nejiste.includes('Eva (pá 27. 11., Pobočka C)'), true)
  ma('… žádné: nic', kresli(m.NejistePrichody, { radky: [] }), '')
})

// ---------------------------------------------------------------------
console.log('\n== 5. Stránka: přístup sama, zapojení ==')

const stranka = fs.readFileSync(new URL('app/[rozsah]/dochazka/lide/page.tsx', KOREN), 'utf8')
ma('přístup kontroluje stránka sama (ne layout), před prvním dotazem',
  stranka.indexOf('const user = await getUser();') > 0 &&
    stranka.indexOf('const user = await getUser();') < stranka.indexOf('getServerSupabase()') &&
    stranka.indexOf('bezpecnyRozsah(ctx, rozsah)') < stranka.indexOf('getServerSupabase()'), true)
ma('bez záložky „lide“ (attendance.read) se data nenačtou',
  /if \(!viditelne\.includes\("lide"\)\) \{/.test(stranka) &&
    stranka.indexOf('if (!viditelne.includes("lide"))') < stranka.indexOf('getServerSupabase()'), true)
ma('otevřené příchody třídí roztriditOtevrene (ne vlastní kopie ve stránce)', /roztriditOtevrene\(/.test(stranka), true)
ma('provozní den se ptá databáze po pobočkách (provozniDen(b.id))', /provozniDen\(b\.id\)/.test(stranka), true)

console.log(chyb === 0 ? '\nVŠECHNO PROŠLO' : `\nSPADLO ${chyb} KONTROL`)
process.exit(chyb === 0 ? 0 : 1)
