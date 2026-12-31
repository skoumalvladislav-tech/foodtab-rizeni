import Link from "next/link";
import type { ReactNode } from "react";

import { hodinyAMinuty, koruny, nazevMesice, sazbaZaHodinu } from "@/lib/mzdy";
import { coJsouCastky, slovoMzdy, type SazbyJsou } from "@/lib/sazby-mzdy";
import { pocet } from "@/lib/sklonovani";
import { denZkraceny } from "@/lib/upozorneni-text";
import { KpiKarta, PanelHlava } from "../../dnes/prvky";

/**
 * Můj pracovní účet — kreslicí část záložek Moje docházka → Výdělek
 * a Moje docházka → Zálohy.
 *
 * Zadání majitele 24. 9. večer: „zaměstnanec ať má možnost vidět svůj
 * výdělek a odebrané zálohy … dal bych tam přehled pracovního účtu.“
 * Do 29. 11. 2026 to byla jedna záložka Můj účet. Od rozdělení Docházky
 * (docs/dochazka-menu-navrh.md, „oddělit od sebe výdělky, docházku
 * a zálohy“) jsou to dvě a tahle komponenta kreslí jednu z nich podle
 * `rezim`:
 *
 *   vydelek   odpracováno a výdělek podle sazby po dnech, BEZ záloh
 *   zalohy    zálohy po dnech, jejich součet a „zbývá k výplatě“ —
 *             co z toho, říká volba firmy (odečítat / jen ukázat /
 *             neukazovat)
 *
 * Úseky po dnech (příchody a odchody) se přestěhovaly na Moje docházka
 * → Docházka (`../moje-useky.tsx`).
 *
 * ČISTĚ KRESLICÍ, stejně jako tabulka Výdělků: žádný dotaz, žádné
 * právo. Kdo to je, rozhodla databáze (`public.muj_pracovni_ucet` —
 * jen já, podle přihlášení); co se ze záloh smí ukázat, taky ona
 * (volba firmy `zalohy_zobrazeni` chodí v každém řádku a sloupce, které
 * se ukázat nemají, jsou NULL). Volbu sem posílá stránka zvlášť: při
 * „neukazovat“ databáze vynechá dny jen se zálohou, a měsíc bez řádků
 * by jinak o volbě nevěděl nic. Sem chodí hotová čísla, nic se tu
 * nenásobí sazbou — jen se sčítají haléře do přehledových karet.
 *
 * Záloha se potvrzuje PINem na tabletu, v telefonu, nebo ji za
 * zaměstnance potvrdí majitel (od 25. 9. 2026). Proto se tu píše jen
 * „potvrzená“ / „čeká na potvrzení“, ne čím.
 *
 * Pravidla ze zadání mezd (oddíl 6), každé s důvodem:
 *   * chybějící sazba NIKDY jako „0 Kč“ — nula vypadá jako výsledek;
 *     píše se „bez sazby“
 *   * všechno je mzda podle sazeb (hrubá, nebo čistá — volba firmy,
 *     lib/sazby-mzdy.ts) a orientačně — lidé si čísla čtou jako slib
 *   * pod částkou, z čeho vyšla (hodiny a sazba ke dni)
 *
 * Mzdy a zálohy nikdy do jazykového modelu (CLAUDE.md, pravidlo 8).
 */

/** Jeden řádek z `public.muj_pracovni_ucet` — kontrakt DB → aplikace. */
export type RadekUctu = {
  /** Provozní den, RRRR-MM-DD. */
  den: string;
  odpracovano_minut: number;
  /** Sazba ke dni; NULL = bez sazby, nebo den jen se zálohou. */
  hodinova_haleru: number | null;
  /** NULL = bez sazby, nebo den jen se zálohou (bez docházky). */
  vydelano_haleru: number | null;
  sazba_chybi: boolean;
  /** NULL = firma zálohy zaměstnancům neukazuje. */
  zalohy_haleru: number | null;
  zaloh: number | null;
  zaloh_nepotvrzenych: number | null;
  /** Průběžně k tomuto dni včetně; NULL = firma „zbývá“ neukazuje. */
  zustatek_haleru: number | null;
  /** Některý den do teď byl bez sazby — zůstatek je nižší, než bude. */
  zustatek_neuplny: boolean;
  zobrazeni: Zobrazeni;
};

export type Zobrazeni = "odecitat" | "jen_ukazat" | "neukazovat";

