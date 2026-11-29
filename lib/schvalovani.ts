import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Právo „Schvalovat nákupy a platby" (finance.approve) — Finance Fáze 0,
 * krok 4, migrace 20261122100000_pravo_schvalovat_platby.sql.
 *
 * Rozhoduje JEN databáze (`app.smi_schvalit`): majitel vždy, jinak právo
 * + volitelný limit v haléřích (jen pro Kč se známou částkou) + volitelné
 * omezení na pobočky. Appka se ptá pod PŘIHLÁŠENÝM, aby tlačítko, které
 * by databáze stejně odmítla, bylo zamčené s vysvětlením. Při jakékoli
 * nejistotě (chyba dotazu, jiný tvar odpovědi) = NE.
 */

export const PRAVO_SCHVALOVAT = 'finance.approve'
export const NAZEV_PRAVA_SCHVALOVAT = 'Schvalovat nákupy a platby'

/** Proč je tlačítko zamčené — stejná věta všude, kde se schvaluje nebo platí. */
export const PROC_NESMI_SCHVALIT =
  `Na tuhle částku nemáte právo „${NAZEV_PRAVA_SCHVALOVAT}" — chybí vám, je nad váš limit, ` +
  'je v jiné měně než Kč (s limitem jen Kč) nebo platba patří pobočce, na kterou schvalovat nesmíte. ' +
  'Právo a limit přiděluje majitel v Lidech.'

/**
 * Ruční úhrada, započtení dobropisu, jejich zrušení a „Vrátit mezi
 * neuhrazené" (app.smi_rucne_uhradit): faktura pobočku nemá a částku
 * ručně zapsané úhrady nejde svázat s limitem, takže jen schvalovatel
 * bez limitu za celou firmu — ROZHODNOUT (otázka 162).
 */
export const PROC_NESMI_RUCNE =
  `Ruční úhradu, započtení i vrácení mezi neuhrazené smí jen ten, kdo má právo „${NAZEV_PRAVA_SCHVALOVAT}“ bez limitu a za celou firmu.`

/**
 * Schválené stavy faktury — stejný seznam jako v migraci (spoušť
 * trg_faktury_hlida_uhradu, schvalit_fakturu, obnovit_fakturu_z_archivu).
 * Do nich (a z archivu zpět mezi ně) fakturu posune jen schválení.
 */
export const STAVY_SCHVALENE: readonly string[] = ['Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno', 'Uhrazeno']

/** Proč nejde obnovit archivovanou schválenou fakturu (obnovou se vrací k úhradě). */
export const PROC_NESMI_OBNOVIT =
  `Archivovaná faktura je schválená k úhradě — obnovou se k úhradě vrací. Obnoví ji jen ten, kdo má právo „${NAZEV_PRAVA_SCHVALOVAT}“ na její částku.`

/**
 * Hláška, když databáze odmítne přesun platebního účtu mezi pobočkami
 * kvůli schvalování (spoušť trg_platebni_ucty_hlida_presun_schvalovani):
 * účet s platbami nebo s živým připojením banky přesune jen majitel (nebo
 * schvalovatel bez limitu za celou firmu) a schvalovatel omezený na
 * pobočky nepřesune žádný.
 * Jiná chyba → null (rozhodne obecná hláška úpravy účtu).
 */
export function hlaskaPresunuUctu(chyba: { code?: string | null; message?: string | null } | null | undefined): string | null {
  if (chyba?.code !== '42501') return null
  const zprava = chyba.message ?? ''
  if (/jen na vybraných pobočkách/.test(zprava)) {
    return 'Platby schvalujete jen na vybraných pobočkách, proto platební účty mezi pobočkami nepřesouváte — účet přesune majitel.'
  }
  if (/Účet už má platby/.test(zprava)) {
    return `Účet už má platby nebo na něj míří připojení banky — přesunem by se změnilo, které pobočce platby patří a kdo je smí schvalovat. Přesune ho majitel nebo ten, kdo má právo „${NAZEV_PRAVA_SCHVALOVAT}“ bez limitu a za celou firmu.`
  }
  return null
}

/**
 * Hláška, když databáze odmítne založit připojení banky kvůli
 * schvalování (spoušť trg_schvalovani_cil_pripojeni): kdo schvaluje
 * platby jen na vybraných pobočkách, banku nepřipojuje — rozhodoval by
 * sám, které pobočce platby z banky patří. Jiná chyba → null (rozhodne
 * obecná hláška založení připojení).
 */
export function hlaskaPripojeniBanky(chyba: { code?: string | null; message?: string | null } | null | undefined): string | null {
  if (chyba?.code !== '42501') return null
  if (/banku k platebnímu účtu nepřipojuje/.test(chyba.message ?? '')) {
    return 'Platby schvalujete jen na vybraných pobočkách, proto banku k platebnímu účtu nepřipojujete — rozhodovali byste sami, které pobočce platby z banky patří. Banku připojí majitel.'
  }
  return null
}

