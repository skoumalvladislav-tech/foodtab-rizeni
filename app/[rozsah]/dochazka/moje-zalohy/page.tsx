import StrankaUctu from "../ucet/stranka";

export const dynamic = "force-dynamic";

/**
 * Moje docházka → Zálohy (29. 11. 2026): zálohy k potvrzení nahoře
 * (sem vede upozornění „Máte zálohu k potvrzení“), pod tím zálohy za
 * měsíc po dnech a kolik zbývá k výplatě — podle toho, jak to firma
 * nastavila. Do 29. 11. byly zálohy k potvrzení na Docházce a zálohy
 * po dnech v Můj účet. Viz docs/dochazka-menu-navrh.md.
 *
 * Přístup (přihlášený člen firmy, ověřený rozsah) ověřuje StrankaUctu
 * hned na začátku, dřív než cokoli načte. ČÍ zálohy to jsou, rozhoduje
 * databáze podle přihlášení.
 */
export default async function MojeZalohy({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>;
  searchParams: Promise<{ mesic?: string; zaloha?: string; duvod?: string }>;
}) {
  const { rozsah } = await params;
  const { mesic, zaloha, duvod } = await searchParams;
  return (
    <StrankaUctu
      rozsah={rozsah}
      rezim="zalohy"
      mesicParam={mesic}
      vysledekZalohy={zaloha}
      duvodZalohy={duvod}
    />
  );
}
