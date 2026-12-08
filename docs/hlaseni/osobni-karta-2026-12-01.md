# Stav k 1. 12. 2026 — osobní karta „Měsíc v číslech“ v Docházce

## Nejdřív to podstatné

- **Zadání (1. 12.):** „u docházky bych tu osobní kartu s vydělanými
  penězi respektive hodinami rozšířil na více informací - tzn. přehled
  odpracovaných hodin, předpokládané hodiny a mzdu dle kalendáře,
  náklady zaměstnavatele na hrubou a čistou mzdu samozřejmě
  orientační“.
- **Jak to vypadá:** na **Moje docházka → Výdělek** (každý svoji)
  a na **Docházce člověka** (cizí jen s `payroll.read`) je pod kartami
  nová karta „Prosinec 2026 v číslech“ se třemi bloky:
  - **Hodiny:** Odpracováno · Ještě v Rozpisu (N směn do konce
    měsíce) · Předpoklad za měsíc.
  - **Hrubá mzda:** Vyděláno · Podle Rozpisu ještě · Předpoklad za
    měsíc.
  - **Z předpokladu za měsíc — orientačně:** Čistá mzda · Zálohy za
    měsíc · Na výplatu po zálohách · Náklady zaměstnavatele.
  - Pod tím je rozbalovací **„Z čeho to je“**: pojištění, daň, sleva
    a co platí firma. Dál **„Počítáno jako:“** (s čím se počítalo)
    a věta, že skutečnou mzdu spočítá mzdová účetní.
- **Názvy, které se nepletou:** „Odpracováno / Vyděláno“ je jen
  uzavřená docházka do dneška, „Ještě v Rozpisu“ jsou směny od dneška
  do konce měsíce a „Předpoklad za měsíc“ je součet obou. Čistá
  a náklady se počítají z předpokladu. U uzavřeného měsíce plán není
  a stojí tam jen „… za měsíc“.
- **Nevypadá jako výplatní páska:** žádná tabulka, „Odhad, ne
  výplatní páska.“ v úvodu, štítek „orientačně“ v nadpisu bloku
  a patička o mzdové účetní.
- **„Dle kalendáře“ = Rozpis směn, ne fond pracovní doby** (otázka
  306). Stejné pravidlo jako „Předběžně“ ve Výdělcích, teď jednou
  funkcí pro obojí.
- **Co Foodtab neví, počítá opatrně** (čistá spíš nižší, náklady spíš
  vyšší) a karta to napíše:
  - bez podepsaného prohlášení poplatníka (otázka 307),
  - s doplatkem zdravotního do minimálního základu (otázka 308).
  Karta u obojího řekne, o kolik by čistá jinak byla vyšší. OSVČ
  a „Jiné“ se nepočítají vůbec, karta místo čisté napíše proč.
- **Sazby 2026 jsou na jednom místě se zdroji** (`SAZBY`
  v `lib/mzda-orientacne.ts`): ČSSZ, VZP, Finanční správa, Sbírka.
  Test hlídá, že se 24,8 % ani 2 570 Kč nepíšou nikde jinde.
- **Mzdy do AI nejdou.** Výpočet je čistá funkce na serveru stránky
  a nikam nic neposílá.
- **Sloučeno a nasazeno 1. 12. 2026.** PR #192 je v `main` (merge
  `2be43f7` ve 21:12, Vercel produkce v pořádku). Migrace
  `20261204100000_mzdova_karta.sql` je v ostré databázi (`db push`
  ve 21:14). Výdělky dávají před nasazením i po něm přesně stejný
  výstup a karta se s nimi shoduje u všech 35 řádků. Viz oddíl
  „Nasazení“ na konci.
- Mezi sloučením a `db push` (asi dvě minuty) fungovaly stránky jako
  dřív a karta se jen nekreslila (nenasazená funkce se promíjí, jiná
  chyba padá).
