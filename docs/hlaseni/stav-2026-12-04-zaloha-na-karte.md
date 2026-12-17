# Stav k 4. 12. 2026 — záloha na kartě zaměstnance

Větev `zaloha-na-karte` (worktree `foodtab-zaloha-karta`, z `main`
8ae6046), otázka 322 v `docs/hlaseni/otazky.md`. Rozpracováno 3.–4. 12.
Kontroly jsem dokončil 8. 12., protože práci mezitím dvakrát přerušil
restart počítače.

Zadání Šéfíka 3. 12. 2026: „přidej na kartu zaměstnance možnost vyplatit
zálohu. možnost přidej jen pro majitele/ku. dále do tohoto okna stejné
okénko vyplaceno na záloháh.“

## Nejdřív to podstatné

- **Nesloučeno, nenasazeno.** PR čeká na „sluč N“. Migrace
  `20261209100000_zaloha_z_karty.sql` čeká na „db push N“.
- Po sloučení a před `db push` se na kartě ukáže jen okénko. Tlačítko
  „Vyplatit zálohu“ se objeví až po `db push`.
- **Obrazovka Zálohy se nemění**, ani kdo na ní smí vyplácet (otázka 322).
- Do ostré databáze se nic nezapisovalo, ani zkušební záloha.

## Co je hotové

Docházka → Zaměstnanci → člověk:

| Co | Potřebuje `db push` |
|---|---|
| Okénko **„Vyplaceno na zálohách“** vedle Vyděláno: částka za zobrazený měsíc, počet záloh a kolik jich čeká na potvrzení | ne |
| Tlačítko **„Vyplatit zálohu“** jen pro majitele. Člověk je daný, předvyplní se zobrazený měsíc a pobočka, zadá se jen částka | ano |
| Okénko i tlačítko jsou vidět i v měsíci, kde člověk ještě žádnou docházku nemá | jako výš |

**Proč tohle okénko.** Na obrazovce Zálohy žádná karta s názvem
„Vyplaceno“ není, jen věta „3 zálohy za prosinec v součtu …“. Zadání jsem
proto přečetl jako stejné okénko, jako jsou vedle (Odpracováno, Vyděláno),
s názvem „Vyplaceno na zálohách“.

**Odkud jsou čísla.** Částku dává databáze funkcí `mzdova_karta`. Tutéž
částku odečítá řádek „Na výplatu po zálohách“ na téže kartě, takže se
nemůžou rozejít. Počet záloh je ze stejného výpisu a stejného výpočtu,
jaký používá obrazovka Zálohy (`zalohyZaMesic` v `lib/zalohy-mesic.ts`).
Záloha vyplacená 2. prosince za listopad je v listopadu, stornovaná se
nepočítá.

## Kdo smí vyplatit

Ptají se tři místa a každé samo:

1. **Stránka** se na nabídku vyplacení ptá jen za majitele.
2. **Server** při odeslání formuláře odmítne každého, kdo není majitel.
3. **Databáze**: nová funkce `vyplatit_zalohu_z_karty` pustí jen majitele
   a teprve pak zavolá stávající výplatu. Platí tak všechna její pravidla:
   pozastavené zálohy, komu jde na pobočce vyplatit, ochrana proti dvojímu
   zápisu, upozornění příjemci i záznam v historii.

## Oprava, která přišla cestou

Na obrazovce **Zálohy** se po chybě v částce (třeba překlep) tiše vrátil
výběr „Patří k měsíci“ na měsíc výplaty a „Komu“ se vyprázdnilo. Kdo
pak jen opravil částku, zapsal zálohu k jinému měsíci, než jaký vybral.
Formulář je společný, proto je to opravené na obou místech.

Ověřeno proklikem v prohlížeči. S opravou zůstane po chybě vybraný
člověk, pobočka i listopad. Bez opravy (dočasně vyndaná) se výběr vrátil
na první pobočku a prosinec a v Zálohách se vyprázdnilo „Komu“.

## Čísla — a z čeho jsou

- **Testy aplikace:** prošlo všech 114 souborů ze seznamu CI
  (`.github/workflows/aplikace.yml`), včetně nového
  `scripts/zaloha-karta.test.mjs` (58 kontrol). Další testy, na které
  práce sahá: zalohy 138, zalohy-mesic 95, dochazka-cloveka 239,
  mzdova-karta 107, vydelky 143 a ucet 179. Čísla jsou počty řádků „OK“
  ve výstupu.
- **Kontrola typů** (`tsc --noEmit`) je čistá.
- **Databáze, PGlite:** celý řetěz scénářů dal 4 965 kontrol, z toho
  nový `krok146` 34. Spadl jediný scénář, `krok101`, na známé vadě
  spouštěče PGlite, a stejně padá i na `main`.
  **PGlite neověří RLS ani sloupcové granty. Rozhoduje workflow
  Databáze proti PostgreSQL 16, který poběží v PR.** Do něj jsem
  doplnil hlídání závěrečné hlášky kroku 146, bez které by scénář mohl
  v CI tiše přestat běžet.
- **Schválná rozbití databáze: 29.** Každé běželo v čisté databázi
  a každé shodilo jmenovanou kontrolu. Migrace se vracela z paměti
  a po běhu se porovnala s gitem. Mezi nimi:
  - brána „jen majitel“ dvěma způsoby: vyndaná a zaměněná za právo na
    zálohy, v nabídce i ve výplatě;
  - majitel jiné firmy;
  - majitel s členstvím jen na jedné pobočce;
  - pobočka, měsíc a klíč proti dvojímu zápisu;
  - granty pro anonyma a „definer“;
  - součet v okénku.
- **Jedno rozbití vyřazené, s vysvětlením.** Filtr „jen pobočky této
  firmy“ (`b.tenant_id`) v nabídce je zdvojený: pobočku cizí firmy
  vyřadí i společné pravidlo „patří k záloze“. Proto ho rozbití nemůže
  shodit. Filtr zůstává kvůli rychlosti, protože bez něj by funkce
  procházela pobočky všech firem. Stojí to i v migraci.
- **Kontrola „firma bez modulu se zálohami“ nahrazená.** Zálohy jsou
  v základním modulu a ten databáze vypnout nedovolí. Kontrola tedy
  měřila stav, který nastat nemůže. Místo ní se měří majitel s členstvím
  jen na jedné pobočce: nabídka mu ukáže jen tu pobočku, protože na jiné
  by výplatu databáze odmítla.
- **Schválná rozbití aplikace: 40 + 4 smluvní.** Smluvní hlídají názvy
  parametrů a sloupců mezi aplikací a migrací. Každé shodilo jmenovanou
  kontrolu.
- **Snímky obrazovky:** jen ukázková data na náhledové stránce, žádní
  skuteční lidé. Prošly tyto šířky a stavy:
  - počítač 1536 a 1280 px, tablet 900 px, telefon 390 a 320 px,
    tmavý režim;
  - kdo není majitel, měsíc bez docházky, pozastavené zálohy.

  Nic nepřetéká přes okraj a žádná karta se neořezává. Okénko je pátá
  karta vedle Vyděláno. Na telefonu jsou karty pod sebou a tlačítko má
  plnou šířku.

## Co zbývá

- Šéfík: „sluč N“, potom „db push N“.
- Po nasazení vyzkoušet pod vlastním účtem: otevřít kartu člověka
  a podívat se, že okénko sedí se Zálohami.
- Otázka 322: má „jen majitel“ platit i na obrazovce Zálohy?
