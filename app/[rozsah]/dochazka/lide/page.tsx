import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { getContext, getUser, hasAccess } from "@/lib/authz";
import { roztriditOtevrene, rozpetiOtevrenych, type OtevrenyPrichod } from "@/lib/dochazka-lide";
import { bezpecnyRozsah, getCurrentTenantId } from "@/lib/firma";
import { lideProPobocku } from "@/lib/lide-pobocky";
import { posunDatum, provozniDen } from "@/lib/provozni-den";
import { DotazSelhal, funkceNeexistuje } from "@/lib/supabase/dotaz";
import { getServerSupabase } from "@/lib/supabase/server";
import { denCesky } from "@/lib/upozorneni-text";
import { platnyMesic, posunMesic } from "@/lib/useky-dochazky";
import Sdeleni from "@/app/sdeleni";
import Nadpis from "../../nadpis";
import PanelNedokoncene from "../panel-nedokoncene";
import PanelRucni from "../panel-rucni";
import { nactiPrehledDne } from "../prehled/nacti";
import PrehledDochazky from "../prehled/prehled";
import DochazkaZalozky from "../zalozky";
import zalozkyDochazky from "../zalozky-prava";
import { NejistePrichody, PoLidech, TedVPraci, type ClovekPoLidech } from "./po-lidech";

export const dynamic = "force-dynamic";

/** Okamžik „teď“. Zvlášť, aby se `Date.now()` nevolalo uvnitř těla komponenty. */
const terazMs = () => Date.now();

/**
 * Zaměstnanci → Docházka (29. 11. 2026).
 *
 * Zadání majitele: „rozdělit to na zaměstnance a na sebe … u zaměstnanců
 * přehled po jednotlivých lidech a jejich docházka, včetně neukončené“.
 * Do 29. 11. bylo tohle všechno na `/dochazka` pod vlastní píchačkou;
 * `/dochazka` je teď Moje docházka (docs/dochazka-menu-navrh.md, oddíl 2).
 *
 *   NA POBOČCE   živý přehled dne (kdo je v práci, kdo nepřišel, boční
 *                panel člověka se stornem), neukončené příchody za 30 dní
 *                s „Doplnit odchod“, ruční zápis za druhé, po lidech
 *   NA FIRMĚ     teď v práci a neukončené za všechny pobočky (to do
 *                29. 11. na firmě chybělo úplně), po lidech
 *
 * PRÁVO: `attendance.read` v rozsahu z adresy. Ruční zápis navíc
 * `attendance.manage`. Kdo docházku lidí nečte, ale má Výdělky nebo
 * Zálohy, je přesměrován tam (položka menu Zaměstnanci se kreslí
 * i jemu). Druhá linie je v databázi: `nedokoncena_dochazka`,
 * `dochazka_po_lidech` i přehled dne filtrují podle práv na pobočce
 * záznamu.
 *
 * Provozní den se nepočítá v kódu, ptá se na něj databáze. Docházka
 * nikdy do jazykového modelu (pravidlo 8).
 */
