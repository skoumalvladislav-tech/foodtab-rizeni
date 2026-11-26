#!/usr/bin/env node
/**
 * Suchý běh úklidu starých faktur → hlášení do docs/hlaseni.
 *
 * Finance Fáze 0, krok 9. Dotaz docs/hlaseni/finance-sucha-uhrada.sql
 * (BLOK 2) vrátí jeden řádek se sloupcem `export` (JSON). Ten se uloží do
 * souboru a tenhle skript z něj udělá čitelné hlášení:
 *
 *   node scripts/finance-sucha-uhrada.mjs export.json
 *     → docs/hlaseni/finance-sucha-uhrada-RRRR-MM-DD.md
 *
 * Volby:
 *   --datum RRRR-MM-DD   datum hlášení (jinak den vzniku exportu v časovém
 *                        pásmu firmy, výchozí Europe/Prague)
 *   --vystup cesta.md    kam hlášení zapsat (jinak docs/hlaseni/…)
 *   -                    místo souboru číst export ze standardního vstupu
 *
 * Skript jen čte soubor a píše markdown — do databáze nesahá, nic
 * nevolá. Hromadné označení pouští jen majitel a jen vědomě, na obrazovce
 * Finance → Platby → Úklid starých faktur (public.uklid_faktur_oznacit_
 * uhrazene rozhoduje podle přihlášeného — z SQL editoru by spadlo).
 *
 * Přijme export v několika podobách, jak ho vydají různé nástroje:
 * samotný objekt, [{"export": …}], {"rows": [{"export": …}]}, `export`
 * jako řetězec s JSON, s BOM nebo s textem okolo (výpis psql). Cokoli
 * jiného — jiný druh, verze, neznámá skupina, částka, která není celé
 * číslo, export s hláškou místo dat (dotaz bez vybrané firmy) nebo
 * s jinou než jednou firmou — odmítne nahlas a nic nezapíše.
 *
 * Hlášení obsahuje ostrá data jedné firmy (dodavatelé, čísla faktur, VS,
 * částky) — patří jen do soukromého repozitáře, nikam dál.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  DUVODY_UKLIDU,
  NAZVY_SKUPIN_UKLIDU,
  NEJVIC_NAJEDNOU,
  POZNAMKA_BEZ_MENY,
  PRAVDEPODOBNE_KAM,
  SKUPINY_UKLIDU,
  castkaSMenou,
  davkyJistych,
  formatCastky,
  menaSouctu,
  menySouhrnu,
  nazevMeny,
  souhrnSkupin,
  textDuvodu,
} from '../lib/finance-uklid-faktur.ts'

const KOREN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const DRUH = 'finance-sucha-uhrada'
export const VERZE = 1

/*
 * Skupiny, názvy, důvody, součty a formát částek jsou v lib/finance-uklid-
 * faktur.ts — totéž ukazuje obrazovka Finance → Platby → Úklid starých
 * faktur. Tady se jen přejmenují na jména, která skript měl odjakživa.
 */
export const SKUPINY = SKUPINY_UKLIDU
export const NAZVY_SKUPIN = NAZVY_SKUPIN_UKLIDU
export const DUVODY = DUVODY_UKLIDU
export { NEJVIC_NAJEDNOU, menaSouctu, souhrnSkupin, formatCastky, nazevMeny, castkaSMenou, textDuvodu, davkyJistych }

const PRAZDNA_MENA = ''

/* ---------------------------------------------------------------- načtení */

function rozbal(hodnota, hloubka = 0) {
  if (hloubka > 6) throw new Error('Export je zanořený příliš hluboko — není to výstup BLOKU 2.')
  if (typeof hodnota === 'string') {
    let v
    try {
      v = JSON.parse(hodnota)
    } catch {
      throw new Error('Sloupec export je text, který není JSON.')
    }
    return rozbal(v, hloubka + 1)
  }
  if (Array.isArray(hodnota)) {
    if (hodnota.length !== 1) throw new Error(`Čekal jsem jeden řádek exportu, je jich ${hodnota.length}.`)
    return rozbal(hodnota[0], hloubka + 1)
  }
  if (hodnota && typeof hodnota === 'object') {
    if ('druh' in hodnota) return hodnota
    if ('export' in hodnota) return rozbal(hodnota.export, hloubka + 1)
    if (Array.isArray(hodnota.rows)) return rozbal(hodnota.rows, hloubka + 1)
  }
  throw new Error('V souboru není export suchého běhu (chybí pole „druh").')
}

