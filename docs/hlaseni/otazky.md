# Otevřené otázky pro Šéfíka

Zakládá se podle pravidla z `docs/nocni-prace-2026-09-07.md`: když
v noci narazím na rozhodnutí o provozu, **neptám se a nečekám** —
zapíšu otázku sem, vyberu nejopatrnější variantu, do kódu dám
`// ROZHODNOUT:` a jdu dál.

U každé otázky je proto napsané i to, **co zatím platí**, aby se dalo
poznat, jestli se něco musí měnit, nebo jen potvrdit.

---

## 1. Kam přistane vedoucí směny?

**Vzniklo:** 7. 9. 2026, obrazovka „Dnes".
**Kde je to v kódu:** `lib/authz.ts`, funkce `jeVedeni`.

Zaměstnanec po přihlášení nově přistane na „Dnes", vedení na
rozcestníku jako dosud. Rozhoduje o tom právo, ne název role
(pravidlo 2) — a otázka je, kudy tu čáru vést.

| kdo | má `people.manage`? | kam dnes přistane |
|---|---|---|
| Majitel | ano (obchází katalog) | rozcestník |
| Provozní | ano | rozcestník |
| **Vedoucí směny** | **ne** (má `shifts.manage`) | **Dnes** |
| Kuchyně, Servis, Bar | ne | Dnes |

**Co jsem vybral:** vedoucí směny přistane na **Dnes**. Vedoucí směny
taky chodí na směny a „kdy mám příště jít a jsem zapíchnutý" je pro něj
stejná otázka jako pro číšníka. Na rozcestník se dostane přes „Více".

**Když to nesedí:** do `jeVedeni` přibude `'shifts.manage'` — jedno
slovo.

---

## 2. Člověk bez `shifts.read` nevidí ani vlastní směny

**Vzniklo:** 7. 9. 2026, při psaní „Dnes".
**Kde:** politika `shifts_read` v `20260823130000_provoz.sql`.

Politika na `shifts` pouští jen `can_read_scoped(tenant, 'shifts.read',
branch)`. **Nemá výjimku na vlastní řádek**, na rozdíl od docházky,
kde `attendance_read` výslovně pouští `employee_id in (moje)`.

Šablony rolí `shifts.read` mají všechny (Kuchyně, Servis, Bar,
Vedoucí směny), takže dnes to nikomu nevadí. Ale firma si role upravuje
sama — komu ho odebere, přestane vidět i **svoji vlastní směnu**
a „Dnes" mu ukáže „Dnes nemáte směnu", i když ji má.

**Co jsem vybral:** nesahal jsem na to. Je to změna politiky na
tabulce, kterou čte půlka aplikace, a v noci se do toho pouštět nechci.

**Když to má být jinak:** přidat do `shifts_read` druhou větev
`or employee_id in (select id from employees where user_id = auth.uid())`
— přesně jako u docházky.

---

## 3. Zaskakující kolega z cizí pobočky se v „Na směně s vámi" neukáže

**Vzniklo:** 7. 9. 2026, obrazovka „Dnes".

Jména kolegů se čtou z `employees`, a `employees_select` pouští jen
lidi, na jejichž **domovskou** pobočku má člověk dosah. Kdo přišel
vypomoct z druhé provozovny, má `employees.branch_id` jinde — a v
seznamu tedy chybí, beze slova.

**Co jsem vybral:** nechal jsem to být. Chybějící jméno je méně zlé než
rozšiřovat, kdo smí číst cizí zaměstnanecké záznamy.

**Když to má být jinak:** je to rozhodnutí o tom, kdo smí vidět koho —
ne o kódu.

---

## 4. „Vzkazy", nebo „Zprávy"?

**Vzniklo:** 6. 9. 2026, `docs/nocni-prace-2026-09-07-doplneni.md`,
oddíl 3 — otázku položil Code sám.

Po sloučení se položka v nabídce bude jmenovat „Vzkazy" a jedna ze
záložek uvnitř taky. Až to uvidíš na obrazovce, řekni, jestli ti to
nevadí — případně se vrchní položka přejmenuje na „Zprávy". Je to jedno
slovo, kód se kvůli tomu měnit nemusí.

**Stav:** sloučení zatím není hotové (viz hlášení k 7. 9.).

**Stav 27. 9. 2026: překonáno.** 23. 9. přišel pokyn „modul přejmenuj
na vzkazy a úkoly": položka v nabídce je „Vzkazy a úkoly", na spodní
liště telefonu „Vzkazy", záložka uvnitř „Komunikace" (zadání
Checklisty 2.0: „nahoře zachovej Komunikace | Úkoly | Checklisty |
Nástěnka"). Viz `docs/komunikace-stav-a-plan-2026-09-27.md`, oddíl 9.

---

## 5. Je člověk na přestávce „v práci"?

**Vzniklo:** 8. 9. 2026, při opravě docházky (`docs/velka-prace-2026-09-08.md`,
A1). Otázku položil Code sám a **jde o provoz, ne o kód.**

Obrazovka Docházka se dřív ptala na poslední událost, takže mezi
`break_start` a `break_end` tvrdila, že v práci **nejsi** — a nabízela
Příchod. Nově se ptá přes `app.otevreny_prichod` (jediný zdroj pravdy),
který přestávky vůbec neřeší: dokud k příchodu nepřišel odchod, jsi
v práci. Na přestávce se tedy nově nabízí **Odchod**.

**Co jsem vybral:** to nové chování. Starý stav nabízel tlačítko, které
by `app.pichnout` stejně odmítl — otevřený příchod pořád existuje
a druhý příchod se nepustí. Nabízet lidem tlačítko, po kterém přijde
chybová hláška, je horší.

Přestávky se dnes navíc dají zadat **jen ručním panelem** vedoucího,
takže se to číšníka na telefonu netýká.

**Když to má být jinak:** řekni, jestli má člověk na přestávce vidět
Příchod, Odchod, nebo nic — pak k tomu přibude vlastní tlačítko
„Konec přestávky". V kódu je to označené `// ROZHODNOUT:`
v `app/[rozsah]/dochazka/page.tsx`.

---

## 6. Kolik má mít firma majitelů? (BLOKUJE krok E)

**Vzniklo:** 8. 9. 2026 při průzkumu před přechodem na zařazení.
Není to otázka na kód — **je to rozpor uvnitř zadání a repozitáře.**

`docs/zarazeni-misto-roli.md`, oddíl 5.2 chce unikátní index, který
dovolí **jednoho** majitele na firmu:

```sql
create unique index employees_jediny_majitel
  on public.employees (tenant_id) where je_majitel and deleted_at is null;
```

Proti tomu stojí tři věci:

- `docs/vlastniku-muze-byt-vic.md`, ř. 7–11 říká, že jich může být víc,
- `20260902010000_posledni_majitel.sql`, ř. 6–7 na tom staví: „Majitelů
  může být víc: firma má jednu roli Majitel, ale členství k ní může mít
  libovolně mnoho lidí,"
- **a tvoje firma má dva** (`docs/co-jeste-chybi-2026-09-05.md`,
  ř. 12–18).

Ten index by tedy na ostrých datech **spadl uprostřed migrace** a firma
by zůstala s novými funkcemi a starými daty.

**Co jsem vybral:** index vynechat a nechat víc majitelů. Odebrat
majitelství se dá kdykoli; migrace, která spadne v půlce přepínání
oprávnění, se opravuje o řád hůř.

**Když to má být jinak** — tedy jeden majitel na firmu —, musí se
nejdřív rozhodnout, **který ze dvou dnešních majitelů jím zůstane**,
a teprve pak se index smí přidat. To je rozhodnutí o firmě, ne o kódu.

Podrobně v `docs/zarazeni-misto-roli-nalezy.md`, oddíl 1.

---

## 7. Když se směna smaže, má zmizet hned, nebo až po vydání rozpisu?

**Vzniklo:** 9. 9. 2026, Šéfík hlásí z provozu: *„v kalendáři směn
nejdou mazat směny, jenom přidávat."*

**Není to rozbité — nikdy to nevzniklo.** Ověřeno: v
`app/[rozsah]/smeny/smena.ts` je jediná akce `ulozitSmenu`, formulář
(`formular-smeny.tsx`) má jen tlačítka Zrušit a Uložit, a tabulka
`public.shifts` nemá sloupec `deleted_at`. Přidávat a upravovat jde,
mazat ne.

Uvnitř té opravy je ale rozhodnutí o provozu:

**a) Smazat natvrdo.** Řádek zmizí. Je to na pár řádků kódu a nic
jiného se měnit nemusí.
**Ale:** směna, kterou už lidi vidí ve vydaném rozpisu, jim zmizí
**okamžitě**, ještě než rozpis znovu vydáš. Tím se obchází celý smysl
vydávání — dnes platí, že rozdělané změny lidi nevidí, dokud je
nevydáš.

**b) Označit jako zrušenou** (`deleted_at`, jako u lidí — pravidlo 9
z `CLAUDE.md`). Vydaná podoba zůstane, dokud rozpis nevydáš znovu,
a při vydání se ta směna ukáže jako **zrušená**, ne že prostě není.
Historie se neztratí.
**Ale:** je to větší práce — `shifts` se čte na 4 místech v aplikaci
a ve ~14 migracích, a **každé z nich musí zrušené směny odfiltrovat.**
Zapomenutá cesta znamená, že se smazaná směna někde objeví zpátky.

**Co bych vybral:** **b)**. Za a) mluví jen rychlost, a cena je, že
lidem zmizí z rozpisu směna, kterou mají naplánovanou — bez toho, aby
to kdokoli vydal. To je přesně ta třída chyby, kterou vydávání rozpisu
existuje řešit.

**Když to má být jinak** — třeba že u nevydané směny stačí smazat
natvrdo a jen u vydané se to označuje — řekni, je to jedna podmínka
navíc.

---

## 8. Úkoly zadané „roli" po přepnutí na zařazení nikam nedojdou

**Vzniklo:** 9. 9. 2026 při přepnutí oprávnění z rolí na zařazení.

`public.tasks` má vedle `employee_id`, `position_id` a `usek_id` ještě
`role_id` — adresáta „všem, kdo mají tuhle roli". Doručení se počítá
v `public.dokoncit_ukol` porovnáním s `memberships.role_id`.

**Dnes se to nikde neprojeví**, a to ze dvou důvodů: úkol s rolí
neumí zadat žádná obrazovka (v aplikaci není jediné místo, které by
`tasks.role_id` vyplňovalo) a lidem, kteří ve firmě už jsou, role
u členství zůstala.

**Ale novým lidem ji aplikace přestala vyplňovat.** Kdyby někdo takový
úkol zadal ručně v databázi, komu dojde, by záviselo na tom, kdy ten
člověk do firmy přišel. To je horší než kdyby nedošel nikomu.

**Co jsem vybral:** nesahat na to. `tasks.role_id` a
`task_templates.role_id` zůstávají, `dokoncit_ukol` se nemění.
Přidat vedle nich `position_id` je nová funkce, ne přepnutí — a udělat
ji potichu při zásahu do jádra oprávnění je přesně ten druh práce,
u které se pak nedá poznat, co byl záměr.

**Rozhodni, co s tím:**

**a) Zahodit.** „Úkol pro roli" nikdy nikdo nezadal, obrazovka na to
není. `tasks.role_id` se přestane používat (nemazat — pravidlo
o nasazených migracích) a v `dokoncit_ukol` ta větev zmizí.

**b) Převést na zařazení.** `tasks.position_id` už existuje a používá
se; stačilo by, aby `dokoncit_ukol` počítal doručení i podle něj.
Je to pár řádků a „úkol pro všechny číšníky" dává v provozu smysl.

**Co bych vybral:** **b)**, ale až samostatně — je to funkce navíc, ne
oprava.

---

## 9. „Bylo vám přiděleno oprávnění" se pořád posílá při vzniku členství

**Vzniklo:** 9. 9. 2026, tamtéž.

Spoušť `app.upozorni_na_clenstvi` visí na tabulce `memberships`. Dokud
oprávnění nesla role u členství, byl to ten správný okamžik: zpráva
odešla přesně tehdy, když člověk oprávnění dostal.

Po přepnutí nese oprávnění **zařazení u zaměstnance**. Přidělení tedy
může nastat jindy než vznik členství — typicky později, když Šéfík
člověku zařazení doplní.

**Co jsem vybral (nejopatrnější):** spoušť zůstává na členství a nově
se ptá, jestli ten člověk vůbec nějaké právo má; když nemá, zprávu
neposílá. Kdo dostane zařazení až po přijetí pozvánky, se to tímhle
kanálem nedozví — **ale okno „čeká na oprávnění" u vedoucího funguje
dál** a nikomu se nic neposílá zbytečně.

**Alternativa:** spoušť i na `employees` (změna `position_id`
nebo `je_majitel`) a na `employee_permissions`. Je to nové chování,
ne přepnutí, a hlavně by to znamenalo posílat zprávu i při opravě
překlepu v zařazení.

V kódu je to označené `-- ROZHODNOUT:` v
`supabase/migrations/20260909100000_zarazeni_jadro.sql`.

---

## 10. Strop u zařazení se ptá na firemní úroveň — i vedoucího pobočky

**Vzniklo:** 9. 9. 2026, tamtéž.

Zařazení platí za celou firmu (`positions` nemá `branch_id`), takže
spoušť `trg_strop_zarazeni` se ptá `app.smi_pridelit(..., 'tenant')`:
kdo přiděluje zařazení, musí mít všechna jeho práva **na firemní
úrovni**.

**Důsledek:** vedoucí pobočky se `people.manage` jen na své pobočce
nepřeřadí pod zařazení nikoho, ani na vlastní pobočce.

**Je to opatrnější strana, ne díra.** Člověk se zařazením a rozsahem
jedné pobočky má práva jen tam, takže by teoreticky stačilo ptát se na
tu pobočku. Jenže rozsah se dá později rozšířit — a v tu chvíli by ta
práva platila všude, aniž by o tom kdokoli s firemním rozsahem
rozhodl.

**Dnes to nikoho neblokuje:** správu lidí po pobočkách firma zatím
nikomu nedala (`krok7_scenar` na to má vlastní kontrolu a je u ní
napsané, že je to zavřenější, než pravidlo žádá).

**Až se to stane**, řekni — je to jeden parametr.

---

## 11. Checklist „každou směnu" — podle čeho poznat, čí je směna?

**Vzniklo:** 23. 9. 2026, Checklisty 2.0 (větev `checklisty-2-0-mockup`).

