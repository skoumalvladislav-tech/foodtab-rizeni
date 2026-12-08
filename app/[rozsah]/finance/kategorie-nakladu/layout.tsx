import type { ReactNode } from 'react'

import JenProFirmu, { jeRozsahFirmy } from '../jen-pro-firmu'

/**
 * Číselník kategorií nákladů — jen za celou firmu (Finance Fáze 0, krok 5).
 *
 * Kategorie jsou společné celé firmě, pobočku nemají. Tenhle layout hlídá
 * jen KRESLENÍ — page.tsx si pobočku odmítá sama prvním řádkem a serverové
 * akce (akce.ts) chtějí právo za celou firmu.
 */
export default async function KategorieNakladuLayout({
  children,
  params,
}: {
  children: ReactNode
  params: Promise<{ rozsah: string }>
}) {
  const { rozsah } = await params
  if (jeRozsahFirmy(rozsah)) return <>{children}</>

  return (
    <JenProFirmu rozsah={rozsah} nazev="Kategorie nákladů" segment="finance/kategorie-nakladu">
      Kategorie nákladů jsou společné pro celou firmu. Číselník najdete v pohledu Celá firma.
    </JenProFirmu>
  )
}
