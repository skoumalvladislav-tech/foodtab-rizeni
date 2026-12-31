import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { getContext, getUser, TENANT_SCOPE_SEGMENT } from "@/lib/authz";
import { denCesky } from "@/lib/upozorneni-text";
import { adresaZeStarehoOdkazu, roztriditOtevrene, type OtevrenyPrichod } from "@/lib/dochazka-lide";
import { jeVPraci } from "@/lib/dochazka-stav";
import { hodinaVPasmu, ZONA_VYCHOZI } from "@/lib/cas";
import { bezpecnyRozsah, getCurrentTenantId } from "@/lib/firma";
import { hodinyAMinuty, nazevMesice } from "@/lib/mzdy";
import { pocet } from "@/lib/sklonovani";
import { posunDatum, provozniDen } from "@/lib/provozni-den";
import { DotazSelhal, funkceNeexistuje } from "@/lib/supabase/dotaz";
import { getServerSupabase } from "@/lib/supabase/server";
import {
  naRadekUseku,
  platnyMesic,
  posunMesic,
  seskupitPoDnech,
  type DenUseku,
  type RadekUseku,
} from "@/lib/useky-dochazky";
import Sdeleni from "@/app/sdeleni";
import Card from "@/components/ui/Card";
import Nadpis from "../nadpis";
import { zapsatDochazku } from "./akce";
import MojeUseky from "./moje-useky";
import PanelNedokoncene from "./panel-nedokoncene";
import PoleKodu from "./pole-kodu";
import DochazkaZalozky from "./zalozky";
import zalozkyDochazky from "./zalozky-prava";

export const dynamic = "force-dynamic";

/**
 * Moje docházka — příchod, odchod, moje směny a moje docházka po dnech.
 *
 * ROZDĚLENÍ 29. 11. 2026 (docs/dochazka-menu-navrh.md). Zadání majitele:
 * „rozdělit to na zaměstnance a na sebe … oddělit od sebe výdělky,
 * docházku a zálohy, a to zvlášť pro mě a zvlášť pro zaměstnance.“
 * Do 29. 11. tu byl pod sebou živý přehled pobočky, nedokončené příchody
 * lidí, ruční zápis za druhé, moje píchačka, můj výdělek a dnešní stav
 * pobočky — a kvůli tomu zvláštní režim „přišel píchnout“, který po
 * naskenování QR schovával přehled. Teď:
 *
 *   Moje docházka → Docházka   tahle stránka: jen já, PÍCHAČKA NAHOŘE
 *                              VŽDYCKY (QR z tabletu vede sem)
 *   Moje docházka → Výdělek    muj-vydelek/ (dřív dlaždice tady a Můj účet)
 *   Moje docházka → Zálohy     moje-zalohy/ (dřív zálohy k potvrzení tady)
 *   Zaměstnanci → Docházka     lide/ (přehled, neukončené a ruční zápis
 *                              lidí)
 *
 * Starý odkaz na přehled lidí (`?doplnit=`, `?osoba=`, `?storno=` —
 * push zprávy, které už odešly) se přesměruje na Zaměstnance.
 *
 * Obrazovka Moje směny se sem sloučila dřív (co mám dneska za směnu
 * a jestli na ní zrovna jsem). Rozpis směn tím dotčený není.
 *
 * Nezavírá se na žádné oprávnění: vlastní příchod si zapisuje každý
 * zaměstnanec s účtem (politika attendance_insert). Provozní den se
 * nepočítá v kódu, ptá se na něj databáze. Docházka nikdy do jazykového
 * modelu (pravidlo 8).
 */

type Udalost = {
  id: string;
  employee_id: string;
  kind: string;
  occurred_at: string;
  branch_id: string;
};

type Smena = {
  id: string;
  branch_id: string;
  shift_date: string;
  starts_at: string;
  ends_at: string;
  status: string;
};

type Kolega = {
  branch_id: string;
  shift_date: string;
  employee_id: string | null;
};

/** Jak dopadla docházka u odpracované směny. */
type StavDochazky = "uzavrena" | "neuzavrena" | "bez_zaznamu";


type Prechod = {
  employee_id: string;
  prichod_nazev: string;
  odchod_nazev: string;
  uzavreno: boolean;
};

