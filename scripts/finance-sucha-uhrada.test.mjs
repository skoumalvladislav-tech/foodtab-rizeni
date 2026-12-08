#!/usr/bin/env node
/**
 * Suchý běh úklidu faktur — Finance Fáze 0, krok 9.
 *
 * Pusť `node scripts/finance-sucha-uhrada.test.mjs`.
 *
 * Hlídá:
 *   * kopie BLOKU 1 a 2 čtecího dotazu ve scénáři krok119 je přesně
 *     docs/hlaseni/finance-sucha-uhrada.sql (scénář ověřuje kopii proti
 *     databázové funkci — bez téhle kontroly by mohl ověřovat starou);
 *   * čtecí dotaz jen čte a nepotřebuje funkce Fáze 0;
 *   * migrace kroku 9 nesahá na tabulky (zkouška 11), nic neredefinuje
 *     a páruje přes app.sparovat_platbu_s_fakturou;
 *   * kopie otisku faktur zkoušky 11 ve scénáři krok119 je přesně
 *     docs/hlaseni/finance-faze0-zkouska-11.sql; dotazy zkoušky 11 jen
 *     čtou, otisky počítají po vyjmenovaných sloupcích, seznamy sloupců
 *     jsou přesně sloupce z migrací před Fází 0 a soubor si jako první
 *     příkaz nastaví pásmo UTC;
 *   * obě funkce majitele mají v bráně has_access na Faktury i Finance
 *     za celou firmu (jen text — chování dnes shodit nejde, viz níž),
 *     a to v POSLEDNÍ definici ve všech migracích (i po pozdějším
 *     create or replace jinou migrací); totéž párování přes
 *     app.sparovat_platbu_s_fakturou;
 *   * scripts/finance-sucha-uhrada.mjs: načtení exportu v různých
 *     podobách, odmítnutí cizího, exportu bez vybrané firmy a s jinou
 *     než jednou firmou, součty po měnách (prázdná zvlášť), hlášení,
 *     datum v pásmu firmy, příkazová řádka.
 */

import { readFileSync, readdirSync, mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const KOREN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const S = await import('./finance-sucha-uhrada.mjs')
const { posledniDefinice, vsechnyMigrace } = await import('./migrace-posledni-definice.mjs')

let chyb = 0
const ok = (popis, podminka) => {
  if (!podminka) chyb++
  console.log(`  ${podminka ? 'OK   ' : 'CHYBA'} ${popis}`)
}
const zkus = (popis, fn) => {
  try { ok(popis, fn()) } catch (e) { ok(`${popis} — výjimka: ${e instanceof Error ? e.message : e}`, false) }
}
const spadne = (fn, hlaska) => {
  try { fn() } catch (e) { return String(e instanceof Error ? e.message : e).includes(hlaska) }
  return false
}
const cist = (cesta) => readFileSync(path.join(KOREN, cesta), 'utf8').split('\r\n').join('\n')

const DOCS = 'docs/hlaseni/finance-sucha-uhrada.sql'
const SCENAR = 'supabase/tests/krok119_scenar.sql'
const MIGRACE = 'supabase/migrations/20261210180000_uklid_faktur_suchy_beh.sql'

const ZKOUSKA11 = 'docs/hlaseni/finance-faze0-zkouska-11.sql'

function blok(text, jmeno, predpona = 'SUCHA_UHRADA') {
  const zac = `-- ${predpona}_${jmeno}_ZACATEK`
  const kon = `-- ${predpona}_${jmeno}_KONEC`
  if (text.split(zac).length !== 2 || text.split(kon).length !== 2) return null
  const a = text.indexOf(zac)
  const b = text.indexOf(kon)
  return b > a ? text.slice(a, b + kon.length) : null
}

/** SQL bez komentářů a obsahu řetězců (zůstanou prázdné '' ). */
function bezKomentaruARetezcu(sql) {
  return sql.replace(/'(?:[^']|'')*'/g, "''").replace(/--[^\n]*/g, '')
}

/* --- kopie dotazu ve scénáři ------------------------------------------------ */

console.log('\n== Kopie čtecího dotazu ve scénáři krok119 = docs ==')
{
  const docs = cist(DOCS)
  const scen = cist(SCENAR)
  for (const jm of ['KONTROLA', 'DOTAZ']) {
    const d = blok(docs, jm)
    const s = blok(scen, jm)
    ok(`blok ${jm} je v docs i ve scénáři právě jednou`, d != null && s != null)
    ok(`blok ${jm}: kopie ve scénáři je znak po znaku jako v docs`, d != null && s != null && d === s && d.length > 200)
  }
  const d11 = blok(cist(ZKOUSKA11), 'OTISK_FAKTUR', 'ZKOUSKA11')
  const s11 = blok(scen, 'OTISK_FAKTUR', 'ZKOUSKA11')
  ok('zkouška 11: kopie otisku faktur ve scénáři je znak po znaku jako v docs',
    d11 != null && s11 != null && d11 === s11 && d11.length > 300)
}

