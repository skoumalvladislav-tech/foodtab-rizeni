/**
 * Cesty banky od kliknutí po zápis: serverové akce stránky Banka, návraty
 * z banky, webhook Salt Edge a synchronizace — SKUTEČNÝ kód appky,
 * podstrčená je jen databáze, odpovědi bank a přesměrování.
 *
 * Proč (Finance Fáze 0, krok 4, kontrola 3. 12. 2026): kontroly, které
 * čtou text zdrojáku, prošly i nad rozbitým kódem — číslo účtu Fio
 * z formuláře místo z ověřeného tokenu, webhook bez podpisu, cizí `state`,
 * synchronizace, která oživila odpojené připojení. Tady se měří, co se
 * opravdu zapsalo a kam člověk odešel.
 */
import { createCipheriv, createHmac, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'
import { createRequire, registerHooks } from 'node:module'
import { readdirSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const KOREN = new URL('..', import.meta.url)
const potreba = createRequire(import.meta.url)

let chyb = 0
const ok = (nazev, plati, namereno = '') => {
  if (!plati) chyb++
  console.log(`${plati ? 'OK   ' : 'CHYBA'} ${nazev}${namereno === '' ? '' : ` — naměřeno: ${namereno}`}`)
}
/** Výjimka v jedné kontrole nesmí schovat další. */
const zkus = async (nazev, telo) => {
  try {
    await telo()
  } catch (e) {
    ok(nazev, false, `výjimka ${e instanceof Error ? e.message : String(e)}`)
  }
}

// ---------------------------------------------------------------------
// Prostředí: vygenerované klíče, žádné skutečné údaje
// ---------------------------------------------------------------------
const rsa = () => generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
const klicSaltEdge = rsa()
const klicCizi = rsa()
const ADRESA_WEBHOOKU = 'https://appka.test/api/integrace/saltedge/webhook'
Object.assign(process.env, {
  INTEGRACE_KLIC_SIFRY: randomBytes(32).toString('hex'),
  NEXT_PUBLIC_APP_URL: 'https://appka.test',
  NEXT_PUBLIC_SUPABASE_URL: 'https://databaze.test',
  SUPABASE_SERVICE_ROLE_KEY: 'zkusebni',
  KB_ADAA_PROSTREDI: 'sandbox',
  KB_ADAA_SOFTWARE_STATEMENT: 'zkusebni',
  KB_ADAA_API_KEY_OAUTH: 'zkusebni',
  KB_ADAA_API_KEY_DATA: 'zkusebni',
  SALTEDGE_WEBHOOK_URL: ADRESA_WEBHOOKU,
  SALTEDGE_WEBHOOK_PUBLIC_KEY: klicSaltEdge.publicKey,
  SALTEDGE_APP_ID: 'zkusebni',
  SALTEDGE_SECRET: 'zkusebni',
  ENABLEBANKING_APPLICATION_ID: 'zkusebni',
  ENABLEBANKING_PRIVATE_KEY: rsa().privateKey,
})

/** Podstrčený modul jako adresa (apostrof se kóduje taky — adresa se vkládá do uvozovek přeloženého souboru). */
const modul = (text) => `data:text/javascript,${encodeURIComponent(text).replace(/'/g, '%27')}`
const PODSTRCENE = {
  'server-only': modul(''),
  '@/lib/supabase/server': modul('export const getServerSupabase = async () => globalThis.__prihlaseny'),
  '@supabase/supabase-js': modul('export const createClient = () => globalThis.__sluzba'),
  '@/lib/authz': modul("export const TENANT_SCOPE_SEGMENT = 'firma'"),
  '@/lib/firma': modul("export const getCurrentTenantId = async () => globalThis.__firma; export const zkusPristup = async () => ({ stav: 'ok' })"),
  'next/cache': modul('export const revalidatePath = () => {}'),
  'next/headers': modul('export const headers = async () => new Headers()'),
  // redirect v Next ukončí akci výjimkou — stejně i tady, s adresou.
  'next/navigation': modul("export const redirect = (adresa) => { throw Object.assign(new Error('REDIRECT'), { adresa }) }"),
  'next/server': pathToFileURL(potreba.resolve('next/server')).href,
}
registerHooks({
  resolve(co, kontext, dal) {
    if (PODSTRCENE[co]) return { url: PODSTRCENE[co], shortCircuit: true }
    if (co.startsWith('@/')) return { url: new URL(`${co.slice(2)}.ts`, KOREN).href, shortCircuit: true }
    if (co.startsWith('.') && !/\.(ts|mjs|js|json)$/.test(co) && kontext.parentURL?.endsWith('.ts')) return dal(`${co}.ts`, kontext)
    return dal(co, kontext)
  },
})

// ---------------------------------------------------------------------
// Databáze v paměti: kdo co zapsal
// ---------------------------------------------------------------------
const FIRMA = '10000000-0000-4000-8000-000000000001'
const MAJITELKA = '20000000-0000-4000-8000-000000000001'
const SPRAVCE = '20000000-0000-4000-8000-000000000002'
const POBOCKA = '30000000-0000-4000-8000-000000000001'
const UCET = '40000000-0000-4000-8000-000000000001'
const PRIPOJENI = '50000000-0000-4000-8000-000000000001'

let db
const vychozi = (zmeny = {}) => {
  db = {
    uzivatel: MAJITELKA,
    smiSpravovat: true,
    tabulky: {
      platebni_ucty: [{ id: UCET, tenant_id: FIRMA, branch_id: POBOCKA, nazev: 'Běžný účet' }],
      integrace_pripojeni: [],
      integrace_tajemstvi: [],
      synchronizace_behy: [],
      bankovni_zustatky: [],
    },
    zapisy: [],
    volani: [],
    poradi: 0,
    ...zmeny,
  }
}
const pripojeni = (zmeny = {}) => ({
  id: PRIPOJENI, tenant_id: FIRMA, oblast: 'banka', poskytovatel: 'fio', stav: 'pripojeno', odpojeno_kdy: null,
  platebni_ucet_id: UCET, externi_ucet: {}, posledni_chyba: null, posledni_sync_kdy: null, interval_synchronizace_minut: null, ...zmeny,
})
const radek = () => db.tabulky.integrace_pripojeni[0]
/** Zápisy do připojení a do přístupů k bance (zůstatky a běhy se nepočítají). */
const zapisyPripojeni = () => db.zapisy.filter((z) => z.tabulka === 'integrace_pripojeni')

const hodnota = (r, sloupec) => {
  const [klic, vnitrni] = sloupec.split('->>')
  return vnitrni ? (r[klic]?.[vnitrni] ?? null) : (r[klic] ?? null)
}
function dotaz(kdo, tabulka) {
  const filtry = []
  let akce = { druh: 'cteni' }
  let zapis = null
  const provest = () => {
    const radky = (db.tabulky[tabulka] ??= [])
    if (akce.druh === 'vlozit') {
      const novy = { id: `60000000-0000-4000-8000-${String(++db.poradi).padStart(12, '0')}`, odpojeno_kdy: null, zahajeno_kdy: new Date().toISOString(), ...akce.data }
      radky.push(novy)
      db.zapisy.push({ kdo, tabulka, druh: 'vlozit', data: akce.data })
      return [novy]
    }
    const nalezene = radky.filter((r) => filtry.every((f) => f(r)))
    if (akce.druh === 'zmenit') {
      for (const r of nalezene) Object.assign(r, akce.data)
      if (!zapis) db.zapisy.push((zapis = { kdo, tabulka, druh: 'zmenit', data: akce.data, pocet: nalezene.length }))
    }
    return nalezene.map((r) => structuredClone(r))
  }
  const d = {
    select: () => d,
    insert: (data) => ((akce = { druh: 'vlozit', data }), d),
    update: (data) => ((akce = { druh: 'zmenit', data }), d),
    eq: (s, v) => (filtry.push((r) => hodnota(r, s) === v), d),
    neq: (s, v) => (filtry.push((r) => hodnota(r, s) !== v), d),
    is: (s, v) => (filtry.push((r) => hodnota(r, s) === v), d),
    not: (s, _op, v) => (filtry.push((r) => hodnota(r, s) !== v), d),
    order: () => d,
    limit: () => d,
    single: async () => ({ data: provest()[0] ?? null, error: null }),
    maybeSingle: async () => ({ data: provest()[0] ?? null, error: null }),
    then: (splneno, zamitnuto) => Promise.resolve({ data: provest(), error: null }).then(splneno, zamitnuto),
  }
  return d
}
function klient(kdo) {
  return {
    auth: { getUser: async () => ({ data: { user: db.uzivatel ? { id: db.uzivatel } : null } }) },
    from: (tabulka) => dotaz(kdo, tabulka),
    rpc: async (funkce, p) => {
      db.volani.push({ kdo, funkce, p })
      if (funkce === 'integrace_overit_spravu') return { data: db.smiSpravovat ? FIRMA : null, error: null }
      if (funkce === 'smi_udelit_schvalovani') return { data: db.uzivatel === MAJITELKA, error: null }
      if (funkce === 'banka_uloz_tajemstvi') {
        db.tabulky.integrace_tajemstvi = [{ pripojeni_id: p.p_pripojeni, tenant_id: p.p_tenant, sifra: p.p_sifra }]
        return { data: null, error: null }
      }
      if (funkce === 'importovat_vypis') return { data: [{ davka_id: 'davka', pocet_novych: 0 }], error: null }
      return { data: 'pripojeno', error: null }
    },
  }
}
globalThis.__prihlaseny = klient('prihlaseny')
globalThis.__sluzba = klient('sluzba')
globalThis.__firma = FIRMA
const rpc = (funkce) => db.volani.filter((v) => v.funkce === funkce)

// ---------------------------------------------------------------------
// Odpovědi bank
// ---------------------------------------------------------------------
let sit = []
let odpovedi = () => null
globalThis.fetch = async (adresa, init) => {
  const url = String(adresa)
  sit.push({ url, telo: typeof init?.body === 'string' ? init.body : null })
  const telo = odpovedi(url, init)
  if (telo === null || telo === undefined) throw new Error(`Nečekaný dotaz do sítě: ${url}`)
  return telo instanceof Response ? telo : new Response(JSON.stringify(telo), { status: 200, headers: { 'content-type': 'application/json' } })
}
const vypisFio = { accountStatement: { info: { accountId: '2400111222', bankId: '2010', currency: 'EUR', closingBalance: 10 }, transactionList: { transaction: [] } } }

/** Akce skončí přesměrováním; vrací adresu. */
const spustit = async (akce, formular) => {
  const data = new FormData()
  for (const [k, v] of Object.entries(formular)) data.set(k, v)
  try {
    await akce(data)
  } catch (e) {
    if (e?.adresa) return String(e.adresa)
    throw e
  }
  return 'BEZ PŘESMĚROVÁNÍ'
}
const hlaska = (adresa) => new URL(adresa, 'https://appka.test').searchParams.get('chyba') ?? ''
const naBanku = (adresa) => adresa.startsWith('/firma/finance/integrace/banka')

const nacti = (cesta) => import(new URL(cesta, KOREN).href)
const akce = await nacti('app/%5Brozsah%5D/finance/integrace/banka/akce.ts')
const klice = await nacti('lib/integrace-klice.ts')
const stavKb = await nacti('lib/kb-adaa-stav.ts')
const ucty = await nacti('lib/finance-ucty-pobocek.ts')
const webhook = await nacti('app/api/integrace/saltedge/webhook/route.ts')
const registraceKb = await nacti('app/api/integrace/kb/registrace/route.ts')
const navratKb = await nacti('app/api/integrace/kb/vratit/route.ts')
const navratEb = await nacti('app/api/integrace/enablebanking/vratit/route.ts')
const syncFio = await nacti('lib/integrace-fio-sync.ts')
const syncKb = await nacti('lib/kb-adaa-sync.ts')
const syncSaltEdge = await nacti('lib/integrace-saltedge-sync.ts')
const saltEdge = await nacti('lib/integrace-saltedge.ts')

const SPRAVNA_VOLBA = ucty.volbaUctu({ id: UCET, nazev: 'Běžný účet', branch_id: POBOCKA }, [{ id: POBOCKA, name: 'Bernard Bar', active: true }]).hodnota
const JAKO_FIREMNI = ucty.volbaUctu({ id: UCET, nazev: 'Běžný účet', branch_id: null }, []).hodnota

// ---------------------------------------------------------------------
// 1. Fio: číslo účtu, měnu a token určuje ověřený token, ne formulář
// ---------------------------------------------------------------------
await zkus('Fio: akce připojení doběhne', async () => {
  vychozi()
  sit = []
  odpovedi = () => vypisFio
  const kam = await spustit(akce.pripojitFioUcet, {
    rozsah: 'firma', platebni_ucet_id: SPRAVNA_VOLBA, token: 'overeny-token',
    // Podstrčené údaje z formuláře se nesmí nikam dostat.
    cislo_uctu: '9999999999', cisloUctu: '9999999999', kod_banky: '0100', kodBanky: '0100', mena: 'CZK', token_ulozit: 'jiny-token',
  })
  const v = rpc('banka_dokoncit_fio')[0]
  ok('Fio: číslo účtu, kód banky a měnu pošle server z ověřeného výpisu banky, ne z formuláře',
    v?.p.p_cislo_uctu === '2400111222' && v?.p.p_kod_banky === '2010' && v?.p.p_mena === 'EUR', JSON.stringify([v?.p.p_cislo_uctu, v?.p.p_kod_banky, v?.p.p_mena]))
  ok('Fio: uloží se přesně ten token, který banka ověřila, a nic dalšího',
    JSON.stringify(klice.rozsifrovat(v?.p.p_sifra ?? '')) === JSON.stringify({ token: 'overeny-token' }) && sit[0]?.url.includes('/overeny-token/'))
  ok('Fio: dokončení volá služba za přihlášeného, připojení se zakládá čekající a s prázdnou bankovní stranou',
    v?.kdo === 'sluzba' && v?.p.p_kdo === MAJITELKA && naBanku(kam) && hlaska(kam) === ''
      && zapisyPripojeni().length === 1 && zapisyPripojeni()[0].data.stav === 'pripojuje_se' && JSON.stringify(zapisyPripojeni()[0].data.externi_ucet) === '{}',
    `${kam} ${JSON.stringify(zapisyPripojeni().map((z) => z.druh))}`)
})

// ---------------------------------------------------------------------
// 2. Platební účet se mezitím přesunul → banka se nepřipojí
// ---------------------------------------------------------------------
for (const [jmeno, funkce, formular] of [
  ['Fio', 'pripojitFioUcet', { token: 'overeny-token' }],
  ['Enable Banking', 'zahajitPripojeniEnableBanking', { aspsp_nazev: 'Zkušební banka' }],
  ['Komerční banka', 'zahajitPripojeniKb', {}],
]) {
  await zkus(`${jmeno}: akce s přesunutým účtem doběhne`, async () => {
    vychozi()
    sit = []
    odpovedi = (url) => (url.includes('fio') ? vypisFio : { url: 'https://banka.test/souhlas' })
    const kam = await spustit(akce[funkce], { rozsah: 'firma', platebni_ucet_id: JAKO_FIREMNI, ...formular })
    ok(`${jmeno}: účet, který člověk viděl jako firemní a mezitím patří pobočce, banku nepřipojí — připojení se odpojí celé a nic bankovního se nezapíše`,
      naBanku(kam) && hlaska(kam) === ucty.UCET_SE_PRESUNUL
        && radek()?.stav === 'odpojeno' && Boolean(radek()?.odpojeno_kdy)
        && db.volani.length === 0 && db.zapisy.every((z) => z.kdo === 'prihlaseny') && sit.every((s) => s.url.includes('fio')),
      `${hlaska(kam) || kam} | ${radek()?.stav} | rpc ${db.volani.length}`)
  })
}
await zkus('rozdělané připojení KB s přesunutým účtem doběhne', async () => {
  vychozi()
  db.tabulky.integrace_pripojeni = [pripojeni({ poskytovatel: 'kb_adaa', stav: 'pripojuje_se' })]
  const kam = await spustit(akce.zahajitPripojeniKb, { rozsah: 'firma', platebni_ucet_id: JAKO_FIREMNI })
  ok('Komerční banka: rozdělané připojení z dřívějška se s přesunutým účtem nedokončí a zůstane čekat',
    hlaska(kam) === ucty.UCET_SE_PRESUNUL && radek().stav === 'pripojuje_se' && radek().odpojeno_kdy === null && db.zapisy.length === 0, `${kam} ${radek().stav}`)
})
for (const [jmeno, hodnotaPole] of [['bez pobočky (starý formulář)', UCET], ['prázdná', ''], ['jen pobočka', `::${POBOCKA}`]]) {
  await zkus(`volba účtu ${jmeno}: akce doběhne`, async () => {
    vychozi()
    sit = []
    odpovedi = () => vypisFio
    const kam = await spustit(akce.pripojitFioUcet, { rozsah: 'firma', platebni_ucet_id: hodnotaPole, token: 'overeny-token' })
    ok(`volba účtu ${jmeno}: nic se nezaloží ani nezavolá`, hlaska(kam).startsWith('Vyberte platební účet') && db.zapisy.length === 0 && sit.length === 0, hlaska(kam))
  })
}
{
  // Salt Edge se nenabízí (SALTEDGE_V1_UKONCENO), akci spustit nejde — aspoň že každá větev, která připojení zakládá, se na přesun ptá.
  const zdroj = readFileSync(new URL('app/%5Brozsah%5D/finance/integrace/banka/akce.ts', KOREN), 'utf8').replace(/\r\n/g, '\n')
  const zalozeni = zdroj.split('.insert({\n').slice(1).filter((c) => /^\s*tenant_id: tenantId,\n\s*oblast: 'banka'/.test(c))
  ok('stránka Banka: po každém založení připojení (Fio, Enable Banking, Salt Edge, Komerční banka) se server zeptá, jestli účet zůstal na pobočce',
    zalozeni.length === 4 && zalozeni.every((c) => c.includes('if (!(await ucetZustalNaPobocce(supabase, tenantId, vybrany))) {')), zalozeni.length)
}

// ---------------------------------------------------------------------
// 3. Enable Banking: podepsaný state, odmítnutý pokus do banky nepošle
// ---------------------------------------------------------------------
await zkus('Enable Banking: zahájení doběhne', async () => {
  vychozi()
  sit = []
  odpovedi = () => ({ url: 'https://banka.test/souhlas' })
  const kam = await spustit(akce.zahajitPripojeniEnableBanking, { rozsah: 'firma', platebni_ucet_id: SPRAVNA_VOLBA, aspsp_nazev: 'Zkušební banka' })
  const telo = JSON.parse(sit.find((s) => s.url.endsWith('/auth'))?.telo ?? '{}')
  const s = stavKb.precistStavKb(telo.state ?? null)
  ok('Enable Banking: do banky jde podepsaný state s id připojení, rozsahem a pokusem, který zapsala služba',
    kam === 'https://banka.test/souhlas' && s?.p === radek().id && s?.r === 'firma' && s?.f === 'enablebanking'
      && Boolean(s?.k) && s?.k === radek().externi_ucet.pokus && radek().externi_ucet.zahajil === MAJITELKA
      && zapisyPripojeni().at(-1).kdo === 'sluzba',
    JSON.stringify(s))
})
for (const [jmeno, funkce, formular] of [
  ['Enable Banking', 'zahajitPripojeniEnableBanking', { platebni_ucet_id: SPRAVNA_VOLBA, aspsp_nazev: 'Zkušební banka' }],
  ['Komerční banka', 'zahajitPripojeniKb', { platebni_ucet_id: SPRAVNA_VOLBA }],
]) {
  await zkus(`${jmeno}: odmítnuté zahájení doběhne`, async () => {
    vychozi({ smiSpravovat: false })
    sit = []
    odpovedi = () => ({ url: 'https://banka.test/souhlas' })
    const kam = await spustit(akce[funkce], { rozsah: 'firma', ...formular })
    ok(`${jmeno}: když server pokus nezapíše, člověk zůstane na stránce Banka s důvodem a do banky neodejde`,
      naBanku(kam) && hlaska(kam).includes('oprávnění') && sit.length === 0 && rpc('banka_uloz_tajemstvi').length === 0, kam)
  })
}

// ---------------------------------------------------------------------
// 4. Obnova souhlasu KB: fungující připojení dál stahuje
// ---------------------------------------------------------------------
const tajemstvi = (udaje) => [{ pripojeni_id: PRIPOJENI, tenant_id: FIRMA, sifra: klice.zasifrovat(udaje).sifra }]
const ucetKb = { prostredi: 'sandbox', client_id: 'klient', navrat_uri: 'https://appka.test/api/integrace/kb/vratit', account_id: 'ucet-1', iban: 'CZ01', mena: 'CZK', ucty: [{ account_id: 'ucet-1', iban: 'CZ01', mena: 'CZK', nazev: 'Účet' }] }
await zkus('obnova souhlasu KB doběhne', async () => {
  vychozi()
  db.tabulky.integrace_pripojeni = [pripojeni({ poskytovatel: 'kb_adaa', externi_ucet: ucetKb })]
  db.tabulky.integrace_tajemstvi = tajemstvi({ client_id: 'klient', client_secret: 'tajne', refresh_token: 'obnova' })
  const kam = await spustit(akce.obnovitSouhlasKb, { rozsah: 'firma', id: PRIPOJENI })
  ok('obnova souhlasu KB: rozjetá obnova nechá fungující připojení „připojeno" (dál se stahuje) a jen zapíše pokus',
    !naBanku(kam) && radek().stav === 'pripojeno' && Boolean(radek().externi_ucet.pokus) && radek().externi_ucet.account_id === 'ucet-1', `${radek().stav}`)
  ok('obnova souhlasu KB: state nese pokus, který zapsala služba',
    stavKb.precistStavKb(new URL(kam, 'https://appka.test').searchParams.get('state'))?.k === radek().externi_ucet.pokus)
})
await zkus('odmítnutá obnova souhlasu KB doběhne', async () => {
  vychozi()
  db.tabulky.integrace_pripojeni = [pripojeni({ poskytovatel: 'kb_adaa', externi_ucet: ucetKb })]
  db.tabulky.integrace_tajemstvi = tajemstvi({ client_id: 'klient', client_secret: 'tajne', refresh_token: 'obnova' })
  // Přístup k bance se ještě přečte, pokus už server nezapíše (právo mezitím zmizelo).
  const puvodni = globalThis.__prihlaseny.rpc
  let poradi = 0
  globalThis.__prihlaseny.rpc = async (f, p) => (f === 'integrace_overit_spravu' && ++poradi > 1 ? { data: null, error: null } : puvodni(f, p))
  try {
    const kam = await spustit(akce.obnovitSouhlasKb, { rozsah: 'firma', id: PRIPOJENI })
    ok('obnova souhlasu KB: když server pokus nezapíše, člověk zůstane na stránce Banka s důvodem a do banky neodejde',
      poradi === 2 && naBanku(kam) && hlaska(kam).includes('oprávnění') && db.zapisy.length === 0, `${poradi} ${kam}`)
  } finally {
    globalThis.__prihlaseny.rpc = puvodni
  }
})

// ---------------------------------------------------------------------
// 5. Podepsaný state: platný projde, cokoli jiného ne
// ---------------------------------------------------------------------
await zkus('state: kontroly doběhnou', async () => {
  for (const faze of ['registrace', 'souhlas', 'enablebanking']) {
    const s = stavKb.precistStavKb(stavKb.vytvoritStavKb(PRIPOJENI, 'firma', faze, 'pokus-1'))
    ok(`state (${faze}): platný vrátí připojení, rozsah, fázi a pokus`, s?.p === PRIPOJENI && s?.r === 'firma' && s?.f === faze && s?.k === 'pokus-1')
  }
  const platny = stavKb.vytvoritStavKb(PRIPOJENI, 'firma', 'souhlas', 'pokus-1')
  const [obsah, podpis] = platny.split('.')
  const obsahS = (zmena) => Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(obsah, 'base64url').toString('utf8')), ...zmena })).toString('base64url')
  const jinyObsah = obsahS({ p: UCET })
  ok('state: změněné připojení pod původním podpisem neprojde', stavKb.precistStavKb(`${jinyObsah}.${podpis}`) === null)
  const ciziPodpis = createHmac('sha256', randomBytes(32)).update(`podpis-textu:v1:${obsah}`, 'utf8').digest('base64url')
  ok('state: podpis cizím klíčem neprojde', stavKb.precistStavKb(`${obsah}.${ciziPodpis}`) === null)
  ok('state: bez podpisu, prázdný a chybějící neprojde',
    [obsah, `${obsah}.`, '', null].every((s) => stavKb.precistStavKb(s) === null))
  // Podepsané appkou, ale prošlé nebo s fází, kterou appka nevydává.
  const prosly = obsahS({ e: Math.floor(Date.now() / 1000) - 1 })
  ok('state: prošlý neprojde, i když je podepsaný appkou', stavKb.precistStavKb(`${prosly}.${klice.podepsatText(prosly)}`) === null)
  const skutecne = Date.now
  try {
    Date.now = () => skutecne() + 31 * 60_000
    ok('state: po 31 minutách už neplatí', stavKb.precistStavKb(platny) === null)
    Date.now = () => skutecne() + 25 * 60_000
    ok('state: po 25 minutách ještě platí (přihlášení do banky chvíli trvá)', stavKb.precistStavKb(platny)?.p === PRIPOJENI)
  } finally {
    Date.now = skutecne
  }
  const neznama = obsahS({ f: 'jina' })
  ok('state: neznámá fáze neprojde', stavKb.precistStavKb(`${neznama}.${klice.podepsatText(neznama)}`) === null)
})

