'use client'

import { useState } from 'react'

/**
 * Tlačítko „Do archivu" u řádku zaměstnance (dřív „Smazat"). Dva kroky.
 *
 * V řádku je tiché (.ft-tl-vedlejsi). Jedenáct červených tlačítek pod
 * sebou dělá z výstrahy tapetu. Plný nebezpečný vzhled přijde až na
 * druhý krok, kdy se opravdu ptáme — přesun bere člověku přístup do
 * firmy, i když se nic nemaže.
 *
 * Ptáme se v ploše, ne přes window.confirm: systémové okno se nedá
 * obarvit a hlavně se do něj nevejde vysvětlení, na kterém tady záleží
 * víc než na barvě — co se s člověkem stane a co ne.
 *
 * Tlačítko je pořád type="submit" a první kliknutí se ruší až
 * v obsluze. Bez JavaScriptu tak formulář odejde rovnou, jako dřív;
 * řádek zůstává v databázi a z Archivu jde vrátit.
 *
 * Klientská je jen ta otázka. Vlastní přesun dělá serverová akce, která
 * si oprávnění ověří znovu — kdo obejde otázku, nic tím neotevře.
 */
export default function SmazatZamestnance({
  akce,
  id,
  rozsah,
  jmeno,
}: {
  /** Serverová akce z ./akce.ts. Předává se jako vlastnost. */
  akce: (formData: FormData) => Promise<void>
  id: string
  rozsah: string
  /** Do otázky, ať je vidět, o koho jde. */
  jmeno: string
}) {
  const [ptameSe, setPtameSe] = useState(false)

  return (
    <form action={akce} style={{ display: 'inline-grid', gap: '6px', justifyItems: 'start' }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="rozsah" value={rozsah} />

      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        {/*
          Je to pořád tentýž prvek, jen jinak vypadá a jinak se jmenuje.
          React ho proto nevyhodí a nenahradí novým — kdo se sem dostal
          klávesnicí, o zaměření nepřijde.
        */}
        <button
          type="submit"
          className={`ft-tl ft-tl-male ${ptameSe ? 'ft-tl-nebezpecne' : 'ft-tl-vedlejsi'}`}
          onClick={(e) => {
            if (ptameSe) return
            e.preventDefault()
            setPtameSe(true)
          }}
        >
          {ptameSe ? `Opravdu přesunout ${jmeno} do archivu` : 'Do archivu'}
        </button>

        {ptameSe ? (
          <button
            type="button"
            className="ft-tl ft-tl-vedlejsi ft-tl-male"
            onClick={() => setPtameSe(false)}
          >
            Zpět
          </button>
        ) : null}
      </div>

      {/*
        Pravidlo 9: přesun je označení, ne výmaz. Kdo tohle neví, bojí se
        kliknout — nebo klikne a čeká, že tím zmizí i docházka. Proto to
        stojí přímo v otázce, ne v nápovědě někde jinde.

        A říká se i to, co NEsedí (otázka 321): z Výdělků zmizí i zpětně.
        Tvrdit „výdělky zůstanou" by byla lež — řádky ano, přehled ne.
      */}
      {ptameSe ? (
        <p
          aria-live="polite"
          style={{
            margin: 0,
            fontSize: '12px',
            color: 'var(--muted)',
            maxWidth: '38ch',
            textAlign: 'left',
          }}
        >
          Zmizí z Lidí a přesune se do Archivu, odkud ho jde vrátit. Nic
          se nemaže — docházka, směny a zálohy zůstávají. Když má účet,
          přestane do firmy vidět. Nejde to, dokud má naplánovanou směnu
          nebo neukončený příchod. Pozor: z přehledu Výdělky zmizí
          i za minulé měsíce.
        </p>
      ) : null}
    </form>
  )
}
