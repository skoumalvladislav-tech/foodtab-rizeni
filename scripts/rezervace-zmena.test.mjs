// Kontroly k lib/rezervace-zmena-zdroje.ts — co stránka „Změnit v Choice“
// a rámeček v detailu rezervace ukážou obsluze.
//
//   node --experimental-strip-types scripts/rezervace-zmena.test.mjs
//
// Databázová strana (kdo změnu dostane, kdo vidí kontakt, kdy se sama
// uzavře) je v supabase/tests/krok140_scenar.sql. Tady jen to, co se
// z odpovědi databáze nakreslí — a hlavně, že skrytý kontakt nevypadá
// jako „žádný“ a že odeslání předvyplněného formuláře nic nesmaže.

import {
  hodnotaUdaje,
  hodnotyFormulareZmeny,
  nadpisZmeny,
  NAZVY_STAVU_ZMENY,
  popisVyrizeni,
  precistZmenu,
  radkyZmeny,
  rusiSe,
  vzkazZmeny,
} from '../lib/rezervace-zmena-zdroje.ts'
import { denZkraceny } from '../lib/upozorneni-text.ts'

let chyb = 0
const ma = (popis, sk, ce) => {
  const ok = JSON.stringify(sk) === JSON.stringify(ce)
  if (!ok) chyb++
  console.log(`  ${ok ? 'OK   ' : 'CHYBA'} ${popis}${ok ? '' : ` → ${JSON.stringify(sk)} ≠ ${JSON.stringify(ce)}`}`)
}

const ID = '22222222-3333-4444-8555-666666666666'
const REZ = '11111111-2222-4333-8444-555555555555'
const ODPOVED = {
  id: ID,
  rezervace_id: REZ,
  branch_id: '33333333-4444-4555-8666-777777777777',
  pobocka: 'Restaurace Černá Perla',
  pobocka_slug: 'cerna-perla',
  zona: 'Europe/Prague',
  den: '2031-03-14',
  poskytovatel: 'choice',
  cislo: ' 1401 ',
  stav: 'ceka',
  vyrizeno_jak: null,
  zmeny: { od: '19:30', pocet_osob: 6 },
  puvodni: { od: '18:00', pocet_osob: 4 },
  aktualni: { datum: '2031-03-14', od: '18:00', pocet_osob: 6, jmeno_hosta: 'Jana Nováková', telefon: null, email: null },
  splneno: { od: false, pocet_osob: true },
  zadal: 'Věra Zapisovatelka',
  zadano_kdy: '2031-03-10T09:15:00+00:00',
  vyridil: null,
  vyrizeno_kdy: null,
  kontakt: false,
  smi_hotovo: true,
  smi_odvolat: false,
  cte_rezervace: false,
}

console.log('\n== Čtení odpovědi databáze ==')
{
  const z = precistZmenu(ODPOVED)
  ma('platná odpověď se přečte', z !== null, true)
  ma('id, rezervace, pobočka', [z.id, z.rezervaceId, z.branchId, z.pobockaSlug, z.pobocka], [ID, REZ, ODPOVED.branch_id, 'cerna-perla', 'Restaurace Černá Perla'])
  ma('číslo bez mezer okolo', z.cislo, '1401')
  ma('práva přesně podle databáze', [z.kontakt, z.smiHotovo, z.smiOdvolat, z.cteRezervace], [false, true, false, false])
  ma('splněno: jen true je true', precistZmenu({ ...ODPOVED, splneno: { od: 'true', pocet_osob: 1, datum: true } }).splneno, { od: false, pocet_osob: false, datum: true })
  ma('právo jen při true (ne "true", ne 1)', precistZmenu({ ...ODPOVED, kontakt: 'true', smi_hotovo: 1 }).kontakt || precistZmenu({ ...ODPOVED, smi_hotovo: 1 }).smiHotovo, false)
  ma('neznámé vyřízení → null', precistZmenu({ ...ODPOVED, vyrizeno_jak: 'jinak' }).vyrizenoJak, null)
  ma('chybějící pásmo → Europe/Prague', precistZmenu({ ...ODPOVED, zona: '' }).zona, 'Europe/Prague')
  ma('prázdný poskytovatel → null', precistZmenu({ ...ODPOVED, poskytovatel: '  ' }).poskytovatel, null)
  ma('zmeny jako pole → prázdný objekt', precistZmenu({ ...ODPOVED, zmeny: ['od'] }).zmeny, {})

  ma('špatné id → nic', precistZmenu({ ...ODPOVED, id: 'x' }), null)
  ma('špatné id rezervace → nic', precistZmenu({ ...ODPOVED, rezervace_id: `${REZ}x` }), null)
  // Podle pobočky změny se ověřuje právo (stránka i Hotovo) — bez ní nic.
  ma('chybí pobočka změny → nic', precistZmenu({ ...ODPOVED, branch_id: undefined }), null)
  ma('podvržený slug (//) → nic', precistZmenu({ ...ODPOVED, pobocka_slug: '//zly.example' }), null)
  ma('slug s velkými písmeny → nic', precistZmenu({ ...ODPOVED, pobocka_slug: 'Perla' }), null)
  ma('den bez tvaru → nic', precistZmenu({ ...ODPOVED, den: '14. 3. 2031' }), null)
  ma('neznámý stav → nic', precistZmenu({ ...ODPOVED, stav: 'vyrizeno' }), null)
  ma('null / pole / text → nic', [precistZmenu(null), precistZmenu([ODPOVED]), precistZmenu('x')], [null, null, null])
}

