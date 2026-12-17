'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { getContext } from '@/lib/authz'
import { bezpecnyRozsah, getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { naplanovatPushKeZdroji } from '@/lib/komunikace/push-hned'
import { naHalere } from '@/lib/mzdy'
import { funkceNeexistuje } from '@/lib/supabase/dotaz'
import { getServerSupabase } from '@/lib/supabase/server'
import { mesicZFormulare, popisMesice } from '@/lib/zalohy-mesic'
import { naOdpis, type OdpisZalohy } from '@/lib/zalohy-odpis'

/**
 * Zálohy — zápisy.
 *
 * Všechno jde přes průzory v databázi (`vyplatit_zalohu`,
 * `stornovat_zalohu`, `potvrdit_moji_zalohu`,
 * `potvrdit_zalohu_za_zamestnance`). Do tabulky `advances` nemá aplikace
 * právo zapisovat přímo: kdyby měla, dal by se cizí zálohu dopsat
 * i potvrdit.
 *
 * Rozhodnutí padá tam, ne tady. Kontrola přístupu na začátku je první
 * obranná linie (pravidlo 3), ne jediná.
 *
 * PUSH HNED (25. 9. 2026): po výplatě a po potvrzení se upozornění
 * (příjemci, vydávajícímu) pošlou na telefon hned po odpovědi, ne až
 * s plánovačem. Zdroj je záloha a její id se bere z odpovědi DATABÁZE,
 * ne z formuláře. Volá se až po kontrole chyby — co se nezapsalo, nemá
 * co posílat.
 */

/**
 * Kam se po zápisu vrací. Od 24. 9. jsou Zálohy záložkou Docházky;
 * stará /zalohy by sice přesměrovala, ale s hláškou v adrese by to byla
 * zbytečná zajížďka navíc — a revalidatePath na starou cestu by
 * obnovil stránku, která už neexistuje.
 */
const adresaZaloh = (rozsah: string) => `/${rozsah}/dochazka/zalohy`

/** Moje docházka → Zálohy: tam je karta se zálohami k potvrzení. */
const adresaMychZaloh = (rozsah: string) => `/${rozsah}/dochazka/moje-zalohy`

/** Co bylo ve formuláři — po chybě se vrátí do polí, ať se nepíše znovu. */
export type HodnotyZalohy = {
  zamestnanec: string
  castka: string
  poznamka: string
  /** Měsíc, ke kterému záloha patří (YYYY-MM-01), jak byl vybraný. */
  mesic: string
  /** Pobočka výdeje — jen z karty zaměstnance, v Zálohách je z adresy. */
  pobocka?: string
}

export type StavVyplaceni =
  | { stav: 'nic' }
  | { stav: 'chyba'; text: string; hodnoty?: HodnotyZalohy }
  | {
      stav: 'hotovo'
      komu: string
      castka: string
      varovani: string | null
      /** Totéž odeslání podruhé — databáze novou zálohu nezapsala. */
      opakovane: boolean
      /**
       * „listopad 2026", když záloha patří k jinému měsíci, než ve
       * kterém se vyplácí. Jinak null — u běžné zálohy se nic nepíše.
       */
      zaMesic: string | null
    }

/**
 * Do nasazení migrace 20261203100000 databáze měsíc zálohy nezná. Když
 * je vybraný měsíc výplaty, nic se neztratí — databáze ho dá sama.
 * Jiný měsíc se ale tiše zapsat nesmí: záloha by se počítala jinde, než
 * kam ji obsluha dala.
 */
const MESIC_CEKA_NA_DATABAZI =
  'Zálohu k jinému měsíci, než ve kterém ji vyplácíte, půjde zapsat až po nasazení databáze. Zatím ji zapište k měsíci výplaty.'

/**
 * Číslo jednoho vyplnění formuláře (25. 10. 2026, migrace
 * 20261025100000). Formulář ho posílá s každým pokusem; když první
 * pokus zálohu zapsal a odpověď se ztratila (výpadek internetu), druhý
 * s týmž číslem novou zálohu nezapíše — databáze vrátí tu první.
 *
 * Co nevypadá jako uuid, se nepošle vůbec: výplata pak proběhne jako
 * dřív, bez ochrany, ale nespadne na chybném vstupu.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function klicOdeslani(formData: FormData): string | null {
  const klic = String(formData.get('klic') ?? '').trim()
  return UUID.test(klic) ? klic : null
}

/** Pole formuláře výplaty — stejná ze Záloh i z karty zaměstnance. */
function poleVyplaty(formData: FormData) {
  const zamestnanec = String(formData.get('zamestnanec') ?? '')
  const castkaText = String(formData.get('castka') ?? '')
  const poznamka = String(formData.get('poznamka') ?? '').trim()
  const klic = klicOdeslani(formData)
  /*
    Měsíc zálohy (1. 12. 2026). Výchozí je měsíc výplaty, který formulář
    nese zvlášť (`mesic_vychozi`) — jen kvůli tomu, aby se před nasazením
    migrace poznalo, jestli se bez měsíce nic neztratí. O rozsahu
    (předchozí / tenhle / následující) rozhoduje databáze.
  */
  const mesicText = String(formData.get('mesic') ?? '')
  const mesic = mesicZFormulare(mesicText)
  const mesicVychozi = mesicZFormulare(formData.get('mesic_vychozi'))
  const hodnoty: HodnotyZalohy = { zamestnanec, castka: castkaText, poznamka, mesic: mesicText }
  return { zamestnanec, castkaText, poznamka, klic, mesicText, mesic, mesicVychozi, hodnoty }
}

type PoleVyplaty = ReturnType<typeof poleVyplaty>

/** Částka v haléřích, nebo věta, proč to nejde. */
function castkaVyplaty(v: PoleVyplaty): number | string {
  if (!v.zamestnanec) return 'Vyberte, komu se záloha vyplácí.'
  const halere = naHalere(v.castkaText)
  return halere === null || halere <= 0
    ? 'Částka musí být kladné číslo v korunách, nejvýš na dvě desetinná místa.'
    : halere
}

/**
 * Odpověď databáze na výplatu → co ukáže formulář. Společné pro Zálohy
 * i kartu zaměstnance, ať se příjemce dozví o záloze stejně.
 */
async function vysledekVyplaty(
  data: unknown,
  v: PoleVyplaty,
  hodnoty: HodnotyZalohy,
  tenantId: string,
): Promise<StavVyplaceni> {
  const r = (data as { zaloha: string; varovani: string | null; opakovane?: boolean }[])?.[0]
  if (!r?.zaloha) return { stav: 'chyba', text: 'Záloha se nezapsala.', hodnoty }

  // Příjemci na telefon hned — „máte zálohu k potvrzení". U opakování
  // ne: upozornění odešlo s prvním zápisem a databáze ho podruhé
  // nezaložila.
  const opakovane = r.opakovane === true
  if (!opakovane) naplanovatPushKeZdroji({ typ: 'zaloha', id: r.zaloha }, tenantId)

  const supabase = await getServerSupabase()
  const { data: kdo } = await supabase
    .from('employees')
    .select('full_name')
    .eq('id', v.zamestnanec)
    .maybeSingle()

  return {
    stav: 'hotovo',
    komu: kdo?.full_name ?? 'zaměstnanci',
    castka: v.castkaText.trim(),
    varovani: r.varovani,
    opakovane,
    zaMesic:
      v.mesic && v.mesicVychozi && v.mesic !== v.mesicVychozi ? popisMesice(v.mesic) : null,
  }
}

export async function vyplatitZalohu(
  _predchozi: StavVyplaceni,
  formData: FormData,
): Promise<StavVyplaceni> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const v = poleVyplaty(formData)
  const { zamestnanec, poznamka, klic, mesicText, mesic, mesicVychozi, hodnoty } = v

  const halere = castkaVyplaty(v)
  if (typeof halere === 'string') return { stav: 'chyba', text: halere, hodnoty }

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return { stav: 'chyba', text: 'Firmu se nepodařilo načíst.', hodnoty }

  const pristup = await zkusPristup(tenantId, 'advances.manage', rozsah)
  if (pristup.stav !== 'ok') {
    return { stav: 'chyba', text: 'Na vyplácení záloh nemáte oprávnění.' }
  }

  /*
    Záloha se vydává NA POBOČCE, kde se hotovost podává z ruky do ruky
    (24. 9. 2026) — ne na domovské pobočce toho člověka. Jinak nešlo
    vyplatit nikomu bez domovské pobočky a zaskakujícímu se záloha
    zaúčtovala jinam (a vedoucí s právem jen na téhle pobočce ji
    nevyplatil vůbec). Pobočka se bere z rozsahu ověřeného na serveru,
    ne z formuláře; právo na ní hlídá znovu databáze.
  */
  const pobocka = pristup.scope.branchId
  if (!pobocka) {
    return {
      stav: 'chyba',
      text: 'Zálohu vydáváte na konkrétní pobočce — přepněte se nahoře na ni.',
      hodnoty,
    }
  }

  if (mesicText.trim() !== '' && !mesic) {
    return { stav: 'chyba', text: 'Vyberte měsíc, ke kterému záloha patří.', hodnoty }
  }

  const supabase = await getServerSupabase()
  let { data, error } = await supabase.rpc('vyplatit_zalohu', {
    p_tenant: tenantId,
    p_employee: zamestnanec,
    p_castka: halere,
    p_poznamka: poznamka,
    p_branch: pobocka,
    p_klic: klic,
    // Bez měsíce se klíč neposílá vůbec: databáze dá měsíc výplaty.
    ...(mesic ? { p_mesic: mesic } : {}),
  })
  // Do nasazení migrace 20261203100000 databáze měsíc nezná. Měsíc
  // výplaty se dá zapsat i bez něj; jiný ne (MESIC_CEKA_NA_DATABAZI).
  if (error && funkceNeexistuje(error) && mesic) {
    if (mesic !== mesicVychozi) {
      return { stav: 'chyba', text: MESIC_CEKA_NA_DATABAZI, hodnoty }
    }
    ;({ data, error } = await supabase.rpc('vyplatit_zalohu', {
      p_tenant: tenantId,
      p_employee: zamestnanec,
      p_castka: halere,
      p_poznamka: poznamka,
      p_branch: pobocka,
      p_klic: klic,
    }))
  }
  // Do nasazení migrace 20261025100000 databáze číslo odeslání nezná —
  // pak bez něj, tedy bez ochrany proti dvojímu zápisu, jako dřív.
  if (error && funkceNeexistuje(error)) {
    ;({ data, error } = await supabase.rpc('vyplatit_zalohu', {
      p_tenant: tenantId,
      p_employee: zamestnanec,
      p_castka: halere,
      p_poznamka: poznamka,
      p_branch: pobocka,
    }))
  }
  // Do nasazení migrace 20260924120000 databáze pobočku výdeje nezná —
  // pak jako dřív (domovská pobočka).
  if (error && funkceNeexistuje(error)) {
    ;({ data, error } = await supabase.rpc('vyplatit_zalohu', {
      p_tenant: tenantId,
      p_employee: zamestnanec,
      p_castka: halere,
      p_poznamka: poznamka,
    }))
  }

  // Hlášku psala databáze a je pro člověka — projde se dál, ať se
  // nevymýšlí druhá.
  if (error) return { stav: 'chyba', text: error.message, hodnoty }

  const vysledek = await vysledekVyplaty(data, v, hodnoty, tenantId)
  if (vysledek.stav === 'hotovo') revalidatePath(adresaZaloh(rozsah))
  return vysledek
}

