# Stav k 16.–31. 12. 2026 — Finance Fáze 0: kroky 4–9 hotové, sloučené, zkontrolované a v nesloučeném PR

Navazuje na `stav-2026-11-26-finance-faze0.md`. Kroky 0–3 (včetně dodatku 3d) jsou popsané v hlášeních
z 23.–26. 11. Tohle hlášení pokrývá kroky 4–9, jejich sloučení, sloučení s `main`, kontrolu sloučeného celku
a opravy po ní. Doplněno 26. 12. o vlastní rozbití kroků 5–8 a doplněné kontroly, 31. 12. o celý seznam
před `db push`, o postup, když `db push` spadne uprostřed, a o test souběhu dvou spojení a dvě drobnosti
z kontroly opravy (oddíl „Doplnění 31. 12.").

## Nejdřív to podstatné

- **Všechny kroky zadání (0–9) jsou hotové a sloučené do větve `finance-faze0`.** Větev je pushnutá a
  otevřel jsem k ní PR do `main` [skoumalvladislav-tech/foodtab-rizeni#203](https://github.com/skoumalvladislav-tech/foodtab-rizeni/pull/203). **PR jsem nesloučil.** **CI na něm prošlo
  celé (5 z 5)**, včetně workflow Databáze proti opravdovému PostgreSQL 16: všechny scénáře od `krok99` do
  `krok119` doběhly, tedy i kontroly RLS a sloupcových grantů, které PGlite neumí.
- **Nic není nasazené.** `db push` neproběhl ani nasucho. Do ostré databáze jsem od 26. 11. nic
  nezapsal, jen jsem z ní četl.
- **Devět migrací Fáze 0 má nová razítka**, `20261210100000` až `20261210180000`. Jsou tedy za posledním
  razítkem `main` (`20261208100000`) i za PR #202 (`20261209100000`). Kdyby do `main` před nasazením
  přibyla migrace s razítkem od `20261210…` výš, musí se Finance přerazítkovat znovu. `main` se do 16. 12.
  nezměnil.
- **Nezávislá kontrola sloučeného celku našla tři skutečné chyby. Všechny jsou opravené (`b3f7a78`).**
  Nejzávažnější: přihlášený člověk mohl faktuře zapsat vymyšlený stav (třeba „Schváleno") a přehledy by ji
  počítaly jako schválený náklad, i když ji nikdo neschválil. Zaplatit ji nešlo. Podrobně v oddílu „Kontrola
  sloučení".
- **Kontrola kroku 4 nedošla k nule.** Krok 4 je právo schvalovat a připojení banky. Nezávislí kontroloři
  prošli sedm kol, pak proběhlo závěrečné kolo a tři kola jsem dodělal sám. Každé kolo našlo méně a menší
  věci. Na konci zůstaly dvě úzké věci kolem souběhu dvou spojení, které testovací databáze z principu
  neověří (viz „Na co jsem narazil"). Další kola jsem už nepouštěl. **31. 12. je ověřuje test dvou opravdových
  spojení v CI** (oddíl „Doplnění 31. 12.").
- **Čtecí dotazy nad ostrou databází (16. 12. večer) našly v kódu chybu, kterou by testy neodhalily.**
  215 faktur ze staré databáze Faktur má předponu „Duplicitn**i**" bez čárky nad i. Kód Fáze 0 znal jen
  „Duplicitní". „Není duplicita" by u nich nechalo stav s předponou a faktura by se počítala do nákladů
  a „Otevřeno k úhradě", ale nešla by zaplatit ani schválit. Opraveno v `61d31d5` a `6a9f6e7`, kód teď bere obě podoby
  (otázka 285). Podrobně v oddílu „Čtecí dotazy nad ostrou databází".
- **Předpověď `db push` nad ostrou databází (17. 12.): všech 45 podmínek splněno.** Žádná z 9 migrací by
  nespadla a stará data se nezmění. Přibude jen 22 výchozích kategorií nákladů a nové právo „Schvalovat nákupy
  a platby". Podrobně v oddílu „Předpověď `db push`".
- **Před `db push` jsou potřeba tyhle věci** (podrobně v „Co čeká na Šéfíka"):
  1. rozhodnout otázku 148;
  2. těsně před nasazením znovu pustit **celou** předpověď `docs/hlaseni/finance-faze0-predpoved-db-push.sql`,
     všech 45 bloků po jednom. Nestačí jen #37 (jedinečné IČO dodavatelů) a #44 (zámky a dlouhé transakce):
     dotaz #0 má pevný seznam verzí z 8. 12. a po nasazení #202 musí vyjít jinak;
  3. pustit tři čtecí dotazy kroku 4 `docs/finance-faze0-k4-pred-nasazenim.sql`. Každý má vrátit žádný řádek.

  CI je zelené i po doplnění kontrol: **5 z 5 na `61a7918` (26. 12.)**, včetně workflow Databáze. Zkouška 11 na kopii databáze se na tomhle počítači udělat nedá (chybí Docker
  i `psql`). Její hlavní otázku, jestli `db push` neselže a nezmění stará data, zodpověděla předpověď. Kopie by
  navíc změřila rychlost úklidu starých faktur.
- **Vlastní rozbití kroků 5–8 (17.–26. 12.) našla 56 děr v kontrolách, chybu v kódu žádnou.** Kód byl
  správně, ale testy by nepoznaly, kdyby ho někdo později rozbil, třeba vypustil filtr firmy. Všechny díry
  jsou zavřené kontrolami a každou kontrolu jsem ověřil rozbitím. Měnily se jen testy, ne migrace. Podrobně
  v oddílu „Vlastní rozbití kroků 5–8".
- **Počítač se během práce opakovaně vypnul nebo usnul.** Vypnul se 1., 2., 3. a 8. 12., v noci na
  14. 12. usnul a 16. 12. ráno se restartoval. Rozdělanou práci jsem pokaždé vrátil do čistého stavu a navázal,
  nic se neztratilo.

## Co je hotové

| Krok | Co to umí | Commity | Čeká na `db push` |
|---|---|---|---|
| 4 — schvalování | Nové právo **„Schvalovat nákupy a platby"** a limit na člověka. Faktura zapsaná člověkem začíná „Ke schválení". Schválit ji smí majitel nebo schvalovatel do svého limitu; limit se měří na částce faktury. Spárovat platbu s fakturou a ručně uhradit smí jen schvalovatel; limit se měří na celé platbě. Přesun účtu mezi pobočkami a změny připojení banky smí jen majitel nebo schvalovatel bez limitu za celou firmu. Údaje od banky zapisuje jen server, bankovní účet v připojení vybírá jen ten, kdo připojení zahájil. Obrazovka Schválení, limit v Nastavení. | `2077d22` … `40d333f` (32 commitů) | ano, `20261210130000` |
| 5 — kategorie nákladů | Vaše vlastní osnova kategorií po skupinách. Dodavatel dostane výchozí kategorii až po potvrzení člověkem, nová faktura dostane jen návrh. Rozpad Nákladů podle kategorie. | `ca53d20` … `e4a8e42` | ano, `20261210140000` |
| 6 — registr dodavatelů | Dodavatel podle IČO. Stejný dodavatel pod různými názvy jde sloučit a sloučení vrátit. Sporná IČO (jedno IČO, víc názvů) řeší člověk. | `3ad9997` … `7c12ad2` | ano, `20261210150000` (předtím dotaz k otázce 200) |
| 7 — duplicity faktur | Rozhodnutí „je / není duplicita" se zapíše s odkazem na originál, dřív se kvůli tomu přepisoval stav faktury předponou. Nová obrazovka Možné duplicity. Možné duplicity se nepočítají do hlavních součtů. | `ca9a3e8` … `f7f74d1` | ano, `20261210160000` |
| 8 — přečíst znovu | Doklad jde přečíst AI znovu. Výsledek je jen návrh, který člověk potvrdí nebo zahodí. Povinné údaje hlídá kód ve třech liniích. Skutečné volání AI jsem nezkoušel (klíč neplatí). | `5f59c95` … `1dcc31a` | ano, `20261210170000` |
| 9 — úklid starých faktur | Suchý běh ukáže, které staré faktury jsou podle banky jistě zaplacené. Hromadné označení po dávkách nejvýš 200 spouští **jen majitel** (otázka 264). | `eb596b3` … `e1fccaf` (15 commitů) | ano, `20261210180000` |
| Sloučení | Krok 4: `1c7fc5a`, `3e0fc0c`. Kroky 5–8: `cda2616` (místa označená „PO KROKU 4" přepnuta na nové právo schvalovat). Krok 9: `9aa812f` (zůstal jen majiteli). Sloučení s `main` 24998f8 a nová razítka: `7d796f7`. | — | — |
| Doladění po sloučení | Scénář `krok115` přestal zapisovat schválenou fakturu napřímo, schvaluje ji majitelka (`95ec89d`). Postup zkoušky 11 (oddíl 4) jmenuje nové sloupce kroků 5–7 (`af342f9`). | `95ec89d`, `af342f9` | — |
| Opravy po kontrole sloučení | Ruční stavy faktur, schválení duplicity, „Není duplicita" u nestandardní předpony, chybějící případy v kontrolách (oddíl „Kontrola sloučení"). | `b3f7a78` | mění migrace `20261210130000` a `20261210160000` |
| Předpona „Duplicitni" bez diakritiky | 215 živých faktur ze staré databáze; kód kroků 4, 5, 7 a 9 i appka berou obě podoby předpony (oddíl „Čtecí dotazy nad ostrou databází"). | `61d31d5`, `6a9f6e7` | mění migrace `20261210130000`, `140000`, `160000`, `180000` |
| Otázky | 161–266 a 283–285 zapsané v `otazky.md` (podrobně níže). | `7daa838`, `61d31d5` | — |
| Doplněné kontroly kroků 5–8 | Za 56 děr z vlastních rozbití (oddíl „Vlastní rozbití kroků 5–8"); jen testy a scénáře. | `3e6946a`, `81b0bdc`, `01c4ba9`, `b7966f7`, `04f7473` | ne |

### Nová razítka migrací

| Dřív | Teď | Migrace |
|---|---|---|
| 20261119100000 | 20261210100000 | `banka_neutralni_vrstva` (krok 1) |
| 20261120100000 | 20261210110000 | `parovani_pravidla` (krok 2) |
| 20261121100000 | 20261210120000 | `pobocky_ucty` (krok 3) |
| 20261122100000 | 20261210130000 | `pravo_schvalovat_platby` (krok 4) |
| 20261123100000 | 20261210140000 | `nakladove_kategorie` (krok 5) |
| 20261124100000 | 20261210150000 | `registr_dodavatelu` (krok 6) |
| 20261125100000 | 20261210160000 | `duplicity_rozhodnuti` (krok 7) |
| 20261126100000 | 20261210170000 | `precteni_znovu` (krok 8) |
| 20261127100000 | 20261210180000 | `uklid_faktur_suchy_beh` (krok 9) |

Na pořadí mezi nimi záleží a zůstalo stejné: krok 4 předefinuje funkce z kroku 2 a kroky 7 a 8 tutéž funkci
duplicit. Žádný databázový objekt nedefinuje zároveň `main` a Finance. Ověřil jsem to porovnáním všech
`create` a `drop` 3. 12. a znovu před sloučením 8. 12.

**Pořadí s Docházkou.** PR #202 nese `20261209100000`, rozpracovaná záloha z odpracovaných dnů
`20261211100000`. Nasazovat se musí v pořadí razítek: #202 → Fáze 0 → záloha z odpracovaných dnů. Co přijde
mimo pořadí, `db push` odmítne a musí se přerazítkovat (zkouška 11, oddíl 2).

## Kontrola sloučení

Nezávislá kontrola sloučeného celku hledala ze čtyř úhlů:
- krok 4 proti všem zápisům faktur;
- konflikty a seznamy;
- nová razítka;
- nové kontroly.

Našla 9 věcí. Každou zvlášť ověřoval protivník: **5 potvrdil, 4 vyvrátil.** Opravy pak prošla druhá kontrola
(2 úhly, 7 nálezů; 3 potvrzené mezery v kontrolách, 4 možné). Co z toho vzešlo:

- **Vymyšlený stav faktury (střední).** Krok 4 zakázal ručně zapsat schválené stavy, jenže jen čtyři
  vyjmenované. Přehledy z kroků 5–7 počítají jako schválený každý stav, který nevyřazují jménem.
  „Neuhrazeno " s mezerou nebo „Schváleno" tak prošly jako schválený náklad. **Oprava:** přihlášený nově
  zapíše jen „Ke schválení", „Odmítnuto" a „Upomínka…". „Nutnou ruční kontrolu" smí jen přepsat na jinou.
  Platí pro každého, i pro majitele (otázka 283). Stejnou díru měla volba „Není duplicita" u staré předpony
  s takovým textem uvnitř. Ta teď vrací fakturu do „Ke schválení".
- **Schválení obešlo rozhodnutí o duplicitě (nízká).** Funkce schválení přepsala i fakturu se starou
  předponou „Duplicitní…" a předpona zmizela bez rozhodnutí „Není duplicita" s důvodem. **Oprava:** schválení
  (možnou) duplicitu ani archivovanou fakturu nepustí.
- **Kontroly, které neuměly spadnout (nízká až střední).** Kontrola „limit se měří na částce faktury" zkoušela
  jen fakturu nad limitem, takže by prošla i nad kódem, který částku vůbec nepředá. Přibyl případ pod limitem.
  Druhá kontrola oprav našla další tři takové mezery a ty jsou doplněné: odchod z „Nutné ruční kontroly",
  pravidlo i pro schvalovatele s limitem a obnova potvrzené duplicity.
- **Otázky 161–266 v souboru chyběly** (kód na ně odkazoval). Jsou doplněné.
- **Vyvrácené:**
  - Výjimka pro obnovu duplicity z archivu. Navrhl ji kontrolor, já ji napsal a ověřovatel ukázal, že by
    otevřela obejití schválení: obnova a „Přece jen není duplicita" by bez práva vrátily schválenou fakturu
    k placení. Vrátil jsem ji a nová kontrola teď hlídá opak.
  - Silnější podoba schválení duplicity. Řádek, který popisovala, žádný kód nevyrábí.
  - Shoda razítek se zálohami. Rozpracovaná záloha má `20261211100000`, Finance ho nesdílí.
  - „Holé" volání ve scénáři `krok115`. Chyba by v CI spadla stejně nahlas.
- **Necháno, s otázkou:**
  - Staré řádky s nestandardním stavem zůstávají, jak jsou. Najde je nový čtecí dotaz 3.9 ve zkoušce 11.
  - Schválit jde i upomínka (otázka 284).

## Předpověď `db push` (17. 12.)

Zkouška 11 potřebuje kopii databáze, a tu na tomhle počítači vyrobit nejde. Na hlavní otázku, jestli nasazení
na dnešních datech projde a co změní, jsem proto odpověděl čtecími dotazy nad ostrou databází:

- **Jak vznikly:** jeden agent prošel všech 9 migrací a sepsal každý příkaz, který sahá na existující data nebo je
  ověřuje. Ke každému napsal čtecí dotaz s podmínkou úspěchu. Šlo o unikátní indexy, kontroly a cizí klíče bez
  NOT VALID, NOT NULL, změny dat, DO bloky a závislosti na objektech a právech. Druhý agent soupis nezávisle
  prověřil: doplnil 3 chybějící rizika (vlastník objektů a práva role postgres, mazání indexu bez CASCADE,
  zámky a dlouhé transakce) a 8 dotazů opravil. Opravené dotazy ověřil schválnými rozbitími v PGlite.
- **Výsledek:** 45 dotazů, jen `select`, **všech 45 podmínek splněno**:
  - historie migrací sedí: 204 verzí, poslední `20261208100000`, žádné razítko Fáze 0 v databázi;
  - žádná ze 198 nových funkcí ani nová tabulka, sloupec, omezení či spoušť ještě neexistuje;
  - unikátní indexy (pobočky, zaměstnanci, zařazení, dodavatelé) ani kontroly nenajdou konflikt;
  - vlastník objektů a práva sedí, nic nedrží zámek;
  - PostgreSQL 17, UTF8.
- **Co se změní:**
  - 22 výchozích kategorií nákladů pro jedinou firmu, s 22 řádky auditu;
  - nové právo `finance.approve` v katalogu, které majitel má automaticky;
  - převod zdroje pohybů z banky se týká 0 řádků, banka nemá pohyby.

  Faktury, párování a kontakty se nezmění: dostanou jen nové prázdné sloupce. Všech 223 faktur s předponou
  má příznak duplicity, takže nová kontrola souladu nic neporuší.
- **Pozor:** role postgres má `statement_timeout` 2 minuty. Žádná migrace by se k tomu ani nepřiblížila
  (faktur je 3 176), ale kdyby `db push` spadl na časový limit, je to tohle.
- Dotazy jsou v `docs/hlaseni/finance-faze0-predpoved-db-push.sql`. Výsledky v repozitáři nejsou, je veřejný.

## Čtecí dotazy nad ostrou databází (16. 12. večer)

Jen `select` přes Supabase CLI (`db query --linked`, projekt `foodtab-test`). Nic jsem nezapsal a výsledky
nikam neukládám do repozitáře.

- **Otázka 200 (krok 6, jedinečné IČO dodavatele):** v Kontaktech je 0 kontaktů, a tedy ani žádný dodavatel.
  Migrace kroku 6 na jedinečném IČO nespadne. Dotaz napodobuje normalizaci IČO z kroku 5, která v ostré
  databázi ještě není. Před `db push` ho zopakovat.
- **Dotaz 3.9 (nestandardní stavy faktur, otázka 283):** stavy mimo známé a mimo „Upomínka…" a „Nutná ruční
  kontrola…" nenašel. Našel ale 215 faktur s předponou **„Duplicitni - zkontrolovat (…)" bez čárky nad i**:
  - 214 mimo archiv a 1 v archivu, dohromady 1,9 mil. Kč;
  - všechny převedené ze staré databáze Faktur, všechny s příznakem duplicity, žádná s platbou;
  - uvnitř jsou jen známé stavy: 175× „Ke kontrole úhrady", 25× „Ke schválení" a 14× „Upomínka".

  Dalších 8 faktur má předponu s čárkou („Duplicitní…") a vznikly už v nové databázi.
- **Co by se stalo bez opravy:** většinu logiky drží příznak duplicity, takže dnes se tyhle faktury správně
  berou jako možné duplicity. Ale:
  - „Není duplicita" (krok 7) by stav s předponou nechal. Faktura by pak bez příznaku spadla do nákladů
    i do „Otevřeno k úhradě", přitom by nešla zaplatit ani schválit z fronty.
  - Vnitřní stav ani kontrola souladu v databázi předponu bez čárky nepoznaly.
  - Filtr „Ke schválení v Možných duplicitách" by 25 řádků „Duplicitni … (Ke schválení)" nenašel.
- **Oprava (`61d31d5`, kontroly doplněné po nezávislé kontrole v `6a9f6e7`):** kód kroků 4, 5, 7 a 9 i appka berou „Duplicitni" a „Duplicitní" jako jednu předponu
  (otázka 285). Data jsem neměnil. Nové kontroly:
  - `krok117`: společné příklady SQL/TS, „Není duplicita" u majitelky i správce, pojistky přihlášeného, kontrola
    souladu (CHECK), náklady;
  - `krok114`: schválení;
  - node testy `finance-duplicity` a `faktury-filtry`.

  Čísla:
  - Celý řetěz na `61d31d5`: **6 307 kontrol**, spadl jen `krok101`. To jsou 4 nové kontroly v `krok117`. Node
    testy 135 ze 135, `tsc` bez chyb.
  - Na `6a9f6e7` přibyly v `krok117` další 2 kontroly (140 celkem) a v `finance-duplicity` 3 případy (96 kontrol).
  - **Schválná rozbití:** 20 běhů, z nich 19 shodilo svou kontrolu hned. Každou část opravy jsem rozbil zvlášť, SQL
    i TypeScript (vnitřní stav dvěma způsoby).
  - Jedno rozbití nejdřív prošlo. Rozbilo samotnou kontrolu „jeden filtr = jedna definice" a ve scénáři v tu chvíli
    nezůstal žádný řádek „Duplicitni…" bez příznaku, na kterém by kontrola mohla spadnout. Po doplnění řádku
    z převodu (`6a9f6e7`) spadla i ona.
  - **Nezávislá kontrola opravy:** našla 8 věcí a ověřovatel všechny potvrdil. Šlo o mezery v kontrolách a v dotazu
    3.9, ne o chybu v kódu. Doplněno v `6a9f6e7`. Zbyly dvě drobnosti, které výsledek neměnily: chybějící
    kontrola skupiny „duplicita" v suchém běhu kroku 9 u předpony bez příznaku a mrtvá pojistka v „Není
    duplicita". Obě jsou 31. 12. hotové (oddíl „Doplnění 31. 12.").

## Vlastní rozbití kroků 5–8 a doplněné kontroly (17.–26. 12.)

V hlášení stálo, že vlastní rozbití kroků 5–8 nejsou dokončená. Pustil jsem je znovu nad sloučenou větví
(`15861c6`). U každého kroku jsem nejdřív sepsal, co krok slibuje: oddělení firem, kdo smí co, peníze a součty,
granty, povinné údaje. Pak jsem správný kód schválně rozbil na místě, kde ten slib drží, a díval se, jestli
spadne nějaká kontrola.

**Dopadlo to hůř, než ukazovala kola kontroly během stavby kroků:**

| Krok | Rozbití | Kontrola nespadla | Z toho skutečná díra v kontrolách |
|---|---|---|---|
| 5 — kategorie | 35 | 19 | 19 |
| 6 — registr dodavatelů | 28 | 12 | 10 |
| 7 — duplicity | 23 | 11 | 10 |
| 8 — přečíst znovu | 19 | 18 | 17 (+1 zpevněná) |

U každého rozbití, které kontroly nechytily, nezávislý ověřovatel rozhodl, jestli jde o skutečnou díru,
nebo jestli rozbití chování vůbec nezměnilo. **Chybu v kódu nenašel ani jedno rozbití.** Všech 56 děr byly
chybějící nebo slabé kontroly nad správným kódem. Kdyby ale někdo kód později rozbil, testy by to nepoznaly.
Příklady:

- **Krok 5:** přehled nákladů podle kategorie by po vypuštění filtru firmy sečetl i faktury cizí firmy. Dvě
  faktury se stejnou částkou by se sečetly jako jedna. Kdyby služba omylem dostala právo měnit výchozí
  kategorie dodavatelů, nic by nespadlo.
- **Krok 6:** čtenář Faktur, nebo správce Faktur jen na jedné pobočce, by mohl zakládat a měnit dodavatele
  celé firmy. Návrat sloučení by smazal dodavatele, na kterého ukazuje objednávka nebo kontaktní osoba.
- **Krok 7:** schvalovatel s limitem by přes „Není duplicita" schválil fakturu s nepřečtenou částkou.
  Ručně uhrazená faktura by šla označit jako duplicita a zmizela by ze součtů, i když je zaplacená.
- **Krok 8:** majitel jiné firmy by mohl přes svou firmu zahodit návrh nebo zastavit čtení cizí firmy.
  Hlídání ruční úhrady v potvrzení návrhu by šlo vyndat a nic by nespadlo; dnes ho jistí ještě pravidlo,
  že potvrzení bere jen neschválené faktury. Limit faktur za minutu by mohl prakticky přestat platit.

**Co jsem udělal:** za každou díru kontrolu a každou kontrolu ověřil aspoň dvěma různými rozbitími. Pak přišla
nezávislá prověrka. Její nálezy jsem opravil, znovu rozbil a nechal znovu ověřit. Skončil jsem, až ověření
nenašlo nic (krok 6) nebo jen věci uvedené níž.

| Krok | Kontroly ve scénáři | Node test | Rozbití doplněných kontrol (všechna chycena jmenovanou kontrolou) | Commit |
|---|---|---|---|---|
| 5 | `krok115` 211 → 248 | `finance-kategorie` 103 → 106 | 38 + 8 po prověrce | `3e6946a` |
| 6 | `krok116` 186 → 207 | `finance-dodavatele` beze změny počtu | 22 + 12 + 5 | `81b0bdc` |
| 7 | `krok117` 140 → 151 | `finance-duplicity` doplněn | 20 + 10 + 8 | `01c4ba9` |
| 8 | `krok118` 116 → 141 | `finance-precteni` +3 | 41 + 18 + 3 | `b7966f7` |

Měnily se jen testy a scénáře. Migrace, `lib` ani `app` jsem nezměnil, takže se nic z toho netýká `db push`.

**Co jsem vědomě nechal:**

- Krok 6: při hromadném rozbíjení se příkaz uvnitř kontroly opravdu provede a pád se pak řetězí do dalších
  kontrol. CI se zastaví na prvním selhání, takže mu to nevadí.
- Krok 7: v jedné starší části scénáře (vrácení a nový převod) by chyba převodní funkce shodila celý scénář,
  ne jen jednu kontrolu. Chybu to neschová, CI scénář ohlásí jako spadlý.
- Krok 8: potvrzení nového přečtení přepíše „poznámku ke kontrole". Aplikace tu poznámku mění jen zároveň se
  stavem faktury (Upomínka, Odmítnuto) a takovou fakturu potvrzení odmítne, protože se změnil stav. Ztratila by
  se jen poznámka zapsaná mimo aplikaci.

## Doplnění 31. 12.: souběh dvou spojení a dvě drobnosti

Commity `dc68e15`, `eb234d7` a `b0e2adf`. **CI na `b0e2adf` prošlo celé (5 z 5)**, workflow Databáze proti
PostgreSQL 16 se 6 455 kontrolami a hláškou „Všechny scénáře doběhly". Celý řetěz v PGlite na stejném stavu:
6 408 kontrol, o 5 víc než 26. 12. (`krok114` +1, `krok117` +2, `krok119` +2), spadl jen známý `krok101`.
Žádná nová migrace. Mění se jen kontroly a jedna mrtvá podmínka v migraci, která ještě nikde neběží.

- **Souběh zápisu z banky s odpojením (otázka 179).** V kroku 4 zůstaly otevřené dvě věci, které jedno
  spojení neumí ani zkusit. První: že zámek bere tentýž příkaz, který čte stav připojení. Druhá: že funkce
  nemá záložní cestu bez zámku. V `krok114` teď běží dvě opravdová spojení (dblink, jako u fronty Choice
  v `krok105`). Na PostgreSQL 16 dopadly všechny tři kontroly takhle:
  - Druhé spojení odpojí připojení a nepotvrdí. Zápis z banky na odpojení počká a po potvrzení skončí
    hláškou „Připojení banky je odpojené" (23514). Nezapíše se nic.
  - Zápis z banky drží zámek a odpojení na něj počká. Pohyby zůstanou zapsané a připojení je pak odpojené.
  - **Kontrola umí spadnout, a ukazuje to každý běh.** Kopie funkce, která čte stav bez zámku a zamkne až
    před zápisem, na zámku počká, ale zapíše podle starého stavu. Kopie se zámkem „nowait", která bez
    zámku čte dál, nepočká vůbec a zapíše taky. Workflow Databáze hledá hlášky všech tří kontrol, takže
    se oddíl na CI nedá tiše přeskočit. PGlite ho přeskakuje, protože má jen jedno spojení.
- **Popisek skupiny v suchém běhu kroku 9.** Kód dával správnou skupinu, ale nehlídala to žádná kontrola.
  Faktura s předponou „Duplicitni…" (bez čárky nad i) a bez příznaku duplicity patří do skupiny
  „duplicita". Kdyby kód předponu přestal číst, spadla by do „mimo schválené" a scénář by prošel dál. Teď
  to `krok119` kontroluje u funkce suchého běhu i u čtecího dotazu z docs, a to každý zvlášť.
- **Mrtvá pojistka v „Není duplicita".** Podmínka na předponu ve výsledku `app.faktura_vnitrni_stav`
  nemohla nikdy platit, protože ta funkce předponu nevrací. Je pryč a chování se nemění pro žádný vstup.
- **Schválná rozbití: 5 běhů.**
  - Krok 9 bez obou předpon, krok 9 bez předpony bez čárky a čtecí dotaz z docs bez ní (i s kopií
    v `krok119`): každé shodilo právě tu novou kontrolu, na kterou mířilo.
  - **Jedno rozbití nejdřív neshodilo nic.** V „Není duplicita" jsem odstranil větev pro nečitelnou předponu
    (třeba jen „Duplicitní"). Ukázalo se, že se ta větev od záložní cesty liší jen u faktury, která už má
    platbu, a takovou žádná kontrola neměla. Dnes taková faktura zůstane „Ke schválení", i když má
    zaplacenou část. U neznámého textu v závorce se přitom platba od 14. 12. bere jako schválení. Nechal
    jsem opatrnější „Ke schválení", doplnil kontrolu v `krok117` a sepsal **otázku 325**. Stejné rozbití
    pak nad novou kontrolou: spadla přesně na ní a naměřila „Částečně uhrazeno“ místo „Ke schválení“.
- **Co jsem pokazil:** nová faktura v `krok117` dostala proměnnou `p18`, kterou scénář už používal. Přepsala
  ji a CI na `eb234d7` spadlo na kontrole předpony bez diakritiky. V PGlite jsem to neviděl, protože běh
  skončil dřív na počtu faktur. Opraveno v `b0e2adf`. Než příště přidám proměnnou do scénáře, vyhledám
  `as jméno \gset` v celém souboru.

## Čísla — a z čeho jsou

Na commitu `b7966f7` (26. 12., doplněné kontroly kroků 5–8):

- **Celý řetěz scénářů v PGlite: 6 403 kontrol prošlo**, spadl jen `krok101`. Proti stavu před doplněním je to
  přesně 94 nových kontrol: `krok115` 211 → 248, `krok116` 186 → 207, `krok117` 140 → 151, `krok118` 116 → 141.
  Ostatní scénáře Fáze 0 beze změny (`krok111` 151, `krok112` 196, `krok113` 103, `krok114` 197, `krok119` 74,
  `krok99` 154).
- Node testy ze seznamu CI: první běh 134 ze 135. Spadla kontrola čitelnosti scénářů (`scenare.test.mjs`). Ta
  počítá závorky i uvnitř textu a v nové kontrole kroku 6 našla vzor `firmy_s_pristupem(` bez zavírací závorky.
  V CI by spadla taky. Opraveno v `04f7473`: vzor měří totéž a tři rozbití, která ho mají shodit, ho dál shodí.
  Po opravě na `04f7473`: **135 ze 135 prošlo**.
- Typová kontrola (`tsc --noEmit`) bez chyb.


Na commitu oprav `b3f7a78` (16. 12.):

- **Celý řetěz scénářů v PGlite: 6 303 kontrol prošlo**, spadl jen `krok101`. Proti sloučené větvi před opravami
  (6 294) je to přesně 9 nových kontrol: 7 v `krok114` (190 → 197) a 2 v `krok117` (132 → 134). Scénáře
  Fáze 0: `krok111` 151, `krok112` 196, `krok113` 103, `krok114` 197, `krok115` 211, `krok116` 186,
  `krok117` 134, `krok118` 116, `krok119` 74. Navíc `krok99` (banka z dřívějška) 154.
- Node testy: celý seznam, který pouští CI (`TESTY` a `TESTY_SERVER` z `aplikace.yml`), **135 ze 135 prošlo**,
  12 797 řádků OK, žádná chyba. První běh 16. 12. zabilo vypnutí počítače, výsledek je z druhého běhu.
- Typová kontrola (`tsc --noEmit`) bez chyb.

Na sloučené větvi před opravami (`af342f9`, 13. 12.): celý řetěz **6 294 kontrol**, spadl jen `krok101`.
Node testy 135 ze 135 (12 797 řádků OK). `tsc` bez chyb.

- `krok101` padá vždycky. Je to známá vada testovacího nástroje (neumí `\set` v uvozovkách), s Financemi
  nesouvisí. `krok64` (Směny), který na větvích kroků padal kvůli kalendáři, po sloučení s `main` prochází.
- **PGlite neověří RLS ani sloupcové granty a běží jako superuživatel.** Proto rozhoduje workflow Databáze na
  PR proti PostgreSQL 16. **Na `6cb4363` prošel celý:** hlášky „KROK … HOTOV" od `krok99` po `krok119` jsou
  všechny, „Všechny scénáře doběhly". V psql prošel i `krok101`, který v PGlite padá. Skutečný souběh dvou
  spojení ověřuje CI jen tam, kde pro něj je oddíl s dblink: fronta Choice (`krok105`) a od 31. 12. zápis
  z banky proti odpojení (`krok114`). Jiná proložení neověří ani CI. Výchozí granty Supabase taky ne: CI je
  nemá, takže `revoke` na nových tabulkách se ukáže až na Supabase.
- **Na `b0e2adf` (31. 12.) prošlo CI znovu celé:** workflow Databáze 6 455 kontrol proti PostgreSQL 16,
  „Všechny scénáře doběhly", a ostatní čtyři kontroly PR.

### Schválná rozbití

- **Krok 4:** 28 rozbití nad zámky a připojením banky, 27 shodilo kontrolu, na kterou mířilo. To poslední
  (NOWF) v PGlite projít musí, protože PGlite má jen jedno spojení. Dřív jsem rozbil 10 jiných míst. Nejdřív
  je kontroly chytily 9 z 10; mezeru jsem zavřel kontrolou dobropisu nad limitem (`da43334`), pak 10 z 10.
- **Krok 9:** 8 vlastních rozbití. Jedno (menší potvrzený počet) nejdřív prošlo. Doplnil jsem kontrolu
  (`e1fccaf`) a pak spadlo jménem i ono.
- **Kroky 5–8:** během stavby rozbíjeli agenti v každém kole kontroly; například u kroku 6 to bylo 55
  databázových a 40 node rozbití a všechna spadla na své kontrole. **Vlastní rozbití (17.–26. 12.)** ukázala
  56 děr v kontrolách (105 rozbití, 60 nechycených). Všechny díry jsou zavřené a doplněné kontroly ověřilo
  dalších 185 rozbití, každé chytila jmenovaná kontrola. Podrobně v oddílu „Vlastní rozbití kroků 5–8".
- **Kontroly ze sloučení:** 8 rozbití, **všech 8 shodilo kontrolu, na kterou mířilo**, a čistý běh prošel
  bez pádu. Například:
  - duplicitu schválí jen majitel → spadla „schvalovatel bez limitu, který není majitel";
  - kontrola práva pryč → spadly „správce bez práva schvalovat" a „limit 100 Kč, faktura za 300 Kč";
  - částka v korunách místo haléřů → spadla „limit 100 Kč, faktura za 300 Kč";
  - suchý běh a hromadné označení i pro schvalovatele → spadly kontroly „jen majitel" v kroku 9.
- **Opravy po kontrole sloučení:** 15 rozbití, **všech 15 shodilo kontrolu, na kterou mířilo**, a čistý běh
  prošel bez pádu (370 kontrol). Každou vlastnost jsem rozbil aspoň dvěma způsoby. Například:
  - seznam ručních stavů pryč (zvlášť u nové faktury a u změny stavu);
  - „Nutná ruční kontrola" odkudkoli, a naopak z ní kamkoli;
  - pravidlo jen pro toho, kdo nemá právo schvalovat → spadla kontrola schvalovatele s limitem;
  - schválení bez kontroly duplicity, jen s příznakem (bez předpony) a bez kontroly archivu;
  - výjimka pro obnovu duplicity: podle příznaku, ve funkci i podle rozhodnutí „je";
  - „Není duplicita" vrátí nestandardní text beze změny, nebo jen tomu, kdo smí schvalovat;
  - částka se do limitu u „Není duplicita" nepředá vůbec.

## Co čeká na Šéfíka

- **Před `db push`:**
  1. **Otázka 148:** vymyšlený výpis by mohl „zaplatit" fakturu.
  2. **Celá předpověď znovu těsně před nasazením:** `docs/hlaseni/finance-faze0-predpoved-db-push.sql` (jen
     čtení), všech 45 bloků po jednom. Supabase CLI vrací jen výsledek posledního příkazu, proto po jednom.
     Nejdůležitější jsou #0 (historie migrací), #37 (jedinečné IČO dodavatelů, otázka 200) a #44 (zámky a dlouhé
     transakce). Dotaz #0 má pevný seznam verzí z 8. 12. Když se před Fází 0 nasadí #202, musí v něm vyjít
     `v_db_navic = '20261209100000'` a Fáze 0 musí být přeskládaná na `main` s #202, jinak `db push` odmítne.
     17. 12. bylo splněno všech 45 podmínek.
  3. **Tři čtecí dotazy kroku 4:** `docs/finance-faze0-k4-pred-nasazenim.sql` (jen čtení): dvojice připojení
     banky (otázka 177), připojení odpojená jen napůl (otázka 178) a bankovní strana jiného tvaru než objekt
     (otázka 172). Každý má vrátit žádný řádek. Když něco najde, `db push` čeká a majitel rozhodne, které
     připojení odpojit. Čeká se, že nenajdou nic, ale dnes jsem je nad ostrou databází nepouštěl.
  4. **Zkouška 11 na kopii databáze** (`docs/hlaseni/finance-faze0-zkouska-11.md`) je dál doporučená. Na tomhle
     počítači ji udělat nejde, chybí Docker i `psql`. Hlavní otázku (spadne `db push`, změní stará data?)
     zodpověděla předpověď. Kopie by navíc změřila rychlost úklidu starých faktur.
  5. **Zelené CI na PR:** splněno na `68f7ecf` (16.–17. 12.), po doplnění kontrol kroků 5–8 na `61a7918`
     (26. 12.) a po doplnění souběhu a drobností na `b0e2adf` (31. 12.), pokaždé všech 5 kontrol včetně
     workflow Databáze.
  6. **Záloha těsně před `db push`.** Na tarifu Free projekt nemá zálohu, ze které by šel obnovit, a výpis
     databáze (`supabase db dump`) potřebuje Docker, který na tomhle počítači není. Co dělat, když `db push`
     spadne uprostřed, je v oddílu „Když `db push` spadne uprostřed".
- **Krok 8 potřebuje platný klíč AI.** Bez něj nejde pustit ani vzorek 20 dokladů, který měří kvalitu a cenu
  čtení. Klíč neplatí od 23. 11. Vzorek spouští majitel tlačítkem a stojí peníze.
- **542 faktur ve frontě nemá soubor ve Foodtabu**, jen v OneDrive. Krok 8 je proto zatím nemá z čeho
  přečíst (otázky 101 a 256).
- Rozhodnout, jestli před nasazením chcete ještě jedno kolo kontroly proti opravdovému PostgreSQL. Souběh,
  který v kroku 4 zůstal otevřený, od 31. 12. ověřuje CI.
- **Otázka 325:** nečitelná předpona duplicity u faktury s platbou. Nechal jsem „Ke schválení", jde to
  otočit bez nové migrace.

## Když `db push` spadne uprostřed

Doplněno 31. 12. Skill `nasazeni` tenhle případ nepopisuje.

**Jak `db push` běží.** Pouští migrace po jedné, v pořadí razítek. Každá migrace proběhne celá, nebo vůbec:
když v ní spadne jediný příkaz, vrátí se celá a do historie migrací se nezapíše. Migrace před ní zůstanou
nasazené, ty za ní se nepustí. Tak to proběhlo 22. 10. u migrace Faktur (`20261018100000`): spadla celá a nic
nezůstalo napůl. Žádná z devíti migrací Fáze 0 nemá vlastní `begin` nebo `commit` ani `concurrently`, takže
pro ně platí totéž.

**Co je pak špatně.** Kdyby spadla třeba pátá migrace, v databázi budou kroky 1–4 a kroky 5–9 ne. Aplikaci
z `main` ale Vercel po sloučení nasadí celou. Obrazovky kroků 5–9 pak volají funkce, které databáze nemá,
a padají. Přesně to se stalo 22. 10.: Faktury byly asi 40 minut zavřené.

**Postup:**

1. Nepouštět `db push` znovu naslepo. Opsat chybu: kterou migraci a který příkaz hlásí.
2. Zjistit, co v databázi je: `npx.cmd supabase migration list --linked` a dotaz #0 předpovědi. Obojí je jen
   čtení.
3. Opravit příčinu:
   - **Chyba v migraci** (jako 22. 10.): opravit spadlou migraci. Ještě není v historii, takže se smí změnit,
     ale jen ona a ty za ní. Nasazené migrace se nemění. Oprava jde přes PR se zeleným CI a sloučení, pak znovu
     `db push`. Zbylé migrace doběhnou.
   - **Chyba v datech** (třeba dvojice připojení banky nebo dvě stejná IČO dodavatelů): data opraví majitel
     v aplikaci. Opravný zápis do ostrých dat jde jen s jeho souhlasem. Pak znovu `db push`.
4. Když oprava potrvá déle, rozhodnout, jestli ve Vercelu vrátit aplikaci na předchozí nasazení. Stará
   aplikace nad napůl nasazenou databází vyzkoušená není. Podle otázky 117 by po kroku 1 padalo stahování
   z banky, které dnes nemá co stahovat.
5. Po doběhnutí ověřit podle skillu `nasazeni`: `migration list`, ověřovací dotazy a doslovný výpis do
   hlášení.

**Vrátit databázi do stavu před `db push` dnes nejde.** Bez zálohy se nasazená migrace dá vrátit jen novou,
opačnou migrací. Tarif Pro má denní zálohu. Obnova z ní ale vrátí celou databázi, takže zmizí i všechno, co se
od zálohy zapsalo, třeba docházka a platby.

## Otázky

Do `otazky.md` přibyly otázky **161–266, 283–285 a 325**:

- 161–179: krok 4;
- 180–189: krok 5;
- 200–211: krok 6;
- 220–259: kroky 7 a 8;
- 260–266: krok 9;
- 283: které stavy faktury smí člověk zapsat ručně;
- 284: smí se upomínka schválit jako faktura;
- 285: předponu „Duplicitni" bez čárky čte kód, data se nepřevádějí;
- 325 (31. 12.): nečitelná předpona u faktury s platbou vrací „Ke schválení", ne stav podle plateb. Číslo je
  mimo pořadí, otázka stojí s ostatními otázkami Fáze 0 před otázkou 290.

Otázka 179 má doplnění z 31. 12.: souběh, který v ní zůstal otevřený, ověřuje test dvou spojení v CI.

Otázka 264 je po sloučení přepsaná: suchý běh i hromadné označení nechávám jen majiteli, i když krok 4 přinesl
právo schvalovat. Právo schvalovat se totiž měří na jedné částce, ne na dávce 200 faktur.

## Na co jsem narazil a nešlo to

- **Kontrola kroku 4 nekonvergovala.**
  - Sedm kol široké kontroly našlo pokaždé kolem dvanácti věcí. Závažnost klesala, na konci šlo hlavně
    o kontroly, které nad správným kódem měřily špatně, ne o chyby v kódu.
  - Závěrečné kolo uzavřelo 10 z 12 nálezů. Zbylé dva jsem dodělal sám ve třech kolech (`46764bf`, `e0f0125`,
    `0d565d2`): zámek při zápisu pohybů z banky a výběr účtu jen vlastním souhlasem. Ověřil jsem je mřížkou
    všech kombinací: 72 + 12 a 420 + 126 případů.
  - **Otevřené zůstalo do 31. 12.:** když jedno spojení nedostane zámek hned a zkusí číst stav bez něj (NOWF),
    a čtení stavu bez zámku těsně před zápisem. Obojí nastane jen ve chvíli, kdy dvě spojení sahají na totéž
    připojení banky zároveň. PGlite má jedno spojení, takže to neumí ani zkusit. **Teď to ověřuje test dvou
    opravdových spojení v CI** a obě chyby by shodil (oddíl „Doplnění 31. 12."). Otázka 179.
- **Moje vlastní oprava byla chybná.** Kontrolor sloučení navrhl povolit obnovu duplicity z archivu bez práva
  schvalovat. Napsal jsem to dřív, než ověřovatel rozhodl, a ten ukázal obejití schválení. Opravu jsem vrátil
  a z jejího opaku je kontrola. Do budoucna: opravu psát až po verdiktu ověřovatele.
- **Kola kontroly během stavby kroků 5–8 nestačila.** Agenti rozbíjeli hlavně to, co sami napsali, takže
  jejich rozbití padala na jejich kontrolách. Vlastní rozbití mířila na sliby kroku a z 105 jich 60 neshodilo
  nic; 56 z nich byly skutečné díry v kontrolách (oddíl „Vlastní rozbití kroků 5–8"). Běh se 8. 12. přerušil
  vypnutím počítače, dokončil jsem ho 17.–26. 12. Do budoucna: rozbíjet podle seznamu slibů kroku, ne podle
  seznamu napsaných kontrol.
- **Vypnutí a uspání počítače.** Viz „Nejdřív to podstatné". Podle záznamu Windows šlo o řádné vypnutí
  napájení (baterie), ne o pád. Pokaždé umřely i běhy na pozadí.
- **Málo paměti (8 GB, volných často pod 0,5 GB).** Proto jsem nespouštěl dev server ani build a **žádnou
  novou obrazovku Fáze 0 jsem neviděl vykreslenou.** Před nasazením je potřeba snímek obrazovky na desktopu
  i telefonu:
  - Schválení a limit v Nastavení;
  - Kategorie a Náklady podle kategorie;
  - Dodavatelé;
  - Možné duplicity;
  - Přečíst znovu;
  - Úklid starých faktur;
  - obrazovky dodatku 3d z 26. 11.
- **Krok 8: vzorek 20 dokladů neproběhl.** Skutečná kvalita čtení a cena nejsou změřené. Testy běží
  s falešným voláním AI.
- **Úklid starých faktur je dnes prázdný.** V ostré databázi je 0 pohybů z banky, takže suchý běh nemá
  s čím párovat.
- Dílčí nedodělky kroků (každý má otázku):
  - faktura nejde rozdělit do víc kategorií (182);
  - DUZP u uložené faktury nejde doplnit (188);
  - IČO vaší firmy omylem zapsané u dodavatele nejde v aplikaci opravit (209);
  - „✕ Není to faktura" ve frontě Ke schválení doklad dál maže (225);
  - u nového přečtení chybí „Potvrdit s opravou" (258).
- Staré faktury s předponou „Duplicitní…" ve stavu zůstávají, jak jsou. Převod je napsaný jen jako suchý běh
  a pustit jde až po nasazení (otázka 222).

## Kde jsem skončil a co zbývá

1. PR [skoumalvladislav-tech/foodtab-rizeni#203](https://github.com/skoumalvladislav-tech/foodtab-rizeni/pull/203) je otevřený, nesloučený. CI prošlo, čeká na vaše rozhodnutí.
2. Před nasazením: body z „Co čeká na Šéfíka" (otázka 148, celá předpověď a tři dotazy kroku 4 těsně před nasazením). Pak `db push` podle skillu `nasazeni`: ověřit napojený
   projekt, `migration list` a pořadí razítek.
3. Po nasazení: snímky obrazovek, suchý běh úklidu, a až bude platný klíč AI, vzorek 20 dokladů.

## Nenasazoval jsem

Žádný `db push` (ani nasucho), žádné sloučení do `main`, žádný zásah do Vercelu. Do ostré databáze jsem od
26. 11. nic nezapsal. Všech devět migrací Fáze 0 (`20261210100000` … `20261210180000`) čeká.
