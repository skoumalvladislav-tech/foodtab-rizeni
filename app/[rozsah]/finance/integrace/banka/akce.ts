'use server'

import { randomUUID } from 'node:crypto'

import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { TENANT_SCOPE_SEGMENT } from '@/lib/authz'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { getServerSupabase } from '@/lib/supabase/server'
import { zasifrovat } from '@/lib/integrace-klice'
import { overitPripojeniFio } from '@/lib/integrace-fio'
import { synchronizovatPodlePoskytovatele } from '@/lib/banka-synchronizace'
import { ZDROJ_BANKY_API } from '@/lib/banka/konektor'
import { REGISTR_BANK } from '@/lib/banka/konektory'
import { hlaskaPrvnihoZustatku } from '@/lib/banka/zapis'
import { precistTajemstviBanky } from '@/lib/banka/tajemstvi'
import { enableBankingProvider } from '@/lib/integrace-enablebanking'
import { zahajitPripojeniSaltEdge, odvolatSouhlasSaltEdge, nactiUctySaltEdge } from '@/lib/integrace-saltedge'
import { adresaAutorizace, adresaRegistrace, konfiguraceKb, novyKlicSifrovani, type ExterniUcetKb, type TajemstviKb } from '@/lib/kb-adaa'
import { synchronizovatKbPripojeni } from '@/lib/kb-adaa-sync'
import { vytvoritStavKb } from '@/lib/kb-adaa-stav'
import { ucetKbJinde } from '@/lib/kb-adaa-ucty'
import { klientUlohy } from '@/lib/supabase/uloha'
// 23505 (účet už má připojení) i 23514 (účet je vypnutý — spoušť
// trg_pripojeni_vypnuteho_uctu, krok 3) se řekne větou, ne „nepodařilo".
import { hlaskaZalozeniPripojeni, UCET_SE_PRESUNUL, ucetZustalNaPobocce, ucetZVolby } from '@/lib/finance-ucty-pobocek'
// 42501: kdo schvaluje platby jen na vybraných pobočkách, banku nepřipojí
// (spoušť trg_schvalovani_cil_pripojeni, krok 4) — vlastní věta.
import { hlaskaPripojeniBanky, smiUdelitSchvalovani } from '@/lib/schvalovani'
// Bankovní účet v připojení vybírá jen funkce vybrat_bankovni_ucet
// (migrace 14e) — přímý zápis ho bez práva udělovat schvalování odmítne.
// Bankovní stranu (pokus a kdo ho zahájil, Fio, přístup k bance) zapisuje
// server jako služba (14d, 14f) — lib/banka/strana-pripojeni.ts.
import {
  dokoncitPripojeniFio, hlaskaVyberuUctu, vybratBankovniUcet, zahajitPokusBanky, zapisVyberuSaltEdge, type KlientSluzby,
} from '@/lib/banka/strana-pripojeni'

/** Klient služby pro zápis bankovní strany (výjimka v lib/supabase/uloha.ts). */
const sluzbaBanky = () => klientUlohy() as unknown as KlientSluzby | null

/**
 * Stejný vzor jako `zakladniAdresa` v nastaveni/lide/akce.ts (pozvánky
 * e-mailem) — zdvojené schválně, ne přes import: jiný modul (pravidlo
 * „do cizího modulu nesahej"), tady navíc jde o absolutní adresu pro
 * CIZÍ server (Enable Banking musí znát přesný návrat), ne jen o
 * odkaz do e-mailu.
 */
async function zakladniAdresa(): Promise<string> {
  const nastavena = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (nastavena) return nastavena.replace(/\/+$/, '')

  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000'
  const protokol = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https')
  return `${protokol}://${host}`
}

/**
 * Všechny akce banky jdou přes tohle — a právo se ptá VŽDY za celou
 * firmu, ne za rozsah z formuláře (Finance po pobočkách, 13. 10. 2026).
 *
 * Do té doby stačilo `integrace.manage` v jedné pobočce: správce
 * napojení Bernard Baru si poslal formulář s `rozsah=bernard-bar`
 * a mohl připojit, odpojit nebo „Synchronizovat teď" bankovní připojení
 * celé firmy — synchronizace přitom jede přes `service_role`
 * (lib/integrace-fio-sync.ts), takže ji RLS nezastaví. Bankovní účty
 * založené v appce jsou dnes všechny firemní (bez pobočky).
 * `rozsah` zůstává jen pro návratovou adresu.
 */
async function pripravit(rozsah: string) {
  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  // ROZHODNOUT: má správce napojení jedné pobočky smět připojit banku
  // k platebnímu účtu SVÉ pobočky? Zatím ne (opatrnější varianta) — šlo
  // by to až s kontrolou `platebni_ucty.branch_id` proti rozsahu.
  const pristup = await zkusPristup(tenantId, 'integrace.manage', TENANT_SCOPE_SEGMENT)
  if (pristup.stav === 'neprihlasen') redirect('/prihlaseni')
  if (pristup.stav === 'odepren') redirect(`/${rozsah}/finance/integrace/banka`)

  return { supabase: await getServerSupabase(), tenantId }
}

