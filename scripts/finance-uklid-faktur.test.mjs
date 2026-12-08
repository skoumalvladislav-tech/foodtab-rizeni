#!/usr/bin/env node
/**
 * Úklid starých faktur — obrazovka, akce a sdílené texty (Finance Fáze 0,
 * krok 9).
 *
 * Pusť `node scripts/finance-uklid-faktur.test.mjs`.
 *
 * Hlídá:
 *   1. lib/finance-uklid-faktur.ts proti databázi: každý kód, který umí
 *      vrátit app.posoudit_jistou_shodu a suchý běh, má lidský text;
 *      skupiny a jejich pořadí i strop 200 jsou tytéž jako v migraci
 *      (vždy v POSLEDNÍ definici funkce ve všech migracích);
 *   2. čtení formuláře (jen tvar — počet a seznam posuzuje databáze),
 *      hlášky databáze pro člověka, id faktury v hlášce jménem;
 *   3. SKUTEČNOU stránku app/[rozsah]/finance/platby/uklid/page.tsx
 *      (přeloženou, s podstrčenou databází): kdo ji neuvidí a že se mu nic
 *      nenačte, formulář nese právě jisté faktury (nejvýš 200), potvrzení
 *      počtu, pravděpodobné s důvodem, prázdná měna zvlášť;
 *   4. SKUTEČNOU akci …/uklid/akce.ts: firma a právo ze serveru, bez
 *      majitele nic neodejde, databáze dostane seznam a napsaný počet,
 *      hlášky a návratové adresy.
 *
 * Co tu NEJDE: že databáze odmítne nemajitele, špatný počet nebo fakturu,
 * která jistá není — to je scénář supabase/tests/krok119_scenar.sql.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { renderToStaticMarkup } from 'react-dom/server'

import {
  DUVODY_UKLIDU,
  NEJVIC_NAJEDNOU,
  OZNACENI_SELHALO,
  SKUPINY_UKLIDU,
  citelnaHlaska,
  hlaskaOznaceni,
  prectiOznaceni,
  souhrnSkupin,
} from '../lib/finance-uklid-faktur.ts'
import { nactiModul } from './vykreslit.mjs'
import { posledniDefinice, vsechnyMigrace } from './migrace-posledni-definice.mjs'

const KOREN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

let chyb = 0
const ok = (popis, podminka) => {
  if (!podminka) chyb++
  console.log(`  ${podminka ? 'OK   ' : 'CHYBA'} ${popis}`)
}
const zkus = async (popis, fn) => {
  try {
    await fn()
  } catch (e) {
    ok(`${popis} — výjimka: ${e instanceof Error ? e.message : e}`, false)
  }
}
const cist = (cesta) => readFileSync(path.join(KOREN, cesta), 'utf8').split('\r\n').join('\n')
const js = (kod) => 'data:text/javascript;base64,' + Buffer.from(kod, 'utf8').toString('base64')
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** Celá značka <input …> s daným jménem (pořadí atributů si React volí sám). */
const vstup = (html, jmeno) => html.match(new RegExp(`<input[^>]*name="${jmeno}"[^>]*>`))?.[0] ?? ''

/* =====================================================================
 * 1. Texty a čísla proti migracím
 * ===================================================================== */

