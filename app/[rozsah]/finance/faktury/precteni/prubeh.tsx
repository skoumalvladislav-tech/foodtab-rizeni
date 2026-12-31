'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

import { formatUsd } from '@/lib/faktury-precteni-format'
import { pokracovatVCteni, type BehPrecteni, type KoloPrecteni } from './akce'

/**
 * Průběh čtení na obrazovce majitele: volá kola za sebou (každé nejvýš
 * jeden doklad), dokud běh běží a stránka je otevřená. Limit za minutu,
 * strop ceny i zastavení po chybě účtu hlídá databáze — tady se jen čeká,
 * kolik řekne (`cekatMs`).
 *
 * „Pozastavit tady" jen přestane volat další kola (běh v databázi dál
 * „běží" a po otevření stránky pokračuje); „Zastavit čtení" je formulář
 * na stránce a běh ukončí.
 */
export default function PrubehCteni({ beh, pocatek }: { beh: string; pocatek: BehPrecteni }) {
  const router = useRouter()
  const [stavBehu, setStavBehu] = useState<BehPrecteni>(pocatek)
  const [posledni, setPosledni] = useState<KoloPrecteni | null>(null)
  const [pozastaveno, setPozastaveno] = useState(false)
  const [skonceno, setSkonceno] = useState(false)

  useEffect(() => {
    if (pozastaveno || skonceno) return
    let zruseno = false
    let casovac: ReturnType<typeof setTimeout> | undefined

    const kolo = async () => {
      let r: KoloPrecteni
      try {
        r = await pokracovatVCteni(beh)
      } catch {
        r = { stav: 'chyba', duvod: 'Spojení se serverem se přerušilo — zkuste pokračovat.', cekatMs: 0, novyNavrh: false, beh: null }
      }
      if (zruseno) return
      setPosledni(r)
      if (r.beh) setStavBehu(r.beh)
      if (r.stav === 'pokracovat') {
        if (r.novyNavrh) router.refresh()
        casovac = setTimeout(kolo, Math.min(Math.max(r.cekatMs, 250), 60_000))
        return
      }
      if (r.stav === 'chyba') {
        // Chyba spojení nebo serveru: nevolat dál naslepo, ať člověk rozhodne.
        setPozastaveno(true)
        return
      }
      setSkonceno(true)
      router.refresh()
    }

    void kolo()
    return () => {
      zruseno = true
      if (casovac) clearTimeout(casovac)
    }
  }, [beh, pozastaveno, skonceno, router])

  const b = stavBehu
  return (
    <div style={{ display: 'grid', gap: '8px' }}>
      <p role="status" aria-live="polite" style={{ margin: 0, fontSize: '13.5px' }}>
        Zabráno {b.zabrano} z {b.max_pocet} · návrhů {b.navrhu} · ke kontrole {b.ke_kontrole} · chyb {b.chyb} · přeskočeno {b.preskoceno}
      </p>
      <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
        Zaplaceno zatím {formatUsd(b.skutecne_mikro_usd)} · započítaná horní mez {formatUsd(b.odhad_mikro_usd)} z rozpočtu {formatUsd(b.strop_mikro_usd)}
      </p>
      {skonceno ? (
        <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>{posledni?.duvod ?? 'Čtení skončilo.'}</p>
      ) : pozastaveno ? (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {posledni?.stav === 'chyba' && posledni.duvod ? (
            <span role="alert" style={{ fontSize: '13px', color: 'var(--bad)' }}>{posledni.duvod}</span>
          ) : (
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>Pozastaveno v tomhle okně — čtení v databázi dál běží.</span>
          )}
          <button type="button" className="ft-tl ft-tl-male" onClick={() => setPozastaveno(false)}>Pokračovat</button>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
            Čte se… Nechte stránku otevřenou; když ji zavřete, čtení počká a po otevření pokračuje.
          </span>
          <button type="button" className="ft-tl ft-tl-male" onClick={() => setPozastaveno(true)}>Pozastavit tady</button>
        </div>
      )}
    </div>
  )
}
