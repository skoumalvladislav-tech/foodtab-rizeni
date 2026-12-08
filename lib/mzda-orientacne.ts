import { koruny } from './mzdy.ts'
import { UVAZKY } from './uvazky.ts'

/**
 * Orientační čistá mzda a náklady zaměstnavatele z hrubé mzdy za měsíc
 * (osobní karta v Docházce, 1. 12. 2026) — a naopak hrubá a náklady
 * z čisté, když firma zadává sazby v čistém (`lib/sazby-mzdy.ts`).
 *
 * Zadání Šéfíka: „…náklady zaměstnavatele na hrubou a čistou mzdu
 * samozřejmě orientační“. Proto:
 *
 *   * Je to ODHAD, ne výplatní páska. Karta to říká nahlas a vedle
 *     každého čísla stojí, s čím se počítalo (`predpoklady`).
 *   * Co Foodtab o člověku neví, bere se NEJOPATRNĚJI — tak, aby čistá
 *     vyšla spíš nižší a náklady spíš vyšší, nikdy naopak (lidé si čísla
 *     čtou jako slib). U sazeb v čistém je čistá daná a stejné předpoklady
 *     dají nejvyšší hrubou, tedy i nejvyšší náklady:
 *       - prohlášení poplatníka NEPODEPSANÉ (bez slevy 2 570 Kč, u malých
 *         příjmů srážková daň); karta řekne, o kolik by čistá byla vyšší;
 *       - doplatek zdravotního pojištění do minimálního základu SE PLATÍ
 *         (student, důchodce, OSVČ… ho nemají — Foodtab to neví);
 *       - žádná sleva zaměstnavatele na pojistném (zkrácený úvazek 5 %),
 *         žádné poměrné snížení minimálního základu za nástup v půlce
 *         měsíce, žádné další slevy na dani (děti, student).
 *   * Jen HPP, DPP a DPČ. OSVČ a „Jiné“ se nepočítají vůbec — hádat
 *     odvody u neznámého poměru by bylo horší než nic.
 *   * Čistá funkce: žádná databáze, žádné datum „dnes“. Rok sazeb
 *     přichází zvenku (rok měsíce, za který se počítá).
 *
 * Mzdy nikdy do jazykového modelu (pravidlo 8) — tady se nic nikam
 * neposílá, jen počítá.
 *
 * VŠECHNY SAZBY NA JEDNOM MÍSTĚ (`SAZBY`), po letech, se zdrojem.
 * Nový rok = nový záznam; starý se nemění (minulé měsíce se počítají
 * podle sazeb svého roku). Rok, pro který sazby ještě nejsou, se počítá
 * podle posledních známých a karta to řekne.
 */

/** Sazby jednoho roku. Procenta v desetitisícinách (710 = 7,1 %), částky v Kč. */
export type SazbyRoku = {
  rok: number
  /** Sociální pojištění placené zaměstnancem. */
  spZamestnanec: number
  /** Sociální pojištění placené zaměstnavatelem (bez slevy na pojistném). */
  spZamestnavatel: number
  /** Zdravotní pojištění celkem; zaměstnanec třetinu, zaměstnavatel dvě. */
  zpCelkem: number
  /** Minimální mzda = minimální vyměřovací základ zdravotního pojištění, Kč/měsíc. */
  minimalniMzda: number
  /** Záloha na daň do hranice a nad ní. */
  danSazba: number
  danVyssiSazba: number
  /** Měsíční hranice vyšší sazby daně (3× průměrná mzda), Kč. */
  hraniceVyssiDane: number
  /** Sleva na poplatníka, Kč/měsíc (jen s podepsaným prohlášením). */
  slevaNaPoplatnika: number
  /** DPP: od této hrubé za měsíc se platí pojištění. */
  limitDpp: number
  /** DPČ (zaměstnání malého rozsahu): od této hrubé za měsíc se platí pojištění. */
  limitMalyRozsah: number
  /** Srážková daň bez prohlášení: DPP do této částky včetně, jiné do druhé. */
  srazkovaDppDo: number
  srazkovaJineDo: number
  /** Odkud čísla jsou. Ověřeno 1. 12. 2026. */
  zdroje: { co: string; url: string }[]
}

