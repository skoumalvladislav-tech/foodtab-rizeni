/**
 * Záloha z odpracovaných dnů (13. 12. 2026, migrace 20261211100000,
 * otázka 324).
 *
 * Zadání majitele: „potřebuji u zadávání záloh aby se záloha odepisovala
 * z odpracovaných dnů — nastav to dle zkušeností z podobných aplikací“.
 *
 * Databázovou stranu (kolik je odpracováno, vyděláno, co se převádí
 * a kdo to smí vidět) hlídá scénář krok147. Tady jde o aplikaci:
 *
 *   1. pomůcky v lib/zalohy-odpis.ts — jedno pravidlo „zbývá“ pro
 *      formulář, Výdělky i osobní kartu,
 *   2. okénko „Z odpracovaných dnů“ ve formuláři výplaty,
 *   3. serverová akce nacistOdpis: pobočka jen ta, kterou člověk vidí,
 *      jinak se databáze ani nezeptá,
 *   4. formulář: tlačítko a zapojení okénka,
 *   5. Výdělky: převod z dřívějška ve „Zbývá“ (se skutečným načítáním),
 *   6. osobní karta: řádek „Z dřívějška“ podle volby firmy,
 *   7. stránka člověka a Můj výdělek: převod pro TOHOHLE člověka,
 *   8. kontrakt s migrací — jména, sloupce, granty, Finance beze změny.
 *
 *   node scripts/zalohy-odpis.test.mjs
 *
 * Mzdy a zálohy se nikdy neposílají do jazykového modelu (pravidlo 8);
 * tady se nic nikam neposílá, všechno je podstrčené a smyšlené.
 */

import fs from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  naOdpis,
  naPrevody,
  preplatekPoZalohach,
  presahZalohy,
  zbyvaPoZalohach,
  zbyvaZOdpracovanych,
} from '../lib/zalohy-odpis.ts'
import { adresaModulu, nactiKomponentu, nactiModul } from './vykreslit.mjs'

let chyb = 0
const nb = (s) => (typeof s === 'string' ? s.replace(/[  ]/g, ' ') : s)
const ma = (popis, sk, ce) => {
  sk = nb(sk)
  const ok = sk === ce
  if (!ok) chyb++
  console.log(`  ${ok ? 'OK   ' : 'CHYBA'} ${popis}${ok ? '' : ` → ${JSON.stringify(sk)} ≠ ${JSON.stringify(ce)}`}`)
}

const KOREN = new URL('..', import.meta.url)
const REACT = JSON.stringify(import.meta.resolve('react'))
const js = (kod) => 'data:text/javascript,' + encodeURIComponent(kod)
/** Text z HTML: značky na mezery, entity, pevné mezery, jedna mezera. */
const text = (html) =>
  nb(String(html ?? ''))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
const zdroj = (cesta) => fs.readFileSync(new URL(cesta, KOREN), 'utf8').replace(/\r\n/g, '\n')

const ODKAZ = js(
  `import { createElement } from ${REACT}\n` +
    'export default function Link({ href, children, prefetch, scroll, ...z }) {\n' +
    '  return createElement("a", { href, ...z }, children)\n' +
    '}\n',
)
const NAVIGACE = js(
  'export function redirect(adresa) { throw Object.assign(new Error("NEXT_REDIRECT"), { adresa }) }\n' +
    'export function notFound() { throw new Error("NEXT_NOT_FOUND") }\n' +
    'export function useRouter() { return { refresh() {} } }\n',
)
const DOTAZ = js(
  'export class DotazSelhal extends Error { constructor(p, c) { super("Dotaz " + p + " selhal: " + c.message) } }\n' +
    'export function funkceNeexistuje(c) { return c?.code === "PGRST202" || c?.code === "42883" }\n' +
    'export function sloupecNeexistuje() { return false }\n',
)
/**
 * SKUTEČNÉ načítání převodu (app/[rozsah]/dochazka/nacti-prevody.ts),
 * podstrčená je jen databáze pod ním — stránky se ptají přes něj.
 */
const NACTI_PREVODY = adresaModulu('app/[rozsah]/dochazka/nacti-prevody.ts', [['@/lib/supabase/dotaz', DOTAZ]])

/* ======================================================================
   1. POMŮCKY
   ====================================================================== */
console.log('\n== 1. Pomůcky (lib/zalohy-odpis.ts) ==')

const O = (o) => ({
  dnu: 3,
  odpracovano_minut: 720,
  vydelano_haleru: 240000,
  sazba_chybi: false,
  zalohy_haleru: 50000,
  prevod_haleru: 0,
  prevod_nejde_od: null,
  ...o,
})

ma('naOdpis: čísla z textu a měsíc na den',
  JSON.stringify(naOdpis({
    dnu: '2', odpracovano_minut: '240', vydelano_haleru: '80000', sazba_chybi: false,
    zalohy_haleru: '50000', prevod_haleru: '120000', prevod_nejde_od: null,
  })),
  JSON.stringify({ dnu: 2, odpracovano_minut: 240, vydelano_haleru: 80000, sazba_chybi: false, zalohy_haleru: 50000, prevod_haleru: 120000, prevod_nejde_od: null }))
const nezname = naOdpis({ prevod_haleru: null, prevod_nejde_od: '2026-10-01T00:00:00' })
ma('naOdpis: neznámý převod zůstane NULL (nula by tvrdila „nic nedluží“)', nezname.prevod_haleru, null)
ma('… i chybějící sloupec', naOdpis({}).prevod_haleru, null)
ma('… a měsíc, kde chybí sazba, na den', nezname.prevod_nejde_od, '2026-10-01')
ma('naOdpis: sazba_chybi jen při true', naOdpis({ sazba_chybi: 'true' }).sazba_chybi, false)

