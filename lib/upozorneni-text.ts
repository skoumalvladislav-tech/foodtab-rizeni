/**
 * Věty k upozorněním.
 *
 * V databázi leží HOLÉ ÚDAJE (`notifications.telo`), věta se skládá až
 * tady — kdyby se ukládala hotová, nešla by později opravit u starých
 * zpráv.
 *
 * ---------------------------------------------------------------------
 * PROČ TO STOJÍ ZVLÁŠŤ
 *
 * Aby na to šlo sáhnout kontrolou. Obrazovka upozornění je serverová
 * komponenta s dotazy do databáze; ověřit její text jinak než
 * přihlášením do ostré aplikace nejde. Tyhle funkce se ověřit dají —
 * a `scripts/upozorneni.test.mjs` navíc hlídá, že je obrazovka opravdu
 * volá.
 *
 * ---------------------------------------------------------------------
 * DVĚ SITUACE, DVA TEXTY
 *
 * Zadání docs/upozorneni-na-prijeti-zadani.md, oddíl 2:
 *
 *   „Přijal a čeká na oprávnění“  → ÚKOL
 *   „Přijal a oprávnění už má“    → INFORMACE
 *
 * „První je úkol, druhé je informace. Nesmí vypadat stejně.“ Proto se
 * liší už nadpisem, ne jen odstavcem pod ním.
 */

import { koruny } from './mzdy.ts'
import { mistoKratce } from './rezervace-misto.ts'
import { popisMistaKonani } from './rezervace-misto-konani.ts'
import { souhrnText } from './rezervace-pobocky.ts'
import { zkratkyPobocek } from './rozpis-desktop.ts'
import { poznamkaMesice } from './zalohy-mesic.ts'

/** Akce v ranním souhrnu (rezervace.souhrn_dne, migrace 20261103100000). */
export type AkceSouhrnu = {
  cas?: string
  nazev?: string
  osob?: number
  prostor?: string
  // Stoly a přání hosta ze zdroje (Choice) a kdo napsal prostor — migrace
  // 20261107100000. Chybí u souhrnu z databáze před ní; místo se pak
  // ukáže jen z `prostor` jako dřív.
  stoly?: string
  prani?: string
  prostor_ze_zdroje?: boolean
  // Místo konání akce mimo pobočku (catering, stanek, jine) a upřesnění —
  // migrace 20261206100000. U akce na pobočce klíč v těle není.
  misto_konani?: string
  misto_konani_text?: string
}

/** Jedna pobočka v ranním souhrnu — holá čísla, věta se skládá tady. */
export type PobockaSouhrnu = {
  pobocka?: string
  slug?: string
  den?: string
  rezervaci?: number
  /** Hosté rezervací I akcí (jako okénko hostů v Rozpisu směn). */
  hostu?: number
  /** Rezervace a akce bez počtu osob — v `hostu` nejsou. */
  bez_poctu?: number
  /** Všechny akce dne; `akce` nese nejvýš prvních 20. */
  akci?: number
  akce?: AkceSouhrnu[]
}

export type TeloUpozorneni = {
  od?: string
  do?: string
  firma?: string
  role?: string | null
  rozsah?: string
  jmeno?: string
  kdo?: string
  ceka?: boolean
  pobocky?: string[]
  // pin.prenastaven
  mel_drive?: boolean
  // dochazka.zapomenuty_odchod
  moje?: boolean
  zamestnanec?: string
  den?: string
  /** zaloha.vyplacena: měsíc, ke kterému záloha patří (YYYY-MM-01, od 1. 12. 2026). */
  mesic?: string
  prichod?: string
  pobocka?: string
  pobocka_slug?: string
  // Kolik zpráv/oznámení za upozorněním stojí (slučování, app.notifikovat).
  // U starších upozornění chybí — bere se jako 1.
  pocet?: number
  // Kdo změnu směny provedl (jméno). Chybí u systémových změn a starších upozornění.
  zmenil?: string
  // ukol.pridelen — id úkolu a jeho termín (YYYY-MM-DDTHH:MM v pásmu pobočky).
  ukol?: string
  termin?: string
  // smena.zmenena — stav PŘED změnou (migrace 20260919120000). U starších
  // upozornění chybí; věta se pak řekne bez „původně“.
  puvodni_den?: string
  puvodni_od?: string
  puvodni_do?: string
  puvodni_pobocka?: string
  // marketing.*
  prispevek?: string
  nazev?: string
  schvaleno?: boolean
  pripominka?: string
  kanal?: string
  pokusy?: number
  duvod?: string
  // checklist.* (app.checklist_telo, 20260923160000) — běh, název šablony,
  // pobočka běhu (pobocka_slug výš), termín; u problému položka.
  beh?: string
  stav?: string
  polozka?: string
  polozka_nazev?: string
  // zaloha.* (20260925140000) — částka v haléřích, id zálohy, provozní den
  // (den výš); u potvrzení jméno příjemce (jmeno výš) a způsob.
  castka_haleru?: number
  zaloha?: string
  jak?: string
  // smena.odmitnuta (20260929100000) — id odmítnuté směny; den/od/do/duvod
  // sdílí pole výš (stejná jména jako u smena.zmenena/marketing). Kdo
  // odmítl, tělo NENESE — notifikaci dostává jen vedoucí pobočky a
  // otevřením přehledu (odkazUpozorneni) se to dozví z tabulky.
  smena?: string
  // rezervace.souhrn_dne — pobočky, které ten člověk vidí (den výš).
  souhrn?: PobockaSouhrnu[]
  // akce.* a rezervace.nova/zmenena/zrusena (20261106100000) — id rezervace,
  // čas začátku na zdi pobočky (HH:MM), počet osob; den, nazev (jen akce),
  // pobocka, pobocka_slug a pocet sdílí pole výš. U akce.zmenena navíc,
  // co se změnilo (den, cas, osob, prostor, menu, nazev, stav, druh) — ne `zmeny`, to má rozpis;
  // u rezervace.zmenena jen druh (z rezervace je akce).
  rezervace_id?: string
  cas?: string
  osob?: number
  co_se_zmenilo?: string[]
  // Akce mimo pobočku (20261206100000): catering, stanek, jine + upřesnění.
  // U akce na pobočce a u rezervace klíč v těle není. Do nadpisu (push)
  // nejde — upřesnění bývá jméno firmy objednatele; jen do věty pod ním.
  misto_konani?: string
  misto_konani_text?: string
  // integrace.vypadek / integrace.obnoveno (20261108100000) — id napojení,
  // oblast a poskytovatel z registru; pobocka, pobocka_slug a duvod (jen
  // u výpadku, `posledni_chyba`) sdílí pole výš.
  pripojeni?: string
  oblast?: string
  poskytovatel?: string
  // rezervace.zmenit_ve_zdroji (20261202100000) — id změny, číslo rezervace
  // v Choice a CO se mění (klíče: datum, od, pocet_osob, jmeno_hosta,
  // telefon, email, zrusit, vzkaz — HODNOTY tělo nenese, jsou až na
  // stránce změny). rezervace_id, den, cas, osob, pobocka, pobocka_slug
  // a poskytovatel sdílí pole výš.
  zmena_id?: string
  cislo?: string
  co_zmenit?: string[]
}

