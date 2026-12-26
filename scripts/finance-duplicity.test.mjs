#!/usr/bin/env node
/**
 * Duplicity faktur (Finance Fáze 0, krok 7) — jedna definice
 * (lib/faktury-types.ts), obrazovka Možné duplicity (lib/faktury-duplicity.ts)
 * a to, že ji všechna místa doopravdy používají.
 *
 * Pusť `node scripts/finance-duplicity.test.mjs`.
 *
 * Nejcennější kontroly:
 *   1. stavDuplicity a vnitrniStav dávají v TS totéž co databáze
 *      (app.faktura_duplicita, app.faktura_vnitrni_stav) — na příkladech,
 *      které leží JEDNOU ve scénáři krok117 (PRIKLADY_DUPLICITY,
 *      PRIKLADY_VNITRNIHO_STAVU; databáze je ověří v PGlite/CI, tady TS).
 *   2. jeNezaplacena / rozpadOtevrenych: předpona i příznak se počítají
 *      stejně (možná duplicita zvlášť), „Je duplicita" nikde, „Není
 *      duplicita" zpátky v součtu; měny nikdy dohromady.
 *   3. Filtry do databáze (bezDuplicit, jenOtevreneKUhrade,
 *      doFrontyKeSchvaleni, FILTR_DUPLICITY) vyberou nad všemi
 *      kombinacemi sloupců PŘESNĚ to, co TS funkce — vyhodnocené na
 *      napodobenině PostgRESTu, ne podle textu.
 *   4. Všechna místa (Přehled Faktur, menu Faktur, Dnes, kalendář,
 *      upomínky, Ke schválení, Platby, Pozornost, dodavatelé, Přehledy)
 *      berou jednu definici a nikdo nemá vlastní.
 *   5. „Není faktura – odmítnout a zapamatovat" odmítne jen vybraný
 *      doklad (nic nemaže, nic hromadně), duplicita se nemaže ani
 *      neodmítá, rozhodnutí jde přes RPC databáze.
 *
 * Databázovou stranu (pravidlo, spouště, RPC, práva, audit, mazání)
 * zkouší supabase/tests/krok117_scenar.sql.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const T = await import('../lib/faktury-types.ts')
const D = await import('../lib/faktury-duplicity.ts')
const R = await import('../lib/dodavatel-registr.ts')
const { adresaModulu, nactiModul } = await import('./vykreslit.mjs')

let chyb = 0
/** Kontrola s pevným jménem; výjimka v ní je selhání TÉTO kontroly, ne konec běhu. */
const ok = (popis, podminka) => {
  let vysledek = false
  let duvod = ''
  try {
    vysledek = typeof podminka === 'function' ? Boolean(podminka()) : Boolean(podminka)
  } catch (e) {
    duvod = ` — výjimka: ${e?.message ?? e}`
  }
  if (!vysledek) chyb++
  console.log(`  ${vysledek ? 'OK   ' : 'CHYBA'} ${popis}${duvod}`)
}
const cist = (cesta) => readFileSync(cesta, 'utf8').split('\r\n').join('\n')
/** Chybějící soubor = prázdný text: kontroly nad ním spadnou jménem, běh pokračuje. */
const cistJestli = (cesta) => (existsSync(cesta) ? cist(cesta) : '')
const bezKomentaru = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
const bezSqlKomentaru = (s) => s.replace(/--.*$/gm, '')

const SCENAR = cist('supabase/tests/krok117_scenar.sql')
const MIGRACE = bezSqlKomentaru(cist('supabase/migrations/20261210160000_duplicity_rozhodnuti.sql'))

/* --- 1. Jedna definice: TS = databáze na sdílených příkladech ----------------- */

console.log('\n== stavDuplicity a vnitrniStav: TS = databáze na příkladech ze scénáře krok117 ==')
const TEXT = String.raw`(null|'(?:[^']|'')*')`
const LOG = String.raw`(null|true|false)`
const zTextu = (h) => (h === 'null' ? null : h.slice(1, -1).replace(/''/g, "'"))
const zLogicke = (h) => (h === 'null' ? null : h === 'true')
const vyrez = (zacatek, konec) => {
  const a = SCENAR.indexOf(zacatek)
  const b = SCENAR.indexOf(konec)
  return a < 0 || b < a ? '' : SCENAR.slice(a, b)
}
const PRIKLADY_DUPLICITY = [...vyrez('-- PRIKLADY_DUPLICITY_ZACATEK', '-- PRIKLADY_DUPLICITY_KONEC')
  .matchAll(new RegExp(String.raw`^\s*\(\s*${TEXT}\s*,\s*${LOG}\s*,\s*${TEXT}\s*,\s*${TEXT}\s*\)`, 'gm'))]
  .map((m) => ({ rozhodnuti: zTextu(m[1]), duplicita: zLogicke(m[2]), stav: zTextu(m[3]), ocekavano: zTextu(m[4]) }))
const PRIKLADY_VNITRNI = [...vyrez('-- PRIKLADY_VNITRNIHO_STAVU_ZACATEK', '-- PRIKLADY_VNITRNIHO_STAVU_KONEC')
  .matchAll(new RegExp(String.raw`^\s*\(\s*${TEXT}\s*,\s*${TEXT}\s*\)`, 'gm'))]
  .map((m) => ({ stav: zTextu(m[1]), ocekavano: zTextu(m[2]) }))
{
  const je = PRIKLADY_DUPLICITY.filter((p) => p.ocekavano === 'je').length
  const mozna = PRIKLADY_DUPLICITY.filter((p) => p.ocekavano === 'mozna').length
  const zadna = PRIKLADY_DUPLICITY.filter((p) => p.ocekavano === null).length
  ok(`příklady duplicity ze scénáře: aspoň 12, je, možná i žádná — naměřeno: ${PRIKLADY_DUPLICITY.length} / ${je} / ${mozna} / ${zadna}`,
    PRIKLADY_DUPLICITY.length >= 12 && je >= 2 && mozna >= 4 && zadna >= 4)
  const rozdily = PRIKLADY_DUPLICITY.filter((p) =>
    T.stavDuplicity({ status: p.stav, is_duplicate: p.duplicita, duplicita_rozhodnuti: p.rozhodnuti }) !== p.ocekavano)
  ok(`stavDuplicity = app.faktura_duplicita na všech příkladech — rozdíly: ${rozdily.map((p) => JSON.stringify(p)).join('; ') || 'žádné'}`,
    PRIKLADY_DUPLICITY.length > 0 && rozdily.length === 0)

  const sNull = PRIKLADY_VNITRNI.filter((p) => p.ocekavano === null).length
  ok(`příklady vnitřního stavu: aspoň 10, i nečitelné (null) — naměřeno: ${PRIKLADY_VNITRNI.length} / ${sNull}`,
    PRIKLADY_VNITRNI.length >= 10 && sNull >= 3)
  const rozdilyV = PRIKLADY_VNITRNI.filter((p) => T.vnitrniStav(p.stav) !== p.ocekavano)
  ok(`vnitrniStav = app.faktura_vnitrni_stav na všech příkladech — rozdíly: ${rozdilyV.map((p) => `${JSON.stringify(p.stav)} → ${JSON.stringify(T.vnitrniStav(p.stav))}`).join('; ') || 'žádné'}`,
    PRIKLADY_VNITRNI.length > 0 && rozdilyV.length === 0)
}

/* --- 2. Součty: předpona, příznak a rozhodnutí -------------------------------- */

