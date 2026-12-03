# Stav k 30. 11. 2026 — změna rezervace z Choice: úkol pro obsluhu u tabletu

## Nejdřív to podstatné

- **Zadání:** „když něco změním v naší apce u rezervace, ať se to
  propíše do Choice“. **To nejde:** Choice přes své rozhraní dovolí jen
  potvrdit a zrušit, změnit rezervaci ne. Proto jinak:
  > **ROZHODNUTÍ ŠÉFÍKA (30. 11.):** „dát notifikaci obsluze, která je
  > v práci na pobočce, aby udělal změnu na tabletu v Choice“ — a „při
  > rozkliknutí notifikace otevřít apku, kde bude vidět zpráva se
  > změnou, která se má udělat“.
- **Jak to funguje:** v detailu rezervace z Choice je **„Změnit
  v Choice“**. Co se vyplní, Foodtab **nepřepíše u sebe** (čeká na
  Choice), ale pošle jako úkol každému, kdo má nové právo **„Dostávat
  úkoly změnit rezervaci v Choice“** a je na té pobočce **píchnutý**.
  Když nikdo v práci není, dostane úkol první, kdo si píchne příchod.
  Klepnutí na upozornění (zvoneček i telefon) otevře stránku s číslem
  rezervace v Choice, jménem, kdy, kolik a tabulkou **„v Choice teď →
  změnit na“**. Úkol se uzavře **sám**, až Foodtab v Choice uvidí, že
  to sedí, nebo tlačítkem **„Hotovo v Choice“**.
