import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { getContext, getUser } from "@/lib/authz";
import { bezpecnyRozsah, getCurrentTenantId } from "@/lib/firma";
import { provozniDen } from "@/lib/provozni-den";
import { DotazSelhal, funkceNeexistuje } from "@/lib/supabase/dotaz";
import { getServerSupabase } from "@/lib/supabase/server";
import { platnyMesic, posunMesic } from "@/lib/useky-dochazky";
import Sdeleni from "@/app/sdeleni";
import Nadpis from "../../nadpis";
import DochazkaZalozky from "../zalozky";
import zalozkyDochazky from "../zalozky-prava";
import { potvrditMojiZalohu } from "../zalohy/akce";
import ZalohyKPotvrzeni, { HlaskaPotvrzeniZalohy, type ZalohaKPotvrzeni } from "../zalohy-k-potvrzeni";
import MzdovaKarta, { naRadekKarty } from "../karta";
import { nactiSazbyJsou } from "../nacti-sazby";
import { nactiPrevody } from "../nacti-prevody";
import UcetZamestnance, { type ObdobiUctu, type RadekUctu, type RezimUctu, type Zobrazeni } from "./ucet";

/**
 * Moje docházka → Výdělek a Moje docházka → Zálohy (29. 11. 2026).
 *
 * Do 29. 11. jedna záložka Můj účet (`/dochazka/ucet`, teď přesměrování
 * v next.config.ts) a vedle ní dlaždice výdělku a zálohy k potvrzení na
 * Docházce. Zadání majitele: „oddělit od sebe výdělky, docházku a
 * zálohy, a to zvlášť pro mě a zvlášť pro zaměstnance“
 * (docs/dochazka-menu-navrh.md, oddíl 2).
 *
 * Obě záložky stojí na téže databázové funkci `public.muj_pracovni_ucet`
 * (pracovní účet za měsíc po provozních dnech) — jen každá ukáže jinou
 * půlku. Proto jedno místo, které data načte, a dvě tenké stránky.
 *
 * PRÁVO: žádné. Na vlastní mzdu má právo každý, kdo je propojený se
 * zaměstnancem (zadání mezd, oddíl 4). Funkce nemá parametr
 * zaměstnance — kdo je „já“, říká přihlášení, ne adresa. Rozsah z adresy
 * rozhoduje jen o tom, pod jakou hlavičkou se stránka ukáže; účet je
 * vždycky za celou firmu (zálohy ze všech poboček).
 *
 * Výdělky a zálohy jsou mzdová data: nikdy do jazykového modelu
 * (pravidlo 8).
 */
