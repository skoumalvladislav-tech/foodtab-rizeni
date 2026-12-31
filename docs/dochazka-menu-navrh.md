# Docházka: rozdělení na „moje“ a „zaměstnanci“ (návrh, 29. 11. 2026)

Větev `dochazka-menu-rozdeleni` (z `main` 8984750). Otázky k návrhu
jsou v `docs/hlaseni/otazky.md` pod čísly 290–295.

## Stav (29. 11. 2026 večer)

Majitel návrh schválil („ok pravidlo 290 platí, pust fazi 1“; „beru si
zálohy přes foodtab, 292 ano, 293 ano, 294 místo vzkazů, 295 ne“).
Fáze 1 i 2 jsou ve větvi hotové, s testy a schválnými rozbitími.
**Nesloučeno, bez `db push`, nenasazeno.**

| Otázka | Rozhodnutí | Kde |
|---|---|---|
| 290 | náklad na člověka = to větší z vyděláno a záloh | `lib/naklady-lidi.ts`, Výdělky (karta Náklady na lidi), Finance (Náklady práce) |
| 291 | majitel si zálohy přes Foodtab bere → výjimka „ne majitel“ pryč | migrace `20261201110000_zaloha_i_majiteli.sql`, scénář `krok131` |
| 292 | lidé bez domovské pobočky jen v pohledu Celá firma | beze změny (`vydelky_prehled`) |
| 293 | Po lidech s hodinami | migrace `20261201100000_dochazka_po_lidech.sql`, scénář `krok130`; do `db push` seznam bez hodin |
| 294 | Zaměstnanci ve spodní liště MÍSTO Vzkazů (kdo je vidí) | `nabidka.ts`: Zaměstnanci před Vzkazy |
| 295 | „ne“ = záložka Moje zálohy zůstane i u firmy, která zálohy neukazuje | beze změny; jinak by šlo o malou úpravu `zalozky-prava.ts` |

Odchylka od tabulky „Odkazy“ níž: **upozornění „zapomenutý odchod“
vede dál na `/…/dochazka?doplnit=…`.** Dostává ho i sám zaměstnanec,
který docházku ostatních nevidí — odkaz na Zaměstnance by ho poslal
na „nemáte oprávnění“. Moje docházka proto přesměruje na
`/…/dochazka/lide` i s parametry jen toho, kdo docházku lidí vidí
(`lib/dochazka-lide.ts`, `scripts/kiosek.test.mjs`).

## Zadání

- Rozdělit Docházku na **zaměstnance** a na **mě**. U zaměstnanců
  přehled po jednotlivých lidech a jejich docházka, **včetně
  neukončené** (kdo je přihlášený a neodhlásil se). Zvlášť **moje
  vlastní** docházka.
- Oddělit od sebe **výdělky**, **docházku** a **zálohy**, zvlášť pro mě
  a zvlášť pro zaměstnance.
- **Zálohy vedení** (majitele a dalších vedoucích) se počítají do
  celkových nákladů, stejně jako zálohy zaměstnanců.

---

## 1. Jak to vypadá dnes

### Menu

V levém sloupci (modul Provoz) je jedna položka **Docházka**, kterou vidí
každý člen firmy. Uvnitř jsou čtyři záložky:

| Záložka | Adresa | Co ukazuje | Kdo ji vidí |
|---|---|---|---|
| Docházka | `/…/dochazka` | všechno najednou (viz níž) | každý |
| Můj účet | `/…/dochazka/ucet` | můj výdělek a zálohy po dnech, průběžný zůstatek | kdo má zaměstnanecký záznam |
| Výdělky | `/…/dochazka/vydelky` | výdělky lidí po lidech a po dnech | `payroll.read` |
| Zálohy | `/…/dochazka/zalohy` | vydávání záloh, seznam, storno, pozastavení | `advances.manage`, nebo `payroll.read` za firmu |

Pak je ještě **Docházka člověka** (`/…/dochazka/clovek/<id>`, úseky po
dnech s úpravou a stornem). Do menu ani do záložek nepatří; vede se na
ni jen ze jména ve Výdělcích, z bočního panelu živého přehledu
a z Nastavení → Lidé.

### Co je špatně

