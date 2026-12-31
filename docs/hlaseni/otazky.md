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

## 94. Banka: dokončit stávající tabulky, nebo nové `bankovni_ucty` a `bankovni_pohyby`?

**Vzniklo:** 19. 11. 2026 (Finance Fáze 0, audit kroku 0 — `docs/hlaseni/audit-finance-faze0.md`).

- **Teď:** krok 1 staví na tabulkách, které v main už jsou — `platebni_ucty`, `transakce`, `import_davky`,
  `platby_faktury`. Doplňuje k nim účet protistrany (IBAN), otisk pohybu a obecný zdroj `banka_api` místo
  jmen bank v jádru. Nové tabulky `bankovni_ucty` a `bankovni_pohyby` nezakládám.
- **Proč:** na stávajících tabulkách stojí párování faktur i Jiné platby a zadání samo říká „co existuje,
  dokonči a oprav, nepiš znovu“. Dvě souběžné bankovní vrstvy by se rozcházely a každá obrazovka by musela
  vědět, kterou číst.
- **Když to má být jinak:** přejmenování je jedna migrace (`alter table … rename`) plus náhrada jmen v `lib/`
  a `app/` — jde to i později, nic se tím nezavírá.

## 95. Vzorek výpisu Komerční banky (CSV / GPC)

**Vzniklo:** 19. 11. 2026 (audit kroku 0, krok 1 — import KB).

- **Teď (volba pro krok 1):** import CSV čte obecný bankovní výpis (sloupce podle hlavičky, české i anglické názvy, kódování
  UTF-8 i windows-1250). Speciální formát MojeBanka Business **neodhaduji** — bez vzorku bych psal podle
  dokumentace, která se s exportem nemusí shodovat.
- **Proč:** chybně přečtený výpis (prohozené znaménko, VS ve špatném sloupci) by vyráběl falešná párování
  „Uhrazeno“. To je horší než import, který soubor odmítne s jasnou hláškou.
- **Když to má být jinak:** stačí poslat export jednoho měsíce z MojeBanka Business (CSV, případně GPC/ABO)
  v původním kódování a s hlavičkou. Čísla účtů v něm můžete začernit. Dopsání formátu je pak jeden soubor
  v `lib/banka/`.

## 96. Přímé napojení KB (ADAA) — v jakém je stavu?

**Vzniklo:** 19. 11. 2026 (audit kroku 0; navazuje na `docs/kb-adaa-navod.md` a hlášení 11. 10.).

- **Teď:** konektor pro přímé API KB v main je (jen čtení), napojení v databázi má stav „odpojeno“
  a pohyby z KB žádné nejsou. Krok 1 konektor jen převádí na obecnou bankovní vrstvu, nic nepřipojuje.
- **Proč se ptám:** nevím, jestli je hotová registrace na developers.kb.cz (software statement s kvalifikovanou
  pečetí) a jestli KB odpověděla, zda je ADAA pro Foodtab služba „Open“, nebo „Partner“. Proměnné na Vercelu
  jsem nečetl.
- **Když to má být jinak:** pokud registrace stojí, je CSV import (otázka 95) jediná cesta k pohybům KB
  a Finance mají fungovat bez API.

## 97. Párování faktury v cizí měně a dobropisy

**Vzniklo:** 19. 11. 2026 (audit kroku 0, krok 2; navazuje na otázku 62).

- **Teď (volba pro krok 2):** párování porovnává částku **v měně faktury** a jen s platbou ve stejné měně. Platba z korunového
  účtu na eurovou fakturu zůstane návrhem k ručnímu potvrzení, žádný kurz nepřepočítávám. Dobropis se páruje
  s příchozí vratkou, nebo ho člověk ručně započte proti faktuře téhož dodavatele (s důvodem).
- **Proč:** kurz ČNB ke dni platby se od skutečně stržené částky liší o poplatky a spread banky. Automatické
  „Uhrazeno“ na odhadu kurzu by bylo tvrzení, které banka nepotvrdila.
- **Když to má být jinak:** tolerance kurzu (třeba ±2 %) je jedna konstanta v párování; přepočet kurzem ČNB
  potřebuje stahovat kurzovní lístek (nová úloha).

## 98. Který účet patří které pobočce?

**Vzniklo:** 19. 11. 2026 (audit kroku 0, krok 3; otázka 48 bod 3 je pořád otevřená).

- **Teď (volba pro krok 3):** v databázi je jeden účet bez pobočky a bez čísla. Nic jsem nepřiřazoval. Finance za celou firmu
  nově říkají jménem, které pobočky účet nemají (Bernard Bar Tábor, Restaurace Černá Perla).
- **Proč:** přiřadit účet pobočce je zápis do ostrých dat a podle čeho, to ví jen majitel.
- **Když to má být jinak:** přiřazení udělá majitel v Celá firma → Platby → Platební účty (výběr pobočky).
  Pokud je účet společný pro obě pobočky, zůstane firemní; rozpočítání klíčem (podle tržeb, pevným podílem)
  by byla nová funkce — napište, který klíč.

> **ROZHODNUTÍ ŠÉFÍKA (25. 11.): obě pobočky mají stejný bankovní účet, a to firemní účet FoodTab.**
> Účet zůstává firemní (bez pobočky) a žádné pobočce se nepřiřazuje. Jeho platby jsou v přehledech za
> celou firmu, na pobočce se neukazují. Varování „pobočka nemá účet" se proto u firmy se společným účtem
> mění na vysvětlení (dodatek ke kroku 3). Otázka je tím uzavřená. Jestli se mají platby společného účtu
> dát připsat pobočce, je nová otázka 280.

## 99. Kdo dostane právo „Schvalovat nákupy a platby“ při zavedení?

**Vzniklo:** 19. 11. 2026 (audit kroku 0, krok 4).

- **Teď (volba pro krok 4):** jen majitelé (mají ho vždy a nejde jim odebrat). Nikomu dalšímu ho migrace nepřidá. Bez limitu
  částky a bez omezení na pobočky, dokud ho někdo nenastaví.
- **Proč:** dnes nikdo kromě majitelů nemá ani `faktury.*`, ani `finance.*` (0 lidí v zařazeních) — nikomu
  se tedy nic nebere. Zpětné rozdání podle `faktury.manage` by dalo právo platit lidem, kterým ho nikdo
  vědomě nedal.
- **Když to má být jinak:** právo se přidá zařazení v Lidé → Zařazení (bez migrace). Limit částky je v Kč;
  faktury v jiné měně schvaluje jen ten, kdo limit nemá.

## 100. Osnova kategorií nákladů od účetní

**Vzniklo:** 19. 11. 2026 (audit kroku 0, krok 5).

- **Teď (volba pro krok 5):** základní sada ze zadání (potraviny, nápoje, obaly, energie, nájem, služby, opravy, marketing,
  ostatní) s příznakem pro foodcost (jídlo / nápoj / ne). Kategorii u faktury jen navrhuje AI nebo výchozí
  kategorie dodavatele, potvrzuje člověk.
- **Proč:** kategorie se dají přejmenovat a přidat bez migrace, ale jednou potvrzené zařazení faktur se
  špatně přeřazuje — proto žádné hromadné zařazení bez potvrzení.
- **Když to má být jinak:** pošlete osnovu od účetní (názvy a případně účty). Rozpočty mají dnes vlastní
  pevný výčet (tržby, suroviny, mzdy…); sjednocení s novými kategoriemi je samostatný krok.

> **ROZHODNUTÍ ŠÉFÍKA (25. 11.): osnovu od účetní nebude, vytvoříme vlastní.** Krok 5 proto zakládá
> bohatší výchozí sadu pro gastro ve skupinách (Suroviny a zboží, Provozní materiál, Prostory a energie,
> Služby, Lidé, Ostatní). U každé kategorie je příznak pro foodcost a beverage cost (pivo, víno, lihoviny,
> nealko a káva zvlášť) a nepovinně číslo účtu jako vodítko pro účetní. Všechno jde v appce přejmenovat,
> přidat a vypnout. Otázka je tím uzavřená.

## 101. Fronta 542 nemá soubory — odkud je přečíst?

**Vzniklo:** 19. 11. 2026 (audit kroku 0, krok 8; čtecí dotaz `fronta_542_odkazy`).

- **Teď:** všech 542 faktur „Nutná ruční kontrola“ je z převodu ze staré databáze a **žádná nemá soubor
  v úložišti Foodtabu**. 537 má jen odkaz na OneDrive, 5 nemá nic. Krok 8 jsem proto jen připravil
  (dávka, odhad ceny, výsledky do „Ke schválení“), číst nemá co.
- **Proč:** OneDrive odkaz vyžaduje přihlášení k cizímu účtu a stahovat z něj bez souhlasu by znamenalo
  sahat na data mimo Foodtab.
- **Když to má být jinak:** tři cesty — (a) soubory z OneDrive jednorázově nahrát do úložiště Foodtabu
  (složka se přiřadí podle odkazu), (b) dohledat přílohy v e-mailových schránkách, pokud tam ještě jsou,
  (c) přepsat je ručně. Odhad ceny za přečtení je v hlášení.

## 102. AI zapisuje faktury rovnou do „Ke kontrole úhrady“ a sama vyřazuje „není doklad“

**Vzniklo:** 19. 11. 2026 (audit kroku 0, krok 8 — „AI nic neschvaluje“).

- **Teď:** příjem z e-mailu jsem neměnil. AI zapsala bez lidského schválení 54 faktur (615 353,64 Kč) rovnou
  mezi schválené a 248 příloh sama vyřadila jako „není doklad / dodací list / jiný doklad“. Vychází to
  z rozhodnutí 8. 10. o průběžném zpracování a příjem patří jiné relaci.
- **Proč se ptám:** zadání Fáze 0 v kroku 8 chce, aby AI nic neschvalovala. Obojí dohromady nejde: při stovkách
  dokladů měsíčně by „vše ke schválení“ znamenalo stovky kliknutí, pokud nevznikne hromadné schválení po
  kontrole náhledu.
- **Když to má být jinak:** „vše ke schválení“ je jedna podmínka v `lib/faktury-prijem-kontrola.ts:357`;
  vyřazení jen při vysoké jistotě (střední jde člověku) je podmínka na `:318`. Udělá to relace příjmu.

## 103. Registr dodavatelů: jedno IČO = jeden dodavatel? A vlastní IČO

**Vzniklo:** 19. 11. 2026 (audit kroku 0, krok 6).

- **Teď (volba pro krok 6):** registr má klíč IČO; různé názvy (MAKRO má 17 variant) jsou aliasy jednoho dodavatele. Sloučení
  jsou jen návrhy k potvrzení a jdou vrátit. **Vlastní IČO firmy se nikdy nepáruje** — v datech je pod ním
  23 faktur od 7 různých dodavatelů (AI přečetla IČO odběratele). Dodavatelé bez IČO se sami nesloučí nikdy.
  Registr řídí právo `faktury.manage`.
- **Proč:** sloučit podle názvu bez IČO by spojilo různé firmy s podobným jménem; vlastní IČO by spojilo
  všechny, u kterých AI chybovala.
- **Když to má být jinak:** provozovny pod jedním IČO jako samostatné záznamy = zrušit unikátnost IČO
  v registru (migrace); jiné právo = jedna podmínka v RLS a akcích.

## 104. Dotykačka: tržby s DPH, dělení na jídlo a nápoje, receptury

**Vzniklo:** 19. 11. 2026 (audit kroku 0, oblast pokladny; podklad pro foodcost ve Fázi 2).

- **Teď:** ve Fázi 0 na pokladnu nesahám. Tržba se ukládá tak, jak ji Dotykačka vrátí (nejspíš s DPH, naživo
  neověřeno), hodnota bez DPH se zahazuje, prodej je uložený podle názvu produktu, bez id a bez kategorie.
- **Proč se ptám:** foodcost ve Fázi 2 potřebuje tržby bez DPH a rozdělené na jídlo a nápoje. Kategorie
  produktů v Dotykačce appka nečte a nevím, jestli je u Perly i Bernarda máte oddělené.
- **Když to má být jinak:** pošlete denní uzávěrku z Dotykačky za jeden den (obě provozovny) — ověří se na ní
  DPH i odpisy. Ukládání tržby bez DPH a id produktu je migrace plus úprava `lib/pokladna-dotykacka.ts`.

## 105. Upomínky a možné duplicity v „Otevřeno k úhradě“

**Vzniklo:** 19. 11. 2026 (audit kroku 0, čísla: z 7,7 mil. Kč je 2,03 mil. možných duplicit a 0,82 mil. upomínek).

- **Teď (volba pro krok 7):** potvrzená duplicita (krok 7) ze součtů vypadne. Nepotvrzené možné duplicity a upomínky ukazuji
  ve Fakturách **zvlášť pod hlavním číslem** („navíc možné duplicity X Kč, upomínky Y Kč“), ne v něm.
- **Proč:** upomínka je připomínka už vystavené faktury, takže se tentýž dluh počítá dvakrát; z 217 možných
  duplicit je jistá kopie souboru jen 81. Hlavní číslo má být to, za čím si stojíme.
- **Když to má být jinak:** zahrnutí zpátky do hlavního čísla je jedna podmínka v `lib/faktury-types.ts`
  (`jeNezaplacena`) — žádná data se tím nemění.

## 106. Větev `oprava-audit-log-fk-pravidlo` — dodělat, nebo zahodit?

**Vzniklo:** 19. 11. 2026 (audit kroku 0, větve).

- **Teď:** nic s ní nedělám. Je z 2. 10., bez PR a bez vzdálené větve, a opravuje pád při mazání pobočky
  nebo firmy, která má řádek v audit logu. Její migrace `20261002120000` v main není. Podle kódu chyba
  v main trvá: `audit_log.branch_id` má `on delete set null` a pravidlo proti změně auditu tu změnu odmítne.
  Ověřeno čtením migrací, ne spuštěním.
- **Proč:** sloučit cizí větev zadání zakazuje a razítko je starší než poslední migrace v main.
- **Když to má být jinak:** oprava se dá převzít s novým razítkem a scénářem, který mazání pobočky s audit
  záznamem zkusí.

## 107. Staré otevřené faktury, na které výpis z banky nedosáhne

**Vzniklo:** 19. 11. 2026 (audit kroku 0, krok 9: 217 faktur je po splatnosti víc než 250 dní, nejstarší
od 25. 6. 2025; automatické párování sahá 180 dní zpět).

- **Teď (volba pro krok 9):** suchý běh (krok 9) vypíše jen faktury, jejichž úhradu potvrzuje banka. Ostatní staré faktury
  zůstanou otevřené, nic je hromadně nezavírá. 1 090 otevřených faktur nemá splatnost (1 023 i částku 0),
  ty ukazuji zvlášť, nic nedopočítávám.
- **Proč:** zavřít fakturu bez důkazu platby je přesně ten falešný stav „zaplaceno“, který Fáze 0 odstraňuje.
- **Když to má být jinak:** uzavření podle seznamu od účetní by šlo jako ruční „Uhrazeno“ s důvodem
  „podle účetní k datu …“, po jedné faktuře nebo jako dávka se souhlasem majitele.

## 108. Koeficient odvodů zaměstnavatele (pro Fázi 1)

**Vzniklo:** 20. 11. 2026 (zadání Fáze 0, oddíl 7 — patří do otázek, ve Fázi 0 se nepoužije).

- **Teď:** nic. Fáze 0 mzdy nepočítá a v kódu Financí žádný koeficient není.
- **Proč se ptám teď:** Fáze 1 bude počítat mzdové náklady pobočky z výdělků a bez koeficientu odvodů
  (sociální + zdravotní pojištění placené zaměstnavatelem, u DPP/DPČ jinak) by byly podhodnocené.
- **Když to má být jinak:** napište koeficient (např. 1,338 pro HPP) a jestli se u DPP/DPČ počítá jinak.
  Uloží se jako nastavení firmy, ne napevno v kódu.

## 109. Zkouška 11 — migrace „na kopii ostrých dat“

**Vzniklo:** 20. 11. 2026 (zadání Fáze 0, oddíl 5, zkouška 11).

- **Teď:** migrace Fáze 0 zkouším na čisté databázi se zkušebními daty (PGlite a PostgreSQL 16 na CI)
  a scénáře kontrolují, že po migraci zůstanou všechny faktury, párování i pohyby. **Kopii ostrých dat jsem
  si na tenhle počítač nestahoval.**
- **Proč:** kopie ostré databáze znamená stáhnout faktury, dodavatele a čísla účtů na lokální disk.
  Do ostré DB smím jen čtecími dotazy a stahovat celé tabulky bez souhlasu mi nepřišlo správné.
- **Když to má být jinak:** nejbezpečnější je větev databáze v Supabase (kopie projektu) nebo `pg_dump`
  spuštěný majitelem; na ní pak pustit migrace a porovnat počty faktur před a po. Postup připravím, spustí ho
  majitel.

## 110. Které IČO je vlastní IČO firmy?

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, příprava kroků 5–7; navazuje na otázku 103).

- **Co jsem zjistil:** na 23 fakturách od 7 různých dodavatelů je jako IČO dodavatele 21249946. Audit ho bral
  jako vlastní IČO firmy (otázka 103). Firma má ale ve Foodtabu v nastavení vyplněné **jiné** IČO (ověřeno
  čtecím dotazem nad ostrou databází 20. 11.). K tomu je 13 IČO, pod kterými jsou faktury od dvou a více
  různě napsaných dodavatelů (466 faktur). Většinou jde o různé zápisy téhož dodavatele, u 21249946 ale
  o různé firmy.
- **Teď:** vlastní IČO se bere z nastavení firmy, nikdy natvrdo z kódu. K tomu pojistka, která na nastavení
  nezávisí: IČO, pod kterým fakturuje víc různě pojmenovaných dodavatelů, se nepoužije k ničemu
  automatickému (dědění kategorie, klíč duplicity, sloučení v registru dodavatelů). Jen k návrhu se
  zřetelným upozorněním pro člověka.
- **Když to má být jinak:** když je 21249946 IČO provozovatele (třeba jiné společnosti, pod kterou se
  nakupuje), doplní se jako další vlastní IČO a faktury s ním se budou řadit podle názvu dodavatele. Když je
  správně to v nastavení a 21249946 je chyba čtení faktur, opraví se těch 23 faktur ručně.

> **ROZHODNUTÍ ŠÉFÍKA (25. 11.): IČO firmy je 21249946 (FoodTab).** Ověřil jsem to čtením ostré databáze
> 25. 11.: 202 přijatých faktur je vystavených na odběratele 21249946, žádná na IČO z nastavení. IČO
> v nastavení firmy navíc neprojde kontrolní číslicí, takže ho appka bere jako prázdné. Kontrola „faktura je
> vystavená na jinou firmu" proto při příjmu faktur dnes vůbec neběží. 21249946 jako IČO DODAVATELE je chyba
> čtení (AI vzala odběratele) — dnes 24 faktur.
>
> **Čeká na Šéfíka:** opravit IČO v nastavení firmy na 21249946. Appka na to obrazovku nemá; je to jeden
> zápis do ostré databáze a udělám ho na výslovné „zapiš IČO". Potom začne příjem faktur hlídat odběratele:
> faktura vystavená na jiné IČO (zatím jich přišlo 11) půjde do kontroly. Kód dál nic natvrdo nepíše
> a pojistka „sporné IČO" zůstává.
>
> **ZAPSÁNO (26. 11.) na pokyn Šéfíka „zapiš ičo":** IČO firmy Foodtab s.r.o. v ostré databázi je teď
> 21249946 (jediný řádek, ověřeno čtením po zápisu; 21249946 projde kontrolní číslicí). Od teď příjem faktur
> pošle do kontroly doklad, jehož odběratel má platné IČO jiné než 21249946. Doklady bez IČO odběratele se tím
> nemění a už přijaté doklady se znovu nepřepočítávají.
>
> **Šéfík doplnil (25. 11.): některé faktury a doklady mohou být bez IČO.** V ostré databázi nemá IČO
> dodavatele 2 324 z 3 177 faktur. Chybějící IČO proto samo není chyba ani důvod ke kontrole; dodavatel bez
> IČO se pozná podle názvu a nikdy se sám nesloučí s jiným (platí pro kroky 5–8).

## 111. Faktury bez měny

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, příprava kroku 2 — párování).

- **Co jsem zjistil:** 284 faktur v ostré databázi má měnu prázdnou, zbytek (2 848) je v Kč, jiná měna tam
  dnes není. Aplikace bere prázdnou měnu jako Kč, databázová funkce, která počítá stav úhrady, ji jako Kč
  nebere (stav pak nedopočítá). Obě místa se chovají jinak.
- **Teď:** jedna společná definice. Prázdná měna se počítá jako Kč pro součty a pro stav po párování, které
  potvrdí člověk. Sama (bez člověka) se ale faktura bez měny nikdy nespáruje, vznikne jen návrh.
- **Když to má být jinak:** když je jisté, že prázdná měna vždy znamená Kč, můžou se i tyhle faktury párovat
  samy. Lepší je ale měnu u těch 284 faktur jednorázově doplnit (jen po vašem souhlasu).

## 112. Formát výpisu z KB pro import

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1; rozhodnutí 6 zadání).

- **Teď:** import výpisu (CSV) bere jen vlastní šablonu Foodtabu: sloupce Datum, Částka, Protistrana,
  Protiúčet, případně Kód banky, VS, Poznámka a Externí ID. Nativní export KB jsem nehádal. Kdo má jiný
  soubor, přejmenuje sloupce v hlavičce.
- **Proč:** formát exportu KB internetbanky jsem neviděl. Hádaný formát by se tvářil, že funguje, a zapsal
  by platby se špatným znaménkem nebo datem.
- **Když to má být jinak:** pošlete pár anonymizovaných řádků exportu z KB (stačí hlavička a dva řádky
  s vymyšlenými částkami) a doplním rozpoznání jeho sloupců.

## 113. Smí pobočka zapisovat platby a zůstatky na účet své pobočky?

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1). V migraci `20261210100000` označené `ROZHODNOUT`.

- **Teď:** nejopatrnější varianta, jako před krokem 1. Pohyby i zůstatky na účtech zapisuje jen člověk
  s právem na Finance za **celou firmu**. Člověk s rozsahem jen pobočky nezapíše nic, ani ruční platbu.
- **Proč:** první verze kroku 1 pobočce ruční zápis povolila. Kontrola pak ukázala, že se tím dalo zabránit
  zapsání skutečné platby z banky (obsadit její číslo), stornovat platbu firemního účtu nebo podvrhnout
  „bankovní“ zůstatek. Appka Finance na pobočce stejně chce právo za celou firmu (otázka 47), takže se nikomu
  nic nemění.
- **Když to má být jinak:** pobočce jde povolit jen ruční platbu na účet její pobočky, bez čísla od banky,
  dávky importu a storna (databáze už první tři věci hlídá), a u zůstatků jen ruční zůstatek. K tomu by se
  Finance musely otevřít pobočkám i v appce.

## 114. Které platební účty patří kterým pobočkám?

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1).

- **Teď:** účet bez pobočky je firemní a od kroku 1 ho vidí jen lidé s rozsahem celé firmy. Dřív ho viděl
  každý s právem číst Finance. V ostré databázi je dnes jeden účet a pobočku nemá.
- **Když to má být jinak:** napište, který účet patří které pobočce. Nastaví se v Platbách u účtu a uvidí
  ho i lidé té pobočky.

> **ROZHODNUTÍ ŠÉFÍKA (25. 11.): společný firemní účet FoodTab pro obě pobočky** — viz otázka 98.
> Otázka je tím uzavřená.

## 115. Zrušit čtení přístupových údajů přes databázi i u rezervací?

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1, zkouška 6). V migraci `20261210100000` označené
`ROZHODNOUT`.

- **Teď:** přístupové údaje k bance databáze přihlášenému nevydá. Server je přečte sám až po ověření práva
  a oblast bankovního připojení nejde přepnout na jinou. Rezervace (Choice) čtou své údaje dál starou
  cestou, protože jsou mimo Finance a do cizího modulu jsem nesahal.
- **Když to má být jinak:** samostatný krok přepne rezervace na stejnou serverovou cestu a starou funkci
  zruší úplně.

## 116. Enable Banking v nabídce bank

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1).

- **Teď:** dlaždice v Integracích bere nabídku z jednoho seznamu bank. Ukáže Import výpisu (CSV), Fio,
  Komerční banku a Enable Banking. KB a Enable Banking jen tehdy, když jsou nastavené na serveru. Salt Edge
  je ukončený. Enable Banking jsem v nabídce nechal jako dřív, i když ho noční stahování pohybů nestahuje
  (to tak bylo i před krokem 1).
- **Když to má být jinak:** jeden řádek v `lib/banka/konektory.ts` ho schová, dokud nebude mít stahování.

## 117. Pořadí nasazení kroku 1

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1).

- **Teď:** migrace kroku 1 a aplikace musí jít do provozu hned po sobě: sloučit a hned `db push`. Stará
  appka zapisuje označení zdroje, které nová databáze odmítne, a nová appka volá funkci, kterou má jen nová
  databáze. Dokud se nenasadí obojí, stahování z banky by padalo. (Dnes je v ostré databázi jedno bankovní
  připojení bez účtu a žádný pohyb, takže by to v praxi nic nezastavilo.)
- **Když to má být jinak:** jde vložit přechodnou migraci, která chvíli pustí staré i nové označení, za
  cenu dalšího kroku úklidu.

## 118. Částka „1.234“ ve výpisu

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1).

- **Teď:** tečka, za kterou následují přesně tři číslice, je oddělovač tisíců (1 234 Kč), protože koruna má
  nejvýš dvě desetinná místa. Nejednoznačné zápisy jako „1,234.50“ nebo „12,345“ jsou chyba řádku a import
  ukáže, který řádek to je.
- **Když to má být jinak:** odmítat i „1.234“ jako nejednoznačné (jedna podmínka v importu).

## 119. Počáteční zůstatek účtu

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1).

- **Teď:** nic se nedopočítává. Zůstatek je jen ten, který pošle banka přes napojení. U účtu, kam chodí jen
  import výpisů, zůstatek není.
- **Když to má být jinak:** pole „počáteční zůstatek k datu“ u účtu. Navrhuji ho do kroku 3 (účty
  poboček).

## 120. Táž platba z výpisu i z napojení banky

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1, po kontrole). **Přepsáno 23. 11. 2026:** po dalších
kontrolách se změnilo, jak se táž platba pozná. Původní text o „přeházeném pořadí“ už neplatí.

- **Teď:** pohyb z nahraného výpisu a tentýž pohyb stažený přes napojení banky se poznají podle obsahu:
  účet, den, směr, částka, měna, VS, číslo protiúčtu a protistrana. Na pořadí nezáleží. Dvě opravdu stejné
  platby téhož dne se zapíšou obě. Každý pohyb, který pošle banka, se buď zapíše, nebo spáruje s řádkem
  výpisu, takže se žádný neztratí.
- **Kde to nestačí:** výpis jen z části dne, ve kterém je jen druhá ze dvou stejných plateb, ji nepřidá,
  protože stejná platba už na účtu je. Banky ale exportují výpisy po celých dnech a u napojené banky ji
  doplní stažení, které má od banky vlastní číslo pohybu.
- **Když to má být jinak:** výpis by zapisoval každý řádek bez ohledu na to, co už na účtu je. Pak by ale
  každý překrývající se výpis zapsal platby znovu.
- Na stejné téma navazují otázky 124 (výpis a napojení píšou údaje jinak) a 125 (storno).

## 121. Co vidí pobočka u zakázek a párování plateb

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1, po kontrole).

- **Teď:** člověk s rozsahem pobočky vidí párování plateb s fakturami a „uhrazeno“ u zakázky jen z účtů své
  pobočky. Záloha zaplacená na firemní účet se mu do „uhrazeno“ nezapočte. Appka to dnes na pobočce stejně
  neukazuje, Finance chtějí rozsah celé firmy.
- **Když to má být jinak:** pro pobočku spočítat „uhrazeno“ ze všech účtů jako jedno číslo bez detailu
  plateb.

## 122. „Bankovní“ zůstatek zapsaný správcem Financí

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1, po kontrole).

- **Teď:** zůstatek označený „od banky“ smí dál zapsat i člověk s právem spravovat Finance za celou firmu,
  jako před krokem 1. Appka to sama dělá pod jeho přihlášením při připojení Fio a Enable Banking. Je to role,
  které věříme: smí připojit banku i nahrát výpis.
- **Když to má být jinak:** zápis zůstatku při připojení banky se přesune na server a databáze pak pustí
  „bankovní“ zůstatek jen stahování z banky.

## 123. Variabilní symbol s nulami na začátku

**Vzniklo:** 20. 11. 2026 (Finance Fáze 0, krok 1, po kontrole).

- **Teď:** pro rozpoznání téže platby se VS bere bez úvodních nul (0012345 = 12345). Excel totiž při uložení
  výpisu nuly smaže a výpis by se jinak zapsal podruhé. Uložený VS se nemění.
- **Riziko:** dvě různé platby téhož dne se stejnou částkou, protistranou a účtem, lišící se jen nulami ve
  VS, by se vzaly jako jedna. Je to krajně nepravděpodobné.
- **Když to má být jinak:** brát VS doslova a smířit se s tím, že výpis uložený v Excelu vedle výpisu
  z banky zapíše platby znovu.

## 124. Výpis a napojení banky píšou tutéž platbu jinak

**Vzniklo:** 22.–23. 11. 2026 (Finance Fáze 0, krok 1, kontroly).

- **Teď:** stažení z banky převezme řádek z nahraného výpisu jen tehdy, když sedí celý obsah (otázka 120).
  Číslu pohybu ze souboru CSV nevěřím. Soubor jde ručně upravit a podvržený řádek by si pak mohl zabrat
  skutečnou platbu z banky.
- **Kde to nestačí:**
  - Když výpis a napojení téže banky píšou protistranu nebo poznámku jinak (třeba „ALFA S.R.O.“
    a „Alfa s.r.o.“), bude platba na účtu dvakrát. Dvojice je vidět a dá se stornovat.
  - Salt Edge a Enable Banking neposílají VS ani číslo protiúčtu vůbec. U nich se výpis se stažením
    nepotká nikdy a každý den, který je ve výpisu i ve stažení, bude zapsaný dvakrát. Dnes na to nic
    neupozorní. Dnes to ale ani nenastane: nové připojení přes Salt Edge se nenabízí a Enable Banking
    noční stahování nestahuje (otázka 116). V kódu je to označené ROZHODNOUT.
- **Co navrhuji:** po prvních ostrých datech z Fio nebo KB porovnat, čím se výpis a napojení liší, a podle
  toho rozpoznávání zúžit, třeba bez jména protistrany.
- **Když to má být jinak:**
  - věřit číslu pohybu u výpisu, který nahrál správce Financí;
  - u Salt Edge a Enable Banking brát chybějící VS a protiúčet jako „neznámý“. Pozor, pak se můžou dvě
    různé platby se stejnou částkou a protistranou vzít jako jedna;
  - nebo aspoň ukazovat možné dvojice i bez shody VS.

## 125. Storno a další nahrání výpisu nebo stažení z banky

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 1, kontroly).

- **Teď:** storno (opravný řádek, který ruší pohyb) drží. Stornovaný pohyb se s dalším výpisem, pokladní
  uzávěrkou ani stažením téhož druhu nevrátí. Storno smí mířit jen na pohyb téže firmy a téhož účtu, jinak
  ho databáze odmítne. Appka dnes storno nenabízí, jde zapsat jen přímo do databáze.
- **Tři meze, které jsem zvolil (v kódu ROZHODNOUT):**
  1. Když stornujete pohyb stažený z banky a potom nahrajete výpis se stejnou platbou, řádek z výpisu se
     zapíše. Zvolil jsem viditelnou dvojici (dá se znovu stornovat) místo tiše zahozené platby.
  2. Stornovaný pohyb z banky drží místo i proti stažení, u kterého banka nepošle číslo pohybu. Jinak by
     se vracel s každým takovým stažením. Dnes to nenastane, všechny napojené banky číslo pohybu posílají.
  3. Stornovaný řádek výpisu, který banka už potvrdila, vrátí jednou stažení bez čísla pohybu. Dnes to
     nenastane ze stejného důvodu jako bod 2.
- **Když to má být jinak:** u bodu 1 by storno pohybu z banky zablokovalo i výpis. Hrozilo by pak, že se
  ztratí opravdová další stejná platba. U bodů 2 a 3 jde o jednu podmínku.

## 126. Služba smí mazat pět starších tabulek

**Vzniklo:** 23. 11. 2026 (kontrola kroku 1 Fáze 0, závažnost střední). **Je to dřívější stav, mimo
krok 1. Nic jsem na něm neměnil.**

- **Teď:** serverový klíč služby smí mazat a vyprázdnit pět tabulek, do kterých se má jen přidávat:
  - kniha plateb (pohyby na účtech),
  - zůstatky z banky,
  - auditní záznam,
  - mzdové sazby,
  - nákupní ceny surovin.

  Je to výchozí nastavení Supabase, které se u těchto tabulek nikdy neodebralo. U plateb faktur a u nové
  tabulky potvrzení z banky odebrané je. Appka tyto tabulky nikde nemaže. Kdo by ale klíč služby získal,
  mohl by smazat pohyb z knihy plateb (i s jeho spárováním s fakturou), a audit by to nezachytil.
- **Co navrhuji:** samostatnou malou migrací službě mazání u těch pěti tabulek odebrat a vyřadit je ze
  seznamu výjimek v testu oprávnění (`scripts/provoz-granty.test.mjs`). Udělat to jako samostatný krok mimo
  Fázi 0?
- **Když to zůstane:** dnes nic nehoří, klíč služby je jen na serveru.

## 127. Kdy se platba navrhne podle částky a dodavatele

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** když platba nemá variabilní symbol, ale sedí částka a dodavatel, Foodtab ji k faktuře jen
  navrhne. Platba musí přijít nejdřív 3 dny před vystavením faktury a nejpozději 30 dní po splatnosti.
  U faktury bez splatnosti platí 30 dní po vystavení. Spáruje pak člověk.
- **Když to má být jinak:** jde o dvě čísla v `lib/finance-parovani.ts` (`OKNO_NAVRHU_*`) a dva testy.

## 128. Přeplatek faktury při spárování s platbou

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** když je platba vyšší než to, co na faktuře zbývá, spárování projde. Faktura je Uhrazeno
  a přebytek je vidět v auditu i jako varování na stránce. Ruční „Uhrazeno“ přeplatek nedovolí (otázka 143).
- **Když to má být jinak:** databáze spárování nad zbytek faktury odmítne. Přeplatek se pak musí řešit
  jinak, třeba vratkou.

## 129. Důvod ruční úhrady

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** ruční „Uhrazeno“ i jeho zrušení chce důvod. Je to volný text, aspoň 5 znaků.
- **Když to má být jinak:** pevný seznam důvodů (třeba „zaplaceno hotově“, „zápočet“). Lepší přehled,
  méně volnosti.

## 130. Faktury zaplacené před krokem 2

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** faktura si nově pamatuje, v jakém stavu byla před úhradou, a po zrušení úhrady se do něj
  vrátí. Faktury zaplacené dřív si to nepamatují. Po zrušení úhrady skončí na „Ke kontrole úhrady“.
- **Když to má být jinak:** jiný výchozí stav, jedno místo v databázi (ROZHODNOUT
  v `app.faktura_stav_podle_plateb`).

## 131. Kdo je „týž dodavatel“ u započtení dobropisu

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** dobropis jde započíst jen proti faktuře téhož dodavatele. Za téhož beru stejné jméno (po
  sjednocení zápisu) nebo stejné IČO. Nepočítá se IČO vlastní firmy ani IČO, pod kterým jsou dva různé
  názvy (sporné IČO z kroku 1).
- **Když to má být jinak:** jen podle IČO (přísnější), nebo navíc podle čísla účtu.

## 132. Storno od banky v napojených bankách

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** Foodtab umí přijmout od banky zprávu, že pohyb byl zrušen (storno). Pak zruší i spárování
  a ruční úhrady s tím pohybem a faktura se vrátí mezi neuhrazené. Žádné napojení (Fio, Enable Banking,
  KB) to ale zatím neposílá, takže se to dnes samo nestane.
- **Otázka:** doplnit to do napojení bank? Každá banka storno hlásí jinak, je to samostatná práce.

## 133. Pojistka proti dvěma stejným návrhům

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** databáze nedovolí dva otevřené návrhy pro tutéž dvojici platba a faktura. Zadání to chce
  výslovně. Zkouška 11 ze zadání (a otázka 109) přitom nové pravidlo tohoto druhu nad existujícími
  sloupci nechtěla. Nechal jsem pojistku podle zadání a označil ji ROZHODNOUT.
- **Když to má být jinak:** pojistku smazat. Dvojice pak hlídá jen kód, který návrhy zapisuje.
- Před nasazením viz otázka 137.

## 134. Dobropis se jen navrhuje

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** dobropis se nikdy nespáruje sám, ani když sedí variabilní symbol, částka i účet. Vždy vznikne
  jen návrh a potvrdí ho člověk.
- **Když to má být jinak:** dobropis s jistou shodou by se spároval sám, stejně jako faktura.

## 135. Dvě opatrné podmínky navíc v appce

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** automatické párování v appce kontroluje navíc jméno protistrany. Nepáruje ani tehdy, když
  existuje i faktura bez variabilního symbolu se stejnou částkou. Párování z nahraného výpisu
  v databázi tyhle dvě podmínky nemá, je tedy o chlup méně přísné.
- **Když to má být jinak:** sjednotit. Buď obě podmínky doplnit do databáze (přísnější všude), nebo je
  z appky vypustit.

## 136. Údaj „kolik řádků bylo nových“ u nahraného výpisu

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** jistou shodu z nahraného výpisu databáze pustí jen tomu, kdo výpis sám nahrál a smí potvrzovat
  párování. Autora zapisuje databáze sama. Přihlášený ale u svého výpisu smí přepsat údaj, kolik řádků
  bylo nových. Ten údaj by měnit neměl nikdo.
- **Otázka:** to oprávnění odebrat? Je to drobná změna v databázi.

## 137. Kontrola těsně před nasazením kroku 2

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2). **Není to volba, je to připomínka.**

- Migrace kroku 2 zavádí pojistku z otázky 133. Kdyby v ostré databázi už byly dva stejné otevřené
  návrhy, migrace spadne a nic nezmění. Audit 18. 11. jich našel nula.
- **Co udělat:** těsně před `db push` pustit jeden čtecí dotaz, který to ověří.

## 138. Variabilní symbol z textu platby u Enable Banking

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2), upraveno 24. 11. po první revizi.

- **Teď:** Enable Banking posílá variabilní symbol prázdný (otázka 124). Nově ho Foodtab vytáhne z textu
  platby (pravidla v otázce 147). Tím se mění „otisk“, podle kterého Foodtab pozná tutéž platbu
  z výpisu a z banky. Scénář krok112 (oddíl 9) ukazuje, že stažení s VS z textu a výpis se stejným VS
  se dál poznají jako jedna platba. Dnes to nemá dopad: Enable Banking není připojené a pohybů je 0.
- **Když to má být jinak:** VS nechat prázdný. Platby z Enable Banking pak nikdy nedosáhnou jisté shody,
  vznikne jen návrh.

## 139. Důvod zrušení spárování

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** appka chce při zrušení spárování důvod. Databáze sama ho nevyžaduje. Kdo by šel do databáze
  napřímo, zruší spárování i bez důvodu (audit to zapíše).
- **Když to má být jinak:** vynutit důvod i v databázi. Je to malá změna.

## 140. Kdy se hledají návrhy párování

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** návrhy se hledají po stažení z banky, po nahrání výpisu a tlačítkem „Najít návrhy“. Po nahrání
  výpisu je hledá serverová služba, a proto má v seznamu toho, co smí, o jednu výjimku víc.
- **Když to má být jinak:** po nahrání výpisu nehledat, jen po stažení z banky a z tlačítka.

## 141. Platby za část faktury

**Vzniklo:** 23. 11. 2026 (Finance Fáze 0, krok 2).

- **Teď:** návrh vzniká, jen když platba pokryje přesně to, co na faktuře zbývá. Platbu po částech spáruje
  člověk v Platbách.
- **Když to má být jinak:** navrhovat i dílčí platby. Víc návrhů, ale i víc šumu.

## 142. Dobropis a platby v cizí měně

**Vzniklo:** 24. 11. 2026 (Finance Fáze 0, krok 2, po první revizi).

- **Teď:** dobropis v jiné měně se nenavrhuje. Jedna platba v jiné měně uhradí ruční úhradou jen jednu
  fakturu.
- **Když to má být jinak:** cizí měnu řešit kurzem a rozdělením platby. Je to samostatná práce.

## 143. Přeplatek ruční úhradou

**Vzniklo:** 24. 11. 2026 (Finance Fáze 0, krok 2, po první revizi).

- **Teď:** ruční „Uhrazeno“ smí zapsat nejvýš to, co na faktuře zbývá. Přeplatit jde jen spárováním
  s opravdovou platbou (otázka 128).
- **Když to má být jinak:** povolit. Vrátí se ale riziko z revize, že jde ručně „zaplatit“ víc, než kolik
  peněz odešlo.

## 144. Co se stane s návrhem po zrušení ruční úhrady

**Vzniklo:** 24. 11. 2026 (Finance Fáze 0, krok 2, po první revizi), změněno po druhé revizi.

- **Teď:** když se zruší ruční úhrada, která vznikla potvrzením návrhu (platba v jiné měně), vrátí se
  návrh do fronty Návrhy párování. Platí to i při „Vrátit mezi neuhrazené“. Návrh, který člověk
  odmítl, se nevrací. Návrh k pohybu, který banka stornovala, taky ne.
- **Když to má být jinak:** návrh trvale uzavřít. Platba pak zůstane v Platbách bez faktury a k faktuře
  ji znovu přiřadí jen správce Faktur.

## 145. Platby bez faktury na pobočce

**Vzniklo:** 24. 11. 2026 (Finance Fáze 0, krok 2, po první revizi).

- **Teď:** fronta Platby bez faktury ukazuje na pobočce jen účty té pobočky. Firemní účty bez pobočky
  tam nejsou, stejně jako v Platbách.
- **Když to má být jinak:** ukázat i firemní účty tomu, kdo smí finance celé firmy.

## 146. Hledání návrhů u velkého počtu plateb

**Vzniklo:** 24. 11. 2026 (Finance Fáze 0, krok 2, po první revizi).

- **Teď:** každé hledání začne od nejnovějších plateb a má časový limit. Když má firma tolik plateb, že je
  jeden běh nestihne, k nejstarším se nedostane. Appka pak napíše „nedokončeno“.
- **Když to má být jinak:** pamatovat si, kde hledání skončilo. To znamená nové místo v databázi.

## 147. Jak se čte variabilní symbol z textu platby

**Vzniklo:** 24. 11. 2026 (Finance Fáze 0, krok 2, po první revizi).

- **Teď:** hledá se značka „VS“ (velkými i malými písmeny), před ní nesmí být písmeno ani číslice a za ní
  1 až 10 číslic. Dva různé symboly v textu znamenají žádný VS. Zápisy jako „var. symbol“ se neberou.
- **Když to má být jinak:** přidat další zápisy. Zachytí se víc symbolů, ale přibude i omylů.

## 148. Kdo smí zaplatit fakturu platbou, kterou nepotvrdila banka

**Vzniklo:** 24. 11. 2026 (Finance Fáze 0, krok 2, po druhé revizi), přepsáno po třetí revizi.
**Doporučuji rozhodnout před nasazením.**

- **Teď:**
  - ruční platbu a pokladnu smí s fakturou spárovat jen správce Faktur;
  - ruční úhradu v jiné měně s platbou, kterou banka nepotvrdila, zapíše taky jen správce Faktur;
  - řádek nahraného výpisu, který banka (zatím) nepotvrdila, spáruje každý, kdo smí párovat. Ručně
    i automaticky jistou shodou z vlastního výpisu. Tak to chce zadání kroku 2, bod 1.
- **Pozor:** výpis si nahraje každý se Správou financí. Kdo smí párovat, si tedy může „zaplatit“ fakturu
  vymyšleným výpisem. Zůstane po něm stopa: kdo výpis nahrál, kdo párování potvrdil a záznam v auditu.
  Databáze to ale nezastaví.
- **Když to má být jinak:**
  - zavřít úplně: platbu bez potvrzení banky spáruje jen správce Faktur (dvě místa v databázi). Výpis
    k účtu bez napojené banky pak spáruje jen on;
  - nebo „čtyři oči“: kdo výpis nahrál, ten ho nespáruje.
  - V obou případech se upraví jedna kontrola ve scénáři krok112 (6d c).

## 149. Tlačítka, která databáze odmítne

**Vzniklo:** 24. 11. 2026 (Finance Fáze 0, krok 2, po druhé revizi).

- **Teď:** appka ukazuje „Spárovat“, „Potvrdit“ a „Uhradit v jiné měně“ i u plateb, které dotyčnému
  databáze odmítne (viz otázka 148). Po kliknutí ukáže srozumitelnou hlášku.
- **Když to má být jinak:** tlačítka schovat předem. Appka by pak musela u každé platby znát, odkud je
  a jestli ji banka potvrdila.

## 150. „Vrátit mezi neuhrazené“ u faktury s přeplatkem ruční úhradou

**Vzniklo:** 24. 11. 2026 (Finance Fáze 0, krok 2, po třetí revizi).

- **Teď:** fakturu celou platí ručně potvrzené spárování s platbou a navíc má ruční úhradu (přeplatek).
  „Vrátit mezi neuhrazené“ se u ní odmítne celé a ruční úhrada zůstane. Zrušit ji jde zvlášť tlačítkem
  „Zrušit ruční úhradu“. Vybral jsem to proto, že tlačítko slibuje „mezi neuhrazené“, a tam by se
  faktura stejně nedostala.
- **Když to má být jinak:** úhradu zrušit a fakturu nechat Uhrazenou. Je to malá změna v databázi
  a jedna kontrola ve scénáři.

## 151. Odkud brát tržby v Rozpočtech

**Vzniklo:** 24.–25. 11. 2026 (Finance Fáze 0, krok 3).

- **Teď:** Rozpočty berou tržby jen z plateb zařazených do kategorie Tržby, ne z pokladny (Přehled přitom
  ukazuje tržby z pokladny). Zdroj jsem nepřepínal. Pobočka, která platby nezařazuje, má u tržeb
  „chybí tržby".
- **Když to má být jinak:** Rozpočty začnou brát tržby z pokladny. Změní se skutečné tržby v Rozpočtech
  i prime cost a zmizí „chybí tržby".

## 152. Vypnout účet, na který je napojená banka

**Vzniklo:** 24.–25. 11. 2026 (Finance Fáze 0, krok 3).

- **Teď:** nejde — nejdřív se banka odpojí v Integracích. A naopak: k vypnutému účtu nejde banku napojit.
- **Proč:** synchronizace na vypnutí účtu nehledí a zapisovala by na něj dál.
- **Když to má být jinak:** obě pojistky zrušit a naučit synchronizaci vypnuté účty přeskakovat.

## 153. Vypnutý účet se počítá jako žádný účet

**Vzniklo:** 24.–25. 11. 2026 (Finance Fáze 0, krok 3).

- **Teď:** pobočka, jejíž jediný účet je vypnutý, se všude bere jako „bez účtu", stejně jako u zůstatků.
  Rozpočty a KPI u ní ukážou „–" místo starých čísel z vypnutého účtu.
- **Když to má být jinak:** vypnuté účty počítat kvůli historii. Pak se ale rozejdou se zůstatky
  a s Cashflow.

## 154. Kdo smí založit účet pobočky

**Vzniklo:** 24.–25. 11. 2026 (Finance Fáze 0, krok 3).

- **Teď:** kdo má „Zadávat faktury a náklady" jen na jedné pobočce, smí účet své pobočky dál založit, ale
  ne upravit ani vypnout. To smí jen správa financí za celou firmu.
- **Když to má být jinak:** zakládání jen pro správu za celou firmu (jedna politika v databázi a jedna
  akce v appce).

## 155. Typ účtu, měna a počáteční zůstatek

**Vzniklo:** 24.–25. 11. 2026 (Finance Fáze 0, krok 3).

- **Teď:** přihlášený je při úpravě účtu nezmění a při založení nenastaví. Appka je ani nenabízí. Viz 157.

## 156. Rozpočty bez práva vidět mzdy

**Vzniklo:** 24. 11. 2026 (Finance Fáze 0, krok 3).

- **Teď:** kdo nemá právo vidět mzdy, uvidí na kartě Mzdy „bez práva" a prime cost (%) se mu nespočítá.
  Dřív mu prime cost vyšel, jako by mzdy byly 0.
- **Když to má být jinak:** ukazovat prime cost i bez mezd — s rizikem zavádějícího procenta.

## 157. Kdo zapíše počáteční zůstatek a měnu účtu

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 3, po revizi).

- **Teď:** nikdo z přihlášených, jen služba. Nové účty mají zůstatek 0 a měnu CZK. Dřív si je správce
  pobočky mohl nastavit přímým zápisem mimo appku.
- **Když to má být jinak:** nová akce jen pro správu financí za celou firmu.

## 158. Jak se jmenuje právo vidět finance

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 3, po revizi).

- **Teď:** appka ho na 22 místech jmenuje „Vidět finanční přehled", obrazovka Role „Vidět tržby, náklady
  a faktury". Neopravoval jsem — týká se to i obrazovek mimo krok 3.
- **Když to má být jinak:** sjednotit — texty podle obrazovky Role, nebo přejmenovat právo. Mění se jen
  texty, oprávnění ne.

## 159. Dopsat platbu na vypnutý účet

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 3, po revizi).

- **Teď:** nejde, ani ručně, ani importem výpisu — účet se musí nejdřív zapnout. Synchronizace banky
  zapisuje dál.
- **Proč:** pohyby vypnutého účtu se nepočítají do zůstatků ani přehledů, takže by z čísel tiše zmizely.
- **Když to má být jinak:** povolit a ukazovat vypnuté účty v součtech zvlášť.

## 160. Hlášky při párování jmenují právo, které neexistuje

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 3, po revizi).

- **Teď:** dvě hlášky z databáze při párování mluví o „Správě financí"; na obrazovce Role je to
  „Zadávat faktury a náklady".
- **Volím:** opravit jen text v migraci kroku 2, která ještě není nasazená (začátek „Nemáte oprávnění
  párovat" zůstane, podle něj hlášku poznává jeden scénář). Dělá se v dodatku ke kroku 3.
- **Když to má být jinak:** nechat a opravit později novou migrací.

> **Vyřízeno (26. 11.):** text opraven v dodatku ke kroku 3 (`937c69d`), hlášky teď jmenují právo „Zadávat faktury a náklady"; začátek „Nemáte oprávnění párovat" zůstal.

## 161. Smí majitel, který je ve firmě zařazený jen na pobočce, párovat platby s fakturami?

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 4).

- **Teď:** majitel schvaluje vždy, i když je ve firmě zařazený jen na jedné pobočce: podle `app.smi_schvalit`
  (jediné místo, které rozhoduje o právu „Schvalovat nákupy a platby“) schválí cokoli, pokud má firma zapnutý
  modul Finance. Párovat platby s fakturami ale nemůže. `app.smi_potvrdit_parovani` dál chce právo „Zadávat
  faktury a náklady“ k účtu platby a právo „Vidět přijaté faktury“ za celou firmu (pravidlo kroku 2). Obojí
  ověřuje `has_access` — databázová kontrola práv podle toho, kam je člověk zařazený — a majitel zařazený jen
  na pobočce Faktury za celou firmu nemá. V kódu `ROZHODNOUT` v migraci
  `20261210130000_pravo_schvalovat_platby.sql` (u `app.smi_potvrdit_parovani`) a ve scénáři
  `krok114_scenar.sql`.
- **Volím:** nechat to tak. K datům pouští `has_access`, ne to, že je někdo majitel.
- **Když to má být jinak:** stačí u majitele přeskočit `has_access` v `app.smi_potvrdit_parovani` a
  `app.smi_potvrdit_parovani_vubec`. Otočí se tím kontrola `krok114` „majitel jen na pobočce: párovat na PA
  nemůže…“.

## 162. Ruční úhrada faktury a další ruční zásahy u schvalovatele s limitem nebo jen na pobočkách

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 4).

- **Teď:** ruční „zaplaceno“, započtení dobropisu, „Vrátit mezi neuhrazené“ a zrušení ruční úhrady smí jen
  správce Faktur (právo „Zadávat, schvalovat a mazat faktury“ za celou firmu), který zároveň schvaluje bez
  limitu a bez omezení na pobočky (`app.smi_rucne_uhradit`). Kdo má limit nebo schvaluje jen na vybraných
  pobočkách, nezapíše ani malou částku. Úhradu platby v jiné měně z návrhu smí ten, kdo smí párovat a
  schvaluje bez limitu (u účtu pobočky stačí, že na té pobočce schvalovat smí) — ale jen u platby, kterou
  potvrdila banka, a s otevřeným návrhem; jinak ji zapíše jen ten, kdo je navíc správcem Faktur bez limitu
  a bez omezení poboček. Appka v seznamu faktur tlačítka ručních zásahů zamkne a řekne proč. V kódu
  `ROZHODNOUT` v migraci `20261210130000_pravo_schvalovat_platby.sql` (u `app.smi_rucne_uhradit`),
  v `lib/schvalovani.ts` a ve stránce `app/[rozsah]/finance/faktury/seznam/page.tsx`.
- **Volím:** takhle přísně, protože ruční úhrada nemá platbu ani pobočku (faktura pobočku nemá) a funkce kroku
  2 do práva částku nepředávají — limit ani pobočku k ní tedy nejde přiložit.
- **Když to má být jinak:** pustit ruční zásahy do výše limitu. Pak se musí předefinovat
  `rucne_uhradit_fakturu`, `zapocitat_dobropis`, `vratit_fakturu_mezi_neuhrazene` a `zrusit_rucni_uhradu` tak,
  aby do práva posílaly částku. Otočí se kontroly `krok114` „Lukáš s limitem: ruční zaplaceno nezapíše ani
  malou částku — otázka 162…“ a „Lukáš s limitem: Vrátit mezi neuhrazené ne…“.

## 163. Kdo smí zrušit párování a odmítnout návrh párování

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 4).

- **Teď:** zrušení párování i odmítnutí návrhu chce stejné právo jako potvrzení: „Schvalovat nákupy a platby“
  na částku celé platby, v její měně a na pobočce účtu (k tomu jako dřív „Zadávat faktury a náklady“ k účtu a
  „Vidět přijaté faktury“ za celou firmu). Kdo má limit, párování platby nad limit nezruší a návrh k ní
  neodmítne. V kódu `ROZHODNOUT` v migraci `20261210130000_pravo_schvalovat_platby.sql` (u
  `app.zrusit_parovani_faktury`; `app.odmitnout_navrh_parovani` se ptá stejně).
- **Volím:** nejopatrnější variantu — jedno pravidlo pro potvrzení, odmítnutí i zrušení.
- **Když to má být jinak:** rušení (i odmítnutí návrhu) pro každého s právem „Zadávat faktury a náklady“
  (`finance.manage`) k účtu. Změní se kontroly `krok114` „Bára: párování nezruší“, „Bára: návrh neodmítne“ a
  „Lukáš: návrh nad limit ani neodmítne“.

## 164. Jistá shoda z nahraného výpisu: po platbách, nebo celá dávka?

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 4).

- **Teď:** když člověk nahraje výpis z banky a appka v něm hledá jisté shody s fakturami, posuzuje se každá
  platba zvlášť. Platbu v limitu toho, kdo výpis nahrál, jistá shoda spáruje. Platba nad jeho limit, z účtu
  pobočky, na které schvalovat nesmí, nebo — když schvaluje jen na pobočkách — z firemního účtu bez pobočky se
  jistě nespáruje a zůstane jako návrh. V kódu `ROZHODNOUT` v migraci
  `20261210130000_pravo_schvalovat_platby.sql` (oddíl 8b, `app.posoudit_jistou_shodu`).
- **Volím:** po platbách. Přísnější varianta by nahrávajícímu s limitem nespárovala jistě nic, jakmile by ve
  výpisu byla jediná větší platba.
- **Když to má být jinak:** přísnější varianta „celá dávka, nebo nic“. Otočí se kontrola `krok114` „dávka:
  Lukáš s limitem spáruje jistě jen platbu v limitu, nad limit ne…“.

## 165. Stav ručně zadané faktury určí databáze

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 4).

- **Teď:** formulář pro ruční zadání faktury (Faktury → Nová) už stav nenabízí — dřív nabízel „Ke kontrole
  úhrady“ a „Neuhrazeno“. Stav určí databáze funkcí `zalozit_fakturu`: kdo má právo „Schvalovat nákupy a
  platby“ a částka je v jeho limitu, uloží fakturu jako „Ke kontrole úhrady“ a zapíše se to jako schválení (do
  záznamu schválení, Finance → Schválení). Jinak se faktura uloží jako „Ke schválení“. Faktura pobočku nemá,
  takže kdo schvaluje jen na vybraných pobočkách, uloží ji „Ke schválení“. Volba „Neuhrazeno“ zmizela. V kódu
  `ROZHODNOUT` v `lib/faktury-types.ts`.
- **Volím:** stav podle práva, ne podle formuláře. Do schváleného stavu se faktura dostane jen schválením s
  právem (přímý zápis databáze odmítne), a ruční zadání se tak řídí stejným pravidlem.
- **Když to má být jinak:** má-li mít schvalovatel možnost vědomě uložit „Ke schválení“, stačí funkci
  `zalozit_fakturu` přidat parametr „neschvalovat“.

## 166. Limit při párování se měří na celou platbu

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 4, oprava po kontrole).

- **Teď:** u párování, potvrzení i odmítnutí návrhu a u zrušení párování se limit měří na CELOU platbu, ne na
  část, která se k faktuře páruje (stejně i u jisté shody z výpisu). Ve scénáři: Lukáš s limitem 30 000 Kč
  nespáruje ani 10 000 Kč z platby 40 000 Kč, 10 000 Kč z platby 25 000 Kč spáruje. V kódu `ROZHODNOUT` v
  migraci `20261210130000_pravo_schvalovat_platby.sql` (u `app.sparovat_platbu_s_fakturou`).
- **Volím:** celou platbu, jinak by šel limit obejít po kouscích. Jednu platbu jde se stejnou fakturou
  spárovat po částech, takže platba 60 000 Kč by prošla jako dvakrát 30 000 Kč.
- **Když to má být jinak:** měřit součet už potvrzených částí téže platby plus novou část, pod zámkem platby.
  Otočí se kontroly `krok114` „Lukáš s limitem 30 000 Kč: z platby 40 000 Kč nespáruje ani 10 000 Kč…“ a
  „Lukáš: párování 10 000 Kč z platby 40 000 Kč nezruší…“.

## 167. Kdo smí přesunout platební účet mezi pobočkami

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 4, po 1. kole kontroly), rozšířeno 29. 11. ve 2. kole,
přepsáno 2. 12. po 4. kole, doplněno 3. 12. po 5. kole a 7. 12. po 7. kole; oprava 2 z 8. 12. ji nezměnila.

- **Teď:**
  - účet, který už má platby nebo na který míří živé připojení banky, přesune jen ten, kdo smí udělit
    schvalování (`app.smi_udelit_schvalovani`: majitel, nebo kdo schvaluje bez limitu a bez omezení poboček za
    celou firmu);
  - kdo schvaluje jen na vybraných pobočkách, nepřesune žádný účet, ani prázdný;
  - prázdný účet bez živého připojení dál přesune správce financí za celou firmu (právo „Zadávat faktury
    a náklady“ za celou firmu) i bez práva schvalovat.
  - Proč na tom záleží: platby účtu pobočky páruje schvalovatel té pobočky. Bez zábrany by si schvalovatel
    omezený na pobočku přesunul firemní účet k sobě, platby spároval a účet vrátil zpět.
  - Od 3. kola kontroly: bankovní stranu připojení (poskytovatel, spojení, bankovní účet, údaje ze souhlasu,
    kdo pokus zahájil, přístup k bance) bez `app.smi_udelit_schvalovani` přihlášený nezapíše vůbec, zapisuje
    ji server (oddíly 14d, 14e, 14f). Odpojené připojení bez toho práva nikdo znovu nezapne. Kdo prázdný
    firemní účet přesune na pobočku, k němu banku znovu připojí jen tak, že sám projde souhlasem v bance nebo
    vloží platný token Fio (přístupový klíč k účtu z bankovnictví Fio; otázka 168). Bankovní účet, který už
    čte jiné živé připojení firmy, nedostane (otázka 172).
  - V kódu `ROZHODNOUT` v migraci `20261210130000_pravo_schvalovat_platby.sql`, oddíl 14a.
- **Volím:** prázdný účet nechat přesouvat i správci financí bez práva schvalovat, protože krok 3 to potřebuje
  k opravě účtu ze smazané pobočky.
- **Co zůstává:** domluva dvou lidí: správce přesune prázdný nepřipojený firemní účet na pobočku, ten, kdo má
  přístup do banky, ho připojí, a platby pak páruje schvalovatel pobočky.
- **Když to má být jinak:** přísnější varianta — každý přesun účtu jen s `app.smi_udelit_schvalovani`. Změnila
  by se podmínka v `app.platebni_ucty_hlida_presun_schvalovani` (14a) a otočí se kontroly `krok114` „přesun
  účtu: prázdný přesune i správce bez práva — otázka 167…“ a „účet s živým připojením přesune a vrátí Nina bez
  limitu; Bára připojení odpojí a prázdný účet pak přesune — otázka 167…“. V kroku 3 by pak opravu účtu ze
  smazané pobočky dělal jen majitel (nebo kdo schvaluje bez limitu za celou firmu) a ve scénáři `krok113` by
  se otočila kontrola „správce celé firmy přesune účet ze smazané pobočky Fany na Betu…“.
- **Doplněno 3. 12. 2026 (po 5. kole):** nabídka platebních účtů na stránce Banka říká u každého účtu i
  pobočku (dva účty se smí jmenovat stejně). Server účet, který se mezi výběrem a založením připojení přesunul
  jinam, nepřipojí — připojení odpojí a řekne to větou. Majitelka tak nepřipojí firemní banku k účtu, který jí
  mezitím někdo přesunul na pobočku. Kontroluje se až po založení připojení, protože od té chvíle účet s živým
  připojením bez práva udělovat schvalování nikdo nepřesune (`ucetZustalNaPobocce` v
  `lib/finance-ucty-pobocek.ts`).
- **Doplněno 7. 12. 2026 (7. kolo kontroly, nález 0):** přesun prázdného účtu po odpojení připojení, který
  tahle otázka dovoluje, otevíral okno. Synchronizace, která začala před odpojením, by pohyby firemního
  bankovního účtu zapsala pozdě k účtu, který už mezitím patří pobočce — jako pohyby z banky (`banka_api`),
  kterým párování věří a které páruje schvalovatel pobočky. Pravidlo přesunu jsem neměnil. Zápis z banky teď
  jde jen databázovou funkcí `importovat_vypis_banky` (oddíl 14g), která odpojené připojení odmítne a řádek
  připojení po dobu zápisu zamkne — přesun buď počká, nebo už platby na účtu vidí (otázka 179). Kdyby se
  přijala přísnější varianta výš, funkce 14g se nemění.

## 168. Kdo smí připojit banku k účtu pobočky a poprvé v ní vybrat bankovní účet

**Vzniklo:** 29. 11. 2026 (Finance Fáze 0, krok 4, 2. kolo kontroly), přepsáno 2. 12. po 4. kole,
doplněno 3. 12. po 5. kole, 7. 12. po 7. kole a 8. 12. v závěrečném kole.

- **Teď:**
  - Založit připojení banky k účtu pobočky dál smí správce integrací bez práva schvalovat — i správce
    integrací jen jedné pobočky u účtu své pobočky, jak dovoluje krok 1. Ale jen s PRÁZDNOU bankovní stranou:
    spoušť 14d (`app.integrace_pripojeni_hlida_cil_schvalovani` — kontrola, kterou databáze sama pustí při
    založení i změně připojení) při založení odmítne každý klíč účtu, spojení a souhlasu, i měnu. Výjimka pro
    měnu z předchozího kola je pryč. Appka takové připojení zakládá jako čekající.
  - Bankovní stranu pak doplní jen server:
    - **KB a Enable Banking:** pokus o připojení zahájí server za přihlášeného (zapíše, kdo ho zahájil, a klíč
      pokusu). Návrat z banky přijme jen od toho, kdo pokus zahájil, a jen s posledním pokusem v podepsaném
      `state` (údaj v návratové adrese z banky, který nejde podvrhnout; otázka 176). Jako služba (server bez
      přihlášeného uživatele) pak uloží seznam účtů ze souhlasu, `souhlas_dal` = ten, kdo se z banky vrátil, a
      přístup k bance.
    - **První výběr účtu** jde jen funkcí `vybrat_bankovni_ucet` (14e): chce právo „Správa napojení na externí
      systémy“ (`integrace.manage`) k pobočce připojení; kdo schvaluje jen na pobočkách, nevybírá; účet ještě
      nesmí být vybraný; vybírá ten, kdo souhlas v bance sám dal (`souhlas_dal`), nebo kdo smí udělit
      schvalování; jen účet ze seznamu, který vrátila banka (seznam zapisuje jen server), a jen účet, který
      nečte jiné živé připojení firmy (otázka 172).
    - **Fio:** token (přístupový klíč k účtu z bankovnictví Fio) ověří server u Fio; číslo účtu, měnu, kdo
      token vložil, stav a token zapíše funkce `banka_dokoncit_fio` jako služba (otázka 174).
    - **Salt Edge:** nové připojení se nenabízí, webhook (zpráva, kterou Salt Edge posílá serveru sám)
      čekajícímu připojení spojení nepřidělí (otázka 169) a účet vybere jen ten, kdo smí udělit schvalování.
  - Id a firmu připojení od 3. 12. nezmění nikdo, ani služba: přehozením id dvou čekajících připojení by
    souhlas, který majitelka zahájila pro firemní účet, dokončil připojení účtu pobočky.
  - Pravidla platí stejně i pro připojení založené jen pro pobočku (správce integrací jedné pobočky).
  - U KB jde jediný účet ze souhlasu, který appka po návratu nevybrala sama (protože dotyčný schvaluje jen na
    pobočkách nebo účet četlo jiné připojení), nově vybrat i na stránce Banka.
  - V kódu `ROZHODNOUT` v migraci `20261210130000_pravo_schvalovat_platby.sql`, oddíl 14d.
- **Volím:** k připojení je potřeba přístup do banky (souhlas v bance, token Fio), který databáze ověřit
  neumí; kdo ho má, k účtu přístup má i bez FoodTabu. Hlídá se tedy jen to, aby účet vybral ten, kdo souhlasem
  prošel, ne ten, kdo okopíruje cizí souhlas, klíč účtu nebo token z jiného připojení.
- **Co zůstává:**
  - (a) domluva dvou lidí: správce integrací s přístupem do banky připojí bankovní účet firmy k účtu pobočky,
    pokud ho nečte jiné živé připojení, a schvalovatel pobočky platby páruje;
  - (b) varianta téže domluvy (postavy ze scénáře): Bára zahájí pokus, souhlas v bance dá někdo jiný (třeba
    Pavel, který schvaluje jen na PA) v prohlížeči bez přihlášení do FoodTabu a pošle Báře návratovou adresu —
    `souhlas_dal` pak je Bára (otázka 176).
- **Když to má být jinak:** přísnější varianta — připojení k účtu pobočky i první výběr účtu jen s
  `app.smi_udelit_schvalovani`, prakticky majitel. Změnila by se podmínka pro založení připojení s platebním
  účtem v `app.integrace_pripojeni_hlida_cil_schvalovani` (14d), větev `souhlas_dal` ve `vybrat_bankovni_ucet`
  (14e) a `banka_dokoncit_fio` by chtěla právo udělovat schvalování u toho, kdo token vložil (`p_kdo`, 14f).
  Otočí se kontroly `krok114` „Bára bez práva schvalovat: nové připojení k účtu PA založí — otázka 168…“,
  „Bára: čekající připojení Salt Edge k účtu PA založí — otázka 168…“, „Bára: KB k účtu PA založí, souhlas
  zapíše služba a bankovní účet vybere funkcí…“ (otázky 168 a 170), „výběr funkcí projde: Lukáš ze svého
  souhlasu…“, „výběr funkcí: Iva se správou integrací jen na PA vybere…“, „Fio: Bára založí čekající připojení
  s prázdnou stranou…“ (otázka 174) a v `krok111` „… k účtu své pobočky ano“.
- **Doplněno 7. 12. 2026 (7. kolo kontroly, nálezy 6, 7 a 10):** pravidla se nemění, přibyly kontroly na
  případy, které dřív žádná kontrola neměřila (připojení pobočky, stavy „vyžaduje pozornost“ a „chyba“,
  připojení bez platebního účtu, změna spojení u KB a u připojení pobočky, druhá firma majitelky). Ve scénáři
  Iva (jen PA) ani Bára nezaloží čekající, „vyžaduje pozornost“ ani „chyba“ připojení se souhlasem,
  zahajitelem, seznamem účtů, IBAN (mezinárodní číslo účtu) ani měnou, Bára ani připojení bez platebního účtu
  — databáze odmítne kódem 42501 (chybí oprávnění) — a bankovní účet si pak z prázdného připojení nevybere.
  Spojení s bankou (`connection_id` i `consent_id` zvlášť) změnou nezapíše Iva v čekajícím ani živém připojení
  pobočky ani Bára ve firemním. Ani majitelka dvou firem nepřesune připojení pokladny ani banky do druhé firmy
  (42501 od spouště `app.hlida_totoznost_pripojeni`, ne od RLS — pravidel, kdo smí které řádky vidět a měnit).
  Kdyby to mělo být jinak, otočí se kontroly `krok114` „prázdná bankovní strana: …“, „spojení s bankou změnou
  nezapíše …“ a „firma připojení: majitelka dvou firem …“.
- **Doplněno 8. 12. 2026 (závěrečné kolo kroku 4, oprava 2, nález 6):** pravidla se nemění. Dřív kontrola
  „prázdná bankovní strana: …“ zkoušela pokusy Ivy jen u Salt Edge a výběr účtu jen nad Salt Edge, které
  `vybrat_bankovni_ucet` odmítá vždy. Výjimka z pravidla pro čekající připojení pobočky u KB, Enable Banking a
  Fio by proto prošla bez povšimnutí. Nově jdou pokusy Ivy (`integrace.manage` jen na PA) přes celou mřížku:
  KB, Enable Banking, Salt Edge i Fio, v každém ze sedmi stavů (šest hodnot sloupce stav a založení bez stavu,
  tedy výchozí „nepřipojeno“), ve všech třech režimech (zákaznický, csv, demo) a s každým z pěti klíčů
  souhlasu. To je 420 pokusů a všechny skončí 42501 „s prázdnou bankovní stranou“. K tomu Iva u KB a Enable
  Banking ve všech stavech a režimech zkouší založit připojení pobočky se svým souhlasem a seznamem účtů
  najednou, ve třech podobách seznamu (126 pokusů); každý skončí 42501 od téhož pravidla a účet z něj
  nevybere. Výběr účtu se zkouší nad čekajícím připojením pobočky u KB a u Enable Banking s prázdnou stranou:
  skončí 42501 „souhlas v bance tu dal někdo jiný“ a připojení zůstane čekající bez účtu. Kontrolu shodí každé
  z těchto schválných rozbití: výjimka pro čekající připojení pobočky mimo Salt Edge (N6B), výjimka pro KB
  pobočky v každém stavu (N6C), výběr bez kontroly, kdo dal souhlas (N6D), a výjimka pro vlastní souhlas se
  seznamem účtů — u čekajícího připojení pobočky (V1), ve stavu chyba (CHYBA), chyba nebo vyžaduje pozornost
  (STAV), vyžaduje pozornost jen u Enable Banking (EBVP), připojeno (PRIP), výchozí „nepřipojeno“ (NEPR), v
  jiném režimu než zákaznickém (REZIM), když souhlas dal i zahájil týž člověk (ZAH), se dvěma klíči najednou
  (V2), jen u Salt Edge v jakékoli podobě (SALT6) a regrese z kola 7 (D6). Kdyby měl správce integrací pobočky
  smět zakládat připojení s údaji ze souhlasu, otočí se kontrola `krok114` „prázdná bankovní strana: Iva (jen
  PA) u KB, Enable Banking, Salt Edge ani Fio nezaloží připojení v žádném stavu (i bez stavu) ani režimu a
  Bára …“.

## 169. Smí webhook Salt Edge přidělit spojení s bankou čekajícímu připojení?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 4, nálezy 4. kola kontroly; doplněno 3. 12.).

- **Teď:** Salt Edge posílá appce o spojení s bankou podepsané zprávy (webhook neboli callback — zprávu,
  kterou Salt Edge sám pošle na adresu appky). Funkce `zpracovatCallbackSaltEdge` podle nich jen obnoví stav
  připojení, které dané spojení s bankou (`connection_id`) už zná, a to jen když ho zná právě jedno živé
  připojení Salt Edge (bez času odpojení a ne ve stavu „odpojeno"). Spojení, které nezná nikdo, nepřidělí
  nikomu, ani jedinému čekajícímu připojení firmy („Připojuje se…"). „Zná" ho každé bankovní připojení firmy
  s tím `connection_id` bez ohledu na poskytovatele, stav i čas odpojení, takže odpojením přímým zápisem do
  databáze nebo přepsáním poskytovatele se spojení firmy pro připojení pobočky „neuvolní". V kódu je to
  označené `ROZHODNOUT` v `lib/banka/strana-pripojeni.ts` (ve funkci `zpracovatCallbackSaltEdge`).
- **Volím:** spojení nepřidělovat. Dřívější párování „`customer_id` (firma) + jediné čekající připojení"
  nepoznalo, kdo spojení v bance potvrdil a k jakému účtu (nálezy 4. kola kontroly). Nová připojení Salt Edge
  se dnes stejně nenabízejí (`SALTEDGE_V1_UKONCENO` v `lib/banka/konektory.ts`) a akce
  `zahajitPripojeniSaltEdgeAkce` v `app/[rozsah]/finance/integrace/banka/akce.ts` je odmítne, dokud je
  registr bank nenabízí.
- **Když to má být jinak:** kdyby se nová připojení Salt Edge vrátila, varianta je: při zahájení uložit na
  server (do `integrace_tajemstvi`, úložiště přístupů k bankám, nebo do `externi_ucet` zapisovaného službou,
  tj. serverem appky s plným přístupem) jednorázový klíč pokusu a id připojení, poslat je do relace Connect
  (stránky Salt Edge, kam appka člověka pošle potvrdit přístup; appka ji zakládá jako „lead session") jako
  `custom_fields` a v callbacku přidělit spojení jen připojení, jehož klíč sedí. Dokumentace Salt Edge v6
  (AIS, tj. čtení účtů) uvádí `custom_fields` v datech callbacků; appka ale volá Partners API v1 (rozhraní
  Salt Edge pro partnery, `lib/integrace-saltedge.ts`; partnerský účet appka nemá) a jestli tam vytvoření
  relace Connect `custom_fields` přijme a vrátí v callbacku, jsem neověřil. Změnila by se
  `zpracovatCallbackSaltEdge` (`lib/banka/strana-pripojeni.ts`) a `zahajitPripojeniSaltEdgeAkce`. V node
  kontrolách (testy appky spouštěné v Node, `scripts/finance-banka-strana.test.mjs`) se otočí „webhook:
  neznámé spojení nepřidělí ani jedinému čekajícímu připojení firmy — otázka 169" a „stránka Banka: nové
  připojení Salt Edge se nezaloží, dokud ho registr nenabízí…" a přibude kontrola na klíč pokusu.
- **Co zůstává:** kdyby se nová připojení Salt Edge vrátila bez té změny, čekající připojení by spojení
  nedostalo a zůstalo by „Připojuje se…".
- **Doplněno 3. 12.:** callback s chybou banky přepne na „chyba" jen připojení, které se teprve připojuje;
  u fungujícího zapíše jen důvod a čas. Stav „chyba" totiž úloha stahování nebere, takže jediná přechodná
  chyba banky by stahování zastavila natrvalo. Kdyby měla chyba zastavit i fungující připojení, otočí se node
  kontroly „webhook: chyba banky nechá fungující připojení Salt Edge „připojeno"…"
  (`scripts/finance-banka-strana.test.mjs`) a „webhook Salt Edge: chyba banky u fungujícího připojení zapíše
  jen důvod…" (`scripts/finance-banka-cesty.test.mjs`).

## 170. Kdo vybírá bankovní účet v připojení?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 4).

- **Teď:** u KB a Enable Banking vybírá bankovní účet funkce `vybrat_bankovni_ucet` (oddíl 14e migrace
  `20261210130000_pravo_schvalovat_platby.sql`). Pustí toho, kdo souhlas v bance sám dal (`souhlas_dal` zapíše
  server jen tomu, kdo zahájil poslední pokus o připojení), nebo toho, kdo smí udělovat schvalování
  (`app.smi_udelit_schvalovani` — majitel, nebo kdo sám schvaluje platby bez limitu a za celou firmu).
  Nepustí nikoho, kdo schvaluje jen na vybraných pobočkách, ani nikoho bez práva spravovat integrace
  (`integrace.manage`) k pobočce připojení. KB jediný účet ze souhlasu vybere hned při návratu z banky; víc
  účtů = stav „Vyžaduje pozornost" a výběr ze seznamu na stránce Banka. Enable Banking bere první účet ze
  souhlasu (účet se vybírá v bance), výběrovou obrazovku nemá. Salt Edge zaznamenaný souhlas nemá (webhook —
  zpráva, kterou Salt Edge sám pošle appce — přichází bez přihlášeného člověka), proto účet v něm vybere jen
  ten, kdo smí udělovat schvalování: appka to hlídá (akce `vybratUcetSaltEdge` přes `smiUdelitSchvalovani`
  a `zapisVyberuSaltEdge`; jen účet ze seznamu, který Salt Edge pro spojení živě vrátí, i s IBAN —
  mezinárodním číslem účtu — a měnou) a přímý zápis do databáze ostatním odmítne spoušť 14d
  (`trg_schvalovani_cil_pripojeni`; spoušť = pravidlo, které databáze pustí při každém zápisu). V kódu je to
  označené `ROZHODNOUT` v migraci `20261210130000_pravo_schvalovat_platby.sql` (oddíl 14e), v
  `app/[rozsah]/finance/integrace/banka/akce.ts` (výběr účtu Salt Edge) a v
  `app/api/integrace/enablebanking/vratit/route.ts` (první účet u Enable Banking).
- **Volím:** takhle, protože souhlas v bance je jediný doklad, který appka o přístupu k účtu má.
- **Když to má být jinak:** (a) výběr jen s `app.smi_udelit_schvalovani` — připojení, které založil správce
  bez toho práva, by vždy čekalo na majitele. Ve scénáři `krok114` se otočí kontroly „Bára: KB k účtu PA
  založí, souhlas zapíše služba a bankovní účet vybere funkcí…", „výběr funkcí projde: Lukáš ze svého
  souhlasu…" a „výběr funkcí: Iva se správou integrací jen na PA vybere…". (b) U Enable Banking výběr ze
  seznamu jako u KB (šel by stejnou funkcí) — změní se návrat z Enable Banking
  (`app/api/integrace/enablebanking/vratit`) a node kontrola (test appky spouštěný v Node) „Enable Banking
  návrat: id a pokus jen z podepsaného state…" v `scripts/finance-banka-strana.test.mjs`.

## 171. Které údaje připojení jsou „bankovní strana" a smí se měnit poskytovatel?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 4; doplněno 3. 12.).

- **Teď:** bankovní stranou připojení (tím, co určuje, odkud appka čte pohyby z banky) je: poskytovatel; klíče
  spojení a účtu `connection_id`, `consent_id`, `account_id`, `account_uid`, `cislo_uctu`, `kod_banky`; údaje
  ze souhlasu `ucty`, `iban`, `mena`, `souhlas_dal` a kdo pokus zahájil (`zahajil`); a přístup k bance
  v `integrace_tajemstvi` (token Fio, klíče a souhlas KB; ukládá ho jen server, nikdo přihlášený, ani
  majitel — otázka 175). Přihlášený bez práva udělovat schvalování (`app.smi_udelit_schvalovani` — má ho
  majitel, nebo kdo schvaluje platby bez limitu a za celou firmu) žádný z těch klíčů nezapíše, nezmění ani
  nesmaže a připojení banky zakládá s prázdnou bankovní stranou, bez výjimky (ani měnu). Poskytovatele
  bankovního připojení nezmění žádný přihlášený, ani majitel — appka ho u založeného připojení nemění nikdy
  (odpojí a založí nové). Aby připojení banky nešlo přepnout do jiné oblasti (ani jiné na banku), hlídá pro
  každého spoušť (pravidlo, které databáze pustí při každém zápisu) `trg_hlida_oblast_banky` z kroku 1. Id
  a firmu připojení (u kterékoli oblasti) od kontroly 3. 12. nezmění nikdo — hlídá to spoušť
  `trg_hlida_totoznost_pripojeni`, protože podle id server hledá uložený přístup i připojení, které dokončuje
  návrat z banky. Ostatní klíče v `externi_ucet` (údajích připojení o bankovním účtu) — `stazeno_do`,
  `historie_od`, `souhlas_do`, `client_id`, `navrat_uri`, `pokus`, `pokus_kdy`, `rozsah`, `prostredi`,
  `aspsp`, `provider_code`, `nazev_banky`, `nazev_uctu` — jsou provoz a nehlídají se. Nehlídá se ani stav při
  založení — prázdné „připojené" připojení bez přístupu k bance nic nečte. V kódu je to označené `ROZHODNOUT`
  v migraci `20261210130000_pravo_schvalovat_platby.sql` (oddíl 14d).
- **Volím:** výčet zakázaných klíčů, aby nový provozní klíč appce nic nerozbil. Nový konektor s novým klíčem
  účtu se pak ale musí dopsat do spouště 14d i do `KLICE_UCTU_BANKY` (`lib/banka/strana-pripojeni.ts`); node
  kontroly (testy appky spouštěné v Node, `scripts/finance-banka-strana.test.mjs`) „souhlas: klíče účtu
  v appce = klíče spojení a účtu ve spoušti 14d" a „souhlas: klíče souhlasu v appce = …" hlídají, že appka
  a spoušť mají týž výčet.
- **Když to má být jinak:** (a) seznam povolených provozních klíčů (cokoli jiného je bankovní strana) — je
  bezpečnější proti budoucím konektorům, ale každý nový provozní klíč by appce bez úpravy spouště spadl na
  chybu 42501 (chybějící oprávnění). (b) Majitel smí poskytovatele změnit — ve scénáři `krok114` se otočí
  kontrola „Bára, Pavel ani majitelka poskytovatele připojení banky nezmění a Bára s Pavlem ani oblast —
  42501…". (c) Volnější výčet (třeba zase měna při založení) — otočí se kontroly „Bára: připojení banky
  nezaloží ani jen s měnou, IBAN, číslem účtu Fio nebo s tím, kdo pokus zahájil — 42501…" a „Bára: seznam účtů
  ze souhlasu, IBAN, měnu ani kdo souhlas dal přímým zápisem nezmění…". (d) Kdyby id a firmu připojení měla
  smět měnit služba (server appky s plným přístupem, `service_role`) — otočí se kontroly „id připojení nezmění
  Bára, majitelka ani služba…" a „připojení nepřejde do jiné firmy…".

## 172. Smí jeden bankovní účet číst dvě živá připojení firmy?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 4; doplněno 3. 12. a 7. 12.).

- **Teď:** jeden bankovní účet čte nejvýš jedno živé připojení firmy — pro každého, i pro majitele a službu
  (server appky s plným přístupem). Je to databázová obdoba appkové kontroly `ucetKbJinde`
  (`lib/kb-adaa-ucty.ts`) ve spoušti 14d (pravidle, které databáze pustí při každém zápisu); porušení skončí
  chybou 23505 (porušená jedinečnost). Tentýž účet = stejný klíč účtu (`account_id`, `account_uid`) u stejného
  poskytovatele, nebo stejný IBAN (mezinárodní číslo účtu) a měna (bez měny = CZK) u kteréhokoli poskytovatele.
  IBAN je uložený, nebo odvozený z českého čísla účtu a kódu banky (Fio IBAN neukládá;
  `app.schvalovani_iban_banky`, kontrolní číslice podle ISO 13616), takže se navzájem vidí Fio, KB, Enable
  Banking i Salt Edge (ten teď při výběru účtu ukládá IBAN z `extra.iban`). Databáze se ptá při založení, při
  oživení odpojeného a při každé změně toho, co účet určuje (poskytovatel, klíč účtu, IBAN, měna), i u prvního
  výběru jen klíčem účtu; ne při běžné synchronizaci (postup stahování, stav), aby dvojice z doby před migrací
  nezastavila stahování (otázka 177). Počítá jen připojení téže firmy a jen živá: odpojené připojení účet
  nezabírá, takže „odpojte a připojte znovu" funguje; aby to platilo i po pozdním zápisu synchronizace, je
  odpojení vždy celé (otázka 178). V kódu je to označené `ROZHODNOUT` v migraci
  `20261210130000_pravo_schvalovat_platby.sql` (oddíl 14d).
- **Volím:** pravidlo pro každého, protože dvě živá připojení by tytéž pohyby zapsala na dva platební účty,
  každý třeba jiné pobočky.
- **Když to má být jinak:** pravidlo jen pro přihlášené bez práva udělovat schvalování — ve scénáři `krok114`
  se otočí kontroly „jeden bankovní účet čte nejvýš jedno živé připojení: majitelka ani služba druhé
  nezaloží…", „služba: IBAN ani měnu připojení nepřepíše na bankovní účet, který čte jiné živé připojení…",
  „služba: připojení nepřepne na poskytovatele…", „Salt Edge: majitelka při prvním výběru jen klíčem účtu
  nevybere účet, který čte jiné živé připojení…" a „Fio: druhé připojení k témuž účtu server nedokončí…".
- **Co zůstává:** připojení Salt Edge z doby před migrací IBAN uložený nemají (doplní se až novým výběrem
  účtu). Účet Salt Edge bez IBAN (chybí `extra.iban`) a připojení k témuž účtu u jiného poskytovatele bez IBAN
  se navzájem nepoznají. KB může mít `account_id` napříč registracemi aplikace různé, proto se porovnává i IBAN.
- **Doplněno 7. 12. 2026 (7. kolo kontroly, nález 1):** pravidlo šlo obejít dvakrát. (a) Souběh: dvě
  databázové transakce (třeba dvě dokončení Fio, nebo výběr účtu a návrat z banky) se mohly zeptat dřív, než
  jedna z nich zapíše, a projít obě. Zvolil jsem transakční zámek firmy ve spoušti 14d (`pg_advisory_xact_lock`
  na klíč firmy — zámek, který platí do konce transakce) před dotazem na jiná připojení: souběžné kontroly
  téže firmy se seřadí a druhá vidí zápis první; běžná změna stavu zámek nebere. (b) Bankovní strana jako pole
  nebo jednoduchá hodnota: `->>` (čtení klíče z JSON) v ní žádný klíč nevidí a pravidla mlčela. Zvolil jsem:
  `externi_ucet` bankovního připojení musí být objekt — pro každého, i službu a superuživatele (správce
  databáze s neomezenými právy), při založení i každé změně, kterou spoušť sleduje (chyba 23514, porušené
  pravidlo dat). Unikátní index (databázová pojistka jedinečnosti) jsem nevolil, protože dvojice z doby před
  migrací zůstávají (otázka 177) a pravidlo počítá i IBAN odvozený z čísla účtu. Řádek jiného tvaru z doby
  před migrací by spoušť zablokovala při každé hlídané změně, i při odpojení; proto ho před db push (nasazením
  migrace do ostré databáze) vypíše třetí dotaz v `docs/finance-faze0-k4-pred-nasazenim.sql`. Souběh sám
  v PGlite (zkušební databáze s jediným spojením) nastat nemůže; kontrola ve scénáři `krok114` měří, že
  hlídání běží pod zámkem (podle přehledu zámků databáze `pg_locks`), skutečný souběh by ověřil až test se
  dvěma spojeními proti PostgreSQL. Jiná možnost: tvar hlídat jen u přihlášených — otočí se `krok114`
  „bankovní strana jen jako objekt: …"; zámek nahradit serializovatelnou transakcí v appce (nejpřísnějším
  režimem, ve kterém databáze souběžné transakce, které by si vadily, sama odmítne) — otočí se `krok114`
  „jeden bankovní účet: kontrola při založení, změně bankovního účtu i oživení běží pod transakčním zámkem
  firmy…".

## 173. Kdo smí odpojit připojení banky a co které odpojení udělá?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 4, opraveno po 4. kole kontroly; doplněno 3. 12. a 7. 12.).

- **Teď:** připojení banky smí dál odpojit každý, kdo má právo spravovat integrace (`integrace.manage`)
  k pobočce připojení — odpojením čtení z banky jen ubývá. Liší se, co které odpojení udělá. (a) Přímý zápis
  do databáze (mimo tlačítka appky) musí nově zapsat stav „odpojeno" i čas odpojení najednou (otázka 178);
  souhlas u banky neodvolá a uložený přístup k bance (tajemství v `integrace_tajemstvi`) nesmaže. (b) Obecné
  tlačítko Odpojit na stránce Integrace (`odpojitPripojeni` v `app/[rozsah]/finance/integrace/akce.ts`) přístup
  k bance smaže (`integrace_smaz_tajemstvi`) a teprve pak zapíše odpojení; souhlas u Salt Edge ale neodvolá.
  (c) Odpojit na stránce Banka (`odpojitBankovniUcet` v `app/[rozsah]/finance/integrace/banka/akce.ts`) u Salt
  Edge nejdřív odvolá souhlas (`odvolatSouhlasSaltEdge`), pak smaže přístup a odpojí. Odpojené připojení znovu
  nezapne nikdo bez `app.smi_udelit_schvalovani` (majitel, nebo kdo sám schvaluje platby bez limitu a za celou
  firmu) — ani změnou stavu, ani smazáním času odpojení. Po přímém odpojení zůstává spojení Salt Edge „známé"
  a webhook (zpráva, kterou Salt Edge sám pošle appce) ho nikomu jinému nepřidělí (otázka 169). V kódu je to
  označené `ROZHODNOUT` v migraci `20261210130000_pravo_schvalovat_platby.sql` (oddíl 14d).
- **Volím:** odpojení nechat každému s `integrace.manage`, protože nikomu nepřidá čtení a appka ho potřebuje
  i u přerušených pokusů o připojení.
- **Když to má být jinak:** odpojení banky jen funkcí, která souhlas u banky odvolá a přístup smaže; obecná
  stránka Integrace by bankovní připojení vůbec nenabízela. Ve scénáři `krok114` se otočí kontroly „Bára firemní
  Salt Edge odpojí, ale jeho spojení do nového čekajícího připojení PA nezapíše…" (část „odpojí") a „účet
  s živým připojením přesune a vrátí Nina bez limitu; Bára připojení odpojí a prázdný účet pak přesune — otázka
  167…" (ve scénáři Bára nemá právo schvalovat, Nina schvaluje bez limitu, PA je pobočka).
- **Doplněno 7. 12. 2026 (7. kolo kontroly, nález 4):** obě odpojení v appce — `odpojitBankovniUcet` (stránka
  Banka) i `odpojitPripojeni` (stránka Integrace) — teď čtou, jestli zápis odpojení prošel: odmítnutý zápis dá
  hlášku „Odpojení se nepodařilo.", dřív to byl tichý návrat na stránku, jako by se odpojilo. Hlídají to node
  kontroly (testy appky spouštěné v Node) v `scripts/finance-banka-cesty.test.mjs`, pro obě stránky. Pořadí jsem
  nechal: nejdřív smazat přístup k bance, pak zapsat odpojení (stav i čas). Když zápis odpojení selže, přístup
  už je smazaný a připojení zůstane živé bez uloženého přístupu, takže stahování skončí chybou; obrácené pořadí
  by nechalo odpojené připojení s přístupem k bance. Jiná možnost: smazání přístupu i odpojení v jedné
  databázové funkci (jedna transakce — proběhne obojí, nebo nic) — přibude funkce a kontrola v `krok114`; dnes
  se neotočí nic.

## 174. Smí připojení Fio dokončit každý, kdo vloží platný token?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 4, nález 0 ze 4. kola kontroly).

- **Teď:** Fio připojuje server. U Fio je bankovní stranou připojení (tím, co určuje, odkud appka čte pohyby
  z banky) token — synchronizace čte jen token, číslo účtu je jen popis. Appka (`pripojitFioUcet`
  v `app/[rozsah]/finance/integrace/banka/akce.ts`) ověří token u Fio, pod přihlášeným založí čekající připojení
  („Připojuje se…") s prázdnou bankovní stranou a pak funkce `banka_dokoncit_fio` (smí ji volat jen
  `service_role`, tj. server appky s plným přístupem) v jedné transakci (zapíše se všechno, nebo nic) doplní
  číslo účtu, kód banky a měnu z ověřeného tokenu, kdo token vložil (`souhlas_dal` i `zahajil`), stav
  „připojeno" a token. Zapíše jen do neodpojeného připojení Fio té firmy s prázdnou bankovní stranou. Firmu
  připojení zjistí server z databáze pod přihlášeným a ověří tím jeho právo spravovat integrace
  (`integrace.manage`) k pobočce připojení; Fio tak připojí i správce integrací bez práva schvalovat (ve scénáři
  Bára). Účet, který čte jiné živé připojení firmy (i podle IBAN — mezinárodního čísla účtu — odvozeného z čísla
  účtu), odmítne spoušť 14d (pravidlo, které databáze pustí při každém zápisu) chybou 23505 (porušená
  jedinečnost) a appka nedokončené připojení odpojí. V kódu je to označené `ROZHODNOUT` v migraci
  `20261210130000_pravo_schvalovat_platby.sql` (oddíl 14f) a u `pripojitFioUcet`
  v `app/[rozsah]/finance/integrace/banka/akce.ts`.
- **Volím:** takhle, protože token je souhlas: kdo platný token zná, má k účtu přístup i mimo FoodTab — stejná
  třída jako souhlas v bance (otázka 168).
- **Když to má být jinak:** Fio jen s `app.smi_udelit_schvalovani` (majitel, nebo kdo sám schvaluje platby bez
  limitu a za celou firmu; u účtu pobočky) — `banka_dokoncit_fio` by to právo ověřila u toho, kdo token vložil
  (`p_kdo`). Ve scénáři `krok114` se otočí kontrola „Fio: Bára založí čekající připojení s prázdnou stranou,
  server po ověření tokenu doplní…" a node kontrola (test appky spouštěný v Node,
  `scripts/finance-banka-strana.test.mjs`) „Fio: dokončí funkce banka_dokoncit_fio jako služba…".

## 175. Smí přístup k bance uložit přihlášený uživatel — aspoň majitel?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 4, nález 0 ze 4. kola kontroly).

- **Teď:** přístup k bance (tajemství bankovního připojení v `integrace_tajemstvi`: token Fio, registrace appky
  u KB a refresh token KB — klíč na 12 měsíců, kterým appka u KB znovu získává přístup) ukládá jen server.
  Funkce `integrace_uloz_tajemstvi`, kterou appka volá pod přihlášeným (RPC — funkce databáze volaná přímo
  z appky), bankovní připojení odmítne každému přihlášenému, i majiteli, chybou 42501 (chybějící oprávnění);
  pokladna, e-mail a rezervace beze změny. Server ukládá přes `banka_uloz_tajemstvi` (smí ji volat jen
  `service_role`, tj. server appky s plným přístupem; jen k živému bankovnímu připojení dané firmy; kdo přístup
  uložil, jde do auditu), a to jen po ověření práva pod přihlášeným a toho, že se z banky vrátil ten, kdo pokus
  zahájil (otázka 176), nebo po ověření tokenu u Fio (otázka 174). Mazání (`integrace_smaz_tajemstvi`) smí dál
  každý s právem spravovat integrace (`integrace.manage`). V kódu je to označené `ROZHODNOUT` v migraci
  `20261210130000_pravo_schvalovat_platby.sql` (oddíl 14f).
- **Volím:** i pro majitele, protože appka přístup k bance pod přihlášeným nikde neukládá a přepsaný token by
  změnil, který účet připojení čte, a to mimo spoušť 14d (pravidlo, které databáze pustí při každém zápisu
  a které hlídá bankovní stranu připojení). Dřív `integrace_uloz_tajemstvi` přepsala token bankovního připojení
  komukoli s `integrace.manage` k pobočce připojení a připojení účtu pobočky pak četlo jiný bankovní účet
  (nález 0 ze 4. kola kontroly).
- **Když to má být jinak:** majitel smí přes RPC (přesněji kdo smí udělovat schvalování,
  `app.smi_udelit_schvalovani`: majitel, nebo kdo sám schvaluje platby bez limitu a za celou firmu) — pro něj
  by neplatilo odmítnutí bankovního připojení v `integrace_uloz_tajemstvi`. Ve scénáři `krok114` se otočí
  kontrola „přístup k bance: majitelka, Bára ani Pavel ho přes RPC neuloží ani nepřepíší — 42501; u pokladny
  majitelka ano — otázka 175…".

## 176. Smí návrat z banky dokončit jen ten, kdo pokus o připojení zahájil?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 4, nálezy 1 a 2 ze 4. kola kontroly; doplněno 7. 12.).

- **Teď:** návrat z banky patří tomu, kdo pokus o připojení zahájil. Při zahájení (KB, obnova souhlasu KB,
  Enable Banking) zapíše služba (server appky s plným přístupem) do připojení, kdo pokus zahájil (`zahajil`
  = přihlášený), a nový pokus. Id připojení, rozsah (část adresy appky, pod kterou se po návratu otevře
  stránka Banka) a pokus nese podepsaný `state` — údaj, který appka pošle bance a banka ho při návratu vrátí;
  podle podpisu appka pozná, že ho vydala ona. U Enable Banking je to nové, dřív stálo id v nepodepsané adrese.
  Návrat (registrace KB, souhlas KB, Enable Banking) se zpracuje jen tehdy, když se vrátil právě zahajitel
  a `state` nese poslední pokus — jinak se kód z banky ani nevymění a nezapíše se nic, ani stav „chyba". Kdo
  souhlas v bance dal (`souhlas_dal`), je pak zahajitel. V kódu je to označené `ROZHODNOUT`
  v `app/api/integrace/kb/vratit/route.ts`, v `app/api/integrace/enablebanking/vratit/route.ts` a dvakrát
  v `app/[rozsah]/finance/integrace/banka/akce.ts` (zahájení Enable Banking a KB).
- **Volím:** vázat návrat na člověka, ne na prohlížeč. Jednorázovou cookie (údaj uložený v prohlížeči) jsem
  nepřidával, protože by nezavřela jedinou zbylou cestu — domluvu, kdy souhlas v bance dá někdo jiný
  v prohlížeči bez přihlášení do FoodTabu a zahajiteli pošle adresu návratu (otázka 168, b). Cizí odkaz otevřený
  jiným přihlášeným, i majitelkou, dnes nic nezapíše.
- **Když to má být jinak:** (a) navíc cookie s jednorázovým klíčem pokusu (httpOnly — nepřečte ji skript
  stránky; SameSite=Lax — prohlížeč ji pošle i při přesměrování zpět z banky): návrat v jiném prohlížeči by
  skončil chybou i u zahajitele; přibyla by node kontrola (test appky spouštěný v Node) návratu bez cookie.
  (b) Volnější varianta — návrat přijme kdokoli s právem — otočí node kontroly
  v `scripts/finance-banka-strana.test.mjs` „souhlas: návrat z cizího nebo starého pokusu nezapíše nic…", „KB
  návrat: jen zahajitel posledního pokusu…", „KB registrace: pokus jen zahajitele…" a „Enable Banking návrat: id
  a pokus jen z podepsaného state, jen zahajitel…" a ve scénáři `krok114` kontrolu „Bára: kdo pokus zahájil,
  přímým zápisem nezapíše, nezmění ani nesmaže — 42501…".
- **Doplněno 7. 12. 2026 (7. kolo kontroly, nález 2):** rozsah do `state` appka podepisovala tak, jak přišel
  z formuláře, a registrace KB ho brala i z `externi_ucet.rozsah` (ten zapisuje i přihlášený) — podepsaný odkaz
  appky pak mohl poslat člověka na cizí server (`//cizi.test`). Zvolil jsem: rozsah projde jen jako vnitřní cesta
  appky (`rozsahNavratu` v `lib/kb-adaa-stav.ts`: adresa se vyřeší přes URL a musí z ní vyjít týž server
  a nezměněná cesta — shodný začátek cesty sám nestačí). Appka podvržený rozsah nepodepíše (v `state` je
  prázdný), `state` podepsaný dřív s cizím rozsahem se nepřečte a všechny tři návraty (registrace KB, souhlas KB,
  Enable Banking) skládají adresu jen přes `adresaNavratu`, jinak vedou na úvod appky. U návratu souhlasu KB
  a Enable Banking je `adresaNavratu` druhá vrstva: rozsah tam přichází jen z podepsaného `state`, který už je
  čistý, takže její rozbití žádná kontrola nepozná (schválné rozbití R2k — záměrná chyba v návratu souhlasu KB,
  která má zkusit, jestli nějaká kontrola spadne — nic neshodilo). Jiná možnost: rozsah do `state` vůbec nedávat
  a po návratu ho odvodit z pobočky připojení — změní se `state` i návraty; neotočí se nic, jen by se přepsaly
  kontroly „adresa návratu…" a „state: …" v `scripts/finance-banka-cesty.test.mjs`.

## 177. Co s dvojicemi připojení k témuž bankovnímu účtu z doby před migrací?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 4; doplněno 3. 12.).

- **Teď:** pravidlo „jeden bankovní účet — jedno živé připojení firmy" (otázka 172) hlídá spoušť 14d
  (pravidlo, které databáze sama pustí při zápisu do připojení banky) pro každého, i pro majitele a službu
  (server appky s plným přístupem), ale jen při založení připojení, jeho opětovném zapnutí a změně toho, co
  bankovní účet určuje. Dvojice připojení k témuž bankovnímu účtu, které v databázi jsou už před migrací
  `20261210130000_pravo_schvalovat_platby.sql`, spoušť nezmění ani neodpojí. U nich ale odmítne každou změnu
  bankovního účtu, IBAN (mezinárodního čísla účtu) či měny i opětovné zapnutí, a to chybou 23505 (porušená
  jedinečnost) — třeba hned první obnovu souhlasu KB, která do připojení zapíše IBAN. Appka pak řekne větu
  databáze („Tenhle bankovní účet už čte jiné živé připojení firmy… Nejdřív odpojte to druhé."), ne obecné
  „nepodařilo"; hlídá to node kontrola (test appky spouštěný v Node) „souhlas: odmítnutí databáze 23505
  (dvojice z doby před migrací) vrátí větu databáze…" v `scripts/finance-banka-strana.test.mjs`. Běžné
  stahování dvojice dál běží a zapisuje tytéž pohyby z banky na dva platební účty. V kódu je to označené
  `ROZHODNOUT` v migraci `20261210130000_pravo_schvalovat_platby.sql` (oddíl 14d, ve spoušti
  `app.integrace_pripojeni_hlida_cil_schvalovani` u pravidla o jednom živém připojení).
- **Volím:** migrace data nemění. Před db push (nasazením migrace do ostré databáze) pustit dotaz jen pro
  čtení `docs/finance-faze0-k4-pred-nasazenim.sql`: první dotaz vypíše dvojice (jen id, názvy a poskytovatele
  obou připojení a důvod shody — ne tokeny ani čísla účtů), druhý připojení odpojená jen napůl (otázka 178),
  třetí patří k otázce 172. Očekávaný výsledek je u každého dotazu žádný řádek. Jinak každou dvojici vyřešit
  odpojením jednoho z obou připojení (v appce Finance → Integrace → Banka → Odpojit) a teprve pak db push. Kdo
  to udělá a jestli se má dvojice řešit raději automaticky migrací (odpojit mladší připojení), je otázka pro
  majitele.
- **Když to má být jinak:** migrace dvojice odpojí sama — přibude v ní update (jednorázový zápis, který z
  každé dvojice odpojí mladší připojení) a kontrola ve scénáři `krok114`. Dnes se neotočí žádná kontrola.

## 178. Smí se připojení banky odpojit jen napůl?

**Vzniklo:** 3. 12. 2026 (Finance Fáze 0, krok 4, 5. kolo kontroly, nález 3; doplněno 7. 12.).

- **Teď:** odpojení banky je vždy celé — stav „odpojeno" i čas odpojení najednou. Proč: synchronizace
  (pravidelné stahování pohybů z banky), která začala před odpojením, po něm ještě zapsala stav „připojeno".
  Vzniklo připojení odpojené napůl: appka ho neukáže ani nestahuje, ale databáze jeho bankovní i platební účet
  dál počítala jako obsazený, takže banka nešla znovu připojit a účet přesunout ani vypnout. V kódu je to
  označené `ROZHODNOUT` v migraci `20261210130000_pravo_schvalovat_platby.sql` (oddíl 14d, v úvodu oddílu i ve
  spoušti `app.integrace_pripojeni_hlida_cil_schvalovani`).
- **Volím:** (1) appka mění připojení v cestách banky jen s podmínkou „neodpojené" (synchronizace Fio, KB a
  Salt Edge, návraty z banky, webhook — zpráva, kterou Salt Edge sám pošle appce —, stránka Banka), takže
  pozdní zápis nezmění nic; (2) spoušť 14d (pravidlo, které databáze sama pustí při zápisu do připojení
  banky) chybou 23514 (porušená kontrola) nedovolí napůl oživit odpojené připojení nikomu, ani službě (server
  appky s plným přístupem, `service_role`), a přihlášenému (i majiteli) nedovolí půlku zapsat vůbec, ani při
  založení. Službě zůstává jediná půlka — odpojení jen časem nebo jen stavem u živého připojení —, protože tím
  čtení jen ubývá. Pozdní zápis služby hlídá kontrola ve scénáři `krok114` „pozdní zápis synchronizace
  odpojené připojení neoživí…". Řádky odpojené napůl z doby před migrací se nemění; před db push (nasazením
  migrace do ostré databáze) je vypíše druhý dotaz v `docs/finance-faze0-k4-pred-nasazenim.sql` a doplnit je
  na celé odpojení jde i po nasazení (kontrola `krok114` „připojení odpojené napůl z doby před migrací jde
  doplnit na celé odpojení…").
- **Když to má být jinak:** (a) migrace řádky odpojené napůl doplní sama — přibude v ní update a kontrola v
  `krok114`, neotočí se nic; (b) půlku nedovolit ani službě — podmínka ve spoušti by byla jen `v_pul` (zápis,
  po kterém by připojení bylo odpojené jen napůl, ať zapisuje kdokoli); dnes žádná kontrola tuhle variantu
  nedrží a přibyla by; (c) přihlášenému půlku dovolit jako dřív — ve scénáři `krok114` se otočí kontrola
  „odpojení banky jen napůl přihlášený nezapíše: Bára ani jen čas, ani jen stav…" (ve scénáři Bára nemá
  právo schvalovat platby) a v kontrole „odpojení celé i pro majitelku, při založení i pro službu: …"
  (z doplnění 7. 12.) část o majitelce a Báře; scénář `krok73` by zase směl odpojovat banku jen časem (dnes
  ji odpojuje celou, jako appka).
- **Doplněno 7. 12. 2026 (7. kolo kontroly, nálezy 8 a 9):** rozhodnutí se nemění, přibyly kontroly na
  případy, které dřív žádná kontrola neměřila: v `krok114` „odpojení celé i pro majitelku, při založení i pro
  službu: …" (majitelka u živého připojení nezapíše jen čas ani jen stav, Bára nezaloží „odpojeno" bez času,
  služba odpojené nezapne smazáním samotného času — 23514) a node kontrola (test appky spouštěný v Node)
  „registrace KB: zrušené přihlášení u připojení, které mezitím někdo odpojil, nechá připojení odpojené (stav
  i čas)…" v `scripts/finance-banka-cesty.test.mjs`. Plošná node kontrola cest banky („cesty banky: každá
  změna připojení platí jen pro neodpojené, nebo sama odpojuje…", tamtéž) je přísnější: každá změna připojení
  buď platí jen pro neodpojené, nebo sama odpojuje — stav „odpojeno" i čas (dřív stačilo jedno z nich) — a
  `odpojeno_kdy: null` (smazání času odpojení, které odpojené připojení oživí) se nesmí objevit nikde; nově
  prochází i stránku Integrace (28 změn v 9 souborech).

## 179. Smí synchronizace zapsat pohyby z banky za připojení, které mezitím někdo odpojil?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 4, 7. kolo kontroly, nález 0; doplněno třikrát 8. 12.).

- **Teď:** pohyby z banky zapisuje databáze jen za živé připojení (oddíl 14g migrace). Proč: synchronizace
  (pravidelné stahování pohybů z banky) si na začátku přečte platební účet připojení a pak stahuje z banky (u
  KB až desítky sekund). Kdo připojení mezitím odpojí, smí prázdný účet přesunout na pobočku (spoušť 14a —
  pravidlo, které databáze sama pustí při přesunu platebního účtu na jinou pobočku; otázka 167) a pozdní zápis
  by pohyby firemního bankovního účtu uložil u pobočky jako `banka_api` (pohyby přímo z banky — důvěryhodné,
  páruje je schvalovatel pobočky). Zápis proto jde novou funkcí
  `app.importovat_vypis_banky(p_pripojeni, p_ucet, …)`. Běží s právy vlastníka (security definer — práva
  volajícího ji nehlídají, takže si všechno ověřuje sama) a s pevnou cestou (search_path — nenechá se
  podstrčit cizí funkcí); obal v `public` (tenká funkce téhož jména, přes kterou ji appka volá) běží s právy
  volajícího. Spustit ji smí jen `service_role` (server appky s plným přístupem). V téže transakci (zapíše
  se všechno, nebo nic) jako zápis zamkne řádek připojení (FOR SHARE — zámek pro čtení; odpojení nebo
  přesměrování připojení na něj počká), odmítne odpojené nebo neexistující připojení, jinou oblast než banka
  a připojení, které míří na jiný platební účet, než který si běh přečetl na začátku (chyba 23514 — porušená
  kontrola); firmu bere z připojení. Appka (`lib/banka/zapis.ts`) zapisuje `banka_api` jen touto funkcí
  a bez id připojení nezavolá nic; synchronizace Fio, KB a Salt Edge id posílají. Starou cestu
  (`public.importovat_vypis`, `public.importovat_transakce`) služba volat nesmí (revoke execute — právo
  funkci spustit je `service_role` odebrané); přihlášený je dál volá pro nahraný výpis (`banka_api` mu ty
  funkce odmítají samy). V kódu je to označené `ROZHODNOUT` v migraci
  `20261210130000_pravo_schvalovat_platby.sql` (oddíl 14g).
- **Volím:** kontrolu v databázi, protože kontrola v appce před zápisem by okno jen zúžila; zámek řádku seřadí
  odpojení i přesměrování za zápis.
- **Co zůstává:** (a) `service_role` má dál vlastní práva zapisovat do tabulek dávek a pohybů (`import_davky`,
  `transakce`) přímo přes REST (přímý přístup k tabulkám přes rozhraní databáze) — tabulky jsem neuzavíral,
  protože nález se týkal pozdního zápisu synchronizace, ne zneužitého klíče služby; (b) zůstatky
  (`bankovni_zustatky`) synchronizace zapisuje dál bez téhle kontroly — po odpojení může dojít jeden pozdní
  zůstatek; (c) PGlite (malá databáze, ve které se scénáře pouštějí bez serveru) běží jako superuživatel:
  práva funkcí ověřuje `krok114` pod `set role` (přepnutím na omezenou roli), ale sloupcové granty (práva na
  jednotlivé sloupce) a RLS (pravidla, které řádky kdo vidí a mění) ověří až CI (automatické testy na GitHubu,
  PostgreSQL 16).
- **Doplněno 8. 12. 2026 (závěrečné kolo kontroly, oprava 2) k bodu (c):** souběh zápisu s odpojením, tedy dvě
  spojení naráz, v PGlite ověřit nejde, protože PGlite má jediné spojení. Záruka přitom stojí na druhu zámku,
  na tom, že zámek opravdu platí od chvíle, kdy zápis čte stav připojení, až do konce zápisu, a na tom, že ho
  bere tentýž příkaz, který stav čte. FOR SHARE se s odpojením (UPDATE stavu bere zámek FOR NO KEY UPDATE)
  srazí a odpojení počká na konec zápisu. Slabší FOR KEY SHARE (zámek, který brání jen změně klíče řádku) se
  nesrazí. Druh zámku proto hlídá kontrola `krok114` „pohyby z banky: zápis zamkne řádek připojení FOR SHARE
  (ne slabším KEY SHARE, se kterým odpojení nepočká, ani výhradně) už v okamžiku, kdy zakládá dávku, a drží ho
  do konce své transakce — zámek platí (transakce zámku běží, nepropadl s vrácenou podtransakcí) — u KB,
  Enable Banking, Salt Edge i Fio v každém živém stavu a režimu; odpojené odmítne u každého poskytovatele a
  režimu (23514)…". Spustí skutečnou `importovat_vypis_banky` a v téže transakci přečte rozšířením pageinspect
  (umí číst surové stránky tabulky) hlavičku řádku připojení na stránce. Rozšíření žije jen na dobu měření ve
  vlastním schématu (odděleném oddílu databáze) `k114_stranky`. Runner PGlite (`scripts/scenare-pglite.mjs`,
  skript, který scénáře v PGlite pouští) ho nově nahraje, v obrazu postgres:16, ze kterého CI spouští
  databázi, je. Kontrola měří hlavičku řádku dvakrát: dočasnou spouští na `import_davky` přímo ve chvíli, kdy
  zápis zakládá dávku, a po návratu funkce. Pokaždé chce, aby xmax (údaj v hlavičce řádku: která transakce ho
  naposledy zamkla nebo změnila) byl id této transakce nebo její podtransakce (části transakce, kterou jde
  vrátit zvlášť; id ne menší než `txid_current` — id běžící transakce), aby ta transakce pořád běžela
  (`pg_xact_status` = in progress, tedy zámek nepropadl s vrácenou podtransakcí) a aby bity (příznaky druhu
  zámku v hlavičce řádku) odpovídaly FOR SHARE. Měří se celá mřížka, ne jeden zástupce: KB, Enable Banking,
  Salt Edge a Fio, každý ve všech šesti stavech, ve kterých je připojení živé (nepřipojeno, připojuje se,
  připojeno, vyžaduje pozornost, chyba, „odpojeno" bez času odpojení), a ve všech třech režimech (zákaznický,
  csv, demo) — 72 případů, všechny musí zámek vzít správně. U každého poskytovatele a režimu se navíc
  připojení odpojí (s časem odpojení) a zápis musí skončit 23514 — 12 případů. Mřížka se zakládá a měří
  v bloku, který se na konci vrátí výjimkou, takže zbytek scénáře nic nepozná. Dřív kontrola měřila jen KB ve
  stavu připojeno a ověřovatel ukázal, že rozbití „zámek jen pro KB" (POSK) a „zámek jen ve stavu připojeno"
  (STAVP) prošla. Schválná rozbití (záměrné chyby, které musí kontrolu shodit) for key share, for update, bez
  zámku, zámek až po zápisu (LATE), při zápisu jen key share (L2), zámek v podtransakci, která se vrátí
  (SUBX), zámek jen pro KB (POSK), jen ve stavu připojeno (STAVP), jen v zákaznickém režimu (REZIMZ)
  a odpojené Fio nebo odpojené v režimu demo projde (ODPFIO, ODPDEMO) ji shodí. Co žádná kontrola v PGlite
  nezměří, protože PGlite má jediné spojení: (i) že zámek bere tentýž příkaz, který čte stav připojení —
  kdyby se stav četl bez zámku a zamklo se až těsně před zápisem, zůstalo by okno mezi čtením a zámkem; (ii)
  že funkce nemá záložní cestu pro nedostupný zámek (for share nowait, tedy nečekat na zámek, nebo
  lock_timeout, tedy čekat jen omezenou dobu, a pak čtení bez zámku; rozbití NOWF projde). Obojí dnes drží
  jen podoba funkce: jeden `select … for share` bez nowait a bez bloku výjimek. Zavře to bod (4) nebo (5)
  níž. Skutečný souběh dvěma spojeními (dblink — druhé spojení do téže databáze, jako v `krok105`; běžel by
  jen na CI) jsem nepřidal.
- **Doplněno 31. 12. 2026 (bod (5) níž je hotový):** v `krok114` přibyl oddíl jen pro PostgreSQL se dvěma
  opravdovými spojeními (dblink, jako `krok105`). PGlite ho přeskočí, workflow Databáze hledá hlášky všech tří
  kontrol, takže se na CI přeskočit nedá.
  - **Odpojení první:** spojení B připojení odpojí a nepotvrdí, spojení A (služba) spustí zápis. A musí stát na
    zámku B a po potvrzení odpojení skončit 23514. Dávka ani pohyby nevzniknou.
  - **Zápis první:** A zapíše a nepotvrdí, B odpojuje. B musí čekat, pohyby zůstanou zapsané a připojení je
    pak odpojené.
  - **Že kontrola umí spadnout,** ukazuje každý běh na dvou kopiích funkce v souběhu „odpojení první". Kopie
    (a) čte stav bez zámku a zamkne až těsně před zápisem. Na zámku počká, ale zapíše podle starého stavu.
    Kopie (b) zkusí zámek s nowait a bez něj čte bez zámku. Nepočká vůbec a zapíše. Obě musí zapsat.
  - Tím jsou body (i) a (ii) z doplnění 8. 12. ověřené skutečným souběhem, ne jen podobou funkce. Na
    PostgreSQL 16 v CI prošly všechny tři kontroly. Skutečná funkce počkala a odmítla, odpojení počkalo
    na zápis, kopie (a) počkala a zapsala, kopie (b) nepočkala a zapsala.
  - **Co zůstává:** body (a) a (b) z „Co zůstává" výš (přímý zápis služby do tabulek, zůstatky) a jiná
    proložení než tahle dvě.
- **Když to má být jinak:** (1) uzavřít i přímý zápis `service_role` do `import_davky` a `transakce` — přibude
  revoke a kontrola v `krok114`, předtím projít, kdo dál zapisuje jako služba (třeba příjem výpisů); (2)
  zůstatky stejnou cestou — přibude funkce a kontrola; (3) vrátit službě starou cestu — otočí se kontrola
  `krok114` „pohyby z banky: služba starou cestou (importovat_vypis, importovat_transakce) nezapíše a
  přihlášená majitelka zápis z banky nespustí — 42501 od funkce, ne od tabulky…" (část o službě) a node
  kontroly (testy appky spouštěné v Node) „synchronizace …: pohyby z banky zapisuje služba přes
  importovat_vypis_banky…" (`scripts/finance-banka-cesty.test.mjs`) a „stažení z banky volá
  importovat_vypis_banky s připojením a účtem, ne importovat_vypis" (`scripts/banka-konektor.test.mjs`); (4)
  aby záruka nestála na druhu zámku řádku: spoušť 14a i `importovat_vypis_banky` (ta ještě před kontrolou
  připojení) vezmou `pg_advisory_xact_lock(hashtextextended('transakce:' || účet, 0))` (zámek na platební
  účet, ne na řádek připojení), tentýž zámek, který bere `importovat_transakce`, a přesun pak počká na
  rozběhnutý zápis. Přibude kontrola zámku v `pg_locks` (přehled zámků v databázi) a kontrola druhu zámku
  řádku pak může zůstat jen jako druhá linie; (5) skutečný souběh na CI — přibude v `krok114` oddíl jen pro
  PostgreSQL s dblink (jako `krok105`), a to v opačném pořadí, než se nabízí: spojení B připojení odpojí a
  NEpotvrdí, spojení A spustí zápis (`dblink_send_query` — pošle dotaz a nečeká na výsledek), B potvrdí a A
  musí skončit 23514 bez dávky. Pořadí „A drží zápis, B s lock_timeout čeká" by nepoznalo ani zámek vzatý
  těsně před zápisem, ani záložní čtení bez zámku (A už zámek má, když B přijde).

## 180. Kdo potvrzuje výchozí kategorii dodavatele a hromadné zařazení jeho faktur?

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 5).

- **Teď:** výchozí kategorii dodavatele potvrdí, změní nebo zruší a jeho existující faktury do ní hromadně
  zařadí jen majitel firmy (`app.is_owner`), který má zároveň právo „Zadávat, schvalovat a mazat faktury“ za
  celou firmu a zapnutý modul Finance. Rozhoduje o tom jediná funkce `app.smi_potvrdit_kategorii_dodavatele`.
  Ptají se jí `app.nastavit_kategorii_dodavatele` (potvrzení i zrušení) a `app.zaradit_faktury_dodavatele`
  (hromadné zařazení) a podle ní stránka Kategorie dodavatelů (Faktury → Dodavatelé) ukazuje tlačítka.
  Správce Faktur, který není majitel, dál ručně zařadí jednotlivou fakturu (`app.nastavit_kategorii_faktury`),
  ale výchozí kategorii dodavatele nepotvrdí a hromadně nezařadí — návrhy na stránce vidí jen pro informaci.
  V kódu `ROZHODNOUT` v migraci `20261210140000_nakladove_kategorie.sql` (u
  `app.smi_potvrdit_kategorii_dodavatele`).
- **Volím:** jen majitele. Zadání říká „majitel potvrdí hromadně po dodavatelích“ a hromadná změna sahá
  najednou na stovky faktur.
- **Když to má být jinak:** má-li to smět i správce Faktur, o právu rozhoduje jen funkce
  `app.smi_potvrdit_kategorii_dodavatele` (vypustí se z ní podmínka majitele). Přepsat by se měly i hlášky
  „Výchozí kategorii dodavatele potvrzuje majitel.“ a „Faktury dodavatele do kategorie zařazuje majitel.“
  v obou funkcích a text na stránce, že potvrzuje majitel. Otočí se kontroly `krok115` „správce Faktur (ne
  majitel) výchozí kategorii dodavatele nepotvrdí: 42501“, „správce Faktur: smi_potvrdit_kategorii_dodavatele
  = false“ a „hromadné zařazení: správce Faktur (ne majitel) 42501“.

## 181. Má nová faktura od potvrzeného dodavatele dostat rovnou kategorii, nebo jen návrh?

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 5).

- **Teď:** když majitel dodavateli potvrdí výchozí kategorii, každá NOVÁ faktura od něj dostane jen návrh
  kategorie (sloupec `kategorie_navrh`), kategorii ne. Návrh doplní spoušť `app.faktury_kategorie_navrh`
  (automatika, kterou databáze sama spustí při vložení faktury), a to při každém způsobu vložení — příjem
  z e-mailu, ruční zápis i převod. Bere jen potvrzenou a zapnutou výchozí kategorii. Když se návrh nepovede,
  faktura se uloží bez něj; příjem faktur to nikdy neshodí. Faktura s návrhem, která se počítá do nákladů, je
  v přehledu Náklady podle kategorie pod „Nezařazeno“ (s poznámkou, kolik z nich má návrh), dokud ji někdo
  nezařadí — ručně u faktury, nebo hromadně tlačítkem u dodavatele. Faktur, které už existovaly, se samotné
  potvrzení nedotkne (nedostanou ani návrh). V kódu `ROZHODNOUT` v migraci
  `20261210140000_nakladove_kategorie.sql` (u `app.faktury_kategorie_navrh`).
- **Volím:** jen návrh. Do kategorie se faktura dostane až tím, že ji někdo zařadí — ručně, nebo hromadně
  po kontrole počtu — a obojí se zapíše do auditu (záznamu, kdo co změnil).
- **Když to má být jinak:** má-li se výchozí kategorie dodavatele promítat do nových faktur rovnou, změní se
  v databázi jen spoušť `app.faktury_kategorie_navrh`. Otočí se kontrola `krok115` „nová faktura potvrzeného
  dodavatele: návrh Pivo, kategorie NE…“ i další, které u nové faktury čekají návrh bez kategorie (např.
  „návrh dostane i faktura zapsaná přihlášeným…“), a změní se počty v kontrolách hromadného zařazení (např.
  „hromadné zařazení: majitelka se správným počtem a otiskem — zařazeno 4“). Přepsat by se měl i popis
  stránky Kategorie dodavatelů, že se faktury zařadí až tlačítkem s počtem.

## 182. Může jedna faktura patřit do víc kategorií?

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 5).

- **Teď:** faktura má nejvýš jednu kategorii nákladů (sloupec `kategorie` u faktury). Rozdělit jednu fakturu
  do víc kategorií po položkách nejde, protože faktury v databázi položky nemají. Přehled nákladů
  (`app.naklady_faktury`) přičte celou částku faktury k její jedné kategorii — třeba nákup ve velkoobchodu
  typu MAKRO s různým zbožím na jednom dokladu padne celý do jedné kategorie. V kódu `ROZHODNOUT` v migraci
  `20261210140000_nakladove_kategorie.sql` (u `app.faktury_kategorie_navrh`).
- **Volím:** jednu kategorii na fakturu, bez rozpadu.
- **Když to má být jinak:** je potřeba nová tabulka částí faktury, každá část se svou kategorií, jako
  samostatný krok. Přehled nákladů dnes počítá celé faktury (`app.naklady_faktury`), takže by se musel upravit
  i on.

## 183. Faktury bez DUZP v přehledu nákladů a v hromadném zařazení

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 5), upřesněno 26. 11. (hromadné zařazení) a 29. 11. 2026
(text na stránce dodavatelů) po kontrolách.

- **Teď:** faktura bez DUZP (datum uskutečnění zdanitelného plnění — podle něj přehled řadí náklad do období)
  se do součtu nákladů po kategoriích nepočítá vůbec. Na stránce Náklady podle kategorie je jen v oddílu „Co
  v přehledu chybí“ (ukazatel úplnosti) s větou, že se do součtu nepočítá, protože bez DUZP není jisté, do
  kterého období patří; do období ji tam řadí datum vystavení, jinak den přijetí (v časovém pásmu firmy).
  Upomínky a doklady ke kontrole bez DUZP mají vlastní oddíly. Hromadně u dodavatele se ale zařadit dá:
  tlačítko „Zařadit“ bere faktury, které se počítají do nákladů, i ty, kterým k tomu chybí jen DUZP,
  a stránka Kategorie dodavatelů to říká. DUZP se u uložené faktury v aplikaci zatím doplnit nedá
  (otázka 188). V kódu `ROZHODNOUT` v migraci `20261210140000_nakladove_kategorie.sql` (u
  `app.naklady_faktury`); do oddílů faktury třídí `app.naklady_oddil`, o hromadném zařazení rozhoduje
  `app.faktura_k_hromadnemu_zarazeni`.
- **Volím:** do součtu je nepočítat — nehádáme, do kterého období náklad patří. Hromadně zařadit je jde,
  protože jim do nákladů chybí jen DUZP.
- **Když to má být jinak:**
  - mají-li se faktury bez DUZP počítat do součtu (podle data vystavení, jinak dne přijetí), přeřadí se oddíl
    „bez DUZP“ v `app.naklady_oddil` mezi náklady. Otočí se kontroly `krok115` „bez DUZP: podle data vystavení
    a dne přijetí v pásmu Prahy…“ a „oddíly přehledu jen naklad, upominka, ke_kontrole, bez_duzp“ a přepsat
    se musí texty na obou stránkách;
  - mají-li se naopak hromadně nezařazovat, vyřadí se z `app.faktura_k_hromadnemu_zarazeni`. Faktury, na
    kterých scénář `krok115` hromadné zařazení zkouší, jsou většinou bez DUZP, takže se změní počty
    v kontrolách hromadného zařazení (např. „hromadné zařazení: majitelka se správným počtem a otiskem —
    zařazeno 4“). Text na stránce dodavatelů hlídá i node test (automatická kontrola kódu aplikace)
    „kategorie dodavatelů: text o hromadném zařazení zmiňuje i faktury bez DUZP“.

## 184. Dodavatel bez IČO podle názvu: řez u první čárky

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 5), doplněno 29. 11. 2026 ve 2. kole kontroly (zrušení
potvrzení podle starého klíče).

- **Teď:** když se dodavatel nedá poznat podle IČO (doklad bez IČO nebo s neplatným IČO, s IČO vlastní firmy
  nebo se sporným IČO, pod kterým jsou faktury od různých názvů), databáze ho pozná jen podle upraveného
  názvu: bez diakritiky, malými písmeny, jen část PŘED první čárkou, bez interpunkce a bez právní formy na
  konci (s.r.o., a.s., …). Řez u čárky odstraní adresu nebo „a.s.“ za čárkou, takže z jednoho dodavatele
  nevznikne mnoho. Má ale vedlejší účinek: fyzické osoby bez IČO zapsané „Příjmení, Jméno“ splynou v jednoho
  dodavatele — „Novák, Jan“ i „Novák, Petr“ jsou oba „novak“ a výchozí kategorie potvrzená pro jednoho platí
  i pro druhého. Název upravuje `app.dodavatel_normalizovat_nazev` v databázi a stejně
  `normalizovatNazevDodavatele` v `lib/dodavatel-normalizace.ts`; shodu obou hlídají společné příklady ve
  scénáři `krok115` a node test. V kódu `ROZHODNOUT` v migraci `20261210140000_nakladove_kategorie.sql` (u
  `app.dodavatel_normalizovat_nazev`).
- **Volím:** řez u první čárky. Pro firmy je to nejopatrnější dostupná varianta — adresa za čárkou by jinak
  dělala z jednoho dodavatele mnoho.
- **Když to má být jinak:** změní se `app.dodavatel_normalizovat_nazev` v SQL i `normalizovatNazevDodavatele`
  v TS a očekávané výsledky příkladů s čárkou ve scénáři `krok115` (kontroly „příklady názvů:
  app.dodavatel_normalizovat_nazev dává očekávané u každého…“ a v node testu „normalizovatNazevDodavatele dává
  u každého příkladu totéž co databáze…“). Podle nové podoby se otočí i kontroly, které na řez u čárky
  spoléhají, např. „doklad bez IČO: návrh podle názvu (i s adresou za čárkou a prázdným IČO)“. Stejnou úpravu
  názvu dnes používají i registr dodavatelů z kroku 6 (uložené názvy v tabulce `dodavatel_aliasy`, podle
  kterých se nová faktura sama přiřadí k dodavateli, a návrhy sloučení), porovnání dodavatele u duplicit
  z kroku 7 (`app.faktura_stejny_dodavatel`) a potvrzení nového přečtení z kroku 8
  (`app.potvrdit_navrh_precteni`) — změna se projeví i tam.
- **Doplněno 29. 11. 2026 (2. kolo kontroly):** výchozí kategorie uložené podle starého klíče (podle čeho
  databáze dodavatele pozná: `ico:…`, nebo `nazev:…` s upraveným názvem) půjdou po změně zrušit, protože
  zrušení kontroluje jen tvar klíče, ne dnešní úpravu názvu (`app.dodavatel_klic_chyba`, v aplikaci
  `jeTvarKliceDodavatele`). Nově potvrdit se starým klíčem už nepůjde. Hlídá to kontrola `krok115` „majitelka
  zruší výchozí kategorii s klíčem podle dřívější normalizace názvu, který dnešní normalizace nedá“.

## 185. Dobropisy v nákladech podle kategorie: odečítat, nebo ukázat zvlášť?

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 5).

- **Teď:** dobropis (faktura se zápornou částkou) se v přehledu Faktury → Přehledy → Náklady podle kategorie
  počítá jako každá jiná faktura. Kategorii dostane stejně jako ostatní (ručně, nebo hromadně podle výchozí
  kategorie dodavatele) a jeho záporná částka se od součtu té kategorie odečte tak, jak je zapsaná, v období
  podle jeho DUZP (datum uskutečnění zdanitelného plnění; podle něj přehled určuje, kam náklad patří). Bez
  kategorie sníží řádek „Nezařazeno“. Nic se nepřepočítává a dobropis se nijak zvlášť nepozná: do kterého
  oddílu přehledu faktura patří, určuje `app.naklady_oddil` a ta částku vůbec nedostává. Jednu definici po
  fakturách dává `app.naklady_faktury`, součet z ní dělá `app.naklady_podle_kategorie`. Dobropis, který appka
  přijme z e-mailu, se neuloží jako schválený: jde „Ke schválení“ s poznámkou „Dobropis — zkontrolujte
  znaménko a párování“ (nebo do „Nutná ruční kontrola“, když se z něj nepřečte dodavatel ani částka;
  `lib/faktury-prijem-kontrola.ts`), takže se do součtu počítá až po schválení. V kódu `ROZHODNOUT`
  v migraci `20261210140000_nakladove_kategorie.sql` (u `app.naklady_faktury`).
- **Volím:** odečítat tak, jak je zapsaný. Číslo kategorie je pak prostý součet faktur v ní, včetně
  záporných, a rozpad kategorie na faktury pod přehledem (`app.faktury_nakladu`) čte tutéž definici, takže
  se číslo a seznam pod ním nerozejdou.
- **Když to má být jinak:** dobropisy ukazovat zvlášť (podobně jako upomínky), ne odečítat. V
  `app.naklady_oddil` přibude vlastní oddíl „dobropis“; funkce k tomu musí dostat i částku, kterou dnes
  nedostává. Stejnou funkci používá i hromadné zařazení (`app.faktura_k_hromadnemu_zarazeni` bere jen oddíly
  „náklad“ a „bez DUZP“), takže dobropisy by se pak hromadně nezařazovaly, dokud se tam nový oddíl nepřidá.
  Sestavení přehledu pro obrazovku (`sestavPrehledNakladu` v `lib/finance-naklady-kategorie.ts`) je potřeba
  naučit nový oddíl ukázat — neznámý oddíl dnes tiše přeskočí. Žádná kontrola dobropis dnes neměří: scénář
  `krok115` ani node test (automatický test kódu aplikace, `scripts/finance-kategorie.test.mjs`) ho
  nezkouší, kontrolu by bylo potřeba přidat. Na novou podobu `app.naklady_oddil` ale narazí dvě kontroly,
  které funkci jmenují doslova: `krok115` „vnitřní funkce přihlášený ani služba přímo nespustí“ (stará
  hlavička funkce) a node „přehled dodavatelů: sloupec bez_kategorie_v_nakladech v obou funkcích migrace…“
  (doslovné volání v migraci kroku 5).

## 186. Má se obecný návrh (MAKRO) ve výběru kategorie dodavatele předvybrat?

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 5).

- **Teď:** na obrazovce Kategorie dodavatelů (Faktury → Přehledy → odkaz „Kategorie dodavatelů“) appka ke
  každému dodavateli navrhne výchozí kategorii, z historie jeho zařazených faktur nebo podle názvu.
  U dodavatele, který prodává napříč kategoriemi (velkoobchod jako MAKRO, supermarket, hobby market, ale
  i obecná slova jako „servis“ nebo „nájem“), je návrh podle názvu jen tip. Ukáže se vedle jako návrh
  s poznámkou „dodavatel prodává víc druhů zboží, zkontrolujte“, ve výběru ale zůstane „— vyberte
  kategorii —“ a bez výběru Potvrdit nepustí. Jistý návrh (z historie nebo z jasného názvu, třeba pivovar)
  se předvybere; potvrzená výchozí kategorie má přednost před návrhem. Rozhoduje funkce
  `predvolbaKategorieDodavatele`. V kódu `ROZHODNOUT` v `lib/finance-kategorie-navrh.ts`.
- **Volím:** obecný návrh nepředvybírat. U dodavatele, který prodává víc druhů zboží, má kategorii vybrat
  majitel sám: potvrzená výchozí kategorie se totiž nabízí jako návrh každé nové faktuře dodavatele a podle ní
  se hromadně zařazují jeho faktury.
- **Když to má být jinak:** má-li se i obecný návrh předvybrat (rychlejší potvrzování), stačí, aby
  `predvolbaKategorieDodavatele` vrátila i ten. Otočí se node kontrola „předvolba: MAKRO (obecný dodavatel)
  se nepředvybere — majitel vybírá sám“ ve `scripts/finance-kategorie.test.mjs`. Databáze se nemění.

## 187. Karta „Náklady podle kategorie“ ve Finance → Přehled: platby, nebo faktury?

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 5).

- **Teď:** ve Financích jsou dva různé přehledy nákladů podle kategorie a dva oddělené seznamy kategorií:
  - karta „Náklady podle kategorie“ na Finance → Přehled třídí PLATBY (pohyby na účtech, podle toho, kdy se
    co zaplatilo) pevným výčtem kategorií `transakce.kategorie` (tržby, suroviny, mzdy, nájem, energie,
    marketing, ostatní; databáze jiné hodnoty nepustí). Stejný výčet používají Rozpočty. Čísla pro kartu
    dává `app.vysledovka`;
  - Faktury → Přehledy → Náklady podle kategorie třídí přijaté FAKTURY podle nového číselníku kategorií
    nákladů (Finance → Kategorie nákladů), za období podle DUZP a jen za celou firmu.
  - Krok 5 pevný výčet ani Rozpočty neměnil, stojí to i v hlavičce migrace
    `20261210140000_nakladove_kategorie.sql`. Pod kartou je v pohledu Celá firma jen věta „Tady jsou náklady
    z plateb.“ a odkazy na náklady z faktur (jen pro toho, kdo má právo „Vidět přijaté faktury“) a na
    číselník.
  - V kódu `ROZHODNOUT` ve stránce `app/[rozsah]/finance/page.tsx`.
- **Volím:** nechat oba přehledy oddělené. Zadání kroku 5 chce výstup „Náklady podle kategorie“ ve
  Fakturách; karta z plateb a Rozpočty zůstávají, jak byly.
- **Když to má být jinak:** sjednotit oba seznamy kategorií (aby karta na Přehledu i Rozpočty počítaly
  podle číselníku z faktur) je samostatný krok. Dotkl by se pevného výčtu u plateb i u Rozpočtů (oba mají
  v databázi stejný seznam) a výpočtu karty (`app.vysledovka`). Node test kroku 5 dnes hlídá jen odkazy pod
  kartou (kontrola „Finance → Přehled: karta Náklady podle kategorie odkazuje na náklady z faktur (s právem
  Faktur) i na číselník“). S pevným výčtem ale počítá starší scénář Rozpočtů `krok79` (výsledovka a rozpočet
  po kategoriích); při sjednocení by se musel projít i on.

## 188. Doplnění DUZP u uložené faktury

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 5, oprava po 1. kole kontroly).

- **Teď:** faktura bez DUZP se do součtu kategorií nepočítá (otázka 183) a přehled Faktury → Přehledy →
  Náklady podle kategorie ji ukáže jen v bloku „Co v přehledu chybí“. DUZP u uložené faktury dnes v aplikaci
  doplnit nejde: není na to akce ani databázová funkce a přihlášený smí ve fakturách přímo měnit jen stav,
  poznámku kontroly, archivaci a datum odeslání upomínky (grant — databázové povolení zápisu jen do
  vyjmenovaných sloupců). Dřívější text („do součtu se nepočítají, dokud DUZP nedoplníte“) doplnění sliboval.
  Teď stránka říká rovnou „DUZP se u uložené faktury v aplikaci zatím doplnit nedá.“ Nové přečtení dokladu
  z kroku 8 (`app.potvrdit_navrh_precteni`) DUZP do faktury zapsat umí, ale jen u faktury, kterou ještě nikdo
  neschválil (stav „Nutná ruční kontrola“ nebo „Ke schválení“). Faktury, které přehled počítá jako „bez
  DUZP“, v takovém stavu nejsou (faktura „Ke schválení“ se do přehledu nepočítá vůbec a doklad k ruční
  kontrole má v přehledu vlastní řádek), takže se jich to netýká. V kódu `ROZHODNOUT` ve stránce
  `app/[rozsah]/finance/faktury/prehledy/kategorie/page.tsx`.
- **Volím:** v kroku 5 doplnění DUZP nepřidávat a na stránce nic takového neslibovat. Zápis do uložené
  faktury by potřeboval vlastní funkci se záznamem, kdo co kdy změnil (audit), a krok 5 ji nezakládal.
- **Když to má být jinak:** přidat databázovou funkci (RPC — funkce, kterou appka v databázi volá)
  `nastavit_duzp_faktury` se zápisem do auditu, pro toho, kdo má právo „Zadávat, schvalovat a mazat faktury“
  (`faktury.manage`) za celou firmu, a stránku u faktur bez DUZP na ni odkázat. Faktura s doplněným DUZP pak
  přejde z „bez DUZP“ do součtu (do své kategorie, nebo jako „Nezařazeno“). Otočí se node kontrola „přehled
  nákladů neslibuje doplnění DUZP, které aplikace neumí“ ve `scripts/finance-kategorie.test.mjs` (hlídá, že
  stránka říká, že doplnit nejde).

## 189. Koho ukazuje výchozí pohled Kategorií dodavatelů?

**Vzniklo:** 29. 11. 2026 (Finance Fáze 0, krok 5, 3. kolo kontroly).

- **Teď:** obrazovka Kategorie dodavatelů (Faktury → Přehledy → odkaz „Kategorie dodavatelů“) ve výchozím
  pohledu ukazuje jen dodavatele, u kterých je co potvrdit nebo zařadit:
  - dodavatele s fakturami, které jde hromadně zařadit tlačítkem „Zařadit“ (faktury, které se počítají do
    nákladů, a faktury, kterým k tomu chybí jen DUZP), i když mu výchozí kategorii zbývá teprve potvrdit
    nebo vypnutou vyměnit;
  - dodavatele BEZ potvrzené výchozí kategorie, který má aspoň jednu fakturu bez kategorie z přehledu
    nákladů, i kdyby to byl jen doklad ke kontrole nebo upomínka. Výchozí kategorii mu jde potvrdit dopředu.
  - Dodavatel S potvrzenou výchozí kategorií, kterému bez kategorie zbyly jen doklady ke kontrole nebo
    upomínky, se ve výchozím pohledu neukazuje. Hromadně se tyhle doklady nezařazují, takže by se s ním na
    téhle obrazovce nedalo nic udělat. Objeví se znovu, až se doklad ke kontrole vyřeší a bude co zařadit.
  - Zbylá duplicita, archiv, faktura „Ke schválení“ nebo odmítnutá faktura bez kategorie v pohledu nedrží
    nikoho. Všechny dodavatele ukáže odkaz „Ukázat všechny dodavatele“.
  - Pravidlo je ve funkci `dodavatelCekaNaRozhodnuti` v `lib/finance-kategorie-navrh.ts`, používá ji stránka
    `app/[rozsah]/finance/faktury/dodavatele/kategorie/page.tsx`. Počty pro ni dává databázová funkce
    `app.kategorie_dodavatelu` v migraci `20261210140000_nakladove_kategorie.sql` (sloupce `k_zarazeni`
    a `bez_kategorie_v_nakladech`).
- **Volím:** ve výchozím pohledu jen dodavatele, se kterými se tu dá něco udělat, aby v něm hotový dodavatel
  nezůstával kvůli dokladu, který se tu zařadit nedá. Dodavatele bez výchozí kategorie ukázat i s doklady ke
  kontrole, aby mu šla výchozí kategorie potvrdit dopředu.
- **Když to má být jinak:** má-li výchozí pohled ukazovat i hotového dodavatele s doklady ke kontrole nebo
  upomínkami, změní se jediná funkce `dodavatelCekaNaRozhodnuti` v `lib/finance-kategorie-navrh.ts`. Otočí
  se její node kontrola „výchozí pohled: k zařazení nebo bez výchozí kategorie s fakturou z nákladů ano;
  zbylá duplicita či doklad ke kontrole u hotového dodavatele ne…“ ve `scripts/finance-kategorie.test.mjs`.
  Databáze se nemění.

## 200. Smí mít jedno IČO v Kontaktech víc dodavatelů?

**Vzniklo:** 1. 12. 2026 (Finance Fáze 0, krok 6).

- **Teď:** registr dodavatelů jsou Kontakty a jedno IČO v nich smí mít ve firmě nejvýš jeden dodavatel, který
  není smazaný. Hlídá to unikátní index `kontakty_dodavatel_ico` (pravidlo databáze, které nepustí dvě stejné
  hodnoty) nad IČO bez mezer, bez předpony CZ a s platnou kontrolní číslicí (`app.dodavatel_normalizovat_ico`
  z kroku 5). Platí jen mezi dodavateli: odběratel nebo partner se stejným IČO dál projde, smazaný kontakt IČO
  uvolní a dodavatelů bez IČO nebo s neplatným IČO může být víc. Původní migrace Kontaktů
  (`20261003110000_kontakty.sql`) nechala IČO záměrně neunikátní (centrála a provozovna dodavatele jako dva
  kontakty). Před založením indexu migrace sama ověří, že by na datech prošel. Když ne, zastaví se s hláškou,
  že v Kontaktech je IČO, pod kterým je víc dodavatelů, ať je nejdřív srovnáte, a nic nezapíše. V kódu
  `ROZHODNOUT` v migraci `20261210150000_registr_dodavatelu.sql` (u indexu `kontakty_dodavatel_ico`).
- **Volím:** jedno IČO = jeden dodavatel, ale jen mezi dodavateli. Podle IČO registr pozná, ke kterému
  dodavateli skupina faktur jistě patří: `app.registr_cil_skupiny` bere toho jediného dodavatele, který má to
  IČO v Kontaktech.
- **Co zůstává:** na ostrých datech to ověřené NENÍ (krok do ostré databáze nesmí). Při auditu (19.–25. 11.)
  byly Kontakty v ostré databázi prázdné, ale mezitím v nich dva dodavatelé se stejným IČO vzniknout mohli.
  Před nasazením (db push — nahrání migrací do ostré databáze) je potřeba pustit jen čtecí dotaz z kontrolního
  bloku v migraci (DO-blok — kus kódu, který migrace pustí jednou při nasazení — hned před indexem,
  `select … having count(*) > 1`). Když něco najde, je potřeba nejdřív Kontakty srovnat: jednoho z dvojice
  smazat, nebo mu zrušit roli dodavatele, a nasadit znovu. Jinak se nasazení na téhle migraci zastaví
  a migrace za ní (kroky 7–9) počkají.
- **Když to má být jinak:** mají-li smět být dva dodavatelé se stejným IČO, vypustí se index
  `kontakty_dodavatel_ico` i kontrolní blok před ním a cíl skupiny podle IČO se musí vybírat jinak
  (`app.registr_cil_skupiny` dnes počítá s jediným dodavatelem na IČO). Zbytečná by pak byla i hláška
  „Dodavatel s tímto IČO mezitím v Kontaktech vznikl…“ v `app.potvrdit_slouceni_dodavatelu`. Otočí se kontroly
  `krok116` „druhý dodavatel se stejným IČO v jiném zápisu: 23505“ (23505 je kód chyby databáze „taková
  hodnota už existuje“) a „kontakty: přibyl jen unique na tenant_id a id a částečný unique IČO jen mezi
  dodavateli; žádný CHECK“.

## 201. Má se nová faktura s už potvrzeným názvem přiřadit k dodavateli sama?

**Vzniklo:** 1. 12. 2026 (Finance Fáze 0, krok 6).

- **Teď:** když člověk potvrdí sloučení, názvy z té skupiny se zapíšou jako potvrzené názvy dodavatele
  (aliasy). Každá nová faktura se pak při vložení přiřadí k dodavateli sama — při příjmu z e-mailu, ručním
  zápisu i převodu. Dělá to spoušť `trg_faktury_dodavatel_registr` (kus kódu, který databáze sama pustí při
  každém vložení faktury; funkce `app.faktury_dodavatel_registr`). Přiřadí jen, když název faktury v jednotném
  tvaru jako v kroku 5 (bez diakritiky, právní formy a adresy za čárkou) je potvrzený název aktivního
  dodavatele a IČO na dokladu tomu neodporuje: doklad je bez platného IČO, nebo nese IČO toho dodavatele
  z Kontaktů, nebo IČO skupiny, pod kterou člověk ten název sloučením potvrdil — nikdy IČO vlastní firmy.
  Faktura pak odkazuje i na to sloučení, takže ji návrat sloučení vrátí s ostatními. Nový název pod známým
  IČO a známý název s jiným IČO nebo s IČO firmy nic nepřiřadí; faktura zůstane nepřiřazená a objeví se
  v Návrzích sloučení. Text faktury se nemění a chyba přiřazení vložení faktury nikdy neshodí (faktura se
  uloží bez odkazu). V kódu `ROZHODNOUT` v migraci `20261210150000_registr_dodavatelu.sql`
  (u `app.faktury_dodavatel_registr`).
- **Volím:** přiřazovat automaticky. Potvrzení sloučení je rozhodnutí „tenhle název (pod tímhle IČO) je tenhle
  dodavatel“, ne jen o fakturách, které tehdy existovaly. Když bylo špatně, návrat sloučení vrátí i faktury,
  které se přiřadily až po něm.
- **Když to má být jinak:** má-li i tohle potvrzovat člověk, zruší se jen spoušť
  `trg_faktury_dodavatel_registr`. Návrhy sloučení ji nepotřebují; nové faktury se známým názvem se v nich
  objeví k potvrzení. Otočí se mimo jiné kontroly `krok116` „známý název pod svým IČO: přiřazeno k dodavateli
  i sloučení, které název potvrdilo“, „známý název bez IČO: přiřazeno — pekárna i Omyl“, „tatáž faktura bez
  chyby: přiřazená k pekárně“, „přihlášený si odkaz nepodvrhne: podvržený se zahodí, přiřadí se podle
  potvrzeného názvu“, „IČO firmy neplatné: potvrzená dvojice název a IČO přiřadí novou fakturu i bez IČO
  v Kontaktech…“, „návrat MAKRO: i faktura přiřazená až po sloučení…“, „návrat pekárny, pivovaru a Omylu:
  i faktury přiřazené později…“ a kontrola katalogu „spouště faktury: hlídač s právy volajícího před
  přiřazením…“.

## 202. Kdo smí slučovat dodavatele a sloučení vracet?

**Vzniklo:** 1. 12. 2026 (Finance Fáze 0, krok 6).

- **Teď:** potvrdit návrh sloučení i vrátit sloučení (Faktury → Dodavatelé → Návrhy sloučení dodavatelů,
  tlačítko „Vrátit sloučení“) smí každý, kdo má právo „Zadávat, schvalovat a mazat faktury“ (`faktury.manage`)
  za celou firmu — nemusí to být majitel. Kdo má to právo jen na pobočce, nesmí. Rozhoduje jediná funkce
  `app.smi_spravovat_dodavatele`; ptají se jí `app.potvrdit_slouceni_dodavatelu`
  a `app.vratit_slouceni_dodavatelu` a podle ní stránka Návrhy sloučení ukazuje tlačítka. Návrhy samotné vidí
  i ten, kdo má jen „Vidět přijaté faktury“ za celou firmu. V kódu `ROZHODNOUT` v migraci
  `20261210150000_registr_dodavatelu.sql` (u `app.smi_spravovat_dodavatele`).
- **Volím:** ne jen majitel, na rozdíl od výchozí kategorie dodavatele z kroku 5, kterou potvrzuje jen majitel
  (otázka 180). Sloučení mění jen to, jak se faktury seskupují, ne peníze, a jde vrátit.
- **Když to má být jinak:** má-li slučovat a vracet jen majitel, přidá se podmínka majitele (`app.is_owner`)
  do `app.smi_spravovat_dodavatele`. Přepsat by se měly i hlášky „Dodavatele slučuje ten, kdo má právo…“
  a „Sloučení dodavatelů vrací ten, kdo má právo…“ v obou funkcích a hláška serverové akce
  v `app/[rozsah]/finance/faktury/dodavatele-akce.ts`. Otočí se kontrola `krok116` „správa Faktur smí slučovat
  a vidí návrhy“ a scénář by musel slučovat a vracet pod majitelkou — dnes to v něm dělá i správce Faktur,
  který majitelem není (např. kontroly „návrat správou Faktur: …“).

## 203. Z jakých dodavatelů smí člověk vybírat, když o cíli sloučení rozhoduje sám?

**Vzniklo:** 1. 12. 2026 (Finance Fáze 0, krok 6), přepsáno 2. 12. 2026 (3. kolo kontroly — dřív cíl vybírala
jen databáze a existujícího dodavatele ručně vybrat nešlo).

- **Teď:** kde rozhoduje člověk (`app.registr_rozhoduje_clovek`: ke skupině patří aspoň jeden dodavatel a buď
  je IČO sporné — pod jedním IČO přišly doklady s různými názvy —, nebo dodavatelů patří víc a žádný není
  jistý cíl), stránka Návrhy sloučení nabídne rovnocennou volbu bez předvybrané hodnoty: dodavatele, kteří ke
  skupině patří, nebo nového dodavatele. Ke skupině patří (`app.registr_kandidati_skupiny`) jen aktivní
  dodavatelé firmy: u skupiny podle IČO ten, kdo má to IČO v Kontaktech, a každý, do koho byla skupina
  sloučena sloučením, které nikdo nevrátil — i oddělením (sloučení, kde člověk místo nabízeného dodavatele
  založil nového, otázka 210); u skupiny podle názvu ten, komu název patří. LIBOVOLNÉHO dodavatele z Kontaktů
  vybrat nejde. Databáze výběr ověří: dodavatele mimo tuhle nabídku odmítne s hláškou „Vybraný dodavatel
  k téhle skupině nepatří nebo se mezitím změnil…“ a nic nepřiřadí. V kódu `ROZHODNOUT` ve stránce
  `app/[rozsah]/finance/faktury/dodavatele/navrhy/page.tsx`; v migraci `20261210150000_registr_dodavatelu.sql`
  je u `app.registr_kandidati_skupiny` poznámka s číslem otázky.
- **Volím:** vybírat jen z dodavatelů skupiny. Výběr dodavatele, který stránka posílá databázi (`p_kontakt`),
  jde podvrhnout. Takhle ho databáze ověří proti malé množině a stránka nepotřebuje vyhledávání v Kontaktech.
- **Co zůstává:** dodavatel, který v Kontaktech je, ale ke skupině nepatří (třeba MAKRO založené ručně bez
  IČO), v nabídce není. Nového dodavatele se stejným názvem založit nejde — Kontakty nepustí dva kontakty
  stejného jména (index `kontakty_tenant_nazev`, hláška „V Kontaktech už je kontakt …“).
- **Když to má být jinak:** `app.registr_kandidati_skupiny` vrátí všechny aktivní dodavatele firmy a stránka
  Návrhy sloučení dostane vyhledávání v Kontaktech. Pozor: podle téže nabídky se dnes pozná i to, jestli
  člověk vůbec vybírá (`app.registr_rozhoduje_clovek` — vybírá, jen když je v nabídce aspoň jeden dodavatel).
  S nabídkou všech dodavatelů by se volba bez předvybrané hodnoty objevila u každé skupiny bez jistého cíle,
  jakmile má firma v Kontaktech jakéhokoli dodavatele — i tam, kde dnes rovnou vznikne nový. Otočí se mimo
  jiné kontroly `krok116` „vybraný dodavatel mimo skupinu: jiná skupina, jiná firma i neexistující 23514, nic
  se nepřiřadí“ (její část s dodavatelem jiné skupiny), „vrácené sloučení: dodavatel, který zůstal
  v Kontaktech, z nabídky zmizí a jeho výběr 23514…“ a kontroly, které měří obsah nabídky, např. „obrácené
  pořadí: před prvním sloučením sporné, bez cíle a není z čeho vybírat…“.

## 204. Karta dodavatele mimo registr: všechny faktury s tím názvem, nebo jen nepřiřazené?

**Vzniklo:** 1. 12. 2026 (Finance Fáze 0, krok 6).

- **Teď:** karty dodavatelů (Faktury → Dodavatelé) a žebříčky dodavatelů na úvodní stránce Faktur
  a v Přehledech seskupují faktury podle dodavatele z registru, a kde ho faktura nemá, podle přesného textu
  názvu z dokladu (na kartě stojí „podle názvu z dokladu“). Karta dodavatele z registru vede na seznam jeho
  faktur. Karta jen podle textu vede na seznam VŠECH faktur s přesně tím názvem — i těch, které už patří
  dodavateli z registru a počítají se na jeho kartě. Počet v seznamu proto může být vyšší než na kartě. Odkaz
  skládá funkce `odkazNaFakturyDodavatele`. V kódu `ROZHODNOUT` v `lib/dodavatel-registr.ts` (u
  `odkazNaFakturyDodavatele`).
- **Volím:** seznam podle textu nechat, jak fungoval před krokem 6 — ukáže všechno, co nese ten název.
- **Když to má být jinak:** má-li seznam z karty jen podle textu ukázat jen nepřiřazené faktury, přibude filtr
  `dodavatel_id is null` (seznam faktur filtruje v `pouzitFiltry` v `lib/faktury-filtry.ts`), a to jen tam,
  kde je migrace kroku 6 nasazená — dřív sloupec `dodavatel_id` (odkaz faktury do registru) neexistuje. Dnes
  node test (automatický test kódu aplikace) hlídá jen tvar odkazu: kontrola „odkaz karty: dodavatel
  z registru přes dodavatel_id, jinak přes text“ ve `scripts/finance-dodavatele.test.mjs`. Na nový filtr by
  bylo potřeba přidat kontrolu.

## 205. Má návrat sloučení odebrat dodavatele, kterého sloučení založilo?

**Vzniklo:** 1. 12. 2026 (Finance Fáze 0, krok 6).

- **Teď:** „Vrátit sloučení“ (`app.vratit_slouceni_dodavatelu`) vrátí faktury sloučení mezi nepřiřazené
  a smaže názvy, které sloučení přidalo. Dodavatele, kterého sloučení (tohle nebo dřívější) samo založilo,
  z Kontaktů odebere: označí ho jako smazaného (sloupec `deleted_at`, čas smazání), stejně jako tlačítko
  Smazat v Kontaktech. Udělá to jen, když na něj už nic neodkazuje (faktury, potvrzené názvy, jiné nevrácené
  sloučení, objednávky, zakázky, Jiné platby, kontaktní osoby) a je to pořád čistý dodavatel — není zároveň
  odběratel ani partner a roli dodavatele mu nikdo nevzal (podrobněji otázka 208). Jinak dodavatel zůstane;
  hláška po návratu zmíní odebrání dodavatele, jen když k němu došlo. Kontakty smazaný kontakt obnovit neumí.
  V kódu `ROZHODNOUT` v serverové akci `vratitSlouceni` v `app/[rozsah]/finance/faktury/dodavatele-akce.ts`;
  samotné odebrání je v migraci `20261210150000_registr_dodavatelu.sql` (`app.vratit_slouceni_dodavatelu`).
- **Volím:** odebrat — označit jako smazaného, záznam v databázi zůstane. Návrat vrací stav před sloučením co
  nejpřesněji (faktury i názvy) a dodavatel, kterého sloučení samo založilo a na kterého nic jiného
  neodkazuje, k tomu stavu nepatřil.
- **Když to má být jinak:** má-li dodavatel po návratu v Kontaktech zůstat vždy, vypustí se
  v `app.vratit_slouceni_dodavatelu` blok s `deleted_at`. Pozor: dodavatel, který po návratu zůstane bez IČO
  skupiny v Kontaktech, už ke skupině nepatří (otázka 203) — při novém sloučení téhož názvu ho nepůjde vybrat
  a nový dodavatel se stejným jménem neprojde, protože Kontakty nepustí dva kontakty stejného jména. Otočí se
  mimo jiné kontroly `krok116` „návrat pekárny, pivovaru a Omylu: i faktury přiřazené později; založení
  dodavatelé označeni jako smazaní…“, „návrat správou Faktur: čistý dodavatel bez odkazů se z Kontaktů odebere
  jako dřív…“, „po návratu jde znovu sloučit — nový dodavatel, všechny faktury toho názvu“ a „zastaralý výběr
  dodavatele, kterého návrat odebral: 23514…“.

## 206. Kdy dostane nový dodavatel ze sloučení IČO?

**Vzniklo:** 1. 12. 2026 (Finance Fáze 0, krok 6, oprava po 1. kole kontroly; upraveno 2. 12. po 3. kole
kontroly — přibyla podmínka, že člověk nevybíral mezi dodavateli skupiny).

- **Teď:** když potvrzení návrhu sloučení (Faktury → Dodavatelé → Návrhy sloučení dodavatelů) zakládá
  v Kontaktech nového dodavatele pro skupinu faktur podle IČO, zapíše mu IČO skupiny jen tehdy, když platí
  všechno najednou: (a) IČO není sporné (sporné = pod tímhle IČO přišly faktury s různými názvy dodavatele,
  nebo registr toho dodavatele zná pod jiným názvem); (b) člověk nevybíral mezi dodavateli, kteří ke skupině
  už patří (ke skupině nepatří žádný jiný dodavatel); (c) firma má v nastavení platné vlastní IČO
  (`tenants.ico` vyplněné a s platnou kontrolní číslicí).
  - Jinak nový dodavatel vznikne bez IČO a IČO zůstane jen v záznamu sloučení jako potvrzená dvojice název +
    IČO. Nové faktury s potvrzeným názvem a tímtéž IČO se k dodavateli přiřadí samy i bez IČO v Kontaktech
    (ne ale, když je to IČO vaší firmy). U skupiny podle názvu se IČO novému dodavateli nezapisuje nikdy.
  - Pojistka tak nezávisí na tom, jestli je IČO firmy v nastavení vyplněné: IČO firmy, které AI přečte
    z dokladu místo dodavatelova, bývá sporné (je pod ním víc různých názvů), a když IČO firmy v nastavení
    chybí, databáze ho vůbec nepozná.
  - V kódu `ROZHODNOUT` v migraci `20261210150000_registr_dodavatelu.sql` (u
    `app.potvrdit_slouceni_dodavatelu`; popsané i v hlavičce migrace, bod 7). Dnešní pravidlo hlídají
    kontroly scénáře `krok116` (databázový scénář `supabase/tests/krok116_scenar.sql`) „IČO firmy platné
    a IČO nesporné: nový dodavatel IČO dostane“ a „IČO firmy neplatné: potvrzená dvojice název a IČO přiřadí
    novou fakturu i bez IČO v Kontaktech, jiný název ne“.
- **Volím:** IČO zapsat jen při splnění všech tří podmínek. Jinak by se nový dodavatel s IČO stal jistým
  cílem celé skupiny (dodavatel s tím IČO v Kontaktech má přednost) místo těch, mezi kterými člověk volil,
  nebo by IČO firmy přečtené na dokladu (dokud IČO firmy v nastavení neplatí, databáze ho nepozná) či cizí
  IČO trvale obsadilo dodavatele — jedno IČO smí v Kontaktech mít jen jeden dodavatel.
- **Když to má být jinak:** má-li nový dodavatel dostat IČO skupiny vždy, stačí v
  `app.potvrdit_slouceni_dodavatelu` při zakládání kontaktu zapsat IČO skupiny bez podmínek (v kódu vrátit
  `v_ico`). Pak ale IČO firmy přečtené na dokladu obsadí dodavatele a stane se cílem celé skupiny. Otočí se
  kontroly `krok116` „sporné IČO: nový dodavatel vznikne bez IČO, i když firma má platné vlastní IČO…“
  (sporné IČO), „IČO firmy prázdné: nový dodavatel vznikne bez IČO, faktura u něj…“ (firma bez IČO)
  a „nový dodavatel tam, kde člověk vybíral: bez IČO skupiny, zapsáno jako oddělení…“ (skupina s volbou)
  a node kontrola (automatický test mimo databázi, který čte kód migrace a aplikace;
  `scripts/finance-dodavatele.test.mjs`) „potvrzení: nový dodavatel dostane IČO jen u nesporného IČO, bez
  volby a s platným IČO firmy“.

## 207. Kdy jde místo navrženého dodavatele založit nového?

**Vzniklo:** 1. 12. 2026 (Finance Fáze 0, krok 6, oprava po 1. kole kontroly; přepsáno 2. 12. po 3. kole
kontroly — dřív šlo navržený cíl odmítnout jen u sporného IČO).

- **Teď:** při potvrzení návrhu sloučení jde založit nového dodavatele (`p_novy`) jen tam, kde rozhoduje
  člověk (IČO je sporné, nebo ke skupině patří víc dodavatelů a žádný z nich není jistý cíl), nebo tam, kde
  ke skupině nepatří žádný dodavatel.
  - Kde IČO sporné není a skupina má jistý cíl — dodavatel s tím IČO v Kontaktech, jediný dodavatel ze všech
    platných (nevrácených) sloučení skupiny, u skupiny podle názvu dodavatel, kterému název patří —
    databáze nového dodavatele odmítne s chybou 23514 (kód „porušené pravidlo“) a hláškou, ať se stránka
    načte znovu.
  - Obrazovka Návrhů sloučení u jistého cíle volbu nového dodavatele neukazuje a posílá jen ten cíl; kde ke
    skupině nikdo nepatří, posílá „nový“. Kde člověk měl na výběr a založil nového, zapíše se sloučení jako
    oddělení (jen záznam, otázka 210).
  - V kódu `ROZHODNOUT` v migraci `20261210150000_registr_dodavatelu.sql` (u
    `app.potvrdit_slouceni_dodavatelu`).
- **Volím:** u jistého cíle nového dodavatele odmítnout. Tím se odmítne i zastaralá stránka: když mezitím
  jistý cíl vznikl (třeba jiným sloučením), stránka, která ještě nabízela nového dodavatele, ho nezaloží
  a řekne, ať se načte znovu.
- **Když to má být jinak:** má-li jít nový dodavatel založit i u jistého cíle, vypustí se to odmítnutí
  v `app.potvrdit_slouceni_dodavatelu` a obrazovka Návrhů sloučení musí i u jistého cíle ukázat volbu (dnes
  tam posílá jen cíl). Souvisí to s otázkou 206: u nesporného IČO a s platným IČO firmy by nový dodavatel
  dostal IČO skupiny. Kde cíl určuje dodavatel s tím IČO v Kontaktech, databáze by nového odmítla jako
  druhého dodavatele se stejným IČO; kde je cílem dodavatel ze sloučení, stal by se jistým cílem skupiny
  nový dodavatel s IČO. Otočí se kontroly `krok116` „nový dodavatel místo navrženého mimo sporné IČO: 23514“
  a „jistý cíl: jiný dodavatel skupiny ani nový neprojde, 23514“ a node kontroly „potvrzení: nový dodavatel
  (p_novy) se zapíše jako oddělení, jen když člověk měl na výběr; kde cíl určuje IČO nebo název, odmítne“
  a „Návrhy: bez volby skryté komu — jistý cíl (n.kontaktId), jinak nový dodavatel s povinným názvem“.

## 208. Má návrat sloučení odebrat i dodavatele, kterého Finance mezitím přejmenovala?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 6, 2. kolo kontroly).

- **Teď:** návrat sloučení (Návrhy sloučení dodavatelů, seznam potvrzených sloučení) vrátí faktury mezi
  nepřiřazené a odebere názvy, které sloučení přidalo. Dodavatele, kterého založilo sloučení (tohle nebo
  dřívější), pak z Kontaktů odebere (označí jako smazaného), jen když na něj už nic neodkazuje (faktury,
  názvy, jiné nevrácené sloučení, objednávky, zakázky, Jiné platby, kontaktní osoby) a když je to pořád čistý
  dodavatel (jen dodavatel, ne zároveň odběratel ani partner).
  - Kontakt, ze kterého Finance mezitím udělala i odběratele nebo partnera (nebo už jen odběratele), nebo
    mu vzala roli dodavatele, zůstane; hláška po návratu ohlásí odebrání dodavatele jen tam, kde k němu
    opravdu došlo. Zakázky a Jiné platby by o takový kontakt jinak přišly a Kontakty smazaný kontakt obnovit
    neumí. Návrat spouští správce Faktur (právo „Zadávat, schvalovat a mazat faktury“ za celou firmu), který
    smí v Kontaktech měnit jen čisté dodavatele; funkce návratu běží se zvýšenými právy, takže tuhle hranici
    drží sama.
  - Čistého dodavatele, kterému Finance jen změnila název nebo poznámku, ale návrat dál odebere: Kontakty
    nemají spolehlivý čas poslední úpravy (sloupec `updated_at` nehlídá žádná spoušť — automatický krok
    databáze při změně řádku). Aplikace dnes úpravu kontaktu nemá (otázka 209), databáze ji ale dovolí.
  - V kódu `ROZHODNOUT` v migraci `20261210150000_registr_dodavatelu.sql` (u
    `app.vratit_slouceni_dodavatelu`).
- **Volím:** takového dodavatele dál odebrat. Bez spolehlivého času úpravy nejde poznat, jestli na kontakt
  Finance po sloučení sáhla.
- **Když to má být jinak:** má-li zůstat každý kontakt, na který Finance po sloučení sáhla, přibude spoušť
  na `updated_at` (nastaví ho při každé změně kontaktu) a v `app.vratit_slouceni_dodavatelu` podmínka, že
  se odebírá jen kontakt neupravený od potvrzení sloučení („`updated_at <= potvrzeno_kdy`“). Přejmenování
  čistého dodavatele před návratem dnes žádná kontrola nezkouší, tu by bylo potřeba přidat. Hranici „jen
  čistý dodavatel“ hlídají kontroly `krok116` „návrat správou Faktur: čistý dodavatel bez odkazů se
  z Kontaktů odebere jako dřív…“, „návrat správou Faktur: kontakt, který je i odběratel, jen odběratel nebo
  i partner, v Kontaktech zůstane…“ a „návrat správou Faktur: kontakt, kterému Finance vzala roli
  dodavatele, v Kontaktech zůstane…“. Node kontrola „návrat odebere jen čistého dodavatele: update kontaktu
  hlídá je_dodavatel, odběratele i partnera“ čte příkaz, který kontakt odebírá, doslova: když se nová
  podmínka připíše do něj, kontrola se otočí a bude ji potřeba upravit.

## 209. Jak opravit IČO vaší firmy omylem zapsané u dodavatele?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 6, 2. kolo kontroly).

- **Teď:** Kontakty (Finance → Kontakty) umějí kontakt jen založit a smazat, úpravu kontaktu nemají. IČO
  vaší firmy omylem opsané u dodavatele (typicky z faktury, kde ho AI přečetla místo dodavatelova) proto
  v aplikaci opravit nejde.
  - Nově takové IČO zapsat nejde: databáze IČO firmy u dodavatele odmítne, ale jen když je IČO firmy
    v nastavení platné. Takový dodavatel tedy zůstává z doby, kdy IČO firmy v nastavení ještě platné nebylo,
    nebo z doby před jeho změnou. Faktury s tímto IČO se k němu samy nepřiřadí.
  - Kontakty i Návrhy sloučení dodavatelů takové dodavatele jen vyjmenují s upozorněním, že mají
    v Kontaktech IČO vaší firmy (nejspíš omylem opsané z faktury), a s větou „Opravit IČO u kontaktu tady
    zatím nejde.“ Bez platného IČO firmy Kontakty upozorní u formuláře nového kontaktu, že IČO firmy
    u dodavatele nepoznají.
  - Databáze úpravu kontaktu dovolí (správě Financí s právem „Zadávat faktury a náklady“, u čistých
    dodavatelů i správci Faktur), chybí jen formulář v aplikaci.
  - V kódu `ROZHODNOUT` ve stránce `app/[rozsah]/finance/kontakty/page.tsx`; seznam a texty upozornění jsou
    v `lib/dodavatel-registr.ts` (`dodavateleSIcemFirmy`, `upozorneniDodavateluSIcemFirmy`). Případ ukazuje
    kontrola `krok116` „IČO firmy změněné na IČO dodavatele: jeho název s tím IČO nic nepřiřadí“.
- **Volím:** v kroku 6 úpravu kontaktu nepřidávat a takové dodavatele jen vyjmenovat.
- **Když to má být jinak:** přidat do Kontaktů (`app/[rozsah]/finance/kontakty/page.tsx`) formulář úpravy
  kontaktu, aspoň IČO. Větu „Opravit IČO u kontaktu tady zatím nejde.“ v `upozorneniDodavateluSIcemFirmy`
  pak bude potřeba změnit. Žádná kontrola se neotočí: node kontroly „upozornění na dodavatele s IČO firmy:
  nikdo = nic, jeden a víc skloňované…“, „Kontakty: bez platného IČO firmy upozorní u formuláře nového
  kontaktu, s ním vyjmenuje dodavatele s IČO firmy — až po ověření přístupu“ a „Návrhy: upozornění na
  dodavatele s IČO vaší firmy (dodavateleSIcemFirmy)“ hlídají jen upozornění, ne to, že oprava chybí.

## 210. Určuje oddělení (nový dodavatel místo nabízených) cíl skupiny?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 6, 2. kolo kontroly); týž den přepsáno po 3. kole kontroly.
Původní znění (obrazovka neumí ručně vybrat jiného dodavatele ze sloučení téže skupiny) už neplatí — kde
rozhoduje člověk, vybírá teď ze všech dodavatelů skupiny.

- **Teď:** když člověk u skupiny faktur měl na výběr dodavatele, kteří ke skupině už patřili, a místo nich
  založil nového, zapíše se sloučení jako oddělení (sloupec `oddeleno` v tabulce sloučení
  `dodavatel_slouceni`). Je to jen záznam „člověk měl na výběr a založil nového“ — v seznamu potvrzených
  sloučení u něj stojí „nový dodavatel místo nabízených“. Cíl skupiny ani nabídku dodavatelů neurčuje:
  - u skupiny podle IČO je jistý cíl dodavatel s tím IČO v Kontaktech; když takový není, je cílem ze
    sloučení dodavatel jen tehdy, když je jediný ve VŠECH platných (nevrácených) sloučeních skupiny,
    oddělených i neoddělených (`app.registr_cil_skupiny`);
  - jinak cíl není a člověk vybírá rovnocenně mezi všemi dodavateli skupiny, i oddělenými, nebo založí
    nového (`app.registr_kandidati_skupiny`).
  - V kódu `ROZHODNOUT` v migraci `20261210150000_registr_dodavatelu.sql` (u tabulky `dodavatel_slouceni`).
- **Volím:** oddělení nic neurčuje. Kdyby určovalo, záleželo by na pořadí sloučení: omylem přečtený cizí
  název sloučený jako první by zůstal cílem skupiny a hlavní dodavatel (třeba MAKRO) založený místo něj by
  nešel vybrat.
- **Když to má být jinak:** do druhé větve `app.registr_cil_skupiny` (cíl ze sloučení) nebo do
  `app.registr_kandidati_skupiny` (nabídka) se přidá podmínka „jen neoddělená sloučení“
  (`and not s.oddeleno`). Tím se ale vrátí nález 1 ze 3. kola kontroly — právě ta závislost na pořadí
  sloučení. Podle varianty se otočí node kontrola „cíl skupiny IČO: jediný dodavatel ze VŠECH platných
  sloučení (i oddělených), dva = cíl není — pořadí sloučení nerozhoduje“, nebo „dodavatelé skupiny
  (registr_kandidati_skupiny): aktivní dodavatelé firmy…“. V obou variantách se otočí kontroly `krok116`
  „po oddělení omylem přečteného názvu: cíl neurčuje pořadí sloučení, na výběr oba dodavatelé…“, „třetí
  název pod IČO po oddělení druhého: sporné a bez cíle…“ a „obrácené pořadí: zbylé zápisy bez cíle, na
  výběr hlavní i omyl rovnocenně…“; u nabídky navíc „obrácené pořadí: zbylé zápisy jdou k hlavnímu
  dodavateli vybranému z nabídky“.

## 211. Předvybrat u sporného IČO jediného dodavatele skupiny?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 6, 3. kolo kontroly).

- **Teď:** u sporného IČO se v Návrzích sloučení nic nepředvybírá ani tam, kde ke skupině patří jediný
  dodavatel (typicky MAKRO pod IČO, pod kterým přišel i jiný název). Obrazovka ukáže rovnocenné přepínače
  „K dodavateli „MAKRO““ a „K novému dodavateli“ bez výchozí hodnoty a jedno tlačítko „Přiřadit vybranému
  dodavateli“; Enter v poli nic neodešle. Člověk musí přepínač vybrat, jinak databáze potvrzení odmítne
  (chyba 23514). Rozhoduje o tom jedna funkce pro návrhy i potvrzení, `app.registr_rozhoduje_clovek`:
  člověk rozhoduje, když ke skupině patří aspoň jeden dodavatel a zároveň platí jedno z dvojího — IČO je
  sporné, nebo skupina nemá jistý cíl. V kódu `ROZHODNOUT` v migraci
  `20261210150000_registr_dodavatelu.sql` (u `app.registr_rozhoduje_clovek`).
- **Volím:** nepředvybírat. Sporné IČO znamená, že pod ním může být cizí dodavatel. Předvybraný jediný
  dodavatel by omyl jedním kliknutím sloučil k němu — na to upozornilo 2. i 3. kolo kontroly.
- **Když to má být jinak:** v `app.registr_rozhoduje_clovek` se část „IČO je sporné, nebo není jistý cíl“
  změní na „IČO je sporné a dodavatelů skupiny je víc než jeden, nebo není jistý cíl“ (v kódu
  `(p_sporne and cardinality(p_kandidati) > 1) or p_cil is null`). Podmínka, že ke skupině patří aspoň jeden
  dodavatel, má zůstat — bez ní by volbu dostaly i skupiny, ke kterým nepatří nikdo.
  - Obrazovka pak u jediného dodavatele ukáže jedno tlačítko jako u jistého cíle (dnes „Přiřadit vybrané
    k „MAKRO““). Má-li vedle zůstat volba nového dodavatele, musí se upravit i obrazovka a odmítnutí nového
    dodavatele u jistého cíle (otázka 207) — jinak ho databáze odmítne a otočí se i kontroly `krok116`, kde
    člověk u sporného IČO s jediným dodavatelem zakládá nového: „sporné IČO: druhý název jde do nového
    dodavatele místo navrženého, oba bez IČO“ a „obrácené pořadí: hlavní dodavatel založený místo omylu,
    zapsáno jako oddělení, bez IČO“.
  - Otočí se node kontrola „rozhoduje člověk: aspoň jeden dodavatel skupiny a sporné IČO nebo žádný jistý
    cíl — JEDNA definice pro návrhy i potvrzení“ a kontroly `krok116` „sporné IČO s jediným dodavatelem
    skupiny: rozhoduje člověk, MAKRO se nepředvybírá…“, „druhý název pod IČO: rozhoduje člověk…“, „sporné
    IČO bez výběru dodavatele: 23514 a nic se nepřiřadí“, „jiný název pod IČO dodavatele, kterého registr
    zná pod jeho názvem: sporné s cílem, nic samo…“, „obrácené pořadí: po sloučení omylu je jeho dodavatel
    v nabídce, ale nic předvybrané…“, „obrácené pořadí bez výběru: 23514, hlavní zápisy se k omylu samy
    nepřiřadí“ a „zastaralý výběr dodavatele, kterého návrat odebral: 23514…“.

## 220. Vrátit zaplacenou fakturu pod starou předponou bez platby po „Není duplicita“ jako zaplacenou?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; 8. 12. doplněno po sloučení s krokem 4 — vrácení
schváleného stavu teď řídí právo schvalovat, dřív to šlo jen majiteli).

- **Teď:** faktura se starou předponou „Duplicitní - zkontrolovat (Uhrazeno)“ nebo „Duplicitní - zkontrolovat
  (Částečně uhrazeno)“, která nemá potvrzené párování s platbou ani nezrušenou ruční úhradu, se po „Není
  duplicita“ (Faktury → Možné duplicity) vrátí jako „Ke kontrole úhrady“, ne jako zaplacená.
  - Vrátit fakturu do „Ke kontrole úhrady“ znamená ji schválit. Po sloučení s krokem 4 (větev `finance-faze0`)
    o tom rozhoduje `app.smi_schvalit` na částku a měnu faktury, bez pobočky: majitel vždy, jinak jen ten, kdo
    má právo „Schvalovat nákupy a platby“ a faktura je v jeho limitu. Limit platí jen pro Kč, takže fakturu
    v jiné měně i fakturu s nepřečtenou částkou (0 Kč) vrátí jen schvalovatel bez limitu; kdo schvaluje jen
    na vybraných pobočkách, schválený stav nevrátí (faktura pobočku nemá). Kdo schválit nesmí (třeba správce
    Faktur bez práva schvalovat nebo schvalovatel s limitem nižším, než je částka faktury), tomu faktura
    skončí „Ke schválení“. Před sloučením to šlo jen majiteli.
  - Stejně, jen bez pravidla schválení (kdo rozhoduje, neřeší), počítá suchý běh převodu starých předpon
    (dotaz jen na čtení, nic nezapisuje; `docs/hlaseni/krok7-duplicity-suchy-beh.sql`, kategorie „… stav Ke
    kontrole úhrady (zaplaceno bez platby, otázka 220)“).
  - V kódu `ROZHODNOUT (otázka 220)` v migraci `20261210160000_duplicity_rozhodnuti.sql` (u
    `app.rozhodnout_duplicitu_faktury`). Hlídá to kontrola scénáře `krok117` (databázový scénář
    `supabase/tests/krok117_scenar.sql`) „„Uhrazeno" pod předponou bez platby: „Ke kontrole úhrady" (otázka
    220)…“ (rozhoduje majitelka). Pravidlo schválení po sloučení měří kontroly `krok117` „správce bez práva
    schvalovat (faktury.manage bez finance.approve), totéž: „Ke schválení"…“, „schvalovatel bez limitu, který
    není majitel (finance.approve): vrátí se „Ke kontrole úhrady"…“ a „schvalovatel s limitem 100 Kč, faktura
    za 300 Kč: „Ke schválení"…“ — na předponě nad „Ke kontrole úhrady“, ve stejné větvi kódu (faktura bez
    plateb).
- **Volím:** „Ke kontrole úhrady“. Zaplacenou fakturu dělá od kroku 2 jen platba (spárovaná platba nebo
  ruční úhrada s důvodem).
- **Když to má být jinak:** v `app.rozhodnout_duplicitu_faktury` vracet stav zpod předpony beze změny, tedy
  i „Uhrazeno“. Faktura by pak byla zaplacená bez záznamu platby. Databáze by to nezastavila: spoušť
  (automatický krok databáze při změně řádku) `app.faktury_hlida_uhradu` z kroku 2, která „Uhrazeno“ bez
  platby nepustí, hlídá jen přímé zápisy přihlášeného, ne funkci rozhodnutí. Stejně by se musel upravit
  i suchý běh. Otočí se kontrola `krok117` „„Uhrazeno" pod předponou bez platby: „Ke kontrole úhrady"
  (otázka 220)…“.

## 221. Platí pravidlo schválení i pro fakturu s platbou pod starou předponou?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; sloučení s krokem 4 8. 12. na tom nic nezměnilo).

- **Teď:** řádek se starou předponou, pod kterou je schválený nebo zaplacený stav („Ke kontrole úhrady“,
  „Neuhrazeno“, „Uhrazeno“, „Částečně uhrazeno“), a který má potvrzené párování s platbou nebo nezrušenou
  ruční úhradu, dostane po „Není duplicita“ stav podle plateb: nejdřív „Ke kontrole úhrady“ a hned potom
  přepočet podle plateb z kroku 2 (`app.prepocitat_stav_faktury`), třeba „Částečně uhrazeno“.
  - Pravidlo schválení se u něj nepoužije, ani po sloučení s krokem 4: `app.smi_schvalit` se ptá jen u faktury
    bez plateb (otázka 220). Stav podle plateb tak dostane i správce Faktur bez práva schvalovat.
  - V kódu `ROZHODNOUT (otázka 221)` v migraci `20261210160000_duplicity_rozhodnuti.sql` (u
    `app.rozhodnout_duplicitu_faktury`). Hlídá to kontrola `krok117` „s potvrzeným párováním (i správce bez
    schválení): stav podle plateb…“.
- **Volím:** potvrzená platba (párování nebo ruční úhrada zapsané dřív, než o duplicitě kdo rozhodl) se bere
  jako schválení.
- **Když to má být jinak:** v `app.rozhodnout_duplicitu_faktury` dát kontrolu práva schvalovat
  (`app.smi_schvalit`) před větev s platbami. Kdo schválit nesmí, tomu by faktura i se spárovanou platbou
  zůstala „Ke schválení“ (přepočet podle plateb neschválený stav nepřepne, `app.faktura_stav_podle_plateb`)
  a čekala by ve frontě Ke schválení. Otočí se kontrola `krok117` „s potvrzeným párováním (i správce bez
  schválení): stav podle plateb…“.

## 222. Převést staré předpony a označit staré kopie stejného souboru, nebo je nechat, jak jsou?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7).

- **Teď:** migrace kroku 7 existující faktury nepřepisuje:
  - Faktury se starou předponou „Duplicitní - zkontrolovat (…)“ ji mají dál. Appka i databáze je berou stejně
    jako příznak možné duplicity (jedna definice: `app.faktura_duplicita`, v appce `stavDuplicity`
    v `lib/faktury-types.ts`), takže součty sedí i bez převodu a v Možných duplicitách se o nich dá
    rozhodnout.
  - Staré kopie stejného souboru, které stará spoušť neoznačila (faktura bez čísla, jinak zapsaný dodavatel),
    zůstávají neoznačené jako běžné faktury — audit Fáze 0 jich našel 28. Nové pravidlo pozná stejný soubor
    jen u nově vložené faktury (od kroku 8 i u faktury, u které někdo potvrdí návrh nového přečtení,
    `app.potvrdit_navrh_precteni`). Ručně je jako duplicitu označit nejde: `app.rozhodnout_duplicitu_faktury`
    fakturu, která označená není, odmítne, a předponu „Duplicitní…“ přihlášený sám nezapíše (otázka 238;
    kontrola `krok117` „faktura, která duplicitou není a nikdo o ní nerozhodl: 23514…“).
  - Co by převod udělal, ukáže suchý běh (jen čtení, nic nezapisuje) v
    `docs/hlaseni/krok7-duplicity-suchy-beh.sql` s návodem v `docs/hlaseni/krok7-duplicity-suchy-beh.md`: blok
    `@predpony` (staré předpony) a blok `@stejny_soubor_bez_oznaceni` (neoznačené kopie stejného souboru).
    Pouští se až po nasazení migrace (volá její funkce, dřív ani nejde); na ostrá data ho zatím nikdo
    nepouštěl. Že nic nezapíše, hlídá kontrola `krok117` „suchý běh převodu předpon proběhl a public.faktury
    nezměnil…“.
  - V kódu `ROZHODNOUT (otázka 222)` v hlavičce migrace `20261210160000_duplicity_rozhodnuti.sql` (oddíl „CO
    SE SCHVÁLNĚ NEDĚLÁ“); číslo stojí i v suchém běhu.
- **Volím:** nic nepřepisovat. Ostrá data se v tomhle kroku nemění; jestli a kdy převádět, rozhodne Šéfík po
  suchém běhu.
- **Když to má být jinak:** samostatná migrace podle výsledku suchého běhu (ne úprava kroku 7). Staré předpony
  by převedla na příznak „možná“ s odkazem na originál a se stavem zpod předpony (zaplacené bez platby do „Ke
  kontrole úhrady“, otázka 220; řádky s platbou zůstanou „Uhrazeno“), s auditem. Nečitelné předpony (třeba
  jen „Duplicitní“) a řádky, o kterých už někdo rozhodl „je“, by nechala. Kopie stejného souboru by označila
  jako možné duplicity (originálem by byla nejdřív vložená, jak ukazuje sloupec `byl_by_original`). Nic by
  se nemazalo. Kontroly scénářů se neotočí — kontrola suchého běhu hlídá jen to, že suchý běh nic
  nezapisuje; nová migrace by potřebovala vlastní scénář. Upravit by se ale musela zkouška 11 (migrace
  nanečisto na kopii ostrých dat, `docs/hlaseni/finance-faze0-zkouska-11.md` ve větvi `finance-faze0`): ta
  u kroku 7 počítá s tím, že se staré řádky s předponou nepřepisují (otázka 222), a otisk faktur před
  migracemi a po nich musí vyjít stejně. Převod by stav a příznak starých řádků změnil.

## 223. Jsou dvě faktury bez data vystavení „stejné datum“?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; 7. 12. v kroku 8 se hledání beze změny přestěhovalo do
nové funkce).

- **Teď:** pravidlo pro nové faktury hledá duplicitu podle údajů: stejný dodavatel, číslo faktury, částka,
  měna a datum vystavení. Když datum vystavení chybí oběma fakturám, bere se to jako stejné datum a nová
  faktura je možná duplicita. Když chybí jen jedné z nich, podle údajů duplicitou není (zbývá shoda souboru).
  - Hledání je od kroku 8 ve funkci `app.faktura_najit_original` (migrace
    `20261210170000_precteni_znovu.sql`). Volá ji spoušť `app.faktury_oznacit_duplicitu` při vložení faktury
    a funkce `app.potvrdit_navrh_precteni` při potvrzení návrhu nového přečtení. V kroku 7 bylo hledání přímo
    ve spoušti (migrace `20261210160000_duplicity_rozhodnuti.sql`).
  - Jinde se chybějící datum bere volněji: když se u „Je duplicita“ a při mazání hlídá, že jeden doklad téže
    faktury musí zůstat (`app.faktura_doklady_skupiny`), datum chybějící jen na jedné straně se bere jako
    stejné. Tahle otázka se toho netýká.
  - Značka `ROZHODNOUT` s tímto číslem v kódu není. Číslo nese kontrola `krok117` „obě bez data vystavení,
    jinak stejné: možná duplicita (otázka 223)…“.
- **Volím:** chybějící datum u obou brát jako shodu. Jinak by faktura bez data podle údajů duplicitou nebyla
  nikdy a zachytil by ji jen stejný soubor. O možné duplicitě pak rozhodne člověk v Možných duplicitách.
- **Když to má být jinak:** v `app.faktura_najit_original` porovnávat datum jen tam, kde ho mají obě faktury
  (v kódu `=` místo `is not distinct from`); pro jednotnost totéž v `app.rozhodnout_duplicitu_faktury`, kde
  se při „Je duplicita“ hledá originál a určuje, jestli se s ním shoduje v údajích. Otočí se kontrola
  `krok117` „obě bez data vystavení, jinak stejné: možná duplicita (otázka 223)…“.

## 224. Smí se obyčejná faktura dál mazat?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7).

- **Teď:** fakturu jde dál natvrdo smazat (Seznam faktur → Smazat, ve frontě Ke schválení „✕ Není to
  faktura“, otázka 225), když platí všechno:
  - není duplicita ani možná duplicita (ani se starou předponou);
  - není originál evidovaných (možných) duplicit;
  - není poslední doklad téže faktury vedle samých potvrzených duplicit;
  - nemá párování s platbou ani ruční úhradu (ani zrušené) — takovou fakturu nesmaže cizí klíč (vazba
    v databázi, která nedovolí smazat řádek, na který jiný řádek odkazuje). Mazání nebrání jen automatické
    návrhy párování, které nikdo nepotvrdil; ty při smazání odstraní spoušť kroku 2
    `app.faktury_smazat_navrhy`.
  - První tři podmínky hlídá u přihlášeného spoušť `app.faktury_duplicita_mazani` (s pomocí
    `app.faktura_je_original_duplicit`) v migraci `20261210160000_duplicity_rozhodnuti.sql`. Služba
    (serverová úloha se zvýšenými právy, třeba převod ze staré databáze) maže bez téhle kontroly. Appka
    (možnou) duplicitu odmítne už před smazáním (`smazatFakturu` a `odmitnoutFakturu` v
    `app/[rozsah]/finance/faktury/akce.ts`) a v Seznamu u ní místo Smazat ukáže „Rozhodnout o duplicitě“
    (u duplicity v archivu „V archivu — o duplicitě rozhodnete po Obnovit“).
  - Značka `ROZHODNOUT` s tímto číslem v kódu není. Číslo nese kontrola `krok117` „běžnou fakturu bez duplicit
    a plateb smazat jde dál (otázka 224)…“.
- **Volím:** mazání obyčejné faktury nechat, jak bylo. Krok 7 zakazuje jen smazání, po kterém by zmizela
  (možná) duplicita, o které má rozhodnout člověk, nebo doklad, na kterém závazek visí.
- **Když to má být jinak:** spoušť `app.faktury_duplicita_mazani` odmítne každé mazání přihlášeného a zbude
  jen archivace (a „Není faktura – odmítnout a zapamatovat“, otázka 226). Tlačítka Smazat a „✕ Není to
  faktura“ by pak skončila chybou, takže je bude potřeba přepsat (otázka 225). Otočí se kontroly `krok117`
  „běžnou fakturu bez duplicit a plateb smazat jde dál (otázka 224)…“ a „nic jiného nezmizelo: počet faktur
  firmy A = před rozhodnutími + 11 nových − 1 smazaná…“; po přepsání tlačítek i node kontroly (automatické
  testy mimo databázi, které čtou kód aplikace; `scripts/finance-duplicity.test.mjs`) „smazatFakturu:
  (možnou) duplicitu odmítne dřív, než zavolá .delete()“ a „odmitnoutFakturu: (možnou) duplicitu odmítne
  dřív, než zavolá .delete()“.

## 225. Má „✕ Není to faktura“ ve frontě Ke schválení doklad mazat?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7).

- **Teď:** ve frontě Ke schválení (`app/[rozsah]/finance/faktury/schvaleni/page.tsx`) tlačítko „✕ Není to
  faktura“ doklad natvrdo smaže (akce `odmitnoutFakturu` v `app/[rozsah]/finance/faktury/akce.ts`). Nic se
  nezapamatuje (AI se z dokladu nepoučí) a v archivu nezůstane.
  - (Možnou) duplicitu nesmaže: appka ji odmítne s hláškou a databáze taky (otázka 224). Ve frontě (možné)
    duplicity stejně nejsou (otázka 227). Doklad s párováním s platbou nebo ruční úhradou (i zrušenými)
    nesmaže cizí klíč; appka pak napíše, ať ho archivujete.
  - Vedle je „Není faktura – odmítnout a zapamatovat“ (otázka 226), které nic nemaže.
  - Značka `ROZHODNOUT` s tímto číslem v kódu není; chování popisuje komentář u `odmitnoutFakturu`.
- **Volím:** nechat ho mazat jako dřív. Krok 7 změnil jen „odmítnout a zapamatovat“ (dřív doklad smazalo
  a hromadně vyřadilo i ostatní doklady téhož dodavatele nebo odesílatele) a zakázal smazat duplicitu.
  Doklad, který duplicitou není, smazat jde (otázka 224).
- **Když to má být jinak:** přepsat `odmitnoutFakturu` na stav „Odmítnuto“ + archiv, stejně jako
  „odmítnout a zapamatovat“ (`odmitnoutAZapamatovat`), jen bez zapamatování pro AI. Doklad by pak zůstal
  v archivu. Fakturu s platbou by pak odmítla spoušť `app.faktury_hlida_uhradu` (změnu stavu faktury
  s platbou nepustí), stejně jako dnes u „odmítnout a zapamatovat“. Otočí se node kontrola
  (`scripts/finance-duplicity.test.mjs`) „odmitnoutFakturu: (možnou) duplicitu odmítne dřív, než zavolá
  .delete()“.

## 226. Má „Není faktura – odmítnout a zapamatovat“ doklad schovat do archivu?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7).

- **Teď:** „Není faktura – odmítnout a zapamatovat“ (ve frontě Ke schválení; v Seznamu faktur v nabídce
  řádku jako „Není faktura“, jen u faktury mimo archiv, která není odmítnutá ani duplicitou) odmítne jen
  vybraný doklad: stav „Odmítnuto“, archiv a poznámka „Odmítnuto ručně — není to faktura.“ Nic se nemaže
  a ostatní doklady téhož dodavatele zůstávají, jak jsou (dřív se doklad smazal a hromadně se vyřadily
  i ostatní doklady dodavatele nebo odesílatele).
  - Úryvek textu dokladu se zapamatuje (tabulka `faktury_vzory_odmitnuti`), aby AI příště podobný dokument
    poznala podle obsahu. Jen když doklad přečtený text má; když se zápis nepovede, odmítnutí to nezastaví.
    Totéž dělá ve frontě „Dodavatel neplatný – odmítnout a zapamatovat“, s poznámkou „Odmítnuto ručně —
    neplatný dodavatel.“
  - (Možnou) duplicitu appka neodmítne (rozhoduje se o ní v Možných duplicitách); fakturu s platbou nebo
    ruční úhradou a fakturu ve stavu „Uhrazeno“ nebo „Částečně uhrazeno“ odmítne databáze (spoušť
    `app.faktury_hlida_uhradu`, krok 2). Z archivu jde doklad obnovit (Seznam faktur → Obnovit).
  - Značka `ROZHODNOUT` s tímto číslem v kódu není; chování popisuje komentář u `odmitnoutAZapamatovat`
    v `app/[rozsah]/finance/faktury/akce.ts` a věta pod tlačítky ve frontě („… odmítne jen tenhle dokument
    (zůstane v archivu) …“).
- **Volím:** odmítnutý doklad do archivu — nic se nemaže a v běžném Seznamu faktur nezůstává.
- **Když to má být jinak:** v `odmitnoutAZapamatovat` vynechat archiv; doklad zůstane v Seznamu se stavem
  „Odmítnuto“. Změní se i věta pod tlačítky ve frontě a popisek tlačítka „Není faktura“ v Seznamu („do
  archivu, nic se nemaže“). Otočí se node kontrola „odmitnoutAZapamatovat: jen vybraný doklad — update stav
  Odmítnuto + archiv s .eq('id', id) a kontrolou změněných řádků“.

## 227. Má možná duplicita ve stavu „Ke schválení“ čekat mimo frontu Ke schválení?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; stav po sloučení s krokem 4 doplněn 8. 12.).

- **Teď:** dokument ve stavu „Ke schválení“, který je označený jako možná duplicita (příznak, nebo stará
  předpona „Duplicitní - zkontrolovat (Ke schválení)“), ve frontě Ke schválení není, dokud o něm někdo
  nerozhodne ve Fakturách → Možné duplicity.
  - Na stránce fronty je nad seznamem věta s počtem takových dokumentů a odkazem „Možné duplicity →“.
    Započítávají se do ní i potvrzené duplicity („Je duplicita“) ve stavu „Ke schválení“ — ty se do fronty
    vrátí, jen když se rozhodnutí změní na „Přece jen není duplicita“.
  - Po „Není duplicita“ se dokument vrátí do fronty, když je jeho stav (i uvnitř staré předpony) „Ke
    schválení“. Hlídá to kontrola databázového scénáře `supabase/tests/krok117_scenar.sql` (dál jen
    `krok117`) „P7 („Ke schválení") je zpátky ve frontě ke schválení: stav, bez příznaku a předpony“.
  - Po sloučení s krokem 4 (větev `finance-faze0`, 8. 12.) skončí ve frontě i dokument, který byl pod starou
    předponou schválený nebo zaplacený a nemá platbu, když „Není duplicita“ zvolí někdo, kdo ho na jeho
    částku schválit nesmí. Rozhoduje o tom `app.smi_schvalit` uvnitř `app.rozhodnout_duplicitu_faktury`:
    majitel vždy, jinak právo „Schvalovat nákupy a platby“ a limit; nepřečtenou částku 0 jen schvalovatel
    bez limitu. Do sloučení dostal schválený stav zpět jen majitel. Teď ho dostane i schvalovatel bez limitu,
    který majitelem není, a jeho dokument do fronty nejde. Správce Faktur bez práva schvalovat
    a schvalovatel s limitem nižším, než je částka faktury, pošlou dokument do „Ke schválení“. Stejně
    dopadne schvalovatel s limitem u faktury v cizí měně (limit platí jen pro koruny) a schvalovatel jen na
    vybraných pobočkách (faktura pobočku nemá). Měří to kontroly `krok117` ve větvi `finance-faze0`
    „správce bez práva schvalovat (faktury.manage bez finance.approve), totéž: „Ke schválení"…“,
    „schvalovatel bez limitu, který není majitel (finance.approve): vrátí se „Ke kontrole úhrady"…“
    a „schvalovatel s limitem 100 Kč, faktura za 300 Kč: „Ke schválení"…“.
  - Fronta i počet u položky Ke schválení v menu jdou přes `doFrontyKeSchvaleni`, Přehled Faktur přes
    stejné pravidlo `jeVeFronteKeSchvaleni`, věta s počtem přes `FILTR_KE_SCHVALENI_V_DUPLICITACH` — vše
    v `lib/faktury-types.ts`. Stránka fronty je `app/[rozsah]/finance/faktury/schvaleni/page.tsx`. Značka
    `ROZHODNOUT` s tímto číslem v kódu není, rozhodnutí popisuje komentář v hlavičce té stránky.
- **Volím:** frontu bez (možných) duplicit. O dokumentu se nejdřív rozhodne, jestli je to duplicita, a teprve
  potom se schvaluje. Tlačítka fronty „✕ Není to faktura“, „Není faktura – odmítnout a zapamatovat“
  a „Dodavatel neplatný – odmítnout a zapamatovat“ by u duplicity stejně neprošla — appka duplicitu nemaže
  ani neodmítá (`app/[rozsah]/finance/faktury/akce.ts`).
- **Když to má být jinak:** nechat ji ve frontě se štítkem „Možná duplicita“. Změní se `doFrontyKeSchvaleni`
  a `jeVeFronteKeSchvaleni` v `lib/faktury-types.ts` (a s nimi i počet u položky Ke schválení v menu)
  a stránka fronty musí u duplicity místo tlačítek odmítnutí ukázat odkaz na rozhodnutí. Otočí se node
  kontrola (automatický test mimo databázi, který čte kód aplikace; `scripts/finance-duplicity.test.mjs`)
  „fronta Ke schválení: běžný dokument ano; příznak, předpona, „je", archiv ne; „není" ano“.

## 228. Mají mít Možné duplicity vlastní položku v menu Faktur?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7).

- **Teď:** obrazovka Faktury → Možné duplicity (`app/[rozsah]/finance/faktury/duplicity/page.tsx`) v menu
  Faktur není. Vede na ni:
  - karta „… čeká na rozhodnutí“ s odkazem „Rozhodnout →“ na Přehledu Faktur (ukáže se, jen když nějaká
    možná duplicita čeká) a karta Možné duplicity ve Fakturách → Přehledy;
  - štítek „Možná duplicita“ v Seznamu faktur a v nabídce řádku „Rozhodnout o duplicitě“ (u archivované
    faktury bez odkazu — rozhoduje se o ní až po Obnovit);
  - věta „navíc možné duplicity …“ s odkazem „Možné duplicity“ v Kalendáři splatností a v Upomínkách a věta
    s počtem ve frontě Ke schválení (otázka 227);
  - položka „… čeká na rozhodnutí“ v Pozornosti na Finance → Přehled (`lib/finance-pozornost.ts`).
  - Značka `ROZHODNOUT` s tímto číslem v kódu není; popisuje to komentář v hlavičce stránky Možných duplicit.
- **Volím:** menu nechat, jak je. Pořadí položek přebírá z původní samostatné appky faktury-app
  (`lib/faktury-navigace.ts`) a krok 7 ho neměnil. Na Možné duplicity se dá dostat odevšad, kde se možná
  duplicita ukáže.
- **Když to má být jinak:** přidat položku do seznamu `POLOZKY` v `lib/faktury-navigace.ts`. Vlastní ikona
  potřebuje i tvar v `TVARY` v `app/[rozsah]/finance/faktury/navigace.tsx`, počítadlo u položky nový druh
  počítadla v `lib/faktury-navigace.ts` a nový dotaz v `app/[rozsah]/finance/faktury/layout.tsx`. Otočí se
  kontrola `scripts/faktury-navigace.test.mjs` „sedm položek v pořadí“; když se položka nepřidá do
  `MIMO_MOBIL`, objeví se i ve spodní liště na mobilu a otočí se i „mobil = přesně čtveřice z MOB_NAV“.

## 229. Může být faktura s nepřečtenou částkou (0 Kč) duplicitou podle údajů?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; 7. 12. v kroku 8 se hledání beze změny přestěhovalo do
nové funkce).

- **Teď:** pravidlo pro nové faktury hledá duplicitu dvěma cestami: stejný soubor (otisk přílohy), nebo stejné
  údaje (dodavatel, číslo faktury, částka, měna a datum vystavení). Když AI částku nepřečetla a faktura má
  0 Kč, podle údajů se duplicita nehledá vůbec — možnou duplicitou ji udělá jen stejný soubor.
  - Doklad s nulou a doklad s přečtenou částkou se podle údajů nespojí tak jako tak (částky se liší);
    podmínka rozhoduje u dvou dokladů s nulou.
  - Pravidlo zavedla migrace `20261210160000_duplicity_rozhodnuti.sql` ve spoušti (kód, který databáze
    pustí sama při zápisu faktury) `app.faktury_oznacit_duplicitu`; popis je v hlavičce migrace, bod 3.
    Krok 8 (`20261210170000_precteni_znovu.sql`) přesunul hledání do `app.faktura_najit_original`, takže
    podmínka na nulu je teď tam. Značka `ROZHODNOUT` s tímto číslem v kódu není.
  - Hlídají to kontroly databázového scénáře `krok117` (`supabase/tests/krok117_scenar.sql`) „nepřečtená
    částka (0) se stejným číslem: podle údajů duplicita není…“ a „… nepřečtená částka 0 (podle údajů se
    nehledá): jen zámek na soubor…“.
- **Volím:** nulu nebrat jako částku. Nula znamená, že se částka nepřečetla, a porovnávaly by se jen
  dodavatel, číslo a datum. Stejné číslo s jinou částkou ale pravidlo schválně za duplicitu nebere (může to
  být dobropis).
- **Co zůstává:** když nové přečtení (krok 8) u dokladu ve frontě ke kontrole částku doplní a člověk návrh
  potvrdí (`app.potvrdit_navrh_precteni`), duplicita se hledá znovu tímtéž pravidlem (soubor i údaje), už
  s přečtenou částkou.
- **Když to má být jinak:** odstranit podmínku na nulu (`coalesce(p_castka, 0) <> 0`, je tam dvakrát: zámek
  na číslo faktury a hledání podle údajů) v `app.faktura_najit_original`. Dva doklady s nulou od téhož
  dodavatele se stejným číslem a datem pak budou možná duplicita. Otočí se obě jmenované kontroly `krok117`.

## 230. Smí se smazat originál, ke kterému je evidovaná duplicita?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; 3. 12. po 2. kole kontroly k tomu přibyla ochrana
posledního dokladu).

- **Teď:** originál, na který odkazuje kopie označená jako možná duplicita nebo potvrzená duplicita („je“),
  přihlášený člověk nesmaže — v appce ani přímým voláním databáze.
  - Databáze smazání odmítne chybou 42501 (kód „chybí oprávnění“) s hláškou „K faktuře jsou evidované
    duplicity — smazat ji nejde, zbyly by po ní jen ony…“.
  - Ochrana trvá i po „Je duplicita“ u kopie. Uvolní ji až „Není duplicita“ u všech kopií, které na originál
    odkazují.
  - Stejně se nedá smazat poslední doklad faktury, vedle kterého zbyly jen potvrzené duplicity (otázka 231).
    Smazat originál umí jen převod ze staré databáze (otázka 236).
  - V kódu je to druhá kontrola spouště `app.faktury_duplicita_mazani`, která se ptá funkce
    `app.faktura_je_original_duplicit` (migrace `20261210160000_duplicity_rozhodnuti.sql`). Značka
    `ROZHODNOUT` s tímto číslem v kódu není.
  - Hlídají to kontroly databázového scénáře `krok117` (`supabase/tests/krok117_scenar.sql`) „… ani originál
    evidovaných duplicit (42501), ani spárovanou fakturu (cizí klíč 23503)“, „starý řádek bez odkazu
    dostane při „je" odkaz na originál a ten přihlášený nesmaže (42501)…“, „po vrácení a novém dokončení
    převodu přihlášený originál potvrzené duplicity nesmaže (42501)…“, „pořadí: kopie souboru s jiným datem
    potvrzená dřív než starý řádek…“ a „starý řádek s jinou částkou: „je" si zapamatuje originál, ten
    přihlášený nesmaže (42501)…“.
- **Volím:** originál chránit, dokud jsou k němu evidované kopie. Jinak by po jeho smazání zůstaly jen ony.
- **Když to má být jinak:** jsou dvě míry.
  - Pustit smazání originálu, ke kterému je jen možná duplicita: v `app.faktura_je_original_duplicit`
    vypustit podmínku na evidované kopie (část s `duplicita_original`). Otočí se kontrola „… ani originál
    evidovaných duplicit (42501)…“. Originál, vedle kterého zbyly jen potvrzené kopie, by dál chránila
    ochrana posledního dokladu (otázka 231); tak jsou postavené ostatní čtyři jmenované kontroly a podle
    kódu by zůstaly, jak jsou.
  - Vypustit celou druhou kontrolu v `app.faktury_duplicita_mazani`: zmizí i ochrana posledního dokladu.
    Otočí se všech pět jmenovaných kontrol a k nim „poslední říjnový doklad bez data vedle potvrzené
    duplicity přihlášený nesmaže (42501)…“, „potvrzená duplicita bez odkazu (jiný doklad tehdy nebyl):
    doklad, který přišel potom, přihlášený nesmaže (42501)…“ a „převod, příprava: možná duplicita, „není"
    a „je" s odkazy na originál…“ (i ta zkouší smazat originál potvrzené duplicity).
  - Po smazání originálu cizí klíč (vazba mezi řádky v databázi) kopii vynuluje odkaz na originál, potvrzená
    kopie se vrátí na „možná“ (jako když originál smaže převod, otázka 236) a Možné duplicity u ní ukážou
    „Originál se nenašel“.

## 231. Kdy databáze odmítne „Je duplicita“?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; doplněno 3. 12. po 2. a 3. kole kontroly a 7. 12.).

- **Teď:** „Je duplicita“ (Faktury → Možné duplicity) databáze odmítne chybou 23514 (kód „porušené
  pravidlo“):
  - u faktury s potvrzeným párováním s platbou nebo s ruční úhradou, která není zrušená. Nejdřív se musí
    zrušit platba. Neschválené automatické návrhy párování nevadí, „Je duplicita“ je smaže;
  - u posledního dokladu téže faktury: když jsou ostatní doklady už potvrzené jako duplicita, jeden musí
    zůstat, v kterémkoli pořadí rozhodování. Databáze se ptá, co zbude faktuře samé i každé potvrzené kopii,
    která se o ni opírá (`app.faktura_co_zbyva`).
  - Téže faktury = stejný text dodavatele, číslo (bez mezer, bez ohledu na velká a malá písmena), částka,
    měna (prázdná = CZK) a datum vystavení. Chybí-li datum na jedné straně, bere se jako stejné — doklad bez
    data ale nespojí dva různé měsíce. K tomu doklady spojené odkazem na originál, i přes víc kroků. Jiný
    měsíc, jiná měna ani jiná částka za poslední doklad nezaskočí.
  - Zbývá-li jen doklad, u kterého člověk zvolil „Není duplicita“, projde „Je duplicita“ jen s poznámkou
    aspoň 5 znaků — může jít o jinou fakturu se stejnými údaji, databáze to nepozná.
  - Když se tentýž soubor přečetl dvakrát s různým datem, nemůžou mít „je“ oba zápisy, pokud za ně nezbývá
    doklad se stejným datem.
  - Potvrzená duplicita si zapamatuje, čeho je kopií: i starý řádek bez odkazu ho při „Je duplicita“
    dostane, když se v evidenci najde doklad téže faktury nebo aspoň se stejným dodavatelem a číslem. Od
    7. 12. se odkaz na doklad, který závazek drží, zapíše ještě před kontrolou, takže výsledek nezávisí na
    pořadí, v jakém se o dokladech rozhoduje.
  - V kódu `ROZHODNOUT (otázka 231)` na dvou místech u `app.rozhodnout_duplicitu_faktury` v migraci
    `20261210160000_duplicity_rozhodnuti.sql` (popis větve „je“ a podmínka poznámky u dokladu s „není“).
  - Hlídají to kontroly databázového scénáře `krok117` (`supabase/tests/krok117_scenar.sql`) „„je" u faktury
    s potvrzenou platbou neprojde (23514), nic se nezmění…“, „kopie je potvrzená: originál „je" neprojde
    (23514), zůstane „možná"…“, „tři stejné doklady, třetí „není": poslední z ostatních projde jen
    s poznámkou (23514 bez ní), v obou pořadích…“, „… a když je první doklad sám duplicita: druhý „je"
    projde (třetí zbývá), poslední ne…“, „pořadí: kopie souboru s jiným datem potvrzená dřív než starý
    řádek…“ a „po všech rozhodnutích má každá potvrzená duplicita firmy A vedle sebe doklad, který potvrzený
    není…“.
- **Volím:** odmítnout. Jinak by závazek nebo platba zmizely ze všech součtů: potvrzená duplicita se nepočítá
  nikde a platba by visela na dokladu, který se nikde nepočítá.
- **Když to má být jinak:** vypustit nebo zmírnit kontroly v `app.rozhodnout_duplicitu_faktury` (obě místa
  se značkou) a v `app.faktura_co_zbyva` a smířit se s tím, že závazek nebo platba ze součtů zmizí. Poznámku
  u dokladu s „není“ zrušit = vypustit podmínku `v_zbyva = 'neni'`. `app.faktura_co_zbyva` používá i ochrana
  posledního dokladu před smazáním (otázka 230), změna se projeví i tam. Otočí se jmenované kontroly
  `krok117` a s nimi další kontroly oddílu „4a. Jeden doklad faktury musí zůstat“, které čekají chybu
  23514. U poznámky jsou to navíc „staré řádky bez odkazu: první „není" — druhý „je" taky jen
  s poznámkou…“ a „… a zbývá-li říjnu jen doklad s „není", doklad bez data „je" projde jen s poznámkou
  (23514)…“.

## 232. Mají Přehledy počítat možné duplicity do měsíčních nákladů?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7).

- **Teď:** Faktury → Přehledy vynechávají z „Měsíčních nákladů (podle DUZP)“ a z karet, které se z nich
  počítají („Celkem sledováno“, „Průměr za měsíc“), jen potvrzené duplicity („Je duplicita“). Možná
  duplicita, o které ještě nikdo nerozhodl, se počítá; faktura s „Není duplicita“ taky.
  - Když se rozhodnutí nepodaří načíst, nejde potvrzenou duplicitu odlišit od možné. Pak se nepočítá žádná
    označená faktura a stránka to napíše.
  - Žebříček „Nejvyšší odběr celkem“ na téže stránce (`pocitaSeDoKarty` v `lib/dodavatel-registr.ts`)
    a stránka Náklady podle kategorie z kroku 5 (`app.naklady_oddil`) vynechávají i možné duplicity.
  - Pravidlo je `doNakladuPrehledu` v `lib/faktury-duplicity.ts`, stránka
    `app/[rozsah]/finance/faktury/prehledy/page.tsx`. Značka `ROZHODNOUT` s tímto číslem v kódu není.
- **Volím:** vynechat jen to, o čem člověk rozhodl, že je to kopie. Před krokem 7 se do měsíčních nákladů
  počítaly i označené duplicity (vynechávalo se jen „Ke schválení“ a „Odmítnuto“).
- **Když to má být jinak:** vynechat i „možná“ (pak by `doNakladuPrehledu` vracela totéž, co dnes bez
  načteného rozhodnutí), nebo možné duplicity ukázat u měsíce zvlášť jako „navíc“, jak to dělá „Otevřeno
  k úhradě“ na Přehledu Faktur. Otočí se node kontrola `scripts/finance-duplicity.test.mjs`
  „doNakladuPrehledu: načtené — „je" ne, „možná" a „není" ano; nenačtené — žádná označená (příznak,
  předpona), neoznačená ano“.

## 233. Má CSV export odlišit potvrzenou duplicitu od možné?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7).

- **Teď:** CSV export pro účetního (Faktury → Přehledy, tlačítka v oddílu „Export pro účetního“ a odkaz
  ke stažení v „Poslat účetnímu“; `app/api/faktury/export/route.ts`) má sloupec „Možná duplicita“
  s hodnotou „ano“ nebo „ne“. Export bere i potvrzené duplicity.
  - Rozhodnutí o duplicitě export nenačítá: není mezi sloupci, které appka čte vždycky (`SLOUPCE_FAKTURY`
    v `lib/faktury-sloupce.ts`; čte se zvlášť, aby seznamy fungovaly i před nasazením migrace). „Ano“ tak
    má možná duplicita i potvrzená („Je duplicita“) — obě mají příznak nebo starou předponu. Po „Není
    duplicita“ je tam „ne“.
  - Značka `ROZHODNOUT` s tímto číslem v kódu není.
- **Volím:** nechat to tak. Export čte jen sloupce, které appka načítá vždycky, a duplicitu pozná podle jedné
  definice (`stavDuplicity` v `lib/faktury-types.ts`). Rozlišení by potřebovalo další dotaz.
- **Když to má být jinak:** v `app/api/faktury/export/route.ts` doplnit rozhodnutí přes
  `doplnitRozhodnutiOznacenymSeStavem` z `lib/faktury-duplicity-db.ts` (jako Přehledy) a u „je“ psát „ano
  (potvrzeno)“. Je potřeba rozhodnout, co psát, když se rozhodnutí nenačte (potvrzená by pak vypadala jako
  možná). Dnes tenhle sloupec žádná kontrola neměří, přibude nová.

## 234. Má se pravidlo „rozhodnutí sedí s příznakem a stavem“ po nasazení ověřit i nad starými řádky?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7).

- **Teď:** krok 7 přidal k fakturám pravidlo `faktury_duplicita_souhlasi`. Je to CHECK (pravidlo, které
  databáze ověří u každého zápisu a nevyhovující zápis odmítne chybou 23514, kód „porušené pravidlo“). Hlídá,
  aby se rozhodnutí o duplicitě nerozešlo se starými sloupci: „možná“ a „je“ jen se zapnutým příznakem
  `duplicita`, „není“ jen s vypnutým příznakem, bez předpony „Duplicitní…“ ve stavu a s důvodem aspoň 5 znaků.
  - Díky tomu stačí jeden filtr nad starými sloupci (příznak a stav) v appce (`lib/faktury-types.ts`) a krok 2
    (párování odmítá fakturu s příznakem) i krok 5 (`app.naklady_oddil`) zůstávají správně beze změny.
  - Pravidlo sahá i na sloupce, které faktury mají odedávna (`duplicita` a `stav`). Proto je přidané jako
    NOT VALID: platí pro každý nový zápis a každou změnu, ale řádky, které už v tabulce jsou, se při nasazení
    neprocházejí. Důvodem je zkouška 11 ze zadání Fáze 0 (`docs/finance-faze0-zadani.md`, oddíl 5: migrace
    proběhne nanečisto na kopii ostrých dat bez ztráty faktur).
  - Převod ze staré databáze pravidlo nezastaví — rozhodnutí, které mu odporuje, se zapomene dřív
    (otázka 235).
  - V kódu `ROZHODNOUT (otázka 234)` u pravidla v migraci `20261210160000_duplicity_rozhodnuti.sql`.
    Hlídají to kontroly scénáře `krok117` (databázový scénář `supabase/tests/krok117_scenar.sql`) „CHECK:
    „neni" s příznakem, „je" bez příznaku, „neni" bez důvodu, „neni" s předponou — 23514“ a „zkouška 11:
    jediné nové omezení nad existujícími sloupci (souhlas s příznakem a stavem) je NOT VALID…“.
- **Volím:** kvůli zkoušce 11 nechat pravidlo NOT VALID a ověření všech řádků naráz nepouštět. Ochranu to
  neoslabí: nové sloupce jsou po nasazení u všech starých řádků prázdné, takže jim pravidlo odporovat nemůže,
  a každý další zápis se ověřuje.
- **Když to má být jinak:** po nasazení pustit samostatnou migrací `alter table public.faktury validate
  constraint faktury_duplicita_souhlasi` (VALIDATE CONSTRAINT = databáze projde všechny řádky naráz a pravidlo
  pak vede jako ověřené). Nad dnešními daty projde, protože nové sloupce jsou prázdné. Otočí se kontrola
  `krok117` „zkouška 11: jediné nové omezení…“ — scénář by pak musel čekat, že neověřené pravidlo na faktuře
  žádné není.

## 235. Co když převod ze staré databáze přinese údaj, který rozhodnutí o duplicitě odporuje?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7).

- **Teď:** převod je přenos Faktur ze staré samostatné databáze do hlavní databáze Foodtabu (migrace
  `20261018100000_faktury_v_hlavni_databazi.sql`). Dá se vrátit — Faktury se pro firmu zavřou a změny se
  přenesou zpátky do staré databáze — a pustit znovu. Stará databáze rozhodnutí „je / není / možná“ nezná, má
  jen příznak duplicity a předponu ve stavu. Po vrácení v ní mohl člověk duplicitu vyřešit po staru.
  - Když převodní zápis (služba — serverová úloha převodu, ne přihlášený člověk — se značkou `prevedeno_kdy`)
    přinese příznak nebo stav, který rozhodnutí odporuje (stejná podmínka jako pravidlo z otázky 234), platí
    stará databáze. Rozhodnutí se zapomene: vynuluje se rozhodnutí, odkaz na originál, podle čeho se shoda
    našla, důvod a kdo a kdy rozhodl. V auditu zůstane záznam, který zapsala
    `app.rozhodnout_duplicitu_faktury`.
  - Příklady z kontrol: možná duplicita, kterou stará databáze zrušila, je zase běžná faktura; „není“, kterému
    stará databáze vrátila předponu a příznak, je zase možná duplicita; „je“, kterému stará databáze
    neodporuje, zůstane i s odkazem na originál.
  - V kódu spoušť `app.faktury_duplicita_hlida` (spoušť = kód, který databáze pustí při každém zápisu do
    tabulky) a `ROZHODNOUT (otázka 235)` u ní v migraci `20261210160000_duplicity_rozhodnuti.sql`. Hlídají to
    kontroly `krok117` „převod: možná duplicita, kterou stará databáze zrušila — zápis projde, rozhodnutí se
    zapomene…“, „převod: „není", kterému stará databáze vrátila předponu a příznak — zápis projde, zase možná
    duplicita…“ a „převod: souhlasné „je" zůstane i s odkazem…“.
- **Volím:** rozhodnutí zapomenout, převod nezastavit. Jinak by pravidlo z otázky 234 převod odmítlo při
  každém dalším běhu a návrat ze staré databáze by uvízl.
- **Když to má být jinak:** převod s rozporem odmítnout a rozpor řešit ručně. V `app.faktury_duplicita_hlida`
  se vypustí větev, která u převodního zápisu rozhodnutí vynuluje. Pravidlo `faktury_duplicita_souhlasi` pak
  takový zápis odmítne a převod se zastaví, dokud rozpor někdo ručně nevyřeší. Otočí se první dvě jmenované
  kontroly.

## 236. Co s potvrzenou kopií, když převod smaže její originál?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; 3. 12. po 2. kole kontroly otočeno — dřív vrácení převodu
odkazy na originál mazalo — a po 3. kole rozšířeno na staré řádky).

- **Teď:**
  - Vrácení převodu i nový převod nechají odkazy kopií na originál, rozhodnutí i příznak, jak jsou. Stojí na
    nich ochrana originálu před smazáním (otázka 230). Jednotlivý převodní zápis, který rozhodnutí odporuje,
    ho ale zapomene (otázka 235).
  - Když nový převod originál opravdu smaže (ve staré databázi už není), cizí klíč (vazba mezi řádky
    v databázi) kopii vynuluje odkaz na originál. Brána převodu (spoušť `app.faktury_brana`, která během
    převodu hlídá, co se ve fakturách smí měnit; krok 7 v ní změnil jen tohle) pustí během převodu kromě
    doplnění kopie přílohy navíc právě tuhle úpravu: jen odkaz, jen na prázdný, nic dalšího. Bez toho by
    převod originál, který ve staré databázi už není, nesmazal nikdy a uvízl by při každém běhu.
  - Kopie potvrzená jako „je“ se tím vrátí na „možná“: zmizí důvod i to, kdo a kdy rozhodl, a o kopii znovu
    rozhodne člověk ve Fakturách → Možné duplicity.
  - Od 3. kola kontroly platí totéž i u starých řádků s předponou, které odkaz neměly: „Je duplicita“ jim ho
    zapíše, když se v evidenci najde doklad téže faktury nebo aspoň se stejným dodavatelem a číslem
    (otázka 231), takže po smazání originálu převodem jsou zase „možná“.
  - Smazat originál umí jen převod, přihlášenému to databáze nedovolí (otázka 230).
  - V kódu `ROZHODNOUT (otázka 236)` u spouště `app.faktury_duplicita_hlida` v migraci
    `20261210160000_duplicity_rozhodnuti.sql`; bránu popisuje oddíl 6 téže migrace. Hlídají to kontroly
    `krok117` „vrácení převodu a nový převod nechají odkazy na originál, rozhodnutí i příznak…“, „převod smaže
    originál potvrzené duplicity (probiha, brána pustí vynulování odkazu u kopie)…“, „kopie, jejíž originál
    převod smazal, není „je", ale zase „možná" bez rozhodnutí člověka…“, „… totéž u starého řádku
    s předponou: odkaz dostal při „je", po smazání originálu převodem je zase „možná"…“, „brána během
    převodu: odkaz s další změnou ani jiný odkaz služba nezapíše (42501)…“ a „po vrácení a novém dokončení
    převodu přihlášený originál potvrzené duplicity nesmaže (42501)…“ (42501 = kód „chybí oprávnění“).
- **Volím:** „je“ se po smazání originálu nepřenáší, kopii posoudí znovu člověk. Kdyby zůstala „je“, závazek
  by zmizel ze všech součtů i s kopií, kterou už nikdo znovu neposoudí: potvrzená duplicita se nepočítá nikde
  a doklad, jehož byla kopií, v evidenci už není.
- **Když to má být jinak:** v `app.faktury_duplicita_hlida` vypustit změnu „je“ na „možná“. Kopie pak zůstane
  „je“ bez originálu a závazek nebude v žádném součtu. Otočí se kontroly „kopie, jejíž originál převod
  smazal…“ a „… totéž u starého řádku s předponou…“.

## 237. Je doklad s IČO a doklad téhož názvu bez IČO od stejného dodavatele?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; 7. 12. v kroku 8 se hledání beze změny přestěhovalo do
nové funkce).

- **Teď:** pravidlo pro nové faktury hledá možnou duplicitu i podle údajů: stejný dodavatel, číslo faktury
  (bez mezer, bez ohledu na velká a malá písmena), částka (ne nulová, otázka 229), měna (prázdná = CZK)
  a datum vystavení. Jestli jde o stejného dodavatele, rozhoduje `app.faktura_stejny_dodavatel`:
  - oba doklady jsou v registru dodavatelů (krok 6) → musí mít stejného dodavatele z registru;
  - oba mají použitelné IČO (platné, ne IČO vaší firmy, ne sporné — pod jedním IČO víc různých názvů) → musí
    mít stejné IČO. Dvě různá IČO jsou dva dodavatelé i při stejném názvu;
  - jinak, tedy když aspoň jednomu dokladu použitelné IČO chybí → stačí stejný název po úpravě (bez
    diakritiky, bez ohledu na velká a malá písmena, bez části za první čárkou a bez právní formy jako s.r.o.
    nebo a.s.).
  - Doklad s IČO a doklad téhož názvu bez IČO se stejným číslem, částkou, měnou a datem jsou tedy možná
    duplicita a rozhodne člověk ve Fakturách → Možné duplicity. Když se zápis názvu liší, obrazovka u kopie
    napíše „Jinak zapsaný dodavatel.“ Typicky je to příjem z e-mailu (s IČO) a ruční zápis téže faktury
    (IČO je při ručním zápisu nepovinné).
  - Hledání stojí od kroku 8 ve funkci `app.faktura_najit_original` (migrace
    `20261210170000_precteni_znovu.sql`; volá ji i potvrzení návrhu z nového přečtení), dodavatele ale dál
    porovnává `app.faktura_stejny_dodavatel`. V kódu `ROZHODNOUT (otázka 237)` u ní v migraci
    `20261210160000_duplicity_rozhodnuti.sql`.
  - Hlídají to kontroly `krok117` „doklad bez IČO po dokladu s IČO, stejný název, číslo, částka a datum:
    možná duplicita…“, „… a obráceně, doklad s IČO po dokladu bez IČO: možná duplicita…“ a „dvě různá
    použitelná IČO se stejným názvem, číslem, částkou a datem: duplicita není…“.
- **Volím:** takovou dvojici označit jako možnou duplicitu a nechat rozhodnout člověka. Porovnání IČO jednoho
  dokladu s názvem druhého by shodu nenašlo nikdy.
- **Když to má být jinak:** `app.faktura_stejny_dodavatel` by chtěla IČO na obou dokladech. Doklad s IČO
  a doklad bez IČO by pak stejný dodavatel nebyl nikdy; taková dvojice (pokud nejsou oba doklady
  v registru) by se neoznačila a počítala by se jako dvě faktury. Otočí se první dvě jmenované kontroly.
  Kdyby se totéž mělo týkat i IČO vaší firmy omylem zapsaného u dodavatele, otočí se i „IČO firmy omylem na
  jednom dokladu, skutečné IČO na druhém, stejný název: možná duplicita…“ a „IČO firmy, které sporné není,
  na jednom dokladu, skutečné IČO na druhém: možná duplicita…“.

## 238. Smí přihlášený zapsat předponu „Duplicitní…“?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; tehdy ji přihlášený směl zapsat kolem nezaplaceného stavu,
3. 12. po 2. kole kontroly zakázáno úplně; 8. 12. doplněno o stav po sloučení s krokem 4).

- **Teď:** předponu „Duplicitní - zkontrolovat (…)“ zapisuje jen služba (příjem, převod); appka ji nepíše
  nikde. Přihlášený ji nezapíše v appce ani přímým voláním databáze: ani při založení faktury, ani změnou
  stavu, ani výměnou jedné předpony za jinou. Databáze odmítne chybou 42501 (kód „chybí oprávnění“)
  s hláškou „Stav „…" ručně zapsat nejde — o duplicitě se rozhoduje tlačítky „Je duplicita" a „Není
  duplicita"…“.
  - Nezměněnou předponu při úpravě jiných údajů nechá. Odstranit ji umí jen „Není duplicita“ s důvodem.
  - V kódu spoušť `app.faktury_duplicita_hlida` (spoušť = kód, který databáze pustí při každém zápisu)
    a `ROZHODNOUT (otázka 238)` u ní v migraci `20261210160000_duplicity_rozhodnuti.sql`. Hlídají to kontroly
    scénáře `krok117` (`supabase/tests/krok117_scenar.sql`) „přihlášený: předponu „Duplicitní…" k faktuře
    bez předpony nezapíše (42501) — neoznačená, „Ke schválení" ani zaplaceno“, „přihlášený: předponu nevymění
    za jinou ani s ní fakturu nezaloží (42501)“, „přihlášený: předponu „Duplicitní…" neodstraní (42501,
    rozhodnutí bez důvodu)“ a „zkouška 11: řádek s předponou jde přihlášenému upravit, když se stav nemění…“.
  - Následek: neoznačenou fakturu nejde ručně prohlásit za duplicitu. `app.rozhodnout_duplicitu_faktury`
    fakturu, která označená není, odmítne (kontrola „faktura, která duplicitou není a nikdo o ní nerozhodl:
    23514…“; staré neoznačené kopie stejného souboru viz otázka 222).
- **Volím:** předponu jen pro službu. Předponou by šlo bez rozhodnutí a bez auditu:
  - označit za duplicitu jakoukoli fakturu a pak ji přes „Je duplicita“ vyřadit ze součtů;
  - vydávat neschválenou fakturu za schválenou: stav uvnitř závorky po „Není duplicita“ platí. Po sloučení
    s krokem 4 (větev `finance-faze0`) vrátí „Není duplicita“ schválený stav zpod předpony u faktury bez
    plateb jen tomu, kdo smí fakturu na její částku a měnu schválit (`app.smi_schvalit`: majitel vždy, jinak
    právo „Schvalovat nákupy a platby“ a limit); ostatní dostanou „Ke schválení“. Před sloučením to šlo jen
    majiteli. U faktury s potvrzenou platbou určí stav platby (otázka 221). Měří to kontroly `krok117` ve
    větvi `finance-faze0` „správce bez práva schvalovat (faktury.manage bez finance.approve), totéž: „Ke
    schválení"…“, „schvalovatel bez limitu, který není majitel (finance.approve): vrátí se „Ke kontrole
    úhrady"…“ a „schvalovatel s limitem 100 Kč, faktura za 300 Kč: „Ke schválení"…“. Bez zákazu předpony by
    ale neschválenou fakturu dál schválilo kliknutí na „Není duplicita“ u někoho s právem, ne „Schválit“;
  - kolem „Uhrazeno“ vydávat nezaplacenou fakturu za zaplacenou.
- **Když to má být jinak:** samostatné tlačítko „Označit jako možnou duplicitu“ s vlastním RPC (funkce
  databáze, kterou appka volá). Zákaz předpony by zůstal, nová funkce by potřebovala vlastní kontroly. Pustit
  přihlášenému předponu znovu (jako 2. 12.) by vrátilo obejití popsaná výš; otočily by se kontroly
  „přihlášený: předponu „Duplicitní…" k faktuře bez předpony nezapíše…“ a „přihlášený: předponu nevymění za
  jinou ani s ní fakturu nezaloží…“.

## 239. Má se o archivované duplicitě rozhodovat i bez Obnovit?

**Vzniklo:** 2. 12. 2026 (Finance Fáze 0, krok 7; 3. 12. po 2. a 3. kole kontroly přibyly štítek a hlášky
o archivu).

- **Teď:** obrazovka Faktury → Možné duplicity bere jen nearchivované možné i potvrzené duplicity
  (`fakturyKDuplicitam` v `lib/faktury-duplicity-db.ts`); originály k nim načte i z archivu. O archivované
  duplicitě se rozhoduje až po Obnovit (Seznam faktur → Archivované, v nabídce řádku Obnovit). Appka to
  říká:
  - v Seznamu faktur má archivovaná duplicita v nabídce řádku místo odkazu „Rozhodnout o duplicitě“ text
    „V archivu — o duplicitě rozhodnete po Obnovit“ a u archivované možné duplicity není štítek „Možná
    duplicita“ odkaz (popisek „Možná duplicita v archivu — rozhodnete o ní po Obnovit“);
  - hlášky databáze i appky při pokusu smazat duplicitu nebo její originál („… (z archivu ji nejdřív
    obnovte)“, „… (ty v archivu nejdřív obnovte)“);
  - od 3. kola i hláška „jeden musí zůstat“ u „Je duplicita“ („… (z archivu je předtím obnovte)“) a věta
    u kopie, jejíž originál je potvrzený jako duplicita a leží v archivu: „Je v archivu, rozhodnout o něm
    jinak jde až po Obnovit.“ (`lib/faktury-duplicity.ts`)
  - Databáze ani akce rozhodnutí (`app.rozhodnout_duplicitu_faktury`, `rozhodnoutDuplicitu`
    v `app/[rozsah]/finance/faktury/akce.ts`) archiv nekontrolují — omezení je jen v tom, co obrazovka ukáže.
  - V kódu `ROZHODNOUT (otázka 239)` v `app/[rozsah]/finance/faktury/seznam/page.tsx` (u textu „V archivu —
    o duplicitě rozhodnete po Obnovit“). Hlídají to node kontroly (automatický test mimo databázi, který čte
    kód aplikace; `scripts/finance-duplicity.test.mjs`) „app/[rozsah]/finance/faktury/seznam/page.tsx:
    archivovaná duplicita má místo odkazu text „po Obnovit", odkaz Rozhodnout jen u nearchivované“,
    „app/[rozsah]/finance/faktury/seznam/page.tsx: štítek „Možná duplicita" je odkaz jen u nearchivované,
    v archivu text „po Obnovit"“, „hlášky o mazání duplicit říkají, že archivovanou je potřeba nejdřív
    obnovit…“, „hláška „jeden musí zůstat" radí i u archivovaných dokladů: předtím obnovit“ a „kopie, jejíž
    originál je „je" a v archivu, to řekne a poradí Obnovit…“.
- **Volím:** archivované duplicity v Možných duplicitách neukazovat a posílat přes Obnovit. Možné duplicity
  berou jen nearchivované faktury stejně jako Kalendář splatností a Upomínky. Aby odkaz nevedl na stránku,
  kde faktura není, appka u archivované místo odkazu napíše „po Obnovit“.
- **Když to má být jinak:** `fakturyKDuplicitam` bez filtru archivu a na obrazovce Možné duplicity
  u archivované faktury označení, že je v archivu. V Seznamu faktur by archivovaná duplicita dostala odkaz
  „Rozhodnout o duplicitě“ jako ostatní a hlášky „… obnovte“ by se přepsaly. Otočí se obě kontroly Seznamu
  faktur a se změnou hlášek i tři kontroly hlášek.

## 240. Chybějící odběratel a holé „AI žádá kontrolu“ při novém přečtení: poznámka, nebo důvod?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8; upraveno po kontrole 7. a 8. 12.).

- **Teď:** nové přečtení faktury z fronty ke kontrole dá buď návrh, který jde potvrdit, nebo návrh „ke
  kontrole“ s důvody (ten potvrdit nejde a faktura zůstává ve frontě). Poznámky člověk při potvrzení vidí,
  potvrzení ale neblokují. Rozhoduje `zkontrolovatPrecteni` v `lib/faktury-precteni-kontrola.ts`; značka
  `ROZHODNOUT` je tam v hlavičce souboru i u pravidla v kódu.
  - Odběratel: když na dokladu chybí IČO odběratele, kontrola příjmu hlásí „Nepoznal jsem odběratele“ a při
    novém přečtení je to jen poznámka. Důvodem ke kontrole zůstává neplatné IČO odběratele a faktura
    vystavená na jinou firmu (IČO odběratele jiné než IČO vaší firmy). To druhé se pozná, jen když je IČO
    firmy v nastavení platné.
  - AI žádá kontrolu a neřekla proč: když chybí jen údaje, které na dokladu být nemusí (IČO dodavatele,
    odběratel a jeho IČO, datum vystavení, DUZP, splatnost, variabilní symbol, účet dodavatele), je to
    poznámka „AI žádala kontrolu bez důvodu; chybí jen … — zkontrolujte, že na dokladu opravdu nejsou“.
    Když chybí povinný údaj (název dodavatele, číslo faktury, částka, měna) nebo nechybí nic, je to důvod
    „AI u dokladu žádá kontrolu, ale neřekla proč — zkontrolujte ho ručně“.
  - Číslo faktury a název dodavatele hlídá kód sám, ať AI kontrolu žádá, nebo ne (otázka 259).
  - Zadání pro AI (`lib/faktury-precteni-znovu.ts`) říká, že údaj, který na dokladu vůbec není, AI vrátí
    prázdný, bez důvodu a bez žádosti o kontrolu. Výjimkou je číslo dokladu, dodavatel a částka k úhradě:
    když na dokladu chybí, AI je vrátí prázdné s důvodem a kontrolu žádá.
  - První příjem z e-mailu jsem neměnil: tam je chybějící odběratel dál důvod a doklad jde do „Ke schválení“,
    ne do ruční kontroly (kontrola příjmu v `lib/faktury-prijem-kontrola.ts`).
- **Volím:** chybějící odběratel a holá žádost AI o kontrolu, když chybí jen nepovinné údaje, jsou poznámka,
  takže návrh jde potvrdit. Tyhle údaje na účtenkách, drobných nákupech a u zahraničních dodavatelů často
  nejsou — jinak by každá účtenka bez IČO šla k člověku. Faktura na jinou firmu jde ke kontrole.
- **Když to má být jinak:** přesunout `POZNAMKA_ODBERATEL` (chybějící odběratel) a seznam `MUZE_CHYBET`
  (údaje, které smějí chybět) v `lib/faktury-precteni-kontrola.ts` mezi důvody. Návrhů k potvrzení ubude
  a víc faktur zůstane ve frontě k ruční kontrole. Podle toho, co se přesune, se otočí node kontroly
  (automatický test mimo databázi, který pouští kód aplikace; `scripts/finance-precteni.test.mjs`)
  „chybějící odběratel je při novém přečtení jen poznámka…“, „AI podle zadání (chybí IČO, odběratel, DUZP,
  VS — null bez důvodu) → návrh…“, „holé „žádá kontrolu", chybí jen nepovinné údaje → návrh s poznámkou…“,
  „holé „žádá kontrolu", chybí jen odběratel → návrh s poznámkou…“ a „AI bez IČO, odběratele a DUZP, holé
  „žádá kontrolu" → návrh s poznámkou…“.

## 241. Které sazby DPH a jak přesný rozpis DPH pustí návrh k potvrzení?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8; upraveno po kontrole téhož dne).

- **Teď:** AI při novém přečtení vrací i rozpis DPH po sazbách. Návrh jde potvrdit, jen když rozpis sedí:
  - sazby jen 0, 12 a 21 % (české sazby od 1. 1. 2024). Cizí sazba, třeba u zahraniční faktury, dá důvod
    „Sazba DPH … % není česká sazba (0, 12, 21 %)“ a faktura jde ke kontrole;
  - DPH každého řádku se od základu × sazby smí lišit nejvýš o 1 Kč. Tím neprojde sazba přečtená k jinému
    řádku (21 % u základu, u kterého je DPH 12 %), kterou by samotný součet nepoznal. U sazby 0 % musí být
    DPH nula;
  - základ i DPH v celých haléřích, aspoň jeden a nejvýš 10 řádků (bez rozpisu jde faktura ke kontrole
    s důvodem „AI nevrátila rozpis DPH — součet nejde ověřit“) a součet základů a DPH se od částky k úhradě
    liší nejvýš o 1 Kč.
  - Stejné pravidlo je v kódu aplikace (`rozpisSedi`, `dphRadkuSedi` a seznam `SAZBY_DPH`
    v `lib/faktury-precteni-kontrola.ts`) i v databázi (`app.precteni_rozpis_sedi` v migraci
    `20261210170000_precteni_znovu.sql`). Databáze ho použije při zápisu výsledku (`public.precteni_zapsat`
    uloží nesedící návrh jako „ke kontrole“ s důvodem) a v CHECK `faktury_navrhy_precteni_navrh_sedi`
    (pravidlo, které tabulka hlídá při každém zápisu — návrh k potvrzení s nesedícím rozpisem neuloží nikdo).
    Shodu obou míst hlídají sdílené příklady `PRIKLADY_ROZPISU` v databázovém scénáři
    `supabase/tests/krok118_scenar.sql` (dál jen `krok118`); čte je i node test.
  - Toleranci 1 Kč má aplikace v jedné konstantě `TOLERANCE_HALERU` pro DPH řádku, součet i „celkem
    s DPH“ (otázka 255); databáze má 100 haléřů napsaných přímo v `app.precteni_rozpis_sedi`.
  - Značka `ROZHODNOUT` je v `lib/faktury-precteni-kontrola.ts` (dvakrát) a v migraci u
    `app.precteni_rozpis_sedi`.
- **Volím:** jen české sazby a toleranci 1 Kč na řádek i na součet, v aplikaci i v databázi stejně.
  Zahraniční fakturu s cizí sazbou posoudí člověk.
- **Když to má být jinak:** rozšířit pravidlo v `rozpisSedi` (a podle potřeby `SAZBY_DPH`, `dphRadkuSedi`)
  a zároveň v `app.precteni_rozpis_sedi`. CHECK návrhu tu funkci volá, takže se změní s ní. Upravit se musí
  i sdílené příklady `PRIKLADY_ROZPISU`, jinak spadnou kontroly „rozpis DPH: rozpisSedi souhlasí se všemi
  sdílenými příklady…“ (node) a „rozpis DPH: app.precteni_rozpis_sedi souhlasí se všemi sdílenými
  příklady…“ (`krok118`). Kdo mění toleranci v `TOLERANCE_HALERU`, mění ji i pro „celkem s DPH“.
  - Pro cizí sazby se otočí node kontrola „sazba 15 % → ke kontrole…“ a kontroly `krok118` „zápis: sazba
    15 % — databáze návrh uloží jako ke kontrole“ a „CHECK: návrh k potvrzení se špatným rozpisem, sazbou
    15 %, s důvodem nebo bez měny neprojde ani vlastníkovi — 23514“.
  - Pro volnější toleranci DPH řádku se otočí node kontrola „tolerance DPH řádku 1 Kč: o 1,00 Kč návrh,
    o 1,01 Kč ke kontrole…“; když se kontrola DPH řádku zruší úplně, i „DPH řádku nesedí se sazbou (21 % ze
    10 000 není 1 200) → ke kontrole…“.
  - Pro volnější součet se otočí node kontrola „tolerance součtu 1 Kč: o 1,00 Kč návrh, o 1,01 Kč ke
    kontrole…“.

## 242. Číst frontu rovnou, nebo levněji přes hromadné API (Message Batches)?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8).

- **Teď:** nové přečtení čte doklady po jednom a rovnou (synchronně). Jedno kolo přečte nejvýš jeden doklad
  a obrazovka Faktury → Přečíst frontu znovu u majitele volá kola za sebou, dokud je otevřená a čtení běží
  (`lib/faktury-precteni-davka.ts`). Platí limit za minutu a rozpočet: před každým voláním AI se
  z rozpočtu odečte horní mez ceny dokladu; když se nevejde, AI se nezavolá a čtení skončí. Chyba účtu
  nebo chybějící klíč čtení zastaví po prvním dokladu. Tlačítkem „Zastavit čtení“ ho zastaví majitel
  i správce faktur. Návrh je hotový hned po přečtení dokladu.
  - Hromadné API Anthropicu (Message Batches) se nepoužívá. Obrazovka u ceny jen pro srovnání ukazuje,
    kolik by s ním čtení stálo (`lib/faktury-precteni-odhad.ts`).
  - Značka `ROZHODNOUT` je v `lib/faktury-precteni-znovu.ts`.
- **Volím:** číst rovnou. Je to dražší, ale čtení jde kdykoli zastavit, rozpočet se hlídá doklad po dokladu
  a výsledek je hned. Hromadné API vrací výsledky až do 24 hodin, rozpočet by šel zkontrolovat jen dopředu
  za celou dávku a čtení by nešlo zastavit po první chybě účtu.
- **Když to má být jinak:** s hromadným API by čtení bylo asi o polovinu levnější, výsledky by ale chodily až
  do 24 hodin. Je to přestavba, ne úprava: potřebovala by vlastní úlohu, která dávku hlídá a páruje výsledky
  s fakturami, a soubory by šly buď jedním požadavkem do 256 MB, nebo přes Files API (nahrát, pak smazat).

## 243. Smí se doklad automaticky přečíst znovu víckrát?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8; karta „Nepřečteno“ upravena po kontrole 8. 12.).

- **Teď:** každá faktura, kterou čtení vezme, dostane záznam (položku v tabulce `faktury_precteni_polozky`).
  Ten zůstává i po skončení čtení (výjimka je níž). `public.precteni_zabrat` (vybírá další fakturu ke
  čtení) bere jen faktury, které ještě v žádném čtení nebyly. Automaticky se tedy znovu nečte doklad:
  - z kterého vznikl návrh (i „ke kontrole“, i takový, který člověk zahodil);
  - u kterého AI skončila trvalou chybou nebo se soubor AI vůbec neposlal (přeskočeno);
  - jehož čtení se nedokončilo — po 10 minutách bez výsledku se z něj stane chyba (otázka 257).
  - Doklady s chybou a přeskočené ukazuje obrazovka Přečíst frontu znovu v kartě „Nepřečteno“ s důvodem
    (`app.precteni_neprectene`), dokud jsou ve frontě; návrhy ke kontrole jsou v části „Přečteno, ale
    nesedí“. Člověk je vyřídí ve frontě ručně.
  - Výjimka: doklad, který čtení vrátilo (dočasná chyba AI, chyba účtu, chybějící klíč, soubor se nepodařilo
    stáhnout, aplikace spadla dřív, než AI zavolala), nebo na který nezbyl rozpočet či se čtení mezitím
    zastavilo, položku nemá a přečte se znovu — po dočasné chybě i v tomtéž čtení. Cena pokusu, který se
    mohl zaplatit, zůstává započtená v rozpočtu čtení; tři chyby po sobě (i vrácené) čtení zastaví
    (otázka 257). Měří to kontroly `krok118` „rozpočet: doklad, na který nezbylo, nemá položku — přečte se
    příště“ a „chyba účtu: běh zastavený s důvodem, doklad vrácený (bez položky)…“.
  - Značka `ROZHODNOUT` je v migraci `20261210170000_precteni_znovu.sql` u `public.precteni_zabrat`.
- **Volím:** automaticky nejvýš jednou, i když se čtení nedokončilo. Čtení, které skončilo chybou nebo se
  nedokončilo, se mohlo zaplatit a další pokus by stál znovu. Doklad zůstává ve frontě s důvodem a vyřídí
  ho člověk.
- **Když to má být jinak:** změnit výběr v `public.precteni_zabrat` tak, aby bral i faktury, které už
  položku mají. Cena čtení může růst. Otočí se kontrola `krok118` „tři chyby po sobě: běh zastavený,
  odmítnutý doklad zaplacený a znovu se nečte…“. Když se má znovu číst i doklad, ze kterého už vznikl
  návrh, otočí se i kontroly pořadí zabrání „zabrání: druhá je q2…“, „zabrání: pořadí podle stáří…“
  a „zabrání: bez souboru, cizí soubor, archiv, mimo frontu, … běh skončil sám…“.

## 244. Smí návrh k potvrzení vzniknout i z jiného dokladu než z jisté faktury?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8).

- **Teď:** návrh, který jde potvrdit, vznikne jen z dokladu, který AI s vysokou jistotou pozná jako fakturu.
  Jinak jde návrh ke kontrole s důvodem: dobropis („Dobropis — částku, znaménko a párování zkontrolujte
  ručně“), zálohová faktura („Zálohová faktura — není daňový doklad…“), upomínka („Upomínka — patří
  k dřívější faktuře…“), dodací list nebo jiný doklad („Podle AI to není faktura — zkontrolujte, o jaký
  doklad jde“) a faktura, u které si AI není jistá („AI si není jistá, že jde o fakturu — zkontrolujte ji
  ručně“). Rozhoduje bod 2 v `zkontrolovatPrecteni` (`lib/faktury-precteni-kontrola.ts`), tam je i značka
  `ROZHODNOUT`. Databáze druh dokladu nehlídá. Dobropis se zápornou částkou by ale neprošel ani jí: návrh
  k potvrzení musí mít kladnou částku (`public.precteni_zapsat` a CHECK `faktury_navrhy_precteni_navrh_sedi`).
- **Volím:** návrh k potvrzení jen z jisté faktury. U dobropisu, zálohy, upomínky a nejistého dokladu má
  znaménko, daňový doklad a párování posoudit člověk.
- **Když to má být jinak:** rozšířit bod 2 v `zkontrolovatPrecteni`. Pro dobropis se zápornou částkou by se
  musela změnit i kontrola částky v `public.precteni_zapsat` a v CHECK návrhu. Podle toho, co se pustí, se
  otočí node kontroly „dobropis → ke kontrole (návrh jen z faktury)“ nebo „nejistá faktura → ke kontrole“.

## 245. Co se stane s údajem, který AI při novém přečtení nepřečetla?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8).

- **Teď:** potvrzení návrhu (`app.potvrdit_navrh_precteni` v migraci `20261210170000_precteni_znovu.sql`,
  tam je i značka `ROZHODNOUT`) zapíše do faktury přečtené údaje. Co AI nepřečetla (v návrhu je prázdné),
  zůstane z původní faktury — databáze vezme první vyplněnou hodnotu (`coalesce`).
  - Týká se to IČO dodavatele, variabilního symbolu, data vystavení, DUZP, splatnosti a účtu dodavatele.
    Dodavatel, číslo faktury a měna se řídí stejně, návrh k potvrzení je ale mít musí.
  - Částka se přepíše vždy (návrh k potvrzení má vždy kladnou částku).
  - Odběratel a rozpis DPH zůstávají jen v návrhu — faktura na ně nemá místo.
  - Na obrazovce Přečíst frontu znovu je u nepřečteného údaje ve sloupci „Přečteno znovu“ pomlčka, potvrzení
    ale údaj ve sloupci „Teď u faktury“ ponechá.
- **Volím:** ponechat. Potvrzení tak nesmaže údaj, který faktura už má, jen proto, že ho AI nenašla.
- **Když to má být jinak:** přepsat i prázdným — v `app.potvrdit_navrh_precteni` místo `coalesce` zapsat
  hodnotu z návrhu. Potvrzení by pak smazalo každý údaj faktury, který AI nepřečetla. Žádná kontrola
  `krok118` to dnes jmenovitě neměří; při změně se má doplnit.

## 246. Co s odkazem do registru dodavatelů a s návrhem kategorie, když nové přečtení změní dodavatele?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8).

- **Teď:** když potvrzení návrhu (`app.potvrdit_navrh_precteni` v migraci
  `20261210170000_precteni_znovu.sql`, tam je značka `ROZHODNOUT`) změní dodavatele faktury, zruší odkaz
  faktury do registru dodavatelů (`dodavatel_id` i odkaz na sloučení `dodavatel_slouceni`) a návrh
  kategorie (`kategorie_navrh`) — patřily k původnímu dodavateli. Nové nedopočítá: přiřazení k dodavateli
  podle potvrzeného názvu i návrh kategorie dělají spouště jen při vložení nové faktury
  (`trg_faktury_dodavatel_registr`, `trg_faktury_kategorie_navrh`). Faktura bez odkazu se pak ukáže ve
  Faktury → Dodavatelé → Návrhy sloučení dodavatelů.
  - Za změnu se bere jiný název po stejné úpravě jako v registru (bez diakritiky, velikosti písmen,
    interpunkce, části za první čárkou a právní formy), nebo jiné IČO, když ho návrh má — i když faktura
    předtím IČO neměla. Týž dodavatel jen jinak zapsaný odkaz i návrh kategorie ponechá.
  - Potvrzená kategorie faktury (`kategorie`) se potvrzením nemění.
  - Měří to kontroly `krok118` „potvrzení: jiný dodavatel → odkaz do registru i návrh kategorie zrušené“
    a „potvrzení: týž dodavatel jinak zapsaný → odkaz do registru i návrh kategorie zůstanou“.
- **Volím:** zrušit a nepřepočítat. Odkaz a návrh kategorie by jinak dál ukazovaly na původního dodavatele
  a jeho kategorii.
- **Když to má být jinak:** zachovat je — v `app.potvrdit_navrh_precteni` vypustit nulování `dodavatel_id`,
  `dodavatel_slouceni` a `kategorie_navrh`. Hrozí ale, že faktura dostane špatnou kategorii. Otočí se kontrola
  `krok118` „potvrzení: jiný dodavatel → odkaz do registru i návrh kategorie zrušené“.

## 247. Nejdřív vzorek 20 nejstarších faktur, dávka až po něm?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8; týž den po kontrole upraveno — dřív měl vzorek vždy přesně
20 faktur, teď nejvýš 20).

- **Teď:** nové přečtení fronty ke kontrole přes AI (Faktury → Přečíst frontu znovu) začíná vzorkem.
  - Vzorek má nejvýš 20 faktur. Když se zadá méně, platí menší počet; appka zadá méně, když je ve frontě méně
    faktur, které jde přečíst.
  - Čte se od nejstarších: podle času, kdy byla faktura zapsaná do evidence (`vytvoreno_kdy`), ne podle data
    vystavení. U faktur převedených ze staré samostatné databáze Faktur je to čas zápisu tam — převod ho
    přenáší (`lib/faktury-prevod.ts`).
  - Dávku na zbytek fronty jde spustit až po dokončeném vzorku. Hlídá to appka (formulář dávky ukáže až
    potom) i databáze: dávku před vzorkem odmítne chybou 23514 (kód „porušené pravidlo“) s hláškou „Nejdřív
    přečtěte vzorek 20 faktur a zkontrolujte výsledky…“.
  - Dokončený vzorek prošel svůj počet faktur, nebo mu faktury ve frontě došly. Vzorek, který se zastavil
    (ručně, došel mu rozpočet, chyby), se nepočítá. Stačí jeden dokončený vzorek, další čtení už můžou být
    dávky.
  - V kódu `ROZHODNOUT (otázka 247)` v migraci `20261210170000_precteni_znovu.sql` (u
    `app.precteni_zalozit_beh` a u `public.precteni_zabrat`, která vybírá další fakturu ke čtení) a ve
    stránce `app/[rozsah]/finance/faktury/precteni/page.tsx`. Počet 20 má appka v `POCET_VZORKU`
    v `lib/faktury-precteni-odhad.ts`.
  - Hlídají to kontroly scénáře `krok118` (databázový scénář `supabase/tests/krok118_scenar.sql`) „spuštění:
    dávka před vzorkem neprojde…“, „spuštění: vzorek má nejvýš 20 faktur (zadáno 25)…“, „firma C: vzorek se
    zadaným počtem 1 má max_pocet 1, ne 20 — menší zadaný počet platí…“, „zabrání: první je nejstarší
    faktura se souborem (q1)…“, „zabrání: pořadí podle stáří…“ a „dávka po dokončeném vzorku jde spustit…“.
- **Volím:** vzorek 20 a dávku až po něm, jak chce zadání Fáze 0 (`docs/finance-faze0-zadani.md`, krok 8):
  hromadná dávka až po schválení majitelem, předtím zkouška na vzorku 20 kusů. Na vzorku je vidět, jak AI
  čte, dřív než se zaplatí celá fronta. Menší zadaný počet platí, protože je to počet, se kterým člověk
  souhlasil.
- **Když to má být jinak:**
  - jiná velikost vzorku: číslo 20 v `app.precteni_zalozit_beh` (nová migrace; číslo stojí i v hlášce
    „Nejdřív přečtěte vzorek 20 faktur…“) a `POCET_VZORKU`. Otočí se kontrola „spuštění: vzorek má nejvýš
    20 faktur (zadáno 25)…“ a node kontrola (automatický test mimo databázi, který čte kód aplikace;
    `scripts/finance-precteni.test.mjs`) „vzorek …: rozpočet 7,81 USD…“;
  - jiné pořadí: řazení v `public.precteni_zabrat`. Otočí se „zabrání: pořadí podle stáří…“;
  - dávka bez vzorku: vypustit podmínku v `app.precteni_zalozit_beh` a na stránce. Otočí se „spuštění: dávka
    před vzorkem neprojde…“.

## 248. Jaké meze má jedno čtení: počet faktur, rozpočet a rychlost?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8).

- **Teď:** každé čtení (vzorek i dávka) má tři meze. Databáze je hlídá dvakrát: při založení čtení
  (`app.precteni_zalozit_beh`, s českou hláškou) a jako CHECK v tabulce `faktury_precteni_behy` (CHECK =
  pravidlo, které databáze ověří u každého zápisu a nevyhovující zápis odmítne):
  - nejvýš 1000 faktur (`faktury_precteni_behy_max_pocet`);
  - rozpočet (strop ceny) nejvýš 250 USD (`faktury_precteni_behy_strop`; databáze počítá v mikro-USD,
    1 USD = 1 000 000);
  - rychlost 1–30 faktur za minutu (`faktury_precteni_behy_za_minutu`). Vzorek appka spouští vždy
    s rychlostí 6 za minutu (jedna faktura za 10 s), u dávky jde rychlost nastavit, předvyplněných je 6.
  - Appka pošle v jedné dávce nejvýš 640 faktur (`MAX_POCET_DAVKY` v `lib/faktury-precteni-odhad.ts`). To
    číslo se počítá: 250 USD děleno horní mezí ceny faktury o 2 stranách (asi 0,39 USD, otázka 249).
    Databáze by pustila až 1000, ale rozpočet nad 250 USD ne. Je-li ve frontě víc, obrazovka řekne, že zbytek
    přečte další dávka.
  - Rozpočet spočítá server z počtu faktur (`odhadFronty`); formulář jen potvrzuje částku, kterou člověk viděl
    a odsouhlasil. Když nesedí (fronta se mezitím změnila), čtení se nespustí. Vzorek 20 faktur má rozpočet
    7,81 USD.
  - V kódu `ROZHODNOUT (otázka 248)` u `MAX_POCET_DAVKY` v `lib/faktury-precteni-odhad.ts`; meze tabulky jsou
    v migraci `20261210170000_precteni_znovu.sql`.
  - Hlídají to kontroly `krok118` „spuštění: strop 0, strop nad 250 USD, 31 za minutu a neznámý druh
    neprojdou“ a „zabrání: hned další čeká na limit za minutu (6/min = 10 s)…“ a node kontroly
    (`scripts/finance-precteni.test.mjs`) „dávka nejvýš … faktur, aby rozpočet nepřekročil 250 USD“,
    „rozpočet nikdy přes strop databáze (250 USD)“ a „akce spustit: strop počítá server z počtu
    (odhadFronty), z formuláře jen ke shodě“. Mez 1000 faktur vlastní kontrolu nemá.
- **Volím:** tyhle meze. Strop 250 USD omezuje, kolik může jedno spuštění nejvýš stát (přerůst ho může
  nejvýš o jednu fakturu, otázka 249); zadání Fáze 0 chce čtení dávkově a s limitem rychlosti
  (`docs/finance-faze0-zadani.md`, krok 8). Dávka nejvýš 640, aby se rozpočet celé dávky vešel pod 250 USD.
- **Když to má být jinak:** jiné meze = nová migrace s jinými CHECKy `faktury_precteni_behy` a stejnými čísly
  v `app.precteni_zalozit_beh`. Jiný strop i v `MAX_STROP_MIKRO_USD` v `lib/faktury-precteni-odhad.ts`
  (`MAX_POCET_DAVKY` se z něj přepočítá sám) a v textech akce `spustitPrecteni` a stránky, které 250 USD
  jmenují. Jiná mez počtu i v `MAX_POCET_DAVKY` (bere nejvýš 1000). Jiná rychlost i v akci `spustitPrecteni`
  a ve formuláři stránky. Otočí se kontrola „spuštění: strop 0, strop nad 250 USD…“ a node kontroly „dávka
  nejvýš … faktur…“ (čeká přesně 640) a „rozpočet nikdy přes strop databáze (250 USD)“.

## 249. Kolik stran AI přečte a z kolika stran se počítá rozpočet?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8; týž den po kontrole upraveno — dřív se PDF s nezjištěným
počtem stran četlo s rezervací za 20 stran a rozpočet se neměl překročit nikdy).

- **Teď:**
  - AI čte nejvýš 20 stran (`MAX_STRAN` v `lib/faktury-precteni-odhad.ts`). Delší PDF a PDF, u kterého počet
    stran nejde zjistit (třeba nečitelné), se AI vůbec nepošle. Doklad se přeskočí s důvodem („Doklad má …
    stran — AI čte nejvýš 20 (cena)…“ nebo „Počet stran PDF nejde zjistit…“), zůstane ve frontě k ručnímu
    vyřízení a je vidět v části Nepřečteno.
  - Rozpočet čtení se počítá z horní meze ceny za 2 strany na fakturu (`STRAN_DO_STROPU`, asi 0,39 USD
    na fakturu).
  - Před každou fakturou se z rozpočtu odečte (rezervuje) její vlastní horní mez podle skutečného počtu stran
    (`public.precteni_rezervovat`). Když se nevejde, čtení skončí „Došel rozpočet“ a faktura se přečte příště.
    Delší faktura si vezme víc, takže se poslední faktury do rozpočtu nemusí vejít.
  - Skutečnou cenu zná až odpověď AI. Když faktura stála víc, než se pro ni rezervovalo, nebo skutečná cena
    dosáhla rozpočtu, databáze čtení hned zastaví (`public.precteni_zapsat`). Rozpočet tak může přerůst
    nejvýš o tu jednu fakturu; obrazovka to říká v části Kolik to bude stát.
  - V kódu `ROZHODNOUT (otázka 249)` dvakrát v `lib/faktury-precteni-odhad.ts` (u `MAX_STRAN`
    a `STRAN_DO_STROPU`).
  - Hlídají to node kontroly „odhad dokladu: 20 stran se ještě čte“, „odhad dokladu: 21 stran → přeskočit
    s důvodem“, „odhad dokladu: nezjištěný počet stran → přeskočit s důvodem (cena by nešla omezit)“, „PDF
    s nezjištěným počtem stran → přeskočeno, AI ani rezervace se nevolá…“, „horní mez dvou stran (strop na
    doklad) = 390 272 µUSD…“ a „stránka: rozpočet může přerůst o jednu fakturu, PDF s nezjištěným počtem
    stran se nečte…“ a kontroly `krok118` „rozpočet: druhý by strop překročil — false, AI se nevolá, běh
    zastaven „Došel rozpočet"…“, „skutečná cena nad rezervací: návrh se uloží, běh se hned zastaví…“
    a „skutečná cena na stropu: běh se zastaví…“.
- **Volím:** 20 stran, faktura restaurace jich má 1–3. PDF s nezjištěným počtem stran nečíst, protože jeho
  cenu nejde předem omezit (rezervace by byla jen hádaná). Rozpočet ze 2 stran na fakturu; delší faktura si
  při rezervaci vezme víc.
- **Když to má být jinak:**
  - jiný `MAX_STRAN`: změní se, která PDF AI ještě čte, a tím i kolik si nejdelší čtená faktura vezme při
    rezervaci. Rozpočet čtení ani `MAX_POCET_DAVKY` se tím nezmění. Otočí se node kontroly „odhad dokladu: 21
    stran…“, „odhad dokladu: 20 stran se ještě čte“ a „neznámý počet stran → horní mez za 20 stran…“;
  - jiný `STRAN_DO_STROPU`: změní se rozpočet každého čtení (vzorek dnes 7,81 USD) i nejvyšší počet faktur
    v dávce (`MAX_POCET_DAVKY`, dnes 640, otázka 248). Otočí se node kontroly „vzorek …: rozpočet 7,81
    USD…“, „dávka nejvýš … faktur…“ (čeká přesně 640) a kontrola rozpočtu celé fronty v tomtéž testu;
  - kontrola „horní mez dvou stran…“ počítá pevně 2 strany a neotočí se ani jednou z těch změn;
  - číst i PDF s nezjištěným počtem stran by znamenalo rezervovat naslepo horní mez za 20 stran (tak to bylo
    před úpravou); otočily by se obě kontroly o nezjištěném počtu stran a kontrola „stránka: rozpočet může
    přerůst o jednu fakturu…“ (obrazovka by musela říkat něco jiného).

## 250. Kterou fakturu potvrzení návrhu odmítne?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8; týž den po kontrole rozšířeno — přibylo, že potvrzení
přepíše jen fakturu ve stavu „Nutná ruční kontrola…“ nebo „Ke schválení“).

- **Teď:** návrh z nového přečtení přepíše fakturu až potvrzením člověka (`app.potvrdit_navrh_precteni`
  v migraci `20261210170000_precteni_znovu.sql`). Potvrzení odmítne (chyba 23514) fakturu:
  - která se od přečtení změnila: jiný stav, vyřízená z fronty, v archivu, nebo jiný kterýkoli údaj, který
    potvrzení přepisuje (dodavatel, IČO, číslo faktury, variabilní symbol, částka, měna, data, účet).
    Porovnává se otisk faktury z chvíle přečtení (`app.precteni_otisk`);
  - s možnou nebo potvrzenou duplicitou — o té se rozhoduje dřív (krok 7);
  - se spárovanou platbou nebo ruční úhradou;
  - ve kterémkoli stavu kromě „Nutná ruční kontrola…“ a „Ke schválení“. Ve frontě ke kontrole totiž může být
    i faktura schválená nebo zaplacená: převod (přenos Faktur ze staré samostatné databáze do Foodtabu)
    kopíruje příznak „ke kontrole“ nezávisle na stavu. „Ke kontrole úhrady“, „Neuhrazeno“, „Uhrazeno“
    a „Částečně uhrazeno“ (i bez záznamu platby — zaplacenou ve staré databázi), „Odmítnuto“ ani upomínku
    potvrzení nepřepíše.
  - Stejné pravidlo o stavech (`app.precteni_stav_k_prepsani`) platí i pro výběr faktur ke čtení
    (`public.precteni_zabrat`) a pro přehled fronty (`app.precteni_prehled`, počítá je jako blokované):
    takové faktury se vůbec nečtou, čtení by se zaplatilo zbytečně.
  - Odmítnutá faktura zůstane ve frontě beze změny; návrh jde zahodit a fakturu vyřídit ručně.
  - V kódu `ROZHODNOUT (otázka 250)` v téže migraci, u `app.precteni_stav_k_prepsani` a v popisu
    `app.potvrdit_navrh_precteni`.
  - Hlídají to kontroly `krok118` „potvrzení: změněný stav faktury neprojde…“, „potvrzení: archivovaná
    faktura neprojde…“, „potvrzení: možná duplicita neprojde…“, „potvrzení: spárovaná faktura neprojde…“,
    „potvrzení: už schválená nebo zaplacená faktura (Uhrazeno, Ke kontrole úhrady) neprojde a zůstane, jak
    byla…“, „potvrzení: odmítnuté faktury zůstaly beze změny ve frontě“ a „zabrání: bez souboru, cizí
    soubor, archiv, mimo frontu, možnou duplicitu, spárovanou ani už schválenou nebere…“.
- **Volím:** přepsat jen dosud neschválenou fakturu, která se od přečtení nezměnila. Zaplacená faktura ze
  staré databáze by se jinak vrátila mezi neschválené a mohla se zaplatit podruhé. Návrh přečtený nad jinou
  podobou faktury neplatí — mezitím ji mohl někdo upravit nebo vyřídit.
- **Když to má být jinak:** povolené stavy se mění na jednom místě, v `app.precteni_stav_k_prepsani`; změna
  platí najednou pro výběr ke čtení, přehled i potvrzení. Otočí se kontroly „potvrzení: už schválená nebo
  zaplacená faktura…“ a „zabrání: bez souboru, cizí soubor, archiv…“.

## 251. Kdo smí čtení spustit, pokračovat v něm a zastavit ho?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8).

- **Teď:**
  - Spustit vzorek i dávku smí jen majitel firmy. Databáze to rozhoduje v `app.precteni_zalozit_beh`
    (`app.is_owner`) a jinému odmítne chybou 42501 (kód „chybí oprávnění“) s hláškou „Přečíst faktury znovu
    přes AI může spustit jen majitel firmy — čtení stojí peníze.“ Appka se ptá předem (`smiSpustitPrecteni`
    v `lib/faktury-precteni-davka.ts`) a formuláře spuštění ukáže jen majiteli; ostatní uvidí „Čtení spouští
    jen majitel firmy — stojí peníze za AI.“
  - Pokračovat smí taky jen majitel. Čtení pohání otevřená obrazovka majitele: po jednotlivých fakturách volá
    akci `pokracovatVCteni`, která majitele ověří dřív, než pustí další fakturu. Výběr faktury, rezervaci
    ceny a zápis výsledku smí jen služba (serverová úloha, ne přihlášený člověk), přihlášenému je databáze
    odmítne. Ostatní vidí jen čísla průběhu („Čtení pohání obrazovka majitele.“). Když majitel obrazovku
    zavře, další faktury se nečtou.
  - Zastavit smí majitel nebo ten, kdo má právo „Zadávat, schvalovat a mazat faktury“ (`faktury.manage`) za
    celou firmu (`app.precteni_zastavit_beh`). Zastavení jen šetří peníze; výsledky faktur, které AI už čte,
    se ještě zapíšou.
  - V kódu `ROZHODNOUT (otázka 251)` u `smiSpustitPrecteni` v `lib/faktury-precteni-davka.ts`; totéž popisuje
    hlavička `app/[rozsah]/finance/faktury/precteni/akce.ts` a komentář u `app.precteni_zalozit_beh`
    v migraci `20261210170000_precteni_znovu.sql`.
  - Hlídají to kontroly `krok118` „spuštění: správce faktur (ne majitel) — 42501, jen majitel“, „spuštění:
    čtenář Faktur — 42501“, „spuštění: majitel cizí firmy pro firmu A — 42501“, „zabrání a zápis výsledku
    přihlášený nespustí (ani majitel) — 42501“, „zastavení: cizí čtenář ne (42501), majitel ano“ a „dávka
    firmy A po dokončeném vzorku jde spustit, správce faktur ji smí zastavit…“ a node kontroly „jen majitel:
    správce bez majitelství nespustí“, „akce spustit: ověří majitele dřív, než založí běh“, „akce pokračovat:
    ověří majitele dřív, než pustí kolo klientem služby“, „migrace: založení běhu jen pro app.is_owner, dřív
    než insert“, „stránka: formuláře spuštění jen ve větvi majitele“ a „stránka: průběh (volání kol) jen pro
    majitele“.
- **Volím:** spouštět a pokračovat jen majitel, protože každá faktura stojí peníze za AI a zadání Fáze 0
  pouští hromadnou dávku až po schválení majitelem. Zastavit smí i správce Faktur — zastavením se nic
  neutratí.
- **Když to má být jinak:** má-li spouštět i správce Faktur, změní se kontrola majitele
  v `app.precteni_zalozit_beh` (nová migrace), `smiSpustitPrecteni` a větve stránky, které formuláře a průběh
  ukazují jen majiteli. Otočí se kontroly „spuštění: správce faktur (ne majitel)…“, „jen majitel: správce
  bez majitelství nespustí“, „migrace: založení běhu jen pro app.is_owner…“ a obě kontroly stránky.

## 252. Kdo smí návrh z nového přečtení potvrdit nebo zahodit?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8).

- **Teď:** potvrdit i zahodit návrh smí ten, kdo má právo „Zadávat, schvalovat a mazat faktury“
  (`faktury.manage`) za celou firmu; majitel ho má, když je ve firmě zařazený za celou firmu. Rozhoduje
  databáze (`app.potvrdit_navrh_precteni`, `app.zamitnout_navrh_precteni` v migraci
  `20261210170000_precteni_znovu.sql`), jinému odmítne chybou 42501. Akce `potvrditNavrhPrecteni`
  a `zahoditNavrhPrecteni` se ptají předem a tlačítka vidí jen ten, kdo právo má; ostatní uvidí větu, kdo
  návrh potvrdit smí.
  - Potvrzení nic neschvaluje ani neplatí: faktura dostane přečtené údaje a stav vždy „Ke schválení“, nikdy
    schválený ani zaplacený. Cílový stav z formuláře appka nebere. Zahození nechá fakturu ve frontě, jak
    byla. Ani jedno už nestojí nic za AI.
  - Po sloučení s krokem 4 (větev `finance-faze0`) jsou funkce kroku 8 beze změny. Fakturu v „Ke schválení“
    schválí až ten, kdo má navíc právo „Schvalovat nákupy a platby“ (majitel vždy) a částka je v jeho limitu
    (`app.schvalit_fakturu` se ptá `app.smi_schvalit`).
  - V kódu `ROZHODNOUT (otázka 252)` u `potvrditNavrhPrecteni`
    v `app/[rozsah]/finance/faktury/precteni/akce.ts`.
  - Hlídají to kontroly `krok118` „potvrzení: čtenář Faktur — 42501 (právo Zadávat, schvalovat a mazat
    faktury)“, „potvrzení: správce faktur potvrdí — výsledek „Ke schválení"…“, „potvrzení: NIKDY schválený
    ani zaplacený stav…“ a „zahození: čtenář ne (42501), správce ano, podruhé ani použitý ne“ a node kontroly
    „akce potvrdit/zahodit: právo faktury.manage za celou firmu“ a „akce potvrdit: cílový stav z formuláře
    nebere (jen id návrhu)“.
- **Volím:** nejen majitel. Potvrzení nic neschvaluje ani neplatí a AI už nestojí nic dalšího, takže stačí
  právo správce Faktur.
- **Když to má být jinak:** přísněji (třeba jen majitel) = změnit kontrolu práva
  v `app.potvrdit_navrh_precteni` a `app.zamitnout_navrh_precteni` (nová migrace) i v obou akcích. Otočí se
  kontroly „potvrzení: správce faktur potvrdí…“ a „zahození: čtenář ne (42501), správce ano…“ a node
  kontrola „akce potvrdit/zahodit: právo faktury.manage za celou firmu“.

## 253. Je neověřený účet dodavatele při novém přečtení jen poznámka?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8).

- **Teď:** kontrola nového přečtení (`zkontrolovatPrecteni` v `lib/faktury-precteni-kontrola.ts`) ověří
  číslo účtu dodavatele stejně jako příjem faktur (`overitUcetDodavatele` v `lib/faktury-prijem-jadro.ts`).
  Porovná ho s účty z faktur téhož IČO, které prošly schválením (stavy „Ke kontrole úhrady“, „Neuhrazeno“,
  „Uhrazeno“, „Částečně uhrazeno“, bez duplicit).
  - Když tam účet není — dodavatel takovou fakturu nemá, doklad nemá IČO, nebo se účet liší od dřívějších —,
    je to při novém přečtení jen poznámka. Návrh jde potvrdit a text („Účet dodavatele zatím není ověřený
    žádnou schválenou fakturou…“, nebo „Číslo účtu se liší od dřívějších schválených faktur tohoto
    dodavatele… (častý podvod)“) zůstane po potvrzení v poznámce faktury. Ve frontě Ke schválení ho
    schvalovatel uvidí pod „Proč se AI zeptala“.
  - Při prvním příjmu je totéž důvod: faktura jde „Ke schválení“ s důvodem, nikdy rovnou k úhradě.
  - Neplatné číslo účtu (špatný tvar nebo kontrolní součet) je důvod i při novém přečtení — hlásí ho kontrola
    příjmu (`zkontrolovatVytezeni` v `lib/faktury-prijem-kontrola.ts`). Návrh pak skončí „ke kontrole“,
    potvrdit nejde a faktura zůstane ve frontě.
  - V kódu `ROZHODNOUT (otázka 253)` v `lib/faktury-precteni-kontrola.ts` (bod 7, účet dodavatele).
  - Hlídá to node kontrola „neověřený účet dodavatele je jen poznámka…“. Zkouší jen dodavatele, který žádnou
    schválenou fakturu nemá; účet odlišný od dřívějších ani neplatný účet nemají při novém přečtení vlastní
    kontrolu.
- **Volím:** poznámku. Potvrzený návrh dá fakturu stejně jen do „Ke schválení“ — tam skončí i faktura
  s neověřeným účtem při prvním příjmu — a schvalovatel poznámku vidí.
- **Když to má být jinak:** udělat z neověřeného (nebo jen z odlišného) účtu důvod
  v `lib/faktury-precteni-kontrola.ts`. Víc návrhů pak skončí „ke kontrole“: nepůjdou potvrdit a faktury
  zůstanou ve frontě k ručnímu vyřízení. Otočí se kontrola „neověřený účet dodavatele je jen poznámka…“.

## 254. Chybějící datum vystavení, DUZP nebo splatnost při novém přečtení: poznámka, nebo důvod?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8; týž den po kontrole upraveno zadání pro AI — údaj, který
na dokladu není, vrací bez důvodu; 8. 12. doplněna výjimka pro povinné údaje, otázka 259).

- **Teď:** když AI při novém přečtení faktury z fronty ke kontrole nenajde datum vystavení, DUZP (datum
  uskutečnění zdanitelného plnění) nebo datum splatnosti, je to jen poznámka („Chybí datum vystavení“, „Chybí
  DUZP“, „Chybí datum splatnosti“). Návrh jde potvrdit a člověk poznámku při potvrzení vidí. Rozhoduje bod 6
  v `zkontrolovatPrecteni` (`lib/faktury-precteni-kontrola.ts`), tam je i značka `ROZHODNOUT`.
  - Zadání pro AI (`lib/faktury-precteni-znovu.ts`) říká, že údaj, který na dokladu vůbec není (třeba
    faktura bez DUZP), AI vrátí prázdný, bez důvodu a bez žádosti o kontrolu.
  - Důvodem ke kontrole dál zůstává datum, které na dokladu je, ale není platné, splatnost dřív než datum
    vystavení a datum vystavení víc než 2 dny v budoucnosti (kontrola příjmu v
    `lib/faktury-prijem-kontrola.ts`).
  - Výjimka — co na faktuře být musí: číslo faktury, dodavatel a částka k úhradě. Když chybí, je to důvod
    („Na dokladu jsem nenašel číslo faktury…“, „Nepoznal jsem dodavatele“, „Na dokladu jsem nenašel název
    dodavatele, jen IČO…“, „Chybí částka k úhradě — doplňte ji ručně“). Kód je hlídá sám, ať AI kontrolu
    žádá, nebo ne (u čísla faktury a názvu dodavatele viz otázka 259).
  - Databáze data u návrhu nehlídá: CHECK návrhu (pravidlo, které tabulka hlídá při každém zápisu) je
    nechce. Při potvrzení zůstane u faktury datum, které už měla (otázka 245).
  - Node kontrola (automatický test mimo databázi, který pouští kód aplikace;
    `scripts/finance-precteni.test.mjs`) „chybějící data jsou jen poznámka“ měří DUZP a splatnost. Chybějící
    datum vystavení žádná kontrola jmenovitě neměří.
- **Volím:** poznámka. Tyhle údaje na účtenkách, drobných nákupech a u zahraničních dodavatelů často nejsou
  a doklad by jinak zbytečně šel k člověku.
- **Když to má být jinak:** v bodě 6 `zkontrolovatPrecteni` změnit poznámku na důvod a vyřadit datum
  vystavení, DUZP a splatnost ze seznamu `MUZE_CHYBET` (údaje, které smějí chybět). Návrhů k potvrzení ubude
  a víc faktur zůstane ve frontě k ruční kontrole. Otočí se node kontroly „chybějící data jsou jen poznámka“,
  „AI podle zadání (chybí IČO, odběratel, DUZP, VS — null bez důvodu) → návrh…“, „holé „žádá kontrolu",
  chybí jen nepovinné údaje → návrh s poznámkou…“ a „AI bez IČO, odběratele a DUZP, holé „žádá kontrolu" →
  návrh s poznámkou…“.

## 255. „Celkem s DPH“ se liší od částky k úhradě: ke kontrole, nebo jen upozornit?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8).

- **Teď:** AI při novém přečtení vrací dvě částky: částku k úhradě (po odečtení zaplacených záloh a po
  zaokrouhlení) a „celkem s DPH“ (celá částka dokladu před odečtením záloh; když na dokladu zvlášť není, je
  stejná jako částka k úhradě). Když se liší o víc než 1 Kč, jde návrh ke kontrole s důvodem „Celkem s DPH
  (…) se liší od částky k úhradě (…) o víc než 1 Kč — zaplacená záloha? Zkontrolujte ručně“ a faktura
  zůstává ve frontě. Když AI „celkem s DPH“ nevrátí, nic se neporovnává. Rozhoduje bod 5 v
  `zkontrolovatPrecteni` (`lib/faktury-precteni-kontrola.ts`), tam je i značka `ROZHODNOUT`. Hranice 1 Kč je
  konstanta `TOLERANCE_HALERU`, společná se součtem rozpisu DPH a s DPH řádku (otázka 241). Databáze tohle
  nehlídá — „celkem s DPH“ do návrhu vůbec neukládá.
- **Volím:** ke kontrole. Rozdíl bývá zaplacená záloha nebo zaokrouhlení a co z toho to je, má rozhodnout
  člověk.
- **Když to má být jinak:** brát částku k úhradě a rozdíl jen ukázat jako poznámku — v bodě 5
  `zkontrolovatPrecteni` změnit důvod na poznámku. Otočí se node kontrola „celkem s DPH ≠ k úhradě (záloha) →
  ke kontrole“.
  - Pozor: rozpis DPH se dál porovnává s částkou k úhradě (otázka 241). Když rekapitulace DPH na dokladu
    odpovídá celé částce před odečtením zálohy, půjde návrh ke kontrole i tak, kvůli součtu. Tak je to
    i v příkladu se zálohou v téhle node kontrole.

## 256. Faktury jen s odkazem na OneDrive: číst, nebo ne?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8).

- **Teď:** nové přečtení bere jen faktury, které mají soubor ve Foodtabu: přílohu ve složce firmy, nebo
  soubor z evidence příjmu z e-mailu (`app.precteni_soubor` v migraci `20261210170000_precteni_znovu.sql`).
  Faktury jen s odkazem na OneDrive se nečtou a z OneDrive se nic nestahuje (otázka 101). Obrazovka Faktury
  → Přečíst frontu znovu je ukazuje zvlášť: „Bez souboru … (z toho … jen s odkazem na OneDrive — ty AI
  nečte)“. Značka `ROZHODNOUT` je v hlavičce stránky `app/[rozsah]/finance/faktury/precteni/page.tsx`.
  - Měří to kontroly `krok118` (databázový scénář `supabase/tests/krok118_scenar.sql`) „přehled (čtenář
    Faktur): 17 ve frontě, 14 se souborem, 3 bez, 1 jen OneDrive…“ a „zabrání: bez souboru, cizí soubor,
    archiv, mimo frontu, možnou duplicitu, spárovanou ani už schválenou nebere…“ (čísla jsou ze scénáře).
  - V ostré databázi dnes žádná faktura ve frontě soubor ve Foodtabu nemá (otázka 101), takže se teď
    nepřečte nic.
  - Odhad ceny pro celou dnešní frontu — obvykle 45,53 USD, nejvýš 194,66 USD a rozpočet běhu (strop z horní
    meze dvou stran na doklad) 211,53 USD — proto platí, jen kdyby faktury soubory měly. Počítá ho
    `lib/faktury-precteni-odhad.ts` a hlídají ho node kontroly odhadu fronty.
- **Volím:** z OneDrive nic nestahovat. Krok 8 je připravený a čte jen to, co už ve Foodtabu je; jak soubory
  do Foodtabu dostat, řeší otázka 101.
- **Když to má být jinak:** soubory z OneDrive je potřeba nejdřív dostat do úložiště Foodtabu — to je
  samostatná práce mimo krok 8 (možné cesty jsou v otázce 101). Když se soubor uloží jako příloha faktury ve
  složce firmy, `app.precteni_soubor` ho najde a čtení se měnit nemusí. Teprve potom platí odhad 45,53 /
  194,66 / 211,53 USD.

## 257. Kdy se čtení samo zastaví?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8; týž den po kontrole doplněno nedokončené čtení).

- **Teď:** čtení (běh) se samo zastaví:
  - hned při chybě účtu AI (došel kredit, vyčerpaný limit útraty, zablokovaná organizace, nedostupný model,
    neplatný klíč nebo klíč bez oprávnění) a když na serveru chybí klíč k AI. Doklad se vrátí do fronty
    a další se už nečte; při chybě účtu se AI zavolá jen jednou, bez klíče se k AI nic neodešle
    (`lib/faktury-precteni-davka.ts`).
  - po třech chybách čtení po sobě. Počítá se chyba AI (trvalá i dočasná — po dočasné se doklad vrátí do
    fronty), soubor, který se nepodařilo stáhnout z úložiště, kolo, které spadlo (před zavoláním AI se doklad
    vrátí, po něm je to chyba u dokladu), a nedokončené čtení. Přečtený doklad (i návrh ke kontrole)
    počítadlo vynuluje; přeskočený doklad (soubor se AI neposlal) ho nemění. Hlídá to databáze
    v `public.precteni_zapsat` a `public.precteni_zabrat`.
  - Nedokončené čtení: položka „zabráno“ (doklad, který čtení vzalo), ke které do 10 minut nepřišel výsledek
    (kolo spadlo, vypršel čas stránky, výpadek sítě), se uzavře jako chyba s důvodem „Čtení se nedokončilo…“
    a počítá se do chyb po sobě. Uzavře ji `app.precteni_nedokoncene` při dalším zabrání dokladu i při
    založení dalšího běhu. Faktura se automaticky znovu nečte (AI se mohla zaplatit) a zůstává ve frontě
    (otázka 243).
  - Značka `ROZHODNOUT` je v migraci `20261210170000_precteni_znovu.sql` u `app.precteni_nedokoncene`
    a u `public.precteni_zapsat`.
- **Volím:** zastavit brzy, protože každé volání AI stojí peníze. Chyba účtu nebo klíče se týká celého účtu,
  ne dokladu, proto stačí jedna a druhý pokus se nedělá. 10 minut proto, že jedno kolo trvá nejvýš minutu —
  po 10 minutách už výsledek nepřijde.
- **Když to má být jinak:** počet chyb po sobě (3) se mění v `public.precteni_zapsat`
  a `public.precteni_zabrat`, lhůta 10 minut v `app.precteni_nedokoncene` a zastavení po chybě účtu či
  chybějícím klíči v dávce (`lib/faktury-precteni-davka.ts`). Podle toho, co se změní, se otočí:
  - kontroly `krok118` „chyby po sobě: po dvou (chyba + vrácený) běh ještě běží…“, „tři chyby po sobě: běh
    zastavený, odmítnutý doklad zaplacený a znovu se nečte…“, „nedokončené čtení: položka zabraná přes
    10 minut se při zabrání uzavře jako chyba s důvodem, čerstvá zůstane…“, „nedokončené čtení: tři chyby po
    sobě (i nedokončené) běh zastaví a zabrání nic nevezme…“ a „nedokončené čtení: založení dalšího běhu
    uzavře visící položku zastaveného běhu jako chybu…“ (scénář nechává položku viset 11 minut);
  - node kontroly „chyba účtu: AI zavolaná jen jednou, běh zastavený…“, „chyba účtu: doklad se vrátil do
    fronty…“ a „bez klíče: zastaveno po prvním dokladu s větou o klíči…“.

## 258. Návrh ke kontrole nejde potvrdit a údaje faktury se v aplikaci opravit nedají — kam s ním?

**Vzniklo:** 7. 12. 2026 (Finance Fáze 0, krok 8, po kontrole; 8. 12. upravena hláška databáze u IČO firmy).

- **Teď:** návrh „ke kontrole“ (kontrola našla důvod: součet, sazbu, IČO…) potvrdit nejde. Tlačítko
  „Potvrdit“ má jen návrh k potvrzení a databáze (`app.potvrdit_navrh_precteni`) návrh ke kontrole odmítne
  hláškou „Tenhle návrh má důvody ke kontrole — potvrdit nejde. Zkontrolujte doklad a fakturu vyřiďte ve
  frontě ručně.“
  - Údaje faktury (částku, dodavatele a další) aplikace opravit neumí: přihlášený je v databázi přímo měnit
    nesmí (hlídá kontrola `krok118` „katalog: grant UPDATE na faktury se nerozšířil…“) a seznam faktur
    neumí otevřít jednu fakturu podle id.
  - Obrazovka Faktury → Přečíst frontu znovu proto u návrhu ke kontrole nabízí „Vyřídit ve frontě“ (seznam
    faktur, fronta ke kontrole), „Zadat fakturu ručně“ (obrazovka Faktury → Zadat fakturu ručně) a „Zahodit
    návrh“. Text pod nadpisem oddílu „Přečteno, ale nesedí“ radí: návrh zahoďte a fakturu vyřiďte ve frontě
    (není to faktura, smazat), nebo ji podle souboru zadejte znovu ručně.
  - Stejně vede i hláška databáze, když je IČO dodavatele IČO vaší firmy: „… Návrh zahoďte a fakturu vyřiďte
    ve frontě ručně.“ Do 8. 12. radila „Opravte fakturu ručně“, což aplikace neumí.
  - Zahodit návrh (i ke kontrole) smí ten, kdo má právo „Zadávat, schvalovat a mazat faktury“ za celou firmu
    (`app.zamitnout_navrh_precteni`). Faktura zůstává ve frontě beze změny.
  - Značka `ROZHODNOUT` je ve stránce `app/[rozsah]/finance/faktury/precteni/page.tsx` (u tlačítek návrhu
    ke kontrole a u textu „Přečteno, ale nesedí“). V migraci `20261210170000_precteni_znovu.sql` je u hlášky
    o IČO firmy jen odkaz na otázku, bez značky.
- **Volím:** neslibovat nic, co aplikace neumí. Obrazovka i hláška databáze vedou jen tam, kde se faktura dá
  opravdu vyřídit, a návrh jde zahodit.
- **Když to má být jinak:** nová databázová funkce „potvrdit s opravou“ (RPC — funkce v databázi, kterou
  aplikace volá) s formulářem: člověk upraví hodnoty návrhu a projdou stejné kontroly jako nové přečtení. Je
  to nová funkce, ne úprava. Změní se i obrazovka u návrhu ke kontrole: upravit se musí node kontrola
  „stránka: návrh ke kontrole vede do fronty a na ruční zadání (žádné „Opravit u faktury")“ a podle nové
  hlášky i kontrola `krok118` „potvrzení: IČO dodavatele = IČO firmy neprojde a hláška vede do fronty, ne
  k opravě faktury…“.

## 259. Které údaje musí nové přečtení mít, aby šlo potvrdit?

**Vzniklo:** 8. 12. 2026 (Finance Fáze 0, krok 8, po kontrole oprav; týž den ve 3. kole kontroly doplněna
zkouška návrhu s IČO).

- **Teď:** chybějící číslo faktury a chybějící název dodavatele jsou důvod ke kontrole, i když AI kontrolu
  nežádá. Vyplněné IČO dodavatele chybějící číslo ani název nenahradí.
  - Zadání pro AI (`lib/faktury-precteni-znovu.ts`) říká, že číslo dokladu, dodavatel a částka k úhradě na
    faktuře být musí a když chybí, má AI žádat kontrolu s důvodem. Kód se na to nespoléhá a hlídá to sám.
  - Hlídají to tři linie (tři na sobě nezávislá místa):
    1. bod 3b v `zkontrolovatPrecteni` (`lib/faktury-precteni-kontrola.ts`) — důvody „Na dokladu jsem
       nenašel číslo faktury…“ a „Na dokladu jsem nenašel název dodavatele, jen IČO…“;
    2. `public.precteni_zapsat` (zápis výsledku čtení v databázi) — návrh bez čísla nebo bez názvu
       dodavatele uloží jako „ke kontrole“ s důvodem „Kontrola databáze: chybí číslo faktury.“, případně
       „Kontrola databáze: chybí název dodavatele.“;
    3. CHECK `faktury_navrhy_precteni_navrh_sedi` — návrh k potvrzení bez čísla nebo bez názvu dodavatele
       neuloží nikdo.
  - Od 3. kola kontroly `krok118` ověřuje druhou i třetí linii i na návrhu s platným IČO dodavatele, ale bez
    čísla faktury.
  - Kladnou částku k úhradě, měnu, žádný důvod ke kontrole a sedící rozpis DPH chtěly `public.precteni_zapsat`
    i CHECK návrhu už předtím. Do 8. 12. jim ale stačil název dodavatele, nebo jen jeho IČO, a číslo faktury
    nechtěly.
  - Chybějící měna při platném IČO dodavatele je poznámka („Měna na dokladu není uvedená — počítá se
    v korunách (CZK) podle IČO dodavatele…“) a počítá se CZK, stejně jako v příjmu (otázka 111). Bez IČO je
    to důvod „Neznámá měna — zkontrolujte, jestli jde o koruny“.
  - Značka `ROZHODNOUT` je v `lib/faktury-precteni-kontrola.ts` (v hlavičce u důvodů i u poznámek a v bodě
    3b) a v migraci `20261210170000_precteni_znovu.sql` (u CHECK návrhu a v `public.precteni_zapsat`).
- **Volím:** číslo faktury a název dodavatele jsou povinné. Faktura bez čísla by po potvrzení prošla do „Ke
  schválení“ mimo pravidlo duplicit kroku 7 — to podle údajů hledá shodu jen s číslem faktury. Hrozila by
  dvojí platba.
- **Když to má být jinak:** změní se bod 3b, podmínky v `public.precteni_zapsat`, CHECK návrhu a kontroly
  `krok118` v oddílech 6h a 7: „povinné údaje: návrh bez čísla faktury databáze uloží jako ke kontrole
  s důvodem…“, „povinné údaje: návrh jen s IČO bez názvu dodavatele databáze uloží jako ke kontrole
  s důvodem…“, „povinné údaje: návrh bez čísla nejde potvrdit…“, „povinné údaje: návrh s platným IČO
  dodavatele, ale bez čísla faktury…“, „povinné údaje: návrh s IČO bez čísla nejde potvrdit…“, „CHECK: návrh
  k potvrzení bez čísla faktury nebo jen s IČO bez názvu dodavatele neprojde ani vlastníkovi — 23514“
  a „CHECK: návrh k potvrzení s názvem a IČO dodavatele, ale bez čísla faktury neprojde ani vlastníkovi —
  23514“. Otočí se i node kontroly „AI bez čísla faktury a bez žádosti o kontrolu → ke kontrole
  s důvodem…“, „AI bez názvu dodavatele (jen IČO) a bez žádosti o kontrolu → ke kontrole s důvodem…“,
  „AI bez čísla faktury v dávce → ke kontrole, ne návrh…“ a „odpověď modelu bez čísla faktury a bez žádosti
  o kontrolu → ke kontrole, ne návrh…“. Povolit doklady bez čísla jako návrh = víc návrhů k potvrzení, ale
  vrátí se riziko dvojí platby.
  - Kdyby chybějící měna měla být důvod i při platném IČO, stačí v bodě 3b změnit poznámku na důvod. Otočí
    se node kontrola „AI bez měny, IČO dodavatele je → návrh v CZK s poznámkou o měně…“.

## 260. Platí okno 30 dní před vystavením a 90 dní po něm i pro staré faktury?

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 9, suchý běh úklidu starých faktur).

- **Teď:** úklid bere za „jistě zaplacenou" jen fakturu, kterou banka potvrzuje stejně přísně jako
  automatika z kroku 2. Platba tedy musí přijít nejdřív 30 dní před vystavením a nejpozději 90 dní po něm.
  Platba mimo to okno se ukáže jako „pravděpodobně zaplaceno" s důvodem, že je mimo okno. Hromadně se
  označit nedá. V kódu je to označené `ROZHODNOUT` v migraci `20261210180000_uklid_faktur_suchy_beh.sql`.
- **Volím:** okno nechat, protože úklid a automatika pak rozhodují stejně. Starou fakturu zaplacenou pozdě
  člověk spáruje ručně v Návrzích párování.
- **Když to má být jinak:** okno se rozšíří ve funkci `app.posoudit_jistou_shodu` z kroku 2. Tím se ale
  rozšíří i pro automatiku, která páruje nové platby. Úklid zvlášť okno měnit nemá.

## 261. Mají se hromadně označovat i faktury „pravděpodobně zaplacené"?

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 9).

- **Teď:** tlačítko „Označit jako zaplacené" na obrazovce Úklid starých faktur bere jen faktury, které banka
  potvrzuje jistě. Pravděpodobné jsou v samostatné tabulce s důvodem. Páruje je člověk po jedné v Návrzích
  párování. V kódu `ROZHODNOUT` v migraci `20261210180000_uklid_faktur_suchy_beh.sql`.
- **Volím:** pravděpodobné hromadně ne. U každé z nich je důvod, proč to jistá shoda není (dvě platby se
  stejným VS, platba bez měny, platba mimo okno…), a ten má posoudit člověk.
- **Když to má být jinak:** pravděpodobné by potřebovaly vlastní tlačítko s potvrzením po skupinách důvodů
  a databáze by musela dostat i to, kterou platbu člověk ke které faktuře vybral. Je to nová funkce, ne úprava
  té dnešní.

## 262. Kolik faktur se smí označit jedním kliknutím?

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 9).

- **Teď:** jedno označení vezme nejvýš 200 faktur. Buď se označí všechny, nebo žádná. Delší seznam se pošle po
  částech, u každé s vlastním potvrzeným počtem. Důvodem je časový limit 8 sekund na jeden dotaz přihlášeného
  v Supabase. V testovací databázi trvalo označení 100 faktur 3,2 s a suchý běh nad 300 fakturami 3,0 s.
  V kódu `ROZHODNOUT` v migraci `20261210180000_uklid_faktur_suchy_beh.sql`.
- **Volím:** 200, a před prvním použitím na ostrých datech dobu změřit na kopii databáze (postup je
  v `docs/hlaseni/finance-faze0-zkouska-11.md`, oddíl 5).
- **Když to má být jinak:** když jedna dávka na kopii trvá déle než 4 s, strop se sníží v migraci
  a v `NEJVIC_NAJEDNOU` v `lib/finance-uklid-faktur.ts`. Test hlídá, že obě čísla jsou stejná.

## 263. Jak se má hromadné označení zapsat do historie párování?

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 9).

- **Teď:** každá označená faktura se spáruje s platbou jako **ruční párování majitele**: způsob „ručně",
  jistota 1, potvrdil majitel. Navíc se zapíše jeden záznam o celé dávce (kdo, kolik, které faktury
  a platby). Stav „Uhrazeno" nikdo nezapisuje přímo, spočítá ho přepočet jako u každého párování.
  V kódu `ROZHODNOUT` v migraci `20261210180000_uklid_faktur_suchy_beh.sql`.
- **Volím:** „ručně", protože to potvrdil člověk, ne automatika.
- **Když to má být jinak:** má-li se to vést jako „automaticky", změní se jen dva argumenty jednoho volání
  v migraci a jedna kontrola ve scénáři `krok119`. Na penězích ani stavech faktur se nic nezmění.

## 264. Kdo smí vidět suchý běh úklidu?

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 9).

- **Teď:** suchý běh i hromadné označení smí jen majitel firmy. Musí mít zapnutý modul Finance, právo vidět
  faktury i finance za celou firmu a Faktury musí být hotové s převodem. Suchý běh ukazuje pohyby všech účtů
  firmy, proto právo za celou firmu. V kódu `ROZHODNOUT` v migraci
  `20261210180000_uklid_faktur_suchy_beh.sql`.
- **Volím:** jen majitel, i po sloučení s krokem 4. Suchý běh je podklad pro hromadné označení, které
  zapíše úhradu stovkám faktur najednou. Nové právo „Schvalovat nákupy a platby" (`app.smi_schvalit`) se
  měří na jednu částku jedné faktury, ne na celou dávku, takže z něj nejde poznat, jestli smí člověk označit
  všechno. Obě kontroly v migraci jsou označené „JEN MAJITEL (otázka 264)" a scénář `krok119` ověřuje, že
  schvalovatelku bez limitu za celou firmu, která není majitelka, suchý běh ani označení nepustí.
- **Když to má být jinak:** má-li suchý běh vidět i někdo s právem „Vidět přijaté faktury", změní se kontrola
  ve funkci `app.uklid_faktur_suchy_beh` a na stránce. Podmínka „finance za celou firmu" ale musí zůstat,
  jinak by člověk s Financemi jen na pobočce viděl platby celé firmy.
- **Doplněno (8. 12.):** při vzniku otázky jsem psal, že se po kroku 4 kontrola přepne na nové právo. Při
  sloučení jsem to vážil znovu a nechal jen majitele (důvod výš). Má-li to smět i schvalovatel bez limitu
  za celou firmu, vymění se na obou označených místech `app.is_owner(p_tenant)` za
  `app.smi_schvalit(p_tenant, null, 'CZK', null)` (a podmínka na stránce Úklid) a otočí se dvě kontroly
  `krok119` „schvalovatelka bez limitu…".

## 265. Má se jméno dodavatele u pravděpodobných porovnávat přesně, nebo podobností?

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, krok 9).

- **Teď:** když faktura nemá variabilní symbol, úklid hledá platbu se stejnou částkou a buď stejným účtem
  dodavatele, nebo stejným jménem. Jméno se porovnává přesně, jen bez ohledu na velká písmena, mezery
  a interpunkci: „MLÉKÁRNA s. r. o." je totéž co „Mlékárna, s.r.o.", ale „Mlekarna" bez čárek a háčků už ne.
  Neporovnává se podobností slov jako v Návrzích párování. V kódu `ROZHODNOUT` v migraci
  `20261210180000_uklid_faktur_suchy_beh.sql`.
- **Volím:** přesně, protože je to opatrnější. Méně faktur skončí jako „pravděpodobně zaplaceno", víc jako
  „nezaplaceno", a nic se tím neoznačí samo (pravděpodobné se hromadně neoznačují, viz otázka 261).
- **Když to má být jinak:** změní se funkce `app.uklid_faktur_suchy_beh_radky` a s ní i její kopie ve čtecím
  dotazu `docs/hlaseni/finance-sucha-uhrada.sql`. Test hlídá, že obě dávají totéž.

## 266. Má mít pravděpodobná faktura přímo u řádku tlačítko „Spárovat s touto platbou"?

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, krok 9, oprava po kontrole).

- **Teď:** u pravděpodobně zaplacených faktur obrazovka Úklid starých faktur žádné tlačítko nemá. Posílá do
  Návrhů párování (tlačítko „Najít návrhy" projde i staré pohyby z banky) a k ručnímu párování. Návrhy párování
  mají vlastní pravidlo, takže tam nemusí být každá faktura z úklidu. V kódu `ROZHODNOUT`
  v `lib/finance-uklid-faktur.ts`.
- **Volím:** bez tlačítka. Pravděpodobná shoda má posoudit člověk ve chvíli, kdy vidí i ostatní kandidáty.
- **Když to má být jinak:** tlačítko by šlo přes existující párování (`public.sparovat_platbu_s_fakturou`).
  Databáze se nemění, jen stránka.

## 280. Platby společného firemního účtu po pobočkách

**Vzniklo:** 25. 11. 2026 (po rozhodnutí k otázkám 98 a 114).

- **Teď:** platby společného účtu jsou jen v přehledech za celou firmu. Na pobočce se neukazují a žádné
  pobočce se nepřipisují, ani odhadem. Pobočkové přehledy (Cashflow, Rozpočty, KPI po pobočkách) je tedy
  nemají — appka to u firmy se společným účtem řekne vysvětlením místo varování.
- **Když to má být jinak:** obě možnosti jsou nová funkce. (a) U jednotlivé platby ručně vybrat pobočku,
  třeba nájem Perly. (b) Rozpočítat klíčem, třeba podle podílu tržeb nebo pevným procentem. Napište,
  kterou.

## 281. Co se počítá jako firemní účet

**Vzniklo:** 25. 11. 2026 (Finance Fáze 0, dodatek ke kroku 3, po rozhodnutí k otázkám 98 a 114).

- **Teď:** stránky Financí místo varování „pobočky nemají účet" jen vysvětlí, že pobočky platí přes firemní
  účet, když má firma aspoň jeden **aktivní účet bez pobočky** — bez ohledu na druh účtu (banka, pokladna,
  karta). V kódu je to označené `ROZHODNOUT` ve funkci `public.firma_ma_firemni_ucet` (migrace
  `20261210120000_pobocky_ucty.sql`) a v `lib/finance-ucty-pobocek.ts`.
- **Volím:** každý aktivní účet bez pobočky, protože tak firemní účet popisuje zadání. V ostré databázi je
  dnes jediný aktivní účet bez pobočky (bez čísla); jeho druh jsem nečetl.
- **Když to má být jinak:** má-li se počítat jen bankovní účet, přibude ve funkci jedna podmínka na druh
  účtu. Firma, která má bez pobočky jen pokladnu nebo kartu, pak dostane zase varování. Čísla v přehledech se
  tím nezmění, jen to, co stránky řeknou.

## 282. Smí odpověď „má firma firemní účet" dostat i člověk s Financemi jen na pobočce?

**Vzniklo:** 26. 11. 2026 (Finance Fáze 0, nezávislá kontrola dodatku ke kroku 3).

- **Teď:** nová databázová funkce `public.firma_ma_firemni_ucet` odpoví ano/ne každému, kdo má právo vidět
  finance aspoň na jedné pobočce. Víc než ano/ne z ní nikdo nedostane (číslo, název ani zůstatek účtu ne).
  Žádná stránka ji dnes takovému člověku nenabízí: Finance na pobočce pouští jen toho, kdo má finance za celou
  firmu, a ten firemní účet vidí i sám. Kdo má finance jen na pobočce, by se ale přímým voláním databáze
  dozvěděl, jestli firma má firemní účet, který on sám nevidí.
- **Volím:** nechat to tak, protože zadání dodatku tu odpověď výslovně chtělo pro den, kdy se Finance otevřou
  i lidem na pobočkách. V kódu je to označené `ROZHODNOUT` v migraci `20261210120000_pobocky_ucty.sql`
  (oddíl 1b) a v `lib/finance-ucty-pobocek.ts`.
- **Když to má být jinak:** funkce pustí jen toho, kdo má finance za celou firmu. Člověk s Financemi jen na
  pobočce dostane odmítnutí. Stránky se nezmění, protože mu ji dnes nevolají. Ve scénáři `krok113` se otočí
  kontroly pobočkových čtenářů.

## 283. Které stavy faktury smí člověk zapsat ručně, mimo schválení?

**Vzniklo:** 14. 12. 2026 (Finance Fáze 0, kontrola sloučení kroků 4–9 a kontrola oprav).

- **Teď:** krok 4 zakázal ručně zapsat schválený nebo zaplacený stav („Ke kontrole úhrady", „Neuhrazeno",
  „Částečně uhrazeno", „Uhrazeno"). Přehledy z kroků 5–7 ale počítají jako schválený náklad každý stav, který
  nevyřazují jménem. Ruční zápis „Neuhrazeno " s mezerou na konci nebo „Schváleno" tak prošel jako schválený
  náklad, aniž to kdo schválil. Zaplatit takovou fakturu nešlo, ale čísla v Nákladech a „Otevřeno k úhradě" by
  lhala. Totéž udělalo „Není duplicita" u staré předpony s takovým textem uvnitř. Zjistila to kontrola sloučení
  a kontrola oprav.
- **Volím:**
  - Přihlášený zapíše (nová faktura i změna stavu) jen „Ke schválení", „Odmítnuto" a stavy začínající
    „Upomínka". Přesně tyhle zapisuje appka. Platí pro každého, i pro majitele a schvalovatele.
  - „Nutnou ruční kontrolu (…)" zakládá jen příjem dokladů. Přihlášený ji smí jen přepsat na jinou „Nutnou ruční
    kontrolu (…)", doklad tak zůstane ve frontě kontroly. Jinam do ní přepnout nejde, protože ji „Otevřeno
    k úhradě" počítá mezi otevřené.
  - „Není duplicita" u staré předpony s jiným vnitřním textem vrací fakturu do „Ke schválení" (s platbou do „Ke
    kontrole úhrady", jako u otázky 221), i majitelce.
  - Staré řádky s jiným stavem zůstávají, jak jsou, hlídá se jen změna. Najde je čtecí dotaz 3.9 ve zkoušce 11.
    Obnova z archivu hlídá dál jen vyjmenované schválené stavy.
  - V kódu je `ROZHODNOUT` ve spoušti `app.faktury_hlida_uhradu` (`20261210130000_pravo_schvalovat_platby.sql`,
    oddíl 9). Kontroly jsou v `krok114` a `krok117`. Scénáře `krok112` a `krok114` zakládají „Nutnou ruční
    kontrolu" nově jako služba.
- **Když to má být jinak:**
  - Jiný ručně zapisovatelný stav se přidá do seznamu `v_rucni` ve spoušti a do větve „Není duplicita"
    v `app.rozhodnout_duplicitu_faktury`. Přidat ho jde jen tehdy, když ho přehledy (`app.naklady_oddil`,
    `STAVY_MIMO_OTEVRENE` v `lib/faktury-types.ts`) vyřazují, nebo když se počítat má.
  - Kdyby dotaz 3.9 našel staré nestandardní stavy, rozhodne se o nich zvlášť. Buď je převést, nebo obnovu
    z archivu hlídat i u nich.

## 284. Smí se upomínka schválit jako faktura?

**Vzniklo:** 14. 12. 2026 (Finance Fáze 0, kontrola oprav po sloučení).

- **Teď:** „Upomínka - zkontrolovat" je výzva k už evidované faktuře. Přehledy ji drží zvlášť, do nákladů ani do
  „Otevřeno k úhradě" ji nepočítají. Schvalovatel ji ale přímým voláním schválení (`schvalit_fakturu`) může
  schválit. Pak by se počítala jako druhý závazek vedle původní faktury a šla by spárovat. Appka to v obrazovce
  nenabízí, ve frontě Ke schválení upomínka není. Přepnout upomínku zpátky do „Ke schválení" smí každý se
  správou faktur. Příjem posílá upomínku bez částky rovnou do „Ke schválení".
- **Volím:** nechat to tak. Zakázat schválení jen ve funkci by nic nezavřelo, protože přes „Ke schválení" by šlo
  dál. A upomínka, která je ve skutečnosti nová faktura, se schválit musí dát.
- **Když to má být jinak:** `app.schvalit_fakturu` odmítne stav „Upomínka…" a spoušť `app.faktury_hlida_uhradu`
  zakáže přechod „Upomínka…" → „Ke schválení". Upomínka by pak šla jen archivovat nebo smazat.

## 285. Předpona „Duplicitni" bez diakritiky: číst ji v kódu, nebo opravit data?

**Vzniklo:** 16. 12. 2026 (Finance Fáze 0, čtecí dotaz 3.9 zkoušky 11 nad ostrou databází).

- **Teď:** 215 faktur převedených ze staré databáze Faktur má stav „Duplicitni - zkontrolovat (…)", tedy bez
  čárky nad i. Z nich 214 je mimo archiv a dohromady jde o 1,9 mil. Kč. Všechny mají příznak duplicity
  a žádná nemá platbu. Kód kroků 4–9 přitom hledal jen „Duplicitní". „Není duplicita" by u nich proto nechalo
  stav s předponou a faktura by se počítala do nákladů i do „Otevřeno k úhradě". Zaplatit ani schválit z fronty
  by ji ale nešlo.
- **Volím:** kód bere obě podoby jako jednu předponu. V SQL je to `ilike 'Duplicitní%' or ilike 'Duplicitni%'`,
  v TS `jePredponaDuplicity` v `lib/faktury-types.ts`, a platí to pro kroky 4, 5, 7 a 9. Data neměním: zkouška 11
  hlídá, že migrace staré sloupce nemění, a převod starých předpon (otázka 222) je zatím jen suchý běh.
  Kontroly jsou v `krok117` (společné příklady SQL/TS, „Není duplicita", pojistky přihlášeného, CHECK, náklady),
  `krok114` (schválení) a v node testech `finance-duplicity` a `faktury-filtry`.
- **Když to má být jinak:** stav 215 řádků jde převést na „Duplicitní…" jedním zápisem služby se souhlasem
  majitele, nebo převodem starých předpon (otázka 222). Kód může zůstat, jak je, protože obě podoby umí.

## 325. Nečitelná předpona duplicity a potvrzená platba: „Ke schválení", nebo stav podle plateb?

**Vzniklo:** 31. 12. 2026 (Finance Fáze 0, krok 7, doplnění kontrol po schváleném rozbití). Číslo je mimo
pořadí, protože otázky Fáze 0 stojí pohromadě před otázkou 290.

- **Teď:** „Není duplicita" u faktury, jejíž předponu nejde přečíst (třeba jen „Duplicitní" bez závorky), vrátí
  stav „Ke schválení". To platí i tehdy, když faktura už má potvrzené párování s platbou nebo ruční úhradu.
  Přepočet podle plateb pak neschválený stav nepřepne, takže faktura zůstane „Ke schválení" i se zaplacenou
  částí. V kódu je to `ROZHODNOUT (otázka 325)` u kontroly v `krok117` „nečitelná předpona („Duplicitní") i se
  spárovanou platbou…".
- **Proč se to ukázalo až teď:** u neznámého textu v závorce (třeba „Schváleno") se od kontroly oprav 14. 12.
  potvrzená platba bere jako schválení, stejně jako u otázky 221. Faktura s platbou pak dostane stav podle
  plateb. U nečitelné předpony tohle pravidlo neplatí. Schválné rozbití (větev pro nečitelnou předponu pryč)
  ukázalo, že se ty dvě cesty liší jen u faktury s platbou, a takovou fakturu žádná kontrola neměla. Teď ji
  má a hlídá dnešní chování.
- **Volím:** nechat „Ke schválení". U nečitelné předpony nevíme, jaký stav pod ní byl, ani jestli byla
  faktura schválená. Vrátit ji ke schválení je opatrnější. Platba zůstane spárovaná a po schválení se stav
  přepočte podle ní.
- **Když to má být jinak:** v `app.rozhodnout_duplicitu_faktury` (migrace
  `20261210160000_duplicity_rozhodnuti.sql`, větev „Není duplicita") dát u nečitelné předpony stejné pravidlo
  jako u neznámého textu: s platbou „Ke kontrole úhrady" a pak přepočet podle plateb. Otočí se kontrola
  `krok117` „nečitelná předpona („Duplicitní") i se spárovanou platbou…". Migrace ještě nikde neběží, takže to
  nepotřebuje novou migraci.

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
