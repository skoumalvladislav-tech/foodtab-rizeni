import { randomUUID } from "node:crypto";

import Link from "next/link";

import { koruny, nazevMesice } from "@/lib/mzdy";
import { pocet } from "@/lib/sklonovani";
import { souhrnZaloh } from "@/lib/zalohy-mesic";
import { KpiKarta } from "../../dnes/prvky";
import { vyplatitZalohuZKarty } from "../zalohy/akce";
import FormularZalohy from "../zalohy/formular";

/**
 * Zálohy na kartě zaměstnance (3. 12. 2026).
 *
 * Zadání majitele: „přidej na kartu zaměstnance možnost vyplatit zálohu.
 * možnost přidej jen pro majitele/ku. dále do tohoto okna stejné okénko
 * vyplaceno na záloháh."
 *
 * ČISTĚ KRESLICÍ: kdo co smí, rozhodla databáze (`mzdova_karta`,
 * `zalohy_pobocky`, `vyplaceni_na_karte`) a stránka [id]/page.tsx.
 */

/** Řádek `zalohy_pobocky` — jen co okénko potřebuje. */
export type ZalohaCloveka = {
  employee_id: string;
  castka_haleru: number;
  business_date: string;
  stav: string;
  mesic?: string | null;
};

/** Řádek `vyplaceni_na_karte`: pobočka, na které jde člověku vyplatit. */
export type MistoVyplaceni = {
  branch_id: string;
  pobocka: string;
  domovska: boolean;
  /** Dnešní provozní den pobočky, YYYY-MM-DD. */
  den: string;
  pozastaveno: boolean;
};

export function VyplacenoNaZalohach({
  mesic,
  haleru,
  zalohy,
}: {
  /** První den měsíce, RRRR-MM-DD. */
  mesic: string;
  /** Částka z osobní karty — tatáž, kterou odečítá „Na výplatu po zálohách". */
  haleru: number;
  /** Zálohy TOHOHLE člověka, které volající vidí. */
  zalohy: ZalohaCloveka[];
}) {
  const s = souhrnZaloh(zalohy, mesic, haleru);
  const za = `za ${nazevMesice(mesic)}`;
  return (
    <KpiKarta
      ikona="kniha"
      ton="neutral"
      titulek="Vyplaceno na zálohách"
      hodnota={koruny(haleru)}
      popisy={[
        s === null
          ? `${za}, i z poboček, kam zálohy nevidíte`
          : s.pocet === 0
            ? `${za} žádná záloha`
            : `${pocet(s.pocet, "záloha", "zálohy", "záloh")} ${za}`,
        s && s.nepotvrzenych > 0
          ? `${pocet(s.nepotvrzenych, "čeká", "čekají", "čeká")} na potvrzení`
          : null,
      ]}
    />
  );
}

/**
 * „Vyplatit zálohu" — kreslí se jen majiteli (stránka se ptá jen za něj
 * a databáze jiným nevrátí ani řádek). Nic k vyplacení = nic na stránce.
 */
export function VyplatitZCloveka({
  rozsah,
  osoba,
  mesic,
  mista,
  pobockaAdresy,
}: {
  rozsah: string;
  osoba: { id: string; jmeno: string };
  /** Měsíc, na který se majitel dívá — předvybere se. */
  mesic: string;
  mista: MistoVyplaceni[];
  /** Pobočka z adresy, na firemní úrovni null. */
  pobockaAdresy: string | null;
}) {
  if (mista.length === 0) return null;

  if (mista.every((m) => m.pozastaveno)) {
    return (
      <p className="ds-uc-pruh" role="note">
        <strong>Zálohy jsou pozastavené.</strong> {osoba.jmeno} teď zálohu dostat nemůže. Povolíte ji
        v <Link href={`/${rozsah}/dochazka/zalohy`}>Zálohách</Link>.
      </p>
    );
  }

  // Pobočka z adresy, jinak domovská; jinak se musí vybrat.
  const misto =
    mista.find((m) => m.branch_id === pobockaAdresy) ??
    mista.find((m) => m.domovska) ??
    (mista.length === 1 ? mista[0] : null);

  return (
    // key: jiný měsíc = nové vyplnění, ne rozepsané z minulého.
    <details key={mesic} className="ds-uc-vyplata">
      <summary className="ft-tl ft-tl-hlavni">Vyplatit zálohu</summary>
      <div className="ds-plocha ds-uc-vyplata-telo">
        <FormularZalohy
          rozsah={rozsah}
          lide={[]}
          klic={randomUUID()}
          denVydeje={(misto ?? mista[0]).den}
          osoba={osoba}
          pobocky={mista.map((m) => ({ id: m.branch_id, nazev: m.pobocka }))}
          pobocka={misto?.branch_id ?? null}
          mesic={mesic}
          akce={vyplatitZalohuZKarty}
        />
      </div>
    </details>
  );
}