/**
 * Rozdělané připojení, které nejde dokončit, se odpojí — nezůstane čekat
 * a nezablokuje platební účet. Odpojení je stav i čas (migrace 14d).
 */
async function odpojitRozdelane(supabase: Awaited<ReturnType<typeof getServerSupabase>>, tenantId: string, id: string, duvod: string) {
  await supabase
    .from('integrace_pripojeni')
    .update({ stav: 'odpojeno', odpojeno_kdy: new Date().toISOString(), posledni_chyba: duvod })
    .eq('id', id)
    .eq('tenant_id', tenantId)
}

/**
 * Připojení Fio účtu. Token se PŘED uložením ověří živým voláním Fio
 * API (zadání §2: appka nikdy nenahlásí „připojeno" bez ověřeného
 * přístupu) — teprve po úspěšném ověření appka připojení založí,
 * token zašifruje a uloží první zůstatkový snapshot. Neúspěšné
 * ověření nezaloží nic polorozbitého.
 */
/** Prázdné/nulové/záporné → appka žádný vlastní odstup nevynucuje (NULL, ne 0 — 0 minut by znamenalo „pokaždé", což appka nikdy nedomýšlí sama). */
function intervalSynchronizaceZFormulare(formData: FormData): number | null {
  const text = String(formData.get('interval_synchronizace_minut') ?? '').trim()
  if (!text) return null
  const cislo = Number(text)
  return Number.isFinite(cislo) && cislo > 0 ? Math.round(cislo) : null
}

export async function pripojitFioUcet(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const vybrany = ucetZVolby(formData.get('platebni_ucet_id'))
  const token = String(formData.get('token') ?? '').trim()
  const nazev = String(formData.get('nazev') ?? '').trim()
  const intervalSynchronizaceMinut = intervalSynchronizaceZFormulare(formData)

  const { supabase, tenantId } = await pripravit(rozsah)

  if (!vybrany || !token) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Vyberte platební účet a vyplňte token.')}`)
  }

  const overeni = await overitPripojeniFio(token)
  if (overeni.stav === 'chyba') {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(`Token se nepodařilo ověřit: ${overeni.duvod}`)}`)
  }

  const { data: prihlaseni } = await supabase.auth.getUser()
  if (!prihlaseni.user) redirect('/prihlaseni')

  // Čekající připojení s prázdnou bankovní stranou: číslo účtu, měnu
  // a token zapíše až server (dokoncitPripojeniFio → banka_dokoncit_fio,
  // migrace 14f) — přihlášený je nezapíše (spoušť 14d) a token mu
  // databáze neuloží. U Fio je bankovní stranou token (kontrola 2. 12.,
  // kolo 4, nález 0). ROZHODNOUT: (otázka 174)
  const { data: pripojeni, error: chybaPripojeni } = await supabase
    .from('integrace_pripojeni')
    .insert({
      tenant_id: tenantId,
      oblast: 'banka',
      // Čistá hodnota — žádná náhodná přípona. Jedinečnost živého
      // bankovního připojení od 7.10.2026 hlídá `platebni_ucet_id`
      // (index integrace_pripojeni_banka_jeden_ucet), ne tenhle sloupec.
      poskytovatel: 'fio',
      rezim: 'zakaznicky',
      nazev: nazev || `Fio — ${overeni.info.cisloUctu}`,
      platebni_ucet_id: vybrany.ucetId,
      stav: 'pripojuje_se',
      externi_ucet: {},
      capabilities: { cteni: true, zapis: false, inkrementalni_sync: true, firemni_ucty: true },
      interval_synchronizace_minut: intervalSynchronizaceMinut,
    })
    .select('id')
    .single()

  if (chybaPripojeni || !pripojeni) {
    const zprava = hlaskaPripojeniBanky(chybaPripojeni) ?? hlaskaZalozeniPripojeni(chybaPripojeni)
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(zprava)}`)
  }

  if (!(await ucetZustalNaPobocce(supabase, tenantId, vybrany))) {
    await odpojitRozdelane(supabase, tenantId, pripojeni.id as string, UCET_SE_PRESUNUL)
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(UCET_SE_PRESUNUL)}`)
  }

  const { sifra, otisk } = zasifrovat({ token })
  const dokonceni = await dokoncitPripojeniFio(supabase, sluzbaBanky(), pripojeni.id as string, prihlaseni.user.id, {
    cisloUctu: overeni.info.cisloUctu,
    kodBanky: overeni.info.kodBanky,
    mena: overeni.info.mena,
    tajemstvi: { sifra, otisk },
  })
  if (dokonceni.stav === 'chyba') {
    // Věta databáze (účet čte jiné živé připojení) jde dál.
    await odpojitRozdelane(supabase, tenantId, pripojeni.id as string, dokonceni.duvod)
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(dokonceni.duvod)}`)
  }

  // Výsledek zápisu se čte: kdo má právo na integrace, ale ne na Finance
  // za celou firmu, banku připojí, zůstatek ale databáze odmítne. Připojení
  // platí dál — uživatel se jen dozví, proč zůstatek chybí.
  const { error: chybaZustatku } = await supabase.from('bankovni_zustatky').insert({
    tenant_id: tenantId,
    platebni_ucet_id: vybrany.ucetId,
    typ: 'knihovni',
    castka_haleru: overeni.info.zustatekHaleru,
    mena: overeni.info.mena,
    platny_k: new Date().toISOString(),
    zdroj: ZDROJ_BANKY_API,
    integrace_pripojeni_id: pripojeni.id,
  })

  revalidatePath(`/${rozsah}/finance/integrace/banka`)
  if (chybaZustatku) {
    // Do logu jen kód a id připojení — žádný token ani částka.
    console.error('[banka] Fio: první zůstatek se nezapsal', { pripojeni: pripojeni.id, kod: chybaZustatku.code ?? null })
    const upozorneni = hlaskaPrvnihoZustatku(chybaZustatku, { synchronizaceZapojena: true })
    redirect(`/${rozsah}/finance/integrace/banka?upozorneni=${encodeURIComponent(upozorneni)}`)
  }
  redirect(`/${rozsah}/finance/integrace/banka`)
}

