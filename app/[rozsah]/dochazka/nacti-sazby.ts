import type { SupabaseClient } from "@supabase/supabase-js";

import { naSazbyJsou, VYCHOZI_SAZBY, type SazbyJsou } from "@/lib/sazby-mzdy";
import { DotazSelhal, sloupecNeexistuje } from "@/lib/supabase/dotaz";

/**
 * Přečte volbu firmy. Řádek nastavení chybět smí (výchozí), sloupec taky
 * (kód se nasazuje sám, migrace ručně — do `db push` platí výchozí).
 * JINÁ chyba se nezametá: tichá „hrubá“ u firmy v čistém by na kartě
 * spočítala z čisté ještě jednou čistou.
 */
export async function nactiSazbyJsou(
  supabase: Pick<SupabaseClient, "from">,
  tenantId: string,
): Promise<SazbyJsou> {
  const { data, error } = await supabase
    .from("tenant_settings")
    .select("sazby_jsou")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) {
    if (sloupecNeexistuje(error)) return VYCHOZI_SAZBY;
    throw new DotazSelhal("nastavení sazeb", error);
  }
  return naSazbyJsou((data as { sazby_jsou?: unknown } | null)?.sazby_jsou);
}