1. **Záložka Docházka míchá mě a ostatní.** Na jedné stránce (1 934
   řádků kódu) je pod sebou: živý přehled pobočky (kdo je v práci),
   nedokončené příchody lidí, ruční zápis za druhé, *moje* píchačka,
   *můj* výdělek za měsíc, *moje* nejbližší směny a dnešní stav
   pobočky. Kvůli tomu má stránka zvláštní režim „přišel píchnout“, kdy
   po naskenování QR schovává přehled pobočky, aby byla píchačka vidět.
2. **Na celé firmě (`/firma`), kde majitel pracuje nejčastěji, nevidí
   z docházky lidí skoro nic.** Živý přehled je jen na pobočce.
   Nedokončené příchody a „Dnes na pobočce“ potřebují provozní den
   pobočky, a majitel domovskou pobočku obvykle nemá. Na firmě tedy
   nevidí ani to, kdo je právě v práci, ani to, kdo se zapomněl odhlásit.
3. **Neexistuje přehled po lidech.** Docházka člověka existuje, ale
   nevede na ni žádný seznam lidí v Docházce. Na seznam se dá dostat
   přes Výdělky (to chce mzdové právo) nebo přes Nastavení → Lidé.
4. **Moje věci jsou na dvou místech a dvakrát.** Výdělek za měsíc je
   jako dlaždice na Docházce i jako Můj účet. Zálohy k potvrzení jsou
   na Docházce, moje zálohy po dnech na Můj účet.
5. **„Moje“ a „lidí“ se pletou v názvech.** „Výdělky“ a „Zálohy“ jsou
   záložky vedle „Můj účet“, ale znamenají výdělky a zálohy *ostatních*.

### Zálohy v nákladech dnes

| Kde | Co se počítá | Zálohy vedení? |
|---|---|---|
| Finance → Přehled → karta **Náklady práce** (% z tržeb) | součet *vydělaných* hrubých mezd (docházka × sazba) z `vydelky_prehled` | **ne**. Kdo nemá sazbu (typicky majitel a vedení na pevné mzdě), má vyděláno 0 a jeho zálohy se nikam nepočítají |
| Docházka → Výdělky → karta Zálohy | součet všech nestornovaných záloh | ano, ale jen jako zálohy, ne jako náklad |
| Docházka → Výdělky → Po dnech | mzdy a zálohy po dnech, vedle sebe | ano, ale bez součtu nákladů |
| Finance → výsledovka, Náklady podle kategorie, Rozpočty | jen platby z účtů (`transakce`) | ne, zálohy z pokladny tam nejsou vůbec |

U zaměstnance se sazbou je záloha **kus jeho mzdy vyplacený dopředu**.
V „Náklady práce“ už je, protože je ve vydělané mzdě. Díra je jen
u lidí, u kterých Foodtab mzdu nepočítá (bez sazby, nebo bez docházky).
Jejich zálohy jsou jediné peníze, o kterých Foodtab ví, a do nákladů
dnes nejdou.

Ještě jedna věc: **majitel bez domovské pobočky se dnes v nabídce „Komu“
u záloh vůbec nenabízí.** V databázi (`app.patri_k_zaloze`, migrace
20260924120000) je to napsané výslovně: „zálohu si nebere“. Ostatní
vedoucí bez pobočky se nabízejí. Viz otázka 291.

---

## 2. Návrh menu

```
Provoz
  Dnes
  Rozpis směn
  Moje docházka        ← každý (dnešní položka „Docházka“, jen pro mě)
  Zaměstnanci          ← NOVÁ: jen kdo má docházku, mzdy nebo zálohy lidí
  Vzkazy a úkoly
  Receptury
  Rezervace a akce
  …
```

Spodní lišta na telefonu bere první čtyři viditelné položky. Řadový
člověk má dál **Dnes · Směny · Docházka · Vzkazy**; kdo Zaměstnance
vidí, má **Dnes · Směny · Docházka · Zaměstnanci** a Vzkazy pod „Více“
(otázka 294, rozhodnutí „místo vzkazů“).

### Moje docházka: záložky Docházka · Výdělek · Zálohy

