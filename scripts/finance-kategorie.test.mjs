#!/usr/bin/env node
/**
 * Kategorie nákladů (Finance Fáze 0, krok 5) — lib/dodavatel-normalizace.ts,
 * lib/finance-kategorie-navrh.ts, lib/finance-naklady-kategorie.ts a to,
 * že je obrazovky doopravdy používají.
 *
 * Pusť `node scripts/finance-kategorie.test.mjs`.
 *
 * Nejcennější kontroly:
 *   1. Normalizace IČO a názvu dodavatele dává v TS totéž co databáze —
 *      na příkladech, které leží JEDNOU ve scénáři krok115 (databáze je
 *      ověří v PGlite/CI, tady TS), a nad textem migrace (výčet právních
 *      forem, rozklad diakritiky).
 *   2. Doklady BEZ IČO: dodavatel jen podle názvu; jiný název nic nezdědí.
 *   3. Přehled nákladů: hlavní součet jen v CZK, jiné měny zvlášť, nic se
 *      nesčítá přes měny; Nezařazeno; skupiny s mezisoučty; foodcost
 *      a beverage cost z cogs; ukazatel úplnosti.
 *   4. Návrh kategorie dodavatele jen navrhuje: historie před názvem,
 *      vypnutá kategorie se nenavrhne, obecný dodavatel (MAKRO) jen tip.
 *
 * Databázovou stranu (RLS, granty, spouště, RPC) zkouší
 * supabase/tests/krok115_scenar.sql.
 */

import { existsSync, readFileSync } from 'node:fs'

const {
  normalizovatIcoDodavatele, normalizovatNazevDodavatele, jePlatnyKlicDodavatele, PRAVNI_FORMY, VZOR_PRAVNI_FORMY, BILE_ZNAKY,
  jeTvarKliceDodavatele, VZOR_KLICE_DODAVATELE,
} = await import('../lib/dodavatel-normalizace.ts')
const {
  KODY_VYCHOZI_SADY, PRAVIDLA_NAZVU, pravidloProNazev, navrhnoutKategoriiDodavatele, upozorneniKIcu,
  predvolbaKategorieDodavatele, upozorneniIcaFirmy, volbyKategorie, duvodOsireleVychozi,
  dodavatelCekaNaRozhodnuti,
} = await import('../lib/finance-kategorie-navrh.ts')
const {
  sestavPrehledNakladu, menaNeboCzk, obdobiZParametru, NEZNAMA_SKUPINA,
} = await import('../lib/finance-naklady-kategorie.ts')

let chyb = 0
/** Kontrola s pevným jménem; výjimka v ní je selhání TÉTO kontroly, ne konec běhu. */
const ok = (popis, podminka) => {
  let vysledek = false
  let duvod = ''
  try {
    vysledek = typeof podminka === 'function' ? Boolean(podminka()) : Boolean(podminka)
  } catch (e) {
    duvod = ` — výjimka: ${e?.message ?? e}`
  }
  if (!vysledek) chyb++
  console.log(`  ${vysledek ? 'OK   ' : 'CHYBA'} ${popis}${duvod}`)
}
const cist = (cesta) => readFileSync(cesta, 'utf8').split('\r\n').join('\n')
/** Chybějící soubor = prázdný text: kontroly nad ním spadnou jménem, běh pokračuje. */
const cistJestli = (cesta) => (existsSync(cesta) ? cist(cesta) : '')
const bezKomentaru = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const MIGRACE = cist('supabase/migrations/20261210140000_nakladove_kategorie.sql')
const SCENAR = cist('supabase/tests/krok115_scenar.sql')

/** Řádky ('vstup', 'výsledek' | null) mezi značkami ve scénáři. */
const priklady = (znacka) => {
  const zacatek = SCENAR.indexOf(`-- ${znacka}_ZACATEK`)
  const konec = SCENAR.indexOf(`-- ${znacka}_KONEC`)
  if (zacatek < 0 || konec < zacatek) return []
  const blok = SCENAR.slice(zacatek, konec)
  return [...blok.matchAll(/\(\s*'((?:[^']|'')*)'\s*,\s*(?:'((?:[^']|'')*)'|null)\s*\)/g)]
    .map((m) => ({ vstup: m[1].replace(/''/g, "'"), vysledek: m[2] === undefined ? null : m[2].replace(/''/g, "'") }))
}

/* --- 1. Normalizace: tytéž příklady jako databáze ---------------------------- */

