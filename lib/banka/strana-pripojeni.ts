/**
 * Bankovní strana připojení — co z ní zapisuje server a jak (Finance
 * Fáze 0, krok 4, migrace 20261122100000, oddíly 14d, 14e a 14f).
 *
 * Odkud synchronizace pohyby bere, určuje bankovní strana připojení:
 * poskytovatel, spojení (Salt Edge `connection_id`/`consent_id`),
 * vybraný bankovní účet (`account_id`, `account_uid`, u Fio `cislo_uctu`
 * a `kod_banky`), údaje ze souhlasu (seznam účtů `ucty`, IBAN, měna,
 * kdo souhlas v bance dal `souhlas_dal`), kdo pokus o připojení zahájil
 * (`zahajil`) a přístup k bance v `integrace_tajemstvi` (token Fio,
 * klíče a souhlas KB). Kontroly 29. 11. – 2. 12. našly pokaždé jinou
 * cestu, kterou připojení účtu pobočky začalo číst bankovní účet firmy.
 * Proto ji přihlášený bez `app.smi_udelit_schvalovani` nezapíše vůbec
 * (spoušť 14d, tajemství banky 14f) a zapisuje ji server:
 *
 *   * `zahajitPokusBanky` — pokus o připojení (KB, Enable Banking,
 *     obnova souhlasu KB): služba zapíše klíč pokusu a KDO ho zahájil
 *     (`zahajil`), případně přístup pro pokus (KB: klíč k odpovědi
 *     registrace);
 *   * `zapsatSouhlasBanky` — návrat z banky přijme jen od toho, kdo
 *     pokus zahájil, a jen s posledním pokusem (`navratPatriZahajiteli`).
 *     Uloží jako služba, co vrátila banka, kdo souhlas dal (= zahajitel)
 *     a nový přístup k bance. Vybraný bankovní účet ani spojení tím
 *     NIKDY nezmění — to umí jen výběr účtu;
 *   * `ulozitTajemstviPokusu` — přístup z registrace KB, se stejnou
 *     vazbou na zahajitele a pokus;
 *   * `vybratBankovniUcet` — první výběr účtu funkcí
 *     `vybrat_bankovni_ucet` (14e) pod přihlášeným: databáze sama ověří,
 *     kdo vybírá (ten, kdo souhlas dal, nebo kdo smí udělovat
 *     schvalování), že účet je ze seznamu banky a že ho nečte jiné živé
 *     připojení firmy; `dokoncitNavratZBanky` spojí zápis souhlasu
 *     a výběr do jednoho kroku (Enable Banking, jediný účet KB);
 *   * `dokoncitPripojeniFio` — číslo účtu z ověřeného tokenu a token
 *     zapíše funkce `banka_dokoncit_fio` (14f) jako služba, v jedné
 *     transakci; obdoba 14d odmítne účet, který čte jiné živé připojení;
 *   * `zapisVyberuSaltEdge` — výběr účtu Salt Edge (jen kdo smí udělovat
 *     schvalování) i s IBAN a měnou, aby ho obdoba viděla napříč
 *     poskytovateli;
 *   * `zpracovatCallbackSaltEdge` — podepsaný webhook Salt Edge jen
 *     obnoví stav připojení, které spojení už zná. Čekajícímu připojení
 *     spojení nepřiděluje (otázka 169).
 *
 * Logika bez IO — klienty dává volající. Testuje ji Node přímo
 * (scripts/finance-banka-strana.test.mjs), databázovou stranu
 * supabase/tests/krok114_scenar.sql (12h).
 */

import { hlaskaPripojeniBanky } from '../schvalovani.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Klíče, podle kterých konektor čte bankovní účet (spojení a účet). Zápis souhlasu ani pokusu je nemění. */
export const KLICE_UCTU_BANKY = ['connection_id', 'consent_id', 'account_id', 'account_uid', 'cislo_uctu', 'kod_banky'] as const
/** Údaje ze souhlasu a kdo pokus zahájil — stejný výčet jako spoušť 14d. Zahájení pokusu je nezapíše vůbec. */
export const KLICE_SOUHLASU_BANKY = ['ucty', 'iban', 'mena', 'souhlas_dal', 'zahajil'] as const

