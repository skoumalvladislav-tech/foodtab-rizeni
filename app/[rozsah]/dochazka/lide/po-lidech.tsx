import Link from "next/link";
import type { ReactNode } from "react";

import { hodinaVPasmu, ZONA_VYCHOZI } from "@/lib/cas";
import { hodinyAMinuty, nazevMesice } from "@/lib/mzdy";
import { pocet } from "@/lib/sklonovani";
import { denZkraceny } from "@/lib/upozorneni-text";
import { adresaCloveka } from "@/lib/useky-dochazky";
import { PanelHlava } from "../../dnes/prvky";

/**
 * Zaměstnanci → Docházka: kreslicí kousky (29. 11. 2026,
 * docs/dochazka-menu-navrh.md, oddíl 2).
 *
 * ČISTĚ KRESLICÍ: žádný dotaz, žádné právo. Koho tu vidět, rozhodla
 * databáze (`dochazka_po_lidech`, `nedokoncena_dochazka`) a stránka.
 * Docházka nikdy do jazykového modelu (pravidlo 8).
 */

/** Jeden člověk v seznamu Po lidech. Hodiny NULL = funkce ještě není nasazená. */
export type ClovekPoLidech = {
  id: string;
  jmeno: string;
  /** Název domovské pobočky; NULL = bez pobočky (celá firma). */
  pobocka: string | null;
  minut: number | null;
  dnu: number | null;
  neukoncenych: number | null;
  vPraci: boolean | null;
};

/**
 * Seznam lidí s odkazem na jejich docházku po dnech (Docházka člověka).
 * Bez hodin (`sHodinami` false), dokud není nasazená funkce
 * `dochazka_po_lidech` — pak se řekne, proč tam čísla nejsou.
 */
