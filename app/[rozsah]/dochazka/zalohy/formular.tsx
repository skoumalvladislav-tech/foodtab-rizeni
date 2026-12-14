'use client'

import { useActionState, useEffect, useRef, useState } from 'react'

import { naHalere } from '@/lib/mzdy'
import { mesicDne, mesiceKVyberu } from '@/lib/zalohy-mesic'
import { presahZalohy } from '@/lib/zalohy-odpis'

import { nacistOdpis, vyplatitZalohu, type StavOdpisu, type StavVyplaceni } from './akce'
import OdpisZaloh from './odpis'

/**
 * Když se odpověď ze serveru ztratí, nevíme, jestli se záloha zapsala.
 * Číslo odeslání zůstává stejné, takže opakování ji podruhé nezapíše —
 * a přesně to se obsluze říká.
 */
const SPOJENI_VYPADLO =
  'Spojení vypadlo a nevíme, jestli se záloha zapsala. Stiskněte Vyplatit znovu — když už zapsaná je, podruhé se nezapíše.'

/** Nové číslo pro další vyplnění. Bez crypto.randomUUID (starý prohlížeč) prázdné = bez ochrany, jako dřív. */
function noveCislo(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : ''
}

/**
 * Jeden pokus o výplatu. Vrací stav formuláře a jestli se má pro další
 * vyplnění vylosovat NOVÉ číslo odeslání — jen po úspěchu. Po chybě
 * i po výpadku spojení zůstává staré, aby opakování zálohu podruhé
 * nezapsalo. Zvlášť od komponenty, aby se to dalo vyzkoušet
 * (scripts/zalohy.test.mjs).
 */
export async function odeslatZalohu(
  akce: (predchozi: StavVyplaceni, formData: FormData) => Promise<StavVyplaceni>,
  predchozi: StavVyplaceni,
  formData: FormData,
): Promise<{ stav: StavVyplaceni; noveCislo: boolean }> {
  try {
    const stav = await akce(predchozi, formData)
    return { stav, noveCislo: stav.stav === 'hotovo' }
  } catch {
    // Odpověď se nevrátila (výpadek sítě). Číslo se NEMĚNÍ.
    return {
      stav: {
        stav: 'chyba',
        text: SPOJENI_VYPADLO,
        hodnoty: {
          zamestnanec: String(formData.get('zamestnanec') ?? ''),
          castka: String(formData.get('castka') ?? ''),
          poznamka: String(formData.get('poznamka') ?? ''),
          mesic: String(formData.get('mesic') ?? ''),
          ...(formData.has('pobocka') ? { pobocka: String(formData.get('pobocka')) } : {}),
        },
      },
      noveCislo: false,
    }
  }
}

/**
 * Vyplacení zálohy.
 *
 * Klientský kvůli varování: „odpracováno zatím 8 400 Kč, vyplácíte
 * 10 000 Kč“ se musí ukázat PO zápisu, u toho řádku, ne jako parametr
 * v adrese. Rozhodnutí ze 1. 9. (oddíl 11 bod 3): aplikace vyšší zálohu
 * nikdy neodmítne, jen ji ohlásí — o penězích rozhoduje majitel.
 *
 * JEDNA ZÁLOHA = JEDNO ZAPSÁNÍ (25. 10. 2026). „Odečítání záloh se
 * zdvojovalo": na provozovně nešel internet, záloha se zapsala, odpověď
 * nedošla a obsluha vyplatila znovu. Proto každé vyplnění nese číslo
 * odeslání (`klic`, první vylosuje server). Mění se AŽ po úspěchu — po
 * chybě nebo výpadku se opakuje se stejným číslem a databáze druhou
 * zálohu nezapíše. Totéž dvojí ťuknutí: React druhé odeslání zařadí do
 * fronty, ale s číslem z chvíle ťuknutí, tedy stejným.
 *
 * MĚSÍC ZÁLOHY (1. 12. 2026). „Aby se vydaná záloha vztahovala
 * k určitému měsíci": záloha za listopad vyplacená 2. prosince se počítá
 * v listopadu. Výchozí je měsíc výplaty — kdo nic nevybere, zapíše to
 * samé co dřív. Na výběr je předchozí, tenhle a následující (otázka 298).
 *
 * NA KARTĚ ZAMĚSTNANCE (3. 12. 2026) je tentýž formulář s pevným
 * člověkem (`osoba`), výběrem pobočky výdeje, předvybraným měsícem,
 * na který se majitel dívá, a vlastní akcí, která pustí jen majitele.
 *
 * VÝBĚRY MAJÍ `key` ZE SVÉ HODNOTY. React po odeslání formulář vyresetuje
 * a nové `defaultValue` u <select> neuplatní: po chybě v částce se měsíc
 * (i pobočka) tiše vrátil na výchozí a druhý pokus zapsal zálohu jinam.
 *
 * Z ODPRACOVANÝCH DNŮ (13. 12. 2026, otázka 324). Jakmile je vybraný
 * člověk a měsíc (a na kartě pobočka), formulář se zeptá, kolik má za
 * ten měsíc odpracováno, vyděláno a už vyplaceno, a ukáže, kolik zbývá —
 * DŘÍV, než se hotovost podá. Částka nad „zbývá“ dostane varování
 * a tlačítko „Vyplatit i tak“; odmítnutá není. Pole zůstávají
 * neřízená (kvůli `key` výš) — co je vybrané, se čte z formuláře při
 * každé změně a po každém odeslání.
 */