type Chyba = { code?: string | null; message?: string | null }
type Odpoved<T> = { data: T | null; error: Chyba | null }

/** Přihlášený klient — jen RPC. */
export type KlientPrihlaseneho = {
  rpc(funkce: string, parametry: Record<string, unknown>): PromiseLike<Odpoved<unknown>>
}

/** Dotaz klienta služby — jen tvar, který se tu opravdu volá. */
export type DotazSluzby = PromiseLike<Odpoved<unknown>> & {
  eq(sloupec: string, hodnota: string): DotazSluzby
  is(sloupec: string, hodnota: null): DotazSluzby
  select(sloupce: string): DotazSluzby
  maybeSingle(): PromiseLike<Odpoved<unknown>>
}

/** Klient služby (service_role) — tabulka připojení a funkce jen pro službu (14f). */
export type KlientSluzby = {
  from(tabulka: 'integrace_pripojeni'): {
    select(sloupce: string): DotazSluzby
    update(zmena: Record<string, unknown>): DotazSluzby
  }
  rpc(funkce: string, parametry: Record<string, unknown>): PromiseLike<Odpoved<unknown>>
}

/** Zašifrovaný přístup k bance (lib/integrace-klice.ts `zasifrovat`). */
export type TajemstviBanky = { sifra: string; otisk: string }

type Vysledek = { stav: 'ok'; tenantId: string } | { stav: 'chyba'; duvod: string }

function objekt(x: unknown): Record<string, unknown> {
  return x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {}
}

/** Hodnota klíče jako v databázi (`app.schvalovani_klic_banky`): prázdná = null. */
export function hodnotaKlice(externi: unknown, klic: string): string | null {
  const v = objekt(externi)[klic]
  if (v === null || v === undefined) return null
  const text = (typeof v === 'object' ? JSON.stringify(v) : String(v)).trim()
  return text === '' ? null : text
}

const BEZ_PRAVA = 'Nemáte oprávnění spravovat tohle připojení banky.'
const BEZ_SLUZBY = 'Připojení banky nejde dokončit — na serveru chybí klíč služby.'
const NEULOZENO = 'Souhlas z banky se nepodařilo uložit — zkuste to znovu.'
const NEPRIPRAVENO = 'Připojení se nepodařilo připravit — zkuste to znovu.'
const CIZI_POKUS = 'Návrat z banky nepatří poslednímu pokusu o připojení, který jste sami zahájili — dokončit ho může jen ten, kdo ho zahájil. Nic se neuložilo; začněte připojení znovu.'

/**
 * Věta k odmítnutí z databáze. Databáze říká vlastní české věty (42501
 * kdo smí, 23505 účet čte jiné připojení, 23514 účet mimo seznam / už
 * vybraný / odpojené); systémové hlášky (bez práva na funkci, porušený
 * index) se nahradí náhradní větou.
 */
export function vetaDatabaze(chyba: Chyba | null | undefined, nahradni: string): string {
  const vlastni = hlaskaPripojeniBanky(chyba)
  if (vlastni) return vlastni
  const zprava = (chyba?.message ?? '').trim()
  if (['42501', '23505', '23514'].includes(chyba?.code ?? '') && zprava
      && !/permission denied|duplicate key|violates|constraint/i.test(zprava)) {
    return zprava
  }
  return nahradni
}

/** Věta k odmítnutému výběru účtu. */
export function hlaskaVyberuUctu(chyba: Chyba | null | undefined): string {
  return vetaDatabaze(chyba, 'Výběr účtu se nepodařilo uložit.')
}

