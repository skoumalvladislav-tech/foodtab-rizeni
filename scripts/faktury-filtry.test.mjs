#!/usr/bin/env node
/**
 * `lib/faktury-filtry.ts` — sdílené filtry nad `invoices`, používá je
 * Seznam i CSV export (`/api/faktury/export`). Regrese tady by potichu
 * rozbila oboje najednou, proto vlastní test na čistou logiku, ne jen
 * end-to-end kontrolu jedné obrazovky.
 *
 * Pusť:
 *   node --experimental-strip-types scripts/faktury-filtry.test.mjs
 */

import { escapovatHledani, pouzitFiltry } from '../lib/faktury-filtry.ts'
import { FILTR_KE_KONTROLE } from '../lib/faktury-types.ts'

let chyb = 0
const ok = (popis, podminka, detail) => {
  if (!podminka) chyb++
  console.log(`  ${podminka ? 'OK   ' : 'CHYBA'} ${popis}${podminka || detail === undefined ? '' : ` → ${detail}`}`)
}
const ma = (popis, skutecnost, cekano) =>
  ok(popis, JSON.stringify(skutecnost) === JSON.stringify(cekano), `${JSON.stringify(skutecnost)} ≠ ${JSON.stringify(cekano)}`)

function faloveVolani() {
  const volani = []
  const proxy = {
    eq: (pole, hodnota) => { volani.push(['eq', pole, hodnota]); return proxy },
    neq: (pole, hodnota) => { volani.push(['neq', pole, hodnota]); return proxy },
    gte: (pole, hodnota) => { volani.push(['gte', pole, hodnota]); return proxy },
    lt: (pole, hodnota) => { volani.push(['lt', pole, hodnota]); return proxy },
    or: (vyraz) => { volani.push(['or', vyraz]); return proxy },
  }
  return { proxy, volani }
}

const zakladniFiltry = { archiv: false, kontrola: false, hledat: '', duplicity: false }

console.log('\nescapovatHledani')
ma('escapuje zpětné lomítko, %, _ a uvozovky (v tomhle pořadí)', escapovatHledani('50%_off"'), '50\\%\\_off\\"')
ma('prázdný řetězec beze změny', escapovatHledani(''), '')
ma('obyčejný text beze změny', escapovatHledani('Bidfood'), 'Bidfood')

console.log('\npouzitFiltry — výchozí (bez archivu)')
{
  const { proxy, volani } = faloveVolani()
  pouzitFiltry(proxy, { ...zakladniFiltry })
  ma('nastaví archivovano na false', volani[0], ['eq', 'archivovano', false])
  ma('vyloučí odmítnuté, dokud nejsou explicitně vybrané', volani[1], ['neq', 'stav', 'Odmítnuto'])
  ma('žádné další volání', volani.length, 2)
}

console.log('\npouzitFiltry — archiv')
{
  const { proxy, volani } = faloveVolani()
  pouzitFiltry(proxy, { ...zakladniFiltry, archiv: true })
  ma('nastaví archivovano na true', volani[0], ['eq', 'archivovano', true])
  ok('v archivu se odmítnuté NEVYLUČUJÍ', !volani.some((v) => v[0] === 'neq'))
}

console.log('\npouzitFiltry — stav "Odmítnuto" sám o sobě odmítnuté nevylučuje, ale filtruje na ně')
{
  const { proxy, volani } = faloveVolani()
  pouzitFiltry(proxy, { ...zakladniFiltry, stav: 'Odmítnuto' })
  ok('žádné neq(stav, Odmítnuto)', !volani.some((v) => v[0] === 'neq' && v[1] === 'stav'))
  ma('eq(stav, Odmítnuto) místo toho', volani.find((v) => v[0] === 'eq' && v[1] === 'stav'), ['eq', 'stav', 'Odmítnuto'])
}

console.log('\npouzitFiltry — kontrola vyhrává nad stav (vzájemně se vylučují)')
{
  const { proxy, volani } = faloveVolani()
  pouzitFiltry(proxy, { ...zakladniFiltry, kontrola: true, stav: 'Uhrazeno' })
  // needs_review je v živé DB vždy false — ke kontrole je i stav „Nutná ruční kontrola (…)".
  ma('or(needs_review | stav „Nutná ruční kontrola…")', volani.find((v) => v[0] === 'or'), ['or', FILTR_KE_KONTROLE])
  ok('needs_review se nefiltruje samo (ukazovalo by vždycky nulu)', !volani.some((v) => v[0] === 'eq' && v[1] === 'ke_kontrole'))
  ok('stav se ignoruje', !volani.some((v) => v[1] === 'stav' && v[0] === 'eq'))
}