// Z POSLEDNÍ definice každé funkce ve všech migracích, ne ze souboru,
// kde vznikla: souběžné kroky Fáze 0 smí funkci později změnit (create
// or replace), třeba přidat kód do app.posoudit_jistou_shodu. Text pro
// nový kód pak musí přibýt i tady v lib/finance-uklid-faktur.ts.
console.log('\n== Sdílené texty a čísla = databáze ==')
{
  const migrace = vsechnyMigrace(KOREN)
  const posouzeni = posledniDefinice(migrace, 'app', 'posoudit_jistou_shodu')
  const telo = posouzeni?.telo ?? ''
  const kody = [...new Set([...telo.matchAll(/return '([a-z_]+)'/g)].map((m) => m[1]))]
  ok(`posoudit_jistou_shodu se vyřízla z poslední definice a vrací aspoň 15 kódů — naměřeno: ${kody.length}, ${posouzeni ? posouzeni.soubor : 'definice nenalezena'}`,
    kody.length >= 15)
  const bezTextu = kody.filter((k) => !DUVODY_UKLIDU[k])
  ok(`každý kód posoudit_jistou_shodu má lidský text${bezTextu.length ? ' — chybí: ' + bezTextu.join(', ') : ''}`,
    kody.length > 0 && bezTextu.length === 0)

  const radkyDef = posledniDefinice(migrace, 'app', 'uklid_faktur_suchy_beh_radky')
  const radky = radkyDef?.telo ?? ''
  const vlastni = [...radky.matchAll(/when '[a-z_]+' then '([a-z_+]+)'/g)].map((m) => m[1])
    .concat([...radky.matchAll(/else '([a-z_+]+)' end/g)].map((m) => m[1]))
  ok(`kódy suchého běhu mají text — naměřeno: ${vlastni.join(', ')}; ${radkyDef ? radkyDef.soubor : 'definice nenalezena'}`,
    ['vs+castka+ucet', 'bez_platby', 'castka+dodavatel+okno'].every((k) => vlastni.includes(k)) && vlastni.every((k) => DUVODY_UKLIDU[k]))

  const poradi = radky.match(/array_position\(array\[([^\]]+)\]/)?.[1]
  const zMigrace = poradi ? [...poradi.matchAll(/'([a-z_0-9]+)'/g)].map((m) => m[1]) : []
  ok(`skupiny a jejich pořadí jako v migraci — naměřeno: ${zMigrace.join(', ')}`,
    zMigrace.length === 8 && JSON.stringify(zMigrace) === JSON.stringify([...SKUPINY_UKLIDU]))
  const oznaceni = posledniDefinice(migrace, 'app', 'uklid_faktur_oznacit_uhrazene')
  const strop = (oznaceni?.telo ?? '').match(/if v_pocet > (\d+) then/)?.[1]
  ok(`strop jednoho volání = databáze — naměřeno: ${strop} / ${NEJVIC_NAJEDNOU}, ${oznaceni ? oznaceni.soubor : 'definice nenalezena'}`,
    Number(strop) === NEJVIC_NAJEDNOU)
}

/* =====================================================================
 * 2. Formulář a hlášky
 * ===================================================================== */

const U = (n) => `aaaaaaaa-0000-0000-0000-${String(n).padStart(12, '0')}`

console.log('\n== Čtení formuláře „Označit jako zaplacené" ==')
{
  const v = prectiOznaceni([U(1), ` ${U(2)} `], ' 2 ')
  ok(`dvě id a počet 2 — naměřeno: ${JSON.stringify(v)}`,
    v.stav === 'ok' && v.potvrzenyPocet === 2 && JSON.stringify(v.faktury) === JSON.stringify([U(1), U(2)]))
  const jiny = prectiOznaceni([U(1), U(2)], '3')
  ok('počet, který nesedí, posílá dál — rozhoduje databáze, druhá kopie pravidla tu není',
    jiny.stav === 'ok' && jiny.potvrzenyPocet === 3)
  ok('prázdný seznam → chyba', prectiOznaceni([], '0').stav === 'chyba')
  ok('id, které není uuid → chyba a nic dál',
    prectiOznaceni([U(1), "x'); drop table faktury; --"], '2').stav === 'chyba' && prectiOznaceni([U(1), ''], '2').stav === 'chyba')
  const spatne = ['', 'dva', '-1', '2.5', '2 3', '1234567', null, undefined]
  ok(`počet, který není celé číslo, → chyba — ${spatne.map(String).join(' | ')}`,
    spatne.every((p) => prectiOznaceni([U(1)], p).stav === 'chyba'))
}

