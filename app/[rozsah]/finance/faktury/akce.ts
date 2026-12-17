'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { fakturyFirmy, pristupKFakturam, type PristupKFakturam } from '@/lib/faktury-pristup'
import { halereZFormulare } from '@/lib/faktury-sloupce'
import { typPrilohy, MAX_VELIKOST_PRILOHY } from '@/lib/faktury-prevod'
import { MENY_RUCNIHO_ZADANI, STAV_KE_SCHVALENI, STAV_ODMITNUTO, stavDuplicity } from '@/lib/faktury-types'
import { TENANT_SCOPE_SEGMENT } from '@/lib/authz'
import { PROC_NESMI_RUCNE, smiSchvalit } from '@/lib/schvalovani'

/**
 * Server akce modulu Faktury.
 *
 * Přeneseno z faktury-app (src/app/faktury/actions.ts), STEJNÁ obchodní
 * logika (viz komentáře u jednotlivých funkcí — z velké části doslovně
 * převzaté), ale se skutečnými změnami:
 *
 * 1. AUTORIZACE. Původní appka žádnou neměla (byla to appka bez
 *    přihlášení). Tady si každá mutující akce ověřuje `faktury.manage`
 *    přes `zkusPristup` — přesně jak to dělá `marketing/akce.ts`
 *    (CLAUDE.md, pravidlo 2 a 3).
 *
 * 2. ŽÁDNÝ confirm() V PROHLÍŽEČI. Foodtab tenhle vzor nikde nemá —
 *    destruktivní akce je čisté odeslání formuláře, ne JS dialog.
 *
 * 3. OD 18. 10. 2026 JEDNA DATABÁZE (docs/faktury-slouceni-navrh.md).
 *    Faktury jsou `public.faktury` v hlavní databázi: zapisuje se klientem
 *    PŘIHLÁŠENÉHO (RLS: faktury.manage za celou firmu), každý dotaz
 *    s `tenant_id` firmy ze serveru. Fakturu s párováním plateb databáze
 *    smazat nedovolí (cizí klíč) — appka to řekne větou.
 */

type OtevreneFaktury = Extract<PristupKFakturam, { stav: 'ok' }>

async function pripravit(rozsah: string, pravo: 'faktury.read' | 'faktury.manage'): Promise<OtevreneFaktury> {
  const tenantId = await getCurrentTenantId()
  if (!tenantId) redirect('/')

  // Právo VŽDY za celou firmu, ne za rozsah z formuláře: faktury pobočku
  // nemají, takže „faktury.manage na Bernard Baru“ by jinak pustilo
  // vedoucího jedné pobočky k fakturám celé firmy (kontrola 13. 10. 2026).
  // `rozsah` zůstává jen pro návratovou adresu.
  const pristup = await zkusPristup(tenantId, pravo, TENANT_SCOPE_SEGMENT)
  if (pristup.stav === 'neprihlasen') redirect('/prihlaseni')
  if (pristup.stav === 'odepren') redirect(`/${rozsah}/finance/faktury`)

  // Faktury zavřené (stěhují se, vráceno, nezapnuto) — rám to vysvětlí.
  const pristupFaktury = await pristupKFakturam(tenantId)
  if (pristupFaktury.stav !== 'ok') redirect(`/${rozsah}/finance/faktury`)

  return pristupFaktury
}

function nepovinnePole(formData: FormData, nazev: string): string | null {
  const hodnota = String(formData.get(nazev) ?? '').trim()
  return hodnota ? hodnota : null
}

/**
 * Faktura má párování s platbou nebo ruční úhradu (i zrušené) — databáze
 * ji smazat nedovolí (cizí klíč). Automatický návrh, který nikdo
 * nepotvrdil, smazání nebrání: smaže ho spolu s fakturou databáze
 * (spoušť trg_faktury_smazat_navrhy, Finance Fáze 0, krok 2).
 */
const MA_PAROVANI = 'Faktura má v Platbách párování s platbou nebo ruční úhradu (i zrušené), proto ji nejde smazat — historie plateb musí zůstat dohledatelná. Archivujte ji.'

const VZOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Duplicity se nemažou (Finance Fáze 0, krok 7): o (možné) duplicitě se
 * rozhoduje v Možných duplicitách — „Je duplicita" ji vyřadí ze součtů,
 * „Není duplicita" s důvodem ji vrátí. Databáze smazání odmítne sama
 * (spoušť trg_faktury_duplicita_mazani, i pro REST); tahle kontrola jen
 * řekne větu dřív, i před nasazením migrace.
 */
