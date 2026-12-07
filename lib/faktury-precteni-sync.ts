import 'server-only'

/**
 * Nové přečtení faktur z fronty „ke kontrole" — napojení na databázi,
 * úložiště a AI (Finance Fáze 0, krok 8). Řízení je v
 * lib/faktury-precteni-davka.ts.
 *
 * Volá se JEN ze serverové akce app/[rozsah]/finance/faktury/precteni/akce.ts
 * (`pokracovatVCteni`), a to až po ověření, že je přihlášený MAJITEL firmy
 * a že běh patří jeho firmě (načtený klientem přihlášeného přes RLS).
 * Klientem služby proto, že zabrání, rezervace ceny a zápis výsledku jsou
 * v databázi jen pro service_role („přečetla AI" se nesmí dát zapsat
 * z prohlížeče) — výjimka je popsaná v lib/supabase/uloha.ts.
 *
 * Firma je VŽDY ta ze serveru (`tenantId` z přihlášení); běh se načte
 * s jejím `tenant_id` znovu i tady. Databázové funkce berou firmu z řádku
 * běhu, nikdy z parametru.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { denVPasmu } from './cas.ts'
import { normalizovatNazevDodavatele } from './dodavatel-normalizace.ts'
import { souborFirmy, zpracovatKolo, type RepoPrecteni, type VysledekKola, type Zabrani } from './faktury-precteni-davka.ts'
import type { KontextKontroly } from './faktury-precteni-kontrola.ts'
import { precistZnovuAI } from './faktury-precteni-znovu.ts'
import { fakturyFirmy, pristupKFakturamUlohy, type PristupKFakturam } from './faktury-pristup.ts'
import { STAV_CASTECNE, STAV_KE_KONTROLE, STAV_NEUHRAZENO, STAV_UHRAZENO } from './faktury-types.ts'

const KBELIK = 'faktury-prilohy'

type Otevrene = Extract<PristupKFakturam, { stav: 'ok' }>

function hodit(error: { message: string } | null, kde: string): void {
  if (error) throw new Error(`${kde}: ${error.message}`)
}

function repozitar(supabase: SupabaseClient, tenantId: string): RepoPrecteni {
  return {
    async zabrat(beh) {
      const { data, error } = await supabase.rpc('precteni_zabrat', { p_beh: beh })
      hodit(error, 'Čtení (zabrání)')
      const d = (data ?? {}) as { vysledek?: string; faktura?: string; soubor?: string; cekat_ms?: number; duvod?: string }
      if (d.vysledek === 'faktura' && typeof d.faktura === 'string' && typeof d.soubor === 'string') {
        return { vysledek: 'faktura', faktura: d.faktura, soubor: d.soubor } satisfies Zabrani
      }
      if (d.vysledek === 'cekat') return { vysledek: 'cekat', cekatMs: Math.max(1, Number(d.cekat_ms) || 1000) }
      return { vysledek: 'konec', duvod: typeof d.duvod === 'string' ? d.duvod : 'Čtení skončilo.' }
    },
    async stahnout(soubor) {
      if (!souborFirmy(tenantId, soubor)) return null
      const { data, error } = await supabase.storage.from(KBELIK).download(soubor)
      if (error) {
        const status = (error as unknown as { status?: number }).status
          ?? Number((error as unknown as { statusCode?: string | number }).statusCode)
        if (status === 404 || status === 400 || /not.?found/i.test(error.message)) return null
        throw new Error(`Úložiště: ${error.message}`)
      }
      return data ? new Uint8Array(await data.arrayBuffer()) : null
    },
    async rezervovat(beh, faktura, horniMikroUsd) {
      const { data, error } = await supabase.rpc('precteni_rezervovat', {
        p_beh: beh, p_faktura: faktura, p_horni_mikro_usd: horniMikroUsd,
      })
      hodit(error, 'Čtení (rezervace ceny)')
      return data === true
    },
    async zapsat(beh, faktura, vysledek) {
      const { error } = await supabase.rpc('precteni_zapsat', { p_beh: beh, p_faktura: faktura, p_vysledek: vysledek })
      hodit(error, 'Čtení (zápis výsledku)')
    },
    async zastavit(beh, duvod) {
      const { error } = await supabase.rpc('precteni_zastavit', { p_beh: beh, p_duvod: duvod })
      hodit(error, 'Čtení (zastavení)')
    },
  }
}

function kontextKontroly(p: Otevrene, icoFirmy: string | null, dnes: string): KontextKontroly {
  return {
    icoFirmy,
    dnes,
    // Stejný dotaz jako příjem (lib/faktury-prijem-sync.ts, uctyDodavatele).
    async uctyDodavatele(ico) {
      const { data, error } = await fakturyFirmy(p, 'ucet_dodavatele')
        .eq('dodavatel_ico', ico).in('stav', [STAV_KE_KONTROLE, STAV_UHRAZENO, STAV_CASTECNE, STAV_NEUHRAZENO])
        .not('duplicita', 'is', true).not('ucet_dodavatele', 'is', null).limit(1000)
      hodit(error, 'Faktury (účty dodavatele)')
      return ((data ?? []) as unknown as { ucet_dodavatele: string | null }[])
        .map((r) => r.ucet_dodavatele).filter((u): u is string => !!u)
    },
    // Sporné IČO jako app.dodavatel_ico_sporne: aspoň dva různé
    // normalizované názvy pod IČO (včetně právě přečteného). Jen poznámka.
    async sporneIco(ico, nazev) {
      const { data, error } = await fakturyFirmy(p, 'dodavatel').eq('dodavatel_ico', ico).limit(2000)
      hodit(error, 'Faktury (sporné IČO)')
      const nazvy = new Set<string | null>(((data ?? []) as unknown as { dodavatel: string | null }[])
        .map((r) => normalizovatNazevDodavatele(r.dodavatel)))
      nazvy.add(normalizovatNazevDodavatele(nazev))
      return nazvy.size >= 2
    },
  }
}

/**
 * Jedno kolo čtení běhu `beh` firmy `tenantId` (obojí ze serveru).
 * `konecMs` = kdy musí kolo skončit (limit stránky).
 */