| Záložka | Adresa | Co ukazuje |
|---|---|---|
| **Docházka** | `/…/dochazka` (beze změny: na ni vede QR z tabletu) | píchačka nahoře vždycky, stav „jste v práci od … / odpracováno“, **moje neukončené příchody**, moje nejbližší směny, moje docházka za měsíc po dnech (jen hodiny, bez peněz) |
| **Výdělek** | `/…/dochazka/muj-vydelek` (stará `/dochazka/ucet` přesměruje sem) | za měsíc: odpracováno, hrubý výdělek, sazba; pod tím po dnech. Hodiny a peníze, **bez záloh** |
| **Zálohy** | `/…/dochazka/moje-zalohy` | **zálohy k potvrzení** (sem vede upozornění „Máte zálohu k potvrzení“), zálohy za měsíc po dnech, součet a „zbývá k výplatě“, jak to firma nastavila (odečítat / jen ukázat / neukazovat) |

- Vidí je **každý**, kdo je členem firmy. Výdělek a Zálohy jen ten, kdo
  má zaměstnanecký záznam (bez něj není čí výdělek ukázat). Na vlastní
  mzdu se žádné oprávnění nepotřebuje, stejně jako dnes.
- Rozsah firma/pobočka mění jen hlavičku a píchačku. Moje výdělky
  a zálohy jsou vždycky za celou firmu (ze všech poboček), stejně jako
  dnes.
- Dnešní dlaždice výdělku na Docházce a Můj účet se slijí do záložky
  Výdělek. Čísla zůstávají stejná, ze stejných databázových funkcí
  (`muj_vyplatni_prehled`, `muj_pracovni_ucet`).

### Zaměstnanci: záložky Docházka · Výdělky · Zálohy

| Záložka | Adresa | Co ukazuje | Kdo |
|---|---|---|---|
| **Docházka** | `/…/dochazka/lide` (nová) | viz níž | `attendance.read` v rozsahu |
| **Výdělky** | `/…/dochazka/vydelky` (beze změny) | dnešní Výdělky (po lidech, po dnech, předběžně podle rozpisu) **+ nová karta „Náklady na lidi“** (oddíl 3) | `payroll.read` v rozsahu |
| **Zálohy** | `/…/dochazka/zalohy` (beze změny) | dnešní Zálohy: vydat, seznam za měsíc, storno, potvrzení za zaměstnance, pozastavení | `advances.manage` v rozsahu, nebo `payroll.read` za firmu |

Záložka se kreslí jen tomu, kdo na ni má právo. Položka „Zaměstnanci“
v menu se kreslí tomu, kdo má aspoň jedno z těch tří práv. Je to jen
kreslení, ne zámek: každá stránka si přístup ověřuje sama a v databázi
hlídá druhá linie (beze změny).

**Zaměstnanci → Docházka**, na pobočce:

1. **Dnes na pobočce**: dnešní živý přehled (kdo je v práci, kdo ještě
   nepřišel, kdo odešel, nesrovnalosti s rozpisem), boční panel
   člověka, storno píchnutí omylem. Přesune se sem z Moje docházky.
2. **Neukončené**: příchody bez odchodu za posledních 30 dní, u každého
   „Doplnit odchod“ (ruční zápis).
3. **Ruční zápis** za druhé (jen s `attendance.manage`).
4. **Po lidech**: seznam lidí s odkazem na jejich docházku po dnech
   (Docházka člověka, ta už existuje). Hodiny za měsíc u každého
   člověka přibudou ve fázi 2 (otázka 293).

**Zaměstnanci → Docházka**, na celé firmě (to dnes chybí úplně):

1. **Teď v práci**: kdo má otevřený příchod v dnešním provozním dni své
   pobočky, za všechny pobočky, s pobočkou a časem příchodu.
2. **Neukončené**: totéž co na pobočce, za všechny pobočky. „Doplnit
   odchod“ vede na pobočku záznamu, protože docházka se zapisuje na
   místo.
3. **Po lidech**: jako na pobočce.

Obojí dává databázová funkce `nedokoncena_dochazka`, kterou už máme
(Dnes ji používá). Řádky filtruje podle `attendance.read` na pobočce
záznamu. Na firmě se stránka otevře s `attendance.read` za firmu.
Vedoucí s právem jen na jednu pobočku dostane odkaz na svou pobočku,
ne „nemáte přístup“.

**Docházka člověka** (`/…/dochazka/clovek/<id>`) zůstává, jak je. Patří
pod Zaměstnance (v menu se zvýrazní Zaměstnanci) a odkaz zpět vede na
Zaměstnanci → Docházka.

### Odkazy, které se musí přesměrovat