ma('zbyvaPoZalohach: vyděláno − zálohy − převod', zbyvaPoZalohach(240000, 50000, 90000), 100000)
ma('… převod NULL se do čísla nepočítá (okénko a karta to řeknou zvlášť)', zbyvaPoZalohach(240000, 50000, null), 190000)
ma('… nikdy pod nulu', zbyvaPoZalohach(10000, 50000, 0), 0)
ma('zbyvaZOdpracovanych: z řádku databáze', zbyvaZOdpracovanych(O({ prevod_haleru: 90000 })), 100000)
ma('presahZalohy: o kolik je záloha nad „zbývá“', presahZalohy(O({ prevod_haleru: 90000 }), 150000), 50000)
ma('… přesně „zbývá“: žádný přesah', presahZalohy(O({ prevod_haleru: 90000 }), 100000), 0)
ma('… bez částky, nula, záporná: žádný přesah', [null, 0, -500].map((c) => presahZalohy(O(), c)).join(','), '0,0,0')
ma('preplatekPoZalohach: převod se počítá do přeplatku', preplatekPoZalohach(100000, 50000, 90000), 40000)
ma('… pod 50 haléřů se neříká (na koruny je to 0 Kč)', preplatekPoZalohach(100000, 100030, 0), 0)
ma('… od 50 haléřů ano', preplatekPoZalohach(100000, 100050, 0), 50)
ma('naPrevody: ne-pole = prázdná mapa', naPrevody(null).size, 0)
ma('naPrevody: po lidech, NULL zůstává NULL, řádek bez id vynechán',
  JSON.stringify([...naPrevody([
    { employee_id: 'a', prevod_haleru: '90000', nejde_od: null },
    { employee_id: 'b', prevod_haleru: null, nejde_od: '2026-10-01' },
    { employee_id: 5, prevod_haleru: 1 },
  ])]),
  JSON.stringify([['a', { prevod_haleru: 90000, nejde_od: null }], ['b', { prevod_haleru: null, nejde_od: '2026-10-01' }]]))

/* ======================================================================
   2. OKÉNKO „Z ODPRACOVANÝCH DNŮ“
   ====================================================================== */
console.log('\n== 2. Okénko ve formuláři ==')

const OdpisZaloh = await nactiKomponentu('app/[rozsah]/dochazka/zalohy/odpis.tsx')
const okno = (odpis, castka = null, mesic = '2026-12-01') =>
  nb(renderToStaticMarkup(createElement(OdpisZaloh, { odpis, mesic, castkaHaleru: castka })))