function celeCislo(v, co) {
  const n = typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : v
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw new Error(`${co}: čekal jsem celé číslo, je tam ${JSON.stringify(v)}.`)
  return n
}

function datumNeboNull(v, co) {
  if (v === null || v === undefined || v === '') return null
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`${co}: čekal jsem datum RRRR-MM-DD, je tam ${JSON.stringify(v)}.`)
  return v
}

function radekExportu(r, i, firma) {
  const kde = `Firma ${firma}, řádek ${i + 1}`
  if (!r || typeof r !== 'object') throw new Error(`${kde}: není objekt.`)
  if (!SKUPINY.includes(r.skupina)) throw new Error(`${kde}: neznámá skupina ${JSON.stringify(r.skupina)}.`)
  if (typeof r.faktura !== 'string' || !r.faktura) throw new Error(`${kde}: chybí id faktury.`)
  return {
    faktura: r.faktura,
    dodavatel: r.dodavatel == null ? '' : String(r.dodavatel),
    cislo_faktury: r.cislo_faktury == null ? '' : String(r.cislo_faktury),
    variabilni_symbol: r.variabilni_symbol == null ? '' : String(r.variabilni_symbol),
    castka_haleru: celeCislo(r.castka_haleru, `${kde}, castka_haleru`),
    zbyva_haleru: celeCislo(r.zbyva_haleru, `${kde}, zbyva_haleru`),
    mena: r.mena == null ? PRAZDNA_MENA : String(r.mena),
    datum_vystaveni: datumNeboNull(r.datum_vystaveni, `${kde}, datum_vystaveni`),
    splatnost: datumNeboNull(r.splatnost, `${kde}, splatnost`),
    stav: r.stav == null ? '' : String(r.stav),
    skupina: r.skupina,
    duvod: r.duvod == null ? null : String(r.duvod),
    transakce: r.transakce == null ? null : String(r.transakce),
    transakce_datum: datumNeboNull(r.transakce_datum, `${kde}, transakce_datum`),
    transakce_castka_haleru: r.transakce_castka_haleru == null ? null : celeCislo(r.transakce_castka_haleru, `${kde}, transakce_castka_haleru`),
    transakce_mena: r.transakce_mena == null ? null : String(r.transakce_mena),
    pocet_kandidatu: r.pocet_kandidatu == null ? 0 : celeCislo(r.pocet_kandidatu, `${kde}, pocet_kandidatu`),
    bez_splatnosti: r.bez_splatnosti === true || r.bez_splatnosti === 'true' || r.bez_splatnosti === 't',
  }
}

/**
 * Text souboru → ověřený export { druh, verze, vytvoreno, firmy: [...] }.
 * Vyhodí chybu s českou hláškou, když to export suchého běhu není.
 */