| Odkud | Dnes vede na | Nově |
|---|---|---|
| QR z tabletu | `/<pobočka>/dochazka?kod=…` | beze změny (Moje docházka, píchačka) |
| Upozornění „zapomenutý odchod“ | `/<pobočka>/dochazka?doplnit=…&den=…` | beze změny; Moje docházka přesměruje na `/<pobočka>/dochazka/lide?doplnit=…&den=…` jen toho, kdo docházku lidí vidí (viz Stav nahoře) |
| Rozpis směn → panel směny | `/…/dochazka?osoba=…` | `/…/dochazka/lide?osoba=…` |
| Dnes → „Zkontrolovat docházku“ | `/…/dochazka` | vedení `/…/dochazka/lide`, ostatní `/…/dochazka` |
| Upozornění „záloha vyplacena“ | `/…/dochazka` | `/…/dochazka/moje-zalohy` |
| Upozornění „záloha potvrzena“ | `/…/dochazka/zalohy` | beze změny |
| Stará záložka Můj účet | `/…/dochazka/ucet` | přesměrování na `/…/dochazka/muj-vydelek` |

Push zprávy, které už odešly, mají starou adresu. `/dochazka`
s parametrem `doplnit`, `osoba` nebo `storno` proto přesměruje na
Zaměstnance a parametry nechá — ale jen toho, kdo docházku lidí vidí.
Výsledek píchnutí (`?chyba=…&text=…`) zůstane u píchačky.
Upozornění v aplikaci (zvoneček) si adresu skládají při zobrazení,
takže se opraví samy.

---

## 3. Zálohy vedení v celkových nákladech

### Pravidlo (otázka 290, schváleno 29. 11.)

> **Náklad na člověka za měsíc = to větší z dvou čísel: kolik podle
> docházky vydělal (hrubě), nebo kolik si za ten měsíc vybral na
> zálohách.**

| Kdo | Vyděláno | Zálohy | Náklad | Proč |
|---|---|---|---|---|
| číšník se sazbou | 24 000 Kč | 6 000 Kč | **24 000 Kč** | záloha je kus těch 24 000, nesmí se počítat dvakrát |
| majitel bez sazby, nepíchá | 0 Kč | 15 000 Kč | **15 000 Kč** | Foodtab o jiných penězích neví |
| vedoucí se sazbou, nepíchá | 0 Kč | 10 000 Kč | **10 000 Kč** | dtto |
| brigádník, vybral víc, než vydělal | 3 000 Kč | 5 000 Kč | **5 000 Kč** | odešlo 5 000; přeplatek ukazují Výdělky zvlášť jako dnes |

Pravidlo je stejné pro všechny, takže **není potřeba nikde označovat,
kdo je „vedení“**. Vedení se do nákladů dostane samo, kdykoli si vybere
zálohu.

Slabé místo: když si někdo vybere víc, než vydělal, a přeplatek se mu
strhne příští měsíc, náklad za oba měsíce dohromady vyjde vyšší
o přeplatek. U orientačního čísla na Přehledu je to podle mě přijatelné.
Alternativa je v otázce 290.

### Kde se to projeví

1. **Finance → Přehled → Náklady práce**: místo „součet vydělaných
   mezd“ součet nákladů na lidi podle pravidla výš. Popisek pod kartou
   to řekne: „mzdy podle docházky, u lidí bez sazby jejich zálohy“.
2. **Zaměstnanci → Výdělky**: nová karta **Náklady na lidi** se stejným
   číslem za vybraný měsíc a rozsah. Majitel tak vidí totéž číslo na
   obou místech.

Obojí se spočítá v aplikaci z čísel, která databáze už vrací
(`vydelky_prehled` má u každého člověka `vydelano_haleru`
i `zalohy_haleru`, zálohy ze všech poboček včetně nepotvrzených).
Pravidlo bude v jedné funkci v `lib/` s testem a schválným rozbitím,
ať se Finance a Výdělky nerozejdou.

### Co se schválně nemění

