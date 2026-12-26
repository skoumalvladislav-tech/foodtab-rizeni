#!/usr/bin/env node
/**
 * Registr dodavatelů (Finance Fáze 0, krok 6) — lib/dodavatel-registr.ts,
 * filtr dodavatel_id (lib/faktury-filtry.ts) a to, že je obrazovky Faktur
 * doopravdy používají.
 *
 * Pusť `node scripts/finance-dodavatele.test.mjs`.
 *
 * Nejcennější kontroly:
 *   1. Skupina návrhu (IČO s kontrolní číslicí, ne IČO firmy, jinak
 *      normalizovaný název) dává v TS totéž co databáze — na příkladech,
 *      které leží JEDNOU ve scénáři krok116 (PRIKLADY_SKUPIN; databáze je
 *      ověří v PGlite/CI, tady TS).
 *   2. Karty dodavatelů: podle registru, jinak podle textu; měny se nikdy
 *      nesčítají; duplicity, upomínky, „Ke schválení" a „Odmítnuto" mimo
 *      součet; období podle započtených faktur; žádná faktura se neztratí.
 *   3. Návrhy: sporné IČO a cizí název nic nepředvybírají.
 *   4. Migrace a obrazovky: spoušť, která rozhoduje podle role, je
 *      invoker; zápis jen přes RPC; přístup prvním řádkem; odkaz do
 *      registru NENÍ v SLOUPCE_FAKTURY (appka může předběhnout migraci).
 *
 * Databázovou stranu (RLS, granty, spouště, RPC, sloučení a návrat)
 * zkouší supabase/tests/krok116_scenar.sql.
 */

import { existsSync, readFileSync } from 'node:fs'

const R = await import('../lib/dodavatel-registr.ts')
const { STAV_KE_SCHVALENI, STAV_ODMITNUTO } = await import('../lib/faktury-types.ts')
const { dodavatelIdZAdresy, pouzitFiltry } = await import('../lib/faktury-filtry.ts')
const { SLOUPCE_FAKTURY } = await import('../lib/faktury-sloupce.ts')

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
const bezKomentaru = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const bezSqlKomentaru = (s) => s.replace(/--.*$/gm, '')

const MIGRACE = cist('supabase/migrations/20261210150000_registr_dodavatelu.sql')
const MIGRACE_KOD = bezSqlKomentaru(MIGRACE)
const SCENAR = cist('supabase/tests/krok116_scenar.sql')

/* --- 1. Skupiny: tytéž příklady jako databáze -------------------------------- */

console.log('\n== Skupina návrhu: TS = databáze na sdílených příkladech ==')
const HODNOTA = String.raw`(null|'(?:[^']|'')*')`
const zHodnoty = (h) => (h === 'null' ? null : h.slice(1, -1).replace(/''/g, "'"))
const PRIKLADY = (() => {
  const zacatek = SCENAR.indexOf('-- PRIKLADY_SKUPIN_ZACATEK')
  const konec = SCENAR.indexOf('-- PRIKLADY_SKUPIN_KONEC')
  if (zacatek < 0 || konec < zacatek) return []
  const radek = new RegExp(String.raw`^\s*\(\s*${HODNOTA}\s*,\s*${HODNOTA}\s*,\s*${HODNOTA}\s*,\s*${HODNOTA}\s*\)`, 'gm')
  return [...SCENAR.slice(zacatek, konec).matchAll(radek)]
    .map((m) => ({ vlastni: zHodnoty(m[1]), ico: zHodnoty(m[2]), nazev: zHodnoty(m[3]), skupina: zHodnoty(m[4]) }))
})()
{
  const podleIco = PRIKLADY.filter((p) => p.skupina?.startsWith('ico:')).length
  const podleNazvu = PRIKLADY.filter((p) => p.skupina?.startsWith('nazev:')).length
  const zadna = PRIKLADY.filter((p) => p.skupina === null).length
  ok(`příklady skupin ze scénáře: aspoň 15, podle IČO, podle názvu i žádná — naměřeno: ${PRIKLADY.length} / ${podleIco} / ${podleNazvu} / ${zadna}`,
    PRIKLADY.length >= 15 && podleIco >= 4 && podleNazvu >= 4 && zadna >= 2)
  const rozdily = PRIKLADY.filter((p) => R.skupinaRegistru(p.vlastni, p.ico, p.nazev) !== p.skupina)
    .map((p) => `${JSON.stringify([p.vlastni, p.ico, p.nazev])} → ${R.skupinaRegistru(p.vlastni, p.ico, p.nazev)}`)
  ok(`skupinaRegistru dává u každého příkladu totéž co app.registr_skupina — rozdíly: ${rozdily.join('; ') || 'žádné'}`,
    PRIKLADY.length > 0 && rozdily.length === 0)
  ok('IČO se špatnou kontrolní číslicí (12345678) → skupina podle názvu, ne podle IČO',
    R.skupinaRegistru(null, '12345678', 'Makro') === 'nazev:makro')
  ok('IČO vlastní firmy nikdy nedá skupinu podle IČO (ani zapsané s CZ a mezerami)',
    R.skupinaRegistru('21249946', 'CZ 212 499 46', 'Omyl s.r.o.') === 'nazev:omyl'
    && R.skupinaRegistru('21249946', '21249946', '') === null)
  ok('bez vlastního IČO (firma ho nemá vyplněné) je stejné IČO běžná skupina podle IČO',
    R.skupinaRegistru(null, '21249946', 'Omyl') === 'ico:21249946')

  // Tvar skupiny: TS (jePlatnaSkupina) i CHECK v migraci přijmou každou
  // skupinu z příkladů; odmítnou rozbité tvary.
  const check = /skupina ~ '([^']+)'/.exec(MIGRACE)?.[1]
  const reCheck = check ? new RegExp(check) : null
  const skupiny = PRIKLADY.map((p) => p.skupina).filter(Boolean)
  ok(`CHECK skupiny v migraci nalezen a přijme každou skupinu z příkladů — naměřeno: ${check ?? 'nenalezen'}`,
    reCheck !== null && skupiny.length > 0 && skupiny.every((s) => reCheck.test(s)))
  ok('jePlatnaSkupina přijme každou skupinu z příkladů', skupiny.length > 0 && skupiny.every((s) => R.jePlatnaSkupina(s)))
  const spatne = ['ico:12345678', 'ico:1234567', 'ico:CZ12345679', 'nazev:', 'nazev:Pekárna', 'nazev:pekarna  novak', 'nazev: pekarna',
    'nazev:' + 'a'.repeat(301), 'pekarna', '', null, undefined, 42]
  const prosly = spatne.filter((s) => R.jePlatnaSkupina(s))
  ok(`jePlatnaSkupina odmítne rozbité tvary (špatná číslice, krátké IČO, CZ, diakritika, dvojitá mezera, > 300 znaků, bez předpony) — prošly: ${prosly.map((s) => JSON.stringify(s)).join(', ') || 'žádné'}`,
    prosly.length === 0)
}

/* --- 2. Názvy z formuláře (aliasy) ------------------------------------------- */

console.log('\n== Vybrané názvy (aliasy) z formuláře ==')
{
  ok('opakování se sloučí, prázdný název (doklady bez názvu) zůstane',
    JSON.stringify(R.vybraneNazvy(['pekarna novak', 'pekarna novak', ''])) === JSON.stringify(['pekarna novak', '']))
  ok('nenormalizovaný název (diakritika, velká písmena, právní forma) → null',
    R.vybraneNazvy(['Pekárna Novák']) === null && R.vybraneNazvy(['PEKARNA NOVAK']) === null
    && R.vybraneNazvy(['pekarna novak sro']) === null && R.vybraneNazvy(['pekarna novak']) !== null)
  ok('ne-text (podvržený formulář) → null', R.vybraneNazvy([42]) === null && R.vybraneNazvy([null]) === null)
  ok(`nejvýš ${R.NAZVU_NAJEDNOU} názvů, alias nejvýš ${R.DELKA_ALIASU} znaků`,
    R.vybraneNazvy(Array.from({ length: R.NAZVU_NAJEDNOU }, (_, i) => `n${i}`))?.length === R.NAZVU_NAJEDNOU
    && R.vybraneNazvy(Array.from({ length: R.NAZVU_NAJEDNOU + 1 }, (_, i) => `n${i}`)) === null
    && R.vybraneNazvy(['a'.repeat(R.DELKA_ALIASU)])?.length === 1
    && R.vybraneNazvy(['a'.repeat(R.DELKA_ALIASU + 1)]) === null)
  ok('meze odpovídají CHECK v migraci (500 názvů, alias 300 znaků)',
    MIGRACE.includes('cardinality(nazvy) between 1 and 500') && MIGRACE.includes('char_length(alias) <= 300')
    && R.NAZVU_NAJEDNOU === 500 && R.DELKA_ALIASU === 300)
}