/* --- zkouška 11: dotazy PŘED a PO ------------------------------------------- */

console.log('\n== Zkouška 11: dotazy PŘED a PO jen čtou, otisky po sloupcích ==')
{
  const z11 = cist(ZKOUSKA11)
  const holy = bezKomentaruARetezcu(z11)
  const zakazane = holy.match(/\b(insert|update|delete|merge|create|alter|drop|grant|revoke|truncate|copy|call|do|perform|lock|vacuum|comment|set_config|nextval|setval|pg_advisory\w*)\b/gi) ?? []
  ok(`zkouška 11: žádný zápis ani změna schématu — nalezeno: ${zakazane.length ? [...new Set(zakazane)].join(', ') : 'nic'}`,
    zakazane.length === 0)
  ok(`zkouška 11: žádná funkce app.* ani pg_temp.* — nalezeno: ${(holy.match(/\b(app|pg_temp)\./gi) ?? []).length}`,
    !/\b(app|pg_temp)\./i.test(holy))
  // Otisk jako JSON jen ze sloupců 88935dc (prázdná hodnota na svém
  // místě), ne concat_ws (vynechá NULL) ani celý řádek (nový sloupec
  // by změnil každý řádek).
  const poSloupcich = (z11.match(/where e\.key = any\(s\.sloupce\)/g) ?? []).length
  ok(`zkouška 11: čtyři otisky po vyjmenovaných sloupcích, žádný concat_ws ani celý řádek — naměřeno: ${poSloupcich}`,
    poSloupcich === 4 && !/concat_ws/i.test(holy) && !/string_agg\(\s*[a-z_]+::text/i.test(holy))

  // Pásmo: časové sloupce vypíše to_jsonb v pásmu sezení. PŘED a PO
  // z oken s jiným pásmem by daly jiný md5 — soubor proto pásmo nastaví
  // sám, a to PRVNÍM příkazem (dotazy před ním by běžely v pásmu okna).
  const prikazy11 = z11.replace(/--[^\n]*/g, '').split(';').map((p) => p.trim()).filter(Boolean)
  ok(`zkouška 11: první příkaz souboru nastaví pásmo UTC — naměřeno: ${(prikazy11[0] ?? '').slice(0, 40)}`,
    /^set\s+time\s*zone\s+(to|=)\s+'UTC'$/i.test(prikazy11[0] ?? ''))
}

/* --- zkouška 11: seznamy sloupců = migrace před Fází 0 ----------------------- */

// Sloupce, které tabulka měla v 88935dc (ostrá databáze před Fází 0):
// create table plus add column, minus drop column, z migrací PŘED první
// migrací Fáze 0. Porovnává se jako množina se seznamem v dotazu —
// vynechaný sloupec (kdekoli, i poslední) i sloupec navíc kontrolu shodí.
// Rozbor migrací se nesmí mýlit potichu: kdyby nějaký zápis nepoznal,
// seznamy nesouhlasí a kontrola spadne (navíc jsou počty pevně podle
// 88935dc).
const PRVNI_MIGRACE_FAZE0 = '20261210100000'
const SLOUPCU_V_88935DC = { faktury: 28, platby_faktury: 12, transakce: 18, kontakty: 15 }

function sloupceZMigraci(tabulka) {
  const sloupce = []
  const soubory = readdirSync(path.join(KOREN, 'supabase/migrations'))
    .filter((f) => f.endsWith('.sql') && f < PRVNI_MIGRACE_FAZE0).sort()
  for (const f of soubory) {
    const sql = bezKomentaruARetezcu(cist(`supabase/migrations/${f}`)).toLowerCase()
    for (const m of sql.matchAll(new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?public\\.${tabulka}\\s*\\(`, 'g'))) {
      let hloubka = 1
      let prvek = ''
      const prvky = []
      for (let i = m.index + m[0].length; i < sql.length; i++) {
        const c = sql[i]
        if (c === '(') hloubka++
        if (c === ')' && --hloubka === 0) break
        if (c === ',' && hloubka === 1) { prvky.push(prvek); prvek = '' } else prvek += c
      }
      prvky.push(prvek)
      for (const p of prvky) {
        const slovo = p.trim().split(/\s+/)[0]
        if (slovo && !/^(constraint|primary|unique|check|foreign|exclude|like)$/.test(slovo)) sloupce.push(slovo)
      }
    }
    for (const m of sql.matchAll(new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?public\\.${tabulka}\\b([^;]*);`, 'g'))) {
      for (const a of m[1].matchAll(/\badd\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)/g)) {
        if (!/^(constraint|primary|unique|check|foreign|exclude)$/.test(a[1])) sloupce.push(a[1])
      }
      for (const d of m[1].matchAll(/\bdrop\s+column\s+(?:if\s+exists\s+)?([a-z_][a-z0-9_]*)/g)) {
        const i = sloupce.indexOf(d[1])
        if (i >= 0) sloupce.splice(i, 1)
      }
      for (const r of m[1].matchAll(/\brename\s+(?:column\s+)?([a-z_][a-z0-9_]*)\s+to\s+([a-z_][a-z0-9_]*)/g)) {
        const i = sloupce.indexOf(r[1])
        if (i >= 0) sloupce[i] = r[2]
      }
    }
  }
  return sloupce
}

