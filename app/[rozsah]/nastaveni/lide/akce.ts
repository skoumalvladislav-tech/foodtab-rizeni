'use server'

import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'

import { odeslatEmail } from '@/lib/email'
import { smiSpravovatPrava } from '@/lib/authz'
import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { DotazSelhal } from '@/lib/supabase/dotaz'
import { getServerSupabase } from '@/lib/supabase/server'
import { barvaNeboNic } from '@/lib/barvy-lidi'
import { adresaArchivu, adresaLidi } from '@/lib/lide-archiv'
import { najdiNeboZaloz } from '../pozice/akce'
import { NOVA_POZICE } from './pozice-volba'

/**
 * Který kód chyby poslat do adresy.
 *
 * Srážka barev má vlastní hlášku. Obecné „nepovedlo se“ by u ní bylo
 * k ničemu — člověk by nevěděl, že stačí vybrat jinou barvu, a zkoušel
 * by uložit znovu totéž.
 *
 * Rozhoduje NÁZEV INDEXU, ne kód 23505: `employees` má i jedinečnost
 * na (tenant_id, user_id) a ta znamená něco úplně jiného.
 */
function kodChyby(error: { code?: string; message?: string; details?: string }): string {
  const text = `${error.message ?? ''} ${error.details ?? ''}`
  if (error.code === '23505' && text.includes('employees_barva_pobocka')) {
    return 'barva-obsazena'
  }
  return 'nepovedlo'
}

/**
 * Přidání nebo úprava zaměstnance.
 *
 * Zaměstnanec může být:
 * - s účtem (user_id vyplněné) — přihlášeného člena firmy
 * - bez účtu — brigádník nebo občasná výpomoc
 *
 * Mazání je soft — deleted_at se nastaví, řádek zůstane v DB kvůli
 * návaznosti na docházku.
 */
export async function upravitZamestnance(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = formData.get('id') ? String(formData.get('id')) : null
  const jmeno = String(formData.get('jmeno') ?? '').trim()
  const pozice = formData.get('pozice') ? String(formData.get('pozice')) : null
  const pobocka = formData.get('pobocka') ? String(formData.get('pobocka')) : null
  // Úsek — do jakého týmu člověk patří (Kuchyně, Bar, Vedení). Jiná
  // osa než Zařazení, viz nastaveni/useky/akce.ts.
  const usek = formData.get('usek') ? String(formData.get('usek')) : null
  const typ = String(formData.get('typ') ?? 'hpp')
  // Prázdné pole s datem posílá prázdný řetězec. Do sloupce typu date
  // patří null, ne '' — na tom by zápis spadl.
  const nastup = String(formData.get('nastup') ?? '').trim() || null
  /*
    Barva v rozpisu. Prázdno je platná volba, ne chybějící údaj:
    „bez barvy“ si jde vybrat schválně.

    Při ZALOŽENÍ prázdno znamená „přiděl volnou“ — to udělá spouštěč
    v databázi, protože zaměstnanci vznikají i mimo tuhle obrazovku
    (hromadné nahrání, přijatá pozvánka). Při ÚPRAVĚ prázdno znamená
    „žádnou“ a spouštěč se do toho neplete: je jen na insert.
  */
  const barva = barvaNeboNic(formData.get('barva'))

  if (!jmeno) {
    redirect(`/${rozsah}/nastaveni/lide?chyba=jmeno`)
  }

  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  const pristup = await zkusPristup(tenantId, 'people.manage', rozsah)
  if (pristup.stav !== 'ok') redirect('/')

  /*
    „+ Nová pozice…“ z rozbalovátka. Zakládá se tady, spolu s uložením
    zaměstnance — bez odchodu z formuláře a bez druhého kliknutí.

    najdiNeboZaloz respektuje rozpoznávací klíč: kdo napíše „číšník“
    a v databázi je „Číšník“, dostane tu stávající a dozví se to. Druhá
    pozice se nezaloží a nic nespadne na porušení jedinečnosti.
  */
  let poziceId = pozice
  let vzkaz = ''

  if (pozice === NOVA_POZICE) {
    const nova = String(formData.get('novaPozice') ?? '')
    const v = await najdiNeboZaloz(tenantId, nova)
    if (v.stav === 'chyba') {
      redirect(`/${rozsah}/nastaveni/lide?chyba=pozice-${v.duvod}`)
    }
    poziceId = v.id
    if (v.stav === 'uz_existuje') {
      vzkaz = `&pozice=existujici&nazev=${encodeURIComponent(v.nazev)}`
    }
  }

  const supabase = await getServerSupabase()

  if (id) {
    // Úprava
    const { error } = await supabase
      .from('employees')
      .update({
        full_name: jmeno,
        position_id: poziceId,
        branch_id: pobocka,
        usek_id: usek,
        employment_type: typ,
        started_on: nastup,
        color: barva,
      })
      .eq('id', id)
      .eq('tenant_id', tenantId)

    if (error) {
      redirect(`/${rozsah}/nastaveni/lide?chyba=${kodChyby(error)}`)
    }
  } else {
    // Přidání
    const { error } = await supabase
      .from('employees')
      .insert({
        tenant_id: tenantId,
        full_name: jmeno,
        position_id: poziceId,
        branch_id: pobocka,
        usek_id: usek,
        employment_type: typ,
        started_on: nastup,
        // Prázdno tu nechává práci spouštěči — ten vybere volnou.
        color: barva,
      })

    if (error) {
      redirect(`/${rozsah}/nastaveni/lide?chyba=${kodChyby(error)}`)
    }
  }

  revalidatePath(`/${rozsah}/nastaveni/lide`)
  redirect(`/${rozsah}/nastaveni/lide?ulozeno=1${vzkaz}`)
}