console.log('\n== Normalizace IČO a názvu: TS = databáze na sdílených příkladech ==')
{
  const ica = priklady('PRIKLADY_ICO')
  ok(`příklady IČO ze scénáře: aspoň 10, platná i neplatná — naměřeno: ${ica.length} / platných ${ica.filter((p) => p.vysledek).length}`,
    ica.length >= 10 && ica.filter((p) => p.vysledek).length >= 5 && ica.filter((p) => !p.vysledek).length >= 5)
  const rozdilyIco = ica.filter((p) => normalizovatIcoDodavatele(p.vstup) !== p.vysledek)
    .map((p) => `${JSON.stringify(p.vstup)} → ${normalizovatIcoDodavatele(p.vstup)}`)
  ok(`normalizovatIcoDodavatele dává u každého příkladu totéž co databáze — rozdíly: ${rozdilyIco.join('; ') || 'žádné'}`,
    ica.length > 0 && rozdilyIco.length === 0)
  ok('IČO null/undefined → null', normalizovatIcoDodavatele(null) === null && normalizovatIcoDodavatele(undefined) === null)
  // Tytéž vstupy jako kontrola „IČO s pevnou mezerou…" ve scénáři krok115.
  const Z = (k) => String.fromCodePoint(k) // pevná mezera 0xa0, úzká pevná 0x202f, BOM 0xfeff, ideografická 0x3000
  const mezery = ['123' + Z(0xa0) + '45679', 'CZ' + Z(0x202f) + '12345679' + Z(0xfeff), '1234\t5679', '1234' + Z(0x3000) + '5679']
    .map((x) => normalizovatIcoDodavatele(x))
  ok(`IČO s pevnou mezerou, úzkou pevnou mezerou, BOM, tabulátorem i ideografickou mezerou → totéž IČO — naměřeno: ${mezery.join(' ')}`,
    mezery.every((x) => x === '12345679'))
  // Celý výčet znak po znaku — i U+0085 a U+180E, které \s v JS nebere
  // (návrat k /\s+/g by tu spadl, ač pevnou mezeru \s odřízne).
  const vycet = [0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x180e, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]
  for (let k = 0x2000; k <= 0x200a; k++) vycet.push(k)
  const neodriznute = vycet.filter((k) => normalizovatIcoDodavatele('1234' + Z(k) + '5679') !== '12345679')
    .map((k) => 'U+' + k.toString(16).padStart(4, '0'))
  ok(`IČO: odřízne se každý znak výčtu mezer, i U+0085 a U+180E — neodříznuté: ${neodriznute.join(' ') || 'žádné'}`,
    neodriznute.length === 0)
  ok('migrace odřezává z IČO tytéž mezery jako TS (BILE_ZNAKY je doslova v SQL, i pevná mezera U+00A0)',
    MIGRACE.includes(`regexp_replace(coalesce(p_ico, ''), '${BILE_ZNAKY}', '', 'g')`) && BILE_ZNAKY.includes('\\u00a0'))

  const nazvy = priklady('PRIKLADY_NAZVU')
  ok(`příklady názvů ze scénáře: aspoň 10 — naměřeno: ${nazvy.length}`, nazvy.length >= 10)
  const rozdilyNazvu = nazvy.filter((p) => normalizovatNazevDodavatele(p.vstup) !== p.vysledek)
    .map((p) => `${JSON.stringify(p.vstup)} → ${normalizovatNazevDodavatele(p.vstup)}`)
  ok(`normalizovatNazevDodavatele dává u každého příkladu totéž co databáze — rozdíly: ${rozdilyNazvu.join('; ') || 'žádné'}`,
    nazvy.length > 0 && rozdilyNazvu.length === 0)
  ok('název v rozloženém zápisu (NFD) = složený', normalizovatNazevDodavatele('C\u030CEZ Prodej, a.s.') === 'cez prodej')
  ok('název null/undefined → null', normalizovatNazevDodavatele(null) === null && normalizovatNazevDodavatele(undefined) === null)

  // Text migrace: tentýž výčet právních forem a tentýž rozklad diakritiky.
  ok('migrace odřezává tytéž právní formy ve stejném pořadí (VZOR_PRAVNI_FORMY je doslova v SQL)',
    MIGRACE.includes(`'${VZOR_PRAVNI_FORMY}'`))
  ok('výčet právních forem: aspoň s.r.o., a.s. i spol. s r.o., bez duplicit',
    PRAVNI_FORMY.includes('s r o') && PRAVNI_FORMY.includes('a s') && PRAVNI_FORMY.includes('spol s r o')
    && new Set(PRAVNI_FORMY).size === PRAVNI_FORMY.length)
  ok('migrace rozkládá diakritiku jako TS (NFD a zahodit U+0300–U+036F, jen ASCII na malá)',
    MIGRACE.includes("regexp_replace(normalize(v, NFD), '[\\u0300-\\u036f]', '', 'g')")
    && MIGRACE.includes("translate(v, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')")
    && MIGRACE.includes("split_part(v, ',', 1)"))
}

console.log('\n== Klíč dodavatele: tvar, který přijme databáze ==')
{
  ok('platný klíč podle IČO', jePlatnyKlicDodavatele('ico:12345679'))
  ok('klíč s neplatným IČO ne', !jePlatnyKlicDodavatele('ico:12345678') && !jePlatnyKlicDodavatele('ico:123'))
  ok('platný klíč podle názvu (doklad bez IČO)', jePlatnyKlicDodavatele('nazev:pekarna novak'))
  ok('nenormalizovaný název jako klíč ne', !jePlatnyKlicDodavatele('nazev:Pekárna Novák') && !jePlatnyKlicDodavatele('nazev:pekarna novak s r o'))
  ok('nesmysl a prázdno ne', !jePlatnyKlicDodavatele('pekarna') && !jePlatnyKlicDodavatele('') && !jePlatnyKlicDodavatele(null))
  ok('migrace hlídá tentýž tvar klíče (CHECK na dodavatel_kategorie.klic)',
    MIGRACE.includes("klic ~ '^(ico:[0-9]{8}|nazev:[a-z0-9]+( [a-z0-9]+)*)$'"))
  // Zrušení: jen tvar klíče (CHECK), ne dnešní normalizace — v TS i v databázi.
  ok('zrušení: tvar klíče v TS = CHECK tabulky = kontrola zrušení v app.dodavatel_klic_chyba (doslova v SQL)',
    MIGRACE.includes(`and klic ~ '${VZOR_KLICE_DODAVATELE}'),`)
    && MIGRACE.includes(`and p_klic ~ '${VZOR_KLICE_DODAVATELE}' then`))
  ok('zrušení: klíč podle dřívější normalizace má platný tvar, ač ho dnešní normalizace nedá; nesmysl ne',
    jeTvarKliceDodavatele('nazev:krok115 kos s r o') && !jePlatnyKlicDodavatele('nazev:krok115 kos s r o')
    && jeTvarKliceDodavatele('ico:22222227') && jeTvarKliceDodavatele('nazev:pekarna novak')
    && !jeTvarKliceDodavatele('pivovar') && !jeTvarKliceDodavatele('nazev:Pekárna') && !jeTvarKliceDodavatele('ico:123')
    && !jeTvarKliceDodavatele('') && !jeTvarKliceDodavatele(null) && !jeTvarKliceDodavatele(`nazev:${'a'.repeat(300)}`))
  ok('doklad bez IČO: jiný název je jiný dodavatel',
    normalizovatNazevDodavatele('Pekárna Novák s. r. o.') === normalizovatNazevDodavatele('Pekárna Novák')
    && normalizovatNazevDodavatele('Pekárna Nováková') !== normalizovatNazevDodavatele('Pekárna Novák'))
}

/* --- 2. Návrh kategorie dodavatele ------------------------------------------- */

