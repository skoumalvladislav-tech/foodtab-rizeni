'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { getContext, TENANT_SCOPE_SEGMENT } from '@/lib/authz'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { pristupKFakturam, type PristupKFakturam } from '@/lib/faktury-pristup'
import { smiSpustitPrecteni } from '@/lib/faktury-precteni-davka'
import { MAX_POCET_DAVKY, odhadFronty, POCET_VZORKU } from '@/lib/faktury-precteni-odhad'
import { zpracovatKoloPrecteni } from '@/lib/faktury-precteni-sync'

/**
 * Akce obrazovky Faktury → Přečíst frontu znovu (Finance Fáze 0, krok 8).
 *
 *   * Spustit (vzorek 20 / dávka) a pokračovat v čtení smí JEN MAJITEL
 *     firmy — každý doklad stojí peníze za AI (otázka 251). Databáze to
 *     rozhoduje znovu (`precteni_zalozit_beh`: app.is_owner).
 *   * Strop ceny počítá SERVER z počtu (horní mez, lib/faktury-precteni-odhad.ts);
 *     formulář posílá jen to, co člověk viděl a potvrdil — nesedí-li to,
 *     běh se nezaloží.
 *   * Zastavit smí majitel i správce faktur (`faktury.manage`).
 *   * Potvrdit / zahodit návrh: `faktury.manage` za celou firmu; stav
 *     faktury nastaví databáze nejvýš na „Ke schválení" a cílový stav
 *     z formuláře nebere.
 *
 * Firma je vždy ze serveru (`getCurrentTenantId`), nikdy z formuláře.
 */

type Otevrene = Extract<PristupKFakturam, { stav: 'ok' }>

const VZOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const JEN_MAJITEL = 'Přečíst faktury znovu přes AI může spustit jen majitel firmy — čtení stojí peníze.'

function stranka(rozsah: string): string {
  return `/${rozsah}/finance/faktury/precteni`
}

/** Hláška databáze pro člověka (česky, bez id), jinak obecná věta. */
function hlaskaProLidi(error: { code?: string; message: string }, zalozni: string): string {
  const vlastni = (error.code === '23514' || error.code === '42501' || error.code === 'P0001')
    && !/violates|relation|constraint|function|column/i.test(error.message)
  return vlastni ? error.message : zalozni
}

/** Přihlášený s právem `pravo` za CELOU firmu a otevřené Faktury; jinak pryč. */
async function pripravit(rozsah: string, pravo: 'faktury.read' | 'faktury.manage'): Promise<Otevrene> {
  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')
  const pristup = await zkusPristup(tenantId, pravo, TENANT_SCOPE_SEGMENT)
  if (pristup.stav === 'neprihlasen') redirect('/prihlaseni')
  if (pristup.stav === 'odepren') redirect(`/${rozsah}/finance/faktury`)
  const p = await pristupKFakturam(tenantId)
  if (p.stav !== 'ok') redirect(`/${rozsah}/finance/faktury`)
  return p
}

/**
 * Spustí vzorek (20 faktur) nebo dávku. Formulář musí nést zaškrtnuté
 * „potvrzeno" a strop, který člověk na obrazovce viděl.
 */
