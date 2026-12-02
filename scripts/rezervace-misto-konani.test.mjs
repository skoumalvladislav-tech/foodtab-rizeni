#!/usr/bin/env node
/**
 * Místo konání akce — na pobočce, catering, stánek, nebo jinde (vlastní
 * text). Šéfík 2. 12. 2026: „přidej možnost do rezervací při přidání akce
 * pobočku catering, stánek nebo napsat možnost“.
 *
 * Pusť `node scripts/rezervace-misto-konani.test.mjs`.
 *
 *   1. ČISTÉ FUNKCE (lib/rezervace-misto-konani.ts) a jejich shoda
 *      s databází (seznam míst, délka, hlášky, klíče formuláře);
 *   2. FORMULÁŘ — skutečný formular.tsx: výběr místa jen u akce, pole
 *      „Kde“ jen mimo pobočku (u „Jiné…“ povinné), „Zajišťuje pobočka“;
 *   3. ULOŽENÍ — SPOUŠTÍ se skutečná serverová akce `ulozitRezervaci`
 *      se skutečným `precistFormular`; podstrčená je jen databáze.
 *      Catering před db push se neuloží potichu jako „na pobočce“;
 *   4. KALENDÁŘ, DEN, DETAIL — skutečný obsah.tsx a prvky.tsx;
 *   5. TISK — skutečné `polozkaTisku`;
 *   6. UPOZORNĚNÍ A RANNÍ SOUHRN — věty pod nadpisem nesou místo, nadpis
 *      (jde do push) ne;
 *   7. NAČTENÍ (data.ts naostro, databáze podstrčená): nová databáze,
 *      dnešní produkce bez sloupců místa (kód se nasadí dřív než db push);
 *   8. POSLEDNÍ DEFINICE funkcí v migracích nese místo (ať ho pozdější
 *      větev nepřepíše starou kopií).
 *
 * Databázovou stranu (omezení, rezervace_ulozit, spoušť upozornění,
 * souhrn) hlídá supabase/tests/krok144_scenar.sql.
 */

import fs from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  MAX_MISTO_KONANI_TEXT,
  MISTA_KONANI,
  NAZVY_MIST_KONANI,
  druhMistaKratce,
  jeMimoPobocku,
  mistoKonaniVDetailu,
  mistoKonaniZ,
  popisMistaKonani,
  precistMistoKonani,
} from '../lib/rezervace-misto-konani.ts'
import { vzhledPobocek } from '../lib/rezervace-pobocky.ts'
import { polozkaTisku } from '../lib/rezervace-tisk.ts'
import { UDAJE_FOODTABU, precistFormular } from '../lib/rezervace-typy.ts'
import { nadpisSouhrnuDne, nadpisUpozorneni, obdobiRozpisu, popisRezervace, popisSouhrnuDne } from '../lib/upozorneni-text.ts'
import { adresaModulu, nactiModul } from './vykreslit.mjs'

