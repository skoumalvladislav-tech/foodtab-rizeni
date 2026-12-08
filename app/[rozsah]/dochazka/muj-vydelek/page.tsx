import StrankaUctu from "../ucet/stranka";

export const dynamic = "force-dynamic";

/**
 * Moje docházka → Výdělek (29. 11. 2026): odpracováno a hrubý výdělek
 * po dnech, bez záloh. Do 29. 11. byla tahle čísla v záložce Můj účet
 * (`/dochazka/ucet` teď přesměruje sem, next.config.ts) a jako dlaždice
 * na Docházce. Viz docs/dochazka-menu-navrh.md.
 *
 * Přístup (přihlášený člen firmy, ověřený rozsah) ověřuje StrankaUctu
 * hned na začátku, dřív než cokoli načte. Na vlastní mzdu se žádné
 * oprávnění nepotřebuje.
 */
export default async function MujVydelek({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>;
  searchParams: Promise<{ mesic?: string }>;
}) {
  const { rozsah } = await params;
  const { mesic } = await searchParams;
  return <StrankaUctu rozsah={rozsah} rezim="vydelek" mesicParam={mesic} />;
}