console.log('\n== jeNezaplacena a rozpadOtevrenych: předpona = příznak, „je" nikde, „není" zpátky ==')
const f = (o) => ({
  id: o.id ?? 'x', status: o.stav ?? 'Neuhrazeno', is_duplicate: o.dup ?? false, is_archived: o.archiv ?? false,
  duplicita_rozhodnuti: o.roz, castka_haleru: o.h ?? 10000, currency: o.mena ?? 'CZK',
})
{
  const pripady = [
    ['běžná nezaplacená', f({}), 'otevreno'],
    ['Částečně uhrazeno', f({ stav: 'Částečně uhrazeno' }), 'otevreno'],
    ['Ke kontrole úhrady', f({ stav: 'Ke kontrole úhrady' }), 'otevreno'],
    ['příznak', f({ dup: true }), 'mozna_duplicita'],
    ['předpona', f({ stav: 'Duplicitní - zkontrolovat (Neuhrazeno)' }), 'mozna_duplicita'],
    ['předpona malými', f({ stav: 'duplicitní - zkontrolovat (Neuhrazeno)' }), 'mozna_duplicita'],
    ['předpona kolem Uhrazeno', f({ stav: 'Duplicitní - zkontrolovat (Uhrazeno)' }), null],
    ['předpona kolem Ke schválení', f({ stav: 'Duplicitní - zkontrolovat (Ke schválení)' }), null],
    // Předpona bez diakritiky (stará databáze Faktur, dotaz 3.9 zkoušky 11, 16. 12.).
    ['předpona bez diakritiky', f({ stav: 'Duplicitni - zkontrolovat (Neuhrazeno)' }), 'mozna_duplicita'],
    ['předpona bez diakritiky kolem Ke schválení (s příznakem, jako živé řádky)', f({ dup: true, stav: 'Duplicitni - zkontrolovat (Ke schválení)' }), null],
    ['předpona bez diakritiky kolem Uhrazeno', f({ stav: 'Duplicitni - zkontrolovat (Uhrazeno)' }), null],
    ['rozhodnuto „je"', f({ dup: true, roz: 'je' }), null],
    ['rozhodnuto „je" s předponou', f({ dup: true, roz: 'je', stav: 'Duplicitní - zkontrolovat (Neuhrazeno)' }), null],
    ['rozhodnuto „možná"', f({ dup: true, roz: 'mozna' }), 'mozna_duplicita'],
    ['rozhodnuto „není"', f({ roz: 'neni' }), 'otevreno'],
    ['archiv', f({ archiv: true }), null],
    ['archivovaná možná duplicita', f({ archiv: true, dup: true }), null],
    ['upomínka', f({ stav: 'Upomínka - zkontrolovat' }), 'upominka'],
    ['UPOMÍNKA velkými', f({ stav: 'UPOMÍNKA k úhradě' }), 'upominka'],
    ['upomínka s příznakem = možná duplicita', f({ stav: 'Upomínka - zkontrolovat', dup: true }), 'mozna_duplicita'],
    ['Uhrazeno', f({ stav: 'Uhrazeno' }), null],
    ['Ke schválení', f({ stav: 'Ke schválení' }), null],
    ['Odmítnuto', f({ stav: 'Odmítnuto' }), null],
  ]
  for (const [nazev, faktura, ocekavano] of pripady) {
    ok(`${nazev} → ${ocekavano ?? 'nikam'} — naměřeno: ${T.slozkaOtevrenych(faktura) ?? 'nikam'}`, T.slozkaOtevrenych(faktura) === ocekavano)
  }
  ok('jeNezaplacena = složka „otevreno" (možná duplicita ani upomínka ne)',
    pripady.every(([, faktura, ocekavano]) => T.jeNezaplacena(faktura) === (ocekavano === 'otevreno')))
  ok('fronta Ke schválení: běžný dokument ano; příznak, předpona, „je", archiv ne; „není" ano',
    T.jeVeFronteKeSchvaleni(f({ stav: 'Ke schválení' }))
    && !T.jeVeFronteKeSchvaleni(f({ stav: 'Ke schválení', dup: true }))
    && !T.jeVeFronteKeSchvaleni(f({ stav: 'Duplicitní - zkontrolovat (Ke schválení)' }))
    && !T.jeVeFronteKeSchvaleni(f({ stav: 'Ke schválení', dup: true, roz: 'je' }))
    && !T.jeVeFronteKeSchvaleni(f({ stav: 'Ke schválení', archiv: true }))
    && T.jeVeFronteKeSchvaleni(f({ stav: 'Ke schválení', roz: 'neni' })))

  const sada = [
    f({ id: 'a', h: 100000 }),
    f({ id: 'b', h: 50000, mena: '' }),
    f({ id: 'c', h: 20000, mena: 'EUR' }),
    f({ id: 'd', h: 30000, dup: true }),
    f({ id: 'e', h: 70000, stav: 'Duplicitní - zkontrolovat (Neuhrazeno)' }),
    f({ id: 'g', h: 99900, dup: true, roz: 'je' }),
    f({ id: 'h', h: 5000, stav: 'Upomínka - zkontrolovat' }),
    f({ id: 'i', h: 40000, roz: 'neni' }),
    f({ id: 'j', h: 11100, stav: 'Uhrazeno' }),
    f({ id: 'k', h: 22200, stav: 'Duplicitní - zkontrolovat (Uhrazeno)' }),
  ]
  const r = T.rozpadOtevrenych(sada)
  const text = (c) => c.map((x) => `${x.mena}:${x.castkaHaleru}`).join(',')
  ok(`otevřeno: CZK 1000 + 500 (prázdná měna) + 400 („není"), EUR zvlášť, CZK první — naměřeno: ${text(r.otevreno.castky)} (${r.otevreno.faktury.length})`,
    text(r.otevreno.castky) === 'CZK:190000,EUR:20000' && r.otevreno.faktury.length === 4)
  ok(`možné duplicity: příznak 300 + předpona 700, „je" ani předpona kolem Uhrazeno ne — naměřeno: ${text(r.mozna_duplicita.castky)} (${r.mozna_duplicita.faktury.length})`,
    text(r.mozna_duplicita.castky) === 'CZK:100000' && r.mozna_duplicita.faktury.length === 2)
  ok(`upomínky zvlášť — naměřeno: ${text(r.upominka.castky)} (${r.upominka.faktury.length})`,
    text(r.upominka.castky) === 'CZK:5000' && r.upominka.faktury.length === 1)
  const format = (castka, mena) => `${castka} ${mena}`
  const veta = D.vetaNavic(r, format)
  ok(`věta „navíc": možné duplicity 1000 CZK (2), upomínky 50 CZK (1) — naměřeno: ${veta}`,
    veta === 'navíc možné duplicity 1000 CZK (2), upomínky 50 CZK (1)')
  ok('bez možných duplicit a upomínek žádná věta', D.vetaNavic(T.rozpadOtevrenych([f({})]), format) === null)
  ok(`součty textem po měnách, nikdy dohromady — naměřeno: ${D.castkyOtevrenychTextem(r.otevreno.castky, format)}`,
    D.castkyOtevrenychTextem(r.otevreno.castky, format) === '1900 CZK · 200 EUR')
  ok('prázdný součet = 0 Kč', D.castkyOtevrenychTextem([], format) === '0 CZK')

  ok('karta dodavatele: příznak, předpona a „je" ne, „není" ano (jedna definice)',
    !R.pocitaSeDoKarty({ status: 'Neuhrazeno', is_duplicate: true })
    && !R.pocitaSeDoKarty({ status: 'Duplicitní - zkontrolovat (Uhrazeno)', is_duplicate: false })
    && !R.pocitaSeDoKarty({ status: 'Neuhrazeno', is_duplicate: true, duplicita_rozhodnuti: 'je' })
    && R.pocitaSeDoKarty({ status: 'Neuhrazeno', is_duplicate: false, duplicita_rozhodnuti: 'neni' }))
}

/* --- 3. Filtry do databáze = TS funkce (napodobenina PostgRESTu) -------------- */

console.log('\n== Filtry do databáze vyberou přesně to, co TS funkce ==')

