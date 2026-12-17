# Stav k 17. 12. 2026 — záloha z odpracovaných dnů

PR #204, větev `zaloha-odpis` (worktree `foodtab-zaloha-odpis`), otázka 324
v `docs/hlaseni/otazky.md`. Práce začala 13. 12. a skončila 17. 12.
Mezi 14. a 16. 12. běhy na pozadí přerušily restarty počítače, takže
rozbití a celý řetěz scénářů doběhly až 17. 12.

**Staví na PR #202** (záloha na kartě zaměstnance), který zatím není
sloučený. Větev vychází z jeho hlavy 8552dc5, protože formulář výplaty
je s kartou společný.

Zadání Šéfíka 13. 12. 2026: „potřebuji u zadávání záloh aby se záloha
odepisovala z odpracovaných dnů - nastav to dle zkušeností z podobných
aplikací“.

## Nejdřív to podstatné

- **Nesloučeno, nenasazeno.** PR čeká na „sluč 204“, a to až po PR #202.
  Migrace `20261211100000_zaloha_odpis.sql` čeká na „db push 204“.
- **Pořadí nasazení:** nejdřív #202 (`20261209100000`), pak Finance
  Fáze 0, PR #203 (`20261210100000`–`20261210180000`), a teprve potom
  tahle větev (`20261211100000`). Razítka to pořadí drží sama.
- **Po sloučení a před `db push` se nic nezmění.** Okénko ve formuláři
  se nekreslí a Výdělky i karty ukazují totéž co dnes. Nová funkce
  v databázi zatím chybí a aplikace to tiše přeskočí. I to je ověřené
  kontrolou.
- **Nic se nezakazuje.** Záloha nad to, co zbývá, dostane jen varování
  a tlačítko „Vyplatit i tak“. Strop firmy z nastavení záloh platí dál.
- **Finance beze změny.** Funkce `vydelky_prehled`, `mzdova_karta`
  a `vyplatit_zalohu` se nemění. Převod počítají nové funkce zvlášť
  a aplikace ho k číslům přičte sama.
- Do ostré databáze se nic nezapisovalo. Proběhly jen čtecí dotazy na
  počty, bez jmen a částek. Mzdy ani zálohy nešly do AI.

## Jak to dělají jinde

- **Aplikace na výplatu mzdy na počkání** (třeba Deputy s Tapcheckem,
  7shifts, Homebase) pustí zálohu jen z už odpracovaných hodin. Než
  člověk vybere, ukážou, kolik má k dispozici. Strop bývá 50–70 %
  výdělku. Co se vyplatí, strhnou z nejbližší výplaty.
- **České mzdové programy** (třeba Pohoda) odečtou zálohu z čisté mzdy
  měsíce. Co mzda nepokryje, táhne se jako dluh do dalších měsíců, dokud
  se nesrovná. Zákoník práce to umožňuje jako srážku ze mzdy
  (§ 147 odst. 1 písm. c).

Odtud dvě věci: **ukázat před vyplacením, kolik zbývá z odpracovaného**,
a **co výdělek měsíce nepokryje, převést do dalších měsíců**.

## Co se změní po `db push`

| Kde | Co |
|---|---|
| **Formulář výplaty** (obrazovka Zálohy i karta zaměstnance) | Po výběru člověka a měsíce se ukáže okénko **„Z odpracovaných dnů“**: odpracované dny a hodiny, vyděláno, zálohy za měsíc, z dřívějška a **zbývá**. Když je částka vyšší než „zbývá“, okénko varuje a tlačítko se změní na **„Vyplatit i tak“**. |
| **Výdělky** | „Zbývá“ odečte i **převod z dřívějška**. Pod částkou je štítek „− X z dřívějška“ a souhrn řekne, u kolika lidí. Kde chybí sazba, je tam „převod z dřívějška nejde spočítat“. |
| **Karta zaměstnance, Můj výdělek** | Přibude řádek **„Z dřívějška“** a „Na výplatu po zálohách“ ho odečte. Zaměstnanec ho vidí, jen když mu firma zálohy ukazuje. |

### Co se převádí

Převádí se jen to, co si člověk v uzavřeném měsíci vybral nad výdělek
a výdělek to nepokryl. Počítá se měsíc po měsíci od první zálohy:

> převod = to větší z nuly a (převod + zálohy měsíce − vyděláno v měsíci)

Opatrnost, aby aplikace nevymyslela dluh, který nejde doložit:

