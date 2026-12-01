import { koruny } from "@/lib/mzdy";
import { denCesky } from "@/lib/upozorneni-text";
import { poznamkaMesice } from "@/lib/zalohy-mesic";

import { KpiKarta } from "../dnes/prvky";

/**
 * Nepotvrzené zálohy přihlášeného — karta v Moje docházka → Zálohy (do
 * 29. 11. 2026 na hlavní záložce Docházky; zadání majitele 25. 9. 2026:
 * „pracovníkovi který si zálohu bere přijde notifikace a potvrdí ve svém
 * telefonu že si ji vzal").
 *
 * Kam vede upozornění `zaloha.vyplacena`. Potvrzuje se TADY, ne ve
 * zvonečku: tady je vidět, co je opravdu nepotvrzené (upozornění může
 * být starší než potvrzení PINem na tabletu).
 *
 * ČISTĚ KRESLICÍ. Data dává `public.moje_nepotvrzene_zalohy` (jen vlastní,
 * jen nepotvrzené) a zámek je v `potvrdit_moji_zalohu`. Serverová akce
 * přichází jako parametr, ať jde karta vykreslit i mimo aplikaci
 * (scripts/zalohy.test.mjs).
 *
 * Vzhled podle oddílu 11 (docs/vzhled-zadani.md): `KpiKarta` s ikonou ze
 * sdílené sady, částka patkově, jedno hlavní tlačítko na kartu.
 */

export type ZalohaKPotvrzeni = {
  id: string;
  castka_haleru: number;
  business_date: string;
  vyplaceno_kdy: string;
  /** Kdo ji vydal. Prázdné, když se jméno nedá dohledat. */
  vydal: string | null;
  pobocka: string | null;
  /**
   * Měsíc, ke kterému záloha patří (YYYY-MM-01, migrace 20261203100000).
   * Bez klíče (nenasazeno) patří k měsíci výplaty a nic se nepíše.
   */
  mesic?: string | null;
};

export default function ZalohyKPotvrzeni({
  zalohy,
  rozsah,
  akce,
}: {
  zalohy: ZalohaKPotvrzeni[];
  rozsah: string;
  akce: (formData: FormData) => Promise<void>;
}) {
  if (zalohy.length === 0) return null;

  return (
    <section aria-label="Zálohy k potvrzení" className="ds-zalohy-potvrdit">
      {zalohy.map((z) => (
        <KpiKarta
          key={z.id}
          ikona="mince"
          ton="pozor"
          titulek="Máte nepotvrzenou zálohu"
          hodnota={koruny(z.castka_haleru)}
          popisy={[
            [z.vydal ? `Vydal(a) ${z.vydal}` : null, denCesky(z.business_date), z.pobocka]
              .filter(Boolean)
              .join(" · "),
            // Záloha k jinému měsíci, než kdy se vyplatila (1. 12. 2026).
            poznamkaMesice(z),
            "Potvrďte jen tehdy, když ji máte v ruce. Kdo ji vydal, uvidí potvrzení v upozorněních.",
          ]}
          paticka={
            <form action={akce}>
              <input type="hidden" name="rozsah" value={rozsah} />
              <input type="hidden" name="zaloha" value={z.id} />
              {/*
                Víc karet = víc stejných tlačítek. Čtečka čte jen nápis
                tlačítka, takže nese i částku a den — jinak by dvakrát
                přečetla totéž a nebylo by poznat, co se potvrzuje.
              */}
              <button
                type="submit"
                className="ft-tl ft-tl-hlavni ds-kpi-tlacitko"
                aria-label={`Potvrdit převzetí zálohy ${koruny(z.castka_haleru)} (${denCesky(z.business_date)})`}
              >
                Potvrdit, že jsem ji dostal/a
              </button>
            </form>
          }
        />
      ))}
    </section>
  );
}

/*
  Do 29. 11. 2026 tu byla funkce `mistoZaloh` (karta na Docházce: při
  píchání žádná, u vedoucího v přehledu, jinak nahoře). Od rozdělení
  Docházky se karta kreslí jen v Moje docházka → Zálohy, nahoře, a Moje
  docházka má místo ní jednořádkový odkaz — rozhodovat není co.
*/

/**
 * Hláška po potvrzení v telefonu (`?zaloha=potvrzena` / `?zaloha=chyba`).
 *
 * Zprávu neslibuje natvrdo: vydávající ji nedostane, když zálohu vydal
 * i potvrdil sám, když nemá aktivní členství nebo když už účet nemá.
 * A na telefon mimo směnu dojde až s příchodem. „Potvrzená" se ukáže
 * JEN u `potvrzena`, nikdy vedle chyby.
 */
export function HlaskaPotvrzeniZalohy({
  vysledek,
  duvod,
}: {
  vysledek?: string;
  duvod?: string;
}) {
  if (vysledek === "potvrzena") {
    return (
      <p role="status" className="ds-zalohy-hlaska" style={{ fontSize: "14px", color: "var(--dobre)" }}>
        Záloha je potvrzená. Kdo vám ji vydal, uvidí to v upozorněních.
      </p>
    );
  }
  if (vysledek === "chyba" && duvod?.trim()) {
    return (
      <p role="alert" className="hlaska-chyba ds-zalohy-hlaska">
        {duvod}
      </p>
    );
  }
  return null;
}