/**
 * Přesun zaměstnance do Archivu (dřív „Smazat", 2. 12. 2026).
 *
 * Archiv je `deleted_at` — řádek zůstává, nic se nemaže. Členství
 * pozastaví spoušť `app.clenstvi_podle_zaznamu`. Přesun ODMÍTNE
 * spoušť `app.hlida_archivaci` (20261208100000), dokud má člověk
 * naplánovanou směnu nebo otevřený příchod — jinak by v Rozpisu visela
 * směna, kterou nejde upravit, a příchod, který nejde ukončit.
 *
 * Bere FormData jako ostatní akce v tomhle souboru, aby šla pověsit
 * rovnou na <form action={…}>. Volat ji z onClick nešlo: stránka je
 * serverová a obsluha události se do prohlížeče nemá jak dostat.
 */
export async function smazatZamestnance(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '')
  const rozsah = String(formData.get('rozsah') ?? '')
  if (!id) return

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return

  const pristup = await zkusPristup(tenantId, 'people.manage', rozsah)
  if (pristup.stav !== 'ok') return

  const supabase = await getServerSupabase()
  const { data, error } = await supabase
    .from('employees')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id)
    .eq('tenant_id', tenantId)
    .is('deleted_at', null)
    .select('full_name')

  /*
    Chyba se propouští, ne polyká. Dřív se tu výsledek zahazoval úplně,
    takže odmítnuté smazání vypadalo přesně jako povedené.

    Tudy chodí „Ve firmě musí zůstat aspoň jeden majitel“ (20260902010000)
    i „má naplánované směny / otevřený příchod“ (20261208100000) — obojí
    spoušť, ne politika, protože přes politiku se zápis zahodí tiše.
  */
  if (error) {
    redirect(
      `${adresaLidi(rozsah)}?chyba=smazani&text=${encodeURIComponent(error.message)}`,
    )
  }

  /*
    Nula změněných řádků NENÍ chyba a Supabase o ní mlčí — politika
    `employees_write` update na cizí pobočce tiše zahodí. Bez téhle
    kontroly by se hlásilo „přesunuto", a člověk by v Lidech zůstal.
  */
  const jmeno = (data ?? [])[0]?.full_name as string | undefined
  if (!jmeno) {
    redirect(`${adresaLidi(rozsah)}?chyba=smazani-neprovedeno`)
  }

  revalidatePath(adresaLidi(rozsah))
  revalidatePath(adresaArchivu(rozsah))
  redirect(`${adresaLidi(rozsah)}?archivovano=${encodeURIComponent(jmeno)}`)
}

/**
 * Vrácení zaměstnance z Archivu (dřív „Obnovit", otázka 18 e).
 *
 * Zrcadlo `smazatZamestnance` — `deleted_at` zpátky na null. Vlastní
 * chování na to nesahá vůbec: spoušť `app.clenstvi_podle_zaznamu`
 * (migrace 20260925150000, oddíl 7) obnovený řádek vrátí i do
 * `memberships` (aktivní), a to POD STROPEM —
 * `app.smi_pridelit_zamestnance(tenant, id, 'tenant')`: obnovit smí
 * jen ten, kdo by tomu člověku jeho práva (i majitelství) směl
 * přidělit, jako u přeřazení. Kdo na to nemá, dostane z databáze
 * chybu „Obnovit člověka s oprávněními, která sami nemáte, nemůžete."
 * — a ta se propouští stejně jako chyba smazání, ne polyká.
 *
 * Žádná nová RPC funkce: cesta je tatáž jako u ručního zápisu, který
 * dřív fungoval jen přímo přes API (`employees_write` + spoušť výš) —
 * chybělo jen tlačítko v appce. Ověřeno proti skutečné funkci
 * v supabase/tests/krok61_scenar.sql (i selhání stropu).
 */