- **Sloučeno a nasazeno 30. 11.** PR #186
  (https://github.com/skoumalvladislav-tech/foodtab-rizeni/pull/186)
  je v `main` jako `a10ccf1`, migrace
  `20261202100000_rezervace_zmeny_zdroje.sql` je v `foodtab-test`
  (`db push`, výpis a ověření dole v „Nasazení“).
  > **ROZHODNUTÍ ŠÉFÍKA (30. 11.):** „oprav i krok 64“, „mergni pr do
  > main“, „db push“.
- **CI na `main` (`a10ccf1`) zelené:** Databáze proti PostgreSQL
  (běh 46483494954) i Aplikace. Databáze předtím na PR padala na
  `krok64` — padal i na čistém `main`, příčinou nebyla tahle změna,
  ale pevná data ve scénáři. Opravený je v téhle větvi (viz Čísla).
- **Právo je zaškrtnuté a funkce běží** (30. 11. večer): zařazení
  **Číšník/servírka** a **Majitel/ka** — 8 lidí, 7 z nich s účtem.
  **Obsluha brig.** ho nemá. Podrobnosti v oddílu „Zaškrtnuté právo“
  dole.

## Co je hotové

| co | commit | nasazeno |
|---|---|---|
| Databáze: tabulka změn, komu doručit, spoušť po příchodu, samo uzavření po načtení z Choice, nové právo; scénář `krok140` | `53f55aa` | `db push` 30. 11. |
| Aplikace: formulář a rámeček v detailu, stránka úkolu, odkaz ze zvonečku i z push, service worker, nové právo v `lib/authz.ts` a `krok3`, testy | `2a39bb4` | Vercel z `main` (`a10ccf1`) |
| Dokumentace (`docs/rezervace-choice.md`), otázky 296–297, tohle hlášení | `0448980` | — |
| Test `svatky`: podstrčené akce znají nové funkce | `475324c` | — |
| Scénář `krok64` (rozpis směn): okno si vybírá sám, ne pevná data | `eb236f9` | — (jen test) |
| Sloučení PR #186 do `main` | `a10ccf1` | — |

## Čísla — a z čeho jsou

- **Scénář `krok140`: 93 kontrol, PGlite** (běh `etapa0` + `krok140`,
  dohromady 132). PGlite běží jako superuživatel — **neověří RLS ani
  granty**.
- **Workflow Databáze proti PostgreSQL (běh 46474342151, PR #186):
  `krok140` i `krok3` (katalog oprávnění s novým právem) prošly.**
  Spadl jediný scénář, `krok64` — viz další bod.
- **Celá řada scénářů v PGlite před opravou `krok64`: 4 661 kontrol,
  126 scénářů, 2 spadly** — `krok64` a `krok101`. Ani jeden nezpůsobila
  tahle změna (`krok64` padal stejně na čistém `main`, 2 410 kontrol
  v řadě po `krok64` na obou).
- **`krok64` — příčina zjištěná a opravená.** Scénář měl napevno data
  1.–20. 12. 2026 a vydával rozpis Perly za 1.–8. 12. Jenže `krok39`
  zakládá na Perle dvě směny vedoucí Kláry na „zítra“ a od 30. 11. do
  7. 12. to zítra padá právě do toho okna. Rozpis pak ohlásil dvě
  zprávy (Petra + Klára) místo jedné. Do 29. 11. to vycházelo, proto
  `main` včera prošel. Zjištěno výpisem směn v okně po `krok63`, ne
  odhadem. Je to potřetí táž třída „pevné datum v posuvném okně“
  z CLAUDE.md (po `krok5` a `krok23`). A měl ještě druhou časovanou
  nástrahu: `moje_smeny_k_potvrzeni` vidí jen 14 dní zpátky, takže by
  po 3. 1. 2027 spadl znovu, jinde.
  **Oprava:** scénář si okno vybírá sám, začíná týden za poslední
  směnou, kterou na Perle kdokoli má (nejdřív týden po dnešním
  provozním dni). Všech 32 pevných dat je nahrazeno odvozenými, se
  stejnými rozestupy. Dvě nové kontroly v oddílu 0: okno je prázdné
  a je v budoucnu — kdyby se tam zase něco cizího dostalo, spadne to
  na přípravě, ne o kus dál jako „chyba vydávání“. Platí to v kteroukoli
  hodinu i den, protože okno je vždycky za vším, co tam leží.
  Aplikace ani databáze se neměnila, jen scénář.
- **Celá řada v PGlite po opravě: 4 731 kontrol, 126 scénářů, spadl
  jen `krok101`** — místní běh nepřečte hodnotu v uvozovkách
  (`invalid input syntax for type uuid`), proti PostgreSQL v CI prošel.
  `krok64` 75 kontrol (z toho 2 nové), i samostatně (`etapa0` +
  `krok40` + `krok64`). Proti PostgreSQL rozhodne nový běh CI.
- **Schválná rozbití `krok64`: 3, všechna chycena** na kontrole, na
  kterou mířila: původní pevné 1. 12. a „zítra bez ohledu na cizí
  směny“ spadly na „okno je prázdné“, okno v roce 2020 na „je
  v budoucnu“. Dvě rozbití na první kontrolu proto, že první je
  dnešní skutečný stav a druhé ukazuje, že nestačí jen „od zítřka“ —
  musí se brát ohled na cizí směny.
- **Aplikační testy (Node, bez databáze):** `upozorneni` 255 (z toho
  27 nových v oddílu „Změna v Choice“), `rezervace-zmena` 55 (nový
  soubor), `rezervace` 391 (z toho 5 nových a 2 nové akce v kontrole
  „přístup dřív než databáze“), `rezervace-pobocky` 142,
  `rezervace-choice` 553, `nabidka` 239, `svatky` 90. Všechny prošly
  místně. `tsc` a `eslint` čisté. **V CI napoprvé „Prošlo 106 ze 107,
  spadlo: svatky“** — opraveno, viz „Na co jsem narazil“.
- **Schválná rozbití: 34 v aplikačních testech, všechna chycena** a
  každé na té kontrole, na kterou mířilo: 16 u upozornění a push
  (jméno hosta v nadpisu, podvržená adresa, push na úvod, service
  worker bez přesměrování, priorita v migraci, jméno v těle
  upozornění…), 11 u výpočtů stránky (skrytý kontakt jako prázdný,
  předvyplnění, které by smazalo telefon, pořadí řádků…), 7 u přístupu
  a vzhledu (bez vstupní kontroly, bez ověření pobočky změny, odvolat
  smí obsluha, dotaz na šířku jinde). U `krok140` jsem rozbíjel při
  psaní — tím se mimo jiné ukázalo, že pravidlo „den už proběhl“ bylo
  na dvou místech a jedno z nich kontrola nemohla chytit; teď je na
  jednom.

## Co čeká na Šéfíka

Nic. Otázky 296 a 297 jsou rozhodnuté:

> **ROZHODNUTÍ ŠÉFÍKA (1. 12.): „296 a 297 ano."** Zůstává, jak je.
> 296 — kdo má nové právo, vidí na stránce úkolu i telefon a e-mail
> hosta, když se mění; právo není „citlivé“. 297 — úkol k rezervaci,
> jejíž den už proběhl, se nikomu nepošle, a ten, který už odešel,
> zůstane otevřený, dokud ho někdo nepotvrdí nebo neodvolá. Kód ani
> databáze se tím nemění.

Sloučení, CI na `main`, `db push` i zaškrtnutí práva jsou hotové (viz
„Nasazení“ a „Zaškrtnuté právo“).

## Otázky

Dvě nové, 296 a 297, v `docs/hlaseni/otazky.md`. U obou jsem vybral
opatrnější variantu a napsal, co se změní, když to má být jinak.
Šéfík 1. 12. obě potvrdil, jak jsou („296 a 297 ano“).

## Na co jsem narazil a nešlo to

- **Zapsat změnu do Choice nejde vůbec** — rozhraní Choice to nemá.
  Proto celé řešení přes obsluhu. Kdyby Choice jednou změnu přidal,
  stačí na místě „pošli obsluze“ volat Choice; tabulka změn i stránka
  zůstanou.
- **Nové právo jsem zapomněl dát do seznamu v aplikaci**
  (`lib/authz.ts`) a do kontroly katalogu (`krok3`). Projekt výslovně
  říká, že musí být na obou místech. Přišel jsem na to až při úpravě
  aplikace, ne v databázovém scénáři — ten jsem pouštěl jen s
  `etapa0`. Opraveno v `2a39bb4`.
- **Aplikační změny shodily tři existující testy**, které jsem nejdřív
  nepustil: `rezervace` (Hotovo/Odvolat nešly přes vstupní kontrolu
  aplikace — byla tam jen databáze, tedy jedna linie místo dvou; a
  kontrola vzhledu neznala nový dotaz na šířku), `rezervace-pobocky`
  a `rezervace-choice` (podstrčené moduly neznaly nové funkce).
  První jsem opravil v kódu, ne v testu: stránka úkolu i Hotovo/Odvolat
  mají teď vlastní vstupní kontrolu (obsluha rezervace vidět nemusí)
  a právo se ověřuje na pobočce změny, ne podle adresy. V testu
  `rezervace` jsem jen připustil tuhle druhou vstupní funkci.
- **Čtvrtý takový test jsem přehlédl: `svatky`.** Taky vykresluje detail
  rezervace a podstrkuje mu `./akce` s pevným seznamem funkcí — novou
  `uzavritZmenuVeZdroji` neznal a spadl hned při načtení. Místně jsem ho
  předtím nepustil, chytilo to až CI po pushi. Oprava je jen v testu
  (doplněné dvě funkce do podstrčeného modulu), aplikace se neměnila.
  Poučení: po přidání funkce do `akce.ts` hledat všechna místa, kde se
  `./akce` podstrkuje (`grep "ulozitRezervaci = a" scripts/`), ne jen
  testy rezervací.
- **Obrazovku jsem neviděl vykreslenou v prohlížeči — ani po
  nasazení.** Ověřeno je jen to, co ověří testy (texty, odkazy, push,
  výpočty, přístup podle zdrojáku, vykreslení detailu bez změny),
  a čtecí dotaz nad nasazenou databází. První skutečná změna v provozu
  bude zároveň první, kterou kdo uvidí na obrazovce.
- **Konektor Supabase na ověřovací dotaz neměl oprávnění**
  („You do not have permission to perform this action“). Ověření jsem
  proto pustil přes Supabase CLI (`db query --linked`), stejnou cestou,
  jakou šel `db push`.
- **`krok64` padal i na `main`** (viz Čísla). Nejdřív jsem ho jen
  nahlásil jako cizí práci, na pokyn Šéfíka jsem ho pak opravil tady.
  Můj první odhad příčiny („směny, které dřívější scénáře zakládají
  ode dneška“) byl správně jen napůl — teprve výpis ukázal, že jde
  konkrétně o dvě „zítřejší“ směny z `krok39`, a přitom vyšla najevo
  i druhá nástraha (14 dní v `moje_smeny_k_potvrzeni`).
- **Dočasný soubor `supabase/tests/zz_diag64.sql`** (výpis směn v okně
  při hledání příčiny) jsem nedokázal smazat — smazání mi oprávnění
  nepovolilo. Není v žádném commitu ani v `run.sh`, nic nespouští;
  stačí ho ručně smazat.
- **Push po příchodu může přijít až za 15 minut.** Kdo je v práci, když
  se změna pošle, dostane push hned. Kdo si píchne až potom, má úkol
  ve zvonečku hned, ale push odešle až pravidelná úloha. Spoušť
  v databázi push poslat neumí.

## Kde jsem skončil a co zbývá

Krok je celý a nasazený: databáze, aplikace, testy, dokumentace,
sloučení do `main` (`a10ccf1`), CI na `main` zelené včetně opraveného
`krok64`, `db push` do `foodtab-test`, právo zaškrtnuté, otázky 296–297
rozhodnuté (1. 12., zůstává, jak je). Nezbývá nic.

## Nasazení (30. 11. 2026)

Na pokyn Šéfíka („db push“), podle kontrolního seznamu `nasazeni`:

1. **CI na `main` (`a10ccf1`):** Databáze `success` (běh 46483494954),
   Aplikace `success` (46483494820), Migrace jen přibývají `success`.
   Vercel: „Deployment has completed“.
2. **Napojený projekt:** `supabase/.temp/linked-project.json` →
   `spekntcsuroqhehmjssv` / `foodtab-test`. Sedí.
3. **Odkud:** z čisté kopie `main` na `a10ccf1` (dočasný worktree),
   ne z hlavní složky — ta byla na cizí větvi
   `komunikace-hlasove-zpravy` s rozdělanou prací jiné relace.
4. **`migration list --linked` před nasazením:** všechny migrace až po
   `20261201110000` místně i v databázi, jediná nenasazená
   `20261202100000`. Žádná migrace jen v databázi. Na pořadí tedy
   nezáleželo.
5. **Riziko pro provoz** jsem prošel v migraci před spuštěním: na
   existující tabulky sahají jen dvě spouště — po příchodu
   (`attendance_events`) a po načtení z Choice (`rezervace`, odložená
   na konec transakce). Obě mají vlastní `exception when others` →
   jen varování, takže píchnutí ani načítání z Choice nezastaví.
   Jinak jen nová tabulka, jedno právo a funkce.
6. **`db push` doslovně:**
   ```
   Do you want to push these migrations to the remote database?
    • 20261202100000_rezervace_zmeny_zdroje.sql
    [Y/n] y
   Applying migration 20261202100000_rezervace_zmeny_zdroje.sql...
   {"upToDate":false,"dryRun":false,"migrations":["20261202100000_rezervace_zmeny_zdroje.sql"],"seeds":[],"roles":[],"message":"Finished supabase db push."}
   ```
7. **Ověření čtecím dotazem nad `foodtab-test`** (ne jen „Finished“):

   | co | výsledek |
   |---|---|
   | migrace v historii | zapsaná (1) |
   | `rezervace_zmeny_zdroje` — RLS | zapnutá, 0 politik (přístup jen přes funkce) |
   | granty pro `anon` a `authenticated` | žádné — ani `truncate` |
   | řádků v tabulce | 0 |
   | právo `rezervace.zmeny_zdroje` | existuje, modul `provoz`, citlivé = ne (otázka 296) |
   | zařazení s tímhle právem | 0 (hned po nasazení; zaškrtnuté později, viz níž) |
   | spouště | všechny tři zapnuté (`po_prichodu` na `attendance_events`, `po_nacteni` na `rezervace`, `hlida` na nové tabulce) |
   | funkce `rezervace_zmen*` | 15; žádná z `app.*` nejde zavolat jako `anon` ani `authenticated` |

   Předpověď byla: nová prázdná tabulka za dvěma liniemi, právo bez
   zařazení, zapnuté spouště. Sedí bez rozdílu.

## Zaškrtnuté právo (30. 11. 2026, 19:52)

> **ROZHODNUTÍ ŠÉFÍKA (30. 11.):** „zaškrtni právo obsluze na
> pobočkách“ — z nabídnutých zařazení „Jen Číšník/servírka“, cestou
> „Obrazovka v prohlížeči“; pak „přidej i majitele“. Obsluha brig.
> právo nedostala — kontakt hosta (otázka 296) tak brigádníci
> neuvidí, a když jsou na směně sami, úkol počká na prvního z obou
> zařazení, kdo si píchne.

- **Jak:** na obrazovce Nastavení → Zařazení
  (`foodtab-rizeni.vercel.app/firma/nastaveni/role`) v prohlížeči
  Šéfíka, přihlášeného jeho účtem — tedy přes kontrolu v aplikaci
  (`settings.manage`) i RLS, ne přímým zápisem do databáze. Každé
  zařazení se ukládalo zvlášť a před uložením jsem na snímku ověřil,
  že se v oddílu nezměnilo nic jiného.
- **Co obrazovka hlásila:** „Číšník/servírka uloženo — přidáno 1“
  a „Majitel/ka uloženo — přidáno 1“, obojí s odebráno 0.
- **Ověření čtecím dotazem nad `foodtab-test`:**

  | co | výsledek |
  |---|---|
  | zařazení s právem | Číšník/servírka, Majitel/ka |
  | lidí s tím zařazením | 8, z toho 7 s účtem |
  | pobočky | Bernard Bar Tábor, Restaurace Černá Perla |
  | audit | 2× `opravneni_zarazeni.insert`, `actor_type = user`, jméno u záznamu je |

- **Majitel/ka:** oba lidé s tímhle zařazením nemají v záznamu
  pobočku. Úkol dostanou na pobočce, kde mají píchnutý příchod.
