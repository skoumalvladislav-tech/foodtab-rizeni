/**
 * Návrh výchozí kategorie dodavatele (Finance Fáze 0, krok 5).
 *
 * „AI jen navrhuje": tady stačí pravidla — z historie zařazených faktur
 * dodavatele a z jeho názvu. Návrh se nikam sám nezapíše. Výchozí
 * kategorii dodavatele potvrzuje majitel tlačítkem (RPC
 * nastavit_kategorii_dodavatele) a teprve potvrzená se nabízí novým
 * fakturám jako kategorie_navrh.
 *
 * Pravidla míří na KÓD kategorie z výchozí sady (nakladove_kategorie.kod),
 * ne na název — firma si kategorie může přejmenovat. Vypnutá kategorie
 * se nenavrhuje. Pravidla podle IČO tu nejsou: IČO z výpisu se tu nedá
 * ověřit proti rejstříku a vlastní/sporné IČO by návrh zmátlo.
 */

import { normalizovatIcoDodavatele, normalizovatNazevDodavatele } from './dodavatel-normalizace.ts'

/** Kódy výchozí sady (migrace 20261123100000, app.nakladove_kategorie_zaklad). */
export const KODY_VYCHOZI_SADY = [
  'potraviny', 'nealko', 'pivo', 'vino', 'lihoviny', 'kava_caj',
  'obaly', 'cistici', 'vybaveni',
  'najem', 'energie', 'odpad',
  'opravy', 'ucetnictvi', 'software', 'poplatky', 'pojisteni', 'uklid', 'marketing',
  'mzdy', 'agentura',
  'ostatni',
] as const

export type KodKategorie = (typeof KODY_VYCHOZI_SADY)[number]

/**
 * `jista`: název dodavatele mluví jasně (pivovar, energetika).
 * `obecna`: dodavatel prodává napříč kategoriemi (velkoobchod, hobby
 * market) — jen tip, na obrazovce s upozorněním.
 */
export type JistotaPravidla = 'jista' | 'obecna'

export type PravidloNazvu = {
  /** Slova nebo sousloví v normalizovaném názvu (celá slova). */
  slova: readonly string[]
  kod: KodKategorie
  jistota: JistotaPravidla
}

/**
 * Pravidla podle názvu. Pořadí rozhoduje (první shoda vyhrává):
 * konkrétní před obecnými.
 */
export const PRAVIDLA_NAZVU: readonly PravidloNazvu[] = [
  { kod: 'pivo', jistota: 'jista', slova: ['plzensky prazdroj', 'pilsner urquell', 'pivovar', 'pivovary', 'budejovicky budvar', 'heineken', 'staropramen', 'pivni'] },
  { kod: 'energie', jistota: 'jista', slova: ['cez', 'pre', 'prazska energetika', 'innogy', 'e on', 'eon', 'centropol', 'bohemia energy', 'prazska plynarenska', 'plynarenska', 'teplarny', 'vodarny', 'vodovody', 'vodarenska', 'veolia', 'energie'] },
  { kod: 'vino', jistota: 'jista', slova: ['vinarstvi', 'vinarska', 'vinoteka', 'vino', 'vina', 'wine', 'bohemia sekt'] },
  { kod: 'lihoviny', jistota: 'jista', slova: ['lihovar', 'stock plzen', 'jelinek', 'pernod', 'diageo', 'bacardi', 'destilerka', 'palirna'] },
  { kod: 'nealko', jistota: 'jista', slova: ['coca cola', 'kofola', 'mattoni', 'pepsi', 'rauch', 'karlovarske mineralni', 'mineralni vody'] },
  { kod: 'kava_caj', jistota: 'jista', slova: ['prazirna', 'kava', 'kavy', 'coffee', 'tchibo', 'nespresso', 'illy', 'lavazza', 'cajovna', 'caje', 'tea'] },
  { kod: 'poplatky', jistota: 'jista', slova: ['komercni banka', 'ceska sporitelna', 'csob', 'fio banka', 'raiffeisenbank', 'unicredit', 'moneta', 'air bank', 'gopay', 'global payments', 'comgate', 'stripe', 'sumup', 'adyen', 'worldline', 'banka'] },
  { kod: 'pojisteni', jistota: 'jista', slova: ['pojistovna', 'kooperativa', 'allianz', 'generali', 'uniqa', 'pojisteni'] },
  { kod: 'software', jistota: 'jista', slova: ['o2', 't mobile', 'vodafone', 'microsoft', 'google', 'adobe', 'dotykacka', 'storyous', 'nordic telecom', 'upc', 'internet', 'telekomunikace', 'software'] },
  { kod: 'ucetnictvi', jistota: 'jista', slova: ['ucetnictvi', 'ucetni', 'danovy poradce', 'danove poradenstvi', 'advokatni kancelar', 'advokat', 'audit'] },
  { kod: 'odpad', jistota: 'jista', slova: ['odpady', 'odpadove', 'marius pedersen', 'fcc', 'suez', 'prazske sluzby', 'technicke sluzby'] },
  { kod: 'uklid', jistota: 'jista', slova: ['uklid', 'uklidove', 'pradelna', 'cistirna', 'textile service'] },
  { kod: 'cistici', jistota: 'jista', slova: ['ecolab', 'diversey', 'hygiena', 'hygienicke', 'drogerie', 'cistici'] },
  { kod: 'obaly', jistota: 'jista', slova: ['obaly', 'obalove', 'packaging', 'wimex'] },
  { kod: 'agentura', jistota: 'jista', slova: ['personalni agentura', 'agentura prace', 'grafton', 'manpower', 'randstad', 'adecco', 'hays'] },
  { kod: 'marketing', jistota: 'jista', slova: ['reklama', 'reklamni', 'marketing', 'meta platforms', 'facebook', 'seznam cz', 'tiskarna'] },
  { kod: 'potraviny', jistota: 'jista', slova: ['reznictvi', 'maso', 'uzeniny', 'pekarna', 'pekarstvi', 'zelenina', 'ovoce', 'mlekarna', 'syry', 'lahudky', 'potraviny'] },
  // Obecní dodavatelé (prodávají napříč kategoriemi): jen tip.
  { kod: 'potraviny', jistota: 'obecna', slova: ['makro', 'metro cash', 'bidfood', 'velkoobchod', 'albert', 'billa', 'lidl', 'kaufland', 'tesco', 'penny', 'globus'] },
  { kod: 'opravy', jistota: 'obecna', slova: ['servis', 'opravy', 'instalater', 'elektroinstalace', 'udrzba'] },
  { kod: 'vybaveni', jistota: 'obecna', slova: ['gastro vybaveni', 'ikea', 'hornbach', 'bauhaus', 'obi', 'nabytek'] },
  { kod: 'najem', jistota: 'obecna', slova: ['najem', 'reality', 'nemovitosti', 'sprava nemovitosti'] },
]