export const SAZBY: Record<number, SazbyRoku> = {
  2026: {
    rok: 2026,
    spZamestnanec: 710,
    spZamestnavatel: 2480,
    zpCelkem: 1350,
    minimalniMzda: 22_400,
    danSazba: 1500,
    danVyssiSazba: 2300,
    hraniceVyssiDane: 146_901,
    slevaNaPoplatnika: 2_570,
    limitDpp: 12_000,
    limitMalyRozsah: 4_500,
    srazkovaDppDo: 11_999,
    srazkovaJineDo: 4_499,
    zdroje: [
      {
        co: 'Sociální pojištění 7,1 % a 24,8 %, rozhodný příjem DPP 12 000 Kč a malého rozsahu 4 500 Kč (zák. 589/1992 § 7)',
        url: 'https://www.cssz.gov.cz/web/cz/-/prehled-nejdulezitejsich-udaju-pro-socialni-zabezpeceni-v-roce-2026',
      },
      {
        co: 'Zdravotní pojištění 13,5 % (třetina a dvě třetiny), minimální vyměřovací základ (zák. 592/1992 § 2, § 3)',
        url: 'https://www.vzp.cz/platci/informace/zamestnavatel/vymerovaci-zaklad-a-vypocet-pojistneho',
      },
      {
        co: 'Doplatek do minimálního základu platí zaměstnanec (zák. 592/1992 § 3 odst. 8 a 10)',
        url: 'https://www.vzp.cz/platci/informace/zamestnavatel/vymerovaci-zaklad-a-vypocet-pojistneho/kdy-se-provadi-doplatek-do-minimalniho-vymerovaciho-zakladu',
      },
      {
        co: 'Minimální mzda 22 400 Kč (sdělení MPSV 356/2025 Sb.)',
        url: 'https://www.zakonyprolidi.cz/cs/2025-356',
      },
      {
        co: 'Záloha na daň 15 % / 23 % nad 146 901 Kč, sleva 2 570 Kč, zaokrouhlení (zák. 586/1992 § 35ba, § 38h)',
        url: 'https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/zamestnanci-zamestnavatele/obecne-informace',
      },
      {
        co: 'Srážková daň bez prohlášení: DPP do 11 999 Kč, jiné do 4 499 Kč (zák. 586/1992 § 6 odst. 4, § 36)',
        url: 'https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/zamestnanci-zamestnavatele/dotazy-a-odpovedi/2026/aktualni-dotazy-a-odpovedi-k-dani-z',
      },
    ],
  },
}

/** Sazby pro rok: ten rok, jinak poslední známý před ním. Starší než první známý = nic. */
export function sazbyProRok(rok: number): { sazby: SazbyRoku; presne: boolean } | null {
  if (SAZBY[rok]) return { sazby: SAZBY[rok], presne: true }
  const znamy = Object.keys(SAZBY)
    .map(Number)
    .filter((r) => r < rok)
    .sort((a, b) => b - a)[0]
  return znamy === undefined ? null : { sazby: SAZBY[znamy], presne: false }
}

/* --- zaokrouhlení (vše v celých Kč) ------------------------------------ */

/** Procento ze základu, nahoru na Kč (pojistné: zák. 589/1992 § 7, 592/1992 § 2). */
function procentoNahoru(zakladKc: number, desetitisiciny: number): number {
  return Math.ceil((zakladKc * desetitisiciny) / 10000)
}

/** Procento ze základu, dolů na Kč (srážková daň: zák. 586/1992 § 36). */
function procentoDolu(zakladKc: number, desetitisiciny: number): number {
  return Math.floor((zakladKc * desetitisiciny) / 10000)
}

/* --- výpočet ------------------------------------------------------------- */

export type Pocitany = 'hpp' | 'dpp' | 'dpc'

/** Jeden výpočet v Kč. Záporné nic není, kromě `cista` u doplatku nad mzdu. */
export type RozpisMzdy = {
  hruba: number
  /** Platí se z toho sociální a zdravotní pojištění? */
  pojisteni: boolean
  spZamestnanec: number
  zpZamestnanec: number
  /** Doplatek zdravotního do minimálního základu — platí zaměstnanec. */
  doplatekZp: number
  /** Daň po slevě. */
  dan: number
  druhDane: 'zalohova' | 'srazkova'
  /** O kolik sleva na poplatníka snížila zálohu (0 bez prohlášení). */
  slevaNaDani: number
  cista: number
  spZamestnavatel: number
  zpZamestnavatel: number
  /** Hrubá + pojištění placené zaměstnavatelem. */
  naklady: number
}