const JE_DUPLICITA = 'Faktura je označená jako duplicita nebo možná duplicita — nemaže se ani neodmítá. Rozhodněte o ní ve Fakturách → Možné duplicity (z archivu ji nejdřív obnovte).'

/** Je faktura (možná) duplicita? Podle jedné definice (lib/faktury-types.ts). Chyba čtení = nevíme → null. */
async function duplicitaFaktury(p: OtevreneFaktury, id: string): Promise<boolean | null> {
  const { data, error } = await fakturyFirmy(p, 'status:stav, is_duplicate:duplicita').eq('id', id).maybeSingle()
  if (error || !data) return null
  return stavDuplicity(data as unknown as { status: string; is_duplicate: boolean }) !== null
}

/** Hláška chyby smazání pro člověka: párování (cizí klíč), duplicita (spoušť), jinak obecná. */
function hlaskaSmazani(error: { code?: string; message: string }, zalozni: string): string {
  if (error.code === '23503') return MA_PAROVANI
  return hlaskaProLidi(error, zalozni)
}

/** Ruční zadání faktury (papírový doklad, platba na místě) — viz `faktury/nova`. */
export async function zalozitFakturu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const p = await pripravit(rozsah, 'faktury.manage')
  const chyba = (text: string): never => redirect(`/${rozsah}/finance/faktury/nova?chyba=${encodeURIComponent(text)}`)

  const dodavatel = String(formData.get('supplier') ?? '').trim()
  const castkaHaleru = halereZFormulare(String(formData.get('amount') ?? ''))

  if (!dodavatel || castkaHaleru === null) {
    chyba('Vyplňte dodavatele a částku (nejvýš dvě desetinná místa).')
  }
  // Měna jen z nabídky formuláře. Stav formulář NEURČUJE (Finance Fáze 0,
  // krok 4): rozhodne databáze (zalozit_fakturu) — kdo má právo
  // „Schvalovat nákupy a platby" a vejde se do limitu, založí fakturu
  // schválenou („Ke kontrole úhrady"), ostatní „Ke schválení".
  const mena = nepovinnePole(formData, 'currency') || 'CZK'
  if (!MENY_RUCNIHO_ZADANI.includes(mena)) {
    chyba('Neplatná měna faktury.')
  }

  // Fotka/PDF do SOUKROMÉHO kbelíku (dřív veřejný faktury-pdf ve staré
  // databázi, otázka 46), do vlastní složky <firma>/rucne/ — typ podle
  // obsahu souboru, ne podle jména. Když se nahrát nepodaří, faktura se
  // nezaloží: dřív vznikla bez fotky a nikdo se to nedozvěděl.
  const foto = formData.get('fotografie')
  let prilohaCesta: string | null = null
  if (foto instanceof File && foto.size > 0) {
    // Strop formuláře (serverová akce) je 1 MB na celý odeslaný formulář —
    // větší soubor Next odmítne dřív, než se sem dostane. MAX_VELIKOST_PRILOHY
    // (10 MB) platí pro přílohy z e-mailu a převodu, ne pro tenhle formulář.
    if (foto.size > MAX_VELIKOST_PRILOHY) chyba('Soubor je větší než 10 MB.')
    const data = new Uint8Array(await foto.arrayBuffer())
    const typ = typPrilohy(data)
    if (!typ || typ.pripona === 'xml') chyba('Fotka nebo dokument musí být JPEG, PNG, WebP nebo PDF.')
    const cesta = `${p.tenantId}/rucne/${crypto.randomUUID()}.${typ!.pripona}`
    const nahrano = await p.supabase.storage.from('faktury-prilohy').upload(cesta, data, { contentType: typ!.mime, upsert: false })
    if (nahrano.error) chyba('Fotku se nepodařilo nahrát — zkuste to znovu.')
    prilohaCesta = cesta
  }

  // Jen funkcí: přímý INSERT do schváleného stavu databáze přihlášenému
  // odmítne (spoušť trg_faktury_hlida_uhradu). IČO, VS i číslo faktury
  // jsou nepovinné — doklad bez IČO se uloží stejně.
  const { data, error } = await p.supabase.rpc('zalozit_fakturu', {
    p_tenant: p.tenantId,
    p_dodavatel: dodavatel,
    p_dodavatel_ico: nepovinnePole(formData, 'supplier_ico'),
    p_cislo_faktury: nepovinnePole(formData, 'invoice_number'),
    p_variabilni_symbol: nepovinnePole(formData, 'variable_symbol'),
    p_castka_haleru: castkaHaleru,
    p_mena: mena,
    p_datum_vystaveni: nepovinnePole(formData, 'issue_date'),
    p_duzp: nepovinnePole(formData, 'duzp'),
    p_splatnost: nepovinnePole(formData, 'due_date'),
    p_ucet_dodavatele: nepovinnePole(formData, 'supplier_account'),
    p_odkaz_onedrive: nepovinnePole(formData, 'onedrive_url'),
    p_priloha_cesta: prilohaCesta,
  })

  if (error) chyba(hlaskaProLidi(error, 'Fakturu se nepodařilo uložit — zkuste to znovu.'))

  revalidatePath(`/${rozsah}/finance/faktury`)
  // Bez práva schvalovat (nebo nad limit) skončí ve frontě ke schválení —
  // tam ji člověk uvidí i s vysvětlením.
  const stav = (Array.isArray(data) ? data[0] : data) as { stav_faktury?: string } | null
  redirect(stav?.stav_faktury === STAV_KE_SCHVALENI
    ? `/${rozsah}/finance/faktury/schvaleni?zalozeno=ke-schvaleni`
    : `/${rozsah}/finance/faktury/seznam`)
}