/** Řádky okénka „název → hodnota“ (poznámka pod názvem se vynechá). */
const radkyOkna = (html) => {
  const r = {}
  for (const m of html.matchAll(/<dt>([\s\S]*?)<\/dt><dd>([\s\S]*?)<\/dd>/g)) {
    r[text(m[1].replace(/<span class="ds-mk-pod">[\s\S]*?<\/span>/, ''))] = text(m[2])
  }
  return r
}
const pozor = (html) => text(html.match(/<p class="ds-zal-odpis-pozor"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '')

const o1 = okno(O({ prevod_haleru: 90000 }))
ma('vyřezání řádků uspělo (jinak by prázdné okénko „prošlo“)', Object.keys(radkyOkna(o1)).length >= 4, true)
ma('okénko: odpracováno, vyděláno, zálohy, z dřívějška, zbývá',
  JSON.stringify(radkyOkna(o1)),
  JSON.stringify({
    'Odpracováno': '3 dny · 12 h 0 min', 'Vyděláno': '2 400 Kč', 'Zálohy za měsíc': '− 500 Kč',
    'Z dřívějška': '− 900 Kč', 'Zbývá': '1 000 Kč',
  }))
ma('nadpis s měsícem, ke kterému záloha patří',
  text(o1.match(/<p class="ds-zal-odpis-hlava">([\s\S]*?)<\/p>/)?.[1]), 'Z odpracovaných dnů · prosinec 2026')
ma('bez částky: žádné varování', o1.includes('ds-zal-odpis-pozor'), false)
ma('„Zbývá“ je součtový řádek', /class="ds-vy-radek ds-mk-soucet" data-radek="zbyva"/.test(o1), true)

ma('částka nad „zbývá“: varování s přesahem, ne odmítnutí',
  pozor(okno(O({ prevod_haleru: 90000 }), 150000)),
  'Víc, než zbývá: záloha je o 500 Kč vyšší. Vyplatit jde i tak — co výdělek měsíce nepokryje, odečte se z výplaty v dalších měsících.')
ma('částka přesně „zbývá“: bez varování', okno(O({ prevod_haleru: 90000 }), 100000).includes('ds-zal-odpis-pozor'), false)

const o4 = okno(O({ dnu: 0, odpracovano_minut: 0, vydelano_haleru: 0, zalohy_haleru: 0 }), 20000)
ma('měsíc bez docházky: „zatím nic“ a varování to řekne',
  `${radkyOkna(o4)['Odpracováno']} / ${pozor(o4).includes('a za tenhle měsíc zatím nemá odpracovaný žádný den')}`,
  'zatím nic / true')
ma('… bez převodu a bez záloh: řádek „Z dřívějška“ není, zálohy 0 Kč',
  `${'Z dřívějška' in radkyOkna(o4)} / ${radkyOkna(o4)['Zálohy za měsíc']}`, 'false / 0 Kč')

const o5 = okno(O({ prevod_haleru: null, prevod_nejde_od: '2026-10-01' }))
ma('převod nejde spočítat: „?“, slovo a měsíc, kde chybí sazba',
  `${radkyOkna(o5)['Z dřívějška']} / ${text(o5).includes('nejde spočítat — chybí sazba za říjen 2026')} / ${o5.includes('data-radek="prevod-nejde"')}`,
  '? / true / true')
ma('… „zbývá“ jen ze známé části', radkyOkna(o5)['Zbývá'], '1 900 Kč')
ma('část dnů bez sazby: poznámka u Vyděláno', text(okno(O({ sazba_chybi: true }))).includes('část dnů bez sazby — skutečně víc'), true)
ma('… se sazbou poznámka není', text(o1).includes('bez sazby'), false)

/* ======================================================================
   3. SERVEROVÁ AKCE nacistOdpis
   ====================================================================== */
console.log('\n== 3. Serverová akce: odkud čísla ==')

globalThis.__o = null
const akce = await nactiModul('app/[rozsah]/dochazka/zalohy/akce.ts', [
  ['next/cache', js('export function revalidatePath() {}\n')],
  ['next/navigation', NAVIGACE],
  ['@/lib/authz', js('export async function getContext(t) { globalThis.__o.volani.push(["getContext", t]); return globalThis.__o.ctx }\n')],
  ['@/lib/firma', js(
    'export async function getCurrentTenantId() { return globalThis.__o.tenant }\n' +
      'export async function zkusPristup(t, pravo, rozsah) { globalThis.__o.volani.push(["zkusPristup", t, pravo, rozsah]); return globalThis.__o.pristup }\n' +
      'export function bezpecnyRozsah() { return { level: "branch", branchId: "b1", branchSlug: "alfa" } }\n',
  )],
  ['@/lib/komunikace/push-hned', js('export function naplanovatPushKeZdroji() {}\n')],
  ['@/lib/supabase/dotaz', DOTAZ],
  ['@/lib/supabase/server', js(
    'export async function getServerSupabase() {\n' +
      '  return { rpc: async (jmeno, args) => { globalThis.__o.volani.push(["rpc", jmeno, args]); return globalThis.__o.odpoved } }\n' +
      '}\n',
  )],
])

const E = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b'
const RADEK_DB = {
  dnu: 1, odpracovano_minut: 240, vydelano_haleru: 80000, sazba_chybi: false,
  zalohy_haleru: 50000, prevod_haleru: 120000, prevod_nejde_od: null,
}
async function nacti(vstup, {
  ctx = { branches: [{ id: 'b1' }, { id: 'b2' }] },
  pristup = { stav: 'ok', ctx: {}, scope: { branchId: 'b1' } },
  odpoved = { data: [RADEK_DB], error: null },
  tenant = 't1',
} = {}) {
  globalThis.__o = { ctx, pristup, odpoved, tenant, volani: [] }
  const stav = await akce.nacistOdpis({ rozsah: 'alfa', zamestnanec: E, mesic: '2026-12-01', ...vstup })
  const volani = globalThis.__o.volani
  return { stav, volani, rpc: volani.filter((v) => v[0] === 'rpc') }
}

const a1 = await nacti({})
ma('Zálohy (bez pobočky): pobočka z rozsahu adresy přes advances.manage',
  JSON.stringify(a1.volani.find((v) => v[0] === 'zkusPristup')), JSON.stringify(['zkusPristup', 't1', 'advances.manage', 'alfa']))
ma('… jedno volání zaloha_k_vyplaceni se vším',
  JSON.stringify(a1.rpc), JSON.stringify([['rpc', 'zaloha_k_vyplaceni', { p_tenant: 't1', p_employee: E, p_mesic: '2026-12-01', p_branch: 'b1' }]]))
ma('… a řádek z databáze projde beze změny', JSON.stringify(a1.stav), JSON.stringify({ stav: 'ok', odpis: RADEK_DB }))
const a2 = await nacti({ pobocka: 'b2' })
ma('karta: vybraná pobočka, kterou člověk vidí', a2.rpc[0]?.[2]?.p_branch, 'b2')
ma('… na rozsah adresy se pak neptá', a2.volani.some((v) => v[0] === 'zkusPristup'), false)
for (const [popis, vstup, moznosti] of [
  ['karta: pobočka, kterou nevidí', { pobocka: 'b-cizi' }, {}],
  ['karta: prázdná pobočka', { pobocka: '' }, {}],
  ['karta: nepřihlášený (žádný kontext)', { pobocka: 'b1' }, { ctx: null }],
  ['bez advances.manage v rozsahu', {}, { pristup: { stav: 'odepren' } }],
  ['rozsah celé firmy (bez pobočky)', {}, { pristup: { stav: 'ok', ctx: {}, scope: { branchId: null } } }],
  ['člověk, který není UUID', { zamestnanec: 'e1' }, {}],
  ['měsíc mimo tvar RRRR-MM-01', { mesic: '2026-12-15' }, {}],
  ['bez firmy', {}, { tenant: null }],
]) {
  const r = await nacti(vstup, moznosti)
  ma(`${popis}: „nic“ a databáze se VŮBEC nezeptá`, `${r.stav.stav} / ${r.rpc.length}`, 'nic / 0')
}
// I s daty: bez nich by „nic“ vyšlo i bez kontroly chyby (prázdná
// odpověď) a kontrola by nad vyndanou podmínkou zůstala zelená.
ma('chyba databáze (i odmítnutí právem): „nic“ — okénko se jen nekreslí',
  (await nacti({}, { odpoved: { data: [RADEK_DB], error: { code: '42501', message: 'x' } } })).stav.stav, 'nic')
ma('prázdná odpověď (cizí nebo smazaný člověk): „nic“',
  (await nacti({}, { odpoved: { data: [], error: null } })).stav.stav, 'nic')
const a11 = await nacti({}, { odpoved: { data: [{ ...RADEK_DB, prevod_haleru: null, prevod_nejde_od: '2026-10-01' }], error: null } })
ma('převod NULL projde jako NULL i s měsícem',
  JSON.stringify([a11.stav.odpis?.prevod_haleru, a11.stav.odpis?.prevod_nejde_od]), '[null,"2026-10-01"]')

/* ======================================================================
   4. FORMULÁŘ
   ====================================================================== */
console.log('\n== 4. Formulář výplaty ==')

const AKCE_FORMULARE = js(
  'export async function vyplatitZalohu() { return { stav: "nic" } }\n' +
    'export async function nacistOdpis() { return { stav: "nic" } }\n',
)
const Formular = await nactiKomponentu('app/[rozsah]/dochazka/zalohy/formular.tsx', [['./akce', AKCE_FORMULARE]])
const hForm = nb(renderToStaticMarkup(createElement(Formular, {
  rozsah: 'cerna-perla', lide: [{ id: E, jmeno: 'Karel' }], klic: 'k1', denVydeje: '2026-12-02',
})))
ma('první vykreslení: tlačítko „Vyplatit“, okénko až po výběru', `${/>Vyplatit<\/button>/.test(hForm)} / ${hForm.includes('ds-zal-odpis')}`, 'true / false')
/*
  Interakce (výběr → dotaz → okénko → „Vyplatit i tak“) potřebuje
  prohlížeč; projekt nemá DOM pro testy. Ověřená je v prohlížeči
  (hlášení 13. 12.). Tady aspoň, že zapojení ve zdrojáku je.
*/
const zdrojFormulare = zdroj('app/[rozsah]/dochazka/zalohy/formular.tsx')
ma('formulář čte výběr při každé změně', /<form [^>]*ref=\{formular\}[^>]*onChange=\{precist\}/.test(zdrojFormulare), true)
ma('… okénko dostane čísla jen k AKTUÁLNÍMU výběru', /odpis\?\.klic === klicVyberu/.test(zdrojFormulare), true)
ma('… po vyplacení se ptá znovu (stav v závislostech)', /\}, \[klicVyberu, stav\]\)/.test(zdrojFormulare), true)
ma('… nad „zbývá“ tlačítko „Vyplatit i tak“', /nadZbyva \? 'Vyplatit i tak' : 'Vyplatit'/.test(zdrojFormulare), true)
ma('… přesah z TÉŽE pomůcky jako okénko', /presahZalohy\(odpisVyberu, castkaHaleru\)/.test(zdrojFormulare), true)
ma('na kartě s pobočkou se pobočka posílá, bez ní ne',
  /\.\.\.\(pobocky \? \{ pobocka: vyber\.pobocka \} : \{\}\)/.test(zdrojFormulare), true)

