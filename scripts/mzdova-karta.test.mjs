/**
 * Osobní karta „Měsíc v číslech“ (1. 12. 2026, migrace 20261204100000).
 *
 * Zadání Šéfíka: „u docházky bych tu osobní kartu s vydělanými penězi
 * respektive hodinami rozšířil na více informací - tzn. přehled
 * odpracovaných hodin, předpokládané hodiny a mzdu dle kalendáře,
 * náklady zaměstnavatele na hrubou a čistou mzdu samozřejmě orientační“.
 *
 * Databázovou stranu (kdo vidí čí kartu, plán podle Rozpisu, zálohy
 * měsíce, shoda plánu s Výdělky) hlídá scénář krok142. Tady:
 *
 *   1. sazby 2026 na jednom místě a se zdrojem z úředních stránek,
 *   2. výpočet na konkrétních částkách (HPP, DPP pod a nad limitem,
 *      DPČ na hraně, doplatek, vyšší sazba daně, zaokrouhlení),
 *   3. opatrné předpoklady a „počítáno jako…“,
 *   4. vykreslená karta: názvy čísel, „orientačně“, ne páska, zálohy
 *      podle volby firmy, uzavřený měsíc, úvazek, který se nepočítá,
 *   5. stránky volají kartu správně (svoje bez parametru, cizí jen
 *      s penězi) a kontrakt sloupců s migrací,
 *   6. sazby v čistém (volba firmy, 20261205100000): hrubá zpětně
 *      z čisté — nejmenší, která čistou dá — a karta s ní.
 *
 *   node scripts/mzdova-karta.test.mjs
 *
 * Úřední kalkulačka čisté mzdy neexistuje (MPSV odkazuje jen na
 * komerční), příklady jsou spočítané ručně podle zákona a sazeb níž —
 * postup je v komentáři u každého.
 *
 * Mzdy se nikdy neposílají do jazykového modelu (pravidlo 8); tady se
 * nic nikam neposílá, všechno je podstrčené.
 */

import fs from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { SAZBY, hrubaZCiste, orientacniMzda, rozpocitej, sazbyProRok } from '../lib/mzda-orientacne.ts'
import { nactiModul } from './vykreslit.mjs'

let chyb = 0
const ma = (popis, sk, ce) => {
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
  ma(popis, sk ?? null, ce)
}

const KOREN = new URL('..', import.meta.url)
const cti = (cesta) => fs.readFileSync(new URL(cesta, KOREN), 'utf8').replace(/\r\n/g, '\n')
const text = (html) =>
  html.replace(/<[^>]+>/g, ' ').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim()
/** Pevné mezery z koruny() na obyčejné — očekávání se píšou s obyčejnými. */
const mezery = (s) => (typeof s === 'string' ? s.replace(/[  ]/g, ' ') : s)
const REACT = JSON.stringify(import.meta.resolve('react'))
const ODKAZ =
  'data:text/javascript,' +
  encodeURIComponent(
    `import { createElement } from ${REACT}\n` +
      'export default function Link({ href, children, ...z }) {\n' +
      '  return createElement("a", { href, ...z }, children)\n' +
      '}\n',
  )
/** Rozpis jako řádek čísel — jedna kontrola = jeden příklad, všechny složky najednou. */
const cisla = (r) =>
  [r.spZamestnanec, r.zpZamestnanec, r.doplatekZp, r.dan, r.cista, r.spZamestnavatel, r.zpZamestnavatel, r.naklady].join(' ')
const S = SAZBY[2026]
const S_PROHL = { prohlaseni: true, doplatekZp: true }
const BEZ_PROHL = { prohlaseni: false, doplatekZp: true }

/* ======================================================================
   1. SAZBY
   ====================================================================== */
console.log('\n== 1. Sazby 2026 ==')

ma('SP 7,1 % / 24,8 %, ZP 13,5 %', `${S.spZamestnanec} ${S.spZamestnavatel} ${S.zpCelkem}`, '710 2480 1350')
ma('minimální mzda 22 400, daň 15 % / 23 % nad 146 901, sleva 2 570',
  `${S.minimalniMzda} ${S.danSazba} ${S.danVyssiSazba} ${S.hraniceVyssiDane} ${S.slevaNaPoplatnika}`,
  '22400 1500 2300 146901 2570')
ma('limity: DPP 12 000, malý rozsah 4 500, srážková DPP 11 999 / jiné 4 499',
  `${S.limitDpp} ${S.limitMalyRozsah} ${S.srazkovaDppDo} ${S.srazkovaJineDo}`, '12000 4500 11999 4499')