- **Větev `osobni-karta` stála na `zalohy-mesic` (PR #190), ne na
  `main`.** Karta sahá na stejné soubory (Můj výdělek) a počítá zálohy
  podle měsíce zálohy, což přidává #190. Proto se slučovala až po #190
  (a po #191, se kterou kolidoval jen konec seznamu otázek).
  Migrace znovu vytváří `vydelky_prehled` z #190, beze změny výpočtu.

## Co je hotové

| co | kde |
|---|---|
| `app.plan_podle_rozpisu` — plán vyříznutý **beze změny** z `vydelky_prehled` (Výdělky ho teď volají) | migrace, oddíl 1–2 |
| `public.mzdova_karta(p_tenant, p_mesic, p_employee)`. Svou kartu vidí každý aktivní člen, cizí jen s `payroll.read` (pobočka, u lidí bez pobočky za firmu). Zálohy podle měsíce zálohy, bez stornovaných; volba firmy „neukazovat“ skryje zálohy jen na vlastní kartě. | migrace, oddíl 3 |
| Výpočet čisté, daně, pojištění a nákladů; sazby 2026 se zdroji | `lib/mzda-orientacne.ts` |
| Karta (jen kreslí) | `app/[rozsah]/dochazka/karta.tsx`, `.ds-mk*` v `app/_komponenty.css` |
| Můj výdělek a Docházka člověka | `dochazka/ucet/stranka.tsx`, `ucet.tsx`, `dochazka/clovek/[id]/page.tsx` |
| Testy: `scripts/mzdova-karta.test.mjs` (v TESTY), scénář `krok142` (v `run.sh` i `databaze.yml`); karta v testech stránek `ucet` a `dochazka-cloveka` | |
| Otázky 306–310, tohle hlášení | `docs/hlaseni/` |

## Čísla — a z čeho jsou

| co | výsledek | z čeho je číslo |
|---|---|---|
| `scripts/mzdova-karta.test.mjs` | **79 kontrol OK** | řádky `OK` ve výstupu. Sazby, výpočet nad konkrétními částkami, karta vykreslená do HTML, stránky, kontrakt s migrací |
| `scripts/ucet.test.mjs`, `scripts/dochazka-cloveka.test.mjs` | **+16 nových kontrol, 5 upravených** | vykreslené stránky Výdělek a Docházka člověka s podstrčenou databází (viz „Na co jsem narazil“) |
| PGlite: etapa0, krok55, 59, 63, 141, 142 | **497 kontrol** (krok142: 33), nic nespadlo | `NOTICE` z `pg_temp.check`, stejně jako `run.sh`. Jsou to všechny scénáře, které sahají na `vydelky_prehled`, `plan_podle_rozpisu` nebo `mzdova_karta`. PGlite běží jako superuživatel, RLS a sloupcové granty tam neplatí. **Rozhoduje workflow Databáze proti PostgreSQL 16.** |
| Rozbití migrace (SQL) | **24 z 24** shodilo svou kontrolu | 22 napoprvé, 2 (#11 filtr firmy, #19 posunutý měsíc plánu) po úpravě scénáře, viz níž |
| Rozbití aplikace | **66 z 66** shodilo svou jmenovanou kontrolu | sazby, výpočet, karta, stránky, kontrakt s migrací (53 v `mzdova-karta`, 13 ve dvou testech stránek). Soubor se vrací z paměti, `git status` na konci shodný s HEAD |
| `tsc --noEmit` | exit 0 | |
| Celá sada TESTY (jako workflow Aplikace) | **109 ze 109** | `vsechny-testy`: každý soubor ze seznamu TESTY v `aplikace.yml` |

## Ruční příklady (oficiální kalkulačka není)

Ministerstvo ani ČSSZ veřejnou kalkulačku čisté mzdy nemají, a tak
jsou příklady spočítané ručně podle zákonů ze zdrojů v `SAZBY` a jsou
v testu. Všechno v Kč za měsíc 2026.

| případ | SP + ZP zaměstnanec | doplatek ZP | daň | **čistá** | **náklady firmy** |
|---|---|---|---|---|---|
| HPP 30 000, s prohlášením | 2 130 + 1 350 | 0 | 1 930 | **24 590** | **40 140** |
| HPP 30 000, bez prohlášení | 2 130 + 1 350 | 0 | 4 500 | **22 020** | **40 140** |
| HPP 12 000, s prohlášením | 852 + 540 | 1 404 | 0 | **9 204** | **16 056** |
| DPP 10 000, bez prohlášení (pod limitem) | 0 | 0 | 1 500 srážková | **8 500** | **10 000** |
| DPP 11 999, bez prohlášení | 0 | 0 | 1 799 srážková (dolů) | **10 200** | **11 999** |
| DPP 12 000, bez prohlášení (limit) | 852 + 540 | 1 404 | 1 800 zálohová | **7 404** | **16 056** |
| DPP 15 000, s prohlášením | 1 065 + 675 | 999 | 0 | **12 261** | **20 070** |
| DPČ 4 499, bez prohlášení | 0 | 0 | 674 srážková | **3 825** | **4 499** |
| DPČ 4 500, bez prohlášení (limit) | 320 + 203 | 2 417 | 675 | **885** | **6 021** |
| HPP 200 000, s prohlášením | 14 200 + 9 000 | 0 | 31 678 (23 % nad 146 901) | **145 122** | **267 600** |

Na DPČ 4 500 je vidět, proč je opatrný předpoklad důležitý. Doplatek
do minimálního základu sní skoro celou čistou. Student nebo důchodce
by ho neplatil (otázka 308) a karta mu řekne, o kolik by čistá byla
vyšší.

## Snímky (headless Chrome, náhled s vymyšlenými daty)

Náhledová stránka s vymyšlenými daty a bez databáze (do repa nejde),
12 scén:

- **Telefon 390 px:** HPP (celé okno, karta, rozbalený rozpis), DPP
  pod limitem, DPP nad limitem (s doplatkem zdravotního), OSVČ,
  zálohy „neukazovat“, HPP v tmavém režimu.
- **Telefon 320 px:** hodiny jsou, ale žádná nemá sazbu.
- **Počítač 1280 px:** HPP (okno a rozpis) a uzavřený minulý měsíc.

Na každé scéně se měřilo:

- přesah stránky 0 px,
- žádný řádek mimo kartu,
- název a číslo se nepřekrývají,
- žádné oříznuté číslo,
- „orientačně“ 3×.

Na telefonu má karta 1 sloupec, na počítači 3. Řádek „Z čeho to je“
je vysoký 44 px, takže se trefí palcem. V tmavém režimu má karta
pozadí rgb(20, 29, 25) a text rgb(233, 239, 234).

Snímky našly tři věci, všechny jsou opravené a mají kontrolu
i rozbití:

1. **Hodiny bez sazby** — karta psala „v měsíci nic odpracovaného ani
   naplánovaného“ a „Předpoklad za měsíc 0 Kč“. Teď píše „bez sazby“
   a „Bez hodinové sazby se hrubá ani čistá spočítat nedá — sazbu
   doplní ten, kdo spravuje lidi.“
2. **Tamtéž zbylo varování „Část dnů nebo směn je bez sazby“**, i když
   bez sazby bylo všechno. Teď se ukáže jen tehdy, když sazba chybí
   opravdu jen u části.
3. **Rozpis „Z čeho to je“ na telefonu** — dva sloupce pod sebou bez
   nadpisu, nebylo poznat, kde končí zaměstnanec a začíná firma. Mají
   nadpisy **Zaměstnanec** a **Firma**.

## Na co jsem narazil

- **Generátor migrace polykal `$$`.** Migraci skládá skript: vyřízne
  plán z `vydelky_prehled` přesně, ne opisem. JavaScriptové `replace`
  s textem náhrady udělal z `$$` jediné `$` a tělo `vydelky_prehled`
  by v PostgreSQL neprošlo. Chytilo se to před prvním během, oprava je
  náhrada funkcí. Porovnání přegenerované migrace se starou: rozdíl
  jen v těch dvou řádcích.
- **Filtr firmy v kartě má druhou linii.** Rozbití „bez
  `e.tenant_id = p_tenant`“ neshodilo kontrolu, kterou jsem čekal
  („majitel cizí firmy naši Janu nedostane“). U lidí s pobočkou drží
  i `can_read_scoped`, protože pobočka patří jiné firmě. Kontrola teď
  zkouší i našeho **majitele bez pobočky** přes cizí firmu — tam drží
  jen ten filtr.
- **Majitel z `create_tenant` má úvazek „ico“ (OSVČ).** Na jeho kartě
  proto čistá není, jen hodiny a hrubá, a karta napíše proč. Kdo to
  chce jinak, změní mu úvazek v kartě člověka.
- **Kontrola, která se jmenovala víc, než měřila:** „čistá se počítá
  z předpokladu“ četla jen nadpis bloku. Přejmenovaná. Že se čistá
  opravdu počítá z předpokladu, hlídá kontrola nad ní (8 500 z 10 000,
  ne 5 100 z 6 000) a dvě rozbití.
- **Rozbití, které nic nerozbilo:** „DPČ se srážkovou daní podle
  limitu DPP“ kontrolu na DPČ 4 500 neshodilo. Zálohová i srážková daň
  tam vyjde stejně (675 Kč). Kontrola teď čte i druh daně
  (srážková/zálohová) a rozbití ji shodí.
- **Celá sada TESTY našla dvě sady stránek, které karta shodila** (107
  ze 109). Výdělek a Docházka člověka teď volají `mzdova_karta`
  a jejich podstrčené databáze ji neznaly:
  - Docházka člověka spadla správně: neznámá funkce znamená chybu.
  - Výdělek kreslil kartu z řádků účtu a žádná kontrola se na ni
    nedívala.

  Opravené jsou makety a přibyly kontroly nad vykreslenou stránkou.
  Svoje karta se ptá bez parametru zaměstnance, cizí s ním a jen
  s `payroll.read`. V Zálohách se na kartu neptá. Nenasazená karta
  stránku neshodí, jiná chyba ano. Karta je i v měsíci bez uzavřených
  dnů. Kontrakt sloupců s migrací.

  Dvě staré kontroly by s kartou přestaly měřit:
  - „Vyděláno se ukáže“ hledala slovo kdekoli. Má ho i osobní karta,
    takže by prošla i bez karty Vyděláno. Teď čte nadpis karty.
  - „Na celé stránce žádné 0 Kč“ hlídá dny bez sazby. Karta u DPP pod
    limitem ukazuje skutečné „Pojištění 0 Kč“. Kontrola teď běží mimo
    osobní kartu a vedle ní je kontrola, že výřez proběhl. Rozbití
    „den bez sazby jako 0 Kč“ ji dál shodí.
- **tsc hlásil chyby v `.next/dev/types`.** Ten soubor generuje dev
  server pro snímky a při jeho zastavení zůstal useknutý. Není to
  zdrojový kód a CI ho na čistém checkoutu nemá. Po smazání prošel
  tsc bez chyby.

## Co NENÍ hotové / čeká

- ~~Sloučení a `db push`~~ — hotovo 1. 12. („sluč 192“, „db push
  192“), po #190 a #191.
- Ověřit pod skutečným účtem: vlastní karta (Moje
  docházka → Výdělek), karta člověka u mzdové účetní a že ji řadový
  u kolegy nevidí.
- Odpovědi na 306–310 (každá je bez migrace, nebo s malou: nový
  sloupec u člověka).

## Otázky

- **306** — „Dle kalendáře“: Rozpis, nebo fond pracovní doby?
- **307** — Prohlášení poplatníka: kde ho Foodtab pozná?
- **308** — Doplatek zdravotního do minimálního základu (výjimky,
  nástup v půlce měsíce).
- **309** — Třetina zdravotního: zaokrouhlení ± 1 Kč.
- **310** — HPP s měsíční mzdou a další, co karta nebere. Souvisí
  s **otázkou 108** Financí (koeficient odvodů).

## Nasazení (1. 12. 2026)

Na Šéfíkův pokyn „sluč 192“ (sloučeno ve 21:12, merge `2be43f7`,
Vercel produkce v pořádku) a „db push 192“. Spuštěno z nasazovacího
worktree `foodtab-nasazeni` posunutého na `2be43f7`. CLI je napojené
na `spekntcsuroqhehmjssv` / `foodtab-test`.

**Než šlo do `main`:** větev dostala `main` po #191 sloučením (merge,
ne rebase). Nad sloučeným stavem prošel `tsc` a sada TESTY dala 109
ze 110. Spadl jen `web-push` a samotný prošel: test si pokaždé vyrobí
náhodný klíč a asi ve 4 případech z 1 000 (89 z 20 000) vyjde
soukromý klíč o bajt kratší, takže ho kontrola odmítne. S kartou to
nesouvisí. V PR pak prošlo všech 5 kontrol včetně databáze proti
PostgreSQL 16.

**`migration list` před nasazením:** nenasazená byla jediná migrace
`20261204100000`. Všechny starší jsou v databázi, včetně
`20261203100000` z #190.

**Měření před nasazením** (jen čtení):

- `mzdova_karta` ani `app.plan_podle_rozpisu` v databázi nebyly,
- `vydelky_prehled` měla jedinou verzi (`p_tenant, p_branch, p_mesic`),
  anon ne, authenticated ano.

**Otisk Výdělků před nasazením a po něm.** Migrace mění tělo
`vydelky_prehled` (plán se přesunul do `app.plan_podle_rozpisu`), takže
výstup se nesměl změnit. Dotaz zavolal Výdělky jako majitel firmy za
říjen, listopad a prosinec. Ven šel jen počet řádků a otisk (md5)
celého výstupu, žádné částky ani jména:

| měsíc | před (21:13) | po (21:14) |
|---|---|---|
| 2026-10 | 12 řádků, `54cc5b43c8b9` | 12 řádků, `54cc5b43c8b9` |
| 2026-11 | 10 řádků, `947b7f44fbf5` | 10 řádků, `947b7f44fbf5` |
| 2026-12 | 13 řádků, `25f4445080c7` | 13 řádků, `25f4445080c7` |

Shoda do posledního znaku: Výdělky počítají po nasazení přesně jako
předtím, včetně plánu podle Rozpisu.

**Výpis `db push`:**

```
Initialising login role...
Connecting to remote database...
Do you want to push these migrations to the remote database?
 • 20261204100000_mzdova_karta.sql
 [Y/n] y
Applying migration 20261204100000_mzdova_karta.sql...
{"upToDate":false,"dryRun":false,"migrations":["20261204100000_mzdova_karta.sql"],"seeds":[],"roles":[],"message":"Finished supabase db push."}
```

**Ověření po nasazení** (jen čtení):

| co | výsledek |
|---|---|
| karta proti Výdělkům: pro každého člověka a měsíc z Výdělků zavolat `mzdova_karta` jako majitel | 35 řádků (12 + 10 + 13), karta chybí 0, odpracováno/výdělek/plán jinak 0, zálohy jinak 0 |
| `mzdova_karta` | `p_tenant uuid, p_mesic date, p_employee uuid`; security definer, `search_path=""`; anon ne, authenticated ano |
| `app.plan_podle_rozpisu` | `search_path=""`; anon ne, authenticated ne (volají ji jen Výdělky a karta) |
| `vydelky_prehled` | podpis i práva beze změny (anon ne, authenticated ano) |
| `schema_migrations` | `20261204100000` zapsaná; `migration list` už nic nenasazeného neukazuje |

**Zbývá** bod „Ověřit pod skutečným účtem“ v „Co NENÍ hotové / čeká“:
vlastní karta, karta člověka u mzdové účetní a že ji řadový u kolegy
nevidí. Za Šéfíka se do aplikace nepřihlašuji.
