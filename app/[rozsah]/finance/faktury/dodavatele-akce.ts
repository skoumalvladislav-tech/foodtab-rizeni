'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { TENANT_SCOPE_SEGMENT } from '@/lib/authz'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { pristupKFakturam } from '@/lib/faktury-pristup'
import { jePlatnaSkupina, volbaDodavatele, vybraneNazvy } from '@/lib/dodavatel-registr'

/**
 * Registr dodavatelů ve Fakturách (Finance Fáze 0, krok 6) — serverové akce
 * obrazovky Návrhy sloučení.
 *
 * Akce jen volají RPC; kdo smí slučovat a vracet, rozhoduje databáze
 * (app.smi_spravovat_dodavatele: „Zadávat, schvalovat a mazat faktury" za
 * celou firmu — otázka 202). Sloupce faktury.dodavatel_id a
 * dodavatel_slouceni přihlášený přímo zapsat nesmí (spoušť
 * trg_faktury_dodavatel_hlida je vynuluje) a tabulky dodavatel_slouceni
 * a dodavatel_aliasy má jen ke čtení.
 *
 * Faktury pobočku nemají: právo se ověřuje VŽDY za celou firmu a akce se
 * vrací na adresu celé firmy — rozsah z formuláře se nečte.
 */

const VZOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const NAVRHY = `/${TENANT_SCOPE_SEGMENT}/finance/faktury/dodavatele/navrhy`
const DODAVATELE = `/${TENANT_SCOPE_SEGMENT}/finance/faktury/dodavatele`

/** Hlášky, které píše databáze sama a česky (odmítnutí práva, kontrola vstupu). */
const KODY_S_HLASKOU = new Set(['42501', '23514'])

async function pripravit() {
  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')
  const pristup = await zkusPristup(tenantId, 'faktury.manage', TENANT_SCOPE_SEGMENT)
  if (pristup.stav === 'neprihlasen') redirect('/prihlaseni')
  if (pristup.stav === 'odepren') {
    redirect(`${NAVRHY}?chyba=${encodeURIComponent('Dodavatele slučuje ten, kdo má právo „Zadávat, schvalovat a mazat faktury“.')}`)
  }
  const p = await pristupKFakturam(tenantId)
  if (p.stav !== 'ok') redirect(`/${TENANT_SCOPE_SEGMENT}/finance/faktury`)
  return p
}

function hlaska(error: { code?: string; message?: string }, obecna: string): string {
  if (error.code && KODY_S_HLASKOU.has(error.code) && error.message) return error.message
  console.error(error)
  return obecna
}

const chyba = (text: string): never => redirect(`${NAVRHY}?chyba=${encodeURIComponent(text)}`)

const faktur = (n: number) => `${n} ${n === 1 ? 'faktura' : n >= 2 && n <= 4 ? 'faktury' : 'faktur'}`

/**
 * Potvrzení návrhu: faktury skupiny s vybranými názvy se přiřadí dodavateli
 * v registru — tomu, kterého formulář poslal v poli `komu` (dodavatel
 * z Kontaktů → p_kontakt, „novy" → nový dodavatel s vyplněným názvem,
 * p_novy). Formulář `komu` posílá vždy, i u jistého cíle: databáze pak
 * přiřadí přesně tam, kam stránka ukazovala, nebo zastaralou stránku
 * odmítne. Kde rozhoduje člověk (sporné IČO, víc dodavatelů), nic není
 * předvybrané. Text faktur se nemění; vrátit jde tlačítkem u sloučení.
 */
export async function potvrditSlouceni(formData: FormData): Promise<void> {
  const p = await pripravit()

  const skupina = String(formData.get('skupina') ?? '')
  if (!jePlatnaSkupina(skupina)) chyba('Neplatná skupina.')
  // U skupiny podle IČO vybírá člověk názvy; u skupiny podle názvu je to
  // ten jeden název a databáze pole nečte.
  const podleIco = skupina.startsWith('ico:')
  const nazvy = podleIco ? vybraneNazvy(formData.getAll('nazev')) : []
  if (nazvy === null) chyba('Neplatný výběr názvů.')
  if (podleIco && nazvy!.length === 0) chyba('Vyberte aspoň jeden název.')
  const volba = volbaDodavatele(formData.get('komu'), formData.get('nazev_noveho'))
  if ('chyba' in volba) chyba(volba.chyba)
  const { kontakt, novy } = volba as Exclude<typeof volba, { chyba: string }>

  const { data, error } = await p.supabase.rpc('potvrdit_slouceni_dodavatelu', {
    p_tenant: p.tenantId,
    p_skupina: skupina,
    p_nazvy: nazvy,
    p_nazev: novy,
    p_novy: novy !== null,
    p_kontakt: kontakt,
  })
  if (error) chyba(hlaska(error, 'Sloučení se nepodařilo uložit — zkuste to znovu.'))

  revalidatePath(NAVRHY)
  revalidatePath(DODAVATELE)
  // Hlášku píše stránka podle id sloučení — jmenuje dodavatele, ke kterému
  // se faktury doopravdy přiřadily (hlaskaPotvrzeniSlouceni).
  const idSlouceni = typeof data === 'string' && VZOR_UUID.test(data) ? data.toLowerCase() : ''
  redirect(`${NAVRHY}?potvrzeno=${encodeURIComponent(idSlouceni)}`)
}

/**
 * Návrat sloučení: faktury, které na sloučení odkazují, jsou zase bez
 * dodavatele z registru, názvy, které sloučení přidalo, zmizí. Dodavatel
 * založený sloučením se z Kontaktů odebere, jen když na něj už nic
 * neodkazuje — výsledek to řekne.
 * ROZHODNOUT (otázka 205): „odebere" = označí jako smazaný (deleted_at),
 * jako tlačítko Smazat v Kontaktech. Kdyby měl dodavatel po návratu
 * v Kontaktech zůstat, stačí v app.vratit_slouceni_dodavatelu vypustit
 * blok s deleted_at.
 */
export async function vratitSlouceni(formData: FormData): Promise<void> {
  const p = await pripravit()

  const slouceni = String(formData.get('slouceni') ?? '')
  if (!VZOR_UUID.test(slouceni)) chyba('Neplatné sloučení.')

  const { data, error } = await p.supabase.rpc('vratit_slouceni_dodavatelu', {
    p_tenant: p.tenantId,
    p_slouceni: slouceni,
  })
  if (error) chyba(hlaska(error, 'Sloučení se nepodařilo vrátit — zkuste to znovu.'))

  const radek = (Array.isArray(data) ? data[0] : data) as { faktur?: number; dodavatel_odebran?: boolean } | null
  const pocet = typeof radek?.faktur === 'number' ? radek.faktur : 0
  const zprava = `Sloučení je vrácené — ${faktur(pocet)} znovu bez dodavatele z registru.`
    + (radek?.dodavatel_odebran ? ' Dodavatel, kterého sloučení založilo, je z Kontaktů odebraný.' : '')

  revalidatePath(NAVRHY)
  revalidatePath(DODAVATELE)
  redirect(`${NAVRHY}?hotovo=${encodeURIComponent(zprava)}`)
}