/** Upomínky — poznamená, že se dodavateli ozvalo (telefonem/mailem mimo appku).
 * Nemění stav faktury ani ji nevyřazuje ze seznamu po splatnosti — jen datum
 * se objeví ve sloupci „Upomínka odeslána". */
export async function oznacitUpominkuVyresenou(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const p = await pripravit(rozsah, 'faktury.manage')

  await p.supabase.from('faktury').update({ upominka_odeslana_kdy: new Date().toISOString() })
    .eq('tenant_id', p.tenantId).eq('id', id)
  revalidatePath(`/${rozsah}/finance/faktury/upominky`)
  redirect(`/${rozsah}/finance/faktury/upominky`)
}

export async function archivovatFakturu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const p = await pripravit(rozsah, 'faktury.manage')

  await p.supabase.from('faktury').update({ archivovano: true }).eq('tenant_id', p.tenantId).eq('id', id)
  revalidatePath(`/${rozsah}/finance/faktury/seznam`)
  redirect(`/${rozsah}/finance/faktury/seznam`)
}

/**
 * Obnovit z archivu. Archiv vyřazuje fakturu z placení; obnovit fakturu
 * ve schváleném stavu ji vrací k úhradě, takže to databáze pouští jen
 * funkcí `obnovit_fakturu_z_archivu` s právem „Schvalovat nákupy
 * a platby" na její částku (Finance Fáze 0, krok 4) — přímý zápis
 * `archivovano: false` u schválené faktury odmítne spoušť.
 */
export async function obnovitFakturu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const p = await pripravit(rozsah, 'faktury.manage')

  if (!VZOR_UUID.test(id)) redirect(`/${rozsah}/finance/faktury/seznam?chyba=${encodeURIComponent('Faktura se nenašla.')}`)
  const { error } = await p.supabase.rpc('obnovit_fakturu_z_archivu', { p_tenant: p.tenantId, p_faktura: id })
  revalidatePath(`/${rozsah}/finance/faktury/seznam`)
  if (error) {
    redirect(`/${rozsah}/finance/faktury/seznam?chyba=${encodeURIComponent(hlaskaProLidi(error, 'Fakturu se nepodařilo obnovit — zkuste to znovu.'))}`)
  }
  redirect(`/${rozsah}/finance/faktury/seznam`)
}

/** Hláška databáze pro člověka (česky, bez id), jinak obecná věta. */
function hlaskaProLidi(error: { code?: string; message: string }, zalozni: string): string {
  const vlastni = (error.code === '23514' || error.code === '42501' || error.code === 'P0001')
    && !/violates|relation|constraint|function|column/i.test(error.message)
  return vlastni ? error.message : zalozni
}

/**
 * Ruční úhradu, započtení dobropisu, jejich zrušení a „Vrátit mezi
 * neuhrazené" pouští databáze (app.smi_rucne_uhradit, Finance Fáze 0,
 * krok 4) jen správci Faktur, který zároveň schvaluje bez limitu a za
 * celou firmu. Její hláška jmenuje jen správu Faktur — tomu, kdo ji má
 * a chybí mu právo schvalovat, by nedávala smysl.
 */
async function hlaskaRucnichUhrad(p: OtevreneFaktury, error: { code?: string; message: string }, zalozni: string): Promise<string> {
  if (error.code === '42501' && !(await smiSchvalit(p.supabase, p.tenantId, { castkaHaleru: null, mena: null, pobockaId: null }))) {
    return PROC_NESMI_RUCNE
  }
  return hlaskaProLidi(error, zalozni)
}