/**
 * Zahájení souhlasu u Enable Banking (KB/ČSOB/ČS/Raiffeisenbank).
 *
 * Appka NEJDŘÍV založí `integrace_pripojeni` se stavem `pripojuje_se`
 * (appka tenhle stav má v CHECKu od P0, jen ho dřív nikdo nenastavoval)
 * — teprve JEHO id a pokus appka vloží do podepsaného `state`, aby po
 * návratu z banky poznala, který rozjetý pokus a čí dokončuje. Nic se nehlásí jako
 * „připojeno", dokud se appka nevrátí z banky s potvrzeným souhlasem
 * (zadání §2).
 */
export async function zahajitPripojeniEnableBanking(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const vybrany = ucetZVolby(formData.get('platebni_ucet_id'))
  const aspspNazev = String(formData.get('aspsp_nazev') ?? '').trim()

  const { supabase, tenantId } = await pripravit(rozsah)

  if (!vybrany || !aspspNazev) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Vyberte platební účet a banku.')}`)
  }

  const { data: pripojeni, error: chybaPripojeni } = await supabase
    .from('integrace_pripojeni')
    .insert({
      tenant_id: tenantId,
      oblast: 'banka',
      poskytovatel: 'enablebanking',
      rezim: 'zakaznicky',
      nazev: `${aspspNazev} (Enable Banking)`,
      platebni_ucet_id: vybrany.ucetId,
      stav: 'pripojuje_se',
      externi_ucet: { aspsp: aspspNazev },
      capabilities: { cteni: true, zapis: false, inkrementalni_sync: false, firemni_ucty: true },
    })
    .select('id')
    .single()

  if (chybaPripojeni || !pripojeni) {
    const zprava = hlaskaPripojeniBanky(chybaPripojeni) ?? hlaskaZalozeniPripojeni(chybaPripojeni)
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(zprava)}`)
  }

  if (!(await ucetZustalNaPobocce(supabase, tenantId, vybrany))) {
    await odpojitRozdelane(supabase, tenantId, pripojeni.id as string, UCET_SE_PRESUNUL)
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(UCET_SE_PRESUNUL)}`)
  }

  // Pokus a kdo ho zahájil zapíše služba (přihlášený `zahajil` nezapíše,
  // 14d); návrat z banky přijme jen tohohle člověka s tímhle pokusem.
  // Id připojení a pokus nese podepsaný `state` — dřív stálo id
  // v nepodepsané adrese (kontrola 2. 12., kolo 4). ROZHODNOUT: (otázka 176)
  const { data: prihlaseni } = await supabase.auth.getUser()
  const pokus = randomUUID()
  const zahajeni = prihlaseni.user
    ? await zahajitPokusBanky(supabase, sluzbaBanky(), pripojeni.id as string, prihlaseni.user.id, { provoz: { pokus, pokus_kdy: new Date().toISOString() } })
    : { stav: 'chyba' as const, duvod: 'Přihlaste se znovu a banku připojte.' }
  if (zahajeni.stav === 'chyba') {
    await supabase.from('integrace_pripojeni').update({ stav: 'chyba', posledni_chyba: zahajeni.duvod }).eq('id', pripojeni.id).is('odpojeno_kdy', null)
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(zahajeni.duvod)}`)
  }

  const zaklad = await zakladniAdresa()
  const navratovaAdresa = `${zaklad}/api/integrace/enablebanking/vratit`

  const vysledek = await enableBankingProvider.zahajitPripojeni!(navratovaAdresa, aspspNazev, vytvoritStavKb(pripojeni.id as string, rozsah, 'enablebanking', pokus))
  if (vysledek.stav === 'chyba') {
    // Rozjetý pokus se neschovává — zůstane vidět jako `chyba`, ne tiše zmizí.
    await supabase.from('integrace_pripojeni').update({ stav: 'chyba', posledni_chyba: vysledek.duvod }).eq('id', pripojeni.id).is('odpojeno_kdy', null)
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(vysledek.duvod)}`)
  }

  redirect(vysledek.presmerovatNa)
}

