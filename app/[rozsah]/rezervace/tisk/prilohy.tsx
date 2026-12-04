'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

import { PrilohaNejde, strankyPdf } from '@/lib/pdf-stranky'
import { MAX_STRAN_PDF, type PrilohaTisku } from '@/lib/rezervace-tisk-prilohy'

/**
 * Přílohy v tisku, které připravuje prohlížeč: PDF stránka po stránce
 * (lib/pdf-stranky.ts) a fotky. Word přichází hotový ze serveru.
 *
 * Soubor se bere z /api/rezervace/soubor/[id] — tatáž adresa, kterou
 * přílohu otevírá člověk, se stejnou kontrolou práva a podepsaným
 * odkazem na 120 s. Tisk žádnou vlastní cestu k souborům nemá.
 *
 * Přílohy jdou jedna po druhé, ať telefon nedrží v paměti několik PDF
 * najednou. Dokud nejsou hotové, tlačítko Vytisknout čeká
 * (tlacitko.tsx); kdo vytiskne dřív klávesou, má na papíře napsáno, že
 * se příloha ještě načítala.
 */

type Stranka = { url: string; sirka: number; vyska: number }
type Stav = { stav: 'hotovo'; stranky: Stranka[] } | { stav: 'chyba'; duvod: string }

type Priprava = {
  stavy: Readonly<Record<string, Stav>>
  /** Kolik příloh se v prohlížeči připravuje a kolik už je hotových (i s chybou). */
  celkem: number
  hotovo: number
}

const Kontext = createContext<Priprava>({ stavy: {}, celkem: 0, hotovo: 0 })

export const usePriprava = () => useContext(Kontext)

/** Jak dlouho se nejvýš čeká na jednu přílohu, než se napíše, že se netiskne. */
const NEJDELE_MS = 90_000

async function stranky(p: PrilohaTisku, zbyvaStran: number, signal: AbortSignal): Promise<Stranka[]> {
  const odpoved = await fetch(`/api/rezervace/soubor/${p.id}`, { signal })
  if (!odpoved.ok) throw new PrilohaNejde('soubor se nepodařilo načíst')

  if (p.druh === 'foto') {
    const url = URL.createObjectURL(await odpoved.blob())
    const obrazek = new Image()
    obrazek.src = url
    try {
      await obrazek.decode()
    } catch {
      URL.revokeObjectURL(url)
      throw new PrilohaNejde('obrázek se nepodařilo otevřít')
    }
    return [{ url, sirka: obrazek.naturalWidth, vyska: obrazek.naturalHeight }]
  }

  // Starší sestavení pdf.js (legacy) — telefony s prohlížečem z minulých let.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString()
  const hotove = await strankyPdf(pdfjs, new Uint8Array(await odpoved.arrayBuffer()), {
    nejvicStran: zbyvaStran,
    platno: (sirka, vyska) => {
      const platno = document.createElement('canvas')
      platno.width = sirka
      platno.height = vyska
      return platno
    },
    naObrazek: async (platno) => {
      const blob = await new Promise<Blob | null>((hotovo) => platno.toBlob(hotovo, 'image/jpeg', 0.92))
      // Paměť plátna hned zpátky — Safari ji jinak drží, dokud nenarazí na strop.
      platno.width = 0
      platno.height = 0
      if (!blob) throw new PrilohaNejde('na vykreslení stránek nestačila paměť')
      return blob
    },
    signal,
  })
  // Zrušeno mezitím: adresy by už nikdo neuvolnil.
  if (signal.aborted) throw new PrilohaNejde('načítání se přerušilo')
  return hotove.map(({ obrazek, sirka, vyska }) => ({ url: URL.createObjectURL(obrazek), sirka, vyska }))
}

/** Jen to, co teprve musí připravit prohlížeč. */
const kPriprave = (prilohy: PrilohaTisku[]) => prilohy.filter((p) => !p.duvod && (p.druh === 'pdf' || p.druh === 'foto'))

/**
 * Počká na přílohu nejvýš `NEJDELE_MS`. Časovač rozhoduje sám — poškozené
 * PDF umí pdf.js zaseknout tak, že neskončí ani po zrušení.
 */
async function vCase<T>(prace: (signal: AbortSignal) => Promise<T>, konec: AbortSignal): Promise<T> {
  const ovladac = new AbortController()
  const zrusit = () => ovladac.abort()
  konec.addEventListener('abort', zrusit, { once: true })
  let casovac: number | undefined
  try {
    return await Promise.race([
      prace(ovladac.signal),
      new Promise<never>((_, zamitni) => {
        casovac = window.setTimeout(() => zamitni(new PrilohaNejde('načítání trvalo moc dlouho')), NEJDELE_MS)
      }),
    ])
  } finally {
    window.clearTimeout(casovac)
    konec.removeEventListener('abort', zrusit)
    zrusit()
  }
}