// ---------------------------------------------------------------------
// 6. Návraty z banky: cizí pokus nic nezapíše ani nezavolá banku
// ---------------------------------------------------------------------
const cekajici = (poskytovatel, zmeny = {}) => pripojeni({ poskytovatel, stav: 'pripojuje_se', externi_ucet: { prostredi: 'sandbox', navrat_uri: 'https://appka.test/api/integrace/kb/vratit', pokus: 'pokus-1', zahajil: MAJITELKA, rozsah: 'firma', ...zmeny } })
const NAVRATY = [
  ['registrace KB', registraceKb, 'kb_adaa', 'registrace', ''],
  ['registrace KB s nečitelnými daty', registraceKb, 'kb_adaa', 'registrace', '&salt=AAAA&encryptedData=AAAA'],
  ['souhlas KB', navratKb, 'kb_adaa', 'souhlas', '&code=kod'],
  ['souhlas KB bez kódu', navratKb, 'kb_adaa', 'souhlas', '&error=access_denied'],
  ['Enable Banking', navratEb, 'enablebanking', 'enablebanking', '&code=kod'],
]
for (const [jmeno, route, poskytovatel, faze, dalsi] of NAVRATY) {
  for (const [cim, uzivatel, pokus] of [['někdo jiný než zahajitel', SPRAVCE, 'pokus-1'], ['zahajitel se starším pokusem', MAJITELKA, 'pokus-0']]) {
    await zkus(`návrat ${jmeno}, ${cim}: doběhne`, async () => {
      vychozi({ uzivatel })
      db.tabulky.integrace_pripojeni = [cekajici(poskytovatel)]
      db.tabulky.integrace_tajemstvi = tajemstvi({ klic_sifrovani: randomBytes(32).toString('base64'), client_id: 'klient', client_secret: 'tajne' })
      sit = []
      odpovedi = () => null
      const odpoved = await route.GET(new Request(`https://appka.test/navrat?state=${encodeURIComponent(stavKb.vytvoritStavKb(PRIPOJENI, 'firma', faze, pokus))}${dalsi}`))
      ok(`návrat ${jmeno}: ${cim} nic nezapíše (ani stav „chyba"), banka se nezavolá a stránka řekne proč`,
        db.zapisy.length === 0 && sit.length === 0 && radek().stav === 'pripojuje_se' && rpc('banka_uloz_tajemstvi').length === 0
          && /pokus/.test(hlaska(odpoved.headers.get('location') ?? '/')),
        `zápisů ${db.zapisy.length}, sítí ${sit.length}, ${radek().stav}`)
    })
  }
}
await zkus('registrace KB od zahajitele doběhne', async () => {
  vychozi()
  db.tabulky.integrace_pripojeni = [cekajici('kb_adaa')]
  const klic = randomBytes(32)
  db.tabulky.integrace_tajemstvi = tajemstvi({ klic_sifrovani: klic.toString('base64') })
  const iv = randomBytes(12)
  const sifrator = createCipheriv('aes-256-gcm', klic, iv)
  const data = Buffer.concat([sifrator.update(JSON.stringify({ client_id: 'novy-klient', client_secret: 'nove-tajne' })), sifrator.final(), sifrator.getAuthTag()])
  const dotazAdresy = new URLSearchParams({ state: stavKb.vytvoritStavKb(PRIPOJENI, 'firma', 'registrace', 'pokus-1'), salt: iv.toString('base64url'), encryptedData: data.toString('base64url') })
  const odpoved = await registraceKb.GET(new Request(`https://appka.test/api/integrace/kb/registrace?${dotazAdresy}`))
  const v = rpc('banka_uloz_tajemstvi')[0]
  const kam = new URL(odpoved.headers.get('location') ?? '/', 'https://appka.test')
  ok('registrace KB od zahajitele: přístup uloží služba za něj a člověk jde dát souhlas do banky',
    v?.kdo === 'sluzba' && v?.p.p_kdo === MAJITELKA && JSON.stringify(klice.rozsifrovat(v.p.p_sifra)) === JSON.stringify({ client_id: 'novy-klient', client_secret: 'nove-tajne' })
      && kam.searchParams.get('client_id') === 'novy-klient' && stavKb.precistStavKb(kam.searchParams.get('state'))?.f === 'souhlas' && radek().externi_ucet.client_id === 'novy-klient',
    `${kam.host} ${radek().externi_ucet.client_id}`)
})

