/**
 * Záloha na kartě zaměstnance (3. 12. 2026, migrace 20261209100000).
 *
 * Zadání majitele: „přidej na kartu zaměstnance možnost vyplatit zálohu.
 * možnost přidej jen pro majitele/ku. dále do tohoto okna stejné okénko
 * vyplaceno na záloháh."
 *
 * Databázovou stranu (kdo nabídku dostane, kdo zapíše, že okénko dává
 * totéž co Zálohy i Výdělky) hlídá scénář krok146. Tady jde o aplikaci:
 *
 *   1. pomůcky v lib/zalohy-mesic.ts — co se do měsíce počítá a kdy se
 *      smí říct počet,
 *   2. serverová akce vyplatitZalohuZKarty: majitel první, pobočka jen
 *      z těch, které vidí, měsíc povinný, žádná náhradní cesta,
 *   3. stránka člověka: „Vyplatit zálohu" jen majiteli, okénko jen
 *      s penězi a s TOU SAMOU částkou jako osobní karta,
 *   4. formulář: pevný člověk, pobočka a měsíc předvybrané, nebo
 *      k vybrání — nikdy potichu jiné,
 *   5. kontrakt s migrací — jména parametrů, sloupců a granty.
 *
 *   node scripts/zaloha-karta.test.mjs
 *
 * Mzdy a zálohy se nikdy neposílají do jazykového modelu (pravidlo 8);
 * tady se nic nikam neposílá, všechno je podstrčené.
 */

import fs from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { konecMesice, souhrnZaloh, zalohyZaMesic } from '../lib/zalohy-mesic.ts'
import { nactiKomponentu, nactiModul } from './vykreslit.mjs'

