/**
 * Záloha patří k měsíci (1. 12. 2026, migrace 20261203100000).
 *
 * Zadání majitele: „u vyplácení záloh přidej možnost, aby se vydaná
 * záloha vztahovala k určitému měsíci." Databázovou stranu (sloupec,
 * omezení, součty ve Výdělcích, Mém účtu a dlaždici, změna měsíce
 * a její práva) hlídá scénář krok141. Tady jde o aplikaci:
 *
 *   1. pomůcky v lib/zalohy-mesic.ts — měsíce k výběru, „počítá se za",
 *      kdy jde měsíc ještě změnit (stejné pravidlo jako databáze),
 *   2. výplata posílá zvolený měsíc a před nasazením migrace NEzapíše
 *      tiše jiný měsíc, než obsluha vybrala,
 *   3. změna měsíce volá správnou funkci, s právem a s hláškou,
 *   4. formulář nabízí tři měsíce, výchozí je měsíc výplaty,
 *   5. stránka Zálohy: sloupec „Za měsíc", součet podle měsíce zálohy,
 *      tlačítko jen tomu, kdo smí, a jen dokud to databáze pustí,
 *   6. Moje zálohy: o měsíc dopředu, „vyplaceno v jiném měsíci",
 *   7. Výdělky → Po dnech: totéž u dne mimo měsíc,
 *   8. upozornění a karta k potvrzení řeknou, za který měsíc,
 *   9. kontrakt s migrací — jména parametrů a sloupců.
 *
 *   node scripts/zalohy-mesic.test.mjs
 *
 * Mzdy a zálohy se nikdy neposílají do jazykového modelu (pravidlo 8);
 * tady se nic nikam neposílá, všechno je podstrčené.
 */

import fs from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { popisZalohy } from '../lib/upozorneni-text.ts'
import {
  jinyMesicNezVyplata,
  lzeMenitMesic,
  mesicDne,
  mesiceKVyberu,
  mesicZalohy,
  mesicZFormulare,
  popisMesice,
  posunMesic,
  poznamkaMesice,
} from '../lib/zalohy-mesic.ts'
import { nactiKomponentu, nactiModul } from './vykreslit.mjs'

let chyb = 0
const ma = (popis, sk, ce) => {
  const ok = sk === ce
  if (!ok) chyb++
  console.log(`  ${ok ? 'OK   ' : 'CHYBA'} ${popis}${ok ? '' : ` → ${JSON.stringify(sk)} ≠ ${JSON.stringify(ce)}`}`)
}
/** Riziková kontrola: výjimka uvnitř se počítá jako chyba TÉHLE kontroly, ne pád celé sady. */
const zkus = (popis, fn, ce) => {
  let sk
  try {
    sk = fn()
  } catch (e) {
    sk = `VÝJIMKA: ${e?.message ?? e}`
  }
  ma(popis, sk, ce)
}

const KOREN = new URL('..', import.meta.url)
const REACT = JSON.stringify(import.meta.resolve('react'))
const js = (kod) => 'data:text/javascript,' + encodeURIComponent(kod)
const text = (html) =>
  html.replace(/<[^>]+>/g, ' ').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim()

const ODKAZ = js(
  `import { createElement } from ${REACT}\n` +
    'export default function Link({ href, children, ...z }) {\n' +
    '  return createElement("a", { href, ...z }, children)\n' +
    '}\n',
)
const NAVIGACE = js(
  'export function redirect(adresa) { throw Object.assign(new Error("NEXT_REDIRECT"), { adresa }) }\n' +
    'export function notFound() { throw new Error("NEXT_NOT_FOUND") }\n',
)

/* ======================================================================
   1. POMŮCKY (lib/zalohy-mesic.ts)
   ====================================================================== */
console.log('\n== 1. Pomůcky ==')

ma('mesicDne: 2026-12-02 → 2026-12-01', mesicDne('2026-12-02'), '2026-12-01')
ma('posunMesic: prosinec + 1 = leden dalšího roku', posunMesic('2026-12-01', 1), '2027-01-01')
ma('posunMesic: leden − 1 = prosinec minulého roku', posunMesic('2027-01-01', -1), '2026-12-01')
ma('posunMesic: listopad + 2 = leden', posunMesic('2026-11-01', 2), '2027-01-01')
ma('popisMesice: „listopad 2026"', popisMesice('2026-11-01'), 'listopad 2026')
ma('mesiceKVyberu(2. 12. 2026): listopad, prosinec, leden 2027',
  JSON.stringify(mesiceKVyberu('2026-12-02')),
  JSON.stringify([
    { hodnota: '2026-11-01', popis: 'listopad 2026' },
    { hodnota: '2026-12-01', popis: 'prosinec 2026' },
    { hodnota: '2027-01-01', popis: 'leden 2027' },
  ]))

ma('mesicZFormulare: první den měsíce projde', mesicZFormulare('2026-11-01'), '2026-11-01')
ma('… den uprostřed měsíce ne (null)', mesicZFormulare('2026-11-15'), null)
ma('… třináctý měsíc ne', mesicZFormulare('2026-13-01'), null)
ma('… podvržený text ne', mesicZFormulare("2026-11-01'; drop table advances"), null)
ma('… prázdné ne', mesicZFormulare(''), null)
ma('… null ne', mesicZFormulare(null), null)

