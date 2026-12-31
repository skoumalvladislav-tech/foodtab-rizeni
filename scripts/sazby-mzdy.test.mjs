/**
 * Hodinové sazby v čistém, nebo v hrubém — volba firmy (1. 12. 2026,
 * migrace 20261205100000_sazby_v_cistem.sql).
 *
 * Zadání Šéfíka: „taxy u zaměstnanců jsou v čistém, oprav to“ → volba
 * ve firmě (Nastavení → Firma), jeho firma v čistém.
 *
 * Databázovou stranu (kdo smí přepnout, audit, granty) hlídá scénář
 * krok143; co se z volby dopočítá (hrubá z čisté) mzdova-karta.test.mjs;
 * nápisy na stránkách ucet, vydelky a dochazka-cloveka. Tady:
 *
 *   1. lib/sazby-mzdy.ts — hodnota z databáze a slova,
 *   2. čtení volby (nacti-sazby.ts) se SKUTEČNÝM lib/supabase/dotaz.ts:
 *      nenasazený sloupec = výchozí hrubá, jiná chyba padá,
 *   3. Nastavení → Firma: oddíl jen s nasazeným sloupcem, zaškrtnutá
 *      uložená volba, jiná chyba padá,
 *   4. akce ulozitSazby: právo, hodnota, průzor, kam vrací,
 *   5. migrace: co mění a co schválně ne.
 *
 *   node scripts/sazby-mzdy.test.mjs
 *
 * Mzdy se nikdy neposílají do jazykového modelu (pravidlo 8); tady se
 * nic nikam neposílá, databáze je podstrčená.
 */

import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'

import { VYCHOZI_SAZBY, coJsouCastky, naSazbyJsou, slovoMzdy } from '../lib/sazby-mzdy.ts'
import { adresaModulu, nactiKomponentu, nactiModul } from './vykreslit.mjs'

let chyb = 0
const ma = (popis, sk, ce) => {
  const ok = sk === ce
  if (!ok) chyb++
  console.log(`  ${ok ? 'OK   ' : 'CHYBA'} ${popis}${ok ? '' : ` → ${JSON.stringify(sk)} ≠ ${JSON.stringify(ce)}`}`)
}
/** Riziková kontrola: výjimka se počítá jako chyba TÉHLE kontroly, ne pád celé sady. */
const zkus = async (popis, fn, ce) => {
  let sk
  try {
    sk = await fn()
  } catch (e) {
    sk = `VÝJIMKA: ${e?.message ?? e}`
  }
  ma(popis, sk ?? null, ce)
}

const KOREN = new URL('..', import.meta.url)
const cti = (cesta) => fs.readFileSync(new URL(cesta, KOREN), 'utf8').replace(/\r\n/g, '\n')
const text = (html) =>
  html.replace(/<[^>]+>/g, ' ').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim()
const js = (kod) => 'data:text/javascript,' + encodeURIComponent(kod)

/* ----------------------------------------------------------------------
   Podstrčená databáze: řetěz from().select().eq()…, který si zapisuje
   kroky a na `await` vrátí odpověď podle tabulky a vybraných sloupců.
   ---------------------------------------------------------------------- */
function novaDatabaze({ odpoved = () => ({ data: null, error: null }), rpc = () => ({ data: null, error: null }) } = {}) {
  const db = { dotazy: [], rpc: [] }
  db.from = (tabulka) => {
    const zapis = { tabulka, kroky: [] }
    db.dotazy.push(zapis)
    const q = new Proxy({}, {
      get(_, k) {
        if (k === 'then') {
          const v = odpoved(zapis)
          return (ok, ne) => Promise.resolve(v).then(ok, ne)
        }
        return (...a) => {
          zapis.kroky.push([k, ...a])
          if (k === 'select') zapis.sloupce = a[0]
          return q
        }
      },
    })
    return q
  }
  db.rpcVolani = async (jmeno, args) => (db.rpc.push([jmeno, args]), rpc(jmeno, args))
  return db
}

const PRAZDNY = js('export {}\n')
const DOTAZ = adresaModulu('lib/supabase/dotaz.ts', [['server-only', PRAZDNY]])

/* ======================================================================
   1. lib/sazby-mzdy.ts
   ====================================================================== */