console.log('\npouzitFiltry — měsíc (rozsah DUZP)')
{
  const { proxy, volani } = faloveVolani()
  pouzitFiltry(proxy, { ...zakladniFiltry, mesic: '2026-03' })
  ma('od 1. dne měsíce', volani.find((v) => v[0] === 'gte'), ['gte', 'duzp', '2026-03-01'])
  ma('do 1. dne dalšího měsíce', volani.find((v) => v[0] === 'lt'), ['lt', 'duzp', '2026-04-01'])
}
{
  const { proxy, volani } = faloveVolani()
  pouzitFiltry(proxy, { ...zakladniFiltry, mesic: '2026-12' })
  ma('prosinec přetéká do ledna dalšího roku', volani.find((v) => v[0] === 'lt'), ['lt', 'duzp', '2027-01-01'])
}

console.log('\npouzitFiltry — dodavatel, hledat, duplicity')
{
  const { proxy, volani } = faloveVolani()
  pouzitFiltry(proxy, { ...zakladniFiltry, dodavatel: 'Bidfood Czech Republic' })
  ma('eq(dodavatel, ...)', volani.find((v) => v[0] === 'eq' && v[1] === 'dodavatel'), ['eq', 'dodavatel', 'Bidfood Czech Republic'])
}
{
  const { proxy, volani } = faloveVolani()
  pouzitFiltry(proxy, { ...zakladniFiltry, hledat: 'a%b' })
  const orVolani = volani.find((v) => v[0] === 'or')
  ok('or() obsahuje escapované % v každém ze 4 sloupců', orVolani && orVolani[1].split(',').every((cast) => cast.includes('a\\%b')))
  ma('přesně 4 ilike podmínky', orVolani[1].split(',').length, 4)
}
{
  const { proxy, volani } = faloveVolani()
  pouzitFiltry(proxy, { ...zakladniFiltry, duplicity: true })
  // Od kroku 7 (Finance Fáze 0) i stará předpona „Duplicitní…" — jedna
  // definice FILTR_DUPLICITY z lib/faktury-types.ts, ne jen příznak.
  // Předpona i bez diakritiky („Duplicitni…", stará databáze Faktur, 16. 12.).
  ma('or(duplicita.is.true, stav.ilike."Duplicitní%", stav.ilike."Duplicitni%")', volani.find((v) => v[0] === 'or' && /duplicita/.test(v[1])),
    ['or', 'duplicita.is.true,stav.ilike."Duplicitní%",stav.ilike."Duplicitni%"'])
  ma('žádné eq(duplicita, true) navíc (jen příznak by předponu vynechal)', volani.find((v) => v[0] === 'eq' && v[1] === 'duplicita'), undefined)
}

// Sloupce, na které filtry sahají, musí v public.faktury EXISTOVAT.
// PostgREST na neexistující sloupec vrátí chybu a stránka ji zahodí do
// prázdného seznamu (lib/supabase/dotaz.ts) — přesně tak 3.–8. 10. 2026
// ukazovaly Faktury prázdno kvůli `tenant_id`, který ve staré databázi nebyl.
console.log('\nsloupce filtrů existují v public.faktury (text migrace)')
{
  const { readFileSync, readdirSync } = await import('node:fs')
  const migrace = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()
    .map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n')
  const tabulka = /create table public\.faktury \(([\s\S]*?)\n\);/.exec(migrace)?.[1] ?? ''
  ok('definice public.faktury nalezena', tabulka.length > 0)
  const sloupce = new Set([...tabulka.matchAll(/^\s{2}([a-z_]+)\s/gm)].map((m) => m[1]))
  const pouzite = new Set()
  for (const filtry of [
    { ...zakladniFiltry }, { ...zakladniFiltry, archiv: true, stav: 'X' }, { ...zakladniFiltry, kontrola: true },
    { ...zakladniFiltry, mesic: '2026-03', dodavatel: 'D', hledat: 'h', duplicity: true },
  ]) {
    const { proxy, volani } = faloveVolani()
    pouzitFiltry(proxy, filtry)
    for (const v of volani) {
      if (v[0] === 'or') for (const cast of String(v[1]).split(',')) pouzite.add(cast.split('.')[0])
      else pouzite.add(v[1])
    }
  }
  const chybi = [...pouzite].filter((s) => !sloupce.has(s))
  ok(`všech ${pouzite.size} sloupců existuje (${[...pouzite].join(', ')})${chybi.length ? ' — CHYBÍ: ' + chybi.join(', ') : ''}`, chybi.length === 0 && pouzite.size >= 6)
}

console.log(chyb ? `\n${chyb} chyb` : '\nVšechno sedí')
process.exit(chyb ? 1 : 0)
