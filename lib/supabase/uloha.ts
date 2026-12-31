import 'server-only'

import { timingSafeEqual } from 'node:crypto'

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

import { funkceNeexistuje } from '@/lib/supabase/dotaz'

/**
 * Klient pro naplánované úlohy.
 *
 * ---------------------------------------------------------------------
 * PROČ EXISTUJE
 *
 * Naplánovaná úloha nemá přihlášeného člověka. Běžný serverový klient
 * jede pod účtem toho, kdo se ptá — a tady se neptá nikdo, takže by
 * politiky nepustily nic.
 *
 * ---------------------------------------------------------------------
 * PRAVIDLO 6
 *
 * `service_role` obchází politiky, takže se do prohlížeče nesmí dostat
 * NIKDY. Proto:
 *
 *   * `import 'server-only'` — když se tenhle modul omylem dostane do
 *     klientského grafu, překlad SPADNE. Ne varování, chyba.
 *   * proměnná se jmenuje bez `NEXT_PUBLIC_`, takže ji Next do balíčku
 *     pro prohlížeč nedá ani nedopatřením.
 *
 * Klíč otevírá celou databázi. Volat se s ním smí jen to, co je
 * v `app/api/uloha/…`, a jen za tajemstvím. Výjimky (vždy jen na
 * serveru, nikdy s daty z prohlížeče jako filtrem na cizí řádky):
 *   * `app/k/[klic]` — krátký odkaz,
 *   * `lib/komunikace/push-hned.ts` — push hned po odeslání zprávy, jen
 *     k upozorněním zprávy, kterou databáze právě přijala pod účtem
 *     odesílatele (id vrací `poslat_zpravu`),
 *   * `app/pozvanka/[token]/akce.ts` (`poslatPrvniKod`) — založení účtu
 *     pro nově pozvaného, JEN pro adresu z platné pozvánky v databázi
 *     (`pozvanka_info`), nikdy pro adresu z prohlížeče.
 *   * `app/[rozsah]/finance/integrace/email/akce.ts` (`spustitPrijemTed`,
 *     `zapsatNavrhyAkce` → `lib/faktury-prijem-sync.ts`) — příjem faktur
 *     hned / zápis návrhů, až po `integrace.manage` + `faktury.manage`
 *     a dohledání schránky uživatelským klientem s `tenant_id` firmy.
 *   * `app/[rozsah]/finance/platby/import/akce.ts` → `lib/finance-navrhy-parovani.ts`
 *     (`najitNavrhyParovani`) — návrhy párování po importu výpisu, až po
 *     `finance.manage` za celou firmu a zápisu dávky pod přihlášeným;
 *     firma jen z přihlášení, do Faktur přes pristupKFakturamUlohy, zápis
 *     jen funkcí `zapsat_navrhy_parovani` (návrh nic neplatí). Dřív tu byl
 *     `vratitNeuhrazenou` — od Finance Fáze 0, kroku 2 vrací fakturu
 *     databázová funkce pod přihlášeným, bez služby. Automatické párování
 *     po importu (`lib/finance-automaticke-parovani.ts`) odtud zmizelo
 *     taky: jisté shody z nahrané dávky páruje `sparovat_jiste_z_davky`
 *     pod přihlášeným a databáze sama ověří autora dávky a právo.
 *   * `app/[rozsah]/finance/platby/akce.ts` (`najitNavrhyTed`) →
 *     `lib/finance-navrhy-parovani.ts` — tlačítko „Najít návrhy" ve
 *     frontě návrhů, až po `finance.manage` za celou firmu a po
 *     `smi_potvrdit_parovani` pod přihlášeným (kdo smí návrh potvrdit,
 *     smí ho i hledat); firma jen z přihlášení, stejné hledání jako po
 *     importu výpisu.
 *   * `app/api/prevod-faktur` (`lib/faktury-prevod-sync.ts`) — převod
 *     faktur ze staré databáze do hlavní; za CRON_SECRET, krok vždy
 *     výslovně a zapisující s potvrzením, firma VÝHRADNĚ z
 *     FAKTURY_DB_TENANT_ID. Není pod /api/uloha, protože ji nikdy nespouští
 *     plánovač — jen Šéfík ručně. Zmizí s úklidem po převodu.
 *   * `lib/faktury-pristup.ts` (`pristupKFakturamUlohy`,
 *     `firmySOtevrenymiFakturami`) — brána Faktur pro úlohy výš; čte jen
 *     stav převodu firmy.
 *   * `app/api/pokladna/prodeje` — příjmové API pro pokladny: klíč
 *     nahrazuje přihlášení, určuje připojení a tím firmu i pobočku;
 *     z těla se bere jen obsah prodeje (zápis přes
 *     `pokladna_nahradit_prodeje`, která pobočku hlídá znovu).
 *   * `lib/pokladna-sync.ts` z `app/[rozsah]/finance/integrace/pokladna/akce.ts`
 *     a `app/api/integrace/dotykacka/vratit` („Synchronizovat teď",
 *     první stažení po připojení) a `pokladna_odebrat_prodeje` po změně
 *     přiřazení provozovny — až po `integrace.manage` a dohledání
 *     připojení uživatelským klientem s `tenant_id` firmy.
 *   * `lib/kb-adaa-sync.ts` z `app/[rozsah]/finance/integrace/banka/akce.ts`
 *     („Synchronizovat teď", výběr účtu) a `app/api/integrace/kb/vratit`
 *     (první stažení po souhlasu v KB) — až po dohledání připojení
 *     uživatelským klientem (RLS) a uložení souhlasu službou po ověření
 *     `integrace.manage` (`zapsatSouhlasBanky`, níž).
 *   * `lib/banka/tajemstvi.ts` (`precistTajemstviBanky`) z
 *     `app/[rozsah]/finance/integrace/banka/akce.ts` (obnova souhlasu)
 *     a `app/api/integrace/kb/{registrace,vratit}` — šifra přístupových
 *     údajů k bance JEDNOHO připojení, až když databáze pod účtem
 *     přihlášeného potvrdí `integrace.manage` (`integrace_overit_spravu`),
 *     a jen řádek firmy, kterou vrátila databáze. Dřív RPC
 *     `integrace_precti_tajemstvi`, které šifru vydalo i do prohlížeče
 *     (migrace 20261210100000).
 *   * `lib/banka/strana-pripojeni.ts` (`zapsatSouhlasBanky`) z
 *     `app/api/integrace/kb/vratit` a `app/api/integrace/enablebanking/vratit`
 *     — co vrátila banka (seznam účtů ze souhlasu, platnost) a kdo souhlas
 *     v bance dal (`souhlas_dal` = přihlášený, který se z banky vrátil).
 *     Přihlášený bez práva udělovat schvalování údaje ze souhlasu
 *     nezapíše (spoušť 14d, migrace 20261210130000). Až když databáze pod
 *     účtem přihlášeného potvrdí `integrace.manage`
 *     (`integrace_overit_spravu`), jen řádek firmy, kterou vrátila,
 *     a NIKDY se tím nemění vybraný bankovní účet ani spojení — ty
 *     zůstanou, jak jsou, jinak se neuloží nic. Účet pak vybere
 *     `vybrat_bankovni_ucet` pod přihlášeným (14e). Návrat přijme jen od
 *     toho, kdo pokus zahájil, s posledním pokusem; nový přístup k bance
 *     (refresh token KB) uloží `banka_uloz_tajemstvi` (14f, jen service_role).
 *   * `lib/banka/strana-pripojeni.ts` (`zahajitPokusBanky`,
 *     `ulozitTajemstviPokusu`, `dokoncitPripojeniFio`) z
 *     `app/[rozsah]/finance/integrace/banka/akce.ts` (zahájení KB, Enable
 *     Banking, obnova souhlasu KB, Fio) a `app/api/integrace/kb/registrace`
 *     — kdo pokus zahájil (`zahajil`), klíč pokusu, přístup k bance
 *     (`banka_uloz_tajemstvi`) a u Fio číslo účtu s tokenem
 *     (`banka_dokoncit_fio`). Přihlášenému přístup k bance databáze
 *     neuloží vůbec (14f, kontrola 2. 12., kolo 4). Vždy až když databáze
 *     pod účtem přihlášeného potvrdí `integrace.manage`
 *     (`integrace_overit_spravu`), jen řádek firmy, kterou vrátila.
 *   * `app/api/integrace/saltedge/webhook` → `zpracovatCallbackSaltEdge`
 *     (`lib/banka/strana-pripojeni.ts`) — podepsaný callback bez
 *     přihlášeného; jen obnoví stav připojení, které spojení už zná
 *     (právě jedno, živé, Salt Edge). Čekajícímu připojení spojení
 *     nepřiděluje (kontrola 2. 12., otázka 169).
 *   * Jiné platby — `app/[rozsah]/finance/trzby/jine-platby/akce-pos.ts`
 *     a `akce-ai.ts` (a přes ně `lib/pokladna-relace.ts`): otevření relace
 *     pokladny (rozšifrování tokenu), výsledek dohledání v pokladně
 *     (`jine_platby_zapsat_kontrolu`), zabrání a ukončení výdeje
 *     (`pos_operace_zahajit` / `_dokoncit`), katalog (`pos_katalog_nahradit`),
 *     pokus a výsledek rozpoznání AI (`jine_platby_zahajit_rozpoznani` /
 *     `_dokoncit_rozpoznani`). Vždy až po `pripravit()`: firma z členství,
 *     záznam načtený uživatelským klientem (RLS) a právo agendy na pobočce
 *     záznamu (`hasAccess`), a jen s id toho záznamu a jeho připojení.
 *     Tyhle funkce jsou v databázi jen pro service_role schválně: „ověřeno
 *     v pokladně" a „rozpoznala AI" se nesmí dát zapsat z prohlížeče.
 *   * Jiné platby — `app/[rozsah]/finance/trzby/jine-platby/akce-soubory.ts`:
 *     připojení nahraného dokladu (`jine_platby_pripojit_soubor`, jen pro
 *     service_role — kontrola 19. 10., N1). Otisk sha256 a typ podle obsahu
 *     počítá server ze stažených bajtů; kdyby RPC smělo volat authenticated,
 *     poslal by si otisk kdokoli sám a pojistka „stejná fotka podruhé
 *     neprojde" by nic nehlídala. Až po ověření práva zadat/upravit na
 *     pobočce záznamu uživatelským klientem, jen s id toho záznamu, cestou
 *     v jeho složce kbelíku a `p_nahral` = id přihlášeného (vlastník
 *     objektu v úložišti musí sedět).
 *   * Rezervace z Choice — `lib/rezervace-choice-sync.ts` z akcí
 *     `app/[rozsah]/rezervace/akce.ts` („Načíst teď“, „Ověřit znovu“)
 *     a z `app/api/rezervace/choice/callback` (ověření tokenu, kontrola,
 *     že tentýž podnik není u jiné pobočky téže firmy, první načtení).
 *     Fronta dotazů na Choice (`rezervace_choice_zabrat_dotaz`), odstup
 *     „Ověřit znovu“ (`rezervace_choice_zabrat_overeni`) a zápis
 *     ze zdroje (`rezervace_importovat_zdroj`) jsou jen pro service_role
 *     schválně: přihlášený by si jinak zabíral frontu dopředu a zapisoval
 *     „rezervace z Choice“ sám. Vždy až po přihlášení, právu na pobočce
 *     připojení (`integrace.manage`, u „Načíst teď“ i `rezervace.manage`)
 *     a dohledání připojení uživatelským klientem; jen s id toho připojení.
 *   * Nové přečtení faktur (Finance Fáze 0, krok 8) —
 *     `lib/faktury-precteni-sync.ts` z akce `pokracovatVCteni`
 *     v `app/[rozsah]/finance/faktury/precteni/akce.ts`. Až po ověření,
 *     že přihlášený je MAJITEL firmy (`getContext`), a po načtení běhu
 *     uživatelským klientem (RLS) s `tenant_id` firmy ze serveru; jen
 *     s id toho běhu. Zabrání faktury (`precteni_zabrat`), rezervace
 *     ceny (`precteni_rezervovat`), zápis výsledku (`precteni_zapsat`)
 *     a zastavení po chybě účtu (`precteni_zastavit`) jsou v databázi
 *     jen pro service_role schválně: „přečetla AI" a útrata se nesmí dát
 *     zapsat z prohlížeče. Soubor faktury se stahuje jen ze složky firmy
 *     (cestu vrací databáze z řádku faktury). Faktura se tím nemění —
 *     vznikne jen návrh; potvrzuje ho člověk pod svým účtem.
 *
 * ---------------------------------------------------------------------
 * KDYŽ KLÍČ CHYBÍ
 *
 * Vrací `null`, ne výjimku s obsahem prostředí. Adresa pak odpoví
 * srozumitelně, že úloha není nastavená — a nikdo se z odpovědi
 * nedozví, co v prostředí je a co ne.
 */