console.log('\n== 1. Hodnota z databáze a slova ==')

ma('výchozí je hrubá (dosavadní význam)', VYCHOZI_SAZBY, 'hruba')
ma('„cista“ → čistá', naSazbyJsou('cista'), 'cista')
ma('„hruba“ → hrubá', naSazbyJsou('hruba'), 'hruba')
ma('cokoli jiného (NULL, chybějící, jiná velikost, s diakritikou, číslo) → výchozí hrubá',
  [null, undefined, '', 'CISTA', 'čistá', ' cista', 1].map(naSazbyJsou).join(','), 'hruba,hruba,hruba,hruba,hruba,hruba,hruba')
ma('slova mzdy', `${slovoMzdy('cista')} / ${slovoMzdy('hruba')}`, 'čistá mzda / hrubá mzda')
ma('vysvětlivka v čistém: na ruku, daně a odvody platí firma navíc',
  Object.values(coJsouCastky('cista')).join(''),
  'Všechny částky jsou čistá mzda podle hodinových sazeb, orientačně — na ruku; daně a odvody k ní platí firma navíc.')
ma('vysvětlivka v hrubém: jako dosud',
  Object.values(coJsouCastky('hruba')).join(''), 'Všechny částky jsou hrubá mzda, orientačně — před daněmi a odvody.')
ma('lib/sazby-mzdy.ts nemá importy (načítají ho testy i node přímo)', /^\s*import\s/m.test(cti('lib/sazby-mzdy.ts')), false)

/* ======================================================================
   2. ČTENÍ VOLBY (nacti-sazby.ts) se skutečným dotaz.ts
   ====================================================================== */
console.log('\n== 2. Čtení volby z databáze ==')

const cteni = await nactiModul('app/[rozsah]/dochazka/nacti-sazby.ts', [['@/lib/supabase/dotaz', DOTAZ]])
const precti = async (vysledek) => {
  const db = novaDatabaze({ odpoved: () => vysledek })
  const sazby = await cteni.nactiSazbyJsou(db, 't1')
  return { sazby, db }
}

const zCiste = await precti({ data: { sazby_jsou: 'cista' }, error: null })
ma('řádek „cista“ → cista', zCiste.sazby, 'cista')
ma('ptá se tenant_settings: jen sazby_jsou, jen TÉHLE firmy, nejvýš jeden řádek',
  JSON.stringify(zCiste.db.dotazy.map((d) => [d.tabulka, ...d.kroky])),
  JSON.stringify([['tenant_settings', ['select', 'sazby_jsou'], ['eq', 'tenant_id', 't1'], ['maybeSingle']]]))
await zkus('řádek „hruba“ → hruba', async () => (await precti({ data: { sazby_jsou: 'hruba' }, error: null })).sazby, 'hruba')
await zkus('firma bez řádku nastavení → výchozí hrubá', async () => (await precti({ data: null, error: null })).sazby, 'hruba')
await zkus('nenasazená migrace (Postgres 42703) → výchozí hrubá, nic nespadne',
  async () => (await precti({ data: null, error: { code: '42703', message: 'column tenant_settings.sazby_jsou does not exist' } })).sazby, 'hruba')
await zkus('nenasazená migrace (PostgREST PGRST204) → výchozí hrubá',
  async () => (await precti({ data: null, error: { code: 'PGRST204', message: 'x' } })).sazby, 'hruba')
// Tichá výchozí hrubá u jiné chyby by firmě v čistém ukázala nižší
// čistou bez jediného slova — proto padá.
await zkus('jiná chyba (42501) se NEZAMETE — DotazSelhal „nastavení sazeb“', async () => {
  try {
    await precti({ data: null, error: { code: '42501', message: 'permission denied' } })
    return 'nespadlo'
  } catch (e) {
    return `${e.name} ${/nastavení sazeb/.test(e.message)} ${e.kod}`
  }
}, 'DotazSelhal true 42501')

/* ======================================================================
   3. NASTAVENÍ → FIRMA
   ====================================================================== */
console.log('\n== 3. Nastavení → Firma ==')

