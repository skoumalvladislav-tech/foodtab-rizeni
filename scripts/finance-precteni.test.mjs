#!/usr/bin/env node
/**
 * Nové přečtení faktur z fronty „ke kontrole" (Finance Fáze 0, krok 8) —
 * bez sítě, bez databáze a bez placení.
 *
 *   1. Kontrola přečtení (lib/faktury-precteni-kontrola.ts): dobrý doklad
 *      → jen návrh; špatný součet, cizí sazba, DPH řádku mimo základ ×
 *      sazbu, vlastní IČO (i zapsané jako „CZ…" nebo s mezerami),
 *      splatnost před vystavením, nekladná částka → ke kontrole; chybějící
 *      IČO dodavatele ani odběratel nejsou důvod; holé „AI žádá kontrolu"
 *      při chybějícím nepovinném údaji je poznámka; chybějící číslo faktury
 *      nebo název dodavatele je důvod, i když AI kontrolu nežádá (otázka
 *      259), měna doplněná podle IČO je poznámka; dobropis, zálohová
 *      faktura a upomínka → ke kontrole (návrh jen z faktury, otázka 244).
 *   2. Odběratel při PRVNÍM příjmu (obě cesty: AI i ISDOC) — nález
 *      k otázce 240: chybějící odběratel tam je důvod (Ke schválení).
 *   3. Dávka (lib/faktury-precteni-davka.ts) s falešnou AI a databází:
 *      chyba účtu a chybějící klíč běh zastaví po prvním dokladu, rozpočet
 *      zastaví dřív, než se AI zavolá, soubor mimo složku firmy se nestáhne.
 *   4. Spouští jen majitel (pravidlo + zdroj akcí a stránky + migrace).
 *   5. Odhad ceny (lib/faktury-precteni-odhad.ts) — čísla pro obrazovku;
 *      horní mez PDF i fotky počítá s nejdelší možnou odpovědí.
 *   6. Rozpis DPH: TS a SQL mají totéž pravidlo — sdílené příklady
 *      PRIKLADY_ROZPISU ze scénáře krok118.
 *   7. AI (lib/faktury-precteni-znovu.ts) přes falešný fetch: co odchází,
 *      stejné nastavení jako příjem, třídění chyb shodné s příjmem.
 *   8. Klíče zápisu výsledku = klíče, které čte public.precteni_zapsat.
 *
 * Pusť:
 *   node scripts/finance-precteni.test.mjs
 */

import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

import { adresaModulu } from './vykreslit.mjs'
import { rozpisSedi, zkontrolovatPrecteni } from '../lib/faktury-precteni-kontrola.ts'
import {
  cenaZaTokeny, formatUsd, MAX_POCET_DAVKY, MAX_STROP_MIKRO_USD, odhadDokladu, odhadFronty, odhadPdf, pocetStranPdf,
  POCET_VZORKU, TOKENY_ODPOVEDI, tokenyObrazku, typSouboru,
} from '../lib/faktury-precteni-odhad.ts'
import {
  DUVOD_BEZ_KLICE, DUVOD_SPADLO_PO_AI, DUVOD_SPADLO_PRED_AI, MIN_CAS_NA_DOKLAD_MS, smiSpustitPrecteni, souborFirmy, zpracovatKolo,
} from '../lib/faktury-precteni-davka.ts'
import { platneIco, rozhodnout, zkontrolovatVytezeni } from '../lib/faktury-prijem-kontrola.ts'
import { precistIsdoc } from '../lib/faktury-prijem-isdoc.ts'
import { STAV_KE_KONTROLE, STAV_KE_SCHVALENI } from '../lib/faktury-types.ts'

let chyb = 0
const ok = (popis, podminka) => {
  if (!podminka) chyb++
  console.log(`  ${podminka ? 'OK   ' : 'CHYBA'} ${popis}`)
}
/** Kontrola, která může vyhodit výjimku — výjimka = CHYBA, ne konec testu. */
const zkus = async (popis, fn) => {
  try {
    ok(popis, await fn())
  } catch (e) {
    ok(`${popis} — výjimka: ${e instanceof Error ? e.message : e}`, false)
  }
}