- **Běžící měsíc se nepřevádí**, protože ještě nedoběhl.
- **Měsíc bez docházky se nepřevádí.** Kdo docházku v aplikaci
  nezapisuje, tomu aplikace výdělek nezná. Na ostrých datech
  (13. 12., jen počty) bylo od září **6 člověko-měsíců se zálohami nad
  výdělek a 5 z nich bez jediné docházky v tom měsíci.** Bez tohoto
  pravidla by těm lidem vznikl dluh, který nedluží. Přeplatek takového
  měsíce zůstane ve Výdělcích vidět u svého měsíce jako „přeplaceno“,
  stejně jako dnes.
- **Měsíc bez sazby převod zastaví.** Bez sazby je vyděláno nižší, než
  má být, a převod by vyšel vyšší. Ukáže se „nejde spočítat — chybí
  sazba za …“. Když by převod vyšel nula, sazba nevadí.
- **Přebytek se nepřevádí.** Kdo si vybral míň, než vydělal, nemá
  v dalším měsíci „zálohu k dobru“.
- Stornované zálohy se nepočítají. Měsíc zálohy je ten, ke kterému
  patří (z #190), ne den výplaty.

Částky jsou v jednotkách sazeb firmy, tedy v hrubém, nebo v čistém
(#195), stejně jako „Zbývá“ ve Výdělcích.

### Kdo co vidí

- **Okénko ve formuláři** vidí, kdo smí člověku zálohu vydat: právo na
  zálohy na pobočce výdeje a člověk tam patří (stejné pravidlo jako
  výplata). Vidí ho i ten, kdo má právo na mzdy toho člověka.
  Vydávající tím **vidí výdělek člověka za měsíc**. Totéž mu dnes řekne
  varování výplaty („odpracováno zatím …“), jen až po zápisu. To je
  bod 4 otázky 324.
- **Převod ve Výdělcích a na kartě** vidí, kdo má právo na mzdy (jako
  karta). Svůj vlastní převod vidí každý zaměstnanec s živým členstvím,
  pokud firma zálohy zaměstnancům ukazuje.
- Bez práva databáze tiše nic nevrátí.

## Co jsem zvolil a proč

Všechno je v **otázce 324** a v kódu u `// ROZHODNOUT: (otázka 324)`
(`lib/zalohy-odpis.ts` a migrace). Krátce:

1. **Varovat, ne zakázat.** O penězích rozhoduje majitel (rozhodnutí
   z 1. 9.). Zakázat by šlo, nebo nastavit strop v procentech
   z výdělku.
2. **Převádět dluh do dalších měsíců.** Tak to dělají mzdové programy.
   Bez převodu by bylo jen „přeplaceno“ v jednom měsíci jako dosud.
3. **Opatrně:** jen uzavřené měsíce, bez měsíců bez docházky a se
   zastavením tam, kde chybí sazba.
4. **Vydávající vidí výdělek měsíce,** jinak by „zbývá“ nešlo ukázat.

## Čísla — a z čeho jsou

Všechno 17. 12. 2026 nad poslední verzí větve.

| Co | Výsledek | Z čeho je číslo |
|---|---|---|
| Nový test `scripts/zalohy-odpis.test.mjs` | **103 kontrol prošlo** | řádky „OK“ testu |
| Celý seznam testů z `aplikace.yml` | **115 z 115** prošlo | jako CI, po jednom souboru |
| Kontrola typů (`tsc --noEmit`) | **0 chyb** | výpis tsc |
| eslint nad 10 změněnými soubory `.ts`/`.tsx` | **0 chyb, 0 varování** | výpis eslintu |
| Nový scénář `krok147` | **48 kontrol** | hlášky OK v PGlite |
| Celý řetěz scénářů na větvi | **134 scénářů, 5 013 kontrol**; spadl jen `krok101` | `scripts/scenare-pglite.mjs`; `krok101` v PGlite padá vždy (uvozovky v `\set`), na main stejně |
| Celý řetěz na zkušební kopii **s Fází 0** (`68f7ecf`) | **143 scénářů, 6 391 kontrol**; spadl jen `krok101` | totéž; kopie = tahle větev + sloučená Fáze 0 se střety vyřešenými jako výš |
| Schválná rozbití databáze | **34 z 34** shodilo svou kontrolu | každé: změna migrace, běh `krok147`, čekaný název kontroly |
| Schválná rozbití aplikace | **61 z 61** shodilo svou kontrolu | každé: změna souboru, běh testu, čekaný název kontroly |
| Snímky obrazovky | **16**, nic nepřetéká na šířkách 320–1536 px | náhled s vymyšlenými daty, měření v prohlížeči |

**Co rozbití našla a co se podle toho změnilo:**

- **Dvě podmínky v aplikaci nešly shodit, protože byly navíc.** Obě jsem
  z kódu vyndal a do kódu napsal proč:
  - u „o kolik záloha přesáhne“ se nula a záporná částka hlídaly
    zvlášť, ale „zbývá“ nikdy není pod nulou;
  - na kartě řádek „Z dřívějška“ hlídal volbu „neukazovat“, kterou
    databáze bez prázdných záloh nikdy nevrací.
- **Dvě kontroly chyběly, doplnil jsem je:**
  - Výdělky u člověka bez výdělku i záloh, u kterého převod nejde
    spočítat, nesmí ukázat pomlčku „nic“;
  - Můj výdělek se u člověka bez karty musí vykreslit bez chyby.
    Dřív stránka spadla dřív, než se kontrola stihla na cokoli zeptat.
- **Jedna podmínka v databázi nejde shodit a zůstala.** Jde
  o vyřazení smazaných lidí v převodech. Smazanému převod vynuluje už
  výpočet docházky. Podmínka tam zůstává jen proto, aby se převod
  zbytečně nepočítal, a migrace to tak i popisuje. V seznamu rozbití
  není, protože by nic neměřila.
- U tří rozbití databáze spadne dřívější kontrola, než se čekalo.
  Hlídá ale totéž (majitel cizí firmy bez pobočky, majitel bez pobočky
  na seznamu mzdové jen pro pobočku B). Čekaný název jsem proto
  přepsal na ni.

**Snímky** jsou v poznámkách relací ve složce `zaloha-odpis-snimky`
(16 obrázků a měření), s vymyšlenými lidmi a částkami:

- formulář Záloh na šířkách 1280, 1536, 900, 390 a 320 px, v tmavém
  režimu a u člověka bez docházky;
- karta zaměstnance na 1536 a 390 px a v tmavém režimu;
- Výdělky na 1536, 1280, 900 a 390 px a v tmavém režimu.

Proklik ověřil tři věci. Po přepnutí člověka okénko ukáže čísla toho
nového. Po smazání částky varování zmizí a tlačítko je zase
„Vyplatit“. Na kartě okénko zůstane i po změně pobočky. **Snímky
našly jednu chybu, opravenou:** na telefonu se v okénku lámalo
„− 900 Kč“ a „42 h 0 min“ na dva řádky. Teď se částky nelámou
a zalomí se popisek vlevo.

## Co se nepodařilo nebo neověřilo

- **Klikání ve formuláři hlídá jen prohlížeč.** Projekt nemá testy
  s prohlížečem. Výběr člověka, dotaz, okénko a „Vyplatit i tak“ jsem
  proklikal na náhledové stránce s vymyšlenými daty (výsledky výš).
  Test hlídá jen zapojení ve zdrojovém kódu.
- **PGlite neověří RLS ani sloupcové granty.** Rozhoduje workflow
  Databáze proti PostgreSQL 16, který poběží v PR.
- **Rychlost na ostrých datech jsem neměřil**, protože funkce tam ještě
  není. Převod se počítá jen u lidí se zálohou a jen za měsíce od jejich
  první zálohy (dnes od září). Běží souběžně s Výdělky. Po `db push`
  stojí za to podívat se, jestli se Výdělky nenačítají znatelně déle.
- **Náhled jsem nemohl přidat do `.claude/launch.json`.** Ta složka se
  z této relace měnit nesmí. Snímky proto běžely přes náhled PR #202
  (port 3148), kam jsem změny dočasně přenesl a pak vrátil. Kdo chce
  vlastní náhled, přidá do `C:\Users\vladi\.claude\.claude\launch.json`
  konfiguraci `zaloha-odpis` (port 3149):
  `cmd /c "cd /d C:\Users\vladi\foodtab-zaloha-odpis&& set NODE_USE_SYSTEM_CA=1&& node node_modules\next\dist\bin\next dev --webpack -p 3149"`.

## Co zbývá

- Šéfík: „sluč 202“ a „db push 202“, potom Fáze 0 (#203) a její
  `db push`, a teprve pak „sluč 204“ a „db push 204“.
- **Střety při slučování, všude ponechat obě strany:**
  - `docs/hlaseni/otazky.md` s PR #201 (otázka 323).
  - S Fází 0 (#203) seznam testů v `.github/workflows/aplikace.yml`
    (řádek se zálohami) a seznam scénářů v `supabase/tests/run.sh`
    (Fáze 0 přidává `krok111`–`krok119`, tahle větev `krok146`
    a `krok147`). `databaze.yml` a `otazky.md` se s Fází 0 sloučí samy.
    Vyzkoušeno na zkušební kopii, výsledek je v Číslech.
- Po nasazení otevřít Zálohy, vybrat člověka a podívat se, jestli
  okénko sedí s jeho kartou a s Výdělky.
- Otázka 324: čtyři volby, každá jde změnit. Co se změní, je u otázky.
