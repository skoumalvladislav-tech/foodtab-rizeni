import Link from "next/link";
import { redirect } from "next/navigation";

import { datumACasSRokemVPasmu } from "@/lib/cas";
import { getCurrentTenantId, zkusPristup } from "@/lib/firma";
import { adresaLidi, rozdelitLidi } from "@/lib/lide-archiv";
import { seznam } from "@/lib/supabase/dotaz";
import { getServerSupabase } from "@/lib/supabase/server";
import { kratkyUvazek } from "@/lib/uvazky";
import Sdeleni from "@/app/sdeleni";
import ZnackaOsoby from "@/app/znacka-osoby";
import Ikona from "../../../ikona";
import Nadpis from "../../../nadpis";
import { obnovitZamestnance } from "../akce";
import ObnovitZamestnance from "../obnoveni";

export const dynamic = "force-dynamic";

type VArchivu = {
  id: string;
  full_name: string;
  position_id: string | null;
  branch_id: string | null;
  user_id: string | null;
  employment_type: string;
  color: string | null;
  deleted_at: string | null;
  je_majitel: boolean;
};

/**
 * Nastavení → Lidé → Archiv (2. 12. 2026).
 *
 * Kdo z Lidí odešel. Zadání majitele: „při vymazání zaměstnance … se
 * člověk odebral i ze seznamu lidé, přesunul bych ho do archivu".
 *
 * Archiv je `employees.deleted_at` — žádný nový stav, žádný výmaz.
 * Docházka, směny, výdělky, zálohy i upozornění na záznamu visí dál,
 * odsud se jen ukazují a člověk jde vrátit zpět (`obnovitZamestnance`,
 * se stropem `app.smi_pridelit_zamestnance` ve spoušti).
 *
 * PRÁVO: `people.manage` v rozsahu z adresy — TOTÉŽ jako Lidé. Ověřuje
 * se tady, prvním krokem, ne v layoutu (layout stránku nechrání, RSC
 * payload jde i bez něj). Druhá linie je RLS na `employees`: kdo spravuje
 * jen pobočku, uvidí jen její lidi.
 */