/** Kategorie z číselníku firmy (to, co obrazovka načte z nakladove_kategorie). */
export type KategorieCiselniku = {
  id: string
  nazev: string
  skupina: string
  kod: string | null
  aktivni: boolean
}

/** Řádek přehledu dodavatelů (public.kategorie_dodavatelu). */
export type DodavatelPrehledu = {
  klic: string | null
  nazev: string | null
  ico: string | null
  ico_vlastni: boolean
  ico_sporne: boolean
  /** Všechny faktury dodavatele. */
  pocet: number
  /**
   * Všechny faktury dodavatele bez kategorie — i doklady ke kontrole,
   * upomínky, duplicity, archiv, „Ke schválení" a „Odmítnuto".
   * `pocet - bez_kategorie` = zařazené faktury.
   */
  bez_kategorie: number
  /**
   * Z faktur bez kategorie jen ty, které patří do přehledu nákladů (náklad,
   * bez DUZP, ke kontrole, upomínka) — bez duplicit, archivu, „Ke schválení"
   * a „Odmítnuto". Pro výchozí pohled (dodavatelCekaNaRozhodnuti).
   */
  bez_kategorie_v_nakladech: number
  /** Faktury, které by tlačítko „Zařadit" opravdu zařadilo (suchý běh). */
  k_zarazeni: number
  /** Z faktur k zařazení ty s návrhem (suchý běh). */
  s_navrhem: number
  kategorie_vychozi: string | null
  kategorie_historie: string | null
  historie_pocet: number
  posledni: string | null
  /** Otisk sady ze suchého běhu — tlačítko „Zařadit" ho pošle zpátky. */
  otisk: string
  /** Potvrzení, jehož klíč dnes žádná faktura nemá (důvod: duvodOsireleVychozi). */
  osirela: boolean
}

/** Volba ve výběru kategorie (skupina → kategorie). */
export type SkupinaVoleb = { skupina: string; volby: { id: string; nazev: string }[] }

/**
 * Volby výběru kategorie: aktivní kategorie po skupinách v pořadí
 * číselníku — a k nim kategorie, kterou faktura nebo dodavatel DRŽÍ, i když
 * je mezitím vypnutá („Pivo (vypnutá)"). Bez ní by prohlížeč předvybral
 * první volbu a „Uložit" bez jediného kliknutí do výběru by kategorii
 * zrušil. Jiné vypnuté kategorie se nenabízejí.
 */
