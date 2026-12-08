# Stav k 1. 12. 2026 — spodní lišta na mobilu: Píchnout první, Zálohy místo Zaměstnanců

## Nejdřív to podstatné

- **Zadání (1. 12.):** „aby zaměstnanci dole v liště na mobilu nebo
  i zvýrazněné jako první viděli ikonu na píchání příchodů a odchodů.
  Dále pak pro ty, co mají právo vydávat zálohy, aby dole v liště na
  mobilu byl název vyplatit zálohy nebo jen zálohy. To bych vyměnil za
  název zaměstnanci.“
- **Jak to vypadá:** v liště Provozu je **první „Píchnout“** —
  mosazný kruh s ikonou píchačky a tučný nápis. Ťuknutí otevře **Moje
  docházka** (karta s Příchodem a Odchodem nahoře). Kdo smí zálohy
  vyplácet (`advances.manage`), má v liště **„Zálohy“ místo
  „Zaměstnanci“**; Zaměstnanci zůstávají pod „Více“.
- **Nic se nevytlačilo:** Píchnout je Moje docházka, jen jinak
  pojmenovaná a nakreslená, takže nezabírá místo navíc. Lišta má dál
  čtyři obrazovky a „Více“. I na úzkém telefonu (320 px) se všechno
  vejde a nic se nezalomí ani neořízne (měření dole).
- **Lišta je zkratka, ne zámek.** Kdo do lišty co dostane, neříká nic
  o tom, kam smí: obrazovky si přístup ověřují samy (každá
  `page.tsx` prvním řádkem), tak jako dosud.
