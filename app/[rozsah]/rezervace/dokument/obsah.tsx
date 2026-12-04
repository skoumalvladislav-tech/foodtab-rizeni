import Link from 'next/link'

import { datumACasSRokemVPasmu } from '@/lib/cas'
import { poznamkaNahledu, prazdnyNahled, type NahledDocx } from '@/lib/docx-nahled'
import { velikostText } from '@/lib/rezervace-prilohy'

import Ikona from '../../ikona'
import Nadpis from '../../nadpis'
import { ZalozkyRezervaci } from '../prvky'
import { ObsahDokumentu } from './text'

/**
 * Náhled dokumentu Word — ČISTĚ KRESLICÍ jako obsah.tsx o úroveň výš.
 * Data a přístup řeší dokument/[id]/page.tsx.
 */

export function DokumentObsah({
  rozsah,
  priloha,
  zona,
  kCemu,
  zpet,
  nahled,
  chyba,
}: {
  rozsah: string
  priloha: { id: string; nazev: string; velikost: number; nahrano: string }
  zona: string
  /** „Novákovi · čt 5. 11. · 19:00–23:00“ nebo „ke dni čt 5. 11.“ */
  kCemu: string | null
  zpet: { href: string; text: string }
  nahled: NahledDocx | null
  /** Proč náhled není (věta pro člověka). */
  chyba: string | null
}) {
  const prazdny = nahled ? prazdnyNahled(nahled) : null
  const poznamka = nahled ? poznamkaNahledu(nahled) : null
  return (
    <>
      <Nadpis
        oci="Provoz · Rezervace a akce · Dokument"
        popis={[
          'Dokument Word',
          velikostText(priloha.velikost),
          `nahráno ${datumACasSRokemVPasmu(priloha.nahrano, zona)}`,
          kCemu,
        ]
          .filter(Boolean)
          .join(' · ')}
        vpravo={
          <a href={`/api/rezervace/soubor/${priloha.id}`} className="ft-tl ft-tl-hlavni">
            Stáhnout originál
          </a>
        }
      >
        {/* Název souboru bývá bez mezer (Objednavka_rautu_15-11.docx) —
            bez zalomení kdekoli by na telefonu roztáhl stránku do šířky. */}
        <span className="ds-dokument-nazev">{priloha.nazev}</span>
      </Nadpis>
      <div className="ds-rez" style={{ padding: '0 16px 32px' }}>
        <ZalozkyRezervaci rozsah={rozsah} aktivni="kalendar" />
        <p className="ds-dokument-pozn">
          <Link href={zpet.href}>
            <Ikona klic="sipkaVlevo" /> {zpet.text}
          </Link>
          <span>
            Náhled ukazuje text a tabulky. Obrázky, záhlaví a zápatí, poznámky pod čarou, komentáře a přesné rozvržení má jen
            originál — tlačítko Stáhnout originál ho uloží do Stažených souborů, otevře se ve Wordu.
          </span>
        </p>
        {chyba ? (
          <p className="hlaska-chyba" role="alert" style={{ margin: 0 }}>
            {chyba} Originál jde stáhnout tlačítkem Stáhnout originál.
          </p>
        ) : nahled ? (
          <>
            {poznamka ? (
              <p className="ds-rez-zdroj" role="status">
                {poznamka}
              </p>
            ) : null}
            <article className="ds-plocha ds-dokument" aria-label={`Obsah dokumentu ${priloha.nazev}`}>
              {prazdny ? <p className="ds-dokument-nic">{prazdny}</p> : <ObsahDokumentu bloky={nahled.bloky} />}
            </article>
          </>
        ) : null}
      </div>
    </>
  )
}
