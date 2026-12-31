# Stav k 17. 10. 2026 — hlídač plánovače: bez něj nejde vypnout GitHub

> **Doplněno 31. 12. 2026:** tohle hlášení popisuje stav před nasazením. PR #145
> je sloučené a nasazené 29. 10. 2026 (`efb8f78`, `db push` migrace
> `20261104100000`). Ruční běh hlídače ten večer byl zelený (11 úloh, 0
> problémů). Co níž stojí „čeká na `db push`" nebo „nesloučeno", už neplatí.
> Krok „`schedule` z GitHubu pryč" je hotový v PR „plánovač bez plánu na
> GitHubu" (návod `docs/planovac-pg-cron.md`, krok 8).

## Nejdřív to podstatné

- **Nevím, jestli plánovač v databázi běží.** Od 15. 10. je #135 sloučený
  a nasazený, zapnutí v Supabase (rozšíření, Vault, `naplanovat_ulohy`)
  dělá Šéfík. Ověřit to odsud nejde: Supabase nástroj odmítá i čtení
  („You do not have permission"), Vercel logy taky (403). GitHub běhy nic
  neprozradí — chodí v náhodné časy a se zámkem se nepotkají.
- **Proto jsem ještě nevypnul `schedule` na GitHubu.** Kdyby pg_cron
  neběžel, zastavily by se všechny úlohy a nikdo by to nepoznal: pg_cron
  na rozdíl od GitHubu nikomu nepíše.
- **Hotový je hlídač** (PR #145): workflow, které se několikrát denně zeptá
  aplikace, jestli databáze volá všech 9 úloh včas, jestli dostávají 200,
  jestli odpovědi vůbec přicházejí a jestli úlohy v aplikaci opravdu
  začínají. Když ne, zčervená a GitHub pošle e-mail. Je to zároveň ten
  důkaz, že plánovač běží — a podmínka pro vypnutí `schedule`.
  (Doplněno 18. 10. po kontrole — oddíl na konci.)

## Co je hotové

| Co | Commit | Čeká na db push |
|---|---|---|
| `public.planovac_zdravi()` = `app.planovac_stav()` pro service_role | `211ecea` | ano |
| `/api/planovac/hlidac` + `lib/planovac-hlidac.ts` (co je problém) | `211ecea` | adresa do db push odpovídá 503 „čeká na migraci" |
| Workflow `planovac-hlidac.yml` (každé 3 h + ručně) | `211ecea` | — |
| Kontroly: `scripts/planovac.test.mjs` +41, scénář `krok97` | `211ecea` | — |
| Oprava kontroly workflow (větev `503)`) | `5c19607` | — |
| Návod `docs/planovac-pg-cron.md`, oddíl 7, a úprava kroků 7–8 | `54fa5d8` | — |

Hlídač je schválně mimo `/api/uloha` a není v `app.planovac_ulohy` —
nesmí záviset na tom, co hlídá.

## Čísla — a z čeho jsou

- `scripts/planovac.test.mjs`: **190 kontrol** (149 + 41 nových), všechny
  prošly. Nové: nejdelší mezera v plánu u všech 9 úloh proti ručně
  spočítaným hodnotám (ne proti druhé implementaci) a u nerovnoměrných
  plánů; co je a není problém (hranice 60 + 10 min, 401, 500, vypršení,
  síťová chyba bez textu z pg_net, volání ještě běží); skutečný `route.ts`
  hlídače se 7 špatnými tajemstvími → 401 a nesáhne na nic; zdravý
  stav → 200; jedna stará úloha → 503 a jmenuje ji; nenasazená migrace →
  503 (ne zeleně); workflow se ptá hlídače a při 503 skončí `exit 1`.
- `krok96` + `krok97` nad PGlite: **63 kontrol** (54 + 9), všechny
  prošly. `krok97` ověřuje, že `planovac_zdravi` vrací PŘESNĚ to co
  `app.planovac_stav()` (bez cronu i s napodobeninami `cron`/`net`), že
  service_role stav přečte jen přes ni a práva. PGlite **neověří RLS ani
  sloupcové granty**; rozhoduje workflow Databáze proti PostgreSQL 16 na PR.
- `tsc --noEmit` a eslint nad novými soubory bez chyb.

**Schválná rozbití (11, po opravě každé spadlo):**

| Rozbití | Spadla kontrola |
|---|---|
| hlídač: ověření tajemství vypnuté | 7× „→ 401, na nic nesáhl" |
| hlídač nehlídá stáří volání | „volání o minutu později" + „jedna úloha nevolaná 3 h → 503" |
| mezera počítaná od nekonečna (vždy nejmenší) | mezery u všech 9 úloh |
| mezera přes `Math.min` (nejkratší místo nejdelší) | jen nerovnoměrné plány (0,50 a 1,23) |
| hlídač vrací 200 i s problémy | „nevolaná 3 h → 503", „žádné úlohy → 503" |
| nenasazená migrace = zeleně | „migrace nenasazená → 503" |
| síťová chyba s textem z pg_net | „síťová chyba → problém BEZ textu" |
| workflow: větev 503 bez `exit 1` | „… a 503 končí exit 1" (**až po opravě kontroly**, viz níž) |
| `planovac_zdravi` bez `revoke` | „nesmí anon ani authenticated" |
| `planovac_zdravi` s vlastní logikou (chybějící kód = 200) | „… a je to přesně app.planovac_stav()" |
| `planovac_zdravi` bez SECURITY DEFINER | scénář spadl na „service_role stav přečte" (permission denied) |

Mezeru jsem rozbil dvakrát schválně: u všech 9 dnešních plánů je nejkratší
a nejdelší mezera stejná, takže záměna min/max by na nich prošla — chytí
ji jen nerovnoměrné plány, které jsem kvůli tomu přidal.

## Co čeká na Šéfíka

1. **Je plánovač v Supabase zapnutý?** (kroky 3–6 v `docs/planovac-pg-cron.md`).
   Nejrychlejší odpověď: `select * from app.planovac_stav();` v SQL Editoru
   — `v_cronu` true a `posledni_kod` 200 u všech 9.
2. Review a sloučení PR hlídače, pak **db push** migrace
   `20261104100000_planovac_hlidac` (přerazítkovaná 29. 10., viz níž).
3. **Zhruba 4,5 h po `naplanovat_ulohy()`** (dřív nemá banka, která jede
   jednou za 4 h, za sebou ani první volání): Actions → **Plánovač —
   hlídač** → *Run workflow*. Zelená = plánovač běží. Červená vypíše, co
   chybí; dřív než za 4,5 h je červená s textem „hned po zapnutí … je to
   normální" očekávaná (opraveno 18. 10., dřív tu stálo „za 20 minut").
4. Až bude hlídač pár dní zelený **a `chyb_6h` u všech úloh 0**: PR, který
   z workflow úloh vyndá `schedule` (připravím na pokyn — je to malá
   změna, ale bez zeleného hlídače ji nechci mít ani rozpracovanou, ať ji
   nikdo nesloučí dřív).

## Otázky

Žádné nové.

## Na co jsem narazil a nešlo to

- **Kontrola workflow hlídače byla zelená i nad rozbitým workflow.**
  Hledala `exit 1` kdekoli za `503)` a našla ho v další větvi. Workflow
  bez `exit 1` u 503 by hlídal naoko: chyby by vypsal, ale zůstal zelený
  a e-mail by nepřišel. Opraveno v samostatném commitu — kontrola čte jen
  větev `503)` po její `;;`.
- **Jedno moje rozbití nic nerozbilo**: „vlastní logika" v
  `planovac_zdravi` přes `where s.v_cronu or s.uloha <> ''` je podmínka,
  která platí vždycky. Zopakoval jsem to skutečným rozbitím (chybějící kód
  odpovědi = 200, tedy přesně to, co by problém schovalo) a to kontrola
  chytila.

- **Bez přístupu k databázi a logům** jsem nemohl zjistit, jestli pg_cron
  po 15. 10. volá. Zkoušel jsem: Supabase `list_extensions`, `query_logs`
  (obojí „permission denied"), Vercel `get_runtime_logs` (403), Vercel CLI
  tu není. Z GitHub běhů (6 posledních u pokladen, všechny 200, žádné
  „běží jinde") se to poznat nedá.
- **Hlídač bude červený, dokud plánovač nezapneš** — u všech 9 úloh
  „není naplánovaná v pg_cronu". Je to správně, ale bude chodit e-mail.
  Kdyby se zapnutí odkládalo, workflow jde dočasně vypnout (návod, oddíl 7).
- **Hlídač vidí jen 6 hodin zpátky** — tak dlouho drží pg_net odpovědi
  a `app.planovac_stav()` počítá volání. Úloha s nejdelší mezerou (banka,
  4 h) se do okna vejde.
- **Hlídač sám běží na GitHubu**, tedy nepravidelně (~4× denně, podle
  vlastního měření s mezerami **až ~12 h**). Zastavený plánovač se proto
  v nejhorším případě pozná zhruba **za 12 hodin**, ne „za pár hodin",
  jak tu stálo do 18. 10. S tím se počítá i při vypnutí `schedule`.
  Rychlejší by byl externí monitoring adresy hlídače — nedělal jsem, nový
  dodavatel a CRON_SECRET u něj.

## Doplněno 18. 10. — nálezy z nezávislé kontroly PR #145

Kontrola (3 pohledy, každý nález ověřený dalším agentem) našla 6 různých
věcí. Všechny jsou opravené v tomhle PR:

| Nález | Závažnost | Oprava |
|---|---|---|
| Volání „zatím bez odpovědi" se propouštělo bez ohledu na stáří. Když se zasekne pg_net (pg_cron dál zapisuje čerstvá volání, odpověď nepřijde), byl hlídač **zelený**, a po vypnutí `schedule` by se všechny úlohy tiše zastavily. Moje kontrola „volání ještě běží → v pořádku" to dokonce potvrzovala s voláním starým 20 min. | vysoká | Bez odpovědi déle než 15 min (nejdelší limit volání 5 min + rezerva) = problém s návodem na `net.worker_restart()`. Navíc hlídač hlídá `posledni_zacatek` z aplikace: volání chodí, ale úloha nezačíná = problém. To chytí i úlohy po 15 minutách, u kterých je poslední volání vždycky čerstvé. |
| `chyb_6h` hlídač nehodnotil, rozhodovalo jen poslední volání — a návod přitom podmínku kroku 8 zmírnil z „chyb_6h 0" na „hlídač zelený". | střední | 2 a víc chyb za 6 h = problém (`CHYB_6H_PRAH`); krok 8 zase „zelený **a** chyb_6h 0". |
| Hned po zapnutí je hlídač červený (úlohy ještě nepřišly na řadu, banka až 4 h), návod sliboval zelenou za 20 min. | střední | Návod: hlídač pustit ~4,5 h po zapnutí; text problému říká, že hned po zapnutí je to normální a do kdy. |
| Kontrola „planovac_zdravi nesmí anon ani authenticated" v krok97 nemůže spadnout na výchozích právech Supabase (harness je nemá). | nízká | Pravidlo v `scripts/provoz-granty.test.mjs`: funkce v `public`, kterou authenticated nedostal grantem, musí mít revoke i od authenticated — plus 7 kontrol kontroly. Dnešní migrace ho splňují. |
| Workflow při 503/500 s polem `chyba` (třeba chybí klíč na Vercelu) nevypsal důvod. | nízká | `chyba` v souhrnu i jako `::error::`; nová kontrola blok `run:` opravdu spustí (bash, podstrčený `curl`, skutečný jq) pro 200/503/500/401/ne-JSON/chybějící adresu. |
| Hlášení, návod i workflow slibovaly odhalení „za pár hodin"; měření GitHubu ukazuje mezery až ~12 h. | nízká | Všude napsaná skutečná nejhorší latence (~12 h). |

**Čísla po opravě (18. 10.):** `scripts/planovac.test.mjs` 213 kontrol
s jq (202 bez — spuštění bloku `run:` se lokálně přeskočí),
`scripts/provoz-granty.test.mjs` 249, `krok96` + `krok97` nad PGlite 64
(krok97 nově 10), celá sada z workflow Aplikace 83 souborů bez pádu,
`tsc --noEmit` a eslint bez chyb. Proti PostgreSQL 16 pustí scénáře CI.

**Schválná rozbití oprav (10, každé spadlo):** bez odpovědi zase bez
ohledu na stáří (3×, včetně průchodu adresou se zaseknutým pg_net);
stáří „bez odpovědi" měřené proti mezeře plánu místo limitu volání
(stejné 3); hlídání začátku vypnuté celé („začala o minutu později" +
průchod adresou — chytí 15minutové úlohy, u kterých je volání vždycky
čerstvé) a jen pro „nikdy nezačala" (1); chyby za 6 h nehodnocené (2);
práh natvrdo 1 (1); text bez vysvětlení pro čerstvé zapnutí (1);
`planovac_zdravi` bez revoke od authenticated (provoz-granty, 2); pravidlo
pro authenticated vypnuté (3 kontroly kontroly); workflow bez `chyba` (2).
Bod 4 a 6 jsem rozbil každý zvlášť schválně: zaseknutý pg_net u hodinové
úlohy chytí bod 4, u patnáctiminutové jen bod 6 — jedna kontrola by
druhou zakryla.

**Spuštění bloku `run:` potřebuje jq.** V CI (ubuntu) je; lokálně na
Windows ne — tam se kontrola viditelně přeskočí. Ověřil jsem ji tady
s dočasnou náhradou jq mimo repo (umí jen filtry z workflow); skutečný jq
ji spustí až CI na tomhle PR.

**Co mě to naučilo:** kontrola „v pořádku" nad stavem, který může trvat
libovolně dlouho, musí mít horní mez — jinak je to díra, ne tolerance.

## Kde jsem skončil a co zbývá

Hlídač je celý (migrace, adresa, workflow, kontroly, návod). Vypnutí
`schedule` na GitHubu čeká na zelený hlídač.

## Doplněno 19. 10. — přerazítkovaná migrace

Migrace hlídače se jmenuje **`20261019120000_planovac_hlidac.sql`** (do
19. 10. `20261017100000`). Důvod: #145 se sloučí až po zapnutí plánovače
v Supabase, kdežto #146 (`20261016100000`) a #147 (`20261018100000`)
půjdou dřív. Se starším razítkem by db push po nasazení #147 migraci
hlídače odmítl (lokální migrace starší než poslední nasazená). Obsah
migrace se nezměnil; přejmenované jsou i odkazy v krok97, návodu,
workflow, adrese hlídače a testu.

Kdyby se #145 slučovala až po dalších PR s pozdějšími migracemi, je
potřeba přerazítkovat znovu — razítko musí být novější než poslední
nasazená migrace.

## Doplněno 29. 10. — plánovač zapnutý, migrace přerazítkovaná podruhé

Plánovač v Supabase běží od 29. 10. večer: `foodtab_cron_secret` ve
Vaultu (ověřeno otiskem), `naplanovat_ulohy()` vrátil 11 úloh, první
kontrola `app.planovac_stav()` ukázala 10× `posledni_kod` 200
a `chyb_6h` 0 všude (banka jede jednou za 4 h, ta ještě nebyla na řadě).
Tím padla podmínka, na kterou #145 čekala.

Od 19. 10. se do produkce dostaly migrace až po `20261103100000`, takže
razítko `20261019120000` by db push odmítl. Migrace hlídače se teď
jmenuje **`20261104100000_planovac_hlidac.sql`** (obsah beze změny),
odkazy v krok97, návodu, workflow, adrese hlídače a testu přejmenované.
Do větve je sloučený `main` (`87ba132`); střety byly jen v seznamech
scénářů (`run.sh`, `databaze.yml`) — krok97 je zařazený mezi 96 a 98,
které `main` pro #145 vynechal.

PR #153 má migraci `20261024100000` a před svým sloučením potřebuje
razítko novější než tahle (`20261105100000` a dál). Kromě toho jí po
sloučení #145 bude v `OCEKAVANA_MEZERA` chybět řádek `'kiosek-uklid': 1440`.

### Main přidal 2 úlohy — kontroly počítaly s 9

`rezervace-choice` a `rezervace-souhrn-dne` (11 úloh místo 9). Hlídač sám
s počtem nepočítá, kontroly ano: `planovac.test.mjs` má obě v tabulce
mezer a kontroly adresy berou počet z migrací; krok97 bere počet
z `app.planovac_ulohy`. Rozbití (commit `e80d423`): `planovac_zdravi`
bez banky → spadla kontrola „všechny úlohy"; bez banky jen pro
`service_role` (podle `current_setting('role')`) → spadla kontrola
service_role. První pokus přes `current_user` neprošel rozbitím, ne
kontrolou: v SECURITY DEFINER je `current_user` vždy vlastník.

### Nález nezávislé kontroly: denní úloha by hlídač držela červený

Kontrola ve 4 oblastech (databáze, logika, workflow, dopady sloučení),
každý střední nález s pokusem o vyvrácení. Databáze nic. **Potvrzený
střední nález:** `app.planovac_stav()` vidí volání jen za 6 h. Úloha,
která podle plánu smí stát déle (denní `kiosek-uklid` z #153), by měla
`posledni_volani` prázdné ~18 h denně a hlídač by hlásil „nezavolala" —
pořád červený, skutečná porucha by v tom zapadla. Dnešních 11 úloh to
netrápí (nejdelší banka 240 + 10 min).

Oprava (`0f8777a`): když mezera + rezerva přesáhne 6 h, chybějící volání
v okně samo o sobě problém není; rozhodne, kdy úloha v aplikaci naposledy
začala (jako bod 6). 6 nových kontrol včetně hranice `*/5` (v okně) a
`*/6` (za oknem). Tři rozbití, každé spadlo na své kontrole: bez nové
větve (4 denní kontroly), bez kontroly stáří začátku („o minutu
později"), hranice podle mezery místo mezera + rezerva („360 za oknem").

Drobné nálezy: komentář u `CHYB_6H_PRAH` tvrdil, že jedna chyba projde —
nevyšlé **poslední** volání je ale problém hned. Chování jsem nechal
(planý e-mail po jednom 504 u banky je menší škoda než přehlédnutá 401),
komentář to teď říká. A `aplikace.yml` se spouští i při změně jen
`planovac-hlidac.yml`, jehož blok `run:` test pouští.

### Čísla — a z čeho jsou

- `scripts/planovac.test.mjs`: 242 kontrol, prošly; `provoz-granty`
  prošel; všech 100 testů ze seznamu `aplikace.yml` prošlo (před opravou
  denní úlohy; oprava mění jen hlídač a jeho test); `tsc` čisté.
- PGlite celý řetěz: 4359 kontrol, krok97 10. Spadl jen krok101 — známá
  vada runneru PGlite (`\set` s uvozovkami), na PostgreSQL v CI prochází.
  **PGlite neověří RLS ani granty** — rozhoduje workflow Databáze.
- Hlídač nanečisto nad živým stavem z produkce (29. 10. 18:31 UTC):
  11 úloh, jediný problém banka (první volání z databáze až 20:15 UTC).
  Po něm by byl zelený.

## Nenasazoval jsem

Žádný db push, žádná změna tajemství ani proměnných, nic sloučeno.