export async function spustitPrecteni(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zpet = stranka(rozsah)
  const chyba = (text: string): never => redirect(`${zpet}?chyba=${encodeURIComponent(text)}`)

  const p = await pripravit(rozsah, 'faktury.read')
  if (!smiSpustitPrecteni(await getContext(p.tenantId))) return chyba(JEN_MAJITEL)

  const druh = String(formData.get('druh') ?? '')
  if (druh !== 'vzorek' && druh !== 'davka') return chyba('Neplatný druh čtení — jen vzorek, nebo dávka.')
  const zaMinutu = Number.parseInt(String(formData.get('za_minutu') ?? ''), 10)
  if (!Number.isInteger(zaMinutu) || zaMinutu < 1 || zaMinutu > 30) return chyba('Faktur za minutu musí být 1 až 30.')
  const pozadovano = druh === 'vzorek' ? POCET_VZORKU : Number.parseInt(String(formData.get('pocet') ?? ''), 10)
  if (!Number.isInteger(pozadovano) || pozadovano < 1 || pozadovano > MAX_POCET_DAVKY) {
    return chyba(`Počet faktur v dávce musí být 1 až ${MAX_POCET_DAVKY} (strop jednoho čtení je 250 USD).`)
  }
  if (String(formData.get('potvrzeno') ?? '') !== 'ano') {
    return chyba('Zaškrtněte, že souhlasíte s počtem faktur a nejvyšší cenou.')
  }

  const { data: prehled, error: chybaPrehledu } = await p.supabase.rpc('precteni_prehled', { p_tenant: p.tenantId })
  if (chybaPrehledu) return chyba(hlaskaProLidi(chybaPrehledu, 'Frontu se nepodařilo načíst — zkuste to znovu.'))
  const kPrecteni = Number((prehled as { k_precteni?: number } | null)?.k_precteni ?? 0)
  if (!(kPrecteni > 0)) return chyba('Ve frontě není žádná faktura se souborem, kterou by šlo přečíst.')

  // Strop ze serveru: horní mez za tolik faktur, kolik se jich opravdu
  // přečte (ne víc, než je ve frontě). Musí sedět s tím, co člověk potvrdil.
  const pocet = Math.min(pozadovano, kPrecteni)
  const odhad = odhadFronty(pocet)
  if (String(formData.get('strop') ?? '') !== String(odhad.stropMikroUsd)) {
    return chyba('Fronta se mezitím změnila — zkontrolujte počet faktur a cenu a potvrďte znovu.')
  }

  const { error } = await p.supabase.rpc('precteni_zalozit_beh', {
    p_tenant: p.tenantId,
    p_druh: druh,
    p_max_pocet: pocet,
    p_strop_mikro_usd: odhad.stropMikroUsd,
    p_za_minutu: zaMinutu,
  })
  revalidatePath(zpet)
  if (error) return chyba(hlaskaProLidi(error, 'Čtení se nepodařilo spustit — zkuste to znovu.'))
  redirect(`${zpet}?spusteno=${druh}`)
}

/** Stav běhu pro obrazovku (z tabulky přes RLS). */
export type BehPrecteni = {
  id: string
  druh: string
  stav: string
  duvod_zastaveni: string | null
  max_pocet: number
  zabrano: number
  navrhu: number
  ke_kontrole: number
  chyb: number
  preskoceno: number
  strop_mikro_usd: number
  odhad_mikro_usd: number
  skutecne_mikro_usd: number
}

export type KoloPrecteni = {
  stav: 'pokracovat' | 'konec' | 'zastaveno' | 'chyba'
  duvod: string | null
  /** Kolik počkat před dalším kolem (limit faktur za minutu). */
  cekatMs: number
  /** Přečetl se doklad a vznikl návrh — obrazovka si načte seznam znovu. */
  novyNavrh: boolean
  beh: BehPrecteni | null
}

const SLOUPCE_BEHU = 'id, druh, stav, duvod_zastaveni, max_pocet, zabrano, navrhu, ke_kontrole, chyb, preskoceno, strop_mikro_usd, odhad_mikro_usd, skutecne_mikro_usd'

/**
 * Jedno kolo čtení (nejvýš jeden doklad). Volá ho obrazovka za sebou,
 * dokud běh běží a stránka je otevřená. Jen majitel; běh se načte
 * klientem přihlášeného (RLS) s firmou ze serveru, teprve pak jde kolo
 * klientem služby (lib/faktury-precteni-sync.ts).
 */