/**
 * Kam vede „Otevřít checklist" u checklist.* upozornění: na POBOČKU BĚHU
 * (ne na rozsah, ve kterém člověk upozornění zrovna čte) a u problému
 * rovnou na položku.
 */
export function odkazNaChecklist(rozsah: string, telo: TeloUpozorneni): string | null {
  if (!telo.beh) return null
  const kde = telo.pobocka_slug || rozsah
  const polozka = telo.polozka ? `/polozka/${telo.polozka}` : ''
  return `/${kde}/ukoly/checklisty/${telo.beh}${polozka}`
}

/**
 * Vyžaduje tenhle druh výslovné potvrzení (ne jen otevření stránky)?
 *
 * Jediné místo, kde je tohle rozhodnuté — stejný důvod jako
 * u app.doruci_se v databázi: pravidlo opsané na dvou místech se
 * jednou rozejde. Jen zmenena/zrusena, ne nova/odebrana — zadání mluví
 * o změně toho, co si člověk už naplánoval, ne o nové/odebrané směně.
 * Viz supabase/migrations/20260917010000_potvrzeni_zmeny_smeny.sql.
 */
export function vyzadujePotvrzeni(druh: string): boolean {
  return druh === 'smena.zmenena' || druh === 'smena.zrusena'
}

/**
 * „Původně → nově“ u změněné směny.
 *
 * Vrací `null`, když upozornění nenese původní stav (starší, z doby před
 * migrací 20260919120000) — obrazovka pak ukáže jen nový čas a nic
 * nevymýšlí. Den se do věty píše jen tehdy, když se změnil; jinak by
 * „út 22. 9. 08:00–16:00 → út 22. 9. 10:00–18:00“ jen zdržovalo.
 */
export function zmenaSmeny(telo: TeloUpozorneni): { puvodne: string; nove: string } | null {
  if (!telo.puvodni_od || !telo.puvodni_do || !telo.od || !telo.do) return null
  const jinyDen = Boolean(telo.puvodni_den && telo.den && telo.puvodni_den !== telo.den)
  const predDnem = (iso?: string) => (jinyDen && iso ? `${denZkraceny(iso)} ` : '')
  return {
    puvodne: `${predDnem(telo.puvodni_den)}${telo.puvodni_od}–${telo.puvodni_do}`,
    nove: `${predDnem(telo.den)}${telo.od}–${telo.do}`,
  }
}

/**
 * Kam vede „Zobrazit“ u upozornění na směnu: do rozpisu, rovnou na
 * detail té směny. Bez `shift_id` (starší upozornění, odebraná směna)
 * vede jen na správný den.
 *
 * `moje` je pohled zaměstnance — příjemce upozornění je vždy někdo, kdo
 * má záznam zaměstnance, takže ho má.
 */
export function odkazNaSmenu(rozsah: string, telo: TeloUpozorneni, shiftId?: string | null): string {
  const q = new URLSearchParams({ pohled: 'moje' })
  if (telo.den) q.set('den', telo.den)
  if (shiftId) q.set('smena', shiftId)
  return `/${rozsah}/smeny?${q.toString()}`
}