/* --- 3. Karty dodavatelů ------------------------------------------------------ */

console.log('\n== Karty dodavatelů: registr, měny, co se nepočítá, období ==')
const faktura = (o) => ({
  id: o.id, supplier: o.supplier ?? null, supplier_ico: o.ico ?? null, castka_haleru: o.halere ?? 0,
  currency: o.mena ?? 'CZK', status: o.stav ?? 'Neuhrazeno', is_duplicate: o.duplicita ?? false,
  received_at: o.prijato ?? '2026-03-10T10:00:00Z', needs_review: false, due_date: '2099-01-01',
  supplier_id: o.dodavatel ?? null, is_archived: o.archiv ?? false,
})
{
  ok('počítá se běžná faktura i doklad ke kontrole úhrady',
    R.pocitaSeDoKarty({ status: 'Neuhrazeno', is_duplicate: false }) && R.pocitaSeDoKarty({ status: 'Ke kontrole úhrady', is_duplicate: false }))
  const nepocita = [
    ['duplicita', { status: 'Neuhrazeno', is_duplicate: true }],
    ['archiv', { status: 'Neuhrazeno', is_duplicate: false, is_archived: true }],
    ['Ke schválení', { status: STAV_KE_SCHVALENI, is_duplicate: false }],
    ['Odmítnuto', { status: STAV_ODMITNUTO, is_duplicate: false }],
    ['Duplicitní…', { status: 'Duplicitní faktura', is_duplicate: false }],
    ['Upomínka', { status: 'Upomínka', is_duplicate: false }],
    ['UPOMÍNKA velkými', { status: 'UPOMÍNKA k úhradě', is_duplicate: false }],
  ].filter(([, f]) => R.pocitaSeDoKarty(f)).map(([n]) => n)
  ok(`nepočítá se duplicita, archiv, Ke schválení, Odmítnuto, Duplicitní…, Upomínka — započteno omylem: ${nepocita.join(', ') || 'nic'}`,
    nepocita.length === 0)

  const A = '0a000000-0000-4000-8000-00000000000a'
  const registr = new Map([[A, { id: A, nazev: 'Makro Cash & Carry', ico: '12345679' }]])
  const faktury = [
    faktura({ id: 'f1', supplier: 'Makro', dodavatel: A, halere: 10000, prijato: '2026-01-05T09:00:00Z' }),
    faktura({ id: 'f2', supplier: 'MAKRO ČR s.r.o.', dodavatel: A, halere: 20000, prijato: '2026-02-01T09:00:00Z' }),
    faktura({ id: 'f3', supplier: 'Makro', dodavatel: A, halere: 5000, mena: 'EUR', prijato: '2026-01-20T09:00:00Z' }),
    faktura({ id: 'f4', supplier: 'Makro', dodavatel: A, halere: 99900, duplicita: true, prijato: '2025-12-01T09:00:00Z' }),
    faktura({ id: 'f5', supplier: 'Makro', dodavatel: A, halere: 77700, stav: STAV_KE_SCHVALENI, prijato: '2026-04-01T09:00:00Z' }),
    faktura({ id: 'f6', supplier: 'Makro', halere: 25000, ico: '12345679' }),
    faktura({ id: 'f7', supplier: 'Pekárna', halere: 50000, mena: '' }),
    faktura({ id: 'f8', supplier: null, halere: 1000 }),
  ]
  const karty = R.seskupitPodleDodavatele(faktury, registr)
  const kA = karty.find((k) => k.klic === `id:${A}`)
  const kMakroText = karty.find((k) => k.klic === 'text:Makro')
  const kPekarna = karty.find((k) => k.klic === 'text:Pekárna')
  ok(`dodavatel z registru = jedna karta přes různé zápisy názvu, jméno a IČO z registru — naměřeno: ${kA?.jmeno} / ${kA?.ico} / zápisů ${kA?.zapisuNazvu}`,
    kA?.jmeno === 'Makro Cash & Carry' && kA?.ico === '12345679' && kA?.zapisuNazvu === 2 && kA?.dodavatelId === A)
  ok(`faktura se stejným textem BEZ odkazu do registru je zvlášť (text se nesloučí sám) — naměřeno: ${kMakroText?.pocet}`,
    kMakroText?.pocet === 1 && kMakroText?.dodavatelId === null && kMakroText?.ico === '12345679')
  ok(`měny zvlášť, nikdy dohromady, CZK první — naměřeno: ${JSON.stringify(kA?.castky)}`,
    JSON.stringify(kA?.castky) === JSON.stringify([{ mena: 'CZK', castkaHaleru: 30000 }, { mena: 'EUR', castkaHaleru: 5000 }]))
  ok(`prázdná měna = CZK — naměřeno: ${JSON.stringify(kPekarna?.castky)}`,
    JSON.stringify(kPekarna?.castky) === JSON.stringify([{ mena: 'CZK', castkaHaleru: 50000 }]))
  ok(`měna jako app.mena_nebo_czk: malá písmena a mezery velkými, prázdná CZK — naměřeno: ${[R.menaFaktury('czk'), R.menaFaktury(' eur '), R.menaFaktury(''), R.menaFaktury(null)].join(' / ')}`,
    R.menaFaktury('czk') === 'CZK' && R.menaFaktury(' eur ') === 'EUR' && R.menaFaktury('') === 'CZK' && R.menaFaktury(null) === 'CZK')
  const kMalymi = R.seskupitPodleDodavatele([
    faktura({ id: 'm1', supplier: 'Mlékárna', halere: 100, mena: 'czk' }),
    faktura({ id: 'm2', supplier: 'Mlékárna', halere: 200, mena: 'CZK' }),
    faktura({ id: 'm3', supplier: 'Mlékárna', halere: 300, mena: 'eur' }),
  ], new Map()).find((k) => k.klic === 'text:Mlékárna')
  ok(`karta sečte czk a CZK do jedné CZK a eur pod EUR — naměřeno: ${JSON.stringify(kMalymi?.castky)}`,
    JSON.stringify(kMalymi?.castky) === JSON.stringify([{ mena: 'CZK', castkaHaleru: 300 }, { mena: 'EUR', castkaHaleru: 300 }]))
  ok(`duplicita a Ke schválení mimo součet i počet, ale spočítané jako vynechané — naměřeno: ${kA?.pocet} / ${kA?.vynechano}`,
    kA?.pocet === 3 && kA?.vynechano === 2)
  ok(`období jen ze započtených faktur (starší duplicita ani pozdější Ke schválení ho nenatáhnou) — naměřeno: ${kA?.od} – ${kA?.do}`,
    kA?.od === '2026-01-05T09:00:00Z' && kA?.do === '2026-02-01T09:00:00Z')
  ok('faktura bez názvu i bez odkazu do registru kartu nemá', !karty.some((k) => k.klic.includes('null')) && karty.length === 3)
  const vsechnyS = faktury.filter((f) => R.klicKarty(f) !== null)
  ok(`žádná faktura se neztratí: započtené + vynechané = faktury s dodavatelem — naměřeno: ${karty.reduce((s, k) => s + k.pocet + k.vynechano, 0)} z ${vsechnyS.length}`,
    karty.reduce((s, k) => s + k.pocet + k.vynechano, 0) === vsechnyS.length)
  const czkZapoctene = faktury.filter((f) => R.klicKarty(f) && R.pocitaSeDoKarty(f) && R.menaFaktury(f.currency) === 'CZK')
    .reduce((s, f) => s + f.castka_haleru, 0)
  ok(`součet CZK přes karty = součet CZK započtených faktur — naměřeno: ${karty.reduce((s, k) => s + R.castkaCzk(k.castky), 0)} z ${czkZapoctene}`,
    karty.reduce((s, k) => s + R.castkaCzk(k.castky), 0) === czkZapoctene)
  ok(`řazení podle součtu v CZK — naměřeno: ${karty.map((k) => k.klic).join(', ')}`,
    karty[0]?.klic === 'text:Pekárna' && karty[1]?.klic === `id:${A}` && karty[2]?.klic === 'text:Makro')
  const bezRegistru = R.seskupitPodleDodavatele(faktury, new Map()).find((k) => k.klic === `id:${A}`)
  ok(`dodavatel z registru, kterého obrazovka nenačetla: jméno = nejčastější zápis, IČO z dokladu — naměřeno: ${bezRegistru?.jmeno} / ${bezRegistru?.ico}`,
    bezRegistru?.jmeno === 'Makro' && bezRegistru?.ico === null)

  ok('popis období: jeden den, rozsah, nic', R.popisObdobi('2026-01-05T09:00:00Z', '2026-01-05T20:00:00Z') === 'Přijato 5. 1. 2026'
    && R.popisObdobi('2026-01-05T09:00:00Z', '2026-02-01T09:00:00Z') === 'Přijato 5. 1. 2026 – 1. 2. 2026'
    && R.popisObdobi(null, null) === 'Žádná započtená faktura')
  ok(`den přijetí v Praze, ne v UTC (31. 1. 23:30 UTC = 1. 2.) — naměřeno: ${R.denPrijeti('2026-01-31T23:30:00Z')}`,
    R.denPrijeti('2026-01-31T23:30:00Z') === '1. 2. 2026')
  ok('karta Podle dodavatele už nemá pevné „Od 1. 1. 2026" a popisek bere z popisObdobi',
    !bezKomentaru(cistJestli('app/[rozsah]/finance/faktury/dodavatele/page.tsx')).includes('Od 1. 1. 2026')
    && cistJestli('app/[rozsah]/finance/faktury/dodavatele/page.tsx').includes('popisObdobi(d.od, d.do)'))
  const fmt = (c, m) => `${c} ${m}`
  ok('částky textem: každá měna zvlášť, haléře na koruny, prázdné = 0 CZK',
    R.castkyTextem([{ mena: 'CZK', castkaHaleru: 12345 }, { mena: 'EUR', castkaHaleru: 50 }], fmt) === '123.45 CZK · 0.5 EUR'
    && R.castkyTextem([], fmt) === '0 CZK')
  ok('odkaz karty: dodavatel z registru přes dodavatel_id, jinak přes text',
    R.odkazNaFakturyDodavatele('firma', { dodavatelId: A, jmeno: 'X' }) === `/firma/finance/faktury/seznam?dodavatel_id=${A}`
    && R.odkazNaFakturyDodavatele('firma', { dodavatelId: null, jmeno: 'A & B' }) === '/firma/finance/faktury/seznam?dodavatel=A%20%26%20B')
}