export default async function ArchivLidi({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>;
  searchParams: Promise<{ chyba?: string; text?: string }>;
}) {
  const { rozsah } = await params;
  const { chyba, text: textChyby } = await searchParams;

  const tenantId = await getCurrentTenantId();
  if (!tenantId) {
    return (
      <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">
        Požádejte o pozvánku někoho, kdo firmu ve Foodtabu spravuje.
      </Sdeleni>
    );
  }

  const pristup = await zkusPristup(tenantId, "people.manage", rozsah);
  if (pristup.stav === "neprihlasen") redirect("/prihlaseni");
  if (pristup.stav === "odepren") {
    return (
      <Sdeleni nadpis="Sem nemáte přístup">
        Archiv lidí je otevřený jen oprávněním s právem <code>people.manage</code>.
      </Sdeleni>
    );
  }

  const { ctx } = pristup;
  const supabase = await getServerSupabase();

  /*
    Všechny záznamy a rozdělení v kódu, ne `.not('deleted_at', 'is', null)`
    v dotazu: o tom, kdo je v Archivu, rozhoduje jedna funkce pro Lidi
    i Archiv (`rozdelitLidi`). Dva filtry, každý jinde, by se jednou
    rozešly a člověk by byl v obou seznamech, nebo v žádném.
  */
  const vsichni = await seznam<VArchivu>(
    "zaměstnanci firmy (archiv)",
    supabase
      .from("employees")
      .select("id, full_name, position_id, branch_id, user_id, employment_type, color, deleted_at, je_majitel")
      .eq("tenant_id", tenantId)
      .order("full_name"),
  );
  const { archiv } = rozdelitLidi(vsichni);

  const pozice = await seznam<{ id: string; label: string }>(
    "pozice firmy",
    supabase.from("positions").select("id, label").eq("tenant_id", tenantId),
  );
  const nazevPozice = new Map(pozice.map((p) => [p.id, p.label]));
  const nazevPobocky = new Map(ctx.branches.map((b) => [b.id, b.name]));

  /*
    Odkaz na Docházku po dnech tu schválně NENÍ. `dochazka_clovek`
    (20260927110000) i `app.worked_minutes` vracejí jen živé záznamy,
    takže by vedl na „Takový člověk tu není". Jestli má člověk v Archivu
    zůstat v Docházce po dnech a ve Výdělcích za měsíce, kdy pracoval,
    je otázka 321 — mění se tím výpočet mezd, ne obrazovka.
  */
  const zona = ctx.tenant.timezone;

  return (
    <>
      <Nadpis
        oci="Nastavení · Lidé"
        popis="Lidé, kteří z firmy odešli. Do firmy nevidí a v Lidech nejsou. Nic se nesmazalo — záznamy docházky, směn a záloh zůstávají a s vrácením se člověk ukáže zase všude. Přehled Výdělky je dnes nepočítá ani za minulé měsíce."
        vpravo={
          <Link href={adresaLidi(rozsah)} className="ft-tl ft-tl-vedlejsi">
            <Ikona klic="zpet" /> Zpět do Lidí
          </Link>
        }
      >
        Archiv
      </Nadpis>

      {chyba ? (
        <p className="hlaska-chyba">
          {chyba === "obnoveni-neprovedeno"
            ? "Vrátit se to nepovedlo — na tohohle člověka nemáte právo, nebo už v Lidech je."
            : "Vrátit se to nepovedlo."}
          {/* Strop app.smi_pridelit_zamestnance: text z databáze řekne, čí práva by se vracela. */}
          {textChyby ? ` (${textChyby})` : ""}
        </p>
      ) : null}

      {archiv.length === 0 ? (
        <section className="ds-plocha" style={{ marginTop: "16px" }}>
          <p style={{ margin: 0, color: "var(--muted)" }}>
            Archiv je prázdný. Kdo z Lidí odejde, přesuňte ho v Lidech
            přes nabídku řádku (••• → Do archivu) — objeví se tady.
          </p>
        </section>
      ) : (
        <div style={{ overflowX: "auto", marginTop: "24px" }}>
          <table style={tabulka}>
            <thead>
              <tr style={headRow}>
                <th style={th}>Jméno</th>
                <th style={th}>Zařazení</th>
                <th style={th}>Pobočka</th>
                <th style={th}>Typ</th>
                <th style={th}>Účet</th>
                <th style={th}>V archivu od</th>
                <th style={th}>Akce</th>
              </tr>
            </thead>
            <tbody>
              {archiv.map((z) => (
                <tr key={z.id} data-archiv={z.id} style={tr}>
                  <td style={td}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                      <ZnackaOsoby barva={z.color} />
                      {z.full_name}
                    </span>
                  </td>
                  <td style={td}>
                    {z.je_majitel
                      ? "Majitel"
                      : z.position_id
                        ? nazevPozice.get(z.position_id) ?? "—"
                        : "—"}
                  </td>
                  <td style={td}>
                    {z.branch_id ? nazevPobocky.get(z.branch_id) ?? "—" : "Firemní"}
                  </td>
                  <td style={td}>{kratkyUvazek(z.employment_type)}</td>
                  <td style={td}>{z.user_id ? "Ano (přístup pozastavený)" : "Ne"}</td>
                  <td style={{ ...td, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    {z.deleted_at ? datumACasSRokemVPasmu(z.deleted_at, zona) : "—"}
                  </td>
                  <td style={{ ...td, textAlign: "right" }}>
                    <ObnovitZamestnance
                      akce={obnovitZamestnance}
                      id={z.id}
                      rozsah={rozsah}
                      jmeno={z.full_name}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/* --- Styly (stejné jako tabulka v Lidech) --- */

const tabulka = {
  width: "100%",
  borderCollapse: "collapse" as const,
  fontSize: "14px",
} as const;

const headRow = {
  background: "var(--sunken)",
  borderBottom: "1px solid var(--line)",
} as const;

const th = {
  padding: "10px 12px",
  textAlign: "left" as const,
  fontSize: "11px",
  fontWeight: "600",
  color: "var(--muted)",
  textTransform: "uppercase" as const,
  letterSpacing: ".06em",
} as const;

const tr = {
  borderBottom: "1px solid var(--line)",
} as const;

const td = {
  padding: "14px 12px",
} as const;