console.log('\n== Hodnota údaje ==')
{
  ma('skrytý telefon je „skryté“, ne prázdný', hodnotaUdaje('telefon', null), 'skryté')
  ma('skrytý e-mail je „skryté“', hodnotaUdaje('email', null), 'skryté')
  ma('smazaný telefon (prázdný text) je „(prázdné)“', hodnotaUdaje('telefon', ''), '(prázdné)')
  ma('chybějící jméno je „(prázdné)“, ne „skryté“', hodnotaUdaje('jmeno_hosta', null), '(prázdné)')
  ma('datum: den a rok', hodnotaUdaje('datum', '2031-03-14'), `${denZkraceny('2031-03-14')} 2031`)
  ma('datum bez tvaru se ukáže, jak je', hodnotaUdaje('datum', 'zítra'), 'zítra')
  ma('1 osoba / 3 osoby / 5 osob / 0 osob',
    [1, 3, 5, 0].map((n) => hodnotaUdaje('pocet_osob', n)), ['1 osoba', '3 osoby', '5 osob', '0 osob'])
  ma('počet jako text', hodnotaUdaje('pocet_osob', '2'), '2 osoby')
  ma('čas, jak je', hodnotaUdaje('od', '19:30'), '19:30')
}

console.log('\n== Řádky „v Choice teď → změnit na“ ==')
{
  const z = precistZmenu({
    ...ODPOVED,
    zmeny: { email: 'NOVY@example.cz', zrusit: true, vzkaz: 'x', datum: '2031-03-15', telefon: '' },
    splneno: { datum: true },
  })
  const radky = radkyZmeny(z)
  ma('pořadí podle Choice, ne podle zadání; bez zrušení a vzkazu', radky.map((r) => r.klic), ['datum', 'telefon', 'email'])
  ma('názvy pro obsluhu', radky.map((r) => r.nazev), ['datum', 'telefon', 'e-mail'])
  ma('„teď“ je z posledního načtení', radky[0].ted, `${denZkraceny('2031-03-14')} 2031`)
  ma('„na“ je ze změny', radky[0].na, `${denZkraceny('2031-03-15')} 2031`)
  ma('hotovo jen u splněného', radky.map((r) => r.hotovo), [true, false, false])
  ma('skrytý kontakt: teď „skryté“, smazání „(prázdné)“', [radky[1].ted, radky[1].na], ['skryté', '(prázdné)'])

  const bezniZmena = radkyZmeny(precistZmenu(ODPOVED))
  ma('čas a počet osob', bezniZmena.map((r) => `${r.nazev}: ${r.ted} → ${r.na}${r.hotovo ? ' ✓' : ''}`),
    ['čas: 18:00 → 19:30', 'počet osob: 6 osob → 6 osob ✓'])
  ma('jen vzkaz → žádné řádky', radkyZmeny({ zmeny: { vzkaz: 'Zavolat' }, aktualni: {}, splneno: {} }), [])
}