/**
 * Patří návrat z banky tomuhle člověku? Jen když pokus zahájil on
 * (`zahajil`, zapsal server) a návrat nese POSLEDNÍ pokus připojení
 * (`pokus` z podepsaného `state`). Majitel, který se vrátí z Bářina
 * pokusu, ani Bára se starým odkazem tak souhlas nezapíšou.
 */
export function navratPatriZahajiteli(externi: unknown, uzivatel: string, pokus: string | null | undefined): boolean {
  const zahajil = hodnotaKlice(externi, 'zahajil')
  const ulozeny = hodnotaKlice(externi, 'pokus')
  const vraceny = typeof pokus === 'string' ? pokus.trim() : ''
  return zahajil !== null && zahajil === uzivatel && ulozeny !== null && vraceny !== '' && ulozeny === vraceny
}

/** Firma připojení podle databáze pod přihlášeným (`integrace.manage` k pobočce připojení, živé). */
async function firmaPodPrihlasenym(prihlaseny: KlientPrihlaseneho, pripojeniId: string): Promise<string | null> {
  try {
    const { data, error } = await prihlaseny.rpc('integrace_overit_spravu', { p_pripojeni: pripojeniId })
    if (error || typeof data !== 'string' || !UUID.test(data)) return null
    return data
  } catch {
    return null
  }
}

/** Řádek připojení jen té firmy; musí být banka a neodpojený. */
async function radekBanky(sluzba: KlientSluzby, pripojeniId: string, firma: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await sluzba
    .from('integrace_pripojeni')
    .select('oblast, odpojeno_kdy, externi_ucet')
    .eq('id', pripojeniId)
    .eq('tenant_id', firma)
    .maybeSingle()
  const r = objekt(data)
  if (error || !data || r.oblast !== 'banka' || r.odpojeno_kdy !== null) return null
  return r
}

async function ulozitTajemstvi(sluzba: KlientSluzby, firma: string, pripojeniId: string, kdo: string, t: TajemstviBanky): Promise<boolean> {
  try {
    const { error } = await sluzba.rpc('banka_uloz_tajemstvi', {
      p_tenant: firma, p_pripojeni: pripojeniId, p_kdo: kdo, p_sifra: t.sifra, p_otisk: t.otisk,
    })
    return !error
  } catch {
    return false
  }
}

export type PokynPokusu = {
  /** Provozní klíče pokusu (pokus, pokus_kdy, rozsah, návratová adresa…). `pokus` povinný; klíče účtu a souhlasu nesmí. */
  provoz: Record<string, unknown>
  /** Nový pokus u čekajícího připojení: „Připojuje se…" a bez staré chyby. */
  znovu?: boolean
  /** Přístup k bance pro tenhle pokus (KB: klíč k odpovědi registrace). */
  tajemstvi?: TajemstviBanky
}

/**
 * Zahájení pokusu o připojení banky (KB, Enable Banking, obnova souhlasu
 * KB). Služba zapíše klíč pokusu a kdo ho zahájil — přihlášený `zahajil`
 * nezapíše (14d). Právo ověří databáze pod přihlášeným; zapisuje se jen
 * řádek firmy, kterou vrátila. Klíče účtu ani údaje ze souhlasu tím nejdou
 * zapsat — zápis, který by je nesl, se neuloží vůbec.
 */