export async function obnovitZamestnance(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '')
  const rozsah = String(formData.get('rozsah') ?? '')
  if (!id) return

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return

  const pristup = await zkusPristup(tenantId, 'people.manage', rozsah)
  if (pristup.stav !== 'ok') return

  const supabase = await getServerSupabase()
  const { data, error } = await supabase
    .from('employees')
    .update({ deleted_at: null })
    .eq('id', id)
    .eq('tenant_id', tenantId)
    .not('deleted_at', 'is', null)
    .select('full_name')

  // Vrací se z Archivu, takže i chyba patří tam — v Lidech ten člověk není.
  if (error) {
    redirect(
      `${adresaArchivu(rozsah)}?chyba=obnoveni&text=${encodeURIComponent(error.message)}`,
    )
  }

  const jmeno = (data ?? [])[0]?.full_name as string | undefined
  if (!jmeno) {
    redirect(`${adresaArchivu(rozsah)}?chyba=obnoveni-neprovedeno`)
  }

  revalidatePath(adresaLidi(rozsah))
  revalidatePath(adresaArchivu(rozsah))
  redirect(`${adresaLidi(rozsah)}?vraceno=${encodeURIComponent(jmeno)}`)
}

/**
 * Zadání hodinové sazby.
 *
 * Zakládá NOVÝ řádek historie, nikdy nepřepisuje starý — sazba je
 * historie, ne údaj u zaměstnance. Zvýšení od 1. října tak nesmí sáhnout
 * na září a oprava překlepu se dělá dalším řádkem se stejným valid_from.
 *
 * O právu rozhoduje public.set_rate: bez payroll.manage vyhodí chybu
 * a zapíše se nic. Kontrola tady je druhá linie, ne jediná.
 *
 * Částka přichází z formuláře v korunách, v databázi jsou haléře.
 */
export async function nastavitSazbu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zamestnanec = String(formData.get('zamestnanec') ?? '')
  const korunyRaw = String(formData.get('koruny') ?? '').trim()
  const odKdy = String(formData.get('od') ?? '').trim()
  const poznamka = String(formData.get('poznamka') ?? '').trim()

  if (!zamestnanec || korunyRaw === '' || odKdy === '') {
    redirect(`/${rozsah}/nastaveni/lide?upravuji=${zamestnanec}&chyba=sazba-neuplna`)
  }

  // Čárka i tečka: kdo píše sazbu, píše ji tak, jak je zvyklý.
  const korun = Number(korunyRaw.replace(',', '.'))
  if (!Number.isFinite(korun) || korun < 0) {
    redirect(`/${rozsah}/nastaveni/lide?upravuji=${zamestnanec}&chyba=sazba-cislo`)
  }

  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  const pristup = await zkusPristup(tenantId, 'people.manage', rozsah)
  if (pristup.stav !== 'ok') redirect('/')

  const supabase = await getServerSupabase()
  const { error } = await supabase.rpc('set_rate', {
    p_tenant: tenantId,
    p_employee: zamestnanec,
    p_haleru: Math.round(korun * 100),
    p_valid_from: odKdy,
    p_note: poznamka,
  })

  if (error) {
    // 42501 = insufficient_privilege. Funkce ho vyhazuje schválně, když
    // volajícímu chybí payroll.manage.
    const duvod = error.code === '42501' ? 'sazba-pravo' : 'sazba-nepovedlo'
    redirect(`/${rozsah}/nastaveni/lide?upravuji=${zamestnanec}&chyba=${duvod}`)
  }

  revalidatePath(`/${rozsah}/nastaveni/lide`)
  redirect(`/${rozsah}/nastaveni/lide?ulozeno=1`)
}

/**
 * Vystavení pozvánky.
 *
 * Volá public.create_invitation, která je průzor do app schématu.
 *
 * Vrací ODKAZ, ne token. Do e-mailu i na obrazovku patří adresa, kterou
 * stačí kliknout — nikdo nemá nic přepisovat ručně
 * (docs/pozvanky-zadani.md, oddíl 4). Token je v ní obsažený a v databázi
 * po něm zůstane jen otisk, takže se čitelně objeví právě jednou.
 */
export type VysledekPozvanky = {
  odkaz?: string
  /** Kam e-mail odešel. Prázdné = neodešel. */
  poslanoNa?: string
  /** Proč neodešel. Musí to být vidět, jinak se pozvánka tváří jako doručená. */
  chybaMailu?: string
  chyba?: string
}

