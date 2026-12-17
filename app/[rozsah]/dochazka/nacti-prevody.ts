import type { SupabaseClient } from "@supabase/supabase-js";

import { DotazSelhal, funkceNeexistuje } from "@/lib/supabase/dotaz";
import { naPrevody, type PrevodZaloh } from "@/lib/zalohy-odpis";

/**
 * Převod záloh z dřívějška po lidech (13. 12. 2026, `public.prevody_zaloh`,
 * migrace 20261211100000, otázka 324) — pro Výdělky a osobní kartu.
 *
 * Kdo v mapě není, převod nemá. Před nasazením migrace funkce chybí:
 * pak prázdná mapa a obrazovky počítají jako do 13. 12. (kód se nasazuje
 * sám, migrace ručně). JINÁ chyba se nezametá — tiše chybějící převod by
 * vypadal jako „nic nedluží“ a výplata by vyšla vyšší.
 */
export async function nactiPrevody(
  supabase: Pick<SupabaseClient, "rpc">,
  parametry: { tenantId: string; mesic: string; branchId?: string | null; employeeId?: string | null },
): Promise<Map<string, PrevodZaloh>> {
  const { data, error } = await supabase.rpc("prevody_zaloh", {
    p_tenant: parametry.tenantId,
    p_mesic: parametry.mesic,
    p_branch: parametry.branchId ?? null,
    p_employee: parametry.employeeId ?? null,
  });
  if (error) {
    if (funkceNeexistuje(error)) return new Map();
    throw new DotazSelhal("převody záloh", error);
  }
  return naPrevody(data);
}