/**
 * Rozpočet hrubé (Kč) podle druhu úvazku. Žádné předpoklady uvnitř —
 * prohlášení i doplatek přicházejí jako parametr, aby šly ukázat obě
 * varianty a otestovat obě větve.
 */
export function rozpocitej(
  s: SazbyRoku,
  uvazek: Pocitany,
  hruba: number,
  { prohlaseni, doplatekZp }: { prohlaseni: boolean; doplatekZp: boolean },
): RozpisMzdy {
  // Účast na pojištění. HPP vždycky (zaměstnání malého rozsahu u HPP
  // se tu nebere — opatrně: s pojištěním vyjde čistá nižší).
  const pojisteni =
    uvazek === 'hpp' ? true : uvazek === 'dpc' ? hruba >= s.limitMalyRozsah : hruba >= s.limitDpp

  let spZam = 0
  let zpZam = 0
  let doplatek = 0
  let spFirma = 0
  let zpFirma = 0
  if (pojisteni) {
    spZam = procentoNahoru(hruba, s.spZamestnanec)
    spFirma = procentoNahoru(hruba, s.spZamestnavatel)
    // Pojistné se zaokrouhlí celé; třetina zaměstnance nahoru, zbytek
    // firma — součet je přesně zákonné pojistné (± 1 Kč, viz otázka 309).
    const zpVse = procentoNahoru(hruba, s.zpCelkem)
    zpZam = Math.ceil(zpVse / 3)
    zpFirma = zpVse - zpZam
    if (doplatekZp && hruba < s.minimalniMzda) {
      doplatek = procentoNahoru(s.minimalniMzda - hruba, s.zpCelkem)
    }
  }

  // Daň. Srážková jen bez prohlášení a do limitu (DPP jiný než ostatní).
  const srazkovaDo = uvazek === 'dpp' ? s.srazkovaDppDo : s.srazkovaJineDo
  let dan: number
  let druhDane: 'zalohova' | 'srazkova'
  let sleva = 0
  if (!prohlaseni && hruba <= srazkovaDo) {
    druhDane = 'srazkova'
    dan = procentoDolu(hruba, s.danSazba)
  } else {
    druhDane = 'zalohova'
    // Základ nad 100 Kč na stokoruny nahoru, do 100 Kč na koruny (§ 38h odst. 1).
    const zaklad = hruba > 100 ? Math.ceil(hruba / 100) * 100 : hruba
    const doHranice = Math.min(zaklad, s.hraniceVyssiDane)
    const nadHranici = Math.max(0, zaklad - s.hraniceVyssiDane)
    const zaloha = Math.ceil((doHranice * s.danSazba + nadHranici * s.danVyssiSazba) / 10000)
    // Sleva zálohu jen sníží, do minusu nejde.
    sleva = prohlaseni ? Math.min(zaloha, s.slevaNaPoplatnika) : 0
    dan = zaloha - sleva
  }

  return {
    hruba,
    pojisteni,
    spZamestnanec: spZam,
    zpZamestnanec: zpZam,
    doplatekZp: doplatek,
    dan,
    druhDane,
    slevaNaDani: sleva,
    cista: hruba - spZam - zpZam - doplatek - dan,
    spZamestnavatel: spFirma,
    zpZamestnavatel: zpFirma,
    naklady: hruba + spFirma + zpFirma,
  }
}

/**
 * Zpětně: nejmenší hrubá (Kč), ze které po pojištění a dani zbude aspoň
 * `cista`. Pro firmy, které zadávají sazby v čistém (na ruku) — hrubá
 * je pak to, co z té čisté vyjde po dopočtu, a z ní náklady firmy.
 *
 * HLEDÁ SE PO KORUNÁCH, NE PŮLENÍM. Čistá z hrubé není monotónní:
 * základ zálohy se zaokrouhluje na stokoruny (koruna navíc může čistou
 * o pár korun snížit) a na limitu DPP/DPČ začne pojištění najednou
 * (o korunu vyšší hrubá = o stovky nižší čistá). Půlení by mohlo
 * přeskočit nejmenší řešení — u DPP třeba to pod limitem, které firma
 * ve skutečnosti platí. Čistá nikdy není vyšší než hrubá, takže se
 * začíná od ní; pár desítek tisíc kroků prostého počtu.
 *
 * Výsledná čistá může být o pár korun vyšší než zadaná (zaokrouhlení
 * daně) — karta to řekne. NULL jen kdyby strop nestačil (nemá nastat:
 * strop počítá s nejvyššími odvody, daní i doplatkem).
 */