ma('mesicZalohy: s mesic bere mesic', mesicZalohy({ business_date: '2026-12-02', mesic: '2026-11-01' }), '2026-11-01')
ma('mesicZalohy: bez klíče (nenasazeno) měsíc dne výplaty', mesicZalohy({ business_date: '2026-12-02' }), '2026-12-01')
ma('mesicZalohy: mesic null taky měsíc dne výplaty', mesicZalohy({ business_date: '2026-12-02', mesic: null }), '2026-12-01')
ma('jinyMesicNezVyplata: listopadová vyplacená 2. 12. ano', jinyMesicNezVyplata({ business_date: '2026-12-02', mesic: '2026-11-01' }), true)
ma('… prosincová vyplacená 2. 12. ne', jinyMesicNezVyplata({ business_date: '2026-12-02', mesic: '2026-12-01' }), false)
ma('poznamkaMesice: „Počítá se za listopad 2026."',
  poznamkaMesice({ business_date: '2026-12-02', mesic: '2026-11-01' }), 'Počítá se za listopad 2026.')
ma('… u běžné zálohy nic (null)', poznamkaMesice({ business_date: '2026-12-02', mesic: '2026-12-01' }), null)

/*
  Stejné pravidlo jako zmenit_mesic_zalohy (otázka 299): změnit jde do
  konce měsíce, který následuje po výplatě. Hrana je první den druhého
  měsíce po výplatě — databáze tam odmítá (v_dnes >= měsíc + 2 měsíce).
*/
ma('lzeMenitMesic: vyplaceno 31. 10., dnes 30. 11. → ještě ano', lzeMenitMesic('2026-10-31', '2026-11-30'), true)
ma('lzeMenitMesic: vyplaceno 31. 10., dnes 1. 12. → už ne', lzeMenitMesic('2026-10-31', '2026-12-01'), false)
ma('lzeMenitMesic: vyplaceno 1. 12., dnes 1. 12. → ano', lzeMenitMesic('2026-12-01', '2026-12-01'), true)
ma('lzeMenitMesic: přes rok — vyplaceno 15. 12., dnes 31. 1. → ano, 1. 2. → ne',
  `${lzeMenitMesic('2026-12-15', '2027-01-31')} / ${lzeMenitMesic('2026-12-15', '2027-02-01')}`, 'true / false')

/* ======================================================================
   2. A 3. SERVEROVÉ AKCE (zalohy/akce.ts)
   ====================================================================== */

globalThis.__akce = null
const CACHE_A = js('export function revalidatePath(c, t) { globalThis.__akce.cesty.push(t ? c + "|" + t : c) }')
const AUTHZ_A = js('export async function getContext() { return globalThis.__akce.ctx }\n')
const FIRMA_A = js(
  'export async function getCurrentTenantId() { return "t1" }\n' +
    'export async function zkusPristup(t, pravo) {\n' +
    '  globalThis.__akce.prava.push(pravo)\n' +
    '  return globalThis.__akce.pristup ? { stav: "ok", ctx: {}, scope: { branchId: "b1" } } : { stav: "odepren" }\n' +
    '}\n' +
    'export function bezpecnyRozsah() { return { level: "branch", branchId: "b1", branchSlug: "cerna-perla" } }\n',
)
const PUSH_A = js('export function naplanovatPushKeZdroji(zdroj, firma) { globalThis.__akce.push.push([zdroj, firma]) }\n')
const DOTAZ_A = js('export function funkceNeexistuje(e) { return e?.code === "PGRST202" }\n')
const SERVER_A = js(
  'export async function getServerSupabase() {\n' +
    '  return {\n' +
    '    rpc: async (jmeno, args) => { globalThis.__akce.rpc.push([jmeno, args]); return globalThis.__akce.odpoved(jmeno, args) },\n' +
    '    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { full_name: "Radek" } }) }) }) }),\n' +
    '  }\n' +
    '}\n',
)
const akce = await nactiModul('app/[rozsah]/dochazka/zalohy/akce.ts', [
  ['next/cache', CACHE_A],
  ['next/navigation', NAVIGACE],
  ['@/lib/authz', AUTHZ_A],
  ['@/lib/firma', FIRMA_A],
  ['@/lib/komunikace/push-hned', PUSH_A],
  ['@/lib/supabase/dotaz', DOTAZ_A],
  ['@/lib/supabase/server', SERVER_A],
])

const NOVA = () => ({ data: [{ zaloha: 'z-nova', varovani: null, opakovane: false }], error: null })
const KLIC = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b'
const POLE = { zamestnanec: 'e1', castka: '300', poznamka: 'u baru', klic: KLIC, mesic_vychozi: '2026-12-01' }

async function vyplatit(pole, odpoved = NOVA) {
  globalThis.__akce = { ctx: {}, pristup: true, odpoved, rpc: [], push: [], cesty: [], prava: [] }
  const fd = new FormData()
  for (const [k, v] of Object.entries({ rozsah: 'cerna-perla', ...pole })) fd.set(k, v)
  return { stav: await akce.vyplatitZalohu({ stav: 'nic' }, fd), ...globalThis.__akce }
}
const klice = (r, i = 0) => Object.keys(r.rpc[i]?.[1] ?? {}).join(',')

console.log('\n== 2. Výplata s měsícem ==')
const listopad = await vyplatit({ ...POLE, mesic: '2026-11-01' })
ma('zvolený listopad jde do databáze jako p_mesic', listopad.rpc[0]?.[1]?.p_mesic, '2026-11-01')
ma('… se všemi ostatními parametry (p_tenant … p_klic, p_mesic)', klice(listopad),
  'p_tenant,p_employee,p_castka,p_poznamka,p_branch,p_klic,p_mesic')