/* --- 4. Filtr dodavatel_id ---------------------------------------------------- */

console.log('\n== Seznam a export: filtr dodavatel_id ==')
{
  const A = '0A000000-0000-4000-8000-00000000000A'
  ok('dodavatelIdZAdresy: UUID projde (malými), cokoli jiného ne',
    dodavatelIdZAdresy(A) === A.toLowerCase() && dodavatelIdZAdresy('abc') === undefined
    && dodavatelIdZAdresy(`${A}' or 1=1`) === undefined && dodavatelIdZAdresy(null) === undefined && dodavatelIdZAdresy('') === undefined)
  const volani = []
  const dotaz = new Proxy({}, { get: (_, metoda) => (...arg) => { volani.push([metoda, ...arg]); return dotaz } })
  pouzitFiltry(dotaz, { archiv: false, kontrola: false, hledat: '', duplicity: false, dodavatelId: A.toLowerCase() })
  ok(`pouzitFiltry s dodavatelId volá eq(dodavatel_id, …) — naměřeno: ${JSON.stringify(volani.find((v) => v[1] === 'dodavatel_id'))}`,
    volani.some((v) => v[0] === 'eq' && v[1] === 'dodavatel_id' && v[2] === A.toLowerCase()))
  volani.length = 0
  pouzitFiltry(dotaz, { archiv: false, kontrola: false, hledat: '', duplicity: false })
  ok('bez dodavatelId se podle dodavatel_id nefiltruje', !volani.some((v) => v[1] === 'dodavatel_id'))
  const seznam = bezKomentaru(cistJestli('app/[rozsah]/finance/faktury/seznam/page.tsx'))
  const exportCsv = bezKomentaru(cistJestli('app/api/faktury/export/route.ts'))
  ok('Seznam i CSV export berou dodavatel_id jen přes dodavatelIdZAdresy',
    seznam.includes('dodavatelId: dodavatelIdZAdresy(sp.dodavatel_id)')
    && exportCsv.includes("dodavatelId: dodavatelIdZAdresy(searchParams.get('dodavatel_id'))"))
  ok('odkaz do registru NENÍ v SLOUPCE_FAKTURY (appka nasazená před migrací by jinak nenačetla žádnou fakturu)',
    !SLOUPCE_FAKTURY.includes('dodavatel_id') && !SLOUPCE_FAKTURY.includes('dodavatel_slouceni'))
  const db = cistJestli('lib/dodavatel-registr-db.ts')
  ok('odkazy do registru se čtou zvlášť a chyba = null (karty podle textu), jen na serveru',
    db.startsWith("import 'server-only'") && /fakturyFirmy\(p, 'id, dodavatel_id'\)/.test(db)
    && (db.match(/return null/g) ?? []).length >= 3)
}

/* --- 5. Návrhy sloučení -------------------------------------------------------- */