console.log('\n== Hlášky databáze ==')
{
  const vlastni = 'Potvrzený počet (3) nesouhlasí s počtem faktur v seznamu (2) — nic se neoznačilo.'
  ok('vlastní hláška kontroly (23514) projde beze změny', hlaskaOznaceni({ code: '23514', message: vlastni }) === vlastni)
  ok('hláška oprávnění (42501) projde',
    hlaskaOznaceni({ code: '42501', message: 'Hromadně označit faktury jako zaplacené podle banky smí jen majitel firmy.' }).startsWith('Hromadně'))
  ok('technický text (violates, function) → obecná věta',
    hlaskaOznaceni({ code: '23514', message: 'new row violates check constraint "x"' }) === OZNACENI_SELHALO
      && hlaskaOznaceni({ code: '42501', message: 'permission denied for function uklid_faktur_jista_platba' }) === OZNACENI_SELHALO)
  ok('časový limit (57014) i chybějící chyba → obecná věta',
    hlaskaOznaceni({ code: '57014', message: 'canceling statement due to statement timeout' }) === OZNACENI_SELHALO
      && hlaskaOznaceni(null) === OZNACENI_SELHALO)
  const r = [{ faktura: U(7), dodavatel: 'Pekárna s.r.o.', cislo_faktury: 'F-7' }]
  ok('id faktury v hlášce → dodavatel a číslo',
    citelnaHlaska(`Faktura ${U(7).toUpperCase()} už banka jistě nepotvrzuje.`, r) === 'Faktura „Pekárna s.r.o. F-7" už banka jistě nepotvrzuje.')
  ok('neznámé id zůstane', citelnaHlaska(`Faktura ${U(8)} x`, r) === `Faktura ${U(8)} x`)
  const s = souhrnSkupin([
    { skupina: 'jiste', mena: 'CZK', castka_haleru: 100, zbyva_haleru: 100 },
    { skupina: 'jiste', mena: '', castka_haleru: 7, zbyva_haleru: 7 },
  ])
  ok('souhrn: prázdná měna zvlášť od CZK', s.jiste.meny.CZK?.castka === 100 && s.jiste.meny['']?.castka === 7)
  let neznama = ''
  try {
    souhrnSkupin([{ skupina: 'zaplaceno', mena: 'CZK', castka_haleru: 1, zbyva_haleru: 1 }])
  } catch (e) {
    neznama = e instanceof Error ? e.message : String(e)
  }
  ok(`souhrn: neznámá skupina z databáze = chyba, ne tiché přeskočení — naměřeno: ${neznama || '(prošlo)'}`,
    neznama.includes('Neznámá skupina'))
}

/* =====================================================================
 * 3. Stránka
 * ===================================================================== */

const REACT = JSON.stringify(import.meta.resolve('react'))
const komponenta = (telo) => js(`import { createElement } from ${REACT}\n${telo}\n`)
const ODKAZ = komponenta('export default function Link({ href, children, prefetch, scroll, ...z }) { return createElement("a", { href, ...z }, children) }')
const SDELENI = komponenta('export default function Sdeleni({ nadpis, children }) { return createElement("div", { "data-sdeleni": "" }, createElement("h1", null, nadpis), children) }')

const radek = (o) => ({
  faktura: U(99), dodavatel: 'Dodavatel s.r.o.', cislo_faktury: 'F1', variabilni_symbol: '1', castka_haleru: 100000,
  zbyva_haleru: 100000, mena: 'CZK', datum_vystaveni: '2026-01-01', splatnost: '2026-01-15', stav: 'Ke kontrole úhrady',
  skupina: 'nezaplaceno', duvod: 'bez_platby', transakce: null, transakce_datum: null, transakce_castka_haleru: null,
  transakce_mena: null, pocet_kandidatu: 0, bez_splatnosti: false, ...o,
})
const RADKY = [
  radek({ faktura: U(1), skupina: 'jiste', duvod: 'vs+castka+ucet', cislo_faktury: 'J-1', transakce: U(501), transakce_datum: '2026-01-20', transakce_castka_haleru: 100000, transakce_mena: 'CZK' }),
  radek({ faktura: U(2), skupina: 'jiste', duvod: 'vs+castka+ucet', cislo_faktury: 'J-2', castka_haleru: 50000, zbyva_haleru: 50000 }),
  radek({ faktura: U(3), skupina: 'jiste', duvod: 'vs+castka+ucet', cislo_faktury: 'J-3', mena: 'EUR', castka_haleru: 2500, zbyva_haleru: 2500 }),
  radek({ faktura: U(4), skupina: 'pravdepodobne', duvod: 'mena_prazdna', cislo_faktury: 'P-4', mena: '', castka_haleru: 77000, zbyva_haleru: 77000, transakce: U(504), transakce_datum: '2026-01-21', transakce_castka_haleru: 77000, transakce_mena: 'CZK' }),
  radek({ faktura: U(5), cislo_faktury: 'N-5' }),
  radek({ faktura: U(6), skupina: 'duplicita', duvod: null, cislo_faktury: 'D-6', stav: 'Duplicitní - zkontrolovat (Ke kontrole úhrady)' }),
  radek({ faktura: U(7), skupina: 'castka_0', duvod: null, cislo_faktury: 'Z-7', castka_haleru: 0, zbyva_haleru: 0, splatnost: null, bez_splatnosti: true }),
]
const MAJITEL = { stav: 'ok', ctx: { jeMajitel: true, permissions: [] }, scope: { level: 'tenant', branchId: null, branchName: null } }