/**
 * Vyplacení zálohy Z KARTY ZAMĚSTNANCE (3. 12. 2026: „přidej na kartu
 * zaměstnance možnost vyplatit zálohu. možnost přidej jen pro
 * majitele/ku").
 *
 * Jen MAJITEL — ne `advances.manage`. První linie je `jeMajitel`
 * z kontextu, o zápisu rozhoduje znovu databáze: `vyplatit_zalohu_z_karty`
 * se ptá `app.is_owner` a pak pustí tutéž výplatu jako obrazovka Zálohy
 * (pobočka, pozastavení, měsíc, číslo odeslání, upozornění). Na Zálohách
 * se nic nemění, tam dál vyplácí, kdo na to má právo (otázka 322).
 *
 * Karta se otevírá i na úrovni firmy, proto pobočka výdeje chodí
 * z formuláře a ověří se proti pobočkám, které přihlášený vidí
 * (pravidlo 4). Měsíc je povinný: karta ukazuje i starší měsíce
 * a z prázdného výběru by se tiše stal měsíc výplaty.
 */
export async function vyplatitZalohuZKarty(
  _predchozi: StavVyplaceni,
  formData: FormData,
): Promise<StavVyplaceni> {
  const v = poleVyplaty(formData)
  const pobocka = String(formData.get('pobocka') ?? '')
  const hodnoty: HodnotyZalohy = { ...v.hodnoty, pobocka }

  const halere = castkaVyplaty(v)
  if (typeof halere === 'string') return { stav: 'chyba', text: halere, hodnoty }

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return { stav: 'chyba', text: 'Firmu se nepodařilo načíst.', hodnoty }

  const ctx = await getContext(tenantId)
  if (!ctx?.jeMajitel) {
    return { stav: 'chyba', text: 'Vyplatit zálohu z karty zaměstnance smí jen majitel.' }
  }
  if (!ctx.branches.some((b) => b.id === pobocka)) {
    return { stav: 'chyba', text: 'Vyberte pobočku, na které zálohu vydáváte.', hodnoty }
  }
  if (!v.mesic) {
    return { stav: 'chyba', text: 'Vyberte měsíc, ke kterému záloha patří.', hodnoty }
  }

  const supabase = await getServerSupabase()
  const { data, error } = await supabase.rpc('vyplatit_zalohu_z_karty', {
    p_tenant: tenantId,
    p_employee: v.zamestnanec,
    p_castka: halere,
    p_poznamka: v.poznamka,
    p_branch: pobocka,
    p_klic: v.klic,
    p_mesic: v.mesic,
  })
  // Žádná náhradní cesta přes vyplatit_zalohu: ta majitele nehlídá.
  if (funkceNeexistuje(error)) {
    return {
      stav: 'chyba',
      text: 'Vyplacení z karty čeká na nasazení databáze. Zatím zálohu vyplaťte v Zálohách.',
      hodnoty,
    }
  }
  if (error) return { stav: 'chyba', text: error.message, hodnoty }

  const vysledek = await vysledekVyplaty(data, v, hodnoty, tenantId)
  // Karta, Výdělky, Zálohy i Můj účet počítají zálohu hned.
  if (vysledek.stav === 'hotovo') revalidatePath('/', 'layout')
  return vysledek
}