console.log('\n== Zkouška 11: seznamy sloupců = migrace před Fází 0 ==')
{
  const z11 = cist(ZKOUSKA11)
  const seznamy = {}
  let nepoznane = 0
  for (const kus of z11.split('with s(sloupce) as (').slice(1)) {
    const pole = kus.match(/array\[([^\]]*)\]::text\[\]/)
    const tabulky = [...kus.matchAll(/c\.table_name = '(\w+)'/g)].map((m) => m[1])
    if (!pole || !tabulky.length || tabulky.some((t) => t !== tabulky[0]) || seznamy[tabulky[0]]) { nepoznane++; continue }
    seznamy[tabulky[0]] = [...pole[1].matchAll(/'(\w+)'/g)].map((m) => m[1])
  }
  ok(`zkouška 11: seznam sloupců právě u faktur, párování, pohybů a kontaktů — naměřeno: ${Object.keys(seznamy).sort().join(', ')}${nepoznane ? `, nepoznané ${nepoznane}` : ''}`,
    nepoznane === 0 && Object.keys(seznamy).sort().join(',') === 'faktury,kontakty,platby_faktury,transakce')
  for (const [tabulka, pocet] of Object.entries(SLOUPCU_V_88935DC)) {
    const zMigraci = sloupceZMigraci(tabulka)
    const seznam = seznamy[tabulka] ?? []
    const chybi = zMigraci.filter((s) => !seznam.includes(s))
    const navic = seznam.filter((s) => !zMigraci.includes(s))
    const dvakrat = seznam.filter((s, i) => seznam.indexOf(s) !== i)
    ok(`zkouška 11, ${tabulka}: seznam v dotazu je přesně ${pocet} sloupců z migrací před Fází 0 — naměřeno: z migrací ${zMigraci.length}, v seznamu ${seznam.length}`
      + `${chybi.length ? `, chybí ${chybi.join(', ')}` : ''}${navic.length ? `, navíc ${navic.join(', ')}` : ''}${dvakrat.length ? `, dvakrát ${dvakrat.join(', ')}` : ''}`,
      zMigraci.length === pocet && new Set(zMigraci).size === pocet && seznam.length === pocet
        && chybi.length === 0 && navic.length === 0 && dvakrat.length === 0)
  }
}

/* --- čtecí dotaz jen čte ---------------------------------------------------- */

console.log('\n== Čtecí dotaz z docs jen čte a nepotřebuje funkce Fáze 0 ==')
{
  const docs = cist(DOCS)
  const holy = bezKomentaruARetezcu(docs)
  const zakazane = holy.match(/\b(insert|update|delete|merge|create|alter|drop|grant|revoke|truncate|copy|call|do|perform|lock|vacuum|comment|set_config|nextval|setval|pg_advisory\w*)\b/gi) ?? []
  ok(`docs: žádný zápis ani změna schématu — nalezeno: ${zakazane.length ? [...new Set(zakazane)].join(', ') : 'nic'}`, zakazane.length === 0)
  const fce = holy.match(/\b(app|pg_temp)\./gi) ?? []
  ok(`docs: žádná funkce app.* ani pg_temp.* — nalezeno: ${fce.length}`, fce.length === 0)
  const prikazy = holy.split(';').map((p) => p.trim()).filter(Boolean)
  ok(`docs: právě dva příkazy, oba začínají select/with — naměřeno: ${prikazy.map((p) => p.split(/\s+/)[0]).join(', ')}`,
    prikazy.length === 2 && prikazy.every((p) => /^(select|with)\b/i.test(p)))
  ok('docs: BLOK 1 se ptá information_schema na transakce.protiucet',
    /information_schema\.columns/.test(blok(docs, 'KONTROLA') ?? '') && /\('transakce', 'protiucet'\)/.test(blok(docs, 'KONTROLA') ?? ''))
  ok('docs: hlavička nahlas říká, že cílí na schéma po Fázi 0',
    /CÍLÍ NA SCHÉMA PO NASAZENÍ FÁZE 0/.test(docs.slice(0, 600)))
}

/* --- migrace kroku 9 --------------------------------------------------------- */