- **Výsledovka, Náklady podle kategorie a Rozpočty** (platby z účtů).
  Na kategorie nákladů a přehledy Financí právě sahá rozpracovaná
  Finance Fáze 0 (krok 5, číselník kategorií). Zálohy z pokladny tam
  přidávat teď by se s ní srazilo. Prověřeno 29. 11.: větve
  `finance-faze0`, `-k4`, `-k5678`, `-k9` mění v `lib/finance-kpi.ts`
  jen účty poboček a ve `finance/page.tsx` hlášky o účtech a odkaz na
  kategorie. Funkci se součtem mezd ani kartu Náklady práce
  nemění. Otevřené PR (#183, #180, #153, #152, #133, #2) na Docházku
  ani na náklady nesahají.
- **Na pobočce** se lidé počítají podle domovské pobočky, jako dnes
  (`vydelky_prehled`). Majitel a vedení bez domovské pobočky jsou
  v nákladech jen v pohledu **Celá firma** (otázka 292).
- **Výdělky → Po dnech** zůstávají, jak jsou (mzdy a zálohy vedle
  sebe). Pravidlo „to větší“ platí za měsíc, ne za den.

---

## 4. Co se změní v databázi a co jen v aplikaci

### Fáze 1: jen aplikace (bez migrace, bez `db push`) — HOTOVO ve větvi

1. Menu: Moje docházka + Zaměstnanci (`app/[rozsah]/nabidka.ts`).
2. Záložky ve dvou sadách (`dochazka/zalozky.tsx`,
   `dochazka/zalozky-prava.ts`).
3. Rozdělení stránky Docházka: Moje docházka (`/dochazka`)
   a Zaměstnanci → Docházka (`/dochazka/lide`, nová). Na firmě „Teď
   v práci“ a „Neukončené“ z `nedokoncena_dochazka`.
4. Můj výdělek (`/dochazka/muj-vydelek`) a Moje zálohy
   (`/dochazka/moje-zalohy`) z dnešní dlaždice a Můj účet;
   přesměrování `/dochazka/ucet`.
5. Pravidlo nákladu v `lib/` + karta Náklady na lidi ve Výdělcích +
   Náklady práce ve Financích (jen funkce se součtem mezd
   v `lib/finance-kpi.ts` a popisek karty).
6. Odkazy a přesměrování z tabulky v oddílu 2.
7. Testy: `scripts/vydelky.test.mjs` (záložky, stránky), `zalohy.test.mjs`
   (místo záloh k potvrzení), `nabidka.test.mjs` (nová položka, pořadí
   lišty), `ucet.test.mjs` (Výdělek a Zálohy jako dvě stránky),
   `kiosek.test.mjs` (Moje docházka), `dochazka-cloveka.test.mjs`
   (odkaz zpět), `upozorneni.test.mjs` (adresy upozornění) a nový
   `dochazka-lide.test.mjs` (staré odkazy, v práci / neukončené podle
   dne pobočky, pravidlo nákladů, vykreslení Po lidech). Ke každé nové
   kontrole schválné rozbití.

   Zálohy k potvrzení jsou jen v Moje docházka → Zálohy; funkce
   `mistoZaloh` (o místě karty na staré Docházce) je pryč.

### Fáze 2: s migrací (`db push` jen na výslovný pokyn) — HOTOVO ve větvi, NENASAZENO

8. **Po lidech s hodinami za měsíc** (otázka 293): nová funkce
   `public.dochazka_po_lidech(firma, pobočka, měsíc)` → u každého
   člověka odpracováno, počet dní, neukončené, je-li teď v práci.
   Musí být v databázi: seznam lidí s `attendance.read` (bez
   `shifts.read`) z tabulky zaměstnanců přímo nepřečteš, a hodiny se
   mají počítat stejně jako v Docházce člověka a ve mzdě
   (`app.useky_dochazky`), ne druhou kopií v aplikaci. Úseky jen
   z poboček, na které volající `attendance.read` má. Scénář v PGlite,
   zkouška pod omezenou rolí a schválná rozbití. Do nasazení se
   seznam lidí ukáže bez hodin (obrazovka nenasazenou funkci promine).
9. **Majitel jako příjemce zálohy** (otázka 291), jen pokud si majitel
   zálohy přes Foodtab bere a nemá domovskou pobočku ani směnu:
   z `app.patri_k_zaloze` vypustit výjimku „ne majitel“. Majitel to
   potvrdil („beru si zálohy přes foodtab“): bez domovské pobočky se
   teď nabízí každý, majitel taky (`or e.branch_id is null`).

---

## 5. Co tím nevznikne

- Žádná nová práva ani zařazení: všechno stojí na dnešních
  `attendance.read`, `attendance.manage`, `payroll.read`,
  `advances.manage`.
- Docházka, mzdy ani zálohy nejdou do AI (pravidlo 8), beze změny.
- Výpočet mezd (`app.earnings`, `app.worked_minutes`) se nemění.
