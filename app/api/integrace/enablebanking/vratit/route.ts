import { NextResponse, type NextRequest } from 'next/server'

import { getServerSupabase } from '@/lib/supabase/server'
import { enableBankingProvider, podepsatJwt } from '@/lib/integrace-enablebanking'
import { ZDROJ_BANKY_API } from '@/lib/banka/konektor'
import { hlaskaPrvnihoZustatku } from '@/lib/banka/zapis'
import { klientUlohy } from '@/lib/supabase/uloha'
import { adresaNavratu, precistStavKb } from '@/lib/kb-adaa-stav'
import { dokoncitNavratZBanky, navratPatriZahajiteli, type KlientSluzby } from '@/lib/banka/strana-pripojeni'

/**
 * Návrat z Enable Banking po souhlasu PSU (PSD2 redirect).
 *
 * Id připojení, rozsah a pokus nese PODEPSANÝ `state`, který appka
 * poslala při zahájení (`zahajitPripojeniEnableBanking`, fáze
 * `enablebanking`) — Enable Banking ho vrátí k `code`/`error` v adrese
 * („additional parameters added in its query string"). Id z nepodepsané
 * adresy se dřív dalo podvrhnout (kontrola 2. 12., kolo 4, nález 2);
 * návrat teď přijme jen ten, kdo pokus zahájil, s posledním pokusem.
 *
 * Appka STAV zjišťuje dotazem u poskytovatele (`dokoncitCallback`
 * → `POST /sessions`), ne z toho, co jen stojí v adrese — ta appce
 * nedokazuje, že souhlas doopravdy proběhl (zadání §2).
 *
 * Seznam účtů ze souhlasu a kdo souhlas dal ukládá server jako služba
 * (`zapsatSouhlasBanky`) a bankovní účet vybere funkce
 * `vybrat_bankovni_ucet` pod přihlášeným — přímým zápisem ho přihlášený
 * bez práva udělovat schvalování nevybere (spoušť 14d, migrace
 * 20261122100000; kontrola 2. 12.). Appka dál bere první účet ze
 * souhlasu (otázka 170).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  // Jen podepsaný a neprošlý `state` fáze enablebanking — jinak na úvod
  // (rozsah z nepodepsané adresy by mohl poslat i na jiný server).
  const stav = precistStavKb(searchParams.get('state'))
  if (!stav || stav.f !== 'enablebanking' || !stav.r) return NextResponse.redirect(new URL('/', request.url))
  const pripojeniId = stav.p
  const rozsah = stav.r

  // Jen vnitřní cesta appky (adresaNavratu) — podpis sám cizí server nezastaví (kontrola 7. kola, nález 2).
  const cil = (parametry: Record<string, string>) => NextResponse.redirect(adresaNavratu(rozsah, parametry, request.url))

  const supabase = await getServerSupabase()
  // Kdo se z banky vrátil = kdo souhlas v bance dal (souhlas_dal).
  const { data: prihlaseni } = await supabase.auth.getUser()
  if (!prihlaseni.user) return cil({ chyba: 'Přihlaste se znovu a připojení dokončete.' })

  const { data: pripojeni } = await supabase
    .from('integrace_pripojeni')
    .select('id, tenant_id, platebni_ucet_id, externi_ucet')
    .eq('id', pripojeniId)
    .eq('stav', 'pripojuje_se')
    .is('odpojeno_kdy', null)
    .maybeSingle()

  if (!pripojeni) {
    return cil({ chyba: 'Tohle připojení už appka zpracovala, nebo nepatří vašemu účtu.' })
  }
  // Návrat patří jen zahajiteli a poslednímu pokusu — dřív, než se kód
  // vymění a cokoli zapíše. ROZHODNOUT: (otázka 176)
  if (!navratPatriZahajiteli(pripojeni.externi_ucet, prihlaseni.user.id, stav.k)) {
    return cil({ chyba: 'Tohle není návrat z posledního pokusu o připojení, který jste sami zahájili — dokončete ten poslední, nebo začněte znovu.' })
  }

  const vysledek = await enableBankingProvider.dokoncitCallback!(request.url)

  if (vysledek.stav === 'chyba') {
    await supabase
      .from('integrace_pripojeni')
      .update({ stav: 'chyba', posledni_chyba: vysledek.duvod, posledni_test_kdy: new Date().toISOString(), posledni_test_ok: false })
      .eq('id', pripojeni.id)
      .is('odpojeno_kdy', null)
    return cil({ chyba: vysledek.duvod })
  }

  // ROZHODNOUT: (otázka 170) appka bere první účet ze souhlasu — výběr ze
  // seznamu jako u KB by šel stejnou funkcí, Enable Banking ho zatím nemá.
  const ucet = vysledek.ucty[0]
  const ted = new Date().toISOString()
  let duvod: string | null = ucet ? null : 'Enable Banking nevrátil žádný účet — připojte banku znovu a účet v bance vyberte.'

  // Co vrátila banka a kdo souhlas dal — jako služba, vybraný účet tím
  // nemění; pak bankovní účet vybere funkce pod přihlášeným. Odmítnutí
  // kteréhokoli kroku (kdo schvaluje jen na pobočkách, účet čte jiné
  // připojení) se řekne větou a připojení skončí chybou dřív, než se
  // zapíše zůstatek — bez kontroly by appka hlásila „připojeno"
  // u připojení bez účtu (lib/banka/strana-pripojeni.ts, zkouší Node).
  if (ucet) {
    const navrat = await dokoncitNavratZBanky(supabase, klientUlohy() as unknown as KlientSluzby | null, pripojeni.id as string, prihlaseni.user.id, stav.k, {
      externiUcet: {
        ...((pripojeni.externi_ucet ?? {}) as Record<string, unknown>),
        ucty: vysledek.ucty.map((u) => ({ account_uid: u.providerAccountId, iban: u.iban ?? null, mena: u.mena ?? null })),
      },
      stav: 'pripojuje_se',
      posledniChyba: null,
      posledniTestKdy: ted,
    }, ucet.providerAccountId)
    if (navrat.stav === 'chyba') duvod = navrat.duvod
  }
  if (duvod || !ucet) {
    const chyba = duvod ?? 'Připojení se nepodařilo uložit — zkuste to znovu.'
    await supabase
      .from('integrace_pripojeni')
      .update({ stav: 'chyba', posledni_chyba: chyba, posledni_test_kdy: ted, posledni_test_ok: false })
      .eq('id', pripojeni.id)
      .is('odpojeno_kdy', null)
    return cil({ chyba })
  }

  /*
    První zůstatek best-effort — appka na něm nestaví úspěch celého
    připojení (to už je hotové výš). Pravidelnou synchronizaci dál
    dělá cron/manuální tlačítko (lib/integrace-fio-sync.ts vzor),
    Enable Banking tam dnes ještě není zapojený (vědomá mezera).

    Výsledek zápisu se ale čte: kdo má právo na integrace, ale ne na
    Finance za celou firmu, banku připojí, zůstatek databáze odmítne —
    uživatel se to dozví hláškou, připojení platí dál.
  */
  let chybaZustatku: { code?: string | null } | null = null
  try {
    const token = await podepsatJwt()
    const zustatky = await enableBankingProvider.nactiZustatky!(ucet.providerAccountId, token)
    if (zustatky.stav === 'ok' && pripojeni.platebni_ucet_id) {
      for (const z of zustatky.zustatky) {
        const { error } = await supabase.from('bankovni_zustatky').insert({
          tenant_id: pripojeni.tenant_id,
          platebni_ucet_id: pripojeni.platebni_ucet_id,
          typ: z.typ,
          castka_haleru: z.castkaHaleru,
          mena: z.mena,
          platny_k: z.platnyK,
          zdroj: ZDROJ_BANKY_API,
          integrace_pripojeni_id: pripojeni.id,
        })
        if (error && !chybaZustatku) chybaZustatku = error
      }
    }
  } catch {
    // Zůstatek se od banky nenačetl — připojení samo je hotové beze změny.
  }

  if (chybaZustatku) {
    // Do logu jen kód a id připojení — žádný token ani částka.
    console.error('[banka] Enable Banking: první zůstatek se nezapsal', { pripojeni: pripojeni.id, kod: chybaZustatku.code ?? null })
    return cil({ enablebanking: 'pripojeno', upozorneni: hlaskaPrvnihoZustatku(chybaZustatku, { synchronizaceZapojena: false }) })
  }
  return cil({ enablebanking: 'pripojeno' })
}