export async function zahajitPokusBanky(
  prihlaseny: KlientPrihlaseneho,
  sluzba: KlientSluzby | null,
  pripojeniId: string,
  uzivatel: string,
  pokyn: PokynPokusu,
): Promise<Vysledek> {
  if (!UUID.test(pripojeniId) || !UUID.test(uzivatel)) return { stav: 'chyba', duvod: BEZ_PRAVA }
  if (!hodnotaKlice(pokyn.provoz, 'pokus')) return { stav: 'chyba', duvod: NEPRIPRAVENO }
  if ([...KLICE_UCTU_BANKY, ...KLICE_SOUHLASU_BANKY].some((k) => k in pokyn.provoz)) {
    return { stav: 'chyba', duvod: 'Zahájení pokusu by měnilo bankovní účet nebo údaje ze souhlasu — nic se neuložilo.' }
  }
  const firma = await firmaPodPrihlasenym(prihlaseny, pripojeniId)
  if (!firma) return { stav: 'chyba', duvod: BEZ_PRAVA }
  if (!sluzba) return { stav: 'chyba', duvod: BEZ_SLUZBY }

  const r = await radekBanky(sluzba, pripojeniId, firma)
  if (!r) return { stav: 'chyba', duvod: NEPRIPRAVENO }

  const { data: zmenene, error } = await sluzba
    .from('integrace_pripojeni')
    .update({
      externi_ucet: { ...objekt(r.externi_ucet), ...pokyn.provoz, zahajil: uzivatel },
      ...(pokyn.znovu ? { stav: 'pripojuje_se', posledni_chyba: null } : {}),
    })
    .eq('id', pripojeniId)
    .eq('tenant_id', firma)
    .is('odpojeno_kdy', null)
    .select('id')
  if (error || !Array.isArray(zmenene) || zmenene.length !== 1) return { stav: 'chyba', duvod: NEPRIPRAVENO }

  if (pokyn.tajemstvi && !(await ulozitTajemstvi(sluzba, firma, pripojeniId, uzivatel, pokyn.tajemstvi))) {
    return { stav: 'chyba', duvod: NEPRIPRAVENO }
  }
  return { stav: 'ok', tenantId: firma }
}

/**
 * Přístup z registrace aplikace u banky (KB: client_id/secret) — jen pro
 * zahajitele a poslední pokus, jako služba (přihlášenému ho databáze
 * neuloží, 14f).
 */
export async function ulozitTajemstviPokusu(
  prihlaseny: KlientPrihlaseneho,
  sluzba: KlientSluzby | null,
  pripojeniId: string,
  uzivatel: string,
  pokus: string | null | undefined,
  tajemstvi: TajemstviBanky,
): Promise<Vysledek> {
  if (!UUID.test(pripojeniId) || !UUID.test(uzivatel)) return { stav: 'chyba', duvod: BEZ_PRAVA }
  const firma = await firmaPodPrihlasenym(prihlaseny, pripojeniId)
  if (!firma) return { stav: 'chyba', duvod: BEZ_PRAVA }
  if (!sluzba) return { stav: 'chyba', duvod: BEZ_SLUZBY }
  const r = await radekBanky(sluzba, pripojeniId, firma)
  if (!r) return { stav: 'chyba', duvod: NEPRIPRAVENO }
  if (!navratPatriZahajiteli(r.externi_ucet, uzivatel, pokus)) return { stav: 'chyba', duvod: CIZI_POKUS }
  if (!(await ulozitTajemstvi(sluzba, firma, pripojeniId, uzivatel, tajemstvi))) return { stav: 'chyba', duvod: NEPRIPRAVENO }
  return { stav: 'ok', tenantId: firma }
}

export type ZapisSouhlasu = {
  /** Celé externi_ucet po návratu z banky: souhlas, seznam účtů, provoz. Klíče účtu beze změny; souhlas_dal a zahajil se ze zápisu neberou. */
  externiUcet: Record<string, unknown>
  stav: 'pripojuje_se' | 'pripojeno' | 'vyzaduje_pozornost'
  posledniChyba: string | null
  posledniTestKdy: string
  /** Nový přístup k bance (KB: refresh token) — uloží se jen s tímhle souhlasem. */
  tajemstvi?: TajemstviBanky
}

export type VysledekZapisuSouhlasu = Vysledek

/** Zápis bez údajů, které určuje server (kdo souhlas dal, kdo pokus zahájil). */
function bezUdajuServeru(externi: Record<string, unknown>): Record<string, unknown> {
  const kopie = { ...externi }
  delete kopie.souhlas_dal
  delete kopie.zahajil
  return kopie
}