/**
 * Zahájení souhlasu u Salt Edge (rozhodnutí Šéfíka 7.10.2026, hlavní
 * bankovní agregátor). Appka založí `integrace_pripojeni` se stavem
 * `pripojuje_se`, STEJNĖ jako u Enable Banking — ale AUTORITATIVNÍ
 * potvrzení `stav='pripojeno'` tady nezapisuje návrat z banky
 * (`/api/integrace/saltedge/vratit`, nepodepsaný), zapisuje ho
 * výhradně podepsaný webhook (`/api/integrace/saltedge/webhook`,
 * dokumentace: „správa připojení je asynchronní").
 *
 * Párování webhooku „`customer_id` + jediné čekající připojení" je od
 * kontroly 2. 12. vypnuté — nepoznalo, kdo a k čemu spojení v bance
 * potvrdil, a spojení firmy šlo přidělit připojení pobočky (otázka 169).
 * Nové připojení Salt Edge by tak viselo „Připojuje se…" navždy, proto
 * se nezakládá, dokud ho registr nenabízí (SALTEDGE_V1_UKONCENO).
 */
export async function zahajitPripojeniSaltEdgeAkce(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const vybrany = ucetZVolby(formData.get('platebni_ucet_id'))
  // Appka kóduje banku jako "kod::nazev" v jedné hodnotě <select> — appka
  // je čistý server komponent (žádný klientský JS), tohle je nejlevnější
  // způsob, jak formulář bez JS pošle appce oboje najednou.
  const [providerCode, nazevBanky] = String(formData.get('provider') ?? '').split('::')

  const { supabase, tenantId } = await pripravit(rozsah)

  // Akce jde zavolat i bez formuláře na stránce — nabídku hlídá i tady.
  if (!REGISTR_BANK.najit('saltedge')?.nabizetPripojeni()) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Salt Edge se nově nepřipojuje — připojte banku přímo (Fio, Komerční banka) nebo přes Enable Banking.')}`)
  }

  if (!vybrany || !providerCode) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Vyberte platební účet a banku.')}`)
  }

  const { data: pripojeni, error: chybaPripojeni } = await supabase
    .from('integrace_pripojeni')
    .insert({
      tenant_id: tenantId,
      oblast: 'banka',
      poskytovatel: 'saltedge',
      rezim: 'zakaznicky',
      nazev: nazevBanky ? `${nazevBanky} (Salt Edge)` : 'Salt Edge',
      platebni_ucet_id: vybrany.ucetId,
      stav: 'pripojuje_se',
      externi_ucet: { provider_code: providerCode, nazev_banky: nazevBanky },
      capabilities: { cteni: true, zapis: false, inkrementalni_sync: true, firemni_ucty: true },
    })
    .select('id')
    .single()

  if (chybaPripojeni || !pripojeni) {
    const zprava = hlaskaPripojeniBanky(chybaPripojeni) ?? hlaskaZalozeniPripojeni(chybaPripojeni)
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(zprava)}`)
  }

  if (!(await ucetZustalNaPobocce(supabase, tenantId, vybrany))) {
    await odpojitRozdelane(supabase, tenantId, pripojeni.id as string, UCET_SE_PRESUNUL)
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(UCET_SE_PRESUNUL)}`)
  }

  const zaklad = await zakladniAdresa()
  const navratovaAdresa = `${zaklad}/api/integrace/saltedge/vratit?rozsah=${encodeURIComponent(rozsah)}`

  const vysledek = await zahajitPripojeniSaltEdge(navratovaAdresa, tenantId, providerCode)
  if (vysledek.stav === 'chyba') {
    await supabase.from('integrace_pripojeni').update({ stav: 'chyba', posledni_chyba: vysledek.duvod }).eq('id', pripojeni.id).is('odpojeno_kdy', null)
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(vysledek.duvod)}`)
  }

  redirect(vysledek.presmerovatNa)
}

/**
 * Výběr konkrétního účtu u Salt Edge PO dokončeném souhlasu — appka
 * jedno `connection_id` (od banky) může vracet víc účtů, appka si
 * nevybírá sama, nechá to na klientovi (zadání §2: „průvodce...
 * výběr zdrojů"). `account_id` appka doplní do `externi_ucet`, teprve
 * od té chvíle ví synchronizační job, který konkrétní účet stahovat.
 *
 * Vybírá jen majitel nebo kdo schvaluje platby bez limitu za celou
 * firmu (`smiUdelitSchvalovani`), jednou, z prázdného, a jen účet ze
 * seznamu, který Salt Edge živě vrátí pro spojení připojení. Salt Edge
 * nezaznamenává, kdo souhlas v bance dal (webhook přichází bez
 * přihlášeného), takže výběr „za toho, kdo souhlas dal" jako u KB tu
 * nejde (otázka 170). Přímý zápis ostatních odmítne databáze (spoušť
 * trg_schvalovani_cil_pripojeni, krok 4); výsledek zápisu se čte.
 */
export async function vybratUcetSaltEdge(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const accountId = String(formData.get('account_id') ?? '').trim()

  const { supabase, tenantId } = await pripravit(rozsah)

  // ROZHODNOUT: (otázka 170) účet Salt Edge vybírá jen ten, kdo smí
  // udělovat schvalování — správce integrací bez něj ho nevybere.
  if (!(await smiUdelitSchvalovani(supabase, tenantId))) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Účet ze Salt Edge vybere majitel nebo ten, kdo má právo „Schvalovat nákupy a platby" bez limitu a za celou firmu.')}`)
  }

  const { data: pripojeni } = await supabase
    .from('integrace_pripojeni')
    .select('externi_ucet')
    .eq('id', id)
    .eq('tenant_id', tenantId)
    .eq('oblast', 'banka')
    .eq('poskytovatel', 'saltedge')
    .eq('stav', 'pripojeno')
    .is('odpojeno_kdy', null)
    .maybeSingle()

  if (!pripojeni || !accountId) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Připojení nepatří vaší firmě, nebo účet nebyl vybrán.')}`)
  }
  const externiUcet = (pripojeni.externi_ucet ?? {}) as Record<string, unknown>
  const connectionId = typeof externiUcet.connection_id === 'string' ? externiUcet.connection_id : ''
  if (!connectionId) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Spojení se Salt Edge zatím nedorazilo — účet půjde vybrat potom.')}`)
  }
  // Jen účet, který Salt Edge pro tohle spojení opravdu vrátí; jednou,
  // z prázdného, i s IBAN a měnou (obdoba 14d napříč poskytovateli) —
  // lib/banka/strana-pripojeni.ts, zkouší Node.
  const seznam = await nactiUctySaltEdge(connectionId)
  if (seznam.stav === 'chyba') redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(seznam.duvod)}`)
  const vyber = zapisVyberuSaltEdge(externiUcet, accountId, seznam.ucty)
  if (vyber.stav === 'chyba') {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(vyber.duvod)}`)
  }

  const { error } = await supabase
    .from('integrace_pripojeni')
    .update({ externi_ucet: vyber.externiUcet })
    .eq('id', id)
    .is('odpojeno_kdy', null)
  if (error) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(hlaskaVyberuUctu(error))}`)
  }

  revalidatePath(`/${rozsah}/finance/integrace/banka`)
  redirect(`/${rozsah}/finance/integrace/banka`)
}

/**
 * Manuální synchronizace — STEJNÁ cesta jako naplánovaná úloha
 * (registr konektorů, lib/banka/konektory.ts), jen spuštěná z tlačítka
 * po ověření integrace.manage. Synchronizace konektoru běží přes
 * `service_role` (sdílí kód s cron úlohou, která nemá session) a
 * dohledá připojení jen podle `id` — BEZ týhle kontroly by
 * `integrace.manage` ve VLASTNÍ firmě stačilo k vyvolání synchronizace
 * CIZÍHO připojení, kdyby volající znal nebo uhodl jeho UUID.
 *
 * Kterou banku a jak, rozhodne registr podle poskytovatele připojení —
 * tady žádné jméno banky není (Finance Fáze 0, krok 1).
 */
export async function synchronizovatTeto(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const pripojeniId = String(formData.get('pripojeni_id') ?? '')

  const { supabase, tenantId } = await pripravit(rozsah)

  const { data: pripojeni } = await supabase
    .from('integrace_pripojeni')
    .select('id, poskytovatel')
    .eq('id', pripojeniId)
    .eq('tenant_id', tenantId)
    .eq('oblast', 'banka')
    .maybeSingle()
  if (!pripojeni) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Připojení nepatří vaší firmě nebo neexistuje.')}`)
  }

  // Podle poskytovatele připojení z registru — viz lib/banka-synchronizace.ts (nález 11. 10. 2026).
  const vysledek = await synchronizovatPodlePoskytovatele(
    { id: pripojeni.id as string, poskytovatel: pripojeni.poskytovatel as string },
    REGISTR_BANK.synchronizatory(),
  )

  const parametr = vysledek.stav === 'ok'
    ? `synchronizovano=${vysledek.pocetNovychRadku}`
    : `chyba=${encodeURIComponent(vysledek.duvod)}`

  revalidatePath(`/${rozsah}/finance/integrace/banka`)
  redirect(`/${rozsah}/finance/integrace/banka?${parametr}`)
}