/** Odpověď pro okénko „Z odpracovaných dnů“ ve formuláři výplaty. */
export type StavOdpisu = { stav: 'ok'; odpis: OdpisZalohy } | { stav: 'nic' }

/**
 * ZÁLOHA SE ODEPISUJE Z ODPRACOVANÝCH DNŮ (13. 12. 2026, migrace
 * 20261211100000, otázka 324). Kolik má člověk za měsíc zálohy
 * odpracováno a vyděláno, kolik už dostal a kolik se převádí z dřívějška
 * — formulář to ukáže DŘÍV, než se hotovost podá.
 *
 * Jen čte. Pobočka výdeje stejně jako u výplaty: v Zálohách z rozsahu
 * ověřeného na serveru, na kartě vybraná z poboček, které přihlášený
 * vidí. Kdo co uvidí, rozhoduje databáze (vydávající na té pobočce, nebo
 * payroll.read); bez práva, s chybou nebo před nasazením migrace se
 * okénko jen nekreslí — výplatu to nikdy nezastaví.
 */
export async function nacistOdpis(vstup: {
  rozsah: string
  zamestnanec: string
  mesic: string
  pobocka?: string
}): Promise<StavOdpisu> {
  const nic: StavOdpisu = { stav: 'nic' }
  const mesic = mesicZFormulare(vstup.mesic)
  if (!UUID.test(vstup.zamestnanec) || !mesic) return nic

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return nic

  let pobocka: string | null
  if (vstup.pobocka !== undefined) {
    const ctx = await getContext(tenantId)
    pobocka = ctx?.branches.some((b) => b.id === vstup.pobocka) ? vstup.pobocka : null
  } else {
    const pristup = await zkusPristup(tenantId, 'advances.manage', vstup.rozsah)
    pobocka = pristup.stav === 'ok' ? pristup.scope.branchId : null
  }
  if (!pobocka) return nic

  const supabase = await getServerSupabase()
  const { data, error } = await supabase.rpc('zaloha_k_vyplaceni', {
    p_tenant: tenantId,
    p_employee: vstup.zamestnanec,
    p_mesic: mesic,
    p_branch: pobocka,
  })
  if (error) return nic
  const radek = ((data ?? []) as Record<string, unknown>[])[0]
  return radek ? { stav: 'ok', odpis: naOdpis(radek) } : nic
}