export default async function StrankaUctu({
  rozsah,
  rezim,
  mesicParam,
  vysledekZalohy,
  duvodZalohy,
}: {
  rozsah: string;
  rezim: RezimUctu;
  mesicParam?: string;
  /** Moje zálohy: výsledek potvrzení v telefonu (`?zaloha=`, `?duvod=`). */
  vysledekZalohy?: string;
  duvodZalohy?: string;
}) {
  // --- 1. Přístup: přihlášený člen firmy, rozsah z adresy ověřený. ---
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

  // Rozsah z adresy je návrh (pravidlo 4): cizí pobočka tu nemá co dělat,
  // ani když účet sám na pobočce nezávisí.
  const scope = bezpecnyRozsah(ctx, rozsah);
  if (!scope) {
    return (
      <Sdeleni nadpis="Sem nemáte přístup">
        Tahle část Foodtabu vám není otevřená. Pokud si myslíte, že by
        měla být, řekněte si správci firmy o úpravu oprávnění.
      </Sdeleni>
    );
  }

  const mesicZAdresy = platnyMesic(mesicParam);
  const aktivni = rezim === "vydelek" ? "muj-vydelek" : "moje-zalohy";
  const zalozky = (
    <DochazkaZalozky
      rozsah={rozsah}
      aktivni={aktivni}
      viditelne={await zalozkyDochazky(tenantId, scope.branchId)}
      mesic={mesicZAdresy}
    />
  );
  const hlavicka = <Hlavicka rezim={rezim} />;

  const supabase = await getServerSupabase();

  // Tentýž dotaz jako Moje docházka: bez záznamu není čí účet ukázat.
  const { data: zaznamy, error: chybaZaznamy } = await supabase
    .from("employees")
    .select("id, branch_id")
    .eq("tenant_id", tenantId)
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .limit(1);
  if (chybaZaznamy) throw new DotazSelhal("zaměstnanci", chybaZaznamy);
  const ja = zaznamy?.[0] as { id: string; branch_id: string | null } | undefined;

  if (!ja) {
    return (
      <>
        {hlavicka}
        <div style={obal}>
          {zalozky}
          <p style={ramecek}>
            <strong>Zatím nemáte zaměstnanecký záznam.</strong> Váš účet
            ještě není propojený se zaměstnancem, takže k němu není co
            ukázat. Doplní to správce firmy.
          </p>
        </div>
      </>
    );
  }

  /*
    ZÁLOHY K POTVRZENÍ (25. 9. 2026) — jen v záložce Zálohy, nahoře:
    sem vede upozornění „Máte zálohu k potvrzení". Jen vlastní a jen
    nepotvrzené hlídá databáze (moje_nepotvrzene_zalohy), ne tenhle
    dotaz. Kreslí se i tehdy, když firma přehled záloh neukazuje
    (otázka 295): převzetí potvrdit musí jít vždycky.

    Nenasazená migrace se promíjí: karta se nekreslí. Jiná chyba
    obrazovku shodí — mlčky zahozená by vypadala jako „žádné
    nepotvrzené" a člověk by se o záloze nedozvěděl.
  */
  let nahore: ReactNode = null;
  if (rezim === "zalohy") {
    const { data: zalohyData, error: chybaZaloh } = await supabase.rpc("moje_nepotvrzene_zalohy", {
      p_tenant: tenantId,
    });
    if (chybaZaloh && !funkceNeexistuje(chybaZaloh)) {
      throw new DotazSelhal("moje nepotvrzené zálohy", chybaZaloh);
    }
    nahore = (
      <>
        <HlaskaPotvrzeniZalohy vysledek={vysledekZalohy} duvod={duvodZalohy} />
        <ZalohyKPotvrzeni
          zalohy={(chybaZaloh ? [] : (zalohyData ?? [])) as ZalohaKPotvrzeni[]}
          rozsah={rozsah}
          akce={potvrditMojiZalohu}
        />
      </>
    );
  }

  /*
    VÝCHOZÍ MĚSÍC = měsíc DNEŠNÍHO PROVOZNÍHO DNE, ne kalendáře serveru
    (pravidlo 11). Na Vercelu běží server v UTC: 1. den v měsíci mezi
    půlnocí a druhou ráno by `new Date()` ukázal ještě minulý měsíc,
    a do začátku provozního dne (day_starts_at) patří noc pořád k němu.

    Kotvou je pobočka z adresy, jinak domovská pobočka člověka, jinak
    první pobočka firmy (majitel pobočku nemá) — stejně jako Výdělky.
  */
  const kotva = scope.branchId ?? ja.branch_id ?? ctx.branches[0]?.id ?? null;
  const dnes = kotva ? await provozniDen(kotva) : null;
  if (!dnes) {
    return (
      <>
        {hlavicka}
        <div style={obal}>
          {zalozky}
          {nahore}
          <p style={ramecek}>
            <strong>Nepodařilo se zjistit provozní den.</strong> Bez něj se
            nedá říct, který měsíc je ten běžící.
            {kotva ? " Zkuste to prosím za chvíli znovu." : " Firma zatím nemá žádnou pobočku."}
          </p>
        </div>
      </>
    );
  }

  const tenhleMesic = `${dnes.slice(0, 7)}-01`;
  /*
    Do budoucna se ve Výdělku nechodí — uzavřená docházka tam z principu
    není. V Zálohách o JEDEN měsíc ano (1. 12. 2026, migrace
    20261203100000): záloha se dá vyplatit dopředu k příštímu měsíci
    a zaměstnanec ji musí najít dřív, než ten měsíc začne.
  */
  const nejdal = rezim === "zalohy" ? posunMesic(tenhleMesic, 1) : tenhleMesic;
  const mesic =
    mesicZAdresy && `${mesicZAdresy}-01` <= nejdal ? `${mesicZAdresy}-01` : tenhleMesic;
  const obdobi: ObdobiUctu =
    mesic < tenhleMesic ? "minuly" : mesic > tenhleMesic ? "pristi" : "tento";

  /*
    OSOBNÍ KARTA „Měsíc v číslech“ (1. 12. 2026) — jen ve Výdělku.
    Vlastní funkce v databázi (public.mzdova_karta, migrace
    20261204100000); bez parametru zaměstnance je to karta přihlášeného,
    práva hlídá ona. Ptá se souběžně s účtem.
  */
  /*
    Volba firmy „sazby v čistém / v hrubém“ (20261205100000): říká, jestli
    jsou částky hrubá, nebo čistá mzda — nápisy i dopočet na kartě.
    Nenasazený sloupec = výchozí hrubá; jiná chyba padá (../nacti-sazby.ts).
  */
  const [ucet, kartaVysledek, sazby] = await Promise.all([
    supabase.rpc("muj_pracovni_ucet", { p_tenant: tenantId, p_mesic: mesic }),
    rezim === "vydelek"
      ? supabase.rpc("mzdova_karta", { p_tenant: tenantId, p_mesic: mesic })
      : Promise.resolve({ data: null, error: null }),
    nactiSazbyJsou(supabase, tenantId),
  ]);
  const { data, error } = ucet;

  // Nenasazená migrace obrazovku neshodí; prominutí JEN pro chybějící
  // funkci, cokoli jiného je porucha a padá (stejně jako Výdělky).
  if (funkceNeexistuje(error)) {
    return (
      <>
        {hlavicka}
        <div style={obal}>
          {zalozky}
          {nahore}
          <p style={ramecek}>Pracovní účet bude dostupný po nasazení databáze.</p>
        </div>
      </>
    );
  }
  if (error) throw new DotazSelhal("můj pracovní účet", error);

  const radky = ((data ?? []) as Record<string, unknown>[]).map(naRadek);

  // Nenasazená migrace karty: karta se nekreslí, účet běží dál. Jiná
  // chyba obrazovku shodí — mlčky chybějící karta by vypadala jako
  // „nic odpracovaného“.
  if (kartaVysledek.error && !funkceNeexistuje(kartaVysledek.error)) {
    throw new DotazSelhal("osobní karta", kartaVysledek.error);
  }
  const radekKarty = kartaVysledek.error
    ? undefined
    : ((kartaVysledek.data ?? []) as Record<string, unknown>[])[0];
  /*
    Převod záloh z dřívějška (otázka 324) na vlastní kartu: až podle
    zaměstnance z karty. Jestli ho člověk uvidí, rozhoduje databáze
    (volba firmy u záloh), jako u záloh samotných.
  */
  const radekMojeKarty = radekKarty ? naRadekKarty(radekKarty) : null;
  const mujPrevod = radekMojeKarty
    ? (await nactiPrevody(supabase, { tenantId, mesic, employeeId: radekMojeKarty.employee_id })).get(
        radekMojeKarty.employee_id,
      )
    : undefined;
  const karta = radekMojeKarty ? (
    <MzdovaKarta
      radek={
        mujPrevod
          ? { ...radekMojeKarty, prevod_haleru: mujPrevod.prevod_haleru, prevod_nejde_od: mujPrevod.nejde_od }
          : radekMojeKarty
      }
      mesic={mesic}
      obdobi={obdobi === "minuly" ? "minuly" : "tento"}
      sazby={sazby}
    />
  ) : null;

  /*
    Volba firmy u záloh. S řádky ji nese každý řádek (databáze ji právě
    uplatnila). Bez řádků se musí přečíst zvlášť: při „neukazovat“
    databáze vynechá dny jen se zálohou, takže měsíc, kdy člověk měl jen
    zálohu, přijde prázdný — a výchozí „odecitat“ by pak mluvilo
    o zálohách a zůstatku, které firma schovává. Číst ji smí každý člen
    firmy (politika tenant_settings_select, sloupcový grant); řádek
    nastavení chybět smí, pak platí výchozí.
  */
  let zobrazeni: Zobrazeni = radky[0]?.zobrazeni ?? "odecitat";
  if (radky.length === 0) {
    const { data: nastaveni, error: chybaNastaveni } = await supabase
      .from("tenant_settings")
      .select("zalohy_zobrazeni")
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (chybaNastaveni) throw new DotazSelhal("nastavení záloh", chybaNastaveni);
    zobrazeni = naZobrazeni((nastaveni as { zalohy_zobrazeni?: unknown } | null)?.zalohy_zobrazeni);
  }

  const predchozi = posunMesic(mesic, -1);
  const nasledujici = posunMesic(mesic, 1);
  const zakladAdresy = rezim === "vydelek" ? "muj-vydelek" : "moje-zalohy";
  const odkaz = (m: string) => `/${rozsah}/dochazka/${zakladAdresy}?mesic=${m.slice(0, 7)}`;

  return (
    <>
      {hlavicka}
      <div style={obal}>
        {zalozky}
        {nahore}
        <UcetZamestnance
          rezim={rezim}
          radky={radky}
          zobrazeni={zobrazeni}
          sazby={sazby}
          mesic={mesic}
          obdobi={obdobi}
          predchozi={{ href: odkaz(predchozi), mesic: predchozi }}
          nasledujici={nasledujici <= nejdal ? { href: odkaz(nasledujici), mesic: nasledujici } : null}
          karta={karta}
        />
      </div>
    </>
  );
}