/**
 * Běžící, uzavřený, nebo příští měsíc. Do příštího jen v Zálohách
 * (záloha vyplacená dopředu k příštímu měsíci, 1. 12. 2026).
 */
export type ObdobiUctu = "tento" | "minuly" | "pristi";

/** Kterou záložku Moje docházky komponenta kreslí. */
export type RezimUctu = "vydelek" | "zalohy";

export default function UcetZamestnance({
  rezim,
  radky,
  zobrazeni,
  sazby,
  mesic,
  obdobi,
  predchozi,
  nasledujici,
  karta,
}: {
  rezim: RezimUctu;
  radky: RadekUctu[];
  /**
   * Volba firmy. S řádky je to jejich `zobrazeni` (tu databáze právě
   * uplatnila), bez řádků hodnota z nastavení firmy — viz stránka.
   */
  zobrazeni: Zobrazeni;
  /**
   * Co znamená sazba: hrubá, nebo čistá mzda (volba firmy, 20261205100000).
   * Mění jen nápisy — částky jsou pořád minuty × sazba.
   */
  sazby: SazbyJsou;
  /** První den měsíce, RRRR-MM-DD. */
  mesic: string;
  obdobi: ObdobiUctu;
  /** Odkazy přepínače měsíců. `nasledujici` prázdné = dál se nejde. */
  predchozi: { href: string; mesic: string };
  nasledujici: { href: string; mesic: string } | null;
  /**
   * Osobní karta „Měsíc v číslech“ (1. 12. 2026, ../karta.tsx) — jen ve
   * Výdělku. Hotový uzel ze stránky: dotaz na ni má vlastní funkci
   * v databázi a před jejím nasazením se karta nekreslí vůbec.
   */
  karta?: ReactNode;
}) {
  const vsechny = [...radky].sort((a, b) => a.den.localeCompare(b.den));
  // Souhrn vždy ze VŠECH dnů: „zbývá“ je poslední průběžný zůstatek
  // a ten stojí i na dni bez zálohy.
  const s = souhrn(vsechny);
  const sZalohami = zobrazeni !== "neukazovat";
  const sZustatkem = zobrazeni === "odecitat";

  /*
    Které dny a sloupce. Výdělek: dny s docházkou (den jen se zálohou
    tam nemá co dělat). Zálohy: dny se zálohou.
  */
  const dny = vsechny.filter((r) => (rezim === "vydelek" ? jePrace(r) : (r.zaloh ?? 0) > 0));
  const sloupce =
    rezim === "vydelek"
      ? ["Den", "Odpracováno", "Výdělek"]
      : ["Den", "Zálohy", ...(sZustatkem ? ["Zůstatek"] : [])];
  const bunkyDne = (r: RadekUctu): ReactNode[] =>
    rezim === "vydelek"
      ? [jePrace(r) ? hodinyAMinuty(r.odpracovano_minut) : <Nic key="o" />, vydelek(r)]
      : [zalohy(r), ...(sZustatkem ? [zustatek(r)] : [])];

  // Firma zálohy neukazuje: záložka zůstává (otázka 295), ale bez čísel.
  const schovano = rezim === "zalohy" && !sZalohami;

  return (
    <div className="ds-vy">
      <div className="ds-vy-lista">
        <p className="ds-vy-obdobi">
          <span className="ds-serif ds-vy-mesic">
            {velkym(nazevMesice(mesic))} {mesic.slice(0, 4)}
          </span>
          <span>
            {obdobi === "tento"
              ? "běžící měsíc — do dneška, co je uzavřené"
              : obdobi === "pristi"
                ? "příští měsíc — zálohy, které k němu už patří"
                : "uzavřený měsíc"}
          </span>
        </p>
        {/* Měsíc v adrese, šipky jsou odkazy — stejně jako na Výdělcích. */}
        <nav className="ds-vy-mesice" aria-label="Měsíc">
          <Link
            href={predchozi.href}
            className="ft-tl ft-tl-vedlejsi ft-tl-male"
            aria-label={`Předchozí měsíc: ${nazevMesice(predchozi.mesic)} ${predchozi.mesic.slice(0, 4)}`}
          >
            ← {nazevMesice(predchozi.mesic)}
          </Link>
          {nasledujici ? (
            <Link
              href={nasledujici.href}
              className="ft-tl ft-tl-vedlejsi ft-tl-male"
              aria-label={`Následující měsíc: ${nazevMesice(nasledujici.mesic)} ${nasledujici.mesic.slice(0, 4)}`}
            >
              {nazevMesice(nasledujici.mesic)} →
            </Link>
          ) : null}
        </nav>
      </div>

      {schovano ? (
        <section className="ds-plocha ds-vy-prazdno" role="status">
          <p>
            Přehled záloh tu firma neukazuje — zeptejte se vedoucího. Zálohu
            k potvrzení najdete výš, jakmile nějaká přijde.
          </p>
        </section>
      ) : dny.length === 0 ? (
        <section className="ds-plocha ds-vy-prazdno" role="status">
          <p>
            {rezim === "vydelek"
              ? `Za ${nazevMesice(mesic)} tu zatím nic není — žádná uzavřená docházka.`
              : `Za ${nazevMesice(mesic)} tu žádná záloha není.`}
            {rezim === "vydelek" && obdobi === "tento"
              ? " Kdo je právě v práci, přičte se po odchodu."
              : ""}
          </p>
        </section>
      ) : null}

      {/* Karta i bez uzavřené docházky: plán z Rozpisu už může být. */}
      {!schovano && dny.length === 0 && rezim === "vydelek" ? karta : null}

      {schovano || dny.length === 0 ? null : (
        <>
          <div className="ds-kpi-mrizka">
            {rezim === "vydelek" ? (
              <KpiKarta
                ikona="mince"
                ton="dobre"
                titulek={obdobi === "tento" ? "Vyděláno do dneška" : "Vyděláno za měsíc"}
                hodnota={s.dnuBezSazby > 0 && s.vydelano === 0 ? "bez sazby" : koruny(s.vydelano)}
                popisy={[
                  s.minut > 0 ? `${hodinyAMinuty(s.minut)} uzavřené docházky` : "zatím žádná uzavřená docházka",
                  `${slovoMzdy(sazby)}, orientačně`,
                ]}
              >
                <Varovani
                  text={
                    s.dnuBezSazby > 0
                      ? `${pocet(s.dnuBezSazby, "den", "dny", "dnů")} bez sazby — v součtu chybí`
                      : null
                  }
                />
              </KpiKarta>
            ) : (
              <>
                <KpiKarta
                  ikona="kniha"
                  ton="neutral"
                  titulek="Zálohy"
                  hodnota={koruny(s.zalohy)}
                  popisy={[
                    s.zaloh > 0 ? pocet(s.zaloh, "záloha", "zálohy", "záloh") : "za tenhle měsíc žádná",
                    s.nepotvrzenych > 0
                      ? `${pocet(s.nepotvrzenych, "čeká", "čekají", "čeká")} na potvrzení`
                      : null,
                  ]}
                />

                {sZustatkem ? (
                  <KpiKarta
                    ikona={napred(s.zbyva) ? "varovani" : "fajfkaKruh"}
                    ton={napred(s.zbyva) ? "pozor" : "neutral"}
                    titulek="Zbývá k výplatě"
                    hodnota={zbyvaHodnota(s)}
                    popisy={[
                      sazby === "cista"
                        ? "čistá mzda minus zálohy, na ruku"
                        : "hrubá mzda minus zálohy, před daněmi a odvody",
                      // Karta Vyděláno je v záložce Výdělek; tady se aspoň
                      // řekne, od čeho se odečítá.
                      s.vydelano > 0 ? `vyděláno ${koruny(s.vydelano)}` : null,
                    ]}
                  >
                    <Varovani
                      text={napred(s.zbyva) ? `zálohy předběhly výdělek o ${koruny(-s.zbyva)}` : null}
                    />
                    <Varovani
                      text={s.dnuBezSazby > 0 ? "část dnů bez sazby — skutečně zbývá víc" : null}
                    />
                  </KpiKarta>
                ) : null}
              </>
            )}
          </div>

          {rezim === "vydelek" ? karta : null}

          <section className="ds-plocha ds-vy-dny">
            <PanelHlava ikona="kalendar" nadpis="Po dnech" />

            <div className="ds-vy-tabulka-obal">
              <table className="ds-vy-tabulka">
                <thead>
                  <tr>
                    {sloupce.map((sl) => (
                      <th key={sl} scope="col">
                        {sl}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {dny.map((r) => (
                    <tr key={r.den} data-den={r.den}>
                      <th scope="row">
                        {denZkraceny(r.den)}
                        <JinyMesic den={r.den} mesic={mesic} />
                      </th>
                      {bunkyDne(r).map((b, i) => (
                        <td key={sloupce[i + 1]}>{b}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Telefon: každý den jako karta, stejné buňky, stejné tvary. */}
            <ul className="ds-vy-karty">
              {dny.map((r) => (
                <li key={r.den} className="ds-vy-karta" data-den={r.den}>
                  <span className="ds-vy-jmeno">
                    {denZkraceny(r.den)}
                    <JinyMesic den={r.den} mesic={mesic} />
                  </span>
                  <dl>
                    {bunkyDne(r).map((b, i) => (
                      <div key={sloupce[i + 1]} className="ds-vy-radek">
                        <dt>{sloupce[i + 1]}</dt>
                        <dd>{b}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      <ul className="ds-vy-vysvetlivky">
        <li>
          {coJsouCastky(sazby).pred}
          <strong>{coJsouCastky(sazby).mzda}</strong>
          {coJsouCastky(sazby).po}{" "}
          {sazby === "cista" ? "Na výplatní pásce může být číslo jiné." : "Na výplatní pásce bude číslo jiné."}
        </li>
        {rezim === "vydelek" ? (
          <>
            <li>
              Výdělek počítá jen uzavřenou docházku (příchod i odchod), se
              sazbou platnou v ten den. Noc po půlnoci patří do provozního dne,
              kdy směna začala.
            </li>
            <li>
              „Bez sazby“ znamená, že sazba chybí a z hodin se mzda spočítat
              nedá. Doplní ji ten, kdo spravuje mzdy.
            </li>
            {/* „Co zbývá“ jen tam, kde ho záložka Zálohy opravdu ukáže. */}
            {sZalohami ? (
              <li>
                {sZustatkem
                  ? "Zálohy a to, co zbývá k výplatě, jsou v záložce Zálohy."
                  : "Zálohy jsou v záložce Zálohy."}
              </li>
            ) : null}
          </>
        ) : sZalohami ? (
          <>
            <li>
              Zálohy jsou nestornované zálohy ze všech poboček, i ty, které
              ještě čekají na potvrzení.
            </li>
            <li>
              Záloha se počítá v měsíci, ke kterému patří — i když se vyplatila
              dřív nebo později. U takové stojí „vyplaceno v jiném měsíci“.
            </li>
            {sZustatkem ? (
              <li>
                Zůstatek je výdělek do toho dne minus zálohy do toho dne.
                Zálohy se vyplácejí z čisté mzdy, takže na pásce bude „zbývá“
                nižší.
              </li>
            ) : (
              <li>Zálohy se tu od výdělku neodečítají — tak to firma nastavila.</li>
            )}
          </>
        ) : null}
      </ul>
    </div>
  );
}

/* --- kousky ------------------------------------------------------------ */

/** Den s docházkou. Den jen se zálohou nemá sazbu ani příznak. */
function jePrace(r: RadekUctu): boolean {
  return r.hodinova_haleru !== null || r.sazba_chybi;
}

function vydelek(r: RadekUctu): ReactNode {
  if (!jePrace(r)) return <Nic />;
  if (r.sazba_chybi || r.vydelano_haleru === null || r.hodinova_haleru === null) return <BezSazby />;
  return (
    <>
      {koruny(r.vydelano_haleru)}
      <span className="ds-vy-sazba ds-vy-pod">{sazbaZaHodinu(r.hodinova_haleru)}</span>
    </>
  );
}

function zalohy(r: RadekUctu): ReactNode {
  const pocetZaloh = r.zaloh ?? 0;
  if (pocetZaloh === 0 || r.zalohy_haleru === null) return <Nic />;
  return (
    <>
      {koruny(r.zalohy_haleru)}
      <span className={r.zaloh_nepotvrzenych ? "ds-vy-znacka ds-vy-pod" : "ds-vy-sazba ds-vy-pod"}>
        {stavZaloh(pocetZaloh, r.zaloh_nepotvrzenych ?? 0)}
      </span>
    </>
  );
}

/**
 * Stav záloh dne slovem. Nepotvrzená se nezahazuje — počítá se, jen je
 * vidět, že potvrzení teprve chybí. Čím se potvrdila (PIN, telefon,
 * majitel), tu není: řádek účtu to nenese. Krátce („nepotvrzená“, ne
 * „čeká na potvrzení“): štítek je pod částkou v úzkém sloupci a delší
 * text roztáhl tabulku u 600 px do strany; celou větu má karta Zálohy.
 */
function stavZaloh(zaloh: number, nepotvrzenych: number): string {
  if (nepotvrzenych === 0) return zaloh === 1 ? "potvrzená" : "potvrzené";
  if (zaloh === 1) return "nepotvrzená";
  return pocet(nepotvrzenych, "nepotvrzená", "nepotvrzené", "nepotvrzených");
}

/**
 * Průběžný zůstatek. Záporný není „−100 Kč“ bez vysvětlení, ale slovy:
 * záloha předběhla výdělek. Rozhoduje zaokrouhlená koruna, stejně jako
 * u přeplatku na Výdělcích — „napřed 0 Kč“ by nic neříkalo.
 */
function zustatek(r: RadekUctu): ReactNode {
  if (r.zustatek_haleru === null) return <Nic />;
  const castka =
    napred(r.zustatek_haleru) ? (
      <span className="ds-vy-preplaceno">zálohy napřed {koruny(-r.zustatek_haleru)}</span>
    ) : (
      koruny(Math.max(0, r.zustatek_haleru))
    );
  return (
    <>
      {castka}
      {r.zustatek_neuplny ? <span className="ds-vy-znacka ds-vy-pod">část bez sazby</span> : null}
    </>
  );
}

/** Zálohy předběhly výdělek aspoň o korunu (po zaokrouhlení jako `koruny()`). */
function napred(zustatekHaleru: number): boolean {
  return Math.round(-zustatekHaleru / 100) > 0;
}

/** Hodnota karty „Zbývá“. Nikdy záporná — přeplatek řekne varování pod ní. */
function zbyvaHodnota(s: Souhrn): string {
  if (s.dnuBezSazby > 0 && s.vydelano === 0) return "bez sazby";
  return koruny(Math.max(0, s.zbyva));
}

/**
 * Den výplaty mimo zobrazený měsíc (1. 12. 2026): záloha za listopad
 * vyplacená 2. prosince stojí v listopadu na 2. 12. Bez téhle poznámky
 * by „2. 12." v listopadové tabulce vypadalo jako chyba.
 */
function JinyMesic({ den, mesic }: { den: string; mesic: string }) {
  return den.slice(0, 7) !== mesic.slice(0, 7) ? (
    <span className="ds-vy-sazba ds-vy-pod">vyplaceno v jiném měsíci</span>
  ) : null;
}

function BezSazby() {
  return <span className="ds-vy-bez-sazby">bez sazby</span>;
}

/** Prázdná buňka. Pomlčka, ne nula: nula by tvrdila výsledek. */
function Nic() {
  return (
    <span className="ds-vy-nic">
      <span aria-hidden="true">—</span>
      <span className="sr-only">nic</span>
    </span>
  );
}

function Varovani({ text }: { text: string | null }) {
  return text ? (
    <p className="ds-kpi-popis" data-tone="bad">
      {text}
    </p>
  ) : null;
}

type Souhrn = ReturnType<typeof souhrn>;

/**
 * Součty do přehledových karet — jen sčítání hotových čísel z databáze.
 * „Zbývá“ je poslední průběžný zůstatek (tentýž, který stojí v tabulce
 * u posledního dne), ne vlastní rozdíl: dvě místa, kde se to počítá, by
 * se dřív nebo později rozešla.
 */
function souhrn(dny: RadekUctu[]) {
  const s = { minut: 0, vydelano: 0, dnuBezSazby: 0, zalohy: 0, zaloh: 0, nepotvrzenych: 0, zbyva: 0 };
  for (const r of dny) {
    s.minut += r.odpracovano_minut;
    s.vydelano += r.vydelano_haleru ?? 0;
    if (r.sazba_chybi) s.dnuBezSazby++;
    s.zalohy += r.zalohy_haleru ?? 0;
    s.zaloh += r.zaloh ?? 0;
    s.nepotvrzenych += r.zaloh_nepotvrzenych ?? 0;
  }
  s.zbyva = dny[dny.length - 1]?.zustatek_haleru ?? 0;
  return s;
}

function velkym(slovo: string): string {
  return slovo.charAt(0).toUpperCase() + slovo.slice(1);
}
