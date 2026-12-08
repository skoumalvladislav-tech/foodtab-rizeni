/**
 * Náklady na lidi za měsíc — jedno pravidlo pro Výdělky i Finance.
 *
 * Rozhodnutí majitele 29. 11. 2026 (otázka 290, docs/dochazka-menu-navrh.md,
 * oddíl 3): zálohy vedení se počítají do celkových nákladů, stejně jako
 * zálohy zaměstnanců. Pravidlo:
 *
 *   NÁKLAD NA ČLOVĚKA = TO VĚTŠÍ z (vyděláno podle docházky, zálohy v měsíci)
 *
 *   * zaměstnanec se sazbou: záloha je kus jeho mzdy vyplacený dopředu —
 *     už je ve „vyděláno“ a nesmí se přičíst podruhé;
 *   * majitel a vedení bez sazby (nebo bez docházky): Foodtab o jejich
 *     mzdě neví nic, jediné peníze, o kterých ví, jsou zálohy;
 *   * kdo si vybral víc, než vydělal: odešlo to, co si vybral.
 *
 * Nikde se tedy nemusí označovat, kdo je „vedení“ — pravidlo je stejné
 * pro všechny.
 *
 * Vstupem jsou hotová čísla z `public.vydelky_prehled` (vyděláno =
 * app.earnings, zálohy = nestornované i nepotvrzené ze všech poboček).
 * Nic se tu nenásobí sazbou. SLABÉ MÍSTO (vědomě, otázka 290): přeplatek,
 * který se strhne příští měsíc, se v součtu dvou měsíců projeví dvakrát.
 *
 * Mzdová data: nikdy do jazykového modelu (pravidlo 8).
 */

/** Co pravidlo z řádku `vydelky_prehled` potřebuje. */
export type RadekNakladu = {
  vydelano_haleru: number
  zalohy_haleru: number
  sazba_chybi: boolean
}

/** Náklad na jednoho člověka v haléřích. */
export function nakladCloveka(r: RadekNakladu): number {
  return Math.max(cislo(r.vydelano_haleru), cislo(r.zalohy_haleru))
}

export type SouhrnNakladu = {
  /** Součet nákladů na lidi v haléřích. */
  haleru: number
  /** Kolik lidí do součtu vstoupilo (řádky s nenulovým nákladem). */
  lidi: number
  /** U kolika lidí rozhodly zálohy (zálohy > vyděláno). */
  zeZaloh: number
  /**
   * Kolik lidí má v měsíci den bez sazby. Jejich vyděláno je nižší, než
   * bude, takže i náklad může být nižší — obrazovka to řekne varováním.
   */
  bezSazby: number
}

/**
 * Součet za lidi. Sčítá se PO LIDECH (u každého to větší zvlášť), ne
 * „max(součet vyděláno, součet záloh)“: jinak by zálohy majitele zmizely
 * pod vydělanými mzdami ostatních.
 */
export function soucetNakladuLidi(radky: readonly RadekNakladu[]): SouhrnNakladu {
  const s: SouhrnNakladu = { haleru: 0, lidi: 0, zeZaloh: 0, bezSazby: 0 }
  for (const r of radky) {
    const naklad = nakladCloveka(r)
    if (naklad <= 0) {
      if (r.sazba_chybi) s.bezSazby++
      continue
    }
    s.haleru += naklad
    s.lidi++
    if (cislo(r.zalohy_haleru) > cislo(r.vydelano_haleru)) s.zeZaloh++
    if (r.sazba_chybi) s.bezSazby++
  }
  return s
}

/** PostgREST posílá bigint jako číslo, ale u peněz se na to nespoléháme. */
function cislo(v: unknown): number {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}
