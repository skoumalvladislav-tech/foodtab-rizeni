import 'server-only'

import { getServerSupabase } from '@/lib/supabase/server'
import { fakturyFirmy, pristupKFakturam } from '@/lib/faktury-pristup'
import { naFaktury, type RadekFaktury } from '@/lib/faktury-sloupce'
import { potrebujeKontrolu, stavDuplicity, type Faktura } from '@/lib/faktury-types'
import { doplnitRozhodnutiOznacenym } from '@/lib/faktury-duplicity-db'
import { jeVKorunach, SLOUPCE_NAVRHU_POZORNOSTI } from '@/lib/finance-parovani'
import { protistranaNeboUcet } from '@/lib/banka/ucet'
import { prazdnoPozornosti } from '@/lib/faktury-brana'
import { koruny } from '@/lib/mzdy'

/**
 * „Co vyžaduje pozornost" na Finance → Přehled — jen SKUTEČNÉ,
 * appkou už spočítané signály (žádná vymyšlená řádka jen aby seděl
 * počet se vzorem obrazovky):
 *
 *   1. Návrhy párování plateb s fakturami — uložené ve frontě
 *      (`platby_faktury` ve stavu 'navrzeno', Finance Fáze 0 krok 2),
 *      stejné jako Platby → Návrhy párování.
 *   2. Faktury, které potřebují ruční kontrolu (`potrebujeKontrolu`).
 *
 * Když appka Fakturám nedosáhne (`pristupKFakturam()` není ok, nebo
 * dotaz selže), vrátí prázdný seznam A VĚTU proč (`hlaska`) — ne
 * „Nic nevyžaduje pozornost", když se nic zjistit nedalo (kontrola
 * 19. 10.; Dnes a Platby to tak mají taky).
 *
 * Na pobočce (Finance po pobočkách, 13.–14. 10. 2026) prázdno: obě
 * položky stojí na fakturách, které pobočku nemají (oddělená databáze),
 * a spárování mění stav faktury celé firmy — patří do Plateb za celou
 * firmu. Dřív se tu na pobočce nabízelo párování s dodavatelem firemní
 * faktury (kontrola 14. 10.).
 */

export type PolozkaPozornosti = {
  klic: string
  typ: 'parovani' | 'faktura_kontrola'
  popis: string
  stredisko: string
  castkaHaleru: number
  stav: 'ceka' | 'nutne'
  akceHref: string
  akceText: string
}

/** PostgREST vrací nejvýš 1000 řádků na dotaz; aktivních faktur je víc (7.10.2026: 1872). */
const STRANKA = 1000
const MAX_STRANEK = 10

