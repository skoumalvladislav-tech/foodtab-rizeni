'use client'

import { useActionState, useState } from 'react'

import { pozadatOZmenuVeZdroji, type StavFormulare } from './akce'

export type HodnotyZmeny = {
  datum: string
  od: string
  pocet_osob: string
  jmeno_hosta: string
  telefon: string
  email: string
  zrusit: boolean
  vzkaz: string
}

/**
 * Formulář „Změnit v Choice“ v detailu rezervace z rezervačního systému.
 *
 * Choice změnu přes rozhraní neumí, takže se nic nepřepisuje: formulář
 * pošle všechny údaje a databáze sama pozná, co se proti Choice liší
 * (`rezervace_pozadat_o_zmenu_zdroje`). To pošle obsluze, která je na
 * pobočce v práci. Čekající žádost se novou nahradí; formulář vrácený na
 * hodnoty z Choice ji odvolá.
 *
 * Předvyplněné je to, co platí: hodnoty z Choice, přes ně čekající změna.
 * Klientský kvůli chybám u formuláře (jméno a telefon nepatří do adresy).
 */
export default function FormularZmenyVeZdroji({
  rozsah,
  id,
  hodnoty,
  nazevSystemu,
  ceka,
}: {
  rozsah: string
  id: string
  hodnoty: HodnotyZmeny
  /** „Choice“, jinak „rezervační systém“. */
  nazevSystemu: string
  /** Už čeká žádost (tlačítko pak říká „Poslat novou podobu“). */
  ceka: boolean
}) {
  const [stav, akce, odesila] = useActionState<StavFormulare, FormData>(pozadatOZmenuVeZdroji, { stav: 'klid' })
  const [zrusit, setZrusit] = useState(hodnoty.zrusit)

  return (
    <form action={akce} className="ds-rez-formular" aria-describedby={stav.stav === 'chyba' ? 'zmena-chyby' : undefined}>
      <input type="hidden" name="rozsah" value={rozsah} />
      <input type="hidden" name="id" value={id} />

      <p className="ds-rez-zdroj">
        {nazevSystemu === 'Choice' ? 'Choice' : 'Rezervační systém'} změnu z Foodtabu přijmout neumí — udělá ji obsluha
        na tabletu. Upravte, co se má změnit, a Foodtab to pošle všem z obsluhy, kdo jsou teď v práci (kdo přijde později,
        dostane to po příchodu). Údaje tady se změní, až je Foodtab z {nazevSystemu === 'Choice' ? 'Choice' : 'systému'} načte.
      </p>

      {stav.stav === 'chyba' ? (
        <div id="zmena-chyby" role="alert">
          {stav.chyby.map((c) => (
            <p key={c} className="hlaska-chyba" style={{ margin: '0 0 6px' }}>
              {c}
            </p>
          ))}
        </div>
      ) : null}

      <label className="ds-field" style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
        <input type="checkbox" name="zrusit" value="1" checked={zrusit} onChange={(e) => setZrusit(e.target.checked)} />
        <span>Rezervaci zrušit</span>
      </label>

      <fieldset className="ds-rez-mrizka" disabled={zrusit} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <legend className="sr-only">Nové údaje</legend>
        <label className="ds-field">
          <span className="ds-field-label">Datum</span>
          <input className="ds-input" type="date" name="datum" defaultValue={hodnoty.datum} />
        </label>
        <label className="ds-field">
          <span className="ds-field-label">Čas</span>
          <input className="ds-input" type="time" name="od" defaultValue={hodnoty.od} />
        </label>
        <label className="ds-field">
          <span className="ds-field-label">Počet osob</span>
          <input className="ds-input" type="number" inputMode="numeric" min={1} max={10000} name="pocet_osob" defaultValue={hodnoty.pocet_osob} />
        </label>
        <label className="ds-field">
          <span className="ds-field-label">Na jméno</span>
          <input className="ds-input" name="jmeno_hosta" defaultValue={hodnoty.jmeno_hosta} maxLength={120} autoComplete="off" />
        </label>
        <label className="ds-field">
          <span className="ds-field-label">Telefon</span>
          <input className="ds-input" type="tel" name="telefon" defaultValue={hodnoty.telefon} maxLength={40} autoComplete="off" />
        </label>
        <label className="ds-field">
          <span className="ds-field-label">E-mail</span>
          <input className="ds-input" type="email" name="email" defaultValue={hodnoty.email} maxLength={254} autoComplete="off" />
        </label>
      </fieldset>

      <label className="ds-field">
        <span className="ds-field-label">Vzkaz pro obsluhu (nepovinné)</span>
        <textarea className="ds-input ds-rez-text" name="vzkaz" defaultValue={hodnoty.vzkaz} maxLength={1000} placeholder="Třeba: přidat do poznámky dětskou židličku." />
        <span className="ds-field-hint">Uvidí ho obsluha v aplikaci, ne na zamčené obrazovce telefonu.</span>
      </label>

      <div className="ds-rez-tlacitka">
        <button type="submit" className="ft-tl ft-tl-hlavni" disabled={odesila}>
          {odesila ? 'Posílá se…' : ceka ? 'Poslat obsluze novou podobu' : 'Poslat obsluze'}
        </button>
      </div>
    </form>
  )
}