/**
 * Změna vlastního odstupu synchronizace existujícího připojení (zadání
 * §2) — appka ho nenastavuje jen jednou při vzniku, klient si ho může
 * kdykoli rozmyslet. Prázdné pole = appka se vrátí k tomu, že si žádný
 * vlastní odstup nevynucuje (řídí se jen frekvencí naplánované úlohy).
 */
export async function upravitIntervalSynchronizace(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const intervalSynchronizaceMinut = intervalSynchronizaceZFormulare(formData)

  const { supabase, tenantId } = await pripravit(rozsah)

  const { error } = await supabase
    .from('integrace_pripojeni')
    .update({ interval_synchronizace_minut: intervalSynchronizaceMinut })
    .eq('id', id)
    .eq('tenant_id', tenantId)
    .is('odpojeno_kdy', null)

  if (error) redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Interval se nepodařilo uložit.')}`)

  revalidatePath(`/${rozsah}/finance/integrace/banka`)
  redirect(`/${rozsah}/finance/integrace/banka`)
}

/**
 * Odpojení — u Salt Edge appka NEJDŘÍV odvolá souhlas u poskytovatele
 * (`odvolatSouhlasSaltEdge`, zadání §6: „bezpečně zpracuj... odvolání
 * souhlasu") a TEPRVE PAK smaže lokální tajemství. Chybu při odvolání
 * appka appka nahlásí, ne tiše pokračuje — odpojení v appce bez
 * odvolání u banky by nechalo souhlas živý na druhé straně.
 */