export function hrubaZCiste(
  s: SazbyRoku,
  uvazek: Pocitany,
  cista: number,
  volby: { prohlaseni: boolean; doplatekZp: boolean },
): RozpisMzdy | null {
  if (cista <= 0) return rozpocitej(s, uvazek, 0, volby)
  // Odvody a daň vezmou nejvýš ~35 % hrubé, doplatek nejvýš 13,5 %
  // minimální mzdy; 0,6 a 200 Kč jsou rezerva na zaokrouhlení.
  const strop = Math.ceil((cista + procentoNahoru(s.minimalniMzda, s.zpCelkem) + 200) / 0.6)
  for (let hruba = cista; hruba <= strop; hruba++) {
    const r = rozpocitej(s, uvazek, hruba, volby)
    if (r.cista >= cista) return r
  }
  return null
}

/* --- pro kartu ----------------------------------------------------------- */

export type OrientacniMzda =
  | {
      druh: 'spocitano'
      /** Z hrubé (sazby v hrubém), nebo zpětně z čisté (sazby v čistém). */
      smer: 'z_hrube' | 'z_ciste'
      /** Rok, jehož sazby se použily. */
      rokSazeb: number
      /** Sazby jsou přesně pro rok měsíce (ne poslední známé). */
      presne: boolean
      uvazek: Pocitany
      rozpis: RozpisMzdy
      /**
       * S podepsaným prohlášením poplatníka: z hrubé o kolik by čistá byla
       * vyšší; z čisté o kolik by náklady firmy byly nižší.
       */
      navicSProhlasenim: number
      /** Totéž bez doplatku zdravotního (výjimky § 3 odst. 8). */
      navicBezDoplatku: number
      /** „Počítáno jako…“ — věty pro kartu, v tomhle pořadí. */
      predpoklady: string[]
    }
  | { druh: 'nepocita'; duvod: 'osvc' | 'jine' | 'neznamy' | 'bez_sazeb' | 'nic' | 'nedopocitano'; text: string }

/**
 * Orientační výpočet pro kartu. Částka v haléřích (jak ji dává databáze,
 * minuty × sazba), na Kč se zaokrouhlí obvykle (mzda se vyplácí v celých
 * korunách). `sazby` říká, co ta částka je: 'hruba' (výchozí) = hrubá,
 * dopočítá se čistá; 'cista' = čistá, dopočítá se hrubá a z ní náklady.
 */
