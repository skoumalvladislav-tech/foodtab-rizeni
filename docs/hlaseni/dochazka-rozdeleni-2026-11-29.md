# Stav k 29. 11. 2026 — Docházka rozdělená na Moje docházka a Zaměstnanci

Větev `dochazka-menu-rozdeleni` (worktree `foodtab-dochazka-menu`), návrh
v `docs/dochazka-menu-navrh.md`, otázky 290–295 v `docs/hlaseni/otazky.md`.

## Nejdřív to podstatné

- **Hotové ve větvi, nic sloučeno, bez `db push`, nenasazeno.** Nepushnuto.
- Dvě migrace čekají na `db push`:
  `20261201100000_dochazka_po_lidech.sql` (hodiny po lidech, otázka 293)
  a `20261201110000_zaloha_i_majiteli.sql` (zálohu jde vyplatit
  i majiteli bez pobočky, otázka 291). Do `db push` Zaměstnanci →
  Docházka ukáže seznam lidí bez hodin (s větou, že hodiny přibudou)
  a majitel bez pobočky se v nabídce „Komu“ u záloh dál nenabízí.
- **295 „ne“ jsem četl jako „ne jinak“**: záložka Moje zálohy zůstává
  i u firmy, která zálohy neukazuje. Kdyby to mělo znamenat „schovat“,
  je to malá úprava bez migrace (otázka 295).
- **Jedna odchylka od návrhu:** upozornění „zapomenutý odchod“ vede dál
  na Moje docházku (`/…/dochazka?doplnit=…`), ne rovnou na Zaměstnance.
  Dostává ho totiž i sám zaměstnanec, který docházku ostatních nevidí —
  odkaz na Zaměstnance by ho poslal na „nemáte oprávnění“. Kdo docházku
  lidí vidí, toho Moje docházka hned přepošle k formuláři v Zaměstnanci
  → Docházka i s parametry.

> **ROZHODNUTÍ ŠÉFÍKA (29. 11.): „ok pravidlo 290 platí, pust fazi 1“
> a „beru si zálohy přes foodtab, 292 ano, 293 ano, 294 místo vzkazů,
> 295 ne“.** Rozepsané u otázek 290–295.

## Co je hotové

| Co | Commit | Čeká na `db push` |
|---|---|---|
| Menu: Moje docházka (Docházka · Výdělek · Zálohy) a Zaměstnanci (Docházka · Výdělky · Zálohy); Zaměstnanci ve spodní liště místo Vzkazů pro ty, kdo je vidí | 483ceb7 | ne |
| Moje docházka (`/dochazka`): píchačka nahoře, moje neukončené, moje úseky po dnech; QR z tabletu beze změny | 483ceb7 | ne |
| Zaměstnanci → Docházka (`/dochazka/lide`): na pobočce živý přehled, neukončené, ruční zápis, boční panel; na celé firmě nově „Teď v práci“ a neukončené za všechny pobočky (podle provozního dne pobočky záznamu) | 483ceb7 | ne |
| Po lidech s hodinami, dny, neukončenými a „teď v práci“ | 483ceb7 | **ano** (20261201100000) |
| Výdělek a Zálohy jako dvě stránky; stará adresa Můj účet přesměruje; zálohy k potvrzení jen v Moje docházka → Zálohy | 483ceb7 | ne |
| Náklady na lidi = u každého to větší z vyděláno a záloh: karta ve Výdělcích, Náklady práce ve Financích (jedna funkce `lib/naklady-lidi.ts`) | 483ceb7 | ne |
| Zálohu jde vyplatit majiteli bez pobočky | 483ceb7 | **ano** (20261201110000) |
| Staré odkazy (push, záložky v prohlížeči) přesměrují; odkazy z Dnes a z Rozpisu vedou na Zaměstnance | 483ceb7 | ne |

## Čísla — a z čeho jsou

- **Testy aplikace:** všech 106 souborů ze seznamu CI
  (`.github/workflows/aplikace.yml`) prošlo, včetně nového
  `scripts/dochazka-lide.test.mjs` (54 kontrol). Testy, na které práce
  sahá: kiosek 63, ucet 161, vydelky 138, zalohy 138, nabidka 239,
  upozorneni 228, dochazka-cloveka 223, dochazka-lide 54 kontrol
  (řádky „OK“ ve výstupu).