export async function vystavitPozvankuAction(
  formData: FormData,
): Promise<VysledekPozvanky> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zamestnanecId = formData.get('zamestnanec')
    ? String(formData.get('zamestnanec'))
    : null
  const email = String(formData.get('email') ?? '').trim()
  const kanal = String(formData.get('kanal') ?? 'email')

  /*
    Pozvánka od 9. 9. 2026 NENESE OPRÁVNĚNÍ — bere je ze zaměstnance,
    kterému se posílá (zadání docs/zarazeni-misto-roli.md, oddíl 6.5).
    Formulář se proto na oprávnění neptá; nastavuje se u člověka
    v Lidech, a to i dřív, než účet má.
  */

  // Prázdné = „podle Lidí“, 'firma' = firemní rozsah, jinak id pobočky.
  const pobockaZFormulare = String(formData.get('pobocka') ?? '').trim()

  if (!zamestnanecId) {
    return { chyba: 'Vyberte zaměstnance' }
  }

  if (kanal === 'email' && !email) {
    return { chyba: 'Zadejte e-mailovou adresu' }
  }

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return { chyba: 'Chyba při načítání firmy' }

  const pristup = await zkusPristup(tenantId, 'people.manage', rozsah)
  if (pristup.stav !== 'ok') return { chyba: 'Nemáte oprávnění' }

  const supabase = await getServerSupabase()

  const { data: zaměstnanec, error: chybaZamestnanec } = await supabase
    .from('employees')
    .select('id, branch_id')
    .eq('id', zamestnanecId)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (chybaZamestnanec) {
    throw new DotazSelhal('zaměstnanec k pozvánce', chybaZamestnanec)
  }

  if (!zaměstnanec) {
    return { chyba: 'Zaměstnanec nenalezen' }
  }

  /*
    Rozsah se NEBERE z formuláře, ale z toho, co je u zaměstnance
    v Lidech (docs/odpovedi-pozvanky-2026-09-01.md, oddíl 1):

      pobočka  → scope 'branch' a ta jedna pobočka
      Firemní  → scope 'tenant'

    Pobočka u zaměstnance je jednou zadaná. Ptát se na ni podruhé
    v pozvánce znamená rozhodovat dvakrát o téže věci a druhé rozhodnutí
    se dřív nebo později rozejde s prvním.

    Samotný rozsah nic neotevírá — bez zařazení nemá člověk jediné
    právo, ať je rozsah jakýkoli (ověřeno v krok7_scenar.sql). Proto
    je bezpečné nastavit ho dopředu.
  */
  /*
    Pobočka z formuláře má přednost před tou z Lidí (bod 7c). Prázdné
    pole znamená „podle Lidí“ — to je výchozí stav a předvyplňuje se
    v prohlížeči, takže sem obvykle přijde rovnou id.

    Strop se tu neřeší: nabídka v prohlížeči je jen pohodlí a
    app.create_invitation ověří, že pobočka patří téhle firmě, i to,
    že zařazení zvaného člověka nesahá výš než ten, kdo zve.
  */
  const pobockaProPozvanku =
    pobockaZFormulare === 'firma'
      ? null
      : pobockaZFormulare || zaměstnanec.branch_id

  const { data, error } = await supabase.rpc('create_invitation', {
    p_tenant: tenantId,
    // Role už o ničem nerozhoduje. Posílá se prázdná, aby v tabulce
    // nezůstávala hodnota, podle které se nikdo neřídí.
    p_role: null,
    p_channel: kanal,
    p_contact: email,
    p_scope: pobockaProPozvanku ? 'branch' : 'tenant',
    p_branches: pobockaProPozvanku ? [pobockaProPozvanku] : [],
    p_employee: zamestnanecId,
    p_valid_days: 7,
  })

  if (error) {
    console.error('create_invitation error:', error)

    /*
      Hlášky psala databáze a jsou pro člověka („Tuhle roli nemůžete
      přidělit — obsahuje oprávnění, která sami nemáte.“). Projdou se
      proto dál, ať se nevymýšlí druhá sada.

      Dřív tu stálo „Oprávnění zamítnuté (42501)“ a podobně. Vedoucí se
      z toho nedozvěděl nic — a právě takhle vypadala chyba, kvůli které
      se zjistilo až po týdnu, že nejde pozvat vůbec nikdo.
    */
    return { chyba: error.message || 'Pozvánku se nepodařilo vystavit.' }
  }

  if (!data || data.length === 0) {
    return { chyba: 'Pozvánka nebyla vystavena' }
  }

  // RPC vrací pole řádků [{ invitation_id, token }]
  const { token } = data[0]
  const odkaz = `${await zakladniAdresa()}/pozvanka/${token}`

  revalidatePath(`/${rozsah}/nastaveni/lide`)

  /*
    SMS zatím nemáme čím poslat (CLAUDE.md: brána žádná). Pozvánka je
    vystavená a platí — odkaz se ukáže na obrazovce a vedoucí ho pošle
    sám. Neříká se přitom, že něco odešlo.
  */
  if (kanal !== 'email') {
    return { odkaz, chybaMailu: 'SMS bránu Foodtab zatím nemá — odkaz pošlete sami.' }
  }

  const poslano = await odeslatEmail({
    komu: email,
    predmet: 'Pozvánka do Foodtabu',
    text: textPozvanky(odkaz),
    html: htmlPozvanky(odkaz),
  })

  if (poslano.stav === 'odeslano') return { odkaz, poslanoNa: email }

  /*
    Pozvánka je vystavená a platná — jen se nepodařilo ji poslat. Nemaže
    se: kdyby se rušila, přišel by vedoucí i o odkaz, který má rovnou
    před sebou a může ho poslat jinudy.
  */
  return {
    odkaz,
    chybaMailu:
      poslano.stav === 'nenastaveno'
        ? 'E-mail se neodeslal — na serveru chybí klíč k Resendu (RESEND_API_KEY).'
        : `E-mail se neodeslal: ${poslano.text}`,
  }
}

