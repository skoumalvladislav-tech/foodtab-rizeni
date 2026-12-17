/**
 * Poslední definice SQL funkce ve všech migracích — pomocník pro node
 * testy, které hlídají text funkce (Finance Fáze 0, krok 9).
 *
 * Proč: test, který čte jen soubor, kde funkce vznikla, nevidí pozdější
 * `create or replace` v jiné migraci. Přesně tak se ale funkce mění —
 * třeba přepnutí na app.smi_schvalit po kroku 4. Kontrola by pak hlídala
 * starou definici, kterou databáze po db push už nemá (kontrola doopravy
 * kroku 9, 3. kolo).
 *
 * Migrace se pouštějí podle jména souboru (razítko), v souboru odshora;
 * vyhraje poslední výskyt `create [or replace] function schema.fce(`.
 * Komentáře -- se nepočítají. Tělo je mezi první dolarovou uvozovkou za
 * hlavičkou a její párovou ($$ i $značka$). Přetížení se nerozlišují —
 * pro jména uklid_faktur_* a posoudit_jistou_shodu žádná nejsou (krok119
 * to hlídá v katalogu).
 *
 * Samo hledání hlídá scripts/finance-sucha-uhrada.test.mjs („Hledání
 * poslední definice funkce ve všech migracích").
 */

import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

/**
 * @param {{ soubor: string, text: string }[]} migrace v libovolném pořadí
 * @returns {{ soubor: string, telo: string } | null} null = funkci žádná
 *   migrace nedefinuje; telo '' = definice bez dolarových uvozovek
 */
export function posledniDefinice(migrace, schema, fce) {
  const hlavicka = new RegExp(
    `create\\s+(?:or\\s+replace\\s+)?function\\s+"?${schema}"?\\s*\\.\\s*"?${fce}"?\\s*\\(`, 'gi')
  let posledni = null
  const serazene = [...migrace].sort((a, b) => (a.soubor < b.soubor ? -1 : a.soubor > b.soubor ? 1 : 0))
  for (const { soubor, text } of serazene) {
    const holy = text.split('\r\n').join('\n').replace(/--[^\n]*/g, '')
    for (const m of holy.matchAll(hlavicka)) {
      const z = holy.slice(m.index).match(/\$(?:[A-Za-z_]\w*)?\$/)
      const a = z ? m.index + z.index + z[0].length : -1
      const b = a < 0 ? -1 : holy.indexOf(z[0], a)
      posledni = { soubor, telo: a < 0 || b < 0 ? '' : holy.slice(a, b) }
    }
  }
  return posledni
}

/** Všechny soubory supabase/migrations/*.sql pod kořenem repozitáře. */
export function vsechnyMigrace(koren) {
  const adresar = path.join(koren, 'supabase/migrations')
  return readdirSync(adresar)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => ({ soubor: f, text: readFileSync(path.join(adresar, f), 'utf8') }))
}