export function PoLidech({
  lide,
  rozsah,
  mesic,
  sHodinami,
  sPobockou,
  predchozi,
  nasledujici,
}: {
  lide: ClovekPoLidech[];
  rozsah: string;
  /** První den měsíce, RRRR-MM-DD. */
  mesic: string;
  sHodinami: boolean;
  /** Na celé firmě: u každého jeho domovská pobočka. */
  sPobockou: boolean;
  predchozi: { href: string; mesic: string } | null;
  nasledujici: { href: string; mesic: string } | null;
}) {
  const mesicRRRRMM = mesic.slice(0, 7);
  const sloupce = [
    "Jméno",
    ...(sPobockou ? ["Pobočka"] : []),
    ...(sHodinami ? ["Odpracováno", "Dní", "Neukončené"] : []),
  ];
  const bunky = (c: ClovekPoLidech): ReactNode[] => [
    ...(sPobockou ? [c.pobocka ?? "celá firma"] : []),
    ...(sHodinami
      ? [
          c.minut && c.minut > 0 ? hodinyAMinuty(c.minut) : <Nic key="m" />,
          c.dnu && c.dnu > 0 ? String(c.dnu) : <Nic key="d" />,
          c.neukoncenych && c.neukoncenych > 0 ? (
            <span key="n" className="ds-vy-znacka">
              {pocet(c.neukoncenych, "příchod", "příchody", "příchodů")} bez odchodu
            </span>
          ) : (
            <Nic key="n" />
          ),
        ]
      : []),
  ];

  return (
    <section className="ds-plocha ds-vy-dny" aria-label="Po lidech">
      <PanelHlava ikona="lide" nadpis="Po lidech" />
      <div className="ds-vy-lista">
        <p className="ds-vy-obdobi">
          <span className="ds-serif ds-vy-mesic">
            {velkym(nazevMesice(mesic))} {mesic.slice(0, 4)}
          </span>
          <span>docházka po dnech je u každého po kliknutí na jméno</span>
        </p>
        {predchozi || nasledujici ? (
          <nav className="ds-vy-mesice" aria-label="Měsíc">
            {predchozi ? (
              <Link
                href={predchozi.href}
                className="ft-tl ft-tl-vedlejsi ft-tl-male"
                aria-label={`Předchozí měsíc: ${nazevMesice(predchozi.mesic)} ${predchozi.mesic.slice(0, 4)}`}
              >
                ← {nazevMesice(predchozi.mesic)}
              </Link>
            ) : null}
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
        ) : null}
      </div>

      {!sHodinami ? (
        <p className="ds-vy-poznamka">
          Hodiny za měsíc u každého člověka přibudou po nasazení databáze. Docházka po dnech
          je k dispozici už teď, po kliknutí na jméno.
        </p>
      ) : null}

      {lide.length === 0 ? (
        <p className="ds-vy-poznamka" role="status">
          {sHodinami
            ? `Za ${nazevMesice(mesic)} tu nikdo nemá docházku, kterou smíte vidět.`
            : "Seznam lidí se tu ukáže po nasazení databáze."}
        </p>
      ) : (
        <>
          <div className="ds-vy-tabulka-obal">
            <table className="ds-vy-tabulka">
              <thead>
                <tr>
                  {sloupce.map((s) => (
                    <th key={s} scope="col">
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lide.map((c) => (
                  <tr key={c.id} data-clovek={c.id}>
                    <th scope="row">
                      <Link href={adresaCloveka(rozsah, c.id, { mesic: mesicRRRRMM, odkud: "zamestnanci" })}>
                        {c.jmeno}
                      </Link>
                      {c.vPraci ? <span className="ds-vy-sazba ds-vy-pod">teď v práci</span> : null}
                    </th>
                    {bunky(c).map((b, i) => (
                      <td key={sloupce[i + 1]}>{b}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Telefon: každý člověk jako karta, stejné buňky. */}
          <ul className="ds-vy-karty">
            {lide.map((c) => (
              <li key={c.id} className="ds-vy-karta" data-clovek={c.id}>
                <Link
                  className="ds-vy-jmeno"
                  href={adresaCloveka(rozsah, c.id, { mesic: mesicRRRRMM, odkud: "zamestnanci" })}
                >
                  {c.jmeno}
                </Link>
                {c.vPraci ? <span className="ds-vy-sazba">teď v práci</span> : null}
                {sloupce.length > 1 ? (
                  <dl>
                    {bunky(c).map((b, i) => (
                      <div key={sloupce[i + 1]} className="ds-vy-radek">
                        <dt>{sloupce[i + 1]}</dt>
                        <dd>{b}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** Otevřený příchod v dnešním provozním dni (celá firma). */
export type VPraciRadek = {
  employee_id: string;
  jmeno: string;
  zacatek: string;
  pobockaNazev: string | null;
  zona: string | null;
};

/**
 * Teď v práci — na celé firmě, za všechny pobočky, na které volající
 * docházku vidí. Na pobočce to dělá živý přehled.
 */
export function TedVPraci({ lide, rozsah }: { lide: VPraciRadek[]; rozsah: string }) {
  return (
    <section className="ds-plocha" aria-label="Teď v práci">
      <PanelHlava ikona="hodiny" nadpis={`Teď v práci · ${lide.length}`} />
      {lide.length === 0 ? (
        <p className="ds-vy-poznamka" role="status">
          Teď nikdo nemá otevřený příchod.
        </p>
      ) : (
        <ul className="ds-uc-muj">
          {lide.map((r) => (
            <li key={`${r.employee_id}-${r.zacatek}`} className="ds-vy-radek" data-clovek={r.employee_id}>
              <Link href={adresaCloveka(rozsah, r.employee_id, { odkud: "zamestnanci" })}>{r.jmeno}</Link>
              <span>
                od {hodinaVPasmu(r.zacatek, r.zona ?? ZONA_VYCHOZI)}
                {r.pobockaNazev ? ` · ${r.pobockaNazev}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Otevřené příchody pobočky, u které se nepodařilo zjistit provozní den. */
export function NejistePrichody({
  radky,
}: {
  radky: { employee_id: string; jmeno: string; business_date: string; pobockaNazev: string | null }[];
}) {
  if (radky.length === 0) return null;
  return (
    <p className="ds-vy-poznamka" role="status">
      U {pocet(radky.length, "příchodu", "příchodů", "příchodů")} bez odchodu se nepodařilo
      zjistit provozní den pobočky, takže nejde říct, jestli je člověk v práci, nebo zapomněl
      odchod:{" "}
      {radky
        .map((r) => `${r.jmeno} (${denZkraceny(r.business_date)}${r.pobockaNazev ? `, ${r.pobockaNazev}` : ""})`)
        .join(", ")}
      . Zkuste to prosím za chvíli znovu.
    </p>
  );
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

function velkym(slovo: string): string {
  return slovo.charAt(0).toUpperCase() + slovo.slice(1);
}