/* ======================================================================
   5. VÝDĚLKY
   ====================================================================== */
console.log('\n== 5. Výdělky: převod ve „Zbývá“ ==')

globalThis.__v = null
const Vydelky = await nactiKomponentu('app/[rozsah]/dochazka/vydelky/page.tsx', [
  ['next/navigation', NAVIGACE],
  ['next/link', ODKAZ],
  ['@/lib/firma', js(
    'export async function getCurrentTenantId() { return "t1" }\n' +
      'export async function zkusPristup(t, pravo) {\n' +
      '  return pravo === "payroll.read" ? { stav: "ok", ctx: { branches: [{ id: "B1", name: "Alfa" }] }, scope: globalThis.__v.scope } : { stav: "odepren" }\n' +
      '}\n',
  )],
  ['@/lib/provozni-den', js('export async function provozniDen() { return "2026-09-24" }\n')],
  ['@/lib/supabase/dotaz', DOTAZ],
  ['@/lib/supabase/server', js(
    'export async function getServerSupabase() {\n' +
      '  return { rpc: async (jmeno, args) => {\n' +
      '    globalThis.__v.rpc.push([jmeno, args]);\n' +
      '    return globalThis.__v.odpovedi[jmeno] ?? { data: [], error: null };\n' +
      '  } };\n' +
      '}\n',
  )],
  ['../zalozky-prava', js('export default async function z() { return ["dochazka", "vydelky", "zalohy"] }\n')],
  ['../nacti-sazby', js('export async function nactiSazbyJsou() { return "hruba" }\n')],
  ['../nacti-prevody', NACTI_PREVODY],
])