/**
 * Změna měsíce, ke kterému záloha patří (1. 12. 2026).
 *
 * Smí ten, kdo smí zálohu vyplatit nebo stornovat — `advances.manage`
 * na pobočce, kde se vydala. Rozhoduje `zmenit_mesic_zalohy` v databázi
 * (i to, jestli je měsíc v rozsahu a jestli už není pozdě, otázka 299);
 * kontrola tady je první linie, ne jediná. Do auditu jde starý i nový
 * měsíc.
 */
export async function zmenitMesicZalohy(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zaloha = String(formData.get('zaloha') ?? '')
  const mesic = mesicZFormulare(formData.get('mesic'))

  const zpet = adresaZaloh(rozsah)
  if (!zaloha) redirect(zpet)
  if (!mesic) {
    redirect(`${zpet}?chyba=${encodeURIComponent('Vyberte měsíc, ke kterému záloha patří.')}`)
  }

  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  const pristup = await zkusPristup(tenantId, 'advances.manage', rozsah)
  if (pristup.stav !== 'ok') redirect('/')

  const supabase = await getServerSupabase()
  const { error } = await supabase.rpc('zmenit_mesic_zalohy', {
    p_tenant: tenantId,
    p_zaloha: zaloha,
    p_mesic: mesic,
  })

  if (error) {
    const duvod = funkceNeexistuje(error)
      ? 'Měsíc u zálohy půjde změnit až po nasazení databáze.'
      : error.message
    redirect(`${zpet}?chyba=${encodeURIComponent(duvod)}`)
  }

  revalidatePath(zpet)
  // Výdělky, Můj účet i dlaždice výdělku počítají zálohu jinde.
  revalidatePath('/', 'layout')
  redirect(`${zpet}?ulozeno=mesic`)
}