ma('… a hotovo řekne „za listopad 2026"', listopad.stav.stav === 'hotovo' ? listopad.stav.zaMesic : listopad.stav, 'listopad 2026')

const prosinec = await vyplatit({ ...POLE, mesic: '2026-12-01' })
ma('měsíc výplaty (výchozí): p_mesic se pošle taky', prosinec.rpc[0]?.[1]?.p_mesic, '2026-12-01')
ma('… ale „za měsíc" se nepíše (null)', prosinec.stav.zaMesic, null)

const bez = await vyplatit({ zamestnanec: 'e1', castka: '300', klic: KLIC })
ma('bez pole měsíce (starý formulář): p_mesic se NEPOŠLE vůbec', 'p_mesic' in (bez.rpc[0]?.[1] ?? {}), false)
ma('… a výplata projde', bez.stav.stav, 'hotovo')

const pulka = await vyplatit({ ...POLE, mesic: '2026-11-15' })
ma('měsíc, který není první den: chyba „Vyberte měsíc…"', pulka.stav.text, 'Vyberte měsíc, ke kterému záloha patří.')
ma('… a databáze se vůbec nezeptá', pulka.rpc.length, 0)
ma('… a pole formuláře se vrátí i s měsícem', pulka.stav.hodnoty?.mesic, '2026-11-15')

/*
  Před nasazením migrace 20261203100000 databáze p_mesic nezná
  (PGRST202). Měsíc výplaty se smí zapsat bez něj — databáze ho dá
  sama. Jiný měsíc NE: záloha by se tiše počítala jinde, než ji obsluha
  dala.
*/
const NENASAZENO = (n) => {
  let i = 0
  return () => (i++ < n ? { data: null, error: { code: 'PGRST202', message: 'nenasazeno' } } : NOVA())
}
const nenasazenoVychozi = await vyplatit({ ...POLE, mesic: '2026-12-01' }, NENASAZENO(1))
ma('nenasazeno + měsíc výplaty: druhé volání bez p_mesic, s p_klic',
  `${nenasazenoVychozi.rpc.length} / ${klice(nenasazenoVychozi, 1)}`,
  '2 / p_tenant,p_employee,p_castka,p_poznamka,p_branch,p_klic')
ma('… a hotovo', nenasazenoVychozi.stav.stav, 'hotovo')

const nenasazenoJiny = await vyplatit({ ...POLE, mesic: '2026-11-01' }, NENASAZENO(1))
ma('nenasazeno + JINÝ měsíc: druhé volání se NEDĚLÁ (jen jedno)', nenasazenoJiny.rpc.length, 1)
ma('… chyba, že to půjde až po nasazení', /půjde zapsat až po nasazení databáze/.test(nenasazenoJiny.stav.text ?? ''), true)
ma('… žádný push (nic se nezapsalo)', nenasazenoJiny.push.length, 0)
ma('… a pole se vrátí i s měsícem', nenasazenoJiny.stav.hodnoty?.mesic, '2026-11-01')

const nenasazenoVse = await vyplatit({ ...POLE, mesic: '2026-12-01' }, NENASAZENO(3))
ma('nenasazené všechny tři migrace: čtvrté volání se čtyřmi parametry',
  `${nenasazenoVse.rpc.length} / ${klice(nenasazenoVse, 3)}`, '4 / p_tenant,p_employee,p_castka,p_poznamka')

const chybaDb = await vyplatit({ ...POLE, mesic: '2026-11-01' }, () => ({
  data: null,
  error: { code: '23514', message: 'Tohle odeslání už patří jiné záloze. Načtěte stránku znovu a zálohu vyplňte znovu.' },
}))
ma('hláška databáze (jiný měsíc u téhož odeslání) projde k obsluze beze změny',
  chybaDb.stav.text, 'Tohle odeslání už patří jiné záloze. Načtěte stránku znovu a zálohu vyplňte znovu.')

console.log('\n== 3. Změna měsíce ==')
async function zmenit(pole, { odpoved = () => ({ data: '2026-11-01', error: null }), pristup = true } = {}) {
  globalThis.__akce = { ctx: {}, pristup, odpoved, rpc: [], push: [], cesty: [], prava: [] }
  const fd = new FormData()
  for (const [k, v] of Object.entries({ rozsah: 'cerna-perla', ...pole })) fd.set(k, v)
  let adresa = null
  try {
    await akce.zmenitMesicZalohy(fd)
  } catch (e) {
    adresa = e.adresa ?? String(e)
  }
  return { adresa, ...globalThis.__akce }
}
const zm = await zmenit({ zaloha: 'z1', mesic: '2026-11-01' })
ma('volá zmenit_mesic_zalohy s firmou, zálohou a měsícem',
  JSON.stringify(zm.rpc), JSON.stringify([['zmenit_mesic_zalohy', { p_tenant: 't1', p_zaloha: 'z1', p_mesic: '2026-11-01' }]]))
ma('… první linie se ptá na advances.manage (právo vyplácet)', zm.prava.join(','), 'advances.manage')
ma('… zpět na Zálohy s hláškou', zm.adresa, '/cerna-perla/dochazka/zalohy?ulozeno=mesic')
ma('… obnoví Zálohy i zbytek aplikace (Výdělky, Můj účet)',
  zm.cesty.includes('/cerna-perla/dochazka/zalohy') && zm.cesty.includes('/|layout'), true)

