import Link from "next/link";

import Ikona from "@/app/[rozsah]/ikona";
import type { PolozkaListy } from "@/lib/spodni-lista";
import type { PolozkaProp } from "./AppShell";
import MobileVice, { type SkupinaVice } from "./MobileVice";

/**
 * Spodní lišta na mobilu — nejčastější obrazovky, zbytek pod „Více".
 * Vytažena z ram.tsx (design systém, 15.9.2026), chování beze změny.
 *
 * Od 25. 9. 2026 „Více" nevede na rozcestník (zrušený), ale otevírá
 * výsuvné menu na místě — viz MobileVice. A je tu vždycky: kdo má
 * v modulu jen tři obrazovky, pod „Více" pořád najde ostatní moduly,
 * Nastavení, vzhled a odhlášení.
 *
 * Od 1. 12. 2026 je v Provozu první položka zvýrazněná — Píchnout
 * (Moje docházka pod jiným názvem, lib/spodni-lista.ts). Kreslí se jako
 * kulaté mosazné tlačítko ve stejném slotu: nic dalšího z lišty
 * nevytlačí a dotykový cíl je celý sloupec jako u ostatních.
 */
export default function MobileBottomNav({
  rozsah,
  doListy,
  aktivniVListe,
  aktivniSegment,
  skupinyVice,
  odznaky,
}: {
  rozsah: string;
  doListy: PolozkaListy<PolozkaProp>[];
  /** Co v liště svítí (`aktivniVListe`) — může být zkratka mimo nabídku. */
  aktivniVListe: string | undefined;
  /** Obrazovka, na které člověk je — pro menu „Více". */
  aktivniSegment: string | undefined;
  /** Všechno, na co člověk dosáhne — obsah menu „Více". */
  skupinyVice: SkupinaVice[];
  /** Počty nepřečtených podle segmentu položky; nula se nekreslí. */
  odznaky?: Record<string, number>;
}) {
  return (
    <nav className="ft-mob-bottom" aria-label="Obrazovky">
      {doListy.map((p) =>
        p.hotovo ? (
          <Link
            key={p.segment}
            href={p.adresa ?? `/${rozsah}/${p.segment}`}
            className={[p.zvyraznena ? "ft-mob-pichnout" : "", p.segment === aktivniVListe ? "on" : ""].filter(Boolean).join(" ") || undefined}
            aria-current={p.segment === aktivniVListe ? "page" : undefined}
            aria-label={p.zvyraznena ? p.nazev : undefined}
          >
            {p.zvyraznena ? (
              <i className="ft-mob-pichnout-kruh" aria-hidden="true">
                <Ikona klic={p.ikona} />
              </i>
            ) : (
              <Ikona klic={p.ikona} />
            )}
            <span>{p.kratky}</span>
            {(odznaky?.[p.segment] ?? 0) > 0 ? (
              <b className="pc-odznak-lista">
                <span aria-hidden="true">{(odznaky?.[p.segment] ?? 0) > 99 ? "99+" : odznaky?.[p.segment]}</span>
                <span className="sr-only">{odznaky?.[p.segment]} nepřečtených</span>
              </b>
            ) : null}
          </Link>
        ) : (
          <span key={p.segment} style={{ flex: 1 }} />
        ),
      )}

      <MobileVice rozsah={rozsah} skupiny={skupinyVice} aktivniSegment={aktivniSegment} />
    </nav>
  );
}