export function nacistExport(text) {
  if (typeof text !== 'string') throw new Error('Export musí být text.')
  const t = text.replace(/^﻿/, '').trim()
  if (!t) throw new Error('Soubor s exportem je prázdný.')
  let surovy
  try {
    surovy = JSON.parse(t)
  } catch {
    // Výpis psql nebo editoru: JSON je uvnitř, okolo hlavička a patička.
    const a = t.indexOf('{')
    const b = t.lastIndexOf('}')
    if (a < 0 || b <= a) throw new Error('V souboru není JSON exportu.')
    try {
      surovy = JSON.parse(t.slice(a, b + 1))
    } catch {
      throw new Error('JSON exportu nejde přečíst (je celý? výpis psql ho může zalomit — uložte jen hodnotu sloupce export).')
    }
  }
  const e = rozbal(surovy)
  if (e.druh !== DRUH) throw new Error(`Jiný druh exportu: ${JSON.stringify(e.druh)} (čekal jsem ${DRUH}).`)
  if (Number(e.verze) !== VERZE) throw new Error(`Neznámá verze exportu ${JSON.stringify(e.verze)} — skript umí verzi ${VERZE}.`)
  // Dotaz bez vybrané firmy (nebo s firmou, která v databázi není) vrátí
  // místo dat jen hlášku — a hlášení z něj nevznikne.
  if (e.chyba != null) throw new Error(`Čtecí dotaz nevrátil data: ${String(e.chyba)}`)
  if (!Array.isArray(e.firmy)) throw new Error('V exportu chybí seznam firem.')
  // Hlášení je vždy za JEDNU firmu: v souboru v repozitáři nesmí skončit
  // faktury jiných firem (dotaz z docs jinou podobu nevydá).
  if (e.firmy.length !== 1) {
    throw new Error(`Export má mít právě jednu firmu, je jich ${e.firmy.length} — pusťte čtecí dotaz s vybranou firmou (foodtab.uklid_faktur_firma). Nic se nezapsalo.`)
  }
  const firmy = e.firmy.map((f, i) => {
    if (!f || typeof f !== 'object') throw new Error(`Firma ${i + 1}: není objekt.`)
    const nazev = f.nazev == null ? `(firma ${i + 1})` : String(f.nazev)
    const radky = f.radky == null ? [] : f.radky
    if (!Array.isArray(radky)) throw new Error(`Firma ${nazev}: řádky nejsou seznam.`)
    return {
      tenant_id: f.tenant_id == null ? '' : String(f.tenant_id),
      nazev,
      casove_pasmo: f.casove_pasmo ? String(f.casove_pasmo) : 'Europe/Prague',
      faktur_celkem: f.faktur_celkem == null ? null : celeCislo(f.faktur_celkem, `Firma ${nazev}, faktur_celkem`),
      pohybu_celkem: f.pohybu_celkem == null ? null : celeCislo(f.pohybu_celkem, `Firma ${nazev}, pohybu_celkem`),
      radky: radky.map((r, j) => radekExportu(r, j, nazev)),
    }
  })
  return { druh: e.druh, verze: VERZE, vytvoreno: e.vytvoreno == null ? null : String(e.vytvoreno), firmy }
}

/* ---------------------------------------------------------------- datum */