export function klientUlohy(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const klic = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !klic) return null

  return createClient(url, klic, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/**
 * Porovnání tajemství v konstantním čase.
 *
 * `a === b` u řetězců končí na prvním rozdílném znaku, takže se dá
 * z doby odpovědi uhodnout, kolik znaků sedí. U tajemství, které chrání
 * adresu volatelnou z internetu, to není teoretická úvaha.
 */
export function tajemstviSedi(prislo: string | null, ocekavane: string | undefined): boolean {
  if (!ocekavane || !prislo) return false

  const a = Buffer.from(prislo, 'utf8')
  const b = Buffer.from(ocekavane, 'utf8')

  // Délky se porovnávají zvlášť; `timingSafeEqual` na různé délky spadne.
  // Rozdílná délka se pozná i tak, ale samotný obsah se neprozradí.
  if (a.length !== b.length) return false

  return timingSafeEqual(a, b)
}

/**
 * Zámek proti dvojímu spuštění téže úlohy.
 *
 * ---------------------------------------------------------------------
 * PROČ
 *
 * Úlohy volají dva plánovače: pg_cron v databázi a GitHub Actions jako
 * záloha (docs/planovac-pg-cron.md). Když přijdou naráz, některé úlohy
 * udělají práci dvakrát — dva pushe „Čekají na vás zprávy", dva
 * koncepty příspěvku. Zámek drží `public.uloha_zabrat` v databázi:
 * první volání úlohu zabere na její limit, každé další v té době
 * dostane `{ bezi_jinde: true }` a nedělá nic. Zámek vyprší sám.
 *
 * ---------------------------------------------------------------------
 * POUŽITÍ — hned za ověřením tajemství, nikdy před ním
 *
 *   const bezi = await uzBezi('jmeno-ulohy')
 *   if (bezi) return bezi
 *
 * Jméno = složka v `app/api/uloha/` = řádek v `app.planovac_ulohy`.
 * Hlídá to scripts/planovac.test.mjs.
 *
 * Vrací odpověď, kterou má adresa hned vrátit, nebo `null` = pokračuj.
 *
 * ---------------------------------------------------------------------
 * KDY SE POKRAČUJE BEZ ZÁMKU
 *
 * Jen když funkce v databázi ještě NENÍ (kód se nasadí sloučením,
 * migrace až db push). Úloha pak běží jako dřív. Jiná chyba zámku je
 * porucha a končí 500 — tiše pustit úlohu bez zámku by vypadalo stejně
 * jako zámek, který funguje.
 */
export async function uzBezi(uloha: string): Promise<NextResponse | null> {
  const supabase = klientUlohy()
  // Bez klíče úloha stejně nic neudělá a řekne to sama (503).
  if (!supabase) return null

  const { data, error } = await supabase.rpc('uloha_zabrat', { p_uloha: uloha })

  if (error) {
    if (funkceNeexistuje(error)) {
      console.warn(`[${uloha}] zámek úlohy čeká na migraci 20261014120000_planovac_pg_cron — běží bez něj`)
      return null
    }
    console.error(`[${uloha}] zámek úlohy selhal:`, error.code, error.message)
    // Bez textu chyby: odpověď končí ve veřejném logu GitHub Actions.
    return NextResponse.json({ chyba: 'Zámek úlohy selhal.' }, { status: 500 })
  }

  if (data === true) return null
  if (data === false) return NextResponse.json({ bezi_jinde: true })

  console.error(`[${uloha}] zámek úlohy vrátil nečekanou hodnotu:`, data)
  return NextResponse.json({ chyba: 'Zámek úlohy selhal.' }, { status: 500 })
}

/**
 * Uvolnit zámek hned po doběhnutí — jen u úlohy, kterou plánovač volá
 * ve SMYČCE, dokud odpovídá `pokracovat: true` (faktury-z-emailu.yml,
 * až 15 kol za sebou). Bez uvolnění by druhé kolo narazilo na vlastní
 * zámek z prvního a dohánění by se zastavilo po jednom kole.
 *
 * Ostatní úlohy zámek schválně nechávají vypršet: drží tak i krátký
 * odstup mezi plánovači (Fio odmítne druhé volání do 30 s).
 *
 * Chyba se jen zapíše — zámek stejně vyprší sám.
 */
export async function uvolnitUlohu(uloha: string): Promise<void> {
  const supabase = klientUlohy()
  if (!supabase) return

  const { error } = await supabase.rpc('uloha_uvolnit', { p_uloha: uloha })
  if (error && !funkceNeexistuje(error)) {
    console.error(`[${uloha}] uvolnění zámku selhalo:`, error.code, error.message)
  }
}