export async function stornovatZalohu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zaloha = String(formData.get('zaloha') ?? '')
  const duvod = String(formData.get('duvod') ?? '').trim()

  const zpet = adresaZaloh(rozsah)
  if (!zaloha) redirect(zpet)

  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  const pristup = await zkusPristup(tenantId, 'advances.manage', rozsah)
  if (pristup.stav !== 'ok') redirect('/')

  const supabase = await getServerSupabase()
  const { error } = await supabase.rpc('stornovat_zalohu', {
    p_tenant: tenantId,
    p_zaloha: zaloha,
    p_duvod: duvod,
  })

  if (error) {
    redirect(`${zpet}?chyba=${encodeURIComponent(error.message)}`)
  }

  revalidatePath(zpet)
  redirect(`${zpet}?ulozeno=storno`)
}

/**
 * Příjemce potvrdí ve svém telefonu, že zálohu dostal (25. 9. 2026).
 *
 * Volá se z karty v Moje docházka → Zálohy (do 29. 11. 2026 byla na
 * Docházce, docs/dochazka-menu-navrh.md). ČÍ záloha to je, rozhoduje databáze
 * (`potvrdit_moji_zalohu`: jen vlastní, nepotvrzená, nestornovaná, téhle
 * firmy) — id z formuláře je jen návrh. Kdo si ho podvrhne, dostane
 * od databáze „Takovou zálohu tu nemáte". Tady se hlídá jen, že je
 * přihlášený ve firmě.
 *
 * Výsledek jde do adresy Docházky jako `zaloha=…`, ne `chyba=…`: tu už
 * Docházka používá pro ruční zápis a píchnutí.
 *
 * Rozsah z formuláře jde do adresy přesměrování, proto se nejdřív ověří
 * (`bezpecnyRozsah`) a do adresy jde slug OVĚŘENÉHO rozsahu, ne text
 * z formuláře: `rozsah="/evil.cz"` by z `/${rozsah}/dochazka` udělal
 * `//evil.cz/dochazka`, tedy jiný web.
 */