// ---------------------------------------------------------------------
// 7. Webhook Salt Edge: bez platného podpisu nula zápisů
// ---------------------------------------------------------------------
const podepsat = (telo, klic = klicSaltEdge.privateKey, adresa = ADRESA_WEBHOOKU) => createSign('RSA-SHA256').update(`${adresa}|${telo}`).sign(klic, 'base64')
const zavolatWebhook = async (telo, podpis) => webhook.POST(new Request(ADRESA_WEBHOOKU, { method: 'POST', headers: podpis === null ? {} : { signature: podpis }, body: telo }))
const callback = (data) => JSON.stringify({ data: { customer_id: FIRMA, connection_id: 'spojeni-1', ...data } })
const saltEdgeRadek = (stav) => pripojeni({ poskytovatel: 'saltedge', stav, externi_ucet: { connection_id: 'spojeni-1', account_id: 'ucet-1' } })
for (const [jmeno, podpis] of [
  ['bez podpisu', () => null],
  ['s nesmyslným podpisem', () => 'nesmysl'],
  ['s podpisem cizím klíčem', (t) => podepsat(t, klicCizi.privateKey)],
  ['s podpisem jiného těla', () => podepsat(callback({ stage: 'finish' }))],
  ['s podpisem pro jinou adresu', (t) => podepsat(t, klicSaltEdge.privateKey, 'https://jinde.test/webhook')],
]) {
  await zkus(`webhook Salt Edge ${jmeno}: doběhne`, async () => {
    vychozi()
    db.tabulky.integrace_pripojeni = [saltEdgeRadek('pripojuje_se')]
    const telo = callback({ error_message: 'podvržená chyba' })
    const odpoved = await zavolatWebhook(telo, podpis(telo))
    ok(`webhook Salt Edge ${jmeno}: 401 a žádný zápis`, odpoved.status === 401 && db.zapisy.length === 0, `${odpoved.status}, zápisů ${db.zapisy.length}`)
  })
}
await zkus('webhook Salt Edge s platným podpisem: doběhne', async () => {
  const poCallbacku = async (stav, data) => {
    vychozi()
    db.tabulky.integrace_pripojeni = [saltEdgeRadek(stav)]
    const telo = callback(data)
    const odpoved = await zavolatWebhook(telo, podepsat(telo))
    return { status: odpoved.status, stav: radek().stav, chyba: radek().posledni_chyba, ok: radek().posledni_test_ok }
  }
  const konec = await poCallbacku('pripojuje_se', { stage: 'finish' })
  ok('webhook Salt Edge s platným podpisem: dokončená obnova známého spojení = připojeno', konec.status === 200 && konec.stav === 'pripojeno' && konec.ok === true, JSON.stringify(konec))
  const ziva = await poCallbacku('pripojeno', { error_message: 'banka je dočasně nedostupná' })
  ok('webhook Salt Edge: chyba banky u fungujícího připojení zapíše jen důvod — připojení zůstane „připojeno" a dál se stahuje',
    ziva.status === 200 && ziva.stav === 'pripojeno' && ziva.chyba === 'banka je dočasně nedostupná' && ziva.ok === false, JSON.stringify(ziva))
  const cekajiciSe = await poCallbacku('pripojuje_se', { error_message: 'souhlas zamítnut' })
  ok('webhook Salt Edge: chyba banky u připojení, které se teprve připojuje, skončí stavem „chyba"', cekajiciSe.stav === 'chyba' && cekajiciSe.chyba === 'souhlas zamítnut', JSON.stringify(cekajiciSe))
})

