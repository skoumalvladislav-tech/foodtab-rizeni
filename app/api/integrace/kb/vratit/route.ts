import { NextResponse, type NextRequest } from 'next/server'

import { getServerSupabase } from '@/lib/supabase/server'
import { zasifrovat } from '@/lib/integrace-klice'
import { precistTajemstviBanky } from '@/lib/banka/tajemstvi'
import { konfiguraceKb, platnostSouhlasu, nactiUcty, vymenitKod, ziskatAccessToken, type ExterniUcetKb, type TajemstviKb } from '@/lib/kb-adaa'
import { precistStavKb } from '@/lib/kb-adaa-stav'
import { synchronizovatKbPripojeni } from '@/lib/kb-adaa-sync'
import { ucetKbJinde } from '@/lib/kb-adaa-ucty'
import { klientUlohy } from '@/lib/supabase/uloha'
import { dokoncitNavratZBanky, navratPatriZahajiteli, type KlientSluzby } from '@/lib/banka/strana-pripojeni'

/**
 * Návrat ze souhlasu u Komerční banky (`redirect_uri`): `?code=…&state=…`.
 * Kód platí 2 minuty — appka ho hned vymění za refresh token (12 měsíců)
 * a načte účty, které klient v KB vybral. Teprve pak souhlas uloží:
 *   * nové připojení: jediný účet se vybere sám, víc účtů = „Vyžaduje
 *     pozornost" a výběr na stránce Banka;
 *   * obnova souhlasu: nový souhlas MUSÍ zahrnovat dosud připojený účet.
 *     Jinak se neuloží nic (starý souhlas zůstane) — obnova nesmí tiše
 *     přepojit platební účet na jiný bankovní účet, třeba jiné firmy,
 *     ke které má přihlašující uživatel KB přístup.
 *
 * Stejné pojistky jako `../registrace`: podepsaný a neprošlý `state`,
 * připojení pod přihlášeným uživatelem (RLS). Návrat přijme jen od
 * toho, kdo pokus zahájil (`zahajil` zapsal server), a jen s posledním
 * pokusem (`state.k` = `pokus`) — kdo jiný by se z banky vrátil, nezapíše
 * nic a kód z banky se ani nevymění (kontrola 2. 12., kolo 4, nález 2).
 *
 * Údaje ze souhlasu (seznam účtů, platnost, kdo souhlas v bance dal)
 * i nový přístup k bance (refresh token) přihlášený nezapíše (spoušť
 * 14d, tajemství 14f, migrace 20261122100000) — ukládá je server jako
 * služba (`dokoncitNavratZBanky` → `zapsatSouhlasBanky`, vybraný účet
 * tím nemění) a jediný bankovní účet pak vybere funkce
 * `vybrat_bankovni_ucet` pod přihlášeným (14e). Kontrola 2. 12., nález 2.
 */

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const stav = precistStavKb(searchParams.get('state'))
  if (!stav || stav.f !== 'souhlas') return NextResponse.redirect(new URL('/', request.url))

  // Prázdný rozsah by z adresy udělal `//finance/…` (jiný server) — pak raději na úvod.
  const cil = (parametry: Record<string, string>) =>
    NextResponse.redirect(new URL(stav.r ? `/${stav.r}/finance/integrace/banka?${new URLSearchParams(parametry)}` : '/', request.url))

  const konf = konfiguraceKb()
  if (!konf) return cil({ chyba: 'Napojení na Komerční banku není na serveru nastavené.' })

  const supabase = await getServerSupabase()
  const { data: pripojeni } = await supabase
    .from('integrace_pripojeni')
    .select('id, tenant_id, stav, externi_ucet')
    .eq('id', stav.p)
    .eq('oblast', 'banka')
    .eq('poskytovatel', 'kb_adaa')
    .is('odpojeno_kdy', null)
    .maybeSingle()
  if (!pripojeni) return cil({ chyba: 'Připojení neexistuje, nebo nepatří vašemu účtu.' })
  // Kdo se z banky vrátil = kdo souhlas v bance dal (souhlas_dal).
  const { data: prihlaseni } = await supabase.auth.getUser()
  if (!prihlaseni.user) return cil({ chyba: 'Přihlaste se znovu a připojení dokončete.' })

  const ucet = (pripojeni.externi_ucet ?? {}) as ExterniUcetKb
  // Návrat patří jen zahajiteli a poslednímu pokusu — dřív, než se kód
  // z banky vymění a cokoli zapíše (i stav „chyba"). ROZHODNOUT: (otázka 176)
  if (!navratPatriZahajiteli(ucet, prihlaseni.user.id, stav.k)) {
    return cil({ chyba: 'Tohle není návrat z posledního pokusu o připojení Komerční banky, který jste sami zahájili — dokončete ten poslední, nebo začněte znovu.' })
  }
  const obnova = Boolean(ucet.account_id)
  // Nový pokus padá na „chyba"; nepovedená obnova u fungujícího připojení
  // nic nezapisuje (připojení dál běží na starém souhlasu), jinak jen hlásí.
  const nahlasit = async (duvod: string) => {
    if (pripojeni.stav === 'pripojuje_se') {
      await supabase.from('integrace_pripojeni').update({ stav: 'chyba', posledni_chyba: duvod }).eq('id', pripojeni.id).is('odpojeno_kdy', null)
    } else if (pripojeni.stav !== 'pripojeno') {
      await supabase.from('integrace_pripojeni').update({ posledni_chyba: duvod }).eq('id', pripojeni.id).is('odpojeno_kdy', null)
    }
    return cil({ chyba: duvod })
  }

  const kod = searchParams.get('code') ?? ''
  if (!kod) return nahlasit(`Komerční banka souhlas nevydala${searchParams.get('error') ? ` (${searchParams.get('error')})` : ''}.`)

  // Jen server, po ověření práva v databázi (lib/banka/tajemstvi.ts).
  const udaje: TajemstviKb = (await precistTajemstviBanky<TajemstviKb>(supabase, pripojeni.id as string)) ?? {}
  if (!udaje.client_id || !udaje.client_secret || !ucet.navrat_uri) return nahlasit('Registrace u KB chybí — začněte připojení znovu.')

  const vymena = await vymenitKod(konf, { kod, clientId: udaje.client_id, clientSecret: udaje.client_secret, navratUri: ucet.navrat_uri })
  if (vymena.stav === 'chyba') return nahlasit(vymena.duvod)

  const znovu = obnova ? ' Starý souhlas zůstává, obnovu zkuste znovu.' : ''
  let accessToken = vymena.accessToken
  if (!accessToken) {
    const token = await ziskatAccessToken(konf, { clientId: udaje.client_id, clientSecret: udaje.client_secret, refreshToken: vymena.refreshToken, navratUri: ucet.navrat_uri })
    if (token.stav === 'chyba') return nahlasit(token.duvod + znovu)
    accessToken = token.accessToken
  }
  const seznam = await nactiUcty(konf, accessToken)
  if (seznam.stav === 'chyba') return nahlasit(seznam.duvod + znovu)
  if (seznam.ucty.length === 0) return nahlasit(`V Komerční bance jste nevybrali žádný účet — ${obnova ? 'obnovte souhlas znovu' : 'připojte znovu'} a účet vyberte.`)

  const ucty = seznam.ucty.map((u) => ({ account_id: u.accountId, iban: u.iban, mena: u.mena, nazev: u.nazev }))
  const dosavadni = obnova ? ucty.find((u) => u.account_id === ucet.account_id) ?? null : null
  if (obnova && !dosavadni) {
    return nahlasit(`Nový souhlas v Komerční bance nezahrnuje připojený účet${ucet.iban ? ` ${ucet.iban}` : ''} — při obnově ho v KB vyberte. Starý souhlas zůstává.`)
  }
  const jediny = !obnova && ucty.length === 1 ? ucty[0] : null
  const obsazeny = jediny ? await ucetKbJinde(supabase, pripojeni.tenant_id as string, pripojeni.id as string, jediny) : null
  const souhlasDo = platnostSouhlasu(vymena.refreshToken)

  // Souhlas se ukládá až teď — po ověření účtu (viz hlavička), spolu
  // se zápisem souhlasu jako služba.
  const nove: TajemstviKb = { client_id: udaje.client_id, client_secret: udaje.client_secret, refresh_token: vymena.refreshToken }
  const { sifra: novaSifra, otisk } = zasifrovat(nove)

  // Vybraný bankovní účet se tu nemění: u obnovy zůstává týž, nové
  // připojení ho dostane až výběrem (níž, nebo na stránce Banka).
  const novyUcet: ExterniUcetKb = {
    ...ucet,
    client_id: udaje.client_id,
    ucty,
    souhlas_do: souhlasDo,
    ...(dosavadni ? { account_id: dosavadni.account_id, iban: dosavadni.iban, mena: dosavadni.mena, nazev_uctu: dosavadni.nazev } : { account_id: undefined }),
    // Postup stahování patří k účtu — u obnovy (tentýž účet) zůstává, nové připojení začíná od `historie_od`.
    stazeno_do: dosavadni ? ucet.stazeno_do : undefined,
  }
  // Zápis se čte: bez uloženého souhlasu by appka hlásila „připojeno"
  // u připojení, které nemá z čeho vybrat. Jediný účet ze souhlasu
  // vybere hned funkce za toho, kdo se z banky vrátil (= zahajitel).
  // Odmítnutí (kdo schvaluje jen na pobočkách, účet čte jiné připojení,
  // dvojice z doby před migrací) se řekne větou databáze dřív, než appka
  // ohlásí připojeno. Odmítnutý výběr nechá připojení „Vyžaduje
  // pozornost" (účet vybere majitel), neuložený souhlas jde přes nahlasit.
  const navrat = await dokoncitNavratZBanky(supabase, klientUlohy() as unknown as KlientSluzby | null, pripojeni.id as string, prihlaseni.user.id, stav.k, {
    externiUcet: novyUcet as Record<string, unknown>,
    stav: dosavadni ? 'pripojeno' : 'vyzaduje_pozornost',
    posledniChyba: dosavadni ? null : obsazeny ?? 'Vyberte, který účet z Komerční banky patří k platebnímu účtu.',
    posledniTestKdy: new Date().toISOString(),
    tajemstvi: { sifra: novaSifra, otisk },
  }, jediny && !obsazeny ? jediny.account_id : null)
  if (navrat.stav === 'chyba') return navrat.krok === 'vyber' ? cil({ chyba: navrat.duvod }) : nahlasit(navrat.duvod)

  if (obsazeny) return cil({ chyba: `${obsazeny} Obnovte souhlas a v KB vyberte účet, který patří k tomuto platebnímu účtu.` })
  if (!jediny && !dosavadni) {
    return cil({ kb: `Komerční banka je připojená (${ucty.length} účtů). Vyberte, který účet appka má sledovat.` })
  }

  const prvni = await synchronizovatKbPripojeni(pripojeni.id as string)
  return cil(prvni.stav === 'ok'
    ? { kb: `Komerční banka je připojená, souhlas platí do ${souhlasDo}. Staženo ${prvni.pocetNovychRadku} nových pohybů.` }
    : { kb: `Komerční banka je připojená, souhlas platí do ${souhlasDo}.`, chyba: `První stažení se nepovedlo: ${prvni.duvod}` })
}