export type PolozkaKeSchvaleni = {
  /** Částka v haléřích (u faktury v její měně); null/0 = neznámá → jen bez limitu. */
  castkaHaleru: number | null
  /** Měna; prázdná = Kč. null = neznámá → jen bez limitu. */
  mena: string | null
  /** Pobočka účtu platby; faktura pobočku nemá → null. */
  pobockaId: string | null
}

/** Smí přihlášený schválit každou z položek? Stejné pořadí jako vstup. */
export async function smiSchvalitVice(
  supabase: SupabaseClient,
  tenantId: string,
  polozky: PolozkaKeSchvaleni[],
): Promise<boolean[]> {
  if (polozky.length === 0) return []
  const ne = polozky.map(() => false)
  try {
    const { data, error } = await supabase.rpc('smi_schvalit_vice', {
      p_tenant: tenantId,
      p_castky: polozky.map((p) => (p.castkaHaleru === null || p.castkaHaleru === 0 ? null : Math.trunc(p.castkaHaleru))),
      p_meny: polozky.map((p) => (p.mena === null ? null : p.mena.trim() === '' ? 'CZK' : p.mena.trim().toUpperCase())),
      p_pobocky: polozky.map((p) => p.pobockaId),
    })
    if (error || !Array.isArray(data) || data.length !== polozky.length) return ne
    return data.map((x) => x === true)
  } catch {
    return ne
  }
}

/** Smí přihlášený schválit tuhle jednu položku? */
export async function smiSchvalit(supabase: SupabaseClient, tenantId: string, polozka: PolozkaKeSchvaleni): Promise<boolean> {
  const [ano] = await smiSchvalitVice(supabase, tenantId, [polozka])
  return ano === true
}

/**
 * Smí přihlášený právo „Schvalovat nákupy a platby" přidělovat a nastavovat
 * limity? Jen majitel nebo ten, kdo sám schvaluje bez limitu a bez omezení
 * na pobočky (`app.smi_udelit_schvalovani`).
 */
export async function smiUdelitSchvalovani(supabase: SupabaseClient, tenantId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('smi_udelit_schvalovani', { p_tenant: tenantId })
    return !error && data === true
  } catch {
    return false
  }
}

export type LimitSchvalovani = { limit_haleru: number | null; jen_pobocky: boolean; pobocky: string[] }

/**
 * Limity firmy po lidech a zařazeních. Čte je jen ten, kdo má
 * settings.manage za celou firmu (RLS) — volat jen tomu, kdo smí
 * schvalování udělovat. Při chybě null (obrazovka limit neukáže).
 */
export async function nactiLimitySchvalovani(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<{ lidi: Map<string, LimitSchvalovani>; zarazeni: Map<string, LimitSchvalovani> } | null> {
  try {
    const [limity, pobocky] = await Promise.all([
      supabase.from('schvalovaci_limity').select('id, employee_id, position_id, limit_haleru, jen_pobocky').eq('tenant_id', tenantId),
      supabase.from('schvalovaci_limity_pobocky').select('limit_id, branch_id').eq('tenant_id', tenantId),
    ])
    if (limity.error || pobocky.error) return null
    const podleLimitu = new Map<string, string[]>()
    for (const p of (pobocky.data ?? []) as { limit_id: string; branch_id: string }[]) {
      podleLimitu.set(p.limit_id, [...(podleLimitu.get(p.limit_id) ?? []), p.branch_id])
    }
    const lidi = new Map<string, LimitSchvalovani>()
    const zarazeni = new Map<string, LimitSchvalovani>()
    for (const r of (limity.data ?? []) as { id: string; employee_id: string | null; position_id: string | null; limit_haleru: number | null; jen_pobocky: boolean }[]) {
      const radek = { limit_haleru: r.limit_haleru === null ? null : Number(r.limit_haleru), jen_pobocky: r.jen_pobocky, pobocky: podleLimitu.get(r.id) ?? [] }
      if (r.employee_id) lidi.set(r.employee_id, radek)
      else if (r.position_id) zarazeni.set(r.position_id, radek)
    }
    return { lidi, zarazeni }
  } catch {
    return null
  }
}

/**
 * Popis platného limitu pro lidi („do 5000 Kč, jen Pobočka A").
 * Bez řádku = bez limitu, všechny pobočky.
 */
export function popisLimitu(r: LimitSchvalovani | null | undefined, pobocky: { id: string; name: string }[]): string {
  if (!r) return 'bez limitu, všechny pobočky'
  const castka = r.limit_haleru === null ? 'bez limitu' : `do ${limitDoPole(r.limit_haleru)} Kč`
  const nazev = (b: string) => pobocky.find((p) => p.id === b)?.name ?? 'pobočka mimo váš dosah'
  const kde = r.jen_pobocky ? `jen ${r.pobocky.map(nazev).join(', ') || 'žádná pobočka'}` : 'všechny pobočky'
  return `${castka}, ${kde}`
}

/** Haléře → „12 345,67" pro pole formuláře limitu (bez měny). */
export function limitDoPole(haleru: number | null): string {
  if (haleru === null) return ''
  const kc = Math.trunc(haleru / 100)
  const hal = Math.abs(haleru % 100)
  return hal === 0 ? String(kc) : `${kc},${String(hal).padStart(2, '0')}`
}
