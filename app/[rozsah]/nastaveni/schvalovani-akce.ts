'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { TENANT_SCOPE_SEGMENT } from '@/lib/authz'
import { halereZFormulare } from '@/lib/faktury-sloupce'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { getServerSupabase } from '@/lib/supabase/server'

/**
 * Limit a pobočky práva „Schvalovat nákupy a platby" (Finance Fáze 0,
 * krok 4) — u člověka (výjimka, přebíjí zařazení) nebo u zařazení.
 *
 * Zapisuje se JEN funkcemi `nastavit_schvalovaci_limit`
 * a `zrusit_schvalovaci_limit` pod přihlášeným: tabulky limitů
 * přihlášený jen čte. Kdo smí (majitel, nebo kdo sám schvaluje bez
 * limitu a za celou firmu), že si vlastní limit nikdo nemění a že
 * pobočky patří firmě, hlídá databáze. Akce jen složí formulář a vrátí
 * člověka tam, odkud přišel — adresu skládá sama z druhu a id, z formuláře
 * ji nebere.
 */

const VZOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Kam = 'zamestnanec' | 'zarazeni'

function navrat(rozsah: string, kam: Kam, id: string, dotaz: string): string {
  return kam === 'zamestnanec'
    ? `/${rozsah}/nastaveni/lide?opravneni=${encodeURIComponent(id)}&${dotaz}#limit-${encodeURIComponent(id)}`
    : `/${rozsah}/nastaveni/role?zarazeni=${encodeURIComponent(id)}&${dotaz}#limit-${encodeURIComponent(id)}`
}

/** Hláška databáze pro člověka (česky, bez technických slov), jinak obecná věta. */
function hlaska(error: { code?: string; message: string }): string {
  const vlastni = (error.code === '23514' || error.code === '42501' || error.code === 'P0001')
    && !/violates|relation|constraint|function|column/i.test(error.message)
  return vlastni ? error.message : 'Limit se nepodařilo uložit — zkuste to znovu.'
}

// Rozsah z formuláře jde do adresy návratu, ale přístup se ověřuje za
// celou firmu (ne nad tímhle segmentem) — proto jen slug, jinak firma.
// „/evil.example" by z `/${rozsah}/…` udělal adresu na cizí server.
const VZOR_ROZSAHU = /^[a-z0-9][a-z0-9-]{0,62}$/i

async function pripravit(formData: FormData): Promise<{ rozsah: string; kam: Kam; id: string; tenantId: string }> {
  const zFormulare = String(formData.get('rozsah') ?? '')
  const rozsah = VZOR_ROZSAHU.test(zFormulare) ? zFormulare : TENANT_SCOPE_SEGMENT
  const kam: Kam = String(formData.get('kam') ?? '') === 'zarazeni' ? 'zarazeni' : 'zamestnanec'
  const id = String(formData.get('id') ?? '')
  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')
  // Limity patří k nastavení firmy: bez settings.manage za celou firmu nic
  // (databáze se navíc ptá, jestli smí schvalování udělit).
  const pristup = await zkusPristup(tenantId, 'settings.manage', TENANT_SCOPE_SEGMENT)
  if (pristup.stav === 'neprihlasen') redirect('/prihlaseni')
  if (pristup.stav === 'odepren' || !VZOR_UUID.test(id)) {
    redirect(navrat(rozsah, kam, VZOR_UUID.test(id) ? id : '', `limit_chyba=${encodeURIComponent('Limity schvalování nastavuje jen majitel nebo ten, kdo sám schvaluje bez limitu.')}`))
  }
  return { rozsah, kam, id, tenantId }
}

export async function ulozitLimitSchvalovani(formData: FormData): Promise<void> {
  const { rozsah, kam, id, tenantId } = await pripravit(formData)
  const chyba = (text: string): never => redirect(navrat(rozsah, kam, id, `limit_chyba=${encodeURIComponent(text)}`))

  // Prázdné pole = bez limitu (NULL) — ale jen výslovně zaškrtnuté
  // „Bez limitu“: omylem vymazané pole (nebo uložení jen kvůli pobočce)
  // by jinak limit potichu zrušilo. Jinak kladná částka v Kč.
  const text = String(formData.get('limit') ?? '').trim()
  if (text === '' && formData.get('bez_limitu') !== 'ano') chyba('Napište limit v Kč, nebo zaškrtněte „Bez limitu“.')
  const limit = text === '' ? null : halereZFormulare(text)
  if (text !== '' && (limit === null || limit < 0)) chyba('Limit napište v Kč (nejvýš dvě desetinná místa), nebo pole nechte prázdné a zaškrtněte „Bez limitu“.')
  const jenPobocky = formData.get('jen_pobocky') === 'ano'
  const pobocky = [...new Set(formData.getAll('pobocka').map(String).filter((p) => VZOR_UUID.test(p)))]
  if (jenPobocky && pobocky.length === 0) chyba('Vyberte aspoň jednu pobočku, nebo zrušte omezení na pobočky.')

  const supabase = await getServerSupabase()
  const { error } = await supabase.rpc('nastavit_schvalovaci_limit', {
    p_tenant: tenantId,
    p_zamestnanec: kam === 'zamestnanec' ? id : null,
    p_zarazeni: kam === 'zarazeni' ? id : null,
    p_limit_haleru: limit,
    p_jen_pobocky: jenPobocky,
    p_pobocky: jenPobocky ? pobocky : null,
  })
  if (error) chyba(hlaska(error))
  revalidatePath(`/${rozsah}/nastaveni`)
  redirect(navrat(rozsah, kam, id, 'limit=ulozen'))
}

export async function zrusitLimitSchvalovani(formData: FormData): Promise<void> {
  const { rozsah, kam, id, tenantId } = await pripravit(formData)
  const supabase = await getServerSupabase()
  const { error } = await supabase.rpc('zrusit_schvalovaci_limit', {
    p_tenant: tenantId,
    p_zamestnanec: kam === 'zamestnanec' ? id : null,
    p_zarazeni: kam === 'zarazeni' ? id : null,
  })
  if (error) redirect(navrat(rozsah, kam, id, `limit_chyba=${encodeURIComponent(hlaska(error))}`))
  revalidatePath(`/${rozsah}/nastaveni`)
  redirect(navrat(rozsah, kam, id, 'limit=zrusen'))
}