console.log('\n== Návrhy sloučení: co se předvybere a co se řekne nahlas ==')
{
  const radky = [
    {
      skupina: 'ico:12345679', ico: '12345679', kontakt_id: null, kontakt_nazev: null, pocet: 5, castka_czk: '9007199254740993',
      jine_meny: { EUR: '500' }, ico_sporne: true, ico_vlastni: false,
      nazvy: [
        { alias: 'makro', nazev: 'Makro', pocet: 3, castka_czk: 100, znamy: false, jiny_dodavatel: null },
        { alias: 'pekarna', nazev: 'Pekárna', pocet: 2, castka_czk: 50, znamy: false, jiny_dodavatel: 'Pekárna Novák' },
      ],
    },
    { skupina: null, ico: null, kontakt_id: null, kontakt_nazev: null, pocet: 2, castka_czk: 10, jine_meny: {}, ico_sporne: false, ico_vlastni: false, nazvy: [] },
    'smetí',
    null,
  ]
  const navrhy = R.naNavrhy(radky)
  ok(`řádky RPC → návrhy (bigint jako text, jiné měny, názvy), smetí přeskočeno — naměřeno: ${navrhy.length}`,
    navrhy.length === 2 && navrhy[0].pocet === 5 && navrhy[0].jineMeny[0]?.mena === 'EUR' && navrhy[0].jineMeny[0]?.castkaHaleru === 500
    && navrhy[0].nazvy.length === 2 && navrhy[1].skupina === null)
  ok('sporné IČO: nic předvybrané', !R.predvybranyNazev({ icoSporne: true }, { jinyDodavatel: null }))
  ok('název jiného dodavatele: nepředvybraný', !R.predvybranyNazev({ icoSporne: false }, { jinyDodavatel: 'Pekárna Novák' }))
  ok('čistý návrh: předvybraný', R.predvybranyNazev({ icoSporne: false }, { jinyDodavatel: null }))
  const u = R.upozorneniNavrhu(navrhy[0])
  ok(`upozornění: sporné IČO s číslem IČO a cizí název — naměřeno: ${u.length}`,
    u.length === 2 && u[0].includes('IČO 12345679') && u[1].includes('jinému dodavateli'))
  ok('upozornění na IČO vlastní firmy', R.upozorneniNavrhu({ icoSporne: false, icoVlastni: true, ico: null, nazvy: [] }).some((x) => x.includes('IČO vaší firmy')))
  ok('název kontaktu, který už není dodavatel: nepředvybraný', !R.predvybranyNazev({ icoSporne: false }, { jinyDodavatel: '' }))
  const uNedodavatel = R.upozorneniNavrhu({ icoSporne: false, icoVlastni: false, ico: null, nazvy: [{ jinyDodavatel: '' }] })
  ok(`upozornění: název kontaktu, který už není dodavatel, má vlastní text, ne jinému dodavateli — naměřeno: ${uNedodavatel.join(' | ')}`,
    uNedodavatel.length === 1 && uNedodavatel[0].includes('kontaktu, který už není dodavatel') && !uNedodavatel[0].includes('jinému dodavateli'))
  const cizich = (n) => R.upozorneniNavrhu({ icoSporne: false, icoVlastni: false, ico: null, nazvy: Array.from({ length: n }, () => ({ jinyDodavatel: 'Pekárna Novák' })) })[0] ?? ''
  ok(`upozornění: počet cizích názvů skloňovaný, Jeden název, 2 názvy, 5 názvů — naměřeno: ${[1, 2, 5].map(cizich).map((t) => t.split(' jinému')[0]).join(' / ')}`,
    cizich(1).startsWith('Jeden název patří') && cizich(2).startsWith('2 názvy patří') && cizich(5).startsWith('5 názvů patří'))
  ok('návrh jména: první neprázdný zápis, nejvýš 200 znaků',
    R.navrhJmena({ nazvy: [{ nazev: '' }, { nazev: ' Makro ' }] }) === 'Makro'
    && R.navrhJmena({ nazvy: [{ nazev: 'x'.repeat(250) }] }).length === R.DELKA_NAZVU_DODAVATELE)
  const vychozi = new Map([['ico:12345679', 'kat-a'], ['nazev:pekarna', 'kat-b'], ['nazev:makro', 'kat-a']])
  ok('výchozí kategorie kroku 5 podle klíče skupiny i názvů; různé = konflikt, nic se nepřebírá',
    JSON.stringify(R.vychoziKategorieSkupiny({ skupina: 'ico:12345679', nazvy: [{ alias: 'makro' }] }, vychozi)) === JSON.stringify({ kategorie: 'kat-a', konflikt: false })
    && JSON.stringify(R.vychoziKategorieSkupiny(navrhy[0], vychozi)) === JSON.stringify({ kategorie: null, konflikt: true })
    && JSON.stringify(R.vychoziKategorieSkupiny({ skupina: 'nazev:nic', nazvy: [] }, vychozi)) === JSON.stringify({ kategorie: null, konflikt: false }))

  // Volba dodavatele (3. kolo kontroly): kde rozhoduje člověk, nic se
  // nepředvybírá a formulář posílá komu vždy.
  const K1 = '1b000000-0000-4000-8000-0000000000b1'
  const K2 = '2b000000-0000-4000-8000-0000000000b2'
  const sVolbou = R.naNavrhy([{
    skupina: 'ico:12345679', ico: '12345679', kontakt_id: null, kontakt_nazev: null, pocet: 2, castka_czk: 1, jine_meny: {},
    ico_sporne: true, ico_vlastni: false, nazvy: [{ alias: 'makro brno', nazev: 'Makro Brno', pocet: 2, castka_czk: 1, znamy: false, jiny_dodavatel: null }],
    kandidati: [{ id: K1, nazev: 'Bidfood' }, { id: 'neni-uuid', nazev: 'Podvrh' }, null, { id: K2, nazev: 'Makro' }], volba: true,
  }])[0]
  ok(`návrhy: dodavatelé skupiny (kandidati) a volba z RPC, neplatné id přeskočené — naměřeno: ${JSON.stringify(sVolbou?.kandidati)} / ${sVolbou?.volba}`,
    sVolbou?.volba === true && JSON.stringify(sVolbou?.kandidati) === JSON.stringify([{ id: K1, nazev: 'Bidfood' }, { id: K2, nazev: 'Makro' }]))
  ok('návrhy: bez kandidati a volba z RPC = prázdná nabídka a volba ne (starý tvar řádku)',
    navrhy[0].volba === false && Array.isArray(navrhy[0].kandidati) && navrhy[0].kandidati.length === 0)
  {
    const v = (komu, nazev) => JSON.stringify(R.volbaDodavatele(komu, nazev))
    ok(`volbaDodavatele: dodavatel z Kontaktů (id malými), nový s názvem bez krajních mezer — naměřeno: ${v(K1.toUpperCase(), 'x')} / ${v(R.KOMU_NOVY, ' Makro ')}`,
      v(K1.toUpperCase(), 'x') === JSON.stringify({ kontakt: K1, novy: null })
      && v(R.KOMU_NOVY, ' Makro ') === JSON.stringify({ kontakt: null, novy: 'Makro' }))
    const chyby = [[undefined, 'x'], ['', 'x'], [null, 'x'], [R.KOMU_NOVY, '  '], [R.KOMU_NOVY, null], [R.KOMU_NOVY, 'x'.repeat(R.DELKA_NAZVU_DODAVATELE + 1)], ['abc', 'x'], [`${K1}' or 1=1`, 'x'], ['1', 'x']]
      .filter(([k, n]) => !('chyba' in R.volbaDodavatele(k, n))).map(([k]) => JSON.stringify(k))
    ok(`volbaDodavatele: nic nevybráno, nový bez názvu nebo s dlouhým, podvržené id = chyba — prošly: ${chyby.join(', ') || 'žádné'}`,
      chyby.length === 0 && R.volbaDodavatele(undefined, 'x').chyba?.startsWith('Vyberte, ke kterému dodavateli'))
  }
  ok(`nadpis návrhu s volbou je zápis z dokladů, ne jméno dodavatele; bez volby jméno jistého cíle — naměřeno: ${R.jmenoNavrhu({ ...sVolbou, kontaktNazev: 'Bidfood' })} / ${R.jmenoNavrhu({ volba: false, kontaktNazev: 'Makro', nazvy: [] })}`,
    R.jmenoNavrhu({ ...sVolbou, kontaktNazev: 'Bidfood' }) === 'Makro Brno'
    && R.jmenoNavrhu({ volba: false, kontaktNazev: 'Makro', nazvy: [{ nazev: 'X' }] }) === 'Makro'
    && R.jmenoNavrhu({ volba: false, kontaktNazev: null, nazvy: [] }) === 'Doklady bez čitelného názvu')
  {
    const p = R.popisCileNavrhu(sVolbou)
    // Sporné IČO s navrženým cílem (MAKRO): ani tady popis cíl nejmenuje.
    const pSCilem = R.popisCileNavrhu({ ...sVolbou, kontaktId: K2, kontaktNazev: 'Makro' })
    ok(`popis cíle s volbou: všichni dodavatelé skupiny a nový, nic předvybrané, i když má skupina cíl — naměřeno: ${p} / ${pSCilem}`,
      p === 'Na výběr: „Bidfood“, „Makro“, nebo nový dodavatel. Nic není předvybrané — vyberte, ke kterému dodavateli faktury patří.'
      && pSCilem === p)
    ok('popis cíle bez volby: jistý cíl, jinak nový dodavatel',
      R.popisCileNavrhu({ volba: false, kontaktId: K2, kontaktNazev: 'Makro', kandidati: [] }) === 'Přiřadí se k dodavateli „Makro“, který už v Kontaktech je.'
      && R.popisCileNavrhu({ volba: false, kontaktId: null, kontaktNazev: null, kandidati: [] }) === 'V Kontaktech vznikne nový dodavatel.')
  }

  // Hláška po potvrzení jmenuje dodavatele, ke kterému se faktury přiřadily.
  const hl = [R.hlaskaPotvrzeniSlouceni('Makro', false), R.hlaskaPotvrzeniSlouceni(' Bidfood ', true), R.hlaskaPotvrzeniSlouceni(null, false), R.hlaskaPotvrzeniSlouceni('  ', true)]
  ok(`hláška po potvrzení jmenuje dodavatele, u nového řekne, že ho sloučení založilo; bez jména obecná — naměřeno: ${hl.join(' | ')}`,
    hl[0].includes('dodavateli „Makro“') && !hl[0].includes('založilo')
    && hl[1].includes('dodavateli „Bidfood“, kterého sloučení právě založilo')
    && hl[2].includes('dodavateli v registru') && hl[3].includes('dodavateli v registru') && hl.every((t) => t.includes('jde vrátit')))
}