/**
 * Adresa, na které aplikace běží.
 *
 * Bere se z hlaviček požadavku, ne z nastavení — na jednom serveru je
 * to `localhost:3000`, na druhém ostrá doména, a třetí místo, kde by se
 * to muselo držet synchronně, by se dřív nebo později rozešlo.
 * `NEXT_PUBLIC_APP_URL` má přednost pro případ, že aplikace běží za
 * proxy, která hlavičky přepisuje.
 */
async function zakladniAdresa(): Promise<string> {
  const nastavena = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (nastavena) return nastavena.replace(/\/+$/, '')

  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000'
  const protokol = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https')
  return `${protokol}://${host}`
}

function textPozvanky(odkaz: string): string {
  return [
    'Dobrý den,',
    '',
    'někdo z vaší restaurace vás pozval do Foodtabu — aplikace na rozpisy',
    'směn, docházku a úkoly.',
    '',
    'Pozvánku přijmete tady:',
    odkaz,
    '',
    'Odkaz platí sedm dní a jde použít jednou. Pokud čekáte, že vám',
    'někdo přidělí oprávnění, může se stát, že po přihlášení zatím nic',
    'neuvidíte — to je v pořádku, ozvěte se vedoucímu.',
    '',
    'Jestli o pozvánku nestojíte, nemusíte dělat nic. Sama vyprší.',
  ].join('\n')
}

function htmlPozvanky(odkaz: string): string {
  // Bez obrázků a bez stylopisu ze sítě: půlka poštovních programů je
  // stejně nenačte a pozvánka musí být čitelná i tak.
  return `<!doctype html>
<html lang="cs"><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.55;color:#1c1917">
<p>Dobrý den,</p>
<p>někdo z vaší restaurace vás pozval do <strong>Foodtabu</strong> — aplikace
na rozpisy směn, docházku a úkoly.</p>
<p><a href="${odkaz}" style="display:inline-block;padding:12px 20px;background:#8a6a3b;color:#fff;border-radius:10px;text-decoration:none">Přijmout pozvánku</a></p>
<p style="font-size:13px;color:#57534e">Kdyby tlačítko nefungovalo, otevřete tuhle adresu:<br>
<a href="${odkaz}">${odkaz}</a></p>
<p style="font-size:13px;color:#57534e">Odkaz platí sedm dní a jde použít jednou.
Pokud po přihlášení zatím nic neuvidíte, čeká se na to, až vám vedoucí přidělí
oprávnění. Jestli o pozvánku nestojíte, nemusíte dělat nic — sama vyprší.</p>
</body></html>`
}

/**
 * Přidělení oprávnění a rozsahu.
 *
 * Od 9. 9. 2026 se oprávnění zapisuje jako ZAŘAZENÍ u zaměstnance
 * (`employees.position_id`), ne jako role u členství. Rozsah zůstal
 * na členství — je to „kde“, a to bez přihlášení nedává smysl.
 *
 * Proto se to taky rozpadlo na dva kroky, které můžou dopadnout
 * různě: zařazení se uloží i člověku bez účtu (zadání, oddíl 3 —
 * „zadané dřív, účinné později“), rozsah jen tomu, kdo už členství
 * má. Obrazovka to říká předem, tady se to jen nepřepisuje na
 * chybu.
 *
 * ROZHODNUTÍ PADÁ V DATABÁZI. Zařazení hlídá spoušť
 * `trg_strop_zarazeni`, rozsah politiky `memberships_update`
 * a `membership_branches_write` přes `app.smi_pridelit_cloveku` —
 * takže nikdo nepřidělí víc, než má sám, ani obejitím téhle akce.
 * Kontroly tady jsou proto, aby se člověk dozvěděl důvod dřív než
 * chybu.
 */