/** Nadpis podle druhu. Neznámý druh se nezamlčí — ať je vidět, že přišel. */
export function nadpisUpozorneni(
  druh: string,
  telo: TeloUpozorneni,
  obdobi: (od?: string, doKdy?: string) => string,
): string {
  switch (druh) {
    case 'rozpis.vydan':
      return `Rozpis ${obdobi(telo.od, telo.do)}`
    case 'opravneni.prideleno':
      return 'Máte přidělené oprávnění'
    case 'pozvanka.prijata':
      return telo.ceka
        ? `${telo.jmeno ?? 'Někdo'} přijal pozvánku a čeká na oprávnění`
        : `${telo.jmeno ?? 'Někdo'} přijal pozvánku`
    /*
      Zapomenutý odchod. Svému a cizímu se říká jinak: „chybí VÁM“ je
      výzva, „Láďa NEMÁ“ je hlášení. Kdyby se to řeklo stejně, vedoucí
      by hledal svůj chybějící odchod.
    */
    case 'dochazka.zapomenuty_odchod':
      return telo.moje
        ? `Chybí vám odchod z ${denCesky(telo.den)}`
        : `${telo.jmeno ?? 'Někdo'} nemá odchod z ${denCesky(telo.den)}`
    /*
      PIN. Zpráva je krátká schválně a PIN v ní NENÍ — v databázi je
      jen otisk a upozornění by z něj udělalo čitelné uložení.

      Chodí jen tehdy, když PIN přenastavil někdo jiný. Bez téhle
      zprávy by šlo cizí PIN přenastavit a tiše používat, a přesně
      tomu se celé řešení vyhýbá.
    */
    case 'pin.prenastaven':
      return telo.mel_drive ? 'Váš PIN byl přenastaven' : 'Máte nový PIN ke kiosku'
    case 'smena.nova':
      return `Máte novou směnu ${denCesky(telo.den)}`
    case 'smena.zmenena':
      return `Změnila se vám směna ${denCesky(telo.den)}`
    case 'smena.odebrana':
      return `Odebrali vám směnu ${denCesky(telo.den)}`
    case 'smena.zrusena':
      return `Zrušili vám směnu ${denCesky(telo.den)}`
    /*
      ODMÍTNUTÍ (29. 9. 2026, migrace 20260929100000). Jde jen vedoucímu
      pobočky té směny, nikdy tomu, kdo odmítl. Tělo nenese jméno toho,
      kdo odmítl (app.notifikovat u odmitnout_smenu ho neposílá) — nadpis
      proto mluví o SMĚNĚ, ne o člověku; kdo je popisSmenaOdmitnuta níž.
    */
    case 'smena.odmitnuta':
      return `Odmítnutá směna ${denCesky(telo.den)}`
    case 'ukol.pridelen':
      return telo.nazev ? `Nový úkol: ${telo.nazev}` : 'Máte nový úkol'
    case 'oznameni.nova':
      return pocetUpozorneni(telo) > 1
        ? `${pocetUpozorneni(telo)} ${slovoPodleCisla(pocetUpozorneni(telo), 'nové oznámení', 'nová oznámení', 'nových oznámení')} na nástěnce`
        : 'Nové oznámení na nástěnce'
    case 'vzkaz.novy':
      return pocetUpozorneni(telo) > 1
        ? `${pocetUpozorneni(telo)} ${slovoPodleCisla(pocetUpozorneni(telo), 'nová zpráva', 'nové zprávy', 'nových zpráv')} v rozhovorech`
        : 'Nová zpráva v rozhovoru'
    /*
      MARKETING. Zadání, oddíl 14: notifikace při žádosti o schválení,
      vrácení, schválení a selhání publikace.

      Nadpis říká, CO SE STALO, ne co je to za druh zprávy. „Čeká na
      vaše odklepnutí" je výzva; „Marketing — žádost" by byl štítek,
      ze kterého člověk nepozná, jestli má něco udělat.
    */
    case 'marketing.zadost':
      return `${telo.nazev || 'Příspěvek'} čeká na vaše odklepnutí`
    case 'marketing.rozhodnuto':
      return telo.schvaleno
        ? `${telo.nazev || 'Příspěvek'} je schválený`
        : `${telo.nazev || 'Příspěvek'} vám vrátili`
    /*
      Selhání se říká nahlas a bez obalu. „Nevyšlo" by znělo jako
      drobnost — přitom to znamená, že příspěvek na síti NENÍ a bez
      člověka tam nebude.
    */
    case 'marketing.publikace_selhala':
      return `${telo.nazev || 'Příspěvek'} se nepodařilo zveřejnit`
    /*
      CHECKLISTY (23. 9.). Nadpis říká, co se stalo a co se od člověka
      čeká; název checklistu je z šablony (psal ho vedoucí), text položek
      a důvody v upozornění nejsou.
    */
    case 'checklist.prideleno':
      return `Máte přidělený checklist: ${telo.nazev || 'checklist'}`
    case 'checklist.blizi_se_termin':
      return `${telo.nazev || 'Checklist'}: blíží se termín`
    case 'checklist.po_terminu':
      return `${telo.nazev || 'Checklist'} je po termínu`
    case 'checklist.dokonceno':
      return telo.stav === 'completed_with_issues'
        ? `${telo.nazev || 'Checklist'} skončil s výhradami`
        : `${telo.nazev || 'Checklist'} je dokončený`
    case 'checklist.vyzaduje_kontrolu':
      return `${telo.nazev || 'Checklist'} čeká na vaše potvrzení`
    case 'checklist.problem':
      return `Problém v checklistu ${telo.nazev || ''}: ${telo.polozka_nazev || 'položka'} nejde splnit`.replace('  ', ' ')
    /*
      ZÁLOHY (25. 9. 2026). Nadpis NENESE ČÁSTKU ANI JMÉNO: skládá se
      z něj i push, který jde přes cizí službu (Google, Apple, Mozilla)
      a ukáže se na zamčené obrazovce (lib/komunikace/push-zprava.ts).
      Částka a jméno jsou až ve větě pod nadpisem (popisZalohy) — tu
      vidí jen přihlášený v aplikaci.
    */
    case 'zaloha.vyplacena':
      return 'Máte zálohu k potvrzení'
    case 'zaloha.potvrzena':
      return 'Záloha je potvrzená'
    case 'zaloha.potvrzena_za_vas':
      return 'Majitel za vás potvrdil převzetí zálohy'
    /*
      RANNÍ SOUHRN REZERVACÍ (27. 10. 2026). Nadpis jde i do push, takže
      nese jen ČÍSLA a ČASY akcí — název akce může obsahovat jméno hosta
      („Svatba Novákových“) a na zamčenou obrazovku přes cizí službu nepatří.
      Názvy a prostory jsou až ve výpisu pod nadpisem (popisSouhrnuDne).
    */
    case 'rezervace.souhrn_dne':
      return nadpisSouhrnuDne(telo)
    /*
      AKCE A REZERVACE (2. 11. 2026). Stejně jako u souhrnu: nadpis jde do
      push, takže nese jen den, čas, počet osob a pobočku. Název akce ani
      jméno hosta ne — název je až ve větě pod nadpisem (popisRezervace).
    */
    case 'akce.nova':
      return `Nová akce${kdeAKdyRezervace(telo)}`
    case 'akce.zmenena':
      return `Změna akce${kdeAKdyRezervace(telo)}`
    case 'akce.zrusena':
      return `Zrušená akce${kdeAKdyRezervace(telo)}`
    case 'rezervace.nova': {
      const n = pocetUpozorneni(telo)
      if (n > 1) {
        const kde = telo.pobocka?.trim() ? ` — ${telo.pobocka.trim()}` : ''
        return `${n} ${slovoPodleCisla(n, 'nová rezervace', 'nové rezervace', 'nových rezervací')}${kde}`
      }
      return `Nová rezervace${kdeAKdyRezervace(telo)}`
    }
    case 'rezervace.zmenena':
      return `Změna rezervace${kdeAKdyRezervace(telo)}`
    case 'rezervace.zrusena':
      return `Zrušená rezervace${kdeAKdyRezervace(telo)}`
    /*
      ZMĚNA V CHOICE (30. 11. 2026, migrace 20261202100000). Úkol pro
      obsluhu u tabletu. Nadpis jde do push, takže jen číslo rezervace
      v Choice (podle něj ji na tabletu najde), den, čas, osoby a pobočka —
      jméno hosta, nový čas ani kontakt ne. Co se mění, je ve větě pod
      nadpisem; hodnoty až na stránce změny.
    */
    case 'rezervace.zmenit_ve_zdroji':
      return nadpisZmenyVeZdroji(telo)
    /*
      VÝPADEK NAPOJENÍ (7. 11. 2026, migrace 20261108100000). Choice 3. 11.
      odmítl přístup a čtyři dny se nenačetla jediná rezervace, aniž by
      o tom kdo věděl. Nadpis jde do push: jen kdo a kde, důvod je až
      ve větě pod ním (popisNapojeni).
    */
    case 'integrace.vypadek':
      return `${jmenoNapojeni(telo)} nenačítá ${coNapojeniNacita(telo)}${pobockaZaPomlckou(telo)}`
    case 'integrace.obnoveno':
      return `${jmenoNapojeni(telo)} zase načítá ${coNapojeniNacita(telo)}${pobockaZaPomlckou(telo)}`
    default:
      return 'Upozornění'
  }
}