const zmBezPrava = await zmenit({ zaloha: 'z1', mesic: '2026-11-01' }, { pristup: false })
ma('bez práva: na úvod a databáze se nezeptá', `${zmBezPrava.adresa} / ${zmBezPrava.rpc.length}`, '/ / 0')

const zmSpatny = await zmenit({ zaloha: 'z1', mesic: '2026-11-31' })
ma('neplatný měsíc: hláška a databáze se nezeptá',
  `${decodeURIComponent(zmSpatny.adresa ?? '')} / ${zmSpatny.rpc.length}`,
  '/cerna-perla/dochazka/zalohy?chyba=Vyberte měsíc, ke kterému záloha patří. / 0')

const zmPozde = await zmenit({ zaloha: 'z1', mesic: '2026-11-01' }, {
  odpoved: () => ({ data: null, error: { code: '23514', message: 'Měsíc u zálohy jde změnit jen do konce měsíce, který následuje po výplatě.' } }),
})
ma('databáze odmítla: její hláška do adresy, ne „uloženo"',
  decodeURIComponent(zmPozde.adresa ?? ''),
  '/cerna-perla/dochazka/zalohy?chyba=Měsíc u zálohy jde změnit jen do konce měsíce, který následuje po výplatě.')

const zmNenasazeno = await zmenit({ zaloha: 'z1', mesic: '2026-11-01' }, {
  odpoved: () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
})
ma('nenasazeno: srozumitelná věta, ne PGRST202',
  decodeURIComponent(zmNenasazeno.adresa ?? ''), '/cerna-perla/dochazka/zalohy?chyba=Měsíc u zálohy půjde změnit až po nasazení databáze.')

/* ======================================================================
   4. FORMULÁŘ
   ====================================================================== */
console.log('\n== 4. Formulář výplaty ==')

const STUB_AKCE = js('export async function vyplatitZalohu() { return { stav: "nic" } }\nexport async function nacistOdpis() { return { stav: "nic" } }\n')
const formular = await nactiModul('app/[rozsah]/dochazka/zalohy/formular.tsx', [['./akce', STUB_AKCE]])
const htmlForm = renderToStaticMarkup(
  createElement(formular.default, { rozsah: 'cerna-perla', lide: [], klic: KLIC, denVydeje: '2026-12-02' }),
)
const vyberMesice = htmlForm.match(/<select[^>]*name="mesic"[\s\S]*?<\/select>/)?.[0] ?? ''
ma('výběr „mesic" se vykreslil (výřez není prázdný)', vyberMesice.length > 0, true)
ma('… nabízí listopad, prosinec, leden — v tomhle pořadí',
  [...vyberMesice.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]).join(','), '2026-11-01,2026-12-01,2027-01-01')
ma('… výchozí je měsíc výplaty (prosinec)', /<option value="2026-12-01" selected=""/.test(vyberMesice), true)
ma('… a je tak i popsaný', text(vyberMesice).includes('prosinec 2026 (měsíc výplaty)'), true)
ma('… nadpis pole „Patří k měsíci"', text(htmlForm).includes('Patří k měsíci'), true)
ma('skryté mesic_vychozi = měsíc výplaty (pro rozhodnutí před nasazením)',
  /<input type="hidden" name="mesic_vychozi" value="2026-12-01"/.test(htmlForm), true)

const htmlBezDne = renderToStaticMarkup(createElement(formular.default, { rozsah: 'cerna-perla', lide: [], klic: KLIC }))
ma('bez dne výdeje se měsíc nevybírá (databáze dá měsíc výplaty)', /name="mesic"/.test(htmlBezDne), false)

const fdVypadek = new FormData()
for (const [k, v] of Object.entries({ ...POLE, mesic: '2026-11-01' })) fdVypadek.set(k, v)
const vypadek = await formular.odeslatZalohu(async () => { throw new TypeError('Failed to fetch') }, { stav: 'nic' }, fdVypadek)
ma('výpadek spojení: pole se vrátí i se zvoleným měsícem', vypadek.stav.hodnoty?.mesic, '2026-11-01')

/* ======================================================================
   5. STRÁNKA ZÁLOHY
   ====================================================================== */
console.log('\n== 5. Stránka Zálohy ==')

/*
  Stránka bere „tenhle měsíc" z hodin serveru (prvniDenMesice(new
  Date())), proto se i data tady počítají od dneška — jinak by test
  platil jen v jednom měsíci.
*/
const ted = new Date()
const TED = `${ted.getFullYear()}-${String(ted.getMonth() + 1).padStart(2, '0')}-01`
const MINULY = posunMesic(TED, -1)
const PREDMINULY = posunMesic(TED, -2)
const DEN_VYDEJE = `${TED.slice(0, 7)}-02`