export async function pokracovatVCteni(beh: string): Promise<KoloPrecteni> {
  // Stránka má 60 s (maxDuration); kolo musí skončit dřív.
  const konecMs = Date.now() + 52_000
  const chybaKola = (duvod: string): KoloPrecteni => ({ stav: 'chyba', duvod, cekatMs: 0, novyNavrh: false, beh: null })
  if (typeof beh !== 'string' || !VZOR_UUID.test(beh)) return chybaKola('Čtení se nenašlo.')

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return chybaKola('Nejste přihlášený.')
  if (!smiSpustitPrecteni(await getContext(tenantId))) {
    return chybaKola('V čtení může pokračovat jen majitel firmy — každý doklad stojí peníze.')
  }
  const p = await pristupKFakturam(tenantId)
  if (p.stav !== 'ok') return chybaKola('Faktury pro tuto firmu nejsou otevřené.')

  const nacist = async (): Promise<BehPrecteni | null> => {
    const { data, error } = await p.supabase.from('faktury_precteni_behy').select(SLOUPCE_BEHU)
      .eq('tenant_id', p.tenantId).eq('id', beh).maybeSingle()
    if (error) console.error('Čtení (běh):', error.message)
    return (data as unknown as BehPrecteni | null) ?? null
  }

  const pred = await nacist()
  if (!pred) return chybaKola('Čtení se nenašlo.')
  if (pred.stav !== 'bezi') {
    return { stav: 'konec', duvod: pred.duvod_zastaveni ?? 'Čtení skončilo.', cekatMs: 0, novyNavrh: false, beh: pred }
  }

  const kolo = await zpracovatKoloPrecteni(p.tenantId, beh, konecMs)
  const po = await nacist()
  if (kolo.stav === 'pokracovat') {
    return {
      stav: 'pokracovat',
      duvod: null,
      cekatMs: kolo.cekatMs,
      novyNavrh: kolo.vysledek === 'navrh' || kolo.vysledek === 'ke_kontrole',
      beh: po,
    }
  }
  return { stav: kolo.stav, duvod: kolo.duvod, cekatMs: 0, novyNavrh: false, beh: po }
}

/** Zastavit běh: majitel nebo správce faktur (rozhoduje databáze). */
export async function zastavitPrecteni(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const beh = String(formData.get('beh') ?? '')
  const zpet = stranka(rozsah)
  const chyba = (text: string): never => redirect(`${zpet}?chyba=${encodeURIComponent(text)}`)
  const p = await pripravit(rozsah, 'faktury.read')
  if (!VZOR_UUID.test(beh)) return chyba('Čtení se nenašlo.')
  const { error } = await p.supabase.rpc('precteni_zastavit_beh', { p_tenant: p.tenantId, p_beh: beh })
  revalidatePath(zpet)
  if (error) return chyba(hlaskaProLidi(error, 'Čtení se nepodařilo zastavit — zkuste to znovu.'))
  redirect(`${zpet}?zastaveno=1`)
}

/**
 * Potvrdit návrh: databáze ověří, že se faktura od přečtení nezměnila,
 * nemá platbu ani duplicitu, a nastaví ji na „Ke schválení".
 *
 * ROZHODNOUT: (otázka 252) potvrdit (i zahodit) smí, kdo má
 * „Zadávat, schvalovat a mazat faktury" (faktury.manage), nejen majitel —
 * potvrzení nic neschvaluje ani neplatí a AI už nestojí nic dalšího.
 */
export async function potvrditNavrhPrecteni(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const navrh = String(formData.get('navrh') ?? '')
  const zpet = stranka(rozsah)
  const chyba = (text: string): never => redirect(`${zpet}?chyba=${encodeURIComponent(text)}`)
  const p = await pripravit(rozsah, 'faktury.manage')
  if (!VZOR_UUID.test(navrh)) return chyba('Návrh se nenašel.')
  const { error } = await p.supabase.rpc('potvrdit_navrh_precteni', { p_tenant: p.tenantId, p_navrh: navrh })
  revalidatePath(`/${rozsah}/finance/faktury`, 'layout')
  if (error) return chyba(hlaskaProLidi(error, 'Návrh se nepodařilo potvrdit — zkuste to znovu.'))
  redirect(`${zpet}?potvrzeno=1`)
}

/** Zahodit návrh: faktura zůstává ve frontě, jak byla. */
export async function zahoditNavrhPrecteni(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const navrh = String(formData.get('navrh') ?? '')
  const zpet = stranka(rozsah)
  const chyba = (text: string): never => redirect(`${zpet}?chyba=${encodeURIComponent(text)}`)
  const p = await pripravit(rozsah, 'faktury.manage')
  if (!VZOR_UUID.test(navrh)) return chyba('Návrh se nenašel.')
  const { error } = await p.supabase.rpc('zamitnout_navrh_precteni', { p_tenant: p.tenantId, p_navrh: navrh })
  revalidatePath(zpet)
  if (error) return chyba(hlaskaProLidi(error, 'Návrh se nepodařilo zahodit — zkuste to znovu.'))
  redirect(`${zpet}?zahozeno=1`)
}