const zdroj = (cesta) => readFileSync(new URL(`../${cesta}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const bezKomentaru = (z) => z.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
/** Tělo exportované funkce `jmeno` (do další `export`). */
const telo = (z, jmeno) => {
  const od = z.indexOf(`export async function ${jmeno}(`)
  if (od < 0) return ''
  const dalsi = z.indexOf('\nexport ', od + 10)
  return z.slice(od, dalsi < 0 ? undefined : dalsi)
}

const FIRMA = '6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7'
const ICO_FIRMY = '21249946'
const ICO_DODAVATELE = '27082440'
const ICO_CIZI_FIRMY = '27074358'
const UCET = '19-2000145399/0800'
const DNES = '2026-10-08'

const doklad = (zmeny = {}) => ({
  typ: 'faktura', jistotaTypu: 'vysoka',
  dodavatelNazev: 'Pekárna Novák s.r.o.', dodavatelIco: ICO_DODAVATELE,
  odberatelNazev: 'Foodtab s.r.o.', odberatelIco: ICO_FIRMY,
  cisloDokladu: 'FV-2026-0815', variabilniSymbol: '20260815', castkaCelkem: 12100, mena: 'CZK',
  datumVystaveni: '2026-09-20', duzp: '2026-09-20', datumSplatnosti: '2026-10-20',
  ucetDodavatele: UCET, vyzadujeKontrolu: false, duvodyKontroly: [], ukazkaTextu: null,
  ...zmeny,
})
const precteni = (zmenyDokladu = {}, jine = {}) => ({
  doklad: doklad(zmenyDokladu),
  rozpisDph: [{ sazbaProcent: 21, zaklad: 10000, dph: 2100 }],
  celkemSDph: 12100,
  ...jine,
})
const kontext = (jine = {}) => ({
  icoFirmy: ICO_FIRMY,
  dnes: DNES,
  async uctyDodavatele() { return [UCET] },
  ...jine,
})

console.log('\n1. Kontrola přečtení: dobrý doklad → jen návrh, jinak ke kontrole')
{
  ok('(předpoklad) IČO firmy, dodavatele a cizí firmy jsou platná, 21249947 ne',
    platneIco(ICO_FIRMY) && platneIco(ICO_DODAVATELE) && platneIco(ICO_CIZI_FIRMY) && !platneIco('21249947'))

  const k = await zkontrolovatPrecteni(precteni(), kontext())
  ok(`dobrý doklad → návrh bez důvodů (stav ${k.stav}, důvody ${JSON.stringify(k.duvody)})`, k.stav === 'navrh' && k.duvody.length === 0)
  ok(`dobrý doklad: částka a rozpis v haléřích (${k.hodnoty.castka_haleru}, ${JSON.stringify(k.rozpis)})`,
    k.hodnoty.castka_haleru === 1210000 && JSON.stringify(k.rozpis) === JSON.stringify([{ sazba: 21, zaklad: 1000000, dph: 210000 }]))
  ok('dobrý doklad: rozpis projde i pravidlem databáze (rozpisSedi)', rozpisSedi(k.rozpis, k.hodnoty.castka_haleru))

  const spatnySoucet = await zkontrolovatPrecteni(precteni({ castkaCelkem: 12500 }, { celkemSDph: 12500 }), kontext())
  ok(`špatný součet → ke kontrole (stav ${spatnySoucet.stav})`, spatnySoucet.stav === 'ke_kontrole')
  ok(`špatný součet → důvod se součtem a částkou (${spatnySoucet.duvody.join(' | ')})`,
    spatnySoucet.duvody.some((d) => d.includes('12100,00 Kč') && d.includes('12500,00 Kč') && /víc než 1 Kč/.test(d)))

  const naHrane = await zkontrolovatPrecteni(precteni({ castkaCelkem: 12101 }, { celkemSDph: 12101 }), kontext())
  const zaHranou = await zkontrolovatPrecteni(precteni({ castkaCelkem: 12101.01 }, { celkemSDph: 12101.01 }), kontext())
  ok(`tolerance součtu 1 Kč: o 1,00 Kč návrh, o 1,01 Kč ke kontrole (${naHrane.stav}, ${zaHranou.stav})`,
    naHrane.stav === 'navrh' && zaHranou.stav === 'ke_kontrole')

  const sazba = await zkontrolovatPrecteni(precteni({ castkaCelkem: 11500 }, { celkemSDph: 11500, rozpisDph: [{ sazbaProcent: 15, zaklad: 10000, dph: 1500 }] }), kontext())
  ok(`sazba 15 % → ke kontrole (${sazba.duvody.join(' | ')})`, sazba.stav === 'ke_kontrole' && sazba.duvody.some((d) => d.includes('15 % není česká sazba')))
  const sazby = await zkontrolovatPrecteni(precteni({ castkaCelkem: 17250 }, {
    celkemSDph: 17250,
    rozpisDph: [{ sazbaProcent: 12, zaklad: 10000, dph: 1200 }, { sazbaProcent: 21, zaklad: 5000, dph: 1050 }],
  }), kontext())
  ok(`sazby 12 a 21 % dohromady → návrh (${sazby.stav})`, sazby.stav === 'navrh')
  const nula = await zkontrolovatPrecteni(precteni({ castkaCelkem: 5050 }, { celkemSDph: 5050, rozpisDph: [{ sazbaProcent: 0, zaklad: 5000, dph: 50 }] }), kontext())
  ok('sazba 0 % s vyčíslenou DPH → ke kontrole', nula.stav === 'ke_kontrole' && nula.duvody.some((d) => d.includes('U sazby 0 %')))
  const bezRozpisu = await zkontrolovatPrecteni(precteni({}, { rozpisDph: [] }), kontext())
  ok('bez rozpisu DPH → ke kontrole (součet nejde ověřit)', bezRozpisu.stav === 'ke_kontrole' && bezRozpisu.duvody.some((d) => d.includes('nevrátila rozpis')))

  const vlastni = await zkontrolovatPrecteni(precteni({ dodavatelIco: ICO_FIRMY }), kontext())
  ok(`vlastní IČO → ke kontrole (${vlastni.duvody.join(' | ')})`,
    vlastni.stav === 'ke_kontrole' && vlastni.duvody.some((d) => d.includes(`IČO dodavatele (${ICO_FIRMY}) je IČO vaší firmy`)))
  const neplatnaFirma = await zkontrolovatPrecteni(precteni({ dodavatelIco: ICO_FIRMY, odberatelIco: null, odberatelNazev: null }), kontext({ icoFirmy: '21249947' }))
  ok(`neplatné IČO firmy = prázdné: vlastní IČO se nepozná a věta o nastavení firmy do poznámek nejde (${neplatnaFirma.stav}; ${neplatnaFirma.poznamky.join(' | ')})`,
    neplatnaFirma.stav === 'navrh' && !neplatnaFirma.poznamky.some((p) => /nastaven|neplatné|IČO firmy/.test(p)))
  for (const [popis, icoFirmy] of [['CZ21249946', 'CZ21249946'], ['212 49 946', '212 49 946'], ['nezlomitelná mezera', '212\u00a049\u00a0946'], ['mezery okolo', ' 21249946 ']]) {
    const k = await zkontrolovatPrecteni(precteni({ dodavatelIco: ICO_FIRMY, odberatelIco: null, odberatelNazev: null }), kontext({ icoFirmy }))
    ok(`IČO firmy zapsané jako ${popis}: vlastní IČO dodavatele je důvod (${k.stav}; ${k.duvody.join(' | ')})`,
      k.stav === 'ke_kontrole' && k.duvody.some((d) => d.includes(`IČO dodavatele (${ICO_FIRMY}) je IČO vaší firmy`)))
  }

  const bezIca = await zkontrolovatPrecteni(precteni({ dodavatelIco: null }), kontext())
  ok(`chybějící IČO dodavatele není důvod ani poznámka (${bezIca.stav}; ${[...bezIca.duvody, ...bezIca.poznamky].join(' | ')})`,
    bezIca.stav === 'navrh' && ![...bezIca.duvody, ...bezIca.poznamky].some((t) => /IČO/.test(t)))
  const sporne = await zkontrolovatPrecteni(precteni(), kontext({ async sporneIco() { return true } }))
  ok('sporné IČO kontrola v TS nepočítá (přidá ho databáze jednou definicí)', sporne.stav === 'navrh' && !sporne.poznamky.some((p) => p.includes('sporné')))
  const syncZdroj = bezKomentaru(zdroj('lib/faktury-precteni-sync.ts'))
  const zapsatZdroj = (() => { const m = zdroj('supabase/migrations/20261210170000_precteni_znovu.sql'); return m.slice(m.indexOf('create function public.precteni_zapsat('), m.indexOf('create function public.precteni_zastavit(')) })()
  ok('sporné IČO: sync ho nepočítá, precteni_zapsat volá app.dodavatel_ico_sporne s normalizovaným IČO',
    !/sporne/i.test(syncZdroj) && /app\.dodavatel_ico_sporne\(v_b\.tenant_id, v_ico_n, v_dodavatel\)/.test(zapsatZdroj)
    && /v_ico_n := app\.dodavatel_normalizovat_ico\(v_ico\)/.test(zapsatZdroj))

  const splatnost = await zkontrolovatPrecteni(precteni({ datumSplatnosti: '2026-09-01' }), kontext())
  ok('splatnost před vystavením → ke kontrole', splatnost.stav === 'ke_kontrole' && splatnost.duvody.some((d) => d.includes('Splatnost je dřív')))
  const stejnyDen = await zkontrolovatPrecteni(precteni({ datumSplatnosti: '2026-09-20' }), kontext())
  ok('splatnost v den vystavení je v pořádku', stejnyDen.stav === 'navrh')
  const bezDat = await zkontrolovatPrecteni(precteni({ datumSplatnosti: null, duzp: null }), kontext())
  ok('chybějící data jsou jen poznámka', bezDat.stav === 'navrh' && bezDat.poznamky.includes('Chybí DUZP') && bezDat.poznamky.includes('Chybí datum splatnosti'))

  const nulova = await zkontrolovatPrecteni(precteni({ castkaCelkem: 0 }, { celkemSDph: 0, rozpisDph: [{ sazbaProcent: 0, zaklad: 0, dph: 0 }] }), kontext())
  ok('částka 0 → ke kontrole', nulova.stav === 'ke_kontrole')
  const zaporna = await zkontrolovatPrecteni(precteni({ castkaCelkem: -12100 }, { celkemSDph: -12100, rozpisDph: [{ sazbaProcent: 21, zaklad: -10000, dph: -2100 }] }), kontext())
  ok('záporná částka u faktury → ke kontrole', zaporna.stav === 'ke_kontrole')

  const dobropis = await zkontrolovatPrecteni(precteni({ typ: 'dobropis' }), kontext())
  ok('dobropis → ke kontrole (návrh jen z faktury)', dobropis.stav === 'ke_kontrole')
  // Zálohová faktura a upomínka nejsou daňový doklad k zaplacení — návrh jen
  // z jisté FAKTURY (otázka 244). Databáze typ dokladu nehlídá: TS je jediná linie.
  const zalohova = await zkontrolovatPrecteni(precteni({ typ: 'zalohova_faktura' }), kontext())
  ok(`zálohová faktura → ke kontrole s důvodem „Zálohová faktura" — naměřeno: ${zalohova.stav} / ${zalohova.duvody.join(' | ')}`,
    zalohova.stav === 'ke_kontrole' && zalohova.duvody.some((d) => d.startsWith('Zálohová faktura')))
  const upominka = await zkontrolovatPrecteni(precteni({ typ: 'upominka' }), kontext())
  ok(`upomínka → ke kontrole s důvodem „Upomínka" — naměřeno: ${upominka.stav} / ${upominka.duvody.join(' | ')}`,
    upominka.stav === 'ke_kontrole' && upominka.duvody.some((d) => d.startsWith('Upomínka')))
  const nejista = await zkontrolovatPrecteni(precteni({ jistotaTypu: 'stredni' }), kontext())
  ok('nejistá faktura → ke kontrole', nejista.stav === 'ke_kontrole')

  const zaloha = await zkontrolovatPrecteni(precteni({ castkaCelkem: 6100 }, { celkemSDph: 12100, rozpisDph: [{ sazbaProcent: 21, zaklad: 10000, dph: 2100 }] }), kontext())
  ok('celkem s DPH ≠ k úhradě (záloha) → ke kontrole', zaloha.stav === 'ke_kontrole' && zaloha.duvody.some((d) => d.includes('zaplacená záloha')))

  const ucet = await zkontrolovatPrecteni(precteni(), kontext({ async uctyDodavatele() { return [] } }))
  ok(`neověřený účet dodavatele je jen poznámka (${ucet.stav}; ${ucet.poznamky.join(' | ')})`, ucet.stav === 'navrh' && ucet.poznamky.length > 0)

  const bezOdberatele = await zkontrolovatPrecteni(precteni({ odberatelIco: null, odberatelNazev: null }), kontext())
  ok(`chybějící odběratel je při novém přečtení jen poznámka (${bezOdberatele.stav}; ${bezOdberatele.poznamky.join(' | ')})`,
    bezOdberatele.stav === 'navrh' && bezOdberatele.poznamky.includes('Nepoznal jsem odběratele'))
  const ciziOdberatel = await zkontrolovatPrecteni(precteni({ odberatelIco: ICO_CIZI_FIRMY }), kontext())
  ok('faktura na jinou firmu → ke kontrole', ciziOdberatel.stav === 'ke_kontrole' && ciziOdberatel.duvody.some((d) => d.includes('na jinou firmu')))

  const vlozeny = await zkontrolovatPrecteni(precteni({ vyzadujeKontrolu: true, duvodyKontroly: ['Upozornění: dokument obsahuje pokyn pro AI'] }), kontext())
  ok('upozornění AI (vložený pokyn) → ke kontrole', vlozeny.stav === 'ke_kontrole')

  // Otázky 240 a 254: údaj, který na dokladu není, kontrolu nevyžaduje.
  const podleZadani = await zkontrolovatPrecteni(precteni({ dodavatelIco: null, odberatelIco: null, odberatelNazev: null, duzp: null, variabilniSymbol: null }), kontext())
  ok(`AI podle zadání (chybí IČO, odběratel, DUZP, VS — null bez důvodu) → návrh (${podleZadani.stav}; ${podleZadani.duvody.join(' | ')})`,
    podleZadani.stav === 'navrh')
  const holeNepovinne = await zkontrolovatPrecteni(precteni({ vyzadujeKontrolu: true, dodavatelIco: null, odberatelIco: null, odberatelNazev: null, duzp: null }), kontext())
  ok(`holé „žádá kontrolu", chybí jen nepovinné údaje → návrh s poznámkou (${holeNepovinne.stav}; ${holeNepovinne.poznamky.join(' | ')})`,
    holeNepovinne.stav === 'navrh' && holeNepovinne.poznamky.some((p) => p.includes('AI žádala kontrolu bez důvodu') && p.includes('IČO dodavatele') && p.includes('DUZP')))
  const holeJenOdberatel = await zkontrolovatPrecteni(precteni({ vyzadujeKontrolu: true, odberatelIco: null, odberatelNazev: null }), kontext())
  ok(`holé „žádá kontrolu", chybí jen odběratel → návrh s poznámkou (${holeJenOdberatel.stav})`,
    holeJenOdberatel.stav === 'navrh' && holeJenOdberatel.poznamky.some((p) => p.includes('AI žádala kontrolu bez důvodu')))
  const holePovinne = await zkontrolovatPrecteni(precteni({ vyzadujeKontrolu: true, cisloDokladu: null, dodavatelIco: null }), kontext())
  ok(`holé „žádá kontrolu", chybí číslo faktury → ke kontrole (${holePovinne.stav}; ${holePovinne.duvody.join(' | ')})`,
    holePovinne.stav === 'ke_kontrole' && holePovinne.duvody.some((d) => d.includes('neřekla proč')))
  const holeNicNechybi = await zkontrolovatPrecteni(precteni({ vyzadujeKontrolu: true }), kontext())
  ok(`holé „žádá kontrolu", nic nechybí → ke kontrole (${holeNicNechybi.stav})`,
    holeNicNechybi.stav === 'ke_kontrole' && holeNicNechybi.duvody.some((d) => d.includes('neřekla proč')))

  // Otázka 259: povinné údaje hlídá kód sám. AI je podle zadání (údaj, který
  // na dokladu není = null bez důvodu) vrátí BEZ žádosti o kontrolu.
  const bezCisla = await zkontrolovatPrecteni(precteni({ cisloDokladu: null }), kontext())
  ok(`AI bez čísla faktury a bez žádosti o kontrolu → ke kontrole s důvodem (${bezCisla.stav}; ${bezCisla.duvody.join(' | ')})`,
    bezCisla.stav === 'ke_kontrole' && bezCisla.duvody.some((d) => d.includes('nenašel číslo faktury')))
  const bezNazvu = await zkontrolovatPrecteni(precteni({ dodavatelNazev: null }), kontext())
  ok(`AI bez názvu dodavatele (jen IČO) a bez žádosti o kontrolu → ke kontrole s důvodem (${bezNazvu.stav}; ${bezNazvu.duvody.join(' | ')})`,
    bezNazvu.stav === 'ke_kontrole' && bezNazvu.duvody.some((d) => d.includes('nenašel název dodavatele') && d.includes(ICO_DODAVATELE)))
  const bezMeny = await zkontrolovatPrecteni(precteni({ mena: null }), kontext())
  ok(`AI bez měny, IČO dodavatele je → návrh v CZK s poznámkou o měně (${bezMeny.stav}, ${bezMeny.hodnoty.mena}; ${bezMeny.poznamky.join(' | ')})`,
    bezMeny.stav === 'navrh' && bezMeny.hodnoty.mena === 'CZK' && bezMeny.poznamky.some((p) => p.includes('Měna na dokladu není uvedená')))
  const sMenou = await zkontrolovatPrecteni(precteni(), kontext())
  ok(`měna na dokladu je → žádná poznámka o měně (${sMenou.poznamky.join(' | ') || 'bez poznámek'})`,
    sMenou.stav === 'navrh' && !sMenou.poznamky.some((p) => p.includes('Měna na dokladu')))
  const bezMenyIca = await zkontrolovatPrecteni(precteni({ mena: null, dodavatelIco: null }), kontext())
  ok(`AI bez měny i bez IČO dodavatele → ke kontrole (${bezMenyIca.stav}; ${bezMenyIca.duvody.join(' | ')})`,
    bezMenyIca.stav === 'ke_kontrole' && bezMenyIca.duvody.some((d) => d.includes('Neznámá měna')))

  // Otázka 241: DPH řádku musí odpovídat základu × sazbě (± 1 Kč).
  const spatnaSazba = await zkontrolovatPrecteni(precteni({ castkaCelkem: 11200 }, { celkemSDph: 11200, rozpisDph: [{ sazbaProcent: 21, zaklad: 10000, dph: 1200 }] }), kontext())
  ok(`DPH řádku nesedí se sazbou (21 % ze 10 000 není 1 200) → ke kontrole (${spatnaSazba.stav}; ${spatnaSazba.duvody.join(' | ')})`,
    spatnaSazba.stav === 'ke_kontrole' && spatnaSazba.duvody.some((d) => d.includes('neodpovídá základu') && d.includes('2100,00 Kč')))
  const dvanact = await zkontrolovatPrecteni(precteni({ castkaCelkem: 11200 }, { celkemSDph: 11200, rozpisDph: [{ sazbaProcent: 12, zaklad: 10000, dph: 1200 }] }), kontext())
  ok(`12 % ze 10 000 = 1 200 → návrh (${dvanact.stav})`, dvanact.stav === 'navrh')
  const haleruNavic = await zkontrolovatPrecteni(precteni({ castkaCelkem: 11201 }, { celkemSDph: 11201, rozpisDph: [{ sazbaProcent: 12, zaklad: 10000, dph: 1201 }] }), kontext())
  const haleruPres = await zkontrolovatPrecteni(precteni({ castkaCelkem: 11201.01 }, { celkemSDph: 11201.01, rozpisDph: [{ sazbaProcent: 12, zaklad: 10000, dph: 1201.01 }] }), kontext())
  ok(`tolerance DPH řádku 1 Kč: o 1,00 Kč návrh, o 1,01 Kč ke kontrole (${haleruNavic.stav}, ${haleruPres.stav})`,
    haleruNavic.stav === 'navrh' && haleruPres.stav === 'ke_kontrole')
}

console.log('\n2. Odběratel při PRVNÍM příjmu (obě cesty) — nález k otázce 240')
{
  // AI cesta: zkontrolovatVytezeni → rozhodnout (lib/faktury-prijem-jadro.ts).
  const prijemAI = (zmeny) => rozhodnout(zkontrolovatVytezeni(doklad(zmeny), { icoFirmy: ICO_FIRMY, dnes: DNES }),
    { prijatoKdy: '2026-10-08T08:00:00.000Z', odesilatel: 'a@b.cz', predmet: 'Faktura', pdfUrl: null })
  const sOdberatelem = prijemAI({})
  ok(`AI, s odběratelem → Ke kontrole úhrady (${sOdberatelem.radek?.status})`, sOdberatelem.akce === 'zapsat' && sOdberatelem.radek.status === STAV_KE_KONTROLE)
  const bez = prijemAI({ odberatelIco: null, odberatelNazev: null })
  ok(`AI, bez odběratele → Ke schválení s důvodem (${bez.radek?.status}; ${bez.radek?.review_note})`,
    bez.akce === 'zapsat' && bez.radek.status === STAV_KE_SCHVALENI && /Nepoznal jsem odběratele/.test(bez.radek.review_note ?? '')
    && bez.radek.needs_review === false)
  const cizi = prijemAI({ odberatelIco: ICO_CIZI_FIRMY })
  ok(`AI, cizí odběratel → Ke schválení s důvodem „jiná firma" (${cizi.radek?.status})`,
    cizi.akce === 'zapsat' && cizi.radek.status === STAV_KE_SCHVALENI && /na jinou firmu/.test(cizi.radek.review_note ?? ''))

  // ISDOC cesta: precistIsdoc → zkontrolovatVytezeni → rozhodnout.
  const isdoc = (odberatel) => `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="http://isdoc.cz/namespace/2013" version="6.0.2">
  <DocumentType>1</DocumentType>
  <ID>FV2026-0815</ID>
  <IssueDate>2026-09-20</IssueDate>
  <TaxPointDate>2026-09-19</TaxPointDate>
  <LocalCurrencyCode>CZK</LocalCurrencyCode>
  <AccountingSupplierParty><Party>
    <PartyIdentification><ID>${ICO_DODAVATELE}</ID></PartyIdentification>
    <PartyName><Name>Velkoobchod s.r.o.</Name></PartyName>
  </Party></AccountingSupplierParty>
  ${odberatel ? `<AccountingCustomerParty><Party>
    <PartyIdentification><ID>${odberatel}</ID></PartyIdentification>
    <PartyName><Name>Foodtab s.r.o.</Name></PartyName>
  </Party></AccountingCustomerParty>` : ''}
  <LegalMonetaryTotal><PayableAmount>12100.50</PayableAmount></LegalMonetaryTotal>
  <PaymentMeans><Payment><Details>
    <PaymentDueDate>2026-10-20</PaymentDueDate>
    <ID>19-2000145399</ID><BankCode>0800</BankCode>
    <VariableSymbol>20260815</VariableSymbol>
  </Details></Payment></PaymentMeans>
</Invoice>`
  const prijemIsdoc = (odberatel) => {
    const p = precistIsdoc(isdoc(odberatel))
    if (p.stav !== 'ok') throw new Error(p.duvod)
    return rozhodnout(zkontrolovatVytezeni(p.doklad, { icoFirmy: ICO_FIRMY, dnes: DNES }),
      { prijatoKdy: '2026-10-08T08:00:00.000Z', odesilatel: 'a@b.cz', predmet: 'Faktura', pdfUrl: null })
  }
  await zkus('ISDOC, s odběratelem → Ke kontrole úhrady', () => prijemIsdoc(ICO_FIRMY).radek?.status === STAV_KE_KONTROLE)
  await zkus('ISDOC, bez odběratele → Ke schválení s důvodem', () => {
    const r = prijemIsdoc(null)
    return r.akce === 'zapsat' && r.radek.status === STAV_KE_SCHVALENI && /Nepoznal jsem odběratele/.test(r.radek.review_note ?? '')
  })
  await zkus('ISDOC, cizí odběratel → Ke schválení s důvodem „jiná firma"', () => {
    const r = prijemIsdoc(ICO_CIZI_FIRMY)
    return r.akce === 'zapsat' && r.radek.status === STAV_KE_SCHVALENI && /na jinou firmu/.test(r.radek.review_note ?? '')
  })
}

// ---------------------------------------------------------------------
// Falešné PDF a falešná databáze pro dávku
// ---------------------------------------------------------------------
const bajty = (t) => new TextEncoder().encode(t)
const pdfStran = (n) => bajty(`%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count ${n} >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R >> endobj\n%%EOF\n`)
const PDF1 = pdfStran(1)

function falesnaDatabaze({ faktur = 3, strop = Number.MAX_SAFE_INTEGER, soubor = () => PDF1, cesta = (f) => `${FIRMA}/${f}.pdf` } = {}) {
  const db = { fronta: Array.from({ length: faktur }, (_, i) => `faktura-${i + 1}`), volani: [], zapsano: [], stav: 'bezi', duvod: null, rezervovano: 0, strop }
  db.repo = {
    async zabrat() {
      db.volani.push('zabrat')
      if (db.stav !== 'bezi') return { vysledek: 'konec', duvod: db.duvod ?? 'Čtení skončilo.' }
      const f = db.fronta.shift()
      if (!f) { db.stav = 'dokonceno'; return { vysledek: 'konec', duvod: 'Ve frontě už není žádná faktura se souborem k přečtení.' } }
      return { vysledek: 'faktura', faktura: f, soubor: cesta(f) }
    },
    async stahnout(s) {
      db.volani.push('stahnout')
      return soubor(s)
    },
    async rezervovat(_beh, _f, horni) {
      db.volani.push('rezervovat')
      if (db.stav !== 'bezi') return false
      if (db.rezervovano + horni > db.strop) { db.stav = 'zastaveno'; db.duvod = 'Došel rozpočet.'; return false }
      db.rezervovano += horni
      return true
    },
    async zapsat(_beh, faktura, v) {
      db.volani.push(`zapsat:${v.stav}`)
      db.zapsano.push({ faktura, ...v })
    },
    async zastavit(_beh, duvod) {
      db.volani.push('zastavit')
      db.stav = 'zastaveno'
      db.duvod = duvod
    },
  }
  return db
}

function falesnaAI(vysledek) {
  const ai = async (podklad, moznosti) => {
    ai.volani.push({ mime: podklad.mime, delka: podklad.data.length, casovyLimitMs: moznosti.casovyLimitMs })
    return typeof vysledek === 'function' ? vysledek(ai.volani.length) : vysledek
  }
  ai.volani = []
  return ai
}
const precteno = (p = precteni()) => ({ stav: 'ok', precteni: p, model: 'claude-opus-5-5', verze: 'faktura-znovu-v1', tokenyVstup: 6000, tokenyVystup: 3000 })

/** Kola za sebou jako obrazovka. Výjimka kola = kolo „vyjimka" (kontroly pak spadnou, test běží dál). */
async function dobehnout(db, ai, k = kontext(), max = 50) {
  const kola = []
  for (let i = 0; i < max; i++) {
    let r
    try {
      r = await zpracovatKolo('beh-1', { repo: db.repo, ai, kontrola: k, ted: () => 0, konecMs: 60_000 })
    } catch (e) {
      r = { stav: 'vyjimka', duvod: e instanceof Error ? e.message : String(e) }
    }
    kola.push(r)
    if (r.stav !== 'pokracovat') break
  }
  return kola
}
/** Jedno kolo navíc (po zastavení) — výjimka = „vyjimka". */
async function koloNavic(db, ai) {
  try {
    return await zpracovatKolo('beh-1', { repo: db.repo, ai, kontrola: kontext(), ted: () => 0, konecMs: 60_000 })
  } catch (e) {
    return { stav: 'vyjimka', duvod: e instanceof Error ? e.message : String(e) }
  }
}

console.log('\n3. Dávka s falešnou AI a databází')
{
  // Dobré přečtení → jen návrh (zápis „navrh"), faktura se nemění.
  {
    const db = falesnaDatabaze({ faktur: 2 })
    const ai = falesnaAI(precteno())
    const kola = await dobehnout(db, ai)
    ok(`dobré přečtení → dva návrhy, pak konec (${db.zapsano.map((z) => z.stav).join(', ')}; ${kola.at(-1)?.stav})`,
      db.zapsano.length === 2 && db.zapsano.every((z) => z.stav === 'navrh') && kola.at(-1)?.stav === 'konec')
    ok(`dobré přečtení: zapisuje se cena podle tokenů (${db.zapsano[0]?.cena_mikro_usd} µUSD = 6000 vstup + 3000 výstup)`,
      db.zapsano[0]?.cena_mikro_usd === 84_000 && db.zapsano[0]?.tokeny_vstup === 6000 && db.zapsano[0]?.tokeny_vystup === 3000)
    ok('dobré přečtení: repozitář nemá jak fakturu změnit (jen zabrat/stáhnout/rezervovat/zapsat/zastavit)',
      JSON.stringify(Object.keys(db.repo).sort()) === JSON.stringify(['rezervovat', 'stahnout', 'zabrat', 'zapsat', 'zastavit']))
    ok(`pořadí: rezervace ceny PŘED voláním AI (${db.volani.slice(0, 4).join(' → ')})`,
      db.volani.slice(0, 4).join(',') === 'zabrat,stahnout,rezervovat,zapsat:navrh' && ai.volani.length === 2)
  }

  // Špatný součet → zůstává ve frontě (zápis „ke_kontrole", ne návrh).
  {
    const db = falesnaDatabaze({ faktur: 1 })
    await dobehnout(db, falesnaAI(precteno(precteni({ castkaCelkem: 12500 }, { celkemSDph: 12500 }))))
    ok(`špatný součet v dávce → ke kontrole, ne návrh (${db.zapsano[0]?.stav}; ${db.zapsano[0]?.duvody?.[0]})`,
      db.zapsano.length === 1 && db.zapsano[0].stav === 'ke_kontrole' && db.zapsano[0].duvody.some((d) => d.includes('nesedí s částkou')))
  }

  // AI bez čísla faktury podle zadání (null, kontrolu nežádá) → ke kontrole, nikdy návrh.
  {
    const db = falesnaDatabaze({ faktur: 1 })
    await dobehnout(db, falesnaAI(precteno(precteni({ cisloDokladu: null }))))
    ok(`AI bez čísla faktury v dávce → ke kontrole, ne návrh (${db.zapsano[0]?.stav}; ${db.zapsano[0]?.duvody?.join(' | ')})`,
      db.zapsano.length === 1 && db.zapsano[0].stav === 'ke_kontrole' && db.zapsano[0].duvody.some((d) => d.includes('nenašel číslo faktury')))
  }

  // Vlastní IČO → ke kontrole.
  {
    const db = falesnaDatabaze({ faktur: 1 })
    await dobehnout(db, falesnaAI(precteno(precteni({ dodavatelIco: ICO_FIRMY }))))
    ok(`vlastní IČO v dávce → ke kontrole (${db.zapsano[0]?.stav})`,
      db.zapsano[0]?.stav === 'ke_kontrole' && db.zapsano[0].duvody.some((d) => d.includes('IČO vaší firmy')))
  }

  // Chyba účtu → stop po prvním dokladu.
  {
    const db = falesnaDatabaze({ faktur: 5 })
    const ai = falesnaAI({ stav: 'ucet', duvod: 'Na účtu AI došel kredit.' })
    const kola = await dobehnout(db, ai)
    const dalsi = await koloNavic(db, ai)
    ok(`chyba účtu: AI zavolaná jen jednou, běh zastavený (AI ${ai.volani.length}×, kola ${kola.map((k) => k.stav).join(',')}, další kolo ${dalsi.stav})`,
      ai.volani.length === 1 && kola.length === 1 && kola[0].stav === 'zastaveno' && db.stav === 'zastaveno' && dalsi.stav === 'konec')
    ok(`chyba účtu: doklad se vrátil do fronty (zápis ${db.zapsano.map((z) => z.stav).join(',')}), důvod jde dál`,
      db.zapsano.length === 1 && db.zapsano[0].stav === 'vraceno' && kola[0].duvod === 'Na účtu AI došel kredit.')
  }
  {
    const db = falesnaDatabaze({ faktur: 5 })
    const ai = falesnaAI({ stav: 'bez_klice' })
    const kola = await dobehnout(db, ai)
    ok(`bez klíče: zastaveno po prvním dokladu s větou o klíči (${kola.at(-1)?.stav})`,
      ai.volani.length === 1 && kola.at(-1)?.stav === 'zastaveno' && kola.at(-1)?.duvod === DUVOD_BEZ_KLICE && db.stav === 'zastaveno')
  }

  // Rozpočet → stop, AI se nezavolá na doklad, který se do stropu nevejde.
  {
    const horni = odhadPdf(1).horniMikroUsd
    const db = falesnaDatabaze({ faktur: 5, strop: 2 * horni + 1 })
    const ai = falesnaAI(precteno())
    const kola = await dobehnout(db, ai)
    ok(`rozpočet: AI se nezavolá, když se horní mez nevejde (AI ${ai.volani.length}×, poslední kolo ${kola.at(-1)?.stav})`,
      ai.volani.length === 2 && kola.at(-1)?.stav === 'zastaveno' && db.stav === 'zastaveno')
    ok(`rozpočet: započteno nejvýš strop (${db.rezervovano} ≤ ${db.strop})`, db.rezervovano <= db.strop && db.rezervovano === 2 * horni)
  }

  // Dočasná a trvalá chyba AI.
  {
    const db = falesnaDatabaze({ faktur: 2 })
    const ai = falesnaAI((n) => n === 1
      ? { stav: 'chyba', duvod: 'AI má výpadek (chyba 529).', docasna: true, tokenyVstup: 0, tokenyVystup: 0 }
      : { stav: 'chyba', duvod: 'AI soubor nepřijala (chyba 400).', docasna: false, tokenyVstup: 10, tokenyVystup: 0 })
    await dobehnout(db, ai)
    ok(`dočasná chyba → vráceno, trvalá → chyba u dokladu (${db.zapsano.map((z) => z.stav).join(',')})`,
      db.zapsano.map((z) => z.stav).join(',') === 'vraceno,chyba' && db.zapsano[1].cena_mikro_usd === 40)
  }

  // Soubor: chybí, není PDF/fotka, moc stran, mimo složku firmy.
  {
    const db = falesnaDatabaze({ faktur: 4, soubor: (s) => s.endsWith('faktura-1.pdf') ? null : s.endsWith('faktura-2.pdf') ? bajty('PK\u0003\u0004zip') : s.endsWith('faktura-3.pdf') ? pdfStran(21) : new Uint8Array(0) })
    const ai = falesnaAI(precteno())
    await dobehnout(db, ai)
    ok(`bez souboru / zip / 21 stran / prázdný → přeskočeno, AI ani rezervace se nevolá (${db.zapsano.map((z) => z.stav).join(',')})`,
      db.zapsano.length === 4 && db.zapsano.every((z) => z.stav === 'preskoceno') && ai.volani.length === 0 && !db.volani.includes('rezervovat'))
    ok('21 stran: důvod říká kolik', db.zapsano[2]?.duvod?.includes('21 stran'))
  }
  {
    const kola = []
    const db = falesnaDatabaze({ faktur: 1 })
    kola.push(await zpracovatKolo('beh-1', { repo: db.repo, ai: falesnaAI(precteno()), kontrola: kontext(), ted: () => 40_000, konecMs: 40_000 + MIN_CAS_NA_DOKLAD_MS - 1 }))
    ok('málo času do konce volání → nic se nezabírá', kola[0].stav === 'pokracovat' && db.volani.length === 0)
  }

  // Nezjištěný počet stran → přeskočeno (cena by nešla předem omezit).
  {
    const db = falesnaDatabaze({ faktur: 1, soubor: () => bajty('%PDF-1.7\nnic\n') })
    const ai = falesnaAI(precteno())
    await dobehnout(db, ai)
    ok(`PDF s nezjištěným počtem stran → přeskočeno, AI ani rezervace se nevolá (${db.zapsano.map((z) => z.stav).join(',')}; ${db.zapsano[0]?.duvod})`,
      db.zapsano.length === 1 && db.zapsano[0].stav === 'preskoceno' && /nejde zjistit/.test(db.zapsano[0].duvod ?? '')
      && ai.volani.length === 0 && !db.volani.includes('rezervovat'))
  }

  // Výjimka po zabrání: položka nesmí zůstat „zabrano".
  {
    const db = falesnaDatabaze({ faktur: 2 })
    const puvodni = db.repo.zapsat
    db.repo.zapsat = async (b, fa, v) => { if (v.stav === 'navrh') throw new Error('výpadek sítě při zápisu'); return puvodni(b, fa, v) }
    const ai = falesnaAI(precteno())
    const kola = await dobehnout(db, ai)
    ok(`výjimka v zápisu po AI → chyba u dokladu s cenou, kolo výjimku pošle dál (${db.zapsano.map((z) => z.stav).join(',')}; ${kola.at(-1)?.stav})`,
      db.zapsano.length === 1 && db.zapsano[0].stav === 'chyba' && db.zapsano[0].duvod === DUVOD_SPADLO_PO_AI
      && db.zapsano[0].cena_mikro_usd === 84_000 && kola.at(-1)?.stav === 'vyjimka' && /výpadek sítě/.test(kola.at(-1)?.duvod ?? ''))
  }
  {
    const db = falesnaDatabaze({ faktur: 1 })
    const ai = falesnaAI(precteno())
    const kola = await dobehnout(db, ai, kontext({ async uctyDodavatele() { throw new Error('dotaz na účty spadl') } }))
    ok(`výjimka v kontextu kontroly po AI → chyba u dokladu (${db.zapsano.map((z) => z.stav).join(',')}; ${kola.at(-1)?.stav})`,
      db.zapsano.length === 1 && db.zapsano[0].stav === 'chyba' && db.zapsano[0].tokeny_vstup === 6000 && kola.at(-1)?.stav === 'vyjimka')
  }
  {
    const db = falesnaDatabaze({ faktur: 1 })
    db.repo.rezervovat = async () => { throw new Error('rezervace spadla') }
    const ai = falesnaAI(precteno())
    const kola = await dobehnout(db, ai)
    ok(`výjimka před voláním AI → doklad se vrátí bez ceny, AI se nevolá (${db.zapsano.map((z) => z.stav).join(',')}; ${kola.at(-1)?.stav})`,
      db.zapsano.length === 1 && db.zapsano[0].stav === 'vraceno' && db.zapsano[0].duvod === DUVOD_SPADLO_PRED_AI
      && db.zapsano[0].cena_mikro_usd === 0 && ai.volani.length === 0 && kola.at(-1)?.stav === 'vyjimka')
  }
  {
    const db = falesnaDatabaze({ faktur: 1 })
    db.repo.zapsat = async () => { throw new Error('databáze nejede') }
    const ai = falesnaAI(precteno())
    const kola = await dobehnout(db, ai)
    ok(`když nejde ani zápis chyby, kolo pošle dál PŮVODNÍ výjimku (${kola.at(-1)?.stav}: ${kola.at(-1)?.duvod})`,
      kola.at(-1)?.stav === 'vyjimka' && kola.at(-1)?.duvod === 'databáze nejede')
  }

  ok('soubor ze složky firmy projde', souborFirmy(FIRMA, `${FIRMA}/abc.pdf`) && souborFirmy(FIRMA, `${FIRMA}/rucne/x.pdf`))
  ok('soubor jiné firmy, s „..", „//" nebo prefixem bez lomítka neprojde',
    !souborFirmy(FIRMA, '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/abc.pdf') && !souborFirmy(FIRMA, `${FIRMA}/../x.pdf`)
    && !souborFirmy(FIRMA, `${FIRMA}//x.pdf`) && !souborFirmy(FIRMA, `${FIRMA}x/abc.pdf`) && !souborFirmy('', '/x.pdf'))
  const sync = bezKomentaru(zdroj('lib/faktury-precteni-sync.ts'))
  const stahnout = sync.slice(sync.indexOf('async stahnout('), sync.indexOf('async rezervovat('))
  ok('sync: před stažením se ověří složka firmy (souborFirmy před download)',
    stahnout.includes('souborFirmy(tenantId, soubor)') && stahnout.indexOf('souborFirmy(') < stahnout.indexOf('.download('))
  ok('sync: čtení faktur jen přes fakturyFirmy (firma ze serveru)', !/\.from\(\s*['"]faktury['"]/.test(sync) && /fakturyFirmy\(p, 'ucet_dodavatele'\)/.test(sync))
}

console.log('\n4. Spouští jen majitel')
{
  ok('jen majitel: majitel spustí', smiSpustitPrecteni({ jeMajitel: true }) === true)
  ok('jen majitel: správce bez majitelství nespustí',
    smiSpustitPrecteni({ jeMajitel: false }) === false && smiSpustitPrecteni(null) === false && smiSpustitPrecteni(undefined) === false
    && smiSpustitPrecteni({ jeMajitel: 'true' }) === false)

  const akce = bezKomentaru(zdroj('app/[rozsah]/finance/faktury/precteni/akce.ts'))
  const spustit = telo(akce, 'spustitPrecteni')
  const pokracovat = telo(akce, 'pokracovatVCteni')
  ok('akce spustit: ověří majitele dřív, než založí běh',
    spustit.includes('smiSpustitPrecteni(await getContext(') && spustit.indexOf('smiSpustitPrecteni(') < spustit.indexOf("rpc('precteni_zalozit_beh'") && spustit.indexOf("rpc('precteni_zalozit_beh'") > 0)
  ok('akce spustit: strop počítá server z počtu (odhadFronty), z formuláře jen ke shodě',
    /const odhad = odhadFronty\(pocet\)/.test(spustit) && /p_strop_mikro_usd: odhad\.stropMikroUsd/.test(spustit)
    && /formData\.get\('strop'\)/.test(spustit) && /formData\.get\('potvrzeno'\)/.test(spustit))
  ok('akce pokračovat: ověří majitele dřív, než pustí kolo klientem služby',
    pokracovat.includes('smiSpustitPrecteni(await getContext(') && pokracovat.indexOf('smiSpustitPrecteni(') < pokracovat.indexOf('zpracovatKoloPrecteni(') && pokracovat.indexOf('zpracovatKoloPrecteni(') > 0)
  ok('akce pokračovat: běh načtený klientem přihlášeného s firmou ze serveru, před kolem',
    /from\('faktury_precteni_behy'\)[\s\S]{0,120}\.eq\('tenant_id', p\.tenantId\)\.eq\('id', beh\)/.test(pokracovat)
    && pokracovat.indexOf("from('faktury_precteni_behy')") < pokracovat.indexOf('zpracovatKoloPrecteni('))
  ok('akce potvrdit/zahodit: právo faktury.manage za celou firmu',
    /pripravit\(rozsah, 'faktury\.manage'\)/.test(telo(akce, 'potvrditNavrhPrecteni')) && /pripravit\(rozsah, 'faktury\.manage'\)/.test(telo(akce, 'zahoditNavrhPrecteni'))
    && /zkusPristup\(tenantId, pravo, TENANT_SCOPE_SEGMENT\)/.test(akce))
  ok('akce potvrdit: cílový stav z formuláře nebere (jen id návrhu)',
    !/formData\.get\('stav'\)/.test(akce) && /rpc\('potvrdit_navrh_precteni', \{ p_tenant: p\.tenantId, p_navrh: navrh \}\)/.test(akce))

  const stranka = bezKomentaru(zdroj('app/[rozsah]/finance/faktury/precteni/page.tsx'))
  ok('stránka: první kontrola je rozsah firmy, pak právo faktury.read a brána',
    /if \(!jeRozsahFirmy\(rozsah\)\) return null/.test(stranka) && /zkusPristup\(tenantId, 'faktury\.read', rozsah\)/.test(stranka) && /pristupKFakturam\(tenantId\)/.test(stranka)
    && stranka.indexOf('jeRozsahFirmy(rozsah)') < stranka.indexOf("zkusPristup(tenantId, 'faktury.read'"))
  const vetevMajitele = stranka.slice(stranka.indexOf(') : jeMajitel ? ('), stranka.indexOf('Čtení spouští jen majitel firmy'))
  ok('stránka: formuláře spuštění jen ve větvi majitele',
    (stranka.match(/action=\{spustitPrecteni\}/g) ?? []).length === 2 && (vetevMajitele.match(/action=\{spustitPrecteni\}/g) ?? []).length === 2)
  ok('stránka: průběh (volání kol) jen pro majitele', /\{jeMajitel \? \(\s*<PrubehCteni /.test(stranka) && /const jeMajitel = smiSpustitPrecteni\(kontext\)/.test(stranka))
  // Nálezy kontroly kroku 8: návrh ke kontrole nemá slepou cestu, rozpočet
  // nepíše „nikdy nepřekročí", upozornění na IČO firmy bez přilepené tečky,
  // nepřečtené doklady jsou vidět.
  ok('stránka: návrh ke kontrole vede do fronty a na ruční zadání (žádné „Opravit u faktury")',
    /href=\{`\/\$\{rozsah\}\/finance\/faktury\/seznam\?kontrola=1`\} className="ft-tl ft-tl-male">\s*Vyřídit ve frontě/.test(stranka)
    && /href=\{`\/\$\{rozsah\}\/finance\/faktury\/nova`\}[^>]*>\s*Zadat fakturu ručně/.test(stranka) && !/Opravit u faktury/.test(stranka))
  ok('stránka: rozpočet může přerůst o jednu fakturu, PDF s nezjištěným počtem stran se nečte (žádné „nikdy nepřekročí")',
    /rozpočet tak může přerůst nejvýš o tu jednu fakturu/.test(stranka) && /nejde zjistit počet stran, se nečte/.test(stranka)
    && !/dřív, než by ho mohlo překročit|nikdy nepřekročí/.test(stranka))
  ok('stránka: upozornění na IČO firmy se ukáže samo, bez přilepené tečky a věty navíc',
    /\{upozorneniFirmy\}\s*<\/p>/.test(stranka) && !/\{upozorneniFirmy\}\./.test(stranka))
  // Kterou položku vynechat (faktura už ve frontě není), rozhoduje databáze
  // (public.precteni_neprectene — kontrola výstupu v krok118); stránka ji
  // musí brát odtud, ne přímo z položek.
  ok('stránka: nepřečtené doklady (chyba, přeskočeno) se ukazují s důvodem, jen faktury pořád ve frontě, se skutečným počtem',
    /rpc\('precteni_neprectene', \{ p_tenant: tenantId, p_limit: 50 \}\)/.test(stranka)
    && !/from\('faktury_precteni_polozky'\)/.test(stranka)
    && /Nepřečteno \(\{neprectenoPocet\}\)/.test(stranka) && /const neprectenoPocet = Number\(neprectene\?\.pocet\)/.test(stranka)
    && /Ukazuje se posledních \$\{neprecteno\.length\}/.test(stranka) && /n\.duvod \?/.test(stranka))
  ok('stránka: blokované jsou i už schválené či zaplacené', /s platbou, možnou duplicitou nebo už schválené či zaplacené \{prehled\.blokovane\}/.test(stranka))

  const sql = zdroj('supabase/migrations/20261210170000_precteni_znovu.sql')
  const zalozit = sql.slice(sql.indexOf('create function app.precteni_zalozit_beh('), sql.indexOf('create function public.precteni_zalozit_beh('))
  ok('migrace: založení běhu jen pro app.is_owner, dřív než insert',
    zalozit.includes('app.is_owner(p_tenant)') && zalozit.indexOf('app.is_owner(p_tenant)') < zalozit.indexOf('insert into public.faktury_precteni_behy'))
}

console.log('\n5. Odhad ceny')
{
  // Obrazovka dělí tisíce a jednotku nezlomitelnou mezerou; tady obyčejná.
  const usd = (m) => formatUsd(m).replace(/\u00a0/g, ' ')
  ok(`cena za tokeny: 6000 vstup + 3000 výstup = 84 000 µUSD (${cenaZaTokeny(6000, 3000)})`, cenaZaTokeny(6000, 3000) === 84_000)
  ok(`dávkové API by bylo za polovinu (${cenaZaTokeny(6000, 3000, true)})`, cenaZaTokeny(6000, 3000, true) === 42_000)
  ok(`obvyklá cena jedné strany PDF = 84 000 µUSD (${odhadPdf(1).bezneMikroUsd})`, odhadPdf(1).bezneMikroUsd === 84_000)
  ok(`horní mez jedné strany = 359 136 µUSD (${odhadPdf(1).horniMikroUsd})`, odhadPdf(1).horniMikroUsd === 359_136)
  ok(`horní mez dvou stran (strop na doklad) = 390 272 µUSD (${odhadPdf(2).horniMikroUsd})`, odhadPdf(2).horniMikroUsd === 390_272)
  ok(`neznámý počet stran → horní mez za 20 stran (${odhadPdf(null).horniMikroUsd})`, odhadPdf(null).horniMikroUsd === (2000 + 20 * 7784) * 4 + 16000 * 20)

  const fronta = odhadFronty(542)
  // Jen podmíněný odhad: dnes nemá soubor ve Foodtabu žádná z 542 faktur (otázky 101 a 256).
  ok(`fronta 542 (kdyby měly soubor): obvykle 45,53 USD, nejvýš 194,66 USD (${usd(fronta.bezneMikroUsd)}, ${usd(fronta.horniMikroUsd)})`,
    fronta.bezneMikroUsd === 45_528_000 && usd(fronta.bezneMikroUsd) === '45,53 USD' && usd(fronta.horniMikroUsd) === '194,66 USD')
  ok(`fronta 542 (kdyby měly soubor): rozpočet z horní meze dvou stran = 211,53 USD (${usd(fronta.stropMikroUsd)})`, fronta.stropMikroUsd === 542 * 390_272)
  ok(`vzorek ${POCET_VZORKU}: rozpočet 7,81 USD (${usd(odhadFronty(POCET_VZORKU).stropMikroUsd)})`, odhadFronty(POCET_VZORKU).stropMikroUsd === 7_805_440)
  ok(`dávka nejvýš ${MAX_POCET_DAVKY} faktur, aby rozpočet nepřekročil 250 USD`,
    MAX_POCET_DAVKY === 640 && odhadFronty(MAX_POCET_DAVKY).stropMikroUsd <= MAX_STROP_MIKRO_USD && (MAX_POCET_DAVKY + 1) * 390_272 > MAX_STROP_MIKRO_USD)
  ok('rozpočet nikdy přes strop databáze (250 USD)', odhadFronty(1000).stropMikroUsd === MAX_STROP_MIKRO_USD)
  ok('prázdná fronta = 0', odhadFronty(0).horniMikroUsd === 0 && usd(0) === '0,00 USD')
  ok(`formát: tisíce s mezerou, centy nahoru (${usd(1_234_567_891)})`, usd(1_234_567_891) === '1 234,57 USD')

  ok(`obrázek 1000×1000 = 36×36 dlaždic (${tokenyObrazku(1000, 1000)})`, tokenyObrazku(1000, 1000) === 36 * 36)
  ok(`velká fotka se zmenší na 2576 px a nepřekročí 4784 (${tokenyObrazku(4000, 3000)})`, tokenyObrazku(4000, 3000) === 4784)
  ok('nesmyslné rozměry = horní mez', tokenyObrazku(0, 10) === 4784 && tokenyObrazku(Number.NaN, 10) === 4784)

  // Horní mez FOTKY počítá s nejdelší možnou odpovědí (max_tokens =
  // TOKENY_ODPOVEDI.horni) jako PDF — rezervace rozpočtu z ní vychází.
  // PNG i JPEG 1000×1000: vstup 2000 + 1296 = 3296 tokenů, 3296 × 4 + 16 000 × 20 = 333 184 µUSD;
  // nečitelný obrázek: 2000 + 4784 = 6784, 6784 × 4 + 320 000 = 347 136 µUSD.
  const png = new Uint8Array(33)
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0)
  png.set([0, 0, 0x03, 0xe8, 0, 0, 0x03, 0xe8], 16)
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0xe8, 0x03, 0xe8, 0x03,
    0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01])
  const necitelny = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const oPng = odhadDokladu(png, 'image/png')
  const oJpeg = odhadDokladu(jpeg, 'image/jpeg')
  const oNecitelny = odhadDokladu(necitelny, 'image/png')
  ok(`odhad fotky: horní mez = vstup horní + 16 000 tokenů odpovědi (PNG i JPEG 1000×1000 = 333 184 µUSD, nečitelný obrázek = 347 136 µUSD) — naměřeno: ${oPng.horniMikroUsd} (vstup ${oPng.tokenyVstupHorni}) / ${oJpeg.horniMikroUsd} / ${oNecitelny.horniMikroUsd}`,
    TOKENY_ODPOVEDI.horni === 16_000
    && oPng.tokenyVstupHorni === 3296 && oPng.horniMikroUsd === 333_184
    && oPng.horniMikroUsd === cenaZaTokeny(oPng.tokenyVstupHorni, TOKENY_ODPOVEDI.horni)
    && oJpeg.horniMikroUsd === 333_184 && oNecitelny.horniMikroUsd === 347_136
    && oPng.preskocit === null && oJpeg.preskocit === null)

  ok('typ podle obsahu: PDF, PNG, JPEG, WebP, jinak nic',
    typSouboru(PDF1) === 'application/pdf' && typSouboru(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) === 'image/png'
    && typSouboru(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])) === 'image/jpeg' && typSouboru(bajty('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ')) === 'image/webp'
    && typSouboru(bajty('PK\u0003\u0004')) === null)
  ok(`počet stran z /Count (${pocetStranPdf(pdfStran(3))})`, pocetStranPdf(pdfStran(3)) === 3)
  ok('bez /Count se počítají /Type /Page', pocetStranPdf(bajty('%PDF-1.4\n<< /Type /Page >>\n<< /Type /Page >>\n<< /Type /Pages >>\n')) === 2)
  const proud = deflateSync(Buffer.from('2 0 << /Type /Pages /Kids [3 0 R 4 0 R] /Count 7 >>'))
  const zkomprimovane = Buffer.concat([
    Buffer.from('%PDF-1.7\n5 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ' + proud.length + ' >>\nstream\n'),
    proud,
    Buffer.from('\nendstream\nendobj\n%%EOF\n'),
  ])
  await zkus(`počet stran i ze zkomprimovaného proudu objektů (${(() => { try { return pocetStranPdf(new Uint8Array(zkomprimovane)) } catch { return 'výjimka' } })()})`,
    () => pocetStranPdf(new Uint8Array(zkomprimovane)) === 7)
  ok('nečitelné PDF = neznámý počet stran (null)', pocetStranPdf(bajty('%PDF-1.7\nnic\n')) === null)
  ok('odhad dokladu: nezjištěný počet stran → přeskočit s důvodem (cena by nešla omezit)',
    /nejde zjistit/.test(odhadDokladu(bajty('%PDF-1.7\nnic\n'), 'application/pdf').preskocit ?? ''))
  ok('odhad dokladu: 21 stran → přeskočit s důvodem', /21 stran/.test(odhadDokladu(pdfStran(21), 'application/pdf').preskocit ?? ''))

  // „Zip bomba": proud objektů, který se rozbalí přes limit — počet stran se nezjistí, nic se nerozbalí celé.
  const bomba = (rozbalenoBajtu, proudu = 1) => {
    const kusy = [Buffer.from('%PDF-1.7\n')]
    for (let i = 0; i < proudu; i++) {
      const data = deflateSync(Buffer.concat([Buffer.from('2 0 << /Type /Pages /Kids [3 0 R] /Count 7 >>'), Buffer.alloc(rozbalenoBajtu, 0x20)]))
      kusy.push(Buffer.from(`${5 + i} 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream\nendobj\n'))
    }
    kusy.push(Buffer.from('%%EOF\n'))
    return new Uint8Array(Buffer.concat(kusy))
  }
  await zkus('bomba: proud rozbalený přes 4 MB → počet stran nejde zjistit (null)', () => pocetStranPdf(bomba(8 * 1024 * 1024)) === null)
  await zkus('bomba: pět proudů po 3,5 MB (dohromady přes 16 MB) → null', () => pocetStranPdf(bomba(3.5 * 1024 * 1024, 5)) === null)
  await zkus('pod limitem se proud rozbalí a počet stran platí (7)', () => pocetStranPdf(bomba(1024 * 1024)) === 7)

  // Cizí soubor nesmí čtení zablokovat: jeden průchod, žádná regulárka s neomezeným opakováním přes celý soubor.
  const zaplava = (vzor, bajtu) => bajty('%PDF-1.7\n' + vzor.repeat(Math.ceil(bajtu / vzor.length)))
  const cas = (d) => { const t = performance.now(); const v = pocetStranPdf(d); return { v, ms: Math.round(performance.now() - t) } }
  const zavorky = cas(zaplava('<<', 1024 * 1024))
  ok(`soubor plný „<<" (1 MB) se projde rychle (${zavorky.ms} ms, výsledek ${zavorky.v})`, zavorky.ms < 1500 && zavorky.v === null)
  const pages = cas(zaplava('/Type /Pages ', 1024 * 1024))
  ok(`soubor plný „/Type /Pages" bez „>" (1 MB) se projde rychle (${pages.ms} ms, výsledek ${pages.v})`, pages.ms < 1500 && pages.v === null)
  ok('odhad dokladu: 20 stran se ještě čte', odhadDokladu(pdfStran(20), 'application/pdf').preskocit === null)
}

console.log('\n6. Rozpis DPH: stejné pravidlo v TS i v databázi (PRIKLADY_ROZPISU z krok118)')
{
  const scenar = zdroj('supabase/tests/krok118_scenar.sql')
  const blok = scenar.slice(scenar.indexOf('-- PRIKLADY_ROZPISU_ZACATEK'), scenar.indexOf('-- PRIKLADY_ROZPISU_KONEC'))
  const priklady = [...blok.matchAll(/^\s*\('(.*)', (-?\d+), (true|false)\),?\s*$/gm)].map((m) => ({ json: m[1], castka: Number(m[2]), sedi: m[3] === 'true' }))
  ok(`příkladů je 21 (${priklady.length})`, priklady.length === 21)
  const spatne = priklady.filter((p) => rozpisSedi(JSON.parse(p.json), p.castka) !== p.sedi)
  ok(`rozpis DPH: rozpisSedi souhlasí se všemi sdílenými příklady (nesedí ${spatne.length}: ${spatne.map((p) => p.json.slice(0, 40)).join(' ; ')})`,
    priklady.length > 0 && spatne.length === 0)
  ok('příklady pokrývají obě strany (sedí i nesedí)', priklady.some((p) => p.sedi) && priklady.some((p) => !p.sedi))
}

console.log('\n7. AI přes falešný fetch: co odchází, nastavení jako příjem, třídění chyb')
{
  delete process.env.ANTHROPIC_API_KEY
  process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9'
  const FALESNY_KLIC = 'sk-ant-test-falesny-klic'
  const pozadavky = []
  let odpovedet = () => { throw new Error('Zástupce fetch nemá připravenou odpověď') }
  globalThis.fetch = async (url, init) => {
    pozadavky.push({ url: String(url), telo: typeof init?.body === 'string' ? JSON.parse(init.body) : null })
    return odpovedet()
  }

  const js = (kod) => 'data:text/javascript,' + encodeURIComponent(kod)
  const sdk = [
    ['server-only', js('')],
    ['@anthropic-ai/sdk/helpers/zod', import.meta.resolve('@anthropic-ai/sdk/helpers/zod')],
    ['@anthropic-ai/sdk', import.meta.resolve('@anthropic-ai/sdk')],
    ['zod', import.meta.resolve('zod')],
  ]
  const prijemAdresa = adresaModulu('lib/faktury-prijem-ai.ts', sdk)
  const prijemAI = await import(prijemAdresa)
  const znovu = await import(adresaModulu('lib/faktury-precteni-znovu.ts', [...sdk, ['./faktury-prijem-ai.ts', prijemAdresa]]))

  const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a])
  const VYSTUP = {
    typ_dokladu: 'faktura', jistota_typu: 'vysoka',
    dodavatel_nazev: 'Pekárna Novák s.r.o.', dodavatel_ico: ICO_DODAVATELE,
    odberatel_nazev: 'Foodtab s.r.o.', odberatel_ico: ICO_FIRMY,
    cislo_dokladu: 'FV-2026-0815', variabilni_symbol: '20260815',
    platce_dph: true,
    rozpis_dph: [{ sazba_procent: 21, zaklad: 10000, dph: 2100 }],
    celkem_s_dph: 12100, castka_k_uhrade: 12100, mena: 'CZK',
    datum_vystaveni: '2026-09-20', duzp: '2026-09-20', datum_splatnosti: '2026-10-20',
    ucet_dodavatele: UCET, vyzaduje_kontrolu: false, duvody_kontroly: [], upozorneni: [],
  }
  const zpravaModelu = (vystup) => () => new Response(JSON.stringify({
    id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
    content: [{ type: 'text', text: JSON.stringify(vystup) }],
    stop_reason: 'end_turn', stop_sequence: null, stop_details: null,
    usage: { input_tokens: 6000, output_tokens: 3000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  }), { status: 200, headers: { 'content-type': 'application/json' } })
  const chybaHttp = (status, zprava = 'chyba', typ = 'test_error') => () =>
    new Response(JSON.stringify({ type: 'error', error: { type: typ, message: zprava } }), {
      status, headers: { 'content-type': 'application/json', 'x-should-retry': 'false' },
    })

  {
    const r = await znovu.precistZnovuAI({ data: PDF, mime: 'application/pdf' })
    ok('bez klíče → bez_klice a nic neodešlo', r.stav === 'bez_klice' && pozadavky.length === 0)
  }

  process.env.ANTHROPIC_API_KEY = FALESNY_KLIC
  odpovedet = zpravaModelu(VYSTUP)
  const r = await znovu.precistZnovuAI({ data: PDF, mime: 'application/pdf' }, { casovyLimitMs: 30_000 })
  const telo = pozadavky.at(-1)?.telo ?? {}
  ok('požadavek jde na lokální adresu (nikam ven)', /^http:\/\/127\.0\.0\.1:9\/v1\/messages/.test(pozadavky.at(-1)?.url ?? ''))
  ok(`nastavení jako příjem: model ${telo.model}, max_tokens ${telo.max_tokens}, námaha ${telo.output_config?.effort}`,
    telo.model === prijemAI.MODEL && telo.max_tokens === 16000 && telo.output_config?.effort === 'high'
    && znovu.MAX_TOKENU === 16000 && znovu.USILI === 'high')
  const prijemZdroj = zdroj('lib/faktury-prijem-ai.ts')
  ok('příjem má pořád max_tokens 16000 a námahu high (horní mez odhadu s tím počítá)',
    /max_tokens: 16000,/.test(prijemZdroj) && /effort: 'high'/.test(prijemZdroj))
  ok('uzavřený vstup: jen model, limit, výstup, zadání, zpráva; bez thinking',
    JSON.stringify(Object.keys(telo).sort()) === JSON.stringify(['max_tokens', 'messages', 'model', 'output_config', 'system']))
  const obsah = telo.messages?.[0]?.content ?? []
  ok('PDF jako document, pak text bez dat z e-mailu nebo faktury',
    obsah.length === 2 && obsah[0].type === 'document' && obsah[0].source?.data === Buffer.from(PDF).toString('base64')
    && obsah[1].type === 'text' && !/<predmet>|<odesilatel>/.test(obsah[1].text))
  const klice = Object.keys(telo.output_config?.format?.schema?.properties ?? {})
  ok(`schéma má rozpis DPH, celkem s DPH a částku k úhradě (${klice.length} klíčů)`,
    ['rozpis_dph', 'celkem_s_dph', 'castka_k_uhrade', 'platce_dph'].every((k) => klice.includes(k)))
  ok(`výsledek: přečteno, tokeny z usage (${r.stav}, ${r.tokenyVstup}/${r.tokenyVystup})`,
    r.stav === 'ok' && r.tokenyVstup === 6000 && r.tokenyVystup === 3000 && r.verze === 'faktura-znovu-v3')
  if (r.stav === 'ok') {
    const k = await zkontrolovatPrecteni(r.precteni, kontext())
    ok(`přečteno → kontrola → návrh (${k.stav}, ${k.hodnoty.castka_haleru})`, k.stav === 'navrh' && k.hodnoty.castka_haleru === 1210000)
  } else {
    ok('přečteno → kontrola → návrh (AI nevrátila ok)', false)
  }
  const zadani = String(telo.system ?? '')
  ok('zadání: údaj, který na dokladu není, je null BEZ důvodu a kontrolu nežádá (otázky 240, 254)',
    /VŮBEC NENÍ/.test(zadani) && /null BEZ důvodu/.test(zadani) && /prostě není, kontrolu nežádá/.test(zadani)
    && !/když je některý údaj null/.test(zadani))
  ok('zadání: číslo dokladu, dodavatel a částka na faktuře být musí — chybí-li, kontrola s důvodem; nic neslibuje, že údaj doplní člověk (otázky 258, 259)',
    /CO NA FAKTUŘE BÝT MUSÍ: číslo dokladu \(`cislo_dokladu`\),\ndodavatel \(`dodavatel_nazev`\) a částka k úhradě \(`castka_k_uhrade`\)/.test(zadani)
    && /`vyzaduje_kontrolu` true a do `duvody_kontroly` napiš, co chybí/.test(zadani) && !/doplní člověk/.test(zadani))
  // Model podle zadání číslo nenajde a kontrolu NEŽÁDÁ — kontrola to musí chytit sama.
  odpovedet = zpravaModelu({ ...VYSTUP, cislo_dokladu: null, vyzaduje_kontrolu: false, duvody_kontroly: [] })
  const bezCislaAI = await znovu.precistZnovuAI({ data: PDF, mime: 'application/pdf' })
  if (bezCislaAI.stav === 'ok') {
    const k = await zkontrolovatPrecteni(bezCislaAI.precteni, kontext())
    ok(`odpověď modelu bez čísla faktury a bez žádosti o kontrolu → ke kontrole, ne návrh (${k.stav}; ${k.duvody.join(' | ')})`,
      k.stav === 'ke_kontrole' && k.duvody.some((d) => d.includes('nenašel číslo faktury')))
  } else {
    ok('odpověď modelu bez čísla faktury → ke kontrole (AI nevrátila ok)', false)
  }
  odpovedet = zpravaModelu({ ...VYSTUP, dodavatel_ico: null, odberatel_ico: null, odberatel_nazev: null, duzp: null, vyzaduje_kontrolu: true })
  const bezUdaju = await znovu.precistZnovuAI({ data: PDF, mime: 'application/pdf' })
  if (bezUdaju.stav === 'ok') {
    const k = await zkontrolovatPrecteni(bezUdaju.precteni, kontext())
    ok(`AI bez IČO, odběratele a DUZP, holé „žádá kontrolu" → návrh s poznámkou (${k.stav}; ${k.poznamky.join(' | ')})`,
      k.stav === 'navrh' && k.poznamky.some((p) => p.includes('AI žádala kontrolu bez důvodu')))
  } else {
    ok('AI bez IČO, odběratele a DUZP → návrh (AI nevrátila ok)', false)
  }

  // Třídění chyb: stejné odpovědi API → stejná kategorie v příjmu i tady.
  const kategorie = (v) => v.stav === 'chyba' ? (v.docasna ? 'docasna' : 'trvala') : v.stav
  const pripady = [
    ['401 neplatný klíč', chybaHttp(401, 'invalid x-api-key', 'authentication_error')],
    ['403 bez oprávnění', chybaHttp(403, 'no access', 'permission_error')],
    ['400 došel kredit', chybaHttp(400, 'Your credit balance is too low to access the Anthropic API.', 'invalid_request_error')],
    ['429 limit', chybaHttp(429, 'rate limited', 'rate_limit_error')],
    ['500 výpadek', chybaHttp(500, 'boom', 'api_error')],
    ['529 přetížení', chybaHttp(529, 'overloaded', 'overloaded_error')],
    ['408', chybaHttp(408, 'timeout', 'timeout_error')],
    ['400 vadný soubor', chybaHttp(400, 'Could not process PDF', 'invalid_request_error')],
    ['spojení selhalo', () => { throw new TypeError('fetch failed') }],
  ]
  const rozdily = []
  const videne = new Set()
  for (const [popis, odpoved] of pripady) {
    odpovedet = odpoved
    const a = await prijemAI.vytezitDokladAI({ data: PDF, mime: 'application/pdf', predmet: null, odesilatel: null })
    const b = await znovu.precistZnovuAI({ data: PDF, mime: 'application/pdf' })
    videne.add(kategorie(b))
    if (kategorie(a) !== kategorie(b)) rozdily.push(`${popis}: příjem ${kategorie(a)}, znovu ${kategorie(b)}`)
  }
  ok(`třídění chyb shodné s příjmem (rozdíly: ${rozdily.join('; ') || 'žádné'})`, rozdily.length === 0)
  ok(`pokryté kategorie: účet, dočasná i trvalá (${[...videne].join(', ')})`, ['ucet', 'docasna', 'trvala'].every((k) => videne.has(k)))
  delete process.env.ANTHROPIC_API_KEY
}

console.log('\n8. Klíče zápisu výsledku = klíče, které čte public.precteni_zapsat')
{
  const sql = zdroj('supabase/migrations/20261210170000_precteni_znovu.sql')
  const zapsat = sql.slice(sql.indexOf('create function public.precteni_zapsat('), sql.indexOf('create function public.precteni_zastavit('))
  const ctene = new Set([...zapsat.matchAll(/p_vysledek\s*->>?\s*'([a-z_]+)'/g)].map((m) => m[1]))
  const cteneHodnoty = new Set([...zapsat.matchAll(/v_h\s*->>\s*'([a-z_]+)'/g)].map((m) => m[1]))
  const db = falesnaDatabaze({ faktur: 1 })
  await dobehnout(db, falesnaAI(precteno()))
  const zapis = db.zapsano[0] ?? {}
  const klice = Object.keys(zapis).filter((k) => k !== 'faktura')
  const chybi = klice.filter((k) => !ctene.has(k))
  const hodnoty = Object.keys(zapis.hodnoty ?? {})
  const chybiHodnoty = hodnoty.filter((k) => !cteneHodnoty.has(k))
  ok(`zápis návrhu: každý klíč databáze čte (nečte: ${chybi.join(', ') || 'nic'})`, klice.length === 10 && chybi.length === 0)
  ok(`zápis návrhu: každou hodnotu databáze čte (nečte: ${chybiHodnoty.join(', ') || 'nic'})`, hodnoty.length === 14 && chybiHodnoty.length === 0)
  ok('databáze nečte nic, co TS neposílá (kromě důvodu u chyb)', [...ctene].every((k) => klice.includes(k) || k === 'duvod'))
}

console.log(chyb ? `\n${chyb} chyb` : '\nVšechno sedí')
process.exit(chyb ? 1 : 0)
