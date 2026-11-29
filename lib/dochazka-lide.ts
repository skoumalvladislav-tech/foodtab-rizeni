/**
 * Zaměstnanci → Docházka: čisté rozhodování, ať jde zkoušet
 * (scripts/dochazka-lide.test.mjs). Rozdělení Docházky 29. 11. 2026,
 * docs/dochazka-menu-navrh.md.
 *
 * Dvě věci:
 *
 *   1. ADRESA ZE STARÉHO ODKAZU. Do 29. 11. byl přehled lidí, doplnění
 *      zapomenutého odchodu i boční panel člověka na `/…/dochazka`.
 *      Push zprávy, které už odešly, a záložky v prohlížeči mají tu
 *      starou adresu. `/…/dochazka` je teď Moje docházka (QR z tabletu
 *      vede pořád sem), takže odkaz s parametrem, který patří lidem,
 *      se přesměruje na `/…/dochazka/lide` i s parametry — ale jen
 *      tomu, kdo docházku ostatních vidí (rozhoduje stránka). Upozornění
 *      „zapomenutý odchod“ dostává i sám zaměstnanec a vede sem dál.
 *
 *   2. OTEVŘENÉ PŘÍCHODY NA CELÉ FIRMĚ. `nedokoncena_dochazka` vrací
 *      dny, kdy člověk přišel a neodešel. Jestli je to „teď v práci“,
 *      nebo „neukončené“, rozhoduje PROVOZNÍ DEN POBOČKY ZÁZNAMU, ne
 *      kalendář serveru (pravidlo 11): pobočky můžou mít jiný začátek
 *      dne i jiné pásmo. Dnešní otevřený příchod není chyba, je to
 *      člověk v práci.
 *
 * Docházka nikdy do jazykového modelu (pravidlo 8).
 */

/** Parametry, které na `/…/dochazka` patřily přehledu lidí. */
const PARAMETRY_LIDI = ['doplnit', 'den', 'osoba', 'storno', 'text'] as const

/**
 * Starý odkaz na přehled lidí → nová adresa, nebo null (zůstat na Moje
 * docházce).
 *
 * Přesměrovává se JEN podle parametrů, které nic jiného neznamenají:
 * `doplnit` (zapomenutý odchod z upozornění), `osoba` (boční panel
 * z Rozpisu), `storno` (výsledek storna z panelu). Ne podle `chyba`
 * a `text` samotných: ty nese i píchačka („Kód mezitím vypršel“)
 * a výsledek píchnutí musí zůstat u píchačky. `den` a `text` se
 * přenesou jen s jedním z těch tří.
 */
export function adresaZeStarehoOdkazu(
  rozsah: string,
  parametry: Readonly<Record<string, string | string[] | undefined>>,
): string | null {
  const hodnota = (k: string): string | null => {
    const v = parametry[k]
    const s = Array.isArray(v) ? v[0] : v
    return typeof s === 'string' && s !== '' ? s : null
  }
  if (!hodnota('doplnit') && !hodnota('osoba') && !hodnota('storno')) return null

  const q = new URLSearchParams()
  for (const k of PARAMETRY_LIDI) {
    const v = hodnota(k)
    if (v !== null) q.set(k, v)
  }
  return `/${rozsah}/dochazka/lide?${q.toString()}`
}

/** Řádek z `public.nedokoncena_dochazka`. */
export type OtevrenyPrichod = {
  employee_id: string
  jmeno: string
  /** Pobočka POSLEDNÍHO záznamu dne (tam se odchod doplňuje). */
  branch_id: string
  business_date: string
  zacatek: string
  moje: boolean
}

export type RoztridenePrichody<T extends OtevrenyPrichod> = {
  /** Otevřený příchod v dnešním provozním dni své pobočky. */
  vPraci: T[]
  /** Starší než dnešní provozní den: zapomenutý odchod. */
  neukoncene: T[]
  /**
   * Provozní den pobočky se nepodařilo zjistit. Nelze říct, jestli je
   * to člověk v práci, nebo zapomenutý odchod — obrazovka to řekne,
   * místo aby to tiše zařadila do jedné ze skupin.
   */
  nejiste: T[]
}

/**
 * Roztřídí otevřené příchody podle provozního dne pobočky záznamu.
 *
 * `dnesPoPobocce`: id pobočky → dnešní provozní den (RRRR-MM-DD), nebo
 * null, když ho databáze nevrátila. Pobočka, která v mapě chybí, je
 * totéž co null.
 *
 * Den v budoucnosti (hodiny serveru a databáze se rozejdou o pár
 * vteřin kolem začátku dne) je „v práci“ — otevřený příchod z budoucna
 * nikdo zapomenout nemohl.
 */
export function roztriditOtevrene<T extends OtevrenyPrichod>(
  radky: readonly T[],
  dnesPoPobocce: ReadonlyMap<string, string | null>,
): RoztridenePrichody<T> {
  const ven: RoztridenePrichody<T> = { vPraci: [], neukoncene: [], nejiste: [] }
  for (const r of radky) {
    const dnes = dnesPoPobocce.get(r.branch_id) ?? null
    if (dnes === null) ven.nejiste.push(r)
    else if (r.business_date < dnes) ven.neukoncene.push(r)
    else ven.vPraci.push(r)
  }
  // V práci: kdo přišel dřív, je nahoře. Neukončené: nejčerstvější
  // nahoře (ty se ještě dají dohledat), pak podle jména.
  ven.vPraci.sort((a, b) => a.zacatek.localeCompare(b.zacatek) || a.jmeno.localeCompare(b.jmeno, 'cs'))
  const podleDne = (a: T, b: T) =>
    b.business_date.localeCompare(a.business_date) || a.jmeno.localeCompare(b.jmeno, 'cs')
  ven.neukoncene.sort(podleDne)
  ven.nejiste.sort(podleDne)
  return ven
}

/**
 * Odkud se mají brát otevřené příchody na celé firmě: od nejstaršího
 * dnešního provozního dne mínus 30 dní (jako panel Neukončené na
 * pobočce) do nejpozdějšího dnešního provozního dne. Bez poboček se
 * známým dnem null — pak se nemá smysl ptát.
 */
export function rozpetiOtevrenych(
  dnesPoPobocce: ReadonlyMap<string, string | null>,
  posunDatum: (den: string, o: number) => string,
): { od: string; do: string } | null {
  const dny = [...dnesPoPobocce.values()].filter((d): d is string => d !== null).sort()
  if (dny.length === 0) return null
  return { od: posunDatum(dny[0], -30), do: dny[dny.length - 1] }
}