/**
 * Ručně „Uhrazeno" — zaplaceno mimo výpis (hotově, kartou, z jiného účtu).
 * Šéfík 8. 10. 2026: „…a nebo přesunout ručně". Finance Fáze 0, krok 2:
 * „Ruční zaplaceno zůstává, ale s důvodem a autorem" — zapisuje se
 * ruční úhrada (`rucne_uhradit_fakturu`: částka v měně faktury, důvod
 * aspoň 5 znaků, autor = přihlášený) a stav přepočítá databáze ze všech
 * plateb. Jen schválená faktura (Ke kontrole úhrady, Neuhrazeno,
 * Částečně uhrazeno) — rozhoduje databáze, ne formulář.
 */
export async function oznacitUhrazenou(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  // Faktury patří celé firmě — stav úhrady mění jen správce za celou firmu.
  const p = await pripravit(TENANT_SCOPE_SEGMENT, 'faktury.manage')
  const chyba = (text: string): never => redirect(`/${rozsah}/finance/faktury/seznam?chyba=${encodeURIComponent(text)}`)

  const castkaHaleru = halereZFormulare(String(formData.get('castka') ?? ''))
  const duvod = String(formData.get('duvod') ?? '').trim().slice(0, 300)
  if (castkaHaleru === null || castkaHaleru <= 0) chyba('Vyplňte uhrazenou částku v měně faktury (kladnou, nejvýš dvě desetinná místa).')
  if (duvod.length < 5) chyba('Napište, proč je faktura zaplacená mimo výpis (aspoň 5 znaků) — např. „hotově z pokladny 12. 11.".')

  const { error } = await p.supabase.rpc('rucne_uhradit_fakturu', {
    p_tenant: p.tenantId, p_faktura: id, p_castka_haleru: castkaHaleru, p_duvod: duvod,
  })
  revalidatePath(`/${rozsah}/finance/faktury`)
  if (error) chyba(await hlaskaRucnichUhrad(p, error, 'Úhradu se nepodařilo zapsat — zkuste to znovu.'))
  redirect(`/${rozsah}/finance/faktury/seznam`)
}

/**
 * Zpět mezi neuhrazené. Člověk tím říká, že faktura zaplacená NENÍ.
 * Celé v JEDNÉ databázové transakci (`vratit_fakturu_mezi_neuhrazene`,
 * Finance Fáze 0 krok 2): zruší ruční úhrady a automatická párování
 * faktury a stav přepočítá z toho, co zbyde. Jde z „Uhrazeno" i ze
 * „Částečně uhrazeno" (tlačítko je u obou). Ručně potvrzená párování
 * zůstanou (ruší je ten, kdo má právo na Platby). Když kryjí celou
 * fakturu, nebo ji zčásti platí jen ona a nebylo co zrušit, nezmění se
 * nic a člověk jde do Plateb. Když ji zčásti platí ona a zbytek byla
 * ruční úhrada, úhrada se zruší a faktura zůstane „Částečně uhrazeno".
 * Návrh platby v jiné měně, ze kterého zrušená úhrada vznikla,
 * se vrátí do Návrhů párování. Dřív to appka skládala ze tří kroků službou
 * a po chybě uprostřed zůstala párování zrušená a stav nezměněný.
 */
export async function vratitNeuhrazenou(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const p = await pripravit(TENANT_SCOPE_SEGMENT, 'faktury.manage')
  const duvod = String(formData.get('duvod') ?? '').trim().slice(0, 300)

  const { error } = await p.supabase.rpc('vratit_fakturu_mezi_neuhrazene', {
    p_tenant: p.tenantId, p_faktura: id, p_duvod: duvod || null,
  })
  revalidatePath(`/${rozsah}/finance/faktury`)
  if (error) {
    const zprava = await hlaskaRucnichUhrad(p, error, 'Fakturu se nepodařilo vrátit mezi neuhrazené — zkuste to znovu.')
    // Zaplacená celá nebo zčásti jen ručně potvrzenou platbou → do Plateb
    // (kdo je vidí). Obě hlášky píše vratit_fakturu_mezi_neuhrazene.
    const vidiPlatby = /zaplacená celá|zčásti zaplacená/.test(zprava) &&(await zkusPristup(p.tenantId, 'finance.read', TENANT_SCOPE_SEGMENT)).stav === 'ok'
    redirect(vidiPlatby
      ? `/${rozsah}/finance/platby?faktura=${encodeURIComponent(id)}&chyba=${encodeURIComponent(zprava)}`
      : `/${rozsah}/finance/faktury/seznam?chyba=${encodeURIComponent(zprava)}`)
  }
  redirect(`/${rozsah}/finance/faktury/seznam`)
}