const nastavitStranku = (o = {}) => {
  globalThis.__uklid = {
    tenant: 'tenant-test',
    pristup: MAJITEL,
    pristupy: [],
    brana: { stav: 'ok' },
    volani: [],
    odpoved: { data: RADKY, error: null },
    ...o,
  }
  return globalThis.__uklid
}
const STUBY_STRANKY = [
  ['next/link', ODKAZ],
  ['next/navigation', js('export function redirect(u) { throw new Error("redirect " + u) }\n')],
  ['@/lib/firma', js('export async function getCurrentTenantId() { return globalThis.__uklid.tenant }\n')],
  ['@/lib/finance-pristup', js('export async function zkusPristupFinanci(t, p, r) { globalThis.__uklid.pristupy.push([t, p, r]); return globalThis.__uklid.pristup }\n')],
  ['@/lib/prihlaseni-adresa', js('export async function odkazNaPrihlaseni() { return "/prihlaseni" }\n')],
  ['@/lib/faktury-pristup', js(`export async function pristupKFakturam(tenantId) {
  const t = globalThis.__uklid
  if (t.brana.stav !== 'ok') return t.brana
  return { stav: 'ok', tenantId, supabase: { async rpc(jmeno, argumenty) { t.volani.push([jmeno, argumenty]); return t.odpoved } } }
}\n`)],
  ['@/app/sdeleni', SDELENI],
  ['../../pobocka-bez-firmy', komponenta('export default function SdeleniPobockyBezFirmy() { return createElement("p", null, "POBOČKA BEZ FIRMY") }')],
  ['../../../nadpis', komponenta('export default function Nadpis({ children }) { return createElement("h1", null, children) }')],
  ['../../navigace', komponenta('export default function Navigace({ children }) { return createElement("main", null, children) }')],
  ['./akce', js('export async function oznacitUhrazenePodleBanky() {}\n')],
]

console.log('\n== Stránka Úklid starých faktur ==')
// Každý scénář ve vlastním zkus(): výjimka v jednom (např. stránka sáhne
// na pristup.ctx u odepřeného přístupu) nesmí schovat ostatní.
let Stranka = null
await zkus('stránka se přeloží a načte', async () => {
  Stranka = (await nactiModul('app/[rozsah]/finance/platby/uklid/page.tsx', STUBY_STRANKY)).default
})
const otevrit = async (rozsah = 'firma', hledani = {}) => {
  if (!Stranka) throw new Error('stránka se nenačetla')
  return renderToStaticMarkup(await Stranka({ params: Promise.resolve({ rozsah }), searchParams: Promise.resolve(hledani) }))
}