console.log('\n== Návrh kategorie dodavatele (jen navrhuje) ==')
{
  const kodyMigrace = [...MIGRACE.matchAll(/^\s*\('[^']+',\s*'[^']+',\s*'(?:jidlo|napoj|ne)',\s*'\d+',\s*\d+,\s*'([a-z_]+)'\)/gm)].map((m) => m[1])
  ok(`kódy výchozí sady v TS = kódy v migraci (22) — naměřeno v migraci: ${kodyMigrace.length}`,
    kodyMigrace.length === 22 && kodyMigrace.join(',') === KODY_VYCHOZI_SADY.join(','))
  ok('každé pravidlo míří na kód z výchozí sady a má aspoň jedno slovo bez diakritiky',
    PRAVIDLA_NAZVU.every((p) => KODY_VYCHOZI_SADY.includes(p.kod) && p.slova.length > 0
      && p.slova.every((s) => normalizovatNazevDodavatele(s) === s)))

  const K = (id, kod, aktivni = true) => ({ id, nazev: kod, skupina: 'S', kod, aktivni })
  const kategorie = KODY_VYCHOZI_SADY.map((kod) => K(`k-${kod}`, kod))
  const d = (nazev, jine = {}) => ({ nazev, pocet: 3, bez_kategorie: 3, k_zarazeni: 3, kategorie_historie: null, historie_pocet: 0, ...jine })

  const prazdroj = navrhnoutKategoriiDodavatele(d('Plzeňský Prazdroj, a. s.'), kategorie)
  ok('Plzeňský Prazdroj → Pivo (podle názvu, jistě)', prazdroj?.kategorieId === 'k-pivo' && prazdroj?.zdroj === 'nazev')
  ok('ČEZ, PRE i innogy → Energie a voda',
    ['ČEZ Prodej, a.s.', 'PRE distribuce, a.s.', 'innogy Energie, s.r.o.', 'Pražská energetika, a.s.']
      .every((n) => navrhnoutKategoriiDodavatele(d(n), kategorie)?.kategorieId === 'k-energie'))
  const makro = navrhnoutKategoriiDodavatele(d('MAKRO Cash & Carry ČR s.r.o.'), kategorie)
  ok('MAKRO → jen tip Potraviny a suroviny (obecný dodavatel)', makro?.kategorieId === 'k-potraviny' && makro?.zdroj === 'nazev_obecny')
  ok('neznámý dodavatel → žádný návrh', navrhnoutKategoriiDodavatele(d('Restaurace U Kocoura'), kategorie) === null)
  ok('slovo jen uvnitř jiného slova se nepočítá (Prepravni ≠ PRE)', pravidloProNazev('Přepravní služby Novák') === null)
  ok('vypnutá kategorie se nenavrhne',
    navrhnoutKategoriiDodavatele(d('Plzeňský Prazdroj'), kategorie.map((k) => (k.kod === 'pivo' ? { ...k, aktivni: false } : k))) === null)
  // Totéž pro větev HISTORIE (kontrola výš zkouší jen název): 3 ze 3
  // zařazených ve vypnuté kategorii, název bez pravidla → žádný návrh, nic
  // předvybraného (výběr vypnutou kategorii nenabízí, předvolba by v něm
  // nebyla). Se zapnutou kategorií by historie navrhla — pojistka, že data
  // větev historie opravdu spouštějí.
  {
    const kocour = d('Restaurace U Kocoura', { pocet: 3, bez_kategorie: 0, k_zarazeni: 0, kategorie_historie: 'k-ostatni', historie_pocet: 3 })
    const sVypnutou = kategorie.map((k) => (k.kod === 'ostatni' ? { ...k, aktivni: false } : k))
    const navrhVypnuta = navrhnoutKategoriiDodavatele(kocour, sVypnutou)
    const predvolba = predvolbaKategorieDodavatele(null, navrhVypnuta)
    const seZapnutou = navrhnoutKategoriiDodavatele(kocour, kategorie)
    ok(`vypnutá kategorie se nenavrhne ani z historie (3 ze 3 zařazených) a nepředvybere; zapnutá z historie ano — naměřeno: ${
      JSON.stringify(navrhVypnuta)} | předvolba „${predvolba}“ | zapnutá ${seZapnutou?.kategorieId ?? 'nic'}/${seZapnutou?.zdroj ?? '-'}`,
      navrhVypnuta === null && predvolba === ''
      && seZapnutou?.kategorieId === 'k-ostatni' && seZapnutou?.zdroj === 'historie')
  }
  const historie = navrhnoutKategoriiDodavatele(
    d('Plzeňský Prazdroj', { pocet: 5, bez_kategorie: 2, kategorie_historie: 'k-ostatni', historie_pocet: 2 }), kategorie)
  ok('historie (2 ze 3 zařazených) má přednost před názvem', historie?.kategorieId === 'k-ostatni' && historie?.zdroj === 'historie')
  ok('historie s menšinou (2 z 4 zařazených) ustoupí názvu',
    navrhnoutKategoriiDodavatele(d('Plzeňský Prazdroj', { pocet: 4, bez_kategorie: 0, kategorie_historie: 'k-ostatni', historie_pocet: 2 }), kategorie)
      ?.kategorieId === 'k-pivo')
  ok('jediná zařazená faktura historií není',
    navrhnoutKategoriiDodavatele(d('Restaurace U Kocoura', { pocet: 2, bez_kategorie: 1, kategorie_historie: 'k-ostatni', historie_pocet: 1 }), kategorie) === null)
  // Nezařazené doklady ke kontrole, upomínky a duplicity nejsou k hromadnému
  // zařazení (k_zarazeni), ale zařazené taky ne: 6 faktur = 3 v Potravinách,
  // 2 ke kontrole a 1 k zařazení (bez kategorie 3, k zařazení 1).
  {
    const ke = navrhnoutKategoriiDodavatele(
      d('Restaurace U Kocoura', { pocet: 6, bez_kategorie: 3, k_zarazeni: 1, kategorie_historie: 'k-potraviny', historie_pocet: 3 }), kategorie)
    const dup = navrhnoutKategoriiDodavatele(
      d('Restaurace U Kocoura', { pocet: 6, bez_kategorie: 2, k_zarazeni: 0, kategorie_historie: 'k-potraviny', historie_pocet: 4 }), kategorie)
    ok(`historie: doklady ke kontrole a duplicity bez kategorie se mezi zařazené nepočítají — 3 ze 3 a 4 ze 4 — naměřeno: ${ke?.duvod ?? 'nic'} | ${dup?.duvod ?? 'nic'}`,
      ke?.kategorieId === 'k-potraviny' && ke?.zdroj === 'historie' && ke?.duvod.startsWith('3 z 3 ')
      && dup?.kategorieId === 'k-potraviny' && dup?.duvod.startsWith('4 z 4 '))
  }
  // Osiřelé potvrzení: podle názvu platí dál (paragon bez IČO návrh dostane),
  // pod vlastním nebo sporným IČO nic nenavrhne, IČO bez faktur navrhne nové faktuře.
  const OSIRELE = {
    nazev: { klic: 'nazev:krok115 kos', ico_vlastni: false, ico_sporne: false },
    vlastni: { klic: 'ico:21249946', ico_vlastni: true, ico_sporne: false },
    sporne: { klic: 'ico:22222227', ico_vlastni: false, ico_sporne: true },
    bezFaktur: { klic: 'ico:77777778', ico_vlastni: false, ico_sporne: false },
  }
  {
    const nazev = duvodOsireleVychozi(OSIRELE.nazev, true)
    const vlastni = duvodOsireleVychozi(OSIRELE.vlastni, true)
    const sporne = duvodOsireleVychozi(OSIRELE.sporne, true)
    const bezFaktur = duvodOsireleVychozi(OSIRELE.bezFaktur, true)
    ok(`osiřelé potvrzení: podle názvu platí dál, vlastní a sporné IČO nic nenavrhne, IČO bez faktur navrhne nové faktuře — naměřeno: ${
      [nazev, vlastni, sporne, bezFaktur].map((t) => t.slice(0, 40)).join(' | ')}`,
      /Platí dál/.test(nazev) && /dostanou\s+jako návrh/.test(nazev) && !/nic nenavrhne/.test(nazev)
      && /IČO vaší firmy/.test(vlastni) && /nic nenavrhne/.test(vlastni)
      && /víc různých dodavatelů/.test(sporne) && /nic nenavrhne/.test(sporne)
      && /Nová faktura s tímto IČO/.test(bezFaktur) && !/nic nenavrhne/.test(bezFaktur)
      && new Set([nazev, vlastni, sporne, bezFaktur]).size === 4)
  }
  // Na VYPNUTOU kategorii spoušť návrhu nic nenavrhne (bere jen aktivní,
  // krok115 „Vrabec“) — ať je klíč jakýkoli, text nesmí slibovat návrh.
  {
    const vypnute = Object.fromEntries(Object.entries(OSIRELE).map(([k, d]) => [k, duvodOsireleVychozi(d, false)]))
    ok(`osiřelé potvrzení na vypnutou kategorii: u názvu, IČO bez faktur, sporného i vlastního IČO nic nenavrhne — naměřeno: ${
      Object.entries(vypnute).map(([k, t]) => `${k}=${t.slice(0, 30)}`).join(' | ')}`,
      Object.values(vypnute).every((t) => /Kategorie je vypnutá/.test(t) && /nic nenavrhne/.test(t)
        && !/jako návrh/.test(t) && !/začne se zase navrhovat/.test(t)))
  }
  // Výchozí pohled Kategorií dodavatelů: jen ti, u kterých je co potvrdit
  // nebo zařadit. Duplicita nebo odmítnutá faktura bez kategorie (bez_kategorie
  // > 0, ale v nákladech 0) dodavatele nedrží; doklad ke kontrole bez
  // potvrzené výchozí kategorie ano.
  {
    const r = (jine) => ({ k_zarazeni: 0, kategorie_vychozi: null, bez_kategorie_v_nakladech: 0, bez_kategorie: 0, ...jine })
    const pripady = {
      kZarazeniSVychozi: dodavatelCekaNaRozhodnuti(r({ k_zarazeni: 2, kategorie_vychozi: 'k-pivo', bez_kategorie_v_nakladech: 2, bez_kategorie: 2 })),
      kZarazeniBezVychozi: dodavatelCekaNaRozhodnuti(r({ k_zarazeni: 1, bez_kategorie_v_nakladech: 1, bez_kategorie: 1 })),
      keKontroleBezVychozi: dodavatelCekaNaRozhodnuti(r({ bez_kategorie_v_nakladech: 2, bez_kategorie: 2 })),
    }
    const nepatri = {
      hotovyZbylaDuplicita: dodavatelCekaNaRozhodnuti(r({ kategorie_vychozi: 'k-potraviny', bez_kategorie: 2 })),
      bezVychoziJenDuplicita: dodavatelCekaNaRozhodnuti(r({ bez_kategorie: 1 })),
      hotovyKeKontrole: dodavatelCekaNaRozhodnuti(r({ kategorie_vychozi: 'k-potraviny', bez_kategorie_v_nakladech: 3, bez_kategorie: 8 })),
      vseZarazeno: dodavatelCekaNaRozhodnuti(r({})),
    }
    ok(`výchozí pohled: k zařazení nebo bez výchozí kategorie s fakturou z nákladů ano; zbylá duplicita či doklad ke kontrole u hotového dodavatele ne — naměřeno: ${
      JSON.stringify({ ...pripady, ...nepatri })}`,
      Object.values(pripady).every((v) => v === true) && Object.values(nepatri).every((v) => v === false))
  }
  ok('upozornění: vlastní IČO a sporné IČO', /IČO vaší firmy/.test(upozorneniKIcu({ ico_vlastni: true, ico_sporne: false, ico: '21249946' }) ?? '')
    && /víc různých dodavatelů/.test(upozorneniKIcu({ ico_vlastni: false, ico_sporne: true, ico: '22222227' }) ?? '')
    && upozorneniKIcu({ ico_vlastni: false, ico_sporne: false, ico: '12345679' }) === null)

  // Předvybraná volba: potvrzená > jistý návrh > nic. Obecný dodavatel jen tip.
  ok('předvolba: MAKRO (obecný dodavatel) se nepředvybere — majitel vybírá sám',
    predvolbaKategorieDodavatele(null, makro) === '')
  ok('předvolba: jistý návrh podle názvu (Prazdroj → Pivo) i z historie se předvybere',
    predvolbaKategorieDodavatele(null, prazdroj) === 'k-pivo' && predvolbaKategorieDodavatele(null, historie) === 'k-ostatni')
  ok('předvolba: potvrzená výchozí kategorie má přednost před návrhem; bez návrhu nic',
    predvolbaKategorieDodavatele('k-vino', prazdroj) === 'k-vino' && predvolbaKategorieDodavatele(null, null) === '')

  // Výběr kategorie: vypnutou kategorii, kterou faktura/dodavatel drží, nabídne
  // (jinak by „Uložit" bez změny výběru kategorii zrušil); jiné vypnuté ne.
  const ciselnik = [
    { id: 'a', nazev: 'Pivo', skupina: 'Suroviny', aktivni: false },
    { id: 'b', nazev: 'Víno', skupina: 'Suroviny', aktivni: true },
    { id: 'c', nazev: 'Nájem', skupina: 'Prostory', aktivni: true },
    { id: 'd', nazev: 'Odpad', skupina: 'Prostory', aktivni: false },
  ]
  const ploche = (skupiny) => skupiny.map((s) => `${s.skupina}:${s.volby.map((v) => `${v.id}=${v.nazev}`).join('|')}`).join(' / ')
  ok(`výběr kategorie: držená vypnutá kategorie je mezi volbami jako „(vypnutá)", jiná vypnutá ne — naměřeno: ${ploche(volbyKategorie(ciselnik, 'a'))}`,
    ploche(volbyKategorie(ciselnik, 'a')) === 'Suroviny:a=Pivo (vypnutá)|b=Víno / Prostory:c=Nájem')
  ok('výběr kategorie: bez držené nebo s aktivní drženou jen aktivní kategorie',
    ploche(volbyKategorie(ciselnik, null)) === 'Suroviny:b=Víno / Prostory:c=Nájem'
    && ploche(volbyKategorie(ciselnik, 'c')) === 'Suroviny:b=Víno / Prostory:c=Nájem')

  // Vlastní IČO firmy: prázdné nebo neplatné = upozornění (dnes ostrá DB: neplatné).
  const neplatne = upozorneniIcaFirmy('12345678')
  ok(`IČO firmy neprojde kontrolní číslicí → upozornění „neplatné" — naměřeno: ${neplatne}`,
    /neplatné/.test(neplatne ?? '') && /víc různých dodavatelů/.test(neplatne ?? ''))
  ok('IČO firmy prázdné nebo chybí → upozornění „nemá vyplněné"',
    [null, undefined, '', '   '].every((x) => /nemá v nastavení vyplněné IČO/.test(upozorneniIcaFirmy(x) ?? '')))
  ok('platné IČO firmy (i s CZ a mezerami) → bez upozornění',
    upozorneniIcaFirmy('21249946') === null && upozorneniIcaFirmy(' CZ 21249946 ') === null)
}

