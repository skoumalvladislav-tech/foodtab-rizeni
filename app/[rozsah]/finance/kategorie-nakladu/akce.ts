'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { TENANT_SCOPE_SEGMENT } from '@/lib/authz'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { getServerSupabase } from '@/lib/supabase/server'

/**
 * Číselník kategorií nákladů (Finance Fáze 0, krok 5) — serverové akce.
 *
 * Číselník patří celé firmě: právo „Zadávat faktury a náklady" (finance.manage)
 * se ověřuje VŽDY za celou firmu a akce se vrací na adresu celé firmy
 * (rozsah z formuláře se nečte). Druhá linie je RLS nad
 * nakladove_kategorie (finance.manage) a sloupcové granty — kód ani id
 * se z formuláře nezapisují.
 *
 * Použitou kategorii (faktura nebo výchozí kategorie dodavatele) databáze
 * smazat nedovolí (cizí klíč) — jde jen vypnout. Vypnutá kategorie se
 * nenabízí ani nenavrhuje, staré faktury ji drží.
 */

const ZPET = `/${TENANT_SCOPE_SEGMENT}/finance/kategorie-nakladu`
const VZOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COGS = ['jidlo', 'napoj', 'ne'] as const

async function pripravit() {
  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')
  const pristup = await zkusPristup(tenantId, 'finance.manage', TENANT_SCOPE_SEGMENT)
  if (pristup.stav === 'neprihlasen') redirect('/prihlaseni')
  if (pristup.stav === 'odepren') chyba('Číselník kategorií upravuje ten, kdo má právo „Zadávat faktury a náklady“ za celou firmu.')
  return { supabase: await getServerSupabase(), tenantId }
}

function chyba(text: string): never {
  redirect(`${ZPET}?chyba=${encodeURIComponent(text)}`)
}

function hlaska(error: { code?: string; message?: string }): string {
  if (error.code === '23505') return 'Zapnutá kategorie s tímhle názvem už v číselníku je.'
  if (error.code === '23503') return 'Kategorii už používají faktury nebo výchozí kategorie dodavatele — smazat ji nejde, jen vypnout.'
  if (error.code === '23514') return 'Zkontrolujte délku názvu (nejvýš 80 znaků), skupiny (60) a účtu (20) a pořadí.'
  if (error.code === '42501') return 'Na tohle nemáte oprávnění.'
  console.error(error)
  return 'Uložení se nepodařilo — zkuste to znovu.'
}

type Pole = { skupina: string; nazev: string; cogs: (typeof COGS)[number]; ucet: string | null; poradi: number | null }

/** Sloupce, které formulář smí zapsat — nic víc (kód a id ne). */
function poleZFormulare(formData: FormData): Pole {
  const nazev = String(formData.get('nazev') ?? '').trim()
  const skupina = String(formData.get('skupina') ?? '').trim()
  const cogs = String(formData.get('cogs') ?? 'ne')
  const ucet = String(formData.get('ucet') ?? '').trim()
  const poradiText = String(formData.get('poradi') ?? '').trim()
  if (!nazev || !skupina) chyba('Vyplňte název i skupinu.')
  if (!(COGS as readonly string[]).includes(cogs)) chyba('Neplatný druh nákladu.')
  const poradi = poradiText === '' ? null : Number(poradiText)
  if (poradi !== null && (!Number.isInteger(poradi) || poradi < 0 || poradi > 100000)) chyba('Pořadí musí být celé číslo 0 až 100 000.')
  return { skupina, nazev, cogs: cogs as Pole['cogs'], ucet: ucet || null, poradi }
}

function idZFormulare(formData: FormData): string {
  const id = String(formData.get('id') ?? '')
  if (!VZOR_UUID.test(id)) chyba('Neplatná kategorie.')
  return id
}

export async function zalozitKategorii(formData: FormData): Promise<void> {
  const { supabase, tenantId } = await pripravit()
  const p = poleZFormulare(formData)

  let poradi = p.poradi
  if (poradi === null) {
    // Bez pořadí na konec číselníku.
    const { data } = await supabase
      .from('nakladove_kategorie')
      .select('poradi')
      .eq('tenant_id', tenantId)
      .order('poradi', { ascending: false })
      .limit(1)
    poradi = Math.min(100000, Number((data?.[0] as { poradi?: number } | undefined)?.poradi ?? 0) + 10)
  }

  const { error } = await supabase.from('nakladove_kategorie').insert({
    tenant_id: tenantId,
    skupina: p.skupina,
    nazev: p.nazev,
    cogs: p.cogs,
    ucet: p.ucet,
    poradi,
  })
  if (error) chyba(hlaska(error))
  revalidatePath(ZPET)
  redirect(ZPET)
}

export async function upravitKategorii(formData: FormData): Promise<void> {
  const { supabase, tenantId } = await pripravit()
  const id = idZFormulare(formData)
  const p = poleZFormulare(formData)

  const { data, error } = await supabase
    .from('nakladove_kategorie')
    .update({ skupina: p.skupina, nazev: p.nazev, cogs: p.cogs, ucet: p.ucet, ...(p.poradi === null ? {} : { poradi: p.poradi }) })
    .eq('tenant_id', tenantId)
    .eq('id', id)
    .select('id')
  if (error) chyba(hlaska(error))
  if (!data || data.length === 0) chyba('Kategorie nenalezena.')
  revalidatePath(ZPET)
  redirect(ZPET)
}

/**
 * Zapnout / vypnout. Formulář posílá, JAKÝ stav chce (ne „přepni") —
 * dvojí odeslání tak nic nevrátí zpátky.
 */
export async function nastavitAktivniKategorii(formData: FormData): Promise<void> {
  const { supabase, tenantId } = await pripravit()
  const id = idZFormulare(formData)
  const aktivni = String(formData.get('aktivni') ?? '')
  if (aktivni !== '1' && aktivni !== '0') chyba('Neplatná volba.')

  const { data, error } = await supabase
    .from('nakladove_kategorie')
    .update({ aktivni: aktivni === '1' })
    .eq('tenant_id', tenantId)
    .eq('id', id)
    .select('id')
  if (error) chyba(hlaska(error))
  if (!data || data.length === 0) chyba('Kategorie nenalezena.')
  revalidatePath(ZPET)
  redirect(ZPET)
}

export async function smazatKategorii(formData: FormData): Promise<void> {
  const { supabase, tenantId } = await pripravit()
  const id = idZFormulare(formData)

  const { data, error } = await supabase
    .from('nakladove_kategorie')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('id', id)
    .select('id')
  if (error) chyba(hlaska(error))
  if (!data || data.length === 0) chyba('Kategorie nenalezena.')
  revalidatePath(ZPET)
  redirect(ZPET)
}