/**
 * Zrušit jednu ruční úhradu (i započtení dobropisu — databáze zruší oba
 * jeho řádky) s důvodem. Stav faktury přepočítá databáze ze všeho, co
 * zbyde (`zrusit_rucni_uhradu`: správce Faktur za celou firmu, důvod
 * aspoň 5 znaků, úhrada jen téhle firmy). Z formuláře jen id úhrady
 * a důvod.
 */
export async function zrusitRucniUhradu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const uhradaId = String(formData.get('uhrada_id') ?? '')
  const p = await pripravit(TENANT_SCOPE_SEGMENT, 'faktury.manage')
  const chyba = (text: string): never => redirect(`/${rozsah}/finance/faktury/seznam?chyba=${encodeURIComponent(text)}`)

  const duvod = String(formData.get('duvod') ?? '').trim().slice(0, 300)
  if (!VZOR_UUID.test(uhradaId)) chyba('Ruční úhrada se nenašla.')
  if (duvod.length < 5) chyba('Napište, proč ruční úhradu rušíte (aspoň 5 znaků).')

  const { error } = await p.supabase.rpc('zrusit_rucni_uhradu', {
    p_tenant: p.tenantId, p_uhrada: uhradaId, p_duvod: duvod,
  })
  revalidatePath(`/${rozsah}/finance/faktury`)
  if (error) chyba(await hlaskaRucnichUhrad(p, error, 'Ruční úhradu se nepodařilo zrušit — zkuste to znovu.'))
  redirect(`/${rozsah}/finance/faktury/seznam`)
}

/**
 * Započíst dobropis proti otevřené faktuře téhož dodavatele (stejné IČO,
 * nebo stejné jméno, když IČO chybí). Databáze (`zapocitat_dobropis`)
 * ověří znovu všechno: že jde o dobropis a kladnou fakturu, stejnou měnu,
 * stejného dodavatele (IČO vlastní firmy ani sporné IČO nepustí), že
 * částka nepřesáhne zbytek dobropisu ani faktury — a zapíše dvě ruční
 * úhrady s jedním označením započtení (zrušit jde jen obě najednou).
 */
export async function zapocitatDobropis(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const dobropisId = String(formData.get('id') ?? '')
  const fakturaId = String(formData.get('faktura') ?? '')
  const p = await pripravit(TENANT_SCOPE_SEGMENT, 'faktury.manage')
  const chyba = (text: string): never => redirect(`/${rozsah}/finance/faktury/seznam?chyba=${encodeURIComponent(text)}`)

  const castkaHaleru = halereZFormulare(String(formData.get('castka') ?? ''))
  const duvod = String(formData.get('duvod') ?? '').trim().slice(0, 300)
  if (!VZOR_UUID.test(dobropisId) || !VZOR_UUID.test(fakturaId)) chyba('Vyberte fakturu, proti které se dobropis započte.')
  if (castkaHaleru === null || castkaHaleru <= 0) chyba('Vyplňte částku započtení (kladnou, nejvýš dvě desetinná místa).')
  if (duvod.length < 5) chyba('Napište důvod započtení (aspoň 5 znaků) — např. „dobropis za vrácené zboží".')

  const { error } = await p.supabase.rpc('zapocitat_dobropis', {
    p_tenant: p.tenantId, p_dobropis: dobropisId, p_faktura: fakturaId, p_castka_haleru: castkaHaleru, p_duvod: duvod,
  })
  revalidatePath(`/${rozsah}/finance/faktury`)
  if (error) chyba(await hlaskaRucnichUhrad(p, error, 'Dobropis se nepodařilo započíst — zkuste to znovu.'))
  redirect(`/${rozsah}/finance/faktury/seznam`)
}

/** Natvrdo smazat. Žádná druhá cesta zpět — appka to neschovává za potvrzovací dialog
 * (Foodtab tenhle vzor nemá), ale ani nic neskrývá: řádek prostě zmizí. Fakturu
 * s párováním plateb databáze nedovolí smazat — appka to řekne. */
export async function smazatFakturu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const p = await pripravit(rozsah, 'faktury.manage')

  if ((await duplicitaFaktury(p, id)) === true) {
    redirect(`/${rozsah}/finance/faktury/seznam?chyba=${encodeURIComponent(JE_DUPLICITA)}`)
  }
  const { error } = await p.supabase.from('faktury').delete().eq('tenant_id', p.tenantId).eq('id', id)
  revalidatePath(`/${rozsah}/finance/faktury/seznam`)
  if (error) {
    redirect(`/${rozsah}/finance/faktury/seznam?chyba=${encodeURIComponent(hlaskaSmazani(error, 'Fakturu se nepodařilo smazat — zkuste to znovu.'))}`)
  }
  redirect(`/${rozsah}/finance/faktury/seznam`)
}