export default async function ZamestnanciDochazka({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>;
  searchParams: Promise<{
    /** Ruční zápis: druh chyby a hláška z databáze (beze změny). */
    chyba?: string;
    text?: string;
    zapsano?: string;
    /** „Doplnit odchod“: zaměstnanec a provozní den. */
    doplnit?: string;
    den?: string;
    /** Zaměstnanec, jehož panel se v živém přehledu otevře rovnou (odkaz z Rozpisu). */
    osoba?: string;
    /** Výsledek storna z bočního panelu: 'ok' nebo 'chyba' (hláška v `text`). */
    storno?: string;
    /** Měsíc seznamu Po lidech, RRRR-MM. */
    mesic?: string;
  }>;
}) {
  const { rozsah } = await params;
  const sp = await searchParams;

  /* --- 1. KONTROLA PŘÍSTUPU ------------------------------------- */

  const user = await getUser();
  if (!user) redirect("/prihlaseni");

  const tenantId = await getCurrentTenantId();
  if (!tenantId) {
    return (
      <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">
        Požádejte o pozvánku někoho, kdo firmu ve Foodtabu spravuje.
      </Sdeleni>
    );
  }

  const ctx = await getContext(tenantId);
  if (!ctx) {
    return (
      <Sdeleni nadpis="Firmu se nepodařilo načíst">
        Zkuste to prosím za chvíli znovu.
      </Sdeleni>
    );
  }

  const scope = bezpecnyRozsah(ctx, rozsah);
  if (!scope) {
    return (
      <Sdeleni nadpis="Sem nemáte přístup">
        Tahle část Foodtabu vám není otevřená. Pokud si myslíte, že by
        měla být, řekněte si správci firmy o úpravu oprávnění.
      </Sdeleni>
    );
  }

  const viditelne = await zalozkyDochazky(tenantId, scope.branchId);

  if (!viditelne.includes("lide")) {
    /*
      Docházku lidí v tomhle rozsahu nečte. Položka Zaměstnanci se mu
      v menu kreslí kvůli Výdělkům nebo Zálohám — tam ho pošli. Do adresy
      jde slug OVĚŘENÉHO rozsahu.
    */
    if (viditelne.includes("vydelky")) redirect(`/${scope.branchSlug}/dochazka/vydelky`);
    if (viditelne.includes("zalohy")) redirect(`/${scope.branchSlug}/dochazka/zalohy`);

    // Na celé firmě bez práva za firmu: pobočky, kde docházku číst smí.
    const pobocky =
      scope.level === "tenant"
        ? (
            await Promise.all(
              ctx.branches.map(async (b) =>
                (await hasAccess(tenantId, "attendance.read", b.id)) ? b : null,
              ),
            )
          ).filter((b): b is (typeof ctx.branches)[number] => b !== null)
        : [];
    if (pobocky.length === 1) redirect(`/${pobocky[0].slug}/dochazka/lide`);

    return (
      <Sdeleni nadpis="Na docházku ostatních nemáte oprávnění">
        {pobocky.length > 1 ? (
          <>
            Docházku lidí vidíte jen na pobočkách:{" "}
            {pobocky.map((b, i) => (
              <span key={b.id}>
                {i > 0 ? ", " : ""}
                <Link href={`/${b.slug}/dochazka/lide`}>{b.name}</Link>
              </span>
            ))}
            .
          </>
        ) : (
          <>
            Docházku ostatních vidí jen ten, kdo docházku čte nebo spravuje
            (<code>attendance.read</code>). Svoji vlastní najdete v{" "}
            <Link href={`/${scope.branchSlug}/dochazka`}>Moje docházka</Link>.
          </>
        )}
      </Sdeleni>
    );
  }

  const smiZapsatRucne = await hasAccess(tenantId, "attendance.manage", scope.branchId);

  /* --- 2. NAČTENÍ DAT ------------------------------------------- */

  const supabase = await getServerSupabase();
  const nazvyPobocek = new Map(ctx.branches.map((b) => [b.id, b.name]));

  // Vlastní zaměstnanecký záznam — jen kvůli tomu, že vlastní příchod
  // v bočním panelu stornuje jen majitel (otázka 25).
  const { data: zaznamy, error: chybaZaznamy } = await supabase
    .from("employees")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .limit(1);
  if (chybaZaznamy) throw new DotazSelhal("zaměstnanci", chybaZaznamy);
  const mojeId = (zaznamy?.[0] as { id: string } | undefined)?.id ?? null;

  /*
    Dnešní provozní den. Na pobočce její. Na firmě každé pobočky zvlášť:
    otevřený příchod je „teď v práci“, nebo „neukončený“, podle dne
    POBOČKY ZÁZNAMU (lib/dochazka-lide.ts), ne podle jednoho dne pro
    všechny (pravidlo 11).
  */
  const dnesPoPobocce = new Map<string, string | null>(
    await Promise.all(
      (scope.branchId ? ctx.branches.filter((b) => b.id === scope.branchId) : ctx.branches).map(
        async (b) => [b.id, await provozniDen(b.id)] as const,
      ),
    ),
  );
  const dnes = scope.branchId ? (dnesPoPobocce.get(scope.branchId) ?? null) : null;

  /* --- 2a. NA POBOČCE: živý přehled, neukončené, ruční zápis ---- */

  let prehled: ReactNode = null;
  let nedokoncene: OtevrenyPrichod[] = [];
  let rucni: ReactNode = null;

  if (scope.branchId && dnes) {
    const branchId = scope.branchId;
    const pobocka = ctx.branches.find((b) => b.id === branchId);

    // Má pobočka tablet? Nenasazená migrace = tvrdí se, že ano (jako dřív).
    let kioskAktivni = true;
    const { data: kioskZ, error: kioskChyba } = await supabase.rpc("pobocka_ma_kiosek", {
      p_tenant: tenantId,
      p_branch: branchId,
    });
    if (kioskChyba && !funkceNeexistuje(kioskChyba)) throw new DotazSelhal("zařízení pobočky", kioskChyba);
    if (!kioskChyba) kioskAktivni = kioskZ === true;

    const [data, smiZarizeni] = await Promise.all([
      nactiPrehledDne({
        supabase,
        tenantId,
        branchId,
        den: dnes,
        zona: pobocka?.timezone,
        pobocky: nazvyPobocek,
        ted: terazMs(),
      }),
      hasAccess(tenantId, "settings.manage", branchId),
    ]);

    /*
      Storno příchodu píchnutého omylem v bočním panelu (27. 9.). Kreslí
      se jen u otevřeného příchodu na TÉHLE pobočce tomu, kdo tu docházku
      spravuje, a u vlastního jen majiteli. Rozhoduje stornovat_usek_dochazky.
    */
    const sprava = {
      spravovane: smiZapsatRucne ? [branchId] : [],
      jeMajitel: ctx.jeMajitel,
      vlastniId: mojeId,
      hlaskaStorna:
        sp.storno === "ok"
          ? ({ druh: "ok" } as const)
          : sp.storno === "chyba"
            ? ({ druh: "chyba", text: sp.text?.trim() || "Storno se nepovedlo." } as const)
            : null,
    };

    prehled = (
      <PrehledDochazky
        data={data}
        denPopis={denCesky(dnes)}
        den={dnes}
        rozsah={rozsah}
        kiosek={{ aktivni: kioskAktivni, odkaz: smiZarizeni ? `/${rozsah}/nastaveni/zarizeni` : null }}
        vybranaZUrl={sp.osoba ?? null}
        zalozky={<DochazkaZalozky rozsah={rozsah} aktivni="lide" viditelne={viditelne} mesic={platnyMesic(sp.mesic)} />}
        sprava={sprava}
      />
    );

    /*
      Neukončené: za posledních třicet dní DO VČEREJŠKA. Otevřený příchod
      v dnešním provozním dni není zapomenutý odchod, ale člověk v práci —
      ten je v přehledu výš.
    */
    const { data: otevrene, error: chybaOtevrene } = await supabase.rpc("nedokoncena_dochazka", {
      p_tenant: tenantId,
      p_od: posunDatum(dnes, -30),
      p_do: posunDatum(dnes, -1),
      p_branch: branchId,
    });
    if (chybaOtevrene && !funkceNeexistuje(chybaOtevrene)) {
      throw new DotazSelhal("nedokončená docházka", chybaOtevrene);
    }
    nedokoncene = (otevrene ?? []) as OtevrenyPrichod[];

    /*
      Ruční zápis za druhé. Lidé do výběru: kdo na pobočku patří PLUS kdo
      tu má směnu týden zpátky a týden dopředu (lide_pro_pobocku).
      Prázdná nabídka = formulář, do kterého nejde nic vybrat — radši
      nekreslit nic.
    */
    if (smiZapsatRucne) {
      const doVyberu = await lideProPobocku(tenantId, branchId, dnes);

      // „Doplnit odchod“: člověk se bere z nedokončených, které databáze
      // vrátila TOMUHLE uživateli, ne z parametru. Cizí id nedostane nic.
      const z =
        sp.doplnit && sp.den
          ? nedokoncene.find((r) => r.employee_id === sp.doplnit && r.business_date === sp.den)
          : undefined;
      const predvyplnit = z
        ? { zamestnanec: z.employee_id, den: z.business_date, jmeno: z.jmeno, pobocka: z.branch_id }
        : null;

      // Pobočky, na kterých docházku spravovat smí (zadání přechodu mezi
      // pobočkami, oddíl 3: odchod jinde, než přišel).
      const pobockyProRucni = (
        await Promise.all(
          ctx.branches.map(async (b) =>
            (await hasAccess(tenantId, "attendance.manage", b.id)) ? { id: b.id, nazev: b.name } : null,
          ),
        )
      ).filter((b): b is { id: string; nazev: string } => b !== null);

      rucni =
        doVyberu.length > 0 ? (
          <PanelRucni
            rozsah={rozsah}
            pobockaId={branchId}
            pobockaNazev={scope.branchName ?? ctx.tenant.name}
            lide={doVyberu}
            pobocky={pobockyProRucni}
            chyba={sp.chyba}
            chybaText={sp.text}
            zapsano={sp.zapsano === "1"}
            predvyplnit={predvyplnit}
          />
        ) : null;
    }
  }

  /* --- 2b. NA FIRMĚ: teď v práci a neukončené za všechny pobočky -- */

  let tedVPraci: ReactNode = null;
  let nejiste: ReactNode = null;
  if (!scope.branchId) {
    const rozpeti = rozpetiOtevrenych(dnesPoPobocce, posunDatum);
    if (rozpeti) {
      const { data: otevrene, error: chybaOtevrene } = await supabase.rpc("nedokoncena_dochazka", {
        p_tenant: tenantId,
        p_od: rozpeti.od,
        p_do: rozpeti.do,
        p_branch: null,
      });
      if (chybaOtevrene && !funkceNeexistuje(chybaOtevrene)) {
        throw new DotazSelhal("nedokončená docházka", chybaOtevrene);
      }
      const t = roztriditOtevrene((otevrene ?? []) as OtevrenyPrichod[], dnesPoPobocce);
      nedokoncene = t.neukoncene;
      tedVPraci = (
        <TedVPraci
          rozsah={rozsah}
          lide={t.vPraci.map((r) => ({
            employee_id: r.employee_id,
            jmeno: r.jmeno,
            zacatek: r.zacatek,
            pobockaNazev: nazvyPobocek.get(r.branch_id) ?? null,
            zona: ctx.branches.find((b) => b.id === r.branch_id)?.timezone ?? null,
          }))}
        />
      );
      nejiste = (
        <NejistePrichody
          radky={t.nejiste.map((r) => ({ ...r, pobockaNazev: nazvyPobocek.get(r.branch_id) ?? null }))}
        />
      );
    }
  }

  /* --- 2c. PO LIDECH ------------------------------------------- */

  /*
    Měsíc seznamu: z adresy, jinak měsíc dnešního provozního dne (na
    firmě nejpozdějšího z poboček). Do budoucna se nechodí.
  */
  const kotevniDen =
    dnes ?? [...dnesPoPobocce.values()].filter((d): d is string => d !== null).sort().pop() ?? null;
  const tenhleMesic = kotevniDen ? `${kotevniDen.slice(0, 7)}-01` : null;
  const zAdresy = platnyMesic(sp.mesic);
  const mesic =
    tenhleMesic && zAdresy && `${zAdresy}-01` <= tenhleMesic ? `${zAdresy}-01` : tenhleMesic;

  let poLidech: ReactNode = null;
  if (mesic && tenhleMesic) {
    const { lide, sHodinami } = await nactiPoLidech({
      supabase,
      tenantId,
      branchId: scope.branchId,
      mesic,
      nazvyPobocek,
    });
    const predchozi = posunMesic(mesic, -1);
    const nasledujici = posunMesic(mesic, 1);
    const odkaz = (m: string) => `/${rozsah}/dochazka/lide?mesic=${m.slice(0, 7)}`;
    poLidech = (
      <PoLidech
        lide={lide}
        rozsah={rozsah}
        mesic={mesic}
        sHodinami={sHodinami}
        sPobockou={!scope.branchId}
        // Bez hodin je měsíc k ničemu — přepínač se nekreslí.
        predchozi={sHodinami ? { href: odkaz(predchozi), mesic: predchozi } : null}
        nasledujici={sHodinami && nasledujici <= tenhleMesic ? { href: odkaz(nasledujici), mesic: nasledujici } : null}
      />
    );
  }

  /* --- 3. VYKRESLENÍ -------------------------------------------- */

  const panelNedokoncene = (
    <PanelNedokoncene
      zaznamy={nedokoncene.map((z) => {
        const b = ctx.branches.find((x) => x.id === z.branch_id);
        return { ...z, pobockaSlug: b?.slug ?? null, pobockaNazev: b?.name ?? null, zona: b?.timezone ?? null };
      })}
      smiOpravit={smiZapsatRucne}
      naPobocce={scope.level === "branch"}
    />
  );

  return (
    <>
      {prehled ?? (
        <Nadpis
          oci="Provoz"
          popis="Docházka lidí: kdo je v práci, kdo zapomněl odchod a docházka po lidech."
        >
          Zaměstnanci
        </Nadpis>
      )}
      <div style={obal}>
        {prehled ? null : (
          <DochazkaZalozky rozsah={rozsah} aktivni="lide" viditelne={viditelne} mesic={zAdresy} />
        )}
        {scope.branchId && !dnes ? (
          <Sdeleni nadpis="Nepodařilo se zjistit provozní den pobočky">
            Bez něj se dnešní docházka ukázat nedá. Zkuste to prosím za chvíli znovu.
          </Sdeleni>
        ) : null}
        {tedVPraci}
        {nejiste}
        {panelNedokoncene}
        {rucni}
        {poLidech}
      </div>
    </>
  );
}

