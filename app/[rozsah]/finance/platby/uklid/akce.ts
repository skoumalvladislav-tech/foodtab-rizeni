'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { TENANT_SCOPE_SEGMENT } from '@/lib/authz'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { getServerSupabase } from '@/lib/supabase/server'
import { pristupKFakturam } from '@/lib/faktury-pristup'
import { hlaskaBrany } from '@/lib/faktury-brana'
import { hlaskaOznaceni, prectiOznaceni } from '@/lib/finance-uklid-faktur'

const ZPET = (rozsah: string) => `/${rozsah}/finance/platby/uklid`

const JEN_MAJITEL = 'Hromadně označit faktury jako zaplacené podle banky smí jen majitel firmy.'

/**
 * „Označit jako zaplacené" na obrazovce Úklid starých faktur (Finance
 * Fáze 0, krok 9).
 *
 * Z formuláře se bere JEN seznam faktur (ze suchého běhu, který člověk
 * viděl) a počet, který majitel sám napsal. Platbu ke každé faktuře si
 * najde databáze (public.uklid_faktur_oznacit_uhrazene → app.uklid_faktur_
 * jista_platba) a spáruje přes app.sparovat_platbu_s_fakturou — stav
 * „Uhrazeno" spočítá přepočet, nikdo ho nezapisuje. Celé nebo nic: když
 * počet nesedí nebo některá faktura už jistá není, neoznačí se nic.
 *
 * Právo za CELOU FIRMU (TENANT_SCOPE_SEGMENT), ne za rozsah z formuláře:
 * faktury pobočku nemají a pohyby společného firemního účtu taky ne.
 * Majitele hlídá i databáze (app.is_owner) — tady je první linie, aby
 * se bez práva nic neposílalo.
 */
export async function oznacitUhrazenePodleBanky(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  const pristup = await zkusPristup(tenantId, 'finance.read', TENANT_SCOPE_SEGMENT)
  if (pristup.stav === 'neprihlasen') redirect('/prihlaseni')
  // Jen majitel, i po kroku 4 (otázka 264) — databáze pustí jen app.is_owner.
  if (pristup.stav === 'odepren' || !pristup.ctx.jeMajitel) {
    redirect(`${ZPET(rozsah)}?chyba=${encodeURIComponent(JEN_MAJITEL)}`)
  }

  const pristupFaktury = await pristupKFakturam(tenantId)
  if (pristupFaktury.stav !== 'ok') {
    redirect(`${ZPET(rozsah)}?chyba=${encodeURIComponent(`${hlaskaBrany(pristupFaktury).text} Označovat faktury teď nejde.`)}`)
  }

  const vstup = prectiOznaceni(formData.getAll('faktura'), formData.get('potvrzeny_pocet'))
  if (vstup.stav === 'chyba') redirect(`${ZPET(rozsah)}?chyba=${encodeURIComponent(vstup.text)}`)

  const supabase = await getServerSupabase()
  const { data, error } = await supabase.rpc('uklid_faktur_oznacit_uhrazene', {
    p_tenant: tenantId,
    p_faktury: vstup.faktury,
    p_potvrzeny_pocet: vstup.potvrzenyPocet,
  })
  if (error) redirect(`${ZPET(rozsah)}?chyba=${encodeURIComponent(hlaskaOznaceni(error))}`)

  revalidatePath(`/${rozsah}/finance/platby`)
  revalidatePath(`/${rozsah}/finance/faktury`)
  redirect(`${ZPET(rozsah)}?oznaceno=${Number(data ?? 0)}`)
}