/**
 * Připraví přílohy a dá o nich vědět tlačítku i listům uvnitř. Klíč: když
 * se stránka obnoví se stejnými přílohami, nepřipravují se znovu; s jinými
 * se začne od začátku.
 */
export function PripravaPriloh({ prilohy, children }: { prilohy: PrilohaTisku[]; children: ReactNode }) {
  const cekajici = kPriprave(prilohy)
  return (
    <Pripravovat key={cekajici.map((p) => p.id).join()} prilohy={cekajici}>
      {children}
    </Pripravovat>
  )
}

function Pripravovat({ prilohy, children }: { prilohy: PrilohaTisku[]; children: ReactNode }) {
  const [cekajici] = useState(prilohy)
  const [stavy, setStavy] = useState<Record<string, Stav>>({})

  useEffect(() => {
    const konec = new AbortController()
    const adresy: string[] = []
    void (async () => {
      let zbyvaStran = MAX_STRAN_PDF
      for (const p of cekajici) {
        let stav: Stav
        try {
          const hotove = await vCase((signal) => stranky(p, zbyvaStran, signal), konec.signal)
          adresy.push(...hotove.map((s) => s.url))
          if (p.druh === 'pdf') zbyvaStran -= hotove.length
          stav = { stav: 'hotovo', stranky: hotove }
        } catch (e) {
          stav = { stav: 'chyba', duvod: e instanceof PrilohaNejde ? e.message : 'soubor se nepodařilo načíst' }
        }
        if (konec.signal.aborted) {
          for (const url of adresy) URL.revokeObjectURL(url)
          return
        }
        setStavy((s) => ({ ...s, [p.id]: stav }))
      }
    })()
    return () => {
      konec.abort()
      for (const url of adresy) URL.revokeObjectURL(url)
    }
  }, [cekajici])

  const hotovo = cekajici.filter((p) => stavy[p.id]).length
  return <Kontext value={{ stavy, celkem: cekajici.length, hotovo }}>{children}</Kontext>
}

/** Záhlaví listu s přílohou: k čemu patří a jak se soubor jmenuje. */
export function HlavaPrilohy({ p, strana }: { p: PrilohaTisku; strana?: string }) {
  return (
    <header className="ds-tisk-priloha-hlava">
      <h2>
        <span className="ds-tisk-priloha-stitek">Příloha</span> {p.kCemu}
      </h2>
      <p>{p.udaje}</p>
      <p className="ds-tisk-priloha-soubor">
        {p.nazev}
        {strana ? ` · ${strana}` : null}
      </p>
    </header>
  )
}

/** PDF nebo fotka — každá stránka na svém papíře. Co nejde, je v seznamu na konci přehledu. */
export function PrilohaObrazky({ p }: { p: PrilohaTisku }) {
  const stav = usePriprava().stavy[p.id]
  if (stav?.stav === 'chyba') return null
  if (!stav) {
    return (
      <section className="ds-tisk-list ds-tisk-priloha" aria-busy="true">
        <HlavaPrilohy p={p} />
        <p className="ds-tisk-prazdno">Příloha se ještě načítá. Jestli tohle čtete na papíře, vytiskněte přehled znovu.</p>
      </section>
    )
  }
  return stav.stranky.map((s, i) => (
    <section key={s.url} className="ds-tisk-list ds-tisk-priloha ds-tisk-strana">
      <HlavaPrilohy p={p} strana={stav.stranky.length > 1 ? `strana ${i + 1} z ${stav.stranky.length}` : undefined} />
      {/* eslint-disable-next-line @next/next/no-img-element -- blob: z paměti prohlížeče, next/image ho neumí */}
      <img src={s.url} width={s.sirka} height={s.vyska} alt={`${p.nazev}, strana ${i + 1}`} />
    </section>
  ))
}

/** Na konci přehledu: přílohy, které se netisknou, a proč. Na papír i na obrazovku. */
export function NetistenePrilohy({ prilohy }: { prilohy: PrilohaTisku[] }) {
  const { stavy } = usePriprava()
  const netistene = prilohy.flatMap((p) => {
    const stav = stavy[p.id]
    const duvod = p.duvod ?? (stav?.stav === 'chyba' ? stav.duvod : null)
    return duvod ? [{ p, duvod }] : []
  })
  if (netistene.length === 0) return null
  return (
    <div className="ds-tisk-netistene" role="status">
      <strong>Tyhle přílohy se netisknou — otevřete je ve Foodtabu a vytiskněte zvlášť:</strong>
      <ul>
        {netistene.map(({ p, duvod }) => (
          <li key={p.id}>
            <b>{p.nazev}</b> ({[p.kCemu, p.udaje].filter(Boolean).join(' · ')}) — {duvod}
          </li>
        ))}
      </ul>
    </div>
  )
}