/** Schválení dokumentu čekajícího ve frontě (AI klasifikace si nebyla jistá, ruční
 * zadání bez práva nebo nad limit) — přeřadí do běžného stavu „Ke kontrole úhrady".
 *
 * Finance Fáze 0, krok 4: jen funkcí `schvalit_fakturu`. Právo „Schvalovat
 * nákupy a platby", limit, měnu i to, že faktura ještě schválená není a nemá
 * platbu, ověří databáze; cílový stav určuje ona, ne formulář. Přímý zápis
 * stavu přihlášenému databáze odmítne. */
export async function potvrditFakturu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const p = await pripravit(rozsah, 'faktury.manage')

  if (!VZOR_UUID.test(id)) redirect(`/${rozsah}/finance/faktury/schvaleni?chyba=${encodeURIComponent('Faktura se nenašla.')}`)
  const { error } = await p.supabase.rpc('schvalit_fakturu', { p_tenant: p.tenantId, p_faktura: id })
  revalidatePath(`/${rozsah}/finance/faktury`)
  if (error) {
    redirect(`/${rozsah}/finance/faktury/schvaleni?chyba=${encodeURIComponent(hlaskaProLidi(error, 'Fakturu se nepodařilo schválit — zkuste to znovu.'))}`)
  }
  redirect(`/${rozsah}/finance/faktury/schvaleni`)
}

/** Odmítnutí dokumentu ve frontě ke schválení BEZ zapamatování (jen smazání) —
 * zjednodušené tlačítko „Není to faktura" vedle podrobnějšího `odmitnoutAZapamatovat`.
 * (Možnou) duplicitu ani fakturu s párováním nesmaže (krok 7, krok 2). */
export async function odmitnoutFakturu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const p = await pripravit(rozsah, 'faktury.manage')

  if ((await duplicitaFaktury(p, id)) === true) {
    redirect(`/${rozsah}/finance/faktury/schvaleni?chyba=${encodeURIComponent(JE_DUPLICITA)}`)
  }
  const { error } = await p.supabase.from('faktury').delete().eq('tenant_id', p.tenantId).eq('id', id)
  revalidatePath(`/${rozsah}/finance/faktury`)
  if (error) {
    redirect(`/${rozsah}/finance/faktury/schvaleni?chyba=${encodeURIComponent(hlaskaSmazani(error, 'Dokument se nepodařilo odmítnout — zkuste to znovu.'))}`)
  }
  redirect(`/${rozsah}/finance/faktury/schvaleni`)
}

/**
 * Označení dokumentu ve frontě ke schválení jako upomínky (výzvy k úhradě) se
 * zapamatováním pro ostatní čekající dokumenty od stejného dodavatele/odesílatele.
 * Na rozdíl od odmítnutí se dokument NEMAŽE ani nearchivuje — upomínka je platný,
 * užitečný dokument (viz `faktury/upominky`), jen jiného typu než faktura.
 */
export async function oznacitJakoUpominku(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const p = await pripravit(rozsah, 'faktury.manage')

  const { data } = await fakturyFirmy(p, 'dodavatel, email_odesilatel').eq('id', id).maybeSingle()
  const faktura = data as unknown as { dodavatel: string | null; email_odesilatel: string | null } | null

  // Jen dokument z fronty ke schválení (jako potvrditFakturu) — podvržený
  // formulář by jinak udělal upomínku i ze zaplacené faktury (databáze
  // změnu stavu faktury s platbou odmítne, spoušť trg_faktury_hlida_uhradu).
  await p.supabase.from('faktury')
    .update({ stav: 'Upomínka - zkontrolovat', poznamka_kontroly: null, archivovano: false })
    .eq('tenant_id', p.tenantId).eq('id', id).eq('stav', STAV_KE_SCHVALENI)

  const vyrazeno = await najitSouvisejiciFaktury(p, id, faktura?.dodavatel, faktura?.email_odesilatel, STAV_KE_SCHVALENI)
  if (vyrazeno.size > 0) {
    const poznamka = faktura?.dodavatel
      ? `Automaticky přeřazeno na upomínku – jiný dokument od dodavatele „${faktura.dodavatel}“ byl právě označen jako upomínka.`
      : `Automaticky přeřazeno na upomínku – jiný dokument od stejného odesílatele byl právě označen jako upomínka.`
    await p.supabase.from('faktury')
      .update({ stav: 'Upomínka - zkontrolovat', poznamka_kontroly: poznamka, archivovano: false })
      .eq('tenant_id', p.tenantId).in('id', Array.from(vyrazeno))
  }

  revalidatePath(`/${rozsah}/finance/faktury`)
  redirect(`/${rozsah}/finance/faktury/schvaleni${vyrazeno.size > 0 ? `?prerazeno=${vyrazeno.size}` : ''}`)
}