const R = (r) => ({
  branch_id: 'b1', odpracovano_minut: 600, vydelano_haleru: 200000, sazba_chybi: false, hodinova_haleru: 20000,
  plan_minut: 0, plan_haleru: 0, plan_sazba_chybi: false, plan_smen: 0, zalohy_haleru: 50000, predbezne_haleru: 200000, ...r,
})
const LIDE = [
  R({ employee_id: 'jana', full_name: 'Jana Převodová' }),
  R({ employee_id: 'petr', full_name: 'Petr Přeplacený', zalohy_haleru: 150000 }),
  R({ employee_id: 'olga', full_name: 'Olga Bez Převodu' }),
  R({ employee_id: 'ivo', full_name: 'Ivo Nejde' }),
]
const POBOCKA = { level: 'branch', branchId: 'B1', branchName: 'Alfa', branchSlug: 'alfa' }
async function vydelky({ prevody = { data: [], error: null }, scope = POBOCKA, lide = LIDE } = {}) {
  globalThis.__v = {
    scope,
    rpc: [],
    odpovedi: { vydelky_prehled: { data: lide, error: null }, prevody_zaloh: prevody },
  }
  let html = ''
  let chyba = null
  try {
    html = nb(renderToStaticMarkup(await Vydelky({ params: Promise.resolve({ rozsah: 'alfa' }), searchParams: Promise.resolve({}) })))
  } catch (e) {
    chyba = e
  }
  return { html, chyba, rpc: globalThis.__v.rpc }
}
/** Buňky řádku člověka v tabulce, jako text. */
const bunky = (html, id) => {
  const m = html.match(new RegExp(`<tr[^>]*data-clovek="${id}"[^>]*>([\\s\\S]*?)</tr>`))
  return m ? [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => text(x[1])) : null
}
/** Buňka „Zbývá“ (zvýrazněný sloupec) v řádku člověka. */
const zbyvaBunka = (html, id) => {
  const radek = html.match(new RegExp(`<tr[^>]*data-clovek="${id}"[^>]*>([\\s\\S]*?)</tr>`))?.[1] ?? ''
  const m = radek.match(/<td class="ds-vy-zbyva">([\s\S]*?)<\/td>/)
  return m ? text(m[1]) : null
}
/** Přehledová karta podle titulku: hodnota a popisy. */
const kpi = (html, titulek) => {
  for (const a of html.matchAll(/<article class="ds-kpi">([\s\S]*?)<\/article>/g)) {
    if (text(a[1].match(/<h2 class="ds-kpi-titulek">([\s\S]*?)<\/h2>/)?.[1]) !== titulek) continue
    return {
      hodnota: text(a[1].match(/<p class="ds-kpi-hodnota[^"]*">([\s\S]*?)<\/p>/)?.[1]),
      popisy: [...a[1].matchAll(/<p class="ds-kpi-popis"[^>]*>([\s\S]*?)<\/p>/g)].map((p) => text(p[1])),
    }
  }
  return null
}

const PREVODY = {
  data: [
    { employee_id: 'jana', prevod_haleru: 90000, nejde_od: null },
    { employee_id: 'petr', prevod_haleru: 20000, nejde_od: null },
    { employee_id: 'ivo', prevod_haleru: null, nejde_od: '2026-07-01' },
    // Kdo ve Výdělcích není, nic nepřidá ani nerozbije.
    { employee_id: 'nikdo', prevod_haleru: 50000, nejde_od: null },
  ],
  error: null,
}
const v1 = await vydelky({ prevody: PREVODY })
ma('stránka se vykreslila bez chyby', String(v1.chyba), 'null')
ma('řádek Jany je v tabulce (výřez uspěl)', Array.isArray(bunky(v1.html, 'jana')), true)
ma('převod se čte pro TUHLE firmu, měsíc a pobočku z adresy, pro všechny lidi',
  JSON.stringify(v1.rpc.find((r) => r[0] === 'prevody_zaloh')?.[1]),
  JSON.stringify({ p_tenant: 't1', p_mesic: '2026-09-01', p_branch: 'B1', p_employee: null }))
ma('Jana: 2 000 − 500 − 900 = 600 Kč a pod tím odkud', zbyvaBunka(v1.html, 'jana'), '600 Kč − 900 Kč z dřívějška')
ma('Petr: 2 000 − 1 500 − 200 = 300 Kč', zbyvaBunka(v1.html, 'petr'), '300 Kč − 200 Kč z dřívějška')
ma('Olga bez převodu: jako dřív, bez štítku', zbyvaBunka(v1.html, 'olga'), '1 500 Kč')
ma('Ivo, převod nejde spočítat: částka bez převodu a slovo', zbyvaBunka(v1.html, 'ivo'), '1 500 Kč převod z dřívějška nejde spočítat')
ma('souhrn „Zbývá k výplatě“: 600 + 300 + 1 500 + 1 500', kpi(v1.html, 'Zbývá k výplatě')?.hodnota, '3 900 Kč')
ma('… popis to říká a ukazuje převod (člověk mimo Výdělky se nepočítá)',
  JSON.stringify(kpi(v1.html, 'Zbývá k výplatě')?.popisy),
  JSON.stringify([
    'po lidech: vyděláno minus zálohy a převod z dřívějška, před daněmi a odvody',
    'z dřívějška 1 100 Kč u 2 lidí',
    'u 1 člověka převod z dřívějška nejde spočítat — chybí sazba',
  ]))
ma('vysvětlivka pod tabulkou: odkud „z dřívějška“ a co se nepřevádí',
  /„Z dřívějška“: co si kdo v uzavřeném měsíci vybral nad výdělek[\s\S]*Měsíc, kdy člověk neměl žádnou docházku, se nepřevádí/.test(text(v1.html)), true)

const vPrevis = await vydelky({ prevody: { data: [{ employee_id: 'jana', prevod_haleru: 300000, nejde_od: null }], error: null } })
ma('převod nad výdělek: „přeplaceno“ i s převodem', zbyvaBunka(vPrevis.html, 'jana'), 'přeplaceno 1 500 Kč − 3 000 Kč z dřívějška')

// Měsíc bez výdělku i záloh, ale s převodem: ne pomlčka „nic“ — dluh trvá.
const NULA = R({ employee_id: 'nula', full_name: 'Nula Bez Výdělku', odpracovano_minut: 0, vydelano_haleru: 0, zalohy_haleru: 0, predbezne_haleru: 0 })
const vNula = await vydelky({ lide: [NULA], prevody: { data: [{ employee_id: 'nula', prevod_haleru: 40000, nejde_od: null }], error: null } })
ma('bez výdělku i záloh, s převodem: přeplaceno, ne pomlčka', zbyvaBunka(vNula.html, 'nula'), 'přeplaceno 400 Kč − 400 Kč z dřívějška')
const vNulaNejde = await vydelky({ lide: [NULA], prevody: { data: [{ employee_id: 'nula', prevod_haleru: null, nejde_od: '2026-07-01' }], error: null } })
ma('bez výdělku i záloh, převod nejde spočítat: ne pomlčka', zbyvaBunka(vNulaNejde.html, 'nula'), '0 Kč převod z dřívějška nejde spočítat')
const vNulaBez = await vydelky({ lide: [NULA] })
ma('… bez převodu pomlčka jako dřív', zbyvaBunka(vNulaBez.html, 'nula'), '— nic')

const vBez = await vydelky({ prevody: { data: null, error: { code: 'PGRST202', message: 'x' } } })
ma('nenasazená funkce: stránka běží jako dřív, bez převodu',
  `${String(vBez.chyba)} / ${zbyvaBunka(vBez.html, 'jana')} / ${vBez.html.includes('z dřívějška')}`, 'null / 1 500 Kč / false')
ma('… a souhrn bez řeči o převodu',
  JSON.stringify(kpi(vBez.html, 'Zbývá k výplatě')?.popisy), JSON.stringify(['po lidech: vyděláno minus zálohy, před daněmi a odvody']))
const vChyba = await vydelky({ prevody: { data: null, error: { code: '57014', message: 'zrušeno' } } })
ma('jiná chyba: stránka spadne (tichý výpadek by vypadal jako „nic nedluží“)',
  vChyba.chyba?.message ?? 'nespadla', 'Dotaz převody záloh selhal: zrušeno')
const vFirma = await vydelky({ prevody: PREVODY, scope: { level: 'tenant', branchId: null, branchName: 'Firma', branchSlug: 'firma' } })
ma('za firmu: převod bez pobočky', vFirma.rpc.find((r) => r[0] === 'prevody_zaloh')?.[1]?.p_branch, null)

/* ======================================================================
   6. OSOBNÍ KARTA
   ====================================================================== */
console.log('\n== 6. Osobní karta „Měsíc v číslech“ ==')

const Karta = await nactiModul('app/[rozsah]/dochazka/karta.tsx', [['next/link', ODKAZ]])
const RADEK_KARTY = {
  employee_id: 'e1', vlastni: true, uvazek: 'dpp',
  odpracovano_minut: 1800, vydelano_haleru: 600_000, sazba_chybi: false,
  plan_minut: 1200, plan_haleru: 400_000, plan_sazba_chybi: false, plan_smen: 3,
  zalohy_haleru: 200_000, zobrazeni: 'odecitat',
}
const karta = (radek, prevod) =>
  nb(renderToStaticMarkup(createElement(Karta.default, {
    radek: { ...Karta.naRadekKarty(radek), ...prevod }, mesic: '2026-11-01', obdobi: 'tento', sazby: 'hruba',
  })))
const orientacne = (html) => {
  const m = html.match(/data-blok="orientacne"[\s\S]*?<\/dl>/)
  if (!m) return null
  const r = {}
  for (const x of m[0].matchAll(/<dt>([\s\S]*?)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)) {
    r[text(x[1].replace(/<span class="ds-mk-pod">[\s\S]*?<\/span>/, ''))] = text(x[2])
  }
  return r
}

// DPP 10 000 bez prohlášení → čistá 8 500 (mzdova-karta.test.mjs); zálohy 2 000, převod 900.
const k1 = karta(RADEK_KARTY, { prevod_haleru: 90000, prevod_nejde_od: null })
ma('výřez bloku uspěl', Object.keys(orientacne(k1) ?? {}).length >= 4, true)
ma('převod: řádek „Z dřívějška“ a po zálohách 8 500 − 2 000 − 900 = 5 600',
  JSON.stringify(orientacne(k1)),
  JSON.stringify({
    'Čistá mzda': '8 500 Kč', 'Zálohy za měsíc': '− 2 000 Kč', 'Z dřívějška': '− 900 Kč',
    'Na výplatu po zálohách': '5 600 Kč', 'Náklady zaměstnavatele': '10 000 Kč',
  }))
ma('… s vysvětlením pod názvem', text(k1).includes('zálohy, které výdělek minulých měsíců nepokryl'), true)
ma('bez převodu (pole chybí): karta jako dřív',
  Object.keys(orientacne(karta(RADEK_KARTY, {}))).join(' | '),
  'Čistá mzda | Zálohy za měsíc | Na výplatu po zálohách | Náklady zaměstnavatele')
ma('převod 0: řádek není', 'Z dřívějška' in orientacne(karta(RADEK_KARTY, { prevod_haleru: 0 })), false)
const kNejde = karta(RADEK_KARTY, { prevod_haleru: null, prevod_nejde_od: '2026-09-01' })
ma('převod nejde spočítat: „?“ a měsíc; po zálohách jen ze známé části',
  `${orientacne(kNejde)['Z dřívějška']} / ${text(kNejde).includes('nejde spočítat — chybí sazba za září 2026')} / ${orientacne(kNejde)['Na výplatu po zálohách']}`,
  '? / true / 6 500 Kč')
ma('volba „jen ukázat“: převod vidět, „po zálohách“ ne',
  Object.keys(orientacne(karta({ ...RADEK_KARTY, zobrazeni: 'jen_ukazat' }, { prevod_haleru: 90000 }))).join(' | '),
  'Čistá mzda | Zálohy za měsíc | Z dřívějška | Náklady zaměstnavatele')
const kSkryte = karta({ ...RADEK_KARTY, zalohy_haleru: null, zobrazeni: 'neukazovat' }, { prevod_haleru: 90000 })
ma('volba „neukazovat“: o převodu ani slovo, i kdyby přišel', `${'Z dřívějška' in orientacne(kSkryte)} / ${/dřívějška/.test(text(kSkryte))}`, 'false / false')
const kVelky = karta(RADEK_KARTY, { prevod_haleru: 800_000 })
ma('převod nad čistou: po zálohách 0 a věta s převodem',
  `${orientacne(kVelky)['Na výplatu po zálohách']} / ${text(kVelky).includes('zálohy s převodem jsou o 1 500 Kč vyšší než čistá')}`,
  '0 Kč / true')

/* ======================================================================
   7. STRÁNKA ČLOVĚKA A MŮJ VÝDĚLEK
   ====================================================================== */
console.log('\n== 7. Stránka člověka a Můj výdělek ==')

globalThis.__s = null
const ID = '11111111-2222-4333-8444-555555555555'
const SERVER_S = js(
  'export async function getServerSupabase() {\n' +
    '  const dotaz = { select: () => dotaz, eq: () => dotaz, is: () => dotaz,\n' +
    '    limit: async () => ({ data: [{ id: "e1", branch_id: "B1" }], error: null }),\n' +
    '    maybeSingle: async () => ({ data: null, error: null }) }\n' +
    '  return {\n' +
    '    from: () => dotaz,\n' +
    '    rpc: async (jmeno, args) => { globalThis.__s.rpc.push([jmeno, args]); return globalThis.__s.odpovedi[jmeno] ?? { data: [], error: null } },\n' +
    '  }\n' +
    '}\n',
)
const Clovek = await nactiKomponentu('app/[rozsah]/dochazka/clovek/[id]/page.tsx', [
  ['next/link', ODKAZ],
  ['next/navigation', NAVIGACE],
  ['react-dom', import.meta.resolve('react-dom')],
  ['@/components/ui/Drawer', js('export default function Drawer() { return null }\n')],
  ['./akce', js('export async function upravitUsek() {}\nexport async function stornovatUsek() {}\nexport async function vyplatitZalohu() {}\nexport async function nacistOdpis() { return { stav: "nic" } }\n')],
  ['../zalohy/akce', js('export async function vyplatitZalohuZKarty() {}\n')],
  ['@/lib/authz', js('export async function hasAccess(t, pravo) { return globalThis.__s.prava.includes(pravo) }\n')],
  ['@/lib/firma', js(
    'export async function getCurrentTenantId() { return "t1" }\n' +
      'export async function zkusPristup() { return { stav: "ok", ctx: { jeMajitel: false, branches: [] }, scope: { level: "tenant", branchId: null } } }\n',
  )],
  ['@/lib/provozni-den', js('export async function provozniDen() { return "2026-12-03" }\n')],
  ['@/lib/supabase/dotaz', DOTAZ],
  ['@/lib/supabase/server', SERVER_S],
  ['../../zalozky-prava', js('export default async function z() { return ["dochazka", "lide"] }\n')],
  ['../../nacti-sazby', js('export async function nactiSazbyJsou() { return "hruba" }\n')],
  ['../../nacti-prevody', NACTI_PREVODY],
])
const KARTA_CLOVEKA = { ...RADEK_KARTY, employee_id: ID, vlastni: false }
async function clovek({ prava = ['payroll.read'], prevody } = {}) {
  globalThis.__s = {
    prava,
    rpc: [],
    odpovedi: {
      dochazka_clovek: { data: [{ full_name: 'Karel Vzorový', branch_id: 'b1', je_sam: false }], error: null },
      mzdova_karta: { data: [KARTA_CLOVEKA], error: null },
      prevody_zaloh: prevody ?? { data: [{ employee_id: ID, prevod_haleru: 90000, nejde_od: null }], error: null },
    },
  }
  let html = ''
  let chyba = null
  try {
    html = nb(renderToStaticMarkup(await Clovek({ params: Promise.resolve({ rozsah: 'firma', id: ID }), searchParams: Promise.resolve({ mesic: '2026-12' }) })))
  } catch (e) {
    chyba = e
  }
  return { html, chyba, rpc: globalThis.__s.rpc }
}
const c1 = await clovek()
ma('stránka člověka se vykreslila bez chyby', String(c1.chyba), 'null')
ma('převod se čte pro TOHOHLE člověka a zobrazený měsíc, bez pobočky',
  JSON.stringify(c1.rpc.find((r) => r[0] === 'prevody_zaloh')?.[1]),
  JSON.stringify({ p_tenant: 't1', p_mesic: '2026-12-01', p_branch: null, p_employee: ID }))
ma('… a osobní karta ho ukazuje i odečítá',
  `${orientacne(c1.html)?.['Z dřívějška']} / ${orientacne(c1.html)?.['Na výplatu po zálohách']}`, '− 900 Kč / 5 600 Kč')
const c2 = await clovek({ prava: [] })
ma('bez payroll.read: na převod se databáze ani nezeptá', c2.rpc.some((r) => r[0] === 'prevody_zaloh'), false)
const c3 = await clovek({ prevody: { data: [{ employee_id: 'jiny', prevod_haleru: 90000, nejde_od: null }], error: null } })
ma('převod JINÉHO člověka se na kartu nedostane', 'Z dřívějška' in (orientacne(c3.html) ?? {}), false)

const Ucet = await nactiKomponentu('app/[rozsah]/dochazka/ucet/stranka.tsx', [
  ['next/navigation', NAVIGACE],
  ['next/link', ODKAZ],
  ['@/lib/authz', js(
    'export async function getUser() { return { id: "u1" } }\n' +
      'export async function getContext() { return { branches: [{ id: "B1", name: "Alfa" }] } }\n',
  )],
  ['@/lib/firma', js(
    'export async function getCurrentTenantId() { return "t1" }\n' +
      'export function bezpecnyRozsah() { return { level: "branch", branchId: "B1", branchName: "Alfa", branchSlug: "alfa" } }\n',
  )],
  ['@/lib/provozni-den', js('export async function provozniDen() { return "2026-12-03" }\n')],
  ['@/lib/supabase/dotaz', DOTAZ],
  ['@/lib/supabase/server', SERVER_S],
  ['../zalozky-prava', js('export default async function z() { return ["dochazka", "muj-vydelek", "moje-zalohy"] }\n')],
  ['../zalohy/akce', js('export async function potvrditMojiZalohu() {}\n')],
  ['../nacti-sazby', js('export async function nactiSazbyJsou() { return "hruba" }\n')],
  ['../nacti-prevody', NACTI_PREVODY],
])
async function ucet({ karty = [{ ...RADEK_KARTY, employee_id: 'e-moje' }], prevody } = {}) {
  globalThis.__s = {
    prava: [],
    rpc: [],
    odpovedi: {
      muj_pracovni_ucet: { data: [], error: null },
      mzdova_karta: { data: karty, error: null },
      prevody_zaloh: prevody ?? { data: [{ employee_id: 'e-moje', prevod_haleru: 90000, nejde_od: null }], error: null },
    },
  }
  let html = ''
  let chyba = null
  try {
    html = nb(renderToStaticMarkup(await Ucet({ rozsah: 'alfa', rezim: 'vydelek' })))
  } catch (e) {
    chyba = e
  }
  return { html, chyba, rpc: globalThis.__s.rpc }
}
const u1 = await ucet()
ma('Můj výdělek se vykreslil bez chyby', String(u1.chyba), 'null')
ma('převod se čte pro zaměstnance Z KARTY (ne z adresy), bez pobočky',
  JSON.stringify(u1.rpc.find((r) => r[0] === 'prevody_zaloh')?.[1]),
  JSON.stringify({ p_tenant: 't1', p_mesic: '2026-12-01', p_branch: null, p_employee: 'e-moje' }))
ma('… a vlastní karta ho ukazuje', orientacne(u1.html)?.['Z dřívějška'], '− 900 Kč')
const u2 = await ucet({ karty: [] })
ma('bez karty (není zaměstnanec): na převod se neptá', u2.rpc.some((r) => r[0] === 'prevody_zaloh'), false)
// Bez podmínky na kartu by stránka spadla dřív, než by se zeptala —
// samotné „neptá se“ by pád přehlédlo.
ma('… a stránka se bez karty vykreslí bez chyby', String(u2.chyba), 'null')
const u3 = await ucet({ prevody: { data: [], error: null } })
ma('firma převod neukazuje (databáze nic nevrátí): na kartě o něm nic', /dřívějška/.test(text(u3.html)), false)

/* ======================================================================
   8. KONTRAKT S MIGRACÍ
   ====================================================================== */
console.log('\n== 8. Kontrakt s migrací 20261211100000 ==')

const MIG = zdroj('supabase/migrations/20261211100000_zaloha_odpis.sql')
const funkce = (jmeno) => MIG.match(new RegExp(`create function ${jmeno.replace('.', '\\.')}\\(([\\s\\S]*?)\\)\\s*returns table \\(([\\s\\S]*?)\\)\\s*language (\\w+) stable security definer set search_path = ''`))
const sloupce = (blok) => [...(blok ?? '').matchAll(/^\s*(\w+)\s+\w+/gm)].map((m) => m[1]).join(',')
const fOdpis = funkce('public.zaloha_k_vyplaceni')
const fPrevody = funkce('public.prevody_zaloh')
const fPrevod = funkce('app.prevod_zaloh')
ma('tři funkce, všechny stable security definer s prázdnou search_path', [fOdpis, fPrevody, fPrevod].every(Boolean), true)
ma('zaloha_k_vyplaceni: parametry jako ve volání akce',
  sloupce(fOdpis?.[1]), 'p_tenant,p_employee,p_mesic,p_branch')
ma('… sloupce = klíče OdpisZalohy (naOdpis)',
  sloupce(fOdpis?.[2]), Object.keys(naOdpis({})).join(','))
ma('prevody_zaloh: parametry jako v nacti-prevody.ts', sloupce(fPrevody?.[1]), 'p_tenant,p_mesic,p_branch,p_employee')
ma('… sloupce = co čte naPrevody', sloupce(fPrevody?.[2]), 'employee_id,prevod_haleru,nejde_od')
const nacitani = zdroj('app/[rozsah]/dochazka/nacti-prevody.ts')
ma('nacti-prevody.ts posílá právě ty parametry',
  [...nacitani.matchAll(/^\s*(p_\w+):/gm)].map((m) => m[1]).join(','), 'p_tenant,p_mesic,p_branch,p_employee')
ma('app.prevod_zaloh nikdo zvenku nevolá',
  `${/revoke all on function app\.prevod_zaloh\(uuid, date\) from public, anon, authenticated;/.test(MIG)} / ${/grant [^;]*app\.prevod_zaloh/.test(MIG)}`,
  'true / false')
for (const f of ['zaloha_k_vyplaceni(uuid, uuid, date, uuid)', 'prevody_zaloh(uuid, date, uuid, uuid)']) {
  const e = f.replace(/[()]/g, '\\$&')
  ma(`${f.split('(')[0]}: jen přihlášení (ne public, ne anon)`,
    `${new RegExp(`revoke all on function public\\.${e} from public, anon;`).test(MIG)} / ${new RegExp(`grant execute on function public\\.${e} to authenticated;`).test(MIG)}`,
    'true / true')
}
ma('Finance a stávající výpočty beze změny: vydelky_prehled, mzdova_karta, vyplatit_zalohu se nepřepisují',
  /create (or replace )?function (public\.)?(vydelky_prehled|mzdova_karta|vyplatit_zalohu|vyplatit_zalohu_z_karty)\b/i.test(MIG), false)
ma('rozhodnutí je označené pro majitele (ROZHODNOUT, otázka 324) v migraci i v kódu',
  `${/ROZHODNOUT: \(otázka 324\)/.test(MIG)} / ${/ROZHODNOUT: \(otázka 324\)/.test(zdroj('lib/zalohy-odpis.ts'))}`, 'true / true')
ma('otázka 324 je v docs/hlaseni/otazky.md', /^## 324\. \S/m.test(zdroj('docs/hlaseni/otazky.md')), true)

console.log(`\n${chyb === 0 ? 'VŠE PROŠLO' : `SELHALO: ${chyb}`}`)
process.exit(chyb === 0 ? 0 : 1)