/** ILIKE / LIKE vzor PostgRESTu (% i * = cokoli, _ = jeden znak). */
function vzor(p, velikost) {
  const re = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[%*]/g, '[\\s\\S]*').replace(/_/g, '[\\s\\S]')
  return new RegExp(`^${re}$`, velikost ? '' : 'i')
}
const porovnat = (hodnota, op, arg) => {
  if (hodnota === null || hodnota === undefined) return op === 'is' ? arg === 'null' : null
  switch (op) {
    case 'eq': return String(hodnota) === String(arg)
    case 'neq': return String(hodnota) !== String(arg)
    case 'is': return arg === 'true' ? hodnota === true : arg === 'false' ? hodnota === false : false
    case 'ilike': return vzor(arg, false).test(String(hodnota))
    case 'like': return vzor(arg, true).test(String(hodnota))
    case 'in': return arg.includes(String(hodnota))
    default: throw new Error(`neznámý operátor ${op}`)
  }
}
/** Rozebere seznam podmínek z .or() / and(): col.op.hodnota, hodnota v uvozovkách smí obsahovat čárky a závorky. */
function rozebratSeznam(s) {
  const casti = []
  let i = 0
  while (i < s.length) {
    if (s.startsWith('and(', i) || s.startsWith('or(', i)) {
      const druh = s.startsWith('and(', i) ? 'and' : 'or'
      let hloubka = 0
      let j = i + druh.length
      let vUvozovkach = false
      for (; j < s.length; j++) {
        if (s[j] === '"') vUvozovkach = !vUvozovkach
        if (vUvozovkach) continue
        if (s[j] === '(') hloubka++
        if (s[j] === ')') { hloubka--; if (hloubka === 0) break }
      }
      casti.push({ druh, deti: rozebratSeznam(s.slice(i + druh.length + 1, j)) })
      i = j + 1
    } else {
      const m = /^([a-z_]+)\.(not\.)?([a-z]+)\.("(?:[^"\\]|\\.)*"|[^,]*)/.exec(s.slice(i))
      if (!m) throw new Error(`nečitelná podmínka: ${s.slice(i)}`)
      const arg = m[4].startsWith('"') ? m[4].slice(1, -1).replace(/\\(.)/g, '$1') : m[4]
      casti.push({ sloupec: m[1], ne: Boolean(m[2]), op: m[3], arg })
      i += m[0].length
    }
    if (s[i] === ',') i++
  }
  return casti
}
const vyhodnotit = (podminka, radek) => {
  if (podminka.druh === 'and') return podminka.deti.every((d) => vyhodnotit(d, radek) === true)
  if (podminka.druh === 'or') return podminka.deti.some((d) => vyhodnotit(d, radek) === true)
  const v = porovnat(radek[podminka.sloupec], podminka.op, podminka.arg)
  return v === null ? null : podminka.ne ? !v : v
}
/** Napodobenina dotazu supabase-js: zapamatuje filtry, `vyber(radky)` je použije (NULL ≠ pravda jako v SQL). */
class Dotaz {
  constructor() { this.filtry = [] }
  eq(s, v) { this.filtry.push((r) => porovnat(r[s], 'eq', v)); return this }
  neq(s, v) { this.filtry.push((r) => porovnat(r[s], 'neq', v)); return this }
  is(s, v) { this.filtry.push((r) => porovnat(r[s], 'is', String(v))); return this }
  ilike(s, v) { this.filtry.push((r) => porovnat(r[s], 'ilike', v)); return this }
  in(s, v) { this.filtry.push((r) => porovnat(r[s], 'in', v.map(String))); return this }
  not(s, op, v) {
    // not('stav', 'in', '("a","b")') — seznam v závorkách, hodnoty v uvozovkách.
    const arg = op === 'in'
      ? (String(v).replace(/^\(|\)$/g, '').match(/"(?:[^"\\]|\\.)*"|[^,]+/g) ?? []).map((x) => x.replace(/^"|"$/g, ''))
      : String(v)
    this.filtry.push((r) => { const x = porovnat(r[s], op, arg); return x === null ? null : !x })
    return this
  }
  or(text) {
    const casti = rozebratSeznam(text)
    this.filtry.push((r) => casti.some((c) => vyhodnotit(c, r) === true))
    return this
  }
  vyber(radky) { return radky.filter((r) => this.filtry.every((fn) => fn(r) === true)) }
}

const STAVY = [
  'Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno', 'Uhrazeno', 'Ke schválení', 'Odmítnuto',
  'Upomínka - zkontrolovat', 'UPOMÍNKA k úhradě', 'upomínka', 'Nutná ruční kontrola (chybí VS)',
  'Duplicitní - zkontrolovat (Neuhrazeno)', 'Duplicitní - zkontrolovat (Uhrazeno)', 'Duplicitní - zkontrolovat (Ke schválení)',
  'duplicitní - zkontrolovat (Neuhrazeno)', 'Duplicitní', 'Duplicitní faktura',
  // Stará databáze Faktur psala předponu i bez diakritiky (dotaz 3.9 zkoušky 11, 16. 12.).
  'Duplicitni - zkontrolovat (Neuhrazeno)', 'Duplicitni - zkontrolovat (Ke schválení)', 'duplicitni - zkontrolovat (Uhrazeno)', 'Duplicitni', 'Neduplicitní stav', ' Duplicitní - zkontrolovat (Neuhrazeno)', '',
]
// Všechny kombinace, které CHECK faktury_duplicita_souhlasi dovolí.
const RADKY = []
for (const stav of STAVY) {
  for (const duplicita of [false, true]) {
    for (const archivovano of [false, true]) {
      const predpona = /^duplicitn[ií]/i.test(stav)
      const rozhodnuti = [null, ...(duplicita ? ['mozna', 'je'] : []), ...(!duplicita && !predpona ? ['neni'] : [])]
      for (const roz of rozhodnuti) {
        RADKY.push({ id: `r${RADKY.length}`, stav, duplicita, archivovano, duplicita_rozhodnuti: roz })
      }
    }
  }
}
const naFakturu = (r) => ({ status: r.stav, is_duplicate: r.duplicita, is_archived: r.archivovano, duplicita_rozhodnuti: r.duplicita_rozhodnuti })
const mnozina = (radky) => radky.map((r) => r.id).sort().join(',')
{
  ok(`kombinací sloupců aspoň 100 — naměřeno: ${RADKY.length}`, RADKY.length >= 100)
  const ts = (fn) => RADKY.filter((r) => fn(naFakturu(r)))
  const db = (fn) => fn(new Dotaz()).vyber(RADKY)
  const rozdil = (a, b) => {
    const x = new Set(a.map((r) => r.id))
    const y = new Set(b.map((r) => r.id))
    return [...a.filter((r) => !y.has(r.id)), ...b.filter((r) => !x.has(r.id))]
      .slice(0, 3).map((r) => `${JSON.stringify(r.stav)}/${r.duplicita}/${r.archivovano}/${r.duplicita_rozhodnuti}`).join('; ')
  }

  const otevreneTs = ts(T.jeNezaplacena)
  const otevreneDb = db(T.jenOtevreneKUhrade)
  ok(`jenOtevreneKUhrade = jeNezaplacena (${otevreneTs.length} řádků) — rozdíl: ${rozdil(otevreneTs, otevreneDb) || 'žádný'}`,
    otevreneTs.length >= 10 && mnozina(otevreneTs) === mnozina(otevreneDb))

  const bezTs = ts((x) => T.stavDuplicity(x) === null)
  const bezDb = db(T.bezDuplicit)
  ok(`bezDuplicit = stavDuplicity null (${bezTs.length} řádků) — rozdíl: ${rozdil(bezTs, bezDb) || 'žádný'}`,
    bezTs.length >= 10 && mnozina(bezTs) === mnozina(bezDb))

  const frontaTs = ts(T.jeVeFronteKeSchvaleni)
  const frontaDb = db(T.doFrontyKeSchvaleni)
  ok(`doFrontyKeSchvaleni = jeVeFronteKeSchvaleni (${frontaTs.length} řádků) — rozdíl: ${rozdil(frontaTs, frontaDb) || 'žádný'}`,
    frontaTs.length >= 1 && mnozina(frontaTs) === mnozina(frontaDb))

  const dupTs = ts((x) => T.stavDuplicity(x) !== null)
  const dupDb = new Dotaz().or(T.FILTR_DUPLICITY).vyber(RADKY)
  ok(`FILTR_DUPLICITY = stavDuplicity není null (${dupTs.length} řádků) — rozdíl: ${rozdil(dupTs, dupDb) || 'žádný'}`,
    dupTs.length >= 10 && mnozina(dupTs) === mnozina(dupDb))

  const vDupTs = RADKY.filter((r) => T.stavDuplicity(naFakturu(r)) !== null
    && (r.stav === T.STAV_KE_SCHVALENI || T.vnitrniStav(r.stav) === T.STAV_KE_SCHVALENI) && T.vnitrniStav(r.stav) !== null)
  const vDupDb = new Dotaz().or(T.FILTR_KE_SCHVALENI_V_DUPLICITACH).vyber(RADKY)
  ok(`FILTR_KE_SCHVALENI_V_DUPLICITACH = Ke schválení mezi duplicitami (${vDupTs.length} řádků) — rozdíl: ${rozdil(vDupTs, vDupDb) || 'žádný'}`,
    vDupTs.length >= 2 && mnozina(vDupTs) === mnozina(vDupDb))
}