globalThis.__zalohy = null
const AUTHZ = js(
  'export async function getContext() { return globalThis.__zalohy.ctx }\n' +
    'export async function hasAccess(t, pravo) { return globalThis.__zalohy.prava.includes(pravo) }\n',
)
const FIRMA = js(
  'export async function getCurrentTenantId() { return "t1" }\n' +
    'export function bezpecnyRozsah() { return { level: "branch", branchId: "b1", branchName: "Černá Perla", branchSlug: "cerna-perla" } }\n' +
    'export async function zkusPristup(t, pravo) {\n' +
    '  return globalThis.__zalohy.prava.includes(pravo)\n' +
    '    ? { stav: "ok", ctx: globalThis.__zalohy.ctx, scope: { level: "branch", branchId: "b1" } }\n' +
    '    : { stav: "odepren" }\n' +
    '}\n',
)
const LIDE = js(
  'export async function lideProZalohy() { return [] }\n' +
    'export function jmenoDoNabidky(c) { return c.jmeno }\n',
)
const PROVOZNI_DEN = js(`export async function provozniDen() { return ${JSON.stringify(DEN_VYDEJE)} }\n`)
const DOTAZ = js(
  'export function funkceNeexistuje(c) { return c?.code === "PGRST202" }\n' +
    'export function sloupecNeexistuje() { return false }\n' +
    'export function tabulkaNeexistuje() { return false }\n',
)
const SERVER = js(
  'export async function getServerSupabase() {\n' +
    '  return {\n' +
    '    rpc: async (jmeno) => {\n' +
    '      if (jmeno === "zalohy_pobocky") return { data: globalThis.__zalohy.radky, error: null }\n' +
    '      return { data: [], error: null }\n' +
    '    },\n' +
    '    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),\n' +
    '  }\n' +
    '}\n',
)
const ZALOZKY_PRAVA = js('export default async function zalozkyDochazky() { return ["dochazka", "zalohy"] }\n')
const AKCE_ZALOH = js(
  'export async function vyplatitZalohu() { return { stav: "nic" } }\n' +
    'export async function nacistOdpis() { return { stav: "nic" } }\n' +
    'export async function stornovatZalohu() {}\n' +
    'export async function potvrditZaZamestnance() {}\n' +
    'export async function prepnoutPozastaveni() {}\n' +
    'export async function ulozitNastaveniZaloh() {}\n' +
    'export async function zmenitMesicZalohy() {}\n',
)
const StrankaZaloh = await nactiKomponentu('app/[rozsah]/dochazka/zalohy/page.tsx', [
  ['next/navigation', NAVIGACE],
  ['next/link', ODKAZ],
  ['@/lib/authz', AUTHZ],
  ['@/lib/firma', FIRMA],
  ['@/lib/lide-pobocky', LIDE],
  ['@/lib/provozni-den', PROVOZNI_DEN],
  ['@/lib/supabase/dotaz', DOTAZ],
  ['@/lib/supabase/server', SERVER],
  ['../zalozky-prava', ZALOZKY_PRAVA],
  ['./akce', AKCE_ZALOH],
])

const radek = (id, castka, business_date, mesic, stav = 'nepotvrzena') => ({
  id, employee_id: 'e-' + id, jmeno: 'Radek ' + id, branch_id: 'b1', castka_haleru: castka,
  business_date, stav, poznamka: '', storno_duvod: stav === 'stornovana' ? 'překlep' : null,
  vyplaceno_kdy: business_date + 'T10:00:00Z', potvrzeno_kdy: null, potvrzeno_jak: null,
  ...(mesic === undefined ? {} : { mesic }),
})
const RADKY = [
  // Vyplacená teď za MINULÝ měsíc.
  radek('a', 30000, DEN_VYDEJE, MINULY),
  // Běžná: teď za teď.
  radek('b', 50000, DEN_VYDEJE, TED),
  // Vyplacená minulý měsíc dopředu za TENHLE.
  radek('c', 20000, `${MINULY.slice(0, 7)}-28`, TED),
  // Stornovaná — nepočítá se a měsíc se u ní nemění.
  radek('d', 99900, DEN_VYDEJE, TED, 'stornovana'),
  // Vyplacená předminulý měsíc za minulý: v seznamu je, ale změnit už nejde (otázka 299).
  radek('e', 11100, `${PREDMINULY.slice(0, 7)}-20`, MINULY),
]

async function stranka({ prava = ['advances.manage'], radky = RADKY, ulozeno } = {}) {
  globalThis.__zalohy = { ctx: { jeMajitel: false, branches: [{ id: 'b1', name: 'Černá Perla' }] }, prava, radky }
  return renderToStaticMarkup(
    await StrankaZaloh({
      params: Promise.resolve({ rozsah: 'cerna-perla' }),
      searchParams: Promise.resolve(ulozeno ? { ulozeno } : {}),
    }),
  )
}
const tabulka = (html) => html.match(/<table[\s\S]*?<\/table>/)?.[0] ?? ''
const radekTabulky = (html, jmeno) =>
  [...tabulka(html).matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/g)].map((m) => m[0]).find((r) => text(r).includes(jmeno)) ?? ''
const pocetNapisu = (html, napis) => (text(html).match(new RegExp(napis, 'g')) ?? []).length

const vydavajici = await stranka()
ma('tabulka se vykreslila a má řádek Radek a (výřez není prázdný)', radekTabulky(vydavajici, 'Radek a').length > 0, true)
ma('sloupec „Za měsíc" je v hlavičce hned za „Den"', /Den\s+Za měsíc\s+Komu/.test(text(tabulka(vydavajici))), true)
ma('Radek a (vyplacen teď za minulý): „Za měsíc" = minulý měsíc, tučně',
  /font-weight:600[^>]*>[^<]*<\/td>/.test(radekTabulky(vydavajici, 'Radek a')) &&
    text(radekTabulky(vydavajici, 'Radek a')).includes(popisMesice(MINULY)), true)