- **Kontrola typů** (`tsc --noEmit`) čistá.
- **Databáze, PGlite:** celý řetěz scénářů 4 636 kontrol, z toho nové
  krok130 26 a krok131 9, upravený krok57 54. Spadl jediný scénář,
  krok101, a to na známé vadě PGlite (proměnná v uvozovkách, viz
  `scripts/scenare-pglite.mjs`); s touhle prací nesouvisí — jeho lidé
  mají domovskou pobočku, takže je změna u záloh nezasáhne.
  **PGlite neověří RLS ani sloupcové granty — rozhoduje workflow
  Databáze proti PostgreSQL 16, a ten poběží až po pushnutí.** Nová
  funkce si práva ověřuje sama (auth.uid() uvnitř funkce), takže
  kontroly práv v krok130 měří i v PGlite.
- **Schválná rozbití v aplikaci: 27**, každé shodilo jmenovanou
  kontrolu (soubor se po každém vracel z paměti, ne z gitu). Pravidlo
  nákladů je rozbité dvěma způsoby: „vyděláno + zálohy“ shodí kontrolu
  jednoho člověka; „lidi bez sazby vynechat“ projde všemi kontrolami
  jednoho člověka a chytí ho jen kontrola součtu — v novém testu i ve
  Výdělcích (20 590 Kč).
- **Schválná rozbití v databázi: 11**, každé v čisté databázi PGlite
  a každé shodilo jmenovanou kontrolu (migrace se vracela z paměti).
  `dochazka_po_lidech` (krok130): hodiny i z cizí pobočky; právo za
  firmu přes `can_read_scoped` s prázdnou pobočkou (vedoucí jedné
  pobočky by viděl celou firmu); bez filtru firmy (cizinec v seznamu);
  bez filtru smazaných; zaokrouhlení nahoru místo dolů (minuty jinak
  než ve mzdě); dnešní otevřený příchod jako neukončený; zaskočení
  podle stornovaného záznamu; bez domovské pobočky; na pobočce bez
  kontroly práva. `patri_k_zaloze` (krok131): vrácená výjimka „ne
  majitel“; každý všude.

## Co čeká na Šéfíka

1. Prohlédnout a říct, jestli pushnout a otevřít PR.
2. Po sloučení `db push` dvou migrací (20261201100000, 20261201110000).
3. Potvrdit čtení otázky 295.

## Otázky

Nové nejsou. Otázky 290–295 mají zapsaná rozhodnutí a u každé, kde se
co udělalo (`docs/hlaseni/otazky.md`).

## Na co jsem narazil a nešlo to

- **Odkaz ze zapomenutého odchodu jsem nejdřív přesměroval na
  Zaměstnance — chyba.** Upozornění dostává i zaměstnanec a ten by
  skončil na „nemáte oprávnění“. Vrátil jsem odkaz a přesměrování udělal
  jen pro ty, kdo docházku lidí vidí. Hlídá to `scripts/kiosek.test.mjs`
  a upozornění `scripts/upozorneni.test.mjs`.
- **Jedna kontrola se nedala shodit:** odkaz ze jména na docházku
  člověka je na stránce dvakrát (tabulka na počítači, karta na
  telefonu) a rozbitý odkaz v tabulce podržel ten v kartě. Kontrola teď
  hlídá obě místa zvlášť a obě rozbití ji shodí.
- **Řazení jmen ve scénáři krok130** záviselo na tom, jak databáze řadí
  „Č“ (v jedné by šel „Číšník“ před „Jana“). Pevně jsem nastavil řazení
  po bajtech, ať kontrola neplatí jen na jednom stroji.
- **Kontrola typů našla** v Moje docházce adresu přesměrování, do které
  podle typu mohla vjet prázdná pobočka (ve skutečnosti tam na celé
  firmě je vždycky „firma“); doplněné výslovně, opraveno před commitem.
- **Obrazovky jsem neviděl v prohlížeči.** Komponenty jsou vykreslené
  v testech a čte se z hotového HTML, ale snímky obrazovky nejsou:
  potřebovaly by přihlášení do aplikace s daty, které tady nemám.
- **Sloučení s Finance Fáze 0** (větve `finance-faze0`, `-k4`, `-k5678`,
  `-k9`) jsem jen zkusil naprázdno (`git merge-tree`), nic neslučoval.
  Kód Financí (`lib/finance-kpi.ts`, `finance/page.tsx`) se spojí sám.
  Konflikty jsou jen v seznamech, kam obě větve připisují na stejný
  řádek: seznam testů v `aplikace.yml`, kontroly hlášek v
  `databaze.yml`, pořadí scénářů v `run.sh` a konec `otazky.md`. Kdo
  slučuje druhý, nechá oba zápisy (scénáře krok111… před krok130).

## Kde jsem skončil a co zbývá

Fáze 1 i 2 jsou hotové celé. Zbývá jen to, co patří Šéfíkovi (výš).

## Nenasazoval jsem

Nic nesloučeno do `main`, žádný `db push`, žádné nasazení, žádný zápis
do ostré databáze. Mzdy, docházka ani zálohy nikam do AI nešly.