/**
 * Uloží, co vrátila banka (souhlas, seznam účtů, platnost), kdo souhlas
 * v bance dal a nový přístup k bance — jako služba, protože přihlášený
 * bez práva udělovat schvalování údaje ze souhlasu nezapíše (14d)
 * a přístup k bance přihlášenému neuloží databáze vůbec (14f).
 *
 *   1. Právo ověří databáze pod přihlášeným (`integrace_overit_spravu`,
 *      `integrace.manage` k pobočce připojení) a vrátí firmu připojení.
 *   2. Služba přečte řádek jen té firmy; musí být banka a neodpojený.
 *   3. Návrat patří zahajiteli posledního pokusu (`navratPatriZahajiteli`).
 *   4. Klíče účtu (`KLICE_UCTU_BANKY`) musí v zápisu zůstat, jak jsou —
 *      bankovní účet vybírá jen `vybratBankovniUcet`.
 *   5. `souhlas_dal` = přihlášený, který se z banky vrátil (= zahajitel);
 *      co by o tom nesl zápis (starý souhlas jiného člověka), se zahodí.
 *
 * Odmítnutí databáze (23505: účet čte jiné živé připojení, i u dvojice
 * z doby před migrací) se vrací její větou. Jinak se při nejistotě
 * neuloží nic.
 */
export async function zapsatSouhlasBanky(
  prihlaseny: KlientPrihlaseneho,
  sluzba: KlientSluzby | null,
  pripojeniId: string,
  uzivatel: string,
  pokus: string | null | undefined,
  zapis: ZapisSouhlasu,
): Promise<VysledekZapisuSouhlasu> {
  if (!UUID.test(pripojeniId) || !UUID.test(uzivatel)) return { stav: 'chyba', duvod: BEZ_PRAVA }

  const firma = await firmaPodPrihlasenym(prihlaseny, pripojeniId)
  if (!firma) return { stav: 'chyba', duvod: BEZ_PRAVA }
  if (!sluzba) return { stav: 'chyba', duvod: BEZ_SLUZBY }

  const r = await radekBanky(sluzba, pripojeniId, firma)
  if (!r) return { stav: 'chyba', duvod: NEULOZENO }
  if (!navratPatriZahajiteli(r.externi_ucet, uzivatel, pokus)) return { stav: 'chyba', duvod: CIZI_POKUS }

  for (const klic of KLICE_UCTU_BANKY) {
    if (hodnotaKlice(zapis.externiUcet, klic) !== hodnotaKlice(r.externi_ucet, klic)) {
      return { stav: 'chyba', duvod: 'Návrat z banky by změnil bankovní účet připojení — ten se vybírá jen výběrem účtu. Nic se neuložilo.' }
    }
  }

  if (zapis.tajemstvi && !(await ulozitTajemstvi(sluzba, firma, pripojeniId, uzivatel, zapis.tajemstvi))) {
    return { stav: 'chyba', duvod: NEULOZENO }
  }

  const { data: zmenene, error: chybaZapisu } = await sluzba
    .from('integrace_pripojeni')
    .update({
      externi_ucet: { souhlas_dal: uzivatel, zahajil: hodnotaKlice(r.externi_ucet, 'zahajil'), ...bezUdajuServeru(zapis.externiUcet) },
      stav: zapis.stav,
      posledni_chyba: zapis.posledniChyba,
      posledni_test_kdy: zapis.posledniTestKdy,
      posledni_test_ok: true,
    })
    .eq('id', pripojeniId)
    .eq('tenant_id', firma)
    .is('odpojeno_kdy', null)
    .select('id')
  if (chybaZapisu) return { stav: 'chyba', duvod: vetaDatabaze(chybaZapisu, NEULOZENO) }
  if (!Array.isArray(zmenene) || zmenene.length !== 1) return { stav: 'chyba', duvod: NEULOZENO }
  return { stav: 'ok', tenantId: firma }
}