Zadání chce checklist, který se založí a přidělí **na každou směnu**
(např. „Předávka baru" při každém střídání). V editoru šablony tahle volba
je, ale běhy se pro ni **samy nezakládají ani nepřidělují** — chová se
jako „ručně".

**Proč:** směna dnes nemá vazbu na úsek (kuchyň, bar…). Obě cesty, jak
ji získat, mají háček:

- nový sloupec `shifts.usek_id` — schéma navíc, které se musí zpětně
  dovyplnit u všech starých směn,
- úsek člověka (`employees.usek_id`) — zaskakující kolega nebo brigádník
  bez úseku by dostal cizí checklist, nebo žádný, a nikdo by to nepoznal.

> **ROZHODNUTÍ ŠÉFÍKA (23. 9.): „Zatím bez automatiky."** Schéma je
> připravené, zakládání a přidělování čeká na tuhle odpověď.

**Až se rozhodne**, je to jedna větev v `vytvorit_naplanovane_checklisty()`
(dnes ji výslovně přeskakuje, `krok53_scenar` to hlídá kontrolou
„ruční a každá směna: žádný běh").

---

## 12. Smí vedoucí potvrdit checklist, který sám dokončil?

**Vzniklo:** 23. 9. 2026, tamtéž.

U šablony s „vyžaduje potvrzení vedoucím" dnes **nejde potvrdit vlastní
běh** — kdo checklist uzavřel, ten ho nepotvrdí, i když má `tasks.manage`.

**Proč jsem vybral přísnější variantu:** zadání (bod 31) popisuje dvojí
kontrolu jako dvě různé osoby. Kdyby šlo potvrdit sám sobě, „kontrola"
by v malé směně byla jen druhé kliknutí téhož člověka.

**Co to znamená v provozu:** když na směně není druhý člověk
s `tasks.manage`, potvrzení počká na dalšího vedoucího. Checklist je
uzavřený (záznam platí), jen visí jako „čeká na potvrzení".

**Když to má být jinak**, je to jedna podmínka v `potvrdit_checklist`
(`supabase/migrations/20260923160000_checklisty_rpc.sql`) a jedna kontrola
v `krok51_scenar` („Petra svůj běh sama nepotvrdí").

---

## 13. Plánované úlohy běží na GitHubu nespolehlivě — přesunout do databáze?

**Vzniklo:** 23. 9. 2026 večer, ověření po nasazení Checklistů 2.0.

GitHub Actions hodinový plán nedodržuje: `zapomenuty-odchod.yml`
(cron každou hodinu) má od 20. 9. 16 běhů místo zhruba 72, s mezerami
3–6 hodin. Stejně na tom budou nové úlohy `checklisty-naplanovat`
a `checklisty-terminy`:

- dnešní checklisty podle rozvrhu se můžou založit **o hodiny později**,
- upozornění „blíží se termín" hlídá okno hodinu dopředu — při
  několikahodinové mezeře **většinou propadne**; „po termínu" přijde
  s víc než hodinovým zpožděním,
- totéž už dnes platí pro „zapomenutý odchod".

**Co navrhuji:** rozšíření `pg_cron` přímo v Supabase — databáze si
funkce (`vytvorit_naplanovane_checklisty`, `ohlasit_checklisty_terminy`,
zapomenutý odchod) spouští sama, bez GitHubu, bez HTTP a bez tajemství.
Je to ale **změna nastavení ostré databáze** (zapnutí rozšíření a plán
úloh), proto ji nedělám bez rozhodnutí.

**Co jsem vybral do té doby:** nic neměním; úlohy běží přes GitHub jako
`zapomenuty-odchod`. Varování je v hlavičce `checklisty-naplanovat.yml`.

**Když se rozhodne pro pg_cron**, je to jedna migrace (`create extension
pg_cron` + `cron.schedule` pro tři funkce) a smazání tří workflowů.

---

## 14. Zakládání účtů v Supabase: zapnuté, nebo jen přes pozvánku serverem?

> **UZAVŘENO 24. 9. odpoledne — opravou, ne rozhodnutím.** Ukázalo se, že
> příčina nebyla v nastavení Supabase, ale v aplikaci (stránka pozvánky
> posílala nového člověka na přihlašovací stránku, která účty nezakládá).
> Oprava (PR #73) jde druhou cestou níž: účet zakládá server jen pro
> adresu z platné pozvánky. „Allow new users to sign up" má zůstat
> **vypnuté** — zámek „jen na pozvánku" drží ono, ne aplikace. Text níž je ranní a jeho předpoklad („od 5. 9. je podle logů
> vypnuté") neplatí — viz hlášení [24. 9.](stav-2026-09-24.md#skutečná-příčina-a-oprava).

**Vzniklo:** 24. 9. 2026 ráno — Juli Yaniv se nemohla přihlásit (hlášení
[24. 9.](stav-2026-09-24.md)).

Nový člověk dostane účet ve chvíli, kdy poprvé přijímá pozvánku
(`app/pozvanka/[token]/akce.ts`, `signInWithOtp` bez `shouldCreateUser:
false`). To funguje jen se zapnutým **„Allow new users to sign up"**
v Supabase. Od 5. 9. je podle logů vypnuté — nikdo nový se nedostal dovnitř.

**Dvě cesty:**

- **Zapnout** (rychlé, doporučeno teď): pár kliknutí, postup v hlášení
  24. 9. Do Foodtabu se dál dostane jen ten, kdo přijme pozvánku.
  Zbytkové riziko: technicky zdatný člověk si přes rozhraní Supabase může
  založit **prázdný** účet bez přístupu k čemukoli (a přihlašovací služba
  mu pošle e-mail — spotřebovává limit pošty).
- **Nechat vypnuté a zakládat účty serverem** (úprava aplikace, zhruba
  půl dne i s testy): při přijetí platné pozvánky založí účet server
  (klíč `service_role`, jen pro adresu z pozvánky) a pošle přihlašovací
  kód. Pak neexistuje žádná cesta, jak si účet založit bez pozvánky.

**Co jsem vybral do té doby:** nic neměním — nastavení je na Šéfíkovi.
Pro Juli stačí dnes zapnout (nebo náhradní cesta „Add user").

**Když se rozhodne pro druhou cestu**, napiš — upravím přijetí pozvánky,
přidám scénář a pak jde zakládání účtů zase vypnout.

---

## 15. Záloha člověku bez pobočky — jak ji potvrdí PINem na tabletu?

**Vzniklo:** 24. 9. 2026 večer, při opravě „u zaměstnanců, kteří na to
mají práva, mi nejdou vyplácet zálohy" (hlášení [24. 9.](stav-2026-09-24.md#zálohy--nešly-vyplácet)).

Po opravě jde zálohu vyplatit i lidem **bez domovské pobočky** (Andrea
Mikulová, Edita) a zaskakujícím — zaúčtuje se na pobočku, kde se
hotovost předává, a kiosek té pobočky ji ukáže k potvrzení. **Potvrdit
PINem ji ale tablet dovolí jen tomu, koho pozná**: domovským lidem
pobočky a lidem se směnou tam včera/dnes/zítra (`app.pin_lide_pobocky`).
Kdo nemá pobočku ani směnu v těchhle třech dnech, zálohu dostane, ale
na tabletu ji nepotvrdí — zůstane „nepotvrzená".

**Co jsem vybral do té doby:** nic neměním na kiosku. Záloha se vyplatí
a zapíše; nepotvrzená je vidět v Zálohách.

**Varianty, když to má být jinak:**
- tablet pozná i každého, kdo má na téhle pobočce **dnes nepotvrzenou
  zálohu** (úzké, jen pro potvrzení),
- nebo pozná i **všechny lidi bez pobočky** (ne majitele) — pozor, mění
  to i hlídání shody PINů na pobočce.

> **Doplněno 25. 9. 2026:** kdo má **účet**, potvrdí takovou zálohu nově
> **ve svém telefonu** (Docházka → karta „Máte nepotvrzenou zálohu") a za
> kohokoli ji potvrdí **majitel** (Docházka → Zálohy). Otevřené zůstává jen
> pro brigádníky bez účtu, kteří na tabletu nejsou poznaní — za ně dnes
> může potvrdit majitel.

---

## 16. Výplata záloh přímo z kiosku (tabletu) s PINem vydávajícího?

**Vzniklo:** 25. 9. 2026 ráno, zadání majitele: „a nebo na kiosku udělat
kartu zálohy a vše řešit přes kiosek".

**Co je hotové (25. 9.):** záloha se vyplácí v aplikaci (Docházka →
Zálohy, právo „Vyplácet zálohy"); příjemci s účtem přijde upozornění
a potvrdí ji **ve svém telefonu**, nebo dál **PINem na tabletu**; majitel
ji umí potvrdit **za kohokoli**; kdo zálohu vydal, dostane zprávu, že je
potvrzená — ať se potvrdilo kteroukoli cestou (i PINem na tabletu).

**Co jsem NEudělal:** kartu „Vyplatit zálohu" na tabletu, kde by
vydávající zadal svůj PIN, vybral člověka a částku.

**Proč ne bez rozhodnutí — rizika:**
- **PIN je 4–6 číslic.** Dnes PIN na tabletu dokládá jen „tohle jsem já,
  přišel jsem / beru si svou zálohu". Kdyby otevíral i **vydávání peněz**,
  stal by se z něj klíč k pokladně — a ten, kdo ho odkouká u baru (tablet
  stojí na pultě, PIN se ťuká před lidmi), může vydávat zálohy komukoli.
- **„Kdo vydal" by byl jen PIN.** V aplikaci je vydávající přihlášený účet
  (heslo / kód z e-mailu, jeho telefon). Na tabletu by to byla jen čtyři
  čísla — záznam „vyplatila Petra" by znamenal „někdo znal Petřin PIN".
- **Zneužití u baru.** Vydávající i příjemce stojí u téhož tabletu; kdo
  zná PIN kolegy s právem vydávat, vyplatí si zálohu sám sobě a sám si ji
  svým PINem potvrdí. Dnes tomu brání, že výplata chce přihlášený účet
  s právem a potvrzení PIN příjemce — dvě různé věci, dva různí lidé.
- Zámek po pěti špatných PINech dnes chrání potvrzení a píchání;
  u vydávání peněz by bylo potřeba přísnější (a hlídat i hádání PINů lidí
  s právem vydávat).

**Varianta, kdyby se to chtělo:** tablet jen **nabídne** zálohu k vydání
(člověk, částka) a vydávající ji **odklikne ve svém telefonu** (přihlášený
účet s právem) — tablet by byl jen „obrazovka u pultu", peníze by dál
pouštěl účet, ne PIN. Nebo PIN vydávajícího delší (6 číslic) + strop
částky z tabletu + zpráva majiteli o každé výplatě z tabletu.

**Co platí do rozhodnutí:** výplata jen v aplikaci, potvrzení v telefonu,
PINem na tabletu nebo majitelem. Nic na kiosku se nemění (kiosek dál
ukazuje dnešní nepotvrzené zálohy k potvrzení PINem).

---

## 17. Má výzva „potvrďte zálohu" zazvonit i mimo směnu?

**Vzniklo:** 25. 9. 2026, potvrzení záloh v telefonu.

Upozornění na vyplacenou zálohu (příjemci) a na potvrzení (vydávajícímu)
jde přes frontu doručení s **běžnou** prioritou. **V aplikaci (zvoneček)
je vidět hned vždycky.** Na telefon (push) je to složitější:

- **Hned** přijde jen tomu, kdo je právě v práci (otevřený příchod),
  a majiteli.
- Kdo v práci není, tomu push **čeká na příští příchod na směnu**.
  Čekání **starší než 48 hodin propadá** (stejné pravidlo jako u všech
  upozornění): záloha vydaná v pátek po odchodu, další směna v pondělí —
  výzva „potvrďte zálohu" na telefon **nepřijde vůbec**, zůstane jen ve
  zvonečku. Propadne i tehdy, když si ji člověk mezitím přečte
  v aplikaci.
- **Potvrzení PINem na tabletu** push hned neplánuje (tablet není
  přihlášený účet a aplikace se po něm nevolá). Vydávající dostane push
  až s **plánovačem**, který dnes běží zhruba jednou za 3–6 hodin
  (měřeno 23. 9.). Po potvrzení v telefonu nebo majitelem jde push hned.

**Co jsem vybral do té doby:** běžná priorita. „Naléhavé" by na obrazovce
svítilo jako NALÉHAVÉ a obcházelo by klid mimo směnu — záloha tak
naléhavá není. Když ji člověk potvrdí jinak (PINem, majitel), nebo když
ji někdo stornuje, čekající push se zruší, takže mu po příchodu nepípne
výzva k něčemu, co už neplatí.

**Když to má být jinak:**
- *zazvonit i mimo směnu:* jedna změna v databázi — pro druhy `zaloha.*`
  pouštět push hned bez ohledu na směnu (stejnou cestou, jakou to dnes
  dělá majitel), bez označení NALÉHAVÉ. Tím odpadne i propadání po 48 h.
- *po PINu na tabletu hned zpráva vydávajícímu:* tablet by potvrzení
  posílal přes serverovou akci aplikace, která po úspěchu naplánuje push
  (jako dnes telefon a majitel). Je to změna na kiosku, proto ne bez
  rozhodnutí — souvisí s otázkou 16.

---

## 18. Pozvánka pro člověka, který už účet má — přesun, odebrání z firmy

**Vzniklo:** 25. 9. 2026, hlášení majitele ve 14:38 (Kateřina Jirášková
nemá práva, okno „čeká na oprávnění" píše „Nový člověk" a odkaz otevře
holé Lidi). Čísla 16 a 17 si bere větev záloh (PR #83).
**Kde je to v kódu:** `supabase/migrations/20260925150000_pozvanka_druhy_ucet.sql`
(hlavička), `lib/ceka-na-opravneni.ts`, `app/[rozsah]/ceka-na-opravneni.tsx`.

**Co se stalo:** Kateřina má dva účty. Pozvánku na první adresu přijala
a její řádek v Lidech se s tím účtem propojil. Pak dostala čtyři
pozvánky na druhou adresu pro TENTÝŽ řádek. Přijetí řádek potichu
nepřepojilo (už účet měl), ale členství vzniklo — druhý účet byl ve
firmě bez jediného práva.

**Co jsem vybral (nejopatrnější varianta):**

1. Pozvánka pro člověka, který už má JINÝ účet, se nepřijme: „V téhle
   firmě už máte jiný účet (k***@email.cz). Přihlaste se jím, nebo
   požádejte majitele o novou pozvánku." Členství nevznikne.
2. Pozvánka na JINOU adresu pro člověka s účtem je **přesun**. Vystaví
   ji jen majitel, nikdy pro majitele. Po přijetí má řádek v Lidech nový
   účet, starý účet má ve firmě pozastavené členství (nesmaže se).
   Směny a docházka zůstávají, visí na člověku, ne na účtu. Kdyby se
   řádek mezitím přepojil jinam, pozvánka neplatí.
3. Vedoucí se správou lidí přesun nevystaví. Pozvánku na TUTÉŽ adresu,
   jakou účet má, vystavit smí (přesun to není).
4. Okno „čeká na oprávnění" a nová karta v Lidech ukazují jméno z Lidí
   (jinak e-mail), kontakt a důvod. Tlačítko vede na oprávnění toho
   člověka, u zařazení bez práv na to zařazení. U účtu bez řádku v Lidech
   nebo se smazaným řádkem se nabízí „Odebrat z firmy" (pozastaví
   členství, s potvrzením).
5. Smazání člověka v Lidech pozastaví jeho členství, obnovení ho vrátí.
6. Účet u existujícího člověka v Lidech se přímým zápisem nepřepojí ani
   neodpojí, ani majitelem — jen přijetím pozvánky. Do dneška to šlo
   každému se správou lidí (i odpojit majitele od jeho řádku).

Po nezávislé kontrole 28. 9. přibylo:

7. Účet, který ve firmě UŽ PATŘÍ k člověku v Lidech (živému i
   smazanému), žádnou další pozvánku pro někoho jiného nepřijme — ani
   pozvánku BEZ člověka. Ta dřív přepsala rozsah, pobočky i stav jeho
   členství bez stropu: vedoucí tak mohl kolegovi rozšířit rozsah nad
   svůj, vrátit pozastavené členství, nebo jedinému majiteli zúžit
   rozsah na jednu pobočku a zamknout ho. (Stará díra, od 1. 9.)
8. **Obnovení** smazaného člověka má strop: obnovit smí jen ten, kdo by
   mu jeho práva směl přidělit (jako přeřazení). **Majitele** v Lidech
   smaže jen majitel. **Tvrdé smazání** záznamu přes API je zavřené
   (aplikace ho nepoužívá). Bez toho by vedoucí smazáním a obnovením
   vrátil přístup člověku, kterému ho majitel pozastavil, a smazáním
   vyřadil druhého majitele z firmy.
9. **Zrušit pozvánku** jde v Lidech (karta „Čekající pozvánky",
   s potvrzením). Přesun zruší jen majitel. Dřív zrušení šlo jen přímo
   přes API a po zavření zápisu do pozvánek by nešlo vůbec.
10. Okno „čeká na oprávnění" u účtu bez řádku v Lidech nabízí „Pozvat
    z Lidí" (formulář pozvánky rovnou rozbalený). Člen firmy bez práv
    (druhý Kateřinin účet) vidí čekající pozvánku i na obrazovce „Účet
    je hotový" a přijme ji tam — nemusí hledat e-mail.

**Rozhodnout:**

- **a)** Má jít účet „bez řádku v Lidech" propojit s někým přímo z okna?
  Zatím NE: byla by to druhá cesta vedle pozvánky, bez kontroly adresy.
  Okno místo toho odkáže na formulář pozvánky v Lidech („Pozvat
  z Lidí" → vybrat člověka → adresa účtu). Když ten člověk už účet má,
  je to přesun a vystaví ho jen majitel.
- **b)** Smí přesun vystavit i někdo jiný než majitel (třeba Provozní)?
  Zatím jen majitel.
- **c)** Kdo spravuje lidi, smí dál členství jiných upravit i smazat
  přímo (i druhého majitele, pokud není poslední). „Odebrat z firmy" je
  pohodlí s kontrolami, ne jediná cesta. Zavřít to jako u pozvánek?
- **d)** E-mail „někdo přijal pozvánku" (`komu_ohlasit_prijeti`) pořád
  počítá „čeká" podle staré role, od 9. 9. tedy nespolehlivě. Opravit?
- **e)** Obnovení smazaného člověka vrací i členství, které se pozastavilo
  jinak (majitelem, „Odebrat z firmy"). Od 28. 9. má ale strop — obnovit
  smí jen ten, kdo by mu jeho práva směl přidělit, tedy i členství
  vrátit přímo. Obnovit v aplikaci dnes nejde vůbec; jde to přímým
  zápisem přes API (ten strop hlídá) nebo ručně v databázi. Chcete
  v Lidech tlačítko „Obnovit"?
- **f)** Smazaný člověk přestane být členem firmy — a kolegové pak nevidí
  jeho profil. Autor starého oznámení na nástěnce, kterého mezitím
  smazali, zůstane bez jména (Lidé, rozpis a docházka berou jména ze
  záznamu zaměstnance, tam se to neděje). Stojí to za úpravu?
- **g)** Sdělení mimo rám („Účet zatím nepatří k žádné firmě", „Firmu se
  nepodařilo načíst", „Sem nemáte přístup", „Není kam vás pustit",
  čekající pozvánka, „Účet je hotový") mají od teď odhlášení s dotazem
  (`app/cesta-ven.tsx`, kontrola #85). Je to vlastní malá kopie, protože
  sdílené `components/shell/Odhlaseni.tsx` je zatím jen ve větvi #85.
  Až bude na main, nahradit? (Navrhuji ano — jedno odhlášení, jedna
  věta.) Moje údaje jsou u sdělení jen tam, kde člověk firmu má; bez
  firmy ukážou Moje údaje zase jen „Účet zatím nepatří k žádné firmě".
- **h)** Pozvánka BEZ člověka z Lidí (přes API, ne z obrazovky) dál
  vyrobí člena bez záznamu — je to záměr z 1. 9. (krok7, krok12). Okno
  ho pak ukáže jako „Účet není propojený s nikým v Lidech". Zakázat?
  V ostré databázi 25. 9. žádná taková čekající pozvánka nebyla. Účet,
  který v Lidech JE, ji od 28. 9. nepřijme (bod 7).
- **i)** Účet, jehož člověk je v Lidech SMAZANÝ, nepřijme pozvánku pro
  nový záznam („smazat a založit znovu" — v ostré databázi lucka
  a Láďa). Hláška pošle majitele za správcem Foodtabu: obnova smazaného
  v aplikaci není a přepojit účet by znamenalo sáhnout na smazaný
  záznam (a s ním na historii toho účtu). Má jít smazanému záznamu
  účet odpojit a přepojit na nový — s auditem?
- **j)** **Přihlašovací adresu** účtu aplikace měnit neumí. Moje údaje
  mění kontakt v Lidech, ne účet. Majiteli ji dnes změní jen správce
  Foodtabu (hláška u pozvánky to tak i říká). Ostatním se adresa
  „mění" přesunem (bod 2). Chcete změnu adresy účtu v Mých údajích
  (s ověřením nové adresy kódem)?

**Kateřina v ostré databázi zůstává, jak je** (dva účty, oba aktivní).
Ručně se nic neopravuje. Po nasazení to majitel udělá v aplikaci:
buď pošle z Lidí novou pozvánku na gmail (přesun — přístup přejde na
gmail, účet `k***@email.cz` se od firmy odpojí; Kateřina ji přijme
z odkazu v e-mailu, nebo se přihlásí gmailem a přijme ji na obrazovce
„Účet je hotový"), nebo v okně „čeká na oprávnění" u gmailového účtu
zvolí „Odebrat z firmy" (Kateřina pak zůstane u `k***@email.cz`).
Adresu přesunu zkontrolujte dvakrát; překlep jde v Lidech zrušit
(„Čekající pozvánky").

---

Otázka 18 vznikla 25. 9. 2026 u pozvánky pro člověka s jiným účtem
(PR #87). Otázky 19–24 vznikly 27. 9. 2026 u rešerše Komunikace (viz
`docs/komunikace-stav-a-plan-2026-09-27.md`), otázky 25–33 téhož a
následujícího dne u docházky člověka po dnech (úprava a storno úseků;
migrace `20260927110000_dochazka_smeny_cloveka.sql`, obrazovka
`/[rozsah]/dochazka/clovek/[id]`), otázky 34–38 zase u Komunikace —
čísla 25–29 už mezitím zabrala docházka, proto pokračují od 34.

## 19. Upozornění na změnu směny: hned při uložení, nebo až při vydání rozpisu?

**Vzniklo:** 27. 9. 2026, rešerše Komunikace
(`docs/komunikace-stav-a-plan-2026-09-27.md`, rozpor R1).

Dne 1. 9. bylo zadáno, že upozornění na směny odchází **až při vydání
rozpisu, ne při každé úpravě** (`docs/upozorneni-smeny-zadani.md`),
8. 9. zopakováno. Aplikace dnes posílá upozornění „změna směny" **už při
uložení** směny v rozpisu, který ještě není vydaný, a při vydání přijde
ještě souhrn „rozpis vydán". Člověk se tak může dozvědět o směně, kterou
vedoucí teprve zkouší, a pak dostat druhou zprávu.

**Co platí do rozhodnutí:** beze změny. Směny se bez důvodu nepřestavují
(zadání 20. 9.). Obrácení by navíc mohlo spolknout upozornění na změnu
už vydaného rozpisu — a to je horší než jedno upozornění navíc.

**Když to má být jinak:**
- *jen při vydání:* dokud rozpis není vydaný, změna nikomu nic nepošle;
  po vydání jde každá další změna hned (to, co bylo zadáno 1. 9.). Je to
  změna ve Směnách a v jedné databázové funkci, s vlastním scénářem.
- *nechat, jak je:* jen se opraví dokumentace, aby zadání z 1. 9.
  neslibovalo něco jiného.

---

## 20. Má „důležitá změna směny" pípnout na telefon i mimo směnu?

**Vzniklo:** 27. 9. 2026, rešerše Komunikace (rozpor R2).

Nastavení → Firma → „Důležité změny směn" slibuje, že změna směny
začínající do několika hodin „se dostane k člověku i mimo pracovní
dobu". Ve skutečnosti se jen označí jako důležitá a **na telefon čeká
na příchod na směnu** jako každá běžná věc. Mimo směnu dnes vyruší jen
naléhavá zpráva, kritický úkol z checklistu a cokoli majiteli.

Zadání se tu rozcházejí: 17. 9. a Směny 2.0 (19. 9.) chtějí, aby
důležitá změna směny mohla přijít i mimo pracovní dobu; zadání 20. 9.
říká „neposílej agresivní push mimo pracovní dobu", výjimka jen naléhavé.

**Co platí do rozhodnutí:** nepípne. Text v Nastavení se opraví, aby
říkal pravdu (důležitá = zvýrazněná, do telefonu počká na směnu).

**Když to má být jinak:** jedna změna v databázi — upozornění na směnu
s prioritou „důležitá" pouštět do telefonu hned, stejnou cestou jako
naléhavé, ale bez označení NALÉHAVÉ. Firma si pak nastavením hodin sama
určí, co je „důležité".

---

## 21. Noční klid podle hodin? A má čekající upozornění propadat po 48 h?

**Vzniklo:** 27. 9. 2026, rešerše Komunikace (rozpor R3, pravidlo 48 h).

Upozornění do telefonu dnes řídí jen **skutečná směna** (otevřený
příchod v docházce): v práci chodí hned, mimo ni čeká na příchod.
Zadání 1. 9. a 16.–17. 9. chtěla navíc **noční klid podle hodin**
(např. 22:00–7:00) jako nastavení firmy — to nikdy nevzniklo. Směna
nepokrývá noční směnu ani brigádníka, který nepíchá.

Druhá věc: čekající upozornění **propadá po 48 hodinách** (zůstane jen
ve zvonečku). To je moje pravidlo z 21. 9., schválené nikdy nebylo.
Kdo má volno přes víkend, v pondělí na telefon nedostane nic z pátku.

**Co platí do rozhodnutí:** jen vazba na směnu; 48 h platí.

**Když to má být jinak:**
- *noční klid:* nastavení firmy „od–do"; v tu dobu nepípne nic kromě
  naléhavého. Doplní vazbu na směnu, nenahradí ji.
- *48 h:* jiná lhůta (např. 7 dní), nebo nepropadat vůbec a při příchodu
  poslat jeden souhrn.

---

## 22. Kdo smí komu psát?

**Vzniklo:** 27. 9. 2026, rešerše Komunikace (rozpor R8).

Zadání 16. 9. chtělo samostatná práva na druhy zpráv (osobní, pobočce,
celé firmě, mezi pobočkami, vedení, naléhavá); 17. 9. „zaměstnanec ↔
zaměstnanec, pokud to firemní pravidla dovolují" a „pobočka → pobočka
jen oprávnění". Dnes smí **každý s účtem napsat komukoli ve firmě**.
Zpřísnění se 21. 9. zkoušelo a vrátilo, protože bez vašeho rozhodnutí
by se někomu tiše vzala možnost, kterou dnes má.

**Co platí do rozhodnutí:** každý komukoli ve firmě. Naléhavou zprávu
smí jen ten, kdo má právo.

**Když to má být jinak:** řekněte, kdo smí psát komu (např. „zaměstnanec
jen lidem své pobočky a vedení; mezi pobočkami jen vedoucí"). Udělá se
to jako práva v Zařazení, ne podle role.

---

## 23. Naléhavé zprávy: strop a povinné „proč"?

**Vzniklo:** 27. 9. 2026, rešerše Komunikace (rozpor R20).

Zadání 16. a 17. 9. chtěla, aby naléhavé zprávy měly **strop** (aby se
jimi nedalo zaplavit lidi mimo směnu) a aby záznam nesl i **proč**.
Nic z toho není a nikdo to nezrušil. Dnes: naléhavou smí jen ten, kdo
má právo, musí ji potvrdit a jde do záznamu (kdo, komu, kdy, bez textu).

**Co platí do rozhodnutí:** bez stropu, bez „proč".

**Když to má být jinak:** řekněte číslo (např. „nejvýš 3 naléhavé za
hodinu na odesílatele, pak jen běžné") a jestli má být „proč" povinné
pole. Obojí je malá změna s vlastním scénářem.

---

## 24. Odhlášení na sdíleném telefonu — vypnout upozornění do toho telefonu?

**Vzniklo:** 27. 9. 2026, rešerše Komunikace (nález z 22. 9.).

Kdo si zapne upozornění do telefonu, má je zapnutá pro **ten prohlížeč
v tom telefonu**. Odhlášení je dnes nevypne. Na služebním telefonu, který
koluje mezi lidmi, by tak další člověk viděl na zamčené obrazovce
upozornění předchozího (jen nadpis typu „Nová zpráva", nikdy text).

**Co platí do rozhodnutí:** odhlášení upozornění nevypne.

**Když to má být jinak:** při odhlášení se upozornění do toho telefonu
zruší; po dalším přihlášení je člověk zapne znovu jedním klepnutím.

---

## 25. Smí vedoucí upravit nebo stornovat SVOU vlastní docházku?

**Vzniklo:** 27. 9. 2026, úprava úseků.

Vedoucí s právem spravovat docházku by si jinak mohl sám prodloužit
směnu, a zápis by byl jeho vlastním jménem.

**Co jsem vybral do té doby:** ne. Úprava i storno vlastního úseku
projdou jen **majiteli**; vedoucímu je databáze odmítne větou „Vlastní
docházku si upravit nemůžete — udělá to majitel nebo jiný vedoucí."
a obrazovka mu u vlastních úseků tlačítka nekreslí.

**Pozor na rozpor:** starý ruční zápis na Docházce
(`zapsat_rucni_dochazku`) vedoucímu zapsat vlastní příchod či odchod
dnes **dovoluje**. Sjednotit (zakázat i tam), nebo tady povolit?

**Druhá cesta, už zavřená (28. 9.):** stará funkce
`stornovat_dochazku` (storno jednoho záznamu z 2. 9.) měla pro
přihlášené EXECUTE a pravidlo „vlastní jen majitel" v ní nebylo —
vedoucí si stornem vlastního odchodu na oběd a příchodu po obědě udělal
z 8–12 a 13–17 jeden úsek 8–17 (+30 min). Aplikace ji nevolá, takže jí
migrace `20260927110000` EXECUTE odebírá (tělo se nemění). Kdyby se
měla vracet, musí do ní dostat pravidla storna úseku.

## 26. Má zaměstnanec dostat upozornění, když mu vedoucí úsek upraví nebo stornuje?

**Co jsem vybral do té doby:** žádné nové upozornění. Zaměstnanec to
uvidí v **Můj účet → Moje úseky** u dne („upraveno", kdo a proč,
přeškrtnutý původní záznam). Audit má souhrnný řádek
`attendance.usek_upraven` / `attendance.usek_stornovan`.

**Když to má být jinak:** upozornění do zvonečku (a případně push) při
každé úpravě — jedna věc navíc ve funkcích úpravy, druh upozornění je
potřeba založit.

## 27. Mají jít upravovat i minulé, už vyplacené měsíce?

**Co jsem vybral do té doby:** jde to, s pruhem „Uzavřený měsíc — úprava
změní už spočítanou mzdu" nahoře a s auditem. Uzávěrka mezd v aplikaci
není, takže nic zamknout nejde.

**Když to má být jinak:** zamknout po výplatě (potřebuje „uzávěrku"
měsíce jako nový údaj), nebo úpravu minulého měsíce povolit jen
majiteli.

## 28. Doplnit „kdo zapsal" u deseti ručních záznamů stornovaných 2. 9.?

Spoušť dosud při každé změně záznamu přepsala „kdo ho zapsal" na toho,
kdo změnu udělal. U deseti ručních záznamů stornovaných 2. 9. (migrace
bez přihlášeného) je proto zadavatel prázdný, i když ho audit
„attendance.manual" zná. Spoušť je od `20260927110000` opravená, ale
jen do budoucna.

**Co jsem vybral do té doby:** data se nemění. Doplnit se to dá jednou
migrací z auditu, ale je to zásah do ostrých dat — bez rozhodnutí ne.

## 29. Nejdelší úsek 24 h? A má úprava umět přesunout úsek do jiného provozního dne?

**Co jsem vybral do té doby:**
- úsek delší než 24 hodin databáze odmítne,
- příchod, který by po úpravě patřil do jiného **provozního** dne (třeba
  pekař v 4:30 při začátku dne v 5:00), odmítne s radou úsek stornovat
  a zapsat nový v tom dni.

Důvod: přesun mezi dny mění párování i měsíc mzdy (pravidlo 12) a dva
kroky (storno + nový) jsou v auditu čitelnější.

## 30. Kdo smí vidět úseky člověka? Stačí právo na mzdy?

**Co jsem vybral do té doby:** úseky vidí jen ten, kdo **čte docházku**
(`attendance.read`) — po záznamu, jako všude jinde v docházce (vedoucí
pobočky jen svou pobočku). Peníze po dnech navíc chtějí `payroll.read`.
Účetní jen s právem na mzdy úseky nevidí (Výdělky ano).

## 31. Zavřít úplně přímý zápis do docházky (INSERT mimo funkce)?

Úprava a mazání záznamů přímo v tabulce jsou od `20260927110000`
zavřené (šly obejít: přepsat čas, smazat, „odstornovat" — u píchnutí
bez auditu).

**INSERT je zúžený na sedm sloupců** (`tenant_id, branch_id,
employee_id, kind, occurred_at, source, note`) — přesně ty, na kterých
stojí dva starší scénáře (krok2, krok6). Dřív šel na VŠECH sloupcích:
vedoucí uměl vložit záznam „stornovaný majitelem" s vlastním důvodem,
„opravu" (`nahrazuje`), „PIN na tabletu" nebo záznam s jiným provozním
dnem (`business_date` spoušť nepřepíše) — a obrazovka by to ukázala
jako fakt, bez auditu. Zmizel i MAINTAIN z výchozích práv Supabase.
Scénář krok5 vkládal pod přihlášeným i `business_date` a `entered_by`;
je upravený tak, aby dál měřil politiku a omezení, a přibyla v něm
kontrola, že sloupec `entered_by` přihlášený do požadavku nenapíše.

**Co zůstává otevřené:** vedoucí přes rozhraní databáze pořád umí
vložit obyčejný záznam, který vypadá jako píchnutí (`source = 'app'`),
a audit ho nezapíše. **Doporučuji zavřít INSERT úplně v dalším kroku**
(krok2 a krok6 přepsat na superuživatele) — aplikace sama do tabulky
přímo nezapisuje nikde.

## 32. Má si člověk, který se píchl omylem, příchod sám odvolat?

Třeba do 5 minut na tabletu nebo v telefonu.

**Co jsem vybral do té doby:** ne. Stornovat úsek smí jen vedoucí
s právem spravovat docházku na té pobočce, nebo majitel (v bočním panelu
přehledu „Stornovat příchod…", na obrazovce člověka u úseku).

## 33. Sjednotit, kdy je člověk „v práci", s tím, jak páruje mzda?

**Vzniklo:** 28. 9. 2026, nezávislá kontrola.

Dvě pravidla se rozcházejí:
- `app.otevreny_prichod` (přehled „v práci", Dnes, kiosek, píchání)
  chce odchod **ostře později** než příchod a o pořadí shod nerozhoduje,
- automat mzdy (`app.worked_minutes`, `app.useky_dochazky`) spáruje
  i odchod ve **stejné chvíli** (úsek 0 min).

V ostré DB to 27. 9. nastalo: ruční příchod i odchod v 09:00:00.
Přehled ukazuje člověka „v práci od 27. 9.", mzda má úsek 0 min
a storno samotného příchodu databáze odmítne („Mezitím to někdo
změnil"), protože v automatu ten příchod otevřený není. Obdobně při
dvou otevřených příchodech přehled bere ten novější, automat ten starší.

**Co jsem vybral do té doby:** pravidla se nemění (týká se to kiosku
a píchání, to je samostatný krok). Boční panel přehledu u takového
příchodu storno nenabízí a pošle na obrazovku člověka; ta úsek 0 min
popíše slovy („Příchod a odchod ve stejnou chvíli — zkontrolujte
odchod"). U dvou otevřených příchodů panel stornuje ten pozdější
a řekne, podle kterého člověk v práci zůstane.

**Návrh:** `app.otevreny_prichod` přepsat na řádek „otevreny"
z `app.useky_dochazky` (odchod >= příchod, pořadí shod podle
`created_at`) a totéž v `lib/dochazka-dnes.ts`. Chce to kontrolu shody
nad kopií ostrých dat jako u mzdy.

---

## 34. Jak dlouho se zprávy uchovávají?

**Vzniklo:** 27. 9. 2026, rešerše Komunikace (zadání 3. 9.: „nevymýšlet,
jen nechat místo").

Zprávy, hlasovky a přílohy se dnes **nemažou nikdy** (smazání zprávy je
jen zrušení se stopou). Je to osobní údaj; doba uchování je rozhodnutí
firmy, ne programu.

**Co platí do rozhodnutí:** nic se nemaže.

**Když to má být jinak:** řekněte lhůtu (např. „zprávy 12 měsíců,
hlasovky 3 měsíce"). Mazání pak poběží samo podle data.

---

## 35. Zprávy na tabletu (kiosku) po PINu: dostavět, nebo zatím vypnout?

**Vzniklo:** 27. 9. 2026, rešerše Komunikace (rozpor R19).

Zadání 3.–6. 9.: tablet na baru ukáže jen, **kolika lidem** něco leží
(bez jmen), a obsah až po PINu, s odpočtem do zavření. V databázi to
6. 9. vzniklo, **obrazovka tabletu to ale nikdy nedostala** — nic v
aplikaci to nevolá. Funkce jsou přístupné bez přihlášení (tak tablet
funguje), chrání je klíč tabletu a PIN.

**Co platí do rozhodnutí:** zůstává, jak je.

**Když to má být jinak:**
- *dostavět:* obrazovka tabletu dostane „Zprávy čekají na N lidí" a po
  PINu přečtení s odpočtem.
- *vypnout:* databázová část se zavře (odebere se přístup), dokud ji
  nebudete chtít; návod, jak ji vrátit, zůstane v migraci.

---

## 36. Která upozornění smí člověk vypnout a chcete je i e-mailem?

**Vzniklo:** 27. 9. 2026, rešerše Komunikace (rozpor R7).

Dnes jde v Nastavení upozornění vypnout jen **vzkazy** a **Nástěnku**.
Změny směn nejdou vypnout (správně). Úkoly, checklisty, zálohy
a zapomenutý odchod (49 ze 118 upozornění v ostré verzi) vypnout nejdou.
Zadání 8. 9. chtělo i přepínač úkolů a **e-mail** (u směn zapnutý,
jinde vypnutý), zadání 16.–17. 9. kategorie Přímé zprávy / Směny / Úkoly
/ Oznámení / Marketing. E-mail jako kanál upozornění dnes neexistuje.

**Co platí do rozhodnutí:** vypnout jdou vzkazy a Nástěnka, e-mail ne.

**Když to má být jinak:** řekněte, co smí člověk vypnout (a co ne, např.
zálohy k potvrzení) a jestli chcete e-mail. U e-mailu se drží pravidla
z 8. 9.: jen naléhavé, souhrn nejvýš jednou za hodinu, v noci ticho,
v patičce jak vypnout.

---

## 37. Jazykový model pro návrh úkolu a přepis hlasovek?

**Vzniklo:** 27. 9. 2026, rešerše Komunikace (rozpor R5; otevřené
od 17. a 22. 9.).

Zadání 16.–20. 9. chtěla automatický přepis hlasovek a „AI návrh úkolu"
ze zprávy. Pravidlo 8 a zadání 3. 9. říkají, že z komunikace nejde do
jazykového modelu nic. 17. 9. jste zvolil „zatím bez AI přepisu". Návrh
úkolu dnes dělají jednoduchá pravidla (termín, priorita podle slov
v textu), bez modelu. Přepis hlasu do cizí služby znamená nového
dodavatele a smlouvu o zpracování osobních údajů.

**Co platí do rozhodnutí:** bez modelu; přepis vypnutý (z aplikace
zmizí věty, které to každému připomínají).

**Když to má být jinak:** řekněte, jestli ano, a pro co (jen přepis,
jen návrh úkolu, obojí) a kterého dodavatele. Mzdy, docházka a zálohy
do modelu nepůjdou nikdy.

---

## 38. Oznámení pobočky: má ho potvrdit i ten, kdo tam jen vypomáhá?

**Vzniklo:** 28. 9. 2026, oprava Komunikace po nezávislých kontrolách
(`docs/komunikace-stav-a-plan-2026-09-27.md`, oddíl 0.1).

Oznámení pro pobočku (např. „Zítra inventura na Perle") dnes **uvidí
každý, kdo na pobočku dosáhne** — i brigádník, který na Perle jen
vypomáhá a doma je na Baru. Upozornění, seznam „Nepotvrdili: …"
a od 28. 9. i štítek „Čeká na vaše potvrzení" a číslo ve zvonečku ale
berou jen lidi, kteří mají pobočku jako **domovskou**. Vypomáhající
oznámení na Nástěnce najde, jen na něj nečeká a nikdo ho neurguje.

Do 28. 9. se to rozcházelo: číslo a štítek počítaly každého, kdo
oznámení viděl, upozornění a „Nepotvrdili" jen domovské. Teď všechna
čtyři místa počítají stejně.

**Co platí do rozhodnutí:** jen domovská pobočka (stejně jako
upozornění z kanálu pobočky, plán P5). Nikomu to nepřidává povinnost,
kterou dnes nemá.

**Když to má být jinak:** „potvrzuje každý, kdo na pobočce dělá"
(podle přístupu k pobočce, nebo podle směny v posledních dnech).
Změní se najednou upozornění, „Nepotvrdili" i štítek, spolu s P5.

---

## 39. Potvrzovací tabulka směn: má vedoucí umět potvrdit/odmítnout SMĚNU ZA zaměstnance?

**Vzniklo:** 29. 9. 2026, potvrzovací tabulka směn (PR #90).

Zadání: „možnost potvrzení všech směn a nebo možnost nepotvrdit třeba
jednu nebo více směn." Na rozdíl od záloh (kde zadání výslovně chtělo
i variantu „majitel potvrdí za zaměstnance", `potvrdit_zalohu_za_zamestnance`)
tady o „za zaměstnance" nepadlo ani slovo. Implementace je proto
**čistě self-service** — každý potvrzuje a odmítá jen svoje vlastní
směny, hromadně (Potvrdit vše) nebo po jedné. Vedoucí s `shifts.manage`
vidí přehled „Kdo potvrdil", ale jen ke čtení, nemůže tam nic za
nikoho udělat.

**Co platí do rozhodnutí:** jen self-service. Vedoucí, který chce, aby
někdo potvrdil směnu, musí za ním dojít nebo napsat.

**Když to má být jinak:** nová RPC `potvrdit_smenu_za_zamestnance` /
`odmitnout_smenu_za_zamestnance`, analogie zálohové dvojice, plus
tlačítka v přehledu „Kdo potvrdil". Stojí za zvážení stejná otázka jako
u záloh: má to smět jen majitel (`app.is_owner`, „kdo vydává, si
nesmí sám potvrzovat"), nebo `shifts.manage` obecně?

---

## 40. Přehled „Kdo potvrdil" — pevné okno ±14 dní, nebo výběr data?

**Vzniklo:** 29. 9. 2026, potvrzovací tabulka směn (PR #90).

`smeny_potvrzeni_pobocky(p_tenant, p_branch, p_od, p_do)` bere rozsah
data jako parametr, ale UI ho zatím neposílá — obrazovka ukazuje pevné
okno ±14 dní od dneška bez možnosti změnit. Zadání ani vzor
(`zalohy_pobocky`, který taky nemá date picker) číslo pro okno
nedávaly, tak jsem zvolil rozumnou výchozí hodnotu.

**Co platí do rozhodnutí:** ±14 dní, bez volby.

**Když to má být jinak:** RPC parametry `p_od`/`p_do` už existují —
stačí do `app/[rozsah]/smeny/potvrzeni/page.tsx` přidat výběr rozsahu
(žádná migrace).

---

## 41. Upozornění na odmítnutou směnu nenese jméno, kdo ji odmítl

**Vzniklo:** 29. 9. 2026, potvrzovací tabulka směn (PR #90).

Notifikace `smena.odmitnuta`, kterou dostane vedoucí pobočky, nese jen
den, čas a důvod odmítnutí — ne jméno zaměstnance, který směnu odmítl.
Text i odkaz to nepředstírají a vedou rovnou na přehled, kde jméno je.
Nesahal jsem kvůli tomu do migrace (JSON tělo `app.notifikovat`
u `odmitnout_smenu`).

**Co platí do rozhodnutí:** bez jména v samotném upozornění, doklikat
se na tabulku.

**Když to má být jinak:** doplnit jméno zaměstnance do `p_telo` volání
`app.notifikovat` v `public.odmitnout_smenu` (migrace) a promítnout do
textu upozornění (`lib/upozorneni-text.ts`).

---

## 42. E-mail/OCR faktur — vlastní příjem appky, nebo zůstat na n8n?

**Vzniklo:** 7. 10. 2026, modul Integrace (`Foodtab_Integrace_Claude_Code.md`).

OCR čtení e-mailových faktur dnes běží mimo appku, v n8n, a píše do
oddělené databáze Faktur (`lib/supabase/faktury.ts`). Nové zadání chce
e-mailovou kategorii v appce samotné, a napojení appka dnes umí (IMAP
konektor, `lib/integrace-mail-imap.ts`, hotový a ověřuje reálné
přihlášení). Appka ale nerozhodla sama, jestli má postavit VLASTNÍ
příjem e-mailu (IMAP → Storage → OCR, vzor `lib/komunikace/prilohy.ts`),
nebo zůstat na dnešní n8n pipeline a jen rozšířit, co z Faktur-DB
čte/zobrazuje — druhá varianta je mnohem menší zásah, ale neumí
rozlišit typy dokladu (faktura/zálohová/dobropis/dodací list), jak
zadání chce.

**Co platí do rozhodnutí:** IMAP konektor appka postavila (ověření +
uložení schránky), ale NEČTE žádné zprávy — stojí a čeká na tohle
rozhodnutí, aby appka nerozjela konkurenční pipeline bokem.

**Když to má být jinak:** stačí řekne „appka ať čte sama" nebo „zůstává
na n8n" — obě cesty jsou v `docs/integrace-modul-plan.md`, oddíl P2,
rozepsané i s odhadem dopadu.

> **ROZHODNUTÍ ŠÉFÍKA (7.–8. 10. 2026):** appka čte schránky SAMA a
> **postupně nahradí n8n úplně**; faktury zapisuje do **stávající databáze
> Faktur** (jako n8n); faktury se zpracovávají **průběžně**, s
> **automatickou kontrolou a prací**. Tahle otázka je tím uzavřená.
> Postaveno v noci 7.→8. 10. — viz `docs/hlaseni/stav-2026-10-08.md`.

---

## 43. Dotykačka partnerská/testovací licence

**Vzniklo:** 7. 10. 2026, modul Integrace.

Appka má kontraktovou kostru (`PosProvider`) i cílovou tabulku
(`pokladna_prodeje_denni`), ale žádný živý HTTP klient — oficiální API
(`docs.api.dotypos.com`) vyžaduje partnerskou/testovací licenci, o
kterou appka nesmí sama žádat (obchodní poptávka).

**Co platí do rozhodnutí:** appka zůstává jen na CSV importu prodejů,
`zdroj='dotykacka_api'` je povolená hodnota v databázi, ale nic ji
neplní.

**Když to má být jinak:** kdo s Dotykačkou jedná a získá přístup, ať
appce dá API klíč/dokumentaci k autentizaci — appka postaví konkrétní
klienta, ne dřív.

> **POKYN ŠÉFÍKA (11. 10. 2026):** „potřebuji dokončit napojení POS…
> přes API… univerzální formu připojení — je spoustu POS… okénko, kam
> se vloží API token a POS se připojí… a provozovna šla přiřadit ke
> konkrétnímu profilu zde v appce." Postaveno 11. 10. ve větvi
> `pokladna-dotykacka-api` (sloučeno a nasazeno 11. 10., `429f52c`, db push ověřen): klient Dotykačky podle veřejné dokumentace
> (autentizace refresh token + Cloud ID je zdokumentovaná, nic se
> nedomýšlelo), univerzální formulář, přiřazení provozoven k pobočkám,
> příjmové API pro ostatní pokladny. Viz `docs/hlaseni/stav-2026-10-11.md`.
>
> **Co pořád zbývá mimo appku:** Dotykačka vydává přístup jen
> registrované „Client Application" (formulář na
> docs.api.dotypos.com/getting-started). Appka ho sama nevyplňuje —
> kdo ho vyplní, dostane Client ID a Client Secret; ty se dají do
> Vercelu (`DOTYKACKA_CLIENT_ID`, `DOTYKACKA_CLIENT_SECRET`) a v appce
> se objeví tlačítko „Přihlásit přes Dotykačku". Do té doby jde
> Dotykačka připojit jen vložením tokenu a Cloud ID, pokud je někdo má.
>
> **12. 10. 2026: Dotykačka poslala Client ID a Client Secret** (registrace
> vyřízená). Licenční klíč, který přišel s nimi, je jen na testovací
> cloud — k připojení skutečných provozoven není potřeba. Zbývá vložit
> údaje do Vercelu a sloučit opravy před spuštěním (`docs/hlaseni/stav-2026-10-12.md`).
> Tahle otázka je tím uzavřená.

---

## 44. Salt Edge partnerská pozvánka

**Vzniklo:** 7. 10. 2026 večer, rozhodnutí o bankovní integraci.

Rozhodnuto (psaný pokyn): první bankovní integrace jde přes Salt Edge
Partners AIS. Appka postavila celou architekturu (`lib/integrace-saltedge.ts`
a související), ale Salt Edge **není samoobslužný** — vyžaduje žádost
o partnerský přístup dřív, než vůbec existuje sandbox. Appka si ho
sama nesmí vyžádat ani podepsat smlouvu.

**Co platí do rozhodnutí:** appka zůstává u kategorie Banka → Salt
Edge ve stavu „připraveno bez přístupu", Fio zůstává jediný živě
funkční bankovní zdroj.

**Když to má být jinak:** kdo s Salt Edge jedná, ať appce po získání
přístupu dá přesně pět věcí — `docs/hlaseni/stav-2026-10-07.md`, oddíl
„Co appka nemohla a nemá dodat", má úplný seznam (App-id/Secret,
webhook URL k zaregistrování, aktuální veřejný klíč pro podpis,
potvrzení pokrytí firemních účtů u konkrétních bank).

> **ROZHODNUTÍ ŠÉFÍKA (11. 10. 2026):** Komerční banka **napřímo přes
> KB (ADAA)**, Salt Edge pozastavený. Důvody: partnerské API v1, na
> kterém je napojení postavené, Salt Edge ukončil. Účet, který firma
> u Salt Edge má, je klientský Open Banking Gateway (API v6) pro firmy
> s vlastní licencí. Viz `docs/hlaseni/stav-2026-10-11-banka.md`.
> K Salt Edge se appka vrátí, jen když písemně potvrdí, že smíme bez
> licence připojit skutečnou banku. Pak je nutný přepis na API v6.

---

## 45. Přestěhovat faktury z odděleného projektu do appky?

**Vzniklo:** 8. 10. 2026 v noci — do Supabase projektu Faktur
(`ctqtwahlzhyjerqulqyn`) se dnes nikdo nepřihlásí.

Databázi, do které nikdo nemá přístup, nejde spravovat: nedá se do ní
přidat sloupec `tenant_id`, nastavit skutečná RLS, opravit veřejný
kbelík s PDF (otázka 46), zálohovat ji ani přidat pojistku proti
duplicitám. Přestěhovat ji ale JDE i bez přihlášení — appka do ní čte
i zapisuje přes veřejný (anon) klíč, takže si 3 021 faktur i jejich PDF
umí zkopírovat do vlastní databáze (tabulka s `tenant_id`, RLS,
soukromé úložiště) a pak číst a zapisovat jen tam. ID faktur se dají
ponechat, takže párování plateb (`platby_faktury.faktura_id`) zůstane
platné.

**Co platí do rozhodnutí:** appka zůstává na odděleném projektu
(rozhodnutí 7. 10.: „do stávající databáze Faktur"), přístup jen přes
bránu `pristupKFakturam` a `FAKTURY_DB_TENANT_ID`.

**Když to má být jinak:** jedna noc práce — migrace s tabulkou faktur,
idempotentní kopie (opakovatelná, nic nezdvojí), přepnutí čtení a
zápisu, a teprve po kontrole počtů odpojení starého projektu. Doporučuju.

---

## 46. Veřejný kbelík `faktury-pdf` v projektu Faktur

**Vzniklo:** 8. 10. 2026 v noci, průzkum databáze Faktur.

n8n ukládal PDF faktur do kbelíku `faktury-pdf`, který je **veřejný**:
kdo zná (nebo uhodne) adresu souboru, otevře fakturu bez přihlášení
(845 z 1 000 zkontrolovaných faktur má takový odkaz). Bez přihlášení do
projektu Faktur to appka neopraví.

**Co platí do rozhodnutí:** nové přílohy z vlastního příjmu jdou do
SOUKROMÉHO kbelíku `faktury-prilohy` v naší databázi a odkaz vede přes
appku s kontrolou oprávnění (`/api/faktury/priloha/…`). Staré odkazy
zůstávají veřejné.

**Když to má být jinak:** buď se někdo do projektu Faktur přihlásí a
kbelík přepne na soukromý (pak ale přestanou fungovat staré odkazy
v `pdf_url`), nebo se to vyřeší přestěhováním (otázka 45).

---

## 47. Plánovač úloh v databázi — výjimka pro pg_cron a pg_net?

**Vzniklo:** 14. 10. 2026, plánovač úloh (`docs/planovac-pg-cron.md`).

GitHub spouští naplánované úlohy (pokladny, banky, faktury, push,
checklisty…) jen asi 4× denně místo plánu — 5–17 % běhů, mezery až
12 h. Doporučené řešení je plánovač přímo v Supabase: rozšíření
`pg_cron` (plán) a `pg_net` (zavolání adresy), tajemství ve Vaultu.
CLAUDE.md ale říká *„Rozšíření Postgresu — nepoužívej je… zeptej se"*.
Důvod toho pravidla (jiné schéma na Supabase a lokálně) se těchhle
rozšíření netýká — mají vlastní pevná schémata `cron`, `net`, `vault`.

**Co platí do rozhodnutí:** PR připravuje migraci, která rozšíření
NEZAPÍNÁ a nic nenaplánuje. Úlohy dál spouští jen GitHub. Zámek proti
dvojímu spuštění, který PR přidává do všech úloh, platí hned po db push
i bez pg_cronu (a neškodí).

**Když to má být jinak:** „ano" = postup v `docs/planovac-pg-cron.md`,
oddíl 5 (zapnout dvě rozšíření, dvě tajemství do Vaultu, jeden příkaz).
„ne" = migrace se může nasadit i tak (zámek se hodí), plánovač zůstane
nezapnutý; alternativa je externí plánovač (cron-job.org utíná volání po
30 s, pokladny a banky běží až 60 s; Upstash QStash zdarma jen do 1 000
volání denně) — tajemství by pak leželo u třetí firmy.

> **ROZHODNUTÍ ŠÉFÍKA (15. 10. 2026): „47 ano podle tebe."** Plánovač
> v databázi se zapne (pg_cron + pg_net, tajemství ve Vaultu) postupem
> z `docs/planovac-pg-cron.md`, oddíl 5. Kroky 1–2 (sloučení, db push) až
> na výslovný pokyn; kroky 3–5 dělá Šéfík v Supabase (rozšíření, Data API,
> Vault — tajemství nikdy do SQL Editoru); krok 6 `select * from
> app.naplanovat_ulohy();`. Adresa aplikace pro `foodtab_app_url` je
> `https://foodtab-rizeni.vercel.app`.

## 48. Finance po pobočkách — kdo je vidí a co v nich je

**Vzniklo:** 13. 10. 2026. Šéfík: „mám otevřený Bernard Bar, budou
vidět finance, které se týkají jen Bernard Baru." Na každý bod jsem
vybral nejopatrnější variantu. Appka podle ní teď funguje, dokud
nerozhodnete jinak. V kódu jsou tato místa označená `ROZHODNOUT:`.

1. **Kdo vidí Finance pobočky.**
   - **Teď:** jen ten, kdo má finanční přehled za celou firmu (vy).
   - **Proč:** vedoucí jedné pobočky s právem na finance zůstává venku. Databázová pravidla u bankovních plateb, kontaktů, párování a zůstatků totiž rozsah člověka nehlídají. Přes ně by viděl údaje celé firmy.
   - **Když to má být jinak:** migrace pravidel stejně jako u mezd (firemní řádky jen pro celou firmu), zúžit i souhrn tržeb a vědomě přepsat test krok95 (oddíl 5).
2. **Firemní položky bez pobočky.** Patří sem společný bankovní účet a jeho platby, firemní rozpočty, předpisy plateb, vybavení a zakázky bez pobočky.
   - **Teď:** na pobočce se neukazují ani nerozpočítávají. Pod obrazovkou je o tom věta.
   - **Když to má být jinak:** původní zadání (ř. 72) chce sdílené náklady rozpočítat dohledatelným pravidlem s možností ručního přepsání. Je to samostatná práce a potřebuju od vás klíč (podle tržeb z pokladen, pevným podílem, nebo ručně u každé platby).
3. **Bankovní účty a pobočky.**
   - **Dnes:** všechny účty vznikly jako firemní, takže banka a cashflow pobočky jsou prázdné.
   - **Nově:** v Platbách jde u účtu nastavit pobočku. Pozor: tím se k pobočce přesunou i všechny minulé platby toho účtu.
   - **Na vás:** který účet (KB, Fio, pokladna) patří které pobočce.
4. **Faktury** pobočku nemají, leží v oddělené databázi.
   - **Teď:** na pobočce jsou schované.
   - **Když to má být jinak:** faktury přijaté do schránky pobočky (např. `bernardbar@…`) jde přiřazovat podle schránky, a to tabulkou v naší databázi, bez zásahu do databáze Faktur. Starší faktury z n8n zůstanou bez pobočky.
5. **Mzdy pobočky.**
   - **Teď:** počítají se podle domovské pobočky zaměstnance, ne podle toho, kde směnu odpracoval. Majitel a lidé bez pobočky nespadnou do žádné pobočky.
   - **Když to má být jinak:** zadání (ř. 152) chce mzdy podle skutečné práce. Potřebuje novou funkci nad docházkou.
6. **Kontakty, Integrace, import výpisů a AI analytik** jsou jen za celou firmu. Na pobočce ukazují větu a odkaz na celou firmu.
7. **Párování plateb s fakturami** a změna stavu faktury na „Uhrazeno“ jdou jen za celou firmu.

## 49. Rušení směn po více dnech — co přesně se v ostatních dnech zruší

**Vzniklo:** 14. 10. 2026. Šéfík: „potřebuji u rušení směn označit více
dní." U smazání / zrušení směny jde teď zaškrtnout „…i v jiné dny"
a vybrat dny v mřížce. Před potvrzením appka ukáže náhled, které směny
to budou. Na každý bod jsem vybral nejopatrnější variantu. Appka podle
ní funguje, dokud nerozhodnete jinak. V kódu `lib/ruseni-smen.ts` jsou
tato místa označená `ROZHODNOUT:`.

1. **Které směny se v ostatních dnech vezmou.**
   - **Teď:** u směny s člověkem všechny směny téhož člověka na téže pobočce v daném dni (i jiný čas — „ten den nepřijde"). U neobsazené směny všechny neobsazené směny se stejnou pozicí a stejným časem od–do.
   - **Pozor na nesymetrii:** ve dni, kde jste rušení otevřel, se zruší jen ta jedna směna. V ostatních dnech všechno, co pravidlu odpovídá. Pobočka se třemi stejnými sloty „Číšník 10–22" denně tak ve výchozím dni ubere jeden slot, v ostatních dnech všechny tři. Náhled to ukáže směnu po směně, takže se nic nestane potichu.
   - **Když to má být jinak:** (a) u neobsazených rušit v každém dni jen jeden slot; (b) i u člověka brát jen směny se stejným časem; (c) ve výchozím dni rušit i další směnu téhož člověka.
2. **Dny v minulosti.**
   - **Teď:** mřížka nabízí 12 týdnů od pondělí týdne výchozí směny a minulé dny nezamyká. Jde tedy zrušit i už odpracované směny. Zrušená vydaná směna pak vypadne z výpočtu „dnů bez docházky" u mezd.
   - **Když to má být jinak:** buď minulé dny v náhledu jen označit („z toho N dní v minulosti"), nebo je v mřížce zamknout a server je odmítne. Souvisí s otázkou 27 (minulá období).
3. **Zavření okna během rušení.**
   - **Teď:** tlačítko Zpět, volba i mřížka jsou během rušení zamčené. Okno ale jde zavřít křížkem (nebo Esc). Rušení na serveru doběhne, jen neuvidíte souhrn výsledku. Po obnovení stránky jsou směny zrušené. Stejně se to dnes chová i u ukládání jedné směny.
   - **Když to má být jinak:** zamknout během odesílání i zavření okna, u ukládání i u rušení najednou.
4. **Strop 150 směn na jedno potvrzení.**
   - **Teď:** víc než 150 směn najednou appka odmítne v náhledu i v potvrzení („vyberte méně dní"). Směny se ruší jedna po druhé a každá zakládá upozornění. Kdyby akce narazila na časový limit serveru uprostřed, část by byla pryč a nevědělo by se která.
   - **Když to má být jinak:** vyšší strop chce delší časový limit akce (`maxDuration` na Vercelu) nebo rušení v jedné databázové funkci najednou (migrace).

> **ROZHODNUTÍ ŠÉFÍKA (15. 10. 2026): „49 je ok, akorát při rušení směn
> potřebuji mít označené dny, kdy je směna v kalendáři, teď hádám.“**
> Body 1–4 zůstávají, jak jsou popsané výš. Mřížka dnů při rušení nově
> označí tečkou dny, kdy taková směna je (stejné pravidlo jako náhled),
> a v popisku dne je její čas. Otázka je tím uzavřená.

## 50. Jiné platby — kde a jak se počítají Ostatní tržby

**Vzniklo:** 16. 10. 2026, zadání „Finance → Tržby → Jiné platby“ (15. 10.).
Zadání mluví o „existující agendě Ostatní tržby“. Ta ale neexistovala, na
Tržbách byla jen prázdná karta „Ostatní platby — modul se připravuje“.
Vznikla proto jediná nová evidence `ostatni_trzby`. Do tržeb z pokladny ani
do bankovních plateb appka nepíše nic.

1. **Kde se Ostatní tržby ukazují.**
   - **Teď:** na Tržbách vlastní karta „Ostatní tržby“ (jen CZK, jiné měny zvlášť větou). Do „Tržby z pokladen“, do tabulky po dnech ani do karty Tržby na Přehledu Financí se **nepřičítají**.
   - **Proč:** nejopatrnější varianta. Přehled a trend na Přehledu zůstávají přesně jako dnes.
   - **Když to má být jinak:** přidat sloupec „Ostatní“ do tabulky Tržeb a součet „Tržby celkem“ na Přehled. Je to úprava přehledu tržeb a jeho testů, bez zásahu do dat.
2. **Prodej, který už v pokladně je.**
   - **Teď:** jen se propojí (`zapocitat = false`), ukáže se v Jiných platbách a do součtu se nepřičte. Rozhoduje kontrola v pokladně, nebo ruční doložení s důvodem.
   - **Když to má být jinak:** nic se nemění v datech, jen v tom, co se kde ukazuje.

## 51. Jiné platby — vydané faktury appka zatím nevystavuje

**Vzniklo:** 16. 10. 2026. Zadání chce „vytvořit návrh vydané faktury nebo
propojit existující, použij současné zákazníky, číselné řady a fakturační
logiku“. Vydané faktury ale v appce neexistují vůbec. Modul Faktury umí jen
přijaté faktury v oddělené databázi bez rozlišení firem (otázka 45) a tam
psát nesmím.

- **Teď:** záznam umí **podklady** (odběratel z Kontaktů, položky, ceny a měna jen z ověřených údajů, seznam toho, co chybí) a **propojit existující fakturu** podle čísla a zdroje (pokladna, nebo jiný systém). Faktura není tržba a úhrada je zvlášť.
- **Co chybí k vystavení:** tabulka vydaných faktur v naší databázi, číselná řada (např. `FV-2026-0001`), informace, jestli je firma plátce DPH, adresa sídla (v appce není), vzhled PDF, storno a opravný doklad (dobropis).
- **Když to má být jinak:** řekněte, kde se mají faktury vystavovat:
  - (a) v Foodtabu, samostatná práce zhruba na noc;
  - (b) v Dotykačce (doklad typu faktura) a appka je jen propojí;
  - (c) v účetním programu.

## 52. Jiné platby — „Potvrdit výdej do POS“ pro konkrétní provozovny

**Vzniklo:** 16. 10. 2026. Zadání: „přiřazuj uživatelům pro konkrétní
provozovny“.

- **Teď:** je to běžné oprávnění (`jine_platby.vydej_pos`) a platí na pobočkách, kde má člověk členství. Vedoucí Bernard Baru schvaluje jen výdeje Bernard Baru. Člověk s rozsahem celé firmy (vy, provozní ředitel) schvaluje všude. Ověřuje to scénář krok98.
- **Proč:** o přístupu rozhoduje jediné místo (`app.has_access`). Vlastní seznam „schvalovatelů po pobočkách“ by byl druhý model oprávnění vedle něj (pravidlo 2 v CLAUDE.md).
- **Když to má být jinak:** jemnější přidělení, kdy jeden člověk má právo X jen na pobočce A, ale jiná práva i jinde, chce úpravu modelu oprávnění pro celou appku, ne jen pro Jiné platby.

## 53. Jiné platby — potvrzená spotřeba a Foodcost

**Vzniklo:** 16. 10. 2026. Zadání: „Potvrzenou spotřebu propoj s Foodcost
a Beverage cost. Pozdější synchronizace nesmí vytvořit další spotřebu.“

- **Teď:** spotřeba z provedeného výdeje je dohledatelná (funkce `jine_platby_spotreba`), ale do procent Foodcost a Beverage cost se **nepřičítá**.
- **Proč:** foodcost se počítá z prodejů pokladny. Nevíme, jestli Dotykačka odpis (*Odpis*) ve svém denním reportu prodejů neukazuje. Kdyby ano, přičtením by se spotřeba započítala dvakrát.
- **Když to má být jinak:** po ověření na testovacím cloudu (viz `docs/jine-platby-pos-operace.md`) přidat potvrzenou spotřebu do výpočtu foodcostu. Je to migrace funkce `foodcost_beverage_prehled` a jejích testů.

## 54. Jiné platby — zapnout zápis výdeje do Dotykačky?

**Vzniklo:** 16. 10. 2026.

- **Teď:** výdej v Dotykačce dělá schvalovatel ručně (účet zaplacený *Odpisem*) a v appce ho doloží číslem dokladu. Stav je „Ručně doloženo“, ne „Odečteno v POS“. Funkce pro automatický zápis přes POS akci je napsaná a otestovaná na podvržených odpovědích, ale **vypnutá v kódu**.
- **Co je potřeba:** ověření na testovacím cloudu Dotykačky (seznam v `docs/jine-platby-pos-operace.md`) a pak výslovný pokyn „zapni zápis do Dotykačky“.
- **Když to má být jinak:** jediná změna v `lib/pokladna-dotykacka.ts` a jeden řádek testu.

> **Doplněno 25. 10. 2026** (docs/jine-platby-vydej-dotykacka.md):
> zápis je teď připravený celý a pořád vypnutý. Zapíná se **pro jednu
> provozovnu** jedním řádkem v `ZAPIS_VYDEJE_DOTYKACKA`
> (`lib/pokladna-dotykacka-zapis.ts`) s vaším pokynem; ostatní provozovny
> zůstanou ruční. Před každým odesláním appka přečte nastavení provozovny
> v Dotykačce (licence POS akcí, odečet skladu zapnutý) a po zápisu
> porovná položky účtu s výdejem. Doplnila se i provozovna u pokladny
> připojené k pobočce (dřív by výdej neměl kam jít).
>
> **Co od vás potřebuju:** (1) založit testovací cloud s licencí z 12. 10.
> (otázka 73), (2) až test projde, napsat „zapni zápis do Dotykačky pro
> provozovnu …“. Do té doby se do skladu Dotykačky nezapisuje nic.

## 55. Jiné platby — jak se má řešit otevřený účet, ke kterému chce host fakturu

**Vzniklo:** 16. 10. 2026. Appka umí obě cesty, návod pro obsluhu ale
potřebuje jednu doporučenou.

- (a) **Účet se v pokladně uzavře** způsobem platby „faktura / převodem“. Tržbu i sklad pak má pokladna. V Jiných platbách se prodej jen propojí a připojí se číslo faktury. Žádný výdej se nedělá.
- (b) **Účet se v pokladně stornuje** a prodej se eviduje mimo pokladnu. V Jiných platbách se zapíše nová tržba a výdej se schválí a provede (dnes ručně).
- **Teď:** návod popisuje obě a doporučuje (a), protože tam nic nemůže zůstat napůl.
- **Když to má být jinak:** jen změna návodu.

## 56. Jiné platby — souhlas s posíláním fotek dokladů AI

**Vzniklo:** 16. 10. 2026. Zadání: „Citlivé údaje neposílej neschválené
AI službě.“

- **Teď:** fotka se pošle k rozpoznání jen po kliknutí na „Rozpoznat z dokladu“, a to stejné službě (Anthropic, klíč Foodtabu) jako u faktur z e-mailu. Pošle se jen obrázek nebo PDF, žádné jméno obsluhy ani nic dalšího. Strop 200 rozpoznání za den na firmu. Bez klíče appka nic nevymýšlí a nabídne ruční zadání.
- **Když to má být jinak:** vypínač „AI pro Jiné platby“ v nastavení firmy, nebo vlastní klíč zákazníka (zákaznický režim). Obojí je malá práce.

## 57. Jiné platby — obsluha bez finančních práv

**Vzniklo:** 16. 10. 2026.

- **Teď:** kdo má jen práva Jiných plateb (založit, upravit, odeslat ke schválení), dostane se do Finance → Tržby → Jiné platby a uvidí záznamy své pobočky. Položka v menu se mu ukáže, když má kterékoli právo agendy. Zbytek Financí dál vyžaduje finanční přehled (otázka 48).
- **Co neuvidí (doplněno 18. 10.):** bankovní platby a Kontakty firmy. Na detailu je dostane jen ten, kdo má finanční přehled za **celou firmu**; ostatní zadají číslo faktury ručně a úhradu nenapárují. Katalog pokladny a zapamatovaná přiřazení vidí jen u pokladny, která obsluhuje jeho pobočku.
- **Když to má být jinak:** například vstup přes Dnes místo Financí. Je to jen úprava navigace.

## 58. Jiné platby — kontrola tržby po pozdějším importu z pokladny

**Vzniklo:** 18. 10. 2026 z nezávislé kontroly. Zadání chce deduplikaci „i při
pozdějším importu z POS“: tržbu zapsanou do Ostatních tržeb může pokladna
později přinést znovu (otevřený účet se uzavře).

- **Teď:** po zápisu tržby jde na detailu kdykoli kliknout **Zkontrolovat v pokladně** (u pokladny, která umí dohledat účty, dnes Dotykačka). Když pokladna prodej najde, záznam dostane varování **„Možná zapsáno dvakrát“**, v přehledu je na to filtr a detail vede na storno. Appka nic nestornuje sama, rozhodne člověk. Databáze to ověřuje ve scénáři krok98.
- **Co se neděje:** nic se nekontroluje **samo** po každé synchronizaci pokladny. Plánovač v databázi zatím neběží (zapnutí v Supabase je na vás) a automatické volání pokladny za uživatele by byla nová úloha s klíči pokladny.
- **Když to má být jinak:** úloha v plánovači jednou denně projde zapsané tržby s pokladnou za posledních 7 dní a výsledek zapíše stejnou cestou jako tlačítko. Je to samostatná práce (úloha, strop volání pokladny, testy), bez změny tabulek.

---

> Otázky 50–58 jsou Jiné platby (PR #146, sloučená 20. 10.). Faktury
> (PR #147) pokračují od 59, ať se čísla nesrazí. Dvojí číslo hlídá
> `scripts/otazky-cisla.test.mjs`.

## 59. Sloučení Faktur s Foodtabem — kdy přepnout a jak dlouho držet návrat zpět

**Vzniklo:** 18. 10. 2026. Šéfík: „potřebuji sloučit apku faktury
s apkou foodtab." Návrh a kroky: `docs/faktury-slouceni-navrh.md`,
hlášení `docs/hlaseni/stav-2026-10-18-faktury-slouceni.md`. Na každý bod
jsem vybral nejopatrnější variantu, appka podle ní funguje, dokud
nerozhodnete jinak.

1. **Kdo ještě zapisuje do staré databáze.**
   - **Teď:** nová verze appky do staré databáze nezapisuje vůbec (jen
     úloha převodu). Zapisovat tam ale pořád může: původní samostatná
     appka `faktury-app` na Vercelu (nemá přihlášení, klíč je v ní
     veřejný), náhledy jiných větví Foodtabu (když mají ve Vercelu
     proměnné `FAKTURY_SUPABASE_*` i pro Preview) a n8n, kdyby ho někdo
     zapnul. Převod to pozná (dokončení odmítne, když se stará databáze
     mezitím změnila), ale nezastaví to.
   - **Potřebuju od vás:** před přepnutím pozastavit projekt `faktury-app`
     ve Vercelu a smazat `FAKTURY_SUPABASE_URL`, `FAKTURY_SUPABASE_ANON_KEY`
     z prostředí **Preview** a **Development** (Production nechat — převod
     je potřebuje). Udělám to i já, ale jen na váš výslovný pokyn.
2. **Odstávka Faktur.**
   - **Teď:** od sloučení PR do dokončení převodu jsou Faktury zavřené
     (obrazovka řekne „Faktury se připravují / stěhují"), odhadem 30–60
     minut. Příjem z e-mailu počká, e-maily zůstanou ve schránce.
   - **Pořadí sloučení:** úplně první malá PR #148 (kontrola „Migrace
     jen přibývají"), pak Jiné platby (#146, migrace se starším razítkem
     20261016100000), pak Faktury (#147), hlídač plánovače (#145) až po
     nich (je přerazítkovaný na 20261019120000). Jinak `db push`
     starší migraci odmítne. Před každým `db push` `migration list`:
     nenasazená smí být jen migrace toho PR.
   - **Když to má být jinak:** jiný čas (třeba večer) — řekněte kdy.
3. **Faktury, které nejde převést beze ztráty** (např. částka se třemi
   desetinnými místy, chybějící dodavatel).
   - **Teď:** převod v takovém případě **nezačne** a krok „nanečisto"
     řekne, kolik jich je. Nic se nezaokrouhlí ani nezahodí potichu.
     „Nanečisto" jde pustit hned po sloučení, ještě PŘED `db push` —
     když ukáže anomálie, vrátí se kód a nic se nenasazuje.
   - **Když to má být jinak:** pravidlo, třeba „zaokrouhlit na haléř
     a do poznámky napsat původní částku". Rozhodnu s vámi, až uvidíme
     skutečný počet (ukáže ho první krok „nanečisto").
4. **Párování plateb s fakturou, která ve staré databázi zmizela.**
   - **Teď:** převod je nezastaví, jen je spočítá. V Platbách zůstanou
     a dají se zrušit. Úklid po zkušební době je pak bude chtít vyřešit.
5. **Zkušební doba (dokdy jde vrátit zpět).**
   - **Teď navrhuju 7 dní.** Stará databáze je nejspíš na tarifu Free
     a po 7 dnech bez provozu se uspí — a vzbudit ji neumí nikdo, kdo
     se tam nepřihlásí. Proto od SLOUČENÍ (ne až od dokončení) pouští
     GitHub krok „nanečisto" sám každé 2 dny (jen čte; udrží ji vzhůru
     a ukáže, jestli do ní někdo nepíše). Lhůta tedy neběží ani tehdy,
     když se převod zdrží.
   - **Když to má být jinak:** delší doba jen s jistotou, že se do
     projektu Faktur dá přihlásit (nebo že není na Free tarifu).
6. **Návrat zpět** se dělá vrácením KÓDU v `main`, ne tlačítkem
   „Instant Rollback" ve Vercelu — po něm Vercel přestane sám nasazovat
   další změny z `main` a dá se na to snadno zapomenout. Instant Rollback
   jen v nouzi a hned po něm „Promote" správné verze.
   - Po `db push` se vrací kód **bez souboru migrace** (postup v návrhu,
     oddíl 7). Obyčejný revert PR by soubor nasazené migrace smazal a další
     `db push` (i u jiných PR) by spadl na nesouladu historie.
   - Když už převod začal a ještě není dokončený, nejdřív krok **„zrusit"**
     (jinak by předchozí verze appky nemohla párovat platby). Do staré
     databáze se pak nic nevrací — ta je jediná platná.
   - Po dokončeném převodu: „vratit" → „zpet" (i při nulách — označí
     návrat jako hotový) → vrácení kódu.

## 60. Faktury a pobočky

**Vzniklo:** 18. 10. 2026, sloučení Faktur (navazuje na otázku 48, bod 4).

- **Teď:** faktury pobočku nemají, na pobočce jsou schované. Číst je
  a měnit smí jen člověk s právem za **celou firmu** — nově to hlídá
  i databáze. **Nově** to platí i pro přílohy (PDF) a evidenci příjmu
  z e-mailu: dřív je přímým dotazem viděl i člen jedné pobočky s právem
  na faktury (hlášení 8. 10., „zůstává vědomě").
- **Když to má být jinak:** faktury přiřazovat pobočkám (podle schránky,
  do které přišly, nebo ručně) a pustit k nim vedoucí pobočky. Potřebuje
  sloupec pobočky a nová pravidla — samostatná práce.

## 61. Faktury pro další firmy

**Vzniklo:** 18. 10. 2026, sloučení Faktur.

- **Teď:** Faktury jsou otevřené jen pro firmu, která je měla v samostatné
  databázi (Foodtab s.r.o.), a to až po dokončení převodu. Ostatní firmy
  vidí „Faktury pro tuto firmu zatím nejsou zapnuté". Důvod: při návratu
  zpět by faktury ostatních firem zůstaly jen v nové databázi a předchozí
  verze appky by je neviděla.
- **Když to má být jinak:** po zkušební době (úklid) je otevřít všem
  firmám se zapnutými Financemi — malá změna brány.

## 62. Párování s fakturou v cizí měně nebo bez částky

**Vzniklo:** 18. 10. 2026. Párování teď mění stav faktury ve stejné
transakci (dřív „best-effort" do druhé databáze).

1. **Faktura v EUR (nebo jiné cizí měně), nebo bez přečtené částky.**
   - **Teď:** párování se zapíše, ale stav faktury se **nezmění**
     a appka řekne „stav nastavte ručně". Dřív by taková faktura po
     jakékoli platbě skončila jako „Uhrazeno" (platby jsou v Kč, faktura
     v EUR — čísla se nedají porovnat) a vypadla by z upomínek.
   - **Když to má být jinak:** (a) párování s takovou fakturou úplně
     zakázat; (b) přepočítávat kurzem ČNB (samostatná práce).
   - **Nově:** Platby takové faktury **nenavrhují** k párování (eurové
     centy by se porovnávaly s haléři). Ručně spárovat je jde dál.
2. **Kdo smí zrušit párování.**
   - **Teď:** kromě práva na Platby (`finance.manage` za celou firmu)
     nově i právo „Vidět přijaté faktury" — zrušení mění stav faktury
     (stejně jako spárování, to ho chtělo i dřív).

## 63. Odkaz na fakturu u příjemek, vybavení a cen surovin

**Vzniklo:** 18. 10. 2026, sloučení Faktur.

- **Teď:** zůstávají textem. U příjemky je to číslo faktury, které píše
  člověk rukou (ne id), u vybavení a cen surovin to dnes nikdo nevyplňuje.
  Skutečnou databázovou vazbu na fakturu mají jen párování plateb
  a evidence příjmu z e-mailu.
- **Když to má být jinak:** u příjemky vybírat fakturu ze seznamu — pak
  jde vazba hlídat i porovnat množství s fakturou (samostatná práce).

## 64. Co se starou databází Faktur po úklidu

**Vzniklo:** 18. 10. 2026, sloučení Faktur (navazuje na otázku 46).

- **Teď:** stará databáze zůstane netknutá jako záloha. Appka na její
  veřejné PDF už nevede (má vlastní kopie v soukromém úložišti), ale
  **kdo adresu zná, soubor pořád otevře** — dokud projekt existuje.
- **Možnosti po zkušební době:** (a) nechat; (b) smazat soubory ze
  starého veřejného úložiště (podle průzkumu ze září má úložiště
  otevřená pravidla, takže by to mělo jít přes veřejný klíč — ověřím
  nanečisto a připravím jako krok, spustí se jen na váš pokyn); (c) smazat celý projekt
  (chce přihlášení do Supabase, které teď nemáte).
- **Doporučuju (b)**, protože (a) nechává faktury veřejně dostupné.

## 65. Velikost fotky u ručně zadané faktury

**Vzniklo:** 19. 10. 2026, kontrola sloučení Faktur.

- **Teď:** fotka nebo PDF u ručně zadané faktury smí mít nejvýš **1 MB**
  (strop formulářů v appce; stejné jako dosud, jen to teď formulář
  říká). Větší soubor appka odmítne obecnou chybou dřív, než se dostane
  ke kontrole. Fotka z mobilu má často 2–5 MB.
- **Když to má být jinak:** zvednout strop formulářů na 4 MB (víc
  nedovolí Vercel). Je to jedno nastavení, ale platí pro všechny
  formuláře appky — proto jen na váš pokyn. Druhá možnost: zmenšovat
  fotku v prohlížeči před odesláním (samostatná práce).

## 66. Kiosek Jiných plateb — kolik dokladů smí poslat jeden telefon

**Vzniklo:** 22. 10. 2026, zadání „kiosek do telefonu jako je na docházku“
(PR kiosku Jiných plateb). Telefon na baru nemá přihlášeného člověka
ani PIN, takže jedinou brzdou proti omylu nebo zneužití je strop na
zařízení.

- **Teď:** z jednoho telefonu odejde nejvýš **20 dokladů za hodinu**
  a **60 za 24 hodin**. Pak telefon napíše, ať se to zkusí za chvíli
  nebo ať se dá vědět vedoucímu. Strop hlídá databáze.
- **Proč:** běžná směna pošle pár dokladů; víc než 20 za hodinu je
  spíš zaseknutý telefon nebo omyl. Každý doklad pak někdo ve Financích
  kontroluje, takže stovka prázdných záznamů by zahltila jeho frontu.
- **Když to má být jinak:** řekněte čísla (dvě konstanty v migraci,
  `app.jp_kiosek_strop_hodina` a `app.jp_kiosek_strop_den`). Jde i strop
  na pobočku místo na zařízení.

## 67. Kiosek Jiných plateb — spouštět rozpoznání AI hned po odeslání?

**Vzniklo:** 22. 10. 2026, kiosek Jiných plateb. Zadání říká, že AI se
„může spustit samo (v limitu AI)“.

- **Teď:** z kiosku se **AI samo nespouští**. Doklad přijde do Finance →
  Tržby → Jiné platby a rozpoznání spustí ten, kdo ho kontroluje
  (tlačítko „Rozpoznat z dokladu“, stejný denní strop jako dnes).
- **Proč:** každé čtení se platí a telefon na baru nemá nikoho, kdo by
  hlídal, jestli neposílá rozmazané nebo zdvojené fotky. Rozpoznání
  navíc ukládá návrh pod uživatelem s právem „upravit“ — kiosek žádného
  nemá a muselo by se pro něj udělat zvláštní obejití.
- **Když to má být jinak:** „spouštět samo“ — po odeslání by server
  rozpoznání zahájil sám (v denním stropu AI firmy) a návrh uložil jako
  „rozpoznáno z kiosku, ke kontrole“. Je to samostatná práce (asi den).

## 68. Kiosek Jiných plateb — pokladna u dokladu z telefonu

**Vzniklo:** 22. 10. 2026, kiosek Jiných plateb. Ve Financích se pokladna
vybírá při založení a později už změnit nejde; obsluha na telefonu ji
vybírat nemá.

- **Teď:** záznam z kiosku dostane pokladnu pobočky **sám, jen když ji
  pobočku obsluhuje právě jedna** (i pokladna celé firmy s provozovnou
  té pobočky). Když jich je víc (nebo žádná), záznam je bez pokladny
  a kontrolu v pokladně ve Financích zapíší ručním prohlášením.
- **Proč:** u víc pokladen by appka hádala — a špatná pokladna by
  kontrolu „je prodej v pokladně?“ hledala jinde, než prodej proběhl.
- **Když to má být jinak:** u zařízení v Nastavení → Zařízení vybrat,
  do které pokladny jeho doklady patří (malá úprava), nebo dovolit
  pokladnu u záznamu ve Financích dodatečně změnit (větší úprava —
  kontroly a tržby jsou na ni navázané).

## 69. Kiosek Jiných plateb — má telefon ukazovat dnešní odeslané doklady?

**Vzniklo:** 22. 10. 2026, kiosek Jiných plateb. Zadání dovoluje
„nanejvýš doklady odeslané z téhož zařízení dnes se stavem“.

> **ROZHODNUTÍ ŠÉFÍKA (24. 10. 2026):** „ok otázka 69, ukazovat přehled
> odeslaných dokladů za dnešek - ano.“ Udělané v nejopatrnější podobě:
> telefon ukazuje doklady odeslané **z tohoto telefonu** za **dnešní
> provozní den** pobočky (hranice dne podle pobočky, jako jinde v appce),
> od nejnovějšího. U každého jen **čas odeslání, počet fotek, poznámku**
> (co obsluha sama napsala) a **stav**: „Přijato, čeká na kontrolu“,
> „Zkontrolováno“, „Zpracováno“ (tržba zapsaná nebo propojená), „Zrušeno
> ve Financích“ a „Bez fotky — pošlete znovu“. Žádné částky, položky ani
> nic z Financí; nic z jiných telefonů ani z jiných dnů. Odvolaný nebo
> vypnutý telefon nedostane nic.
>
> **Zbývá rozhodnout (varianty, appka teď jede podle první):**
> - přehled jen z tohoto telefonu (teď), nebo **celé pobočky** (všech
>   jejích telefonů) — malá úprava, ale u telefonu pak vidí každý, co
>   poslali ostatní;
> - u zrušeného dokladu ukazovat i **důvod zrušení** — teď ne, píše ho
>   Finance a může obsahovat cokoli (jméno hosta, částku).

Původní znění (do 24. 10.):

- **Teď:** telefon **neukazuje nic** kromě potvrzení hned po odeslání
  („Doklad (3 fotky) odešel v 14:05“). Seznam dnešních dokladů ani jejich
  stav tam není.
- **Proč:** nejopatrnější varianta — kdo vezme telefon do ruky, nedozví
  se nic o tom, co poslali jiní (označení účtu může obsahovat jméno
  hosta nebo firmy). Potvrzení stačí, aby obsluha věděla, že doklad
  odešel.
- **Když to má být jinak:** seznam dnešních dokladů z téhož telefonu
  s časem, počtem fotek a stavem „přijato / zkontrolováno“ (bez částek).
  Je to malá úprava, databáze by vracela jen tyhle tři údaje.

## 70. Kiosek Jiných plateb — jedno zařízení pro Docházku i doklady?

**Vzniklo:** 22. 10. 2026, kiosek Jiných plateb. Telefon se páruje stejně
jako tablet Docházky (zařízení pobočky v Nastavení → Zařízení).

> **ROZHODNUTÍ ŠÉFÍKA (24. 10. 2026):** „zařízení může být několik“.
> Pobočka smí mít **víc telefonů pro doklady naráz**. Každý se páruje
> a zapíná zvlášť, strop z otázky 66 (20 za hodinu, 60 za den) platí na
> **každý telefon zvlášť** a autorem dokladu je **konkrétní telefon**
> (jeho název). Appka to tak měla už od začátku — žádné „jedno zařízení
> na pobočku“ (ověřuje scénář krok100: dva telefony téže pobočky
> posílají nezávisle a každý doklad nese svůj telefon).
>
> **Doplněno po nezávislé kontrole (24. 10.):** původní text níž tvrdil,
> že na telefonu jde jen píchnout PINem. Ve skutečnosti klíč telefonu
> otevíral celý kiosek Docházky: **dnešní zálohy se jmény a částkami,
> rozpis směn a živý kód k píchnutí — bez PINu**, a telefon se na rozdíl
> od tabletu dá odnést. Proto teď **telefon spárovaný na /kiosek/doklady
> slouží jen na doklady** (zařízení má účel „doklady“). Kiosek Docházky na
> něm nefunguje, do „má pobočka tablet“ se nepočítá a klíč nosí
> v prohlížeči zvlášť. Tablet Docházky (spárovaný na /kiosek) zase doklady
> neposílá. Kdo chce na jednom zařízení obojí, spáruje ho dvakrát, jednou
> na každé adrese, a v Nastavení → Zařízení budou dva řádky.

- **Teď (po kontrole 24. 10.):** telefon na doklady se páruje stejným kódem
  z Nastavení, ale na adrese /kiosek/doklady — dostane účel „doklady“.
  Spárování samo **doklady nepovolí**: u telefonu se musí zvlášť zapnout
  **Kiosek Jiných plateb** (správce nastavení pobočky). Kiosek Docházky na
  telefonu na doklady **nefunguje** a tablet Docházky doklady neposílá.
- **Původní znění (do 24. 10.):** „spárování samo doklady nepovolí …
  každé spárované zařízení pobočky umí ukázat i kiosek Docházky (píchnutí
  chce PIN)“ — neplatí, viz doplnění výš.
- **Proč:** zapnutí je výslovné a dohledatelné (audit) a vypnutí platí
  hned. Kdo telefon ztratí, odvolá ho tamtéž jako tablet.
- **Když to má být jinak:** jedno zařízení pro obojí s jedním spárováním
  (vypínač Docházky u zařízení). Dnes jde obojí jen dvojím spárováním.

## 71. Jiné platby — jak zapisovat výdej do Dotykačky

**Vzniklo:** 25. 10. 2026, výdej ze skladu u Jiných plateb
(docs/jine-platby-vydej-dotykacka.md, oddíl 1.1).

Dotykačka má dvě cesty, jak sklad odečíst zvenku:

| Cesta | Plus | Minus |
|---|---|---|
| **POS akce: účet zaplacený Odpisem** (totéž, co dnes děláte ručně) | appka výdej dohledá podle svého klíče, takže pozná, jestli proběhl, a nikdy neodečte dvakrát; suroviny odečte pokladna podle receptury | pokladna na provozovně musí být zapnutá, připojená a otevřená; licence premium (POS akce) |
| **Přímý výdej ze skladu** (`warehouses/…/sales`) | pokladna nemusí být zapnutá | výdej nejde dohledat — po výpadku spojení appka neví, jestli odečetla; u pokrmu s recepturou dokumentace neříká, co se odečte |

- **Co jsem vybral:** **POS akci s Odpisem.** Bezpečnost proti dvojímu
  odečtu je důležitější než pohodlí, že pokladna nemusí běžet.
- **Když to má být jinak:** přímý výdej by šel jen pro suroviny a jen
  s ručním potvrzením po každém nejasném výsledku (nebo s webhookem
  skladových pohybů, který chce veřejnou adresu). Napište, jestli o to
  stojíte.

## 72. Jiné platby — převod množství podle názvu produktu

**Vzniklo:** 25. 10. 2026.

Dotykačka u produktu neříká, kolik litrů nebo kilogramů je v jednom kusu
(`packaging` je počet kusů v balení). Když je na papíře „2 l smetany“
a v pokladně je „Smetana 1 l“ vedená v kusech, appka to dnes **nepřevede**
a položku dá ke kontrole — člověk napíše „2 ks“.

- **Teď:** převádí se jen to, co plyne z dat pokladny (kusy na kusy,
  kilogramy na kilogramy u suroviny vedené v kilogramech). AI množství
  nepočítá.
- **Varianta:** appka by „1 l“ vyčetla z názvu produktu a navrhla 2 ks se
  značkou „ke kontrole“. Ověří se i to, jestli Dotykačka objem nenese
  v polích `packagingMeasurement` / `unitMeasurement` (testovací cloud);
  pak by to šlo bez odhadu.
- **Otázka:** chcete návrh z názvu (vždy ke kontrole), nebo raději ručně?

## 73. Jiné platby — testovací cloud Dotykačky a práva aplikace

**Vzniklo:** 25. 10. 2026.

Zápis se smí zapnout až po zkoušce na testovacím cloudu (otázka 54).

- **Co je potřeba od vás:** založit účet Dotypos s testovacím licenčním
  klíčem z 12. 10. (tím vznikne testovací cloud), dát do něj pár produktů
  (pivo, svíčková s recepturou, smetana jako surovina) a připojit ho ve
  Foodtabu jako další pokladnu. Účty nezakládám já.
- **Práva aplikace:** Dotykačka umí klientské aplikaci zakázat konkrétní
  adresy API (odpověď 403 `DOMAIN_FORBIDDEN`). Z dokumentace nejde zjistit,
  jestli Foodtab smí `pos-actions` (zápis), `manifest` (nastavení
  provozovny) a čtení receptur. Na testovacím cloudu se to pozná; případně
  stačí dotaz na podporu Dotykačky s naším Client ID.
- **Teď:** nic se nezapisuje. Receptury se zkusí číst; když na ně appka
  právo nemá, katalog se načte bez nich jako dřív.

## 74. Jiné platby — pod jakým uživatelem pokladny se odpis zapíše

**Vzniklo:** 25. 10. 2026.

POS akce se v pokladně provede pod uživatelem. Když ho appka nepošle,
použije pokladna „uživatele integrace“, kterého Dotykačka vytvořila pro
Foodtab.

- **Teď (až se zápis zapne):** uživatel integrace. V Dotykačce pak u odpisu
  bude jeho jméno, ne jméno schvalovatele; kdo výdej schválil, je
  v historii záznamu ve Foodtabu.
- **Pozor:** uživatel integrace musí mít v pokladně právo na odpis (jinak
  pokladna vrátí chybu a nic se neodečte) — ověří se na testovacím cloudu.
- **Varianta:** u každého schvalovatele uložit jeho id zaměstnance
  z Dotykačky a odpis zapisovat pod ním.

## 75. Jiné platby — přiřazení položek přes AI: kdy a kolik

**Vzniklo:** 25. 10. 2026.

- **Teď:** AI přiřazuje jen na kliknutí „Najít produkty v pokladně (AI)“
  v panelu Sklad, a jen u položek, které appka nepřiřadila sama (podle
  dřív potvrzeného názvu, čárového kódu nebo podobného názvu). Strop je
  10 hledání na doklad a 100 na firmu denně. Každý návrh AI jde ke
  kontrole a potvrzuje ho člověk.
- **Varianty:** spouštět hledání samo hned po rozpoznání dokladu (jedno
  kliknutí méně, ale platí se i tam, kde to nikdo nepotřebuje); jiný strop.

## 76. Rezervace a akce — kdo co vidí a kdo to dostane

**Vzniklo:** 25. 10. 2026, nová sekce Provoz → Rezervace a akce
(docs/rezervace-navrh.md, oddíl 6). Čísla 71–75 si bere souběžná práce
na výdeji ze skladu, proto tady začínám od 76.

- **Teď:** dvě nová práva v Provozu. „Vidět rezervace a kalendář akcí“
  (kalendář, rezervace, poznámky, dokumenty) a „Zapisovat rezervace
  a akce, poznámky a přílohy; vidět kontakty hostů“ (citlivé).
  **Telefon a e-mail hosta vidí jen ten, kdo zapisuje.** Stávajícím
  zaměstnancům jsem práva **nikomu nepřidal** — vidí je jen majitel.
  Nové firmy: provozní obě, vedoucí směny čtení.
- **Proč:** do zařazení u zákazníků se bez pokynu nesahá
  (20260831010000) a kontakt hosta je osobní údaj — číšník potřebuje
  vědět, kdo přijde a kolik jich bude, ne jeho číslo.
- **Co udělat:** v Nastavení → Zařazení zaškrtnout práva tam, kde mají být
  (návrh: Provozní obě, Vedoucí směny čtení, Servis čtení).
- **Když to má být jinak:** řekněte, která zařazení mají co dostat
  automaticky — je to jedna migrace.

## 77. Rezervace z rezervačního systému — čí je pravda

**Vzniklo:** 25. 10. 2026, Rezervace a akce, import ze souboru a kostra
napojení (docs/rezervace-navrh.md, oddíl 3).

- **Teď:** u rezervace, která přišla ze souboru nebo ze systému, patří
  **čas, počet osob, stav, jméno, telefon, e-mail a poznámka hosta
  zdroji** — při každém novějším načtení se přepíšou a ve Foodtabu je
  měnit nejde. **Druh (rezervace/akce), název, typ akce, menu, záloha,
  poznámky a dokumenty patří Foodtabu** a import je nikdy nepřepíše.
  Stůl/prostor import jen doplní, když je prázdný. Zrušení ve zdroji =
  „zrušená“, nic se nemaže; rezervace, která v souboru chybí, zůstává.
- **Proč:** jinak by se oprava ve Foodtabu při dalším načtení tiše
  vrátila, nebo by import smazal poznámky obsluhy. Zápis zpět do
  rezervačního systému zatím neumíme (a kontrakt ho v první verzi
  nechce), takže pravda o čase a počtu musí zůstat tam.
- **Když to má být jinak:** např. „stav nedorazili zapisujeme ve
  Foodtabu“ — šel by udělat výjimkou pro jeden údaj, ale dokud ho appka
  neumí poslat zpátky, rozejde se s rezervačním systémem.

## 78. Rezervace — který rezervační systém napojit jako první?

**Vzniklo:** 25. 10. 2026. Zadání chce sekci „propojit na externí
rezervační systém“, ale neříká na který. Průzkum je v
docs/rezervace-navrh.md, oddíl 1.

- **Teď:** napojení jde **připravit** (Rezervace → Napojení a import),
  ale zůstane „čeká na připojení“ — adaptér žádného systému není
  a databáze „připojeno“ bez ověřeného přístupu nedovolí. Rezervace jdou
  zapsat ručně nebo načíst ze souboru CSV.
- **Proč:** tvar dat se bez dokumentace a přístupu nevymýšlí (stejné
  pravidlo jako u pokladen).
- **Potřebuji vědět:** jaký rezervační systém používá Černá Perla a jaký
  Bernard (nebo jestli rezervace vedete v sešitě / v Dotykačce).
  **Doporučení: Dotykačka** — má rezervace v API i webhooky a pokladnu už
  máme napojenou; stačí ověřit, že stávající přístup rezervace smí číst.
  Druhá nejlépe popsaná je TheFork (přístup ale vydává TheFork).

## 79. Rezervace — jaké dokumenty jde přikládat

**Vzniklo:** 25. 10. 2026, přílohy k rezervacím a ke dnům.

- **Teď:** **fotky (JPEG, PNG, WebP) a PDF**, každý do 10 MB, nejvýš 20 na
  rezervaci nebo na den pobočky. Velké fotky z telefonu se před nahráním
  zmenší. Word a Excel ne.
- **Proč:** stejná sada jako přílohy ve Vzkazech a doklady Jiných plateb
  — vyzkoušená, a smlouva nebo menu jde vždycky uložit jako PDF.
  Nejopatrnější varianta.
- **Když to má být jinak:** „povolit Word a Excel“ — dva řádky
  (kbelík a kontrola v databázi), bez maker (.docm/.xlsm ne).

> **ROZHODNUTÍ ŠÉFÍKA (2. 11.): „přidej ještě možnost přidat dokument word
> do rezervací a akcí“.** Word **.docx** jde přikládat (migrace
> 20261106110000, scénář krok108). Starý .doc a .docm s makry dál ne,
> Excel nikdo nechtěl — zůstává zavřený. Word se z detailu **stáhne**
> (prohlížeč ho neotevře), fotka a PDF se dál otevírají v nové záložce.
> Ve Vzkazech se nic nemění.
>
> Oprava k řádku výš: nebyly to „dva řádky“, ale **tři místa** —
> kbelík, kontrola typu v řádku přílohy a pravidlo cesty v úložišti
> (`app.rezervace_cesta`, které hlídá příponu souboru). Bez třetího by
> úložiště .docx odmítlo, i když by ho kbelík pustil.

## 80. Rezervace — záloha od hosta

**Vzniklo:** 25. 10. 2026, akce a uzavřené společnosti.

- **Teď:** u rezervace i akce jde zapsat **částku zálohy a její stav**
  (bez zálohy, požadovaná, zaplacená, vrácená). Je to **jen evidence**:
  appka nic neplatí, nepáruje s bankou a neposílá výzvy.
- **Proč:** banka je ve Foodtabu jen pro čtení a platby záloh za akce
  zatím nikdo nezadal. Pozor na slovo: **„záloha od hosta“** nemá nic
  společného se zálohami zaměstnancům (Docházka → Zálohy).
- **Když to má být jinak:** napárovat zaplacenou zálohu s příchozí
  platbou ve Financích (podobně jako úhrady faktur) — samostatná práce.

## 81. Upozornění na akce a rezervace — komu chodí hned po nasazení

**Vzniklo:** 2. 11. 2026, tlačítko Upozornění v kalendáři akcí
(20261106100000).

- **Teď:** dokud u pobočky **nikoho nevyberete**, na akce a rezervace
  **nechodí nic nikomu**. Ranní souhrn chodí dál jako dosud všem, kdo
  rezervace vidí. Výběr je **stálý seznam za pobočku** (ne volba u každé
  akce zvlášť) a mění ho ten, kdo rezervace zapisuje — upozornění na
  akce a rezervace si sám vypnout nikdo nemůže. **Ranní souhrn ano**
  (Nastavení upozornění, beze změny proti dnešku), a to vyhrává i nad
  výběrem: kdo je vybraný na souhrn a sám si ho vypnul, tomu nepřijde.
  Když jsou takoví všichni vybraní, nepřijde souhrn té pobočky nikomu —
  „všem, kdo vidí“ platí, jen když nikdo vybraný není (nebo když všichni
  vybraní mezitím skončili či přišli o právo rezervace vidět).
  Kdo změnu udělá (zapíše, upraví, zruší), tomu se o **té své** změně
  nic nepošle; o změnách, které udělá někdo jiný, ano.
- **Proč:** nejopatrnější varianta. Upozornění na každou rezervaci všem
  by lidi naučilo zvoneček přeskakovat; a kdo práva na rezervace dnes
  má, je skoro jen majitel (otázka 76).
- **Co udělat:** Provoz → Rezervace a akce → **Upozornění** — u každé
  pobočky zaškrtnout lidi. Kdo v seznamu chybí, nemá právo rezervace
  vidět: nejdřív Nastavení → Zařazení (otázka 76).
- **Když to má být jinak:** „posílat všem, kdo rezervace zapisují, dokud
  nikoho nevyberu“ — změna jedné funkce (`app.rezervace_prijemci`).
  Volba lidí u jednotlivé akce je větší práce (nová tabulka a políčko ve
  formuláři akce).

## 82. Upozornění na akce — změna na dnešek obyčejně, nebo naléhavě?

**Vzniklo:** 2. 11. 2026.

- **Teď:** všechna upozornění na akce a rezervace mají **běžnou
  prioritu** — i změna počtu osob u akce, která je dnes večer.
- **Proč:** nejopatrnější varianta — kdyby bylo důležité všechno, nebude
  nic. Ve většině případů se změna akce dá vyřídit i za hodinu.
- **Když to má být jinak:** „změna nebo zrušení akce na dnešek
  a zítřek jako důležité“ (nebo naléhavé) — jeden řádek ve spoušti
  (`app.rezervace_upozornit`).

## 83. Nová a hned zrušená rezervace — dvě upozornění

**Vzniklo:** 2. 11. 2026.

- **Teď:** když host rezervaci zruší dřív, než si upozornění na novou
  někdo přečetl, zůstanou v seznamu **obě** („Nová rezervace…“
  i „Zrušená rezervace…“). U akcí stejně (nová i zrušená). Dvě změny
  akce za sebou se naopak slučují — platí ta poslední.
- **Proč:** zrušení je informace sama o sobě (stůl je zase volný)
  a smazané nepřečtené upozornění by mohlo zmást toho, kdo ho už viděl
  na zamčené obrazovce telefonu.
- **Když to má být jinak:** „při zrušení nepřečtené upozornění na novou
  smazat“ — malá úprava spouště.

## 84. Graf srovnání tržeb po dnech — párovat podle čísla dne, nebo dne v týdnu?

**Vzniklo:** 4. 11. 2026.

- **Teď:** den se srovnává s **týmž číslem dne** — 17. 10. se 17. 9.
  (nebo se 17. 10. loni), i když je jeden sobota a druhý čtvrtek.
  31. den, který srovnávací měsíc nemá, je bez čáry.
- **Proč:** tak to čte každý („17. proti 17.“), sedí to s tabulkou pod
  grafem a nic se neposouvá přes konec měsíce. Den v týdnu by byl přesnější na tvar týdne (pátky proti
  pátkům), ale čára by pak u začátku a konce měsíce brala dny z jiného
  měsíce.
- **Když to má být jinak:** „po dnech srovnávat stejný den v týdnu“ —
  změna párování v `lib/trzby-srovnani.ts` (`sestavitGraf`) a popisků
  bubliny, bez migrace.

## 85. Graf srovnání tržeb po měsících — jen proti loňsku, bez přepínače

**Vzniklo:** 4. 11. 2026.

- **Teď:** po měsících (celý rok) se srovnává **vždy s předchozím
  rokem** a přepínač „Předchozí období / Předchozí rok“ jako
  v Dotykačce tam není. Po dnech je: **Předchozí měsíc / Stejný měsíc
  loni**.
- **Proč:** u celého roku je „předchozí období“ a „předchozí rok“
  totéž. Dvě tlačítka, která dělají stejnou věc, by mátla.
- **Když to má být jinak:** např. „po měsících srovnávat jen do
  dneška“ (leden–říjen proti lednu–říjnu loni) — nový druh srovnání
  v `srovnavaciObdobi`, bez migrace.

## 86. Graf srovnání tržeb — kdy je počet prodejních dní „nesrovnatelný“

**Vzniklo:** 4. 11. 2026 (nález z kontroly kódu).

- **Teď:** když má kterákoli provozovna v měsíci na jedné straně méně
  než **2/3** prodejních dní druhé strany (např. 12 dní proti 31 —
  pokladna napojená v půlce měsíce), graf rozdíl v procentech
  **neukáže** a řekne proč. Týden zavřeno (24–27 dní z 31) ještě
  projde a rozdíl se ukáže.
- **Proč:** z dat nejde poznat „zavřeno“ od „ještě nenapojeno“. Falešný
  růst o 150 % je horší než chybějící procento — čísla v bublině
  i tabulce zůstanou.
- **Když to má být jinak:** jiná hranice (třeba „jen když je to méně
  než polovina“) — jedna konstanta `NEJMENE_DNI_PROTI`
  v `lib/trzby-srovnani.ts`.

## 87. Přesazení v Choice u akce — poslat upozornění?

**Vzniklo:** 4. 11. 2026 (nález z kontroly kódu u stolů z Choice).

- **Teď:** když se v Choice změní stoly u rezervace, Foodtab je při
  dalším načtení přepíše, ale **upozornění nepošle**, ani když je
  rezervace akce. Upozornění na změnu dál hlídá jen „Stůl / prostor“,
  který píše obsluha.
- **Proč:** stoly se v Choice přeskupují často (spojí se dva stoly,
  host se přesadí k oknu). Každé přeskupení by poslalo upozornění
  vybraným lidem a u akcí by upozornění přestala znamenat „něco se
  změnilo, podívej se“.
- **Když to má být jinak:** „u akcí posílat i změnu stolů z Choice“ —
  spoušť `trg_rezervace_upozornit_zmena` začne hlídat i `misto_zdroje`
  (jen u akcí). Je to nová migrace a `db push`.

## 88. Délka návštěvy z Choice — v jakých jednotkách?

**Vzniklo:** 4. 11. 2026.

- **Teď:** Choice posílá délku návštěvy (`visitDuration`, u #105 „2h“),
  ale dokumentace neříká, jestli v minutách, nebo v milisekundách.
  Foodtab ji proto nepřevádí a konec rezervace nechá prázdný. Každé
  načtení si ale uloží až 5 ukázek (délka a číslo rezervace) do
  `externi_ucet.ukazka_delky` u napojení.
- **Proč:** odhadnutý konec by mohl být špatně o celé řády (120 minut
  proti 120 milisekundám) a z konce by se počítala obsazenost. Prázdný
  konec je poznat, špatný ne.
- **Co je potřeba:** uložené ukázky přečtu (jen čtení) a porovnám je
  s Choice. Kód je nasazený od 7. 11., ale ukázky se uloží až prvním
  načtením — Choice od 3. 11. nenačítá (403), čeká na „Ověřit znovu“. Když u #105 vyjde 120, jsou to minuty. Pak
  stačí převod v `radekZChoice` (`lib/rezervace-choice.ts`) a konec se
  začne vyplňovat, bez migrace. S koncem by šla i obsazenost stolů
  v čase.

## 89. Choice odmítl přístup — jak často to Foodtab zkouší znovu sám?

**Vzniklo:** 7. 11. 2026 (Choice 3. 11. v 19:41 jedinkrát vrátil 403
a obě napojení pak čtyři dny stála, dokud by někdo nezmáčkl „Ověřit
znovu“).

- **Teď:** naplánovaná úloha (každých 15 minut) napojení, které stojí
  („vyžaduje pozornost“ nebo „chyba“), zkusí znovu **jednou za 2 hodiny**
  — tentýž dotaz jako „Ověřit znovu“ (`GET /bookings/list?page=1&perPage=1`,
  do Choice nic nepíše), přes společnou frontu dotazů (1 dotaz za 5,5 s),
  nejvýš jeden test za běh úlohy. Dvě hodiny se počítají od posledního
  ověření (i ručního) nebo běhu načítání, podle toho, co bylo později.
  Když test projde, napojení je zase „připojeno“ a hned se načítá. Když
  ne, zkusí se za další 2 hodiny — **bez konce**, dokud to někdo
  nespraví.
- **Proč 2 hodiny:** každých 15 minut by šlo rychleji, jenže 3. 11.
  přišla 403 hodinu po dvou 429 (příliš mnoho dotazů). Kdyby šlo
  o blokaci za počet dotazů, dotaz každou čtvrthodinu by ji mohl držet
  pořád. Jednou za den by byl šetrnější, ale výpadek by se spravil
  nejdřív druhý den a rezervace z večera by chyběly. 2 hodiny jsou
  12 dotazů denně na napojení navíc — u dvou podniků 24 proti stovkám,
  které dělá samo načítání.
- **Co to stojí:** běh úlohy, ve kterém test jde (jeden z osmi), začne
  načítat o jedno místo ve frontě (5,5 s) později. Se dvěma zdravými
  napojeními se v takovém běhu může druhé nevejít a načte se až za
  15 minut (nezávislá kontrola 7. 11., nález 6). Jedno stojící napojení
  to nevadí; kdyby jich stálo mnoho (8+), zkoušelo by se v každém běhu
  — pak by stálo za to zkoušet je řidčeji (prodlužovat odstup po
  každém neúspěchu, bez migrace).
- **Proč bez konce:** když přístup opravdu vzali (zrušená aplikace
  v Choice), test 12× denně nic nerozbije — jen dostane zase 403.
  Konec po N dnech by znamenal, že výpadek, který Choice spraví za
  týden, by už nikdo nezachytil.
- **Když to má být jinak:** jedna konstanta `OPAKOVAT_TEST_PO_MS`
  v `lib/rezervace-choice.ts` (třeba 1 h nebo 6 h); věta u napojení
  („zkouší znovu sám každé 2 hodiny“) se z ní skládá sama. Databáze
  pustí 30 minut až 24 hodin, víc ani míň bez nové migrace nejde.
  „Po N dnech přestat“ je změna v `opakovatTestChoice`
  (`lib/rezervace-choice-sync.ts`), bez migrace.

## 90. Upozornění na výpadek i u banky a pokladny?

**Vzniklo:** 7. 11. 2026 (zadání: „zvaž totéž i pro banku a pokladnu,
ale nerozšiřuj rozsah bez důvodu“).

- **Teď:** upozornění „Choice nenačítá rezervace“ chodí **jen u Choice**
  (podmínka spouště v migraci 20261108100000). Banka a pokladna mají
  stav „vyžaduje pozornost“ taky, ale nic neposílají — jako dosud.
- **Proč ne hned:** „vyžaduje pozornost“ tam znamená víc věcí. Pokladna
  ho dostane i při nastavení, když ještě není přiřazená provozovna
  (to dělá člověk, který to vidí); u KB je to i konec souhlasu, který
  se obnovuje v KB. Upozornění by tam potřebovalo vlastní texty, odkaz
  (Finance → Integrace, ne Rezervace) a rozmyslet, komu (vidět stav
  banky může mít jiný okruh lidí než správa rezervací). Bez toho by
  chodila i tam, kde se nic nestalo.
- **Totéž riziko tam je:** úloha pokladny napojení ve „vyžaduje
  pozornost“ přeskakuje (`lib/pokladna-sync.ts`), takže jediná odmítnutá
  odpověď ji zastaví napořád stejně jako Choice 3. 11.
- **Když to má být jinak:** spoušť je napsaná obecně (tělo nese oblast
  a poskytovatele); rozšíření = nová migrace, která uvolní podmínku
  `new.poskytovatel = 'choice'` pro vybrané oblasti, plus texty a odkaz
  v `lib/upozorneni-text.ts` a `lib/upozorneni-odkaz.ts`. Opakovaný
  test pro pokladnu by byl zvláštní práce v `lib/pokladna-sync.ts`.

## 91. Výpadek napojení zvoní nejvýš jednou za 24 hodin — stačí?

**Vzniklo:** 7. 11. 2026 (nezávislá kontrola PR s upozorněním na
výpadek, nález 1: když napojení kolísá — opakovaný test projde a další
běh dostane od Choice zase 403 — přišel by výpadek každé 2 hodiny,
majiteli jako push i v noci).

- **Teď:** první výpadek napojení zvoní (push majiteli hned, ostatním
  na začátku směny). Další výpadek **téhož napojení do 24 hodin od
  toho, co zvonilo**, přijde **tiše** — v seznamu upozornění je (a
  nahradí nepřečtené „zase načítá“, takže tam je, co platí teď), ale
  bez push a mimo odznak. Po 24 hodinách zvoní zase.
- **Proč:** kdo dostane push každé 2 hodiny, vypne si upozornění úplně
  — a pak nepřijde ani to, na kterém záleží. Jednou za den stačí, aby
  o výpadku někdo věděl; stav je vždycky vidět v Rezervace → Napojení.
- **Když to má být jinak:** jedno číslo v migraci 20261108100000
  (`interval '24 hours'` ve spoušti `app.integrace_vypadek_upozornit`).
  Před `db push` stačí přepsat; po něm nová migrace.

## 92. Přílohy, které nepřečetl výpadek AI — vrátit samy, nebo tlačítkem?

**Vzniklo:** 10. 11. 2026 (oprava příjmu faktur z e-mailu: 9.–25. 10.
došel u Anthropicu kredit, pak neplatil klíč, a kód každou přílohu
odložil do ruční kontroly jako vadný doklad — 1 017 příloh).

- **Teď:** nic se nevrací samo. U každé schránky v Integracích → E-mail
  je tlačítko **„Přečíst znovu (N)“** a vrátí do fronty jen přílohy,
  které nepřečetla chyba účtu AI (kredit, klíč, oprávnění, limit útraty)
  nebo nepovedený zápis do Faktur — a jen ty, které mají uložený soubor.
  PDF s heslem, moc velké přílohy a ISDOCX zůstanou v ruční kontrole.
  Vrácené přečte běžná úloha: nejvýš 300 přes AI denně (strop se
  neměnil), **nové e-maily mají přednost** (fronta teď bere nejnovější
  e-mail první). Faktura z vrácené přílohy jde do Faktur vždy **ke
  schválení** s poznámkou „ověřte, že ji mezitím nikdo nezadal ručně“ —
  ležela týdny v ruční kontrole a dvojí platbě musí zabránit člověk.
- **Proč tlačítko:** přečíst přes tisíc příloh stojí peníze za AI
  (zhruba jako 2–3 měsíce běžného příjmu) a zabere několik dní stropu.
  Utrácet to bez výslovného souhlasu se mi nezdálo správné. Jedno
  kliknutí u schránky je ten souhlas.
- **Vedlejší účinek pořadí „nejnovější první“:** dokud chodí nové
  e-maily, staré vrácené se čtou až po nich. Při 300 denně a běžném
  přítoku to nevadí; kdyby nových bylo přes 300 denně, staré by čekaly.
- **Když to má být jinak:** „vrátit samo“ = zavolat
  `vratitDoFrontyJadro` z úlohy (`lib/faktury-prijem-jadro.ts`), bez
  migrace. Pořadí fronty je jedno `.order(…)` v `nactiKeZpracovani`
  (`lib/faktury-prijem-sync.ts`).

## 93. Poplach o nefunkční AI jen přes GitHub — stačí?

**Vzniklo:** 10. 11. 2026 (tamtéž: 9.–25. 10. úloha i hlídač hlásily
„v pořádku“, protože úloha doběhla s HTTP 200 — o výpadku AI nevěděl
nikdo).

- **Teď:** když je u schránky AI povolená, ale nejde (klíč, kredit,
  oprávnění, vyřazený model, zablokovaná organizace — nebo AI odmítne
  dvě přílohy za sebou úplně stejnou chybou, kterou nikdo nepředvídal),
  úloha vrátí `ai_nedostupne: true` a **workflow „Faktury —
  příjem z e-mailu“ na GitHubu skončí červeně** — GitHub o tom pošle
  e-mail (u plánovaných běhů tomu účtu, který plán workflow založil nebo
  naposledy změnil, a jen když má v GitHubu zapnutá upozornění na
  Actions). Důvod je u schránky v Integracích → E-mail.
  Úloha sama dál vrací 200 a pokračuje (ISDOC a ostatní schránky se
  zpracují, PDF a fotky počkají ve frontě).
- **Proč ne chybový kód úlohy:** kdyby úloha při výpadku AI vrátila
  chybu, hlídač plánovače by to viděl, ale workflow by po prvním kole
  přestal dočítat i to, co jde bez AI. Červený workflow stačí a nic
  nezastaví.
- **Slabina:** GitHub plánované běhy zpožďuje a některé vynechá, a
  e-mail jde jen na jeden účet GitHubu. Běh z GitHubu, který se potká
  s během z pg_cron (oba v :09 a :39), dostane „už běží jinde“ a poplach
  v tom kole nevyhlásí — zachytí ho až další. Upozornění v aplikaci
  (zvonek) to zatím **neposílá**.
- **Když to má být jinak:** upozornění v aplikaci by šlo po vzoru
  výpadku Choice (PR #178, spoušť na stavu napojení) — nová migrace
  a texty v `lib/upozorneni-text.ts`.

## 290. Zálohy v nákladech: počítat „to větší z vyděláno a zálohy“?

> **ROZHODNUTÍ ŠÉFÍKA (29. 11.): „pravidlo 290 platí."** Náklad na
> člověka za měsíc = to větší z vyděláno a zálohy (`lib/naklady-lidi.ts`,
> Finance → Náklady práce a Výdělky → Náklady na lidi). Bez migrace.

**Vzniklo:** 29. 11. 2026, návrh rozdělení Docházky
(`docs/dochazka-menu-navrh.md`, oddíl 3). Zadání: zálohy vedení se
počítají do celkových nákladů, stejně jako zálohy zaměstnanců.

- **Teď:** Finance → Přehled → Náklady práce sčítá jen *vydělané* mzdy
  (docházka × sazba). Kdo nemá sazbu nebo nepíchá (typicky majitel
  a vedení), má vyděláno 0 a jeho zálohy nejsou v nákladech nikde.
- **Návrh:** náklad na člověka za měsíc = **to větší** z vyděláno
  a zálohy. U zaměstnance se sazbou zůstane vyděláno (záloha je kus
  mzdy, nepočítá se dvakrát), u majitele a vedení bez sazby jejich
  zálohy. Nikde se nemusí označovat, kdo je vedení.
- **Slabé místo:** kdo si vybere víc, než vydělal, a přeplatek se mu
  strhne příští měsíc, toho náklad za oba měsíce vyjde vyšší
  o přeplatek.
- **Když to má být jinak:** „vyděláno + zálohy jen u lidí, kteří
  v měsíci nemají žádnou sazbu“. Je to účetně čistší, ale vedoucí se
  sazbou, který nepíchá, by měl náklad 0 i se zálohou. Obojí je jedna
  funkce v `lib/`, bez migrace.

## 291. Bere si majitel zálohy přes Foodtab?

> **ROZHODNUTÍ ŠÉFÍKA (29. 11.): „beru si zálohy přes foodtab."**
> Výjimka „ne majitel“ se ruší migrací
> `20261201110000_zaloha_i_majiteli.sql` (scénář krok131, krok57 oddíl e
> upravený). Majitel bez pobočky se nabízí na každé pobočce firmy jako
> ostatní lidé „celé firmy“. **Do ostré databáze až po `db push` na
> pokyn.**

**Vzniklo:** 29. 11. 2026, tamtéž (oddíl 1, „Zálohy v nákladech dnes“).

- **Teď:** majitel **bez domovské pobočky** se v nabídce „Komu“ u záloh
  nenabízí. V databázi je to napsané výslovně (`app.patri_k_zaloze`,
  migrace 20260924120000): „zálohu si nebere a v nabídce každé pobočky
  by jen překážel“. Nabídne se jen tehdy, když má domovskou pobočku
  nebo na pobočce směnu. Ostatní vedoucí bez pobočky se nabízejí.
  Záloha navíc potřebuje zaměstnanecký záznam. Majitel bez něj si
  zálohu zapsat nemůže vůbec.
- **Otázka:** „moje zálohy“ ze zadání = máte zaměstnanecký záznam
  s domovskou pobočkou (pak se nic měnit nemusí), nebo se má výjimka
  „ne majitel“ zrušit (malá migrace, `db push` jen na pokyn)?

## 292. Majitel a vedení bez domovské pobočky v nákladech pobočky

> **ROZHODNUTÍ ŠÉFÍKA (29. 11.): „292 ano."** Zůstává, jak je: kdo nemá
> domovskou pobočku, je v nákladech jen v pohledu Celá firma.

**Vzniklo:** 29. 11. 2026, tamtéž (oddíl 3).

- **Teď a v návrhu:** mzdy i zálohy se na pobočce počítají podle
  **domovské pobočky** člověka (`vydelky_prehled`). Kdo ji nemá
  (typicky majitel), je v nákladech jen v pohledu **Celá firma**.
- **Když to má být jinak:** zálohy lidí bez domovské pobočky připsat
  pobočce, **na které se vydaly** (záloha ji má zapsanou). Chce to
  novou databázovou funkci (migrace) a rozdělení mzdy podle místa
  práce by pak přirozeně přišlo na řadu taky (stará otázka u Výdělků
  po dnech, bod C migrace 20260925130000).

## 293. Přehled po lidech s hodinami za měsíc (fáze 2, migrace)

> **ROZHODNUTÍ ŠÉFÍKA (29. 11.): „293 ano."** Fáze 2 je hotová ve větvi
> `dochazka-menu-rozdeleni`: `public.dochazka_po_lidech`
> (`20261201100000_dochazka_po_lidech.sql`, scénář krok130). Do `db push`
> ukazuje obrazovka seznam lidí bez hodin a s poznámkou, že hodiny
> přibudou po nasazení databáze.

**Vzniklo:** 29. 11. 2026, tamtéž (oddíl 4, bod 8).

- **Návrh fáze 1 (bez migrace):** Zaměstnanci → Docházka ukáže „Teď
  v práci“, „Neukončené“ a lidi s odkazem na jejich docházku po dnech.
  Hodiny za měsíc u každého člověka v seznamu ještě nebudou.
- **Fáze 2:** nová funkce `public.dochazka_po_lidech` (odpracováno,
  počet dní, neukončené a „teď v práci“ za měsíc u každého člověka).
  Musí být v databázi, protože vedoucí s docházkou, ale bez Rozpisu
  směn, seznam zaměstnanců přímo nepřečte. Hodiny se navíc mají počítat
  stejně jako ve mzdě. `db push` jen na pokyn.
- **Otázka:** dělat fázi 2 hned po fázi 1, nebo počkat, jestli seznam
  s odkazy stačí?

## 294. Zaměstnanci na telefonu pod „Více“?

> **ROZHODNUTÍ ŠÉFÍKA (29. 11.): „294 místo vzkazů."** Zaměstnanci stojí
> v menu před Vzkazy a úkoly, takže kdo je vidí (docházka, mzdy nebo
> zálohy ostatních), má je na telefonu ve spodní liště místo Vzkazů.
> Vzkazy jsou pro něj pod „Více“. Ostatním lišta zůstává.

**Vzniklo:** 29. 11. 2026, tamtéž (oddíl 2).

- **Návrh:** spodní lišta zůstává Dnes · Směny · Docházka · Vzkazy.
  Bere první čtyři položky, takže Zaměstnanci stojí v menu až za
  Vzkazy a úkoly a na telefonu jsou pod „Více“ (o ťuknutí dál).
- **Když to má být jinak:** pro vedení dát Zaměstnance do lišty místo
  Vzkazů. To by ale vedení schovalo Vzkazy, které potřebuje každý den
  (proto se Vzkazy do lišty 8. 9. dostaly).

## 295. Moje zálohy při volbě firmy „neukazovat“

> **ROZHODNUTÍ ŠÉFÍKA (29. 11.): „295 ne."** Čteno jako „ne jinak“: záložka
> Moje zálohy zůstává vždycky, při „neukazovat“ ukáže jen zálohy
> k potvrzení a větu, že přehled firma neukazuje. Kdyby „ne“ mělo
> znamenat „záložku při neukazovat schovat“, je to malá úprava
> v `app/[rozsah]/dochazka/zalozky-prava.ts` (přečíst volbu firmy)
> a vrátit zálohy k potvrzení na Moje docházku. Bez migrace.

**Vzniklo:** 29. 11. 2026, tamtéž (oddíl 2, Moje docházka → Zálohy).

- **Návrh:** záložka Moje zálohy se kreslí vždycky. Zálohy k potvrzení
  ukazuje vždy (potvrdit převzetí musí jít), ale součty, zálohy po
  dnech a „zbývá k výplatě“ jen podle volby firmy (nastavení na
  stránce Záloh: odečítat / jen ukázat / neukazovat), stejně jako
  dnes dlaždice a Můj účet.
- **Když to má být jinak:** při „neukazovat“ záložku úplně schovat
  a zálohy k potvrzení nechat na Moje docházce, kde jsou dnes.

## 296. Kdo s právem „úkoly v Choice“ vidí kontakt hosta

**Vzniklo:** 30. 11. 2026, změna rezervace v Choice rukama obsluhy
(`docs/rezervace-choice.md`, „Když se má změnit rezervace v Choice“).

- **Vybral jsem:** kdo má právo „Dostávat úkoly změnit rezervaci
  v Choice“, vidí na stránce úkolu jméno hosta, čas, počet a **nový
  telefon nebo e-mail**, když se právě ten mění (i dnešní telefon
  z Choice, aby věděl, co přepisuje). Jinak by změnu na tabletu
  neudělal. Právo **není označené jako citlivé**, protože ho má
  dostat běžná obsluha.
- **Proč opatrně dost:** do push na zamčené obrazovce jméno ani
  kontakt nejdou nikdy (jen číslo rezervace, den, čas, počet,
  pobočka). Kontakt ukazuje až stránka po přihlášení a jen tomu, kdo
  právo má **na té pobočce**.
- **Když to má být jinak:** (a) právo označit jako citlivé — v migraci
  jedno slovo (`sensitive true`, nová migrace), Nastavení → Zařazení
  ho pak ukáže se štítkem „citlivé“; nebo (b) obsluze kontakt neukazovat vůbec a změnu
  kontaktu dělat jen tomu, kdo rezervace zapisuje — úprava ve funkci
  `rezervace_zmena_zdroje` (maskovat i pro `zmeny_zdroje`) a nová
  migrace.

## 297. Úkol v Choice k rezervaci, jejíž den už proběhl

**Vzniklo:** 30. 11. 2026, tamtéž.

- **Vybral jsem:** úkol k rezervaci, jejíž den už proběhl, se nikomu
  nepošle (ani tomu, kdo si píchne příchod). Úkol, který už odešel,
  ale zůstane otevřený („Čeká na obsluhu“) a visí ve zvonečku, dokud
  ho někdo nepotvrdí „Hotovo v Choice“ nebo neodvolá. Nic se neuzavírá
  samo podle kalendáře — nechtěl jsem, aby úkol zmizel jen proto, že
  minula půlnoc.
- **Když to má být jinak:** uzavřít ho samo po skončení provozního
  dne rezervace (nový stav „propadlo“ a úloha v plánovači) — nová
  migrace, scénář `krok140` se rozšíří.

## 298. K jakým měsícům jde zálohu přiřadit?

**Vzniklo:** 1. 12. 2026, záloha patří k měsíci (zadání „u vyplácení
záloh přidej možnost, aby se vydaná záloha vztahovala k určitému
měsíci“; migrace `20261203100000_zalohy_mesic.sql`).

- **Vybral jsem:** k měsíci výplaty, k předchozímu, nebo
  k následujícímu. Výchozí je měsíc výplaty — kdo na výběr nesáhne,
  zapíše zálohu jako dosud. Hlídá to databáze dvakrát: omezení na
  tabulce (platí pro každou cestu dovnitř) a funkce výplaty (kvůli
  srozumitelné hlášce).
- **Proč opatrně:** projde nejčastější případ (záloha za listopad
  vyplacená začátkem prosince) i záloha dopředu na příští měsíc.
  Neprojde překlep o půl roku nebo o rok, který by tiše snížil
  výplatu v měsíci, kam záloha nepatří.
- **Když to má být jinak:** širší rozsah (např. ±2 měsíce) je úprava
  omezení `advances_mesic_u_vyplaty` a dvou podmínek ve funkcích
  `vyplatit_zalohu` a `zmenit_mesic_zalohy` — nová migrace, scénář
  `krok141` se upraví.

## 299. Do kdy jde měsíc u vyplacené zálohy změnit?

**Vzniklo:** 1. 12. 2026, tamtéž.

- **Vybral jsem:** měsíc u už vyplacené zálohy jde změnit jen **do
  konce měsíce, který následuje po měsíci výplaty** (vyplacená
  v listopadu → do 31. 12.). Pak už ne. Uzávěrku mezd Foodtab nemá
  (mzdy počítá účetní ve svém programu), takže tohle je náhrada: aby
  se záloha nepřestěhovala v mzdách, které už mohou být spočítané.
  Měnit smí jen ten, kdo smí zálohu vyplatit a stornovat
  (`advances.manage` na pobočce, kde se vydala); každá změna jde do
  auditu se starým i novým měsícem. Storno zůstává, jak bylo.
- **Když to má být jinak:** (a) měnit kdykoli — vyndat jednu podmínku
  ve funkci `zmenit_mesic_zalohy` (nová migrace); (b) zavést uzávěrku
  mezd („Mzdy za listopad uzavřené“) — větší práce, nová tabulka
  a obrazovka.

## 300. Kde se záloha za jiný měsíc ukáže

**Vzniklo:** 1. 12. 2026, tamtéž.

- **Vybral jsem:**
  - **Výdělky, Náklady na lidi, Můj výdělek, Moje zálohy:** záloha se
    počítá v měsíci, ke kterému patří.
  - **Po dnech** (Výdělky → Po dnech, Moje zálohy): záloha stojí
    v tabulce měsíce, ke kterému patří, ale **na dni výplaty** — i když
    je to den z jiného měsíce (2. 12. v tabulce listopadu), s poznámkou
    „vyplaceno v jiném měsíci“. Den se nemění, aby neříkal nepravdu
    o tom, kdy peníze přešly z ruky do ruky. Součet dnů je dál přesně
    součet po lidech.
  - **Seznam na stránce Zálohy** (běžný měsíc): zálohy vyplacené
    v tomhle měsíci **i** zálohy, které k němu patří (třeba vyplacená
    v listopadu dopředu na prosinec). Součet „za prosinec“ je jen
    z těch, které k prosinci patří — stejné číslo jako ve Výdělcích;
    vyplacené teď za jiný měsíc se uvedou zvlášť („k jinému měsíci …“).
  - **Moje zálohy** jdou o jeden měsíc dopředu (zálohy vyplacené
    dopředu na příští měsíc). Můj výdělek do budoucna dál nejde.
  - **Ranní přehled** (e-mail) zůstává podle dne výplaty — je to
    hotovost, která ten den odešla z pokladny.
- **Když to má být jinak:** zálohu v Po dnech posadit na první den
  měsíce, ke kterému patří (místo dne výplaty) — úprava funkcí
  `vydelky_po_dnech` a `muj_pracovni_ucet`, nová migrace.

## 301. Změna měsíce: dát vědět zaměstnanci? Blokovat při pozastavení?

**Vzniklo:** 1. 12. 2026, tamtéž.

- **Vybral jsem:** zaměstnanec o změně měsíce **upozornění nedostane**
  — vidí ji v Moje zálohy a změna je v auditu. Pozastavení záloh
  změnu měsíce **neblokuje** (není to nová výplata, peníze už předal).
  Potvrzení převzetí (PIN, telefon, majitel) se změnou měsíce nemění;
  potvrzuje se převzetí peněz, ne měsíc.
- **Když to má být jinak:** upozornění při změně = jedno volání
  `app.notifikovat` ve funkci `zmenit_mesic_zalohy` a věta v textech
  upozornění (nová migrace).

## 302. Píchnout i ve spodní liště jiných modulů?

**Vzniklo:** 1. 12. 2026, spodní lišta na mobilu (zadání „aby
zaměstnanci dole v liště na mobilu nebo i zvýrazněné jako první viděli
ikonu na píchání příchodů a odchodů“; `lib/spodni-lista.ts`).

- **Vybral jsem:** Píchnout je první a zvýrazněné v liště **Provozu**
  (Dnes, Směny, Vzkazy…) — tam je každý zaměstnanec. Ve Financích,
  Marketingu a v Nastavení zůstává lišta jako dnes, s obrazovkami toho
  modulu. Píchnout tam není a k Moje docházce se jde přes „Více“.
- **Proč opatrně:** lišta má pět míst a páté je „Více“. Píchnout navíc
  by ve Financích vytlačilo jednu jejich obrazovku pod „Více“
  a do modulů, kde se nepíchá, by šlo jen kvůli tomu.
- **Když to má být jinak:** Píchnout první všude — v `slozListu`
  přidat Moje docházku i do lišty ostatních modulů (bez migrace);
  jedna obrazovka modulu pak spadne pod „Více“.

## 303. Kdo Zaměstnance vidí, ale zálohy nevyplácí

**Vzniklo:** 1. 12. 2026, tamtéž (zadání „pro ty co mají právo vydávat
zálohy, aby dole v liště na mobilu byl název vyplatit zálohy nebo jen
zálohy. To bych vyměnil za název zaměstnanci“).

- **Vybral jsem:** Zálohy místo Zaměstnanců dostane do lišty jen ten,
  kdo smí zálohy vyplácet (`advances.manage`). Kdo Zaměstnance vidí
  kvůli docházce nebo výdělkům (`attendance.read`, `payroll.read`), ale
  zálohy nevyplácí, má v liště dál **Zaměstnanci** — Zálohy by mu
  ukázaly jen „nemáte oprávnění“. Zaměstnanci zůstávají pod „Více“
  i u toho, kdo má v liště Zálohy. V liště je napsané „Zálohy“, ne
  „Vyplatit zálohy“ — delší název se do pětiny šířky telefonu nevejde.
- **Když to má být jinak:** jiné pravidlo je jedna podmínka ve funkci
  `zkratkaZaloh` (`app/[rozsah]/nabidka.ts`), bez migrace.

## 304. Ťuknutí na Píchnout v liště: rovnou píchnout?

**Vzniklo:** 1. 12. 2026, tamtéž.

- **Vybral jsem:** Píchnout v liště **otevře Moje docházku**, kde je
  nahoře karta s tlačítky Příchod a Odchod (a odkud se píchá i přes QR
  z tabletu). Samo ťuknutí do lišty nic nezapíše.
- **Proč opatrně:** lišta je pod palcem a ťukne se do ní i omylem —
  při posouvání stránky, s mokrýma rukama. Zapsaný příchod nebo odchod
  pak musí opravovat vedoucí. Na Moje docházce člověk vidí, jestli je
  přihlášený jako „v práci“, a ťukne vědomě.
- **Když to má být jinak:** píchnutí rovnou z lišty (s potvrzením
  „Píchnout příchod v 8:02?“) — nová malá obrazovka, bez migrace;
  stejná serverová akce jako na Moje docházce.

## 306. „Mzdu dle kalendáře“: Rozpis, nebo fond pracovní doby?

**Vzniklo:** 1. 12. 2026, osobní karta „Měsíc v číslech“ (zadání „přehled
odpracovaných hodin, předpokládané hodiny a mzdu dle kalendáře, náklady
zaměstnavatele na hrubou a čistou mzdu samozřejmě orientační“;
`app/[rozsah]/dochazka/karta.tsx`, migrace `20261204100000`).

- **Vybral jsem:** „dle kalendáře“ = **Rozpis směn**. Předpoklad za
  měsíc = uzavřená docházka do dneška + směny v Rozpisu od dneška do
  konce měsíce (i nevydané, bez zrušených). Je to přesně „Předběžně“
  z Výdělků, teď jednou funkcí pro obojí (`app.plan_podle_rozpisu`).
- **Proč:** fond pracovní doby (pracovní dny × hodiny úvazku) Foodtab
  spočítat neumí — nezná úvazek v hodinách týdně, sazby jsou hodinové
  a v gastru se dělá i o víkendech a svátcích. Rozpis je to, co
  vedoucí opravdu naplánoval.
- **Když to má být jinak:** fond podle kalendáře (pracovní dny měsíce
  bez svátků z `lib/svatky.ts` × denní úvazek) vedle Rozpisu jako
  druhý řádek — potřebuje týdenní úvazek u člověka (nový sloupec,
  migrace).

## 307. Prohlášení poplatníka: kde Foodtab pozná, kdo ho podepsal?

**Vzniklo:** 1. 12. 2026, tamtéž (`lib/mzda-orientacne.ts`).

- **Vybral jsem:** Foodtab to neví, a tak karta počítá **bez
  podepsaného prohlášení** — bez slevy 2 570 Kč a u malých příjmů se
  srážkovou daní. Čistá tak vyjde spíš nižší, nikdy vyšší. Karta
  v „Počítáno jako“ řekne, o kolik by čistá s prohlášením byla vyšší.
- **Proč opatrně:** lidé si čísla čtou jako slib. Odhad, který vyjde
  vyšší než výplata, je horší než ten, který vyjde nižší.
- **Když to má být jinak:** zaškrtávátko „podepsal prohlášení
  poplatníka“ u člověka (nový sloupec, zapisuje jen kdo má
  `payroll.manage`). Karta pak počítá se slevou; výpočet to už umí
  (`rozpocitej(…, { prohlaseni: true })`).

## 308. Doplatek zdravotního pojištění do minimálního základu

**Vzniklo:** 1. 12. 2026, tamtéž.

- **Vybral jsem:** když je hrubá u pojištěného úvazku pod minimální
  mzdou (22 400 Kč v roce 2026), karta počítá **doplatek do
  minimálního základu, který platí zaměstnanec** (§ 3 odst. 10 zákona
  592/1992). Výjimky z § 3 odst. 8 (student, důchodce, OSVČ, rodič na
  rodičovské, ZTP/P a další, za které pojištění platí stát nebo oni
  sami) Foodtab nezná. Karta proto řekne, o kolik by čistá bez doplatku
  byla vyšší.
- **Taky se nebere:** poměrné snížení minimálního základu, když člověk
  nastoupí nebo odejde v půlce měsíce nebo je nemocný. Doplatek tak
  vyjde nejvyšší možný.
- **Když to má být jinak:** příznak „doplatek neplatí (výjimka § 3
  odst. 8)“ u člověka (nový sloupec), případně počet dní trvání
  poměru v měsíci.

## 309. Třetina zdravotního pojištění: zaokrouhlení ± 1 Kč

**Vzniklo:** 1. 12. 2026, tamtéž.

- **Vybral jsem:** zdravotní pojištění celkem 13,5 % z hrubé nahoru na
  koruny, zaměstnanec z toho třetinu (nahoru), firma zbytek. Součet
  vždy sedí na zákonné pojistné.
- **Proč se ptám:** mzdové programy třetinu zaokrouhlují různě. Mezi
  čistou a náklady firmy se pak odhad může od výplatnice lišit o 1 Kč.
  U orientačního čísla to nevadí, jen ať to nikoho nepřekvapí.
- **Když to má být jinak:** jiné pravidlo je jeden řádek
  v `rozpocitej` (`lib/mzda-orientacne.ts`), bez migrace.

## 310. HPP s měsíční mzdou a další, co karta nebere

**Vzniklo:** 1. 12. 2026, tamtéž.

- **Vybral jsem:** hrubá na kartě je vždycky **hodiny × hodinová
  sazba** — jinou mzdu Foodtab nezná (`employee_rates` jsou hodinové).
  Kdo má u HPP pevnou měsíční mzdu, příplatky, prémie nebo náhradu za
  dovolenou, toho odhad podhodnotí. Dál se nebere: sleva zaměstnavatele
  na pojistném (zkrácený úvazek), slevy na dani za děti a víc DPP
  u téhož zaměstnavatele v jednom měsíci (sčítají se pro limit
  12 000 Kč).
- **Souvisí s otázkou 108 (Finance, větev Fáze 0):** koeficient odvodů
  zaměstnavatele pro mzdové náklady pobočky. Karta počítá náklady
  zaměstnavatele **po druhu úvazku** (HPP hrubá × 1,338; DPP a DPČ pod
  limitem jen hrubá, nad ním × 1,338) — sazby jsou na jednom místě
  v `lib/mzda-orientacne.ts`. Až se odpoví na 108, mají Finance i karta
  počítat stejně.
- **Když to má být jinak:** měsíční mzda u člověka = nový sloupec
  a druhá cesta výpočtu hrubé (migrace). Ostatní slevy a příplatky =
  údaje, které dnes má jen mzdová účetní.

## 311. Sazby v čistém, nebo v hrubém: výchozí volba pro nové firmy

**Vzniklo:** 1. 12. 2026, „taxy u zaměstnanců jsou v čistém, oprav to“
(`tenant_settings.sazby_jsou`, migrace `20261205100000`).

- **Vybral jsem:** nová firma má **v hrubém** (dosavadní význam).
  Šéfíkova firma (ke dni migrace jediná v ostré databázi) se migrací
  přepne na **v čistém**. Přepnout jde v Nastavení → Firma → Hodinové
  sazby (`settings.manage`, zapisuje se do auditu).
- **Proč hrubá:** je to opatrnější směr vůči lidem. Firma se sazbami
  v čistém, která volbu nenastaví, uvidí na kartě čistou **nižší**, než
  lidé dostanou. Opačná chyba by slibovala víc, než přijde na účet.
- **Když to má být jinak:** výchozí hodnota je jeden řádek migrace
  (`default 'hruba'`); případně se volba může ptát při zakládání firmy.

## 312. Sazby v čistém: opatrné předpoklady nafouknou hrubou a náklady

**Vzniklo:** 1. 12. 2026, tamtéž (`hrubaZCiste` v
`lib/mzda-orientacne.ts`).

- **Vybral jsem:** u sazeb v čistém je čistá daná a karta k ní hledá
  hrubou. Bere stejné opatrné předpoklady jako u hrubých sazeb (bez
  prohlášení poplatníka, otázka 307; s doplatkem zdravotního, otázka
  308). Z čisté tak vyjde **nejvyšší** hrubá a **nejvyšší** náklady
  firmy. Karta v „Počítáno jako“ řekne, o kolik by firmu člověk stál
  méně s prohlášením a bez doplatku.
- **Proč se ptám:** u čistých sazeb je rozdíl velký. Příklad na DPP:
  čistá 10 300 Kč → bez prohlášení přes limit 12 000 Kč, hrubá
  15 344 Kč a náklady **20 531 Kč**; s prohlášením zůstane pod limitem
  a náklady jsou **10 300 Kč**. U hrubých sazeb se stejné předpoklady
  projeví jen o pár stovek čisté.
- **Když to má být jinak:** zaškrtávátka u člověka „podepsal prohlášení
  poplatníka“ a „doplatek neplatí (výjimka § 3 odst. 8)“ (otázky 307
  a 308). Výpočet obojí už umí, chybí jen údaj u člověka (migrace,
  zapisuje `payroll.manage`).

## 313. Finance: Náklady na lidi u sazeb v čistém

**Vzniklo:** 1. 12. 2026, tamtéž.

- **Stav:** Finance (Náklady na lidi, `lib/naklady-lidi.ts`,
  `lib/finance-kpi.ts`) berou výdělek podle sazeb jako mzdový náklad.
  U sazeb v čistém je skutečný náklad vyšší o daň a odvody: u HPP
  zhruba o 80 % (čistá 25 000 Kč → náklady 45 583 Kč, opatrně), u DPP
  pod limitem o srážkovou daň (čistá 10 000 Kč → 11 764 Kč).
- **Proč jsem to neměnil:** Finance se teď přestavují ve vlastní větvi
  (Fáze 0) a do těch souborů tahle změna nesahá. Volba firmy je ale
  v databázi a Finance ji mohou číst (`tenant_settings.sazby_jsou`).
  Oddíl v Nastavení → Firma to říká: „Náklady na lidi ve Financích
  s tím zatím nepočítají.“
- **Návrh:** Finance při sazbách v čistém počítají náklad po lidech
  přes `orientacniMzda({ …, sazby: 'cista' })`, tedy stejně jako karta.
  Souvisí s otázkou 108 (koeficient odvodů).

## 318. Rezervace: místo konání akce jako údaj navíc, ne „pobočka“

**Vzniklo:** 2. 12. 2026, větev `rezervace-akce-misto-konani`
(zadání „přidej možnost do rezervací při přidání akce pobočku catering,
stánek nebo napsat možnost“).

- **Stav:** Akce dál PATŘÍ pobočce (`branch_id`) a „Místo konání“ je
  nový výběr vedle ní: Na pobočce / Catering / Stánek / Jiné… (u Jiné…
  povinný vlastní text, u cateringu a stánku nepovinné upřesnění). U akce
  mimo pobočku se výběr pobočky jmenuje „Zajišťuje pobočka“.
- **Proč takhle, a ne „Catering“ místo pobočky v jednom výběru:** podle
  pobočky se rozhoduje, kdo akci vidí a mění (práva a RLS), komu jde
  upozornění, do kterého kalendáře, Rozpisu směn a ranního souhrnu patří
  a v jakém časovém pásmu se počítá provozní den. Akce bez pobočky by
  z toho všeho vypadla. Catering vždycky někdo zajišťuje — kuchyně
  a lidé té pobočky.
- **Otázka:** Sedí to tak? Kdyby catering zajišťovala „firma“ bez
  pobočky (např. centrální kuchyně), je to větší změna práv a kalendářů
  — samostatné zadání.

## 319. Rezervace: počítat hosty cateringu a stánku do pobočky?

**Vzniklo:** 2. 12. 2026, tamtéž.

- **Stav:** Akce na cateringu, stánku nebo jinde se dál počítá do hostů
  pobočky, která ji zajišťuje — v okénku hostů v Rozpisu směn, v souhrnu
  dne v kalendáři i v ranním souhrnu (jako dnes; nic se nezměnilo).
- **Proč:** kuchyně té pobočky jídlo chystá, takže počet porcí pro ni
  platí. Pro obsluhu v sále ale 80 hostů na zámku nepřijde.
- **Otázka:** Má se u akcí mimo pobočku počet hostů ukazovat zvlášť
  (např. „25 hostů + 80 na cateringu“), nebo je vynechat? Zatím zůstává
  dnešní součet — nejopatrnější, nic nezmizí.

## 320. Rezervace: pevný seznam míst konání, nebo vlastní za firmu?

**Vzniklo:** 2. 12. 2026, tamtéž.

- **Stav:** Volby jsou pevné (Na pobočce, Catering, Stánek, Jiné…)
  a konkrétní místo se píše do pole „Kde“ (do 120 znaků). Kalendář
  ukazuje „Catering: Firma ABC“, „Stánek: Farmářský trh“, „Jinde: …“.
- **Otázka:** Chcete si místa pojmenovat a uložit za firmu (třeba
  „Stánek Náměstí“, „Catering Zámek“), ať se nepíšou pokaždé? To by byla
  nová tabulka a nastavení — samostatné zadání. Do Choice ani do
  příjmového API se místo konání neposílá a import ho nemění.

## 321. Lidé → Archiv: rozpracované směny, otevřený příchod a Výdělky

**Vzniklo:** 2. 12. 2026, větev `zamestnanci-archiv` (zadání „při
vymazání zaměstnance z registru se člověk odebral i ze seznamu lidé,
přesunul bych ho do archivu“). Hlášení
`docs/hlaseni/stav-2026-12-02-lide-archiv.md`.

- **Stav:** „Smazat“ v Lidech je teď „Do archivu“. Člověk zmizí z Lidí
  a objeví se v Nastavení → Lidé → Archiv, odkud ho jde vrátit
  („Vrátit zpět“ — se stejným zařazením a právy). Nic se nemaže. Kdo má
  účet, přestane do firmy vidět (členství se pozastaví jako dosud).
- **a) Budoucí směny — zvoleno: přesun odmítnout.** Dokud má člověk
  v Rozpisu naplánovanou směnu, která ještě nezačala, do Archivu nejde;
  hláška řekne kolik a od kdy a poradí směny přeřadit nebo zrušit.
  Proč: směna člověka v Archivu by v Rozpisu dál visela pod jeho jménem
  a počítala by se do hodin i do exportu, ale uložit ani přeřadit by ji
  nešlo (výběr „Kdo“ ho už nenabízí). **Otázka:** Má to tak zůstat, nebo
  má program při přesunu budoucí směny sám uvolnit jako neobsazené?
- **b) Neukončený příchod — zvoleno: přesun odmítnout.** S příchodem bez
  odchodu (za posledních 31 dní) do Archivu nejde; nejdřív v Docházce
  doplnit odchod, nebo příchod stornovat. Proč: „Doplnit odchod“ nabízí
  jen lidi z Lidí, takže by příchod visel v Neukončených a ukončit by
  nešel. **Otázka:** Nebo ho má program při přesunu ukončit sám? Tím by
  sám určil odpracované hodiny — proto zatím ne.
- **c) Výdělky, Docházka po dnech, náklady na lidi ve Financích —
  zvoleno: beze změny.** Člověk v Archivu z nich zmizí i za minulé
  měsíce. Stejně to bylo i u dosavadního „Smazat“. Záznamy docházky,
  směn a záloh zůstávají a s vrácením se všude objeví zpátky. Obrazovky
  to teď říkají nahlas: Archiv, potvrzení přesunu i hláška po něm.
  **Otázka:** Mají lidé v Archivu ve Výdělcích a v Docházce zůstat za
  měsíce, kdy pracovali? Je to změna výpočtů mezd — samostatné zadání.
- **d) Upozornění k rezervacím.** Výběr lidí pro upozornění (akce,
  rezervace, ranní souhrn) se při přesunu nemaže a po vrácení platí
  zase. Člověka v Archivu upozornění přeskočí. Když byl na pobočce
  vybraný pro souhrn jen on, chová se to jako „nikdo nevybraný“ — souhrn
  jde všem s právem na rezervace (dosavadní chování). **Otázka:** Je to
  tak správně, nebo má souhrn v tom případě nechodit nikomu?
- **e) PIN na kiosku** zůstává uložený a po vrácení platí. Kiosek
  člověka v Archivu nepřijme. Mazat PIN při přesunu by znamenalo
  nastavovat ho po vrácení znovu.

## 322. Zálohy: má „jen majitel“ platit i na obrazovce Zálohy?

**Vzniklo:** 3. 12. 2026, větev `zaloha-na-karte` (zadání „přidej na
kartu zaměstnance možnost vyplatit zálohu. možnost přidej jen pro
majitele/ku. dále do tohoto okna stejné okénko vyplaceno na zálohách“).
Hlášení `docs/hlaseni/stav-2026-12-04-zaloha-na-karte.md`.

- **Stav — zvoleno: obrazovka Zálohy se nemění.** Na kartě zaměstnance
  vyplatí zálohu jen majitel. V Zálohách ji dál vyplácí každý, kdo má
  právo „vyplácet zálohy“ na pobočce. Proč: kdyby „jen majitel“ platilo
  i tam, vedoucí by od nasazení u okénka nikomu nevyplatil.
- **Otázka:** Má to tak zůstat, nebo má zálohy všude vyplácet jen
  majitel?
- **Okénko „Vyplaceno na zálohách“** vidí každý, kdo na téže kartě vidí
  vyděláno (právo na mzdy) — stejné číslo tam už ukazuje osobní karta
  v řádku se zálohami. Jen pro majitele je tlačítko, ne okénko.
  **Otázka:** Je to tak správně?

## 324. Zálohy z odpracovaných dnů: varovat, nebo nepustit? A převádět dluh?

**Vzniklo:** 13. 12. 2026, větev `zaloha-odpis` (zadání „potřebuji
u zadávání záloh aby se záloha odepisovala z odpracovaných dnů — nastav
to dle zkušeností z podobných aplikací“). Staví na PR #202. Hlášení
`docs/hlaseni/stav-2026-12-13-zaloha-odpis.md`. V kódu
`// ROZHODNOUT: (otázka 324)` v `lib/zalohy-odpis.ts` a v migraci
`20261211100000_zaloha_odpis.sql`.

Jak to dělají jinde: aplikace na výplatu mzdy na počkání pustí zálohu
jen z už odpracovaného (strop bývá 50–70 % výdělku) a co se vyplatí,
strhnou z nejbližší výplaty. České mzdové programy berou zálohu jako
srážku ze mzdy; co se v měsíci nesrazí, táhne se jako dluh do dalších
měsíců, dokud se nevyrovná.

- **Stav — zvoleno: ve formuláři je vidět, z čeho se záloha odepisuje.**
  Po výběru člověka a měsíce okénko „Z odpracovaných dnů“ ukáže
  odpracované dny a hodiny, vyděláno, zálohy za měsíc, převod
  z dřívějška a kolik zbývá. Záloha nad „zbývá“ dostane varování
  a tlačítko „Vyplatit i tak“ — **zastavit se nedá** (o penězích
  rozhoduje majitel; strop firmy z nastavení záloh platí dál).
  **Otázka:** Má to zůstat varování, nebo má aplikace víc než „zbývá“
  nepustit? Jinak jde i strop v procentech z výdělku (50–70 % jako
  aplikace na počkání).
- **Stav — zvoleno: co výdělek měsíce nepokryje, převede se dál.**
  Odečte se ve „Zbývá“ ve Výdělcích, na osobní kartě (řádek „Z dřívějška“)
  i ve formuláři, dokud se nevyrovná. Do 13. 12. se to nepřevádělo —
  bylo jen „přeplaceno“ v tom měsíci.
  **Otázka:** Převádět, nebo nechat jen „přeplaceno“ jako dřív?
- **Stav — zvoleno: opatrně.** Převádí se jen z uzavřených měsíců.
  Měsíc, kdy člověk neměl žádnou docházku, se nepřevádí — aplikace jeho
  výdělek nezná (docházka vedená jinde, zálohy z doby před docházkou).
  Měsíc bez sazby převod zastaví: ukáže se „nejde spočítat“, dokud se
  sazba nedoplní. Podle ostrých dat 13. 12. (jen počty) bylo od září
  6 člověko-měsíců se zálohami nad výdělek a 5 z nich bez jediné
  docházky v tom měsíci — bez tohoto pravidla by vznikl dluh, který
  nikdo nedluží.
  **Otázka:** Je to tak správně, nebo se mají převádět i měsíce bez
  docházky?
- **Stav — zvoleno: kdo zálohy vyplácí, vidí ve formuláři výdělek
  člověka za měsíc** — jinak by „zbývá“ nešlo ukázat. Zaměstnanec vidí
  svůj převod na kartě jen tehdy, když mu firma zálohy ukazuje
  (nastavení záloh). Převod se počítá z výdělku podle sazeb jako
  Výdělky, ne z čisté mzdy po odvodech.
  **Otázka:** Má vedoucí u výplaty vidět vyděláno, nebo jen „zbývá“?