/**
 * Seznam lidí s hodinami za měsíc.
 *
 * Zdroj je `public.dochazka_po_lidech` (fáze 2, migrace — otázka 293):
 * u každého odpracováno, dní a neukončené, z týchž úseků jako Docházka
 * člověka a mzda (`app.useky_dochazky`), jen z poboček, kde volající
 * docházku čte.
 *
 * DOKUD NENÍ NASAZENÁ, ukáže se seznam bez hodin z tabulky zaměstnanců
 * (přes RLS). Ta pouští podle `shifts.read`/`people.manage`, ne podle
 * docházky — kdo čte jen docházku, uvidí seznam prázdný, a obrazovka
 * to řekne. Prominutí JEN pro chybějící funkci; jiná chyba padá.
 */
async function nactiPoLidech(v: {
  supabase: Awaited<ReturnType<typeof getServerSupabase>>;
  tenantId: string;
  branchId: string | null;
  mesic: string;
  nazvyPobocek: Map<string, string>;
}): Promise<{ lide: ClovekPoLidech[]; sHodinami: boolean }> {
  const { supabase, tenantId, branchId, mesic, nazvyPobocek } = v;

  const { data, error } = await supabase.rpc("dochazka_po_lidech", {
    p_tenant: tenantId,
    p_branch: branchId,
    p_mesic: mesic,
  });
  if (!error) {
    const lide = ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.employee_id),
      jmeno: String(r.full_name ?? ""),
      pobocka: r.branch_id ? (nazvyPobocek.get(String(r.branch_id)) ?? null) : null,
      minut: Number(r.minut ?? 0),
      dnu: Number(r.dnu ?? 0),
      neukoncenych: Number(r.neukoncenych ?? 0),
      vPraci: r.v_praci === true,
    }));
    return { lide: seradit(lide), sHodinami: true };
  }
  if (!funkceNeexistuje(error)) throw new DotazSelhal("docházka po lidech", error);

  let dotaz = supabase
    .from("employees")
    .select("id, full_name, branch_id")
    .eq("tenant_id", tenantId)
    .is("deleted_at", null);
  if (branchId) dotaz = dotaz.eq("branch_id", branchId);
  const { data: lideData, error: chybaLide } = await dotaz;
  if (chybaLide) throw new DotazSelhal("zaměstnanci", chybaLide);
  const lide = ((lideData ?? []) as { id: string; full_name: string; branch_id: string | null }[]).map((r) => ({
    id: r.id,
    jmeno: r.full_name,
    pobocka: r.branch_id ? (nazvyPobocek.get(r.branch_id) ?? null) : null,
    minut: null,
    dnu: null,
    neukoncenych: null,
    vPraci: null,
  }));
  return { lide: seradit(lide), sHodinami: false };
}

function seradit(lide: ClovekPoLidech[]): ClovekPoLidech[] {
  return [...lide].sort((a, b) => a.jmeno.localeCompare(b.jmeno, "cs"));
}

const obal = { padding: "16px", paddingBottom: "32px", display: "grid", gap: "16px" } as const;