/* ---------------------------------------------------------------------
 * Výpadek napojení (integrace.vypadek, integrace.obnoveno)
 * ------------------------------------------------------------------ */

// Jméno poskytovatele z klíče v registru; neznámý klíč se nevypíše
// (do push nemá jít, co tělo přineslo, bez kontroly).
const JMENA_NAPOJENI: Record<string, string> = { choice: 'Choice' }
const CO_NACITA: Record<string, string> = { rezervace: 'rezervace' }

function jmenoNapojeni(telo: TeloUpozorneni): string {
  return (typeof telo.poskytovatel === 'string' && JMENA_NAPOJENI[telo.poskytovatel]) || 'Napojení'
}

function coNapojeniNacita(telo: TeloUpozorneni): string {
  return (typeof telo.oblast === 'string' && CO_NACITA[telo.oblast]) || 'data'
}

function pobockaZaPomlckou(telo: TeloUpozorneni): string {
  return typeof telo.pobocka === 'string' && telo.pobocka.trim() ? ` — ${telo.pobocka.trim()}` : ''
}

/**
 * Věta pod nadpisem u výpadku a obnovení napojení — jen v aplikaci.
 *
 *   výpadek   „Nové a změněné rezervace teď do Foodtabu nechodí.“ + důvod
 *             z napojení (co se stalo a co Foodtab udělá sám, píše ho
 *             náš kód — lib/rezervace-choice.ts, chybaBehu)
 *   obnovení  „Rezervace se zase načítají.“
 */
export function popisNapojeni(druh: string, telo: TeloUpozorneni): string {
  const co = coNapojeniNacita(telo)
  const Co = co.charAt(0).toUpperCase() + co.slice(1)
  if (druh === 'integrace.obnoveno') return `${Co} se zase načítají.`
  if (druh !== 'integrace.vypadek') return ''
  const duvod = typeof telo.duvod === 'string' ? telo.duvod.trim() : ''
  return [`Nové a změněné ${co} teď do Foodtabu nechodí.`, duvod].filter(Boolean).join(' ')
}

/** Upozornění na výpadek nebo obnovení napojení (odkaz „Otevřít napojení“). */
export function jeUpozorneniNapojeni(druh: string): boolean {
  return druh === 'integrace.vypadek' || druh === 'integrace.obnoveno'
}

/**
 * „ so 14. 11. 18:00 (30 os.) — Bernard Bar Tábor“ — za druh do nadpisu
 * u akce a rezervace. Co v těle chybí nebo nemá tvar, se vynechá.
 */
function kdeAKdyRezervace(telo: TeloUpozorneni): string {
  const den = typeof telo.den === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(telo.den) ? denZkraceny(telo.den) : ''
  const cas = typeof telo.cas === 'string' && /^\d{2}:\d{2}$/.test(telo.cas) ? telo.cas : ''
  const osob = pocetZTela(telo.osob)
  const kdy = [den, cas].filter(Boolean).join(' ')
  const kolik = osob > 0 ? `(${osob} os.)` : ''
  const kde = telo.pobocka?.trim() ? `— ${telo.pobocka.trim()}` : ''
  const cele = [kdy, kolik, kde].filter(Boolean).join(' ')
  return cele ? ` ${cele}` : ''
}

const CO_SE_ZMENILO: Record<string, string> = {
  den: 'den',
  cas: 'čas',
  osob: 'počet osob',
  prostor: 'prostor',
  misto: 'místo konání',
  menu: 'menu',
  nazev: 'název',
  stav: 'stav',
}

// Změna druhu (spoušť ji posílá jako jedinou změnu) — věta podle toho,
// komu jde: kuchyni (akce) „z akce je rezervace“, vybraným na rezervace
// „z rezervace je akce“.
const ZMENA_DRUHU: Record<string, string> = {
  'akce.zmenena': 'z akce je rezervace',
  'rezervace.zmenena': 'z rezervace je akce',
}

/**
 * Věta pod nadpisem u akce a rezervace — jen v aplikaci, takže smí nést
 * název akce. Jméno hosta nenese ani tady (tělo ho nemá); kdo chce víc,
 * klepne na detail.
 *
 *   akce               „Firemní večírek“
 *   akce mimo pobočku  „Firemní večírek · Catering: Firma ABC“
 *   akce.zmenena       „Firemní večírek. Změna: den a počet osob.“
 *                      (ne „Změnil se …“ — „změnil se menu“ by byla chyba)
 *   rezervace.zmenena  „Změna: z rezervace je akce.“
 *   sloučené nové      „Z rezervačního systému. Poslední: so 14. 11. 19:00 (4 os.)“
 */
