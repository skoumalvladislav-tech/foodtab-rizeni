import Link from "next/link";
import { redirect } from "next/navigation";

import { hasAccess } from "@/lib/authz";
import { getCurrentTenantId, zkusPristup } from "@/lib/firma";
import { provozniDen } from "@/lib/provozni-den";
import { VYCHOZI_SAZBY } from "@/lib/sazby-mzdy";
import { DotazSelhal, funkceNeexistuje } from "@/lib/supabase/dotaz";
import { getServerSupabase } from "@/lib/supabase/server";
import { konecMesice } from "@/lib/zalohy-mesic";
import {
  adresaCloveka,
  JE_UUID,
  naOdkud,
  naRadekUseku,
  odkazZpet,
  platnyDen,
  platnyMesic,
  posunMesic,
  seskupitPoDnech,
  type PenizeDne,
  type RadekUseku,
} from "@/lib/useky-dochazky";
import Sdeleni from "@/app/sdeleni";
import Ikona from "../../../ikona";
import Nadpis from "../../../nadpis";
import DochazkaZalozky from "../../zalozky";
import zalozkyDochazky from "../../zalozky-prava";
import MzdovaKarta, { naRadekKarty } from "../../karta";
import { nactiSazbyJsou } from "../../nacti-sazby";
import { nactiPrevody } from "../../nacti-prevody";
import SmenyCloveka, { type ObdobiCloveka, type Vysledek } from "../smeny-cloveka";
import {
  VyplacenoNaZalohach,
  VyplatitZCloveka,
  type MistoVyplaceni,
  type ZalohaCloveka,
} from "../zalohy-cloveka";

export const dynamic = "force-dynamic";

/**
 * Docházka člověka — odpracované úseky jednoho člověka po provozních
 * dnech, s úpravou a stornem (27. 9. 2026).
 *
 * Zadání majitele: „potřebuji mít možnost u jednotlivých lidí zkouknout
 * odpracované směny po dnech a případně je upravovat. dále možnost
 * stornovat směnu která započala píchnutím (stala se chyba)".
 *
 * Adresa /[rozsah]/dochazka/clovek/[id]?mesic=RRRR-MM&z=vydelky|prehled|lide.
 * Vstupy: jméno ve Výdělcích, boční panel živého přehledu, Nastavení →
 * Lidé. `z` je jen výčet pro odkaz zpět, žádná adresa.
 *
 * PRÁVA
 *   * stránka: attendance.read v rozsahu z adresy (první linie);
 *     databáze pak po záznamu jako RLS attendance_read (druhá linie,
 *     `public.useky_cloveka`) — vedoucí jedné pobočky vidí úseky na své
 *     pobočce, majitel (bez pobočky, členství „celá firma") všechno;
 *   * peníze po dnech jen s payroll.read (jako Výdělky), úseky samotné
 *     payroll.read nepouštějí (otázka 30);
 *   * úprava a storno: attendance.manage na pobočce každého záznamu,
 *     vlastní docházku jen majitel — rozhoduje databáze, tlačítka se
 *     podle ní jen kreslí (`smi_spravovat`).
 *   * „Vyplatit zálohu" jen MAJITEL (3. 12. 2026): stránka se ptá jen za
 *     něj, databáze (`vyplaceni_na_karte`, `vyplatit_zalohu_z_karty`)
 *     jiným nic nevydá ani nezapíše. Obrazovka Zálohy se tím nemění.
 *   * kdo na docházku ostatních nemá a otevře svou vlastní adresu, jde
 *     na Moje docházku (do 29. 11. 2026 na Můj účet).
 *
 * ID z adresy je návrh: ověřuje se tvarem a pak databází
 * (`public.dochazka_clovek` — jméno jen tomu, kdo toho člověka smí vidět).
 *
 * Výchozí měsíc = měsíc DNEŠNÍHO PROVOZNÍHO DNE, ne hodin serveru
 * (pravidlo 11). Do budoucna se nechodí.
 *
 * Docházka, úseky ani peníze nikdy do jazykového modelu (pravidlo 8).
 */
