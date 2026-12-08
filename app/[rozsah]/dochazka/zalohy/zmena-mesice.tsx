'use client'

import { useState } from 'react'

/**
 * Změna měsíce, ke kterému záloha patří (1. 12. 2026).
 *
 * Dvoukroková jako storno: první kliknutí otevře výběr, teprve „Uložit"
 * měsíc změní. Nabízí jen měsíce, které databáze pustí (předchozí,
 * měsíc výplaty, následující — otázka 298); o právu i o tom, jestli už
 * není pozdě (otázka 299), rozhoduje `zmenit_mesic_zalohy`.
 */
export default function ZmenaMesice({
  akce,
  id,
  rozsah,
  mesic,
  mesice,
  popis,
}: {
  akce: (formData: FormData) => Promise<void>
  id: string
  rozsah: string
  /** Měsíc, ke kterému záloha patří teď (YYYY-MM-01). */
  mesic: string
  /** Na výběr: předchozí, měsíc výplaty, následující. */
  mesice: { hodnota: string; popis: string }[]
  /** Komu a kolik — pro čtečku u tlačítka. */
  popis: string
}) {
  const [otevreno, setOtevreno] = useState(false)

  if (!otevreno) {
    return (
      <button
        type="button"
        className="ft-tl ft-tl-vedlejsi ft-tl-male"
        aria-label={`Změnit měsíc zálohy: ${popis}`}
        onClick={() => setOtevreno(true)}
      >
        Změnit měsíc
      </button>
    )
  }

  return (
    <form action={akce} style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
      <input type="hidden" name="rozsah" value={rozsah} />
      <input type="hidden" name="zaloha" value={id} />
      <select
        name="mesic"
        defaultValue={mesic}
        autoFocus
        aria-label={`Měsíc, ke kterému patří záloha: ${popis}`}
        style={{
          padding: '6px 8px',
          fontSize: '13px',
          borderRadius: 'var(--radius-sm)',
          border: '1px solid var(--line-2)',
          background: 'var(--paper)',
          color: 'var(--ink)',
        }}
      >
        {mesice.map((m) => (
          <option key={m.hodnota} value={m.hodnota}>
            {m.popis}
          </option>
        ))}
      </select>
      <button type="submit" className="ft-tl ft-tl-vedlejsi ft-tl-male">
        Uložit
      </button>
      <button
        type="button"
        className="ft-tl ft-tl-vedlejsi ft-tl-male"
        onClick={() => setOtevreno(false)}
      >
        Zpět
      </button>
    </form>
  )
}