export async function potvrditMojiZalohu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zaloha = String(formData.get('zaloha') ?? '')

  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  const ctx = await getContext(tenantId)
  const scope = ctx ? bezpecnyRozsah(ctx, rozsah) : null
  if (!scope?.branchSlug) redirect('/')

  const zpet = adresaMychZaloh(scope.branchSlug)
  if (!zaloha) redirect(zpet)

  const supabase = await getServerSupabase()
  const { data, error } = await supabase.rpc('potvrdit_moji_zalohu', {
    p_tenant: tenantId,
    p_zaloha: zaloha,
  })

  if (error) {
    const duvod = funkceNeexistuje(error)
      ? 'Potvrzení v telefonu čeká na nasazení databáze. Zatím zálohu potvrďte PINem na tabletu.'
      : error.message
    redirect(`${zpet}?zaloha=chyba&duvod=${encodeURIComponent(duvod)}`)
  }

  // Vydávajícímu na telefon hned — „záloha je potvrzená".
  naplanovatPushKeZdroji({ typ: 'zaloha', id: String(data) }, tenantId)

  revalidatePath(zpet)
  redirect(`${zpet}?zaloha=potvrzena`)
}

/**
 * Majitel potvrdí zálohu za zaměstnance (25. 9. 2026: „já jako majitel
 * potřebuji umět potvrdit zálohu každému zaměstnanci").
 *
 * Jen MAJITEL — ne `advances.manage`: kdo zálohy vydává, si je nesmí
 * sám potvrzovat. První linie je `jeMajitel` z kontextu (databáze,
 * `employees.je_majitel`); o zápisu rozhoduje znovu `app.is_owner`
 * v `potvrdit_zalohu_za_zamestnance` (pravidlo 2 a 3).
 *
 * Rozsah do adresy přesměrování jen ověřený — viz potvrditMojiZalohu.
 */