export async function zpracovatKoloPrecteni(
  tenantId: string,
  beh: string,
  konecMs: number,
): Promise<VysledekKola | { stav: 'chyba'; duvod: string }> {
  const p = await pristupKFakturamUlohy(tenantId)
  if (p.stav !== 'ok') return { stav: 'chyba', duvod: 'Faktury pro tuto firmu nejsou otevřené.' }

  const [behDotaz, firmaDotaz] = await Promise.all([
    p.supabase.from('faktury_precteni_behy').select('id, stav').eq('id', beh).eq('tenant_id', tenantId).maybeSingle(),
    p.supabase.from('tenants').select('ico').eq('id', tenantId).maybeSingle(),
  ])
  if (behDotaz.error || firmaDotaz.error) return { stav: 'chyba', duvod: 'Čtení se nepodařilo načíst — zkuste to za chvíli.' }
  const radek = behDotaz.data as { id: string; stav: string } | null
  if (!radek) return { stav: 'chyba', duvod: 'Čtení se nenašlo.' }
  if (radek.stav !== 'bezi') return { stav: 'konec', duvod: 'Čtení už neběží.' }

  const icoFirmy = (firmaDotaz.data as { ico?: string | null } | null)?.ico ?? null
  try {
    return await zpracovatKolo(beh, {
      repo: repozitar(p.supabase, tenantId),
      ai: precistZnovuAI,
      kontrola: kontextKontroly(p, icoFirmy, denVPasmu(new Date())),
      ted: () => Date.now(),
      konecMs,
    })
  } catch (e) {
    // Text chyby databáze nebo úložiště do prohlížeče nejde — jen do logu.
    console.error('Nové přečtení faktur:', e instanceof Error ? e.message : e)
    return { stav: 'chyba', duvod: 'Kolo čtení se nepodařilo — zkuste pokračovat za chvíli.' }
  }
}