export async function prideleniOpravneni(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zamestnanec = String(formData.get('zamestnanec') ?? '')
  const zarazeni = String(formData.get('zarazeni') ?? '').trim() || null
  const uroven = String(formData.get('uroven') ?? 'branch') === 'tenant' ? 'tenant' : 'branch'
  const pobocky = formData.getAll('pobocka').map(String).filter(Boolean)

  const zpet = `/${rozsah}/nastaveni/lide`
  if (!zamestnanec) redirect(zpet)

  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  const pristup = await zkusPristup(tenantId, 'people.manage', rozsah)
  if (pristup.stav !== 'ok') redirect('/')

  const supabase = await getServerSupabase()

  const { data: clovek, error: chybaClovek } = await supabase
    .from('employees')
    .select('id, user_id, full_name, position_id')
    .eq('id', zamestnanec)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (chybaClovek) throw new DotazSelhal('zaměstnanec k přidělení oprávnění', chybaClovek)

  if (!clovek) redirect(zpet)

  /*
    1. ZAŘAZENÍ. Jde uložit i člověku bez účtu — začne platit,
    jakmile se přihlásí.

    Ověřuje se ČTENÍM, ne návratovým kódem: spoušť sice u stropu
    křičí, ale politika `employees_write` update tiše zahodí, když na
    něj přihlášený nemá. Nula změněných řádků není chyba a Supabase
    o ní mlčí (docs/pravidlo-neprideluj-vic.md).
  */
  if (clovek.position_id !== zarazeni) {
    const { error: chybaZarazeni } = await supabase
      .from('employees')
      .update({ position_id: zarazeni })
      .eq('id', clovek.id)

    if (chybaZarazeni) {
      redirect(
        `${zpet}?chyba=opravneni&text=${encodeURIComponent(chybaZarazeni.message)}`,
      )
    }

    const { data: poZarazeni } = await supabase
      .from('employees')
      .select('position_id')
      .eq('id', clovek.id)
      .maybeSingle()

    if ((poZarazeni?.position_id ?? null) !== zarazeni) {
      redirect(`${zpet}?chyba=opravneni-neprovedeno`)
    }
  }

  /*
    1b. VÝJIMKY. Co se liší od zařazení, se uloží k člověku.

    OBRAZOVKA NENÍ ZÁMEK, takže se právo ověřuje TADY ZNOVU. Panel
    zaškrtávátka jen schová; kdo pošle formulář ručně, projde okolo
    něj. Rozhodující je stejně politika `employee_permissions_write`,
    která chce `settings.manage` — tohle je první linie, aby se chyba
    projevila hláškou, a ne tichou nulou změněných řádků.

    Proč `settings.manage` a ne `people.manage`: zpřísnila to migrace
    20260901090000 s odůvodněním „kdo zakládá lidi, nesmí rozhodovat,
    kdo vidí mzdy". Formulář zaměstnance běží pod `people.manage`,
    takže bez téhle kontroly by se ta díra obešla jinými dveřmi.

    Na FIREMNÍ úrovni, ne na pobočce z adresy — stejně jako politika.
    Do 25. 9. 2026 se tu `hasAccess` předával slug z adresy místo id
    pobočky, databáze to odmítla jako chybu a výjimky neuložil nikdo,
    ani majitel (hlášení 24. 9.). Viz `smiSpravovatPrava`.
  */
  const smiMenitPrava = await smiSpravovatPrava(tenantId)
  const nabizena = new Set(formData.getAll('nabizeno').map(String))

  if (smiMenitPrava && nabizena.size > 0) {
    const zvolena = new Set(formData.getAll('pravo').map(String))

    /*
      Práva NOVÉHO zařazení, ne toho původního — výjimka je rozdíl
      proti tomu, co člověk BUDE mít. Kdyby se počítala proti starému,
      po přeřazení by vznikly výjimky, které nikdo nezadal.
    */
    const { data: zeZarazeniData, error: chybaZeZarazeni } = zarazeni
      ? await supabase
          .from('position_permissions')
          .select('permission_key')
          .eq('tenant_id', tenantId)
          .eq('position_id', zarazeni)
      : { data: [] as { permission_key: string }[], error: null }
    if (chybaZeZarazeni) throw new DotazSelhal('oprávnění zařazení', chybaZeZarazeni)

    const daZarazeni = new Set(
      (zeZarazeniData ?? []).map((r) => String(r.permission_key)),
    )

    // Co se rovná zařazení, výjimku nepotřebuje — a stará se maže.
    const bezVyjimky = [...nabizena].filter(
      (k) => zvolena.has(k) === daZarazeni.has(k),
    )
    const sVyjimkou = [...nabizena]
      .filter((k) => zvolena.has(k) !== daZarazeni.has(k))
      .map((k) => ({
        tenant_id: tenantId,
        employee_id: clovek.id,
        permission_key: k,
        granted: zvolena.has(k),
      }))

    if (bezVyjimky.length > 0) {
      const { error } = await supabase
        .from('employee_permissions')
        .delete()
        .eq('employee_id', clovek.id)
        .in('permission_key', bezVyjimky)
      if (error) {
        redirect(`${zpet}?chyba=opravneni&text=${encodeURIComponent(error.message)}`)
      }
    }

    if (sVyjimkou.length > 0) {
      const { error } = await supabase
        .from('employee_permissions')
        .upsert(sVyjimkou, { onConflict: 'employee_id,permission_key' })
      if (error) {
        redirect(`${zpet}?chyba=opravneni&text=${encodeURIComponent(error.message)}`)
      }
    }
  }

  /*
    2. ROZSAH. Bez účtu a bez členství není u koho ho vést — zařazení
    i výjimky už uložené jsou, takže se to nehlásí jako chyba, ale jako
    to, co se stalo.

    Jako ÚSPĚCH, ne přes `?chyba=`. Dřív to tak chodilo a hláška
    „Zařazení se uložilo…" se kreslila červeně jako porucha — u člověka
    bez účtu, tedy u většiny brigádníků, vypadalo každé uložení jako
    nepovedené.
  */
  const ulozeno = `${zpet}?ulozeno=opravneni&kdo=${encodeURIComponent(clovek.full_name)}`

  if (!clovek.user_id) {
    revalidatePath(zpet)
    redirect(`${ulozeno}&bezuctu=1`)
  }

  const { data: clenstvi, error: chybaClenstvi } = await supabase
    .from('memberships')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('user_id', clovek.user_id)
    .maybeSingle()
  if (chybaClenstvi) throw new DotazSelhal('členství k přidělení oprávnění', chybaClenstvi)

  if (!clenstvi) {
    revalidatePath(zpet)
    redirect(`${ulozeno}&bezclenstvi=1`)
  }

  /*
    Zápis rozsahu. Pořadí je schválně tohle: napřed členství, pak
    pobočky. Politika na `membership_branches` se totiž ptá na to, co
    je ULOŽENÉ — kdyby se pobočky psaly první, ptala by se ještě na
    starý stav.

    `role_id` se nepřepisuje. Zůstalo v tabulce, ale o ničem
    nerozhoduje — a přepsat ho na prázdno by u lidí z doby před
    přepnutím smazalo údaj, který se ještě může hodit při dohledávání.
  */
  const { error: chybaUpdate } = await supabase
    .from('memberships')
    .update({ scope: uroven })
    .eq('id', clenstvi.id)

  if (chybaUpdate) {
    redirect(`${zpet}?chyba=opravneni&text=${encodeURIComponent(chybaUpdate.message)}`)
  }

  /*
    Update, který politika nepustí, NENÍ chyba — je to nula změněných
    řádků a Supabase o něm mlčí. Ověřuje se proto čtením: co je
    v databázi po zápisu, ne co jsme poslali.

    Tichého neprovedení se u RLS bát MUSÍME (docs/pravidlo-neprideluj-vic.md).
    Tady navíc politika zakazuje měnit vlastní členství, takže to není
    teorie: kdo si to zkusí na sobě, projde bez chyby a nic se nestane.
  */
  const { data: po } = await supabase
    .from('memberships')
    .select('scope')
    .eq('id', clenstvi.id)
    .maybeSingle()

  if (po?.scope !== uroven) {
    redirect(`${zpet}?chyba=opravneni-neprovedeno`)
  }

  // Pobočky se přepisují na to, co přišlo. Mazání i vkládání se počítá,
  // ať se pozná, když politika některý řádek nepustí.
  const { data: predtim } = await supabase
    .from('membership_branches')
    .select('branch_id')
    .eq('membership_id', clenstvi.id)

  const stare = new Set((predtim ?? []).map((r) => String(r.branch_id)))
  const nove = new Set(uroven === 'tenant' ? [] : pobocky)

  const kSmazani = [...stare].filter((b) => !nove.has(b))
  const kPridani = [...nove].filter((b) => !stare.has(b))

  if (kSmazani.length > 0) {
    await supabase
      .from('membership_branches')
      .delete()
      .eq('membership_id', clenstvi.id)
      .in('branch_id', kSmazani)
  }

  if (kPridani.length > 0) {
    await supabase.from('membership_branches').insert(
      kPridani.map((b) => ({ membership_id: clenstvi.id, branch_id: b })),
    )
  }

  const { data: potom } = await supabase
    .from('membership_branches')
    .select('branch_id')
    .eq('membership_id', clenstvi.id)

  const vysledek = new Set((potom ?? []).map((r) => String(r.branch_id)))
  const sedi =
    vysledek.size === nove.size && [...nove].every((b) => vysledek.has(b))

  /*
    Ať se to člověk dozví (zadání bod 7b).

    Upozornění v aplikaci píše spoušť v databázi — členství vzniká
    i uvnitř přijetí pozvánky, kam aplikace nevidí. E-mail posílá
    server odsud, protože databáze ho poslat neumí.

    Neúspěch e-mailu přidělení NERUŠÍ: oprávnění je přidělené a to je
    to podstatné. Ale musí být vidět — obrazovka, která mlčí, tvrdí, že
    zpráva odešla.
  */
  let mail: string | null = null
  const { data: kam, error: chybaAdresy } = await supabase.rpc('adresa_pro_upozorneni', {
    p_tenant: tenantId,
    p_user: clovek.user_id,
  })
  const prijemce = (kam as { adresa: string; jmeno: string; firma: string }[])?.[0]

  if (prijemce?.adresa) {
    const odkaz = await zakladniAdresa()
    const poslano = await odeslatEmail({
      komu: prijemce.adresa,
      predmet: `Foodtab — máte přístup do firmy ${prijemce.firma}`,
      text: [
        `Dobrý den,`,
        '',
        `ve firmě ${prijemce.firma} vám někdo přidělil oprávnění, takže`,
        'se vám aplikace otevřela. Přihlaste se a uvidíte svůj rozpis',
        'směn i docházku:',
        odkaz,
        '',
        'Kdyby něco nesedělo, ozvěte se tomu, kdo vám oprávnění přidělil.',
      ].join('\n'),
      html: `<!doctype html>
<html lang="cs"><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.55;color:#1c1917">
<p>Dobrý den,</p>
<p>ve firmě <strong>${prijemce.firma}</strong> vám někdo přidělil oprávnění,
takže se vám aplikace otevřela.</p>
<p><a href="${odkaz}" style="display:inline-block;padding:12px 20px;background:#8a6a3b;color:#fff;border-radius:10px;text-decoration:none">Otevřít Foodtab</a></p>
<p style="font-size:13px;color:#57534e">Kdyby něco nesedělo, ozvěte se tomu,
kdo vám oprávnění přidělil.</p>
</body></html>`,
    })
    if (poslano.stav !== 'odeslano') {
      mail = poslano.stav === 'nenastaveno'
        ? 'na serveru chybí klíč k Resendu'
        : poslano.text
    }
  } else {
    /*
      Mlčet by znamenalo „odešlo". Proč adresa chybí, ale NEVÍME:
      `adresa_pro_upozorneni` vrátí prázdno i tomu, kdo nemá
      `people.manage` za celou firmu (vedoucí pobočky), nejen u účtu
      bez e-mailu. „U účtu není e-mailová adresa" by vedoucímu lhalo.
      Chyba dotazu jde aspoň do logu.
    */
    if (chybaAdresy) console.error('adresa_pro_upozorneni selhalo:', chybaAdresy.code, chybaAdresy.message)
    mail = 'adresu se nepodařilo zjistit'
  }

  revalidatePath(zpet)
  revalidatePath('/', 'layout')

  if (!sedi) {
    redirect(`${zpet}?chyba=opravneni-pobocky`)
  }

  redirect(ulozeno + (mail ? `&mail=${encodeURIComponent(mail)}` : ''))
}

