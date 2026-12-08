import Link from "next/link";

import Ikona from "../ikona";
import type { IkonaKlic } from "../nabidka";

/**
 * Záložky Docházky ve dvou sadách (29. 11. 2026, docs/dochazka-menu-navrh.md).
 *
 * Zadání majitele: „rozdělit to na zaměstnance a na sebe … oddělit od sebe
 * výdělky, docházku a zálohy, a to zvlášť pro mě a zvlášť pro zaměstnance.“
 *
 *   Moje docházka   Docházka · Výdělek · Zálohy      (já)
 *   Zaměstnanci     Docházka · Výdělky · Zálohy      (ostatní)
 *
 * Do 29. 11. tu byla jedna řada Docházka · Můj účet · Výdělky · Zálohy,
 * ve které se „moje“ a „lidí“ pletly (Výdělky a Zálohy byly výdělky
 * a zálohy OSTATNÍCH, vedle Můj účet). Každá sada patří k jedné položce
 * menu; která sada se kreslí, říká aktivní záložka.
 *
 * Stejný vzor jako PcZalozky (Vzkazy a úkoly): odkazy, přepíná se
 * adresou, funguje bez JavaScriptu a odkaz jde poslat dál.
 *
 * PRÁVA TADY NEJSOU. Které záložky se kreslí, spočítala stránka
 * (`zalozky-prava.ts`) a poslala to sem. Schovaná záložka navíc není
 * zámek — každá podstránka si právo ověřuje sama a v databázi hlídá
 * druhá linie.
 */

export type KlicZalozky =
  | "dochazka"
  | "muj-vydelek"
  | "moje-zalohy"
  | "lide"
  | "vydelky"
  | "zalohy";

export type SadaZalozek = "moje" | "lide";

export const ZALOZKY: readonly {
  klic: KlicZalozky;
  sada: SadaZalozek;
  nazev: string;
  ikona: IkonaKlic;
  adresa: (rozsah: string) => string;
  /** Záložka umí `?mesic=` — přepnutím se nemá ztratit vybraný měsíc. */
  sMesicem: boolean;
}[] = [
  { klic: "dochazka", sada: "moje", nazev: "Docházka", ikona: "hodiny", adresa: (r) => `/${r}/dochazka`, sMesicem: true },
  { klic: "muj-vydelek", sada: "moje", nazev: "Výdělek", ikona: "mince", adresa: (r) => `/${r}/dochazka/muj-vydelek`, sMesicem: true },
  { klic: "moje-zalohy", sada: "moje", nazev: "Zálohy", ikona: "kniha", adresa: (r) => `/${r}/dochazka/moje-zalohy`, sMesicem: true },
  { klic: "lide", sada: "lide", nazev: "Docházka", ikona: "hodiny", adresa: (r) => `/${r}/dochazka/lide`, sMesicem: true },
  { klic: "vydelky", sada: "lide", nazev: "Výdělky", ikona: "mince", adresa: (r) => `/${r}/dochazka/vydelky`, sMesicem: true },
  // Zálohy lidí ukazují vždy běžící měsíc, parametr by jen visel v adrese.
  { klic: "zalohy", sada: "lide", nazev: "Zálohy", ikona: "kniha", adresa: (r) => `/${r}/dochazka/zalohy`, sMesicem: false },
];

/** Ke které sadě záložka patří. */
export function sadaZalozky(klic: KlicZalozky): SadaZalozek {
  return ZALOZKY.find((z) => z.klic === klic)?.sada ?? "moje";
}

const POPISEK_SADY: Record<SadaZalozek, string> = {
  moje: "Moje docházka",
  lide: "Zaměstnanci",
};

export default function DochazkaZalozky({
  rozsah,
  aktivni,
  viditelne,
  mesic = null,
}: {
  rozsah: string;
  aktivni: KlicZalozky;
  /** Záložky, na které člověk má právo (z obou sad). Ostatní se nekreslí. */
  viditelne: KlicZalozky[];
  /** Měsíc z adresy (RRRR-MM), už ověřený stránkou; jinak nic. */
  mesic?: string | null;
}) {
  const sada = sadaZalozky(aktivni);
  const zalozky = ZALOZKY.filter((z) => z.sada === sada && viditelne.includes(z.klic));

  // Jediná záložka není volba. Kdo vidí jen svou Docházku (čerstvě
  // pozvaný, ještě bez zaměstnaneckého záznamu), nemá dostat lištu
  // s jedním odkazem na stránku, na které už stojí.
  if (zalozky.length < 2) return null;

  return (
    <nav className="ds-zalozky" aria-label={POPISEK_SADY[sada]}>
      {zalozky.map((z) => (
        <Link
          key={z.klic}
          href={mesic && z.sMesicem ? `${z.adresa(rozsah)}?mesic=${mesic}` : z.adresa(rozsah)}
          aria-current={z.klic === aktivni ? "page" : undefined}
        >
          <Ikona klic={z.ikona} />
          {z.nazev}
        </Link>
      ))}
    </nav>
  );
}