/* --- 4. Všechna místa berou jednu definici ------------------------------------ */

console.log('\n== Všechna místa berou jednu definici z lib/faktury-types.ts ==')
const S = {
  prehled: 'app/[rozsah]/finance/faktury/page.tsx',
  layout: 'app/[rozsah]/finance/faktury/layout.tsx',
  dnes: 'app/[rozsah]/dnes/page.tsx',
  kalendar: 'app/[rozsah]/finance/faktury/kalendar/page.tsx',
  upominky: 'app/[rozsah]/finance/faktury/upominky/page.tsx',
  schvaleni: 'app/[rozsah]/finance/faktury/schvaleni/page.tsx',
  platby: 'app/[rozsah]/finance/platby/page.tsx',
  pozornost: 'lib/finance-pozornost.ts',
  registr: 'lib/dodavatel-registr.ts',
  dodavatele: 'app/[rozsah]/finance/faktury/dodavatele/page.tsx',
  prehledy: 'app/[rozsah]/finance/faktury/prehledy/page.tsx',
  seznam: 'app/[rozsah]/finance/faktury/seznam/page.tsx',
  akce: 'app/[rozsah]/finance/faktury/akce.ts',
  duplicity: 'app/[rozsah]/finance/faktury/duplicity/page.tsx',
  db: 'lib/faktury-duplicity-db.ts',
  sloupce: 'lib/faktury-sloupce.ts',
}
const Z = Object.fromEntries(Object.entries(S).map(([k, c]) => [k, bezKomentaru(cistJestli(c))]))
const ZDE = (k) => `${S[k]}`
{
  ok(`${ZDE('layout')}: Po splatnosti přes jenOtevreneKUhrade, Ke schválení přes doFrontyKeSchvaleni`,
    /jenOtevreneKUhrade\(fakturyFirmy\(/.test(Z.layout) && /doFrontyKeSchvaleni\(fakturyFirmy\(/.test(Z.layout)
    && !/\.(neq|eq)\(\s*['"]stav['"]/.test(Z.layout))
  // Dnes: povolená výjimka zadání — mění se JEN filtr počtu Po splatnosti.
  const dnesFaktury = /const \[keKontrole, poSplatnosti\] = await Promise\.all\(\[([\s\S]*?)\]\);/.exec(Z.dnes)?.[1] ?? ''
  ok(`${ZDE('dnes')}: počet Po splatnosti přes jenOtevreneKUhrade, bez vlastního výčtu stavů`,
    /jenOtevreneKUhrade\(fakturyFirmy\(pristupFaktury, "id", \{ count: "exact", head: true \}\)\)\s*\.not\("splatnost", "is", null\)\.lt\("splatnost", dnesniDatum\)/.test(dnesFaktury)
    && !/STAV_UHRAZENO|STAV_KE_SCHVALENI|\.neq\("stav"/.test(dnesFaktury))
  for (const k of ['kalendar', 'upominky']) {
    ok(`${ZDE(k)}: bez archivu, rozpad přes rozpadOtevrenych s rozhodnutím, věta „navíc"`,
      /fakturyFirmy\(pristupFaktury, SLOUPCE_FAKTURY\)\.eq\('archivovano', false\)/.test(Z[k])
      && /rozpadOtevrenych\(await doplnitRozhodnutiOznacenym\(/.test(Z[k]) && /vetaNavic\(/.test(Z[k])
      && !/jeNezaplacena|is_duplicate/.test(Z[k]))
  }
  ok(`${ZDE('prehled')}: Otevřeno k úhradě a Po splatnosti z rozpadOtevrenych po měnách, věty „navíc", fronta přes jeVeFronteKeSchvaleni`,
    /rozpadOtevrenych\(faktury\)/.test(Z.prehled) && /rozpadOtevrenych\(faktury\.filter\(\(f\) => dniPoSplatnosti/.test(Z.prehled)
    && (Z.prehled.match(/vetaNavic\(/g) ?? []).length === 2 && /faktury\.filter\(jeVeFronteKeSchvaleni\)/.test(Z.prehled)
    && /castkyOtevrenychTextem\(otevrene\.otevreno\.castky/.test(Z.prehled) && /castkyOtevrenychTextem\(poSplatnostiRozpad\.otevreno\.castky/.test(Z.prehled)
    && !/faktury\[0\]\?\.currency/.test(Z.prehled) && /doplnitRozhodnutiOznacenym\(pristupFaktury, vse\)/.test(Z.prehled))
  ok(`${ZDE('schvaleni')}: fronta přes doFrontyKeSchvaleni, bez vlastního .eq('stav', …)`,
    /doFrontyKeSchvaleni\(fakturyFirmy\(pristupFaktury, SLOUPCE_FAKTURY\)\)/.test(Z.schvaleni) && !/\.eq\(\s*'stav'/.test(Z.schvaleni))

  // Dotazy, jejichž řádky jdou do jeNezaplacena/stavDuplicity, musí načíst SLOUPCE_OTEVRENYCH.
  const castiOtevrenych = T.SLOUPCE_OTEVRENYCH.split(',').map((c) => c.trim())
  const maSloupce = (vycet) => castiOtevrenych.every((c) => vycet.split(',').map((x) => x.trim()).includes(c))
  const vycetPlateb = /fakturyFirmy\(pristupFaktury,\s*'([^']*)'\)\s*\.eq\('archivovano', false\)/.exec(Z.platby)?.[1] ?? ''
  ok(`${ZDE('platby')}: nabídka k párování .filter(jeNezaplacena) a výčet má ${T.SLOUPCE_OTEVRENYCH}`,
    /\.filter\(jeNezaplacena\)/.test(Z.platby) && maSloupce(vycetPlateb))
  const vycetPozornosti = /fakturyFirmy\(pristupFaktury,\s*'([^']*)'\)/.exec(Z.pozornost)?.[1] ?? ''
  ok(`${ZDE('pozornost')}: výčet má ${T.SLOUPCE_OTEVRENYCH}, ke kontrole bez duplicit, vlastní řádek Možné duplicity`,
    maSloupce(vycetPozornosti) && /potrebujeKontrolu\(f\) && stavDuplicity\(f\) === null/.test(Z.pozornost)
    && /klic: 'faktury-mozne-duplicity'/.test(Z.pozornost) && /finance\/faktury\/duplicity/.test(Z.pozornost)
    && !/return \[\]/.test(Z.pozornost))
  const karta = /export function pocitaSeDoKarty\([\s\S]*?\n\}/.exec(Z.registr)?.[0] ?? ''
  ok(`${ZDE('registr')}: karta dodavatele přes stavDuplicity, otevřené přes jeNezaplacena, bez vlastního „duplicitní"`,
    /stavDuplicity\(f\) !== null/.test(karta) && !/duplicitn|is_duplicate === true/i.test(karta) && /jeNezaplacena\(f\)/.test(Z.registr))
  ok(`${ZDE('dodavatele')}: karty jen přes seskupitPodleDodavatele (lib/dodavatel-registr.ts), bez vlastního filtru duplicit`,
    /seskupitPodleDodavatele\(/.test(Z.dodavatele) && !/is_duplicate|duplicitn|Duplicitn/.test(Z.dodavatele))
  ok(`${ZDE('prehledy')}: „je" mimo přehled nákladů (doNakladuPrehledu), karta Možné duplicity přes stavDuplicity a odkaz na Možné duplicity`,
    /doNakladuPrehledu\(f, rozhodnutiNactena\)/.test(Z.prehledy) && /stavDuplicity\(f\) === 'mozna'/.test(Z.prehledy)
    && /finance\/faktury\/duplicity/.test(Z.prehledy) && !/f\.is_duplicate/.test(Z.prehledy))
  // Nález kontroly 11: bez načteného rozhodnutí se „je" tvářilo jako „možná"
  // a v Přehledech se započítalo do nákladů.
  ok(`${ZDE('prehledy')}: stav načtení rozhodnutí jde z doplnitRozhodnutiOznacenymSeStavem až do filtru a nenačtené se ohlásí`,
    /doplnitRozhodnutiOznacenymSeStavem\(pristupFaktury, vse\)/.test(Z.prehledy)
    && /rozhodnutiNactena: sRozhodnutim\.rozhodnutiNactena/.test(Z.prehledy)
    && /const \{ faktury: vsechny, registr, rozhodnutiNactena \} = await nactiFaktury\(tenantId\)/.test(Z.prehledy)
    && /const vynechaneOznacene = rozhodnutiNactena \? 0 : vsechny\.filter\(\(f\) => stavDuplicity\(f\) !== null\)\.length/.test(Z.prehledy)
    && /\{vynechaneOznacene > 0 \? \(\s*<p role="status"[^>]*>\s*Rozhodnutí o duplicitách se nepodařilo načíst/.test(Z.prehledy))
  {
    // Skutečný lib/faktury-duplicity-db.ts; podstrčený je jen dotaz pod ním.
    const js = (kod) => 'data:text/javascript;base64,' + Buffer.from(kod, 'utf8').toString('base64')
    let db = null
    try {
      db = await nactiModul('lib/faktury-duplicity-db.ts', [
        ['server-only', js('')],
        ['./supabase/dotaz.ts', adresaModulu('lib/supabase/dotaz.ts', [['server-only', js('')]])],
        ['./faktury-pristup.ts', js(`export function fakturyFirmy(p) {
          p.dotazu += 1
          const d = { in: (sloupec, hodnoty) => { p.ptal = [...(p.ptal ?? []), ...hodnoty]; return d }, not: () => d, then: (ok, ne) => Promise.resolve(p.odpoved).then(ok, ne) }
          return d
        }`)],
      ])
    } catch (e) {
      console.log(`        (modul se nenačetl: ${e?.message ?? e})`)
    }
    const puvodniVypis = console.error
    const zkus = async (odpoved, faktury = [{ id: 'a', status: 'Neuhrazeno', is_duplicate: true }, { id: 'b', status: 'Neuhrazeno', is_duplicate: false }]) => {
      const p = { odpoved, dotazu: 0 }
      console.error = () => {}
      try {
        const r = await db.doplnitRozhodnutiOznacenymSeStavem(p, faktury)
        return `${r.rozhodnutiNactena}|${r.faktury.map((f) => f.duplicita_rozhodnuti ?? '-').join(',')}|dotazů ${p.dotazu}`
      } catch (e) {
        return `výjimka ${e?.message ?? e}`
      } finally {
        console.error = puvodniVypis
      }
    }
    const radek = { id: 'a', duplicita_rozhodnuti: 'je', duplicita_original: null, duplicita_shoda: 'soubor', duplicita_vysvetleni: null, duplicita_rozhodnuto_kdy: null }
    const nactene = await zkus({ data: [radek], error: null })
    const chyba = await zkus({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })
    const bezSloupce = await zkus({ data: null, error: { code: '42703', message: 'column faktury.duplicita_rozhodnuti does not exist' } })
    const bezSloupceRest = await zkus({ data: null, error: { code: 'PGRST204', message: 'Could not find the column' } })
    const bezOznacenych = await zkus({ data: null, error: { code: '57014', message: 'x' } }, [{ id: 'b', status: 'Neuhrazeno', is_duplicate: false }])
    ok('rozhodnutí o označených: načtené se doplní; chyba dotazu = nenačteno (ne „žádná rozhodnutí")',
      nactene === 'true|je,-|dotazů 1' && chyba === 'false|-,-|dotazů 1')
    ok('rozhodnutí před nasazením migrace (42703, PGRST204): sloupec není, tedy žádná rozhodnutí — načteno, Přehledy nic nevynechají',
      bezSloupce === 'true|-,-|dotazů 1' && bezSloupceRest === 'true|-,-|dotazů 1')
    ok('bez označených faktur se na rozhodnutí neptá a platí za načtené', bezOznacenych === 'true|-|dotazů 0')
    // Kontrola kroku 7 (26. 12.): „je" u STARÉHO řádku s předponou nechá
    // předponu a nastaví příznak (p9 ve scénáři krok117). Na rozhodnutí se
    // musí ptát i u něj, jinak se v Přehledech započte podruhé (prehledy/
    // page.tsx počítá součty v TS, druhá linie v DB tu není). Jediný řádek:
    // falešný dotaz vrací odpověď bez ohledu na .in(), neoznačený řádek
    // vedle by rozbití zamaskoval — proto se čte i to, na co se ptal.
    let predpona = '(nespuštěno)'
    try {
      const pk = { odpoved: { data: [{ id: 'k', duplicita_rozhodnuti: 'je', duplicita_original: 'o', duplicita_shoda: 'udaje', duplicita_vysvetleni: null, duplicita_rozhodnuto_kdy: null }], error: null }, dotazu: 0 }
      const r = await db.doplnitRozhodnutiOznacenymSeStavem(pk, [{ id: 'k', status: 'Duplicitní - zkontrolovat (Neuhrazeno)', is_duplicate: true }])
      const k = r.faktury.find((f) => f.id === 'k')
      predpona = `${r.rozhodnutiNactena}|${k?.duplicita_rozhodnuti ?? '-'}|dotazů ${pk.dotazu}|ptal se na ${JSON.stringify(pk.ptal ?? null)}|doNakladu ${D.doNakladuPrehledu(k, r.rozhodnutiNactena)}`
    } catch (e) {
      predpona = `výjimka ${e?.message ?? e}`
    }
    ok(`rozhodnutí o označených: „je" u starého řádku s předponou se načte (ptá se na něj) a do nákladů Přehledů nejde — naměřeno: ${predpona}`,
      predpona === 'true|je|dotazů 1|ptal se na ["k"]|doNakladu false')
  }
  ok('doNakladuPrehledu: načtené — „je" ne, „možná" a „není" ano; nenačtené — žádná označená (příznak, předpona), neoznačená ano', () => {
    const fa = (o) => ({ status: o.stav ?? 'Neuhrazeno', is_duplicate: o.dup ?? false, duplicita_rozhodnuti: o.roz })
    return D.doNakladuPrehledu(fa({ dup: true, roz: 'je' }), true) === false
      && D.doNakladuPrehledu(fa({ dup: true, roz: 'mozna' }), true) === true
      && D.doNakladuPrehledu(fa({ roz: 'neni' }), true) === true
      && D.doNakladuPrehledu(fa({}), true) === true
      && D.doNakladuPrehledu(fa({ dup: true }), false) === false
      && D.doNakladuPrehledu(fa({ stav: 'Duplicitní - zkontrolovat (Neuhrazeno)' }), false) === false
      && D.doNakladuPrehledu(fa({}), false) === true
  })
  ok(`${ZDE('sloupce')}: rozhodnutí NENÍ v SLOUPCE_FAKTURY (appka může předběhnout migraci)`,
    Z.sloupce.length > 0 && !/duplicita_rozhodnuti|duplicita_original/.test(Z.sloupce))

  // Nikdo jiný nemá vlastní definici: žádné „Duplicitní%", startsWith('duplicitní'),
  // .eq('duplicita', false) ani filtr jen podle příznaku. Příjem a převod se
  // nemění (zadání), převod duplicitu jen přenáší.
  const soubory = []
  const projit = (adresar) => {
    for (const jmeno of readdirSync(adresar)) {
      const cesta = join(adresar, jmeno).split('\\').join('/')
      if (statSync(cesta).isDirectory()) projit(cesta)
      else if (/\.(ts|tsx)$/.test(jmeno)) soubory.push(cesta)
    }
  }
  projit('app')
  projit('lib')
  const vyjimky = (c) => c === 'lib/faktury-types.ts' || /^lib\/faktury-(prijem|prevod)/.test(c) || c.startsWith('app/api/uloha/faktury-z-emailu')
  const VLASTNI = [
    /['"`]Duplicitní%/, /['"`]Duplicitni%/, /ilike\.\\?"?Duplicitn/, /startsWith\(\s*['"]duplicitn/i, /\.eq\(\s*['"]duplicita['"]\s*,\s*false/,
    /\.filter\(\(\w+\) => !?\w+\.is_duplicate\)/, /&& !\w+\.is_duplicate\b/, /\.is_duplicate \? /,
  ]
  const vlastni = soubory.filter((c) => !vyjimky(c)).flatMap((c) => {
    const z = bezKomentaru(cist(c))
    return VLASTNI.filter((v) => v.test(z)).map((v) => `${c} (${v.source})`)
  })
  ok(`prošlo aspoň 200 souborů a nikdo mimo lib/faktury-types.ts nemá vlastní definici duplicity — našel jsem: ${vlastni.join('; ') || 'nic'} (souborů ${soubory.length})`,
    soubory.length >= 200 && vlastni.length === 0)
}

/* --- 5. Akce: nic se nemaže, odmítá se jen vybraný doklad --------------------- */

console.log('\n== Akce: „Není faktura" jen vybraný doklad, duplicita se nemaže, rozhodnutí přes RPC ==')
const telo = (zdroj, jmeno) => {
  const a = zdroj.indexOf(`export async function ${jmeno}(`)
  if (a < 0) return ''
  const b = zdroj.indexOf('\nexport ', a + 10)
  return zdroj.slice(a, b < 0 ? undefined : b)
}
{
  const odmitnout = telo(Z.akce, 'odmitnoutAZapamatovat')
  ok('odmitnoutAZapamatovat: nemaže (.delete) a nevyřazuje hromadně (najitSouvisejiciFaktury, .in(\'id\'))',
    odmitnout.length > 200 && !/\.delete\(/.test(odmitnout) && !/najitSouvisejiciFaktury\(/.test(odmitnout) && !/\.in\(\s*'id'/.test(odmitnout))
  ok('odmitnoutAZapamatovat: jen vybraný doklad — update stav Odmítnuto + archiv s .eq(\'id\', id) a kontrolou změněných řádků',
    /\.update\(\{ stav: STAV_ODMITNUTO, poznamka_kontroly: poznamka, archivovano: true \}\)\s*\.eq\('tenant_id', p\.tenantId\)\.eq\('id', id\)\s*\.select\('id'\)/.test(odmitnout)
    && /if \(!zmeneno \|\| zmeneno\.length === 0\)/.test(odmitnout))
  ok('odmitnoutAZapamatovat: (možnou) duplicitu odmítne dřív než update, vzor dál zapamatuje',
    /if \(stavDuplicity\(faktura!\) !== null\) chyba\(JE_DUPLICITA\)/.test(odmitnout)
    && odmitnout.indexOf('stavDuplicity(faktura!)') < odmitnout.indexOf('.update(')
    && /from\('faktury_vzory_odmitnuti'\)\.insert\(/.test(odmitnout))
  ok('hromadné vyřazení (vyradSouvisejiciFaktury) zmizelo, seznam hlásí ?odmitnuto místo ?vyrazeno',
    !/vyradSouvisejiciFaktury/.test(Z.akce) && /seznam\?odmitnuto=1/.test(odmitnout) && !/vyrazeno/.test(Z.seznam))
  for (const jmeno of ['smazatFakturu', 'odmitnoutFakturu']) {
    const t = telo(Z.akce, jmeno)
    ok(`${jmeno}: (možnou) duplicitu odmítne dřív, než zavolá .delete()`,
      /if \(\(await duplicitaFaktury\(p, id\)\) === true\)/.test(t) && t.indexOf('duplicitaFaktury(') < t.indexOf('.delete('))
  }
  ok('duplicitaFaktury čte stav i příznak a ptá se stavDuplicity',
    /fakturyFirmy\(p, 'status:stav, is_duplicate:duplicita'\)/.test(Z.akce) && /stavDuplicity\(data as unknown as/.test(Z.akce))

  const rozhodnout = telo(Z.akce, 'rozhodnoutDuplicitu')
  const rpc = /create function public\.rozhodnout_duplicitu_faktury\(([^)]*)\)/.exec(MIGRACE)?.[1] ?? ''
  const parametry = [...rpc.matchAll(/(p_\w+)/g)].map((m) => m[1])
  ok(`rozhodnoutDuplicitu: RPC rozhodnout_duplicitu_faktury se stejnými parametry jako migrace (${parametry.join(', ')}) a právem faktury.manage za firmu`,
    parametry.length === 4 && /rpc\('rozhodnout_duplicitu_faktury', \{/.test(rozhodnout)
    && parametry.every((p) => new RegExp(`\\b${p}:`).test(rozhodnout))
    && /pripravit\(TENANT_SCOPE_SEGMENT, 'faktury\.manage'\)/.test(rozhodnout) && !/\.from\('faktury'\)/.test(rozhodnout))
  ok('rozhodnoutDuplicitu: „není" bez důvodu (aspoň 5 znaků) se ani neodešle',
    /if \(rozhodnuti === 'neni' && vysvetleni\.length < 5\)/.test(rozhodnout))

  ok(`${ZDE('seznam')}: „Není faktura" jen u faktury, která duplicitou není; duplicita má místo Smazat odkaz na rozhodnutí`,
    /stavDuplicity\(f\) === null/.test(Z.seznam) && /Rozhodnout o duplicitě/.test(Z.seznam) && /finance\/faktury\/duplicity/.test(Z.seznam))
  // Nález kontroly 12: Možné duplicity ukazují jen nearchivované — odkaz
  // u archivované duplicity vedl na stránku, kde není.
  ok(`${ZDE('seznam')}: archivovaná duplicita má místo odkazu text „po Obnovit", odkaz Rozhodnout jen u nearchivované`,
    /\{stavDuplicity\(f\) !== null && f\.is_archived \? \(\s*<span[^>]*>\s*V archivu — o duplicitě rozhodnete po Obnovit\s*<\/span>\s*\) : stavDuplicity\(f\) !== null \? \(\s*<Link href=\{`\/\$\{rozsah\}\/finance\/faktury\/duplicity`\}[^>]*>\s*Rozhodnout o duplicitě/.test(Z.seznam))
  // Druhé kolo kontroly: totéž platí pro štítek ve sloupci Stav — u
  // archivované je to text, ne odkaz na stránku, kde faktura není.
  ok(`${ZDE('seznam')}: štítek „Možná duplicita" je odkaz jen u nearchivované, v archivu text „po Obnovit"`,
    /\) : stavDuplicity\(f\) === 'mozna' && f\.is_archived \? \(\s*<span title="Možná duplicita v archivu — rozhodnete o ní po Obnovit"[^>]*>\s*Možná duplicita\s*<\/span>\s*\) : stavDuplicity\(f\) === 'mozna' \? \(\s*<Link href=\{`\/\$\{rozsah\}\/finance\/faktury\/duplicity`\}/.test(Z.seznam)
    && (Z.seznam.match(/finance\/faktury\/duplicity`/g) ?? []).length === 2)
  ok('hlášky o mazání duplicit říkají, že archivovanou je potřeba nejdřív obnovit (databáze u kopie i originálu, appka)',
    /nejde smazat — rozhodněte o ní v Možných duplicitách \(z archivu ji nejdřív obnovte\)/.test(MIGRACE)
    && /Rozhodněte o nich v Možných duplicitách \(ty v archivu nejdřív obnovte\)/.test(MIGRACE)
    && /const JE_DUPLICITA = '[^']*\(z archivu ji nejdřív obnovte\)\.'/.test(Z.akce))
  // Třetí kolo kontroly: ostatní potvrzené doklady můžou být v archivu, kde
  // tlačítka nemají.
  ok('hláška „jeden musí zůstat" radí i u archivovaných dokladů: předtím obnovit',
    /jeden musí zůstat, jinak by závazek zmizel ze součtů\. Nechte tenhle \(„Není duplicita"\), nebo u ostatních nejdřív zvolte „Přece jen není duplicita" \(z archivu je předtím obnovte\)\./.test(MIGRACE))

  const d = Z.duplicity
  ok(`${ZDE('duplicity')}: pobočku odmítá prvním řádkem, ptá se brány a práva, načte a seskupí, formuláře volají rozhodnoutDuplicitu`,
    /const \{ rozsah \} = await params\n(?:\s*\/\/[^\n]*\n)*\s*if \(!jeRozsahFirmy\(rozsah\)\) return null/.test(cistJestli(S.duplicity))
    && /pristupKFakturam\(tenantId\)/.test(d) && /zkusPristup\(tenantId, 'faktury\.manage', rozsah\)/.test(d)
    && /fakturyKDuplicitam\(pristupFaktury\)/.test(d) && /seskupitDuplicity\(/.test(d)
    && (d.match(/action=\{rozhodnoutDuplicitu\}/g) ?? []).length === 2)
  // Nález kontroly 7: porovnání dodavatele stojí na IČO firmy — prázdné nebo
  // neplatné se musí říct i tady, ne jen v Návrzích sloučení.
  ok(`${ZDE('duplicity')}: načte IČO firmy a ukáže upozorneniIcaFirmy (i když se IČO nenačte)`,
    /pristupFaktury\.supabase\.from\('tenants'\)\.select\('ico'\)\.eq\('id', tenantId\)\.maybeSingle\(\)/.test(d)
    && /: upozorneniIcaFirmy\(\(firmaDotaz\.data as \{ ico\?: string \| null \} \| null\)\?\.ico \?\? null\)/.test(d)
    && /const upozorneniFirmy = firmaDotaz\.error\s*\? 'IČO firmy se nepodařilo načíst/.test(d)
    && /\{upozorneniFirmy \? \(\s*<p role="status"[^>]*>\s*\{upozorneniFirmy\}/.test(d))
  ok(`${ZDE('duplicity')}: „Není duplicita" má povinný důvod (required, minLength 5, maxLength 500)`,
    /name="rozhodnuti" value="neni"[\s\S]{0,400}name="vysvetleni" required minLength=\{5\} maxLength=\{500\}/.test(d))
}

/* --- 6. Obrazovka Možné duplicity: skupiny vedle sebe ------------------------- */

console.log('\n== Možné duplicity: originál a kopie vedle sebe, upozornění ==')
const faktura = (o) => ({
  id: o.id, supplier: o.dodavatel ?? 'Makro', invoice_number: 'cislo' in o ? o.cislo : 'F-1', castka_haleru: o.h ?? 10000, currency: o.mena ?? 'CZK',
  issue_date: o.datum ?? '2026-11-01', status: o.stav ?? 'Neuhrazeno', is_duplicate: o.dup ?? false, is_archived: false,
  created_at: o.vytvoreno ?? '2026-11-01T10:00:00Z', received_at: o.prijato ?? '2026-11-01T10:00:00Z',
})
const roz = (id, r, original, shoda = 'udaje', vysvetleni = null) => [id, { id, rozhodnuti: r, original, shoda, vysvetleni, kdy: null }]
{
  const orig = faktura({ id: 'o1', vytvoreno: '2026-11-01T08:00:00Z', prijato: '2026-11-01T08:00:00Z' })
  const kopie = faktura({ id: 'k1', dup: true, prijato: '2026-11-02T08:00:00Z' })
  const kopieJe = faktura({ id: 'k2', dup: true, cislo: 'F-9', prijato: '2026-11-03T08:00:00Z' })
  const origJe = faktura({ id: 'o2', cislo: 'F-9', vytvoreno: '2026-10-01T08:00:00Z', prijato: '2026-10-01T08:00:00Z' })
  const stara = faktura({ id: 'k3', stav: 'Duplicitní - zkontrolovat (Neuhrazeno)', cislo: 'F-5', dodavatel: 'Bidfood', prijato: '2026-11-04T08:00:00Z' })
  const staraOrig1 = faktura({ id: 'o3', cislo: 'F 5', dodavatel: 'Bidfood', vytvoreno: '2026-09-02T08:00:00Z' })
  const staraOrig0 = faktura({ id: 'o4', cislo: 'f-5', dodavatel: 'Bidfood', vytvoreno: '2026-09-01T08:00:00Z' })
  const jinyDodavatel = faktura({ id: 'o5', cislo: 'F-5', dodavatel: 'Bidfood s.r.o.', vytvoreno: '2026-08-01T08:00:00Z' })
  const sirotek = faktura({ id: 'k4', dup: true, cislo: null, prijato: '2026-11-05T08:00:00Z' })
  const neni = faktura({ id: 'k5', prijato: '2026-11-06T08:00:00Z' })
  const mapa = new Map([roz('k1', 'mozna', 'o1'), roz('k2', 'je', 'o2', 'soubor', 'Stejné PDF dvakrát'), roz('k5', 'neni', null)])
  const skupiny = D.seskupitDuplicity([kopie, kopieJe, stara, sirotek, neni], [orig, origJe, staraOrig1, staraOrig0, jinyDodavatel], mapa)
  const popis = skupiny.map((s) => `${s.klic}:${s.kopie.map((k) => `${k.faktura.id}/${k.stav}`).join('+')}`).join(' | ')
  ok(`originál podle odkazu z rozhodnutí — naměřeno: ${popis}`,
    skupiny.find((s) => s.klic === 'o1')?.kopie.map((k) => k.faktura.id).join() === 'k1')
  ok('stará předpona bez odkazu: nejstarší faktura se stejným TEXTEM dodavatele a číslem (bez mezer a velikosti), ne jiný zápis dodavatele',
    skupiny.find((s) => s.kopie.some((k) => k.faktura.id === 'k3'))?.original?.id === 'o4')
  ok('bez originálu vlastní skupina „bez-originalu:" s upozorněním',
    skupiny.find((s) => s.klic === 'bez-originalu:k4')?.kopie[0]?.upozorneni.some((u) => u.includes('Originál se nenašel')))
  ok('„Není duplicita" na obrazovce není; „je" ano, se shodou a poznámkou',
    !skupiny.some((s) => s.kopie.some((k) => k.faktura.id === 'k5'))
    && skupiny.find((s) => s.klic === 'o2')?.kopie[0]?.stav === 'je'
    && skupiny.find((s) => s.klic === 'o2')?.kopie[0]?.shoda === 'soubor'
    && skupiny.find((s) => s.klic === 'o2')?.kopie[0]?.vysvetleni === 'Stejné PDF dvakrát')
  ok(`skupiny čekající na rozhodnutí první, rozhodnuté („je") na konci — naměřeno: ${popis}`,
    skupiny.length === 4 && skupiny[skupiny.length - 1].klic === 'o2' && skupiny.slice(0, 3).every((s) => s.kopie.some((k) => k.stav === 'mozna')))
  ok('bez rozhodnutí (migrace ještě není) se označené ukážou jako „možná"',
    D.seskupitDuplicity([kopie], [orig], null).every((s) => s.kopie.every((k) => k.stav === 'mozna')))

  const upozorneni = (k, o) => D.rozdilyOdOriginalu(faktura(k), o ? faktura(o) : null).join(' ')
  ok('stejné číslo, jiná částka → „může jít o dobropis"',
    /dobropis/.test(upozorneni({ id: 'a', h: 500 }, { id: 'b', h: 1000 })))
  ok('jiná měna → „Jiná měna", ne dobropis', /Jiná měna/.test(upozorneni({ id: 'a', mena: 'EUR' }, { id: 'b' }))
    && !/dobropis/.test(upozorneni({ id: 'a', mena: 'EUR', h: 1 }, { id: 'b' })))
  ok('prázdná měna = CZK (žádné upozornění)', upozorneni({ id: 'a', mena: '' }, { id: 'b', mena: 'CZK' }) === '')
  ok('jiné datum a jiný zápis dodavatele se řeknou', /Jiné datum/.test(upozorneni({ id: 'a', datum: '2026-11-02' }, { id: 'b' }))
    && /Jinak zapsaný dodavatel/.test(upozorneni({ id: 'a', dodavatel: 'Makro ČR' }, { id: 'b' })))
  // Originál potvrzený jako duplicita: kopie by neměla zůstat bez dokladu.
  const oJe = faktura({ id: 'oj', dup: true, cislo: 'F-7' })
  const kJe = faktura({ id: 'kj', dup: true, cislo: 'F-7' })
  const sJe = (r) => D.seskupitDuplicity([oJe, kJe], [], new Map([roz('oj', r, null), roz('kj', 'mozna', 'oj')]))
    .find((s) => s.klic === 'oj')?.kopie.find((k) => k.faktura.id === 'kj')?.upozorneni.join(' ') ?? '(kopie chybí)'
  ok('kopie, jejíž originál je „je", to řekne; u „možná" originálu ne',
    /Originál už je sám potvrzený jako duplicita/.test(sJe('je')) && sJe('mozna') === '')
  // Originál, u kterého člověk řekl „není": může to být jiná faktura.
  const oNe = faktura({ id: 'on', cislo: 'F-8' })
  const kNe = faktura({ id: 'kn', dup: true, cislo: 'F-8' })
  const sNe = (rOrig, rKopie) => D.seskupitDuplicity([kNe], [oNe], new Map([roz('on', rOrig, null, null, 'Jiná dodávka'), roz('kn', rKopie, 'on')]))
    .find((s) => s.klic === 'on')?.kopie[0]?.upozorneni.join(' ') ?? '(kopie chybí)'
  ok('možná duplicita dokladu, u kterého je „není", ukáže to i s důvodem; potvrzená kopie ani originál bez rozhodnutí ne',
    /zvolili „Není duplicita" \(Jiná dodávka\) — „Je duplicita" tady potvrďte, jen když je tohle jeho kopie/.test(sNe('neni', 'mozna'))
    && sNe('neni', 'je') === '' && sNe(null, 'mozna') === '')
  {
    // Archivovaný originál není mezi duplicitami (ty jsou nearchivované),
    // jeho rozhodnutí se musí načíst zvlášť. Skutečné fakturyKDuplicitam
    // a seskupitDuplicity; podstrčený je jen dotaz pod nimi.
    const js = (kod) => 'data:text/javascript;base64,' + Buffer.from(kod, 'utf8').toString('base64')
    const radek = (id, archiv) => ({
      id, supplier: 'Makro', invoice_number: 'AR-1', castka_haleru: 10000, currency: 'CZK', issue_date: '2026-11-01',
      status: 'Neuhrazeno', is_duplicate: true, is_archived: archiv, created_at: '2026-11-01T10:00:00Z', received_at: '2026-11-01T10:00:00Z',
    })
    const zkus = async (archiv) => {
      const p = { faktury: [radek('ao', archiv), radek('ak', false)], rozhodnuti: [
        { id: 'ao', duplicita_rozhodnuti: 'je', duplicita_original: null }, { id: 'ak', duplicita_rozhodnuti: 'mozna', duplicita_original: 'ao' }] }
      try {
        const db = await nactiModul('lib/faktury-duplicity-db.ts', [
          ['server-only', js('')],
          ['./supabase/dotaz.ts', adresaModulu('lib/supabase/dotaz.ts', [['server-only', js('')]])],
          ['./faktury-pristup.ts', js(`export function fakturyFirmy(p, sloupce) {
            let radky = /duplicita_rozhodnuti/.test(sloupce) ? p.rozhodnuti : p.faktury
            const d = {
              eq: (s, h) => { if (s === 'archivovano') radky = radky.filter((r) => r.is_archived === h); return d },
              in: (s, h) => { radky = radky.filter((r) => h.includes(s === 'id' ? r.id : r.invoice_number)); return d },
              not: () => d, or: () => d, order: () => d, range: () => d,
              then: (ok, ne) => Promise.resolve({ data: radky, error: null }).then(ok, ne),
            }
            return d
          }`)],
        ])
        const n = await db.fakturyKDuplicitam(p)
        return D.seskupitDuplicity(n.duplicity, n.kandidati, n.rozhodnuti)
          .flatMap((s) => s.kopie).find((k) => k.faktura.id === 'ak')?.upozorneni.join(' ') ?? '(kopie chybí)'
      } catch (e) {
        return `výjimka ${e?.message ?? e}`
      }
    }
    const vArchivu = await zkus(true)
    const mimoArchiv = await zkus(false)
    ok(`kopie, jejíž originál je „je" a v archivu, to řekne a poradí Obnovit — naměřeno: ${vArchivu}`,
      /Originál už je sám potvrzený jako duplicita/.test(vArchivu) && /Je v archivu, rozhodnout o něm jinak jde až po Obnovit/.test(vArchivu))
    ok(`… u nearchivovaného originálu o archivu nemluví — naměřeno: ${mimoArchiv}`,
      /Originál už je sám potvrzený jako duplicita/.test(mimoArchiv) && !/archivu/.test(mimoArchiv))
  }
  ok('nečitelné rozhodnutí z řádku → null hodnoty, ne výjimka',
    D.rozhodnutiZRadku({ id: 'x', duplicita_rozhodnuti: 'snad', duplicita_shoda: 'obsah' })?.rozhodnuti === null
    && D.rozhodnutiZRadku({ id: 'x', duplicita_rozhodnuti: 'snad', duplicita_shoda: 'obsah' })?.shoda === null
    && D.rozhodnutiZRadku(null) === null)
}

/* --- 7. Suchý běh převodu předpon: jen čtení --------------------------------- */

console.log('\n== Suchý běh převodu předpon (docs/hlaseni/krok7-duplicity-suchy-beh.sql): jen SELECT ==')
{
  const suchy = bezSqlKomentaru(cistJestli('docs/hlaseni/krok7-duplicity-suchy-beh.sql'))
  const prikazy = suchy.split(';').map((p) => p.trim()).filter(Boolean)
  const bloky = (cistJestli('docs/hlaseni/krok7-duplicity-suchy-beh.sql').match(/^-- @\w+/gm) ?? []).length
  ok(`každý příkaz je SELECT/WITH, bloků „-- @název" tolik co příkazů — naměřeno: ${prikazy.length} příkazů, ${bloky} bloků`,
    prikazy.length >= 2 && prikazy.length === bloky && prikazy.every((p) => /^(select|with)\b/i.test(p)))
  ok('žádný zápis ani změna schématu (insert, update, delete, merge, create, alter, drop, truncate, grant, revoke, copy, call, do, set)',
    suchy.length > 0 && !/\b(insert|update|delete|merge|create|alter|drop|truncate|grant|revoke|copy|call|do|set\s+(role|session|local))\b/i.test(suchy))
  ok('scénář krok117 suchý běh pouští (\\ir) a hlídá, že public.faktury nezměnil',
    /^\\ir \.\.\/\.\.\/docs\/hlaseni\/krok7-duplicity-suchy-beh\.sql$/m.test(SCENAR) && /suchý běh převodu předpon proběhl a public\.faktury nezměnil/.test(SCENAR))
}

console.log(chyb === 0 ? '\nVšechno sedí' : `\n${chyb} kontrol NESEDÍ`)
process.exit(chyb === 0 ? 0 : 1)