/** Hlavička jako na Moje docházce: jeden h1, záložky pod ním. */
function Hlavicka({ rezim }: { rezim: RezimUctu }) {
  return (
    <Nadpis
      oci="Provoz"
      popis={
        rezim === "vydelek"
          ? "Můj výdělek: odpracováno a výdělek podle sazby po dnech, orientačně."
          : "Moje zálohy: k potvrzení, po dnech a kolik zbývá k výplatě."
      }
    >
      Moje docházka
    </Nadpis>
  );
}

/**
 * Řádek z databáze. U peněz se NULL nepřevádí na nulu — NULL tu znamená
 * „bez sazby“ nebo „firma to neukazuje“, a nula by lhala.
 */
function naRadek(r: Record<string, unknown>): RadekUctu {
  const neboNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const zobrazeni = naZobrazeni(r.zobrazeni);
  return {
    den: String(r.den),
    odpracovano_minut: Number(r.odpracovano_minut ?? 0),
    hodinova_haleru: neboNull(r.hodinova_haleru),
    vydelano_haleru: neboNull(r.vydelano_haleru),
    sazba_chybi: r.sazba_chybi === true,
    zalohy_haleru: neboNull(r.zalohy_haleru),
    zaloh: neboNull(r.zaloh),
    zaloh_nepotvrzenych: neboNull(r.zaloh_nepotvrzenych),
    zustatek_haleru: neboNull(r.zustatek_haleru),
    zustatek_neuplny: r.zustatek_neuplny === true,
    zobrazeni,
  };
}

/** Volba firmy; neznámá hodnota nebo žádná = výchozí „odecitat“ (jako app.nastaveni). */
function naZobrazeni(v: unknown): Zobrazeni {
  return v === "jen_ukazat" || v === "neukazovat" ? v : "odecitat";
}

const obal = { padding: "16px", paddingBottom: "32px" } as const;

const ramecek = {
  margin: 0,
  padding: "10px 12px",
  border: "1px solid var(--pozor)",
  borderRadius: "var(--radius-sm)",
  background: "var(--pozor-bg)",
  color: "var(--pozor)",
  fontSize: "14px",
} as const;