console.log('\n== Zrušení, vzkaz, nadpis, stav ==')
{
  ma('rusiSe jen při true', [rusiSe({ zmeny: { zrusit: true } }), rusiSe({ zmeny: { zrusit: 'true' } }), rusiSe({ zmeny: {} })], [true, false, false])
  ma('vzkaz bez mezer okolo', vzkazZmeny({ zmeny: { vzkaz: '  Host přijde se psem.  ' } }), 'Host přijde se psem.')
  ma('vzkaz, který není text → prázdný', vzkazZmeny({ zmeny: { vzkaz: 5 } }), '')
  ma('nadpis Choice', nadpisZmeny({ zmeny: {}, poskytovatel: 'choice' }), 'Změnit v Choice')
  ma('nadpis zrušení, neznámý systém', nadpisZmeny({ zmeny: { zrusit: true }, poskytovatel: null }), 'Zrušit v rezervačním systému')
  ma('názvy stavů', NAZVY_STAVU_ZMENY, { ceka: 'Čeká na obsluhu', hotovo: 'Hotovo', zruseno: 'Neplatí' })
}

console.log('\n== Předvyplnění formuláře ==')
{
  const zdroj = { datum: '2031-03-14', od: '18:00', pocet_osob: '4', jmeno_hosta: 'Jana Nováková', telefon: '+420 777 140 001', email: 'jana@example.cz' }
  ma('bez čekající změny: hodnoty z Choice', hodnotyFormulareZmeny(zdroj, null), { ...zdroj, zrusit: false, vzkaz: '' })
  const s = hodnotyFormulareZmeny(zdroj, { zmeny: { od: '19:30', pocet_osob: 6, vzkaz: 'Ke stolu u okna', zrusit: true } })
  ma('čekající změna přepíše čas a počet (číslo → text)', [s.od, s.pocet_osob], ['19:30', '6'])
  ma('… ostatní z Choice', [s.datum, s.jmeno_hosta, s.telefon], ['2031-03-14', 'Jana Nováková', '+420 777 140 001'])
  ma('… zrušení a vzkaz', [s.zrusit, s.vzkaz], [true, 'Ke stolu u okna'])
  ma('SKRYTÝ telefon ve změně (null) NEsmaže hodnotu z Choice',
    hodnotyFormulareZmeny(zdroj, { zmeny: { telefon: null, email: null } }).telefon, '+420 777 140 001')
  ma('smazání telefonu ve změně (prázdný text) zůstane smazáním',
    hodnotyFormulareZmeny(zdroj, { zmeny: { telefon: '' } }).telefon, '')
  ma('nečíselný počet (NaN) se nepřevezme', hodnotyFormulareZmeny(zdroj, { zmeny: { pocet_osob: Number.NaN } }).pocet_osob, '4')
}

console.log('\n== Jak se to vyřídilo ==')
{
  const zaklad = { stav: 'hotovo', vyridil: null, poskytovatel: 'choice' }
  ma('načteno z Choice', popisVyrizeni({ ...zaklad, vyrizenoJak: 'nacteno' }, '14. 3. 2031 18:05'), 'Hotovo — Foodtab změnu načetl v Choice 14. 3. 2031 18:05.')
  ma('ručně, se jménem', popisVyrizeni({ ...zaklad, vyrizenoJak: 'rucne', vyridil: 'Olga Obsluha' }, '18:05'), 'Hotovo — potvrdil(a) Olga Obsluha 18:05.')
  ma('ručně, bez jména a času', popisVyrizeni({ ...zaklad, vyrizenoJak: 'rucne' }, ''), 'Hotovo — potvrzeno tlačítkem.')
  ma('odvoláno: „Nic neměňte“', popisVyrizeni({ ...zaklad, stav: 'zruseno', vyrizenoJak: 'odvolano', vyridil: 'Věra' }, ''), 'Žádost je odvolaná (Věra). Nic neměňte.')
  ma('zrušená v Choice', popisVyrizeni({ ...zaklad, stav: 'zruseno', vyrizenoJak: 'zrusena_ve_zdroji', poskytovatel: null }, ''),
    'Rezervaci mezitím zrušili v rezervačním systému — změna už neplatí.')
  ma('čeká → nic', popisVyrizeni({ ...zaklad, stav: 'ceka', vyrizenoJak: null }, ''), '')
  ma('uzavřená bez důvodu', popisVyrizeni({ ...zaklad, vyrizenoJak: null }, ''), 'Změna je uzavřená.')
}

console.log(`\n${chyb === 0 ? 'VŠECHNO PROŠLO' : `CHYB: ${chyb}`}`)
process.exit(chyb === 0 ? 0 : 1)