ma('Radek b (běžná): „Za měsíc" = tenhle, ne tučně',
  text(radekTabulky(vydavajici, 'Radek b')).includes(popisMesice(TED)) &&
    !/font-weight:600/.test(radekTabulky(vydavajici, 'Radek b')), true)

const nazevTed = popisMesice(TED).split(' ')[0]
ma(`souhrn: za ${nazevTed} jen zálohy, které k němu PATŘÍ (b + c = 700 Kč), jiný měsíc zvlášť (a + e)`,
  text(vydavajici).includes(`2 zálohy za ${nazevTed} v součtu 700 Kč · k jinému měsíci 2 zálohy (411 Kč)`), true)

ma('„Změnit měsíc" u a, b, c — ne u stornované d a ne u e (pozdě)',
  ['a', 'b', 'c', 'd', 'e'].map((id) => /Změnit měsíc/.test(radekTabulky(vydavajici, 'Radek ' + id)) ? id : '').join(''), 'abc')
ma('… tlačítko nese pro čtečku komu a kolik',
  /aria-label="Změnit měsíc zálohy: Radek a, 300 Kč"/.test(radekTabulky(vydavajici, 'Radek a').replace(/[  ]/g, ' ')), true)
ma('formulář výplaty na stránce nabízí měsíc (dostal den výdeje)', /<select[^>]*name="mesic"/.test(vydavajici), true)

const mzdar = await stranka({ prava: ['payroll.read'] })
ma('jen payroll.read: „Za měsíc" vidí, „Změnit měsíc" ne',
  `${text(tabulka(mzdar)).includes('Za měsíc')} / ${pocetNapisu(mzdar, 'Změnit měsíc')}`, 'true / 0')

const nenasazeno = await stranka({
  radky: [radek('x', 30000, DEN_VYDEJE, undefined), radek('y', 20000, DEN_VYDEJE, undefined)],
})
ma('nenasazeno (řádky bez mesic): žádné „Změnit měsíc"', pocetNapisu(nenasazeno, 'Změnit měsíc'), 0)
ma('… „Za měsíc" = měsíc dne výplaty a souhrn jako dřív',
  text(radekTabulky(nenasazeno, 'Radek x')).includes(popisMesice(TED)) &&
    text(nenasazeno).includes(`2 zálohy za ${nazevTed} v součtu 500 Kč`) && !text(nenasazeno).includes('k jinému měsíci'), true)

ma('po změně měsíce hláška',
  text(await stranka({ ulozeno: 'mesic' })).includes('Měsíc u zálohy změněný.'), true)

/* ======================================================================
   6. MOJE ZÁLOHY (ucet.tsx + ucet/stranka.tsx)
   ====================================================================== */
console.log('\n== 6. Moje zálohy ==')

const Ucet = await nactiKomponentu('app/[rozsah]/dochazka/ucet/ucet.tsx', [['next/link', ODKAZ]])
const denUctu = (r) => ({
  odpracovano_minut: 0, hodinova_haleru: null, vydelano_haleru: null, sazba_chybi: false,
  zalohy_haleru: 0, zaloh: 0, zaloh_nepotvrzenych: 0, zustatek_haleru: 0, zustatek_neuplny: false,
  zobrazeni: 'odecitat', ...r,
})
const RADKY_LISTOPAD = [
  denUctu({ den: '2026-11-10', odpracovano_minut: 480, hodinova_haleru: 20000, vydelano_haleru: 160000, zustatek_haleru: 160000 }),
  denUctu({ den: '2026-11-20', zalohy_haleru: 30000, zaloh: 1, zaloh_nepotvrzenych: 1, zustatek_haleru: 130000 }),
  // Záloha za listopad vyplacená 2. 12.
  denUctu({ den: '2026-12-02', zalohy_haleru: 50000, zaloh: 1, zaloh_nepotvrzenych: 1, zustatek_haleru: 80000 }),
]
const ucet = (obdobi, mesic = '2026-11-01', radky = RADKY_LISTOPAD) =>
  renderToStaticMarkup(createElement(Ucet, {
    rezim: 'zalohy', radky, zobrazeni: 'odecitat', mesic, obdobi,
    predchozi: { href: '/x', mesic: posunMesic(mesic, -1) }, nasledujici: null,
  }))
const radekUctu = (html, den) => html.match(new RegExp(`<tr data-den="${den}">[\\s\\S]*?</tr>`))?.[0] ?? ''
const hUcet = ucet('minuly')
ma('2. 12. v listopadu: „vyplaceno v jiném měsíci"', text(radekUctu(hUcet, '2026-12-02')).includes('vyplaceno v jiném měsíci'), true)
ma('20. 11. v listopadu: bez poznámky', text(radekUctu(hUcet, '2026-11-20')).includes('vyplaceno v jiném měsíci'), false)
ma('… i na kartě pro telefon', /data-den="2026-12-02"[\s\S]*?vyplaceno v jiném měsíci/.test(hUcet.match(/<ul class="ds-vy-karty">[\s\S]*?<\/ul>/)?.[0] ?? ''), true)
ma('příští měsíc má vlastní popis', text(ucet('pristi', '2027-01-01', [])).includes('příští měsíc — zálohy, které k němu už patří'), true)