export default function FormularZalohy({
  rozsah,
  lide,
  klic: prvniKlic,
  denVydeje = null,
  osoba,
  pobocky,
  pobocka = null,
  mesic: predvolenyMesic,
  akce: zapsat = vyplatitZalohu,
  odpis: zjistitOdpis = nacistOdpis,
}: {
  rozsah: string
  lide: { id: string; jmeno: string }[]
  /** Číslo prvního vyplnění, vylosované serverem (bez rozdílu při hydrataci). */
  klic: string
  /**
   * Dnešní provozní den pobočky výdeje (YYYY-MM-DD). Z něj měsíc výplaty
   * a nabídka měsíců. Bez něj se měsíc nevybírá a databáze dá měsíc
   * výplaty sama.
   */
  denVydeje?: string | null
  /** Karta zaměstnance: komu se vyplácí, je dané a nevybírá se. */
  osoba?: { id: string; jmeno: string }
  /** Karta zaměstnance: pobočky, na kterých mu jde zálohu vydat. */
  pobocky?: { id: string; nazev: string }[]
  /** Předvybraná pobočka; bez ní se musí vybrat. */
  pobocka?: string | null
  /**
   * Předvybraný měsíc (YYYY-MM-01). Mimo nabídku (starší měsíc na kartě)
   * se nepředvybere nic a měsíc se musí vybrat. Nezadaný = měsíc výplaty.
   */
  mesic?: string
  /** Kam se záloha posílá. Karta má vlastní akci jen pro majitele. */
  akce?: (predchozi: StavVyplaceni, formData: FormData) => Promise<StavVyplaceni>
  /** Odkud okénko „Z odpracovaných dnů“ bere čísla (test si podstrčí vlastní). */
  odpis?: typeof nacistOdpis
}) {
  const [klic, setKlic] = useState(prvniKlic)
  const mesicVychozi = denVydeje ? mesicDne(denVydeje) : null
  const mesice = denVydeje ? mesiceKVyberu(denVydeje) : []

  const [stav, akce, ceka] = useActionState<StavVyplaceni, FormData>(
    async (predchozi, formData) => {
      const { stav, noveCislo: nove } = await odeslatZalohu(zapsat, predchozi, formData)
      if (nove) setKlic(noveCislo())
      return stav
    },
    { stav: 'nic' },
  )

  // Po chybě se pole vyplní tím, co v nich bylo — ať se opakuje TOTÉŽ
  // odeslání a nepíše se znovu (a s překlepem jinak).
  const hodnoty = stav.stav === 'chyba' ? stav.hodnoty : undefined

  const vNabidce = (m: string | null | undefined) => !!m && mesice.some((x) => x.hodnota === m)
  const vybranyMesic = vNabidce(hodnoty?.mesic)
    ? hodnoty!.mesic
    : predvolenyMesic === undefined
      ? (mesicVychozi ?? '')
      : vNabidce(predvolenyMesic)
        ? predvolenyMesic
        : ''
  const vybranaPobocka = hodnoty?.pobocka ?? pobocka ?? ''

  /*
    Co je ve formuláři právě vybrané — kvůli okénku „Z odpracovaných
    dnů“. Čte se z formuláře (pole jsou neřízená), při každé změně a po
    každém odeslání (React formulář vyresetuje a `key` vrátí hodnoty).
  */
  const formular = useRef<HTMLFormElement>(null)
  const [vyber, setVyber] = useState({ zamestnanec: '', mesic: '', pobocka: '', castka: '' })
  const precist = () => {
    const f = formular.current
    if (!f) return
    const d = new FormData(f)
    const dalsi = {
      zamestnanec: String(d.get('zamestnanec') ?? ''),
      mesic: String(d.get('mesic') ?? ''),
      pobocka: String(d.get('pobocka') ?? ''),
      castka: String(d.get('castka') ?? ''),
    }
    setVyber((v) =>
      v.zamestnanec === dalsi.zamestnanec && v.mesic === dalsi.mesic && v.pobocka === dalsi.pobocka && v.castka === dalsi.castka
        ? v
        : dalsi,
    )
  }
  // Po prvním vykreslení a po každém odeslání (jiný `stav`).
  useEffect(() => precist(), [stav])

  /*
    Čísla k vybranému člověku a měsíci. Odpověď nese, KE KTERÉMU výběru
    patří — po rychlém přepnutí se nesmí ukázat čísla předchozího
    člověka. Po vyplacení (`stav`) se ptá znovu: zálohy přibyly.
  */
  const klicVyberu = `${vyber.zamestnanec}|${vyber.mesic}|${pobocky ? vyber.pobocka : ''}`
  const [odpis, setOdpis] = useState<{ klic: string; vysledek: StavOdpisu } | null>(null)
  useEffect(() => {
    if (!vyber.zamestnanec || !vyber.mesic || (pobocky && !vyber.pobocka)) return
    let platne = true
    zjistitOdpis({
      rozsah,
      zamestnanec: vyber.zamestnanec,
      mesic: vyber.mesic,
      ...(pobocky ? { pobocka: vyber.pobocka } : {}),
    }).then(
      (vysledek) => {
        if (platne) setOdpis({ klic: klicVyberu, vysledek })
      },
      // Okénko je pomoc, ne podmínka: bez odpovědi se jen nekreslí.
      () => {
        if (platne) setOdpis({ klic: klicVyberu, vysledek: { stav: 'nic' } })
      },
    )
    return () => {
      platne = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- klicVyberu = výběr; stav = po vyplacení znovu
  }, [klicVyberu, stav])
  const odpisVyberu = odpis?.klic === klicVyberu && odpis.vysledek.stav === 'ok' ? odpis.vysledek.odpis : null
  const castkaHaleru = naHalere(vyber.castka)
  const nadZbyva = odpisVyberu ? presahZalohy(odpisVyberu, castkaHaleru) > 0 : false

  return (
    <section style={osoba ? undefined : karta}>
      {/* Na kartě nadpis nese tlačítko, které formulář rozbaluje. */}
      {osoba ? null : <h2 style={nadpis}>Vyplatit zálohu</h2>}
      <p style={popis}>
        Záznam o hotovosti, která přešla z ruky do ruky — peníze aplikace
        nikam neposílá. Zaměstnanec zálohu potvrdí ve svém telefonu (přijde
        mu upozornění), nebo PINem na tabletu — tím se z ní stane doklad,
        ne tvrzení jednoho člověka. Až ji potvrdí, uvidíte to
        v upozorněních.
      </p>

      <form action={akce} style={mrizka} ref={formular} onChange={precist}>
        <input type="hidden" name="rozsah" value={rozsah} />
        <input type="hidden" name="klic" value={klic} />

        {osoba ? (
          <input type="hidden" name="zamestnanec" value={osoba.id} />
        ) : (
          <label style={poleLabel}>
            <span>Komu</span>
            <select
              key={`komu-${hodnoty?.zamestnanec ?? ''}`}
              name="zamestnanec"
              required
              style={pole}
              defaultValue={hodnoty?.zamestnanec ?? ''}
            >
              <option value="">— Vyberte —</option>
              {lide.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.jmeno}
                </option>
              ))}
            </select>
          </label>
        )}

        {pobocky ? (
          <label style={poleLabel}>
            <span>Vydáváte na pobočce</span>
            <select
              key={`pobocka-${vybranaPobocka}`}
              name="pobocka"
              required
              style={pole}
              defaultValue={vybranaPobocka}
            >
              {vybranaPobocka ? null : <option value="">— Vyberte —</option>}
              {pobocky.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nazev}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label style={poleLabel}>
          <span>Částka v Kč</span>
          <input
            name="castka"
            defaultValue={hodnoty?.castka ?? ''}
            required
            inputMode="decimal"
            placeholder="2000"
            style={pole}
          />
        </label>

        {mesicVychozi ? (
          <label style={{ ...poleLabel, gridColumn: '1 / -1' }}>
            <span>Patří k měsíci</span>
            <input type="hidden" name="mesic_vychozi" value={mesicVychozi} />
            <select
              key={`mesic-${vybranyMesic}`}
              name="mesic"
              required
              style={{ ...pole, maxWidth: '320px' }}
              defaultValue={vybranyMesic}
            >
              {vybranyMesic ? null : <option value="">— Vyberte měsíc —</option>}
              {mesice.map((m) => (
                <option key={m.hodnota} value={m.hodnota}>
                  {m.hodnota === mesicVychozi ? `${m.popis} (měsíc výplaty)` : m.popis}
                </option>
              ))}
            </select>
            <span style={vysvetlivka}>
              Výdělky, mzdy i Můj účet ji počítají v tomhle měsíci. Záloha za
              minulý měsíc vyplacená až teď patří k minulému.
            </span>
          </label>
        ) : null}

        <label style={{ ...poleLabel, gridColumn: '1 / -1' }}>
          <span>Poznámka (nepovinná)</span>
          <input
            name="poznamka"
            defaultValue={hodnoty?.poznamka ?? ''}
            maxLength={200}
            placeholder="hotově u baru"
            style={pole}
          />
        </label>

        {odpisVyberu ? (
          <div style={{ gridColumn: '1 / -1' }}>
            <OdpisZaloh odpis={odpisVyberu} mesic={vyber.mesic} castkaHaleru={castkaHaleru} />
          </div>
        ) : null}

        <div style={{ gridColumn: '1 / -1' }}>
          <button type="submit" className="ft-tl ft-tl-hlavni" disabled={ceka}>
            {ceka ? 'Zapisuji…' : nadZbyva ? 'Vyplatit i tak' : 'Vyplatit'}
          </button>
        </div>
      </form>

      {stav.stav === 'chyba' ? <p className="hlaska-chyba">{stav.text}</p> : null}

      {stav.stav === 'hotovo' ? (
        <div style={{ marginTop: '14px', display: 'grid', gap: '10px' }}>
          {stav.opakovane ? (
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--dobre)' }}>
              Tahle záloha už zapsaná byla: <strong>{stav.castka} Kč</strong> pro{' '}
              {stav.komu}. Podruhé se nezapsala — vyplacená je jednou.
            </p>
          ) : (
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--dobre)' }}>
              Zapsáno: <strong>{stav.castka} Kč</strong> pro {stav.komu}. Čeká,
              až ji potvrdí — v telefonu, nebo PINem na tabletu.
            </p>
          )}

          {stav.zaMesic ? (
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--ink)' }}>
              Počítá se za <strong>{stav.zaMesic}</strong>.
            </p>
          ) : null}

          {/*
            Varování, ne odmítnutí. Záloha už je zapsaná — tohle je
            informace pro obsluhu, ne otázka.
          */}
          {stav.varovani ? (
            <p style={ramecek}>
              <strong>Pozor:</strong> {stav.varovani} Vyplaceno to je;
              tohle je jen upozornění.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

const karta = {
  background: 'var(--card)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-lg)',
  boxShadow: 'var(--shadow)',
  padding: '18px',
  marginBottom: '16px',
  maxWidth: '640px',
} as const

const nadpis = { margin: '0 0 8px', fontSize: '17px', color: 'var(--ink)' } as const

const popis = {
  margin: '0 0 14px',
  fontSize: '13px',
  color: 'var(--muted)',
  maxWidth: '62ch',
  lineHeight: 1.5,
} as const

const mrizka = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: '12px',
  alignItems: 'end',
} as const

const poleLabel = {
  display: 'grid' as const,
  gap: '6px',
  fontSize: '13px',
  color: 'var(--muted)',
  textTransform: 'uppercase' as const,
  letterSpacing: '.06em',
} as const

const pole = {
  width: '100%',
  padding: '10px 12px',
  fontSize: '16px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--line-2)',
  background: 'var(--paper)',
  color: 'var(--ink)',
  minHeight: '44px',
} as const

const vysvetlivka = {
  fontSize: '12.5px',
  color: 'var(--muted)',
  textTransform: 'none' as const,
  letterSpacing: 'normal',
  lineHeight: 1.45,
} as const

const ramecek = {
  margin: 0,
  padding: '10px 12px',
  border: '1px solid var(--pozor)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--pozor-bg)',
  color: 'var(--pozor)',
  fontSize: '13.5px',
  lineHeight: 1.5,
} as const