export function popisRezervace(druh: string, telo: TeloUpozorneni): string {
  if (druh === 'rezervace.nova' && pocetUpozorneni(telo) > 1) {
    const posledni = kdeAKdyRezervace({ den: telo.den, cas: telo.cas, osob: telo.osob }).trim()
    return posledni ? `Z rezervačního systému. Poslední: ${posledni}` : 'Z rezervačního systému.'
  }
  if (druh === 'rezervace.zmenena') return coSeZmenilo(druh, telo)
  if (!druh.startsWith('akce.')) return ''

  const nazev = telo.nazev?.trim() ? telo.nazev.trim() : ''
  const misto = popisMistaKonani({ druh: 'akce', misto_konani: telo.misto_konani, misto_konani_text: telo.misto_konani_text })
  const hlava = [nazev, misto].filter(Boolean).join(' · ')
  if (druh !== 'akce.zmenena') return hlava

  return [hlava ? `${hlava}.` : '', coSeZmenilo(druh, telo)].filter(Boolean).join(' ')
}

/** „Změna: den a počet osob.“ — neznámá změna se vynechá, nic se nevymýšlí. */
function coSeZmenilo(druh: string, telo: TeloUpozorneni): string {
  const zmeny = (Array.isArray(telo.co_se_zmenilo) ? telo.co_se_zmenilo : [])
    .map((z) => (z === 'druh' ? ZMENA_DRUHU[druh] : CO_SE_ZMENILO[z]))
    .filter(Boolean)
  if (zmeny.length === 0) return ''
  if (zmeny.length === 1) return `Změna: ${zmeny[0]}.`
  return `Změna: ${zmeny.slice(0, -1).join(', ')} a ${zmeny[zmeny.length - 1]}.`
}

/* ---------------------------------------------------------------------
 * Změna, kterou má obsluha udělat v Choice (rezervace.zmenit_ve_zdroji)
 * ------------------------------------------------------------------ */

/** Co se v rezervačním systému mění — slova pro obsluhu. */
export const CO_ZMENIT_VE_ZDROJI: Record<string, string> = {
  datum: 'datum',
  od: 'čas',
  pocet_osob: 'počet osob',
  jmeno_hosta: 'jméno',
  telefon: 'telefon',
  email: 'e-mail',
  zrusit: 'zrušit',
  vzkaz: 'vzkaz',
}

/** Upozornění „změňte rezervaci v Choice“ (odkaz na stránku změny). */
export function jeZmenaVeZdroji(druh: string): boolean {
  return druh === 'rezervace.zmenit_ve_zdroji'
}

/** Jméno rezervačního systému do věty: „v Choice“, jinak „v rezervačním systému“. */
export function vZdroji(poskytovatel: unknown): string {
  const jmeno = typeof poskytovatel === 'string' ? JMENA_NAPOJENI[poskytovatel] : undefined
  return jmeno ? `v ${jmeno}` : 'v rezervačním systému'
}