await zkus('stránka: majitel za celou firmu', async () => {
  const t = nastavitStranku()
  const html = await otevrit()
  ok(`majitel: vstup právem finance.read za rozsah adresy — naměřeno: ${JSON.stringify(t.pristupy)}`,
    JSON.stringify(t.pristupy) === JSON.stringify([['tenant-test', 'finance.read', 'firma']]))
  ok(`majitel: jedno volání suchého běhu za firmu ze serveru — naměřeno: ${JSON.stringify(t.volani)}`,
    JSON.stringify(t.volani) === JSON.stringify([['uklid_faktur_suchy_beh', { p_tenant: 'tenant-test' }]]))
  const skryte = [...html.matchAll(/<input type="hidden" name="faktura" value="([^"]+)"/g)].map((m) => m[1])
  ok(`formulář nese právě jisté faktury — naměřeno: ${skryte.length}`,
    JSON.stringify(skryte) === JSON.stringify([U(1), U(2), U(3)]))
  ok('formulář: potvrzení počtu povinné, tlačítko s počtem',
    / required=""/.test(vstup(html, 'potvrzeny_pocet')) && / type="text"/.test(vstup(html, 'potvrzeny_pocet'))
      && text(html).includes('Pro potvrzení napište počet faktur (3)')
      && text(html).includes('Označit 3 jako zaplacené'))
  ok('formulář: rozsah do návratové adresy, žádná firma ani platba z formuláře',
    html.includes('<input type="hidden" name="rozsah" value="firma"/>') && !/name="(tenant|p_tenant|transakce|platba)/.test(html))
  ok('jisté: platba v bance s datem a částkou', text(html).includes('20. 01. 2026, 1 000,00 Kč'))
  ok('pravděpodobné: v tabulce s důvodem, ne ve formuláři',
    text(html).includes('P-4') && text(html).includes('nemá vyplněnou měnu') && !skryte.includes(U(4)))
  // Celé řádky souhrnu (skupina, počet, měna, částka, zbývá) — samotné
  // „1 500,00" by našlo i VS 1 a částku 500,00 v tabulce jistých.
  const souhrn = text(html.slice(html.indexOf('aria-label="Souhrn suchého běhu"'), html.indexOf('</section>')))
  ok('souhrn: prázdná měna zvlášť od Kč, EUR zvlášť',
    souhrn.includes('Jisté — banka potvrzuje úhradu 2 Kč 1 500,00 1 500,00')
      && souhrn.includes('Jisté — banka potvrzuje úhradu 1 EUR 25,00 25,00')
      && souhrn.includes('Pravděpodobné — návrh ke kontrole 1 bez měny (při párování jako Kč) 770,00 770,00'))
  ok('souhrn: bez splatnosti 1, z toho s částkou 0: 1', text(html).includes('Bez splatnosti: 1, z toho s částkou 0: 1'))
  ok('poznámka pod souhrnem: bez měny se sčítá zvlášť, jako Kč jen pro párování a stav',
    souhrn.includes('faktury bez měny se sčítají zvlášť (jako Kč se berou jen pro párování a stav, jistou shodu ale nikdy nemají)')
      && !souhrn.includes('pro součty'))
  // Odstavec u pravděpodobných: kam s nimi, a že ruční párování v Platbách
  // starou platbu nenabídne (načítá jen nejnovější pohyby).
  const a = html.indexOf('Pravděpodobné — návrh ke kontrole (')
  const odst = a >= 0 ? html.slice(a, html.indexOf('</p>', a)) : ''
  ok('pravděpodobné: odkaz na Návrhy párování, Najít návrhy, ruční párování jen nejnovější pohyby',
    odst.includes('href="/firma/finance/platby/navrhy"') && text(odst).includes('Najít návrhy projde všechny pohyby z banky, i staré')
      && text(odst).includes('Ruční párování v Platbách nabízí jen nejnovější pohyby') && !odst.includes('href="/firma/finance/platby"'))
})

await zkus('stránka: 201 jistých', async () => {
  nastavitStranku({ odpoved: { data: Array.from({ length: 201 }, (_, i) => radek({ faktura: U(1000 + i), skupina: 'jiste', duvod: 'vs+castka+ucet' })), error: null } })
  const html = await otevrit()
  const skryte201 = [...html.matchAll(/name="faktura"/g)].length
  ok(`201 jistých: ve formuláři nejvýš 200 a věta o další dávce — naměřeno: ${skryte201}`,
    skryte201 === NEJVIC_NAJEDNOU && text(html).includes('zbývá 1') && text(html).includes('Označit 200 jako zaplacené'))
})

await zkus('stránka: bez jistých', async () => {
  nastavitStranku({ odpoved: { data: RADKY.filter((r) => r.skupina !== 'jiste'), error: null } })
  const html = await otevrit()
  ok('bez jistých: žádný formulář ani tlačítko', !html.includes('name="potvrzeny_pocet"') && !html.includes('name="faktura"')
    && text(html).includes('Banka zatím žádnou úhradu otevřené faktury jistě nepotvrzuje'))
})

await zkus('stránka: hlášky z adresy', async () => {
  nastavitStranku()
  let html = await otevrit('firma', { chyba: `Faktura ${U(2)} už banka jistě nepotvrzuje (spárovaná, změněná, nejednoznačná nebo cizí).`, oznaceno: '2' })
  ok('chyba z akce: id faktury jménem a číslem', text(html).includes('Faktura „Dodavatel s.r.o. J-2" už banka jistě nepotvrzuje'))
  ok('po označení: počet', text(html).includes('Označeno jako zaplacené: 2 faktury'))
  html = await otevrit('firma', { oznaceno: '<b>x</b>' })
  ok('oznaceno, které není číslo, se nevypíše', !text(html).includes('Označeno jako zaplacené'))
})

// Kdo ji neuvidí — a nic se mu nenačte.
await zkus('stránka: nemajitel', async () => {
  const t = nastavitStranku({ pristup: { ...MAJITEL, ctx: { jeMajitel: false, permissions: ['finance.read', 'finance.manage', 'faktury.read', 'faktury.manage'] } } })
  const html = await otevrit()
  ok(`správce financí a faktur, který není majitel: hláška a žádné volání — naměřeno: ${t.volani.length}`,
    t.volani.length === 0 && text(html).includes('Úklid starých faktur je jen pro majitele') && !html.includes('name="faktura"'))
})
await zkus('stránka: majitel na pobočce', async () => {
  const t = nastavitStranku({ pristup: { ...MAJITEL, scope: { level: 'branch', branchId: 'b1', branchName: 'Bar' } } })
  const html = await otevrit('bernard-bar')
  ok(`majitel na pobočce: jen za celou firmu, žádné volání — naměřeno: ${t.volani.length}`,
    t.volani.length === 0 && text(html).includes('Úklid starých faktur je jen za celou firmu'))
})
await zkus('stránka: odepřeno', async () => {
  const t = nastavitStranku({ pristup: { stav: 'odepren' } })
  const html = await otevrit()
  ok('bez finance.read: žádné volání', t.volani.length === 0 && text(html).includes('Na tohle nemáte oprávnění'))
})
await zkus('stránka: pobočka bez přehledu firmy', async () => {
  const t = nastavitStranku({ pristup: { stav: 'pobocka_bez_firmy' } })
  const html = await otevrit('bernard-bar')
  ok('pobočka bez přehledu firmy: sdílená hláška, žádné volání', t.volani.length === 0 && html.includes('POBOČKA BEZ FIRMY'))
})
await zkus('stránka: Faktury zavřené', async () => {
  const t = nastavitStranku({ brana: { stav: 'zavreno', duvod: 'probiha' } })
  const html = await otevrit()
  ok('Faktury zavřené (převod běží): hláška brány, žádné volání', t.volani.length === 0 && text(html).includes('Úklid faktur teď nejde'))
})
await zkus('stránka: suchý běh selhal', async () => {
  nastavitStranku({ odpoved: { data: null, error: { code: '57014', message: 'timeout' } } })
  const html = await otevrit()
  ok('suchý běh selhal: věta a žádný formulář', text(html).includes('Suchý běh se nepodařilo načíst') && !html.includes('name="faktura"'))
})

// Odkaz z Plateb: stránka Plateb se tu nevykresluje (desítky závislostí),
// proto jen zdroj — odkaz na úklid musí stát uvnitř podmínky na majitele.
{
  const platby = cist('app/[rozsah]/finance/platby/page.tsx')
  const odkazy = [...platby.matchAll(/finance\/platby\/uklid/g)].length
  ok(`Platby: odkaz na úklid jen pod podmínkou na majitele — naměřeno odkazů: ${odkazy}`,
    odkazy === 1 && /\{pristup\.ctx\.jeMajitel \? \(\s*<Link href=\{`\/\$\{rozsah\}\/finance\/platby\/uklid`\}/.test(platby))
}

/* =====================================================================
 * 4. Akce
 * ===================================================================== */

const nastavitAkci = (o = {}) => {
  globalThis.__uklidAkce = {
    tenant: 'tenant-test',
    pristup: MAJITEL,
    pristupy: [],
    brana: { stav: 'ok' },
    volani: [],
    obnoveno: [],
    odpoved: { data: 2, error: null },
    ...o,
  }
  return globalThis.__uklidAkce
}
const STUBY_AKCE = [
  ['next/cache', js('export function revalidatePath(p) { globalThis.__uklidAkce.obnoveno.push(p) }\n')],
  ['next/navigation', js('export function redirect(u) { const e = new Error("redirect " + u); e.adresa = u; throw e }\n')],
  ['@/lib/authz', js('export const TENANT_SCOPE_SEGMENT = "firma"\n')],
  ['@/lib/firma', js(`export async function getCurrentTenantId() { return globalThis.__uklidAkce.tenant }
export async function zkusPristup(t, p, r) { globalThis.__uklidAkce.pristupy.push([t, p, r]); return globalThis.__uklidAkce.pristup }\n`)],
  ['@/lib/supabase/server', js(`export async function getServerSupabase() {
  const t = globalThis.__uklidAkce
  return { async rpc(jmeno, argumenty) { t.volani.push([jmeno, argumenty]); return t.odpoved } }
}\n`)],
  ['@/lib/faktury-pristup', js('export async function pristupKFakturam() { return globalThis.__uklidAkce.brana }\n')],
]

const formular = (pole) => {
  const f = new FormData()
  for (const [k, v] of pole) f.append(k, v)
  return f
}

console.log('\n== Akce „Označit jako zaplacené" ==')
let akce = null
await zkus('akce se přeloží a načte', async () => {
  akce = await nactiModul('app/[rozsah]/finance/platby/uklid/akce.ts', STUBY_AKCE)
})
// Výjimka akce (ne přesměrování) se vrátí jako text „výjimka …" — kontrola
// ji pak nepozná jako správnou adresu a spadne sama, ostatní běží dál.
const pustit = async (f) => {
  try {
    if (!akce) throw new Error('akce se nenačetla')
    await akce.oznacitUhrazenePodleBanky(f)
    return '(bez přesměrování)'
  } catch (e) {
    return e?.adresa ?? `výjimka ${e instanceof Error ? e.message : e}`
  }
}
const DOBRY = [['rozsah', 'firma'], ['faktura', U(1)], ['faktura', U(2)], ['potvrzeny_pocet', '2']]

await zkus('akce: scénáře', async () => {
  let t = nastavitAkci()
  let kam = await pustit(formular([...DOBRY, ['tenant', 'cizi-firma'], ['p_tenant', 'cizi-firma']]))
  ok(`majitel: právo finance.read za CELOU firmu — naměřeno: ${JSON.stringify(t.pristupy)}`,
    JSON.stringify(t.pristupy) === JSON.stringify([['tenant-test', 'finance.read', 'firma']]))
  ok(`majitel: databáze dostane firmu ze serveru, seznam a napsaný počet — naměřeno: ${JSON.stringify(t.volani)}`,
    JSON.stringify(t.volani) === JSON.stringify([['uklid_faktur_oznacit_uhrazene', { p_tenant: 'tenant-test', p_faktury: [U(1), U(2)], p_potvrzeny_pocet: 2 }]]))
  ok(`majitel: zpět s počtem označených, obnoví Platby i Faktury — naměřeno: ${kam} ${JSON.stringify(t.obnoveno)}`,
    kam === '/firma/finance/platby/uklid?oznaceno=2' && t.obnoveno.includes('/firma/finance/platby') && t.obnoveno.includes('/firma/finance/faktury'))
  t = nastavitAkci()
  kam = await pustit(formular([['rozsah', 'bernard-bar'], ['faktura', U(1)], ['potvrzeny_pocet', '1']]))
  ok(`rozsah pobočky z formuláře: právo se stejně ptá za CELOU firmu — naměřeno: ${JSON.stringify(t.pristupy)}`,
    JSON.stringify(t.pristupy) === JSON.stringify([['tenant-test', 'finance.read', 'firma']]))

  t = nastavitAkci({ pristup: { ...MAJITEL, ctx: { jeMajitel: false, permissions: ['finance.read', 'finance.manage', 'faktury.read', 'faktury.manage'] } } })
  kam = await pustit(formular(DOBRY))
  ok(`nemajitel s právy na finance a faktury: nic neodejde — naměřeno: ${t.volani.length}, ${kam}`,
    t.volani.length === 0 && kam.startsWith('/firma/finance/platby/uklid?chyba=') && decodeURIComponent(kam).includes('jen majitel firmy'))
  t = nastavitAkci({ pristup: { stav: 'odepren' } })
  kam = await pustit(formular(DOBRY))
  ok('bez finance.read za celou firmu: nic neodejde', t.volani.length === 0 && kam.includes('?chyba='))
  t = nastavitAkci({ pristup: { stav: 'neprihlasen' } })
  kam = await pustit(formular(DOBRY))
  ok(`nepřihlášený: na přihlášení — naměřeno: ${kam}`, t.volani.length === 0 && kam === '/prihlaseni')
  t = nastavitAkci({ tenant: null })
  kam = await pustit(formular(DOBRY))
  ok('bez firmy: domů, nic neodejde', t.volani.length === 0 && kam === '/')
  t = nastavitAkci({ brana: { stav: 'zavreno', duvod: 'probiha' } })
  kam = await pustit(formular(DOBRY))
  ok('Faktury zavřené: nic neodejde, hláška brány', t.volani.length === 0 && decodeURIComponent(kam).includes('Označovat faktury teď nejde'))

  t = nastavitAkci()
  kam = await pustit(formular([['rozsah', 'firma'], ['faktura', U(1)], ['potvrzeny_pocet', 'jedna']]))
  ok('počet slovy: nic neodejde', t.volani.length === 0 && decodeURIComponent(kam).includes('napište počet faktur číslem'))
  t = nastavitAkci()
  kam = await pustit(formular([['rozsah', 'firma'], ['faktura', 'neni-uuid'], ['potvrzeny_pocet', '1']]))
  ok('poškozené id: nic neodejde', t.volani.length === 0 && decodeURIComponent(kam).includes('poškozený'))
  t = nastavitAkci()
  kam = await pustit(formular([['rozsah', 'firma'], ['potvrzeny_pocet', '0']]))
  ok('bez faktur: nic neodejde', t.volani.length === 0 && decodeURIComponent(kam).includes('prázdný'))

  const vlastni = 'Potvrzený počet (3) nesouhlasí s počtem faktur v seznamu (2) — nic se neoznačilo.'
  t = nastavitAkci({ odpoved: { data: null, error: { code: '23514', message: vlastni } } })
  kam = await pustit(formular([['rozsah', 'firma'], ['faktura', U(1)], ['faktura', U(2)], ['potvrzeny_pocet', '3']]))
  ok(`databáze odmítla: její hláška zpět, nic se neobnovuje — naměřeno: ${decodeURIComponent(kam)}`,
    t.volani.length === 1 && t.volani[0][1].p_potvrzeny_pocet === 3 && decodeURIComponent(kam) === `/firma/finance/platby/uklid?chyba=${vlastni}`
      && t.obnoveno.length === 0)
  t = nastavitAkci({ odpoved: { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } } })
  kam = await pustit(formular(DOBRY))
  ok('časový limit: obecná věta', decodeURIComponent(kam) === `/firma/finance/platby/uklid?chyba=${OZNACENI_SELHALO}`)
})

console.log(chyb === 0 ? '\nVŠECHNY KONTROLY PROŠLY\n' : `\n${chyb} KONTROL SPADLO\n`)
process.exit(chyb === 0 ? 0 : 1)