const NAVIGACE = js(
  'export function redirect(adresa) { throw Object.assign(new Error("NEXT_REDIRECT"), { adresa }) }\n' +
    'export function notFound() { throw new Error("NEXT_NOT_FOUND") }\n',
)
const FIRMA = js(
  'export async function getCurrentTenantId() { return globalThis.__f.tenant }\n' +
    'export async function zkusPristup(t, pravo, rozsah) {\n' +
    '  globalThis.__f.volani.push(["zkusPristup", t, pravo, rozsah]);\n' +
    '  return globalThis.__f.pristup;\n' +
    '}\n',
)
const PROVOZNI_DEN = js(
  'export async function provozniDen() { return "2026-12-01" }\n' +
    'export function posunDatum(d, n) { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }\n',
)
const SERVER = js(
  'export async function getServerSupabase() {\n' +
    '  const db = globalThis.__f.db;\n' +
    '  return { from: db.from, rpc: db.rpcVolani };\n' +
    '}\n',
)
const CACHE = js('export function revalidatePath(...a) { globalThis.__f.volani.push(["revalidatePath", ...a]) }\n')
// Serverové akce se ve stránce nevolají — jen se předají formulářům.
const AKCE_STUB = js(
  ['ulozitDulezitouZmenu', 'ulozitPrestavku', 'ulozitRanniEmail', 'ulozitSazby', 'ulozitZapomenutyOdchod']
    .map((n) => `export async function ${n}() {}\n`).join(''),
)

const StrankaFirmy = await nactiKomponentu('app/[rozsah]/nastaveni/firma/page.tsx', [
  ['next/navigation', NAVIGACE],
  ['@/lib/firma', FIRMA],
  ['@/lib/provozni-den', PROVOZNI_DEN],
  ['@/lib/supabase/dotaz', DOTAZ],
  ['@/lib/supabase/server', SERVER],
  ['./akce', AKCE_STUB],
])