/* --- 3. Přehled nákladů ------------------------------------------------------ */

console.log('\n== Náklady podle kategorie: jen CZK, měny zvlášť, úplnost ==')
{
  const kat = [
    { id: 'pivo', skupina: 'Suroviny a zboží', nazev: 'Pivo', cogs: 'napoj', ucet: '504', poradi: 30, aktivni: true },
    { id: 'potr', skupina: 'Suroviny a zboží', nazev: 'Potraviny a suroviny', cogs: 'jidlo', ucet: '501', poradi: 10, aktivni: true },
    { id: 'ener', skupina: 'Prostory a energie', nazev: 'Energie a voda', cogs: 'ne', ucet: '502', poradi: 220, aktivni: true },
    { id: 'naje', skupina: 'Prostory a energie', nazev: 'Nájem', cogs: 'ne', ucet: '518', poradi: 210, aktivni: false },
  ]
  const r = (oddil, kategorie, mena, pocet, castka, nulovych = 0, s_navrhem = 0) =>
    ({ oddil, kategorie, mena, pocet, castka_haleru: castka, nulovych, s_navrhem })
  const p = sestavPrehledNakladu([
    r('naklad', 'pivo', 'CZK', 2, 150000),
    r('naklad', 'potr', 'CZK', 1, '200000'),
    r('naklad', 'ener', 'CZK', 1, 30000),
    r('naklad', 'naje', 'CZK', 1, 50000),
    r('naklad', null, 'CZK', 2, 40000, 1, 1),
    r('naklad', 'pivo', 'EUR', 2, 100000),
    r('naklad', null, 'EUR', 1, 500, 0, 0),
    r('naklad', 'cizi', 'CZK', 1, 700),
    r('upominka', null, 'CZK', 2, 13000),
    r('ke_kontrole', null, 'CZK', 2, 1443),
    r('bez_duzp', null, 'CZK', 2, 999),
  ], kat)
  ok(`hlavní součet jen CZK (kategorie + nezařazené + mimo číselník) — naměřeno: ${p.celkemHaleru}`,
    p.celkemHaleru === 150000 + 200000 + 30000 + 50000 + 40000 + 700)
  ok('jiná měna zvlášť: EUR 2 faktury Pivo + 1 nezařazená, nesečteno s CZK',
    p.jineMeny.length === 1 && p.jineMeny[0].mena === 'EUR' && p.jineMeny[0].castkaHaleru === 100500 && p.jineMeny[0].pocet === 3
    && p.jineMeny[0].radky.some((x) => x.nazev === 'Pivo' && x.castkaHaleru === 100000)
    && p.jineMeny[0].radky.some((x) => x.nazev === 'Nezařazeno' && x.castkaHaleru === 500))
  ok('Nezařazeno v CZK: 2 faktury, 400 Kč, 1 s návrhem', p.nezarazeno.pocet === 2 && p.nezarazeno.castkaHaleru === 40000 && p.nezarazeno.sNavrhem === 1)
  ok('skupiny v pořadí číselníku s mezisoučty: Suroviny (3 500 Kč) před Prostory (800 Kč)',
    p.skupiny[0].skupina === 'Suroviny a zboží' && p.skupiny[0].castkaHaleru === 350000
    && p.skupiny[1].skupina === 'Prostory a energie' && p.skupiny[1].castkaHaleru === 80000)
  ok('kategorie ve skupině podle pořadí: Potraviny (10) před Pivem (30), Nájem (210) před Energií (220)',
    p.skupiny[0].kategorie.map((k) => k.id).join(',') === 'potr,pivo' && p.skupiny[1].kategorie.map((k) => k.id).join(',') === 'naje,ener')
  ok('vypnutá kategorie se v přehledu ukáže (staré faktury ji drží)', p.skupiny[1].kategorie.some((k) => k.id === 'naje' && !k.aktivni))
  ok('kategorie mimo číselník nezmizí: vlastní skupina na konci', p.skupiny.at(-1)?.skupina === NEZNAMA_SKUPINA && p.skupiny.at(-1)?.castkaHaleru === 700)
  ok('foodcost = jídlo (2 000 Kč), beverage cost = nápoj jen v CZK (1 500 Kč)', p.foodcostHaleru === 200000 && p.beverageHaleru === 150000)
  ok('upomínky zvlášť, mimo součet', p.upominky.length === 1 && p.upominky[0].castkaHaleru === 13000)
  // Upomínky po měnách (kontrola výš má jen CZK, takže by nepoznala, že se
  // měna upomínky zahodí): 50 EUR a 1 Kč jsou dva řádky, nesečtené.
  {
    const tvar = JSON.stringify(sestavPrehledNakladu([r('upominka', null, 'EUR', 1, 5000), r('upominka', null, 'CZK', 1, 100)], kat)
      .upominky.map((x) => [x.mena, x.pocet, x.castkaHaleru]))
    ok(`upomínky po měnách: 50 EUR a 1 Kč jako dva řádky (CZK první), nesečtené — naměřeno: ${tvar}`,
      tvar === JSON.stringify([['CZK', 1, 100], ['EUR', 1, 5000]]))
  }
  ok('úplnost: nezařazené (i v EUR), bez DUZP, s částkou 0, ke kontrole — přehled není úplný',
    p.uplnost.nezarazenych === 3 && p.uplnost.bezDuzp === 2 && p.uplnost.sNulovouCastkou === 1 && p.uplnost.keKontrole === 2 && !p.uplnost.uplny)
  // Každý ukazatel SÁM (kontrola výš má neúplné všechny čtyři naráz, takže
  // by nepoznala vypuštění jednoho z nich): nad jedním zařazeným nákladem
  // přibude vždy jen jeden důvod neúplnosti.
  {
    const jen = (radky) => sestavPrehledNakladu([r('naklad', 'pivo', 'CZK', 1, 100), ...radky], kat).uplnost.uplny
    const neuplne = {
      keKontrole: jen([r('ke_kontrole', null, 'CZK', 1, 1443)]),
      bezDuzp: jen([r('bez_duzp', null, 'CZK', 1, 999)]),
      sNulovouCastkou: jen([r('naklad', 'pivo', 'CZK', 1, 0, 1)]),
      nezarazena: jen([r('naklad', null, 'CZK', 1, 500)]),
    }
    const nic = jen([])
    ok(`úplnost: každý ukazatel sám (ke kontrole, bez DUZP, s částkou 0, nezařazená) udělá přehled neúplným, bez nich úplný — naměřeno: ${
      JSON.stringify({ ...neuplne, nic })}`,
      Object.values(neuplne).every((v) => v === false) && nic === true)
  }
  const poMenach = (c) => JSON.stringify(c.map((x) => [x.mena, x.pocet, x.castkaHaleru]))
  ok(`úplnost v penězích po měnách: nezařazené 400 Kč a zvlášť 5 EUR, bez DUZP 9,99 Kč, ke kontrole 14,43 Kč — naměřeno: ${
    poMenach(p.uplnost.nezarazenoCastky)} ${poMenach(p.uplnost.bezDuzpCastky)} ${poMenach(p.uplnost.keKontroleCastky)}`,
    poMenach(p.uplnost.nezarazenoCastky) === JSON.stringify([['CZK', 2, 40000], ['EUR', 1, 500]])
    && poMenach(p.uplnost.bezDuzpCastky) === JSON.stringify([['CZK', 2, 999]])
    && poMenach(p.uplnost.keKontroleCastky) === JSON.stringify([['CZK', 2, 1443]]))
  ok('prázdný přehled je úplný a nulový', (() => {
    const x = sestavPrehledNakladu([], kat)
    return x.celkemHaleru === 0 && x.skupiny.length === 0 && x.uplnost.uplny
  })())
  ok('prázdná měna = CZK, malá písmena a mezery srovná', menaNeboCzk('') === 'CZK' && menaNeboCzk(null) === 'CZK' && menaNeboCzk(' eur ') === 'EUR')
  ok('prázdná měna z databáze jde do hlavního součtu', sestavPrehledNakladu([r('naklad', 'pivo', '', 1, 100)], kat).celkemHaleru === 100)

  ok('období: měsíc 2025-02 = 1.–28. 2.', (() => {
    const o = obdobiZParametru('2025-02', '2026-11-25')
    return o.od === '2025-02-01' && o.do === '2025-02-28' && o.klic === '2025-02'
  })())
  ok('období: přestupný únor 2024 do 29.', obdobiZParametru('2024-02', '2026-11-25').do === '2024-02-29')
  ok('období: rok 2025 = celý rok', (() => {
    const o = obdobiZParametru('2025', '2026-11-25')
    return o.od === '2025-01-01' && o.do === '2025-12-31'
  })())
  ok('období: nesmysl nebo prázdné = letošní rok', obdobiZParametru('abc', '2026-11-25').od === '2026-01-01'
    && obdobiZParametru(undefined, '2026-11-25').do === '2026-12-31' && obdobiZParametru('2025-13', '2026-11-25').klic === '2026')
}