/* --- 5b. Kontakty a IČO vaší firmy -------------------------------------------- */

console.log('\n== Kontakty: IČO vaší firmy u dodavatele — upozornění, ne tichý průchod ==')
{
  const u = (x) => R.upozorneniKontaktuNaIcoFirmy(x)
  ok(`platné IČO firmy (i s CZ a mezerami): Kontakty neupozorňují — naměřeno: ${[u('21249946'), u('CZ 212 499 46')].map(String).join(' / ')}`,
    u('21249946') === null && u('CZ 212 499 46') === null)
  ok(`neplatné IČO firmy: upozornění, že Kontakty IČO firmy u dodavatele nepoznají — naměřeno: ${u('12345678')}`,
    typeof u('12345678') === 'string' && u('12345678').startsWith('IČO firmy v nastavení je neplatné') && u('12345678').includes('nepoznají'))
  ok('prázdné IČO firmy: upozornění, že ho firma nemá vyplněné',
    [null, undefined, '', '   '].every((x) => typeof u(x) === 'string' && u(x).startsWith('Firma nemá v nastavení vyplněné IČO')))
  const kontakty = [
    { nazev: 'A', ico: '21249946', je_dodavatel: true },
    { nazev: 'B', ico: 'CZ 212 499 46', je_dodavatel: true },
    { nazev: 'C', ico: '21249946', je_dodavatel: false },
    { nazev: 'D', ico: '12345679', je_dodavatel: true },
    { nazev: 'E', ico: null, je_dodavatel: true },
  ]
  const sIcem = (ico) => R.dodavateleSIcemFirmy(kontakty, ico).map((k) => k.nazev).join(',')
  ok(`dodavatelé s IČO firmy: jen dodavatelé a po normalizaci; neplatné nebo prázdné IČO firmy = nikdo — naměřeno: ${sIcem('21249946')} / ${sIcem('12345678') || '-'} / ${sIcem(null) || '-'}`,
    sIcem('21249946') === 'A,B' && sIcem('12345678') === '' && sIcem(null) === '')
  const d = (n) => R.upozorneniDodavateluSIcemFirmy(n)
  ok(`upozornění na dodavatele s IČO firmy: nikdo = nic, jeden a víc skloňované — naměřeno: ${String(d([]))} / ${d(['A'])?.split(' v Kontaktech')[0]} / ${d(['A', 'B'])?.split(' v Kontaktech')[0]}`,
    d([]) === null && d(['A']).startsWith('Dodavatel „A“ má v Kontaktech IČO vaší firmy') && d(['A']).includes('k němu')
    && d(['A', 'B']).startsWith('Dodavatelé „A“, „B“ mají v Kontaktech IČO vaší firmy') && d(['A', 'B']).includes('k nim'))
}

/* --- 6. Migrace ---------------------------------------------------------------- */