// ---------------------------------------------------------------------
// 8. Odpojení uprostřed synchronizace: pozdní zápis nic neoživí
// ---------------------------------------------------------------------
const odpojit = () => Object.assign(radek(), { stav: 'odpojeno', odpojeno_kdy: '2026-12-03T10:00:00Z' })
const SYNCHRONIZACE = [
  ['Fio', syncFio.synchronizovatFioPripojeni, () => pripojeni(), { token: 'overeny-token' }, {
    uspech: () => vypisFio,
    chyba: () => new Response('{}', { status: 500 }),
  }],
  ['Komerční banka', syncKb.synchronizovatKbPripojeni, () => pripojeni({ poskytovatel: 'kb_adaa', externi_ucet: { ...ucetKb, historie_od: new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10) } }), { client_id: 'klient', client_secret: 'tajne', refresh_token: 'obnova' }, {
    uspech: (url) => (/token/.test(url) ? { access_token: 'pristup', refresh_token: 'obnova' } : /balances/.test(url) ? [] : { content: [], last: true, totalPages: 1, pageNumber: 0 }),
    chyba: () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
  }],
  ['Salt Edge', syncSaltEdge.synchronizovatSaltEdgePripojeni, () => saltEdgeRadek('pripojeno'), {}, {
    uspech: () => ({ data: [], meta: {} }),
    chyba: () => new Response('{}', { status: 500 }),
  }],
]
for (const [jmeno, sync, zaklad, udaje, odpovediBanky] of SYNCHRONIZACE) {
  for (const [jak, odpoved] of Object.entries(odpovediBanky)) {
    const popis = jak === 'uspech' ? 'banka odpověděla' : 'banka vrátila chybu'
    await zkus(`synchronizace ${jmeno} (${popis}): doběhne`, async () => {
      const beh = async (behem) => {
        vychozi()
        db.tabulky.integrace_pripojeni = [zaklad()]
        db.tabulky.integrace_tajemstvi = tajemstvi(udaje)
        sit = []
        odpovedi = (url) => {
          behem()
          return odpoved(url)
        }
        const vysledek = await sync(PRIPOJENI)
        return { vysledek, r: structuredClone(radek()) }
      }
      // Protizkouška: bez odpojení se zapisuje (jinak by kontrola níž měřila běh, který k zápisu vůbec nedošel).
      const bez = await beh(() => {})
      const zapsalo = zapisyPripojeni().some((z) => z.pocet === 1)
      const dotazu = sit.length
      const s = await beh(odpojit)
      // I odpojení při posledním dotazu do banky, těsně před závěrečným zápisem.
      const pozde = await beh(() => sit.length === dotazu && odpojit())
      ok(`synchronizace ${jmeno}, ${popis}: připojení odpojené během stahování zůstane odpojené a pozdní zápis do něj nic nezapíše`,
        zapsalo && dotazu > 0 && [s.r, pozde.r].every((r) => r.stav === 'odpojeno' && r.odpojeno_kdy === '2026-12-03T10:00:00Z' && r.posledni_chyba === null && r.posledni_sync_kdy === null),
        `bez odpojení ${bez.vysledek.stav}/${bez.r.stav}, při prvním dotazu ${s.r.stav}, při posledním (${dotazu}.) ${pozde.r.stav}`)
    })
  }
}