export async function odpojitBankovniUcet(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const { supabase, tenantId } = await pripravit(rozsah)

  const { data: pripojeni } = await supabase
    .from('integrace_pripojeni')
    .select('poskytovatel, externi_ucet')
    .eq('id', id)
    .eq('tenant_id', tenantId)
    .maybeSingle()

  if (pripojeni?.poskytovatel === 'saltedge') {
    const consentId = (pripojeni.externi_ucet as Record<string, unknown> | null)?.consent_id as string | undefined
    if (consentId) {
      const vysledek = await odvolatSouhlasSaltEdge(consentId)
      if (vysledek.stav === 'chyba') {
        redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent(`Odvolání souhlasu u Salt Edge se nepodařilo: ${vysledek.duvod}`)}`)
      }
    }
  }

  const { error: chybaSmazani } = await supabase.rpc('integrace_smaz_tajemstvi', { p_pripojeni: id })
  if (chybaSmazani) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Odpojení se nepodařilo.')}`)
  }

  // Odpojení je stav i čas najednou (14d); odmítnutý zápis se nespolkne (kontrola 7. kola, nález 4).
  const { error: chybaOdpojeni } = await supabase.from('integrace_pripojeni').update({ stav: 'odpojeno', odpojeno_kdy: new Date().toISOString() }).eq('id', id).eq('tenant_id', tenantId)
  if (chybaOdpojeni) {
    redirect(`/${rozsah}/finance/integrace/banka?chyba=${encodeURIComponent('Odpojení se nepodařilo.')}`)
  }

  revalidatePath(`/${rozsah}/finance/integrace/banka`)
  redirect(`/${rozsah}/finance/integrace/banka`)
}

// ---------------------------------------------------------------------
// Komerční banka — přímé napojení (ADAA). Rozhodnutí Šéfíka 11. 10. 2026.
// Tok a adresy: lib/kb-adaa.ts. Návraty z KB: app/api/integrace/kb/*.
// ---------------------------------------------------------------------

function cestaBanky(rozsah: string, parametry?: Record<string, string>): string {
  return `/${rozsah}/finance/integrace/banka${parametry ? `?${new URLSearchParams(parametry)}` : ''}`
}

/** `historie_od` z formuláře: platné datum v posledních 2 letech, ne v budoucnu; prázdné = 1. 1. letošního roku. */
function historieOdZFormulare(formData: FormData): string | null {
  const dnes = new Date().toISOString().slice(0, 10)
  const text = String(formData.get('historie_od') ?? '').trim()
  if (!text) return `${dnes.slice(0, 4)}-01-01`
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) return null
  const nejstarsi = new Date(Date.now() - 728 * 86_400_000).toISOString().slice(0, 10)
  if (text > dnes) return null
  // Starší než 2 roky KB nevrátí — zkrátit, ne odmítnout (u „Dokončit
  // připojení v KB" se datum posílá skryté a stárne).
  return text < nejstarsi ? nejstarsi : text
}

/**
 * „Připojit Komerční banku": připojení ve stavu „Připojuje se…",
 * zašifrovaný klíč pro odpověď registrace a přesměrování do KB, kde se
 * klient přihlásí KB Klíčem a vybere účty. Návrat:
 * `/api/integrace/kb/registrace` → souhlas → `/api/integrace/kb/vratit`.
 */