type DruhOdmitnuti = 'not_invoice' | 'not_supplier'

/** Normalizace jména dodavatele pro porovnání — appka a n8n občas uloží kratší/delší
 * variantu téhož jména (jen obchodní jméno vs. jméno + celá adresa). */
function normalizovatDodavatele(jmeno: string): string {
  return jmeno.trim().toLowerCase()
}

function escapovatIlike(hodnota: string): string {
  return hodnota.replace(/[%_]/g, (ch) => `\\${ch}`)
}

/**
 * Najde ID jiných existujících řádků, které patří ke stejnému dokumentu jako ten,
 * co člověk právě zpracoval — přeřazení na upomínku (hromadné vyřazení při
 * „Není faktura“ od kroku 7 není: odmítá se jen vybraný doklad).
 * Nikdy nevyhodí výjimku ven, při chybě dotazu vrátí, co se do té doby našlo.
 *
 * Dvě nezávislé strategie (výsledky se sečtou, bez duplicit): (1) shoda podle
 * dodavatele, tolerantní k tomu, že jeden název je delší varianta druhého,
 * (2) fallback podle odesílatele pro dokumenty bez rozpoznaného dodavatele —
 * nikdy nesáhne na řádek, který dodavatele MÁ, mohla by to být reálná faktura.
 */
async function najitSouvisejiciFaktury(
  p: OtevreneFaktury,
  fakturaId: string,
  dodavatel: string | null | undefined,
  odesilatel: string | null | undefined,
  filtrStavu?: string,
): Promise<Set<string>> {
  const nalezene = new Set<string>()
  const jmenoDodavatele = dodavatel?.trim()
  const jmenoOdesilatele = odesilatel?.trim()

  if (jmenoDodavatele) {
    const normalizovane = normalizovatDodavatele(jmenoDodavatele)
    const predpona = escapovatIlike(normalizovane.slice(0, 15))

    let dotaz = fakturyFirmy(p, 'id, dodavatel')
      .neq('id', fakturaId).ilike('dodavatel', `${predpona}%`)
    if (filtrStavu) dotaz = dotaz.eq('stav', filtrStavu)
    const { data, error } = await dotaz

    if (!error) {
      for (const radek of (data ?? []) as unknown as { id: string; dodavatel: string | null }[]) {
        if (!radek.dodavatel) continue
        const jine = normalizovatDodavatele(radek.dodavatel)
        if (jine.startsWith(normalizovane) || normalizovane.startsWith(jine)) nalezene.add(radek.id)
      }
    }
  }

  if (!jmenoDodavatele && jmenoOdesilatele) {
    let dotaz = fakturyFirmy(p, 'id, dodavatel')
      .neq('id', fakturaId).ilike('email_odesilatel', escapovatIlike(jmenoOdesilatele))
    if (filtrStavu) dotaz = dotaz.eq('stav', filtrStavu)
    const { data, error } = await dotaz

    if (!error) {
      for (const radek of (data ?? []) as unknown as { id: string; dodavatel: string | null }[]) {
        if (!radek.dodavatel?.trim()) nalezene.add(radek.id)
      }
    }
  }

  return nalezene
}

/**
 * „Není faktura — odmítnout a zapamatovat" (Seznam, nabídka řádku).
 *
 * Od kroku 7 (Finance Fáze 0) odmítne JEN vybraný doklad: stav
 * „Odmítnuto" + archiv, s poznámkou — NIC SE NEMAŽE a ostatní faktury
 * téhož dodavatele zůstávají (dřív se doklad smazal a hromadně se
 * vyřadily i skutečné faktury od stejného dodavatele nebo odesílatele).
 * Úryvek textu se dál zapamatuje do `faktury_vzory_odmitnuti`, aby AI
 * příště podobný dokument (podle OBSAHU, ne podle odesílatele — „AI musí
 * rozhodovat podle obsahu přílohy a textu v mailu a ne podle odesílatele")
 * rozpoznala sama. Zápis příkladu je jen „nice to have" — selhání nikdy
 * neblokuje odmítnutí.
 *
 * Nikdy: (možná) duplicita (o ní se rozhoduje v Možných duplicitách) ani
 * faktura se spárovanou platbou nebo ruční úhradou — změnu stavu takové
 * faktury databáze odmítne (spoušť trg_faktury_hlida_uhradu, krok 2)
 * a appka řekne její větu.
 */