/* Stránka: o kolik měsíců dopředu se smí. */
globalThis.__db = null
const AUTHZ_U = js(
  'export async function getUser() { return { id: "u1" } }\n' +
    'export async function getContext() { return { branches: [{ id: "B1", name: "Černá Perla" }] } }\n',
)
const FIRMA_U = js(
  'export async function getCurrentTenantId() { return "t1" }\n' +
    'export function bezpecnyRozsah() { return { level: "branch", branchId: "B1", branchName: "Černá Perla", branchSlug: "cerna-perla" } }\n',
)
const PROVOZNI_DEN_U = js('export async function provozniDen() { return "2026-12-02" }\n')
const DOTAZ_U = js(
  'export class DotazSelhal extends Error {}\n' +
    'export function funkceNeexistuje(c) { return c?.code === "PGRST202" }\n',
)
const SERVER_U = js(
  'export async function getServerSupabase() {\n' +
    '  const dotaz = { select: () => dotaz, eq: () => dotaz, is: () => dotaz,\n' +
    '    limit: async () => ({ data: [{ id: "e1", branch_id: "B1" }], error: null }),\n' +
    '    maybeSingle: async () => ({ data: null, error: null }) }\n' +
    '  return {\n' +
    '    from: () => dotaz,\n' +
    '    rpc: async (jmeno, args) => (globalThis.__db.rpc.push([jmeno, args]), { data: [], error: null }),\n' +
    '  }\n' +
    '}\n',
)
const PRAVA_U = js('export default async function zalozkyDochazky() { return ["dochazka", "muj-vydelek", "moje-zalohy"] }\n')
const AKCE_U = js('export async function potvrditMojiZalohu() {}\n')
// Volba firmy „sazby v čistém / v hrubém“ (20261205100000) — tady výchozí
// hrubá; čtení samo hlídá sazby-mzdy.test.mjs.
const SAZBY_U = js('export async function nactiSazbyJsou() { return "hruba" }\n')
const StrankaUctu = await nactiKomponentu('app/[rozsah]/dochazka/ucet/stranka.tsx', [
  ['next/navigation', NAVIGACE],
  ['next/link', ODKAZ],
  ['@/lib/authz', AUTHZ_U],
  ['@/lib/firma', FIRMA_U],
  ['@/lib/provozni-den', PROVOZNI_DEN_U],
  ['@/lib/supabase/dotaz', DOTAZ_U],
  ['@/lib/supabase/server', SERVER_U],
  ['../zalozky-prava', PRAVA_U],
  ['../zalohy/akce', AKCE_U],
  ['../nacti-sazby', SAZBY_U],
  ['../nacti-prevody', js('export async function nactiPrevody() { return new Map() }\n')],
])
async function strankaUctu(rezim, mesic) {
  globalThis.__db = { rpc: [] }
  const html = renderToStaticMarkup(await StrankaUctu({ rozsah: 'cerna-perla', rezim, mesicParam: mesic }))
  return { html, mesic: globalThis.__db.rpc.find((r) => r[0] === 'muj_pracovni_ucet')?.[1]?.p_mesic }
}
ma('Moje zálohy: příští měsíc (leden) z adresy se načte', (await strankaUctu('zalohy', '2027-01')).mesic, '2027-01-01')
ma('Moje zálohy: o dva dopředu (únor) → běžící', (await strankaUctu('zalohy', '2027-02')).mesic, '2026-12-01')
ma('Můj výdělek: příští měsíc pořád ne → běžící', (await strankaUctu('vydelek', '2027-01')).mesic, '2026-12-01')
const zalTed = await strankaUctu('zalohy')
ma('Moje zálohy v běžícím měsíci: šipka na leden je',
  /href="\/cerna-perla\/dochazka\/moje-zalohy\?mesic=2027-01"/.test(zalTed.html), true)
ma('Moje zálohy v lednu: šipka dál (únor) není', /mesic=2027-02/.test((await strankaUctu('zalohy', '2027-01')).html), false)
ma('Moje zálohy v lednu: popis „příští měsíc", ne běžící ani uzavřený',
  text((await strankaUctu('zalohy', '2027-01')).html).includes('příští měsíc — zálohy, které k němu už patří'), true)
ma('Můj výdělek v běžícím měsíci: šipka dopředu není', /Následující měsíc/.test((await strankaUctu('vydelek')).html), false)

/* ======================================================================
   7. VÝDĚLKY → PO DNECH
   ====================================================================== */
console.log('\n== 7. Po dnech ==')
const PoDnech = await nactiKomponentu('app/[rozsah]/dochazka/vydelky/po-dnech.tsx', [['next/link', ODKAZ]])
const hDny = renderToStaticMarkup(createElement(PoDnech, {
  mesic: '2026-11-01',
  radky: [
    { den: '2026-11-20', lidi: 1, odpracovano_minut: 480, mzdy_haleru: 160000, bez_sazby_lidi: 0, zalohy_haleru: 0, zaloh: 0, zaloh_nepotvrzenych: 0 },
    { den: '2026-12-02', lidi: 0, odpracovano_minut: 0, mzdy_haleru: null, bez_sazby_lidi: 0, zalohy_haleru: 50000, zaloh: 1, zaloh_nepotvrzenych: 1 },
  ],
}))
const radekDne = (den) => hDny.match(new RegExp(`<tr data-den="${den}">[\\s\\S]*?</tr>`))?.[0] ?? ''
ma('2. 12. v listopadu: „vyplaceno v jiném měsíci"', text(radekDne('2026-12-02')).includes('vyplaceno v jiném měsíci'), true)
ma('20. 11.: bez poznámky (a řádek se vykreslil)',
  radekDne('2026-11-20').length > 0 && !text(radekDne('2026-11-20')).includes('vyplaceno v jiném měsíci'), true)