/**
 * První výběr bankovního účtu v připojení KB nebo Enable Banking —
 * funkcí `vybrat_bankovni_ucet` pod přihlášeným (14e). Kdo smí vybírat
 * a co, rozhoduje databáze; appka jen převede odmítnutí na větu.
 */
export async function vybratBankovniUcet(
  prihlaseny: KlientPrihlaseneho,
  tenantId: string,
  pripojeniId: string,
  ucet: string,
): Promise<{ stav: 'ok' } | { stav: 'chyba'; duvod: string }> {
  try {
    const { data, error } = await prihlaseny.rpc('vybrat_bankovni_ucet', {
      p_tenant: tenantId,
      p_pripojeni: pripojeniId,
      p_ucet: ucet,
    })
    if (error) return { stav: 'chyba', duvod: hlaskaVyberuUctu(error) }
    if (data !== 'pripojeno') return { stav: 'chyba', duvod: 'Výběr účtu se nepodařilo uložit.' }
    return { stav: 'ok' }
  } catch {
    return { stav: 'chyba', duvod: 'Výběr účtu se nepodařilo uložit.' }
  }
}

/**
 * Návrat z banky v jednom kroku: zápis souhlasu (služba, jen zahajitel
 * posledního pokusu) a — když je co vybrat — výběr účtu funkcí pod
 * přihlášeným. Odmítnutí kteréhokoli kroku vrací větu; výběr se bez
 * uloženého souhlasu nezkouší. Enable Banking a jediný účet KB.
 */
export async function dokoncitNavratZBanky(
  prihlaseny: KlientPrihlaseneho,
  sluzba: KlientSluzby | null,
  pripojeniId: string,
  uzivatel: string,
  pokus: string | null | undefined,
  zapis: ZapisSouhlasu,
  vybratUcet: string | null,
): Promise<{ stav: 'ok'; tenantId: string } | { stav: 'chyba'; duvod: string; krok: 'souhlas' | 'vyber' }> {
  const ulozeno = await zapsatSouhlasBanky(prihlaseny, sluzba, pripojeniId, uzivatel, pokus, zapis)
  if (ulozeno.stav === 'chyba') return { ...ulozeno, krok: 'souhlas' }
  if (vybratUcet) {
    const vyber = await vybratBankovniUcet(prihlaseny, ulozeno.tenantId, pripojeniId, vybratUcet)
    if (vyber.stav === 'chyba') return { ...vyber, krok: 'vyber' }
  }
  return ulozeno
}

export type UdajeFio = { cisloUctu: string; kodBanky: string; mena: string | null; tajemstvi: TajemstviBanky }

/**
 * Dokončení připojení Fio: číslo účtu z tokenu ověřeného u Fio a token
 * zapíše funkce `banka_dokoncit_fio` (14f) jako služba, v jedné
 * transakci, jen do čekajícího připojení s prázdnou bankovní stranou té
 * firmy, kterou vrátila databáze pod přihlášeným. Kdo token vložil, je
 * `souhlas_dal` i `zahajil`. Účet, který čte jiné živé připojení firmy,
 * odmítne spoušť 14d (23505) — věta databáze se vrací.
 */