let chyb = 0
const nb = (s) => (typeof s === 'string' ? s.replace(/ /g, ' ') : s)
const ma = (popis, sk, ce) => {
  sk = nb(sk)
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
  nb(html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()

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

/* ======================================================================
   1. POMŮCKY
   ====================================================================== */
console.log('\n== 1. Pomůcky ==')

ma('konecMesice: prosinec má 31', konecMesice('2026-12-01'), '2026-12-31')
ma('konecMesice: únor přestupného roku 29', konecMesice('2028-02-01'), '2028-02-29')

const Z = (o) => ({ employee_id: 'e1', castka_haleru: 30000, business_date: '2026-12-02', stav: 'potvrzena', ...o })
const SEZNAM = [
  Z({ mesic: '2026-12-01' }),
  Z({ mesic: '2026-12-01', castka_haleru: 20000, stav: 'nepotvrzena' }),
  // Vyplacená v prosinci, patří k listopadu.
  Z({ mesic: '2026-11-01', castka_haleru: 70000 }),
  // Stornovaná se nepočítá nikam.
  Z({ mesic: '2026-12-01', castka_haleru: 90000, stav: 'stornovana' }),
  // Vyplacená v listopadu, patří k prosinci.
  Z({ mesic: '2026-12-01', business_date: '2026-11-30', castka_haleru: 10000 }),
]
ma('do prosince patří tři: ne stornovaná, ne listopadová, ale ta vyplacená v listopadu ano',
  zalohyZaMesic(SEZNAM, '2026-12-01').map((z) => z.castka_haleru).join(','), '30000,20000,10000')
ma('souhrn: počet a kolik čeká na potvrzení, když součet SEDÍ s částkou karty',
  JSON.stringify(souhrnZaloh(SEZNAM, '2026-12-01', 60000)), '{"pocet":3,"nepotvrzenych":1}')
ma('… když nesedí (část poboček nevidí): počet se neřekne', souhrnZaloh(SEZNAM, '2026-12-01', 80000), null)
ma('… žádná záloha a 0 Kč: počet 0', JSON.stringify(souhrnZaloh([], '2026-12-01', 0)), '{"pocet":0,"nepotvrzenych":0}')

const strankaZaloh = fs.readFileSync(new URL('app/[rozsah]/dochazka/zalohy/page.tsx', KOREN), 'utf8')
ma('obrazovka Zálohy sčítá měsíc TOUTÉŽ funkcí',
  /const zaTenhle = zalohyZaMesic\(zalohy, mesic\)/.test(strankaZaloh), true)

/* ======================================================================
   2. SERVEROVÁ AKCE
   ====================================================================== */
console.log('\n== 2. Serverová akce: jen majitel ==')

globalThis.__akce = null
const CACHE_A = js('export function revalidatePath(c, t) { globalThis.__akce.cesty.push(t ? c + "|" + t : c) }')
const AUTHZ_A = js('export async function getContext() { return globalThis.__akce.ctx }\n')
const FIRMA_A = js(
  'export async function getCurrentTenantId() { return "t1" }\n' +
    'export async function zkusPristup(t, pravo) { return { stav: "ok", ctx: {}, scope: { branchId: "b1" } } }\n' +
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

const KLIC = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b'
const POBOCKY = [{ id: 'b1', name: 'Alfa' }, { id: 'b2', name: 'Beta' }]
const MAJITEL = { jeMajitel: true, branches: POBOCKY }
const POLE = {
  zamestnanec: 'e1', castka: '500', poznamka: 'u baru', klic: KLIC,
  pobocka: 'b2', mesic: '2026-11-01', mesic_vychozi: '2026-12-01',
}
const ZAPSANO = () => ({ data: [{ zaloha: 'z-nova', varovani: null, opakovane: false }], error: null })

async function vyplatit(zmena = {}, { ctx = MAJITEL, odpoved = ZAPSANO } = {}) {
  globalThis.__akce = { ctx, odpoved, rpc: [], push: [], cesty: [] }
  const fd = new FormData()
  for (const [k, v] of Object.entries({ rozsah: 'firma', ...POLE, ...zmena })) if (v !== undefined) fd.set(k, v)
  return { stav: await akce.vyplatitZalohuZKarty({ stav: 'nic' }, fd), ...globalThis.__akce }
}

const ok = await vyplatit()
ma('majitel: jedno volání vyplatit_zalohu_z_karty se vším, co formulář nese',
  JSON.stringify(ok.rpc),
  JSON.stringify([['vyplatit_zalohu_z_karty', {
    p_tenant: 't1', p_employee: 'e1', p_castka: 50000, p_poznamka: 'u baru',
    p_branch: 'b2', p_klic: KLIC, p_mesic: '2026-11-01',
  }]]))
ma('… hotovo, komu a že se počítá za listopad',
  `${ok.stav.stav} / ${ok.stav.komu} / ${ok.stav.castka} / ${ok.stav.zaMesic}`, 'hotovo / Radek / 500 / listopad 2026')
ma('… příjemci odejde upozornění', JSON.stringify(ok.push), '[[{"typ":"zaloha","id":"z-nova"},"t1"]]')
ma('… a obnoví se celá aplikace (karta, Výdělky, Zálohy)', ok.cesty.join(','), '/|layout')

for (const [kdo, ctx] of [
  ['ředitel se všemi právy, ale NE majitel', { jeMajitel: false, branches: POBOCKY }],
  ['nepřihlášený (žádný kontext)', null],
]) {
  const r = await vyplatit({}, { ctx })
  ma(`${kdo}: databáze se VŮBEC nezeptá`, r.rpc.length, 0)
  ma(`… ${kdo}: „smí jen majitel"`, r.stav.text, 'Vyplatit zálohu z karty zaměstnance smí jen majitel.')
}

const cizi = await vyplatit({ pobocka: 'b-cizi' })
ma('pobočka, kterou majitel nevidí: chyba a žádný dotaz',
  `${cizi.stav.text} / ${cizi.rpc.length}`, 'Vyberte pobočku, na které zálohu vydáváte. / 0')
const bezPobocky = await vyplatit({ pobocka: undefined })
ma('bez pobočky: totéž', `${bezPobocky.stav.text} / ${bezPobocky.rpc.length}`, 'Vyberte pobočku, na které zálohu vydáváte. / 0')
const bezMesice = await vyplatit({ mesic: '' })
ma('bez měsíce: chyba a žádný dotaz (nic se nezapíše za měsíc výplaty potichu)',
  `${bezMesice.stav.text} / ${bezMesice.rpc.length}`, 'Vyberte měsíc, ke kterému záloha patří. / 0')
const preklep = await vyplatit({ castka: '5oo' })
ma('překlep v částce: chyba, žádný dotaz a pole se vrátí i s pobočkou a měsícem',
  `${/kladné číslo/.test(preklep.stav.text)} / ${preklep.rpc.length} / ${preklep.stav.hodnoty?.pobocka} / ${preklep.stav.hodnoty?.mesic}`,
  'true / 0 / b2 / 2026-11-01')

const nenasazeno = await vyplatit({}, { odpoved: () => ({ data: null, error: { code: 'PGRST202', message: 'x' } }) })
ma('nenasazená databáze: JEN jedno volání, žádná náhrada přes vyplatit_zalohu (ta majitele nehlídá)',
  nenasazeno.rpc.map((r) => r[0]).join(','), 'vyplatit_zalohu_z_karty')
ma('… a srozumitelná věta', /čeká na nasazení databáze/.test(nenasazeno.stav.text ?? ''), true)

const odmitla = await vyplatit({}, { odpoved: () => ({ data: null, error: { code: '42501', message: 'Tenhle člověk má zálohy pozastavené.' } }) })
ma('hláška databáze projde beze změny a bez upozornění příjemci',
  `${odmitla.stav.text} / ${odmitla.push.length}`, 'Tenhle člověk má zálohy pozastavené. / 0')

const podruhe = await vyplatit({}, { odpoved: () => ({ data: [{ zaloha: 'z-nova', varovani: null, opakovane: true }], error: null }) })
ma('totéž odeslání podruhé: řekne se to a upozornění podruhé neodejde',
  `${podruhe.stav.opakovane} / ${podruhe.push.length}`, 'true / 0')

/* ======================================================================
   3. STRÁNKA ČLOVĚKA
   ====================================================================== */
console.log('\n== 3. Karta zaměstnance ==')

globalThis.__s = null
const FIRMA = js(
  'export async function getCurrentTenantId() { return "t1" }\n' +
    'export async function zkusPristup() { return { stav: "ok", ctx: globalThis.__s.ctx, scope: globalThis.__s.scope } }\n',
)
const AUTHZ = js('export async function hasAccess(t, pravo) { return globalThis.__s.prava.includes(pravo) }\n')
const PROVOZNI_DEN = js('export async function provozniDen() { return "2026-12-03" }\n')
const DOTAZ = js(
  'export class DotazSelhal extends Error { constructor(p, c) { super("Dotaz " + p + " selhal: " + c.message) } }\n' +
    'export function funkceNeexistuje(c) { return c?.code === "PGRST202" || c?.code === "42883" }\n',
)
const SERVER = js(
  'export async function getServerSupabase() {\n' +
    '  return { rpc: async (jmeno, args) => { globalThis.__s.rpc.push([jmeno, args]); return globalThis.__s.odpovedi[jmeno] ?? { data: [], error: null } } }\n' +
    '}\n',
)
const DRAWER = js('export default function Drawer() { return null }\n')
/** `./akce` je v úsecích i ve formuláři záloh — jedna náhrada pro oba. */
const AKCE = js(
  'export async function upravitUsek() {}\nexport async function stornovatUsek() {}\nexport async function vyplatitZalohu() {}\nexport async function nacistOdpis() { return { stav: "nic" } }\n',
)
const AKCE_KARTY = js('export async function vyplatitZalohuZKarty() {}\n')
const Stranka = await nactiKomponentu('app/[rozsah]/dochazka/clovek/[id]/page.tsx', [
  ['next/link', ODKAZ],
  ['next/navigation', NAVIGACE],
  ['react-dom', import.meta.resolve('react-dom')],
  ['@/components/ui/Drawer', DRAWER],
  ['./akce', AKCE],
  ['../zalohy/akce', AKCE_KARTY],
  ['@/lib/authz', AUTHZ],
  ['@/lib/firma', FIRMA],
  ['@/lib/provozni-den', PROVOZNI_DEN],
  ['@/lib/supabase/dotaz', DOTAZ],
  ['@/lib/supabase/server', SERVER],
  ['../../zalozky-prava', js('export default async function z() { return ["dochazka", "lide"] }\n')],
  ['../../nacti-sazby', js('export async function nactiSazbyJsou() { return "cista" }\n')],
  ['../../nacti-prevody', js('export async function nactiPrevody() { return new Map() }\n')],
])

const ID = '11111111-2222-4333-8444-555555555555'
const KARTA = {
  employee_id: ID, vlastni: false, uvazek: 'dpp',
  odpracovano_minut: 480, vydelano_haleru: 200000, sazba_chybi: false,
  plan_minut: 0, plan_haleru: 0, plan_sazba_chybi: false, plan_smen: 0,
  zalohy_haleru: 80000, zobrazeni: 'odecitat',
}
const ZALOHY = [
  { employee_id: ID, castka_haleru: 50000, business_date: '2026-12-02', stav: 'nepotvrzena', mesic: '2026-12-01' },
  { employee_id: ID, castka_haleru: 30000, business_date: '2026-12-01', stav: 'potvrzena', mesic: '2026-12-01' },
  // Jiný člověk a listopad — do okénka nepatří.
  { employee_id: 'jiny', castka_haleru: 990000, business_date: '2026-12-01', stav: 'potvrzena', mesic: '2026-12-01' },
  { employee_id: ID, castka_haleru: 70000, business_date: '2026-12-01', stav: 'potvrzena', mesic: '2026-11-01' },
]
const MISTA = [
  { branch_id: 'b1', pobocka: 'Alfa', domovska: true, den: '2026-12-03', pozastaveno: false },
  { branch_id: 'b2', pobocka: 'Beta', domovska: false, den: '2026-12-03', pozastaveno: false },
]
const USEK_PRAZDNO = []

async function stranka({
  majitel = true,
  prava = ['payroll.read'],
  karta = { data: [KARTA], error: null },
  zalohy = { data: ZALOHY, error: null },
  mista = { data: MISTA, error: null },
  scope = { level: 'tenant', branchId: null },
  mesic = '2026-12',
} = {}) {
  globalThis.__s = {
    ctx: { jeMajitel: majitel, branches: POBOCKY },
    scope,
    prava,
    rpc: [],
    odpovedi: {
      dochazka_clovek: { data: [{ full_name: 'Karel Vzorový', branch_id: 'b1', je_sam: false }], error: null },
      useky_cloveka: { data: USEK_PRAZDNO, error: null },
      mzdova_karta: karta,
      zalohy_pobocky: zalohy,
      vyplaceni_na_karte: mista,
    },
  }
  let html = ''
  let chyba = null
  try {
    html = nb(renderToStaticMarkup(
      await Stranka({ params: Promise.resolve({ rozsah: 'firma', id: ID }), searchParams: Promise.resolve({ mesic }) }),
    ))
  } catch (e) {
    chyba = e
  }
  return { html, chyba, rpc: globalThis.__s.rpc }
}
/** Okénko „Vyplaceno na zálohách" jako text, nebo prázdno. */
const okenko = (html) => {
  const m = [...html.matchAll(/<article class="ds-kpi">[\s\S]*?<\/article>/g)].map((x) => x[0])
  return text(m.find((x) => x.includes('Vyplaceno na zálohách')) ?? '')
}
/** Osobní karta „Měsíc v číslech“ (jeden <section> bez vnořených). */
const osobniKarta = (html) =>
  html.match(/<section[^>]*data-karta="mesic-v-cislech"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? ''
const formular = (html) => html.match(/<details class="ds-uc-vyplata"[\s\S]*?<\/details>/)?.[0] ?? ''

const k = await stranka()
ma('stránka majitele se vykreslila bez chyby', String(k.chyba), 'null')
ma('okénko: 800 Kč, 2 zálohy za prosinec, 1 čeká (jen tenhle člověk a tenhle měsíc)',
  okenko(k.html), 'Vyplaceno na zálohách 800 Kč 2 zálohy za prosinec 1 čeká na potvrzení')
ma('… a osobní karta na téže stránce ukazuje tutéž částku záloh',
  /Zálohy\D{0,40}800 Kč/.test(text(osobniKarta(k.html))), true)
ma('zálohy se čtou za celý zobrazený měsíc a všechny pobočky, jako obrazovka Zálohy',
  JSON.stringify(k.rpc.find((r) => r[0] === 'zalohy_pobocky')?.[1]),
  JSON.stringify({ p_tenant: 't1', p_od: '2026-12-01', p_do: '2026-12-31', p_branch: null }))
ma('majitel: nabídka se čte pro TUHLE firmu a TOHOHLE člověka',
  JSON.stringify(k.rpc.find((r) => r[0] === 'vyplaceni_na_karte')?.[1]), JSON.stringify({ p_tenant: 't1', p_employee: ID }))
ma('majitel: „Vyplatit zálohu" na stránce je', text(formular(k.html)).startsWith('Vyplatit zálohu'), true)

const reditel = await stranka({ majitel: false, prava: ['payroll.read', 'payroll.manage', 'advances.manage', 'attendance.manage'] })
ma('ředitel se všemi právy, ale NE majitel: tlačítko není', `${String(reditel.chyba)} / ${reditel.html.includes('Vyplatit zálohu')}`, 'null / false')
ma('… a na nabídku se databáze ani nezeptá', reditel.rpc.some((r) => r[0] === 'vyplaceni_na_karte'), false)
ma('… okénko s penězi vidí dál', okenko(reditel.html).startsWith('Vyplaceno na zálohách 800 Kč'), true)

const bezPenez = await stranka({ majitel: false, prava: [] })
ma('bez payroll.read: žádné okénko, žádný dotaz na zálohy ani koruny',
  `${okenko(bezPenez.html)} / ${bezPenez.rpc.some((r) => r[0] === 'zalohy_pobocky')} / ${bezPenez.html.includes('Kč')}`,
  ' / false / false')

const skryte = await stranka({ karta: { data: [{ ...KARTA, zalohy_haleru: null, vlastni: true, zobrazeni: 'neukazovat' }], error: null } })
ma('databáze zálohy neukazuje (NULL): okénko se nekreslí, ne „0 Kč"',
  `${String(skryte.chyba)} / ${okenko(skryte.html)}`, 'null / ')

const castecne = await stranka({ zalohy: { data: ZALOHY.slice(0, 1), error: null } })
ma('kdo část záloh nevidí: celá částka bez počtu, s vysvětlením',
  okenko(castecne.html), 'Vyplaceno na zálohách 800 Kč za prosinec, i z poboček, kam zálohy nevidíte')
const nula = await stranka({ karta: { data: [{ ...KARTA, zalohy_haleru: 0 }], error: null }, zalohy: { data: [], error: null } })
ma('žádná záloha: 0 Kč a „za prosinec žádná záloha"', okenko(nula.html), 'Vyplaceno na zálohách 0 Kč za prosinec žádná záloha')

const pred = await stranka({ mista: { data: null, error: { code: 'PGRST202', message: 'x' } } })
ma('před nasazením migrace: stránka běží, okénko je, tlačítko ne',
  `${String(pred.chyba)} / ${okenko(pred.html)} / ${pred.html.includes('Vyplatit zálohu')}`, 'null / Vyplaceno na zálohách 800 Kč 2 zálohy za prosinec 1 čeká na potvrzení / false')
const spatne = await stranka({ mista: { data: null, error: { code: '42501', message: 'permission denied' } } })
ma('jiná chyba nabídky se NEZAMETE', /vyplacení z karty/.test(spatne.chyba?.message ?? ''), true)
const spatneZ = await stranka({ zalohy: { data: null, error: { code: '42501', message: 'permission denied' } } })
ma('jiná chyba záloh taky ne', /zálohy člověka/.test(spatneZ.chyba?.message ?? ''), true)

const nikde = await stranka({ mista: { data: [], error: null } })
ma('databáze nenabídne nic: nic se nekreslí', nikde.html.includes('Vyplatit zálohu'), false)
const pozastaveny = await stranka({ mista: { data: MISTA.map((m) => ({ ...m, pozastaveno: true })), error: null } })
ma('pozastavené zálohy: místo formuláře věta a odkaz do Záloh',
  `${formular(pozastaveny.html) === ''} / ${text(pozastaveny.html).includes('Zálohy jsou pozastavené.')} / ${pozastaveny.html.includes('href="/firma/dochazka/zalohy"')}`,
  'true / true / true')

/* ======================================================================
   4. FORMULÁŘ NA KARTĚ
   ====================================================================== */
console.log('\n== 4. Formulář na kartě ==')

const pole = (html, jmeno) => html.match(new RegExp(`<select[^>]*name="${jmeno}"[\\s\\S]*?</select>`))?.[0] ?? ''
const vybrane = (s) => s.match(/<option value="([^"]*)" selected=""/)?.[1] ?? null
const moznosti = (s) => [...s.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]).join(',')

const f = formular(k.html)
ma('výřez formuláře není prázdný', f.length > 500, true)
ma('člověk je daný (skryté pole), nabídka „Komu" tam není',
  `${f.includes(`<input type="hidden" name="zamestnanec" value="${ID}"/>`)} / ${pole(f, 'zamestnanec')}`, 'true / ')
ma('číslo odeslání (ochrana proti dvojímu zápisu) je UUID',
  /name="klic" value="[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}"/.test(f), true)
ma('pobočky z nabídky, předvybraná domovská', `${moznosti(pole(f, 'pobocka'))} / ${vybrane(pole(f, 'pobocka'))}`, 'b1,b2 / b1')
ma('měsíc: předvybraný zobrazený prosinec', vybrane(pole(f, 'mesic')), '2026-12-01')

const listopad = formular((await stranka({ mesic: '2026-11' })).html)
ma('na listopadu je předvybraný listopad', vybrane(pole(listopad, 'mesic')), '2026-11-01')
const zari = formular((await stranka({ mesic: '2026-09' })).html)
ma('na září (mimo nabídku) není předvybrané NIC a měsíc je povinný — ne potichu prosinec',
  `${vybrane(pole(zari, 'mesic'))} / ${moznosti(pole(zari, 'mesic'))} / ${/<select[^>]*required=""/.test(pole(zari, 'mesic'))}`,
  ' / ,2026-11-01,2026-12-01,2027-01-01 / true')

const naBete = formular((await stranka({ scope: { level: 'branch', branchId: 'b2' } })).html)
ma('na adrese pobočky Beta je předvybraná Beta', vybrane(pole(naBete, 'pobocka')), 'b2')
const bezDomova = formular((await stranka({ mista: { data: MISTA.map((m) => ({ ...m, domovska: false })), error: null } })).html)
ma('člověk bez domovské pobočky: pobočka se musí vybrat',
  `${vybrane(pole(bezDomova, 'pobocka'))} / ${/<select[^>]*required=""/.test(pole(bezDomova, 'pobocka'))}`, ' / true')
const jedina = formular((await stranka({ mista: { data: [{ ...MISTA[1] }], error: null } })).html)
ma('jediná pobočka se předvybere sama', vybrane(pole(jedina, 'pobocka')), 'b2')

/*
  Kam formulář na kartě posílá. Náhrada formuláře zapíše, co dostala —
  ve vykresleném HTML serverová akce vidět není.
*/
globalThis.__props = null
const zapisovac = js('export default function F(p) { globalThis.__props = p; return null }\n')
const moduly = await nactiModul('app/[rozsah]/dochazka/clovek/zalohy-cloveka.tsx', [
  ['next/link', ODKAZ],
  ['../zalohy/akce', AKCE_KARTY],
  ['../zalohy/formular', zapisovac],
])
renderToStaticMarkup(createElement(moduly.VyplatitZCloveka, {
  rozsah: 'firma', osoba: { id: ID, jmeno: 'Karel' }, mesic: '2026-12-01', mista: MISTA, pobockaAdresy: null,
}))
zkus('formulář na kartě posílá na akci JEN pro majitele', () => globalThis.__props.akce.name, 'vyplatitZalohuZKarty')
const zdrojFormulare = fs.readFileSync(new URL('app/[rozsah]/dochazka/zalohy/formular.tsx', KOREN), 'utf8')
ma('… a formulář dostanou akci opravdu použije (Zálohy mají výchozí vyplatitZalohu)',
  /odeslatZalohu\(zapsat, predchozi, formData\)/.test(zdrojFormulare) && /akce: zapsat = vyplatitZalohu,/.test(zdrojFormulare), true)

const form = await nactiModul('app/[rozsah]/dochazka/zalohy/formular.tsx', [['./akce', AKCE]])
const fdVypadek = new FormData()
for (const [n, v] of Object.entries(POLE)) fdVypadek.set(n, v)
const vypadek = await form.odeslatZalohu(async () => { throw new TypeError('Failed to fetch') }, { stav: 'nic' }, fdVypadek)
ma('výpadek spojení: vrátí se i zvolená pobočka a číslo odeslání zůstává',
  `${vypadek.stav.hodnoty?.pobocka} / ${vypadek.noveCislo}`, 'b2 / false')

/* ======================================================================
   5. KONTRAKT S MIGRACÍ
   ====================================================================== */
console.log('\n== 5. Kontrakt s migrací ==')

const migrace = fs.readFileSync(new URL('supabase/migrations/20261209100000_zaloha_z_karty.sql', KOREN), 'utf8').replace(/\r\n/g, '\n')
const hlavicka = (jmeno) => migrace.match(new RegExp(`create function public\\.${jmeno}\\(([\\s\\S]*?)\\)\\nreturns table \\(([\\s\\S]*?)\\n\\)`))
const jmena = (s) => [...(s ?? '').matchAll(/^\s*(\w+)\s+\w+/gm)].map((m) => m[1]).join(',')
const vyplata = hlavicka('vyplatit_zalohu_z_karty')
zkus('výplata: aplikace posílá přesně parametry funkce',
  () => jmena(vyplata[1]).split(',').sort().join(','), Object.keys(ok.rpc[0][1]).sort().join(','))
zkus('nabídka: sloupce funkce jsou ty, které karta čte',
  () => jmena(migrace.match(/create function public\.vyplaceni_na_karte\([^)]*\)\nreturns table \(([\s\S]*?)\n\)/)[1]),
  Object.keys(MISTA[0]).join(','))
/*
  Výchozí práva Supabase dávají nové funkci execute i pro anon; PGlite
  ani CI je nemají, proto se granty hlídají i textem.
*/
for (const fce of ['vyplaceni_na_karte(uuid, uuid)', 'vyplatit_zalohu_z_karty(uuid, uuid, integer, text, uuid, uuid, date)']) {
  const e = fce.replace(/[()]/g, '\\$&')
  ma(`${fce.split('(')[0]}: anon ani public nesmí, přihlášený smí`,
    new RegExp(`revoke all on function public\\.${e}\\s+from public, anon;`).test(migrace) &&
      new RegExp(`grant execute on function public\\.${e}\\s+to authenticated;`).test(migrace), true)
}

console.log(chyb === 0 ? '\nVŠECHNO PROŠLO' : `\nCHYB: ${chyb}`)
process.exit(chyb === 0 ? 0 : 1)