export function orientacniMzda({
  uvazek,
  hrubaHaleru,
  rok,
  sazby = 'hruba',
}: {
  uvazek: string | null
  /** Výdělek podle sazeb — hrubý, nebo čistý podle `sazby`. */
  hrubaHaleru: number
  rok: number
  sazby?: 'hruba' | 'cista'
}): OrientacniMzda {
  if (uvazek === 'ico') {
    return {
      druh: 'nepocita',
      duvod: 'osvc',
      text: 'U OSVČ se čistá mzda ani odvody nepočítají — daně a pojištění si odvádí sám.',
    }
  }
  if (uvazek === 'jine') {
    return {
      druh: 'nepocita',
      duvod: 'jine',
      text: 'Úvazek je vedený jako „Jiné“ — bez druhu úvazku se odvody spočítat nedají.',
    }
  }
  if (uvazek !== 'hpp' && uvazek !== 'dpp' && uvazek !== 'dpc') {
    return {
      druh: 'nepocita',
      duvod: 'neznamy',
      text: 'Druh úvazku není známý — doplní ho ten, kdo spravuje lidi.',
    }
  }

  const naRok = sazbyProRok(rok)
  if (!naRok) {
    return { druh: 'nepocita', duvod: 'bez_sazeb', text: `Sazby pro rok ${rok} Foodtab nemá.` }
  }

  const castka = Math.round(hrubaHaleru / 100)
  if (castka <= 0) {
    return { druh: 'nepocita', duvod: 'nic', text: 'Zatím není z čeho počítat — v měsíci nic odpracovaného ani naplánovaného.' }
  }

  const s = naRok.sazby
  const zCiste = sazby === 'cista'
  // Tři varianty: opatrná (bez prohlášení, s doplatkem) a dvě pro „o kolik
  // jinak“. Z čisté dá opatrná nejvyšší hrubou, tedy nejvyšší náklady.
  const spocti = (volby: { prohlaseni: boolean; doplatekZp: boolean }) =>
    zCiste ? hrubaZCiste(s, uvazek, castka, volby) : rozpocitej(s, uvazek, castka, volby)
  const opatrne = spocti({ prohlaseni: false, doplatekZp: true })
  const sProhlasenim = spocti({ prohlaseni: true, doplatekZp: true })
  const bezDoplatku = spocti({ prohlaseni: false, doplatekZp: false })
  if (!opatrne || !sProhlasenim || !bezDoplatku) {
    return {
      druh: 'nepocita',
      duvod: 'nedopocitano',
      text: 'Hrubou mzdu z téhle čisté se nepodařilo dopočítat — řekněte to prosím správci Foodtabu.',
    }
  }
  const navicSProhlasenim = zCiste ? opatrne.naklady - sProhlasenim.naklady : sProhlasenim.cista - opatrne.cista
  const navicBezDoplatku = zCiste ? opatrne.naklady - bezDoplatku.naklady : bezDoplatku.cista - opatrne.cista

  const u = UVAZKY.find((x) => x.kod === uvazek)!
  const kc = (n: number) => koruny(n * 100)
  const predpoklady: string[] = [`${u.nazev} (${u.kratky}).`]
  if (zCiste) {
    predpoklady.push(
      'Sazby jsou v čistém (nastavení firmy): hrubá je dopočítaná tak, aby po pojištění a dani zbyla čistá podle sazeb.',
    )
  }

  if (uvazek === 'dpp') {
    predpoklady.push(
      opatrne.pojisteni
        ? `Od ${kc(s.limitDpp)} za měsíc se z DPP platí sociální i zdravotní pojištění.`
        : `Pod ${kc(s.limitDpp)} za měsíc se z DPP pojištění neplatí.`,
    )
  } else if (uvazek === 'dpc') {
    predpoklady.push(
      opatrne.pojisteni
        ? `Od ${kc(s.limitMalyRozsah)} za měsíc se z DPČ platí sociální i zdravotní pojištění.`
        : `Pod ${kc(s.limitMalyRozsah)} za měsíc se z DPČ pojištění neplatí.`,
    )
  }

  predpoklady.push(
    (opatrne.druhDane === 'srazkova'
      ? 'Bez podepsaného prohlášení poplatníka: srážková daň 15 %.'
      : `Bez podepsaného prohlášení poplatníka: bez slevy ${kc(s.slevaNaPoplatnika)}.`) +
      (navicSProhlasenim > 0
        ? zCiste
          ? ` S prohlášením by firmu stál o ${kc(navicSProhlasenim)} méně.`
          : ` S prohlášením by čistá byla o ${kc(navicSProhlasenim)} vyšší.`
        : ''),
  )

  if (opatrne.doplatekZp > 0) {
    predpoklady.push(
      `S doplatkem zdravotního pojištění do minimálního základu ${kc(s.minimalniMzda)} ` +
        (zCiste
          ? `(${kc(opatrne.doplatekZp)} jde z hrubé). Student, důchodce, OSVČ a další, ` +
            `za které pojištění platí stát nebo oni sami, doplatek nemají — firmu by pak stál ` +
            `o ${kc(navicBezDoplatku)} méně.`
          : `(${kc(opatrne.doplatekZp)} platí zaměstnanec). Student, důchodce, OSVČ a další, ` +
            `za které pojištění platí stát nebo oni sami, doplatek nemají — čistá by pak byla ` +
            `o ${kc(navicBezDoplatku)} vyšší.`),
    )
  }

  predpoklady.push(
    naRok.presne
      ? `Sazby roku ${s.rok}.`
      : `Sazby pro rok ${rok} zatím v aplikaci nejsou — počítáno se sazbami roku ${s.rok}.`,
  )

  return {
    druh: 'spocitano',
    smer: zCiste ? 'z_ciste' : 'z_hrube',
    rokSazeb: s.rok,
    presne: naRok.presne,
    uvazek,
    rozpis: opatrne,
    navicSProhlasenim,
    navicBezDoplatku,
    predpoklady,
  }
}