console.log('\n== Migrace: jen přidává, role rozhoduje invoker, zápis jen RPC ==')
{
  /** Tělo `create function <jmeno>(…) … $$;` */
  const funkce = (jmeno) => {
    const i = MIGRACE.indexOf(`create function ${jmeno}(`)
    if (i < 0) return ''
    const konec = MIGRACE.indexOf('$$;', MIGRACE.indexOf('$$', i) + 2)
    return MIGRACE.slice(i, konec + 3)
  }
  const hlida = funkce('app.faktury_dodavatel_hlida')
  ok('spoušť, která podle role nuluje odkaz do registru (faktury_dodavatel_hlida), je SECURITY INVOKER',
    hlida.includes('security invoker') && !hlida.includes('security definer'))
  const spouste = [...MIGRACE.matchAll(/create trigger (trg_faktury_dodavatel_[a-z_]+)\s+before insert on public\.faktury/g)].map((m) => m[1])
  ok(`pořadí spouští při vložení: nejdřív hlídač, pak přiřazení podle názvu (abeceda) — naměřeno: ${spouste.join(', ')}`,
    spouste.length === 2 && spouste.includes('trg_faktury_dodavatel_hlida') && spouste.includes('trg_faktury_dodavatel_registr')
    && 'trg_faktury_dodavatel_hlida' < 'trg_faktury_dodavatel_registr')
  const definer = [...MIGRACE_KOD.matchAll(/create function ([a-z_.]+)\([\s\S]*?language [a-z]+(?: (?:stable|volatile|immutable))? security definer( set search_path = '')?/g)]
  ok(`každá SECURITY DEFINER funkce má set search_path = '' — bez: ${definer.filter((m) => !m[2]).map((m) => m[1]).join(', ') || 'žádná'} (z ${definer.length})`,
    definer.length >= 6 && definer.every((m) => m[2]))
  ok('žádné set_config(…, false) ani `set vlastni.parametr` (Supabase není superuživatel)',
    !/set_config\([^;]*,\s*false\s*\)/.test(MIGRACE_KOD) && !/\bset\s+(?!search_path\b)[a-z_]+\.[a-z_]+\s*(=|to)\b/i.test(MIGRACE_KOD))
  ok('nové tabulky: přihlášený a služba jen čtou (revoke all + grant select)',
    ['dodavatel_slouceni', 'dodavatel_aliasy'].every((t) =>
      MIGRACE_KOD.includes(`revoke all on public.${t} from anon, authenticated;`) && MIGRACE_KOD.includes(`grant select on public.${t} to authenticated;`)
      && MIGRACE_KOD.includes(`revoke all on public.${t} from service_role;`)
      // Zápisové právo kdekoli v seznamu práv („grant select, delete …“), ne jen hned za slovem grant.
      // Hlídá jen text migrace registru: „grant … on all tables in schema public“ ani grant na víc
      // tabulek, kde registr není první za „on“, nepozná. Úplnou záruku drží SQL kontrola v krok116
      // („granty registru: anonym, přihlášený ani služba …“, 24 kombinací přes has_table_privilege).
      && !new RegExp(`grant [^;]*\\b(insert|update|delete|truncate|all)\\b[^;]* on (table )?public\\.${t}\\b`).test(MIGRACE_KOD)))
  for (const rpc of ['smi_spravovat_dodavatele', 'navrhy_slouceni_dodavatelu', 'potvrdit_slouceni_dodavatelu', 'vratit_slouceni_dodavatelu']) {
    ok(`RPC ${rpc}: veřejná obálka s grantem přihlášenému, funkce v app.* odebraná public i anon`,
      MIGRACE_KOD.includes(`create function public.${rpc}(`)
      && new RegExp(`grant execute on function public\\.${rpc}\\([^)]*\\) to authenticated;`).test(MIGRACE_KOD)
      && new RegExp(`revoke all on function app\\.${rpc}\\([^)]*\\) from public, anon, authenticated, service_role;`).test(MIGRACE_KOD))
  }
  // Zkouška 11: k existujícím tabulkám žádný nový CHECK, NOT NULL bez
  // výchozí hodnoty ani unikátní index nad existujícími sloupci — kromě
  // povoleného částečného IČO dodavatele a unique (tenant_id, id).
  const EXISTUJICI = 'faktury|transakce|platby_faktury|kontakty'
  const altery = [...MIGRACE_KOD.matchAll(new RegExp(`alter table public\\.(${EXISTUJICI})\\b([^;]*);`, 'g'))].map((m) => `${m[1]}:${m[2].trim()}`)
  const spatneAltery = altery.filter((a) => /\bcheck\b|not null|set default|unique(?! \(tenant_id, id\))|drop /i.test(a))
  ok(`zkouška 11: úpravy existujících tabulek bez CHECK, NOT NULL, unique (mimo tenant_id, id) a drop — porušení: ${spatneAltery.join(' | ') || 'žádné'} (z ${altery.length})`,
    altery.length >= 5 && spatneAltery.length === 0)
  const unikatni = [...MIGRACE_KOD.matchAll(/create unique index (\w+)\s+on public\.(\w+)[^;]*;/g)]
  const nepovolene = unikatni.filter((m) => new RegExp(`^(${EXISTUJICI})$`).test(m[2]) && m[1] !== 'kontakty_dodavatel_ico').map((m) => m[1])
  const ico = unikatni.find((m) => m[1] === 'kontakty_dodavatel_ico')?.[0] ?? ''
  ok(`unikátní index nad existující tabulkou jen kontakty_dodavatel_ico, a ten částečný (aktivní dodavatelé) — nepovolené: ${nepovolene.join(', ') || 'žádné'}`,
    nepovolene.length === 0 && /where je_dodavatel and deleted_at is null/.test(ico) && ico.includes('app.dodavatel_normalizovat_ico(ico)'))
  ok('nové sloupce faktur jsou nullable bez výchozí hodnoty (dodavatel_id, dodavatel_slouceni)',
    /alter table public\.faktury add column dodavatel_id uuid;/.test(MIGRACE_KOD) && /alter table public\.faktury add column dodavatel_slouceni uuid;/.test(MIGRACE_KOD))
  // Text dokladu se nepřepisuje a migrace nic hromadně nepřiřazuje: mimo
  // těla funkcí žádný update/insert do faktur ani do aliasů.
  const mimoFunkce = MIGRACE_KOD.replace(/\$\$[\s\S]*?\$\$/g, '')
  ok('migrace hromadně nepřiřazuje: mimo těla funkcí žádný update faktur ani zápis aliasů či sloučení',
    !/update public\.faktury/.test(mimoFunkce) && !/insert into public\.(dodavatel_aliasy|dodavatel_slouceni|kontakty)/.test(mimoFunkce))
  ok('text dodavatele na faktuře se nikde nepřepisuje (žádné set dodavatel = / dodavatel_ico =)',
    !/set\s+(dodavatel|dodavatel_ico)\s*=/.test(MIGRACE_KOD) && !/,\s*(dodavatel|dodavatel_ico)\s*=\s*[^=]/.test(MIGRACE_KOD.replace(/where[\s\S]*?;/g, ';')))
  ok('žádné IBAN v migraci (do audit_log ani do registru se nedostane)', !/iban/i.test(MIGRACE_KOD))
  const hlidaKontakty = funkce('app.kontakty_dodavatel_hlida')
  ok('spoušť Kontaktů odmítne změnu firmy i id kontaktu a hlídá i tyhle sloupce',
    hlidaKontakty.includes('new.tenant_id is distinct from old.tenant_id') && hlidaKontakty.includes('new.id is distinct from old.id')
    && /before insert or update of ico, je_dodavatel, tenant_id, id on public\.kontakty/.test(MIGRACE_KOD))
  const politika = (jmeno) => [...MIGRACE_KOD.matchAll(/create policy (\w+)[\s\S]*?;/g)].find((m) => m[1] === jmeno)?.[0] ?? ''
  const cisty = /je_dodavatel and not je_odberatel and not je_partner/g
  const vlozeni = politika('kontakty_registr_vlozeni')
  const uprava = politika('kontakty_registr_uprava')
  ok(`zápis Faktur do Kontaktů jen u čistého dodavatele: vložení with check, úprava using i with check — naměřeno výskytů: ${(vlozeni.match(cisty) ?? []).length} / ${(uprava.match(cisty) ?? []).length}`,
    (vlozeni.match(cisty) ?? []).length === 1 && (uprava.match(cisty) ?? []).length === 2)

  // Druhé a třetí kolo kontroly oprav: cíl skupiny nezávisí na pořadí
  // sloučení, kde rozhoduje člověk, databáze nevybírá; návrat a kontaktní
  // osoby.
  const cil = bezSqlKomentaru(funkce('app.registr_cil_skupiny'))
  ok('cíl skupiny IČO: jediný dodavatel ze VŠECH platných sloučení (i oddělených), dva = cíl není — pořadí sloučení nerozhoduje',
    /s\.vraceno_kdy is null\s+and k\.je_dodavatel and k\.deleted_at is null\s+having count\(distinct s\.kontakt_id\) = 1/.test(cil)
    && !cil.includes('oddeleno'))
  const kandidati = bezSqlKomentaru(funkce('app.registr_kandidati_skupiny'))
  ok('dodavatelé skupiny (registr_kandidati_skupiny): aktivní dodavatelé firmy — IČO v Kontaktech, VŠECHNA platná sloučení skupiny, u názvu vlastník',
    kandidati.includes('where k.tenant_id = p_tenant and k.je_dodavatel and k.deleted_at is null')
    && /s\.skupina = p_skupina and s\.vraceno_kdy is null\)?\s+union/.test(kandidati) && !kandidati.includes('oddeleno')
    && kandidati.includes('app.dodavatel_normalizovat_ico(x.ico) = substr(p_skupina, 5)')
    && kandidati.includes('a.alias = substr(p_skupina, 7)'))
  const clovek = bezSqlKomentaru(funkce('app.registr_rozhoduje_clovek'))
  const navrhyFn = bezSqlKomentaru(funkce('app.navrhy_slouceni_dodavatelu'))
  const potvrdit = bezSqlKomentaru(funkce('app.potvrdit_slouceni_dodavatelu'))
  ok('rozhoduje člověk: aspoň jeden dodavatel skupiny a sporné IČO nebo žádný jistý cíl — JEDNA definice pro návrhy i potvrzení',
    clovek.includes('coalesce(cardinality(p_kandidati), 0) > 0 and (coalesce(p_sporne, false) or p_cil is null)')
    && navrhyFn.includes('app.registr_rozhoduje_clovek(c.kand, c.kid, c.sporne)')
    && potvrdit.includes('v_volba := app.registr_rozhoduje_clovek(v_kandidati, v_kontakt, v_sporne);'))
  ok('sporné IČO: návrhy i potvrzení ho počítají JEDNOU funkcí app.registr_ico_sporne (i podle registru, s cílem skupiny)',
    navrhyFn.includes('app.registr_ico_sporne(p_tenant, substr(s.sk, 5), c.kid)')
    && potvrdit.includes('v_sporne := app.registr_ico_sporne(p_tenant, v_ico, v_kontakt);')
    && (potvrdit.match(/v_sporne :=/g) ?? []).length === 1
    && !potvrdit.includes('app.dodavatel_ico_sporne('))
  ok('potvrzení: vybraný dodavatel (p_kontakt) jen z dodavatelů skupiny, a kde člověk nerozhoduje, jen jistý cíl',
    /if not \(p_kontakt = any \(v_kandidati\)\) then\s+raise exception 'Vybraný dodavatel k téhle skupině nepatří/.test(potvrdit)
    && /if not v_volba and p_kontakt is distinct from v_kontakt then\s+raise exception/.test(potvrdit)
    && potvrdit.includes('v_kontakt := p_kontakt;'))
  ok('potvrzení: kde rozhoduje člověk, bez výběru (p_kontakt ani p_novy) odmítne — databáze za něj nevybere',
    /elsif v_volba then\s+raise exception 'Ke skupině patří víc možných dodavatelů/.test(potvrdit))
  ok('potvrzení: nový dodavatel (p_novy) se zapíše jako oddělení, jen když člověk měl na výběr; kde cíl určuje IČO nebo název, odmítne',
    /elsif coalesce\(p_novy, false\) then\s+if v_kontakt is not null and not v_volba then\s+raise exception[\s\S]*?v_kontakt := null;\s+v_oddeleno := v_volba;/.test(potvrdit)
    && potvrdit.includes('v_oddeleno  boolean := false;')
    && /insert into public\.dodavatel_slouceni \([^)]*\boddeleno\b[^)]*\)\s+values \([^)]*\bv_oddeleno\b/.test(potvrdit)
    && (potvrdit.match(/v_oddeleno :=/g) ?? []).length === 1)
  ok('potvrzení: nový dodavatel dostane IČO jen u nesporného IČO, bez volby a s platným IČO firmy',
    potvrdit.includes('case when not v_sporne and not v_volba and v_vlastni is not null then v_ico end'))
  const vratit = bezSqlKomentaru(funkce('app.vratit_slouceni_dodavatelu'))
  ok('návrat odebere jen čistého dodavatele: update kontaktu hlídá je_dodavatel, odběratele i partnera',
    /update public\.kontakty k\s+set deleted_at = now\(\), updated_at = now\(\)\s+where k\.tenant_id = p_tenant and k\.id = v_s\.kontakt_id and k\.deleted_at is null\s+and k\.je_dodavatel and not k\.je_odberatel and not k\.je_partner;/.test(vratit)
    && (vratit.match(/update public\.kontakty/g) ?? []).length === 1)
  const osoby = funkce('app.kontakty_osoby_nepresouvat')
  ok('kontaktní osoby: spoušť s právy volajícího odmítne změnu firmy i id (42501) a hlídá jen tyhle sloupce',
    osoby.includes('security invoker') && !osoby.includes('security definer')
    && osoby.includes('new.id is distinct from old.id') && osoby.includes('new.tenant_id is distinct from old.tenant_id')
    && osoby.includes("errcode = 'insufficient_privilege'")
    && /create trigger trg_kontakty_osoby_nepresouvat\s+before update of tenant_id, id on public\.kontakty_osoby\s+for each row execute function app\.kontakty_osoby_nepresouvat\(\);/.test(MIGRACE_KOD))
  ok('nový sloupec oddeleno na nové tabulce sloučení s výchozí hodnotou false',
    /create table public\.dodavatel_slouceni \([\s\S]*?\boddeleno\s+boolean not null default false,/.test(MIGRACE_KOD))
}

