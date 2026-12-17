import { hodinyAMinuty, koruny } from '@/lib/mzdy'
import { pocet } from '@/lib/sklonovani'
import { popisMesice } from '@/lib/zalohy-mesic'
import { presahZalohy, type OdpisZalohy, zbyvaZOdpracovanych } from '@/lib/zalohy-odpis'

/**
 * Okénko „Z odpracovaných dnů“ ve formuláři výplaty zálohy
 * (13. 12. 2026, otázka 324).
 *
 * Zadání Šéfíka: „u zadávání záloh aby se záloha odepisovala
 * z odpracovaných dnů“. Jako aplikace výplaty na počkání: dřív, než se
 * hotovost podá, je vidět, kolik má člověk za měsíc zálohy odpracováno
 * a vyděláno, kolik už dostal a kolik z toho zbývá. Nová záloha se
 * odepíše z toho, co zbývá; kdo chce víc, dostane varování (ne odmítnutí
 * — rozhodnutí 1. 9.: o penězích rozhoduje majitel).
 *
 * ČISTĚ KRESLICÍ: čísla z databáze (`zaloha_k_vyplaceni`), počty
 * z lib/zalohy-odpis.ts. Zvlášť od formuláře, ať se dá vykreslit
 * v testu (scripts/zalohy-odpis.test.mjs).
 *
 * Mzdy a zálohy nikdy do jazykového modelu (pravidlo 8).
 */
export default function OdpisZaloh({
  odpis,
  mesic,
  castkaHaleru,
}: {
  odpis: OdpisZalohy
  /** Měsíc, ke kterému záloha patří (RRRR-MM-01). */
  mesic: string
  /** Částka z formuláře; NULL = zatím žádná nebo neplatná. */
  castkaHaleru: number | null
}) {
  const zbyva = zbyvaZOdpracovanych(odpis)
  const presah = presahZalohy(odpis, castkaHaleru)
  const prevod = odpis.prevod_haleru

  return (
    <div className="ds-zal-odpis" data-odpis="z-odpracovanych" aria-live="polite">
      <p className="ds-zal-odpis-hlava">Z odpracovaných dnů · {popisMesice(mesic)}</p>
      <dl>
        <div className="ds-vy-radek">
          <dt>Odpracováno</dt>
          <dd>
            {odpis.dnu > 0
              ? `${pocet(odpis.dnu, 'den', 'dny', 'dní')} · ${hodinyAMinuty(odpis.odpracovano_minut)}`
              : 'zatím nic'}
          </dd>
        </div>
        <div className="ds-vy-radek">
          <dt>
            Vyděláno
            {odpis.sazba_chybi ? <span className="ds-mk-pod">část dnů bez sazby — skutečně víc</span> : null}
          </dt>
          <dd>{koruny(odpis.vydelano_haleru)}</dd>
        </div>
        <div className="ds-vy-radek">
          <dt>Zálohy za měsíc</dt>
          <dd>{odpis.zalohy_haleru > 0 ? `− ${koruny(odpis.zalohy_haleru)}` : koruny(0)}</dd>
        </div>
        {prevod === null ? (
          <div className="ds-vy-radek" data-radek="prevod-nejde">
            <dt>
              Z dřívějška
              <span className="ds-mk-pod">
                nejde spočítat — chybí sazba za{' '}
                {odpis.prevod_nejde_od ? popisMesice(odpis.prevod_nejde_od) : 'jeden z minulých měsíců'}
              </span>
            </dt>
            <dd>?</dd>
          </div>
        ) : prevod > 0 ? (
          <div className="ds-vy-radek" data-radek="prevod">
            <dt>
              Z dřívějška
              <span className="ds-mk-pod">zálohy, které výdělek minulých měsíců nepokryl</span>
            </dt>
            <dd>− {koruny(prevod)}</dd>
          </div>
        ) : null}
        <div className="ds-vy-radek ds-mk-soucet" data-radek="zbyva">
          <dt>Zbývá</dt>
          <dd>{koruny(zbyva)}</dd>
        </div>
      </dl>

      {presah > 0 ? (
        <p className="ds-zal-odpis-pozor" role="status">
          <strong>Víc, než zbývá:</strong> záloha je o {koruny(presah)} vyšší
          {odpis.dnu === 0 ? ' a za tenhle měsíc zatím nemá odpracovaný žádný den' : ''}. Vyplatit jde
          i tak — co výdělek měsíce nepokryje, odečte se z výplaty v dalších měsících.
        </p>
      ) : null}
    </div>
  )
}