console.log('\n== Migrace kroku 9: jen nové funkce ==')
{
  const sql = cist(MIGRACE)
  const holy = bezKomentaruARetezcu(sql)
  const tabulkove = holy.match(/\b(alter\s+table|create\s+(unique\s+)?index|create\s+trigger|create\s+policy|create\s+table|create\s+view|drop\s+\w+)\b/gi) ?? []
  ok(`zkouška 11: žádná změna tabulek, indexů, spouští ani politik — nalezeno: ${tabulkove.length ? tabulkove.join(', ') : 'nic'}`,
    tabulkove.length === 0)
  const redef = holy.match(/create\s+or\s+replace/gi) ?? []
  const jmena = [...holy.matchAll(/create\s+function\s+(\w+)\.(\w+)\s*\(/gi)].map((m) => `${m[1]}.${m[2]}`)
  ok(`nic se neredefinuje: jen create function a jen uklid_faktur_* — funkce: ${jmena.join(', ')}`,
    redef.length === 0 && jmena.length === 6 && jmena.every((j) => /^(app|public)\.uklid_faktur_/.test(j)))
  // Grant, revoke, alter nebo comment na CIZÍ (existující) funkci by byl
  // taky redefinice — jen jiným příkazem než create or replace.
  const cizi = [...holy.matchAll(/\b(grant|revoke|alter|comment\s+on)\b[^;]*?\bfunction\s+(\w+)\.(\w+)\s*\(/gi)]
    .map((m) => `${m[1].toLowerCase().replace(/\s+/g, ' ')} ${m[2]}.${m[3]}`)
  const ciziMimo = cizi.filter((x) => !/ (app|public)\.uklid_faktur_\w+$/.test(x))
  ok(`granty a změny jen na vlastní funkce uklid_faktur_* — naměřeno: ${cizi.length} příkazů${ciziMimo.length ? ', CIZÍ: ' + ciziMimo.join(', ') : ''}`,
    cizi.length >= 6 && ciziMimo.length === 0 && !/\balter\s+function\b/i.test(holy))
  // Funkce kroku 9 se smí později měnit (create or replace v pozdější
  // migraci — přepnutí po kroku 4), proto se tělo bere z POSLEDNÍ
  // definice ve všech migracích, ne jen ze souboru kroku 9.
  const migrace = vsechnyMigrace(KOREN)
  const oznaceni = posledniDefinice(migrace, 'app', 'uklid_faktur_oznacit_uhrazene')
  ok(`hromadné označení páruje přes app.sparovat_platbu_s_fakturou, stav přímo nepíše — naměřeno: ${oznaceni ? oznaceni.soubor : 'definice nenalezena'}`,
    oznaceni != null && /perform\s+app\.sparovat_platbu_s_fakturou\(/i.test(oznaceni.telo)
      && !/update\s+public\.faktury/i.test(oznaceni.telo) && !/update\s+public\.faktury/i.test(holy))
  // Druhá linie místo RLS v obou funkcích pro majitele: has_access na
  // Faktury I Finance za celou firmu (pobočka null). Pro majitele je dnes
  // polovina finance.read totéž co faktury.read (obě práva jsou v modulu
  // finance a majitel má v aktivním modulu všechna), takže ji krok119
  // shodit nemůže. Brána zůstala i po kroku 4 app.is_owner (otázka 264);
  // kdyby se otevřela i schvalovateli (app.smi_schvalit), je to jediné,
  // co schvalovateli s finance.read jen na pobočce nedá pohyby celé firmy.
  // Tahle kontrola hlídá JEN TEXT — ať polovina při slučování nebo úpravě
  // nezmizí; chování s otevřenou bránou by musela ověřit nová kontrola
  // v krok119 (viz komentář v migraci u app.uklid_faktur_suchy_beh).
  // Čte se POSLEDNÍ definice ve všech migracích: změna brány by přišla
  // pozdější migrací s create or replace. Skutečnou definici
  // v databázi po všech migracích hlídá ještě krok119 (oddíl 1).
  for (const fce of ['uklid_faktur_suchy_beh', 'uklid_faktur_oznacit_uhrazene']) {
    const d = posledniDefinice(migrace, 'app', fce)
    const telo = d?.telo ?? ''
    ok(`app.${fce}: poslední definice ve všech migracích má v bráně has_access na faktury.read i finance.read za celou firmu, jen text — naměřeno: ${d ? d.soubor : 'definice nenalezena'}, tělo ${telo.length} znaků`,
      telo.length > 500
        && /if\s+not\s+\(\s*coalesce\(app\.has_access\(p_tenant, 'faktury\.read', null\), false\)\s+and\s+coalesce\(app\.has_access\(p_tenant, 'finance\.read', null\), false\)\s*\)\s+then\s+raise\s+exception\s+'[^']+'\s+using\s+errcode\s*=\s*'insufficient_privilege'/i.test(telo))
  }
  const otazky = [...sql.matchAll(/ROZHODNOUT \(otázka (\d+)\)/g)].map((m) => Number(m[1]))
  ok(`otázky v ROZHODNOUT jen z rozsahu 260–279 — naměřeno: ${otazky.join(', ')}`,
    otazky.length >= 3 && otazky.every((n) => n >= 260 && n <= 279))
  // Krok 4 je sloučený (8. 12.): žádná značka „PO KROKU 4" nezůstala
  // a obě brány jsou výslovně „JEN MAJITEL (otázka 264)".
  const poKroku4 = sql.split('\n').filter((r) => /PO KROKU 4/.test(r))
  ok(`žádná značka PO KROKU 4 v migraci kroku 9 — naměřeno: ${poKroku4.length}`, poKroku4.length === 0)
  const jenMajitel = sql.split('\n').filter((r) => /^\s*-- JEN MAJITEL \(otázka 264\): i po kroku 4, ne app\.smi_schvalit\s*$/.test(r))
  ok(`značka JEN MAJITEL (otázka 264) u obou kontrol práva — naměřeno: ${jenMajitel.length}`, jenMajitel.length === 2)
}

// Hledání poslední definice samo: kdyby přestalo poznat pozdější
// create or replace, kontroly brány výš by tiše četly zase jen krok 9.
console.log('\n== Hledání poslední definice funkce ve všech migracích ==')
{
  const vzor = [
    { soubor: '20261201100000_pozdejsi.sql', text:
      '-- create or replace function app.x(p uuid) v komentáři se nepočítá\n'
      + 'create or replace function "app"."x"(p uuid) returns int language plpgsql as $telo$ begin return 2; end $telo$;\n'
      + '-- create function app.x(p uuid) as $$ ani tahle v komentáři $$\n' },
    { soubor: '20261101100000_drivejsi.sql', text: 'create function app.x(p uuid) returns int language sql as $$ select 1 $$;\r\n' },
    { soubor: '20261102100000_jina.sql', text: 'create or replace function app.xy(p uuid) returns int language sql as $$ select 3 $$;\n' },
  ]
  const d = posledniDefinice(vzor, 'app', 'x')
  ok(`poslední definice: vyhraje pozdější migrace s create or replace, jménem v uvozovkách a vlastní dolarovou značkou, komentář ani jiná funkce se nepočítá — naměřeno: ${d ? `${d.soubor}: ${d.telo.trim()}` : 'nic'}`,
    d != null && d.soubor === '20261201100000_pozdejsi.sql' && d.telo.trim() === 'begin return 2; end')
  const vJednom = posledniDefinice([{ soubor: 'a.sql',
    text: 'create function app.x() returns int language sql as $$ jedna $$;\ncreate or replace function app.x() returns int language sql as $$ dva $$;\n' }], 'app', 'x')
  ok(`poslední definice: v jednom souboru vyhraje ta níž — naměřeno: ${vJednom ? vJednom.telo.trim() : 'nic'}`,
    vJednom?.telo.trim() === 'dva')
  ok('poslední definice: funkce, kterou žádná migrace nedefinuje, je null',
    posledniDefinice(vzor, 'app', 'neni') === null)
}

/* --- načtení exportu --------------------------------------------------------- */

const F = 'aaaaaaaa-0000-0000-0000-000000000001'
const radek = (o) => ({
  faktura: F, dodavatel: 'Dodavatel s.r.o.', cislo_faktury: 'F1', variabilni_symbol: '1', castka_haleru: 100000,
  zbyva_haleru: 100000, mena: 'CZK', datum_vystaveni: '2026-01-01', splatnost: '2026-01-15', stav: 'Ke kontrole úhrady',
  skupina: 'nezaplaceno', duvod: 'bez_platby', transakce: null, transakce_datum: null, transakce_castka_haleru: null,
  transakce_mena: null, pocet_kandidatu: 0, bez_splatnosti: false, ...o,
})
const exportZ = (radky, o = {}) => ({
  druh: 'finance-sucha-uhrada', verze: 1, vytvoreno: '2026-11-25T23:30:00.123456+00:00',
  firmy: [{ tenant_id: 'tttttttt-0000-0000-0000-000000000001', nazev: 'Krok119 Alfa s.r.o.', casove_pasmo: 'Europe/Prague',
    faktur_celkem: 30, pohybu_celkem: 12, radky, ...o }],
})

console.log('\n== Načtení exportu ==')
{
  const e = exportZ([radek()])
  const t = JSON.stringify(e)
  zkus('samotný objekt', () => S.nacistExport(t).firmy[0].radky.length === 1)
  zkus('s BOM a mezerami okolo', () => S.nacistExport(`﻿  ${t}\n`).firmy.length === 1)
  zkus('[{"export": …}] (Supabase, psql --json)', () => S.nacistExport(JSON.stringify([{ export: e }])).druh === 'finance-sucha-uhrada')
  zkus('{"rows": [{"export": …}]}', () => S.nacistExport(JSON.stringify({ rows: [{ export: e }] })).firmy[0].nazev === 'Krok119 Alfa s.r.o.')
  zkus('export jako řetězec s JSON', () => S.nacistExport(JSON.stringify([{ export: t }])).firmy[0].radky[0].skupina === 'nezaplaceno')
  zkus('výpis psql s hlavičkou a patičkou', () =>
    S.nacistExport(` export \n--------\n ${t}\n(1 row)\n`).firmy[0].radky[0].castka_haleru === 100000)
  zkus('řádky null = žádné', () => S.nacistExport(JSON.stringify(exportZ(null))).firmy[0].radky.length === 0)
  ok('jiný druh se odmítne', spadne(() => S.nacistExport(JSON.stringify({ ...e, druh: 'neco' })), 'Jiný druh exportu'))
  ok('jiná verze se odmítne', spadne(() => S.nacistExport(JSON.stringify({ ...e, verze: 2 })), 'Neznámá verze'))
  ok('neznámá skupina se odmítne', spadne(() => S.nacistExport(JSON.stringify(exportZ([radek({ skupina: 'zaplaceno' })]))), 'neznámá skupina'))
  ok('částka, která není celé číslo, se odmítne', spadne(() => S.nacistExport(JSON.stringify(exportZ([radek({ castka_haleru: 10.5 })]))), 'celé číslo'))
  ok('víc řádků exportu se odmítne', spadne(() => S.nacistExport(JSON.stringify([{ export: e }, { export: e }])), 'jeden řádek'))
  ok('prázdný soubor se odmítne', spadne(() => S.nacistExport('  \n'), 'prázdný'))
  ok('text bez JSON se odmítne', spadne(() => S.nacistExport('(0 rows)'), 'není JSON'))
  ok('JSON bez exportu se odmítne', spadne(() => S.nacistExport('{"a": 1}'), 'není export'))
  ok('špatné datum splatnosti se odmítne', spadne(() => S.nacistExport(JSON.stringify(exportZ([radek({ splatnost: '15.1.2026' })]))), 'RRRR-MM-DD'))
  const bezFirmy = { druh: 'finance-sucha-uhrada', verze: 1, chyba: 'Není vybraná firma — nastavte foodtab.uklid_faktur_firma.' }
  ok('export s hláškou místo dat (dotaz bez vybrané firmy) se odmítne s její hláškou',
    spadne(() => S.nacistExport(JSON.stringify([{ export: bezFirmy }])), 'nevrátil data: Není vybraná firma'))
  const dve = exportZ([radek()])
  dve.firmy.push({ ...dve.firmy[0], tenant_id: 'tttttttt-0000-0000-0000-000000000002', nazev: 'Cizí s.r.o.' })
  ok('export se dvěma firmami se odmítne — hlášení je vždy za jednu',
    spadne(() => S.nacistExport(JSON.stringify(dve)), 'právě jednu firmu, je jich 2'))
  ok('export bez firmy se odmítne', spadne(() => S.nacistExport(JSON.stringify({ ...e, firmy: [] })), 'právě jednu firmu, je jich 0'))
}

/* --- součty ------------------------------------------------------------------ */

console.log('\n== Součty po skupinách a měnách ==')
{
  const r = [
    radek({ skupina: 'jiste', mena: 'CZK', castka_haleru: 100000, zbyva_haleru: 100000 }),
    radek({ skupina: 'jiste', mena: 'czk ', castka_haleru: 50000, zbyva_haleru: 50000 }),
    radek({ skupina: 'jiste', mena: '', castka_haleru: 7000, zbyva_haleru: 7000 }),
    radek({ skupina: 'jiste', mena: 'EUR', castka_haleru: 2500, zbyva_haleru: 2500 }),
    radek({ skupina: 'pravdepodobne', mena: 'CZK', castka_haleru: 460000, zbyva_haleru: 360000 }),
  ]
  const s = S.souhrnSkupin(r)
  ok(`CZK sečtené i z „czk " — naměřeno: ${JSON.stringify(s.jiste.meny.CZK)}`,
    s.jiste.meny.CZK?.pocet === 2 && s.jiste.meny.CZK?.castka === 150000)
  ok(`prázdná měna zvlášť, NE v CZK — naměřeno: ${JSON.stringify(s.jiste.meny[''])}`,
    s.jiste.meny['']?.pocet === 1 && s.jiste.meny['']?.castka === 7000)
  ok('EUR zvlášť', s.jiste.meny.EUR?.castka === 2500 && s.jiste.pocet === 4)
  ok('zbývá se sčítá ze zbytku, ne z celé částky', s.pravdepodobne.meny.CZK?.zbyva === 360000 && s.pravdepodobne.meny.CZK?.castka === 460000)
  ok('všechny skupiny v souhrnu i prázdné', S.SKUPINY.every((sk) => s[sk] && typeof s[sk].pocet === 'number') && s.dobropis.pocet === 0)
  ok(`částka: 123456 → 1 234,56 — naměřeno: ${S.formatCastky(123456)}`, S.formatCastky(123456) === '1 234,56')
  ok(`částka: -50000 → -500,00, 5 → 0,05 — naměřeno: ${S.formatCastky(-50000)} / ${S.formatCastky(5)}`,
    S.formatCastky(-50000) === '-500,00' && S.formatCastky(5) === '0,05')
  ok(`měna: CZK → Kč, prázdná → bez měny — naměřeno: ${S.nazevMeny('CZK')} / ${S.nazevMeny('')}`,
    S.nazevMeny('CZK') === 'Kč' && S.nazevMeny(' ').startsWith('bez měny') && S.nazevMeny('eur') === 'EUR')
  const ids = Array.from({ length: 401 }, (_, i) => radek({ skupina: 'jiste', faktura: `id-${i}` }))
  const d = S.davkyJistych(ids)
  ok(`jisté po dávkách nejvýš 200 — naměřeno: ${d.map((x) => x.length).join('+')}`,
    d.length === 3 && d[0].length === 200 && d[2].length === 1)
  const smes = S.davkyJistych(['jiste', 'pravdepodobne', 'nezaplaceno', 'duplicita', 'jiste', 'mimo_schvalene']
    .map((skupina, i) => radek({ skupina, faktura: `m-${i}` })))
  ok(`dávky: jen jisté faktury, ne pravděpodobné ani jiné — naměřeno: ${JSON.stringify(smes)}`,
    JSON.stringify(smes) === JSON.stringify([['m-0', 'm-4']]))
}

/* --- datum ------------------------------------------------------------------- */

console.log('\n== Datum hlášení ==')
{
  const e = S.nacistExport(JSON.stringify(exportZ([radek()])))
  ok(`23:30 UTC 25. 11. je v Praze už 26. 11. — naměřeno: ${S.datumHlaseni(e, null)}`, S.datumHlaseni(e, null) === '2026-11-26')
  const ny = S.nacistExport(JSON.stringify(exportZ([radek()], { casove_pasmo: 'America/New_York' })))
  ok(`pásmo firmy se použije — New York: ${S.datumHlaseni(ny, null)}`, S.datumHlaseni(ny, null) === '2026-11-25')
  ok('zadané datum má přednost', S.datumHlaseni(e, '2026-12-01') === '2026-12-01')
  ok('zadané datum ve špatném tvaru se odmítne', spadne(() => S.datumHlaseni(e, '1.12.2026'), 'není RRRR-MM-DD'))
}

/* --- hlášení ----------------------------------------------------------------- */

console.log('\n== Hlášení ==')
{
  const J1 = 'bbbbbbbb-0000-0000-0000-000000000001'
  const J2 = 'bbbbbbbb-0000-0000-0000-000000000002'
  const e = S.nacistExport(JSON.stringify(exportZ([
    radek({ faktura: J1, skupina: 'jiste', duvod: 'vs+castka+ucet', transakce: 'cccc', transakce_datum: '2026-01-20', transakce_castka_haleru: 100000, transakce_mena: 'CZK' }),
    radek({ faktura: J2, skupina: 'jiste', mena: 'EUR', castka_haleru: 2500, zbyva_haleru: 2500, duvod: 'vs+castka+ucet' }),
    radek({ faktura: 'p1', skupina: 'pravdepodobne', duvod: 'souper_platba', pocet_kandidatu: 2, dodavatel: 'Firma | s rourou' }),
    radek({ faktura: 'p2', skupina: 'pravdepodobne', duvod: 'mena_prazdna', mena: '' }),
    radek({ faktura: 'n1', skupina: 'nezaplaceno', splatnost: '2026-11-01' }),
    radek({ faktura: 'z1', skupina: 'castka_0', castka_haleru: 0, zbyva_haleru: 0, splatnost: null, bez_splatnosti: true, duvod: null }),
    radek({ faktura: 'z2', skupina: 'mimo_schvalene', castka_haleru: 0, zbyva_haleru: 0, splatnost: null, bez_splatnosti: true,
      stav: 'Nutná ruční kontrola (nečitelné)', duvod: null }),
    radek({ faktura: 'z3', skupina: 'duplicita', stav: 'Duplicitní - zkontrolovat (Ke kontrole úhrady)', duvod: null }),
    radek({ faktura: 'z4', skupina: 'dobropis', castka_haleru: -50000, zbyva_haleru: 50000, duvod: null }),
  ])))
  const md = S.vytvoritHlaseni(e, { datum: '2026-11-25' })
  ok('nadpis s datem a firmou', md.startsWith('# Suchý běh úklidu faktur — 2026-11-25\n') && md.includes('## Krok119 Alfa s.r.o.'))
  ok('říká, že se nic nezměnilo', md.includes('Jen čtení'))
  ok('sekce jisté, pravděpodobné, nezaplacené, zvlášť a bez splatnosti',
    ['### 1. Jisté', '### 2. Pravděpodobné', '### 3. Nezaplacené', '### 4. Zvlášť', '#### Duplicity (1)', '#### Upomínky (0)',
      '#### Mimo schválený stav (1)', '#### Částka 0 (nepřečtená) (1)', '#### Dobropisy (1)'].every((x) => md.includes(x)))
  ok('hromadné označení: odkaz na obrazovku majitele a počet v dávce, žádný SQL příkaz',
    md.includes('v aplikaci:** Finance → Platby → Úklid starých faktur') && md.includes('jedna dávka (2).')
    && !md.includes('```sql') && !md.includes('uklid_faktur_oznacit_uhrazene('))
  const dlouhy = S.vytvoritHlaseni(S.nacistExport(JSON.stringify(exportZ(
    Array.from({ length: 201 }, (_, i) => radek({ faktura: `j-${i}`, skupina: 'jiste', duvod: 'vs+castka+ucet' }))))), { datum: '2026-11-25' })
  ok('hromadné označení: 201 jistých = dávky 200 + 1', dlouhy.includes('dávek: 2 (200 + 1).'))
  ok('důvod lidsky: soupeřící platba, prázdná měna',
    md.includes('Jiná platba firmy má stejný VS a částku') && md.includes('nemá vyplněnou měnu'))
  ok('roura ve jméně dodavatele nerozbije tabulku', md.includes('Firma \\| s rourou'))
  ok('dny po splatnosti k datu hlášení', /\| 2026-11-01 \| 24 \|/.test(md))
  ok('bez splatnosti: 2, z toho s částkou 0: 2', md.includes('### 5. Bez splatnosti (otázka 107): 2, z toho s částkou 0: 2'))
  ok('souhrn: prázdná měna zvlášť od Kč', /\| Pravděpodobné — návrh ke kontrole \| 1 \| bez měny \(při párování jako Kč\) \| 1 000,00 \| 1 000,00 \|/.test(md)
    && /\| Pravděpodobné — návrh ke kontrole \| 1 \| Kč \| 1 000,00 \| 1 000,00 \|/.test(md))
  ok('poznámka pod souhrnem: bez měny se sčítá zvlášť, jako Kč jen pro párování a stav',
    md.includes('faktury bez měny se sčítají zvlášť (jako Kč se berou jen pro párování a stav') && !md.includes('pro součty'))
  ok('pravděpodobné: Návrhy párování s Najít návrhy, ruční párování jen nejnovější pohyby',
    md.includes('Návrhy párování') && md.includes('Najít návrhy projde všechny pohyby z banky, i staré')
      && md.includes('Ruční párování v Platbách nabízí jen nejnovější pohyby'))
  ok('platba u jisté faktury', md.includes('2026-01-20, 1 000,00 Kč'))
  ok('při 12 pohybech v bance žádné „Banka zatím nemá žádný pohyb"', !md.includes('Banka zatím nemá žádný pohyb'))
  const prazdna = S.vytvoritHlaseni(S.nacistExport(JSON.stringify(exportZ([radek()], { pohybu_celkem: 0 }))), { datum: '2026-11-25' })
  ok('bez pohybů v bance to hlášení řekne nahlas', prazdna.includes('Banka zatím nemá žádný pohyb'))
  ok('bez jistých faktur žádná výzva k označení', !prazdna.includes('Hromadné označení'))
}

/* --- příkazová řádka --------------------------------------------------------- */

console.log('\n== Příkazová řádka ==')
{
  const dir = mkdtempSync(path.join(os.tmpdir(), 'k119-'))
  try {
    const vstup = path.join(dir, 'export.json')
    const vystup = path.join(dir, 'hlaseni.md')
    writeFileSync(vstup, JSON.stringify([{ export: exportZ([radek({ skupina: 'jiste', duvod: 'vs+castka+ucet' })]) }]))
    const skript = path.join(KOREN, 'scripts', 'finance-sucha-uhrada.mjs')
    const r = spawnSync(process.execPath, [skript, vstup, '--vystup', vystup, '--datum', '2026-11-25'], { encoding: 'utf8' })
    ok(`export → hlášení: kód 0 a soubor — stderr: ${r.stderr.trim() || 'nic'}`,
      r.status === 0 && existsSync(vystup) && readFileSync(vystup, 'utf8').startsWith('# Suchý běh úklidu faktur — 2026-11-25'))
    ok('hlásí cestu a počty', r.stdout.includes(vystup) && r.stdout.includes('z toho jistých 1'))
    const spatny = path.join(dir, 'spatny.json')
    const vystup2 = path.join(dir, 'nic.md')
    writeFileSync(spatny, JSON.stringify({ druh: 'jine', verze: 1, firmy: [] }))
    const r2 = spawnSync(process.execPath, [skript, spatny, '--vystup', vystup2], { encoding: 'utf8' })
    ok(`cizí soubor: kód 1, hláška a nic nezapsáno — naměřeno: ${r2.status}`,
      r2.status === 1 && r2.stderr.includes('Jiný druh exportu') && !existsSync(vystup2))
    const r3 = spawnSync(process.execPath, [skript], { encoding: 'utf8' })
    ok('bez souboru: kód 1 a návod', r3.status === 1 && r3.stderr.includes('Použití'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

console.log(chyb === 0 ? '\nVŠECHNY KONTROLY PROŠLY\n' : `\n${chyb} KONTROL SPADLO\n`)
process.exit(chyb === 0 ? 0 : 1)