// Karta pro telefon (tam se poznámka u dnů kreslí taky) i patička
// tabulky. Den „celkem" není den — bez podmínky by z něj byl „jiný měsíc".
const kartaCelkem = hDny.match(/<li[^>]*data-den="celkem"[^>]*>[\s\S]*?<\/li>/)?.[0] ?? ''
ma('Celkem poznámku nemá (karta i patička; karta se vykreslila)',
  kartaCelkem.includes('Celkem') && !kartaCelkem.includes('vyplaceno v jiném měsíci')
    && !(hDny.match(/<tfoot>[\s\S]*?<\/tfoot>/)?.[0] ?? '').includes('vyplaceno v jiném měsíci'), true)

/* ======================================================================
   8. UPOZORNĚNÍ A KARTA K POTVRZENÍ
   ====================================================================== */
console.log('\n== 8. Upozornění a karta ==')
const bezMezer = (s) => s.replace(/[  ]/g, ' ')
zkus('upozornění: záloha za listopad vyplacená 2. 12. — „Počítá se za listopad 2026."',
  () => bezMezer(popisZalohy('zaloha.vyplacena', { castka_haleru: 50000, den: '2026-12-02', mesic: '2026-11-01' }))
    .startsWith('500 Kč (středa 2. 12.). Počítá se za listopad 2026. Potvrďte v Docházce'), true)
zkus('… běžná (stejný měsíc): věta beze změny',
  () => bezMezer(popisZalohy('zaloha.vyplacena', { castka_haleru: 50000, den: '2026-12-02', mesic: '2026-12-01' }))
    .startsWith('500 Kč (středa 2. 12.). Potvrďte v Docházce'), true)
zkus('… staré upozornění bez měsíce: beze změny',
  () => bezMezer(popisZalohy('zaloha.vyplacena', { castka_haleru: 50000, den: '2026-12-02' }))
    .startsWith('500 Kč (středa 2. 12.). Potvrďte v Docházce'), true)

const Karta = await nactiKomponentu('app/[rozsah]/dochazka/zalohy-k-potvrzeni.tsx', [['next/link', ODKAZ]])
const karta = (mesic) => text(renderToStaticMarkup(createElement(Karta, {
  rozsah: 'cerna-perla', akce: async () => {},
  zalohy: [{ id: 'z1', castka_haleru: 50000, business_date: '2026-12-02', vyplaceno_kdy: '2026-12-02T10:00:00Z',
    vydal: null, pobocka: 'Černá Perla', ...(mesic === undefined ? {} : { mesic }) }],
})))
ma('karta k potvrzení: za listopad → „Počítá se za listopad 2026."', karta('2026-11-01').includes('Počítá se za listopad 2026.'), true)
ma('… za prosinec nic', karta('2026-12-01').includes('Počítá se'), false)
ma('… bez klíče (nenasazeno) nic a karta se vykreslí', `${karta(undefined).includes('Počítá se')} / ${karta(undefined).includes('500')}`, 'false / true')

/* ======================================================================
   9. KONTRAKT S MIGRACÍ 20261203100000
   ====================================================================== */
console.log('\n== 9. Kontrakt s migrací ==')
const migrace = fs.readFileSync(new URL('supabase/migrations/20261203100000_zalohy_mesic.sql', KOREN), 'utf8')
const jmena = (seznam) => seznam.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean)
const parametry = (fn) => jmena(migrace.match(new RegExp(`create (?:or replace )?function public\\.${fn}\\(([^)]*)\\)`))?.[1] ?? '').join(',')

ma('vyplatit_zalohu: parametry = klíče, které aplikace posílá s měsícem', parametry('vyplatit_zalohu'), klice(listopad))
ma('zmenit_mesic_zalohy: parametry = klíče, které aplikace posílá',
  parametry('zmenit_mesic_zalohy'), Object.keys(zm.rpc[0]?.[1] ?? {}).join(','))
const vystup = (fn) =>
  jmena(migrace.match(new RegExp(`create function public\\.${fn}\\([^)]*\\)\\s*returns table \\(([^)]*)\\)`))?.[1] ?? '')
ma('zalohy_pobocky vrací mesic (podle něj sloupec a tlačítko)', vystup('zalohy_pobocky').includes('mesic'), true)
ma('… a všechny sloupce, které čte stránka (typ Zaloha)',
  ['id', 'employee_id', 'jmeno', 'branch_id', 'castka_haleru', 'business_date', 'stav', 'poznamka',
    'storno_duvod', 'vyplaceno_kdy', 'potvrzeno_kdy', 'potvrzeno_jak', 'mesic'].every((s) => vystup('zalohy_pobocky').includes(s)), true)
ma('moje_nepotvrzene_zalohy vrací mesic (karta k potvrzení)', vystup('moje_nepotvrzene_zalohy').includes('mesic'), true)
ma('upozornění zaloha.vyplacena nese mesic (věta „Počítá se za…")',
  /'zaloha\.vyplacena',\s*jsonb_build_object\([^;]*'mesic', v_mesic/.test(migrace), true)

console.log(`\n${chyb === 0 ? 'VŠECHNO PROŠLO' : `CHYB: ${chyb}`}`)
if (chyb > 0) process.exit(1)