function denVPasmu(okamzik, pasmo) {
  const d = new Date(okamzik)
  if (Number.isNaN(d.getTime())) throw new Error(`Čas vzniku exportu ${JSON.stringify(okamzik)} nejde přečíst.`)
  const casti = new Intl.DateTimeFormat('en-CA', { timeZone: pasmo, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(d)
  const z = (typ) => casti.find((c) => c.type === typ)?.value
  return `${z('year')}-${z('month')}-${z('day')}`
}

/**
 * Datum hlášení: zadané (--datum), jinak den vzniku exportu v pásmu první
 * firmy (Europe/Prague, když pásmo chybí).
 */
export function datumHlaseni(exp, zadane) {
  if (zadane != null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(zadane) || Number.isNaN(Date.parse(`${zadane}T00:00:00Z`))) {
      throw new Error(`Datum ${JSON.stringify(zadane)} není RRRR-MM-DD.`)
    }
    return zadane
  }
  const pasmo = exp.firmy[0]?.casove_pasmo || 'Europe/Prague'
  if (!exp.vytvoreno) throw new Error('Export nemá čas vzniku — zadejte --datum RRRR-MM-DD.')
  return denVPasmu(exp.vytvoreno, pasmo)
}

function dniMezi(od, do_) {
  return Math.round((Date.parse(`${do_}T00:00:00Z`) - Date.parse(`${od}T00:00:00Z`)) / 86400000)
}

/* ---------------------------------------------------------------- hlášení */

function bunka(v) {
  return String(v ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim() || '—'
}

function tabulka(hlavicka, radky) {
  if (!radky.length) return ['_žádné_', '']
  return [
    `| ${hlavicka.join(' | ')} |`,
    `| ${hlavicka.map(() => '---').join(' | ')} |`,
    ...radky.map((r) => `| ${r.map(bunka).join(' | ')} |`),
    '',
  ]
}

function platbaText(r) {
  if (!r.transakce) return ''
  const c = r.transakce_castka_haleru == null ? '' : castkaSMenou(r.transakce_castka_haleru, r.transakce_mena ?? '')
  return `${r.transakce_datum ?? '?'}, ${c}`.trim()
}

function sekceFirmy(f, datum) {
  const out = []
  const r = f.radky
  const s = souhrnSkupin(r)
  out.push(`## ${bunka(f.nazev)}`, '')
  out.push(`Firma \`${f.tenant_id || '?'}\` · otevřených faktur v suchém běhu: **${r.length}**`
    + (f.faktur_celkem != null ? ` (všech faktur firmy: ${f.faktur_celkem})` : '')
    + (f.pohybu_celkem != null ? ` · pohybů v bance: ${f.pohybu_celkem}` : ''), '')
  if (f.pohybu_celkem === 0) {
    out.push('> **Banka zatím nemá žádný pohyb.** Všechno, co není zvlášť, je proto „nezaplacené" — '
      + 'neznamená to, že faktury nikdo nezaplatil, jen že to banka zatím nepotvrdila.', '')
  }

  out.push('### Souhrn', '')
  const souhrn = []
  for (const sk of SKUPINY) {
    const meny = menySouhrnu(s[sk])
    if (!meny.length) {
      souhrn.push([NAZVY_SKUPIN[sk], '0', '', '', ''])
      continue
    }
    for (const m of meny) {
      const x = s[sk].meny[m]
      souhrn.push([NAZVY_SKUPIN[sk], String(x.pocet), nazevMeny(m), formatCastky(x.castka), formatCastky(x.zbyva)])
    }
  }
  out.push(...tabulka(['Skupina', 'Faktur', 'Měna', 'Částka faktur', 'Zbývá zaplatit'], souhrn))
  out.push(POZNAMKA_BEZ_MENY, '')

  // 1. Jisté
  const jiste = r.filter((x) => x.skupina === 'jiste')
  out.push(`### 1. ${NAZVY_SKUPIN.jiste} (${jiste.length})`, '')
  out.push(...tabulka(['Dodavatel', 'Číslo', 'VS', 'Částka', 'Splatnost', 'Platba v bance'],
    jiste.map((x) => [x.dodavatel, x.cislo_faktury, x.variabilni_symbol, castkaSMenou(x.castka_haleru, x.mena), x.splatnost, platbaText(x)])))
  const davky = davkyJistych(r)
  if (davky.length) {
    // Žádný SQL příkaz: hromadné označení rozhoduje podle přihlášeného
    // majitele (app.is_owner), takže v SQL editoru nebo z příkazové řádky
    // (bez přihlášení) by stejně spadlo. Jediná cesta je obrazovka.
    out.push('**Hromadné označení — jen majitel, jen vědomě, v aplikaci:** Finance → Platby → Úklid starých faktur. '
      + 'Obrazovka pustí suchý běh znovu nad dnešními daty a ukáže tentýž seznam; označí se až po napsání počtu faktur. '
      + 'Databáze u každé faktury znovu najde jistou platbu a spáruje ji (stav „Uhrazeno" spočítá sama). '
      + 'Celé nebo nic: když se mezitím cokoli změní, neoznačí se nic. '
      + `Najednou nejvýš ${NEJVIC_NAJEDNOU} faktur — ${davky.length === 1 ? 'jedna dávka' : `dávek: ${davky.length}`} `
      + `(${davky.map((d) => d.length).join(' + ')}).`, '')
  }

  // 2. Pravděpodobné
  const prav = r.filter((x) => x.skupina === 'pravdepodobne')
  out.push(`### 2. ${NAZVY_SKUPIN.pravdepodobne} (${prav.length})`, '')
  out.push('Hromadně se NEoznačují — člověk je projde po jedné, nejlépe ve Finance → Platby → Návrhy párování. '
    + PRAVDEPODOBNE_KAM, '')
  out.push(...tabulka(['Dodavatel', 'Číslo', 'VS', 'Zbývá', 'Splatnost', 'Návrh platby', 'Proč to není jisté', 'Kandidátů'],
    prav.map((x) => [x.dodavatel, x.cislo_faktury, x.variabilni_symbol, castkaSMenou(x.zbyva_haleru, x.mena), x.splatnost,
      platbaText(x), textDuvodu(x.duvod), String(x.pocet_kandidatu)])))

  // 3. Nezaplacené
  const nez = r.filter((x) => x.skupina === 'nezaplaceno')
  out.push(`### 3. ${NAZVY_SKUPIN.nezaplaceno} (${nez.length})`, '')
  out.push(...tabulka(['Dodavatel', 'Číslo', 'VS', 'Zbývá', 'Splatnost', 'Dní po splatnosti'],
    nez.map((x) => [x.dodavatel, x.cislo_faktury, x.variabilni_symbol, castkaSMenou(x.zbyva_haleru, x.mena), x.splatnost,
      x.splatnost ? String(Math.max(0, dniMezi(x.splatnost, datum))) : 'bez splatnosti'])))

  // 4. Zvlášť
  out.push('### 4. Zvlášť — nepočítají se mezi jisté ani nezaplacené', '')
  for (const sk of ['duplicita', 'upominka', 'mimo_schvalene', 'castka_0', 'dobropis']) {
    const v = r.filter((x) => x.skupina === sk)
    out.push(`#### ${NAZVY_SKUPIN[sk]} (${v.length})`, '')
    out.push(...tabulka(['Dodavatel', 'Číslo', 'VS', 'Částka', 'Stav', 'Splatnost'],
      v.map((x) => [x.dodavatel, x.cislo_faktury, x.variabilni_symbol, castkaSMenou(x.castka_haleru, x.mena), x.stav, x.splatnost])))
  }

  // 5. Bez splatnosti
  const bez = r.filter((x) => x.bez_splatnosti)
  const bezNula = bez.filter((x) => x.castka_haleru === 0).length
  out.push(`### 5. Bez splatnosti (otázka 107): ${bez.length}, z toho s částkou 0: ${bezNula}`, '')
  out.push(...tabulka(['Dodavatel', 'Číslo', 'Skupina', 'Částka', 'Stav'],
    bez.map((x) => [x.dodavatel, x.cislo_faktury, NAZVY_SKUPIN[x.skupina], castkaSMenou(x.castka_haleru, x.mena), x.stav])))
  return out
}

/** Export → markdown hlášení. */
export function vytvoritHlaseni(exp, { datum } = {}) {
  const den = datumHlaseni(exp, datum ?? null)
  const out = [
    `# Suchý běh úklidu faktur — ${den}`,
    '',
    '> Jen čtení: tímhle se v databázi nic nezměnilo. Export z `docs/hlaseni/finance-sucha-uhrada.sql` (BLOK 2)'
      + (exp.vytvoreno ? `, vytvořen ${exp.vytvoreno}` : '') + '.',
    '> Pravidla jsou jistá shoda Fáze 0 (krok 2) bez okna 180 dní automatiky: otevřené faktury jakéhokoli stáří.',
    '',
  ]
  if (!exp.firmy.length) out.push('_Žádná firma nemá otevřené faktury._', '')
  for (const f of exp.firmy) out.push(...sekceFirmy(f, den))
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

/* ---------------------------------------------------------------- CLI */

function argumenty(argv) {
  const a = { vstup: null, datum: null, vystup: null }
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]
    if (x === '--datum' || x === '--vystup') {
      const v = argv[++i]
      if (v == null) throw new Error(`Volba ${x} potřebuje hodnotu.`)
      a[x.slice(2)] = v
    } else if (x.startsWith('--')) {
      throw new Error(`Neznámá volba ${x}.`)
    } else if (a.vstup == null) {
      a.vstup = x
    } else {
      throw new Error(`Navíc argument ${x}.`)
    }
  }
  if (a.vstup == null) throw new Error('Použití: node scripts/finance-sucha-uhrada.mjs export.json [--datum RRRR-MM-DD] [--vystup cesta.md]')
  return a
}

export function hlavni(argv) {
  const a = argumenty(argv)
  const text = a.vstup === '-' ? readFileSync(0, 'utf8') : readFileSync(a.vstup, 'utf8')
  const exp = nacistExport(text)
  const datum = datumHlaseni(exp, a.datum)
  const md = vytvoritHlaseni(exp, { datum })
  const cil = a.vystup ? path.resolve(a.vystup) : path.join(KOREN, 'docs', 'hlaseni', `${DRUH}-${datum}.md`)
  mkdirSync(path.dirname(cil), { recursive: true })
  writeFileSync(cil, md, 'utf8')
  const radku = exp.firmy.reduce((n, f) => n + f.radky.length, 0)
  const jistych = exp.firmy.reduce((n, f) => n + f.radky.filter((r) => r.skupina === 'jiste').length, 0)
  return { cil, firem: exp.firmy.length, radku, jistych }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const v = hlavni(process.argv.slice(2))
    console.log(`Hlášení: ${v.cil}`)
    console.log(`Firem ${v.firem}, otevřených faktur ${v.radku}, z toho jistých ${v.jistych}.`)
  } catch (e) {
    console.error(`CHYBA: ${e instanceof Error ? e.message : e}`)
    process.exit(1)
  }
}
