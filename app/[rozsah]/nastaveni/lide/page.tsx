import Link from "next/link";
import { redirect } from "next/navigation";

import { getUser, hasAccess, smiSpravovatPrava } from "@/lib/authz";
import type { Cekajici } from "@/lib/ceka-na-opravneni";
import { getCurrentTenantId, zkusPristup } from "@/lib/firma";
import { adresaArchivu, popisekArchivu, rozdelitLidi } from "@/lib/lide-archiv";
import { prvniDenMesice, sazbaZaHodinu } from "@/lib/mzdy";
import { smimPridelit } from "@/lib/prideleni";
import { DotazSelhal, funkceNeexistuje, seznam } from "@/lib/supabase/dotaz";
import { getServerSupabase } from "@/lib/supabase/server";
import { nactiLimitySchvalovani, PRAVO_SCHVALOVAT, smiUdelitSchvalovani } from "@/lib/schvalovani";
import { kratkyUvazek, UVAZKY } from "@/lib/uvazky";
import { BARVY_LIDI, NAZVY_BAREV_LIDI } from "@/lib/barvy-lidi";
import ZnackaOsoby from "@/app/znacka-osoby";
import { SeznamCekajicich } from "../../ceka-na-opravneni";
import Ikona from "../../ikona";
import Sdeleni from "@/app/sdeleni";
import Nadpis from "../../nadpis";
import { nastavitSazbu, upravitZamestnance, smazatZamestnance } from "./akce";
import PolePozice from "./pole-pozice";
import PanelOpravneni from "./panel-opravneni";
import LimitSchvalovani from "../limit-schvalovani";
import PanelPinu from "./pin";
import SmazatZamestnance from "./smazani";
import VystavitPozvankuFormular from "./vystaveni";
import CekajiciPozvanky, { type CekajiciPozvankaFirmy } from "./cekajici-pozvanky";

export const dynamic = "force-dynamic";

type Zamestnanec = {
  id: string;
  full_name: string;
  position_id: string | null;
  branch_id: string | null;
  // Úsek — do jakého týmu člověk patří (Kuchyně, Bar, Vedení), jiná
  // osa než position_id. Viz nastaveni/useky/.
  usek_id: string | null;
  user_id: string | null;
  employment_type: string;
  started_on: string | null;
  /** Klic z palety, nebo null. Prazdno je platny stav: bez barvy. */
  color: string | null;
  active: boolean;
  deleted_at: string | null;
  /**
   * Majitel firmy. Od 9. 9. 2026 je majitelství vlastnost ČLOVĚKA,
   * ne role u členství: Šéfík může být v rozpisu vedený jako
   * provozní a majitelem být pořád.
   */
  je_majitel: boolean;
};

/**
 * Nastavení → Lidé a pozvánky
 *
 * Seznam zaměstnanců s možností přidat, upravit a přesunout do Archivu.
 * Brigádník bez účtu je normální stav, ne chyba.
 *
 * ARCHIV (2. 12. 2026): kdo je v Archivu (`deleted_at`), v tabulce
 * NENÍ — do té doby tu stál zašedle napořád. Je na vlastní obrazovce
 * `./archiv`, odkud ho jde vrátit. Rozděluje `rozdelitLidi`
 * (lib/lide-archiv.ts), jedna funkce pro obě obrazovky.
 */