export default async function DochazkaCloveka({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string; id: string }>;
  searchParams: Promise<{
    mesic?: string;
    z?: string;
    ulozeno?: string;
    stornovano?: string;
    chyba?: string;
    /** Hláška z databáze. Propouští se beze změny (vzor rucni.ts). */
    text?: string;
    den?: string;
  }>;
}) {
  const { rozsah, id } = await params;
  const sp = await searchParams;
  const odkud = naOdkud(sp.z);

  const tenantId = await getCurrentTenantId();
  if (!tenantId) {
    return (
      <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">
        Požádejte o pozvánku někoho, kdo firmu ve Foodtabu spravuje.
      </Sdeleni>
    );
  }

  if (!JE_UUID.test(id)) {
    return <Sdeleni nadpis="Takový člověk tu není">Adresa neukazuje na nikoho z firmy.</Sdeleni>;
  }

  const pristup = await zkusPristup(tenantId, "attendance.read", rozsah);
  if (pristup.stav === "neprihlasen") redirect("/prihlaseni");

  const supabase = await getServerSupabase();

  // Kdo to je — jen když ho volající smí vidět (sám sebe vždycky).
  const { data: lide, error: chybaCloveka } = await supabase.rpc("dochazka_clovek", {
    p_tenant: tenantId,
    p_employee: id,
  });
  if (funkceNeexistuje(chybaCloveka)) {
    return <Sdeleni nadpis="Docházka člověka">Bude dostupná po nasazení databáze.</Sdeleni>;
  }
  if (chybaCloveka) throw new DotazSelhal("člověk v docházce", chybaCloveka);
  const clovek = ((lide ?? []) as { full_name: string; branch_id: string | null; je_sam: boolean }[])[0];

  if (pristup.stav === "odepren") {
    // Vlastní úseky po dnech má každý v Moje docházka (od 29. 11. 2026;
    // do té doby v záložce Můj účet) — bez práva na ostatní.
    if (clovek?.je_sam) redirect(`/${rozsah}/dochazka${platnyMesic(sp.mesic) ? `?mesic=${sp.mesic}` : ""}`);
    return (
      <Sdeleni nadpis="Na docházku ostatních nemáte oprávnění">
        Docházku ostatních po dnech vidí jen ten, kdo docházku spravuje nebo čte (
        <code>attendance.read</code>). Svoji vlastní najdete v Moje docházka.
      </Sdeleni>
    );
  }

  if (!clovek) {
    return (
      <Sdeleni nadpis="Takový člověk tu není">
        Buď v téhle firmě není, byl smazaný, nebo jeho docházku nevidíte.
      </Sdeleni>
    );
  }

  const { ctx, scope } = pristup;

  /*
    Kotva provozního dne: pobočka z adresy, jinak domovská pobočka
    člověka, jinak první pobočka firmy (majitel pobočku nemá) — jako
    Výdělky a Moje docházka → Výdělek.
  */
  const kotva = scope.branchId ?? clovek.branch_id ?? ctx.branches[0]?.id ?? null;
  const dnes = kotva ? await provozniDen(kotva) : null;

  const mesicZAdresy = platnyMesic(sp.mesic);
  const zalozky = (
    <DochazkaZalozky
      rozsah={rozsah}
      // Docházka člověka patří pod Zaměstnance (29. 11. 2026): svítí
      // Výdělky, když se přišlo z nich, jinak Zaměstnanci → Docházka.
      aktivni={odkud === "vydelky" ? "vydelky" : "lide"}
      viditelne={await zalozkyDochazky(tenantId, scope.branchId)}
      mesic={mesicZAdresy}
    />
  );
  const zpet = odkazZpet(rozsah, odkud, id, (mesicZAdresy ?? dnes?.slice(0, 7)) || "");
  const hlavicka = (
    <>
      <Link href={zpet.href} className="ds-uc-zpet">
        <Ikona klic="zpet" velikost={16} />
        {zpet.popisek}
      </Link>
      <Nadpis oci="Docházka" popis="Odpracované úseky po provozních dnech, úprava a storno.">
        {clovek.full_name}
      </Nadpis>
    </>
  );

  if (!dnes) {
    return (
      <>
        {hlavicka}
        <div style={obal}>
          {zalozky}
          <p className="ds-uc-pruh" role="status">
            <strong>Nepodařilo se zjistit provozní den.</strong> Bez něj se nedá říct, který měsíc je ten
            běžící.{kotva ? " Zkuste to prosím za chvíli znovu." : " Firma zatím nemá žádnou pobočku."}
          </p>
        </div>
      </>
    );
  }

  const tenhleMesic = `${dnes.slice(0, 7)}-01`;
  const mesic =
    mesicZAdresy && `${mesicZAdresy}-01` <= tenhleMesic ? `${mesicZAdresy}-01` : tenhleMesic;
  const obdobi: ObdobiCloveka = mesic < tenhleMesic ? "minuly" : "tento";

  /*
    Peníze: payroll.read s týmž pravidlem jako databáze (vydelky_prehled,
    bod 8) — člověk bez pobočky jen s právem na firemní úrovni. Tohle
    rozhoduje jen o tom, jestli se na ně ptát a kreslit je; databáze bez
    práva stejně nevrátí ani řádek.
  */
  const [sPenezi, spravovane] = await Promise.all([
    hasAccess(tenantId, "payroll.read", clovek.branch_id),
    Promise.all(
      ctx.branches.map(async (b) =>
        (await hasAccess(tenantId, "attendance.manage", b.id)) ? { id: b.id, nazev: b.name } : null,
      ),
    ).then((p) => p.filter((b): b is { id: string; nazev: string } => b !== null)),
  ]);
  // Vlastní docházku upravuje jen majitel (otázka 25) — databáze to hlídá
  // sama, tady se jen nenabízí tlačítko, které by skončilo odmítnutím.
  const smiZapsat = spravovane.length > 0 && (!clovek.je_sam || ctx.jeMajitel);

  /*
    Osobní karta „Měsíc v číslech“ (1. 12. 2026) jen s penězi. Práva
    hlídá databáze (public.mzdova_karta: payroll.read podmínkou
    z vydelky_prehled), tady se jen neptá ten, kdo je nemá. Volba firmy
    „sazby v čistém / v hrubém“ (20261205100000) taky jen s penězi —
    bez nich se o mzdě nepíše nic.
  */
  const [useky, penize, kartaVysledek, sazby, zalohyVysledek, mistaVysledek, prevody] = await Promise.all([
    supabase.rpc("useky_cloveka", { p_tenant: tenantId, p_employee: id, p_mesic: mesic }),
    sPenezi
      ? supabase.rpc("vydelek_cloveka_po_dnech", { p_tenant: tenantId, p_employee: id, p_mesic: mesic })
      : Promise.resolve({ data: null, error: null }),
    sPenezi
      ? supabase.rpc("mzdova_karta", { p_tenant: tenantId, p_mesic: mesic, p_employee: id })
      : Promise.resolve({ data: null, error: null }),
    sPenezi ? nactiSazbyJsou(supabase, tenantId) : Promise.resolve(VYCHOZI_SAZBY),
    // Počet do okénka „Vyplaceno na zálohách" — stejný výpis jako Zálohy.
    sPenezi
      ? supabase.rpc("zalohy_pobocky", {
          p_tenant: tenantId,
          p_od: mesic,
          p_do: konecMesice(mesic),
          p_branch: null,
        })
      : Promise.resolve({ data: null, error: null }),
    ctx.jeMajitel
      ? supabase.rpc("vyplaceni_na_karte", { p_tenant: tenantId, p_employee: id })
      : Promise.resolve({ data: null, error: null }),
    // Převod záloh z dřívějška na kartu (otázka 324) — taky jen s penězi.
    sPenezi ? nactiPrevody(supabase, { tenantId, mesic, employeeId: id }) : Promise.resolve(null),
  ]);
  if (funkceNeexistuje(useky.error)) {
    return (
      <>
        {hlavicka}
        <div style={obal}>
          {zalozky}
          <p className="ds-uc-pruh" role="status">Docházka po dnech bude dostupná po nasazení databáze.</p>
        </div>
      </>
    );
  }
  if (useky.error) throw new DotazSelhal("úseky docházky", useky.error);
  if (penize.error && !funkceNeexistuje(penize.error)) throw new DotazSelhal("výdělek po dnech", penize.error);
  // Nenasazená migrace karty: karta se nekreslí, docházka běží dál.
  if (kartaVysledek.error && !funkceNeexistuje(kartaVysledek.error)) {
    throw new DotazSelhal("osobní karta", kartaVysledek.error);
  }
  const radekKarty = kartaVysledek.error
    ? undefined
    : ((kartaVysledek.data ?? []) as Record<string, unknown>[])[0];
  // Totéž u záloh: nenasazená funkce = bez počtu a bez tlačítka.
  for (const [co, chyba] of [
    ["zálohy člověka", zalohyVysledek.error],
    ["vyplacení z karty", mistaVysledek.error],
  ] as const) {
    if (chyba && !funkceNeexistuje(chyba)) throw new DotazSelhal(co, chyba);
  }
  /*
    Částku okénka dává osobní karta — tu samou odečítá její řádek „Na
    výplatu po zálohách“, takže se nemůžou rozejít. NULL = člověku na
    vlastní kartě se zálohy neukazují (volba firmy): okénko se nekreslí.
  */
  const prevod = prevody?.get(id);
  const kartaCloveka = radekKarty
    ? {
        ...naRadekKarty(radekKarty),
        ...(prevod ? { prevod_haleru: prevod.prevod_haleru, prevod_nejde_od: prevod.nejde_od } : {}),
      }
    : null;
  const zalohHaleru = kartaCloveka?.zalohy_haleru ?? null;
  const zalohyCloveka = zalohyVysledek.error
    ? []
    : ((zalohyVysledek.data ?? []) as ZalohaCloveka[]).filter((z) => z.employee_id === id);
  const mista = mistaVysledek.error ? [] : ((mistaVysledek.data ?? []) as MistoVyplaceni[]);

  const radky = ((useky.data ?? []) as Record<string, unknown>[])
    .map(naRadekUseku)
    .filter((r): r is RadekUseku => r !== null);
  const penizeDnu =
    sPenezi && !penize.error
      ? new Map<string, PenizeDne>(
          ((penize.data ?? []) as { den: string; sazba: number | null; haleru: number | null }[]).map((p) => [
            String(p.den).slice(0, 10),
            // Den bez sazby: NULL, nikdy 0 Kč (zadání mezd, oddíl 6).
            { haleru: p.sazba === null || p.haleru === null ? null : Number(p.haleru) },
          ]),
        )
      : null;
  const dny = seskupitPoDnech(radky, penizeDnu);

  const odkazMesice = (m: string) => adresaCloveka(rozsah, id, { mesic: m.slice(0, 7), odkud });
  const predchozi = posunMesic(mesic, -1);
  const nasledujici = posunMesic(mesic, 1);

  return (
    <>
      {hlavicka}
      <div style={obal}>
        {zalozky}
        {kartaCloveka ? (
          <MzdovaKarta radek={kartaCloveka} mesic={mesic} obdobi={obdobi} sazby={sazby} />
        ) : null}
        <SmenyCloveka
          rozsah={rozsah}
          osoba={{ id, jmeno: clovek.full_name }}
          mesic={mesic}
          obdobi={obdobi}
          dnes={dnes}
          dny={dny}
          penize={penizeDnu}
          sazby={sazby}
          pobocky={Object.fromEntries(ctx.branches.map((b) => [b.id, b.name]))}
          spravovane={spravovane}
          smiZapsat={smiZapsat}
          odkud={odkud}
          predchozi={{ href: odkazMesice(predchozi), mesic: predchozi }}
          nasledujici={nasledujici <= tenhleMesic ? { href: odkazMesice(nasledujici), mesic: nasledujici } : null}
          vysledek={vysledekZAdresy(sp)}
          okenkoZaloh={
            zalohHaleru === null ? null : (
              <VyplacenoNaZalohach mesic={mesic} haleru={zalohHaleru} zalohy={zalohyCloveka} />
            )
          }
          vyplata={
            <VyplatitZCloveka
              rozsah={rozsah}
              osoba={{ id, jmeno: clovek.full_name }}
              mesic={mesic}
              mista={mista}
              pobockaAdresy={scope.branchId}
            />
          }
        />
      </div>
    </>
  );
}

/** Výsledek úpravy nebo storna z adresy (redirect z akce.ts). */
function vysledekZAdresy(sp: {
  ulozeno?: string;
  stornovano?: string;
  chyba?: string;
  text?: string;
  den?: string;
}): Vysledek | null {
  if (sp.chyba === "uprava") {
    return {
      druh: "chyba",
      den: platnyDen(sp.den),
      text: sp.text?.trim() || "Úpravu se nepodařilo uložit. Zkuste to prosím znovu.",
    };
  }
  if (sp.ulozeno) return { druh: "ulozeno", den: platnyDen(sp.ulozeno) };
  if (sp.stornovano) return { druh: "stornovano", den: platnyDen(sp.stornovano) };
  return null;
}

const obal = { padding: "16px", paddingBottom: "32px" } as const;