export default async function Dochazka({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>;
  searchParams: Promise<{
    /**
     * Výsledek píchnutí: 'kod', 'kod-vyprsel' nebo 'pichnuti' (hláška
     * z databáze v `text`, beze změny — je česká a napsaná pro člověka).
     */
    chyba?: string;
    text?: string;
    /** Měsíc Moje docházky po dnech, RRRR-MM. */
    mesic?: string;
    /** Kód z QR na tabletu. Předvyplní políčko, nic nezapisuje. */
    kod?: string;
    /** Co se právě píchlo — 'in' nebo 'out'. */
    pichnuto?: string;
    /**
     * Provozní den příchodu, který systém uzavřel, aby nebránil
     * dnešnímu (20260905010000). Datum, ne hotová věta.
     */
    uzavreno?: string;
    /** Starý odkaz na přehled lidí — jen kvůli přesměrování. */
    doplnit?: string;
    den?: string;
    osoba?: string;
    storno?: string;
  }>;
}) {
  const { rozsah } = await params;
  const sp = await searchParams;
  const {
    chyba: chybaRucne,
    text: chybaText,
    mesic: mesicParam,
    kod: kodZQr,
    pichnuto,
    uzavreno,
  } = sp;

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

  // Záložky Moje docházky (Docházka · Výdělek · Zálohy). Co se kreslí,
  // říká zalozky-prava.ts; bez zaměstnaneckého záznamu jen Docházka,
  // a pak se lišta nekreslí.
  const viditelne = await zalozkyDochazky(tenantId, scope.branchId);
  const vidiLidi = viditelne.includes("lide");

  /*
    Odkaz na přehled lidí (`?doplnit=`, `?osoba=`, `?storno=`) → Zaměstnanci
    → Docházka, i s parametry. JEN pro toho, kdo docházku ostatních vidí.

    Upozornění „zapomenutý odchod“ dostává vedoucí i SÁM ZAMĚSTNANEC
    a obě vedou sem (`lib/upozorneni-odkaz.ts`, i už odeslané push).
    Zaměstnanec bez attendance.read zůstane na Moje docházce, kde svůj
    neukončený příchod vidí; vedoucí (i ten, kdo zapomněl odchod sám)
    skončí u předvyplněného formuláře. Do adresy jde slug OVĚŘENÉHO
    rozsahu, ne text z adresy.
  */
  const stary = vidiLidi
    ? adresaZeStarehoOdkazu(scope.branchSlug ?? TENANT_SCOPE_SEGMENT, sp)
    : null;
  if (stary) redirect(stary);
  const zalozky = (
    <DochazkaZalozky
      rozsah={rozsah}
      aktivni="dochazka"
      viditelne={viditelne}
      mesic={platnyMesic(mesicParam)}
    />
  );
  const odkazNaLidi = vidiLidi ? (
    <p style={{ margin: "14px 0 0", fontSize: "14px" }}>
      Docházka lidí (kdo je v práci, kdo zapomněl odchod, ruční zápis) je v{" "}
      <Link href={`/${rozsah}/dochazka/lide`}>Zaměstnanci → Docházka</Link>.
    </p>
  ) : null;

  /* --- 2. NAČTENÍ DAT ------------------------------------------- */

  const supabase = await getServerSupabase();

  const { data: zaznamy, error: chybaZaznamy } = await supabase
    .from("employees")
    .select("id, branch_id, full_name")
    .eq("tenant_id", tenantId)
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .limit(1);
  if (chybaZaznamy) throw new DotazSelhal("zaměstnanci", chybaZaznamy);

  const ja = zaznamy?.[0] as
    | { id: string; branch_id: string | null; full_name: string }
    | undefined;

  /*
    Bez zaměstnaneckého záznamu se nedá píchat ani stát na směně —
    obojí visí na zaměstnanci, ne na účtu. Není to ale chyba a nemá to
    obrazovku shodit: takhle to vypadá každému hned po přijetí pozvánky,
    dřív než ho někdo přiřadí. Majitel bez vlastního záznamu (nepíchá si)
    dostane odkaz na docházku lidí.
  */
  if (!ja) {
    return (
      <>
        <HlavickaDochazky />
        <div style={obal}>
          {zalozky}
          <Vysvetleni nadpis="Zatím nemáte zaměstnanecký záznam">
            Váš účet ještě není propojený se zaměstnancem, takže k němu
            nejdou přiřadit směny ani docházka. Doplní to správce firmy.
          </Vysvetleni>
          {odkazNaLidi}
        </div>
      </>
    );
  }

  // Píchačka se váže na pobočku a její provozní den. Když jedno z toho
  // chybí, netrpí tím zbytek obrazovky — směny se ukážou dál.
  const branchId = scope.branchId ?? ja.branch_id;
  const den = branchId ? await provozniDen(branchId) : null;
  /*
    Majitel (a kdokoli bez domovské pobočky) na firemní úrovni pobočku
    nemá — ale píchat kódem z tabletu může: pobočku určí KÓD
    (`pichnout_kodem`), stav „v práci" dává `muj_den` za celou firmu.
    Do 24. 9. tu dostal „Píchat zatím nejde".
  */
  const pichaBezPobocky = !branchId && scope.level === "tenant";
  const muzePichat = Boolean(branchId && den) || pichaBezPobocky;

  /* --- 2a. MOJE SMĚNY -------------------------------------------- */

  let dotazSmeny = supabase
    .from("shifts")
    .select("id, branch_id, shift_date, starts_at, ends_at, status")
    .eq("employee_id", ja.id)
    .gte("shift_date", vcerejsiDatum())
    .neq("status", "cancelled")
    .order("shift_date", { ascending: true })
    .order("starts_at", { ascending: true });

  // Na pobočkové adrese ukazujeme jen tu pobočku, na firemní všechno.
  if (scope.level === "branch" && scope.branchId) {
    dotazSmeny = dotazSmeny.eq("branch_id", scope.branchId);
  }

  const { data: nactene, error: chybaNactene } = await dotazSmeny;
  if (chybaNactene) throw new DotazSelhal("směny", chybaNactene);
  const smeny = (nactene ?? []) as Smena[];

  /*
    Odpracovaná = už skončila. U těch se ptáme, jestli je docházka
    uzavřená. Zapomenutý odchod je přesně to, co má být vidět hned,
    a ne až na konci měsíce, kdy z toho bude dohadování o hodinách.
  */
  const odpracovane = smeny.filter(jeOdpracovana);
  const dochazkaSmen = new Map<string, StavDochazky>();

  if (odpracovane.length > 0) {
    const { data: udalosti, error: chybaUdalosti } = await supabase
      .from("attendance_events")
      .select("kind, occurred_at, branch_id, business_date")
      .eq("employee_id", ja.id)
      .in("business_date", [...new Set(odpracovane.map((s) => s.shift_date))])
      .order("occurred_at", { ascending: true });
    if (chybaUdalosti) throw new DotazSelhal("záznamy docházky", chybaUdalosti);

    // Poslední událost dne rozhoduje: 'out' znamená uzavřeno, cokoli
    // jiného, že se člověk zapomněl odepsat.
    const posledniVeDni = new Map<string, string>();
    for (const u of udalosti ?? []) {
      posledniVeDni.set(`${u.business_date}|${u.branch_id}`, u.kind as string);
    }

    for (const s of odpracovane) {
      const kind = posledniVeDni.get(`${s.shift_date}|${s.branch_id}`);
      dochazkaSmen.set(
        s.id,
        kind === undefined
          ? "bez_zaznamu"
          : kind === "out"
            ? "uzavrena"
            : "neuzavrena",
      );
    }
  }

  // Kdo je na směně se mnou. RLS vrátí jen to, na co uživatel dosáhne.
  let kolegove: Kolega[] = [];
  const jmenaKolegu = new Map<string, string>();

  if (smeny.length > 0) {
    const { data: spolu, error: chybaSpolu } = await supabase
      .from("shifts")
      .select("branch_id, shift_date, employee_id")
      .in("branch_id", [...new Set(smeny.map((s) => s.branch_id))])
      .in("shift_date", [...new Set(smeny.map((s) => s.shift_date))])
      .neq("status", "cancelled");
    if (chybaSpolu) throw new DotazSelhal("směny", chybaSpolu);

    kolegove = ((spolu ?? []) as Kolega[]).filter(
      (k) => k.employee_id !== null && k.employee_id !== ja.id,
    );

    const idLidi = [...new Set(kolegove.map((k) => k.employee_id as string))];
    if (idLidi.length > 0) {
      const { data: lide, error: chybaLide } = await supabase
        .from("employees")
        .select("id, full_name")
        .in("id", idLidi);
      if (chybaLide) throw new DotazSelhal("zaměstnanci", chybaLide);
      for (const clovek of lide ?? []) {
        jmenaKolegu.set(clovek.id as string, clovek.full_name as string);
      }
    }
  }

  /* --- 2c. ZÁLOHY K POTVRZENÍ ------------------------------------ */

  /*
    Jen počet a odkaz: zálohy k potvrzení jsou od 29. 11. 2026 v Moje
    docházka → Zálohy (tam vede i upozornění). Tady se jen řekne, že
    nějaká čeká — kdo si přišel píchnout, má to vidět. Jen vlastní
    a jen nepotvrzené hlídá databáze. Nenasazená migrace se promíjí,
    jiná chyba obrazovku shodí (mlčky zahozená by vypadala jako „nic
    nečeká").
  */
  const { data: zalohyData, error: chybaZaloh } = await supabase.rpc(
    "moje_nepotvrzene_zalohy",
    { p_tenant: tenantId },
  );
  if (chybaZaloh && !funkceNeexistuje(chybaZaloh)) {
    throw new DotazSelhal("moje nepotvrzené zálohy", chybaZaloh);
  }
  const zalohKPotvrzeni = chybaZaloh ? 0 : (zalohyData ?? []).length;

  /*
    Má pobočka vůbec nějaký tablet?

    Bez něj se nedá píchnout ani kódem, ani PINem — a obrazovka o tom
    mlčela. Člověk viděl políčko na kód, který nemá kde vzít.

    Ven z databáze jde jenom ano/ne: soupis zařízení zůstává zavřený na
    settings.manage a číšníkovi do něj nic není.

    Nenasazená migrace se promíjí stejně jako u výdělku — dokud funkce
    není, tvrdí se, že tablet JE, a obrazovka vypadá přesně jako dosud.
    Vyhlásit „tablet chybí“ tam, kde se to jen nedá zjistit, by bylo
    horší než mlčet: lidi by chodili za vedoucím zbytečně.
  */
  let maKiosek = true;
  if (branchId) {
    const { data: kioskData, error: kioskChyba } = await supabase.rpc(
      "pobocka_ma_kiosek",
      { p_tenant: tenantId, p_branch: branchId },
    );
    if (kioskChyba && !funkceNeexistuje(kioskChyba)) {
      throw new DotazSelhal("zařízení pobočky", kioskChyba);
    }
    if (!kioskChyba) maKiosek = kioskData === true;
  }

  /* --- 2b. PÍCHAČKA A DNEŠNÍ STAV -------------------------------- */

  // Moje poslední událost — pořád se hodí pro výpis, ale ROZHODOVAT
  // podle ní, co nabídnout, byla chyba. Viz níž.
  const { data: posledniData, error: chybaPosledniData } = await supabase
    .from("attendance_events")
    .select("id, employee_id, kind, occurred_at, branch_id")
    .eq("employee_id", ja.id)
    .order("occurred_at", { ascending: false })
    .limit(1);
  if (chybaPosledniData) throw new DotazSelhal("záznamy docházky", chybaPosledniData);

  const posledni = (posledniData?.[0] ?? null) as Udalost | null;

  /*
    JSEM V PRÁCI? JEDNA ODPOVĚĎ, NE TŘI.

    Tahle obrazovka se dřív ptala na POSLEDNÍ UDÁLOST a nefiltrovala
    ani storno, ani příchod uzavřený systémem. Po stornu příchodu tedy
    pořád nabízela „Odchod“ a člověk si píchl odchod ke směně, která
    neexistuje. Byla to jediná skutečná chyba v ostrém provozu.

    Zdroj pravdy je `app.otevreny_prichod` (20260905010000): poslední
    příchod bez odchodu, se `stornovano_kdy is null` a bez systémem
    uzavřených. Ta funkce ale schválně nemá grant pro `authenticated`,
    takže se na ni chodí průzorem `public.muj_den` (20260907010000) —
    tentýž, na kterém stojí obrazovka Dnes. Dvě obrazovky, jedna
    definice.

    DOKUD PRŮZOR V DATABÁZI NENÍ, běží se po staru — ale s doplněnými
    filtry, ať se to chová správně už teď. Pravidlo z nočního zadání:
    obrazovka musí fungovat i tehdy, když její migrace ještě nedoběhla.

    // ROZHODNOUT: přestávka. Po staru byl člověk mezi `break_start`
    // a `break_end` veden jako NEPŘÍTOMNÝ, takže se mu nabízel Příchod
    // — jenže ten by `app.pichnout` stejně odmítl, otevřený příchod má
    // pořád. Nově je na přestávce veden jako přítomný a nabízí se mu
    // Odchod. Je to podle mě správně, ale je to změna chování; otázka
    // je v docs/hlaseni/otazky.md.
  */
  let jsemVPraci =
    posledni !== null &&
    (posledni.kind === "in" || posledni.kind === "break_end");

  const { data: mujDen, error: chybaMujDen } = await supabase.rpc("muj_den", {
    p_tenant: tenantId,
  });
  if (chybaMujDen && !funkceNeexistuje(chybaMujDen)) {
    throw new DotazSelhal("můj den", chybaMujDen);
  }
  if (!chybaMujDen) {
    jsemVPraci = mujDen?.[0]?.v_praci === true;
  } else {
    // Průzor ještě není nasazený. Aspoň dofiltrovat to, co chybělo —
    // stornovaný ani systémem uzavřený příchod nesmí tvrdit „v práci“.
    const { data: otevreny, error: chybaOtevreny } = await supabase
      .from("attendance_events")
      .select("id, occurred_at, business_date")
      .eq("employee_id", ja.id)
      .eq("kind", "in")
      .is("stornovano_kdy", null)
      .is("uzavreno_systemem", null)
      .order("occurred_at", { ascending: false })
      .limit(1);
    if (chybaOtevreny) throw new DotazSelhal("záznamy docházky", chybaOtevreny);

    const prichod = otevreny?.[0] ?? null;
    let odchody: { business_date: string; occurred_at: string }[] = [];
    if (prichod) {
      const { data: odchodData, error: chybaOdchod } = await supabase
        .from("attendance_events")
        .select("business_date, occurred_at, stornovano_kdy")
        .eq("employee_id", ja.id)
        .eq("kind", "out")
        .eq("business_date", prichod.business_date);
      if (chybaOdchod) throw new DotazSelhal("záznamy docházky", chybaOdchod);
      odchody = odchodData ?? [];
    }
    // Rozhodnutí samo je v lib/dochazka-stav.ts, aby se dalo zkoušet —
    // scripts/dochazka-stav.test.mjs. Úvaha zavřená uvnitř serverové
    // komponenty se nedá spustit, a přesně tak tahle chyba vydržela.
    jsemVPraci = jeVPraci(prichod, odchody);
  }

  const dalsiDruh = jsemVPraci ? "out" : "in";

  /*
    Odpracováno dnes — UX redesign, druhé kolo (oddíl 7): hlavní
    informace na týhle obrazovce je docházkový status, a "jste v práci"
    bez toho, jak dlouho, je půlka odpovědi. Jen z `muj_den` (dostupné
    až s migrací 20260907010000) — bez ní se řádek prostě nekreslí,
    stejný vzor prominutí jako u výdělku a kiosku výš.
  */
  const odpracovanoMinDnes = !chybaMujDen ? (mujDen?.[0]?.minut_v_praci ?? null) : null;

  /* --- 2d. MOJE DNEŠNÍ DOCHÁZKA, NEUKONČENÉ A MĚSÍC -------------- */

  // Můj poslední dnešní záznam (bez storen) a jestli jsem dnes přišel
  // jinde, než odešel (párování počítá databáze).
  let mojeDnes: Udalost | null = null;
  let mujPrechod: Prechod | null = null;
  if (den) {
    const { data: dnesni, error: chybaDnes } = await supabase
      .from("attendance_events")
      .select("id, employee_id, kind, occurred_at, branch_id")
      .eq("employee_id", ja.id)
      .eq("business_date", den)
      .is("stornovano_kdy", null)
      .order("occurred_at", { ascending: false })
      .limit(1);
    if (chybaDnes) throw new DotazSelhal("záznamy docházky", chybaDnes);
    mojeDnes = (dnesni?.[0] ?? null) as Udalost | null;

    const { data: pr } = await supabase.rpc("prechody_mezi_pobockami", {
      p_tenant: tenantId,
      p_den: den,
    });
    mujPrechod = ((pr ?? []) as Prechod[]).find((x) => x.employee_id === ja.id) ?? null;
  }

  /*
    Kotva dne pro neukončené a pro měsíc: pobočka píchačky, jinak první
    pobočka firmy (majitel bez domovské pobočky na celé firmě).
  */
  const kotva = branchId ?? ctx.branches[0]?.id ?? null;
  const denKotvy = den ?? (kotva ? await provozniDen(kotva) : null);

  /*
    MOJE NEUKONČENÉ: příchody bez odchodu za posledních třicet dní.
    Nález z kontroly 1. 9.: obrazovka tvrdila „Jste v práci · od 21:42“
    a pod tím 0 h 0 min — otevřený příchod se do mzdy nepočítá, a musí
    být poznat, že se něco nezapočítalo. Jestli je otevřený příchod
    zapomenutý, nebo jsem v práci, rozhoduje provozní den POBOČKY
    záznamu (lib/dochazka-lide.ts), ne kalendář serveru.
  */
  let mojeNeukoncene: OtevrenyPrichod[] = [];
  if (denKotvy) {
    const { data: otevrene, error: chybaOtevrene } = await supabase.rpc(
      "nedokoncena_dochazka",
      {
        p_tenant: tenantId,
        p_od: posunDatum(denKotvy, -30),
        // Do zítřka kotvy: pobočka v jiném pásmu může mít den napřed.
        // Dnešní se odfiltruje níž podle dne její pobočky.
        p_do: posunDatum(denKotvy, 1),
        p_branch: null,
      },
    );
    if (chybaOtevrene && !funkceNeexistuje(chybaOtevrene)) {
      throw new DotazSelhal("nedokončená docházka", chybaOtevrene);
    }
    const moje = ((otevrene ?? []) as OtevrenyPrichod[]).filter((r) => r.moje);
    const dnyPobocek = new Map<string, string | null>(
      await Promise.all(
        [...new Set(moje.map((r) => r.branch_id))].map(
          async (b) => [b, b === branchId ? den : await provozniDen(b)] as const,
        ),
      ),
    );
    mojeNeukoncene = roztriditOtevrene(moje, dnyPobocek).neukoncene;
  }

  /*
    MOJE DOCHÁZKA ZA MĚSÍC po dnech — jen hodiny, bez peněz (ty jsou ve
    Výdělku). Do 29. 11. byla v záložce Můj účet. Tatáž funkce jako
    obrazovka vedoucího (`useky_cloveka`); „já" pozná databáze
    z přihlášení. Nenasazená funkce oddíl vynechá, jiná chyba padá.
  */
  const tenhleMesic = denKotvy ? `${denKotvy.slice(0, 7)}-01` : null;
  const zAdresy = platnyMesic(mesicParam);
  const mesic = tenhleMesic
    ? zAdresy && `${zAdresy}-01` <= tenhleMesic
      ? `${zAdresy}-01`
      : tenhleMesic
    : null;
  let mojeUseky: DenUseku[] | null = null;
  if (mesic) {
    const { data: usekyData, error: usekyChyba } = await supabase.rpc("useky_cloveka", {
      p_tenant: tenantId,
      p_employee: ja.id,
      p_mesic: mesic,
    });
    if (usekyChyba && !funkceNeexistuje(usekyChyba)) throw new DotazSelhal("moje úseky", usekyChyba);
    mojeUseky = usekyChyba
      ? null
      : seskupitPoDnech(
          ((usekyData ?? []) as Record<string, unknown>[])
            .map(naRadekUseku)
            .filter((r): r is RadekUseku => r !== null),
        );
  }

  /*
    Kód z QR. Adrese se nevěří ani tady: bere se z ní jen tvar, který
    kód mít může, a ověřuje ho až databáze v `pichnout_kodem` proti
    pobočce zařízení. To, že přišel z adresy, na tom nemění nic —
    je to obdoba pravidla 4.
  */
  const platnyKod =
    typeof kodZQr === "string" && /^[A-Za-z0-9]{8}$/.test(kodZQr)
      ? kodZQr.toUpperCase()
      : null;

  /* --- 3. VYKRESLENÍ -------------------------------------------- */

  const nazvyPobocek = new Map(ctx.branches.map((b) => [b.id, b.name]));

  /*
    Pásmo se bere u POBOČKY, ne u firmy: čas se ukazuje vedle jména
    provozovny a ta může stát v jiné zemi. Když ho neznáme (nenasazená
    migrace 20260902090000), platí výchozí — nikdy pásmo serveru.
  */
  const zonyPobocek = new Map(
    ctx.branches.map((b) => [b.id, b.timezone ?? ZONA_VYCHOZI]),
  );
  const zonaUdalosti = (branchId: string | null | undefined) =>
    (branchId ? zonyPobocek.get(branchId) : undefined) ?? ZONA_VYCHOZI;

  const predchozi = mesic ? posunMesic(mesic, -1) : null;
  const nasledujici = mesic && tenhleMesic && posunMesic(mesic, 1) <= tenhleMesic ? posunMesic(mesic, 1) : null;

  return (
    <>
      <HlavickaDochazky />

      <div style={obal}>
        {zalozky}

        {/*
          PÍCHAČKA NAHOŘE VŽDYCKY. Kdo naskenuje QR z tabletu, jde
          píchnout — a výsledek („Příchod zapsán“, „Kód mezitím vypršel“)
          se kreslí v kartě píchačky. Přehled lidí, který ji do 29. 11.
          u vedoucího odsouval dolů, je v Zaměstnanci → Docházka.
        */}
        {/* 1. Karta stavu s píchačkou */}
        {muzePichat ? (
          <Card as="section" padding="20px" style={{ boxShadow: "var(--shadow)" }}>
            <p style={{ margin: 0, fontSize: "13px", color: "var(--muted)" }}>
              {pichaBezPobocky
                ? "Pobočku určí kód z tabletu"
                : (scope.branchName ?? nazvyPobocek.get(branchId as string))}
            </p>
            {/*
              Docházkový status je hlavní informace téhle obrazovky
              (UX redesign, druhé kolo, oddíl 7) — tečka + stav + od
              kdy, a když je člověk v práci, hned pod tím kolik už má
              odpracováno. Kód z tabletu je až níž, jako součást
              procesu příchodu, ne jako KPI.
            */}
            <p
              style={{
                margin: "6px 0 0",
                display: "flex",
                alignItems: "center",
                gap: "8px",
                fontSize: "19px",
                fontWeight: 600,
                color: jsemVPraci ? "var(--good)" : "var(--ink)",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: "9px", height: "9px", borderRadius: "50%", flex: "none",
                  background: jsemVPraci ? "var(--dobre)" : "var(--faint)",
                }}
              />
              {jsemVPraci ? "Jste v práci" : "Nejste v práci"}
              {posledni
                ? ` · od ${hodina(posledni.occurred_at, zonaUdalosti(posledni.branch_id))}`
                : ""}
            </p>
            {jsemVPraci && odpracovanoMinDnes !== null ? (
              <p style={{ margin: "4px 0 0 17px", fontSize: "13.5px", color: "var(--muted)" }}>
                Odpracováno {hodinyAMinuty(odpracovanoMinDnes)}
              </p>
            ) : null}

            {/*
              Příchod i odchod jsou hlavní akce, ne varování. Píchnout
              odchod je nejběžnější úkon dne; --pozor zůstává skutečným
              problémům. Obě strany proto vypadají stejně — co je zrovna
              na řadě, říká text tlačítka a stav nad ním.
            */}
            {/*
              Píchá se KÓDEM Z TABLETU, ne samotným tlačítkem.

              Do 1. 9. tady stačilo zmáčknout Příchod a zapsal se
              libovolný čas — přímým voláním rozhraní šlo založit
              příchod měsíc zpátky a nebyl nijak označený. Dokud byla
              docházka evidence, byla to drobnost; teď se z ní počítá
              mzda a zálohy.

              Kód se mění každou minutu, takže vyfocený nebo opsaný je
              za chvíli k ničemu. To je celý jeho smysl.
            */}
            {chybaRucne === "kod-vyprsel" ? (
              <p style={ramecekKodu}>
                <strong>Kód mezitím vypršel.</strong> Na tabletu už svítí
                jiný — naskenujte ho znovu.
              </p>
            ) : null}

            {/*
              VÝSLEDEK PÍCHNUTÍ PATŘÍ SEM, K PÍCHAČCE.

              Dosud se `chyba=pichnuti` vykreslovala jen uvnitř panelu
              ručního zápisu — a ten vidí jen ten, kdo smí zapisovat za
              druhé. Řadovému člověku tedy hláška z databáze propadla
              a on viděl jen obnovenou stránku. Přesně to nastane
              u dvojitého příchodu: „Už máte píchnutý příchod od 13:14.“

              Text píše databáze a jde sem beze změny. Je česky
              a napsaný pro člověka; druhá sada hlášek by se s ní
              rozešla.
            */}
            {chybaRucne === "kod" ? (
              <p className="hlaska-chyba" style={{ marginTop: "12px" }}>
                Opište prosím kód z tabletu, nebo ho naskenujte.
              </p>
            ) : null}

            {chybaRucne === "pichnuti" && chybaText?.trim() ? (
              <p className="hlaska-chyba" style={{ marginTop: "12px" }}>
                {chybaText}
              </p>
            ) : null}

            {pichnuto ? (
              <p style={{ margin: "12px 0 0", fontSize: "13px", color: "var(--dobre)" }}>
                {pichnuto === "in" ? "Příchod zapsán." : "Odchod zapsán."}
              </p>
            ) : null}

            {/*
              A když se přitom uzavřel starý příchod, ať to není
              potichu. Vedoucí o tom ví z upozornění; člověk se to
              dozví tady — a hned s tím, že ho to dnes nezdrží.
            */}
            {uzavreno ? (
              <p style={ramecekKodu}>
                <strong>
                  Váš příchod z {denCesky(uzavreno)} zůstal bez odchodu.
                </strong>{" "}
                Dali jsme o něm vědět vedoucímu — dnešní směnu vám to
                nezdrží.
              </p>
            ) : null}

            {platnyKod ? (
              <p style={{ margin: "12px 0 0", fontSize: "13px", color: "var(--dobre)" }}>
                Kód z tabletu je načtený. Ťukněte na to, co zrovna děláte
                — teprve tím se píchnutí zapíše.
              </p>
            ) : null}

            {/*
              Kudy ven, když na pobočce žádný tablet není. Formulář
              zůstává: kdyby se tablet zaregistroval o minutu později,
              nemá smysl nutit člověka obnovovat stránku. Ale nesmí to
              být jediné, co uvidí.
            */}
            {!maKiosek ? (
              <p
                style={{
                  margin: "16px 0 0",
                  padding: "10px 12px",
                  border: "1px solid var(--pozor)",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--pozor-bg)",
                  color: "var(--pozor)",
                  fontSize: "13.5px",
                  lineHeight: 1.5,
                }}
              >
                <strong>Na téhle pobočce zatím není zaregistrovaný žádný tablet</strong>,
                takže není odkud kód opsat a píchnout se nedá. Požádejte
                vedoucího, ať vám {jsemVPraci ? "odchod" : "příchod"} zapíše
                ručně — a ať tablet zaregistruje v Nastavení → Zařízení.
              </p>
            ) : null}

            <form action={zapsatDochazku} style={{ marginTop: "16px" }}>
              <input type="hidden" name="rozsah" value={rozsah} />
              <input type="hidden" name="druh" value={dalsiDruh} />
              {/*
                Blok, ne <label>: uvnitř je od 24. 9. i čtečka QR s tlačítky
                a náhledem kamery, a ty do popisku nepatří (ťuknutí by
                skákalo do políčka a velká písmena by se dědila). Políčko
                má vlastní aria-label „Kód z tabletu".
              */}
              <div style={{ display: "grid", gap: "6px" }}>
                <label
                  htmlFor="kod-z-tabletu"
                  style={{
                    fontSize: "13px",
                    color: "var(--muted)",
                    textTransform: "uppercase",
                    letterSpacing: ".06em",
                  }}
                >
                  Kód z tabletu
                </label>
                {/*
                  Kód z QR se sem předvyplní a z adresy se hned zahodí
                  (docs/qr-na-kiosku-zadani.md, oddíl 3). Zapisovat při
                  otevření odkazu nesmí nic — prohlížeč si adresy načítá
                  dopředu a člověk se vrací tlačítkem zpět.
                */}
                <PoleKodu zQr={platnyKod} />
              </div>
              {/*
                UX redesign, druhé kolo (oddíl 7): amber zůstává, ale
                tlačítko nemusí být přes celou (na téhle stránce dost
                širokou) desktopovou kartu — `maxWidth` ho drží
                v rozumné šířce, `width:100%` pod ní pořád dá plný dosah
                na telefonu.
              */}
              <button
                type="submit"
                className="ft-tl ft-tl-hlavni"
                style={{
                  width: "100%",
                  maxWidth: "320px",
                  minHeight: "50px",
                  fontSize: "16px",
                  marginTop: "14px",
                }}
              >
                {jsemVPraci ? "Odchod" : "Příchod"}
              </button>
              <p
                style={{
                  margin: "10px 0 0",
                  fontSize: "12.5px",
                  color: "var(--muted)",
                }}
              >
                Kód je na tabletu na provozovně a mění se každou minutu.
                Kdo tablet po ruce nemá, píchne na něm PINem.
              </p>
            </form>
          </Card>
        ) : (
          <Vysvetleni nadpis="Píchat zatím nejde">
            {branchId
              ? "Nepodařilo se zjistit provozní den pobočky. Zkuste to prosím za chvíli znovu."
              : "Docházka se zapisuje na pobočku. Přepněte se nahoře na konkrétní pobočku."}
          </Vysvetleni>
        )}

        {/* Záloha čeká na potvrzení — karta s tlačítkem je v záložce Zálohy. */}
        {zalohKPotvrzeni > 0 ? (
          <p style={ramecekKodu} role="status">
            <strong>
              {pocet(zalohKPotvrzeni, "Záloha čeká", "Zálohy čekají", "Záloh čeká")} na vaše potvrzení.
            </strong>{" "}
            <Link href={`/${rozsah}/dochazka/moje-zalohy`}>Potvrdit převzetí</Link>
          </p>
        ) : null}

        {/* Moje příchody bez odchodu. Opravit je smí jen vedoucí. */}
        <PanelNedokoncene
          zaznamy={mojeNeukoncene.map((z) => ({
            ...z,
            pobockaSlug: ctx.branches.find((b) => b.id === z.branch_id)?.slug ?? null,
            pobockaNazev: ctx.branches.find((b) => b.id === z.branch_id)?.name ?? null,
            zona: ctx.branches.find((b) => b.id === z.branch_id)?.timezone ?? null,
          }))}
          smiOpravit={false}
          naPobocce={scope.level === "branch"}
        />

        {odkazNaLidi}

        {/*
          Dvě samostatné sekce (moje směny / moje dnešní docházka) vedle
          sebe od 900px — stejný princip jako Dnes (design systém,
          16.9.2026). `auto-fit` grid se obejde bez media dotazu, samo se
          to podsune pod sebe, když se dvě 320px položky vedle sebe nevejdou.
        */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))", gap: "24px", alignItems: "start" }}>
        <div>
        {/* 3. Moje nejbližší směny */}
        <h2 style={nadpisSekce}>Moje nejbližší směny</h2>

        {smeny.length === 0 ? (
          <p style={{ margin: 0, fontSize: "14px", color: "var(--muted)" }}>
            {scope.level === "branch"
              ? `Na pobočce ${scope.branchName} na vás zatím žádná směna nečeká.`
              : "Zatím na vás nečeká žádná směna."}
          </p>
        ) : (
          <ol style={seznam}>
            {smeny.map((s) => {
              const semnou = kolegove
                .filter(
                  (k) =>
                    k.branch_id === s.branch_id && k.shift_date === s.shift_date,
                )
                .map((k) => jmenaKolegu.get(k.employee_id as string))
                .filter((j): j is string => Boolean(j));

              const stav = dochazkaSmen.get(s.id);

              return (
                <li
                  key={s.id}
                  style={{
                    background: "var(--card)",
                    border: "1px solid var(--line)",
                    borderLeft: `4px solid ${
                      s.status === "confirmed" ? "var(--good)" : "var(--line-2)"
                    }`,
                    borderRadius: "var(--radius-lg)",
                    boxShadow: "var(--shadow)",
                    padding: "16px",
                  }}
                >
                  <p
                    style={{ margin: 0, fontSize: "13px", color: "var(--muted)" }}
                  >
                    {popisDne(s.shift_date)}
                  </p>

                  <p
                    style={{
                      margin: "4px 0 0",
                      fontSize: "22px",
                      color: "var(--ink)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {hodinaZCasu(s.starts_at)} – {hodinaZCasu(s.ends_at)}
                  </p>

                  <p
                    style={{
                      margin: "6px 0 0",
                      fontSize: "14px",
                      color: "var(--branch)",
                    }}
                  >
                    {nazvyPobocek.get(s.branch_id) ?? "Jiná pobočka"}
                    {s.status === "planned" ? " · zatím v plánu" : ""}
                  </p>

                  {/*
                    Jen u odpracovaných. U směny, která teprve bude, nemá
                    smysl hlásit, že docházka není uzavřená.
                  */}
                  {stav ? (
                    <p
                      style={{
                        margin: "10px 0 0",
                        fontSize: "13px",
                        color:
                          stav === "uzavrena" ? "var(--good)" : "var(--pozor)",
                      }}
                    >
                      {stav === "uzavrena"
                        ? "✓ Docházka uzavřená"
                        : stav === "neuzavrena"
                          ? "Docházka není uzavřená — chybí odchod"
                          : "Bez záznamu docházky"}
                    </p>
                  ) : null}

                  <p
                    style={{
                      margin: "10px 0 0",
                      fontSize: "13px",
                      color: "var(--muted)",
                    }}
                  >
                    {semnou.length > 0
                      ? `Se mnou: ${semnou.join(", ")}`
                      : "Na směně jste sami."}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
        </div>

        <div>
        <h2 style={nadpisSekce}>Moje dnešní docházka</h2>
        {!den ? (
          <p style={{ margin: 0, fontSize: "14px", color: "var(--muted)" }}>
            Bez provozního dne pobočky se dnešek zobrazit nedá.
          </p>
        ) : (
          <p style={{ margin: 0, fontSize: "14px", color: "var(--muted)" }}>
            {mojeDnes
              ? `Poslední záznam: ${popisDruhu(mojeDnes.kind)} v ${hodina(mojeDnes.occurred_at, zonaUdalosti(mojeDnes.branch_id))}.`
              : "Dnes zatím nemáte žádný záznam."}
            {mujPrechod ? (
              <span style={vetaPrechodu}>
                Příchod {mujPrechod.prichod_nazev} · odchod {mujPrechod.odchod_nazev}
              </span>
            ) : null}
          </p>
        )}
        </div>
        </div>

        {/* Moje docházka za měsíc po dnech — hodiny, bez peněz. */}
        {mesic ? (
          <div className="ds-vy" style={{ marginTop: "24px" }}>
            <div className="ds-vy-lista">
              <p className="ds-vy-obdobi">
                <span className="ds-serif ds-vy-mesic">
                  {velkym(nazevMesice(mesic))} {mesic.slice(0, 4)}
                </span>
                <span>moje docházka po dnech — hodiny, bez peněz</span>
              </p>
              <nav className="ds-vy-mesice" aria-label="Měsíc">
                {predchozi ? (
                  <Link
                    href={`/${rozsah}/dochazka?mesic=${predchozi.slice(0, 7)}`}
                    className="ft-tl ft-tl-vedlejsi ft-tl-male"
                    aria-label={`Předchozí měsíc: ${nazevMesice(predchozi)} ${predchozi.slice(0, 4)}`}
                  >
                    ← {nazevMesice(predchozi)}
                  </Link>
                ) : null}
                {nasledujici ? (
                  <Link
                    href={`/${rozsah}/dochazka?mesic=${nasledujici.slice(0, 7)}`}
                    className="ft-tl ft-tl-vedlejsi ft-tl-male"
                    aria-label={`Následující měsíc: ${nazevMesice(nasledujici)} ${nasledujici.slice(0, 4)}`}
                  >
                    {nazevMesice(nasledujici)} →
                  </Link>
                ) : null}
              </nav>
            </div>
            {mojeUseky === null ? (
              <p style={{ margin: 0, fontSize: "14px", color: "var(--muted)" }}>
                Docházka po dnech bude dostupná po nasazení databáze.
              </p>
            ) : mojeUseky.length === 0 ? (
              <p style={{ margin: 0, fontSize: "14px", color: "var(--muted)" }} role="status">
                Za {nazevMesice(mesic)} tu žádná docházka není.
              </p>
            ) : (
              <MojeUseky
                useky={mojeUseky}
                dnes={den}
                pobocky={Object.fromEntries(ctx.branches.map((b) => [b.id, b.name]))}
              />
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}

const vetaPrechodu = {
  display: "block",
  marginTop: "2px",
  fontSize: "12.5px",
  color: "var(--muted)",
  fontWeight: 400,
} as const;


/* --- kousky rozhraní --------------------------------------------- */

/** Jedna hlavička pro všechny stavy obrazovky — i pro ty prázdné. */
function HlavickaDochazky() {
  return (
    <Nadpis
      oci="Provoz"
      popis="Příchod, odchod a moje směny. Rozpis všech lidí je v Rozpisu směn."
    >
      Moje docházka
    </Nadpis>
  );
}

function velkym(slovo: string): string {
  return slovo.charAt(0).toUpperCase() + slovo.slice(1);
}

/** Vysvětlení místo obsahu, když se něco nedá ukázat. Není to chyba. */
function Vysvetleni({
  nadpis,
  children,
}: {
  nadpis: string;
  children: ReactNode;
}) {
  return (
    <Card as="section" padding="20px" style={{ boxShadow: "var(--shadow)" }}>
      <p style={{ margin: 0, fontSize: "16px", color: "var(--ink)" }}>
        {nadpis}
      </p>
      <p
        style={{
          margin: "6px 0 0",
          fontSize: "14px",
          color: "var(--muted)",
          maxWidth: "56ch",
        }}
      >
        {children}
      </p>
    </Card>
  );
}

/* --- styly ------------------------------------------------------- */

const obal = { padding: "16px", paddingBottom: "32px", maxWidth: "1080px" } as const;

const nadpisSekce = {
  margin: "24px 0 12px",
  fontSize: "16px",
  color: "var(--muted)",
  fontWeight: 500,
} as const;

const seznam = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gap: "12px",
} as const;

/* --- pomocné funkce ---------------------------------------------- */

/** Čas z timestamptz, tedy z okamžiku. */
/*
  Formátování je v lib/cas.ts a VŽDYCKY chce pásmo. Dřív tu stálo
  `new Date(iso).getHours()`, což je hodina v pásmu serveru — na
  Vercelu v UTC. Událost z 13:27 pražského času se ukazovala jako
  11:27.
*/
function hodina(casISO: string, zona?: string): string {
  return hodinaVPasmu(casISO, zona ?? ZONA_VYCHOZI);
}

/** Čas ze sloupce `time`, tedy „07:30:00“. */
function hodinaZCasu(cas: string): string {
  return cas.slice(0, 5);
}

function popisDruhu(kind: string): string {
  switch (kind) {
    case "in":
      return "Příchod";
    case "out":
      return "Odchod";
    case "break_start":
      return "Pauza";
    case "break_end":
      return "Konec pauzy";
    default:
      return kind;
  }
}

function naDatum(d: Date): string {
  const mesic = String(d.getMonth() + 1).padStart(2, "0");
  const den = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mesic}-${den}`;
}

/**
 * Dolní hranice dotazu na směny. Bereme i včerejšek: směna přes půlnoc
 * patří pořád do včerejšího provozního dne, a odpracovaná směna má být
 * chvíli vidět i potom — jinak by nebylo kde poznat, že u ní chybí
 * odchod.
 *
 * Čtení hodin je schválně tady a ne v těle komponenty — pravidlo
 * react-hooks/purity nedovolí volat nečisté funkce přímo v ní.
 */
function vcerejsiDatum(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return naDatum(d);
}

/** Směna je odpracovaná, jakmile skončila. */
function jeOdpracovana(s: Smena): boolean {
  return konecSmeny(s).getTime() <= Date.now();
}

/**
 * Konec směny jako okamžik. Když je čas konce menší nebo roven začátku,
 * směna přetéká přes půlnoc a končí až druhý den.
 */
function konecSmeny(s: Smena): Date {
  const [zh, zm] = s.starts_at.split(":").map(Number);
  const [kh, km] = s.ends_at.split(":").map(Number);
  const d = new Date(`${s.shift_date}T00:00:00`);
  d.setHours(kh, km, 0, 0);
  if (kh * 60 + km <= zh * 60 + zm) d.setDate(d.getDate() + 1);
  return d;
}

const DNY = [
  "neděle",
  "pondělí",
  "úterý",
  "středa",
  "čtvrtek",
  "pátek",
  "sobota",
];

function popisDne(datum: string): string {
  const d = new Date(`${datum}T00:00:00`);
  const dnes = new Date();
  dnes.setHours(0, 0, 0, 0);
  const rozdil = Math.round((d.getTime() - dnes.getTime()) / 86400000);

  const cislo = `${d.getDate()}. ${d.getMonth() + 1}.`;
  if (rozdil === 0) return `Dnes · ${cislo}`;
  if (rozdil === 1) return `Zítra · ${cislo}`;
  if (rozdil === -1) return `Včera · ${cislo}`;

  const den = DNY[d.getDay()];
  return `${den.charAt(0).toUpperCase()}${den.slice(1)} · ${cislo}`;
}

const ramecekKodu = {
  margin: "12px 0 0",
  padding: "10px 12px",
  border: "1px solid var(--pozor)",
  borderRadius: "var(--radius-sm)",
  background: "var(--pozor-bg)",
  color: "var(--pozor)",
  fontSize: "13.5px",
  lineHeight: 1.5,
} as const;