export default async function NastaveniLide({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>;
  searchParams: Promise<{
    chyba?: string;
    text?: string;
    ulozeno?: string;
    upravuji?: string;
    opravneni?: string;
    kdo?: string;
    mail?: string;
    /** Oprávnění uložené člověku bez účtu — začne platit po přihlášení. */
    bezuctu?: string;
    /** Účet má, pozvánku nepřijal — rozsah se doplní po přijetí. */
    bezclenstvi?: string;
    pozice?: string;
    nazev?: string;
    /** Komu se přiděluje PIN. Samotný PIN adresou NIKDY nechodí. */
    pin?: string;
    /** Formulář pozvánky rovnou rozbalený (odkaz „Pozvat z Lidí" z okna čekajících). */
    pozvat?: string;
    /** Po uložení limitu schvalování (krok 4): 'ulozen' | 'zrusen'. */
    limit?: string;
    limit_chyba?: string;
    /** Jméno člověka, který se právě přesunul do Archivu / vrátil z něj. */
    archivovano?: string;
    vraceno?: string;
  }>;
}) {
  const { rozsah } = await params;
  const {
    chyba,
    text: textChyby,
    ulozeno,
    upravuji,
    opravneni: opravneniProId,
    kdo: kdoUlozen,
    mail: chybaMailu,
    bezuctu,
    bezclenstvi,
    pozice: poziceStav,
    nazev: nazevPozice,
    pin: pinProId,
    pozvat,
    limit: limitStav,
    limit_chyba: limitChyba,
    archivovano,
    vraceno,
  } = await searchParams;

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
        Správa lidí je otevřená jen oprávněním s právem <code>people.manage</code>.
      </Sdeleni>
    );
  }

  const { ctx } = pristup;
  const supabase = await getServerSupabase();

  // Kdo je přihlášený. Vlastní členství měnit nejde ani vlastníkem —
  // panel to má říct dřív, než na to člověk klikne.
  const uzivatel = await getUser();

  // Zaměstnanci
  const zamestnanci = await seznam<Zamestnanec>(
    "zaměstnanci firmy",
    supabase
      .from("employees")
      .select(
        "id, full_name, position_id, branch_id, usek_id, user_id, employment_type, started_on, active, deleted_at, color, je_majitel",
      )
      .eq("tenant_id", tenantId)
      .order("full_name"),
  );

  /*
    Kdo je v Lidech a kdo v Archivu. Dotaz bere všechny (majitelé
    a čekající pozvánky potřebují i archivované), tabulka, úprava,
    oprávnění, PIN a pozvánka jen ŽIVÉ — na člověka v Archivu se
    nesahá, dokud se nevrátí.
  */
  const { zivi, archiv } = rozdelitLidi(zamestnanci ?? []);

  /*
    Pozice. Sloupec se jmenuje `label`, ne `name` — dotaz se tu dřív ptal
    na `name`, tiše selhal a rozbalovátko proto nabízelo jen „Neurčeno“,
    i kdyby v tabulce nějaká pozice byla.

    Do nabídky jdou jen aktivní; vyřazená se přestane nabízet u nových,
    ale u lidí, kteří ji mají, zůstane vidět (proto se níž hledá ve všech).
  */
  const vsechnyPozice = await seznam<{
    id: string;
    label: string;
    active: boolean;
  }>(
    "pozice firmy",
    supabase
      .from("positions")
      .select("id, label, active")
      .eq("tenant_id", tenantId)
      .order("label"),
  );
  const nabizenePozice = vsechnyPozice
    .filter((p) => p.active)
    .map((p) => ({ id: p.id, label: p.label }));

  // Úseky pro výběr u zaměstnance — jiná osa než Zařazení, viz nastaveni/useky/.
  const vsechnyUseky = await seznam<{ id: string; nazev: string; active: boolean }>(
    "úseky firmy",
    supabase
      .from("useky")
      .select("id, nazev, active")
      .eq("tenant_id", tenantId)
      .order("nazev"),
  );
  const nabizeneUseky = vsechnyUseky.filter((u) => u.active);
  const nazvyUseku = new Map(vsechnyUseky.map((u) => [u.id, u.nazev]));

  /*
    Která zařazení smí ten, kdo je otevřel, vůbec přidělit.

    Nabídne se jen to, co má sám (docs/pravidlo-neprideluj-vic.md).
    Je to POHODLÍ, ne ochrana — rozhodnutí padá ve spoušti
    `trg_strop_zarazeni` a v politikách, takže i kdyby se sem zařazení
    propašovalo, databáze ho odmítne.

    Počítá se jen z práv ŽIVÝCH modulů — stejně jako na obrazovce
    Oprávnění a stejně jako `app.ziva_prava_zarazeni` v databázi.
    Šablona Účetní nosí i finance.read; bez modulu Finance to nikomu
    nic neotevírá, a kdyby se to počítalo, nešlo by to zařazení
    nabídnout ani majiteli.
  */
  const zarazeniFirmy = vsechnyPozice;

  /*
    Popisek a pořadí přibyly kvůli zaškrtávátkům u člověka (zadání 6.2).
    „Vidět rozpis směn" je věta pro člověka, `shifts.read` je klíč pro
    databázi — na obrazovce nesmí stát klíč.
  */
  const katalogPrav = await seznam<{
    key: string;
    module_key: string;
    label: string;
    sort_order: number;
  }>(
    "katalog práv",
    supabase
      .from("permissions")
      .select("key, module_key, label, sort_order")
      .order("sort_order"),
  );

  const zapnuteModuly = new Set<string>(
    ctx.modules.filter((m) => m.active).map((m) => String(m.key)),
  );
  const ziva = new Set(
    katalogPrav.filter((p) => zapnuteModuly.has(p.module_key)).map((p) => p.key),
  );

  const vazby = await seznam<{ position_id: string; permission_key: string }>(
    "oprávnění zařazení",
    supabase
      .from("position_permissions")
      .select("position_id, permission_key")
      .eq("tenant_id", tenantId),
  );

  const pravaZarazeni = new Map<string, string[]>();
  for (const v of vazby) {
    if (!ziva.has(v.permission_key)) continue;
    if (!pravaZarazeni.has(v.position_id)) pravaZarazeni.set(v.position_id, []);
    pravaZarazeni.get(v.position_id)!.push(v.permission_key);
  }

  /*
    Právo „Schvalovat nákupy a platby" (Finance Fáze 0, krok 4) přiděluje
    jen majitel nebo ten, kdo sám schvaluje bez limitu a za celou firmu
    (app.smi_udelit_schvalovani). Ostatním se zaškrtávátko ani zařazení
    s tím právem nenabízí — jinak by uložení spadlo v databázi.
  */
  const smiUdelit = await smiUdelitSchvalovani(supabase, tenantId);

  const nabizenaZarazeni = zarazeniFirmy
    .filter((z) => smiUdelit || !(pravaZarazeni.get(z.id) ?? []).includes(PRAVO_SCHVALOVAT))
    .filter((z) =>
      smimPridelit(ctx, {
        // Majitel není zařazení — tudy nikdy neprochází.
        isOwner: false,
        prava: pravaZarazeni.get(z.id) ?? [],
      }),
    )
    .map((z) => ({ id: z.id, label: z.label }));

  /*
    ZAŠKRTÁVÁTKA OPRÁVNĚNÍ U ČLOVĚKA (zadání 6.2).

    Nabízí se jen práva ŽIVÝCH modulů — stejně jako na obrazovce
    Oprávnění. Kdyby se nabízela i mrtvá, dala by se zaškrtnout a nic
    by neotevřela.

    A nabízí se jen to, co má přihlášený sám: strop „nikdo nepřidělí
    víc, než má sám" platí i na výjimky (zadání 5.5), jinak by se jím
    dal obejít výběr zařazení.
  */
  const nabizenaPrava = katalogPrav
    .filter((p) => ziva.has(p.key))
    .filter((p) => smiUdelit || p.key !== PRAVO_SCHVALOVAT)
    .filter((p) => smimPridelit(ctx, { isOwner: false, prava: [p.key] }))
    .map((p) => ({ key: p.key, label: p.label }));

  /*
    Výjimky toho člověka, kterému se zrovna přiděluje. `granted = false`
    je platná hodnota, ne chybějící údaj — proto mapa na boolean, ne
    seznam klíčů.
  */
  const vyjimkyCloveka: Record<string, boolean> = {};
  if (opravneniProId) {
    const radky = await seznam<{ permission_key: string; granted: boolean }>(
      "výjimky člověka",
      supabase
        .from("employee_permissions")
        .select("permission_key, granted")
        .eq("tenant_id", tenantId)
        .eq("employee_id", opravneniProId),
    );
    for (const r of radky) vyjimkyCloveka[r.permission_key] = r.granted;
  }

  /*
    Měnit oprávnění smí `settings.manage`, ne `people.manage`.

    Je to schválně a je to zpřísnění, které zavedla migrace
    20260901090000 s odůvodněním „kdo zakládá lidi, nesmí rozhodovat,
    kdo vidí mzdy". Formulář zaměstnance běží pod `people.manage` —
    kdyby se tu zaškrtávátka daly ukládat, otevřela by se ta díra
    jinými dveřmi. Vedoucí je proto vidí, ale neuloží.

    Ptá se na FIRMU, ne na pobočku z adresy (`smiSpravovatPrava`). Do
    25. 9. 2026 tu šel do `hasAccess` slug z adresy místo id pobočky,
    databáze ho odmítla a zaškrtávátka byla zamčená i majiteli.
  */
  const smiMenitPrava = await smiSpravovatPrava(tenantId);

  /*
    Členství drží už jen ROZSAH a to, že člověk do firmy patří.
    Oprávnění nese zařazení u zaměstnance — proto se `role_id` nečte:
    zůstalo v tabulce, ale o ničem nerozhoduje.

    Sloupec v seznamu je kvůli tomu, že pozvánka smí přijít bez
    oprávnění (docs/pozvanky-zadani.md): u takového člověka musí stát
    „čeká na přidělení“, ne prázdno. Prázdné políčko vypadá jako chyba
    a nikdo podle něj nepozná, že se na něj ještě čeká.
  */
  const clenstvi = await seznam<{
    id: string;
    user_id: string;
    scope: string;
  }>(
    "členství ve firmě",
    supabase
      .from("memberships")
      .select("id, user_id, scope")
      .eq("tenant_id", tenantId)
      .eq("status", "active"),
  );
  const nazevZarazeni = new Map(vsechnyPozice.map((p) => [p.id, p.label]));

  /*
    Poslední majitel se nesmí dát odebrat (docs/vlastniku-muze-byt-vic.md).

    Rozhodnutí padá ve spoušti v databázi; tohle je jen druhá obranná
    linie — tlačítko se nenabídne a je u toho vysvětlení. Bez ní by
    člověk klikl a dostal chybu, kterou nečekal.

    Nenasazená migrace se promíjí: než projde, funkce v databázi není
    a chová se to jako dosud. Zamknout Smazat u všech kvůli nedeplojnuté
    funkci by bylo horší.
  */
  /*
    Majitelství se od 9. 9. 2026 čte ze `employees.je_majitel`, ne
    z `roles.is_owner` u členství. Kdyby se to nechalo, jak bylo,
    vrátilo by to `false` pro KAŽDÉHO: zmizelo by „(jediný)“
    a odemklo by se Smazat u posledního majitele.
  */
  const majitele = new Set(zivi.filter((z) => z.je_majitel).map((z) => z.id));
  const jeMajitel = (zamestnanecId: string | null) =>
    zamestnanecId != null && majitele.has(zamestnanecId);

  const { data: pocetMajitelu } = await supabase.rpc("pocet_majitelu", {
    p_tenant: tenantId,
  });
  const posledniMajitel = (zamestnanecId: string | null) =>
    typeof pocetMajitelu === "number" &&
    pocetMajitelu === 1 &&
    jeMajitel(zamestnanecId);

  /*
    KDO ČEKÁ NA OPRÁVNĚNÍ — táž data jako okno při přihlášení
    (app/[rozsah]/ceka-na-opravneni.tsx). Okno se zavírá „Teď ne“ a do
    dalšího přihlášení by čekající nebylo kde najít; upozornění „přijal
    pozvánku“ sem vede, když člověk v Lidech záznam nemá (hlášení
    25. 9. 2026).

    Chyba se nevyhazuje: bez migrace 20260925150000 vrací funkce starý
    tvar (jméno bez důvodu) a karta se ukáže i tak. Kdyby selhala celá,
    Lidé kvůli ní padat nemají — čekající zůstanou v okně a ve zvonečku.
  */
  const { data: cekajiciData } = await supabase.rpc("cekaji_na_opravneni", {
    p_tenant: tenantId,
  });
  const cekajici = (cekajiciData ?? []) as Cekajici[];

  /*
    Účty lidí, zamaskovaně (k***@email.cz). Formulář pozvánky podle toho
    předem řekne, že člověk účet už má a že pozvánka na jinou adresu ho
    přesune — a že to smí jen majitel (20260925150000, hlavička B).
    Bez migrace se jen neukáže adresa; rozhoduje stejně databáze.
  */
  const { data: uctyData } = await supabase.rpc("ucty_lidi", { p_tenant: tenantId });
  const ucty = new Map(
    ((uctyData ?? []) as { employee_id: string; ucet: string | null }[]).map((u) => [
      u.employee_id,
      u.ucet,
    ]),
  );

  /*
    ČEKAJÍCÍ POZVÁNKY — aby šly zrušit (20260925150000, oddíl 11).
    Čte je jen správce lidí za celou firmu (politika `invitations_manage`);
    ostatním dotaz vrátí prázdno a karta se neukáže. Sloupce vyjmenované:
    otisk tokenu se přes API nečte (20260826180000).

    Chyba se nevyhazuje: bez migrace neexistuje `nahrazuje_ucet` a dotaz
    spadne celý — Lidé kvůli tomu padat nemají, karta jen nebude.
  */
  const { data: pozvankyData } = await supabase
    .from("invitations")
    .select("id, employee_id, channel, email, phone, expires_at, nahrazuje_ucet")
    .eq("tenant_id", tenantId)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("expires_at", { ascending: true });
  const cekajiciPozvanky: CekajiciPozvankaFirmy[] = (
    (pozvankyData ?? []) as {
      id: string;
      employee_id: string | null;
      channel: string;
      email: string | null;
      phone: string | null;
      expires_at: string;
      nahrazuje_ucet: string | null;
    }[]
  ).map((p) => {
    // Pozvánka pro člověka, kterého mezitím přesunuli do Archivu, se
    // nepřijme („už ve firmě v Lidech není") — ať je vidět, že patří zrušit.
    const z = p.employee_id ? (zamestnanci ?? []).find((x) => x.id === p.employee_id) : null;
    return {
      id: p.id,
      jmeno: p.employee_id
        ? z && !z.deleted_at
          ? z.full_name
          : `${z?.full_name ?? "Člověk"} (v Archivu)`
        : null,
      kontakt: (p.channel === "sms" ? p.phone : p.email) ?? "",
      presun: Boolean(p.nahrazuje_ucet),
      expires_at: p.expires_at,
    };
  });

  /*
    Podklad pro panel přidělení. Načítá se jen pro toho jednoho člověka,
    kterého má vedoucí zrovna otevřeného — rozsahy všech by byl dotaz
    navíc kvůli sloupci, který v tabulce stejně není.
  */
  const prideluje = opravneniProId
    ? zivi.find((z) => z.id === opravneniProId) ?? null
    : null;

  // Limity schvalování čte jen ten, kdo je smí nastavit (krok 4).
  const limityProPanel = prideluje && smiUdelit
    ? await nactiLimitySchvalovani(supabase, tenantId)
    : null;

  const clenstviProPanel = prideluje?.user_id
    ? clenstvi.find((m) => m.user_id === prideluje.user_id) ?? null
    : null;

  const pobockyClena = clenstviProPanel
    ? await seznam<{ branch_id: string }>(
        "pobočky členství",
        supabase
          .from("membership_branches")
          .select("branch_id")
          .eq("membership_id", clenstviProPanel.id),
      )
    : [];

  const upravujeId = upravuji ? String(upravuji) : null;
  const upravuje = upravujeId ? zivi.find((z) => z.id === upravujeId) ?? null : null;

  /*
    Sazby. Zadání §4 na to upozorňuje zvlášť: people.manage NESTAČÍ.
    Kdo spravuje lidi, nemusí vidět na mzdy — v malém provozu to bývá
    dokonce jeden člověk a jeho účetní. Sloupec se proto neváže na
    právo, kterým se sem člověk dostal.

    Chyba se nevyhazuje ze stejného důvodu jako u dlaždice na Docházce:
    dokud není nasazená migrace se sazbami, sloupec se prostě nekreslí
    a správa lidí funguje dál.
  */
  /*
    Dvě obranné linie (pravidlo 3). Tahle je ta v aplikaci: bez
    payroll.read se na sazby ani neptáme. Druhá je v databázi —
    employee_earnings bez toho práva nevrátí ani řádek, takže i kdyby se
    tenhle řádek jednou pokazil, ven se nic nedostane.

    Ptáme se bez pobočky: rozsah dořeší can_read_scoped uvnitř funkce
    u každého člověka zvlášť (pravidlo 4). Kdo má právo jen na jednu
    pobočku, dostane jen její lidi.
  */
  const smiCistSazby = await hasAccess(tenantId, "payroll.read", null);

  const sazby = new Map<string, number | null>();
  let sazbyDostupne = false;

  if (smiCistSazby) {
    const { data: vydelky, error: sazbyChyba } = await supabase.rpc(
      "employee_earnings",
      {
        p_tenant: tenantId,
        p_mesic: prvniDenMesice(new Date()),
        p_branch: null,
      },
    );

    // Nenasazená migrace sloupec jen schová. Cokoli jiného je porucha
    // a musí být slyšet — tiše skrytá sazba vypadá stejně jako sazba,
    // kterou nikdo nezadal.
    if (sazbyChyba && !funkceNeexistuje(sazbyChyba)) {
      throw new DotazSelhal("výdělky zaměstnanců", sazbyChyba);
    }
    sazbyDostupne = !sazbyChyba;

    for (const v of (vydelky ?? []) as {
      employee_id: string;
      hodinova_haleru: number | null;
    }[]) {
      sazby.set(v.employee_id, v.hodinova_haleru);
    }
  }

  const smiVidetSazby = smiCistSazby && sazbyDostupne;

  // Zadávat sazby je jiné právo než je vidět. payroll.manage v katalogu
  // i v PERMISSIONS je, takže kontrola v aplikaci tady být může —
  // rozhodnutí ale stejně padá v public.set_rate.
  const smiZadavatSazby = await hasAccess(tenantId, "payroll.manage", null);

  /*
    PIN přiděluje ten, kdo spravuje docházku (pravidlo 2 — podle
    práva, ne podle názvu role). Průzor si to ověří znovu na
    pobočce toho člověka; tady se jen rozhoduje o kreslení.
  */
  const smiPin = await hasAccess(tenantId, "attendance.manage", null);

  /*
    Docházka člověka po dnech (27. 9. 2026) — odkaz v nabídce řádku.
    Stejná otázka jako vstup na tu obrazovku: attendance.read v rozsahu
    z adresy. Co z docházky kdo uvidí, rozhoduje databáze po záznamu.
  */
  const vidiDochazku = await hasAccess(tenantId, "attendance.read", pristup.scope.branchId);

  /*
    Stav PINu a návrh nového. Návrh chodí z databáze, protože jen ona
    ví, který je na té pobočce volný — vygenerovat ho v prohlížeči by
    znamenalo hádat a nechat se odmítnout až při uložení.
  */
  async function panelPinu(id: string) {
    const clovek = zivi.find((z) => z.id === id);
    if (!clovek) return null;

    const { data: pinRadek } = await supabase
      .from("employee_pins")
      .select("employee_id, nastaven_kdy")
      .eq("employee_id", id)
      .maybeSingle();

    const { data: navrh } = await supabase.rpc("navrh_pinu", {
      p_tenant: tenantId,
      p_employee: id,
    });

    return (
      <PanelPinu
        rozsah={rozsah}
        zamestnanec={clovek.id}
        jmeno={clovek.full_name}
        maUcet={Boolean(clovek.user_id)}
        maPin={Boolean(pinRadek)}
        nastavenKdy={(pinRadek?.nastaven_kdy as string | null) ?? null}
        navrh={(navrh as string | null) ?? null}
      />
    );
  }

  return (
    <>
      <Nadpis
        oci="Nastavení"
        popis="Přidávejte zaměstnance, brigádníky a hosty. Bez účtu se tu objeví, až si někdo vystaví pozvánku."
      >
        Lidé
      </Nadpis>

      {cekajici.length > 0 ? (
        <section id="cekaji" className="ds-plocha" style={{ marginBottom: "24px" }}>
          <div className="ds-plocha-hlava">
            <Ikona klic="lide" />
            <h2>Čekají na oprávnění</h2>
          </div>
          <p style={{ margin: "0 0 6px", fontSize: "13.5px", color: "var(--muted)", maxWidth: "62ch" }}>
            Jsou ve firmě, ale zatím nemají odkud vzít ani jedno oprávnění —
            v aplikaci vidí jen své údaje.
          </p>
          <SeznamCekajicich rozsah={rozsah} lide={cekajici} />
        </section>
      ) : null}

      {/*
        key je tu podstatné, ne kosmetika.

        Políčka jsou neřízená (defaultValue), a ta se v Reactu uplatní
        JEN při připojení prvku. Když se z jednoho zaměstnance přejde na
        druhého, je to pořád tentýž <form> na tomtéž místě stromu —
        React DOM ponechá a novou výchozí hodnotu zahodí. Formulář pak
        ukazuje údaje předchozího člověka, zatímco tabulka vedle je
        správně, protože ta je jen text.

        Nebezpečné to je proto, že se ta cizí hodnota uloží: kdo otevře
        Upravit a dá Uložit, zapíše tomu člověku typ poměru někoho
        jiného. Přesně tak se u jedné zaměstnankyně přepsalo HPP na Jiné.

        Změna key přinutí React formulář zahodit a postavit znovu, takže
        se výchozí hodnoty vezmou z nového záznamu.
      */}
      <form
        key={upravuje?.id ?? "novy"}
        action={upravitZamestnance}
        style={{ ...formular, marginBottom: "24px" }}
      >
        <input type="hidden" name="rozsah" value={rozsah} />
        {upravuje && <input type="hidden" name="id" value={upravuje.id} />}

        <div style={{ display: "grid", gap: "16px", maxWidth: "620px" }}>
          <label style={formularLabel}>
            <span>Jméno *</span>
            <input
              name="jmeno"
              defaultValue={upravuje?.full_name ?? ""}
              required
              maxLength={200}
              style={inputPole}
            />
          </label>

          <PolePozice
            pozice={nabizenePozice}
            vybrana={upravuje?.position_id ?? ""}
            stylLabel={formularLabel}
            stylSelect={selectPole}
            stylInput={inputPole}
          />

          <label style={formularLabel}>
            <span>Pobočka</span>
            <select name="pobocka" defaultValue={upravuje?.branch_id ?? ""} style={selectPole}>
              <option value="">— Firemní —</option>
              {ctx.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>

          {/*
            Úsek — do jakého týmu člověk patří (Kuchyně, Bar, Vedení).
            Nepovinné a JINÁ VĚC než Zařazení výš: zařazení je čím
            člověk je a co smí, úsek je kam patří organizačně a podle
            čeho se rozpis směn seskupuje. Seznam se spravuje
            v Nastavení → Úseky.
          */}
          <label style={formularLabel}>
            <span>Úsek</span>
            <select name="usek" defaultValue={upravuje?.usek_id ?? ""} style={selectPole}>
              <option value="">— Neurčeno —</option>
              {nabizeneUseky.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nazev}
                </option>
              ))}
            </select>
            {nabizeneUseky.length === 0 ? (
              <span style={{ fontSize: "12px", textTransform: "none", letterSpacing: 0 }}>
                Firma zatím žádný úsek nemá. Založí se v Nastavení → Úseky.
              </span>
            ) : null}
          </label>

          <label style={formularLabel}>
            <span>Typ pracovního poměru</span>
            <select name="typ" defaultValue={upravuje?.employment_type ?? "hpp"} style={selectPole}>
              {UVAZKY.map((u) => (
                <option key={u.kod} value={u.kod}>
                  {u.nazev}
                </option>
              ))}
            </select>
          </label>

          {/*
            Barva v rozpisu.

            Nepovinná pomůcka: v kalendáři je u jména čtvereček, ať se
            týden dá přejet očima. Jméno je tam napsané tak jako tak,
            takže barva nic nenese sama.

            Volba „bez barvy“ je první a je to platný stav, ne prázdné
            pole. U NOVÉHO člověka znamená „přiděl volnou“ — to udělá
            databáze; u stávajícího „žádnou“.

            Rádia, ne rozbalovátko: devět odstínů má být vidět naráz
            i s názvem. Stejně to má výběr barvy pobočky.
          */}
          <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
            <legend style={{ ...formularLabel, padding: 0 }}>Barva v rozpisu</legend>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "8px",
                marginTop: "8px",
              }}
            >
              <label style={volbaBarvy}>
                <input
                  type="radio"
                  name="barva"
                  value=""
                  defaultChecked={!upravuje?.color}
                  style={{ accentColor: "var(--ink)" }}
                />
                <span
                  aria-hidden="true"
                  style={{
                    width: "10px",
                    height: "10px",
                    borderRadius: "3px",
                    border: "1px solid var(--line-2)",
                    flex: "none",
                  }}
                />
                <span>{upravuje ? "Bez barvy" : "Přidělit volnou"}</span>
              </label>

              {BARVY_LIDI.map((klic) => (
                <label key={klic} data-osoba={klic} style={volbaBarvy}>
                  <input
                    type="radio"
                    name="barva"
                    value={klic}
                    defaultChecked={klic === upravuje?.color}
                    style={{ accentColor: "var(--osoba)" }}
                  />
                  {/*
                    Čtvereček, ne kolečko — kolečko má výběr barvy
                    pobočky a ty dvě věci se nesmějí plést.
                  */}
                  <span
                    aria-hidden="true"
                    style={{
                      width: "10px",
                      height: "10px",
                      borderRadius: "3px",
                      background: "var(--osoba)",
                      flex: "none",
                    }}
                  />
                  {/* Barva nikdy nestojí sama — vedle čtverečku je název. */}
                  <span>{NAZVY_BAREV_LIDI[klic]}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {/*
            Nástup je nepovinný. U brigádníka, kterého někdo zapsal
            zpětně, se datum často neví — prázdné pole je poctivější
            než dnešek dosazený za něj.
          */}
          <label style={formularLabel}>
            <span>Nástup</span>
            <input
              name="nastup"
              type="date"
              defaultValue={upravuje?.started_on ?? ""}
              style={inputPole}
            />
          </label>

          {chyba && (
            <p className="hlaska-chyba">
              {popisChyby(chyba)}
              {textChyby ? ` (${textChyby})` : ""}
            </p>
          )}
          {/*
            Člověk bez účtu nebo bez přijaté pozvánky nedostal nic —
            nemá kam. Hláška to proto nesmí tvrdit; říká, kdy to začne
            platit. Dřív tyhle dva případy chodily jako `?chyba=`
            a kreslily se červeně, přestože se všechno uložilo.
          */}
          {ulozeno === "opravneni" ? (
            <p style={{ margin: "0 0 16px", fontSize: "14px", color: "var(--dobre)" }}>
              Oprávnění uloženo{kdoUlozen ? ` — ${kdoUlozen}` : ""}.{" "}
              {bezuctu
                ? "Začne platit, až se přihlásí. Rozsah (firma/pobočka) se nastaví po přijetí pozvánky."
                : bezclenstvi
                  ? "Rozsah (firma/pobočka) se doplní, až přijme pozvánku."
                  : chybaMailu
                    ? `Upozornění v aplikaci má, ale e-mail neodešel: ${chybaMailu}.`
                    : "Dostal upozornění v aplikaci i e-mailem."}
            </p>
          ) : null}
          {ulozeno && ulozeno !== "opravneni" ? (
            <p style={{ ...chybaHlaska, color: "var(--good)" }}>Uloženo.</p>
          ) : null}

          {/*
            Když někdo napíše „číšník“ a v databázi je „Číšník“, druhá
            pozice nevznikne. Mlčet by bylo horší než to říct: člověk by
            čekal svůj zápis a našel cizí velké písmeno.
          */}
          {poziceStav === "existujici" && nazevPozice ? (
            <p style={{ ...chybaHlaska, color: "var(--muted)" }}>
              Pozice {nazevPozice} už existuje, použil jsem ji.
            </p>
          ) : null}

          <div style={{ display: "flex", gap: "12px" }}>
            <button type="submit" className="ft-tl ft-tl-hlavni">
              {upravuje ? "Uložit" : "Přidat"}
            </button>
            {upravuje && (
              <Link
                href={`/${rozsah}/nastaveni/lide`}
                className="ft-tl ft-tl-vedlejsi"
              >
                Storno
              </Link>
            )}
          </div>
        </div>
      </form>

      {/*
        Sazba má vlastní formulář, ne políčko v tom nahoře. Zakládá
        totiž nový řádek historie, ne úpravu zaměstnance — a „od kdy
        platí“ je otázka, kterou u jména ani pobočky nikdo neřeší.
      */}
      {upravuje && smiZadavatSazby ? (
        <form
          key={`sazba-${upravuje.id}`}
          action={nastavitSazbu}
          style={{ ...formular, marginBottom: "24px" }}
        >
          <input type="hidden" name="rozsah" value={rozsah} />
          <input type="hidden" name="zamestnanec" value={upravuje.id} />

          <p style={{ margin: "0 0 4px", fontSize: "16px", color: "var(--ink)" }}>
            Hodinová sazba — {upravuje.full_name}
          </p>
          <p
            style={{
              margin: "0 0 16px",
              fontSize: "13px",
              color: "var(--muted)",
              maxWidth: "62ch",
            }}
          >
            Zadáním vznikne nový záznam. Starý zůstane, takže se
            už uzavřené měsíce nepřepočítají. Sazba platí od zadaného dne
            dál.
          </p>

          <div
            style={{
              display: "grid",
              gap: "16px",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              maxWidth: "620px",
            }}
          >
            <label style={formularLabel}>
              <span>Sazba v Kč za hodinu *</span>
              <input
                name="koruny"
                inputMode="decimal"
                required
                placeholder="220"
                style={inputPole}
              />
            </label>

            <label style={formularLabel}>
              <span>Platí od *</span>
              <input name="od" type="date" required style={inputPole} />
            </label>

            <label style={formularLabel}>
              <span>Poznámka</span>
              <input
                name="poznamka"
                maxLength={200}
                placeholder="přidáno po zkušební době"
                style={inputPole}
              />
            </label>
          </div>

          <button
            type="submit"
            className="ft-tl ft-tl-hlavni"
            style={{ marginTop: "16px" }}
          >
            Uložit sazbu
          </button>
        </form>
      ) : null}

      {/* PIN u konkrétního člověka */}
      {pinProId && smiPin ? await panelPinu(pinProId) : null}

      {/*
        Panel se už NESCHOVÁVÁ ZA ČLENSTVÍ.

        Do 9. 9. 2026 tu u člověka bez účtu stálo „Oprávnění se
        přiděluje přihlášenému člověku — nejdřív mu pošlete pozvánku“.
        Byla to pravda o starém modelu a Šéfíkova výtka mířila přesně
        na ni: zakládá člověka, chce mu rovnou nastavit, co smí,
        a musí to odložit.

        Od přepnutí nese oprávnění ZAŘAZENÍ u zaměstnance, takže se dá
        nastavit hned. Za členstvím zůstává už jen ROZSAH — ten bez
        účtu opravdu nedává smysl (nemá kdo se přihlásit), a je to
        u něj napsané.
      */}
      {prideluje ? (
        <div style={{ padding: "0 16px" }}>
          <PanelOpravneni
            rozsah={rozsah}
            jmeno={prideluje.full_name}
            zamestnanec={prideluje.id}
            zarazeni={nabizenaZarazeni}
            pobocky={ctx.branches.map((b) => ({ id: b.id, nazev: b.name }))}
            smiFiremni={ctx.membership.scope === "tenant"}
            nynejsiZarazeni={prideluje.position_id}
            nynejsiUroven={clenstviProPanel?.scope === "tenant" ? "tenant" : "branch"}
            nynejsiPobocky={pobockyClena.map((r) => String(r.branch_id))}
            katalog={nabizenaPrava}
            pravaZarazeni={Object.fromEntries(pravaZarazeni)}
            vyjimky={vyjimkyCloveka}
            smiMenitPrava={smiMenitPrava}
            maUcet={Boolean(prideluje.user_id)}
            maClenstvi={Boolean(clenstviProPanel)}
            jaSam={clenstviProPanel?.user_id === uzivatel?.id}
            posledniMajitel={posledniMajitel(prideluje.id)}
          />
          {/* Limit schvalování — jen tomu, kdo ho smí nastavit, a jen u člověka se schvalováním.
              Vlastní limit si nikdo nemění (databáze to odmítne), proto u sebe ne. */}
          {limityProPanel && !prideluje.je_majitel && prideluje.user_id !== uzivatel?.id
            && (vyjimkyCloveka[PRAVO_SCHVALOVAT] ?? (pravaZarazeni.get(prideluje.position_id ?? "") ?? []).includes(PRAVO_SCHVALOVAT)) ? (
            <LimitSchvalovani
              rozsah={rozsah}
              kam="zamestnanec"
              id={prideluje.id}
              nazev={prideluje.full_name}
              radek={limityProPanel.lidi.get(prideluje.id) ?? null}
              zeZarazeni={prideluje.position_id ? limityProPanel.zarazeni.get(prideluje.position_id) ?? null : null}
              pobocky={ctx.branches.map((b) => ({ id: b.id, nazev: b.name }))}
              zprava={{
                ok: limitStav === "ulozen" || limitStav === "zrusen" ? limitStav : undefined,
                chyba: limitChyba,
              }}
            />
          ) : null}
        </div>
      ) : null}

      {/*
        Seznam. Nad ním odkaz do Archivu — i prázdného, ať je vidět, kam
        člověk po „Do archivu" odejde a odkud se vrací.
      */}
      {archivovano ? (
        <p role="status" style={{ margin: "24px 0 0", fontSize: "14px", color: "var(--dobre)" }}>
          {archivovano}: přesunuto do Archivu. V Lidech už není a do firmy
          nevidí. Nic se nesmazalo — docházka, směny a zálohy zůstaly; jen
          přehled Výdělky ho nepočítá, ani za minulé měsíce. Vrátit jde
          v <Link href={adresaArchivu(rozsah)}>Archivu</Link>.
        </p>
      ) : null}
      {vraceno ? (
        <p role="status" style={{ margin: "24px 0 0", fontSize: "14px", color: "var(--dobre)" }}>
          {vraceno}: vráceno z Archivu do Lidí — se stejným zařazením
          a právy jako předtím.
        </p>
      ) : null}
      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          marginTop: "32px",
        }}
      >
        <Link
          href={adresaArchivu(rozsah)}
          className="ft-tl ft-tl-vedlejsi ft-tl-male"
          data-odkaz-archiv={archiv.length}
        >
          <Ikona klic="schranka" /> {popisekArchivu(archiv.length)}
        </Link>
      </div>
      <div style={{ overflowX: "auto", marginTop: "12px" }}>
        <table style={tabulka}>
          <thead>
            <tr style={headRow}>
              <th style={th}>Jméno</th>
              <th style={th}>Zařazení</th>
              <th style={th}>Pobočka</th>
              <th style={th}>Úsek</th>
              <th style={th}>Typ</th>
              <th style={th}>Účet</th>
              <th style={th}>Oprávnění</th>
              {smiVidetSazby ? <th style={th}>Sazba</th> : null}
              <th style={th}>Akce</th>
            </tr>
          </thead>
          <tbody>
            {zivi.map((z) => (
              <tr key={z.id} data-clovek={z.id} style={tr}>
                {/*
                  Čtvereček u jména je táž značka jako v rozpisu — kdo
                  barvu zrovna nastavil, musí ji poznat i tady, ne až
                  o dvě obrazovky dál.
                */}
                <td style={td}>
                  <span
                    style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}
                  >
                    <ZnackaOsoby barva={z.color} />
                    {z.full_name}
                  </span>
                </td>
                <td style={td}>
                  {z.position_id
                    ? vsechnyPozice.find((p) => p.id === z.position_id)?.label || "—"
                    : "—"}
                </td>
                <td style={td}>
                  {z.branch_id
                    ? ctx.branches.find((b) => b.id === z.branch_id)?.name || "—"
                    : "Firemní"}
                </td>
                <td style={td}>{z.usek_id ? nazvyUseku.get(z.usek_id) ?? "—" : "—"}</td>
                <td style={td}>
                  {kratkyUvazek(z.employment_type)}
                </td>
                <td style={td}>{z.user_id ? "Ano" : "Ne"}</td>

                {/*
                  Oprávnění nese ZAŘAZENÍ, takže se ukazuje i u člověka
                  bez účtu: uloží se a začne platit, jakmile se přihlásí
                  (zadání docs/zarazeni-misto-roli.md, oddíl 3).

                  Majitel stojí zvlášť — nemá ho od zařazení a odebrat
                  se poslednímu nedá.
                */}
                <td style={{ ...td, whiteSpace: "nowrap" }}>
                  {posledniMajitel(z.id) ? (
                    <span title="Ve firmě musí zůstat aspoň jeden majitel.">
                      Majitel{" "}
                      <span style={{ fontSize: "12px", color: "var(--muted)" }}>
                        (jediný)
                      </span>
                    </span>
                  ) : (
                    <Link
                      href={`/${rozsah}/nastaveni/lide?opravneni=${z.id}#opravneni`}
                      style={z.position_id || z.je_majitel ? undefined : cekaNaPrideleni}
                      title="Přidělit oprávnění a rozsah"
                    >
                      {z.je_majitel
                        ? "Majitel"
                        : z.position_id
                          ? nazevZarazeni.get(z.position_id) ?? "—"
                          : "čeká na přidělení"}
                    </Link>
                  )}
                </td>

                {/*
                  Chybějící sazba se píše slovem, ne jako 0 Kč. Nula
                  vypadá jako výsledek, ne jako údaj, který nikdo nezadal
                  — a u brigádníka, kterého ještě nikdo nenacenil, je to
                  normální stav, ne chyba.
                */}
                {smiVidetSazby ? (
                  <td style={{ ...td, whiteSpace: "nowrap" }}>
                    {sazby.get(z.id) != null ? (
                      <span style={{ fontVariantNumeric: "tabular-nums" }}>
                        {sazbaZaHodinu(sazby.get(z.id) as number)}
                      </span>
                    ) : (
                      <span style={{ color: "var(--muted)" }}>nezadaná</span>
                    )}
                  </td>
                ) : null}

                <td style={{ ...td, textAlign: "right" }}>
                  {/*
                    Kebab menu — UX redesign, oddíl 41: víc tlačítek
                    natěsno v jedné buňce se sbalí do "•••". <details>,
                    žádný JS navíc (stejný vzor jako přepínač rozsahu
                    v globals.css, .ft-rozsah).
                  */}
                  <details className="ft-kebab">
                    <summary aria-label={`Akce pro ${z.full_name}`}>
                      <Ikona klic="tecky" />
                    </summary>
                    <div className="ft-kebab-panel">
                      <Link
                        href={`/${rozsah}/nastaveni/lide?upravuji=${z.id}`}
                        className="ft-kebab-polozka"
                      >
                        Upravit
                      </Link>
                      {/*
                        Vrátit zpět (dřív „Obnovit", otázka 18 e) je od
                        2. 12. 2026 v Archivu (./archiv) — člověk
                        v Archivu v téhle tabulce není.
                      */}
                      {/*
                        Oprávnění. Do 25. 9. 2026 k nim vedl jen odkaz
                        ve sloupci Oprávnění — na telefonu mimo obrazovku
                        vpravo a psaný jako název zařazení, ne jako akce.
                        V nabídce, kde člověk hledá „co s ním jde dělat",
                        chyběly.

                        `#opravneni`: panel se kreslí nad tabulkou, pod
                        formulářem zaměstnance. Bez kotvy zůstane po
                        kliknutí stránka nahoře a panel mimo obrazovku —
                        vypadá to, že se nestalo nic.
                      */}
                      {!posledniMajitel(z.id) ? (
                        <Link
                          href={`/${rozsah}/nastaveni/lide?opravneni=${z.id}#opravneni`}
                          className="ft-kebab-polozka"
                        >
                          Oprávnění
                        </Link>
                      ) : null}
                      {/*
                        PIN. Kreslí se jen tomu, kdo spravuje docházku
                        (člověk v Archivu v tabulce není vůbec). U
                        brigádníka bez účtu je to jediná cesta, jak mu
                        píchání zpřístupnit.
                      */}
                      {vidiDochazku ? (
                        <Link
                          href={`/${rozsah}/dochazka/clovek/${z.id}?z=lide`}
                          className="ft-kebab-polozka"
                        >
                          Docházka po dnech
                        </Link>
                      ) : null}
                      {smiPin ? (
                        <Link
                          href={`/${rozsah}/nastaveni/lide?pin=${z.id}`}
                          className="ft-kebab-polozka"
                        >
                          PIN
                        </Link>
                      ) : null}
                      {/*
                        Poslední majitel se smazat nedá — spoušť
                        v databázi to odmítne. Tlačítko se proto
                        nenabízí a je u toho vysvětlení; klikat na
                        něco, co skončí chybou, nemá smysl nabízet.

                        `z.id`, ne `z.user_id`: majitelé jsou od 9. 9.
                        2026 množina ZAMĚSTNANCŮ. S `user_id` se tu
                        nikdo nenašel a Smazat se nabízelo i jedinému
                        majiteli.
                      */}
                      {posledniMajitel(z.id) ? (
                        <span
                          className="ft-kebab-polozka"
                          style={{ color: "var(--muted)", fontSize: "12.5px" }}
                          title="Ve firmě musí zůstat aspoň jeden majitel. Nejdřív jmenujte dalšího."
                        >
                          Jediný majitel
                        </span>
                      ) : null}
                      {!posledniMajitel(z.id) && (
                        <div className="ft-kebab-polozka" style={{ padding: "4px 6px" }}>
                          <SmazatZamestnance
                            akce={smazatZamestnance}
                            id={z.id}
                            rozsah={rozsah}
                            jmeno={z.full_name}
                          />
                        </div>
                      )}
                    </div>
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <CekajiciPozvanky pozvanky={cekajiciPozvanky} jsemMajitel={ctx.jeMajitel} />

      {/* Vystavení pozvánky */}
      <VystavitPozvankuFormular
        rozsah={rozsah}
        zamestnanci={zivi.map((z) => ({
          id: z.id,
          full_name: z.full_name,
          branch_id: z.branch_id,
          maUcet: Boolean(z.user_id),
          ucet: ucty.get(z.id) ?? null,
          jeMajitel: z.je_majitel,
        }))}
        pobocky={ctx.branches.map((b) => ({ id: b.id, nazev: b.name }))}
        smiFiremni={ctx.membership.scope === "tenant"}
        jsemMajitel={ctx.jeMajitel}
        otevreno={pozvat === "1"}
      />
    </>
  );
}

/* --- Styly --- */

const formular = {
  background: "var(--card)",
  border: "1px solid var(--line)",
  borderRadius: "var(--radius-lg)",
  padding: "16px 18px",
  boxShadow: "var(--shadow)",
} as const;

const formularLabel = {
  display: "grid" as const,
  gap: "6px",
  fontSize: "13px",
  color: "var(--muted)",
  textTransform: "uppercase" as const,
  letterSpacing: ".06em",
} as const;

const inputPole = {
  width: "100%",
  padding: "10px 12px",
  fontSize: "16px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--line-2)",
  background: "var(--paper)",
  color: "var(--ink)",
  minHeight: "44px",
} as const;

const selectPole = {
  ...inputPole,
  cursor: "pointer",
} as const;

const chybaHlaska = {
  margin: "14px 0 0",
  fontSize: "13px",
} as const;

const tabulka = {
  width: "100%",
  borderCollapse: "collapse" as const,
  fontSize: "14px",
} as const;

/* Jedna volba v paletě. `minHeight: 44` je kvůli prstu na telefonu —
   stejně jako u výběru barvy pobočky. */
const volbaBarvy = {
  display: "inline-flex" as const,
  alignItems: "center" as const,
  gap: "7px",
  padding: "7px 11px",
  borderRadius: "var(--radius-full)",
  border: "1px solid var(--line-2)",
  fontSize: "12.5px",
  cursor: "pointer",
  minHeight: "44px",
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
  // 14px svisle místo 12px — UX redesign, oddíl 41: řádek tabulky
  // blíž ke spodní hranici 48px ze zadání (dřív ~41px).
  padding: "14px 12px",
} as const;

/*
  Čeká na přidělení není chyba, ale ani běžný stav — je to nedodělek,
  na který se má vedoucí podívat. Proto stejné žluté jako jinde
  v aplikaci, ne červená.
*/
const cekaNaPrideleni = {
  color: "var(--pozor)",
  fontSize: "13px",
} as const;

/** Hlášky z ?chyba=. Uživatel nemá číst strojové kódy. */
function popisChyby(kod: string): string {
  switch (kod) {
    case "jmeno":
      return "Jméno nesmí zůstat prázdné.";
    case "pozice-prazdny":
      return "Název nové pozice nesmí zůstat prázdný.";
    case "pozice-dlouhy":
      return "Název pozice je moc dlouhý, zkraťte ho.";
    case "pozice-pravo":
      return "Na zakládání pozic nemáte právo.";
    case "sazba-neuplna":
      return "Sazba i den, od kterého platí, musí být vyplněné.";
    case "sazba-cislo":
      return "Sazba musí být číslo a nesmí být záporná.";
    case "sazba-pravo":
      return "Na zadávání sazeb nemáte právo.";
    // Text píše databáze a chodí v adrese; tenhle je jen návěští.
    case "smazani":
      return "Do Archivu se to nepřesunulo.";
    // Nula změněných řádků: politika zápis tiše zahodila.
    case "smazani-neprovedeno":
      return "Do Archivu se to nepřesunulo — na tohohle člověka nemáte právo, nebo už v Archivu je.";
    // Člověk bez účtu nebo bez přijaté pozvánky sem nechodí: uložilo
    // se všechno, co jde, a hlásí se to jako úspěch (`bezuctu`,
    // `bezclenstvi` u `ulozeno=opravneni`).
    case "opravneni-neprovedeno":
      return "Oprávnění se neuložilo. Buď je to vaše vlastní členství (to měnit nejde), nebo přidělujete víc, než máte sami.";
    case "opravneni-pobocky":
      return "Oprávnění se uložilo, ale pobočky ne — nejspíš mezi nimi je taková, na kterou sami nemáte právo.";
    case "barva-obsazena":
      return "Tuhle barvu už na téhle pobočce někdo má. Vyberte jinou, nebo nechte bez barvy — jedinečnost se hlídá v rámci pobočky, aby se v jednom rozpisu nesešli dva lidé stejné barvy.";
    case "opravneni":
      return "Oprávnění se nepodařilo uložit.";
    default:
      return "Uložení se nepovedlo. Zkuste to prosím znovu.";
  }
}
