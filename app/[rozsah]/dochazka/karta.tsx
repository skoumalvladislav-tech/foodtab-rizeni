import { hodinyAMinuty, koruny, nazevMesice } from "@/lib/mzdy";
import { orientacniMzda, type RozpisMzdy } from "@/lib/mzda-orientacne";
import { pocet } from "@/lib/sklonovani";
import { PanelHlava } from "../dnes/prvky";

/**
 * Osobní karta „Měsíc v číslech“ (1. 12. 2026).
 *
 * Zadání Šéfíka: „u docházky bych tu osobní kartu s vydělanými penězi
 * respektive hodinami rozšířil na více informací - tzn. přehled
 * odpracovaných hodin, předpokládané hodiny a mzdu dle kalendáře,
 * náklady zaměstnavatele na hrubou a čistou mzdu samozřejmě orientační“.
 *
 * Kde stojí: Moje docházka → Výdělek (svoje, každý) a Docházka člověka
 * (cizí, jen s payroll.read — rozhoduje databáze, `public.mzdova_karta`;
 * bez práva nevrátí řádek a karta se nekreslí).
 *
 * ČISTĚ KRESLICÍ: hrubá čísla přicházejí z databáze, čistou a odvody
 * počítá `lib/mzda-orientacne.ts`. Tady se jen sčítá odpracované
 * s plánem a skládá text.
 *
 * TŘI ČÍSLA, KTERÁ SE NESMÍ PLÉST (proto pevné názvy):
 *   Odpracováno / Vyděláno     uzavřená docházka do dneška
 *   Ještě v Rozpisu            směny od dneška do konce měsíce
 *   Předpoklad za měsíc        součet obou — z něj se počítá čistá
 * U uzavřeného měsíce plán není a stojí tam jen „za měsíc“.
 *
 * NESMÍ VYPADAT JAKO VÝPLATNÍ PÁSKA: žádná tabulka s hlavičkou, slovo
 * „orientačně“ nahoře i v nadpisu bloku, „počítáno jako…“ hned pod
 * čísly a věta, že skutečnou mzdu spočítá mzdová účetní.
 *
 * Mzdy nikdy do jazykového modelu (pravidlo 8).
 */

/** Řádek z `public.mzdova_karta` — kontrakt DB → aplikace. */
export type RadekKarty = {
  employee_id: string;
  vlastni: boolean;
  /** employees.employment_type: hpp | dpp | dpc | ico | jine. */
  uvazek: string | null;
  odpracovano_minut: number;
  vydelano_haleru: number;
  sazba_chybi: boolean;
  plan_minut: number;
  plan_haleru: number;
  plan_sazba_chybi: boolean;
  plan_smen: number;
  /** NULL = firma zálohy zaměstnancům neukazuje (jen u vlastní karty). */
  zalohy_haleru: number | null;
  zobrazeni: "odecitat" | "jen_ukazat" | "neukazovat";
};

/** Řádek z databáze. Zálohy NULL zůstávají NULL — nula by tvrdila „žádné“. */
export function naRadekKarty(r: Record<string, unknown>): RadekKarty {
  const z = r.zobrazeni;
  return {
    employee_id: String(r.employee_id),
    vlastni: r.vlastni === true,
    uvazek: typeof r.uvazek === "string" ? r.uvazek : null,
    odpracovano_minut: Number(r.odpracovano_minut ?? 0),
    vydelano_haleru: Number(r.vydelano_haleru ?? 0),
    sazba_chybi: r.sazba_chybi === true,
    plan_minut: Number(r.plan_minut ?? 0),
    plan_haleru: Number(r.plan_haleru ?? 0),
    plan_sazba_chybi: r.plan_sazba_chybi === true,
    plan_smen: Number(r.plan_smen ?? 0),
    zalohy_haleru: r.zalohy_haleru === null || r.zalohy_haleru === undefined ? null : Number(r.zalohy_haleru),
    zobrazeni: z === "jen_ukazat" || z === "neukazovat" ? z : "odecitat",
  };
}