const NAVRATY_S_CHYBOU = [
  ['návrat Enable Banking', 'enablebanking', () => navratEb.GET(new Request(`https://appka.test/navrat?code=kod&state=${encodeURIComponent(stavKb.vytvoritStavKb(PRIPOJENI, 'firma', 'enablebanking', 'pokus-1'))}`))],
  ['návrat souhlasu KB', 'kb_adaa', () => navratKb.GET(new Request(`https://appka.test/navrat?code=kod&state=${encodeURIComponent(stavKb.vytvoritStavKb(PRIPOJENI, 'firma', 'souhlas', 'pokus-1'))}`))],
]
for (const [jmeno, poskytovatel, beh] of NAVRATY_S_CHYBOU) {
  await zkus(`${jmeno} s chybou banky: doběhne`, async () => {
    const zmerit = async (behem) => {
      vychozi()
      db.tabulky.integrace_pripojeni = [cekajici(poskytovatel)]
      db.tabulky.integrace_tajemstvi = tajemstvi({ client_id: 'klient', client_secret: 'tajne' })
      sit = []
      odpovedi = () => {
        behem()
        return new Response('{}', { status: 500 })
      }
      await beh()
      return structuredClone(radek())
    }
    const bez = await zmerit(() => {})
    const s = await zmerit(odpojit)
    ok(`${jmeno}, banka vrátila chybu: připojení odpojené mezitím zůstane odpojené, jinak skončí stavem „chyba"`,
      bez.stav === 'chyba' && sit.length > 0 && s.stav === 'odpojeno' && s.posledni_chyba === null, `${bez.stav}/${s.stav}`)
  })
}
{
  // Celá třída: každá změna připojení v cestách banky se buď ptá na odpojení, nebo sama odpojuje.
  const soubory = ['app', 'lib'].flatMap((k) => readdirSync(new URL(k, KOREN), { recursive: true }).map((f) => `${k}/${String(f).replace(/\\/g, '/')}`))
    .filter((f) => /\.tsx?$/.test(f) && /\/(banka|kb|saltedge|enablebanking)\/|integrace-(fio|saltedge|enablebanking)|kb-adaa/.test(f))
  /** Index za závorkou, která zavírá tu na `od` (řetězce závorky nemění — v zápisech jsou vždy v páru). */
  const zaZavorkou = (t, od) => {
    let hloubka = 0
    for (let i = od; i < t.length; i++) {
      if (t[i] === '(') hloubka++
      if (t[i] === ')' && --hloubka === 0) return i + 1
    }
    return t.length
  }
  const zmeny = soubory.flatMap((f) => {
    const t = readFileSync(new URL(encodeURI(f).replace(/\[/g, '%5B').replace(/\]/g, '%5D'), KOREN), 'utf8')
    return [...t.matchAll(/\.from\('integrace_pripojeni'\)\s*\.update(?=\()/g)].map((m) => {
      const zacatek = m.index + m[0].length
      let konec = zaZavorkou(t, zacatek)
      const udaje = t.slice(zacatek, konec)
      const retez = konec
      for (let dalsi; (dalsi = /^\s*\.\w+(?=\()/.exec(t.slice(konec))); ) konec = zaZavorkou(t, konec + dalsi[0].length)
      return { f, radekSouboru: t.slice(0, m.index).split('\n').length, dobre: t.slice(retez, konec).includes(".is('odpojeno_kdy', null)") || udaje.includes('odpojeno_kdy:') }
    })
  })
  const spatne = zmeny.filter((z) => !z.dobre).map((z) => `${z.f}:${z.radekSouboru}`)
  ok('cesty banky: každá změna připojení platí jen pro neodpojené, nebo sama odpojuje (stav i čas)',
    spatne.length === 0 && zmeny.length >= 20 && new Set(zmeny.map((z) => z.f)).size >= 7, `${zmeny.length} změn v ${new Set(zmeny.map((z) => z.f)).size} souborech; bez podmínky: ${spatne.join(', ') || 'žádná'}`)
}

// ---------------------------------------------------------------------
// 9. Salt Edge: IBAN účtu ze seznamu banky
// ---------------------------------------------------------------------
await zkus('účty Salt Edge: doběhne', async () => {
  odpovedi = () => ({ data: [
    { id: 'ucet-1', name: 'Běžný', currency_code: 'CZK', balance: 1, extra: { iban: 'cz65 0800 0000 1920 0014 5399' } },
    { id: 'ucet-2', name: 'Bez IBAN', currency_code: 'EUR', balance: 1 },
    { id: 'ucet-3', name: 'Prázdný IBAN', currency_code: 'EUR', balance: 1, extra: { iban: '  ' } },
  ] })
  const vysledek = await saltEdge.nactiUctySaltEdge('spojeni-1')
  ok('účty Salt Edge: IBAN z banky se vezme bez mezer a velkými písmeny (podle něj databáze pozná tentýž účet u jiného poskytovatele), chybějící je prázdný',
    vysledek.stav === 'ok' && JSON.stringify(vysledek.ucty.map((u) => u.iban)) === JSON.stringify(['CZ6508000000192000145399', null, null]), JSON.stringify(vysledek.ucty?.map((u) => u.iban)))
})

// ---------------------------------------------------------------------
// 10. Stránka Banka: co člověk vidí
// ---------------------------------------------------------------------
await zkus('vykreslení Komerční banky doběhne', async () => {
  const { nactiModul } = await import('./vykreslit.mjs')
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { DetailKb, KartaKb } = await nactiModul('app/%5Brozsah%5D/finance/integrace/banka/kb.tsx', [
    ['next/link', modul("export default 'a'")],
    ['./akce', modul("export const obnovitSouhlasKb = '/obnovit', vybratUcetKb = '/vybrat', zahajitPripojeniKb = '/zahajit'")],
  ])
  const uctyKb = (n) => Array.from({ length: n }, (_, i) => ({ account_id: `ucet-${i + 1}`, iban: `CZ0${i + 1}`, mena: 'CZK', nazev: `Účet ${i + 1}` }))
  const detail = (externi, smiPsat = true) => renderToStaticMarkup(createElement(DetailKb, {
    rozsah: 'firma', nazevPlatebnihoUctu: 'Běžný účet — Bernard Bar', volbaPlatebnihoUctu: SPRAVNA_VOLBA, smiPsat,
    prostrediServeru: 'sandbox', dnesIso: '2026-12-03', zaMesicIso: '2027-01-03',
    pripojeni: { id: PRIPOJENI, stav: 'vyzaduje_pozornost', platebni_ucet_id: UCET, externi_ucet: { client_id: 'klient', prostredi: 'sandbox', ...externi } },
  }))
  const voleb = (html) => (/action="\/vybrat"/.test(html) ? (html.match(/<option/g) ?? []).length : 0)
  const jeden = detail({ ucty: uctyKb(1) })
  ok('stránka Banka, KB: i jediný účet ze souhlasu jde potvrdit ručně (appka ho sama nevybrala)',
    voleb(jeden) === 1 && jeden.includes('value="ucet-1"') && jeden.includes('V KB byl vybrán jeden účet') && jeden.includes('Běžný účet — Bernard Bar'), `voleb ${voleb(jeden)}`)
  const pocty = [detail({ ucty: uctyKb(2) }), detail({ ucty: uctyKb(1), account_id: 'ucet-1' }), detail({ ucty: [] }), detail({ ucty: uctyKb(1) }, false)].map(voleb)
  ok('stránka Banka, KB: víc účtů = výběr; vybraný účet, žádný účet ze souhlasu nebo bez práva = bez výběru', JSON.stringify(pocty) === '[2,0,0,0]', pocty.join(','))

  const karta = renderToStaticMarkup(createElement(KartaKb, {
    rozsah: 'firma', prostredi: 'sandbox', smiPsat: true, dnesIso: '2026-12-03',
    volneUcty: [null, POBOCKA].map((branch_id) => ucty.volbaUctu({ id: UCET, nazev: 'Běžný účet', branch_id }, [{ id: POBOCKA, name: 'Bernard Bar', active: true }])),
  }))
  ok('stránka Banka, KB: nabídka platebních účtů říká, kam účet patří',
    karta.includes('Běžný účet — Firemní účet (bez pobočky)') && karta.includes('Běžný účet — Bernard Bar') && karta.includes(`value="${SPRAVNA_VOLBA}"`))
  const stranka = readFileSync(new URL('app/%5Brozsah%5D/finance/integrace/banka/page.tsx', KOREN), 'utf8')
  const vybery = [...stranka.matchAll(/<select name="platebni_ucet_id"[\s\S]*?<\/select>/g)].map((m) => m[0])
  ok('stránka Banka: ve všech třech nabídkách platebních účtů (Fio, Salt Edge, Enable Banking) je popis i s pobočkou a hodnota z volbaUctu',
    vybery.length === 3 && vybery.every((v) => /volneUcty\.map\(\(u\) => /.test(v) && /value=\{u\.hodnota\}/.test(v) && /\{u\.popis\}/.test(v)), vybery.length)
})

console.log(chyb === 0 ? '\nVŠECHNO PROŠLO' : `\nSELHALO: ${chyb}`)
process.exit(chyb === 0 ? 0 : 1)
