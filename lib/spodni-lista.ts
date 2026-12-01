/**
 * Spodní lišta na mobilu — co v ní je a v jakém pořadí.
 *
 * Zadání majitele 1. 12. 2026: „aby zaměstnanci dole v liště na mobilu
 * nebo i zvýrazněné jako první viděli ikonu na píchání příchodů
 * a odchodů. Dále pak pro ty, co mají právo vydávat zálohy, aby dole
 * v liště na mobilu byl název vyplatit zálohy nebo jen zálohy. To bych
 * vyměnil za název zaměstnanci."
 *
 * Lišta bere obrazovky aktuálního modulu odshora (pořadí v nabidka.ts)
 * a vejdou se do ní čtyři; pátý slot je „Více". V Provozu k tomu:
 *
 *   1. PÍCHNOUT je PRVNÍ a zvýrazněné. Je to Moje docházka (/dochazka —
 *      karta s Příchodem a Odchodem je tam nahoře; vede tam i QR
 *      z tabletu), jen v liště pod názvem „Píchnout" a s vlastní
 *      ikonou. Nezabírá slot navíc: Docházka se z lišty přesune na
 *      první místo, nic dalšího nevypadne.
 *      Ťuknutí stránku otevře, samo nic nezapíše (otázka 304).
 *   2. ZÁLOHY MÍSTO ZAMĚSTNANCŮ pro toho, kdo smí zálohy vyplácet
 *      (`advances.manage`). Zaměstnanci zůstávají pod „Více". Kdo
 *      Zaměstnance vidí, ale zálohy nevyplácí, má v liště dál
 *      Zaměstnance (otázka 303).
 *
 * V ostatních modulech (Finance, Marketing…) a v Nastavení je lišta
 * beze změny — Píchnout tam nepřetlačí obrazovky modulu (otázka 302).
 * Hlídá to SAMOTNÁ nabídka: Moje docházka i Zaměstnanci jsou jen
 * v Provozu, takže jinde funkce nemá co přesunout ani vyměnit. Vlastní
 * podmínka na modul tu do 1. 12. byla — a byla to podmínka napsaná
 * dvakrát (její vyndání žádná kontrola nepoznala).
 *
 * Jen kreslení, ne zámek: obrazovky si přístup ověřují samy.
 *
 * Čistá funkce bez serveru a bez Reactu — hlídá ji
 * scripts/spodni-lista.test.mjs.
 */

/** Kolik obrazovek se vejde do lišty. Pátý slot patří „Více". */
export const DO_LISTY = 4

/** Moje docházka — tam se píchá (segment z nabidka.ts). */
export const SEGMENT_PICHNUTI = 'dochazka'
/** Zaměstnanci — v liště je u toho, kdo vyplácí zálohy, nahradí Zálohy. */
export const SEGMENT_ZAMESTNANCU = 'dochazka/lide'

/** Jak se Moje docházka jmenuje a kreslí v liště. */
export const PICHNUTI = {
  kratky: 'Píchnout',
  nazev: 'Píchnout příchod nebo odchod',
  ikona: 'pichacka',
} as const

type ZakladPolozky = {
  segment: string
  dalsiSegmenty?: string[]
  kratky: string
  nazev: string
  ikona: string
}

export type PolozkaListy<T extends ZakladPolozky> = T & {
  /** Zvýrazněné tlačítko (Píchnout) — kreslí se jinak než ostatní. */
  zvyraznena?: boolean
}

/**
 * Položky do lišty.
 *
 * @param polozkyModulu obrazovky aktuálního modulu v pořadí nabídky
 * @param zalohy zkratka Zálohy (`zkratkaZaloh` v nabidka.ts), nebo `null`,
 *   když ji člověk nemá
 */
export function slozListu<T extends ZakladPolozky>(
  polozkyModulu: readonly T[],
  zalohy: T | null,
): PolozkaListy<T>[] {
  const dochazka = polozkyModulu.find((p) => p.segment === SEGMENT_PICHNUTI)
  let ostatni: T[] = polozkyModulu.filter((p) => p.segment !== SEGMENT_PICHNUTI)
  if (zalohy) {
    ostatni = ostatni.map((p) => (p.segment === SEGMENT_ZAMESTNANCU ? zalohy : p))
  }
  if (!dochazka) return ostatni.slice(0, DO_LISTY)

  const pichnuti: PolozkaListy<T> = { ...dochazka, ...PICHNUTI, zvyraznena: true }
  return [pichnuti, ...ostatni.slice(0, DO_LISTY - 1)]
}

/**
 * Která položka lišty svítí.
 *
 * `zde` je obrazovka, na které člověk je, poznaná z CELÉ nabídky
 * (nejdelší shoda, `polozkaNaCeste`). V liště svítí:
 *   * položka s týmž segmentem (Dnes na /dnes, Píchnout na /dochazka),
 *   * nebo zkratka, jejíž segment je stejně přesný jako shoda `zde`
 *     (Zálohy na /dochazka/zalohy, kde `zde` jsou Zaměstnanci přes
 *     `dalsiSegmenty`).
 * Píchnout (/dochazka) proto nesvítí na /dochazka/lide — tam je přesnější
 * shoda Zaměstnanci, kteří v liště nejsou.
 */
export function aktivniVListe(
  segment: string | null,
  lista: readonly ZakladPolozky[],
  zde: ZakladPolozky | undefined,
): string | undefined {
  if (segment === null || !zde) return undefined
  const delka = (s: string) => (segment === s || segment.startsWith(s + '/') ? s.length : -1)
  const presnostZde = Math.max(delka(zde.segment), ...(zde.dalsiSegmenty ?? []).map(delka))
  const stejna = lista.find((p) => p.segment === zde.segment)
  if (stejna) return stejna.segment
  const zkratka = lista.find((p) => delka(p.segment) >= 0 && delka(p.segment) >= presnostZde)
  return zkratka?.segment
}
