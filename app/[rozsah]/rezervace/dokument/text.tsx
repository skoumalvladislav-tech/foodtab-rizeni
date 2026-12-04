import type { ReactNode } from 'react'

import type { Blok, Odstavec, Usek } from '@/lib/docx-nahled'

/**
 * Text dokumentu Word — v náhledu (obsah.tsx) i v tisku přehledu akcí
 * (../tisk/obsah.tsx).
 *
 * Obsah dokumentu je strom obyčejných dat z lib/docx-nahled.ts a kreslí
 * se jako text (React ho escapuje). Žádné vkládání HTML — dokument je
 * cizí soubor.
 */

function Text({ u }: { u: Usek }) {
  if (u.zastupny) return <span className="ds-dokument-obrazek">{u.text}</span>
  let obsah: ReactNode = u.text
  if (u.podtrzeno) obsah = <u>{obsah}</u>
  if (u.kurziva) obsah = <em>{obsah}</em>
  if (u.tucne) obsah = <strong>{obsah}</strong>
  return obsah
}

function Texty({ p }: { p: Odstavec }) {
  return p.useky.map((u, i) => <Text key={i} u={u} />)
}

/** Nadpisy dokumentu jsou o úroveň níž než nadpis stránky (název souboru). */
const NADPISY = { 1: 'h2', 2: 'h3', 3: 'h4' } as const

export function ObsahDokumentu({ bloky }: { bloky: Blok[] }) {
  const vysledek: ReactNode[] = []
  for (let i = 0; i < bloky.length; i++) {
    const b = bloky[i]
    if (b.druh === 'tabulka') {
      vysledek.push(
        <div key={i} className="ds-dokument-tabulka">
          <table>
            <tbody>
              {b.radky.map((radek, r) => (
                <tr key={r}>
                  {/* Sloučené buňky přes colSpan/rowSpan — jinak by hodnota
                      skončila pod cizím sloupcem. Pokračování svisle
                      sloučené buňky se nekreslí. */}
                  {radek.map((bunka, c) =>
                    bunka.sloucena ? null : bunka.odsazeni ? (
                      <td key={c} colSpan={bunka.sirka > 1 ? bunka.sirka : undefined} className="ds-dokument-mimo" aria-hidden="true" />
                    ) : (
                      <td
                        key={c}
                        colSpan={bunka.sirka > 1 ? bunka.sirka : undefined}
                        rowSpan={bunka.vyska > 1 ? bunka.vyska : undefined}
                      >
                        <ObsahDokumentu bloky={bunka.bloky} />
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
    } else if (b.nadpis) {
      // Prázdný nadpis (smazaný text, značka před tabulkou) je jen mezera —
      // prázdné <h2> by čtečka obrazovky hlásila jako nadpis.
      const H = NADPISY[b.nadpis]
      vysledek.push(
        b.useky.length ? (
          <H key={i}>
            <Texty p={b} />
          </H>
        ) : (
          <p key={i} className="ds-dokument-mezera" aria-hidden="true" />
        ),
      )
    } else if (b.odrazka) {
      // Odrážky za sebou jsou jeden seznam.
      const polozky: Odstavec[] = []
      while (i < bloky.length) {
        const dalsi = bloky[i]
        if (dalsi.druh !== 'odstavec' || dalsi.nadpis || !dalsi.odrazka) break
        polozky.push(dalsi)
        i++
      }
      i--
      vysledek.push(
        <ul key={i}>
          {polozky.map((p, j) => (
            <li key={j}>
              <Texty p={p} />
            </li>
          ))}
        </ul>,
      )
    } else {
      vysledek.push(
        b.useky.length ? (
          <p key={i}>
            <Texty p={b} />
          </p>
        ) : (
          <p key={i} className="ds-dokument-mezera" aria-hidden="true" />
        ),
      )
    }
  }
  return vysledek
}
