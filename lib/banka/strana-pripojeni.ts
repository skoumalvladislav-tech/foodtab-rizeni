/**
 * Bankovní strana připojení — co z ní zapisuje server a jak (Finance
 * Fáze 0, krok 4, migrace 20261122100000, oddíly 14d a 14e).
 *
 * Odkud synchronizace pohyby bere, určuje bankovní strana připojení:
 * poskytovatel, spojení (Salt Edge `connection_id`/`consent_id`),
 * vybraný bankovní účet (`account_id`, `account_uid`) a údaje ze
 * souhlasu (seznam účtů `ucty`, IBAN, měna, kdo souhlas v bance dal
 * `souhlas_dal`). Kontroly 29. 11. – 2. 12. našly pokaždé jinou cestu,
 * kterou připojení účtu pobočky začalo číst bankovní účet firmy. Proto
 * ji přihlášený bez `app.smi_udelit_schvalovani` nezapíše vůbec (spoušť
 * 14d) a zapisuje ji server:
 *
 *   * `zapsatSouhlasBanky` — návrat z banky (KB, Enable Banking) uloží
 *     jako služba, co vrátila banka, a kdo souhlas dal. Právo ověří
 *     databáze pod přihlášeným (`integrace_overit_spravu`) a řádek se
 *     zapíše jen té firmy, kterou vrátila. Vybraný bankovní účet ani
 *     spojení tím NIKDY nezmění — to umí jen výběr účtu;
 *   * `vybratBankovniUcet` — první výběr účtu funkcí
 *     `vybrat_bankovni_ucet` (14e) pod přihlášeným: databáze sama ověří,
 *     kdo vybírá (ten, kdo souhlas dal, nebo kdo smí udělovat
 *     schvalování), že účet je ze seznamu banky a že ho nečte jiné živé
 *     připojení firmy;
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

/** Klíče, podle kterých konektor čte bankovní účet. Zápis souhlasu je nemění. */
export const KLICE_UCTU_BANKY = ['connection_id', 'consent_id', 'account_id', 'account_uid'] as const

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

/** Klient služby (service_role) — jen tabulka připojení. */
export type KlientSluzby = {
  from(tabulka: 'integrace_pripojeni'): {
    select(sloupce: string): DotazSluzby
    update(zmena: Record<string, unknown>): DotazSluzby
  }
}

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

export type ZapisSouhlasu = {
  /** Celé externi_ucet po návratu z banky: souhlas, seznam účtů, provoz. Klíče účtu beze změny. */
  externiUcet: Record<string, unknown>
  stav: 'pripojuje_se' | 'pripojeno' | 'vyzaduje_pozornost'
  posledniChyba: string | null
  posledniTestKdy: string
}

export type VysledekZapisuSouhlasu = { stav: 'ok'; tenantId: string } | { stav: 'chyba'; duvod: string }

const BEZ_PRAVA = 'Nemáte oprávnění spravovat tohle připojení banky.'
const NEULOZENO = 'Souhlas z banky se nepodařilo uložit — zkuste to znovu.'

/**
 * Uloží, co vrátila banka (souhlas, seznam účtů, platnost) a kdo souhlas
 * v bance dal — jako služba, protože přihlášený bez práva udělovat
 * schvalování údaje ze souhlasu nezapíše (spoušť 14d).
 *
 *   1. Právo ověří databáze pod přihlášeným (`integrace_overit_spravu`,
 *      `integrace.manage` k pobočce připojení) a vrátí firmu připojení.
 *   2. Služba přečte řádek jen té firmy; musí být banka a neodpojený.
 *   3. Klíče účtu (`KLICE_UCTU_BANKY`) musí v zápisu zůstat, jak jsou —
 *      bankovní účet vybírá jen `vybratBankovniUcet`. Jinak se neuloží nic.
 *   4. `souhlas_dal` = přihlášený, který se z banky vrátil.
 *
 * Při jakékoli nejistotě se neuloží nic.
 */
