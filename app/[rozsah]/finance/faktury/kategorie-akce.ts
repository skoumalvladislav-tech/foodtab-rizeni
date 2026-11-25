'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { TENANT_SCOPE_SEGMENT } from '@/lib/authz'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { pristupKFakturam } from '@/lib/faktury-pristup'
import { jePlatnyKlicDodavatele } from '@/lib/dodavatel-normalizace'

/**
 * Kategorie nákladů ve Fakturách (Finance Fáze 0, krok 5) — serverové akce.
 *
 * Každá akce jen volá RPC; o tom, kdo smí co, rozhoduje databáze
 * (app.nastavit_kategorii_faktury: „Zadávat, schvalovat a mazat faktury"
 * za celou firmu; výchozí kategorii dodavatele a hromadné zařazení jen
 * majitel — app.smi_potvrdit_kategorii_dodavatele, otázka 180). Sloupce
 * faktury.kategorie a kategorie_navrh přihlášený přímo zapsat nesmí
 * (sloupcové granty a spoušť trg_faktury_kategorie_hlida).
 *
 * Faktury pobočku nemají: právo se ověřuje VŽDY za celou firmu a akce se
 * vrací na adresu celé firmy — rozsah z formuláře se nečte (žádná
 * podvržená návratová adresa).
 */

const VZOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VZOR_OBDOBI = /^\d{4}(-\d{2})?$/

const PREHLED = `/${TENANT_SCOPE_SEGMENT}/finance/faktury/prehledy/kategorie`
const DODAVATELE = `/${TENANT_SCOPE_SEGMENT}/finance/faktury/dodavatele/kategorie`

/** Hlášky, které píše databáze sama a česky (odmítnutí práva, kontrola vstupu). */
const KODY_S_HLASKOU = new Set(['42501', '23514'])

async function pripravit(zpet: string) {
  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')
  const pristup = await zkusPristup(tenantId, 'faktury.manage', TENANT_SCOPE_SEGMENT)
  if (pristup.stav === 'neprihlasen') redirect('/prihlaseni')
  if (pristup.stav === 'odepren') redirect(`${zpet}${zpet.includes('?') ? '&' : '?'}chyba=${encodeURIComponent('Na tohle nemáte oprávnění.')}`)
  const p = await pristupKFakturam(tenantId)
  if (p.stav !== 'ok') redirect(`/${TENANT_SCOPE_SEGMENT}/finance/faktury`)
  return p
}

function hlaska(error: { code?: string; message?: string }, obecna: string): string {
  if (error.code && KODY_S_HLASKOU.has(error.code) && error.message) return error.message
  console.error(error)
  return obecna
}

/** Návrat na přehled nákladů se stejným obdobím a rozbalenou kategorií. */
function adresaPrehledu(formData: FormData, pridat: Record<string, string> = {}): string {
  const parametry = new URLSearchParams()
  const obdobi = String(formData.get('obdobi') ?? '')
  if (VZOR_OBDOBI.test(obdobi)) parametry.set('obdobi', obdobi)
  const rozbalena = String(formData.get('rozbalena') ?? '')
  if (rozbalena === 'nezarazeno' || VZOR_UUID.test(rozbalena)) parametry.set('kategorie', rozbalena)
  for (const [k, v] of Object.entries(pridat)) parametry.set(k, v)
  const dotaz = parametry.toString()
  return dotaz ? `${PREHLED}?${dotaz}` : PREHLED
}

function kategorieZFormulare(formData: FormData): string | null | undefined {
  const hodnota = String(formData.get('kategorie') ?? '').trim()
  if (hodnota === '') return null
  return VZOR_UUID.test(hodnota) ? hodnota : undefined
}

/** Ruční zařazení jedné faktury (prázdná volba = zrušit zařazení). */
export async function nastavitKategoriiFaktury(formData: FormData): Promise<void> {
  const zpet = adresaPrehledu(formData)
  const p = await pripravit(zpet)
  const chyba = (text: string): never => redirect(adresaPrehledu(formData, { chyba: text }))

  const faktura = String(formData.get('faktura') ?? '')
  const kategorie = kategorieZFormulare(formData)
  if (!VZOR_UUID.test(faktura) || kategorie === undefined) chyba('Neplatná faktura nebo kategorie.')

  const { error } = await p.supabase.rpc('nastavit_kategorii_faktury', {
    p_tenant: p.tenantId,
    p_faktura: faktura,
    p_kategorie: kategorie,
  })
  if (error) chyba(hlaska(error, 'Kategorii se nepodařilo uložit — zkuste to znovu.'))

  revalidatePath(PREHLED)
  redirect(zpet)
}

/**
 * Potvrzení výchozí kategorie dodavatele (prázdná volba = zrušit).
 * Mění jen návrh pro NOVÉ faktury; existující zařadí až tlačítko
 * „Zařadit" (zaraditFakturyDodavatele).
 */
export async function potvrditKategoriiDodavatele(formData: FormData): Promise<void> {
  const p = await pripravit(DODAVATELE)
  const chyba = (text: string): never => redirect(`${DODAVATELE}?chyba=${encodeURIComponent(text)}`)

  const klic = String(formData.get('klic') ?? '')
  const kategorie = kategorieZFormulare(formData)
  if (!jePlatnyKlicDodavatele(klic) || kategorie === undefined) chyba('Neplatný dodavatel nebo kategorie.')

  const { error } = await p.supabase.rpc('nastavit_kategorii_dodavatele', {
    p_tenant: p.tenantId,
    p_klic: klic,
    p_kategorie: kategorie,
  })
  if (error) chyba(hlaska(error, 'Kategorii dodavatele se nepodařilo uložit — zkuste to znovu.'))

  revalidatePath(DODAVATELE)
  redirect(`${DODAVATELE}?hotovo=${encodeURIComponent(kategorie ? 'Výchozí kategorie dodavatele je potvrzená.' : 'Výchozí kategorie dodavatele je zrušená.')}`)
}

/**
 * Zařazení existujících faktur dodavatele do jeho potvrzené kategorie.
 * Posílá počet, který člověk viděl na tlačítku (suchý běh); kategorii
 * neposílá — databáze ji bere z potvrzení. Když se počet mezitím změnil,
 * databáze nic nezapíše.
 */
export async function zaraditFakturyDodavatele(formData: FormData): Promise<void> {
  const p = await pripravit(DODAVATELE)
  const chyba = (text: string): never => redirect(`${DODAVATELE}?chyba=${encodeURIComponent(text)}`)

  const klic = String(formData.get('klic') ?? '')
  const pocet = Number(String(formData.get('pocet') ?? ''))
  if (!jePlatnyKlicDodavatele(klic) || !Number.isInteger(pocet) || pocet < 1) chyba('Neplatný dodavatel nebo počet faktur.')

  const { data, error } = await p.supabase.rpc('zaradit_faktury_dodavatele', { p_tenant: p.tenantId, p_klic: klic, p_pocet: pocet })
  if (error) chyba(hlaska(error, 'Faktury se nepodařilo zařadit — zkuste to znovu.'))

  const zarazeno = Number(data ?? 0)
  revalidatePath(DODAVATELE)
  revalidatePath(PREHLED)
  redirect(`${DODAVATELE}?hotovo=${encodeURIComponent(`Zařazeno faktur: ${zarazeno}.`)}`)
}
