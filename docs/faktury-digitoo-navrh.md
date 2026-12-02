# Faktury: Digitoo jako druhá služba na čtení dokladů — návrh

**Vzniklo:** 2. 12. 2026. Šéfík: „ok pro čtení faktur bych připojil službu digitoo, projeď
možnosti, a navrhni řešení“.
**Stav:** jen návrh, nic neimplementováno. Větev `faktury-digitoo-navrh` z main `2be43f7`.
Digitoo jsem nekontaktoval, účet nezakládal, nikam se nepřihlašoval. Do ostré databáze jen jeden
čtecí dotaz s počty (oddíl 2).
**Navazuje na:** Finance Fáze 0, krok 8 (`docs/finance-faze0-zadani.md` ve větvi `finance-faze0`),
audit Fáze 0 (otázky 101 a 102 ve větvi `finance-faze0-audit`), příjem faktur z e-mailu
(`lib/faktury-prijem-*.ts`), neutrální bankovní vrstva (`lib/banka/` ve větvi `finance-faze0`).
**Otázky:** 314–317 v `docs/hlaseni/otazky.md` (main končí 310; 311–313 drží zatím neslúčená
větev se sazbami, proto čísla od 314).

---

## Krátce pro Šéfíka

- **Co Digitoo umí:** česká služba (Digitoo s.r.o., Praha, od 2019), která z PDF a fotek faktur
  vytáhne údaje včetně rozpisu DPH a položek, sama zkontroluje součty, IČO v ARES, spolehlivého
  plátce DPH a jestli je účet dodavatele zveřejněný u finančního úřadu. Učí se z oprav. Má
  slušně popsané rozhraní pro napojení (API), napojí se na Pohodu, Money, ABRA a další.
- **Co by stálo:** **nevíme** — ceník není veřejný, cena je jen v individuální nabídce
  (obvykle roční předplatné). Pro srovnání: dnešní čtení přes Claude vychází podle odhadu
  na **1–3 Kč za doklad**, tj. **asi 300–1 300 Kč měsíčně** při dnešních 350–450 přílohách.
- **Fronta 542 faktur Digitoo nepomůže hned:** žádná z nich nemá soubor ve FoodTabu (jen odkaz
  na OneDrive). Dokud se soubory nedostanou do FoodTabu, nepřečte je Digitoo ani Claude.
- **Háček je v datech, ne v technice:** podle vlastních stránek Digitoo učí své algoritmy na
  nahraných dokladech, „nepotřebná data“ drží standardně 10 let a po zákaznících chce, aby
  osobní údaje v dokladech před nahráním anonymizovali (u faktur od živnostníků to nejde).
  Smlouvu o zpracování osobních údajů veřejně nemají. Tohle je potřeba vyjasnit dřív, než tam
  pošleme první ostrou fakturu.
- **Doporučuji:** Digitoo zatím **nepřipojovat naostro**. Udělat FoodTab tak, aby šlo službu
  na čtení přepnout (Claude dnes, Digitoo jako druhá možnost), a **nejdřív porovnat obě na
  20 dokladech** — kdo čte přesněji, za kolik a s jakou smlouvou. Rozhodnout podle čísel.
- **Co od Šéfíka potřebuji:**
  1. odpověď na otázky 314–317 v `docs/hlaseni/otazky.md` (a 101 o souborech z OneDrive);
  2. když ano: od obchodu Digitoo **nabídku s cenou, smlouvu o zpracování osobních údajů
     a zkušební účet s přístupem k API** (otázky pro ně jsou v oddílu 7 — můžu připravit text
     e-mailu, poslat ho musíte vy);
  3. pak v Digitoo založit samostatný prostor pro FoodTab a vygenerovat **servisní token**;
     ten mi předáte bezpečně (ne do chatu — viz oddíl 3.5).

---

## 1. Co je Digitoo (veřejné zdroje, čteno 2. 12. 2026)

Tady to podstatné; každý údaj má odkaz na zdroj. Co zdroje neříkají, je označené jako neověřené
a patří mezi otázky pro obchod Digitoo (oddíl 7). Čtyři klíčové stránky jsem ověřil podruhé
nezávislým čtením (označeno ✔).

### 1.1 Jak se tam dostanou doklady