export function volbyKategorie(
  kategorie: readonly Pick<KategorieCiselniku, 'id' | 'nazev' | 'skupina' | 'aktivni'>[],
  drzena: string | null | undefined,
): SkupinaVoleb[] {
  const skupiny: SkupinaVoleb[] = []
  for (const k of kategorie) {
    if (!k.aktivni && k.id !== drzena) continue
    let s = skupiny.find((x) => x.skupina === k.skupina)
    if (!s) {
      s = { skupina: k.skupina, volby: [] }
      skupiny.push(s)
    }
    s.volby.push({ id: k.id, nazev: k.aktivni ? k.nazev : `${k.nazev} (vypnutá)` })
  }
  return skupiny
}

export type ZdrojNavrhu = 'historie' | 'nazev' | 'nazev_obecny'

export type NavrhKategorie = {
  kategorieId: string
  zdroj: ZdrojNavrhu
  /** Česky pro obrazovku: proč tenhle návrh. */
  duvod: string
}

/** Najde první pravidlo, jehož slovo/sousloví je v názvu jako celé slovo. */
export function pravidloProNazev(nazev: string | null | undefined): { pravidlo: PravidloNazvu; slovo: string } | null {
  const n = normalizovatNazevDodavatele(nazev)
  if (!n) return null
  const obalene = ` ${n} `
  for (const pravidlo of PRAVIDLA_NAZVU) {
    for (const slovo of pravidlo.slova) {
      if (obalene.includes(` ${slovo} `)) return { pravidlo, slovo }
    }
  }
  return null
}

/**
 * Návrh výchozí kategorie dodavatele:
 *   1. historie — aspoň 2 zařazené faktury a aspoň 2/3 zařazených v téže
 *      (aktivní) kategorii;
 *   2. název — první pravidlo, jehož kód má ve firmě aktivní kategorii;
 *   3. jinak nic.
 * Zařazené = faktury s kategorií (`pocet - bez_kategorie`). Ne
 * `pocet - k_zarazeni`: nezařazené doklady ke kontrole, upomínky
 * a duplicity by se jinak počítaly mezi zařazené a návrh z historie by
 * zmizel nebo ukázal špatný počet.
 * Potvrzenou výchozí kategorii obrazovka ukáže zvlášť — návrh ji nemění.
 */
export function navrhnoutKategoriiDodavatele(
  dodavatel: Pick<DodavatelPrehledu, 'nazev' | 'pocet' | 'bez_kategorie' | 'kategorie_historie' | 'historie_pocet'>,
  kategorie: readonly KategorieCiselniku[],
): NavrhKategorie | null {
  const aktivni = new Map(kategorie.filter((k) => k.aktivni).map((k) => [k.id, k]))
  const zarazenych = Math.max(0, dodavatel.pocet - dodavatel.bez_kategorie)
  if (
    dodavatel.kategorie_historie
    && aktivni.has(dodavatel.kategorie_historie)
    && dodavatel.historie_pocet >= 2
    && dodavatel.historie_pocet * 3 >= zarazenych * 2
  ) {
    return {
      kategorieId: dodavatel.kategorie_historie,
      zdroj: 'historie',
      duvod: `${dodavatel.historie_pocet} z ${zarazenych} zařazených faktur je v této kategorii`,
    }
  }
  const shoda = pravidloProNazev(dodavatel.nazev)
  if (shoda) {
    const cil = kategorie.find((k) => k.aktivni && k.kod === shoda.pravidlo.kod)
    if (cil) {
      return {
        kategorieId: cil.id,
        zdroj: shoda.pravidlo.jistota === 'jista' ? 'nazev' : 'nazev_obecny',
        duvod: shoda.pravidlo.jistota === 'jista'
          ? `název obsahuje „${shoda.slovo}“`
          : `název obsahuje „${shoda.slovo}“ — dodavatel prodává víc druhů zboží, zkontrolujte`,
      }
    }
  }
  return null
}

/**
 * Co bude ve výběru u dodavatele předvybrané: potvrzená výchozí
 * kategorie, jinak jistý návrh (z historie nebo jasného názvu). Návrh
 * u dodavatele, který prodává napříč kategoriemi (MAKRO, hobby market),
 * se NEpředvybere — majitel ho vidí jako tip a kategorii vybere sám.
 *
 * ROZHODNOUT (otázka 186): když má i obecný návrh stát ve výběru
 * předvybraný (rychlejší potvrzování), stačí tu vrátit navrh.kategorieId.
 */
export function predvolbaKategorieDodavatele(
  kategorieVychozi: string | null,
  navrh: NavrhKategorie | null,
): string {
  if (kategorieVychozi) return kategorieVychozi
  if (navrh && navrh.zdroj !== 'nazev_obecny') return navrh.kategorieId
  return ''
}

/**
 * Upozornění, když firma nemá v nastavení platné vlastní IČO (prázdné,
 * nebo neprojde kontrolní číslicí — databáze ho pak bere jako prázdné).
 * Doklad s naším IČO místo dodavatelova se pak pozná jen podle sporného
 * IČO (víc různých dodavatelů pod ním). `null` = IČO je v pořádku.
 */