export async function dokoncitPripojeniFio(
  prihlaseny: KlientPrihlaseneho,
  sluzba: KlientSluzby | null,
  pripojeniId: string,
  uzivatel: string,
  udaje: UdajeFio,
): Promise<{ stav: 'ok' } | { stav: 'chyba'; duvod: string }> {
  if (!UUID.test(pripojeniId) || !UUID.test(uzivatel)) return { stav: 'chyba', duvod: BEZ_PRAVA }
  const firma = await firmaPodPrihlasenym(prihlaseny, pripojeniId)
  if (!firma) return { stav: 'chyba', duvod: BEZ_PRAVA }
  if (!sluzba) return { stav: 'chyba', duvod: BEZ_SLUZBY }
  const nepodarilo = 'Připojení Fio se nepodařilo dokončit — zkuste to znovu.'
  try {
    const { data, error } = await sluzba.rpc('banka_dokoncit_fio', {
      p_tenant: firma,
      p_pripojeni: pripojeniId,
      p_kdo: uzivatel,
      p_cislo_uctu: udaje.cisloUctu,
      p_kod_banky: udaje.kodBanky,
      p_mena: udaje.mena,
      p_sifra: udaje.tajemstvi.sifra,
      p_otisk: udaje.tajemstvi.otisk,
    })
    if (error) return { stav: 'chyba', duvod: vetaDatabaze(error, nepodarilo) }
    if (data !== 'pripojeno') return { stav: 'chyba', duvod: nepodarilo }
    return { stav: 'ok' }
  } catch {
    return { stav: 'chyba', duvod: nepodarilo }
  }
}

export type UcetSaltEdge = { providerAccountId: string; iban: string | null; mena: string | null }

/**
 * Výběr účtu Salt Edge (smí jen kdo udělí schvalování — hlídá volající
 * i spoušť 14d): jednou, z prázdného, jen účet ze seznamu, který Salt
 * Edge pro spojení živě vrátil. Zapíše i IBAN a měnu vybraného účtu —
 * bez nich obdoba 14d neviděla, že tentýž účet čte připojení jiného
 * poskytovatele (kontrola 2. 12., kolo 4). IBAN a měna jiného účtu se
 * nepřebírají.
 */
export function zapisVyberuSaltEdge(
  externi: unknown,
  accountId: string,
  seznam: UcetSaltEdge[],
): { stav: 'ok'; externiUcet: Record<string, unknown> } | { stav: 'chyba'; duvod: string } {
  if (hodnotaKlice(externi, 'account_id')) {
    return { stav: 'chyba', duvod: 'Účet ze Salt Edge už je u tohoto připojení vybraný — jiný vyberete, když připojení odpojíte a připojíte znovu.' }
  }
  const hledany = accountId.trim()
  const vybrany = hledany ? seznam.find((u) => u.providerAccountId === hledany) : undefined
  if (!vybrany) return { stav: 'chyba', duvod: 'Vyberte účet ze seznamu, který vrátil Salt Edge.' }
  const zaklad = { ...objekt(externi) }
  delete zaklad.iban
  delete zaklad.mena
  const iban = (vybrany.iban ?? '').replace(/\s/g, '').toUpperCase()
  const mena = (vybrany.mena ?? '').trim().toUpperCase()
  return {
    stav: 'ok',
    externiUcet: { ...zaklad, account_id: vybrany.providerAccountId, ...(iban ? { iban } : {}), ...(mena ? { mena } : {}) },
  }
}

export type CallbackSaltEdge = {
  connection_id?: unknown
  customer_id?: unknown
  stage?: unknown
  consent_id?: unknown
  error_class?: unknown
  error_message?: unknown
}

export type VysledekCallbacku =
  | { zpracovano: boolean; duvod?: string }
  | { zpracovano: false; status: 503; chyba: string }

function text(x: unknown): string | null {
  return typeof x === 'string' && x.trim() !== '' ? x.trim() : null
}