const KOREN = path.join(import.meta.dirname, '..')
const cti = (p) => fs.readFileSync(path.join(KOREN, p), 'utf8').replace(/\r\n/g, '\n')
const js = (kod) => 'data:text/javascript,' + encodeURIComponent(kod).replace(/'/g, '%27')
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const stejne = (a, b) => JSON.stringify(a) === JSON.stringify(b)

let chyb = 0
const ok = (popis, podminka) => {
  if (!podminka) chyb++
  console.log(`  ${podminka ? 'OK   ' : 'CHYBA'} ${popis}`)
}
/** Kontrola, která může vyhodit — výjimka shodí jen ji, další kontroly poběží. */
async function zkus(popis, fn) {
  try {
    ok(popis, await fn())
  } catch (e) {
    ok(`${popis} — vyhodilo: ${e?.message ?? e}`, false)
  }
}

const MIGRACE = 'supabase/migrations/20261206100000_rezervace_misto_konani.sql'
const sql = cti(MIGRACE)
const sqlBezKomentaru = sql.replace(/--[^\n]*/g, '')

/* ===================================================================== */
console.log('\n== 1. Čisté funkce a shoda s databází ==\n')
{
  await zkus('mistoKonaniZ: známé hodnoty projdou, cokoli jiného (null, „hrad“, číslo, velká písmena) je pobočka', () =>
    MISTA_KONANI.every((m) => mistoKonaniZ(m) === m) &&
    [null, undefined, '', 'hrad', 1, 'CATERING', ' catering'].every((x) => mistoKonaniZ(x) === 'pobocka'))

  const A = (misto_konani, misto_konani_text = '') => ({ druh: 'akce', misto_konani, misto_konani_text })
  await zkus('popis: catering / stánek s upřesněním i bez, jinde „Jinde: …“', () =>
    popisMistaKonani(A('catering', 'Firma ABC')) === 'Catering: Firma ABC' &&
    popisMistaKonani(A('catering')) === 'Catering' &&
    popisMistaKonani(A('stanek', ' Farmářský trh ')) === 'Stánek: Farmářský trh' &&
    popisMistaKonani(A('stanek')) === 'Stánek' &&
    popisMistaKonani(A('jine', 'Zámecký sál')) === 'Jinde: Zámecký sál' &&
    popisMistaKonani(A('jine')) === 'Jinde')
  await zkus('popis: na pobočce, rezervace (i se zbytkem místa v datech) a řádek bez klíčů = nic', () =>
    popisMistaKonani(A('pobocka', 'Salonek')) === '' &&
    popisMistaKonani({ druh: 'rezervace', misto_konani: 'catering', misto_konani_text: 'X' }) === '' &&
    popisMistaKonani({ druh: 'akce' }) === '' &&
    popisMistaKonani({}) === '')
  await zkus('krátce: „Catering“, „Stánek“, „Jinde“ bez upřesnění; na pobočce a u rezervace nic', () =>
    druhMistaKratce(A('catering', 'Firma ABC')) === 'Catering' && druhMistaKratce(A('stanek', 'Trh')) === 'Stánek' &&
    druhMistaKratce(A('jine', 'Sál')) === 'Jinde' && druhMistaKratce(A('pobocka')) === '' &&
    druhMistaKratce({ druh: 'rezervace', misto_konani: 'stanek' }) === '')
  await zkus('mimo pobočku: catering ano, pobočka ne, rezervace ne', () =>
    jeMimoPobocku(A('catering')) && !jeMimoPobocku(A('pobocka')) && !jeMimoPobocku({ druh: 'rezervace', misto_konani: 'catering' }))
  await zkus('detail: mimo pobočku popis, na pobočce „Na pobočce (Název)“, u rezervace žádný řádek', () =>
    mistoKonaniVDetailu(A('catering', 'Firma ABC'), 'Pobočka Centrum') === 'Catering: Firma ABC' &&
    mistoKonaniVDetailu(A('pobocka'), ' Pobočka Centrum ') === 'Na pobočce (Pobočka Centrum)' &&
    mistoKonaniVDetailu(A('pobocka'), '') === 'Na pobočce' &&
    mistoKonaniVDetailu({ druh: 'rezervace' }, 'Pobočka Centrum') === null)

  const p = (druh, misto, txt) => JSON.stringify(precistMistoKonani(druh, misto, txt))
  await zkus('formulář: catering s textem (oříznutým), stánek bez textu, prázdné místo = pobočka', () =>
    p('akce', 'catering', '  Firma ABC ') === JSON.stringify({ misto_konani: 'catering', misto_konani_text: 'Firma ABC', chyby: [] }) &&
    p('akce', 'stanek', '') === JSON.stringify({ misto_konani: 'stanek', misto_konani_text: '', chyby: [] }) &&
    p('akce', '', '') === JSON.stringify({ misto_konani: 'pobocka', misto_konani_text: '', chyby: [] }))
  await zkus('formulář: na pobočce se upřesnění zahodí; u rezervace vždycky pobočka bez textu a bez chyby', () =>
    p('akce', 'pobocka', 'Salonek') === JSON.stringify({ misto_konani: 'pobocka', misto_konani_text: '', chyby: [] }) &&
    p('rezervace', 'catering', 'Firma') === JSON.stringify({ misto_konani: 'pobocka', misto_konani_text: '', chyby: [] }) &&
    p('rezervace', 'hrad', '') === JSON.stringify({ misto_konani: 'pobocka', misto_konani_text: '', chyby: [] }))
  await zkus('formulář: „Jiné…“ bez textu (i s mezerami), dlouhý text a neznámé místo česky odmítnuté', () =>
    stejne(precistMistoKonani('akce', 'jine', '  ').chyby, ['Napište, kde se akce koná.']) &&
    stejne(precistMistoKonani('akce', 'catering', 'x'.repeat(121)).chyby, ['Místo konání je delší než 120 znaků.']) &&
    precistMistoKonani('akce', 'catering', 'x'.repeat(120)).chyby.length === 0 &&
    stejne(precistMistoKonani('akce', 'hrad', 'X').chyby, ['Neznámé místo konání akce.']))

  // Shoda s databází — co tu kontroluje formulář, musí sedět s tím, co
  // odmítne databáze (jinak se chyba řekne až „nepodařilo se uložit“).
  const checkMist = sqlBezKomentaru.match(/check \(misto_konani in \(([^)]*)\)\)/)?.[1]
  ok(`seznam míst = CHECK v migraci (${checkMist})`, !!checkMist && stejne(checkMist.split(',').map((x) => x.trim().replace(/'/g, '')), [...MISTA_KONANI]))
  ok(`volby formuláře v pořadí Na pobočce, Catering, Stánek, Jiné… (${MISTA_KONANI.map((m) => NAZVY_MIST_KONANI[m]).join(', ')})`,
    stejne(MISTA_KONANI.map((m) => NAZVY_MIST_KONANI[m]), ['Na pobočce', 'Catering', 'Stánek', 'Jiné…']))
  ok(`délka upřesnění = CHECK i funkce v migraci (${MAX_MISTO_KONANI_TEXT})`,
    new RegExp(`check \\(char_length\\(misto_konani_text\\) <= ${MAX_MISTO_KONANI_TEXT}\\)`).test(sqlBezKomentaru) &&
    new RegExp(`char_length\\(v_misto_text\\) > ${MAX_MISTO_KONANI_TEXT} then`).test(sqlBezKomentaru))
  for (const hlaska of ['Napište, kde se akce koná.', 'Místo konání je delší než 120 znaků.', 'Neznámé místo konání akce.']) {
    ok(`hláška „${hlaska}“ je v aplikaci i v rezervace_ulozit`, sqlBezKomentaru.includes(`raise exception '${hlaska}'`))
  }
  const zdrojove = sqlBezKomentaru.match(/c_zdrojove constant text\[\] := array\[([^\]]*)\]/)?.[1] ?? ''
  ok(`místo konání patří Foodtabu, ne zdroji (UDAJE_FOODTABU ano, c_zdrojove ne: ${zdrojove.replace(/\s+/g, ' ').slice(0, 80)}…)`,
    zdrojove.includes("'pocet_osob'") && UDAJE_FOODTABU.includes('misto_konani') && UDAJE_FOODTABU.includes('misto_konani_text') && !zdrojove.includes('misto'))
}

/* ===================================================================== */
console.log('\n== 2. Formulář (skutečný formular.tsx) ==\n')

const AKCE_STUB = js(
  'const akce = async () => ({ stav: "klid" })\n' +
    'export const zmenitStav = akce, odebratPrilohu = akce, pridatPoznamku = akce, smazatPoznamku = akce, upravitPoznamku = akce, ulozitRezervaci = akce,' +
    ' pozadatOZmenuVeZdroji = akce, uzavritZmenuVeZdroji = akce, pripojitPrilohu = akce\n',
)
const NAHRADY_FORMULARE = [
  ['./akce', AKCE_STUB],
  ['@/lib/supabase/client', js('export function getBrowserSupabase() { return {} }')],
  ['./priprava-souboru', js('export async function pripravitSoubor() { return null }')],
]
const P = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const HODNOTY = {
  druh: 'akce', stav: 'potvrzeno', jmeno_hosta: '', nazev: 'Firemní večírek', typ_akce: '', datum: '2099-12-11', od: '18:00', do: '',
  pocet_osob: '40', prostor: '', misto_konani: 'pobocka', misto_konani_text: '', menu: '', zaloha: '', zaloha_hosta_stav: 'zadna', telefon: '', email: '',
}
let Formular = null
try {
  Formular = (await nactiModul('app/[rozsah]/rezervace/formular.tsx', NAHRADY_FORMULARE)).default
} catch (e) {
  ok(`formulář se načte — vyhodilo: ${e.message}`, false)
}
const formular = (o = {}, h = {}) =>
  renderToStaticMarkup(
    createElement(Formular, {
      rozsah: 'firma', id: null, pobocky: [{ id: P, nazev: 'Pobočka Centrum' }, { id: B, nazev: 'Pobočka Nádraží' }], pobocka: P,
      jenFoodtab: false, klic: 'k', tenantId: '', ...o, hodnoty: { ...HODNOTY, ...h },
    }),
  )
/** Všechny prvky formuláře s daným `name` (input i select). */
const prvky = (html, jmeno) => [...html.matchAll(new RegExp(`<(input|select)\\b[^>]*\\bname="${jmeno}"[^>]*>`, 'g'))].map((m) => m[0])
const stitky = (html) => [...html.matchAll(/<span class="ds-field-label">([^<]*)<\/span>/g)].map((m) => m[1])
if (Formular) {
  await zkus('nová akce na cateringu: výběr „Místo konání“ se čtyřmi volbami v pořadí, vybraný catering', () => {
    const html = formular({}, { misto_konani: 'catering', misto_konani_text: 'Firma ABC' })
    const select = html.match(/<select[^>]*name="misto_konani"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? ''
    const volby = [...select.matchAll(/<option value="([^"]*)"( selected="")?>([^<]*)<\/option>/g)].map((m) => [m[1], m[3], !!m[2]])
    return stitky(html).includes('Místo konání') &&
      stejne(volby, [['pobocka', 'Na pobočce', false], ['catering', 'Catering', true], ['stanek', 'Stánek', false], ['jine', 'Jiné…', false]])
  })
  await zkus('… pole „Kde (nepovinné)“ s předvyplněným textem, max. 120 znaků, nepovinné; jediné pole téhož jména', () => {
    const html = formular({}, { misto_konani: 'catering', misto_konani_text: 'Firma ABC' })
    const pole = prvky(html, 'misto_konani_text')
    return pole.length === 1 && /value="Firma ABC"/.test(pole[0]) && /maxLength="120"/i.test(pole[0]) && !/required/.test(pole[0]) &&
      !/type="hidden"/.test(pole[0]) && stitky(html).includes('Kde (nepovinné)') && prvky(html, 'misto_konani').length === 1
  })
  await zkus('… výběr pobočky se jmenuje „Zajišťuje pobočka“ (akce dál patří pobočce)', () => {
    const s = stitky(formular({}, { misto_konani: 'catering' }))
    return s.includes('Zajišťuje pobočka') && !s.includes('Pobočka')
  })
  await zkus('„Jiné…“: pole „Kde se akce koná“ je povinné', () => {
    const html = formular({}, { misto_konani: 'jine', misto_konani_text: '' })
    const pole = prvky(html, 'misto_konani_text')
    return pole.length === 1 && /required=""/.test(pole[0]) && stitky(html).includes('Kde se akce koná')
  })
  await zkus('akce na pobočce: žádné viditelné pole „Kde“, jen skryté prázdné; výběr pobočky „Pobočka“', () => {
    const html = formular({}, { misto_konani: 'pobocka' })
    const pole = prvky(html, 'misto_konani_text')
    return pole.length === 1 && /type="hidden"/.test(pole[0]) && /value=""/.test(pole[0]) &&
      !stitky(html).some((s) => s.startsWith('Kde')) && stitky(html).includes('Pobočka') && !stitky(html).includes('Zajišťuje pobočka')
  })
  await zkus('rezervace: výběr místa se nenabízí, skrytě „pobocka“ a prázdný text (každé jednou), bez nápovědy', () => {
    const html = formular({}, { druh: 'rezervace', jmeno_hosta: 'Host', misto_konani: 'pobocka' })
    const misto = prvky(html, 'misto_konani')
    const txt = prvky(html, 'misto_konani_text')
    return !stitky(html).includes('Místo konání') && misto.length === 1 && /type="hidden"/.test(misto[0]) && /value="pobocka"/.test(misto[0]) &&
      txt.length === 1 && /type="hidden"/.test(txt[0]) && /value=""/.test(txt[0]) && !html.includes('Rezervace je vždycky na pobočce')
  })
  await zkus('úprava akce mimo pobočku přepnutá na rezervaci: nápověda, že se místo uložením zruší', () => {
    const html = formular({ id: 'r1', pobocky: [{ id: P, nazev: 'Pobočka Centrum' }] }, { druh: 'rezervace', jmeno_hosta: 'Host', misto_konani: 'catering', misto_konani_text: 'Firma ABC' })
    return text(html).includes('Rezervace je vždycky na pobočce — místo konání akce se uložením zruší.') && /value="pobocka"/.test(prvky(html, 'misto_konani')[0] ?? '')
  })
  await zkus('nová rezervace (bez id) s místem v hodnotách nápovědu nemá (není co rušit)', () =>
    !formular({}, { druh: 'rezervace', jmeno_hosta: 'Host', misto_konani: 'catering' }).includes('Rezervace je vždycky na pobočce'))
}

/* ===================================================================== */
console.log('\n== 3. Uložení (skutečná serverová akce) ==\n')

globalThis.__ulozit = {}
let AKCE = null
try {
  AKCE = await nactiModul('app/[rozsah]/rezervace/akce.ts', [
    ['next/cache', js('export function revalidatePath() {}')],
    ['next/navigation', js('export function redirect(kam) { const e = new Error("NEXT_REDIRECT"); e.kam = kam; throw e }')],
    ['@/lib/authz', js('export function canSee() { return false }\nexport async function hasAccess() { return false }')],
    ['@/lib/firma', js('export async function getCurrentTenantId() { return "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }')],
    ['@/lib/integrace-adresa', js('export async function zakladniAdresaAplikace() { return "https://example.test" }')],
    ['@/lib/integrace-klice', js('export function podepsatText() {}\nexport function rozsifrovat() {}\nexport function sifrovaniJeNastavene() { return false }\nexport function zasifrovat() {}')],
    ['@/lib/komunikace/push-hned', js('export function naplanovatPushKeZdroji() {}')],
    ['@/lib/rezervace-choice-sync', js('export const KONEC_NACIST_TED_MS = 1\nexport async function overitZnovu() {}\nexport async function synchronizovatChoice() {}\nexport async function zapsatVysledekTestu() {}')],
    ['@/lib/rezervace-import', js('export const MAX_RADKU_IMPORTU = 1\nexport function naparsovatCsvRezervaci() {}')],
    ['@/lib/rezervace-prijem-api', js('export const POSKYTOVATEL_PRIJMU = "prijem-api"\nexport function slozitKlicRezervaci() {}')],
    ['@/lib/rezervace-poskytovatele', js('export function poskytovatelSouboru() {}\nexport function systemyKPriprave() { return [] }')],
    ['@/lib/rezervace-prilohy', js('export const KBELIK_REZERVACI = "x"\nexport const MAX_BAJTU = 1\nexport const MAX_PRILOH_REZERVACE = 1\nexport function jeTypPriloh() { return false }')],
    // Skutečný dotaz.ts (sloupecNeexistuje), jen bez `server-only`.
    ['@/lib/supabase/dotaz', adresaModulu('lib/supabase/dotaz.ts', [['server-only', js('')]])],
    ['@/lib/supabase/server', js('export async function getServerSupabase() { return globalThis.__ulozit.klient }')],
    ['./pristup', js(
      `export function pobockaKZapisu(_p, id) { return id === ${JSON.stringify(P)} ? { id } : null }\n` +
        'export async function zkusPristupRezervacim() { return { stav: "ok", ctx: {}, scope: {}, pobocky: [] } }\n' +
        'export const PRAVA_HOTOVO_ZMENY = [], PRAVA_ODVOLAT_ZMENU = []\nexport async function zkusPristupKeZmene() { return { stav: "odepren" } }\nexport async function smiNaPobocceZmeny() { return false }',
    )],
  ])
} catch (e) {
  ok(`serverová akce se načte — vyhodilo: ${e.message}`, false)
}

/**
 * Databáze: `rpc` si pamatuje volání, `from(...).select(...)` odpoví
 * podle `sloupce` — `true` = místo konání zná, jinak kód chyby, který
 * vrátí PostgREST (42703 u select, PGRST204 u zápisu).
 */
function databaze(sloupce) {
  const rpc = []
  const selecty = []
  return {
    rpc,
    selecty,
    klient: {
      rpc: async (fn, args) => (rpc.push({ fn, args }), { data: 'nove-id', error: null }),
      from(tabulka) {
        const d = { tabulka, select: '' }
        selecty.push(d)
        const b = {
          select: (s) => ((d.select = s), b),
          then: (a, c) =>
            Promise.resolve(
              d.select.includes('misto_konani') && sloupce !== true
                ? { data: null, error: { code: sloupce, message: 'column rezervace.misto_konani does not exist' } }
                : { data: [], error: null },
            ).then(a, c),
        }
        for (const f of ['eq', 'in', 'limit', 'maybeSingle', 'order']) b[f] = () => b
        return b
      },
    },
  }
}
async function ulozit(pole, sloupce) {
  const db = databaze(sloupce)
  globalThis.__ulozit = { klient: db.klient }
  const fd = new FormData()
  for (const [k, v] of Object.entries({
    rozsah: 'centrum', pobocka: P, klic: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', druh: 'akce', stav: 'potvrzeno', nazev: 'Firemní večírek',
    datum: '2099-12-11', od: '18:00', pocet_osob: '40', ...pole,
  })) fd.append(k, v)
  let vysledek = null
  let presmerovano = null
  try {
    vysledek = await AKCE.ulozitRezervaci({ stav: 'klid' }, fd)
  } catch (e) {
    if (e?.message !== 'NEXT_REDIRECT') throw e
    presmerovano = e.kam
  }
  const ulozeni = db.rpc.filter((r) => r.fn === 'rezervace_ulozit')
  return { vysledek, presmerovano, ulozeni, udaje: ulozeni[0]?.args?.p_udaje, dotazyMista: db.selecty.filter((s) => s.select.includes('misto_konani')).length }
}
if (AKCE) {
  await zkus('catering s databází po db push: rezervace_ulozit dostane místo i upřesnění, pak přesměrování', async () => {
    const r = await ulozit({ misto_konani: 'catering', misto_konani_text: ' Firma ABC ' }, true)
    return r.ulozeni.length === 1 && r.udaje?.misto_konani === 'catering' && r.udaje?.misto_konani_text === 'Firma ABC' &&
      r.presmerovano === '/centrum/rezervace/nove-id?stav=ulozeno'
  })
  for (const kod of ['42703', 'PGRST204']) {
    await zkus(`catering PŘED db push (${kod}): neuloží se potichu jako „na pobočce“ — česká chyba, rezervace_ulozit se nevolá`, async () => {
      const r = await ulozit({ misto_konani: 'catering', misto_konani_text: 'Firma ABC' }, kod)
      return r.ulozeni.length === 0 && r.vysledek?.stav === 'chyba' &&
        r.vysledek.chyby.some((c) => c.includes('půjde uložit po aktualizaci databáze') && c.includes('„Na pobočce“'))
    })
  }
  await zkus('akce na pobočce před db push: uloží se (nic se neztratí), na sloupec se ani neptá', async () => {
    const r = await ulozit({ misto_konani: 'pobocka', prostor: 'Salonek' }, '42703')
    return r.ulozeni.length === 1 && r.dotazyMista === 0 && r.udaje?.misto_konani === 'pobocka' && r.udaje?.misto_konani_text === '' && !!r.presmerovano
  })
  await zkus('„Jiné…“ bez textu: chyba „Napište, kde se akce koná.“ ještě před databází', async () => {
    const r = await ulozit({ misto_konani: 'jine', misto_konani_text: '  ' }, true)
    return r.ulozeni.length === 0 && r.dotazyMista === 0 && stejne(r.vysledek?.chyby, ['Napište, kde se akce koná.'])
  })
  await zkus('rezervace s podstrčeným místem: uloží se jako na pobočce, bez dotazu na sloupec', async () => {
    const r = await ulozit({ druh: 'rezervace', jmeno_hosta: 'Host', misto_konani: 'catering', misto_konani_text: 'Firma' }, '42703')
    return r.ulozeni.length === 1 && r.dotazyMista === 0 && r.udaje?.misto_konani === 'pobocka' && r.udaje?.misto_konani_text === ''
  })
}

/* ===================================================================== */
console.log('\n== 4. Kalendář, den, detail (skutečný obsah.tsx a prvky.tsx) ==\n')

const ODKAZ = js(
  `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}\n` +
    'export default function Link({ href, children, ...z }) { return createElement("a", { href, ...z }, children) }\n',
)
const NIC = js('export default function Nic() { return null }\n')
let obsah = null
try {
  obsah = await nactiModul('app/[rozsah]/rezervace/obsah.tsx', [
    ['next/link', ODKAZ],
    ...NAHRADY_FORMULARE,
    ['./prilohy-nahrat', NIC],
  ])
} catch (e) {
  ok(`obsah.tsx se načte — vyhodilo: ${e.message}`, false)
}

const vzhled = vzhledPobocek([{ id: P, name: 'Pobočka Centrum', color: 'rose' }])
const POBOCKA = { id: P, nazev: 'Pobočka Centrum', slug: 'centrum', zona: 'Europe/Prague', zapis: true, ...vzhled.get(P) }
let n = 0
/** Řádek tak, jak ho dá data.ts (s pásmem, dokumenty a sloupci zdroje). */
function rez(od, o = {}) {
  n += 1
  return {
    id: `cccccccc-cccc-4ccc-8ccc-${String(n).padStart(12, '0')}`,
    branch_id: P, den: '2026-12-11', druh: 'akce', stav: 'potvrzeno', nazev: '', jmeno_hosta: '', zacatek: `2026-12-11T${od}:00+01:00`, konec: null,
    pocet_osob: 2, prostor: '', typ_akce: '', zdroj: 'rucne', zona: 'Europe/Prague', dokumenty: [], misto_zdroje: '', prani_zdroje: '', prostor_ze_zdroje: null,
    misto_konani: 'pobocka', misto_konani_text: '', ...o,
  }
}
const R = {
  cat: rez('11:00', { nazev: 'Firemní večírek', pocet_osob: 40, prostor: 'Stan 2', typ_akce: 'Raut', misto_konani: 'catering', misto_konani_text: 'Firma ABC' }),
  stan: rez('12:00', { nazev: 'Trhy', pocet_osob: null, misto_konani: 'stanek' }),
  jinde: rez('13:00', { nazev: 'Svatba', pocet_osob: 80, misto_konani: 'jine', misto_konani_text: 'Zámecký sál' }),
  pob: rez('18:00', { nazev: 'Narozeniny', pocet_osob: 25, prostor: 'Salonek' }),
  // Rezervace se zbytkem místa v datech (databáze ho nedovolí) — nesmí se ukázat.
  rez: rez('19:00', { druh: 'rezervace', jmeno_hosta: 'Host Novák', prostor: 'Okno', misto_konani: 'catering', misto_konani_text: 'Firma' }),
}
const stary = rez('20:00', { nazev: 'Stará akce', prostor: 'Bar' })
delete stary.misto_konani
delete stary.misto_konani_text
R.stary = stary
const VSE = Object.values(R)

if (obsah) {
  await zkus('týden: druhý řádek karty = místo konání, pak stůl/prostor; na pobočce jen prostor; rezervace bez místa konání; starý řádek jen prostor', () => {
    const html = renderToStaticMarkup(createElement(obsah.KalendarObsah, { rozsah: 'centrum', pohled: 'tyden', datum: '2026-12-11', dnes: '2026-12-11', pobocky: [POBOCKA], rezervace: VSE, znacky: new Map() }))
    const misto = (r) => {
      const karta = html.match(new RegExp(`<a href="/centrum/rezervace/${r.id}" class="ds-rez-polozka-odkaz">([\\s\\S]*?)</a>`))?.[1] ?? ''
      return karta.match(/<small class="ds-rez-polozka-misto" title="([^"]*)">([^<]*)<\/small>/)?.[2] ?? null
    }
    const v = Object.fromEntries(Object.entries(R).map(([k, r]) => [k, misto(r)]))
    console.log(`        (${JSON.stringify(v)})`)
    return v.cat === 'Catering: Firma ABC · Stan 2' && v.stan === 'Stánek' && v.jinde === 'Jinde: Zámecký sál' && v.pob === 'Salonek' && v.rez === 'Okno' && v.stary === 'Bar'
  })
  await zkus('měsíc: v buňce „· Catering“, celý popis v title; akce na pobočce a rezervace bez místa', () => {
    const html = renderToStaticMarkup(createElement(obsah.KalendarObsah, { rozsah: 'centrum', pohled: 'mesic', datum: '2026-12-11', dnes: '2026-12-11', pobocky: [POBOCKA], rezervace: [R.cat, R.pob, R.rez], znacky: new Map() }))
    const radky = [...html.matchAll(/<span class="ds-rez-bunka-radek" data-druh="[a-z]+" title="([^"]*)">([\s\S]*?)<\/span><\/span>|<span class="ds-rez-bunka-radek" data-druh="[a-z]+" title="([^"]*)">/g)]
      .map((m) => ({ title: m[1] ?? m[3] ?? '' }))
    const textBunky = [...html.matchAll(/<span class="ds-rez-bunka-text">([^<]*(?:<!-- -->[^<]*)*)<\/span>/g)].map((m) => m[1].replace(/<!-- -->/g, ''))
    console.log(`        (title: ${JSON.stringify(radky.map((r) => r.title))}; text: ${JSON.stringify(textBunky)})`)
    return radky.length === 3 &&
      radky[0].title === 'Pobočka Centrum · 11:00 Firemní večírek · Catering: Firma ABC · 40 osob' &&
      radky[1].title === 'Pobočka Centrum · 18:00 Narozeniny · 25 osob' &&
      radky[2].title === 'Pobočka Centrum · 19:00 Host Novák · 2 osoby' &&
      textBunky[0] === '11:00 Firemní večírek · Catering' && textBunky[1] === '18:00 Narozeniny' && textBunky[2] === '19:00 Host Novák'
  })
  await zkus('den: řádek „40 osob · Catering: Firma ABC · Stan 2 · Raut“ a štítek „Catering“; na pobočce ani u rezervace ne', () => {
    const html = renderToStaticMarkup(createElement(obsah.DenObsah, {
      rozsah: 'centrum', datum: '2026-12-11', dnes: '2026-12-11', tenantId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      kDnu: [{ pobocka: POBOCKA, rezervace: VSE, poznamky: [], prilohy: [] }],
    }))
    const radek = (r) => html.match(new RegExp(`<a href="/centrum/rezervace/${r.id}" class="ds-rez-radek"[^>]*>([\\s\\S]*?)</a>`))?.[1] ?? ''
    const meta = (r) => radek(r).match(/<p class="ds-rez-meta">([^<]*)<\/p>/)?.[1] ?? null
    const stitky = (r) => text(radek(r).match(/<span class="ds-rez-stitky">([\s\S]*)<\/span>/)?.[1] ?? '')
    const v = { cat: meta(R.cat), stan: meta(R.stan), jinde: meta(R.jinde), pob: meta(R.pob), rez: meta(R.rez), stary: meta(R.stary) }
    console.log(`        (${JSON.stringify(v)}; štítky catering „${stitky(R.cat)}“, pobočka „${stitky(R.pob)}“, rezervace „${stitky(R.rez)}“)`)
    return v.cat === '40 osob · Catering: Firma ABC · Stan 2 · Raut' && v.stan === 'počet neuveden · Stánek · Akce' && v.jinde === '80 osob · Jinde: Zámecký sál · Akce' &&
      v.pob === '25 osob · Salonek · Akce' && v.rez === '2 osoby · Okno' && v.stary === '2 osoby · Bar · Akce' &&
      stitky(R.cat).startsWith('Akce Catering') && stitky(R.jinde).startsWith('Akce Jinde') &&
      !/Catering|Stánek|Jinde/.test(stitky(R.pob)) && !/Catering|Stánek|Jinde/.test(stitky(R.rez))
  })
  const detail = (radek) =>
    renderToStaticMarkup(createElement(obsah.DetailObsah, {
      rozsah: 'centrum', tenantId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      detail: { radek, menu: '', zaloha: { haleru: null, stav: 'zadna' }, poznamkaZdroje: '', stavZdroje: '', poskytovatel: null, importovanoKdy: null, cisloZdroje: '' },
      pobocka: POBOCKA, poznamky: [], prilohy: [], kontakt: null,
    }))
  const udaje = (html) => Object.fromEntries([...html.matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g)].map((m) => [m[1], m[2]]))
  await zkus('detail cateringu: „Místo konání: Catering: Firma ABC“ a „Zajišťuje pobočka: Pobočka Centrum“', () => {
    const u = udaje(detail(R.cat))
    return u['Místo konání'] === 'Catering: Firma ABC' && u['Zajišťuje pobočka'] === 'Pobočka Centrum' && !('Pobočka' in u)
  })
  await zkus('detail akce na pobočce: „Místo konání: Na pobočce (Pobočka Centrum)“, „Pobočka“', () => {
    const u = udaje(detail(R.pob))
    return u['Místo konání'] === 'Na pobočce (Pobočka Centrum)' && u['Pobočka'] === 'Pobočka Centrum' && !('Zajišťuje pobočka' in u)
  })
  await zkus('detail rezervace: řádek místa konání vůbec není', () => {
    const u = udaje(detail(R.rez))
    return !('Místo konání' in u) && u['Pobočka'] === 'Pobočka Centrum'
  })
  await zkus('detail: formulář úprav je předvyplněný místem a upřesněním (obsah.tsx je předá)', () => {
    const html = detail(R.cat)
    const select = html.match(/<select[^>]*name="misto_konani"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? ''
    return /<option value="catering" selected="">/.test(select) && /value="Firma ABC"/.test(prvky(html, 'misto_konani_text')[0] ?? '')
  })
  await zkus('detail starého řádku (databáze před db push): formulář na pobočce, žádné pole „Kde“', () => {
    const html = detail(R.stary)
    const select = html.match(/<select[^>]*name="misto_konani"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? ''
    return /<option value="pobocka" selected="">/.test(select) && /type="hidden"/.test(prvky(html, 'misto_konani_text')[0] ?? '')
  })
}

/* ===================================================================== */
console.log('\n== 5. Tisk (polozkaTisku) ==\n')
{
  const kTisku = (r) => ({ ...r, menu: '', poznamka_zdroje: '', poznamky: [] })
  const misto = (r) => polozkaTisku(kTisku(r), '').misto
  await zkus(`sloupec „Stůl / prostor“: místo konání před prostorem (${JSON.stringify([R.cat, R.stan, R.jinde, R.pob, R.rez, R.stary].map(misto))})`, () =>
    misto(R.cat) === 'Catering: Firma ABC · Stan 2' && misto(R.stan) === 'Stánek' && misto(R.jinde) === 'Jinde: Zámecký sál' &&
    misto(R.pob) === 'Salonek' && misto(R.rez) === 'Okno' && misto(R.stary) === 'Bar')
}

/* ===================================================================== */
console.log('\n== 6. Upozornění a ranní souhrn ==\n')
{
  const telo = { rezervace_id: 'x', den: '2099-12-11', cas: '11:00', osob: 40, nazev: 'Firemní večírek', pobocka: 'Pobočka Centrum', pobocka_slug: 'centrum' }
  const cat = { ...telo, misto_konani: 'catering', misto_konani_text: 'Firma ABC' }
  await zkus(`nová akce na cateringu: „${popisRezervace('akce.nova', cat)}“`, () => popisRezervace('akce.nova', cat) === 'Firemní večírek · Catering: Firma ABC')
  await zkus('nová akce na pobočce (tělo bez klíčů): jen název, jako dřív', () => popisRezervace('akce.nova', telo) === 'Firemní večírek')
  await zkus('akce bez názvu na stánku: jen místo', () => popisRezervace('akce.nova', { ...telo, nazev: undefined, misto_konani: 'stanek' }) === 'Stánek')
  await zkus(`změna jen místa: „${popisRezervace('akce.zmenena', { ...telo, misto_konani: 'stanek', co_se_zmenilo: ['misto'] })}“`, () =>
    popisRezervace('akce.zmenena', { ...telo, misto_konani: 'stanek', co_se_zmenilo: ['misto'] }) === 'Firemní večírek · Stánek. Změna: místo konání.' &&
    popisRezervace('akce.zmenena', { ...telo, co_se_zmenilo: ['misto', 'osob'] }) === 'Firemní večírek. Změna: místo konání a počet osob.')
  await zkus('neznámé místo v těle se nevymýšlí (jako na pobočce)', () => popisRezervace('akce.nova', { ...telo, misto_konani: 'hrad', misto_konani_text: 'X' }) === 'Firemní večírek')
  await zkus('zrušená akce na cateringu: místo i u zrušení', () => popisRezervace('akce.zrusena', cat) === 'Firemní večírek · Catering: Firma ABC')
  await zkus('nadpis (jde do push) místo ani upřesnění nenese — bývá to jméno firmy objednatele', () =>
    ['akce.nova', 'akce.zmenena', 'akce.zrusena'].every((d) => {
      const nadpis = nadpisUpozorneni(d, { ...cat, co_se_zmenilo: ['misto'] }, obdobiRozpisu)
      return nadpis.length > 0 && !nadpis.includes('Firma ABC') && !nadpis.includes('Catering')
    }))

  const souhrn = {
    den: '2099-12-11',
    souhrn: [{
      pobocka: 'Pobočka Centrum', slug: 'centrum', den: '2099-12-11', rezervaci: 0, hostu: 80, bez_poctu: 1, akci: 3,
      akce: [
        { cas: '11:00', nazev: 'Raut', osob: 50, prostor: '', misto_konani: 'catering', misto_konani_text: 'Firma GHI' },
        { cas: '12:00', nazev: 'Trhy', prostor: '', misto_konani: 'stanek' },
        { cas: '18:00', nazev: 'Narozeniny', osob: 30, prostor: 'Salonek' },
      ],
    }],
  }
  await zkus(`ranní souhrn: řádky akcí s místem konání (${JSON.stringify(popisSouhrnuDne(souhrn)[0]?.akce)})`, () =>
    stejne(popisSouhrnuDne(souhrn)[0].akce, ['11:00 Raut · 50 os. · Catering: Firma GHI', '12:00 Trhy · Stánek', '18:00 Narozeniny · 30 os. · Salonek']))
  await zkus('nadpis souhrnu (push) bez místa a upřesnění', () => {
    const nadpis = nadpisSouhrnuDne(souhrn)
    return nadpis.length > 0 && !nadpis.includes('Firma GHI') && !nadpis.includes('Catering')
  })
}

/* ===================================================================== */
console.log('\n== 7. Načtení (data.ts naostro, databáze podstrčená) ==\n')
{
  const PRAZDNY = js('')
  let data = null
  try {
    data = await nactiModul('app/[rozsah]/rezervace/data.ts', [
      ['server-only', PRAZDNY],
      ['@/lib/supabase/dotaz', adresaModulu('lib/supabase/dotaz.ts', [['server-only', PRAZDNY]])],
      ['@/lib/supabase/server', js('export async function getServerSupabase() { return globalThis.__rezDb }')],
      ['@/lib/provozni-den', js('export async function provozniDen() { return null }')],
    ])
  } catch (e) {
    ok(`data.ts se načte — vyhodilo: ${e.message}`, false)
  }
  const falesna = (odpoved) => {
    const dotazy = []
    return {
      dotazy,
      from(tabulka) {
        const d = { tabulka, select: '', jeden: false }
        dotazy.push(d)
        const b = {
          select: (s) => ((d.select = s), b),
          maybeSingle: () => ((d.jeden = true), b),
          then: (a, c) => Promise.resolve(odpoved(d)).then(a, c),
        }
        for (const f of ['eq', 'in', 'gte', 'lte', 'order', 'limit']) b[f] = () => b
        return b
      },
    }
  }
  const TEN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  const ID = 'cccccccc-cccc-4ccc-8ccc-000000000099'
  const radekDb = (o = {}) => ({ id: ID, branch_id: P, den: '2026-12-11', druh: 'akce', stav: 'potvrzeno', nazev: 'Raut', jmeno_hosta: '', zacatek: '2026-12-11T11:00:00+01:00', konec: null, pocet_osob: 40, prostor: '', typ_akce: '', zdroj: 'rucne', ...o })
  const doDetailu = { menu: '', zaloha_hosta_haleru: null, zaloha_hosta_stav: 'zadna', poznamka_zdroje: '', stav_zdroje: '', poskytovatel: null, importovano_kdy: null, externi_zmeneno_kdy: null }
  /** Dnešní produkce před db push: stoly ze zdroje zná, místo konání ne. */
  const bezMista = (d) =>
    d.select.includes('misto_konani')
      ? { data: null, error: { code: '42703', message: 'column rezervace.misto_konani does not exist' } }
      : { data: d.jeden ? radekDb({ ...doDetailu, misto_zdroje: '', prani_zdroje: '', prostor_ze_zdroje: null, cislo_zdroje: '' }) : [{ ...radekDb({ misto_zdroje: '', prani_zdroje: '', prostor_ze_zdroje: null }), rezervace_prilohy: [] }], error: null }
  const nacti = async (db, fn) => {
    globalThis.__rezDb = db
    try {
      return { v: await fn(), dotazy: db.dotazy, e: null }
    } catch (e) {
      return { v: null, dotazy: db.dotazy, e }
    } finally {
      delete globalThis.__rezDb
    }
  }
  if (data) {
    await zkus('kalendář (po db push): jeden dotaz s místem konání; catering a upřesnění dojdou do řádku', async () => {
      const r = await nacti(falesna(() => ({ data: [{ ...radekDb({ misto_zdroje: '', misto_konani: 'catering', misto_konani_text: 'Firma ABC' }), rezervace_prilohy: [] }], error: null })),
        () => data.nacistRezervace(TEN, [POBOCKA], '2026-12-07', '2026-12-13'))
      return !r.e && r.dotazy.length === 1 && r.dotazy[0].select.includes(', misto_konani, misto_konani_text') &&
        r.v[0]?.misto_konani === 'catering' && r.v[0]?.misto_konani_text === 'Firma ABC'
    })
    await zkus('kalendář (dnešní produkce, sloupce místa ještě nejsou): druhý dotaz bez místa, ale SE stoly; řádek na pobočce', async () => {
      const r = await nacti(falesna(bezMista), () => data.nacistRezervace(TEN, [POBOCKA], '2026-12-07', '2026-12-13'))
      const druhy = r.dotazy[1]?.select ?? ''
      return !r.e && r.dotazy.length === 2 && !druhy.includes('misto_konani') && druhy.includes('misto_zdroje') && druhy.includes('prostor_ze_zdroje') &&
        r.v[0]?.misto_konani === 'pobocka' && r.v[0]?.misto_konani_text === ''
    })
    await zkus('kalendář: nečekaná hodnota místa z databáze („hrad“, null) → na pobočce, text \'\'', async () => {
      const r = await nacti(falesna(() => ({ data: [{ ...radekDb({ misto_konani: 'hrad', misto_konani_text: null }), rezervace_prilohy: [] }], error: null })),
        () => data.nacistRezervace(TEN, [POBOCKA], '2026-12-07', '2026-12-13'))
      return !r.e && r.v[0]?.misto_konani === 'pobocka' && r.v[0]?.misto_konani_text === ''
    })
    await zkus('detail (dnešní produkce): druhý dotaz bez místa, se stoly a číslem; řádek na pobočce', async () => {
      const r = await nacti(falesna(bezMista), () => data.nacistRezervaci(TEN, ID, [POBOCKA]))
      const druhy = r.dotazy.filter((d) => d.tabulka === 'rezervace')[1]?.select ?? ''
      return !r.e && !druhy.includes('misto_konani') && druhy.includes('cislo_zdroje') && r.v?.radek.misto_konani === 'pobocka'
    })
    await zkus('detail (po db push): místo i upřesnění v řádku detailu', async () => {
      const r = await nacti(falesna((d) => ({ data: d.jeden ? radekDb({ ...doDetailu, misto_konani: 'jine', misto_konani_text: 'Zámecký sál' }) : [], error: null })),
        () => data.nacistRezervaci(TEN, ID, [POBOCKA]))
      return !r.e && r.v?.radek.misto_konani === 'jine' && r.v?.radek.misto_konani_text === 'Zámecký sál'
    })
  }
}

/* ===================================================================== */
console.log('\n== 8. Poslední definice funkcí nese místo konání ==\n')
{
  // Pozdější migrace z jiné větve, která by některou z těch funkcí přepsala
  // svou starší kopií, by místo konání potichu vypnula (uložení by ho
  // zahodilo, upozornění by ho nehlásilo). Platí POSLEDNÍ definice.
  const migrace = fs.readdirSync(path.join(KOREN, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort()
  for (const [funkce, znak] of [
    ['public.rezervace_ulozit', 'v_misto'],
    ['app.rezervace_upozorneni_telo', "'misto_konani'"],
    ['app.rezervace_upozornit', "'misto'::text"],
    ['app.rezervace_souhrn_dne', "'misto_konani'"],
  ]) {
    const posledni = migrace.filter((f) => cti(`supabase/migrations/${f}`).includes(`create or replace function ${funkce}(`)).pop() ?? ''
    const t = posledni ? cti(`supabase/migrations/${posledni}`).replace(/--[^\n]*/g, '') : ''
    const zacatek = t.indexOf(`create or replace function ${funkce}(`)
    const telo = zacatek < 0 ? '' : t.slice(zacatek, t.indexOf('$$;', t.indexOf('$$', zacatek) + 2))
    ok(`${funkce}: poslední definice (${posledni}) nese ${znak}`, telo.length > 200 && telo.includes(znak))
  }
  const spoust = migrace.filter((f) => cti(`supabase/migrations/${f}`).includes('create trigger trg_rezervace_upozornit_zmena')).pop() ?? ''
  const tSpoust = spoust ? cti(`supabase/migrations/${spoust}`).replace(/--[^\n]*/g, '') : ''
  const kdy = tSpoust.slice(tSpoust.indexOf('create trigger trg_rezervace_upozornit_zmena'), tSpoust.indexOf(';', tSpoust.indexOf('create trigger trg_rezervace_upozornit_zmena')))
  ok(`spoušť změny (${spoust}) se pustí i při změně místa a upřesnění`, (kdy.match(/new\.misto_konani\b/g) ?? []).length === 1 && kdy.includes('new.misto_konani_text') && kdy.includes('old.misto_konani_text'))
  // Jen DDL: `if not exists (select …)` uvnitř souhrnu dne je dotaz, ne tabulka.
  ok('migrace bez `create table / add column if not exists` a bez nového plošného grantu',
    !/(create\s+table|add\s+column)\s+if\s+not\s+exists/i.test(sqlBezKomentaru) && /add column misto_konani text not null default 'pobocka'/.test(sqlBezKomentaru) &&!/grant\s+(all|select|insert|update)[^;]*on\s+(all\s+tables|public\.rezervace\b)/i.test(sqlBezKomentaru))
}

console.log(chyb ? `\n${chyb} kontrol NEPROŠLO\n` : '\nVšechny kontroly prošly.\n')
process.exit(chyb ? 1 : 0)