// Číslo rezervace ve zdroji — jen „bezpečné“ znaky (jde do push).
function cisloZTela(x: unknown): string {
  return typeof x === 'string' && /^[0-9A-Za-z#./ -]{1,40}$/.test(x.trim()) ? x.trim() : ''
}

function coZmenit(telo: TeloUpozorneni): string[] {
  return (Array.isArray(telo.co_zmenit) ? telo.co_zmenit : []).filter(
    (k): k is string => typeof k === 'string' && k in CO_ZMENIT_VE_ZDROJI,
  )
}

/**
 * Nadpis (i do push):
 *
 *   „Změnit v Choice: rezervace č. 1401, čt 14. 5. 18:00 (4 os.) — Černá Perla“
 *   „Zrušit v Choice: rezervace č. 1407, …“
 */
export function nadpisZmenyVeZdroji(telo: TeloUpozorneni): string {
  const co = coZmenit(telo).includes('zrusit') ? 'Zrušit' : 'Změnit'
  const cislo = cisloZTela(telo.cislo)
  const kdy = kdeAKdyRezervace(telo)
  const ktera = cislo ? ` č. ${cislo}${kdy ? ',' : ''}` : ''
  return `${co} ${vZdroji(telo.poskytovatel)}: rezervace${ktera}${kdy}`
}

/**
 * Věta pod nadpisem — jen v aplikaci, ale ani tady bez hodnot (ty jsou
 * až na stránce změny, kde se ověří, kdo je smí vidět):
 *
 *   „Změnit: čas a počet osob. Na stránce uvidíte jak.“
 *   „Zrušit rezervaci. Je k tomu vzkaz.“
 *   „Vzkaz k rezervaci — co udělat, je v něm.“
 */
export function popisZmenyVeZdroji(telo: TeloUpozorneni): string {
  const klice = coZmenit(telo)
  const vzkaz = klice.includes('vzkaz')
  if (klice.includes('zrusit')) return vzkaz ? 'Zrušit rezervaci. Je k tomu vzkaz.' : 'Zrušit rezervaci.'
  const zmeny = klice.filter((k) => k !== 'vzkaz').map((k) => CO_ZMENIT_VE_ZDROJI[k])
  if (zmeny.length === 0) return vzkaz ? 'Vzkaz k rezervaci — co udělat, je v něm.' : ''
  const seznam = zmeny.length === 1 ? zmeny[0] : `${zmeny.slice(0, -1).join(', ')} a ${zmeny[zmeny.length - 1]}`
  return `Změnit: ${seznam}.${vzkaz ? ' Je k tomu vzkaz.' : ''} Na stránce uvidíte jak.`
}

/** Upozornění k jedné akci či rezervaci (ne ranní souhrn): věta a odkaz na detail. */
export function jeUpozorneniKRezervaci(druh: string): boolean {
  return druh.startsWith('akce.') || druh === 'rezervace.nova' || druh === 'rezervace.zmenena' || druh === 'rezervace.zrusena'
}

/** Nezáporné celé číslo z těla; cokoli jiného je 0. */
function pocetZTela(x: unknown): number {
  const n = Number(x)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/**
 * Jedna pobočka do nadpisu. Hosté jsou CELKEM (rezervace i akce) — stejné
 * číslo jako okénko hostů v Rozpisu směn; u akce se proto řekne „celkem“,
 * ať se 76 neplete s 12 rezervacemi:
 *
 *   „4 rezervace, 15 hostů“
 *   „12 rezervací + akce 18:00 (30 os.), celkem 76 hostů“
 *   „akce 19:30 (8 os.)“
 *
 * Akce jen časem a počtem osob (nadpis jde do push). Víc než tři akce se
 * jen spočítají, ať se nadpis vejde na displej telefonu.
 */
function vetaPobockySouhrnu(p: PobockaSouhrnu): string {
  const rez = pocetZTela(p.rezervaci)
  const akci = pocetZTela(p.akci)
  const hoste = pocetZTela(p.hostu)
  if (rez === 0 && akci === 0) return 'nic v plánu'

  const rezervace = rez > 0 ? `${rez} ${slovoPodleCisla(rez, 'rezervace', 'rezervace', 'rezervací')}` : ''
  const hosteText = hoste > 0 ? `${hoste} ${slovoPodleCisla(hoste, 'host', 'hosté', 'hostů')}` : ''
  if (akci === 0) return [rezervace, hosteText].filter(Boolean).join(', ')

  const casy = (p.akce ?? [])
    .filter((a) => typeof a.cas === 'string' && a.cas !== '')
    .map((a) => (pocetZTela(a.osob) > 0 ? `${a.cas} (${pocetZTela(a.osob)} os.)` : String(a.cas)))
  const akce =
    akci <= 3 && casy.length === akci
      ? `${akci === 1 ? 'akce' : `${akci} akce`} ${casy.join(', ')}`
      : `${akci} ${slovoPodleCisla(akci, 'akce', 'akce', 'akcí')}`
  if (!rezervace) return akce
  return hosteText ? `${rezervace} + ${akce}, celkem ${hosteText}` : `${rezervace} + ${akce}`
}

/**
 * Nadpis ranního souhrnu:
 *
 *   jedna pobočka   „Dnes: 12 rezervací + akce 18:00 (30 os.), celkem 76 hostů“
 *   víc poboček     „Dnes BBT: 12 rezervací, 46 hostů · RČP: nic v plánu“
 *
 * Zkratky ze stejné funkce jako Rozpis směn a kalendář rezervací
 * (zkratkyPobocek), ať je BBT všude BBT.
 */
export function nadpisSouhrnuDne(telo: TeloUpozorneni): string {
  const pobocky = Array.isArray(telo.souhrn) ? telo.souhrn : []
  if (pobocky.length === 0) return 'Dnešní rezervace'
  if (pobocky.length === 1) return `Dnes: ${vetaPobockySouhrnu(pobocky[0])}`

  const zkratky = zkratkyPobocek(pobocky.map((p) => p.pobocka ?? ''))
  const casti = pobocky.map((p) => {
    const nazev = p.pobocka ?? ''
    return `${zkratky.get(nazev) || nazev || 'Pobočka'}: ${vetaPobockySouhrnu(p)}`
  })
  return `Dnes ${casti.join(' · ')}`
}

export type RadekSouhrnuDne = {
  /** Celý název pobočky. */
  pobocka: string
  /** „12 rezervací · 1 akce · 76 hostů + 2 bez počtu“ — souhrnText z kalendáře. */
  pocty: string
  /** „18:00 Firemní večírek · 30 os. · Salonek“ */
  akce: string[]
}

/**
 * Výpis pod nadpisem (jen v aplikaci — vidí ho přihlášený, který má na
 * té pobočce rezervace): po pobočkách počty a akce i s názvem a prostorem.
 * Počty říká stejná věta jako kalendář rezervací (souhrnText).
 */
export function popisSouhrnuDne(telo: TeloUpozorneni): RadekSouhrnuDne[] {
  const pobocky = Array.isArray(telo.souhrn) ? telo.souhrn : []
  return pobocky.map((p) => {
    const akci = pocetZTela(p.akci)
    const pocty = souhrnText({
      rezervaci: pocetZTela(p.rezervaci),
      akci,
      hostu: pocetZTela(p.hostu),
      bezPoctu: pocetZTela(p.bez_poctu),
      zrusenych: 0,
    })

    const akce = (p.akce ?? []).map((a) =>
      [
        [a.cas, a.nazev?.trim() || 'Akce'].filter(Boolean).join(' '),
        pocetZTela(a.osob) > 0 ? `${pocetZTela(a.osob)} os.` : null,
        // Akce mimo pobočku (20261206100000) — týmž popisem jako kalendář a tisk.
        popisMistaKonani({
          druh: 'akce',
          misto_konani: typeof a.misto_konani === 'string' ? a.misto_konani : null,
          misto_konani_text: typeof a.misto_konani_text === 'string' ? a.misto_konani_text : null,
        }) || null,
        // Stejně jako kalendář (lib/rezervace-misto.ts): u akce z Choice
        // stoly, ne přání hosta, které se do prostoru doplnilo kdysi
        // (kontrola kódu 4. 11., 4. kolo).
        mistoKratce({
          prostor: typeof a.prostor === 'string' ? a.prostor : '',
          misto_zdroje: typeof a.stoly === 'string' ? a.stoly : '',
          prani_zdroje: typeof a.prani === 'string' ? a.prani : '',
          prostor_ze_zdroje: typeof a.prostor_ze_zdroje === 'boolean' ? a.prostor_ze_zdroje : null,
          druh: 'akce',
        }).join(' · ') || null,
      ]
        .filter(Boolean)
        .join(' · '),
    )
    const zbyva = akci - akce.length
    if (zbyva > 0) akce.push(`… a ${zbyva} ${slovoPodleCisla(zbyva, 'další', 'další', 'dalších')} v kalendáři`)

    return { pobocka: p.pobocka?.trim() || 'Pobočka', pocty, akce }
  })
}

/** Kolik zpráv za upozorněním stojí; bez údaje 1. */
export function pocetUpozorneni(telo: TeloUpozorneni): number {
  const n = Number(telo.pocet)
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1
}

/**
 * České skloňování podle počtu: 1 zpráva, 2–4 zprávy, 5 a víc zpráv (a 0).
 * Jedno místo, ať se „3 zpráv“ neobjeví v jedné obrazovce a „3 zprávy“
 * v jiné.
 */
export function slovoPodleCisla(n: number, jedno: string, dve: string, pet: string): string {
  const cele = Math.abs(Math.trunc(n))
  if (cele === 1) return jedno
  if (cele >= 2 && cele <= 4) return dve
  return pet
}

/**
 * Souhrn, který se pošle místo dávky pípnutí po příchodu do práce:
 * „Čekají na vás 3 zprávy“. Bez obsahu — text zprávy se nikdy nenosí
 * do notifikace (ani na zamčenou obrazovku).
 */
export function souhrnCekajicich(pocet: number): string {
  const n = Math.max(1, Math.floor(pocet))
  if (n === 1) return 'Čeká na vás 1 zpráva'
  return `Čekají na vás ${n} ${slovoPodleCisla(n, 'zpráva', 'zprávy', 'zpráv')}`
}

/**
 * Karta změny směny (zadání Provozního centra):
 *
 *   ZMĚNA SMĚNY
 *   Úterý 22. 9.
 *   Původně  18:00–22:00
 *   Nově     16:00–22:00
 *   Změnil: vedoucí provozu
 *
 * Skládá se výhradně z holých údajů v `telo`. Notifikaci NEVYTVÁŘÍ UI Směn
 * — ta vzniká z události v databázi (app.upozornit_smenu → app.notifikovat).
 * Vrací `null`, když upozornění nenese původní stav (starší z doby před
 * migrací 20260919120000): karta se pak nezobrazí a nic se nevymýšlí.
 */
export type KartaZmenySmeny = {
  nadpis: 'ZMĚNA SMĚNY'
  den: string
  puvodne: string
  nove: string
  zmenil: string | null
}

export function kartaZmenySmeny(telo: TeloUpozorneni): KartaZmenySmeny | null {
  const z = zmenaSmeny(telo)
  if (!z || !telo.den) return null
  const den = denCesky(telo.den)
  return {
    nadpis: 'ZMĚNA SMĚNY',
    den: den.charAt(0).toUpperCase() + den.slice(1),
    puvodne: z.puvodne,
    nove: z.nove,
    zmenil: telo.zmenil?.trim() ? telo.zmenil.trim() : null,
  }
}

/** Priorita upozornění. `low` = tichý záznam bez odznaku a bez push. */
export type PrioritaUpozorneni = 'low' | 'normal' | 'important' | 'urgent'

export const POPIS_PRIORITY: Record<PrioritaUpozorneni, string> = {
  low: 'Nízká',
  normal: 'Běžná',
  important: 'Důležitá',
  urgent: 'Naléhavá',
}

/** Neznámá hodnota z databáze se bere jako běžná — upozornění nezmizí kvůli překlepu. */
export function prioritaUpozorneni(hodnota: unknown): PrioritaUpozorneni {
  return hodnota === 'low' || hodnota === 'important' || hodnota === 'urgent' ? hodnota : 'normal'
}

/** Počítá se upozornění do odznaku u zvonečku? Tichá (low) ne. */
export function pocitaSeDoOdznaku(priorita: unknown): boolean {
  return prioritaUpozorneni(priorita) !== 'low'
}

/**
 * Věta pod nadpisem u zapomenutého odchodu.
 *
 * ŽÁDNÁ MZDA, SAZBA ANI ČÁSTKA. Chybějící odchod je provozní věc, ne
 * mzdová — a ta věta o nezapočítaných hodinách mluví o hodinách,
 * ne o penězích.
 */
export function popisZapomenuteho(telo: TeloUpozorneni): string {
  const prichod = telo.prichod ? `Příchod v ${telo.prichod}.` : ''
  const pobocka = telo.pobocka ? ` ${telo.pobocka}.` : ''

  if (telo.moje) {
    return `${prichod}${pobocka} Dokud odchod nedoplníte, směna se nezapočítá do odpracovaných hodin.`.trim()
  }
  return `${prichod}${pobocka}`.trim()
}

/** Jak se záloha potvrdila — do věty „potvrzeno …". */
const ZPUSOB_POTVRZENI: Record<string, string> = {
  pin: 'PINem na tabletu',
  telefon: 'v telefonu',
  majitel: 'majitelem',
}

/**
 * Věta pod nadpisem u záloh. Částka a jméno jsou TADY, ne v nadpisu
 * (nadpis jde i do push — viz nadpisUpozorneni).
 *
 *   vyplacena        příjemci: kolik, kdy a kde to potvrdit
 *   potvrzena        vydávajícímu: kdo, kolik a jak
 *   potvrzena_za_vas příjemci, za kterého potvrdil majitel: ať se ozve,
 *                    kdyby hotovost nedostal
 */
export function popisZalohy(druh: string, telo: TeloUpozorneni): string {
  const castka =
    typeof telo.castka_haleru === 'number' ? koruny(telo.castka_haleru) : 'Záloha'
  const kdy = telo.den ? ` (${denCesky(telo.den)})` : ''

  if (druh === 'zaloha.vyplacena') {
    // Záloha k jinému měsíci, než kdy se vyplatila (1. 12. 2026): ať
    // zaměstnance nepřekvapí, že ji v Mém účtu najde jinde.
    const zaMesic =
      telo.den && telo.mesic ? poznamkaMesice({ business_date: telo.den, mesic: telo.mesic }) : null
    return `${castka}${kdy}.${zaMesic ? ` ${zaMesic}` : ''} Potvrďte v Docházce, že ji máte v ruce. Pokud jste ji už potvrdili PINem na tabletu, nemusíte nic dělat.`
  }
  if (druh === 'zaloha.potvrzena') {
    const kdo = telo.jmeno?.trim() || 'Zaměstnanec'
    const jak = telo.jak && ZPUSOB_POTVRZENI[telo.jak] ? `, potvrzeno ${ZPUSOB_POTVRZENI[telo.jak]}` : ''
    return `${kdo}: ${castka}${kdy}${jak}.`
  }
  if (druh === 'zaloha.potvrzena_za_vas') {
    return `${castka}${kdy}. Pokud jste ji nedostali, ozvěte se vedení.`
  }
  return ''
}

/**
 * Věta pod nadpisem u odmítnuté směny (29. 9. 2026): čas a povinný důvod.
 * Kdo odmítl, se sem NEPÍŠE — tělo to nenese (viz nadpisUpozorneni).
 * Vedoucí se to dozví po otevření přehledu (odkaz níž vede na Potvrzení
 * směn), kde je u řádku i jméno.
 */
export function popisSmenaOdmitnuta(telo: TeloUpozorneni): string {
  const cas = telo.od && telo.do ? `${telo.od}–${telo.do}` : ''
  const duvod = telo.duvod?.trim() ? `Důvod: ${telo.duvod.trim()}` : 'Bez uvedeného důvodu.'
  return [cas, duvod].filter(Boolean).join(' · ')
}

/**
 * Kam vede tlačítko u zálohy. Výzva k potvrzení → Moje docházka →
 * Zálohy (tam je karta s tlačítkem; do 29. 11. 2026 byla na Docházce),
 * potvrzení vydávajícímu → Zaměstnanci → Zálohy. Kdo za sebe
 * potvrzení nedělal, nemá kam jít — `null`.
 */
export function odkazNaZalohu(rozsah: string, druh: string): { href: string; popisek: string } | null {
  if (druh === 'zaloha.vyplacena') return { href: `/${rozsah}/dochazka/moje-zalohy`, popisek: 'Potvrdit převzetí' }
  if (druh === 'zaloha.potvrzena') return { href: `/${rozsah}/dochazka/zalohy`, popisek: 'Otevřít zálohy' }
  return null
}

/** Věta pod nadpisem u přenastaveného PINu. */
export function popisPinu(telo: TeloUpozorneni): string {
  return telo.mel_drive
    ? 'Starý přestal platit. Nový vám předá vedoucí — do zprávy se nepíše.'
    : 'Nový PIN vám předá vedoucí. Do zprávy se nepíše, přečíst se nedá ani z databáze.'
}

/** „pondělí 31. 8.“ — den v týdnu pomáhá víc než samotné datum. */
export function denCesky(iso?: string): string {
  if (!iso) return 'neznámého dne'
  const d = new Date(`${iso}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return iso
  const dny = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota']
  return `${dny[d.getUTCDay()]} ${d.getUTCDate()}. ${d.getUTCMonth() + 1}.`
}

/**
 * „st 10. 9.“ — zkrácený tvar pro seznamy, kde je den vedle sebe víc
 * (rozpis, výpis upozornění). Není totéž co denCesky() — ten píše celé
 * jméno dne do věty ("Máte novou směnu pondělí…"), tohle je pro sloupec.
 */
export function denZkraceny(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return iso
  const dny = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so']
  return `${dny[d.getUTCDay()]} ${d.getUTCDate()}. ${d.getUTCMonth() + 1}.`
}

/** „st 10. 9. – pá 12. 9.“ — rozsah vydaného rozpisu v hlavičce upozornění. */
export function obdobiRozpisu(od?: string, doKdy?: string): string {
  if (!od || !doKdy) return ''
  return `${denZkraceny(od)} – ${denZkraceny(doKdy)}`
}

/** „Má oprávnění Servis, Restaurace Černá Perla.“ */
export function popisOpravneni(telo: TeloUpozorneni): string {
  const kusy = [telo.role, ...(telo.pobocky ?? [])].filter(Boolean)
  if (kusy.length === 0) return 'Oprávnění už má.'
  return `Má oprávnění ${kusy.join(', ')}.`
}


/**
 * Věta pod nadpisem u marketingových upozornění.
 *
 * ---------------------------------------------------------------------
 * CO SE V NÍ ŘÍKÁ A CO NE
 *
 * U žádosti KDO o ni požádal a na které provozovně — podle toho se
 * pozná, jestli to je na mně. U vrácení PŘIPOMÍNKA, protože bez ní je
 * zpráva k ničemu: člověk ví, že to neprošlo, a netuší proč.
 *
 * U selhání PŮVODNÍ HLÁŠKA od poskytovatele, i když je anglicky.
 * Radu česky má obrazovka Publikované; tady jde o to, aby šlo
 * dohledat, co se doopravdy stalo.
 */
export function popisMarketingu(druh: string, telo: TeloUpozorneni): string {
  if (druh === 'marketing.zadost') {
    const kdo = telo.kdo ? `${telo.kdo} žádá o schválení.` : 'Někdo žádá o schválení.'
    return telo.pobocka ? `${kdo} ${telo.pobocka}.` : kdo
  }

  if (druh === 'marketing.rozhodnuto') {
    const kdo = telo.kdo ?? 'Někdo'
    if (telo.schvaleno) {
      return `${kdo} ho schválil. Teď se dá naplánovat ke zveřejnění.`
    }
    /*
      PŘIPOMÍNKA JE TU POVINNÁ ČÁST VĚTY, ne doplněk. Zamítnutí bez
      důvodu databáze ani nedovolí (`marketing_schvaleni_zamitnuti_ma_duvod`),
      takže prázdná být nemá — a když přece je, řekne se to nahlas
      místo mlčení.
    */
    return telo.pripominka
      ? `${kdo} ho vrátil: ${telo.pripominka}`
      : `${kdo} ho vrátil, ale nenapsal proč.`
  }

  if (druh === 'marketing.publikace_selhala') {
    const kam = telo.kanal === 'instagram' ? 'Instagram'
      : telo.kanal === 'facebook' ? 'Facebook'
        : telo.kanal ?? 'sítě'
    const pokusy = telo.pokusy && telo.pokusy > 1 ? ` po ${telo.pokusy} pokusech` : ''
    const duvod = telo.duvod ? ` Hlášení: ${telo.duvod}` : ''
    return `Na ${kam} to neodešlo${pokusy}. Na síti to není a samo se to už nezkusí.${duvod}`
  }

  return ''
}