- **Bez migrace. Sloučeno 1. 12. 2026** (PR #191, merge `57d4bcb`
  ve 20:53, po #190). `db push` netřeba. Větev
  `lista-pichani-zalohy` z `main` (`ff4eeb9`), vlastní PR.
- **Rozhodl jsem opatrně tři věci — otázky 302–304** (dole): Píchnout
  jen v liště Provozu, Zálohy jen pro `advances.manage` a ťuknutí
  otevře stránku, samo nepíchne.

## Co je hotové

| co | kde |
|---|---|
| Co je v liště a v jakém pořadí — čistá funkce `slozListu`; co svítí — `aktivniVListe` | `lib/spodni-lista.ts` |
| Zkratka Zálohy jen s `advances.manage` (a se zapnutým Provozem) | `zkratkaZaloh` v `app/[rozsah]/nabidka.ts` |
| Layout zkratku spočítá a předá rámu | `app/[rozsah]/layout.tsx`, `components/shell/AppShell.tsx` |
| Kreslení: zvýrazněné Píchnout, `aria-current` na tom, co svítí, celý název pro odečítač („Píchnout příchod nebo odchod“) | `components/shell/MobileBottomNav.tsx`, `app/globals.css` |
| Ikona píchačky | `app/[rozsah]/ikona.tsx` |
| Testy: nový `spodni-lista`, rozšířený `nabidka`; `spodni-lista` v seznamu TESTY | `scripts/`, `.github/workflows/aplikace.yml` |
| Otázky 302–304, tohle hlášení | `docs/hlaseni/` |

Vzhled podle mockupu Dnes: mosazná (`--mosaz-sv`, ikona `--mosaz-ink`),
ostatní položky beze změny. V tmavém režimu má Píchnout na své
stránce kroužek místo podbarvení, aby bylo vidět, že svítí.

## Čísla — a z čeho jsou

- **`scripts/spodni-lista.test.mjs`: 42 kontrol** (řádky „OK“).
  Skládání lišty pro řadového, pro toho, kdo vyplácí zálohy,
  a pro toho, kdo vidí Zaměstnance, ale zálohy nevyplácí. K tomu co
  svítí na které adrese (i `/dochazka/zalohyX`, která jen začíná
  stejně) a že lišta ve Financích je beze změny.
- **`scripts/nabidka.test.mjs`: 265 kontrol, z toho 26 nových**
  (původní test na téhle větvi dává 239). Nové kontroly ověřují
  pravidlo `zkratkaZaloh`, vykreslený rám (adresy v liště, `on`,
  `aria-current`), layout a CSS (velikost kruhu, barvy).
- **Schválná rozbití: 38 z 38 shodilo svou jmenovanou kontrolu.**
  Rozbití jsou v `lib/spodni-lista.ts`, `nabidka.ts`, `AppShell.tsx`,
  `MobileBottomNav.tsx`, `layout.tsx`, `ikona.tsx` a `globals.css`.
  Každé muselo shodit kontrolu se zadaným názvem, ne jen „něco“.
- **Celý seznam TESTY z `aplikace.yml`: 108 z 108 prošlo.**
- **`tsc --noEmit`: bez chyb.**

Rozbití našlo jednu podmínku napsanou dvakrát. „Jen v Provozu“ hlídala
vlastní podmínka na modul i samotná nabídka (Moje docházka
i Zaměstnanci jsou jen v Provozu). Vyndání podmínky žádná kontrola
nepoznala, takže jsem ji zrušil a v komentáři v `lib/spodni-lista.ts`
je proč.

## Snímky a měření (headless Chrome, mobilní emulace)

Snímky se dělaly na náhledové stránce s pevnými daty (jen lokálně,
není v commitu). Měřilo se z hotové stránky:

| scéna | lišta | Píchnout |
|---|---|---|
| řadový, Dnes, 390 px | Píchnout · Dnes · Směny · Vzkazy · Více | 78 × 61 px, kruh 34 × 34 |
| řadový na Moje docházka | totéž, svítí Píchnout | `on` |
| vyplácí zálohy, Dnes, 390 px | Píchnout · Dnes · Směny · Zálohy · Více | 78 × 61 |
| vyplácí zálohy na `/dochazka/zalohy` | svítí Zálohy, ne Píchnout | — |
| vidí Zaměstnance, zálohy nevyplácí | Píchnout · Dnes · Směny · Zaměstnanci · Více | — |
| vyplácí zálohy, **320 px** | Píchnout · Dnes · Směny · Zálohy · Více | 64 × 61, kruh 34 × 34 |
| tmavý režim, 390 px | svítí Píchnout (kroužek) | — |
| počítač, 1280 px | lišta skrytá | — |

- **Přesah stránky do strany: 0 px ve všech scénách.** Všechny
  položky leží uvnitř lišty a žádný nápis není oříznutý.
- Jediný „oříznutý“ prvek v měření je u Vzkazů text pro odečítač
  („2 nepřečtených“). Ten je schválně skrytý (1 px), na obrazovce nic
  oříznuté není.
- Na snímcích z `next dev` jsem odstranil kolečko „N“ vývojových
  nástrojů Next.js. Sedí vlevo dole přesně na Píchnout a v ostré
  aplikaci není.

## Na co jsem narazil

- **Píchnout svítí jen na Moje docházce, ne na Zaměstnancích.**
  Zaměstnanci (`/dochazka/lide`) jsou „pod“ `/dochazka`, takže prostá
  shoda začátku adresy by na nich rozsvítila Píchnout. Svítí proto
  položka s nejpřesnější shodou v celé nabídce. Hlídají to kontroly
  i rozbití 13–16.
- **Zálohy a Zaměstnanci jsou v nabídce jedna položka** (Zálohy jsou
  `dalsiSegmenty` Zaměstnanců). Zkratka Zálohy proto v nabídce není
  a ve sloupci ani ve „Více“ se nezdvojí (kontrola i rozbití 23).

## Konflikty při slučování

- **S PR #190 (zálohy s měsícem):** obě větve přidávají otázky na
  konec `docs/hlaseni/otazky.md` (#190 otázky 298–301, tady 302–304).
  Mění i dva sousední řádky seznamu TESTY v `aplikace.yml` (#190
  `zalohy-mesic`, tady `spodni-lista`). Řešení je ponechat obojí.
  Čísla otázek se nekryjí.
- Ostatní soubory #190 nemění.
- **Vyřešeno 1. 12. 2026:** po sloučení #190 (`70bab45`) jsem `main`
  sloučil do větve (merge, ne rebase) a nechal obojí. V TESTY je
  `spodni-lista` i `zalohy-mesic`, otázky jdou 298–301 a pak 302–304.
  Nad sloučeným stavem prošel tsc i celá sada TESTY.

## Co NENÍ hotové / čeká

- ~~Sloučení~~ — hotovo 1. 12. („sluč 191“). Migrace není, `db push`
  netřeba.
- Ověřit na telefonu pod skutečným účtem: řadový
  (Píchnout první) a někdo s právem vyplácet zálohy (Zálohy v liště).

## Otázky

- **302** — Píchnout i ve spodní liště jiných modulů? (Teď jen
  Provoz.)
- **303** — Kdo Zaměstnance vidí, ale zálohy nevyplácí. (Má dál
  Zaměstnance; nápis „Zálohy“, ne „Vyplatit zálohy“.)
- **304** — Ťuknutí na Píchnout v liště: rovnou píchnout? (Teď
  otevře Moje docházku.)