export async function odmitnoutAZapamatovat(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const druh: DruhOdmitnuti = String(formData.get('druh') ?? '') === 'not_supplier' ? 'not_supplier' : 'not_invoice'
  const p = await pripravit(rozsah, 'faktury.manage')
  const chyba = (text: string): never => {
    revalidatePath(`/${rozsah}/finance/faktury`)
    redirect(`/${rozsah}/finance/faktury/seznam?chyba=${encodeURIComponent(text)}`)
  }

  const { data } = await fakturyFirmy(p, 'vytah_textu, dodavatel, email_predmet, status:stav, is_duplicate:duplicita').eq('id', id).maybeSingle()
  const faktura = data as unknown as {
    vytah_textu: string | null; dodavatel: string | null; email_predmet: string | null; status: string; is_duplicate: boolean
  } | null
  if (!faktura) chyba('Faktura se nenašla.')
  if (stavDuplicity(faktura!) !== null) chyba(JE_DUPLICITA)

  const poznamka = druh === 'not_supplier'
    ? 'Odmítnuto ručně — neplatný dodavatel.'
    : 'Odmítnuto ručně — není to faktura.'
  const { data: zmeneno, error } = await p.supabase.from('faktury')
    .update({ stav: STAV_ODMITNUTO, poznamka_kontroly: poznamka, archivovano: true })
    .eq('tenant_id', p.tenantId).eq('id', id)
    .select('id')
  if (error) chyba(hlaskaProLidi(error, 'Dokument se nepodařilo odmítnout — zkuste to znovu.'))
  if (!zmeneno || zmeneno.length === 0) chyba('Dokument se nepodařilo odmítnout — zkuste to znovu.')

  const vytah = faktura!.vytah_textu?.trim()
  if (vytah) {
    await p.supabase.from('faktury_vzory_odmitnuti').insert({
      tenant_id: p.tenantId,
      druh,
      vytah,
      dodavatel_odhad: faktura!.dodavatel || null,
      email_predmet: faktura!.email_predmet || null,
    })
  }

  revalidatePath(`/${rozsah}/finance/faktury`)
  redirect(`/${rozsah}/finance/faktury/seznam?odmitnuto=1`)
}

/**
 * Rozhodnutí o možné duplicitě (Faktury → Možné duplicity, Finance Fáze 0,
 * krok 7): „Je duplicita" (faktura zmizí ze součtů, párování a upomínek;
 * zůstává v evidenci) nebo „Není duplicita" s důvodem (aspoň 5 znaků —
 * faktura se vrátí do součtů a jde spárovat). Všechno ověří databáze
 * znovu (`rozhodnout_duplicitu_faktury`: právo za celou firmu, faktura
 * téhle firmy, důvod, platby; audit). Nic se nemaže.
 */
export async function rozhodnoutDuplicitu(formData: FormData): Promise<void> {
  const rozsah = String(formData.get('rozsah') ?? '')
  const id = String(formData.get('id') ?? '')
  const rozhodnuti = String(formData.get('rozhodnuti') ?? '')
  const vysvetleni = String(formData.get('vysvetleni') ?? '').trim().slice(0, 500)
  const p = await pripravit(TENANT_SCOPE_SEGMENT, 'faktury.manage')
  const zpet = `/${rozsah}/finance/faktury/duplicity`
  const chyba = (text: string): never => redirect(`${zpet}?chyba=${encodeURIComponent(text)}`)

  if (!VZOR_UUID.test(id)) chyba('Faktura se nenašla.')
  if (rozhodnuti !== 'je' && rozhodnuti !== 'neni') chyba('Vyberte „Je duplicita", nebo „Není duplicita".')
  if (rozhodnuti === 'neni' && vysvetleni.length < 5) {
    chyba('Napište, proč faktura duplicitou není (aspoň 5 znaků) — např. „jiná dodávka, stejné číslo od dodavatele".')
  }

  const { data, error } = await p.supabase.rpc('rozhodnout_duplicitu_faktury', {
    p_tenant: p.tenantId, p_faktura: id, p_rozhodnuti: rozhodnuti, p_vysvetleni: vysvetleni || null,
  })
  revalidatePath(`/${rozsah}/finance/faktury`)
  if (error) chyba(hlaskaProLidi(error, 'Rozhodnutí se nepodařilo uložit — zkuste to znovu.'))
  const stav = typeof data === 'string' ? data : ''
  redirect(`${zpet}?rozhodnuto=${rozhodnuti}${stav ? `&stav=${encodeURIComponent(stav)}` : ''}`)
}