export async function zahajitPripojeniKb(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const vybrany = ucetZVolby(formData.get('platebni_ucet_id'))
  const { supabase, tenantId } = await pripravit(rozsah)

  const konf = konfiguraceKb()
  if (!konf) redirect(cestaBanky(rozsah, { chyba: 'Napojení na Komerční banku zatím není na serveru nastavené.' }))
  if (!vybrany) redirect(cestaBanky(rozsah, { chyba: 'Vyberte platební účet.' }))

  const historieOd = historieOdZFormulare(formData)
  if (!historieOd) redirect(cestaBanky(rozsah, { chyba: '„Načíst pohyby od" musí být platné datum, ne v budoucnu.' }))

  const { data: prihlaseni } = await supabase.auth.getUser()
  if (!prihlaseni.user) redirect('/prihlaseni')

  const navratUri = `${await zakladniAdresa()}/api/integrace/kb/vratit`
  const pokus = randomUUID()
  const zacatek: ExterniUcetKb = { prostredi: konf.prostredi, historie_od: historieOd, navrat_uri: navratUri, pokus, pokus_kdy: new Date().toISOString(), rozsah }

  // Pokus o KB na tomtéž platebním účtu, kde registrace aplikace
  // nedoběhla (člověk se z KB nevrátil, nebo selhala), se použije
  // znovu — jinak by platební účet blokoval (jedno živé bankovní
  // připojení na účet). Zaregistrované připojení se NEpřepisuje: smazalo
  // by se uložené client_id/secret i souhlas; na to je „Obnovit souhlas".
  const { data: existujici } = await supabase
    .from('integrace_pripojeni')
    .select('id, poskytovatel, stav, externi_ucet')
    .eq('tenant_id', tenantId)
    .eq('oblast', 'banka')
    .eq('platebni_ucet_id', vybrany.ucetId)
    .is('odpojeno_kdy', null)
    .maybeSingle()

  let pripojeniId: string
  if (existujici) {
    if (existujici.poskytovatel !== 'kb_adaa' || (existujici.stav !== 'pripojuje_se' && existujici.stav !== 'chyba')) {
      redirect(cestaBanky(rozsah, { chyba: 'Tenhle platební účet už má živé bankovní připojení.' }))
    }
    if ((existujici.externi_ucet as ExterniUcetKb | null)?.client_id) {
      redirect(cestaBanky(rozsah, { chyba: 'Komerční banka už aplikaci u tohoto účtu zaregistrovala — dokončete připojení přes „Obnovit souhlas v KB“, nebo ho odpojte.' }))
    }
    pripojeniId = existujici.id as string
  } else {
    const { data: pripojeni, error } = await supabase
      .from('integrace_pripojeni')
      .insert({
        tenant_id: tenantId,
        oblast: 'banka',
        poskytovatel: 'kb_adaa',
        rezim: 'zakaznicky',
        nazev: 'Komerční banka',
        platebni_ucet_id: vybrany.ucetId,
        stav: 'pripojuje_se',
        externi_ucet: {},
        capabilities: { cteni: true, zapis: false, inkrementalni_sync: true, firemni_ucty: true },
        // KB: 50 stažení měsíčně zdarma, častěji placené — výchozí 1× denně.
        interval_synchronizace_minut: 1440,
      })
      .select('id')
      .single()
    if (error || !pripojeni) {
      const zprava = hlaskaPripojeniBanky(error) ?? hlaskaZalozeniPripojeni(error)
      redirect(cestaBanky(rozsah, { chyba: zprava }))
    }
    pripojeniId = pripojeni.id as string
  }
  const pripojeni = { id: pripojeniId }
  // Rozdělané připojení z dřívějška zůstane čekat, nové se odpojí.
  if (!(await ucetZustalNaPobocce(supabase, tenantId, vybrany))) {
    if (!existujici) await odpojitRozdelane(supabase, tenantId, pripojeniId, UCET_SE_PRESUNUL)
    redirect(cestaBanky(rozsah, { chyba: UCET_SE_PRESUNUL }))
  }

  // Pokus, kdo ho zahájil a klíč k odpovědi registrace zapíše služba
  // (přihlášený `zahajil` nezapíše, 14d; přístup k bance mu databáze
  // neuloží, 14f). Návraty z KB přijmou jen tohohle člověka s tímhle
  // pokusem. ROZHODNOUT: (otázka 176)
  const klicSifrovani = novyKlicSifrovani()
  const { sifra, otisk } = zasifrovat({ klic_sifrovani: klicSifrovani } satisfies TajemstviKb)
  const zahajeni = await zahajitPokusBanky(supabase, sluzbaBanky(), pripojeni.id, prihlaseni.user.id, {
    provoz: zacatek as Record<string, unknown>,
    znovu: true,
    tajemstvi: { sifra, otisk },
  })
  if (zahajeni.stav === 'chyba') {
    await supabase.from('integrace_pripojeni').update({ stav: 'chyba', posledni_chyba: 'Nepodařilo se připravit šifrování registrace.' }).eq('id', pripojeni.id).is('odpojeno_kdy', null)
    redirect(cestaBanky(rozsah, { chyba: zahajeni.duvod }))
  }

  redirect(adresaRegistrace(konf, { klicSifrovani, navratUri, state: vytvoritStavKb(pripojeni.id as string, rozsah, 'registrace', pokus) }))
}

/**
 * Obnova souhlasu (po 12 měsících, nebo když KB přístup odmítne): nový
 * autorizační kód pro tutéž registraci — nová registrace aplikace není
 * potřeba, pokud souhlas dává tentýž klient KB.
 */