| Cesta | Co víme | Zdroj |
|---|---|---|
| API | `POST https://api.digitoo.ai/api/v2/queues/{queueId}/upload`, `multipart/form-data`, vrátí `document_ids`. Volitelně `notify_webhook_url`. Návod píše pole `file`, specifikace `files` — které platí, neověřeno. | [extracting-data](https://docs.digitoo.ai/documentation/processes/extracting-data.md), [OpenAPI](https://api.digitoo.ai/api-v2-json) |
| E-mail | Každá fronta má vlastní adresu; každá příloha = samostatný doklad; e-mail bez podporované přílohy se ignoruje. | [forwarding](https://help.digitoo.ai/en/article/forwarding-documents-to-digitooai) |
| Ručně, mobil | Přetažení v aplikaci, mobilní aplikace (Android 14+, iOS 13.3+). | [document-upload](https://help.digitoo.ai/en/article/document-upload) |
| Formáty | PDF, PNG, JPEG, TIFF, PDF s vloženým ISDOC. **Ne:** samostatný ISDOC, HEIC, **WebP** (FoodTab WebP přijímá). Víc faktur v jednom PDF se samo nerozdělí. | [supported-file-types](https://docs.digitoo.ai/documentation/processes/supported-file-types.md), [document-upload](https://help.digitoo.ai/en/article/document-upload) |
| Limity | Max. velikost, počet stran a limit dotazů **nejsou nikde uvedené**. | — |
| Nedoklady | Soubor, který není faktura (logo z podpisu), dostane stav `extraction-rejected` a jde do „Spamu“; detekce jde vypnout. | [extracting-data](https://docs.digitoo.ai/documentation/processes/extracting-data.md) |

### 1.2 Jak se vrací výsledek

| Co | Co víme | Zdroj |
|---|---|---|
| Webhook ✔ | Hlavička `x-digitoo-signature` = hex HMAC-SHA256 ze **surového těla**; jeden podpisový klíč na organizaci; **bez časového razítka** (přehrání starší zprávy podpis nepozná). | [webhooks](https://docs.digitoo.ai/documentation/processes/webhooks.md) |
| Zpětné volání z uploadu | Při každé změně stavu POST s `id` a `status`; bez 2xx až 10 pokusů po 20 min. Jestli je podepsané, neověřeno. | [OpenAPI](https://api.digitoo.ai/api-v2-json) |
| Polling | `GET …/documents?filters[status]=ready-to-export`; detail `GET /api/v2/documents/{id}`. Doporučený tok: stav `exporting` → `exported` + `internal_erp_id` (nebo `export-errored`). | [erp-integration](https://docs.digitoo.ai/documentation/processes/erp-integration.md) |
| Data | `GET /documents/{id}/annotations-values` (mapa pole → hodnota, např. `invoice_id`, `total_due`, `due_date`, `bank_account` jako pole), `…/annotations-confidence` (jistota po polích; **škála neuvedena**), `…/tax-detail`, `…/line-items`, `…/ocr-data`, `…/original-file`. Exporty csv, pdf, pdf_with_isdoc, png, isdoc, xml, xlsx. | [OpenAPI](https://api.digitoo.ai/api-v2-json) |
| Pole | Schéma si nastavuje každá fronta; sekce dodavatel, odběratel, platba, součty, položky, rozpis DPH; `taxable_supply_date` (DUZP). **Úplný výchozí seznam klíčů veřejně není** (uvidíme až v účtu). | [annotation-schema](https://docs.digitoo.ai/documentation/entities/queue/annotation-schema.md) |
| Typ dokladu | `TAX_INVOICE`, `CORRECTIVE_TAX`, `CREDIT_NOTE`, `PROFORMA`, `TAX_PAYMENT_INVOICE`; fronta typu `receipt` pro účtenky. | [register](https://docs.digitoo.ai/documentation/entities/register.md), [hierarchy](https://docs.digitoo.ai/documentation/entities/hierarchy.md) |
| Validace | Součty a rekapitulace DPH, ARES, VIES, spolehlivý plátce DPH, účet zveřejněný v ADIS, IBAN, duplicity, data. `ares`, `vies`, `adis`, `llm_model` jsou ve výčtu zpoplatnitelných funkcí. | [OpenAPI](https://api.digitoo.ai/api-v2-json) |
| Stavy | mj. `waiting-for-human-validation`, `ready-to-export`, `exported`, `extraction-errored`, `extraction-rejected`. Lidskou kontrolu dělá zákazník v aplikaci Digitoo (jde i vložit do naší aplikace přes „embedded access“). | [OpenAPI](https://api.digitoo.ai/api-v2-json), [embedded-access](https://docs.digitoo.ai/documentation/processes/embedded-access.md) |

### 1.3 Přístup, rychlost, zkouška

- Přihlášení `Authorization: Bearer <JWT>`. Pro napojení **servisní token workspace, který nikdy
  nevyprší a má ve workspace práva ADMIN** ([authorization](https://docs.digitoo.ai/authorization.md)).
  Jak ho otočit nebo zúžit, neuvádějí. Klasický API klíč ani OAuth pro aplikace třetích stran nemají.
- Rychlost: nápověda „pár sekund“, **smlouva slibuje zpracování do 24 hodin** (čl. 3.9) ✔
  ([terms](https://digitoo.ai/terms-of-service)).
- Sandbox nenašel; registrace zdarma ano. Délka zkoušky, počet dokladů a jestli v ní jde API —
  neověřeno. Stavová stránka 2. 12. 2026 bez incidentů ([status](https://status.digitoo.ai)).

### 1.4 Cena

- **Veřejný ceník není** (`digitoo.ai/cs/cenik` vrací 404). Cena je v Objednávkovém formuláři ✔,
  obvykle roční závazek s měsíční nebo roční fakturací, k ceně DPH, splatnost 3 dny
  ([terms](https://digitoo.ai/terms-of-service), [payment](https://help.digitoo.ai/en/article/payment-and-account-management)).
- API ukazuje tarify `trial`, `tier_1–3`, `individual` s počtem dokladů, uživatelů a prostorů
  v ceně, kredity s dokupem a odstupňovanou cenou — **bez částek**.
- Kalkulaci 542 dokladů a měsíce proto spočítat nejde (vzorec v oddílu 4).

### 1.5 Data, smlouva, mazání

- Data na **Microsoft Azure, omezeno na Evropu** (konkrétní region neuveden) ✔
  ([security](https://help.digitoo.ai/en/article/security)).
- **Učení:** doklady slouží k učení extrakce „po dobu trvání“ zpracovatelské smlouvy ✔ (tamtéž);
  podle zásad se data pro trénink anonymizují ✔ ([privacy](https://digitoo.ai/privacy-policy)).
  Učení po frontě (`learn`/`relearn` v API) je ověřené; jestli se z našich dokladů učí i model
  sdílený s jinými zákazníky, neověřeno.
- **Uchování:** „nepotřebná data“ standardně **10 let**, smazání na žádost kdykoli, zálohy
  30 dní, mazání je „soft delete“ ✔ ([security](https://help.digitoo.ai/en/article/security)).
  Smlouva přitom slibuje po ukončení 30 dní na stažení a pak nevratné smazání ✔
  ([terms](https://digitoo.ai/terms-of-service)). **Zdroje si odporují.**
- **Zásady ochrany osobních údajů chtějí, aby zákazník osobní údaje v dokladech před nahráním
  anonymizoval**, a když to nejde, předem to Digitoo oznámil ✔ ([privacy](https://digitoo.ai/privacy-policy)).
- **Zpracovatelská smlouva (DPA) veřejně není**; seznam subdodavatelů jen „na vyžádání“ ✔.
  Digitoo používá jazykový model (`llm_model`, `filled_by_llm` v API) — **který a kde, neuvádí**.
- ISO 27001 ani SOC 2 jsem nenašel.

### 1.6 Typy dokladů a jazyky

- Faktury, dobropisy, opravné a zálohové doklady (číselník typu); účtenky ve zvláštní frontě.
- Jazyky extrakce `cs`, `sk`, `en`. Výrobce tvrdí 95–97 % přesnost; to je reklama, ne měření.
- Ručně psané doklady: nezmíněno.

---

## 2. Jak to dnes funguje ve FoodTabu (main 2be43f7, 2. 12. 2026)

### Tok jedné přílohy

```
schránka (IMAP, pg_cron „faktury-z-emailu“ 2× za hodinu, 9 a 39 min)
  → fáze 1: najít přílohy, otisk SHA-256, duplicity, soubor do kbelíku faktury-prilohy
            → faktury_prijem.stav = 'ceka'
  → fáze 2: ISDOC bez AI (lib/faktury-prijem-isdoc.ts)
            PDF/fotka přes Claude (lib/faktury-prijem-ai.ts) — jen se souhlasem vlastníka
  → společné kontroly (lib/faktury-prijem-kontrola.ts + jádro)
  → 'navrh' (režim náhled) nebo zápis do public.faktury (režim automaticky)
```

| Místo | Co dělá | Pro Digitoo důležité |
|---|---|---|
| `lib/faktury-prijem-typy.ts:83` `VytezenyDoklad` | Jednotný tvar vytěženého dokladu pro ISDOC i AI. `null` = nepřečteno, nikdy 0. | **Tohle je „společný formát“.** Digitoo se převede sem. |
| `lib/faktury-prijem-ai.ts:97` `vytezitDokladAI()` | Claude `claude-opus-5-5`, úsilí high, strukturovaný výstup (zod), PDF jako dokument, fotka jako obrázek. Rozlišuje chybu účtu (`ucet`), bez klíče, dočasnou a trvalou chybu. | **Tohle je dnešní „konektor Claude“**, jen bez jména rozhraní. |
| `lib/faktury-prijem-jadro.ts:164` `Sluzby.vytezitAI` | Jádro volá čtení přes vstříknutou funkci — díky tomu jde v testu podvrhnout. | Místo, kde se dnes Claude „zapojuje“; jediné sloveso `vytezitAI` je napsané pro synchronní službu. |
| `lib/faktury-prijem-jadro.ts:630` `zpracovatZaznam()` | Pokus se zapíše před voláním, chyba účtu vrací přílohu do fronty (ne do ruční kontroly), dvě stejná odmítnutí za sebou = zastavit. | Digitoo musí dostat stejné zacházení s chybami účtu (lekce z 1 017 příloh v listopadu). |
| `lib/faktury-prijem-kontrola.ts:175` `zkontrolovatVytezeni()` | Druhá linie: IČO (mod 11), účet a IBAN s kontrolním součtem, data, VS, měna, částka, odběratel = naše firma. Co nesedí → `null` + důvod. | Projde jí **každý** výsledek, ať ho dodal kdokoli. |
| `lib/faktury-prijem-jadro.ts:789` + `kontrola.ts:448` `porovnatSFakturou()` | Stejná faktura už ve Fakturách → `existuje`; stejné číslo a jiná částka → ke kontrole. | Beze změny. |
| `lib/faktury-prijem-jadro.ts:853` `overitUcetDodavatele()` | Nový účet dodavatele = ke schválení (nejčastější podvod). | Beze změny. Nespoléhá na AI ani na Digitoo. |
| `lib/faktury-prijem-kontrola.ts:314` `rozhodnout()` | Stav ve Fakturách: „Ke schválení“, „Ke kontrole úhrady“, „Upomínka…“, „Nutná ruční kontrola…“; nedoklady se nezapisují. | Viz 3.4 — dnes jde jistý doklad rovnou do „Ke kontrole úhrady“. |
| `lib/faktury-prijem-typy.ts:33` `AI_LIMIT_ZA_DEN = 300` | Strop čtení přes AI na firmu a den. | Stejný strop musí platit pro jakoukoli placenou službu. |
| `supabase/migrations/20261008100000_faktury_prijem_z_emailu.sql:60` | `zdroj_vytezeni in ('isdoc','ai')` | Pro druhou službu potřeba migrace (3.2). |
| `lib/integrace-klice.ts` | AES-256-GCM, klíč šifry v `INTEGRACE_KLIC_SIFRY`, nové IV při každém uložení. Banka čte tajemství jen po ověření práva (`lib/banka/tajemstvi.ts` ve větvi Fáze 0). | Tady se uloží API klíč Digitoo. |
| `CLAUDE.md` pravidlo 8, skill `foodtab-ai` | Do modelu nikdy mzdy, docházka, kontakty, zálohy. Uzavřený vstupní typ. Obsah dokladu je DATA, ne pokyn. Nejistý údaj = null. | Platí i pro Digitoo: ven jde jen soubor dokladu (a nic dalšího z FoodTabu). |

### Co je ve frontách (čtecí dotaz do ostré databáze 2. 12. 2026, jen počty)

- **Fronta 542 „Nutná ruční kontrola“ ve Fakturách** (krok 8 Fáze 0): podle auditu Fáze 0
  (větev `finance-faze0-audit`, `docs/hlaseni/audit-finance-faze0.md`) jde o přílohy ze staré
  databáze z 5. 1.–4. 9. 2026, 535 z nich jsou fotky. **Žádná nemá soubor v úložišti FoodTabu**
  — 537 má jen odkaz na OneDrive, 5 nic. **Digitoo ani Claude je dnes nemají z čeho přečíst**
  (otázka 101 ve větvi Fáze 0). Tohle je první překážka, ne kvalita čtení.
- **Příjem z e-mailu** (`faktury_prijem`): 528 příloh čeká na přečtení (`ceka`: 516 PDF, 12 fotek)
  — to jsou hlavně přílohy vrácené „Přečíst znovu“ po výpadku AI; ty soubor mají.
- **Objem za měsíc** (přílohy podle data e-mailu, všechny schránky, květen–listopad 2026):
  PDF 315–379, fotky 20–78, ISDOC 4–9 → **zhruba 350–450 příloh měsíčně ke čtení**.
  Hodně z nich nejsou faktury: 652 PDF a fotek skončilo jako „není doklad“ (dodací listy,
  objednávky, reklamy, loga z podpisů). U služby, která účtuje každý odeslaný doklad nebo stránku,
  by se platilo i za ně.
  Faktur zapsaných za měsíc v době n8n (květen–srpen): 209–433.

### Kudy by Digitoo vešlo

Jádro je už dnes skoro neutrální: čtení je vstříknutá funkce a výsledek má jeden tvar. Chybí tři věci:

1. **Rozhraní** pro víc služeb (dnes jedna funkce `vytezitAI` a `aiNastaveno`, napsané pro Claude).
2. **Asynchronní průběh.** Claude odpoví v jednom volání (do 120 s). Vytěžovací služby typu Digitoo
   doklad přijmou a výsledek vydají později — jádro neumí stav „odesláno, čeká se na výsledek“.
3. **Volba služby za firmu** a místo pro její klíč.

Vzor je neutrální bankovní vrstva z Fáze 0 (`lib/banka/konektor.ts`, `lib/banka/konektory.ts`
ve větvi `finance-faze0`): jádro bez jména banky, konektor = jeden objekt, registr = jediné místo,
kde se banka pozná jménem, test `banka-jadro-bez-jmen` hlídá, že jméno do jádra neproklouzne.

---

## 3. Návrh řešení

### 3.1 Rozhraní „vytěžovač dokladu“

Nová neutrální vrstva `lib/vytezeni/` (stejný vzor jako `lib/banka/`):

- `lib/vytezeni/konektor.ts` — typy a registr, **bez jména jakékoli služby** (hlídá test
  `vytezeni-jadro-bez-jmen`, obdoba `banka-jadro-bez-jmen`), bez IO, testuje se v CI.
- `lib/vytezeni/konektory.ts` — `server-only`, **jediné místo**, které zná služby jménem.
- `lib/vytezeni/claude.ts` — dnešní `lib/faktury-prijem-ai.ts` obalený beze změny chování.
- `lib/vytezeni/digitoo.ts` — nový konektor (převod tvaru Digitoo → společný tvar).

```ts
// lib/vytezeni/konektor.ts — náčrt, ne hotový kód

/** Uzavřený vstupní typ: ven jde JEN tohle. Nic z FoodTabu (lidé, mzdy, kontakty) se sem nedá vložit. */
export type PodkladDokladu = {
  data: Uint8Array
  mime: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp'
  nazevSouboru: string | null
  /** Jen pro konektory, které umí kontext; Digitoo ho nedostane. */
  predmet: string | null
  odesilatel: string | null
}

/** Rozpis DPH — nové v kroku 8 Fáze 0, společné pro všechny služby. */
export type RadekDph = { sazba: number; zakladHaleru: number | null; dphHaleru: number | null }

export type VysledekVytezeni =
  | { stav: 'ok'; doklad: VytezenyDoklad; rozpisDph: RadekDph[] | null; verze: string; jistotaPoli: Partial<Record<PoleDokladu, 'vysoka' | 'stredni' | 'nizka'>> }
  | { stav: 'ceka' }                                   // služba ještě nedopočítala (jen asynchronní)
  | { stav: 'bez_pristupu' }                           // chybí klíč — NIKDY ukázka
  | { stav: 'ucet'; duvod: string }                    // vada účtu u služby (klíč, kredit, limit) — doklad čeká
  | { stav: 'chyba'; duvod: string; docasna: boolean; odmitnuti?: string }

export type KonektorVytezeni = {
  /** Hodnota ve volbě firmy a ve sloupci faktury_prijem.vytezeno_sluzbou. */
  sluzba: string
  nazev: string
  /** 'okamzity' = výsledek v jednom volání; 'odlozeny' = odeslat, výsledek vyzvednout později. */
  druh: 'okamzity' | 'odlozeny'
  podporovaneTypy: readonly PodkladDokladu['mime'][]
  maxVelikostBajtu: number
  /** Smí se teď nabídnout? (Nastavení serveru — capability se ODEBÍRÁ, nespoléhá se na nenastavený klíč.) */
  nabizet(): boolean

  vytezit?(podklad: PodkladDokladu, pristup: PristupKSluzbe, moznosti: { casovyLimitMs: number }): Promise<VysledekVytezeni>
  odeslat?(podklad: PodkladDokladu, pristup: PristupKSluzbe, moznosti: { casovyLimitMs: number }):
    Promise<{ stav: 'odeslano'; externiId: string } | Extract<VysledekVytezeni, { stav: 'bez_pristupu' | 'ucet' | 'chyba' }>>
  vyzvednout?(externiId: string, pristup: PristupKSluzbe): Promise<VysledekVytezeni>
  /** Smazat doklad u služby po vyzvednutí (když to služba umí). */
  smazat?(externiId: string, pristup: PristupKSluzbe): Promise<void>
}

export type PristupKSluzbe = Readonly<Record<string, string>>  // co v něm je, ví jen konektor
```

Formáty: Digitoo nebere WebP (FoodTab ano) a bere TIFF (FoodTab dnes ne). Přílohu, kterou
zvolený konektor neumí, jádro nepošle — zůstane jako dnes nepodporovaný typ s důvodem
(ROZHODNOUT: případně ji přečíst druhou službou, ale jen když to firma povolila).

Proč dvě slovesa místo jednoho: Claude odpoví hned, Digitoo podle povahy služby až za chvíli.
Kdyby jádro předstíralo jedno volání, muselo by uvnitř čekat ve smyčce — a úloha má na Vercelu
strop 60 s (`app/api/uloha/faktury-z-emailu/route.ts:19`).

### 3.2 Kdo kdy co volá

Doporučuji **jen vyzvedávání plánovačem (pg_cron)**, bez webhooku v první verzi:

```
pg_cron „faktury-z-emailu“ (beze změny, 2× za hodinu)
 └ fáze 2, pro každou přílohu 'ceka' (PDF/fotka):
     konektor firmy 'okamzity'  → vytezit()  → kontroly → zápis       (dnešní Claude)
     konektor firmy 'odlozeny'  → odeslat()  → stav 'odeslano' + externí id + čas
 └ fáze 2b (nová, před 2): přílohy 'odeslano' starší než 2 min
     → vyzvednout(): 'ok' → STEJNÉ kontroly → zápis / návrh
                     'ceka' → nechat; po 24 h → 'chyba' (zkusí se znovu), po MAX_POKUSU ruční kontrola
                     'ucet' → vrátit do fronty, zastavit službu v běhu, upozornit (jako dnes u AI)
     → smazat() u služby, když to umí a firma to chce (3.5)
```

- U Digitoo konkrétně: `odeslat()` = `POST /api/v2/queues/{queueId}/upload` s jedním souborem,
  externí id = `document_ids[0]`. `vyzvednout()` = `GET /api/v2/documents/{id}`; hotovo je,
  když extrakce skončila (`ready-to-export`, případně `waiting-for-human-validation` — ověřit
  na zkoušce; FoodTab nechce, aby se doklad kontroloval dvakrát, jednou v Digitoo a jednou
  ve FoodTabu). `extraction-errored` → trvalá chyba (ruční kontrola s důvodem),
  `extraction-rejected` → „není doklad“ (stejné pravidlo jako u Claude). Pak stav `exporting`
  a po zápisu `exported` (oddíl 3.3).
- Smlouva Digitoo slibuje zpracování do 24 hodin; proto okno 24 h, než se odeslání považuje
  za nepovedené.
- **Proč bez webhooku:** faktury nespěchají (dnes se čte 2× za hodinu), nevzniká nová veřejná adresa,
  kterou by šlo zkoušet podvrhnout, a funguje to i při výpadku FoodTabu (výsledek u služby počká).
- **Až by webhook byl potřeba** (rychlost, limit dotazů): `POST /api/vytezeni/udalost/[sluzba]`
  - ověří podpis: Digitoo posílá `x-digitoo-signature` = hex HMAC-SHA256 ze **surového těla**
    klíčem organizace. Route musí číst surový text (`await request.text()`), ne znovu
    serializovaný JSON, a porovnávat `timingSafeEqual`. Podpisový klíč šifrovaný u připojení.
    Špatný podpis → 401 bez podrobností;
  - podpis **nemá časové razítko**, takže starou zprávu jde poslat znovu. Proto **obsahu webhooku
    nevěří**: vezme z něj jen `document_id`, najde podle něj řádek `faktury_prijem` (a tím firmu)
    a výsledek si **sám stáhne** přes API se svým klíčem; zpracování je idempotentní
    (`document_id` + stav);
  - webhook nic nezapisuje do Faktur, jen označí řádek „k vyzvednutí“; zápis dělá úloha.
  Podvržený nebo přehraný webhook tak nanejvýš způsobí jedno zbytečné vyzvednutí.
- **E-mailovou schránku Digitoo nepoužívat** (přeposílat do ní poštu): obešla by otisky,
  duplicity, souhlas vlastníka i denní strop FoodTabu a Digitoo by dostávalo i nedoklady.
- Migrace (jen přídavná): `faktury_prijem.stav` + `'odeslano'`; nové sloupce `vytezeno_sluzbou text`,
  `externi_id text`, `odeslano_kdy timestamptz`; `zdroj_vytezeni` rozšířit o `'sluzba'`
  (neutrálně, jméno služby je ve `vytezeno_sluzbou`). Unikátní index `(vytezeno_sluzbou, externi_id)`.
- Denní strop `AI_LIMIT_ZA_DEN` přejmenovat na strop placeného čtení a počítat do něj **odeslané**
  doklady u jakékoli služby (pokus se zapisuje před voláním — stejně jako dnes).

### 3.3 Převod výsledku Digitoo na dnešní tvar

Konektor `lib/vytezeni/digitoo.ts` po vyzvednutí stáhne `annotations-values`,
`annotations-confidence`, `tax-detail` a `ocr-data` a převede je na `VytezenyDoklad` (+ `rozpisDph`).
Názvy klíčů Digitoo označené „?“ nejsou veřejně ověřené — potvrdí je výchozí schéma fronty
po založení účtu (`GET /api/v2/queues/{id}`).

| `VytezenyDoklad` | Digitoo | Pozor |
|---|---|---|
| `typ` | `document_type`: `TAX_INVOICE` → faktura, `CREDIT_NOTE` → dobropis, `CORRECTIVE_TAX` → dobropis + důvod „opravný doklad, zkontrolujte znaménko“, `PROFORMA` → zalohova_faktura, `TAX_PAYMENT_INVOICE` → faktura + důvod „daňový doklad k přijaté platbě — nejspíš už zaplaceno“; stav `extraction-rejected` → neni_doklad; cokoli jiného → jiny_doklad, jistota nízká | `TAX_PAYMENT_INVOICE` nesmí skončit mezi fakturami k úhradě (dvojí platba zálohy). |
| `dodavatelIco`, `dodavatelNazev` | sekce `supplier_details` (IČO jako `sender_register_id`?) | |
| `odberatelIco`, `odberatelNazev` | sekce `recipient_details` (?) | Kontrola „faktura na jinou firmu“ musí zůstat. |
| `cisloDokladu` | `invoice_id` | ověřeno v příkladu odpovědi |
| `variabilniSymbol` | `var_sym` (?) | |
| `castkaCelkem` | `total_due` (k úhradě) | Ne `total_incl_tax` — po odečtení zálohy se liší. |
| `mena` | `currency` | |
| `datumVystaveni` | `issue_date` (?) | |
| `duzp` | `taxable_supply_date` | ověřeno ve schématu |
| `datumSplatnosti` | `due_date` | |
| `ucetDodavatele` | `bank_account` / `iban` — **pole hodnot** | Jedna hodnota → použít. Víc hodnot → ta, kterou má dodavatel ve schválených fakturách; jinak `null` + důvod „na dokladu je víc účtů“. |
| `rozpisDph` | `tax-detail` (sazba, základ, daň) | Nové; projde kontrolou součtů z kroku 8. |
| `ukazkaTextu` | `ocr-data`, prvních ~1 500 znaků | Tvar odpovědi neověřen; bez textu nefunguje učení z odmítnutí (`faktury_vzory_odmitnuti`). |
| `jistotaTypu` + jistota polí | `annotations-confidence` | Škála neuvedena (0–1, nebo 0–100?) — práh až po zkoušce. |
| `duvodyKontroly` | validační hlášky Digitoo se závažností `error`/`warning` | Převzít jako důvody s předponou „Digitoo:“ — hlavně „účet není zveřejněný“ a „nespolehlivý plátce DPH“. Rozhodují ale vždy kontroly FoodTabu. |

Pravidla převodu:

- **Prázdné, nečitelné nebo nejisté pole = `null` + důvod**, nikdy 0, nikdy dopočet v konektoru.
- **Jistota pole** pod prahem (ROZHODNOUT po zkoušce) → `vyzadujeKontrolu = true` a důvod
  „Digitoo si není jisté polem X“. Hodnota zůstane jako návrh, ale doklad jde ke schválení.
- Částky z Digitoo (číslo nebo text) na čísla v jednotkách měny; haléře až při zápisu
  (`castkaPrijmuNaHalere`, jako dnes).
- Po převzetí konektor nastaví doklad v Digitoo na `exported` s `internal_erp_id` = id řádku
  `faktury_prijem` (doporučený tok Digitoo; další vyzvednutí ho pak nevezme znovu).

Pak **stejná cesta jako dnes**: `zkontrolovatVytezeni()` → `porovnatSFakturou()` →
`overitUcetDodavatele()` → nová kontrola součtů a DPH (krok 8) → `rozhodnout()`.

Nová kontrola součtů a DPH (krok 8 Fáze 0, společná pro Claude i Digitoo), běžným kódem:
- součet základů + součet DPH po sazbách = celkem (tolerance zaokrouhlení ± 1 Kč, u haléřového
  vyrovnání ± 0,50 Kč — ROZHODNOUT s účetní);
- DPH ≈ základ × sazba pro každou sazbu z platných českých (0, 12, 21 %) a slovenských sazeb;
- dobropis = záporné částky všude, ne jen v součtu.
Co nesedí → důvod a „Ke schválení“. **Žádná služba nic neschvaluje**: stav, který Digitoo uvnitř
sebe označí jako „schváleno“/„exportováno“, se nikdy nepromítne do stavu faktury ve FoodTabu.

### 3.4 „Ke schválení“, ne „Ke kontrole úhrady“

Zadání kroku 8 říká „AI nic neschvaluje“; dnešní `rozhodnout()` (`kontrola.ts:351–357`) přitom
pošle jistou fakturu rovnou do „Ke kontrole úhrady“ (audit Fáze 0: 54 faktur za 615 353,64 Kč,
otázka 102). Pro Digitoo navrhuji od prvního dne: **každý výsledek ze služby → „Ke schválení“**,
bez ohledu na jistotu, dokud Šéfík na otázku 102 neodpoví jinak. Pak platí totéž pravidlo pro
všechny služby stejně (jedno místo v `rozhodnout()`, žádná výjimka podle jména služby).

### 3.5 Klíče a data

- **Klíč jen na serveru, šifrovaný.** API klíč Digitoo (a případně tajemství webhooku) se uloží
  u připojení přes `lib/integrace-klice.ts` (AES-256-GCM), čte se jen na serveru po ověření práva
  (vzor `lib/banka/tajemstvi.ts`). Formulář klíč jen přijme; zpátky ukáže „uloženo“ a otisk,
  nikdy klíč. Do logu, chybové hlášky ani do `faktury_prijem.duvod` nikdy (chyby se hlásí
  vlastním textem, tělo odpovědi služby se do důvodu nekopíruje celé — stejně jako u Claude).
- **Servisní token Digitoo nikdy nevyprší a má v prostoru (workspace) práva ADMIN.** Proto:
  pro FoodTab **samostatný workspace** s jedinou frontou (ne ten, kde pracuje účetní), token jen
  šifrovaně na serveru, a postup, jak ho zneplatnit, zjistit od Digitoo předem (otázka 12
  v oddílu 7). Předání: Šéfík ho vloží sám do formuláře v Integracích (až bude), pro zkoušku
  do Správce pověření Windows na tomto počítači (stejně jako token Supabase CLI) — **nikdy
  do chatu, e-mailu ani souboru v repozitáři** (repozitář je veřejný).
- **Dvě možnosti, čí je účet** (otázka 315):
  (a) účet firmy — klíč firmy, šifrovaný u firmy, platí firma; FoodTab je jen napojení
      (odpovídá režimu „zákaznický klíč“ ve skillu `foodtab-ai`);
  (b) účet FoodTabu — jeden klíč v prostředí serveru (`DIGITOO_API_KEY`), platí FoodTab a účtuje
      dál. Pro prodej aplikace jednodušší, ale FoodTab se stává zpracovatelem pro všechny firmy.
- **Ven jde jen soubor dokladu.** Bez předmětu a odesílatele e-mailu (Digitoo je nepotřebuje),
  bez čehokoli o lidech z FoodTabu. Uzavřený typ `PodkladDokladu` to hlídá v diffu.
- **Pojistka nesmí záviset na nenastavení:** konektor Digitoo je v registru vypnutý
  (`nabizet() = false`), dokud ho nezapne nastavení serveru; samotný chybějící klíč nestačí.

### 3.6 Volba služby za firmu a cesta zpět

- V Integracích přibude dlaždice **„Čtení dokladů“** (vedle Banky a Pokladny): připojení Digitoo
  = řádek `integrace_pripojeni` s novou oblastí `vytezovani` (migrace rozšíří kontrolu
  `integrace_pripojeni_oblast_check`, dnes `pokladna, banka, ucetnictvi, email_dokladu,
  rezervace`), klíč v `integrace_tajemstvi` jako u ostatních, a přepínač
  **„Číst PDF a fotky přes: Claude / Digitoo“ za celou firmu** (výchozí Claude). Souhlas s AI
  u jednotlivých schránek (`prijem_dokladu.ai`) zůstává, jak je.
- Volba Digitoo je vědomý klik vlastníka se záznamem kdo a kdy (stejně jako dnešní souhlas s AI)
  — doklady odcházejí další firmě.
- **Přepnutí zpět** platí od další přílohy. Přílohy už odeslané do Digitoo se dál vyzvednou;
  když Digitoo do 24 h nevydá, vrátí se do fronty a přečte je zvolená služba.
- **Při výpadku Digitoo se automaticky nepřepíná na Claude** (dvojí útrata, doklady by odešly
  jiné firmě bez vědomé volby). Přílohy počkají jako dnes u výpadku AI a přijde upozornění.
  Pokud to Šéfík chce jinak, je to jedna volba „při výpadku číst přes Claude“ (otázka 317).
- Volbu respektuje i krok 8 (nové čtení fronty ve Fakturách): použije stejný registr, ne vlastní
  volání Claude.

### 3.7 Zkušební režim: 20 dokladů, Claude vs. Digitoo, pole po poli

Cíl: rozhodnout podle čísel, ne podle reklamy. Nic se nezapisuje do Faktur ani do `faktury_prijem`.

1. **Vzorek** (skript, jen čtení): 20 příloh **se souborem** z `faktury_prijem`.
   Složení: ~10 běžných PDF, 4 fotky/skeny, 2 vícestránkové, 1 dobropis, 1 zálohová,
   1 slovenská nebo cizojazyčná, 1 nedoklad (dodací list). Fronta 542 se pro zkoušku nehodí —
   nemá soubory.
   **Správná odpověď:** (a) u PDF, ke kterému přišel ve stejném e-mailu ISDOC (strojově čitelná
   faktura; příjem je páruje, `vysledek.k_isdoc_casti`), je přesná zadarmo — takových je ale
   málo a jsou to spíš velcí dodavatelé; (b) u ostatních ji potvrdí člověk (Šéfík nebo účetní)
   na obrazovce „vedle sebe“: doklad, výsledek A, výsledek B, zaškrtnout správné. Faktury
   ve Fakturách jako reference nestačí — většinu zapsal n8n nebo AI bez lidské kontroly.
   **Dokud není podepsaná zpracovatelská smlouva s Digitoo:** do vzorku jen doklady od
   právnických osob (s.r.o., a.s.), žádné faktury od živnostníků (jméno, adresa a účet fyzické
   osoby). Seznam vzorku Šéfík předem odsouhlasí.
2. **Běh** (jen na Šéfíkův pokyn, stojí peníze u obou): každý doklad se pošle oběma konektorům.
   Výsledky do nové tabulky `faktury_vytezeni_zkouska` (tenant_id, příloha, služba, výsledek jsonb,
   trvání, odhad ceny) s RLS jen pro vlastníka; po vyhodnocení smazat. U Digitoo po vyzvednutí
   doklad smazat i tam (pokud to API umí).
3. **Vyhodnocení pole po poli** proti správné odpovědi z bodu 1: typ dokladu, IČO dodavatele, číslo dokladu,
   VS, částka celkem, měna, datum vystavení, DUZP, splatnost, účet, rozpis DPH (kde ho má reference).
   Pro každou službu: kolik polí sedí, kolik je `null` (nevadí — jde ke kontrole), kolik je
   **špatně a sebejistě** (to je nejhorší), kolik dokladů by prošlo kontrolami bez důvodu,
   průměrný čas a cena za doklad.
4. **Výstup** `docs/hlaseni/stav-YYYY-MM-DD-vytezeni-zkouska.md` — jen souhrny a čísla řádků
   evidence, žádné názvy dodavatelů, částky ani čísla účtů.

Rozhodovací pravidlo (návrh): Digitoo má smysl zapnout, když na vzorku dá **méně sebejistých chyb**
než Claude a zároveň **méně dokladů ke schválení**, a cena za měsíc je přijatelná.

### 3.8 Jak to zapadá do kroku 8 Fáze 0

Krok 8 se teď dělá ve vlastní větvi (`finance-faze0-k5678`). Zadání Fáze 0 přitom zakazuje
měnit e-mailový příjem kromě oprav chyb a psát do jádra cokoli pro jednu službu. Proto dvě fáze:

1. **V kroku 8 (bez Digitoo):** nové čtení dokladů ve frontě Faktur postavit rovnou nad neutrální
   rozhraní `lib/vytezeni/` s jediným konektorem Claude; rozšířit schéma výstupu o rozpis DPH;
   kontrolu součtů a DPH napsat jako společnou funkci nad `VytezenyDoklad` + `rozpisDph`;
   pravidlo „výsledek služby → Ke schválení“ (podle odpovědi na 102); ukládat spotřebu tokenů.
   E-mailový příjem může zatím volat dál `vytezitAI` — obal konektoru Claude je stejná funkce.
2. **Po Fázi 0, samostatná PR (jen když Šéfík Digitoo schválí):** konektor Digitoo, stav
   `odeslano` + vyzvedávání v úloze, dlaždice „Čtení dokladů“, volba za firmu, zkouška
   na 20 dokladech. Jádro příjmu přejde z `vytezitAI` na registr konektorů.

Krok 8 tím nic neztrácí a Digitoo pak znamená jeden nový soubor konektoru a jednu migraci,
ne přepis kontrol.

---

## 4. Odhad nákladů

### Claude (dnešní stav) — odhad, ne měření

FoodTab dnes nezapisuje, kolik tokenů jedno čtení spotřebovalo, takže skutečnou cenu za doklad
neznáme. Odhad z ceníku Anthropicu (`claude-opus-5-5`: 4 USD za milion vstupních a 20 USD za
milion výstupních tokenů; dávkové API −50 %; Sonnet 5.5 za polovinu; ceník čten 2. 12. 2026):

| Položka | Předpoklad |
|---|---|
| Vstup | zadání ~1 200 tokenů + 1–2 strany PDF (~1 500–3 000 tokenů na stranu) nebo fotka (~1 600) → 3 000–7 000 tokenů |
| Výstup | přemýšlení při úsilí `high` + JSON s úryvkem textu → 1 500–5 000 tokenů |
| Za doklad | **0,04–0,13 USD, tj. asi 1–3 Kč** (kurz ~22 Kč/USD — předpoklad) |
| Měsíc (350–450 příloh) | **asi 300–1 300 Kč** (vč. nedokladů, které se taky čtou) |
| 528 příloh čekajících v příjmu | **asi 500–1 500 Kč** jednorázově; přes dávkové API asi polovina |
| Fronta 542 | dnes 0 Kč — není co číst (chybí soubory) |

Krok 8 Fáze 0 chce odhad zapsat před hromadnou dávkou — navrhuji proto i bez Digitoo začít
**ukládat spotřebu (`usage`: tokeny vstup/výstup) u každého čtení**; zkouška na 20 dokladech pak
dá skutečnou cenu místo odhadu.

### Digitoo — spočítat nejde

Ceník není veřejný. Kostra pro dosazení čísel z nabídky (vše neověřené předpoklady):

```
měsíc       = paušál tarifu + max(0, doklady − doklady v tarifu) × cena kreditu
jednorázově = 528 (příjem, mají soubor) × cena kreditu, nebo měsíc ve vyšším tarifu
              (+ 542 z fronty Faktur, až budou mít soubory)
doklady     = 350–450 příloh měsíčně, z toho část nedokladů (spotřebuje je „Spam“?)
navíc       = ARES / VIES / ADIS / jazykový model, pokud jsou placené zvlášť; DPH 21 %
```

| Scénář | Dokladů | Claude (odhad) | Digitoo |
|---|---|---|---|
| Jednorázově, čekající v příjmu | 528 | 500–1 500 Kč | z nabídky |
| Běžný měsíc | ~300 | 250–850 Kč | z nabídky |
| Běžný měsíc | ~450 | 400–1 300 Kč | z nabídky |
| Běžný měsíc | ~600 | 550–1 700 Kč | z nabídky |

Rozhodující jsou otázky 1–3 v oddílu 7 (cena za doklad nebo stránku, platí se za „Spam“?,
minimální závazek). Roční závazek u služby, kterou teprve zkoušíme, je sám o sobě riziko.

---

## 5. Varianta: Digitoo nepřipojovat

Je to rozumná varianta a dnes ji doporučuji jako **výchozí, dokud zkouška neukáže opak**:

- **Problém fronty 542 je chybějící soubor, ne čtení.** Digitoo ho nevyřeší (otázka 101).
- **Claude po doplnění kreditu zase čte** a kontroly FoodTabu za ním stojí na vlastních nohou.
  Co mu chybí (rozpis DPH, kontrola součtů, „Ke schválení“ místo rovnou k úhradě), dodělává
  krok 8 — a to je potřeba i s Digitoo, protože kontroly patří FoodTabu, ne službě.
- **Nejsilnější věci Digitoo jdou udělat i bez něj:** ARES, spolehlivý plátce DPH a zveřejněné
  účty plátců (ADIS) mají veřejná rozhraní státu. Kontrola „účet je zveřejněný u finančního úřadu“
  je proti podvodům s fakturami cenná a FoodTab ji může dělat sám, zadarmo, pro všechny
  služby stejně (návrh na samostatný úkol).
- **Méně firem s doklady = méně smluv a rizik.** Digitoo by bylo druhé místo (vedle Anthropicu),
  kam odcházejí faktury s osobními údaji, a podle vlastních stránek se na nich učí a drží je dlouho.
- **Žádný roční závazek** za službu s neznámou cenou.

Kdy by Digitoo smysl dávalo:

- zkouška ukáže výrazně méně sebejistých chyb (hlavně u fotek a vícestránkových faktur);
- přijdou na řadu **položky faktur** (foodcost, sklad v dalších fázích) — Digitoo je vytěžuje
  a učí se po dodavatelích;
- účetní firmy už s Digitoo pracuje (export do Pohody/Money) — pak by FoodTab i účetnictví
  četly stejná data a doklad by se nečetl dvakrát.

---

## 6. Rizika a co musí rozhodnout Šéfík

### Rizika

| Riziko | Co s tím |
|---|---|
| Osobní údaje: učení na dokladech, 10 let uchování, požadavek anonymizovat, neznámý jazykový model a subdodavatelé, DPA veřejně není | Před ostrými daty podepsaná DPA a odpovědi na otázky 5–8 (oddíl 7). Zkouška jen s doklady právnických osob. Mazání po vyzvednutí (pokud ho API opravdu umí trvale). |
| Servisní token bez expirace s právy ADMIN | Samostatný workspace jen pro FoodTab, šifrování, postup zneplatnění předem. |
| Webhook bez časového razítka (přehrání zprávy) | V první verzi bez webhooku; později jen jako „podnět k vyzvednutí“. |
| Výsledek „sebejistě špatně“ (účet, částka) | Stejné kontroly FoodTabu pro každou službu, nový účet dodavatele vždy ke schválení, žádná služba nic neschvaluje. |
| Dvojí kontrola (v Digitoo i ve FoodTabu) | Kontrola jen ve FoodTabu; Digitoo nastavit tak, aby doklady nečekaly na člověka u nich (ověřit na zkoušce). |
| Neznámá cena, roční závazek | Rozhodnout až po nabídce a zkoušce; neutrální rozhraní dovolí kdykoli přepnout zpět na Claude. |
| Zpracování „do 24 hodin“ podle smlouvy | Faktury nespěchají; po 24 h zpět do fronty a upozornění. |
| Formáty (WebP ano u nás, ne v Digitoo) | Konektor hlásí, co umí; nepodporované zůstanou s důvodem. |
| Výpadek nebo konec služby (malá firma) | Přepnutí zpět na Claude je jedna volba; data zůstávají ve FoodTabu. |
| Placené čtení nedokladů | Zjistit, jestli „Spam“ spotřebuje kredit; jinak předtřídit nedoklady levně u nás. |

### Co musí rozhodnout Šéfík

- **314** — připojit hned, nebo nejdřív zkouška na 20 dokladech (doporučuji zkoušku);
- **315** — čí účet u Digitoo: firmy, nebo FoodTabu (doporučuji účet firmy);
- **316** — smí doklady odcházet další službě a za jakých podmínek (DPA, mazání);
- **317** — při výpadku Digitoo čekat, nebo číst přes Claude (doporučuji čekat);
- a už otevřené z auditu Fáze 0: **101** (soubory k frontě 542 z OneDrive) a **102** (smí služba
  zapsat fakturu rovnou do „Ke kontrole úhrady“, nebo vždy „Ke schválení“).

---

## 7. Otázky pro obchod Digitoo

Posílá Šéfík (já nikoho nekontaktuji). Čísla odkazuje tento návrh.

1. **Ceník:** tarify, cena za doklad nebo kredit a měna bez DPH. Je kredit doklad, nebo stránka?
   Spotřebuje kredit „Spam“ (`extraction-rejected`), opakovaná extrakce, smazaný doklad, PDF s ISDOC?
2. **Nabídka:** kolik stojí jednorázově ~530 dokladů a běžný měsíc s 300 / 450 / 600 doklady?
   Minimální závazek? Jde fakturovat měsíčně a zrušit po měsíci?
3. **Co je v ceně:** API, rozpis DPH a položky, ARES/VIES/ADIS, jazykový model, webhooky,
   „embedded access“; účtuje se po prostoru (workspace)?
4. **Zkouška:** délka, počet dokladů, je v ní API? Existuje testovací prostředí?
5. **Zpracovatelská smlouva (DPA):** znění, podpis, úplný seznam subdodavatelů včetně poskytovatele
   jazykového modelu a jeho regionu, přenosy mimo EU, konkrétní region Azure.
6. **Učení a uchování:** učí se z našich dokladů i model sdílený s jinými zákazníky? Jde to vypnout?
   Jak se „10 let nepotřebných dat“ (nápověda) srovná s anonymizací (zásady) a smazáním 30 dní
   po ukončení (smlouva)?
7. **Mazání:** je `POST /documents/purge` trvalé? Jde trvale smazat jeden doklad přes API?
   Automatické mazání po X dnech? Jak dlouho zůstává doklad v zálohách?
8. **Anonymizace:** co znamená povinnost anonymizovat osobní údaje v dokladech u faktur od
   živnostníků (jméno, adresa, účet), které anonymizovat nejdou?
9. **Bezpečnost:** ISO 27001, SOC 2, zpráva z penetračního testu?
10. **Limity:** max. velikost souboru a počet stran, limity dotazů, souběžnost; skutečná doba
    zpracování proti smluvním 24 hodinám.
11. **Webhooky:** opakování a časový limit doručení; je podepsané i `notify_webhook_url`;
    jak se bránit přehrání zprávy bez časového razítka?
12. **Tokeny:** platnost JWT a obnovovacího tokenu; jak zneplatnit nebo vyměnit servisní token;
    jde mu dát užší práva než ADMIN prostoru?
13. **Schéma polí:** úplné výchozí schéma fronty přijatých faktur a klíče pro IČO, DIČ, VS, DUZP
    a datum vystavení; škála jistoty (0–1, nebo 0–100)?
14. **Upload:** pole `file`, nebo `files`? Co dělá parametr `merge`?
15. **Více podniků:** jedna organizace s prostorem pro každý podnik, nebo organizace pro každý?
    Vliv na cenu a oddělení dat.
16. **Kvalita:** účtenky, slovenské a cizojazyčné faktury, ručně psané doklady; podpora WebP a HEIC?
17. **Lidská kontrola:** nabízí Digitoo kontrolu dokladů svými lidmi jako službu?
18. **Plány:** doména digitoo.cz vs. digitoo.ai; kdy zmizí zastaralé validační endpointy.
