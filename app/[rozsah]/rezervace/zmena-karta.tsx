import Link from 'next/link'

import Badge from '@/components/ui/Badge'
import { datumACasSRokemVPasmu } from '@/lib/cas'
import {
  NAZVY_STAVU_ZMENY,
  hodnotaUdaje,
  nadpisZmeny,
  popisVyrizeni,
  radkyZmeny,
  rusiSe,
  vzkazZmeny,
  type ZmenaVeZdroji,
} from '@/lib/rezervace-zmena-zdroje'
import { vZdroji } from '@/lib/upozorneni-text'

import Ikona from '../ikona'
import { uzavritZmenuVeZdroji } from './akce'

/**
 * Rámeček „Změnit v Choice“ — ČISTĚ KRESLICÍ.
 *
 * Na stránce změny (kam vede upozornění a push) je to celý obsah: obsluha
 * u tabletu tu najde, KTEROU rezervaci (číslo v Choice, jméno, kdy), CO
 * a NA CO změnit, vzkaz a tlačítko „Hotovo v Choice“. V detailu rezervace
 * je to rámeček nad údaji, ať vedoucí ví, že změna ještě čeká.
 *
 * Co smí kdo (Hotovo, Odvolat, kontakt), řekla databáze
 * (`rezervace_zmena_zdroje`); tady se jen kreslí.
 */
export function KartaZmenyVeZdroji({ z, navrat, rozsah }: { z: ZmenaVeZdroji; navrat: 'zmena' | 'detail'; rozsah: string }) {
  const radky = radkyZmeny(z)
  const vzkaz = vzkazZmeny(z)
  const rusi = rusiSe(z)
  const ceka = z.stav === 'ceka'
  const kde = vZdroji(z.poskytovatel)
  const a = z.aktualni
  const jmeno = typeof a.jmeno_hosta === 'string' && a.jmeno_hosta.trim() ? a.jmeno_hosta.trim() : ''
  // KTERÁ rezervace — jak ji obsluha na tabletu najde: číslo, jméno, kdy, kolik.
  const ktera = [
    z.cislo ? `č. ${z.cislo}` : '',
    jmeno,
    [typeof a.datum === 'string' ? hodnotaUdaje('datum', a.datum) : '', typeof a.od === 'string' ? a.od : '']
      .filter(Boolean)
      .join(' '),
    a.pocet_osob !== undefined && a.pocet_osob !== null ? hodnotaUdaje('pocet_osob', a.pocet_osob) : '',
  ].filter(Boolean)

  return (
    <section className="ds-plocha ds-rez-zmena" data-stav={z.stav} aria-labelledby={`zmena-${z.id}`}>
      <div className="ds-plocha-hlava">
        <Ikona klic={rusi ? 'zavrit' : 'tuzka'} />
        <h2 id={`zmena-${z.id}`}>{nadpisZmeny(z)}</h2>
        <span style={{ marginLeft: 'auto' }}>
          <Badge tone={ceka ? 'warning' : z.stav === 'hotovo' ? 'success' : 'neutral'}>{NAZVY_STAVU_ZMENY[z.stav]}</Badge>
        </span>
      </div>

      <p className="ds-rez-zmena-ktera">
        <span className="ds-rez-zmena-oci">Rezervace</span>
        {ktera.length > 0 ? ktera.join(' · ') : 'bez údajů'}
        {navrat === 'zmena' && z.pobocka ? <span className="ds-rez-zmena-pobocka"> — {z.pobocka}</span> : null}
      </p>

      {rusi ? (
        <p className="ds-rez-zmena-zrusit">
          <strong>Rezervaci {kde} zrušte.</strong>
        </p>
      ) : null}

      {radky.length > 0 ? (
        <table className="ds-rez-zmena-tabulka">
          <caption className="sr-only">Co změnit {kde}</caption>
          <thead>
            <tr>
              <th scope="col">Údaj</th>
              <th scope="col">{kde.replace(/^v /, 'V ')} teď</th>
              <th scope="col">Změnit na</th>
            </tr>
          </thead>
          <tbody>
            {radky.map((r) => (
              <tr key={r.klic} data-hotovo={r.hotovo ? 'ano' : undefined}>
                <th scope="row">{r.nazev}</th>
                <td className="ds-rez-zmena-ted">{r.ted}</td>
                <td className="ds-rez-zmena-na">
                  <strong>{r.na}</strong>
                  {r.hotovo ? <span className="ds-rez-zmena-uz"> ✓ už je {kde}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {vzkaz ? (
        <div className="ds-rez-zmena-vzkaz">
          <span className="ds-rez-zmena-oci">Vzkaz</span>
          <p>{vzkaz}</p>
        </div>
      ) : null}

      <p className="ds-rez-zmena-meta">
        {z.zadal ? `Zadal(a) ${z.zadal}` : 'Zadáno'}
        {z.zadanoKdy ? ` ${datumACasSRokemVPasmu(z.zadanoKdy, z.zona)}` : ''}.
      </p>

      {ceka ? (
        <p className="ds-rez-zdroj">
          Až změnu na tabletu uděláte, ťukněte na „Hotovo {kde}“ — upozornění tím zmizí i ostatním.
          {vzkaz
            ? ' Vzkaz Foodtab z Choice nepozná, tady to bez tlačítka nejde.'
            : ' Když na to zapomenete, Foodtab změnu pozná sám, až ji z Choice načte (každých 15 minut).'}
        </p>
      ) : (
        <p className="ds-rez-hlaska" data-ton={z.stav}>
          {popisVyrizeni(z, z.vyrizenoKdy ? datumACasSRokemVPasmu(z.vyrizenoKdy, z.zona) : '')}
        </p>
      )}

      {z.smiHotovo || z.smiOdvolat || (navrat === 'zmena' && z.cteRezervace) ? (
        <div className="ds-rez-tlacitka" style={{ marginTop: '14px' }}>
          {z.smiHotovo ? (
            <form action={uzavritZmenuVeZdroji}>
              <input type="hidden" name="jak" value="hotovo" />
              <input type="hidden" name="rozsah" value={rozsah} />
              <input type="hidden" name="zmena" value={z.id} />
              <input type="hidden" name="navrat" value={navrat} />
              <button type="submit" className="ft-tl ft-tl-hlavni">
                Hotovo {kde}
              </button>
            </form>
          ) : null}
          {z.smiOdvolat ? (
            <form action={uzavritZmenuVeZdroji}>
              <input type="hidden" name="jak" value="odvolat" />
              <input type="hidden" name="rozsah" value={rozsah} />
              <input type="hidden" name="zmena" value={z.id} />
              <input type="hidden" name="navrat" value={navrat} />
              <button type="submit" className="ft-tl ft-tl-vedlejsi">
                Odvolat žádost
              </button>
            </form>
          ) : null}
          {navrat === 'zmena' && z.cteRezervace ? (
            <Link href={`/${z.pobockaSlug}/rezervace/${z.rezervaceId}`} className="ft-tl ft-tl-vedlejsi">
              Otevřít rezervaci
            </Link>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