export async function obnovitSouhlasKb(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const { supabase, tenantId } = await pripravit(rozsah)

  const konf = konfiguraceKb()
  if (!konf) redirect(cestaBanky(rozsah, { chyba: 'Napojení na Komerční banku zatím není na serveru nastavené.' }))

  const { data: pripojeni } = await supabase
    .from('integrace_pripojeni')
    .select('id, externi_ucet')
    .eq('id', id)
    .eq('tenant_id', tenantId)
    .eq('oblast', 'banka')
    .eq('poskytovatel', 'kb_adaa')
    .is('odpojeno_kdy', null)
    .maybeSingle()
  if (!pripojeni) redirect(cestaBanky(rozsah, { chyba: 'Připojení neexistuje.' }))

  // Jen server, po ověření práva v databázi (lib/banka/tajemstvi.ts) —
  // RPC přihlášenému šifru k bance nevydá (migrace 20261119100000).
  const udaje: TajemstviKb = (await precistTajemstviBanky<TajemstviKb>(supabase, pripojeni.id as string)) ?? {}
  if (!udaje.client_id) redirect(cestaBanky(rozsah, { chyba: 'Registrace u KB chybí — odpojte účet a připojte ho znovu.' }))

  const ucet = (pripojeni.externi_ucet ?? {}) as ExterniUcetKb
  if (ucet.prostredi && ucet.prostredi !== konf.prostredi) {
    redirect(cestaBanky(rozsah, { chyba: 'Připojení vzniklo v jiném prostředí Komerční banky, než na jaké je server nastavený — odpojte ho a připojte znovu.' }))
  }
  const navratUri = ucet.navrat_uri ?? `${await zakladniAdresa()}/api/integrace/kb/vratit`

  // I obnova je pokus: zahájí ho služba za přihlášeného a návrat z KB
  // přijme jen jeho s tímhle pokusem (kontrola 2. 12., kolo 4, nález 2).
  const { data: prihlaseni } = await supabase.auth.getUser()
  if (!prihlaseni.user) redirect('/prihlaseni')
  const pokus = randomUUID()
  const zahajeni = await zahajitPokusBanky(supabase, sluzbaBanky(), pripojeni.id as string, prihlaseni.user.id, {
    provoz: { pokus, pokus_kdy: new Date().toISOString() },
  })
  if (zahajeni.stav === 'chyba') redirect(cestaBanky(rozsah, { chyba: zahajeni.duvod }))
  redirect(adresaAutorizace(konf, { clientId: udaje.client_id, navratUri, state: vytvoritStavKb(pripojeni.id as string, rozsah, 'souhlas', pokus) }))
}

/**
 * Klient v KB vybral víc účtů — člověk určí, který patří k platebnímu
 * účtu připojení. Vybírá funkce `vybrat_bankovni_ucet` (migrace 14e):
 * jen ten, kdo připojení sám potvrdil v bance, nebo majitel či kdo
 * schvaluje bez limitu za celou firmu; jen účet ze seznamu banky
 * a nečtený jiným živým připojením. Kontroly tady jsou jen pro hezčí
 * větu — rozhoduje databáze (kontrola 2. 12., nález 2).
 */
export async function vybratUcetKb(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const accountId = String(formData.get('account_id') ?? '')
  const { supabase, tenantId } = await pripravit(rozsah)

  const { data: pripojeni } = await supabase
    .from('integrace_pripojeni')
    .select('id, externi_ucet')
    .eq('id', id)
    .eq('tenant_id', tenantId)
    .eq('oblast', 'banka')
    .eq('poskytovatel', 'kb_adaa')
    .is('odpojeno_kdy', null)
    .maybeSingle()
  if (!pripojeni) redirect(cestaBanky(rozsah, { chyba: 'Připojení neexistuje.' }))

  const ucet = (pripojeni.externi_ucet ?? {}) as ExterniUcetKb
  if (ucet.account_id) redirect(cestaBanky(rozsah, { chyba: 'Účet z Komerční banky už je u tohoto připojení vybraný.' }))
  const vybrany = (ucet.ucty ?? []).find((u) => u.account_id === accountId)
  if (!vybrany) redirect(cestaBanky(rozsah, { chyba: 'Vyberte účet ze seznamu, který vrátila Komerční banka.' }))
  const obsazeny = await ucetKbJinde(supabase, tenantId, pripojeni.id as string, vybrany)
  if (obsazeny) redirect(cestaBanky(rozsah, { chyba: obsazeny }))

  // Odmítnutí databáze (souhlas dal někdo jiný, schvaluje jen na
  // pobočkách, účet čte jiné připojení) se řekne větou.
  const vyber = await vybratBankovniUcet(supabase, tenantId, pripojeni.id as string, vybrany.account_id)
  if (vyber.stav === 'chyba') redirect(cestaBanky(rozsah, { chyba: vyber.duvod }))

  const vysledek = await synchronizovatKbPripojeni(pripojeni.id as string)
  revalidatePath(cestaBanky(rozsah))
  redirect(cestaBanky(rozsah, vysledek.stav === 'ok' ? { synchronizovano: String(vysledek.pocetNovychRadku) } : { chyba: vysledek.duvod }))
}
