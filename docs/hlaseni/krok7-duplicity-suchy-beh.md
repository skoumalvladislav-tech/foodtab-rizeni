# Krok 7 — suchý běh převodu staré předpony „Duplicitní…“

*Finance Fáze 0, krok 7 (duplicity). Napsáno 2. 12. 2026. Nic se nepřevádí — tohle je jen návod, jak se podívat, co by převod udělal.*

## O co jde

Stará spoušť (z migrace 20261018100000) duplicitu nehlásila příznakem, ale **přepsala stav** na
„Duplicitní - zkontrolovat (původní stav)“. Krok 7 ji nahradil novým pravidlem (příznak + odkaz na originál
+ rozhodnutí „možná / je / není“) a stav už nepřepisuje.

**Migrace 20261125100000 staré řádky s předponou NEPŘEPISUJE.** Appka i databáze je počítají stejně jako
příznak (jedna definice: `app.faktura_duplicita` = `stavDuplicity` v `lib/faktury-types.ts`), takže převod
není potřeba k tomu, aby součty seděly. Převod by jen uklidil stav (předpona pryč, příznak + „možná“) a doplnil
odkaz na originál. Jestli a kdy převést, rozhodne Šéfík — proto nejdřív suchý běh.

## Co spustit

Soubor [`krok7-duplicity-suchy-beh.sql`](krok7-duplicity-suchy-beh.sql). Dva bloky, každý je jediný `SELECT`
(stejný tvar jako `audit-finance-faze0-sql.sql`, takže ho vezme stejný spouštěč přes Supabase CLI
`db query --linked`):

| Blok | Co vrátí |
|---|---|
| `@predpony` | Každá faktura se starou předponou: stav uvnitř předpony, co by s ní převod udělal, nový stav, jestli má platbu, navržený originál a druh shody (`soubor` / `udaje`), počet v kategorii a celkem. |
| `@stejny_soubor_bez_oznaceni` | Skupiny faktur jedné firmy se **stejným souborem** (otisk přílohy), z nichž žádná není označená — stará spoušť je nechytila (faktura bez čísla, jinak zapsaný dodavatel). Nové pravidlo je chytí jen u nově vložených; tyhle zůstanou, jak jsou (otázka 222). |

**Pouštět až po `db push` migrace 20261125100000** — dotazy volají její funkce (`app.faktura_vnitrni_stav`,
`app.faktura_otisk_souboru`, `app.faktura_stejny_dodavatel`, …). Před nasazením spadnou na „function does not exist“,
nic se nestane.

Nic nezapisuje: jen `SELECT`, funkce jsou `stable` / `immutable`. Scénář `supabase/tests/krok117_scenar.sql`
(oddíl 6) soubor pouští přes `\ir` a hlídá, že se `public.faktury` ani o bajt nezmění (otisk všech řádků před a po).
V PGlite prošlo; CI to zopakuje proti PostgreSQL 16.

## Jak číst `@predpony`

Sloupec `co_by_se_stalo`:

- **příznak + „možná“, stav X** — převod by stav vrátil na X (stav uvnitř předpony), nastavil `duplicita = true`,
  rozhodnutí „možná“ a odkaz na originál (sloupec `original`). Faktura by se pak ukázala v Možných duplicitách
  vedle originálu.
- **… stav Ke kontrole úhrady (zaplaceno bez platby, otázka 220)** — uvnitř předpony je „Uhrazeno“ nebo
  „Částečně uhrazeno“, ale faktura nemá žádnou platbu ani ruční úhradu. Zaplacenou dělá od kroku 2 jen platba,
  proto by šla do „Ke kontrole úhrady“ (stejně jako při „Není duplicita“ v aplikaci).
- **nečitelná předpona: ponechat** — předpona jiného tvaru (např. jen „Duplicitní“), není z ní poznat původní stav.
  Převod by ji nechal; rozhodne člověk v Možných duplicitách (tam se ukazuje i bez převodu).
- **rozhodnuto „je“: ponechat** — o faktuře už někdo rozhodl, že duplicita je; předpona zůstává.

Sloupec `original` prázdný = mezi fakturami firmy, které samy duplicitou nejsou, se nenašla žádná se stejným
souborem ani se stejným dodavatelem a číslem. Obrazovka ji ukáže jako „originál se nenašel“.

## Co se dá čekat

Čísla z auditu (18.–19. 11., `audit-finance-faze0.md`): **217 faktur s předponou** (čtyři varianty stavu
uvnitř, 2 029 867,59 Kč) a **28 kopií stejného souboru bez označení** (12 v Ke kontrole úhrady, 16 upomínek
s 0 Kč). Od té doby mohly přibýt. **Na ostrá data jsem suchý běh nepouštěl** — do ostré databáze z tohohle kroku
přístup není a být nemá; čísla ukáže až Šéfíkův běh po nasazení.

## Kdyby se převádělo

Převod by byla samostatná migrace (ne tenhle krok): `update public.faktury set stav = novy_stav, duplicita = true,
duplicita_rozhodnuti = 'mozna', duplicita_original = original, duplicita_shoda = shoda` pro řádky z kategorií
„příznak + možná“, s auditem. Spoušť `trg_faktury_hlida_uhradu` by migraci (běží jako vlastník, ne přihlášený)
nebránila; řádky s platbou zůstanou „Uhrazeno“. Nic by se nemazalo.