export default function MzdovaKarta({
  radek,
  mesic,
  obdobi,
}: {
  radek: RadekKarty;
  /** První den měsíce, RRRR-MM-DD. */
  mesic: string;
  /** Běžící měsíc má plán; uzavřený jen skutečnost. */
  obdobi: "tento" | "minuly";
}) {
  const sPlanem = obdobi === "tento";
  // Měsíc v nadpisu: na Docházce člověka stojí karta nad přepínačem měsíců.
  const jmenoMesice = nazevMesice(mesic);
  const nadpis = `${jmenoMesice.charAt(0).toUpperCase()}${jmenoMesice.slice(1)} ${mesic.slice(0, 4)} v číslech`;
  const minut = radek.odpracovano_minut + (sPlanem ? radek.plan_minut : 0);
  const hrubaHaleru = radek.vydelano_haleru + (sPlanem ? radek.plan_haleru : 0);
  const vypocet = orientacniMzda({
    uvazek: radek.uvazek,
    hrubaHaleru,
    rok: Number(mesic.slice(0, 4)),
  });
  const bezSazby = radek.sazba_chybi || (sPlanem && radek.plan_sazba_chybi);
  // Hodiny jsou, ale žádná nemá sazbu: hrubá 0 neznamená „nic“ (snímek 1. 12.).
  const jenBezSazby = hrubaHaleru === 0 && bezSazby;
  const zalohy = radek.zalohy_haleru;
  const r = vypocet.druh === "spocitano" ? vypocet.rozpis : null;
  const procNepocita =
    vypocet.druh === "spocitano"
      ? null
      : vypocet.duvod === "nic" && jenBezSazby
        ? "Bez hodinové sazby se hrubá ani čistá spočítat nedá — sazbu doplní ten, kdo spravuje lidi."
        : vypocet.text;

  return (
    <section className="ds-plocha ds-mk" aria-label={`${nadpis}, orientačně`} data-karta="mesic-v-cislech">
      <PanelHlava ikona="mince" nadpis={nadpis} />
      <p className="ds-mk-uvod">
        Odhad, ne výplatní páska.{" "}
        {sPlanem
          ? "Hodiny a hrubá z uzavřené docházky a z Rozpisu do konce měsíce; čistá a odvody z toho orientačně."
          : "Hodiny a hrubá z uzavřené docházky; čistá a odvody z toho orientačně."}
      </p>

      <div className="ds-mk-mrizka">
        <div className="ds-mk-blok" data-blok="hodiny">
          <h3>Hodiny</h3>
          <dl>
            <Radek
              nazev={sPlanem ? "Odpracováno" : "Odpracováno za měsíc"}
              hodnota={hodinyAMinuty(radek.odpracovano_minut)}
              pod="uzavřená docházka"
              soucet={!sPlanem}
            />
            {sPlanem ? (
              <>
                <Radek
                  nazev="Ještě v Rozpisu"
                  hodnota={hodinyAMinuty(radek.plan_minut)}
                  pod={radek.plan_smen > 0 ? `${pocet(radek.plan_smen, "směna", "směny", "směn")} do konce měsíce` : "do konce měsíce nic"}
                />
                <Radek nazev="Předpoklad za měsíc" hodnota={hodinyAMinuty(minut)} soucet />
              </>
            ) : null}
          </dl>
        </div>

        <div className="ds-mk-blok" data-blok="hruba">
          <h3>Hrubá mzda</h3>
          <dl>
            <Radek
              nazev={sPlanem ? "Vyděláno" : "Vyděláno za měsíc"}
              hodnota={radek.sazba_chybi && radek.vydelano_haleru === 0 ? "bez sazby" : koruny(radek.vydelano_haleru)}
              pod="z odpracovaných hodin"
              soucet={!sPlanem}
            />
            {sPlanem ? (
              <>
                <Radek
                  nazev="Podle Rozpisu ještě"
                  hodnota={radek.plan_sazba_chybi && radek.plan_haleru === 0 && radek.plan_smen > 0 ? "bez sazby" : koruny(radek.plan_haleru)}
                />
                <Radek nazev="Předpoklad za měsíc" hodnota={jenBezSazby ? "bez sazby" : koruny(hrubaHaleru)} soucet />
              </>
            ) : null}
          </dl>
        </div>

        <div className="ds-mk-blok" data-blok="orientacne">
          <h3>
            {sPlanem ? "Z předpokladu za měsíc" : "Za měsíc"}{" "}
            <span className="ds-mk-stitek">orientačně</span>
          </h3>
          {r ? (
            <dl>
              <Radek nazev="Čistá mzda" hodnota={koruny(Math.max(0, r.cista) * 100)} soucet />
              {zalohy !== null && radek.zobrazeni !== "neukazovat" ? (
                <Radek nazev="Zálohy za měsíc" hodnota={zalohy > 0 ? `− ${koruny(zalohy)}` : koruny(0)} />
              ) : null}
              {zalohy !== null && radek.zobrazeni === "odecitat" ? (
                <Radek
                  nazev="Na výplatu po zálohách"
                  hodnota={koruny(Math.max(0, r.cista * 100 - zalohy))}
                  pod={r.cista * 100 - zalohy < 0 ? `zálohy jsou o ${koruny(zalohy - r.cista * 100)} vyšší než čistá` : undefined}
                />
              ) : null}
              <Radek
                nazev="Náklady zaměstnavatele"
                hodnota={koruny(r.naklady * 100)}
                pod={r.pojisteni ? "hrubá + pojištění placené firmou" : "hrubá; pojištění se neplatí"}
              />
            </dl>
          ) : (
            <p className="ds-mk-nepocita">{procNepocita}</p>
          )}
        </div>
      </div>

      {/* Jen když sazba chybí u části: bez jediné sazby to řekne věta místo čisté
          a řádky „bez sazby“ — „část“ by tam nebyla pravda (snímek 1. 12.). */}
      {bezSazby && !jenBezSazby ? (
        <p className="ds-mk-varovani" role="note">
          Část dnů nebo směn je bez sazby — v součtech chybí, skutečně to bude víc.
        </p>
      ) : null}

      {r ? <Rozpis r={r} /> : null}

      {vypocet.druh === "spocitano" ? (
        <div className="ds-mk-jako">
          <p>Počítáno jako:</p>
          <ul>
            {vypocet.predpoklady.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="ds-mk-paticka">
        Orientačně. Skutečnou mzdu spočítá mzdová účetní podle smlouvy, prohlášení poplatníka a dalších
        údajů, které Foodtab nemá.
      </p>
    </section>
  );
}

function Radek({
  nazev,
  hodnota,
  pod,
  soucet,
}: {
  nazev: string;
  hodnota: string;
  pod?: string;
  soucet?: boolean;
}) {
  return (
    <div className={soucet ? "ds-vy-radek ds-mk-soucet" : "ds-vy-radek"}>
      <dt>
        {nazev}
        {pod ? <span className="ds-mk-pod">{pod}</span> : null}
      </dt>
      <dd className="ds-cislo">{hodnota}</dd>
    </div>
  );
}

/**
 * Z čeho čistá a náklady vyšly. Rozbalovací (nativní <details>, funguje
 * bez JavaScriptu) — kdo chce jen součet, rozpis nepotřebuje, a zavřený
 * nepůsobí jako páska.
 */
function Rozpis({ r }: { r: RozpisMzdy }) {
  const minus = (kc: number) => (kc > 0 ? `− ${koruny(kc * 100)}` : koruny(0));
  const plus = (kc: number) => (kc > 0 ? `+ ${koruny(kc * 100)}` : koruny(0));
  return (
    <details className="ds-mk-rozpis">
      <summary>Z čeho to je</summary>
      <div className="ds-mk-mrizka">
        {/* Nadpisy: na telefonu jsou sloupce pod sebou a druhý by začínal
            znovu „Hrubá“ bez vysvětlení (snímek 1. 12.). */}
        <div>
          <h4>Zaměstnanec</h4>
          <dl>
            <Radek nazev="Hrubá" hodnota={koruny(r.hruba * 100)} />
            {r.pojisteni ? (
              <>
                <Radek nazev="Sociální pojištění" hodnota={minus(r.spZamestnanec)} />
                <Radek nazev="Zdravotní pojištění" hodnota={minus(r.zpZamestnanec)} />
                {r.doplatekZp > 0 ? (
                  <Radek nazev="Doplatek zdravotního" hodnota={minus(r.doplatekZp)} pod="do minimálního základu" />
                ) : null}
              </>
            ) : (
              <Radek nazev="Pojištění" hodnota={koruny(0)} pod="pod limitem se neplatí" />
            )}
            <Radek
              nazev={r.druhDane === "srazkova" ? "Srážková daň" : "Záloha na daň"}
              hodnota={minus(r.dan)}
              pod={r.slevaNaDani > 0 ? `po slevě ${koruny(r.slevaNaDani * 100)}` : undefined}
            />
            <Radek nazev="Čistá" hodnota={koruny(r.cista * 100)} soucet />
          </dl>
        </div>
        <div>
          <h4>Firma</h4>
          <dl>
            <Radek nazev="Hrubá" hodnota={koruny(r.hruba * 100)} />
            <Radek nazev="Sociální pojištění firmy" hodnota={plus(r.spZamestnavatel)} />
            <Radek nazev="Zdravotní pojištění firmy" hodnota={plus(r.zpZamestnavatel)} />
            <Radek nazev="Náklady zaměstnavatele" hodnota={koruny(r.naklady * 100)} soucet />
          </dl>
        </div>
      </div>
    </details>
  );
}