const POBOCKY = { data: [{ id: 'B1', name: 'Černá Perla', ranni_email_komu: [] }], error: null }
/** Stránka s odpovědí na dotaz sazeb (ostatní dotazy: pobočka, prázdné nastavení). */
async function firma({ sazby = { data: { sazby_jsou: 'cista' }, error: null }, ulozeno, pristup = { stav: 'ok' } } = {}) {
  globalThis.__f = {
    tenant: 't1',
    pristup,
    volani: [],
    db: novaDatabaze({
      odpoved: (d) =>
        d.tabulka === 'branches' ? POBOCKY
        : d.tabulka === 'tenant_settings' && d.sloupce === 'sazby_jsou' ? sazby
        : { data: null, error: null },
    }),
  }
  let html = ''
  let chyba = null
  try {
    html = renderToStaticMarkup(await StrankaFirmy({
      params: Promise.resolve({ rozsah: 'cerna-perla' }),
      searchParams: Promise.resolve({ ulozeno }),
    }))
  } catch (e) {
    chyba = e
  }
  return { html, chyba, f: globalThis.__f }
}
/** Oddíl sazeb: od nadpisu „Hodinové sazby“ po konec jeho formuláře. */
const oddil = (html) => html.match(/<h2[^>]*id="sazby"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? ''
const zaskrtnuta = (html) =>
  [...oddil(html).matchAll(/<input[^>]*name="sazby_jsou"[^>]*>/g)]
    .filter((m) => /checked/.test(m[0]))
    .map((m) => m[0].match(/value="([^"]+)"/)?.[1])
    .join(',')

const fC = await firma()
ma('vyřezání oddílu uspělo (jinak by kontrola nad prázdným „prošla“)', oddil(fC.html).length > 200, true)
ma('nadpis „Hodinové sazby“, volby „V čistém (na ruku)“ a „V hrubém“',
  `${/Hodinové sazby/.test(oddil(fC.html))} ${text(oddil(fC.html)).includes('V čistém (na ruku)')} ${text(oddil(fC.html)).includes('V hrubém')}`,
  'true true true')
ma('uloženo „cista“: zaškrtnutá právě čistá', zaskrtnuta(fC.html), 'cista')
ma('oddíl řekne, že částky zůstávají stejné a Finance s tím zatím nepočítají',
  `${text(oddil(fC.html)).includes('samotné částky (hodiny × sazba) zůstávají stejné')} ${text(oddil(fC.html)).includes('Náklady na lidi ve Financích s tím zatím nepočítají')}`,
  'true true')
ma('formulář posílá rozsah (akce podle něj ověří právo)', /<input type="hidden" name="rozsah" value="cerna-perla"/.test(oddil(fC.html)), true)
ma('ptá se jen na sazby_jsou téhle firmy (jeden dotaz)',
  JSON.stringify(fC.f.db.dotazy.filter((d) => d.sloupce === 'sazby_jsou').map((d) => d.kroky)),
  JSON.stringify([[['select', 'sazby_jsou'], ['eq', 'tenant_id', 't1'], ['maybeSingle']]]))
ma('uloženo „hruba“: zaškrtnutá hrubá', zaskrtnuta((await firma({ sazby: { data: { sazby_jsou: 'hruba' }, error: null } })).html), 'hruba')
ma('bez řádku nastavení: zaškrtnutá výchozí hrubá', zaskrtnuta((await firma({ sazby: { data: null, error: null } })).html), 'hruba')

const fBez = await firma({ sazby: { data: null, error: { code: '42703', message: 'column does not exist' } } })
ma('nenasazená migrace: oddíl není, zbytek stránky ano, nic nespadlo',
  `${fBez.chyba} ${/id="sazby"/.test(fBez.html)} ${fBez.html.includes('Jak to bude vypadat')}`, 'null false true')
const fPorucha = await firma({ sazby: { data: null, error: { code: '42501', message: 'permission denied' } } })
ma('jiná chyba se NEZAMETE — stránka spadne (tichá hrubá by vypadala jako uložená volba)',
  `${fPorucha.chyba?.name} ${/nastavení sazeb/.test(fPorucha.chyba?.message ?? '')}`, 'DotazSelhal true')
ma('?ulozeno=sazby → „Uloženo.“', text((await firma({ ulozeno: 'sazby' })).html).includes('Uloženo.'), true)
const fOdepren = await firma({ pristup: { stav: 'odepren' } })
ma('bez settings.manage: „Sem nemáte přístup“ a databáze se nezeptá',
  `${text(fOdepren.html).includes('Sem nemáte přístup')} ${fOdepren.f.db.dotazy.length}`, 'true 0')
ma('… právo se ověřuje s rozsahem z adresy',
  JSON.stringify(fOdepren.f.volani.find((v) => v[0] === 'zkusPristup')), JSON.stringify(['zkusPristup', 't1', 'settings.manage', 'cerna-perla']))

/* ======================================================================
   4. AKCE ulozitSazby
   ====================================================================== */
console.log('\n== 4. Akce ulozitSazby ==')

const akce = await nactiModul('app/[rozsah]/nastaveni/firma/akce.ts', [
  ['next/cache', CACHE],
  ['next/navigation', NAVIGACE],
  ['@/lib/firma', FIRMA],
  ['@/lib/supabase/server', SERVER],
])
async function uloz({ hodnota = 'cista', rozsah = 'cerna-perla', pristup = { stav: 'ok' }, rpc } = {}) {
  globalThis.__f = { tenant: 't1', pristup, volani: [], db: novaDatabaze({ rpc }) }
  const fd = new FormData()
  fd.set('rozsah', rozsah)
  // null = pole ve formuláři vůbec není (undefined by vzalo výchozí 'cista').
  if (hodnota !== null) fd.set('sazby_jsou', hodnota)
  let adresa = null
  try {
    await akce.ulozitSazby(fd)
  } catch (e) {
    if (e?.adresa === undefined) throw e
    adresa = e.adresa
  }
  return { adresa, rpc: globalThis.__f.db.rpc, volani: globalThis.__f.volani }
}

const u = await uloz()
ma('volá nastavit_sazby_jsou s firmou a hodnotou', JSON.stringify(u.rpc), JSON.stringify([['nastavit_sazby_jsou', { p_tenant: 't1', p_sazby: 'cista' }]]))
ma('… právo settings.manage s rozsahem z formuláře',
  JSON.stringify(u.volani.find((v) => v[0] === 'zkusPristup')), JSON.stringify(['zkusPristup', 't1', 'settings.manage', 'cerna-perla']))
ma('… obnoví Nastavení i Docházku (nápisy a karta jsou tam)',
  JSON.stringify(u.volani.filter((v) => v[0] === 'revalidatePath')),
  JSON.stringify([['revalidatePath', '/cerna-perla/nastaveni/firma'], ['revalidatePath', '/cerna-perla/dochazka', 'layout']]))
ma('… a vrátí na Nastavení s „uloženo“', u.adresa, '/cerna-perla/nastaveni/firma?ulozeno=sazby')
ma('„hruba“ projde taky', JSON.stringify((await uloz({ hodnota: 'hruba' })).rpc[0]?.[1]), JSON.stringify({ p_tenant: 't1', p_sazby: 'hruba' }))

const uSpatne = await uloz({ hodnota: 'polovicni' })
ma('neznámá hodnota: zpět s chybou, databáze se nezeptá',
  `${uSpatne.adresa?.startsWith('/cerna-perla/nastaveni/firma?chyba=')} ${uSpatne.rpc.length}`, 'true 0')
const uChybi = await uloz({ hodnota: null })
ma('chybějící hodnota: totéž', `${uChybi.adresa?.startsWith('/cerna-perla/nastaveni/firma?chyba=')} ${uChybi.rpc.length}`, 'true 0')
const uBezPrava = await uloz({ pristup: { stav: 'odepren' } })
ma('bez settings.manage: pryč, databáze se nezeptá', `${uBezPrava.adresa} ${uBezPrava.rpc.length}`, '/ 0')
const uChyba = await uloz({ rpc: () => ({ data: null, error: { code: '42501', message: 'Nastavení firmy mění jen ten, kdo na to má oprávnění.' } }) })
ma('chyba databáze: zpět s její hláškou, nic se neobnovuje',
  `${decodeURIComponent(uChyba.adresa ?? '')} ${uChyba.volani.some((v) => v[0] === 'revalidatePath')}`,
  '/cerna-perla/nastaveni/firma?chyba=Nastavení firmy mění jen ten, kdo na to má oprávnění. false')

/* ======================================================================
   5. MIGRACE
   ====================================================================== */
console.log('\n== 5. Migrace ==')

const migrace = cti('supabase/migrations/20261205100000_sazby_v_cistem.sql')
const kod = migrace.replace(/--[^\n]*/g, '')
ma('sloupec: NOT NULL, výchozí hruba, jen dvě hodnoty',
  /add column if not exists sazby_jsou text not null default 'hruba'\s*check \(sazby_jsou in \('hruba', 'cista'\)\)/.test(kod), true)
// Jediná firma v ostré databázi je Šéfíkova (ověřeno čtením 1. 12.).
ma('existující řádky přepne na cista (Šéfíkova firma)', /update public\.tenant_settings set sazby_jsou = 'cista';/.test(kod), true)
ma('grant je jen PŘIDÁNÍ čtení nového sloupce — žádný revoke ani zápis do tabulky',
  `${/grant select \(sazby_jsou\) on public\.tenant_settings to authenticated;/.test(kod)} ${/revoke[^;]*tenant_settings/.test(kod)} ${/grant (update|insert|all)[^;]*tenant_settings/.test(kod)}`,
  'true false false')
ma('jediná funkce v migraci je nastavit_sazby_jsou (žádná funkce s penězi se nemění)',
  [...kod.matchAll(/create (?:or replace )?function ([\w.]+)/g)].map((m) => m[1]).join(','), 'public.nastavit_sazby_jsou')
ma('funkce: definer, prázdná search_path, právo settings.manage jako první krok',
  /security definer set search_path = ''\s*as \$\$\s*declare v_drive text;\s*begin\s*if not app\.has_access\(p_tenant, 'settings\.manage'\) then/.test(kod), true)
ma('funkce jen pro přihlášené (revoke public, anon; grant authenticated)',
  /revoke all on function public\.nastavit_sazby_jsou\(uuid, text\) from public, anon;\s*grant execute on function public\.nastavit_sazby_jsou\(uuid, text\) to authenticated;/.test(kod), true)

console.log(chyb ? `\n${chyb} CHYB` : '\nVŠE OK')
process.exit(chyb ? 1 : 0)