export async function potvrditZaZamestnance(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zaloha = String(formData.get('zaloha') ?? '')

  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  const ctx = await getContext(tenantId)
  const scope = ctx ? bezpecnyRozsah(ctx, rozsah) : null
  if (!scope?.branchSlug) redirect('/')

  const zpet = adresaZaloh(scope.branchSlug)
  if (!zaloha) redirect(zpet)

  if (!ctx?.jeMajitel) {
    redirect(`${zpet}?chyba=${encodeURIComponent('Potvrdit zálohu za zaměstnance smí jen majitel.')}`)
  }

  const supabase = await getServerSupabase()
  const { data, error } = await supabase.rpc('potvrdit_zalohu_za_zamestnance', {
    p_tenant: tenantId,
    p_zaloha: zaloha,
  })

  if (error) {
    redirect(`${zpet}?chyba=${encodeURIComponent(error.message)}`)
  }

  // Vydávajícímu a zaměstnanci na telefon hned.
  naplanovatPushKeZdroji({ typ: 'zaloha', id: String(data) }, tenantId)

  revalidatePath(zpet)
  redirect(`${zpet}?ulozeno=potvrzeno`)
}

/**
 * Pozastavení výplaty záloh — u člověka, nebo za celou firmu.
 *
 * Prázdný zaměstnanec znamená celou firmu. O právu rozhoduje
 * `public.pozastavit_zalohy`: smí jen payroll.manage, schválně ne ten,
 * kdo zálohy vyplácí. Kontrola tady je první linie, ne jediná.
 */
export async function prepnoutPozastaveni(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zamestnanec = String(formData.get('zamestnanec') ?? '').trim() || null
  const pozastavit = String(formData.get('pozastavit') ?? '') === '1'

  const zpet = adresaZaloh(rozsah)

  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  const supabase = await getServerSupabase()
  const { error } = await supabase.rpc('pozastavit_zalohy', {
    p_tenant: tenantId,
    p_employee: zamestnanec,
    p_pozastavit: pozastavit,
  })

  // Hlášku píše databáze a je pro člověka: „Pozastavit zálohy smí jen
  // ten, kdo spravuje mzdy.“ Projde se dál.
  if (error) {
    redirect(`${zpet}?chyba=${encodeURIComponent(error.message)}`)
  }

  revalidatePath(zpet)
  // I obrazovka výdělku — zaměstnanec svůj stav vidí u sebe.
  revalidatePath('/', 'layout')
  redirect(`${zpet}?ulozeno=${pozastavit ? 'pozastaveno' : 'povoleno'}`)
}

/**
 * Volba, jak se zálohy ukazují zaměstnancům.
 *
 * Mění JEN zobrazení, nikdy uložené záznamy — přepnutí tedy nic
 * nepřepočítává a projeví se hned i zpětně. Do auditu jde v databázi.
 */
export async function ulozitNastaveniZaloh(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const volba = String(formData.get('zobrazeni') ?? 'odecitat')
  const mezText = String(formData.get('mez') ?? '').trim()

  const zpet = adresaZaloh(rozsah)

  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  const pristup = await zkusPristup(tenantId, 'settings.manage', rozsah)
  if (pristup.stav !== 'ok') redirect('/')

  // Prázdná mez znamená „firma žádnou nestanovila“, ne nulu.
  const mez = mezText === '' ? null : naHalere(mezText)
  if (mezText !== '' && (mez === null || mez <= 0)) {
    redirect(`${zpet}?chyba=${encodeURIComponent('Horní mez musí být kladné číslo, nebo prázdná.')}`)
  }

  const supabase = await getServerSupabase()
  const { error } = await supabase.rpc('nastavit_zalohy_zobrazeni', {
    p_tenant: tenantId,
    p_volba: volba,
    p_max_haleru: mez,
  })

  if (error) {
    redirect(`${zpet}?chyba=${encodeURIComponent(error.message)}`)
  }

  revalidatePath(zpet)
  // I obrazovka výdělku — volba mění, co na ní zaměstnanec uvidí.
  revalidatePath('/', 'layout')
  redirect(`${zpet}?ulozeno=nastaveni`)
}