ma('každý zdroj je úřední stránka (ČSSZ, VZP, Finanční správa, Sbírka)',
  S.zdroje.every((z) => /^https:\/\/(www\.cssz\.gov\.cz|www\.vzp\.cz|financnisprava\.gov\.cz|www\.zakonyprolidi\.cz)\//.test(z.url)),
  true)
ma('zdroje pokrývají SP, ZP, doplatek, minimální mzdu, zálohu na daň, srážkovou daň', S.zdroje.length, 6)
ma('sazby jen tady: jinde v lib/ ani app/ se 24,8 % ani 2 570 nepíšou', (() => {
  const jinde = []
  for (const adr of ['lib', 'app']) {
    for (const f of fs.readdirSync(new URL(adr + '/', KOREN), { recursive: true })) {
      if (!/\.(ts|tsx)$/.test(f) || f.endsWith('mzda-orientacne.ts')) continue
      const t = fs.readFileSync(new URL(`${adr}/${f}`, KOREN), 'utf8')
      // Ne holé „2480“: to je i šířka A4 v px (marketing-formaty.ts).
      if (/24,8 ?%|\b0\.248\b|\b0\.071\b|\b2[   .]?570\b/.test(t)) jinde.push(`${adr}/${f}`)
    }
  }
  return jinde.join(', ')
})(), '')
zkus('sazbyProRok(2026): přesně 2026', () => `${sazbyProRok(2026)?.sazby.rok} ${sazbyProRok(2026)?.presne}`, '2026 true')
zkus('sazbyProRok(2027): poslední známé (2026), nepřesně', () => `${sazbyProRok(2027)?.sazby.rok} ${sazbyProRok(2027)?.presne}`, '2026 false')
zkus('sazbyProRok(2025): nic (starší sazby Foodtab nemá)', () => sazbyProRok(2025), null)

/* ======================================================================
   2. VÝPOČET NA ČÍSLECH
   Pořadí čísel: SP zam, ZP zam, doplatek, daň, ČISTÁ, SP firma, ZP firma, NÁKLADY
   ====================================================================== */
console.log('\n== 2. Výpočet ==')

// HPP 30 000, prohlášení: SP 2 130; ZP 4 050 → 1 350 / 2 700; daň 4 500 − 2 570 = 1 930;
// čistá 24 590; firma 7 440 + 2 700 → 40 140.
zkus('HPP 30 000 s prohlášením → čistá 24 590, náklady 40 140',
  () => cisla(rozpocitej(S, 'hpp', 30000, S_PROHL)), '2130 1350 0 1930 24590 7440 2700 40140')
// Bez prohlášení: daň 4 500 bez slevy → čistá 22 020.
zkus('HPP 30 000 bez prohlášení → daň 4 500, čistá 22 020',
  () => cisla(rozpocitej(S, 'hpp', 30000, BEZ_PROHL)), '2130 1350 0 4500 22020 7440 2700 40140')
// DPP 10 000 bez prohlášení: pod limitem bez pojištění; srážková 1 500 → 8 500; náklady = hrubá.
zkus('DPP 10 000 bez prohlášení → srážková 1 500, čistá 8 500, náklady 10 000',
  () => `${cisla(rozpocitej(S, 'dpp', 10000, BEZ_PROHL))} ${rozpocitej(S, 'dpp', 10000, BEZ_PROHL).druhDane}`,
  '0 0 0 1500 8500 0 0 10000 srazkova')
// DPP 10 000 s prohlášením: záloha 1 500, sleva ji sníží na 0 (do minusu ne).
zkus('DPP 10 000 s prohlášením → daň 0 (sleva jen do nuly), čistá 10 000',
  () => `${cisla(rozpocitej(S, 'dpp', 10000, S_PROHL))} ${rozpocitej(S, 'dpp', 10000, S_PROHL).slevaNaDani}`,
  '0 0 0 0 10000 0 0 10000 1500')
// DPP 15 000 s prohlášením: SP 1 065; ZP 2 025 → 675 / 1 350; doplatek (22 400 − 15 000) × 13,5 % = 999;
// daň 2 250 − 2 250 = 0; čistá 12 261 (bez doplatku 13 260); firma 3 720 + 1 350 → 20 070.
zkus('DPP 15 000 s prohlášením a doplatkem → čistá 12 261, náklady 20 070',
  () => cisla(rozpocitej(S, 'dpp', 15000, S_PROHL)), '1065 675 999 0 12261 3720 1350 20070')
zkus('DPP 15 000 s prohlášením bez doplatku (výjimka § 3 odst. 8) → čistá 13 260',
  () => rozpocitej(S, 'dpp', 15000, { prohlaseni: true, doplatekZp: false }).cista, 13260)
// HPP 12 000 s prohlášením: SP 852; ZP 1 620 → 540 / 1 080; doplatek 10 400 × 13,5 % = 1 404 (1 620 + 1 404 = 3 024
// = minimální pojistné); daň 1 800 − 1 800 = 0; čistá 9 204; náklady 12 000 + 2 976 + 1 080 = 16 056.
zkus('HPP 12 000 s prohlášením a doplatkem → čistá 9 204, náklady 16 056',
  () => cisla(rozpocitej(S, 'hpp', 12000, S_PROHL)), '852 540 1404 0 9204 2976 1080 16056')
zkus('… ZP zaměstnance + doplatek + ZP firmy = minimální pojistné 3 024',
  () => { const r = rozpocitej(S, 'hpp', 12000, S_PROHL); return r.zpZamestnanec + r.doplatekZp + r.zpZamestnavatel }, 3024)
// Hrana DPP: 11 999 bez pojištění a srážková (1 799,85 → 1 799 dolů); 12 000 už pojištěná a zálohová.
zkus('DPP 11 999 bez prohlášení → bez pojištění, srážková 1 799 (dolů), čistá 10 200',
  () => cisla(rozpocitej(S, 'dpp', 11999, BEZ_PROHL)), '0 0 0 1799 10200 0 0 11999')
// DPP 12 000 bez prohlášení: SP 852, ZP 540, doplatek 1 404, záloha 1 800 bez slevy → 7 404.
zkus('DPP 12 000 bez prohlášení → pojištěná, zálohová 1 800, čistá 7 404',
  () => `${cisla(rozpocitej(S, 'dpp', 12000, BEZ_PROHL))} ${rozpocitej(S, 'dpp', 12000, BEZ_PROHL).druhDane}`,
  '852 540 1404 1800 7404 2976 1080 16056 zalohova')
// DPČ 4 499 bez pojištění, srážková 674 (674,85 dolů); 4 500 pojištěná: SP 320 (319,5 nahoru), ZP 608 → 203 / 405,
// doplatek 17 900 × 13,5 % = 2 416,5 → 2 417, záloha 675.
zkus('DPČ 4 499 bez prohlášení → bez pojištění, srážková 674',
  () => cisla(rozpocitej(S, 'dpc', 4499, BEZ_PROHL)), '0 0 0 674 3825 0 0 4499')
// Druh daně patří do porovnání: z 4 500 vyjde srážková i zálohová 675 Kč,
// takže čísla samy hranici 4 499 pro „jiné“ nerozliší (rozbití 1. 12.:
// DPČ s hranicí DPP 11 999 prošla).
zkus('DPČ 4 500 bez prohlášení → pojištěná, doplatek 2 417, čistá 885, už zálohová',
  () => `${cisla(rozpocitej(S, 'dpc', 4500, BEZ_PROHL))} ${rozpocitej(S, 'dpc', 4500, BEZ_PROHL).druhDane}`,
  '320 203 2417 675 885 1116 405 6021 zalohova')
// HPP 200 000 s prohlášením: 146 901 × 15 % + 53 099 × 23 % = 22 035,15 + 12 212,77 = 34 247,92 → 34 248; − 2 570.
zkus('HPP 200 000 s prohlášením → vyšší sazba nad 146 901, daň 31 678',
  () => cisla(rozpocitej(S, 'hpp', 200000, S_PROHL)), '14200 9000 0 31678 145122 49600 18000 267600')
// Zaokrouhlení základu daně na stokoruny nahoru: 30 050 → 30 100 → 4 515 − 2 570 = 1 945.
// SP 2 133,55 → 2 134; ZP 4 056,75 → 4 057 → třetina 1 352,33 → 1 353, firma 2 704.
zkus('HPP 30 050 s prohlášením → základ daně 30 100, daň 1 945, pojistné nahoru',
  () => cisla(rozpocitej(S, 'hpp', 30050, S_PROHL)), '2134 1353 0 1945 24618 7453 2704 40207')
// Základ do 100 Kč se na stokoruny nezaokrouhluje (§ 38h odst. 1): HPP 80 Kč s prohlášením → záloha 12 → 0.
zkus('HPP 80 Kč s prohlášením: základ do 100 Kč jen na koruny → záloha 12, po slevě 0',
  () => { const r = rozpocitej(S, 'hpp', 80, S_PROHL); return `${r.dan} ${r.slevaNaDani}` }, '0 12')

/* ======================================================================
   3. PRO KARTU: opatrné předpoklady
   ====================================================================== */
console.log('\n== 3. Opatrně a „počítáno jako“ ==')

const dpp10 = orientacniMzda({ uvazek: 'dpp', hrubaHaleru: 1_000_000, rok: 2026 })
zkus('DPP 10 000: počítá se BEZ prohlášení (srážková), čistá 8 500',
  () => `${dpp10.druh} ${dpp10.rozpis.druhDane} ${dpp10.rozpis.cista}`, 'spocitano srazkova 8500')
zkus('… s prohlášením by čistá byla o 1 500 vyšší', () => dpp10.navicSProhlasenim, 1500)
zkus('… „počítáno jako“: úvazek, pod limitem bez pojištění, bez prohlášení, sazby roku',
  () => mezery(dpp10.predpoklady.join(' | ')),
  'Dohoda o provedení práce (DPP). | Pod 12 000 Kč za měsíc se z DPP pojištění neplatí. | ' +
    'Bez podepsaného prohlášení poplatníka: srážková daň 15 %. S prohlášením by čistá byla o 1 500 Kč vyšší. | ' +
    'Sazby roku 2026.')
const hpp12 = orientacniMzda({ uvazek: 'hpp', hrubaHaleru: 1_200_000, rok: 2026 })
zkus('HPP 12 000: s doplatkem i bez prohlášení — čistá 7 404', () => hpp12.rozpis.cista, 7404)
zkus('… bez doplatku by byla o 1 404 vyšší, s prohlášením o 1 800', () => `${hpp12.navicBezDoplatku} ${hpp12.navicSProhlasenim}`, '1404 1800')
zkus('… věta o doplatku jmenuje částku, kdo ho platí a kdo ho nemá',
  () => hpp12.predpoklady.map(mezery).some((p) => p.includes('doplatkem zdravotního pojištění do minimálního základu 22 400 Kč')
    && p.includes('1 404 Kč platí zaměstnanec') && p.includes('Student, důchodce')), true)
zkus('HPP: žádná věta o limitu pojištění (HPP je pojištěné vždy)',
  () => hpp12.predpoklady.some((p) => /limit|Pod |Od /.test(p)), false)
zkus('DPP 15 000: věta „Od 12 000 Kč … se platí pojištění“',
  () => mezery(orientacniMzda({ uvazek: 'dpp', hrubaHaleru: 1_500_000, rok: 2026 }).predpoklady[1]),
  'Od 12 000 Kč za měsíc se z DPP platí sociální i zdravotní pojištění.')
zkus('DPČ 3 000: „Pod 4 500 Kč … z DPČ pojištění neplatí“',
  () => mezery(orientacniMzda({ uvazek: 'dpc', hrubaHaleru: 300_000, rok: 2026 }).predpoklady[1]),
  'Pod 4 500 Kč za měsíc se z DPČ pojištění neplatí.')
zkus('hrubá v haléřích se zaokrouhlí na Kč (12 345,50 → 12 346)',
  () => orientacniMzda({ uvazek: 'hpp', hrubaHaleru: 1_234_550, rok: 2026 }).rozpis.hruba, 12346)
zkus('rok 2027: počítá se sazbami 2026 a řekne to',
  () => { const v = orientacniMzda({ uvazek: 'hpp', hrubaHaleru: 3_000_000, rok: 2027 }); return `${v.rokSazeb} ${v.presne} ${mezery(v.predpoklady.at(-1))}` },
  '2026 false Sazby pro rok 2027 zatím v aplikaci nejsou — počítáno se sazbami roku 2026.')
zkus('rok 2025: nepočítá (sazby nejsou)',
  () => { const v = orientacniMzda({ uvazek: 'hpp', hrubaHaleru: 3_000_000, rok: 2025 }); return `${v.druh} ${v.duvod}` }, 'nepocita bez_sazeb')
zkus('OSVČ: nepočítá', () => orientacniMzda({ uvazek: 'ico', hrubaHaleru: 3_000_000, rok: 2026 }).duvod, 'osvc')
zkus('Jiné: nepočítá', () => orientacniMzda({ uvazek: 'jine', hrubaHaleru: 3_000_000, rok: 2026 }).duvod, 'jine')
zkus('neznámý úvazek: nepočítá', () => orientacniMzda({ uvazek: null, hrubaHaleru: 3_000_000, rok: 2026 }).duvod, 'neznamy')
zkus('hrubá 0: nepočítá (HPP by jinak vyšlo s doplatkem do minusu)',
  () => orientacniMzda({ uvazek: 'hpp', hrubaHaleru: 0, rok: 2026 }).duvod, 'nic')

/* ======================================================================
   3b. SAZBY V ČISTÉM: HRUBÁ ZPĚTNĚ Z ČISTÉ
   Opatrně = bez prohlášení, s doplatkem: z čisté nejvyšší hrubá i náklady.
   ====================================================================== */
console.log('\n== 3b. Hrubá z čisté ==')

/** Hrubá a náklady k čisté (Kč), opatrně. */
const zCiste = (uvazek, cista, volby = BEZ_PROHL) => {
  const r = hrubaZCiste(S, uvazek, cista, volby)
  return r ? `${r.hruba} ${r.cista} ${r.naklady}` : null
}
// DPP pod limitem, srážková 15 % dolů: 3 529 × 0,15 = 529,35 → 529 → 3 000
// (3 528 → 529,2 → 529 → 2 999 nestačí). Bez pojištění: náklady = hrubá.
zkus('DPP čistá 3 000 → hrubá 3 529 (srážková 529), náklady 3 529', () => zCiste('dpp', 3000), '3529 3000 3529')
// Nejvyšší čistá pod limitem: 11 999 − 1 799 = 10 200.
zkus('DPP čistá 10 200 → hrubá 11 999 (poslední pod limitem)', () => zCiste('dpp', 10200), '11999 10200 11999')
// O korunu víc už pod limitem nejde: nad 12 000 pojištění a doplatek —
// hrubá skočí na 15 344 (SP 1 090, ZP 691, doplatek 950, záloha 2 313).
zkus('DPP čistá 10 300 → skok přes limit: hrubá 15 344, náklady 20 531', () => zCiste('dpp', 10300), '15344 10300 20531')
zkus('… s prohlášením zůstane pod limitem: hrubá = čistá 10 300', () => zCiste('dpp', 10300, S_PROHL), '10300 10300 10300')
zkus('HPP čistá 25 000 → hrubá 34 068, náklady 45 583', () => zCiste('hpp', 25000), '34068 25000 45583')
// Zaokrouhlení daně: 15 011 se trefit nedá — 20 762 dá 15 010, 20 763 dá 15 012.
zkus('HPP čistá 15 011 → hrubá 20 763, čistá vyjde o korunu víc (15 012)', () => zCiste('hpp', 15011), '20763 15012 27782')
zkus('… o korunu nižší hrubá (20 762) čistou 15 011 nedá',
  () => rozpocitej(S, 'hpp', 20762, BEZ_PROHL).cista < 15011, true)
zkus('čistá 0 → hrubá 0', () => hrubaZCiste(S, 'dpp', 0, BEZ_PROHL)?.hruba, 0)
/*
  Vlastnost nad hromadou čísel: výsledek čistou dá a ŽÁDNÁ menší hrubá
  ne. Čistá z hrubé není monotónní (stokoruny daně, skok na limitu DPP
  a DPČ), takže půlení by tu mohlo přeskočit nejmenší řešení — tahle
  kontrola ho chytí i tam, kde konkrétní čísla výš ne.
*/
zkus('nejmenší hrubá, která čistou dá (DPP, DPČ, HPP; s prohlášením i bez)', () => {
  const spatne = []
  const pripady = [
    ['dpp', [1, 99, 850, 3000, 8500, 10199, 10200, 10201, 10300, 12000, 15000]],
    ['dpc', [1, 3824, 3825, 3826, 4499, 5000, 12000]],
    ['hpp', [1, 5000, 15011, 22400, 25000, 60000, 130000]],
  ]
  for (const [uvazek, cisle] of pripady) {
    for (const volby of [BEZ_PROHL, S_PROHL, { prohlaseni: false, doplatekZp: false }]) {
      for (const c of cisle) {
        const r = hrubaZCiste(S, uvazek, c, volby)
        if (!r || r.cista < c) { spatne.push(`${uvazek} ${c}: nedá`); continue }
        for (let g = 0; g < r.hruba; g++) {
          if (rozpocitej(S, uvazek, g, volby).cista >= c) { spatne.push(`${uvazek} ${c}: ${g} < ${r.hruba}`); break }
        }
      }
    }
  }
  return spatne.join(', ')
}, '')

const dppC = orientacniMzda({ uvazek: 'dpp', hrubaHaleru: 1_000_000, rok: 2026, sazby: 'cista' })
zkus('orientacniMzda v čistém: DPP čistá 10 000 → hrubá 11 764, náklady 11 764, směr z čisté',
  () => `${dppC.smer} ${dppC.rozpis.hruba} ${dppC.rozpis.cista} ${dppC.rozpis.naklady}`, 'z_ciste 11764 10000 11764')
zkus('… s prohlášením by firmu stál o 1 764 méně (rozdíl nákladů, ne čisté)', () => dppC.navicSProhlasenim, 1764)
zkus('… „počítáno jako“ řekne, že sazby jsou v čistém a hrubá je dopočítaná',
  () => mezery(dppC.predpoklady.join(' | ')),
  'Dohoda o provedení práce (DPP). | ' +
    'Sazby jsou v čistém (nastavení firmy): hrubá je dopočítaná tak, aby po pojištění a dani zbyla čistá podle sazeb. | ' +
    'Pod 12 000 Kč za měsíc se z DPP pojištění neplatí. | ' +
    'Bez podepsaného prohlášení poplatníka: srážková daň 15 %. S prohlášením by firmu stál o 1 764 Kč méně. | ' +
    'Sazby roku 2026.')
const hppC = orientacniMzda({ uvazek: 'hpp', hrubaHaleru: 1_500_000, rok: 2026, sazby: 'cista' })
zkus('HPP čistá 15 000 → hrubá 20 751, náklady 27 766; s prohlášením o 3 966 méně, bez doplatku o 406',
  () => `${hppC.rozpis.hruba} ${hppC.rozpis.naklady} ${hppC.navicSProhlasenim} ${hppC.navicBezDoplatku}`, '20751 27766 3966 406')
zkus('… věta o doplatku: z hrubé, a o kolik by firmu stál méně',
  () => hppC.predpoklady.map(mezery).some((p) => p.includes('(223 Kč jde z hrubé)') && p.includes('firmu by pak stál o 406 Kč méně.')), true)
zkus('výchozí (bez volby) = z hrubé, jako dosud',
  () => `${orientacniMzda({ uvazek: 'dpp', hrubaHaleru: 1_000_000, rok: 2026 }).smer} ${orientacniMzda({ uvazek: 'dpp', hrubaHaleru: 1_000_000, rok: 2026 }).rozpis.cista}`,
  'z_hrube 8500')

/* ======================================================================
   4. VYKRESLENÁ KARTA
   ====================================================================== */
console.log('\n== 4. Karta ==')

const Karta = await nactiModul('app/[rozsah]/dochazka/karta.tsx', [['next/link', ODKAZ]])
const naRadekKarty = Karta.naRadekKarty

const RADEK = {
  employee_id: 'e1',
  vlastni: true,
  uvazek: 'dpp',
  odpracovano_minut: 1800, // 30 h
  vydelano_haleru: 600_000, // 6 000 Kč
  sazba_chybi: false,
  plan_minut: 1200, // 20 h
  plan_haleru: 400_000, // 4 000 Kč
  plan_sazba_chybi: false,
  plan_smen: 3,
  zalohy_haleru: 200_000, // 2 000 Kč
  zobrazeni: 'odecitat',
}
const vykresli = (radek, obdobi = 'tento', mesic = '2026-11-01', sazby = 'hruba') =>
  renderToStaticMarkup(createElement(Karta.default, { radek: naRadekKarty(radek), mesic, obdobi, sazby }))
/** Řádky karty jako mapa „název → hodnota“ v jednom bloku. */
const blok = (html, klic) => {
  const m = html.match(new RegExp(`data-blok="${klic}"[\\s\\S]*?</dl>|data-blok="${klic}"[\\s\\S]*?</p>`))
  if (!m) return null
  const radky = {}
  for (const r of m[0].matchAll(/<dt>([\s\S]*?)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)) {
    radky[text(r[1].replace(/<span class="ds-mk-pod">[\s\S]*?<\/span>/, ''))] = text(r[2])
  }
  return radky
}

const h = vykresli(RADEK)
ma('vyřezání bloků uspělo (jinak by prázdné bloky „prošly“)',
  [blok(h, 'hodiny'), blok(h, 'mzda'), blok(h, 'orientacne')].every((b) => b && Object.keys(b).length >= 3), true)
ma('nadpis s měsícem: „Listopad 2026 v číslech“', /<h2>Listopad 2026 v číslech<\/h2>/.test(h), true)
ma('v hrubém (výchozí): blok „Hrubá mzda“, nic dopočítaného z čisté',
  `${/data-blok="mzda" data-sazby="hruba"><h3>Hrubá mzda<\/h3>/.test(h)} ${text(h).includes('dopočítaná z čisté')}`, 'true false')
ma('Hodiny: Odpracováno 30 h, Ještě v Rozpisu 20 h, Předpoklad za měsíc 50 h',
  JSON.stringify(blok(h, 'hodiny')),
  JSON.stringify({ 'Odpracováno': '30 h 0 min', 'Ještě v Rozpisu': '20 h 0 min', 'Předpoklad za měsíc': '50 h 0 min' }))
ma('… pod plánem „3 směny do konce měsíce“', h.includes('3 směny do konce měsíce'), true)
ma('Hrubá: Vyděláno 6 000, Podle Rozpisu ještě 4 000, Předpoklad 10 000',
  JSON.stringify(blok(h, 'mzda')),
  JSON.stringify({ 'Vyděláno': '6 000 Kč', 'Podle Rozpisu ještě': '4 000 Kč', 'Předpoklad za měsíc': '10 000 Kč' }))
// DPP 10 000 bez prohlášení → čistá 8 500; zálohy 2 000 → po zálohách 6 500; náklady = hrubá.
ma('Orientačně z předpokladu: čistá 8 500, zálohy − 2 000, po zálohách 6 500, náklady 10 000',
  JSON.stringify(blok(h, 'orientacne')),
  JSON.stringify({
    'Čistá mzda': '8 500 Kč', 'Zálohy za měsíc': '− 2 000 Kč', 'Na výplatu po zálohách': '6 500 Kč', 'Náklady zaměstnavatele': '10 000 Kč',
  }))
// Že se čistá POČÍTÁ z předpokladu (8 500 z 10 000, ne 5 100 z 6 000),
// hlídá kontrola nad ní; tahle jen, že to nadpis bloku říká.
ma('nadpis bloku: „Z předpokladu za měsíc“ se štítkem',
  text(h).includes('Z předpokladu za měsíc orientačně'), true)
ma('úvod: „Odhad, ne výplatní páska.“', text(h).includes('Odhad, ne výplatní páska.'), true)
ma('štítek „orientačně“ v nadpisu bloku', /<span class="ds-mk-stitek">orientačně<\/span>/.test(h), true)
ma('patička: skutečnou mzdu spočítá mzdová účetní', text(h).includes('Skutečnou mzdu spočítá mzdová účetní'), true)
ma('NENÍ to páska: žádná tabulka, žádné slovo „výplatní páska“ bez „ne“',
  `${/<table/.test(h)} ${/(?<!ne )výplatní páska/i.test(text(h))}`, 'false false')
ma('„Počítáno jako:“ s větami z výpočtu (bez prohlášení, limit DPP)',
  /Počítáno jako:[\s\S]*Pod 12 000 Kč za měsíc se z DPP pojištění neplatí[\s\S]*Bez podepsaného prohlášení/.test(text(h)), true)
ma('rozpis „Z čeho to je“ zavřený (<details> bez open)', /<details class="ds-mk-rozpis"><summary>Z čeho to je<\/summary>/.test(h), true)
ma('… v rozpisu srážková daň − 1 500', /Srážková daň[\s\S]*?− 1 500 Kč/.test(text(h)), true)

const hJen = vykresli({ ...RADEK, zobrazeni: 'jen_ukazat' })
ma('volba „jen ukázat“: zálohy ano, „po zálohách“ ne',
  Object.keys(blok(hJen, 'orientacne')).join(' | '), 'Čistá mzda | Zálohy za měsíc | Náklady zaměstnavatele')
const hSkryte = vykresli({ ...RADEK, zalohy_haleru: null, zobrazeni: 'neukazovat' })
ma('volba „neukazovat“ (zálohy NULL): o zálohách ani slovo',
  `${Object.keys(blok(hSkryte, 'orientacne')).join(' | ')} ${/[Zz]álohy/.test(text(hSkryte))}`,
  'Čistá mzda | Náklady zaměstnavatele false')
const hPred = vykresli({ ...RADEK, zalohy_haleru: 1_000_000 })
ma('zálohy nad čistou: po zálohách 0 Kč a věta, o kolik',
  `${blok(hPred, 'orientacne')['Na výplatu po zálohách']} ${text(hPred).includes('zálohy jsou o 1 500 Kč vyšší než čistá')}`, '0 Kč true')

const hMin = vykresli({ ...RADEK, plan_minut: 0, plan_haleru: 0, plan_smen: 0 }, 'minuly', '2026-10-01')
ma('uzavřený měsíc: jen „za měsíc“, žádný plán ani předpoklad',
  `${Object.keys(blok(hMin, 'hodiny')).join(' | ')} / ${Object.keys(blok(hMin, 'mzda')).join(' | ')} / ${/Rozpis|Předpoklad/.test(text(hMin))}`,
  'Odpracováno za měsíc / Vyděláno za měsíc / false')
ma('… uzavřený měsíc: plán se nepřičte, ani kdyby přišel (čistá z 6 000 → 5 100)',
  blok(vykresli(RADEK, 'minuly', '2026-10-01'), 'orientacne')['Čistá mzda'], '5 100 Kč')

const hOsvc = vykresli({ ...RADEK, uvazek: 'ico' })
ma('OSVČ: hodiny a hrubá ano, místo čisté věta, žádný rozpis ani „počítáno jako“',
  `${!!blok(hOsvc, 'hodiny')} ${text(hOsvc).includes('U OSVČ se čistá mzda ani odvody nepočítají')} ${/Z čeho to je|Počítáno jako/.test(hOsvc)}`,
  'true true false')
const hBez = vykresli({ ...RADEK, plan_sazba_chybi: true })
ma('směna bez sazby: varování „v součtech chybí“', text(hBez).includes('bez sazby — v součtech chybí'), true)
ma('… část bez sazby: předpoklad dál v Kč (součet toho, co sazbu má)',
  blok(hBez, 'mzda')['Předpoklad za měsíc'], '10 000 Kč')
ma('bez varování, když sazby jsou', /v součtech chybí/.test(text(h)), false)
ma('vše bez sazby: Vyděláno „bez sazby“, ne 0 Kč',
  blok(vykresli({ ...RADEK, sazba_chybi: true, vydelano_haleru: 0 }), 'mzda')['Vyděláno'], 'bez sazby')
// Snímek 1. 12.: hodiny byly, sazba žádná — karta psala „nic odpracovaného“
// a předpoklad „0 Kč“.
const hNicSazby = vykresli({ ...RADEK, sazba_chybi: true, vydelano_haleru: 0, plan_sazba_chybi: true, plan_haleru: 0 })
ma('jen bez sazby: Předpoklad „bez sazby“, místo čisté důvod sazba, ne „nic odpracovaného“',
  `${blok(hNicSazby, 'mzda')['Předpoklad za měsíc']} ${text(hNicSazby).includes('Bez hodinové sazby se hrubá ani čistá spočítat nedá')} ${/nic odpracovaného/.test(text(hNicSazby))}`,
  'bez sazby true false')
ma('jen bez sazby: bez varování „Část dnů…“ (není to část, je to všechno)',
  /Část dnů nebo směn je bez sazby/.test(text(hNicSazby)), false)
const hPrazdny = vykresli({ ...RADEK, odpracovano_minut: 0, vydelano_haleru: 0, plan_minut: 0, plan_haleru: 0, plan_smen: 0 })
ma('prázdný měsíc (bez hodin): „Zatím není z čeho počítat“, předpoklad 0 Kč',
  `${blok(hPrazdny, 'mzda')['Předpoklad za měsíc']} ${text(hPrazdny).includes('Zatím není z čeho počítat')}`, '0 Kč true')
ma('rozpis má nadpisy Zaměstnanec a Firma (na telefonu jsou sloupce pod sebou)',
  /<details class="ds-mk-rozpis">[\s\S]*<h4>Zaměstnanec<\/h4>[\s\S]*<h4>Firma<\/h4>[\s\S]*<\/details>/.test(h), true)

console.log('\n== 6. Karta, sazby v čistém ==')
const hC = vykresli(RADEK, 'tento', '2026-11-01', 'cista')
ma('blok „Čistá mzda“ (volba v data-sazby)', /data-blok="mzda" data-sazby="cista"><h3>Čistá mzda<\/h3>/.test(hC), true)
ma('… částky z databáze tytéž jako v hrubém: 6 000 + 4 000 = 10 000',
  JSON.stringify(blok(hC, 'mzda')), JSON.stringify(blok(h, 'mzda')))
ma('… vyděláno „na ruku“', text(hC).includes('z odpracovaných hodin, na ruku'), true)
// DPP čistá 10 000 → hrubá 11 764 (bez pojištění, náklady = hrubá);
// po zálohách 10 000 − 2 000 = 8 000 z ČISTÉ Z DATABÁZE, ne z dopočtu.
ma('Orientačně: hrubá dopočítaná 11 764, zálohy − 2 000, po zálohách 8 000, náklady 11 764',
  JSON.stringify(blok(hC, 'orientacne')),
  JSON.stringify({
    'Hrubá mzda': '11 764 Kč', 'Zálohy za měsíc': '− 2 000 Kč', 'Na výplatu po zálohách': '8 000 Kč', 'Náklady zaměstnavatele': '11 764 Kč',
  }))
ma('… pod hrubou „dopočítaná z čisté“', /Hrubá mzda\s*dopočítaná z čisté/.test(text(hC)), true)
ma('úvod: hodiny a čistá z docházky, hrubá a odvody orientačně',
  text(hC).includes('Hodiny a čistá z uzavřené docházky a z Rozpisu do konce měsíce; hrubá a odvody z toho orientačně.'), true)
ma('„Počítáno jako“: sazby v čistém a „firmu by stál o 1 764 Kč méně“',
  `${text(hC).includes('Sazby jsou v čistém (nastavení firmy)')} ${text(hC).includes('S prohlášením by firmu stál o 1 764 Kč méně.')}`, 'true true')
ma('rozpis: čistá vyšla přesně (bez věty o zaokrouhlení)', /víc než podle sazeb/.test(text(hC)), false)
// HPP čistá 15 011 → hrubá 20 763, rozpis dá 15 012: věta o koruně navíc,
// ale „po zálohách“ zůstane z čisté podle sazeb (15 011 − 2 000).
const hCHpp = vykresli({ ...RADEK, uvazek: 'hpp', vydelano_haleru: 1_501_100, plan_minut: 0, plan_haleru: 0, plan_smen: 0 }, 'tento', '2026-11-01', 'cista')
ma('HPP čistá 15 011: hrubá 20 763, po zálohách 13 011 (z čisté podle sazeb, ne z 15 012)',
  `${blok(hCHpp, 'orientacne')?.['Hrubá mzda']} / ${blok(hCHpp, 'orientacne')?.['Na výplatu po zálohách']}`, '20 763 Kč / 13 011 Kč')
ma('… rozpis řekne, proč je čistá o korunu vyšší', text(hCHpp).includes('o 1 Kč víc než podle sazeb — zaokrouhlení daně'), true)
const hCPred = vykresli({ ...RADEK, zalohy_haleru: 1_200_000 }, 'tento', '2026-11-01', 'cista')
ma('zálohy nad čistou: po zálohách 0 Kč a věta, o kolik (12 000 − 10 000)',
  `${blok(hCPred, 'orientacne')?.['Na výplatu po zálohách']} ${text(hCPred).includes('zálohy jsou o 2 000 Kč vyšší než čistá')}`, '0 Kč true')
const hCOsvc = vykresli({ ...RADEK, uvazek: 'ico' }, 'tento', '2026-11-01', 'cista')
ma('OSVČ v čistém: blok „Čistá mzda“, nic se nedopočítává',
  `${/<h3>Čistá mzda<\/h3>/.test(hCOsvc)} ${text(hCOsvc).includes('U OSVČ se čistá mzda ani odvody nepočítají')} ${/dopočítaná/.test(hCOsvc)}`,
  'true true false')

zkus('naRadekKarty: zálohy NULL zůstanou NULL, neznámá volba = odecitat',
  () => { const r = naRadekKarty({ ...RADEK, zalohy_haleru: null, zobrazeni: 'cokoli' }); return `${r.zalohy_haleru} ${r.zobrazeni}` },
  'null odecitat')

/* ======================================================================
   5. STRÁNKY A KONTRAKT
   ====================================================================== */
console.log('\n== 5. Stránky a kontrakt ==')

const stranka = cti('app/[rozsah]/dochazka/ucet/stranka.tsx')
ma('Můj výdělek: karta jen ve Výdělku, bez parametru zaměstnance',
  /rezim === "vydelek"\s*\?\s*supabase\.rpc\("mzdova_karta", \{ p_tenant: tenantId, p_mesic: mesic \}\)/.test(stranka), true)
ma('… nenasazená funkce se promíjí, jiná chyba padá',
  /if \(kartaVysledek\.error && !funkceNeexistuje\(kartaVysledek\.error\)\) \{\s*throw new DotazSelhal/.test(stranka), true)
ma('… karta jde do komponenty účtu', /karta=\{karta\}/.test(stranka), true)
const ucet = cti('app/[rozsah]/dochazka/ucet/ucet.tsx')
ma('účet kreslí kartu jen ve Výdělku (pod kartami i v prázdném měsíci)',
  (ucet.match(/rezim === "vydelek" \? karta : null/g) ?? []).length === 2
    && /dny\.length === 0 && rezim === "vydelek" \? karta : null/.test(ucet), true)
const clovek = cti('app/[rozsah]/dochazka/clovek/[id]/page.tsx')
ma('Docházka člověka: karta jen s penězi a s id člověka',
  /sPenezi\s*\?\s*supabase\.rpc\("mzdova_karta", \{ p_tenant: tenantId, p_mesic: mesic, p_employee: id \}\)/.test(clovek), true)
ma('… nenasazená funkce se promíjí, jiná chyba padá',
  /if \(kartaVysledek\.error && !funkceNeexistuje\(kartaVysledek\.error\)\) \{\s*throw new DotazSelhal/.test(clovek), true)

const migrace = cti('supabase/migrations/20261204100000_mzdova_karta.sql')
const sloupce = migrace.match(/create function public\.mzdova_karta\([\s\S]*?returns table \(([\s\S]*?)\)\s*language/)?.[1]
ma('vyřezání sloupců z migrace uspělo', typeof sloupce === 'string' && sloupce.length > 50, true)
const jmenaSloupcu = (sloupce ?? '').split(',').map((s) => s.trim().split(/\s+/)[0]).join(' ')
ma('sloupce mzdova_karta = pole RadekKarty (kontrakt)', jmenaSloupcu,
  Object.keys(naRadekKarty(RADEK)).join(' '))
ma('parametry funkce: p_tenant, p_mesic, p_employee (jména volá aplikace)',
  /create function public\.mzdova_karta\(\s*p_tenant\s+uuid,\s*p_mesic\s+date,\s*p_employee uuid default null\s*\)/.test(migrace), true)
ma('karta i Výdělky počítají plán jednou funkcí (žádný třetí opis paušálu)',
  (migrace.match(/cross join lateral app\.plan_podle_rozpisu\(e\.id, m\.od\) p/g) ?? []).length, 2)

console.log(chyb ? `\n${chyb} CHYB` : '\nVŠE OK')
process.exit(chyb ? 1 : 0)
