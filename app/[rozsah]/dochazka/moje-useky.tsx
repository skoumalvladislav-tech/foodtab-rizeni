import { denNadpis, minutySlovy, type DenUseku } from "@/lib/useky-dochazky";
import { PanelHlava } from "../dnes/prvky";
import SeznamUseku from "./clovek/seznam-useku";

/**
 * Moje úseky po dnech — jen pro čtení.
 *
 * Do 29. 11. 2026 byly v záložce Můj účet pod penězi. Od rozdělení
 * Docházky (docs/dochazka-menu-navrh.md) patří do Moje docházka →
 * Docházka: hodiny a příchody, bez peněz. Peníze jsou ve Výdělku
 * a v Zálohách.
 *
 * Když vedoucí úsek upraví nebo stornuje, člověk to uvidí tady u dne,
 * i kdo a proč (otázka 26: jiné upozornění zatím není). Data jsou
 * z `public.useky_cloveka` — tatáž funkce jako obrazovka vedoucího;
 * „já“ pozná databáze z přihlášení.
 *
 * ČISTĚ KRESLICÍ: žádný dotaz, žádné právo.
 */
export default function MojeUseky({
  useky,
  dnes = null,
  pobocky = {},
}: {
  useky: DenUseku[];
  /** Dnešní provozní den (u otevřeného úseku „v práci od"). */
  dnes?: string | null;
  /** Názvy poboček podle id. */
  pobocky?: Record<string, string>;
}) {
  if (useky.length === 0) return null;
  const vice = viceBranches(useky);
  return (
    <section className="ds-plocha" aria-label="Moje úseky po dnech">
      <PanelHlava ikona="hodiny" nadpis="Moje úseky" />
      <p className="ds-vy-poznamka">
        Příchody a odchody po dnech. Co upravil nebo stornoval vedoucí, je tu i s tím, kdo
        a proč — nic se nemaže.
      </p>
      <div className="ds-uc-muj">
        {useky.map((d) => (
          <details key={d.den} className="ds-uc-muj-den" data-den={d.den}>
            <summary>
              <span>{denNadpis(d.den)}</span>
              <span>{souhrnDne(d)}</span>
            </summary>
            <SeznamUseku den={d} dnes={dnes} pobocky={pobocky} viceBranches={vice} />
          </details>
        ))}
      </div>
    </section>
  );
}

/** „8 h 2 min · upraveno" — souhrn dne v řádku Moje úseky. */
export function souhrnDne(d: DenUseku): string {
  const kusy: string[] = [];
  if (d.denMinut !== null && d.denMinut > 0) kusy.push(minutySlovy(d.denMinut));
  if (d.useky.some((u) => u.druh === "otevreny")) kusy.push("chybí odchod");
  else if (d.nezapocitane.length > 0) kusy.push("nezapočítaný záznam");
  if (d.stornovane.length > 0) kusy.push("upraveno");
  return kusy.join(" · ");
}

/** Měsíc má záznamy na víc pobočkách — pak se u úseku píše pobočka. */
function viceBranches(dny: DenUseku[]): boolean {
  const p = new Set<string>();
  for (const d of dny)
    for (const r of [...d.useky, ...d.nezapocitane, ...d.stornovane])
      for (const z of [r.prichod, r.odchod]) if (z?.pobocka) p.add(z.pobocka);
  return p.size > 1;
}