export function upozorneniIcaFirmy(icoZNastaveni: string | null | undefined): string | null {
  if (normalizovatIcoDodavatele(icoZNastaveni)) return null
  const vyplneno = typeof icoZNastaveni === 'string' && icoZNastaveni.trim() !== ''
  return `${vyplneno ? 'IČO firmy v nastavení je neplatné (neprojde kontrolní číslicí)' : 'Firma nemá v nastavení vyplněné IČO'}`
    + ' — bere se jako prázdné. Když je na dokladu omylem vaše IČO místo dodavatelova, pozná se to jen tehdy,'
    + ' když je pod ním víc různých dodavatelů.'
}

/**
 * Patří dodavatel do výchozího pohledu Kategorií dodavatelů — je u něj co
 * potvrdit nebo zařadit? Ano, když:
 *   - má faktury k hromadnému zařazení (k_zarazeni) — čeká na tlačítko
 *     Zařadit, nebo ještě na potvrzení (či výměnu vypnuté) výchozí
 *     kategorie; nebo
 *   - nemá potvrzenou výchozí kategorii a má fakturu bez kategorie, která
 *     patří do přehledu nákladů (i doklad ke kontrole nebo upomínku —
 *     výchozí kategorii jde potvrdit dopředu).
 * Duplicity, archiv, „Ke schválení" a „Odmítnuto" bez kategorie dodavatele
 * ve výchozím pohledu nedrží: hromadně se nezařazují a do nákladů se
 * nepočítají, takže by v něm zůstal natrvalo bez jakékoli akce.
 */
export function dodavatelCekaNaRozhodnuti(
  d: Pick<DodavatelPrehledu, 'k_zarazeni' | 'kategorie_vychozi' | 'bez_kategorie_v_nakladech'>,
): boolean {
  return d.k_zarazeni > 0 || (!d.kategorie_vychozi && d.bez_kategorie_v_nakladech > 0)
}

/**
 * Co se stane s výchozí kategorií, jejíž klíč dnes žádná faktura nemá
 * (osiřelé potvrzení). Tatáž pravidla jako app.dodavatel_klic a spoušť
 * návrhu: VYPNUTÁ kategorie nic nenavrhne, ať je klíč jakýkoli (spoušť
 * bere jen aktivní); jinak klíč podle NÁZVU platí dál pro každý další
 * doklad téhož názvu, u kterého se dodavatel podle IČO poznat nedá
 * (paragon bez IČO); klíč podle IČO pod vlastním nebo sporným IČO nic
 * nenavrhne; IČO bez faktur navrhne nové faktuře s tímto IČO.
 * `kategorieAktivni` = je výchozí kategorie v číselníku zapnutá.
 */
export function duvodOsireleVychozi(
  d: Pick<DodavatelPrehledu, 'klic' | 'ico_vlastni' | 'ico_sporne'>,
  kategorieAktivni: boolean,
): string {
  if (!kategorieAktivni) {
    return 'Kategorie je vypnutá, takže nic nenavrhne ani novým dokladům — dokud ji v Kategoriích nákladů'
      + ' zase nezapnete.'
  }
  if (d.klic?.startsWith('nazev:')) {
    return 'Platí dál pro doklady s tímto názvem bez IČO (nebo s IČO, podle kterého dodavatele poznat nejde) — ty ji dostanou'
      + ' jako návrh. Dnes se podle tohoto názvu nepozná žádná faktura; faktury téhož názvu s platným IČO se poznají'
      + ' podle IČO a výchozí kategorii mají zvlášť.'
  }
  if (d.ico_vlastni) {
    return 'Je to IČO vaší firmy — podle něj se dodavatel nepozná, takže dnes nic nenavrhne.'
  }
  if (d.ico_sporne) {
    return 'Pod tímto IČO je teď víc různých dodavatelů, takže dnes nic nenavrhne. Kdyby druhý dodavatel zmizel'
      + ' (oprava čtení, smazání), začne se zase navrhovat.'
  }
  return 'Pod tímto IČO dnes žádná faktura není. Nová faktura s tímto IČO ji dostane jako návrh.'
}

/** Upozornění k IČO dodavatele pro obrazovku (nic se podle nich neděje samo). */
export function upozorneniKIcu(d: Pick<DodavatelPrehledu, 'ico_vlastni' | 'ico_sporne' | 'ico'>): string | null {
  if (d.ico_vlastni) return 'Na dokladech je IČO vaší firmy — dodavatel se pozná jen podle názvu.'
  if (d.ico_sporne) {
    return `Pod ${d.ico ? `IČO ${d.ico}` : 'tímto IČO'} je víc různých dodavatelů — dodavatel se pozná jen podle názvu.`
  }
  return null
}