/* --- 7. Obrazovky a akce -------------------------------------------------------- */

console.log('\n== Obrazovky: přístup prvním řádkem, zápis jen RPC, seskupení z registru ==')
{
  const STRANKY = {
    'app/[rozsah]/finance/faktury/dodavatele/page.tsx': 'faktury.read',
    'app/[rozsah]/finance/faktury/dodavatele/navrhy/page.tsx': 'faktury.read',
    'app/[rozsah]/finance/faktury/page.tsx': 'faktury.read',
    'app/[rozsah]/finance/faktury/prehledy/page.tsx': 'faktury.read',
  }
  for (const [soubor, pravo] of Object.entries(STRANKY)) {
    const z = bezKomentaru(cistJestli(soubor))
    const funkce = z.slice(z.indexOf('export default async function'))
    const telo = funkce.slice(funkce.indexOf(') {') + 3)
    const prvni = telo.split('\n').map((s) => s.trim()).filter(Boolean)
    const iPristup = telo.indexOf(`zkusPristup(tenantId, '${pravo}'`)
    const iData = Math.min(...['.rpc(', '.from(', 'nactiFaktury(', 'pristupKFakturam('].map((x) => (telo.indexOf(x) < 0 ? Infinity : telo.indexOf(x))))
    ok(`${soubor}: první řádek rozsah, druhý pobočka ven, pak zkusPristup('${pravo}') dřív než jakákoli data — naměřeno: ${JSON.stringify(prvni.slice(0, 2))}`,
      z !== '' && prvni[0] === 'const { rozsah } = await params' && prvni[1] === 'if (!jeRozsahFirmy(rozsah)) return null'
      && iPristup > 0 && iPristup < iData)
  }
  for (const soubor of ['app/[rozsah]/finance/faktury/dodavatele/page.tsx', 'app/[rozsah]/finance/faktury/page.tsx', 'app/[rozsah]/finance/faktury/prehledy/page.tsx']) {
    const z = bezKomentaru(cistJestli(soubor))
    ok(`${soubor}: dodavatelé ze seskupitPodleDodavatele nad odkazy do registru, žádné vlastní sčítání podle textu`,
      z.includes('seskupitPodleDodavatele(') && z.includes('odkazyDoRegistru(') && z.includes('doplnitOdkazy(')
      && !/\.(get|set)\(f\.supplier\b/.test(z))
  }
  const navrhy = bezKomentaru(cistJestli('app/[rozsah]/finance/faktury/dodavatele/navrhy/page.tsx'))
  ok('Návrhy: data z RPC navrhy_slouceni_dodavatelu, tlačítka jen podle smi_spravovat_dodavatele',
    navrhy.includes(".rpc('navrhy_slouceni_dodavatelu'") && navrhy.includes(".rpc('smi_spravovat_dodavatele'")
    && navrhy.includes('const smi = smiDotaz.data === true') && navrhy.includes('{smi ? (\n                    <form action={potvrditSlouceni}'))
  ok('Návrhy: zaškrtnutí z predvybranyNazev (sporné IČO nic), upozornění z upozorneniNavrhu, IČO firmy z upozorneniIcaFirmy',
    navrhy.includes('defaultChecked={predvybranyNazev(n, x)}') && navrhy.includes('upozorneniNavrhu(n)')
    && navrhy.includes('upozorneniIcaFirmy(') && navrhy.includes(".from('tenants').select('ico')"))
  ok('Návrhy: potvrzená sloučení s tlačítkem Vrátit (vratitSlouceni)',
    navrhy.includes('action={vratitSlouceni}') && navrhy.includes('<input type="hidden" name="slouceni" value={s.id} />'))
  ok('Návrhy jsou dosažitelné: odkaz z Podle dodavatele i z Nákladů a exportu',
    cistJestli('app/[rozsah]/finance/faktury/dodavatele/page.tsx').includes('/finance/faktury/dodavatele/navrhy`')
    && cistJestli('app/[rozsah]/finance/faktury/prehledy/page.tsx').includes('/finance/faktury/dodavatele/navrhy`'))

  const akce = bezKomentaru(cistJestli('app/[rozsah]/finance/faktury/dodavatele-akce.ts'))
  const akceTela = akce.split(/\nexport async function /).slice(1)
  ok(`akce: každá nejdřív ověří „Zadávat, schvalovat a mazat faktury" za celou firmu — naměřeno akcí: ${akceTela.length}`,
    akceTela.length === 2 && akceTela.every((t) => t.slice(t.indexOf('{\n') + 2).split('\n').map((s) => s.trim()).filter(Boolean)[0] === 'const p = await pripravit()')
    && akce.includes("zkusPristup(tenantId, 'faktury.manage', TENANT_SCOPE_SEGMENT)") && !akce.includes("formData.get('rozsah')"))
  ok('akce: zápis jen přes RPC potvrdit/vratit, žádný přímý zápis do faktur, aliasů, sloučení ani Kontaktů',
    akce.includes(".rpc('potvrdit_slouceni_dodavatelu'") && akce.includes(".rpc('vratit_slouceni_dodavatelu'")
    && !/\.from\('(faktury|dodavatel_aliasy|dodavatel_slouceni|kontakty)'\)/.test(akce))
  ok('akce: skupinu kontroluje jePlatnaSkupina, názvy vybraneNazvy, sloučení tvar UUID',
    akce.includes('if (!jePlatnaSkupina(skupina)) chyba(') && akce.includes("vybraneNazvy(formData.getAll('nazev'))")
    && akce.includes('if (!VZOR_UUID.test(slouceni)) chyba('))
  ok('akce: česky jen hlášky databáze 42501 a 23514, jinak obecná', akce.includes("new Set(['42501', '23514'])"))
  ok('akce: výběr dodavatele jen přes volbaDodavatele (pole komu) — p_kontakt, nebo p_novy s názvem; nic jiného z formuláře',
    akce.includes("const volba = volbaDodavatele(formData.get('komu'), formData.get('nazev_noveho'))")
    && akce.includes("if ('chyba' in volba) chyba(volba.chyba)")
    && akce.includes('p_kontakt: kontakt,') && akce.includes('p_novy: novy !== null,') && akce.includes('p_nazev: novy,')
    && !akce.includes("formData.get('novy')"))
  {
    // Kde rozhoduje člověk: rovnocenná volba bez výchozí hodnoty —
    // přepínače komu pro každého dodavatele skupiny a pro nového, žádný
    // zaškrtnutý, jedno tlačítko; jinak skryté komu s jistým cílem nebo
    // s novým dodavatelem.
    const iVolba = navrhy.search(/\{n\.volba \? \(\s*<fieldset/)
    const volba = iVolba < 0 ? '' : navrhy.slice(iVolba, navrhy.indexOf('</fieldset>', iVolba))
    const prepinace = [...volba.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0])
    ok(`Návrhy: s volbou přepínač komu pro každého dodavatele skupiny i pro nového, žádný předvybraný, jedno tlačítko — naměřeno: ${prepinace.length} přepínačů`,
      volba !== '' && volba.includes('{n.kandidati.map((k) => (') && prepinace.length === 2
      && prepinace.some((p) => p.includes('value={k.id}')) && prepinace.some((p) => p.includes('value={KOMU_NOVY}'))
      && prepinace.every((p) => p.includes('name="komu"') && p.includes('required') && !/checked/i.test(p))
      && (volba.match(/<button\b/g) ?? []).length === 1 && volba.includes('name="nazev_noveho"'))
    const bezVolby = iVolba < 0 ? '' : navrhy.slice(navrhy.indexOf('</fieldset>', iVolba), navrhy.indexOf('</form>', iVolba))
    ok('Návrhy: bez volby skryté komu — jistý cíl (n.kontaktId), jinak nový dodavatel s povinným názvem',
      /\{n\.kontaktId \? \(\s*<input type="hidden" name="komu" value=\{n\.kontaktId\} \/>\s*\) : \(\s*<>\s*<input type="hidden" name="komu" value=\{KOMU_NOVY\} \/>[\s\S]*?name="nazev_noveho"[^>]*required/.test(bezVolby))
    ok('Návrhy: nadpis a popis karty z jmenoNavrhu a popisCileNavrhu (s volbou bez jména navrženého dodavatele)',
      navrhy.includes('const jmeno = jmenoNavrhu(n)') && navrhy.includes('{popisCileNavrhu(n)}')
      && !navrhy.includes('`Přiřadí se k dodavateli „${n.kontaktNazev}“'))
  }
  // Enter v poli nového dodavatele odešle formulář prvním odesílacím
  // tlačítkem (HTML) — kde rozhoduje člověk, musí to být zakázané skryté
  // tlačítko: Enter nic neodešle, rozhoduje jen kliknutí.
  {
    const iForm = navrhy.indexOf('<form action={potvrditSlouceni}')
    const form = iForm < 0 ? '' : navrhy.slice(iForm, navrhy.indexOf('</form>', iForm))
    const tlacitka = [...form.matchAll(/<button\b[^>]*>/g)].map((m) => m[0])
    const predPrvnim = form.slice(0, form.indexOf('<button'))
    ok(`Návrhy: prvním odesílacím tlačítkem formuláře je s volbou zakázané skryté — Enter nic neodešle; naměřeno: ${tlacitka[0] ?? '-'}`,
      tlacitka.length === 3 && /^<button type="submit" disabled hidden\b/.test(tlacitka[0])
      && /\{n\.volba \? \(\s*$/.test(predPrvnim) && !/<input type="(text|radio)"/.test(predPrvnim))
  }
  ok('akce: po potvrzení vrací id sloučení, stránka z něj hlášku se jménem dodavatele (hlaskaPotvrzeniSlouceni)',
    akce.includes("const { data, error } = await p.supabase.rpc('potvrdit_slouceni_dodavatelu'")
    && akce.includes('redirect(`${NAVRHY}?potvrzeno=${encodeURIComponent(idSlouceni)}`)')
    && !akce.includes("'Faktury jsou přiřazené dodavateli v registru.")
    && navrhy.includes('hlaskaPotvrzeniSlouceni(potvrzene ? dodavatele.get(potvrzene.kontakt_id)?.nazev ?? null : null')
    && navrhy.includes('VZOR_UUID.test(sp.potvrzeno)'))
  ok('Návrhy: upozornění na dodavatele s IČO vaší firmy (dodavateleSIcemFirmy)',
    navrhy.includes('upozorneniDodavateluSIcemFirmy(') && navrhy.includes('dodavateleSIcemFirmy(')
    && /\{upozorneniSIcem \? \([\s\S]{0,200}?\{upozorneniSIcem\}/.test(navrhy))
  ok('Návrhy: platná sloučení VŠECHNA po stránkách, vrácená zvlášť a jen posledních pár — žádné posledních 100 všech',
    navrhy.includes(".is('vraceno_kdy', null)") && navrhy.includes('.range(od, od + STRANKA - 1)') && navrhy.includes('platnaSlouceni(p),')
    && navrhy.includes(".not('vraceno_kdy', 'is', null)") && navrhy.includes('.limit(VRACENYCH)') && !/\.limit\(100\)/.test(navrhy)
    && !navrhy.includes('.filter((s) => s.vraceno_kdy === null)'))
  ok("Návrhy: název s jiny_dodavatel '' = kontakt, který už není dodavatel, ne prázdné jméno",
    navrhy.includes("{x.jinyDodavatel === '' ? ' · název patří kontaktu, který už není dodavatel' : ''}"))
  const dodavateleStranka = bezKomentaru(cistJestli('app/[rozsah]/finance/faktury/dodavatele/page.tsx'))
  ok('počty názvů a zápisů skloňuje pocet() ze sklonovani, ne ruční „názvy"',
    navrhy.includes("pocet(s.nazvy.length, 'název', 'názvy', 'názvů')") && !navrhy.includes('názvy`}')
    && dodavateleStranka.includes("pocet(d.zapisuNazvu, 'zápis názvu', 'zápisy názvu', 'zápisů názvu')") && !dodavateleStranka.includes('} zápisy názvu`'))

  const kontakty = bezKomentaru(cistJestli('app/[rozsah]/finance/kontakty/akce.ts'))
  ok('Kontakty: duplicitní IČO dodavatele a IČO vlastní firmy mají vlastní hlášku',
    kontakty.includes("zprava.includes('kontakty_dodavatel_ico')") && kontakty.includes("zprava.startsWith('IČO vaší firmy')")
    && MIGRACE.includes("raise exception 'IČO vaší firmy nejde zapsat jako IČO dodavatele.'"))
  ok('Kontakty: komentář už netvrdí, že se historie Faktur sem nikdy nepřipojí',
    !cistJestli('app/[rozsah]/finance/kontakty/page.tsx').includes('se sem nemigruje'))
  {
    const stranka = bezKomentaru(cistJestli('app/[rozsah]/finance/kontakty/page.tsx'))
    const iPristup = stranka.indexOf("zkusPristup(tenantId, 'finance.read', rozsah)")
    const iTenants = stranka.indexOf(".from('tenants').select('ico')")
    ok('Kontakty: bez platného IČO firmy upozorní u formuláře nového kontaktu, s ním vyjmenuje dodavatele s IČO firmy — až po ověření přístupu',
      stranka.includes('upozorneniKontaktuNaIcoFirmy(icoFirmy)') && stranka.includes('upozorneniDodavateluSIcemFirmy(')
      && stranka.includes('dodavateleSIcemFirmy(') && /<form action=\{zalozitKontakt\}[\s\S]*?\{upozorneniIco \?/.test(stranka)
      && /\{upozorneniSIcem \? \([\s\S]{0,200}?\{upozorneniSIcem\}/.test(stranka) && iPristup > 0 && iTenants > iPristup)
  }

  // Práva se v textech pro uživatele jmenují jako v katalogu.
  const SOUBORY = [
    'app/[rozsah]/finance/faktury/dodavatele-akce.ts', 'app/[rozsah]/finance/faktury/dodavatele/navrhy/page.tsx',
    'app/[rozsah]/finance/faktury/dodavatele/page.tsx', 'lib/dodavatel-registr.ts',
  ]
  const spatne = SOUBORY.filter((s) => /Spravovat finance|Správ[ayu] financí|Vidět finanční přehled|Spravovat faktury/.test(cistJestli(s)))
  ok(`texty kroku jmenují práva jako katalog — se starým jménem: ${spatne.join(', ') || 'žádný'}`,
    spatne.length === 0 && cistJestli('app/[rozsah]/finance/faktury/dodavatele-akce.ts').includes('„Zadávat, schvalovat a mazat faktury“')
    && MIGRACE.includes('„Zadávat, schvalovat a mazat faktury"') && MIGRACE.includes('„Vidět přijaté faktury"'))
}

console.log(chyb === 0 ? '\nVŠECHNY KONTROLY PROŠLY' : `\nSELHALO: ${chyb}`)
process.exit(chyb === 0 ? 0 : 1)