/* =====================================================================
   PIN

   Zadání docs/pin-prideleni-zadani.md.

   PIN se vrací volajícímu, aby se ukázal JEDNOU. Proto tyhle dvě akce
   NEPŘESMĚROVÁVAJÍ s parametrem v adrese jako zbytek téhle obrazovky:
   PIN v adrese by zůstal v historii prohlížeče, v odkazovači a
   v protokolech serveru. Jde zpátky jako návratová hodnota a obrazovka
   ho ukáže a zapomene.
   ================================================================== */

export type StavPinu =
  | { stav: 'nic' }
  | { stav: 'chyba'; text: string }
  | { stav: 'hotovo'; pin: string; jmeno: string }
  | { stav: 'zruseno' }

export async function pridelitPin(
  _predchozi: StavPinu,
  formData: FormData,
): Promise<StavPinu> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zamestnanec = String(formData.get('zamestnanec') ?? '')
  const jmeno = String(formData.get('jmeno') ?? '')
  // Prázdné pole znamená VYGENEROVAT. Bez toho by měla půlka lidí 1234.
  const pin = String(formData.get('pin') ?? '').trim()

  if (!zamestnanec) return { stav: 'chyba', text: 'Chybí, komu se PIN přiděluje.' }

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return { stav: 'chyba', text: 'Firmu se nepodařilo načíst.' }

  // První obranná linie. Druhá je uvnitř průzoru, který si
  // attendance.manage ověří na pobočce toho člověka.
  const pristup = await zkusPristup(tenantId, 'attendance.manage', rozsah)
  if (pristup.stav !== 'ok') {
    return { stav: 'chyba', text: 'Přidělovat PIN nemáte oprávnění.' }
  }

  const supabase = await getServerSupabase()
  const { data, error } = await supabase.rpc('pridelit_pin', {
    p_tenant: tenantId,
    p_employee: zamestnanec,
    p_pin: pin === '' ? null : pin,
  })

  if (error) return { stav: 'chyba', text: error.message }
  if (!data) return { stav: 'chyba', text: 'PIN se nepodařilo nastavit.' }

  revalidatePath(`/${rozsah}/nastaveni/lide`)
  return { stav: 'hotovo', pin: String(data), jmeno }
}

export async function zrusitPin(
  _predchozi: StavPinu,
  formData: FormData,
): Promise<StavPinu> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const zamestnanec = String(formData.get('zamestnanec') ?? '')

  if (!zamestnanec) return { stav: 'chyba', text: 'Chybí, komu se PIN ruší.' }

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return { stav: 'chyba', text: 'Firmu se nepodařilo načíst.' }

  const supabase = await getServerSupabase()
  const { error } = await supabase.rpc('zrusit_pin', {
    p_tenant: tenantId,
    p_employee: zamestnanec,
  })

  if (error) return { stav: 'chyba', text: error.message }

  revalidatePath(`/${rozsah}/nastaveni/lide`)
  revalidatePath('/moje-udaje')
  return { stav: 'zruseno' }
}