/* --- 4. Obrazovky ------------------------------------------------------------ */

console.log('\n== Obrazovky: přístup prvním řádkem, data jen přes RPC ==')
{
  const STRANKY = {
    'app/[rozsah]/finance/faktury/prehledy/kategorie/page.tsx': 'faktury.read',
    'app/[rozsah]/finance/faktury/dodavatele/kategorie/page.tsx': 'faktury.read',
    'app/[rozsah]/finance/kategorie-nakladu/page.tsx': 'finance.read',
  }
  for (const [soubor, pravo] of Object.entries(STRANKY)) {
    ok(`${soubor} existuje`, existsSync(soubor))
    if (!existsSync(soubor)) continue
    const z = bezKomentaru(cist(soubor))
    const funkce = z.slice(z.indexOf('export default async function'))
    // Tělo stránky začíná za podpisem (parametry jsou na víc řádcích).
    const telo = funkce.slice(funkce.indexOf(') {') + 3)
    const prvni = telo.split('\n').map((s) => s.trim()).filter(Boolean)
    const iPristup = telo.indexOf(`zkusPristup(tenantId, '${pravo}'`)
    const iData = Math.min(...['.rpc(', '.from(', 'searchParams'].map((x) => (telo.indexOf(x) < 0 ? Infinity : telo.indexOf(x))))
    ok(`${soubor}: první řádek rozsah, druhý pobočka ven, pak zkusPristup('${pravo}') dřív než jakákoli data — naměřeno: ${JSON.stringify(prvni.slice(0, 2))}`,
      prvni[0] === 'const { rozsah } = await params' && prvni[1] === 'if (!jeRozsahFirmy(rozsah)) return null'
      && iPristup > 0 && iPristup < iData)
  }
  const prehled = bezKomentaru(cistJestli('app/[rozsah]/finance/faktury/prehledy/kategorie/page.tsx'))
  ok('přehled nákladů počítá z RPC naklady_podle_kategorie a skládá ho sestavPrehledNakladu (žádný vlastní součet faktur)',
    prehled.includes(".rpc('naklady_podle_kategorie'") && prehled.includes('sestavPrehledNakladu(')
    && !prehled.includes(".from('faktury')"))
  ok('rozpad kategorie na faktury z RPC faktury_nakladu (tatáž definice jako součet)', prehled.includes(".rpc('faktury_nakladu'"))
  const prehledy = bezKomentaru(cistJestli('app/[rozsah]/finance/faktury/prehledy/page.tsx'))
  ok('nové obrazovky jsou dosažitelné: Přehledy Faktur odkazují na obě, přehled nákladů na číselník',
    prehledy.includes('/finance/faktury/prehledy/kategorie`') && prehledy.includes('/finance/faktury/dodavatele/kategorie`')
    && prehled.includes('/finance/kategorie-nakladu`'))
  const dodavatele = bezKomentaru(cistJestli('app/[rozsah]/finance/faktury/dodavatele/kategorie/page.tsx'))
  ok('kategorie dodavatelů z RPC kategorie_dodavatelu, návrh z navrhnoutKategoriiDodavatele',
    dodavatele.includes(".rpc('kategorie_dodavatelu'") && dodavatele.includes('navrhnoutKategoriiDodavatele('))
  ok('tlačítka Potvrdit a Zařadit jen pro toho, komu to databáze dovolí (smi_potvrdit_kategorii_dodavatele)',
    dodavatele.includes(".rpc('smi_potvrdit_kategorii_dodavatele'"))
  ok('kategorie dodavatelů: předvolba z predvolbaKategorieDodavatele, upozornění na IČO firmy z upozorneniIcaFirmy',
    dodavatele.includes('predvolbaKategorieDodavatele(') && dodavatele.includes('upozorneniIcaFirmy(')
    && dodavatele.includes(".from('tenants').select('ico')"))
  const financePrehled = bezKomentaru(cistJestli('app/[rozsah]/finance/page.tsx'))
  ok('Finance → Přehled: karta Náklady podle kategorie odkazuje na náklady z faktur (s právem Faktur) i na číselník',
    financePrehled.includes("canSee(pristup.ctx, 'faktury.read') ? (")
    && financePrehled.includes('/finance/faktury/prehledy/kategorie`}>Náklady z faktur podle kategorie')
    && financePrehled.includes('/finance/kategorie-nakladu`}>Kategorie nákladů'))
  ok('přehled nákladů ukazuje v úplnosti i peníze po měnách (nezařazené, bez DUZP, ke kontrole)',
    ['nezarazenoCastky', 'bezDuzpCastky', 'keKontroleCastky'].every((x) => prehled.includes(`castkyPoMenach(prehled.uplnost.${x})`)))
  const akce = bezKomentaru(cistJestli('app/[rozsah]/finance/faktury/kategorie-akce.ts'))
  ok('akce Faktur volají jen RPC (žádný přímý zápis kategorie do faktury)',
    akce.includes(".rpc('nastavit_kategorii_faktury'") && akce.includes(".rpc('nastavit_kategorii_dodavatele'")
    && akce.includes(".rpc('zaradit_faktury_dodavatele'") && !/\.from\('faktury'\)/.test(akce) && !/\.from\('dodavatel_kategorie'\)/.test(akce))
  ok('zařazení posílá počet ze suchého běhu, kategorii ne (bere ji databáze)',
    /zaradit_faktury_dodavatele',\s*\{\s*p_tenant:[^}]*p_klic:[^}]*p_pocet:[^}]*\}/.test(akce)
    && !/zaradit_faktury_dodavatele',\s*\{[^}]*p_kategorie/.test(akce))
  ok('zařazení posílá i otisk sady ze suchého běhu a tlačítko ho nese (d.otisk)',
    /zaradit_faktury_dodavatele',\s*\{[^}]*p_otisk:\s*otisk[^}]*\}/.test(akce)
    && dodavatele.includes('<input type="hidden" name="otisk" value={d.otisk} />'))
  ok('zrušení výchozí kategorie má vlastní akci (p_kategorie: null) a potvrzení prázdnou volbu odmítne',
    /export async function zrusitKategoriiDodavatele[\s\S]*?nastavit_kategorii_dodavatele',\s*\{[^}]*p_kategorie:\s*null[^}]*\}/.test(akce)
    && /export async function potvrditKategoriiDodavatele[\s\S]*?if \(kategorie === null\) chyba\(/.test(akce)
    && dodavatele.includes('action={zrusitKategoriiDodavatele}'))
  ok('výběry kategorie na obou obrazovkách z volbyKategorie s drženou kategorií, ne jen z aktivních',
    prehled.includes('volbyKategorie(kategorie, f.kategorie)') && dodavatele.includes('volbyKategorie(kategorie, d.kategorie_vychozi)')
    && !/aktivni\.filter\(\(k\) => k\.skupina/.test(prehled) && !/aktivni\.filter\(\(k\) => k\.skupina/.test(dodavatele))
  ok('kategorie dodavatelů: osiřelá potvrzení zvlášť s tlačítkem Zrušit, ne mezi běžnými dodavateli',
    dodavatele.includes('radky.filter((d) => d.osirela)') && dodavatele.includes('radky.filter((d) => !d.osirela)')
    && dodavatele.includes('osirele.map((d) =>'))
  ok('kategorie dodavatelů: u osiřelého potvrzení důvod z duvodOsireleVychozi i podle toho, jestli je kategorie zapnutá, nadpis netvrdí, že nic nenavrhnou',
    dodavatele.includes('{duvodOsireleVychozi(d, vychozi?.aktivni === true)}') && !dodavatele.includes('dnes nic nenavrhnou')
    && !dodavatele.includes('Žádná faktura teď tomuhle dodavateli nepatří'))
  // Výchozí pohled stojí na dodavatelCekaNaRozhodnuti (zbylá duplicita ho
  // nedrží), prázdný stav netvrdí, že všechny faktury mají kategorii;
  // tlačítko Zařadit na suchém běhu (k_zarazeni).
  ok('kategorie dodavatelů: výchozí pohled z dodavatelCekaNaRozhodnuti, prázdný stav netvrdí „všechny mají kategorii“, tlačítko Zařadit s počtem k zařazení',
    dodavatele.includes('vsichni.filter(dodavatelCekaNaRozhodnuti)')
    && !dodavatele.includes('d.bez_kategorie > 0') && !dodavatele.includes('Všechny faktury mají kategorii')
    && !dodavatele.includes('s nezařazenými fakturami')
    && dodavatele.includes('<input type="hidden" name="pocet" value={d.k_zarazeni} />')
    && dodavatele.includes('Zařadit {faktur(d.k_zarazeni)} do')
    && dodavatele.includes('vychozi?.aktivni && d.k_zarazeni > 0 ?')
    && !/d\.bez_kategorie\}\s*\/>/.test(dodavatele) && !dodavatele.includes('faktur(d.bez_kategorie)'))
  ok('přehled dodavatelů: sloupec bez_kategorie_v_nakladech v obou funkcích migrace i v typu řádku, z app.naklady_oddil',
    (MIGRACE.match(/pocet integer, bez_kategorie integer, bez_kategorie_v_nakladech integer,/g) ?? []).length === 2
    && /count\(\*\) filter \(where r\.kat is null and r\.oddil is not null\)\)::integer as bez_nakl_s/.test(MIGRACE)
    && /app\.naklady_oddil\(f\.archivovano, f\.duplicita, f\.stav, f\.ke_kontrole, f\.duzp\) as oddil/.test(MIGRACE)
    && /\n\s+bez_kategorie_v_nakladech: number\n/.test(cist('lib/finance-kategorie-navrh.ts')))
  ok('kategorie dodavatelů: u vypnuté výchozí kategorie s fakturami k zařazení vysvětlení, proč chybí tlačítko Zařadit',
    dodavatele.includes('vychozi && !vychozi.aktivni && d.k_zarazeni > 0 ?')
    && dodavatele.includes('Výchozí kategorie je vypnutá — faktury do ní zařadit nejde.'))
  ok('kategorie dodavatelů: text o hromadném zařazení zmiňuje i faktury bez DUZP',
    /Hromadně se zařazují faktury, které se počítají do nákladů, a faktury, kterým k tomu chybí jen DUZP/.test(dodavatele))
  {
    /** Tělo jedné exportované akce (do další exportované funkce). */
    const teloAkce = (jmeno) => {
      const i = akce.indexOf(`export async function ${jmeno}(`)
      if (i < 0) return ''
      const dalsi = akce.indexOf('\nexport async function ', i + 1)
      return akce.slice(i, dalsi < 0 ? undefined : dalsi)
    }
    const zrusit = teloAkce('zrusitKategoriiDodavatele')
    const potvrdit = teloAkce('potvrditKategoriiDodavatele')
    ok('zrušení výchozí kategorie kontroluje jen tvar klíče (jeTvarKliceDodavatele), potvrzení dnešní normalizaci',
      zrusit.includes('if (!jeTvarKliceDodavatele(klic)) chyba(') && !zrusit.includes('jePlatnyKlicDodavatele(')
      && potvrdit.includes('if (!jePlatnyKlicDodavatele(klic)') && !potvrdit.includes('jeTvarKliceDodavatele('))
  }
  ok('přehled nákladů neslibuje doplnění DUZP, které aplikace neumí',
    !prehled.includes('dokud DUZP nedoplníte') && prehled.includes('DUZP se u uložené faktury v aplikaci zatím doplnit nedá'))
  const ciselnik = bezKomentaru(cistJestli('app/[rozsah]/finance/kategorie-nakladu/akce.ts'))
  ok('číselník: zápis jen sloupců formuláře (bez kod, bez id)',
    ciselnik.includes(".from('nakladove_kategorie')") && !/\bkod\s*:/.test(ciselnik) && !/\bid\s*:/.test(ciselnik))
  ok('číselník: smazání použité kategorie = hláška „jen vypnout" (23503)',
    ciselnik.includes("'23503'") && /vypnout/i.test(ciselnik))
  /** Každá exportovaná akce má prvním příkazem `await pripravit(` (právo za celou firmu). */
  const kazdaAkcePripravi = (text) => {
    const akceTela = text.split(/\nexport async function /).slice(1)
    return akceTela.length > 0 && akceTela.every((t) => {
      const radky = t.slice(t.indexOf('{\n') + 2).split('\n').map((s) => s.trim()).filter(Boolean)
      return radky.slice(0, 2).some((r) => r.includes('await pripravit('))
    })
  }
  ok('číselník: každá akce nejdřív ověří Zadávat faktury a náklady (finance.manage) za celou firmu',
    kazdaAkcePripravi(ciselnik) && ciselnik.includes("zkusPristup(tenantId, 'finance.manage', TENANT_SCOPE_SEGMENT)"))
  // Práva se v textech pro uživatele jmenují jako v katalogu (20260823120100_catalog.sql,
  // 20260915100000_modul_faktury.sql) — ne „Spravovat finance" ani „Vidět finanční přehled".
  {
    const SOUBORY_KROKU = [
      'app/[rozsah]/finance/kategorie-nakladu/akce.ts', 'app/[rozsah]/finance/kategorie-nakladu/page.tsx',
      'app/[rozsah]/finance/faktury/kategorie-akce.ts', 'app/[rozsah]/finance/faktury/prehledy/kategorie/page.tsx',
      'app/[rozsah]/finance/faktury/dodavatele/kategorie/page.tsx',
    ]
    const spatne = SOUBORY_KROKU.filter((s) => /Spravovat finance|Správ[ayu] financí|Vidět finanční přehled/.test(cistJestli(s)))
    ok(`texty kroku jmenují práva jako katalog — se starým jménem: ${spatne.join(', ') || 'žádný'}`,
      spatne.length === 0
      && cistJestli('app/[rozsah]/finance/kategorie-nakladu/akce.ts').includes('„Zadávat faktury a náklady“')
      && cistJestli('app/[rozsah]/finance/kategorie-nakladu/page.tsx').includes('„Vidět tržby, náklady a faktury“'))
  }
  ok('akce Faktur: každá nejdřív ověří právo za celou firmu a rozsah z formuláře nečte',
    kazdaAkcePripravi(akce) && akce.includes("zkusPristup(tenantId, 'faktury.manage', TENANT_SCOPE_SEGMENT)")
    && !akce.includes("formData.get('rozsah')"))
  for (const rpc of ['nastavit_kategorii_faktury', 'nastavit_kategorii_dodavatele', 'zaradit_faktury_dodavatele',
    'kategorie_dodavatelu', 'naklady_podle_kategorie', 'faktury_nakladu', 'smi_potvrdit_kategorii_dodavatele']) {
    ok(`RPC ${rpc} je v migraci jako veřejná obálka s grantem přihlášenému`,
      MIGRACE.includes(`create function public.${rpc}(`) && new RegExp(`grant execute on function public\\.${rpc}\\([^)]*\\) to authenticated;`).test(MIGRACE))
  }
}

console.log(chyb === 0 ? '\nVŠECHNY KONTROLY PROŠLY' : `\nSELHALO: ${chyb}`)
process.exit(chyb === 0 ? 0 : 1)