export async function nactiPolozkyKPozornosti(
  tenantId: string,
  rozsah: string,
  /** `faktury.read` — Finance stačí `finance.read`, data faktur ale ne. */
  vidiFaktury: boolean,
  /** Pobočka rozsahu (`pobockaFinanci`), `null` = celá firma. Na pobočce se nic nenačítá. */
  pobocka: string | null = null,
  limitTransakci = 60,
): Promise<{ polozky: PolozkaPozornosti[]; hlaska: string | null }> {
  if (!vidiFaktury || pobocka !== null) return { polozky: [], hlaska: null }
  const pristupFaktury = await pristupKFakturam(tenantId)
  if (pristupFaktury.stav !== 'ok') return { polozky: [], hlaska: prazdnoPozornosti(pristupFaktury) }
  const nenacteno = { polozky: [], hlaska: prazdnoPozornosti({ stav: 'chyba_dotazu' }) }

  const polozky: PolozkaPozornosti[] = []

  const faktury: Faktura[] = []
  try {
    for (let strana = 0; strana < MAX_STRANEK; strana++) {
      // Výčet obsahuje SLOUPCE_OTEVRENYCH (jedna definice duplicit, krok 7).
      const { data, error } = await fakturyFirmy(pristupFaktury,
        'id, supplier:dodavatel, invoice_number:cislo_faktury, variable_symbol:variabilni_symbol, castka_haleru, currency:mena, due_date:splatnost, issue_date:datum_vystaveni, needs_review:ke_kontrole, status:stav, is_duplicate:duplicita, is_archived:archivovano')
        .eq('archivovano', false)
        .order('id', { ascending: true })
        .range(strana * STRANKA, strana * STRANKA + STRANKA - 1)
      if (error) return nenacteno
      faktury.push(...naFaktury(data as unknown as RadekFaktury[]))
      if (!data || data.length < STRANKA) break
    }
  } catch {
    return nenacteno
  }

  // 1. Návrhy párování — ULOŽENÉ ve frontě (Finance Fáze 0, krok 2: hledá
  // je synchronizace banky a import výpisu, lib/finance-navrhy-parovani.ts).
  // Stejná data jako Platby → Návrhy párování, jeden řádek na platbu.
  {
    const supabase = await getServerSupabase()
    const { data: navrhyData, error: navrhyChyba } = await supabase.from('platby_faktury')
      .select('transakce_id, faktura')
      .eq('tenant_id', tenantId).eq('stav', 'navrzeno')
      .order('created_at', { ascending: false })
      .limit(limitTransakci * 3)
    if (navrhyChyba) return nenacteno
    const navrhy = (navrhyData ?? []) as { transakce_id: string; faktura: string | null }[]
    const fakturaPlatby = new Map<string, string | null>()
    for (const n of navrhy) if (!fakturaPlatby.has(n.transakce_id)) fakturaPlatby.set(n.transakce_id, n.faktura)

    if (fakturaPlatby.size > 0) {
      const { data: transakceData, error: transakceChyba } = await supabase
        .from('transakce')
        .select(SLOUPCE_NAVRHU_POZORNOSTI)
        .eq('tenant_id', tenantId)
        .in('id', [...fakturaPlatby.keys()].slice(0, limitTransakci))
      if (transakceChyba) return nenacteno

      type RadekTransakce = {
        id: string
        castka_haleru: number
        datum: string
        protistrana: string | null
        protiucet: string | null
        vs: string
        platebni_ucty: { branch_id: string | null; nazev: string } | { branch_id: string | null; nazev: string }[] | null
      }
      const dodavatele = new Map(faktury.map((f) => [f.id, f.supplier]))

      for (const t of (transakceData ?? []) as RadekTransakce[]) {
        // Protistrana = jméno, jinak číslo účtu — stejně jako v Platbách
        // (do kroku 1 stálo číslo účtu přímo v protistraně).
        const protistrana = protistranaNeboUcet(t.protistrana, t.protiucet)
        const fakturaId = fakturaPlatby.get(t.id) ?? null
        const ucet = Array.isArray(t.platebni_ucty) ? t.platebni_ucty[0] : t.platebni_ucty
        polozky.push({
          klic: `parovani-${t.id}`,
          typ: 'parovani',
          popis: `Platba ${koruny(t.castka_haleru)} (${protistrana || '—'}) ↔ faktura ${(fakturaId && dodavatele.get(fakturaId)) || '—'}`,
          stredisko: ucet?.nazev ?? '—',
          castkaHaleru: t.castka_haleru,
          stav: 'ceka',
          akceHref: `/${rozsah}/finance/platby/navrhy`,
          akceText: 'Zkontrolovat návrh',
        })
      }
    }
  }

  // 2. Faktury, u kterých si zpracování nebylo jisté — jeden souhrnný řádek,
  // ne stovky stejných (v provozu jich čeká přes 500). (Možné) duplicity
  // ne — mají vlastní řádek níž (jedna definice, lib/faktury-types.ts).
  const keKontrole = faktury.filter((f) => potrebujeKontrolu(f) && stavDuplicity(f) === null)
  if (keKontrole.length > 0) {
    // Součet jen faktur v Kč (sloupec je v Kč) — cizí měnu jen vyjmenovat.
    const vCiziMene = keKontrole.filter((f) => !jeVKorunach(f.currency)).length
    polozky.push({
      klic: 'faktury-ke-kontrole',
      typ: 'faktura_kontrola',
      popis: (keKontrole.length === 1
        ? `Faktura ${keKontrole[0].supplier || '—'} (${keKontrole[0].invoice_number ?? 'bez čísla'}) vyžaduje ruční kontrolu`
        : `${keKontrole.length} faktur vyžaduje ruční kontrolu`)
        + (vCiziMene > 0 ? ` (${vCiziMene} v cizí měně, částka bez nich)` : ''),
      stredisko: '—',
      castkaHaleru: keKontrole.filter((f) => jeVKorunach(f.currency)).reduce((soucet, f) => soucet + (f.castka_haleru ?? 0), 0),
      stav: 'nutne',
      akceHref: `/${rozsah}/finance/faktury/seznam?kontrola=1`,
      akceText: 'Zkontrolovat',
    })
  }

  // 3. Možné duplicity čekající na rozhodnutí (krok 7) — „je" už rozhodnuté
  // nejsou; rozhodnutí se čte zvlášť (bez migrace jsou označené „možná").
  const mozne = (await doplnitRozhodnutiOznacenym(pristupFaktury, faktury.filter((f) => stavDuplicity(f) !== null)))
    .filter((f) => stavDuplicity(f) === 'mozna')
  if (mozne.length > 0) {
    const vCiziMene = mozne.filter((f) => !jeVKorunach(f.currency)).length
    polozky.push({
      klic: 'faktury-mozne-duplicity',
      typ: 'faktura_kontrola',
      popis: `${mozne.length === 1 ? '1 možná duplicita faktury čeká' : `${mozne.length} možných duplicit faktur čeká`} na rozhodnutí`
        + (vCiziMene > 0 ? ` (${vCiziMene} v cizí měně, částka bez nich)` : ''),
      stredisko: '—',
      castkaHaleru: mozne.filter((f) => jeVKorunach(f.currency)).reduce((soucet, f) => soucet + (f.castka_haleru ?? 0), 0),
      stav: 'nutne',
      akceHref: `/${rozsah}/finance/faktury/duplicity`,
      akceText: 'Rozhodnout',
    })
  }

  return { polozky, hlaska: null }
}