/**
 * Podepsaný callback Salt Edge (podpis ověřuje volající). Běží jako
 * služba — spoušť 14d ho nehlídá, proto pravidla tady:
 *
 *   * hledá VŠECHNA bankovní připojení firmy, která spojení znají, bez
 *     ohledu na poskytovatele a stav — připojení, kterému někdo přepsal
 *     poskytovatele nebo které odpojil přímým zápisem, spojení pořád
 *     „zná" (kontrola 2. 12., nálezy 0, 1 a 3);
 *   * obnoví stav jen tehdy, když ho zná právě jedno, živé připojení
 *     Salt Edge (bez času odpojení A ne ve stavu odpojeno); jinak nic;
 *   * spojení, které nezná nikdo, nepřiděluje nikomu — ani jedinému
 *     čekajícímu připojení firmy;
 *   * chyba banky přepne na „chyba" jen připojení, které se teprve
 *     připojuje. Fungující nechá běžet a jen zapíše důvod: úloha bere jen
 *     „připojeno", po jediné přechodné chybě by se už nesynchronizovalo
 *     (stejné pravidlo jako lib/integrace-saltedge-sync.ts).
 */
export async function zpracovatCallbackSaltEdge(sluzba: KlientSluzby, data: CallbackSaltEdge | undefined): Promise<VysledekCallbacku> {
  const connectionId = text(data?.connection_id)
  const tenantId = text(data?.customer_id)
  if (!connectionId || !tenantId) {
    return { zpracovano: false, duvod: 'callback appku nezajímá (chybí connection_id/customer_id)' }
  }
  if (!UUID.test(tenantId)) return { zpracovano: false, duvod: 'customer_id není firma appky' }

  const { data: radky, error } = await sluzba
    .from('integrace_pripojeni')
    .select('id, poskytovatel, stav, odpojeno_kdy')
    .eq('tenant_id', tenantId)
    .eq('oblast', 'banka')
    .eq('externi_ucet->>connection_id', connectionId)
  if (error || !Array.isArray(radky)) return { zpracovano: false, status: 503, chyba: 'Připojení se nepodařilo ověřit.' }

  // ROZHODNOUT: (otázka 169) spojení, které nezná žádné připojení, se
  // nepřiděluje — ani jedinému čekajícímu připojení firmy. Párování
  // „customer_id + Připojuje se…" nepoznalo, KDO a K ČEMU spojení
  // v bance potvrdil (nálezy 0, 1 a 3). „Zná" ho každý řádek firmy
  // s tím connection_id — i odpojený a jiného poskytovatele. Nové
  // připojení Salt Edge se dnes nenabízí (SALTEDGE_V1_UKONCENO); kdyby
  // se vrátilo, párovat jednorázovým klíčem pokusu v custom_fields.
  if (radky.length === 0) {
    return { zpracovano: false, duvod: 'spojení nezná žádné připojení — čekajícím připojením se spojení nepřiděluje' }
  }
  if (radky.length > 1) return { zpracovano: false, duvod: 'spojení zná víc připojení — nic se nemění' }

  const r = objekt(radky[0])
  if (r.poskytovatel !== 'saltedge' || r.odpojeno_kdy !== null || r.stav === 'odpojeno' || typeof r.id !== 'string') {
    return { zpracovano: false, duvod: 'spojení patří odpojenému připojení nebo jinému poskytovateli — nic se nemění' }
  }

  const ted = new Date().toISOString()
  const chybaBanky = text(data?.error_message) ?? text(data?.error_class)
  const zmena = chybaBanky
    ? { ...(r.stav === 'pripojuje_se' ? { stav: 'chyba' } : {}), posledni_chyba: chybaBanky, posledni_test_kdy: ted, posledni_test_ok: false }
    : data?.stage === 'finish'
      ? { stav: 'pripojeno', posledni_chyba: null, posledni_test_kdy: ted, posledni_test_ok: true }
      : null
  if (!zmena) return { zpracovano: false, duvod: 'callback bez konce ani chyby' }

  const { error: chybaZapisu } = await sluzba
    .from('integrace_pripojeni')
    .update(zmena)
    .eq('id', r.id)
    .eq('tenant_id', tenantId)
    .is('odpojeno_kdy', null)
  if (chybaZapisu) return { zpracovano: false, status: 503, chyba: 'Stav připojení se nepodařilo uložit.' }
  return { zpracovano: true }
}