export async function zapsatSouhlasBanky(
  prihlaseny: KlientPrihlaseneho,
  sluzba: KlientSluzby | null,
  pripojeniId: string,
  souhlasDal: string,
  zapis: ZapisSouhlasu,
): Promise<VysledekZapisuSouhlasu> {
  if (!UUID.test(pripojeniId) || !UUID.test(souhlasDal)) return { stav: 'chyba', duvod: BEZ_PRAVA }

  let firma: unknown
  try {
    const { data, error } = await prihlaseny.rpc('integrace_overit_spravu', { p_pripojeni: pripojeniId })
    if (error) return { stav: 'chyba', duvod: BEZ_PRAVA }
    firma = data
  } catch {
    return { stav: 'chyba', duvod: BEZ_PRAVA }
  }
  if (typeof firma !== 'string' || !UUID.test(firma)) return { stav: 'chyba', duvod: BEZ_PRAVA }
  if (!sluzba) return { stav: 'chyba', duvod: 'Souhlas z banky nejde uložit — na serveru chybí klíč služby.' }

  const { data: radek, error: chybaCteni } = await sluzba
    .from('integrace_pripojeni')
    .select('oblast, odpojeno_kdy, externi_ucet')
    .eq('id', pripojeniId)
    .eq('tenant_id', firma)
    .maybeSingle()
  const r = objekt(radek)
  if (chybaCteni || !radek || r.oblast !== 'banka' || r.odpojeno_kdy !== null) return { stav: 'chyba', duvod: NEULOZENO }

  for (const klic of KLICE_UCTU_BANKY) {
    if (hodnotaKlice(zapis.externiUcet, klic) !== hodnotaKlice(r.externi_ucet, klic)) {
      return { stav: 'chyba', duvod: 'Návrat z banky by změnil bankovní účet připojení — ten se vybírá jen výběrem účtu. Nic se neuložilo.' }
    }
  }

  const { data: zmenene, error: chybaZapisu } = await sluzba
    .from('integrace_pripojeni')
    .update({
      externi_ucet: { ...zapis.externiUcet, souhlas_dal: souhlasDal },
      stav: zapis.stav,
      posledni_chyba: zapis.posledniChyba,
      posledni_test_kdy: zapis.posledniTestKdy,
      posledni_test_ok: true,
    })
    .eq('id', pripojeniId)
    .eq('tenant_id', firma)
    .is('odpojeno_kdy', null)
    .select('id')
  if (chybaZapisu || !Array.isArray(zmenene) || zmenene.length !== 1) return { stav: 'chyba', duvod: NEULOZENO }
  return { stav: 'ok', tenantId: firma }
}

/**
 * Věta k odmítnutému výběru účtu. Databáze říká vlastní české věty
 * (42501 kdo vybírá, 23505 účet čte jiné připojení, 23514 účet mimo
 * seznam / už vybraný / odpojené); systémové hlášky (bez práva na
 * funkci, porušený index) se nahradí obecnou.
 */
export function hlaskaVyberuUctu(chyba: Chyba | null | undefined): string {
  const vlastni = hlaskaPripojeniBanky(chyba)
  if (vlastni) return vlastni
  const zprava = (chyba?.message ?? '').trim()
  if (['42501', '23505', '23514'].includes(chyba?.code ?? '') && zprava
      && !/permission denied|duplicate key|violates|constraint/i.test(zprava)) {
    return zprava
  }
  return 'Výběr účtu se nepodařilo uložit.'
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
 *     Salt Edge; jinak nic;
 *   * spojení, které nezná nikdo, nepřiděluje nikomu — ani jedinému
 *     čekajícímu připojení firmy.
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
  // v bance potvrdil (nálezy 0, 1 a 3). Nové připojení Salt Edge se
  // dnes nenabízí (SALTEDGE_V1_UKONCENO); kdyby se vrátilo, párovat
  // jednorázovým klíčem pokusu v custom_fields, ne stavem.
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
    ? { stav: 'chyba', posledni_chyba: chybaBanky, posledni_test_kdy: ted, posledni_test_ok: false }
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
