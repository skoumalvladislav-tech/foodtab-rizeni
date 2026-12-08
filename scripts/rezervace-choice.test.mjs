#!/usr/bin/env node
/**
 * Choice (choiceqr.com) — napojení rezervací bez sítě a bez databáze.
 *
 * Pusť `node scripts/rezervace-choice.test.mjs`.
 *
 * Databázovou půlku (fronta dotazů, úloha v plánovači, zápis přes
 * `rezervace_importovat_zdroj`, „připojeno“ jen s testem) hlídá
 * supabase/tests/krok105_scenar.sql. Tady:
 *
 *   1. adresa podniku a odkaz na připojení (jen *.choiceqr.com),
 *   2. pokus o připojení (customAttribute): podpis svázaný s firmou,
 *      pobočkou a přihlášeným, platnost, přesný tvar,
 *   3. volání Choice podle dokumentace (podstrčený fetch): výměna kódu,
 *      seznam rezervací, 401/429/5xx, nečekaná odpověď,
 *   4. převod rezervace: stavy, čas JEN S PÁSMEM (bez pásma → nezapsat
 *      a ohlásit), prostor, poznámka, záloha bez částky,
 *   5. průchod: stránkování, kurzor, rozestup 5 s, 429 = konec,
 *   6. server (lib/rezervace-choice-sync.ts) se SKUTEČNÝM kódem
 *      a podstrčenou databází: fronta před každým dotazem i mezi
 *      pobočkami, „připojeno“ jen po úspěšném testu, token nikde v logu,
 *   6a. souběh ve virtuálním čase (plánovač událostí, skutečný server):
 *      tlačítka vedle běžící úlohy téže i jiné firmy, callback během
 *      prvního načtení téže firmy, třetí tlačítko vedle dvou běhů,
 *      souběžné kliky jedné i mnoha firem (migrace 20261102100000),
 *   7. callback (/api/rezervace/choice/callback) se skutečným kódem:
 *      cizí uživatel, prošlý a opakovaný odkaz, bez práva, chyba výměny,
 *      čistá adresa po návratu,
 *   8. do Choice se nezapisuje (žádné PUT, confirm, cancel),
 *   11. stoly (4. 11. 2026): `locationPoints` → „Patro: S1–S12“ podle
 *      seznamu míst, seznam nejvýš jednou za běh a přes frontu, výpadek
 *      seznamu nezastaví rezervace a stoly nechá z minula, číslo `num`,
 *      důvod zrušení.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {
  ADRESA_TESTU,
  API_CHOICE,
  CASOVY_LIMIT_MIST_MS,
  CASOVY_LIMIT_MS,
  NEJDELE_MAPA_MS,
  MAX_JMENO_OBLASTI,
  MAX_JMENO_STOLU,
  MAX_MISTO,
  MAX_OBLASTI,
  NA_STRANKU,
  NEJMENE_NA_PRIPOJENI_MS,
  OKNO_DOPREDU_MS,
  OKNO_ZPET_MS,
  OPAKOVAT_TEST_PO_MS,
  PLATNOST_POKUSU_S,
  VETA_OPAKOVANI,
  ROZESTUP_DOTAZU_MS,
  STAVY_CHOICE,
  UKAZEK_DELKY,
  adresaMistOblasti,
  adresaOblasti,
  adresaSeznamu,
  casZChoice,
  chybaBehu,
  cisloZChoice,
  kazdychHodin,
  mapaMist,
  mistoZChoice,
  nacistMapuMist,
  nastaveniChoice,
  oblastiZOdpovedi,
  odkazPripojeni,
  otiskPokusu,
  overitPokus,
  poradiSynchronizace,
  poznamkaZChoice,
  precistKurzor,
  probehnoutChoice,
  prostorZChoice,
  radekZChoice,
  rozebratPodnik,
  rozebratPokus,
  slozitPokus,
  stavZChoice,
  vytvoritChoice,
} from '../lib/rezervace-choice.ts'
import { naparsovatCsvRezervaci, zkratit, zRadkuZdroje } from '../lib/rezervace-import.ts'
import { adresaModulu, nactiModul } from './vykreslit.mjs'

const KOREN = path.join(import.meta.dirname, '..')
const cti = (p) => fs.readFileSync(path.join(KOREN, p), 'utf8')

let chyb = 0
const ok = (popis, podminka) => {
  if (!podminka) chyb++
  console.log(`  ${podminka ? 'OK   ' : 'CHYBA'} ${popis}`)
}

const js = (kod) => 'data:text/javascript,' + encodeURIComponent(kod).replace(/'/g, '%27')
const PRAZDNY = js('')

const TOKEN = 'tajny-token-CHOICE-0123456789abcdef'
const ID_PRIPOJENI = '11111111-2222-3333-4444-555555555555'
const FIRMA = 'aaaaaaaa-0000-0000-0000-000000000001'
const POBOCKA = 'bbbbbbbb-0000-0000-0000-000000000002'
const UZIVATEL = 'cccccccc-0000-0000-0000-000000000003'
const CALLBACK = 'https://foodtab-rizeni.vercel.app/api/rezervace/choice/callback'

const KLIC_HMAC = 'zkusebni-klic'
const podepsat = (t) => createHmac('sha256', KLIC_HMAC).update(t).digest('base64url')
const podpisSedi = (t, p) => {
  const a = Buffer.from(podepsat(t))
  const b = Buffer.from(p)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Odpověď jako od fetch. */
const odpoved = (status, telo) =>
  new Response(telo === undefined ? '' : typeof telo === 'string' ? telo : JSON.stringify(telo), { status, headers: { 'content-type': 'application/json' } })

/** Rezervace z Choice podle dokumentace (booking/schema). */
const rezervace = (i, x = {}) => ({
  _id: `65f0a1b2c3d4e5f6${String(i).padStart(8, '0')}`,
  status: 'CONFIRMED',
  dateTime: '2026-11-20T18:00:00.000Z',
  num: i,
  personCount: 2,
  customer: { name: `Host ${i}`, phone: '+420 777 000 000', email: null },
  comment: '',
  note: '',
  ...x,
})

/* ===================================================================== */
console.log('\n== 1. Nastavení, adresa podniku a odkaz na připojení ==\n')
{
  ok('bez CHOICE_CLIENT_ID nebo SECRET → „čeká na nastavení“ (null)',
    nastaveniChoice({}) === null && nastaveniChoice({ CHOICE_CLIENT_ID: 'id' }) === null
    && nastaveniChoice({ CHOICE_CLIENT_ID: ' ', CHOICE_CLIENT_SECRET: 'x' }) === null)
  const n = nastaveniChoice({ CHOICE_CLIENT_ID: ' klient ', CHOICE_CLIENT_SECRET: ' tajne ' })
  ok('s oběma se vrátí oříznuté', n?.clientId === 'klient' && n?.secret === 'tajne')

  // Odkaz přesně v tvaru, jaký 25. 10. vygeneroval dashboard Choice
  // (choice-docs/ZJISTENO-pripojeni-podniku.md) — bez customAttribute.
  const Z_CHOICE = `https://cernaperlatabor.choiceqr.com/admin/open-api/connect?clientId=klient&redirectUrl=${encodeURIComponent(CALLBACK)}&scope=all&response_type=code&digit=8378`
  const rozebrat = (vstup) => rozebratPodnik(vstup, 'klient', CALLBACK)
  const dobre = (vstup, sub, digit) => {
    const r = rozebrat(vstup)
    return r.stav === 'ok' && r.podnik.subdomena === sub && r.podnik.digit === digit
  }
  ok('odkaz z dashboardu Choice → podnik a digit', dobre(Z_CHOICE, 'cernaperlatabor', '8378'))
  ok('… i bez https:// a s customAttribute z dokumentace',
    dobre(Z_CHOICE.replace('https://', ''), 'cernaperlatabor', '8378')
    && dobre('https://cerna-perla.choiceqr.com/admin/open-api/connect?clientId=klient&redirectUrl=x&customAttribute=1&scope=all&response_type=code&digit=9202'.replace('redirectUrl=x', `redirectUrl=${encodeURIComponent(CALLBACK)}`), 'cerna-perla', '9202'))
  const bezOdkazu = (vstup) => { const r = rozebrat(vstup); return r.stav === 'chyba' && r.kod === 'bez-odkazu' }
  ok('JEN ADRESA PODNIKU NESTAČÍ (digit přiděluje Choice) → „vložte celý odkaz“',
    bezOdkazu('cernaperlatabor') && bezOdkazu('cernaperlatabor.choiceqr.com') && bezOdkazu('https://cernaperlatabor.choiceqr.com')
    && bezOdkazu('https://mojerestaurace.choiceqr.com/menu') && bezOdkazu('  '))
  ok('… ani odkaz na připojení bez digit', bezOdkazu(Z_CHOICE.replace('&digit=8378', '')) && bezOdkazu(Z_CHOICE.replace('digit=8378', 'digit=')))
  ok('… a hláška říká proč a kde odkaz vzít', /celý odkaz/.test(rozebrat('cernaperlatabor').duvod) && /Connect/.test(rozebrat('cernaperlatabor').duvod))
  const spatne = (vstup) => rozebrat(vstup).stav === 'chyba'
  ok('cizí doména se odmítne', spatne(Z_CHOICE.replace('cernaperlatabor.choiceqr.com', 'evil.example.com'))
    && spatne(Z_CHOICE.replace('cernaperlatabor.choiceqr.com', 'cernaperlatabor.choiceqr.com.evil.com')))
  ok('vnořená subdoména, jméno a heslo v adrese, port se odmítnou',
    spatne(Z_CHOICE.replace('cernaperlatabor.', 'a.b.')) && spatne(Z_CHOICE.replace('https://', 'https://jmeno:heslo@'))
    && spatne(Z_CHOICE.replace('choiceqr.com/', 'choiceqr.com:8443/')))
  ok('open-api a www nejsou podniky', spatne(Z_CHOICE.replace('cernaperlatabor.', 'open-api.')) && spatne(Z_CHOICE.replace('cernaperlatabor.', 'www.')))
  const jinaAplikace = rozebrat(Z_CHOICE.replace('clientId=klient', 'clientId=jiny'))
  ok('odkaz pro jinou aplikaci se odmítne s důvodem', jinaAplikace.stav === 'chyba' && jinaAplikace.kod === 'aplikace' && /jinou aplikaci/.test(jinaAplikace.duvod))
  ok('odkaz bez clientId se odmítne', spatne(Z_CHOICE.replace('clientId=klient&', '')))
  const jinyNavrat = rozebrat(Z_CHOICE.replace(encodeURIComponent(CALLBACK), encodeURIComponent('https://evil.example.com/cb')))
  ok('odkaz, který vrací jinam než na callback Foodtabu, se odmítne', jinyNavrat.stav === 'chyba' && jinyNavrat.kod === 'callback')
  ok('digit, který není číslo, se odmítne', spatne(Z_CHOICE.replace('digit=8378', 'digit=1;drop')))
  ok('response_type jiný než code se odmítne', spatne(Z_CHOICE.replace('response_type=code', 'response_type=token')))

  const odkaz = new URL(odkazPripojeni({ podnik: { subdomena: 'cerna-perla', digit: '9202' }, clientId: 'klient', redirectUrl: CALLBACK, pokus: 'POKUS' }))
  ok('odkaz míří na stránku připojení podniku v Choice',
    odkaz.origin === 'https://cerna-perla.choiceqr.com' && odkaz.pathname === '/admin/open-api/connect')
  ok('… se všemi parametry z dokumentace (clientId, redirectUrl, customAttribute, scope=all, response_type=code, digit)',
    odkaz.searchParams.get('clientId') === 'klient' && odkaz.searchParams.get('redirectUrl') === CALLBACK
    && odkaz.searchParams.get('customAttribute') === 'POKUS' && odkaz.searchParams.get('scope') === 'all'
    && odkaz.searchParams.get('response_type') === 'code' && odkaz.searchParams.get('digit') === '9202')
  ok('secret v odkazu není', !odkaz.href.includes('tajne'))
}

/* ===================================================================== */
console.log('\n== 2. Pokus o připojení (customAttribute) ==\n')
{
  const ted = Date.UTC(2026, 9, 25, 20, 0, 0)
  const nonce = 'Abcdefghij0123456789_-'
  const zaklad = { pripojeniId: ID_PRIPOJENI, platnostDo: Math.floor(ted / 1000) + PLATNOST_POKUSU_S, nonce, rozsah: 'cerna-perla' }
  const vazba = { tenantId: FIRMA, branchId: POBOCKA, userId: UZIVATEL }
  const text = slozitPokus(zaklad, vazba, podepsat)
  const r = rozebratPokus(text)
  ok('pokus jde rozebrat zpátky na tytéž části', r?.pripojeniId === ID_PRIPOJENI && r?.nonce === nonce && r?.rozsah === 'cerna-perla' && r?.platnostDo === zaklad.platnostDo)
  ok('… a v textu není firma, pobočka ani uživatel', !text.includes(FIRMA) && !text.includes(POBOCKA) && !text.includes(UZIVATEL))
  ok('pokus je krátký (Choice ho vrací v adrese)', text.length < 160)
  ok('správná vazba → ok', overitPokus(r, vazba, podpisSedi, ted) === 'ok')
  ok('JINÝ PŘIHLÁŠENÝ → odmítnuto', overitPokus(r, { ...vazba, userId: 'dddddddd-0000-0000-0000-000000000004' }, podpisSedi, ted) === 'podpis')
  ok('jiná pobočka → odmítnuto', overitPokus(r, { ...vazba, branchId: 'dddddddd-0000-0000-0000-000000000005' }, podpisSedi, ted) === 'podpis')
  ok('jiná firma → odmítnuto', overitPokus(r, { ...vazba, tenantId: 'dddddddd-0000-0000-0000-000000000006' }, podpisSedi, ted) === 'podpis')
  ok('po 10 minutách propadlý', overitPokus(r, vazba, podpisSedi, ted + (PLATNOST_POKUSU_S + 1) * 1000) === 'propadly')
  const podvrzeny = rozebratPokus(text.replace('.cerna-perla.', '.jina-pobocka.'))
  ok('přepsaný rozsah → odmítnuto', podvrzeny !== null && overitPokus(podvrzeny, vazba, podpisSedi, ted) === 'podpis')
  const dlouhy = slozitPokus({ ...zaklad, platnostDo: zaklad.platnostDo + 86400 }, vazba, podepsat)
  ok('platnost delší, než appka vydává → odmítnuto i s platným podpisem', overitPokus(rozebratPokus(dlouhy), vazba, podpisSedi, ted) === 'podpis')
  ok('cizí tvar → null', [null, '', 'abc', text + '.x', text.replace(ID_PRIPOJENI, 'neni-uuid'), 'x'.repeat(401)].every((t) => rozebratPokus(t) === null))
  ok('otisk pokusu: neobsahuje číslo a pro jiné číslo vyjde jinak',
    !otiskPokusu(nonce).includes(nonce) && otiskPokusu(nonce) !== otiskPokusu('Zbcdefghij0123456789_-') && otiskPokusu(nonce) === otiskPokusu(nonce))
}

/* ===================================================================== */
console.log('\n== 3. Volání Choice (podstrčená síť) ==\n')

/** Podstrčená síť: odpovědi podle pořadí nebo funkce, zapisuje požadavky. */
function sit(odpovedi) {
  const pozadavky = []
  const fetchFn = async (url, init = {}) => {
    pozadavky.push({ url: String(url), init })
    const dalsi = typeof odpovedi === 'function' ? odpovedi(String(url), init) : odpovedi.shift()
    if (dalsi instanceof Error) throw dalsi
    return dalsi
  }
  return { fetchFn, pozadavky }
}

{
  const s = sit([odpoved(200, { varSymbol: 12345, domain: 'Cerna-Perla.choiceqr.com', token: TOKEN })])
  const v = await vytvoritChoice(s.fetchFn).vymenitKod({ code: 'KOD-1', clientId: 'klient', secret: 'tajne' })
  const p = s.pozadavky[0]
  ok('výměna kódu: POST https://open-api.choiceqr.com/auth/connect/token', p.url === `${API_CHOICE}/auth/connect/token` && p.init.method === 'POST')
  ok('… tělo JSON {code, clientId, secret}', JSON.stringify(JSON.parse(p.init.body)) === JSON.stringify({ code: 'KOD-1', clientId: 'klient', secret: 'tajne' })
    && p.init.headers['content-type'] === 'application/json')
  ok('… vrátí token, varSymbol (i z čísla) a doménu malými', v.stav === 'ok' && v.token === TOKEN && v.varSymbol === '12345' && v.domena === 'cerna-perla.choiceqr.com')

  const echo = sit([odpoved(400, { error: true, name: 'ValidationError', message: 'code KOD-TAJNY is invalid', statusCode: 400 })])
  const e1 = await vytvoritChoice(echo.fetchFn).vymenitKod({ code: 'KOD-TAJNY', clientId: 'k', secret: 's' })
  ok('400 → chyba v datech a kód z textu od Choice zmizí', e1.stav === 'chyba' && e1.druh === 'data' && !e1.duvod.includes('KOD-TAJNY') && !JSON.stringify(e1).includes('KOD-TAJNY'))
  ok('… ale co Choice napsal, se ukáže (kód nahrazený „…“)', e1.duvod.includes('code … is invalid'))
  // 26. 10. 2026 v produkci: Choice na výměnu odpověděl 400 „Invalid credentials“ a obecná hláška to schovala.
  const neplatne = await vytvoritChoice(sit([odpoved(400, { error: true, name: 'ApplicationError', message: 'Invalid credentials', statusCode: 400 })]).fetchFn).vymenitKod({ code: 'K-9', clientId: 'k', secret: 's' })
  ok('400 Invalid credentials → text od Choice a rada: token jiného podniku (hlavní příčina 26. 10.), pak CHOICE_CLIENT_SECRET, nový odkaz', neplatne.stav === 'chyba' && neplatne.druh === 'data' && neplatne.duvod.includes('Invalid credentials') && /token JINÉHO podniku/.test(neplatne.duvod) && /CHOICE_CLIENT_SECRET/.test(neplatne.duvod) && /novým odkazem/.test(neplatne.duvod))
  const prazdny = await vytvoritChoice(sit([odpoved(400, { error: true, message: 'Invalid credentials' })]).fetchFn).vymenitKod({ code: '', clientId: 'k', secret: 's' })
  ok('prázdný kód text od Choice nerozseká', prazdny.stav === 'chyba' && prazdny.duvod.includes('(400: Invalid credentials)'))
  const propadly = await vytvoritChoice(sit([odpoved(400, { error: true, message: 'expired' })]).fetchFn).vymenitKod({ code: 'K-1', clientId: 'k', secret: 's' })
  ok('jiný důvod (expired) → rada „kód platí jen jednou“, ne secret', propadly.stav === 'chyba' && propadly.duvod.includes('expired') && /jen jednou/.test(propadly.duvod) && !/CHOICE_CLIENT_SECRET/.test(propadly.duvod))
  const e2 = await vytvoritChoice(sit([odpoved(401, {})]).fetchFn).vymenitKod({ code: 'k', clientId: 'k', secret: 's' })
  ok('401 → přístup (klíč aplikace)', e2.stav === 'chyba' && e2.druh === 'pristup' && /CHOICE_CLIENT_ID/.test(e2.duvod))
  const e3 = await vytvoritChoice(sit([odpoved(503, 'down')]).fetchFn).vymenitKod({ code: 'k', clientId: 'k', secret: 's' })
  const e4 = await vytvoritChoice(sit([new Error('ECONNRESET')]).fetchFn).vymenitKod({ code: 'k', clientId: 'k', secret: 's' })
  ok('5xx a výpadek sítě → dočasná chyba', e3.druh === 'docasna' && e4.druh === 'docasna')
  const e5 = await vytvoritChoice(sit([odpoved(200, { varSymbol: '1', domain: 'x' })]).fetchFn).vymenitKod({ code: 'k', clientId: 'k', secret: 's' })
  const e6 = await vytvoritChoice(sit([odpoved(200, { token: TOKEN, domain: 'x' })]).fetchFn).vymenitKod({ code: 'k', clientId: 'k', secret: 's' })
  ok('bez tokenu nebo bez varSymbol → chyba, nic se nedomýšlí', e5.stav === 'chyba' && e6.stav === 'chyba')

  const dotaz = { od: '2026-10-24T08:00:00.000Z', do: '2026-10-27T20:00:00.000Z', podle: 'bookingDt', stranka: 3, naStranku: 100 }
  const u = new URL(adresaSeznamu(dotaz))
  ok('seznam: GET /bookings/list s from, till, periodField, page, perPage',
    u.origin + u.pathname === `${API_CHOICE}/bookings/list` && u.searchParams.get('from') === dotaz.od && u.searchParams.get('till') === dotaz.do
    && u.searchParams.get('periodField') === 'bookingDt' && u.searchParams.get('page') === '3' && u.searchParams.get('perPage') === '100')
  const s2 = sit([odpoved(200, [rezervace(1)]), odpoved(200, { items: [rezervace(2)] }), odpoved(200, { total: 3 }), odpoved(429, {}), odpoved(403, {})])
  const api = vytvoritChoice(s2.fetchFn)
  const r1 = await api.nacistStranku(TOKEN, dotaz)
  ok('… s hlavičkou Authorization: Bearer <token>, metoda GET', s2.pozadavky[0].init.headers.authorization === `Bearer ${TOKEN}` && s2.pozadavky[0].init.method === 'GET')
  ok('… pole rezervací projde', r1.stav === 'ok' && r1.rezervace.length === 1)
  const r2 = await api.nacistStranku(TOKEN, dotaz)
  ok('… pole zabalené v { items } taky', r2.stav === 'ok' && r2.rezervace[0]._id === rezervace(2)._id)
  const r3 = await api.nacistStranku(TOKEN, dotaz)
  ok('… objekt bez pole → chyba, ne „žádné rezervace“', r3.stav === 'chyba' && r3.druh === 'data')
  const r4 = await api.nacistStranku(TOKEN, dotaz)
  const r5 = await api.nacistStranku(TOKEN, dotaz)
  ok('429 → limit, 403 → přístup', r4.druh === 'limit' && r5.druh === 'pristup')
  const s3 = sit([odpoved(200, [])])
  await vytvoritChoice(s3.fetchFn).nacistStranku(TOKEN, null)
  ok('živý test = GET /bookings/list?page=1&perPage=1', s3.pozadavky[0].url === ADRESA_TESTU && ADRESA_TESTU === `${API_CHOICE}/bookings/list?page=1&perPage=1`)
}

/* ===================================================================== */
console.log('\n== 4. Převod rezervace z Choice ==\n')
{
  const ocekavane = { CREATED: 'ceka', CONFIRMED: 'potvrzeno', EXTERNAL_CANCELLING: 'ceka', CANCELLED: 'zrusena', IN_PROGRESS: 'potvrzeno', NOT_CAME: 'nedostavil_se', COMPLETED: 'dokonceno' }
  ok('všech 7 stavů z dokumentace má převod', Object.keys(STAVY_CHOICE).length === 7
    && Object.entries(ocekavane).every(([k, v]) => stavZChoice(k).stav === v && stavZChoice(k).stavZdroje === k))
  ok('malá písmena taky', stavZChoice('cancelled').stav === 'zrusena')
  const nezname = stavZChoice('EXPIRED')
  ok('neznámý stav → předběžná a původní slovo zůstane (nikdy „proběhla“)', nezname.stav === 'ceka' && nezname.stavZdroje === 'EXPIRED')

  const cas = (x) => casZChoice(x)
  ok('okamžik s Z', cas('2026-11-20T18:00:00.000Z').okamzik === '2026-11-20T18:00:00.000Z')
  ok('okamžik s +01:00 → týž okamžik v UTC', cas('2026-11-20T19:00:00+01:00').okamzik === '2026-11-20T18:00:00.000Z')
  ok('ČAS BEZ PÁSMA → bez-pasma (nic se nedomýšlí)', cas('2026-11-20T19:00:00').duvod === 'bez-pasma' && cas('2026-11-20 19:00').duvod === 'bez-pasma')
  ok('{ date, time } bez pásma → bez-pasma', cas({ date: '2026-11-20', time: '19:00' }).duvod === 'bez-pasma')
  ok('{ $date: "…Z" } a { $date: { $numberLong } } (MongoDB) → okamžik',
    cas({ $date: '2026-11-20T18:00:00Z' }).okamzik === '2026-11-20T18:00:00.000Z'
    && cas({ $date: { $numberLong: String(Date.UTC(2026, 10, 20, 18)) } }).okamzik === '2026-11-20T18:00:00.000Z')
  ok('{ utc: "…" } → okamžik', cas({ utc: '2026-11-20T18:00:00Z' }).stav === 'ok')
  ok('holé číslo (sekundy, nebo ms?) → neznámý tvar', cas(1763661600).duvod === 'neznamy-tvar' && cas(1763661600000).duvod === 'neznamy-tvar')
  ok('objekt s pásmem v jiném poli → neznámý tvar (nedomýšlí se ani to)', cas({ date: '2026-11-20', time: '19:00', timezone: 'Europe/Prague' }).duvod === 'neznamy-tvar')
  ok('nesmysl a chybějící čas', cas('2026-13-45T10:00:00Z').duvod === 'neplatny' && cas(null).duvod === 'chybi' && cas('zítra').duvod === 'neznamy-tvar')

  ok('prostor: česky, jinak anglicky, jinak cokoli',
    prostorZChoice({ _id: 'a', i18n: { en: { name: 'Terrace' }, cs: { name: 'Terasa' } } }) === 'Terasa'
    && prostorZChoice({ i18n: { en: { name: 'Terrace' } } }) === 'Terrace' && prostorZChoice({ i18n: { de: 'Garten' } }) === 'Garten'
    && prostorZChoice(null) === '')

  const plna = rezervace(7, {
    status: 'CONFIRMED',
    dateTime: '2026-11-20T19:00:00+01:00',
    personCount: 4,
    customer: { name: ' Jan\u0000 Novák ', phone: '+420 777 111 222', email: 'Jan@Example.cz' },
    comment: 'u okna, dort ve 20:00',
    note: 'stálý host',
    deposit: { amount: 50000, currency: 'CZK', paid: true, reverted: false },
    preferArea: { _id: 'x', i18n: { cs: { name: 'Salonek' } } },
    timestamps: { created: '2026-10-01T10:00:00Z' },
  })
  const r = radekZChoice(plna, '12345')
  const rr = r.stav === 'ok' ? r.radek : {}
  ok('rezervace → řádek: _id je číslo ze zdroje, okamžik v UTC', r.stav === 'ok' && rr.externi_id === plna._id && rr.zacatek === '2026-11-20T18:00:00.000Z')
  ok('… konec a „změněno“ prázdné (jednotka visitDuration neznámá, Choice změnu neposílá)', rr.konec === '' && rr.zmeneno_kdy === '')
  ok('… stav, počet osob, jméno (bez řídicích znaků), kontakt', rr.stav === 'potvrzeno' && rr.stav_zdroje === 'CONFIRMED' && rr.pocet_osob === '4'
    && rr.jmeno_hosta === 'Jan Novák' && rr.telefon === '+420 777 111 222' && rr.email === 'Jan@Example.cz')
  ok('… poznámka: host + poznámka restaurace + stav zálohy', rr.poznamka.startsWith('u okna, dort ve 20:00')
    && rr.poznamka.includes('Poznámka restaurace v Choice: stálý host') && rr.poznamka.includes('Záloha v Choice: zaplacená.'))
  ok('… částka zálohy se NEUKAZUJE (jednotka neznámá)', !rr.poznamka.includes('50000') && !rr.poznamka.includes('500'))
  ok('… prostor z preferArea', rr.prostor === 'Salonek')
  ok('počet osob 0 nebo nesmysl → neuvedeno, ne 0', radekZChoice(rezervace(8, { personCount: 0 }), '1').radek.pocet_osob === ''
    && radekZChoice(rezervace(9, { personCount: 'čtyři' }), '1').radek.pocet_osob === '')
  const bezPasma = radekZChoice(rezervace(10, { dateTime: '2026-11-20T19:00:00' }), '1')
  ok('BEZ PÁSMA → nezapíše se, ohlásí se s _id', bezPasma.stav === 'chyba' && bezPasma.duvod === 'bez-pasma' && bezPasma.id === rezervace(10)._id)
  ok('bez _id → nezapíše se', radekZChoice(rezervace(11, { _id: '' }), '1').duvod === 'bez-id' && radekZChoice({ status: 'CONFIRMED' }, '1').duvod === 'bez-id')
}

/* ===================================================================== */
console.log('\n== 5. Průchod: stránky, kurzor, rozestup, 429 ==\n')

const REZERVA_MS = 20_000

/**
 * Virtuální hodiny + fronta se stejnou aritmetikou jako migrace
 * 20261102100000 (SKUTEČNÉ funkce zkouší krok105 nad databází):
 *   * `zabrat` = rezervace_choice_zabrat_dotaz (tlačítka): rozestup pro
 *     celou instalaci, firma nejvýš jeden zabraný dotaz, který ještě
 *     neodešel; když nic, ZÁPORNĚ za kolik ms to zkusit znovu (≤ -2),
 *   * `zabratUlohou` = rezervace_choice_zabrat_dotaz_ulohy: společná
 *     fronta bez pravidla firmy; když se nevejde, null.
 */
function hodinyAFronta(start) {
  // `overeni`: odstup „Ověřit znovu“ po připojeních (rezervace_choice_zabrat_overeni).
  const h = { ted: start, dalsi: -Infinity, firmy: new Map(), overeni: new Map() }
  h.zabrat = (rozestup, nejdele, firma) => {
    const zabrano = h.firmy.get(firma) ?? -Infinity
    const slot = Math.max(h.ted, h.dalsi)
    const firmaZabrana = zabrano > h.ted
    const daleko = slot > h.ted + nejdele
    if (firmaZabrana || daleko) {
      const znovu = Math.max(firmaZabrana ? zabrano : -Infinity, daleko ? h.dalsi - nejdele : -Infinity)
      return -Math.max(2, Math.ceil(znovu - h.ted))
    }
    h.dalsi = slot + rozestup
    h.firmy.set(firma, slot)
    return slot - h.ted
  }
  h.zabratUlohou = (rozestup, nejdele) => {
    const slot = Math.max(h.ted, h.dalsi)
    if (slot > h.ted + nejdele) return null
    h.dalsi = slot + rozestup
    return slot - h.ted
  }
  // Nejdál, kam kdy tlačítka posunula frontu před „teď“ (oddíl 6a).
  h.nejdalTlacitka = 0
  return h
}

/**
 * Funkce fronty v podstrčené databázi — stejné pro všechny světy testu.
 * `uloha: false` = databáze před migrací 20261102100000 (funkce úlohy
 * chybí, tlačítka dostávají NULL místo „zkusit znovu“).
 */
function funkceFronty(db, h, { uloha = true, overeni = 'ano', opakovany = uloha } = {}) {
  // Jako SQL: bez firmy 22023 (funkce dotaz bez firmy odmítne).
  const bezFirmy = { data: null, error: { code: '22023', message: 'Dotaz na Choice musí patřit firmě.' } }
  const tlacitko = (rozestup, nejdele, firma) => {
    const c = h.zabrat(rozestup, nejdele, firma)
    if (c >= 0) h.nejdalTlacitka = Math.max(h.nejdalTlacitka, h.dalsi - h.ted)
    return uloha || c >= 0 ? c : null
  }
  db.rpc.rezervace_choice_zabrat_dotaz = ({ p_tenant, p_rozestup_ms, p_nejdele_cekat_ms }) => (typeof p_tenant !== 'string' || !p_tenant
    ? bezFirmy
    : { data: tlacitko(p_rozestup_ms, p_nejdele_cekat_ms, p_tenant), error: null })
  if (uloha) {
    db.rpc.rezervace_choice_zabrat_dotaz_ulohy = ({ p_rozestup_ms, p_nejdele_cekat_ms, ...navic }) => (Object.keys(navic).length
      ? { data: null, error: { code: 'PGRST202', message: 'funkce s takovými parametry není' } }
      : { data: h.zabratUlohou(p_rozestup_ms, p_nejdele_cekat_ms), error: null })
  }
  if (overeni === 'ano') {
    // Jako SQL: odstup a dotaz ve frontě NARÁZ. -1 = v odstupu (fronty se
    // nedotkne), záporné ≤ -2 = do fronty se nevešel (odstup se
    // nespotřeboval, zkusit znovu za |n| ms), jinak ms do odchodu testu.
    db.rpc.rezervace_choice_zabrat_overeni = ({ p_pripojeni, p_tenant, p_odstup_ms, p_rozestup_ms, p_nejdele_cekat_ms }) => {
      if (typeof p_pripojeni !== 'string' || !p_pripojeni) return { data: null, error: { code: '22023', message: 'Ověření Choice musí patřit připojení.' } }
      if (typeof p_tenant !== 'string' || !p_tenant) return bezFirmy
      const naposledy = h.overeni.get(p_pripojeni)
      if (naposledy !== undefined && naposledy > h.ted - p_odstup_ms) return { data: -1, error: null }
      const cekat = tlacitko(p_rozestup_ms, p_nejdele_cekat_ms, p_tenant)
      if (cekat === null || cekat < 0) return { data: cekat, error: null }
      h.overeni.set(p_pripojeni, h.ted)
      return { data: cekat, error: null }
    }
  } else if (overeni === 'chyba') {
    db.rpc.rezervace_choice_zabrat_overeni = () => ({ data: null, error: { code: 'XX000', message: 'odstup spadl' } })
  }
  if (opakovany) {
    // Jako SQL (20261108100000): odstup od POZDĚJŠÍHO z posledního ověření
    // (sdílené s „Ověřit znovu“) a posledního běhu načítání; -1 = ještě
    // ne (fronty se nedotkne); pak vstup ÚLOHY do fronty — NULL = nevešel
    // se (odstup se nespotřeboval), jinak ms do odchodu testu.
    db.rpc.rezervace_choice_zabrat_opakovany_test = ({ p_pripojeni, p_odstup_ms, p_rozestup_ms, p_nejdele_cekat_ms }) => {
      if (typeof p_pripojeni !== 'string' || !p_pripojeni) return { data: null, error: { code: '22023', message: 'Opakovaný test Choice musí patřit připojení.' } }
      if (!Number.isInteger(p_odstup_ms) || p_odstup_ms < 1_800_000 || p_odstup_ms > 86_400_000) {
        return { data: null, error: { code: '22023', message: 'Opakovaný test Choice smí jít nejčastěji po 30 minutách a nejméně jednou za 24 hodin.' } }
      }
      const beh = Math.max(-Infinity, ...(db.tabulky.synchronizace_behy ?? [])
        .filter((b) => b.integrace_pripojeni_id === p_pripojeni).map((b) => Date.parse(b.zahajeno_kdy)))
      const naposledy = Math.max(h.overeni.get(p_pripojeni) ?? -Infinity, beh)
      if (naposledy > h.ted - p_odstup_ms) return { data: -1, error: null }
      const cekat = h.zabratUlohou(p_rozestup_ms, p_nejdele_cekat_ms)
      if (cekat === null) return { data: null, error: null }
      h.overeni.set(p_pripojeni, h.ted)
      return { data: cekat, error: null }
    }
  }
}

/** Choice s N rezervacemi v okně, M v blízku a K nových — odpověď podle dotazu. */
function choiceSRezervacemi({ blizko = 1, nove = 1, okno = 250, chyby = {} } = {}, h) {
  const zaznam = []
  return {
    zaznam,
    api: {
      async nacistStranku(token, d) {
        zaznam.push({ cas: h.ted, token, ...d })
        h.ted += 300 // odpověď trvá
        const chyba = chyby[zaznam.length]
        if (chyba) return chyba
        const celkem = d.podle === 'createdDt' ? nove : d.od === h.oknoOd ? okno : blizko
        const od = (d.stranka - 1) * d.naStranku
        const pocet = Math.max(0, Math.min(d.naStranku, celkem - od))
        return { stav: 'ok', rezervace: Array.from({ length: pocet }, (_, i) => rezervace(od + i + 1)) }
      },
    },
  }
}

const zapisDoPameti = () => {
  const zapsane = []
  const fn = async (radky) => {
    zapsane.push(...radky)
    return { stav: 'ok', souhrn: { nove: radky.length, zmenene: 0, bezeZmeny: 0, zastarale: 0, odmitnute: [] } }
  }
  return { zapsane, fn }
}

{
  const START = Date.UTC(2026, 9, 25, 18, 0, 0)
  const h = hodinyAFronta(START)
  h.oknoOd = new Date(START - OKNO_ZPET_MS).toISOString()
  const ch = choiceSRezervacemi({ okno: 250 }, h)
  const z = zapisDoPameti()
  let cekani = 0
  const pockat = async () => {
    cekani += 1
    const c = h.zabratUlohou(ROZESTUP_DOTAZU_MS, 120_000)
    if (c === null) return false
    h.ted += c
    return true
  }
  const v = await probehnoutChoice({ api: ch.api, token: TOKEN, varSymbol: '1', kurzor: {}, tedMs: START, pockatNaDotaz: pockat, smiMimoFrontu: () => true, zapsat: z.fn })
  const druhy = ch.zaznam.map((d) => `${d.podle}:${d.stranka}`)
  ok(`pořadí dotazů: blízko, nové, okno po stránkách (${druhy.join(' ')})`,
    druhy.join(' ') === 'bookingDt:1 createdDt:1 bookingDt:1 bookingDt:2 bookingDt:3')
  ok('blízko = −12 h až +48 h podle data rezervace',
    ch.zaznam[0].od === new Date(START - 12 * 3600_000).toISOString() && ch.zaznam[0].do === new Date(START + 48 * 3600_000).toISOString())
  ok('nové = podle vytvoření, poprvé za posledních 24 h', ch.zaznam[1].podle === 'createdDt' && ch.zaznam[1].od === new Date(START - 86400_000).toISOString())
  ok('okno = od včerejška do +180 dní, 100 na stránku',
    ch.zaznam[2].od === new Date(START - OKNO_ZPET_MS).toISOString() && ch.zaznam[2].do === new Date(START + OKNO_DOPREDU_MS).toISOString()
    && ch.zaznam.every((d) => d.naStranku === NA_STRANKU))
  ok('PŘED KAŽDÝM dotazem se čekalo ve frontě', cekani === ch.zaznam.length)
  const rozestupy = ch.zaznam.slice(1).map((d, i) => d.cas - ch.zaznam[i].cas)
  ok(`mezi dotazy nejméně 5 s (${rozestupy.join(', ')} ms)`, rozestupy.every((r) => r >= 5000))
  ok('neplná stránka okno uzavře: kurzor bez okna, s časem dokončení a „nové od“',
    v.konec === 'hotovo' && v.oknoDokonceno && !v.kurzor.okno && v.kurzor.okno_hotovo_kdy === new Date(START).toISOString()
    && v.kurzor.nove_od === new Date(START).toISOString())
  ok('zapsalo se, co přišlo (stejné _id ve stránce jen jednou)', z.zapsane.length === 1 + 1 + 250 && v.nacteno === 252 && v.uspesnych === 5)
  ok('token šel do každého dotazu', ch.zaznam.every((d) => d.token === TOKEN))
}

{
  // Do času běhu se vejdou jen 4 dotazy → kurzor si pamatuje stránku.
  const START = Date.UTC(2026, 9, 25, 18, 0, 0)
  const h = hodinyAFronta(START)
  h.oknoOd = new Date(START - OKNO_ZPET_MS).toISOString()
  const ch = choiceSRezervacemi({ okno: 650 }, h)
  const z = zapisDoPameti()
  const konec = START + REZERVA_MS + 3 * ROZESTUP_DOTAZU_MS + 1000
  const pockat = async () => {
    const nejdele = konec - REZERVA_MS - h.ted
    if (nejdele < 0) return false
    const c = h.zabratUlohou(ROZESTUP_DOTAZU_MS, nejdele)
    if (c === null) return false
    h.ted += c
    return true
  }
  const v1 = await probehnoutChoice({ api: ch.api, token: TOKEN, varSymbol: '1', kurzor: {}, tedMs: START, pockatNaDotaz: pockat, smiMimoFrontu: () => true, zapsat: z.fn })
  ok('došel čas → konec „cas“ (není chyba) a kurzor ukazuje na další stránku okna',
    v1.konec === 'cas' && ch.zaznam.length === 4 && v1.kurzor.okno?.stranka === 3 && chybaBehu(v1) === null)

  // Příští běh o 15 minut později pokračuje TÍMŽ oknem od stránky 3.
  const DALSI = START + 15 * 60_000
  h.ted = DALSI
  const pocetPred = ch.zaznam.length
  const v2 = await probehnoutChoice({ api: ch.api, token: TOKEN, varSymbol: '1', kurzor: precistKurzor(JSON.parse(JSON.stringify(v1.kurzor))), tedMs: DALSI,
    pockatNaDotaz: async () => { const c = h.zabratUlohou(ROZESTUP_DOTAZU_MS, 120_000); h.ted += c ?? 0; return c !== null }, smiMimoFrontu: () => true, zapsat: z.fn })
  const okno2 = ch.zaznam.slice(pocetPred).filter((d) => d.podle === 'bookingDt' && d.od === h.oknoOd)
  ok('příští běh pokračuje stejným oknem od stránky 3 až do konce', okno2.map((d) => d.stranka).join(',') === '3,4,5,6,7' && v2.konec === 'hotovo')
  ok('… a „nové“ hledá od minulého běhu (s 15min překryvem)',
    ch.zaznam.slice(pocetPred).find((d) => d.podle === 'createdDt')?.od === new Date(DALSI - 15 * 60_000 - 15 * 60_000).toISOString())

  const stary = precistKurzor({ okno: { od: h.oknoOd, do: '2027-04-23T18:00:00.000Z', stranka: 4, zahajeno: new Date(START - 13 * 3600_000).toISOString() } })
  const h3 = hodinyAFronta(START)
  h3.oknoOd = new Date(START - OKNO_ZPET_MS).toISOString()
  const ch3 = choiceSRezervacemi({ okno: 50 }, h3)
  await probehnoutChoice({ api: ch3.api, token: TOKEN, varSymbol: '1', kurzor: stary, tedMs: START,
    pockatNaDotaz: async () => { const c = h3.zabratUlohou(ROZESTUP_DOTAZU_MS, 120_000); h3.ted += c ?? 0; return c !== null }, smiMimoFrontu: () => true, zapsat: zapisDoPameti().fn })
  ok('okno rozjeté před víc než 12 h se začne znovu od stránky 1', ch3.zaznam.at(-1).stranka === 1 && ch3.zaznam.at(-1).od === h3.oknoOd)
  ok('nečitelný kurzor se zahodí', JSON.stringify(precistKurzor({ okno: { stranka: 'x' }, nove_od: 'včera' })) === '{}')
}

{
  // 429 uprostřed: konec běhu, žádný další dotaz, stránka se neposune.
  const START = Date.UTC(2026, 9, 25, 18, 0, 0)
  const h = hodinyAFronta(START)
  h.oknoOd = new Date(START - OKNO_ZPET_MS).toISOString()
  const ch = choiceSRezervacemi({ okno: 300, chyby: { 4: { stav: 'chyba', druh: 'limit', duvod: 'Choice omezil počet dotazů (429).', http: 429 } } }, h)
  const pockat = async () => { const c = h.zabratUlohou(ROZESTUP_DOTAZU_MS, 120_000); h.ted += c ?? 0; return c !== null }
  const v = await probehnoutChoice({ api: ch.api, token: TOKEN, varSymbol: '1', kurzor: {}, tedMs: START, pockatNaDotaz: pockat, smiMimoFrontu: () => true, zapsat: zapisDoPameti().fn })
  ok('429 → konec „limit“ hned, další dotaz už nešel', v.konec === 'limit' && ch.zaznam.length === 4)
  ok('… kurzor stojí na stránce, která neprošla', v.kurzor.okno?.stranka === 2)
  ok('… a u napojení je důvod (zkusí se příště)', /429/.test(chybaBehu(v) ?? '') && /dalším běhu/.test(chybaBehu(v)))

  const h2 = hodinyAFronta(START)
  const ch2 = choiceSRezervacemi({ chyby: { 1: { stav: 'chyba', druh: 'pristup', duvod: 'Choice odmítl přístup (401).', http: 401 } } }, h2)
  const v2 = await probehnoutChoice({ api: ch2.api, token: TOKEN, varSymbol: '1', kurzor: {}, tedMs: START,
    pockatNaDotaz: async () => true, smiMimoFrontu: () => true, zapsat: zapisDoPameti().fn })
  // Do 7. 11. tu stálo „Připojte podnik znovu“ — jenže Odpojit smaže token
  // a 3. 11. odmítl Choice jedinkrát. Teď: stojí, zkusí se samo, nebo tlačítkem.
  ok('401 → konec „pristup“, načítání stojí a Foodtab to zkusí znovu sám', v2.konec === 'pristup'
    && chybaBehu(v2).includes(VETA_OPAKOVANI) && /Načítání stojí/.test(chybaBehu(v2)) && !/Připojte podnik znovu|Odpojit/.test(chybaBehu(v2)))
}

{
  // Rezervace bez pásma se nezapíše a ohlásí; zbytek stránky se zapíše.
  const START = Date.UTC(2026, 9, 25, 18, 0, 0)
  const z = zapisDoPameti()
  const api = {
    async nacistStranku(_t, d) {
      if (d.podle !== 'createdDt') return { stav: 'ok', rezervace: [] }
      return { stav: 'ok', rezervace: [rezervace(1), rezervace(2, { dateTime: '2026-11-20T19:00:00' }), rezervace(1), rezervace(3, { dateTime: { date: '2026-11-20', time: '19:00' } })] }
    },
  }
  const v = await probehnoutChoice({ api, token: TOKEN, varSymbol: '1', kurzor: {}, tedMs: START, pockatNaDotaz: async () => true, smiMimoFrontu: () => true, zapsat: z.fn })
  ok('bez pásma: NEZAPSÁNO (2 ze 4), zapsaná jen platná a jednou', z.zapsane.length === 1 && z.zapsane[0].externi_id === rezervace(1)._id)
  const hlaska = chybaBehu(v) ?? ''
  ok(`… a OHLÁŠENO u napojení: „${hlaska}“`, v.preskocene.pocet === 2 && /čas bez časového pásma 2×/.test(hlaska) && hlaska.includes(rezervace(2)._id))
  ok('… bez osobních údajů hosta v hlášce', !hlaska.includes('Host 2') && !hlaska.includes('+420'))
  ok('… česky správně (2 rezervace, 1 rezervace, 5 rezervací)', hlaska.startsWith('Nezapsaly se 2 rezervace z Choice')
    && chybaBehu({ ...v, preskocene: { pocet: 1, priklad: null, duvody: { 'bez-id': 1 } } }).startsWith('Nezapsala se 1 rezervace')
    && chybaBehu({ ...v, preskocene: { pocet: 5, priklad: null, duvody: { 'bez-id': 5 } } }).startsWith('Nezapsalo se 5 rezervací'))
  const vsude = await probehnoutChoice({ api: { nacistStranku: async () => ({ stav: 'ok', rezervace: [rezervace(2, { dateTime: '2026-11-20T19:00:00' })] }) },
    token: TOKEN, varSymbol: '1', kurzor: {}, tedMs: START, pockatNaDotaz: async () => true, smiMimoFrontu: () => true, zapsat: zapisDoPameti().fn })
  ok('tatáž vadná rezervace v blízku, nových i okně se ohlásí jednou', vsude.dotazu === 3 && vsude.preskocene.pocet === 1)

  const spatnyZapis = async () => ({ stav: 'chyba', duvod: 'Zápis rezervací do Foodtabu selhal (XX000) — zkusí se příště.' })
  const v2 = await probehnoutChoice({ api: { nacistStranku: async () => ({ stav: 'ok', rezervace: [rezervace(1)] }) }, token: TOKEN, varSymbol: '1',
    kurzor: {}, tedMs: START, pockatNaDotaz: async () => true, smiMimoFrontu: () => true, zapsat: spatnyZapis })
  ok('nepovedený zápis → chyba a kurzor se neposune', v2.konec === 'chyba' && !v2.kurzor.nove_od && v2.uspesnych === 0)

  const plna = { nacistStranku: async (_t, d) => ({ stav: 'ok', rezervace: d.podle === 'bookingDt' && d.stranka >= 1000 ? Array.from({ length: 100 }, (_, i) => rezervace(i)) : [] }) }
  const v3 = await probehnoutChoice({ api: plna, token: TOKEN, varSymbol: '1',
    kurzor: precistKurzor({ okno: { od: '2026-10-24T06:00:00.000Z', do: '2027-04-23T18:00:00.000Z', stranka: 1000, zahajeno: new Date(START).toISOString() } }),
    tedMs: START, pockatNaDotaz: async () => true, smiMimoFrontu: () => true, zapsat: zapisDoPameti().fn })
  ok('za stránkou 1000 (strop Choice) se nepokračuje, ohlásí se', v3.konec === 'chyba' && /víc než 100000/.test(v3.duvod))
}

/* ===================================================================== */
console.log('\n== 6. Server: fronta, zápis, „připojeno“ jen po testu ==\n')

/**
 * Podstrčená databáze: tabulky v paměti a supabase-js řetězec nad nimi
 * (select/insert/update, eq/neq/is, `sloupec->>klíč`). Rpc podle `svet.rpc`.
 */
function databaze(tabulky = {}, ted = () => Date.now()) {
  const svet = { tabulky, rpcVolani: [], rpc: {}, zmeny: [] }
  const hodnota = (radek, sloupec) => {
    const [s, k] = sloupec.split('->>')
    const v = radek[s]
    return k === undefined ? v : v && typeof v === 'object' ? (v[k] === undefined || v[k] === null ? null : String(v[k])) : null
  }
  // Chybějící sloupec je v databázi NULL (`not … is null` ho nepustí).
  const sedi = (radek, filtry) => filtry.every(([op, s, v]) =>
    op === 'eq' ? hodnota(radek, s) === v : op === 'neq' ? hodnota(radek, s) !== v : op === 'is' ? hodnota(radek, s) === v
      : op === 'in' ? v.includes(hodnota(radek, s))
      : op === 'not-is' ? (hodnota(radek, s) ?? null) !== v : (() => { throw new Error(`podstrčená databáze neumí filtr ${op}`) })())
  const zpracovat = (q) => {
    const t = (svet.tabulky[q.tabulka] ??= [])
    if (q.op === 'insert') {
      // Výchozí hodnoty jako v databázi (synchronizace_behy.zahajeno_kdy default now()).
      const radky = (Array.isArray(q.data) ? q.data : [q.data]).map((r) => ({ id: r.id ?? `beh-${t.length + 1}`, zahajeno_kdy: new Date(ted()).toISOString(), ...r }))
      if (q.tabulka === 'synchronizace_behy' && radky.some((r) => r.stav === 'bezi' && t.some((x) => x.stav === 'bezi' && x.integrace_pripojeni_id === r.integrace_pripojeni_id))) {
        return { data: null, error: { code: '23505', message: 'duplicate' } }
      }
      t.push(...radky)
      svet.zmeny.push({ tabulka: q.tabulka, op: 'insert', data: radky })
      return { data: q.jeden ? radky[0] : radky, error: null }
    }
    let radky = t.filter((r) => sedi(r, q.filtry))
    if (q.op === 'update') {
      for (const r of radky) Object.assign(r, structuredClone(q.data))
      svet.zmeny.push({ tabulka: q.tabulka, op: 'update', data: structuredClone(q.data), filtry: q.filtry, pocet: radky.length })
    }
    if (q.razeni) radky = [...radky].sort((a, b) => String(b[q.razeni]).localeCompare(String(a[q.razeni])))
    if (q.limit) radky = radky.slice(0, q.limit)
    if (q.jeden) return { data: radky[0] ?? null, error: null }
    return { data: radky, error: null }
  }
  const retez = (tabulka) => {
    const q = { tabulka, op: 'select', filtry: [], jeden: false, razeni: null, limit: null, data: null }
    const b = {
      select: () => b,
      insert: (d) => ((q.op = 'insert'), (q.data = d), b),
      update: (d) => ((q.op = 'update'), (q.data = d), b),
      eq: (s, v) => (q.filtry.push(['eq', s, v]), b),
      neq: (s, v) => (q.filtry.push(['neq', s, v]), b),
      is: (s, v) => (q.filtry.push(['is', s, v]), b),
      in: (s, v) => (q.filtry.push(['in', s, [...v]]), b),
      not: (s, op, v) => (q.filtry.push([`not-${op}`, s, v]), b),
      order: (s) => ((q.razeni = s), b),
      limit: (n) => ((q.limit = n), b),
      maybeSingle: () => ((q.jeden = true), b),
      single: () => ((q.jeden = true), b),
      then: (hotovo, chyba) => Promise.resolve().then(() => zpracovat(q)).then(hotovo, chyba),
    }
    return b
  }
  svet.klient = {
    from: retez,
    rpc: async (jmeno, args) => {
      svet.rpcVolani.push({ jmeno, args })
      const f = svet.rpc[jmeno]
      return f ? f(args) : { data: null, error: { code: 'PGRST202', message: 'neznámá funkce' } }
    },
  }
  return svet
}

globalThis.__choiceTest = { klient: null, rozsifrovat: (s) => (s === 'sifra-ok' ? { token: TOKEN } : s === 'sifra-ok-2' ? { token: TOKEN + '-2' } : (() => { throw new Error('šifra') })()) }
const SYNC = await nactiModul('lib/rezervace-choice-sync.ts', [
  ['server-only', PRAZDNY],
  ['./supabase/uloha.ts', js('export function klientUlohy() { return globalThis.__choiceTest.klient }')],
  ['./integrace-klice.ts', js('export function rozsifrovat(s) { return globalThis.__choiceTest.rozsifrovat(s) }')],
  ['./supabase/dotaz.ts', js("export function funkceNeexistuje(e) { return e?.code === 'PGRST202' || e?.code === '42883' }")],
])

function pripojeni(id, x = {}) {
  return { id, tenant_id: FIRMA, branch_id: POBOCKA, oblast: 'rezervace', poskytovatel: 'choice', stav: 'pripojeno', odpojeno_kdy: null,
    posledni_sync_kdy: null, externi_ucet: { domena: 'cerna-perla.choiceqr.com', var_symbol: '12345' }, ...x }
}

/**
 * Svět pro synchronizaci: databáze, fronta se stejnou aritmetikou jako SQL, Choice s rezervacemi, virtuální hodiny.
 * `fronta: false` = databáze bez front vůbec (před 20261031100000), `uloha: false` = před 20261102100000.
 */
function svetSynchronizace({ pripojeniRadky, sifry = { [ID_PRIPOJENI]: 'sifra-ok' }, choice = () => odpoved(200, []), fronta = true, uloha = true, overeni = fronta ? 'ano' : 'ne', opakovany = uloha, zapis } = {}) {
  const START = Date.UTC(2026, 9, 25, 18, 0, 0)
  const h = hodinyAFronta(START)
  const db = databaze({
    integrace_pripojeni: pripojeniRadky ?? [pripojeni(ID_PRIPOJENI)],
    integrace_tajemstvi: Object.entries(sifry).map(([pripojeni_id, sifra]) => ({ pripojeni_id, sifra })),
    synchronizace_behy: [],
  }, () => h.ted)
  if (fronta) funkceFronty(db, h, { uloha, overeni, opakovany })
  else if (overeni === 'chyba') db.rpc.rezervace_choice_zabrat_overeni = () => ({ data: null, error: { code: 'XX000', message: 'odstup spadl' } })
  db.rpc.rezervace_importovat_zdroj = zapis ?? (({ p_radky }) => ({ data: { nove: p_radky.length, zmenene: 0, beze_zmeny: 0, zastarale: 0 }, error: null }))
  const dotazy = []
  const prostredi = {
    ted: () => h.ted,
    spat: async (ms) => { h.ted += ms },
    fetch: async (url, init) => {
      const nejblizsiFronta = db.rpcVolani.filter((r) => r.jmeno === 'rezervace_choice_zabrat_dotaz').length
      dotazy.push({ cas: h.ted, url: String(url), init, frontaPred: nejblizsiFronta })
      h.ted += 250
      return choice(String(url), init)
    },
  }
  globalThis.__choiceTest.klient = db.klient
  return { db, h, dotazy, prostredi, START }
}

/** Zachytí výpisy do konzole (token v nich nesmí být). */
async function sVypisy(fn) {
  const vypisy = []
  const puvodni = { log: console.log, error: console.error, warn: console.warn }
  console.log = console.error = console.warn = (...a) => vypisy.push(a.map(String).join(' '))
  try {
    return { vysledek: await fn(), vypisy }
  } finally {
    Object.assign(console, puvodni)
  }
}

{
  const choice = (url) => {
    const u = new URL(url)
    const okno = u.searchParams.get('periodField') === 'bookingDt' && u.searchParams.get('till') > '2027'
    const stranka = Number(u.searchParams.get('page'))
    if (!okno) return odpoved(200, [rezervace(1)])
    return odpoved(200, Array.from({ length: stranka < 3 ? 100 : 20 }, (_, i) => rezervace(stranka * 1000 + i)))
  }
  const s = svetSynchronizace({ choice })
  const { vysledek: v, vypisy } = await sVypisy(() => SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi }))
  ok(`běh doběhl: ${v.stav}, ${v.dotazu} dotazů, ${v.nacteno} rezervací`, v.stav === 'ok' && v.dotazu === 5 && v.nacteno === 222)
  ok('každý dotaz na Choice měl PŘED SEBOU zabrání ve frontě (fronta v databázi, ne uspání v procesu)',
    s.dotazy.every((d, i) => d.frontaPred === i + 1))
  const rozestupy = s.dotazy.slice(1).map((d, i) => d.cas - s.dotazy[i].cas)
  ok(`rozestup mezi dotazy ≥ 5 s (${rozestupy.join(', ')} ms)`, rozestupy.every((r) => r >= 5000))
  ok('rozestup chce fronta 5,5 s (nikdy pod 5 s) a za firmu připojení', s.db.rpcVolani.filter((r) => r.jmeno === 'rezervace_choice_zabrat_dotaz')
    .every((r) => r.args.p_rozestup_ms === 5500 && r.args.p_tenant === FIRMA))
  ok('dotazy jen GET na /bookings/list s Bearer tokenem', s.dotazy.every((d) => d.init.method === 'GET' && d.url.startsWith(`${API_CHOICE}/bookings/list?`) && d.init.headers.authorization === `Bearer ${TOKEN}`))
  const zapisy = s.db.rpcVolani.filter((r) => r.jmeno === 'rezervace_importovat_zdroj')
  ok('zápis přes rezervace_importovat_zdroj s id připojení (stejná cesta jako příjmové API a CSV)',
    zapisy.length === 5 && zapisy.every((r) => r.args.p_pripojeni === ID_PRIPOJENI && r.args.p_radky.every((x) => x.zacatek.endsWith('Z'))))
  const p = s.db.tabulky.integrace_pripojeni[0]
  ok('u napojení: čas posledního načtení, počet, žádná chyba, kurzor po dokončení okna',
    p.posledni_sync_kdy === new Date(s.h.ted).toISOString() && p.posledni_sync_pocet_radku === 222 && p.posledni_chyba === null
    && p.externi_ucet.kurzor?.okno_hotovo_kdy && !p.externi_ucet.kurzor.okno && p.externi_ucet.var_symbol === '12345')
  ok('stav napojení běh nemění (zůstává ověřené)', p.stav === 'pripojeno')
  const behy = s.db.tabulky.synchronizace_behy
  ok('běh zapsaný v synchronizace_behy jako hotový (zámek proti souběhu)', behy.length === 1 && behy[0].stav === 'hotovo' && behy[0].dokonceno_kdy)
  ok('token není v žádném výpisu ani u napojení', !vypisy.some((x) => x.includes(TOKEN)) && !JSON.stringify(s.db.tabulky.integrace_pripojeni).includes(TOKEN))

  // Druhý běh hned po prvním: „Načíst teď“ s minutovým odstupem se nepustí.
  const hned = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.h.ted + 50_000, nejmeneOdMinulehoMs: 60_000, prostredi: s.prostredi })
  ok('„Načíst teď“ hned po předchozím běhu → přeskočeno, žádný dotaz', hned.stav === 'preskoceno' && s.dotazy.length === 5)
}

{
  // Dvě pobočky jedna po druhé (jako úloha) — fronta drží rozestup i mezi nimi.
  const DRUHE = '99999999-2222-3333-4444-555555555555'
  const s = svetSynchronizace({
    pripojeniRadky: [pripojeni(ID_PRIPOJENI), pripojeni(DRUHE, { branch_id: 'bbbbbbbb-0000-0000-0000-000000000099', externi_ucet: { var_symbol: '777' } })],
    sifry: { [ID_PRIPOJENI]: 'sifra-ok', [DRUHE]: 'sifra-ok-2' },
  })
  await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi })
  const prvni = s.dotazy.length
  await SYNC.synchronizovatChoice(DRUHE, { konecMs: s.h.ted + 57_000, prostredi: s.prostredi })
  const prechod = s.dotazy[prvni].cas - s.dotazy[prvni - 1].cas
  ok(`mezi poslední stránkou jedné pobočky a první druhé ≥ 5 s (${prechod} ms)`, prvni === 3 && s.dotazy.length === 6 && prechod >= 5000)
  ok('každá pobočka svým tokenem', s.dotazy.slice(0, 3).every((d) => d.init.headers.authorization === `Bearer ${TOKEN}`)
    && s.dotazy.slice(3).every((d) => d.init.headers.authorization === `Bearer ${TOKEN}-2`))
}

{
  // Fronta v databázi chybí (kód před migrací) → na Choice se NESAHÁ.
  const s = svetSynchronizace({ fronta: false })
  const v = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi })
  ok('bez fronty v databázi: žádný dotaz na Choice', s.dotazy.length === 0 && v.stav === 'chyba')
  ok('… a u napojení: čeká na migraci 20261031100000', /20261031100000/.test(s.db.tabulky.integrace_pripojeni[0].posledni_chyba ?? ''))
  ok('… běh zapsaný jako chyba (zámek se uvolnil)', s.db.tabulky.synchronizace_behy[0]?.stav === 'chyba')
}

{
  // 429 → omezeno (úloha nezkouší další pobočky), běh chyba, důvod u napojení.
  let n = 0
  const s = svetSynchronizace({ choice: () => (++n === 2 ? odpoved(429, {}) : odpoved(200, [rezervace(n)])) })
  const v = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi })
  ok('429 → omezeno, žádný další dotaz', v.omezeno && s.dotazy.length === 2)
  ok('… důvod u napojení a stav zůstal ověřený', /429/.test(s.db.tabulky.integrace_pripojeni[0].posledni_chyba) && s.db.tabulky.integrace_pripojeni[0].stav === 'pripojeno')
  ok('… první stránka se zapsala a čas načtení se posunul', s.db.tabulky.integrace_pripojeni[0].posledni_sync_kdy !== null)
}

{
  // 401 → vyžaduje pozornost, „připojeno“ pryč (databáze by ho bez testu nepustila).
  const s = svetSynchronizace({ choice: () => odpoved(401, {}) })
  await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi })
  const p = s.db.tabulky.integrace_pripojeni[0]
  ok('401 → „vyžaduje pozornost“, test neplatí, u napojení že to Foodtab zkusí znovu sám', p.stav === 'vyzaduje_pozornost' && p.posledni_test_ok === false
    && (p.posledni_chyba ?? '').includes(VETA_OPAKOVANI))

  const bezTokenu = svetSynchronizace({ sifry: {} })
  await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: bezTokenu.START + 57_000, prostredi: bezTokenu.prostredi })
  ok('chybí token → žádný dotaz, „vyžaduje pozornost“', bezTokenu.dotazy.length === 0 && bezTokenu.db.tabulky.integrace_pripojeni[0].stav === 'vyzaduje_pozornost')

  const neovereny = svetSynchronizace({ pripojeniRadky: [pripojeni(ID_PRIPOJENI, { stav: 'nepripojeno' })] })
  const v = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: neovereny.START + 57_000, prostredi: neovereny.prostredi })
  ok('neověřené připojení → přeskočeno, žádný dotaz ani zámek', v.stav === 'preskoceno' && neovereny.dotazy.length === 0 && neovereny.db.tabulky.synchronizace_behy.length === 0)
}

{
  // Jedna vadná rezervace (databáze 23514) nesmí shodit celou stránku.
  const s = svetSynchronizace({
    choice: (url) => (new URL(url).searchParams.get('periodField') === 'createdDt' ? odpoved(200, [rezervace(1), rezervace(2), rezervace(3)]) : odpoved(200, [])),
    zapis: ({ p_radky }) => (p_radky.some((r) => r.externi_id === rezervace(2)._id)
      ? { data: null, error: { code: '23514', message: 'check' } }
      : { data: { nove: p_radky.length, zmenene: 0, beze_zmeny: 0, zastarale: 0 }, error: null }),
  })
  await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi })
  const jednotlive = s.db.rpcVolani.filter((r) => r.jmeno === 'rezervace_importovat_zdroj' && r.args.p_radky.length === 1)
  ok('vadná dávka → zápis po jedné, ostatní se zapsaly', jednotlive.length === 3)
  ok('… a odmítnutá je u napojení s _id', (s.db.tabulky.integrace_pripojeni[0].posledni_chyba ?? '').includes(rezervace(2)._id))
}

{
  // „Připojeno“ jen po úspěšném testu — spuštěním, ne čtením textu.
  const zkus = async (test) => {
    const db = databaze({ integrace_pripojeni: [pripojeni(ID_PRIPOJENI, { stav: 'nepripojeno', posledni_test_ok: null })] })
    await SYNC.zapsatVysledekTestu(db.klient, ID_PRIPOJENI, test)
    return { radek: db.tabulky.integrace_pripojeni[0], zmeny: db.zmeny }
  }
  const dobre = await zkus({ stav: 'ok' })
  ok('úspěšný test → „pripojeno“ spolu s posledni_test_ok = true', dobre.radek.stav === 'pripojeno' && dobre.radek.posledni_test_ok === true && dobre.radek.posledni_chyba === null)
  const neuspechy = [
    { stav: 'chyba', druh: 'pristup', duvod: 'Choice odmítl přístup (401).' },
    { stav: 'chyba', druh: 'data', duvod: 'nečekaný tvar' },
    { stav: 'chyba', druh: 'docasna', duvod: 'Choice neodpověděl' },
    { stav: 'chyba', druh: 'limit', duvod: '429' },
    { stav: 'chyba', druh: 'fronta', duvod: 'fronta' },
    { stav: 'chyba', druh: 'cas', duvod: 'čas' },
  ]
  const vysledky = await Promise.all(neuspechy.map(zkus))
  ok('ŽÁDNÝ neúspěšný test „pripojeno“ nezapíše', vysledky.every((x) => x.radek.stav !== 'pripojeno' && !JSON.stringify(x.zmeny).includes('"pripojeno"')))
  ok('odmítnutý přístup / nesmysl → „chyba“ s testem false', vysledky[0].radek.stav === 'chyba' && vysledky[0].radek.posledni_test_ok === false && vysledky[1].radek.stav === 'chyba')
  ok('dočasný výpadek, 429, fronta → stav se nemění, jen důvod', vysledky.slice(2).every((x) => x.radek.stav === 'nepripojeno' && x.radek.posledni_chyba))
  const pripojene = databaze({ integrace_pripojeni: [pripojeni(ID_PRIPOJENI)] })
  await SYNC.zapsatVysledekTestu(pripojene.klient, ID_PRIPOJENI, neuspechy[2])
  ok('připojené připojení kvůli výpadku Choice nespadne', pripojene.tabulky.integrace_pripojeni[0].stav === 'pripojeno')
}

{
  // Živý test jde frontou a jen na GET /bookings/list?page=1&perPage=1.
  const s = svetSynchronizace({ choice: () => odpoved(200, []) })
  const t = await SYNC.otestovatToken(TOKEN, FIRMA, s.START + 57_000, s.prostredi)
  ok('živý test: fronta, pak GET ?page=1&perPage=1', t.stav === 'ok' && s.dotazy.length === 1 && s.dotazy[0].frontaPred === 1 && s.dotazy[0].url === ADRESA_TESTU)
  const bez = svetSynchronizace({ fronta: false })
  const t2 = await SYNC.otestovatToken(TOKEN, FIRMA, bez.START + 57_000, bez.prostredi)
  ok('… bez fronty v databázi se netestuje vůbec (žádný dotaz)', t2.stav === 'chyba' && t2.druh === 'fronta' && bez.dotazy.length === 0)
  const s3 = svetSynchronizace({ choice: () => odpoved(401, {}) })
  const t3 = await SYNC.otestovatToken(TOKEN, FIRMA, s3.START + 57_000, s3.prostredi)
  ok('… 401 → přístup', t3.stav === 'chyba' && t3.druh === 'pristup')
}

const CIZI_FIRMA = 'eeeeeeee-0000-0000-0000-000000000009'

/* Souběžné kliky (osm „Ověřit znovu“ jedné firmy, šest firem naráz) se
   od migrace 20261102100000 zkoušejí v oddílu 6a v plánovači
   virtuálního času: tlačítko, které se nevejde, jednou počká a zkusí to
   znovu, a to sdílené hodiny bez plánovače neumí. */
const firmaKliku = (i) => `f${i}ffffff-0000-0000-0000-000000000000`
const zabraniFronty = (s) => s.db.rpcVolani.filter((r) => r.jmeno === 'rezervace_choice_zabrat_dotaz')
const zabraniUlohy = (s) => s.db.rpcVolani.filter((r) => r.jmeno === 'rezervace_choice_zabrat_dotaz_ulohy')
const zabraniOvereni = (s) => s.db.rpcVolani.filter((r) => r.jmeno === 'rezervace_choice_zabrat_overeni')
const TRI_ROZESTUPY = 3 * ROZESTUP_DOTAZU_MS
/** Tlačítko (callback, Ověřit znovu, Načíst teď) chce frontu za firmu, nejvýš dva rozestupy, a vstup úlohy nepoužije. */
const jakoTlacitko = (s, firma = FIRMA) => [...zabraniFronty(s), ...zabraniOvereni(s)].length > 0
  && [...zabraniFronty(s), ...zabraniOvereni(s)].every((r) => r.args.p_tenant === firma && r.args.p_nejdele_cekat_ms <= 2 * ROZESTUP_DOTAZU_MS)
  && zabraniUlohy(s).length === 0

{
  /* Nezávislé ověření 26. 10.: se stropem JEDEN rozestup se tlačítko
     nevešlo do fronty ani vedle JEDINÉHO běžícího načítání jiné firmy.
     Běh (úloha) si další dotaz zabírá hned po odpovědi na předchozí, tedy
     o rozestup dopředu — fronta je pak volná až za ~11 s minus doba
     odpovědi. Prošlo jen 9–36 % okamžiků: callback po připojení skončil
     „ověřit později“ (připojení zůstalo neověřené), „Ověřit znovu“ i
     „Načíst teď“ hlásily „zkuste za chvíli“. Tady se každé tlačítko
     pustí v KAŽDÉ fázi cyklu takového běhu (krok 100 ms přes celý
     rozestup, různé doby odpovědi) a musí projít vždy.

     Nezávislé ověření po sloučení #162: strop u callbacku
     (otestovatToken) nehlídalo nic — se „čekej jako úloha“ by test
     prošel taky. Proto u KAŽDÉHO tlačítka i to, s čím se do fronty
     ptá: za firmu, nejvýš dva rozestupy, nikdy vstupem úlohy. */
  const ROZ = ROZESTUP_DOTAZU_MS
  const neproslo = { 'callback (test tokenu)': [], 'Ověřit znovu': [], 'Načíst teď': [] }
  const necekaloJakoTlacitko = { 'callback (test tokenu)': [], 'Ověřit znovu': [], 'Načíst teď': [] }
  let pokusu = 0
  for (const odpovedMs of [250, 1_000, 2_500, 5_000]) {
    for (let faze = 0; faze < ROZ; faze += 100) {
      for (const druh of Object.keys(neproslo)) {
        const s = svetSynchronizace({ choice: () => odpoved(200, []) })
        // Běh cizí firmy: dotaz v START, odpověď a zápis za `odpovedMs`,
        // hned další zabrání (slot START + ROZ, fronta volná až START + 2·ROZ).
        // Fáze `faze` ms po jeho dotazu; další zabírá až v START + ROZ + odpovedMs.
        s.h.zabratUlohou(ROZ, 120_000)
        if (faze >= odpovedMs) {
          s.h.ted = s.START + odpovedMs
          s.h.zabratUlohou(ROZ, 120_000)
        }
        s.h.ted = s.START + faze
        let proslo
        if (druh === 'callback (test tokenu)') {
          const t = await SYNC.otestovatToken(TOKEN, FIRMA, s.h.ted + 57_000, s.prostredi)
          proslo = t.stav === 'ok'
        } else if (druh === 'Ověřit znovu') {
          const t = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, s.h.ted + 50_000, s.prostredi)
          proslo = t !== 'brzy' && t.stav === 'ok'
        } else {
          const v = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.h.ted + 50_000, nejmeneOdMinulehoMs: 60_000, prostredi: s.prostredi })
          proslo = v.dotazu > 0
        }
        pokusu++
        if (!proslo || s.dotazy.length === 0) neproslo[druh].push(`${odpovedMs}/${faze}`)
        if (!jakoTlacitko(s)) necekaloJakoTlacitko[druh].push(`${odpovedMs}/${faze}`)
      }
    }
  }
  for (const [druh, kde] of Object.entries(neproslo)) {
    ok(`vedle JEDNOHO běžícího načítání jiné firmy projde ${druh} ve VŠECH fázích jeho cyklu (${pokusu / 3} okamžiků; neprošlo ${kde.length}${kde.length ? ', např. odpověď/fáze ' + kde.slice(0, 3).join(', ') + ' ms' : ''})`,
      kde.length === 0)
    const jinak = necekaloJakoTlacitko[druh]
    ok(`… ${druh} se do fronty ptá jako tlačítko: za firmu, čekat nejvýš dva rozestupy, ne vstupem úlohy (jinak ${jinak.length}×)`,
      jinak.length === 0)
  }
}

{
  // Živý test tokenu: dotaz odejde nejpozději REZERVA (20 s) před tvrdým
  // koncem — Choice má na odpověď 15 s a po ní se ještě zapisuje výsledek
  // (callback: konec = začátek + 57 s, „Ověřit znovu“: + 50 s). Čísla
  // natvrdo, ne z konstanty: hlídá se i REZERVA_DOTAZU_MS = 0.
  const s = svetSynchronizace({ choice: () => odpoved(200, []) })
  s.h.dalsi = s.START + 4_000
  const t = await SYNC.otestovatToken(TOKEN, FIRMA, s.START + 22_000, s.prostredi)
  ok('živý test: fronta volná až 18 s před tvrdým koncem → na Choice NEJDE („zkuste za chvíli“), žádný dotaz bez rezervy',
    t.stav === 'chyba' && t.druh === 'cas' && s.dotazy.length === 0)
  const s2 = svetSynchronizace({ choice: () => odpoved(200, []) })
  s2.h.dalsi = s2.START + 1_000
  const t2 = await SYNC.otestovatToken(TOKEN, FIRMA, s2.START + 22_000, s2.prostredi)
  ok(`… volná 21 s před koncem → test proběhne (dotaz v ${s2.dotazy[0] ? (s2.dotazy[0].cas - s2.START) / 1000 : '—'} s, konec ve 22 s)`,
    t2.stav === 'ok' && s2.dotazy.length === 1 && s2.dotazy[0].cas <= s2.START + 22_000 - 20_000)

  /* Nezávislé ověření PR #163 (nález 5): totéž u „Ověřit znovu“, a to po
     OPAKOVÁNÍ. overitZnovu má vlastní smyčku opakování; kdyby strop
     čekání spočítala jen jednou před ní, druhé volání by databázi poslalo
     starý strop (2 s) a test by odešel až po čekání — za hranicí 20 s
     před koncem. Kontrola výš to u overitZnovu nevidí (jde přes
     otestovatToken). Tady: fronta volná až 18 s před koncem → databáze
     řekne „znovu za 2 s“, server počká a podruhé smí čekat už jen 0 ms →
     na Choice nejde. */
  const s3 = svetSynchronizace({ choice: () => odpoved(200, []) })
  s3.h.dalsi = s3.START + 4_000
  const t3 = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, s3.START + 22_000, s3.prostredi)
  const stropy = zabraniOvereni(s3).map((r) => r.args.p_nejdele_cekat_ms)
  ok(`„Ověřit znovu“ dostane „zkusit znovu“, počká a po čekání už na Choice NEJDE (strop při 1. a 2. volání: ${stropy.join(' a ')} ms; dotazů ${s3.dotazy.length})`,
    t3 !== 'brzy' && t3.stav === 'chyba' && t3.druh === 'cas' && s3.dotazy.length === 0
    && stropy.length === 2 && stropy[0] === 2_000 && stropy[1] === 0)
  const s4 = svetSynchronizace({ choice: () => odpoved(200, []) })
  s4.h.dalsi = s4.START + 1_000
  const t4 = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, s4.START + 22_000, s4.prostredi)
  ok(`… volná 21 s před koncem → „Ověřit znovu“ proběhne (dotaz v ${s4.dotazy[0] ? (s4.dotazy[0].cas - s4.START) / 1000 : '—'} s)`,
    t4 !== 'brzy' && t4.stav === 'ok' && s4.dotazy.length === 1 && s4.dotazy[0].cas <= s4.START + 22_000 - 20_000)
}

{
  // „Ověřit znovu“ na připojení nejvýš jednou za minutu — odstup drží
  // databáze (rezervace_choice_zabrat_overeni), ne registr; odstup
  // a dotaz ve frontě rozhoduje JEDNÍM voláním.
  const s = svetSynchronizace({ choice: () => odpoved(200, []) })
  const t1 = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, s.START + 50_000, s.prostredi)
  const frontaPo1 = { dalsi: s.h.dalsi, firmy: JSON.stringify([...s.h.firmy]) }
  const t2 = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, s.h.ted + 50_000, s.prostredi)
  ok('„Ověřit znovu“: první test proběhne', t1 !== 'brzy' && t1.stav === 'ok' && s.dotazy.length === 1)
  ok('… druhé hned po něm → „brzy“: fronta ani Choice se nedotkly',
    t2 === 'brzy' && s.dotazy.length === 1 && s.h.dalsi === frontaPo1.dalsi && JSON.stringify([...s.h.firmy]) === frontaPo1.firmy)
  s.h.ted += 61_000
  const t3 = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, s.h.ted + 50_000, s.prostredi)
  ok('… po minutě zase proběhne', t3 !== 'brzy' && t3.stav === 'ok' && s.dotazy.length === 2)
  ok('odstup i dotaz jedním voláním databáze: za připojení a jeho firmu, na minutu, tlačítko čeká nejvýš 11 s',
    zabraniOvereni(s).length === 3 && zabraniOvereni(s).every((r) => r.args.p_pripojeni === ID_PRIPOJENI && r.args.p_tenant === FIRMA
      && r.args.p_odstup_ms === 60_000 && r.args.p_rozestup_ms === ROZESTUP_DOTAZU_MS && r.args.p_nejdele_cekat_ms <= 2 * ROZESTUP_DOTAZU_MS))
  ok('… a fronta zvlášť se nezabírá (nic mimo odstup)', zabraniFronty(s).length === 0)
  const bez = svetSynchronizace({ fronta: false })
  const t4 = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, bez.START + 50_000, bez.prostredi)
  ok('bez funkcí v databázi (před migrací) se netestuje: „čeká na migraci“, žádný dotaz',
    t4 !== 'brzy' && t4.stav === 'chyba' && t4.druh === 'fronta' && /20261031100000/.test(t4.duvod) && bez.dotazy.length === 0)
}

{
  /* Nezávislé ověření 26. 10.: dosavadní kontrola „bez funkce odstupu se
     netestuje“ brala svět BEZ fronty i bez odstupu — „při chybě odstupu
     otestuj stejně“ (fail-open) pak prošlo, protože selhala i fronta.
     Tady fronta JE, chybí (nebo padá) jen odstup: nesmí se zabrat nic
     ve frontě a na Choice nesmí odejít nic. */
  for (const [overeni, popis, hlaska] of [['ne', 'chybí (před migrací)', /20261031100000/], ['chyba', 'padá (500)', /selhala/]]) {
    const s = svetSynchronizace({ choice: () => odpoved(200, []), overeni })
    const t = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, s.START + 50_000, s.prostredi)
    ok(`fronta v databázi je, funkce odstupu ${popis} → chyba fronty, ŽÁDNÉ zabrání fronty ani dotaz na Choice`,
      t !== 'brzy' && t.stav === 'chyba' && t.druh === 'fronta' && hlaska.test(t.duvod)
      && zabraniOvereni(s).length === 1 && zabraniFronty(s).length === 0 && s.h.dalsi === -Infinity && s.dotazy.length === 0)
  }
}

{
  /* Nezávislé ověření 26. 10.: odstup se dřív zabíral PŘED frontou a zvlášť.
     Když se dotaz do fronty nevešel, minuta propadla bez jediného dotazu
     a další klik dostal „ověřovalo se před chvílí“. */
  const s = svetSynchronizace({ choice: () => odpoved(200, []) })
  s.h.dalsi = s.START + 30_000 // fronta zabraná na 30 s dopředu (víc běhů naráz)
  const t1 = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, s.START + 50_000, s.prostredi)
  ok('„Ověřit znovu“ při plné frontě → „zkuste za chvíli“, žádný dotaz', t1 !== 'brzy' && t1.stav === 'chyba' && t1.druh === 'cas' && s.dotazy.length === 0)
  s.h.dalsi = -Infinity
  s.h.ted += 2_000
  const t2 = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, s.h.ted + 50_000, s.prostredi)
  ok(`… o 2 s později s volnou frontou proběhne — odstup se nespotřeboval (${t2 === 'brzy' ? '„brzy“' : t2.stav})`,
    t2 !== 'brzy' && t2.stav === 'ok' && s.dotazy.length === 1)
  const pozde = svetSynchronizace({ choice: () => odpoved(200, []) })
  const t3 = await SYNC.overitZnovu(TOKEN, FIRMA, ID_PRIPOJENI, pozde.START + 19_000, pozde.prostredi)
  ok('… a když už dotaz odejít nesmí (méně než 20 s do konce), do databáze se vůbec nejde',
    t3 !== 'brzy' && t3.stav === 'chyba' && t3.druh === 'cas' && zabraniOvereni(pozde).length === 0 && pozde.dotazy.length === 0)
}

{
  /* Nezávislé ověření 26. 10.: „Načíst teď“, které se do fronty nevešlo
     (0 dotazů), zapsalo běh — a podle něj pořadí úlohy
     (`choiceKSynchronizaci`) připojení odsunulo na konec, jako by se
     právě načetlo. Běh bez dotazu teď pořadí nepočítá. */
  const DRUHE = '99999999-2222-3333-4444-555555555555'
  const s = svetSynchronizace({
    pripojeniRadky: [pripojeni(ID_PRIPOJENI), pripojeni(DRUHE, { tenant_id: CIZI_FIRMA, branch_id: 'bbbbbbbb-0000-0000-0000-000000000098', externi_ucet: { var_symbol: '777' } })],
    sifry: { [ID_PRIPOJENI]: 'sifra-ok', [DRUHE]: 'sifra-ok-2' },
  })
  await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi })
  s.h.ted += 120_000
  await SYNC.synchronizovatChoice(DRUHE, { konecMs: s.h.ted + 57_000, prostredi: s.prostredi })
  ok('výchozí pořadí: dřív načtené připojení první', JSON.stringify(await SYNC.choiceKSynchronizaci()) === JSON.stringify([ID_PRIPOJENI, DRUHE]))
  s.h.ted += 120_000
  s.h.dalsi = s.h.ted + 60_000 // fronta plná
  const dotazuPred = s.dotazy.length
  const v = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.h.ted + 50_000, nejmeneOdMinulehoMs: 60_000, prostredi: s.prostredi })
  ok('„Načíst teď“ při plné frontě: 0 dotazů, „pokračuje“', v.dotazu === 0 && v.pokracovani && s.dotazy.length === dotazuPred)
  const poradi = await SYNC.choiceKSynchronizaci()
  ok(`… a připojení v pořadí úlohy NEODSUNULO — pořád první (${poradi.map((id) => (id === ID_PRIPOJENI ? 'tohle' : 'druhé')).join(', ')})`,
    JSON.stringify(poradi) === JSON.stringify([ID_PRIPOJENI, DRUHE]))
  const behy = s.db.tabulky.synchronizace_behy.filter((b) => b.integrace_pripojeni_id === ID_PRIPOJENI)
  ok('… běh bez dotazu je dokončený (zámek uvolněný) s prázdným počtem nových řádků; běh s dotazy má počet',
    behy.length === 2 && behy[1].stav === 'hotovo' && behy[1].pocet_novych_radku === null && typeof behy[0].pocet_novych_radku === 'number')
  const hned = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.h.ted + 50_000, nejmeneOdMinulehoMs: 60_000, prostredi: s.prostredi })
  ok('… minutový odstup „Načíst teď“ ho počítá dál (hned znovu → přeskočeno)', hned.stav === 'preskoceno')
}

{
  // „Tentýž podnik jinde“ se ptá pod service_role (bez RLS) — firmu musí
  // odfiltrovat sám dotaz. Spuštěním, ne čtením textu.
  const DRUHE = '99999999-2222-3333-4444-555555555555'
  const TRETI = '88888888-2222-3333-4444-555555555555'
  const s = svetSynchronizace({ pripojeniRadky: [
    pripojeni(ID_PRIPOJENI),
    pripojeni(DRUHE, { tenant_id: CIZI_FIRMA, branch_id: 'bbbbbbbb-0000-0000-0000-000000000098', externi_ucet: { var_symbol: '777' } }),
  ] })
  ok('tentýž podnik Choice u JINÉ firmy → ne (o cizí firmě se nic nedozví a připojit jde)',
    (await SYNC.jinePripojeniTehozPodniku(FIRMA, ID_PRIPOJENI, '777')) === false)
  s.db.tabulky.integrace_pripojeni.push(pripojeni(TRETI, { branch_id: 'bbbbbbbb-0000-0000-0000-000000000097', externi_ucet: { var_symbol: '777' } }))
  ok('… u jiné pobočky TÉŽE firmy → ano', (await SYNC.jinePripojeniTehozPodniku(FIRMA, ID_PRIPOJENI, '777')) === true)
  s.db.tabulky.integrace_pripojeni.at(-1).odpojeno_kdy = '2026-10-25T10:00:00Z'
  ok('… odpojené se nepočítá', (await SYNC.jinePripojeniTehozPodniku(FIRMA, ID_PRIPOJENI, '777')) === false)
}

{
  // Zaseknutý běh (Vercel funkci ukončil uprostřed) nesmí připojení zamknout navždy.
  const s = svetSynchronizace({ choice: () => odpoved(200, []) })
  const stary = { id: 'stary', tenant_id: FIRMA, integrace_pripojeni_id: ID_PRIPOJENI, stav: 'bezi', zahajeno_kdy: new Date(s.START - 11 * 60_000).toISOString() }
  s.db.tabulky.synchronizace_behy.push(stary)
  const v = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi })
  ok('běh „běží“ starší než 10 minut se uzavře jako chyba (timeout) a načítání proběhne',
    v.stav === 'ok' && s.dotazy.length > 0 && stary.stav === 'chyba' && /timeout/.test(stary.chyba ?? ''))
  const s2 = svetSynchronizace({ choice: () => odpoved(200, []) })
  s2.db.tabulky.synchronizace_behy.push({ id: 'cerstvy', tenant_id: FIRMA, integrace_pripojeni_id: ID_PRIPOJENI, stav: 'bezi', zahajeno_kdy: new Date(s2.START - 5 * 60_000).toISOString() })
  const v2 = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s2.START + 57_000, prostredi: s2.prostredi })
  ok('… běh starý 5 minut ještě běží → přeskočeno, žádný dotaz', v2.stav === 'preskoceno' && s2.dotazy.length === 0)
}

{
  // Rezerva na poslední dotaz a zápis: velký podnik (okno pořád plné)
  // se v jednom běhu nenačte celý — běh musí skončit včas.
  const plneOkno = (url) => {
    const u = new URL(url)
    const okno = u.searchParams.get('periodField') === 'bookingDt' && u.searchParams.get('till') > '2027'
    return odpoved(200, okno ? Array.from({ length: 100 }, (_, i) => rezervace(Number(u.searchParams.get('page')) * 1000 + i)) : [])
  }
  const s = svetSynchronizace({ choice: plneOkno })
  const v = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi })
  ok(`velké okno: běh skončí „pokračuje příště“ a poslední dotaz odešel nejpozději 20 s před koncem (${(s.dotazy.at(-1).cas - s.START) / 1000} s)`,
    v.stav === 'ok' && v.pokracovani && s.dotazy.length >= 6 && s.dotazy.at(-1).cas <= s.START + 37_000)
  const s2 = svetSynchronizace({ choice: plneOkno })
  await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s2.START + 57_000, posledniDotazMs: s2.START + 12_000, prostredi: s2.prostredi })
  ok(`díl času od úlohy (poslední dotaz do 12 s): ${s2.dotazy.length} dotazy, žádný po něm`,
    s2.dotazy.length === 3 && s2.dotazy.every((d) => d.cas <= s2.START + 12_000))
}

/**
 * Seznam míst podniku (oddíl 11 a souběhy v 6a/6b) jako na snímku Šéfíka
 * 4. 11. 2026 (rezervace #105): Patro S1–S12, Terasa L7–L10 a P1–P6,
 * Bar/Restaurace 1–7, „S sebou“ s itemCount 0 (Choice ho počítá sám —
 * načte se i tak, viz oblastiZOdpovedi). Odpověď s místy schválně
 * v jiném pořadí, než jak jdou jména — řadí se podle jména (S2 před S10).
 */
const OBLASTI_CHOICE = [
  { _id: 'a00000000000000000000001', name: 'Patro', active: true, type: 'simple', default: false, itemCount: 12 },
  { _id: 'a00000000000000000000002', name: 'Terasa', active: true, type: 'simple', default: false, itemCount: 10 },
  { _id: 'a00000000000000000000003', name: 'Bar/Restaurace', active: true, type: 'simple', default: true, itemCount: 7 },
  { _id: 'a00000000000000000000004', name: 'S sebou', active: true, type: 'takeaway', default: false, itemCount: 0 },
]
const stul = (kod) => `b${kod.toLowerCase().replace(/[^a-z0-9]/g, '').padStart(23, '0')}`
const mistaOblasti = (oblast, nazvy) => nazvy.map((name, i) => ({ _id: stul(`${oblast}${name}`), name, active: true, posID: null, position: nazvy.length - i, area: oblast }))
const S = Array.from({ length: 12 }, (_, i) => `S${i + 1}`)
const MISTA_CHOICE = {
  a00000000000000000000001: mistaOblasti('a00000000000000000000001', [...S].reverse()),
  a00000000000000000000002: mistaOblasti('a00000000000000000000002', ['L7', 'L8', 'L9', 'L10', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6']),
  a00000000000000000000003: mistaOblasti('a00000000000000000000003', ['1', '2', '3', '4', '5', '6', '7']),
  a00000000000000000000004: [],
}
const idS = (oblast, name) => stul(`${oblast}${name}`)
const PATRO = 'a00000000000000000000001'
const TERASA = 'a00000000000000000000002'
const BAR = 'a00000000000000000000003'
const S_SEBOU = 'a00000000000000000000004'
const stolyPatra = (...n) => n.map((i) => idS(PATRO, `S${i}`))
/** Odpověď Choice na dotaz seznamu míst; `null` = adresa seznamu míst to není. */
const odpovedMist = (url) => {
  if (url === adresaOblasti()) return odpoved(200, OBLASTI_CHOICE)
  const m = /\/location\/cs\/points\/list\/([^/?]+)$/.exec(url)
  return m ? odpoved(200, MISTA_CHOICE[m[1]] ?? []) : null
}
const jeSeznamMist = (url) => String(url).startsWith(`${API_CHOICE}/location/`)

/* ===================================================================== */
console.log('\n== 6a. Souběh ve virtuálním čase: tlačítka vedle běžícího načítání ==\n')

/**
 * SKUTEČNÝ lib/rezervace-choice-sync.ts, víc běhů a tlačítek NARÁZ.
 * Hodiny jsou plánovač událostí: každé čekání (na frontu, na odpověď
 * Choice, na opakování) je událost a `dobehnout` posune čas k nejbližší
 * z nich, až když všechno ostatní stojí. Fronta má aritmetiku migrace
 * 20261102100000 (`funkceFronty`; skutečné SQL zkouší krok105).
 *
 * Nezávislé ověření po sloučení #162 (stejný přístup) naměřilo před
 * opravou: tlačítko TÉŽE firmy vedle její úlohy prošlo ve 4–52 %
 * okamžiků, a když prošlo, úloha místo 15 dotazů udělala 5–6; callback
 * pobočky 2 během prvního načtení pobočky 1 téže firmy prošel jen
 * občas a první načtení pak udělalo 1 dotaz místo 5; třetí tlačítko
 * vedle dvou běhů jiných firem prošlo stejně špatně; „Načíst teď“ vedle
 * jediného běhu často skončilo jen částí.
 */
const tik = () => new Promise((hotovo) => setImmediate(hotovo))

function svetSoubehu(seznam, odpovedMs, mistaMs = odpovedMs) {
  const START = Date.UTC(2026, 9, 26, 10, 0, 0)
  const h = hodinyAFronta(START)
  h.casovace = []
  h.poradi = 0
  const db = databaze({
    integrace_pripojeni: seznam.map((p) => pripojeni(p.id, { tenant_id: p.firma, branch_id: p.pobocka, externi_ucet: { var_symbol: p.vs } })),
    integrace_tajemstvi: seznam.map((p) => ({ pripojeni_id: p.id, sifra: p.token })),
    synchronizace_behy: [],
  }, () => h.ted)
  funkceFronty(db, h)
  db.rpc.rezervace_importovat_zdroj = ({ p_radky }) => ({ data: { nove: p_radky.length, zmenene: 0, beze_zmeny: 0, zastarale: 0 }, error: null })
  const spat = (ms) => new Promise((hotovo) => h.casovace.push({ kdy: h.ted + ms, hotovo, poradi: h.poradi++ }))
  const velikostOkna = Object.fromEntries(seznam.map((p) => [p.token, p.okno]))
  // Rezervace mají stoly (jako #105), takže každý běh načte i seznam míst —
  // a ten jde MIMO frontu. Kontrola kódu 4. 11.: bez stolů tu souběh
  // nezkoušel, že seznam míst neusekne ani úlohu, ani „Načíst teď“.
  // `dotazy` jsou jen dotazy na rezervace (ty jdou frontou), seznam míst
  // je zvlášť v `mistni` a odpovídá stejně pomalu.
  const sStoly = (i) => rezervace(i, { locationPoints: stolyPatra(1 + ((i - 1) % 12)) })
  // `stolyJenVOkne`: stoly mají jen rezervace z průchodu „okno“ (blízko
  // a nové bez stolů) — seznam míst se pak začne načítat až u třetího
  // dotazu, pozdě v dílu (3. kolo kontroly kódu).
  const jenVOkne = new Set(seznam.filter((p) => p.stolyJenVOkne).map((p) => p.token))
  const dotazy = []
  const mistni = []
  const prostredi = {
    ted: () => h.ted,
    spat,
    fetch: async (url, init) => {
      const token = String(init.headers.authorization).slice('Bearer '.length)
      if (jeSeznamMist(url)) {
        mistni.push({ cas: h.ted, token, url: String(url) })
        // 'visi' = seznam míst neodpoví a skončí časovým limitem dotazu.
        if (mistaMs === 'visi') {
          await spat(CASOVY_LIMIT_MIST_MS)
          throw new DOMException('Časový limit', 'TimeoutError')
        }
        await spat(mistaMs)
        return odpovedMist(String(url)) ?? odpoved(404, {})
      }
      dotazy.push({ cas: h.ted, token })
      await spat(odpovedMs)
      const u = new URL(url)
      const okno = u.searchParams.get('periodField') === 'bookingDt' && u.searchParams.get('till') > '2027'
      if (!okno && jenVOkne.has(token)) return odpoved(200, [rezervace(1)])
      if (!okno || u.searchParams.get('perPage') === '1') return odpoved(200, [sStoly(1)])
      const zbyva = velikostOkna[token] - (Number(u.searchParams.get('page')) - 1) * NA_STRANKU
      return odpoved(200, Array.from({ length: Math.max(0, Math.min(NA_STRANKU, zbyva)) }, (_, i) => sStoly(i + 1)))
    },
  }
  globalThis.__choiceTest.klient = db.klient
  return {
    h, db, dotazy, mistni, prostredi, START, spat,
    /** Řádky zapsané za připojení `id` (rezervace_importovat_zdroj). */
    radkyPripojeni: (id) => db.rpcVolani.filter((r) => r.jmeno === 'rezervace_importovat_zdroj' && r.args.p_pripojeni === id).flatMap((r) => r.args.p_radky),
    dotazuTokenem: (t) => dotazy.filter((d) => d.token === t).length,
    /** Načetl běh s tímto tokenem seznam míst (oblasti + stoly všech oblastí)? */
    mapaTokenem: (t) => mistni.filter((d) => d.token === t).length === 1 + OBLASTI_CHOICE.length,
  }
}

/** Načetl běh připojení `p` celý seznam míst a má každý jeho zapsaný řádek stoly („Patro: S…“)? */
const maStolyVsude = (s, p) => {
  const radky = s.radkyPripojeni(p.id)
  return s.mapaTokenem(p.token) && radky.length > 0 && radky.every((x) => /^Patro: S\d+$/.test(x.misto_zdroje ?? ''))
}

/** Pouští plánovač, dokud se všechny sliby nevyřídí. */
async function dobehnout(s, sliby) {
  let hotovo = 0
  const sledovane = sliby.map((p) => p.then((v) => { hotovo++; return v }, (e) => { hotovo++; throw e }))
  for (const p of sledovane) p.catch(() => {})
  for (let i = 0; ; i++) {
    await tik()
    await tik()
    if (hotovo === sliby.length) break
    if (s.h.casovace.length === 0 || i > 100_000) throw new Error('souběh uvázl: nic nečeká a sliby nejsou vyřízené')
    s.h.casovace.sort((a, b) => a.kdy - b.kdy || a.poradi - b.poradi)
    const c = s.h.casovace.shift()
    s.h.ted = Math.max(s.h.ted, c.kdy)
    c.hotovo()
  }
  return Promise.all(sledovane)
}

const puvodniRozsifrovat = globalThis.__choiceTest.rozsifrovat
globalThis.__choiceTest.rozsifrovat = (sifra) => ({ token: sifra })

const FX = 'aaaaaaaa-0000-0000-0000-00000000000a' // firma, které běží úloha
const FF = 'ffffffff-0000-0000-0000-00000000000f' // jiná firma s tlačítkem
const FY = 'bbbbbbbb-0000-0000-0000-00000000000b' // třetí firma (druhý běh)
const pobocka = (n) => `bbbbbbbb-0000-0000-0000-0000000006${String(n).padStart(2, '0')}`
const SOUBEH = {
  ulohaX: { id: '10000000-0000-0000-0000-000000000001', firma: FX, pobocka: pobocka(1), token: 'tok-X', vs: '100', okno: 100_000 },
  x1: { id: '50000000-0000-0000-0000-000000000005', firma: FX, pobocka: pobocka(5), token: 'tok-X1', vs: '500', okno: 250 },
  x2: { id: '40000000-0000-0000-0000-000000000004', firma: FX, pobocka: pobocka(4), token: 'tok-X2', vs: '400', okno: 20 },
  f: { id: '20000000-0000-0000-0000-000000000002', firma: FF, pobocka: pobocka(2), token: 'tok-F', vs: '200', okno: 20 },
  y: { id: '30000000-0000-0000-0000-000000000003', firma: FY, pobocka: pobocka(3), token: 'tok-Y', vs: '300', okno: 250 },
}

// Úloha s dílem 80 s — ustálený běh, tlačítko padne doprostřed (skutečná
// úloha dává připojení nejvýš ~37 s, viz 6b).
const behUlohy = (s, p) => SYNC.synchronizovatChoice(p.id, { konecMs: s.START + 100_000, posledniDotazMs: s.START + 80_000, uloha: true, prostredi: s.prostredi })
// První načtení po připojení (callback, after()): jako tlačítko, konec + 57 s.
const prvniNacteni = (s, p) => SYNC.synchronizovatChoice(p.id, { konecMs: s.h.ted + 57_000, prostredi: s.prostredi })

/** Zmáčkne tlačítko přesně tak, jak ho volá server (konce jako callback a akce). */
async function zmacknout(s, druh, p) {
  if (druh === 'callback') {
    const t = await SYNC.otestovatToken(p.token, p.firma, s.h.ted + 57_000, s.prostredi)
    return { proslo: t.stav === 'ok' }
  }
  if (druh === 'overit') {
    const t = await SYNC.overitZnovu(p.token, p.firma, p.id, s.h.ted + 50_000, s.prostredi)
    return { proslo: t !== 'brzy' && t.stav === 'ok' }
  }
  const v = await SYNC.synchronizovatChoice(p.id, { konecMs: s.h.ted + SYNC.KONEC_NACIST_TED_MS, nejmeneOdMinulehoMs: 60_000, prostredi: s.prostredi })
  return { proslo: v.dotazu > 0, cele: v.dotazu > 0 && !v.pokracovani && v.stav === 'ok' }
}

const DRUHY_TLACITEK = { callback: 'callback (test tokenu)', overit: '„Ověřit znovu“', nacist: '„Načíst teď“' }
const ODPOVEDI = [100, 1_000, 2_500, 5_000]
const FAZE = Array.from({ length: (2 * ROZESTUP_DOTAZU_MS) / 250 }, (_, i) => i * 250)
const priklady = (x) => (x.length ? ', např. ' + x.slice(0, 3).join(', ') : '')

for (const [ciTlacitko, tlac] of [['TÉŽE firmy (jiná pobočka)', SOUBEH.x2], ['JINÉ firmy', SOUBEH.f]]) {
  /* Nález 1 (a nález A z #162): tlačítko vedle úlohy. Úloha má vlastní
     vstup do fronty — tlačítko její firmy ji nesmí zastavit a úloha ho
     nesmí zablokovat. Úloha smí přijít nejvýš o tolik dotazů, kolik jich
     tlačítko samo udělalo (jeho místa ve frontě). */
  const neproslo = { callback: [], overit: [], nacist: [] }
  const useklo = { callback: [], overit: [], nacist: [] }
  const cast = []
  const bezStolu = []
  let pokusu = 0
  for (const odpovedMs of ODPOVEDI) {
    const sama = svetSoubehu([SOUBEH.ulohaX, tlac], odpovedMs)
    const [bezTlacitka] = await dobehnout(sama, [behUlohy(sama, SOUBEH.ulohaX)])
    for (const faze of FAZE) {
      for (const druh of Object.keys(neproslo)) {
        const s = svetSoubehu([SOUBEH.ulohaX, tlac], odpovedMs)
        const [u, t] = await dobehnout(s, [behUlohy(s, SOUBEH.ulohaX), s.spat(20_000 + faze).then(() => zmacknout(s, druh, tlac))])
        pokusu++
        const kde = `${odpovedMs}/${faze}`
        if (!t.proslo) neproslo[druh].push(kde)
        if (u.dotazu < bezTlacitka.dotazu - s.dotazuTokenem(tlac.token)) useklo[druh].push(`${kde}: ${u.dotazu} z ${bezTlacitka.dotazu}`)
        if (druh === 'nacist' && !t.cele) cast.push(kde)
        if (!maStolyVsude(s, SOUBEH.ulohaX)) bezStolu.push(`úloha ${kde}`)
        if (druh === 'nacist' && t.proslo && !maStolyVsude(s, tlac)) bezStolu.push(`tlačítko ${kde}`)
      }
    }
  }
  for (const [druh, kde] of Object.entries(neproslo)) {
    ok(`vedle úlohy projde ${DRUHY_TLACITEK[druh]} ${ciTlacitko} ve VŠECH fázích (${pokusu / 3} okamžiků; neprošlo ${kde.length}${priklady(kde)})`, kde.length === 0)
    ok(`… a úlohu neusekne: přijde nejvýš o dotazy, které tlačítko samo udělalo (jinak ${useklo[druh].length}×${priklady(useklo[druh])})`, useklo[druh].length === 0)
  }
  ok(`„Načíst teď“ ${ciTlacitko} vedle úlohy načte CELÉ (blízko, nové, okno) ve všech fázích — ne „část“ (část ${cast.length}×${priklady(cast)})`, cast.length === 0)
  ok(`stoly v souběhu ${ciTlacitko}: úloha i „Načíst teď“ načtou seznam míst a VŠECHNY zapsané řádky mají stoly (bez stolů ${bezStolu.length}×${priklady(bezStolu)})`,
    bezStolu.length === 0)
}

{
  /* Nález 1: majitel připojuje pobočky za sebou. Callback pobočky 2 přijde
     během PRVNÍHO NAČTENÍ pobočky 1 téže firmy (oba jako tlačítko, firma
     má jeden zabraný dotaz tlačítka). Test musí projít v každém okamžiku
     a první načtení pobočky 1 (5 dotazů) se nesmí useknout. */
  const neproslo = []
  const useknute = []
  const bezStolu = []
  let pokusu = 0
  for (const odpovedMs of [250, 1_000, 2_500]) {
    for (let T = 1_000; T <= 40_000; T += 500) {
      const s = svetSoubehu([SOUBEH.x1, SOUBEH.x2], odpovedMs)
      const [prvni, t] = await dobehnout(s, [prvniNacteni(s, SOUBEH.x1), s.spat(T).then(() => zmacknout(s, 'callback', SOUBEH.x2))])
      pokusu++
      if (!t.proslo) neproslo.push(`${odpovedMs}/${T / 1000} s`)
      if (prvni.dotazu !== 5 || prvni.pokracovani) useknute.push(`${odpovedMs}/${T / 1000} s: ${prvni.dotazu}`)
      if (!maStolyVsude(s, SOUBEH.x1)) bezStolu.push(`${odpovedMs}/${T / 1000} s`)
    }
  }
  ok(`callback pobočky 2 během prvního načtení pobočky 1 TÉŽE firmy projde v každém okamžiku (${pokusu} okamžiků 1–40 s; neprošlo ${neproslo.length}${priklady(neproslo)})`,
    neproslo.length === 0)
  ok(`… a první načtení pobočky 1 udělá všech 5 dotazů (useknuté ${useknute.length}×${priklady(useknute)})`, useknute.length === 0)
  ok(`… a načte i stoly: seznam míst celý, stoly u všech zapsaných řádků (bez stolů ${bezStolu.length}×${priklady(bezStolu)})`, bezStolu.length === 0)
}

{
  /* Nález 2: dva běhy jiných firem naráz (úloha X a první načtení Y od
     2,7 s) drží frontu dva rozestupy dopředu. Třetí tlačítko (firma F)
     se dřív vešlo jen v okně mezi odchodem dotazu běhu a jeho odpovědí;
     teď počká na tu chvíli a zkusí to znovu. První načtení Y (taky
     tlačítko) tím nesmí skončit dřív než o dotazy, které tlačítko samo
     udělalo. */
  const neproslo = { callback: [], overit: [], nacist: [] }
  const useklo = { callback: [], overit: [], nacist: [] }
  const bezStolu = []
  let cele = 0
  let pokusu = 0
  for (const odpovedMs of ODPOVEDI) {
    const sama = svetSoubehu([SOUBEH.ulohaX, SOUBEH.y, SOUBEH.f], odpovedMs)
    const [, yBez] = await dobehnout(sama, [behUlohy(sama, SOUBEH.ulohaX), sama.spat(2_700).then(() => prvniNacteni(sama, SOUBEH.y))])
    for (const faze of FAZE) {
      for (const druh of Object.keys(neproslo)) {
        const s = svetSoubehu([SOUBEH.ulohaX, SOUBEH.y, SOUBEH.f], odpovedMs)
        const [, y, t] = await dobehnout(s, [
          behUlohy(s, SOUBEH.ulohaX),
          s.spat(2_700).then(() => prvniNacteni(s, SOUBEH.y)),
          s.spat(20_000 + faze).then(() => zmacknout(s, druh, SOUBEH.f)),
        ])
        pokusu++
        const kde = `${odpovedMs}/${faze}`
        if (!t.proslo) neproslo[druh].push(kde)
        if (y.dotazu < yBez.dotazu - s.dotazuTokenem(SOUBEH.f.token)) useklo[druh].push(`${kde}: ${y.dotazu} z ${yBez.dotazu}`)
        if (druh === 'nacist' && t.cele) cele++
        if (!maStolyVsude(s, SOUBEH.ulohaX) || !maStolyVsude(s, SOUBEH.y)) bezStolu.push(kde)
      }
    }
  }
  for (const [druh, kde] of Object.entries(neproslo)) {
    ok(`vedle DVOU běhů jiných firem projde ${DRUHY_TLACITEK[druh]} ve VŠECH fázích (${pokusu / 3} okamžiků; neprošlo ${kde.length}${priklady(kde)})`, kde.length === 0)
    ok(`… a první načtení druhé firmy kvůli němu neskončí dřív (jinak ${useklo[druh].length}×${priklady(useklo[druh])})`, useklo[druh].length === 0)
  }
  ok(`… oba běhy (úloha i první načtení) načtou stoly ke VŠEM zapsaným řádkům (bez stolů ${bezStolu.length}×${priklady(bezStolu)})`, bezStolu.length === 0)
  // Tři běhy se střídají po třech rozestupech — „Načíst teď“ (tři dotazy)
  // se do svých 35 s celé vejít nemusí; zbytek dočte úloha. Jen ohlásit.
  console.log(`  (vedle dvou běhů načetlo „Načíst teď“ celé v ${cele} z ${pokusu / 3} okamžiků, jinak „část“ — zbytek dočte úloha)`)
}

{
  /* Prověrka 25. 10.: osm souběžných testů tokenu jedné firmy zabralo
     frontu na 30 s dopředu. Firma má nejvýš jeden zabraný dotaz
     tlačítka; kdo se nevejde, jednou počká na jeho odchod a zkusí to
     znovu. Dojdou na Choice nejvýš tři (do dvou rozestupů), ostatní
     „zkuste za chvíli“, a fronta se nikdy neposune víc než o tři
     rozestupy před „teď“. */
  const s = svetSoubehu([SOUBEH.x2], 250)
  const testy = await dobehnout(s, Array.from({ length: 8 }, () => zmacknout(s, 'callback', SOUBEH.x2)))
  const prosly = testy.filter((t) => t.proslo).length
  const volani = zabraniFronty(s)
  ok(`8 souběžných testů tokenu jedné firmy: ${prosly} došly na Choice (do 11 s), ostatní „zkuste za chvíli“`,
    prosly === 3 && s.dotazy.length === 3 && s.dotazy.every((d) => d.cas - s.START <= 2 * ROZESTUP_DOTAZU_MS))
  ok(`… každý se do fronty zeptal nejvýš dvakrát (jedno opakování) a čekal jako tlačítko (${volani.length} volání)`,
    volani.length <= 16 && volani.every((r) => r.args.p_nejdele_cekat_ms <= 2 * ROZESTUP_DOTAZU_MS) && zabraniUlohy(s).length === 0)
  ok(`… fronta nikdy víc než tři rozestupy před „teď“ (nejdál ${s.h.nejdalTlacitka} ms)`, s.h.nejdalTlacitka <= TRI_ROZESTUPY)
}

{
  /* Prověrka 26. 10.: firmu si může založit kdokoli přihlášený, takže
     „firma nejvýš jeden zabraný dotaz“ samo nestačí. Šest firem naráz:
     tlačítko čeká nejvýš dva rozestupy, takže tlačítka dohromady
     posunou frontu nejvýš o tři rozestupy před „teď“ (úloha ostatních
     tak čeká nejvýš ~16,5 s) — i s opakováním, které nic nezabírá. */
  const firmy = Array.from({ length: 6 }, (_, i) => ({ id: `${i}1111111-2222-3333-4444-555555555555`, firma: firmaKliku(i), pobocka: pobocka(10 + i), token: `tok-${i}`, vs: String(600 + i), okno: 20 }))
  const s = svetSoubehu(firmy, 250)
  const testy = await dobehnout(s, firmy.map((p) => zmacknout(s, 'overit', p)))
  const prosly = testy.filter((t) => t.proslo).length
  ok(`6 FIREM naráz „Ověřit znovu“: ${prosly} došly na Choice, ostatní „zkuste za chvíli“; fronta nejdál ${s.h.nejdalTlacitka} ms před „teď“ (≤ 16,5 s)`,
    prosly === 4 && s.dotazy.length === 4 && s.h.nejdalTlacitka <= TRI_ROZESTUPY)
  ok('… každé čekalo ve frontě nejvýš dva rozestupy',
    zabraniOvereni(s).length >= 6 && zabraniOvereni(s).every((r) => r.args.p_nejdele_cekat_ms <= 2 * ROZESTUP_DOTAZU_MS))

  const s2 = svetSoubehu(firmy, 250)
  const behy = await dobehnout(s2, firmy.map((p) => zmacknout(s2, 'nacist', p)))
  ok(`6 FIREM naráz „Načíst teď“: ${behy.filter((t) => t.proslo).length} se zeptaly; fronta nejdál ${s2.h.nejdalTlacitka} ms před „teď“ (≤ 16,5 s)`,
    behy.some((t) => t.proslo) && s2.h.nejdalTlacitka <= TRI_ROZESTUPY)
  ok('… „Načíst teď“ chce ve frontě čekat nejvýš dva rozestupy, nikdy vstupem úlohy',
    zabraniFronty(s2).length > 0 && zabraniFronty(s2).every((r) => r.args.p_nejdele_cekat_ms <= 2 * ROZESTUP_DOTAZU_MS) && zabraniUlohy(s2).length === 0)
}

globalThis.__choiceTest.rozsifrovat = puvodniRozsifrovat

/* ===================================================================== */
console.log('\n== 6b. Naplánovaná úloha: dělení času mezi připojení ==\n')

/**
 * SKUTEČNÁ úloha (app/api/uloha/rezervace-choice/route.ts) nad SKUTEČNÝM
 * lib/rezervace-choice-sync.ts; podstrčená je jen databáze, síť a hodiny
 * (Date.now i prostředí sync). Choice má u každého podniku 3 rezervace
 * v blízku, 3 nové a 250 v okně (3 stránky). Běh každých 15 minut.
 */
globalThis.__uloha = { SYNC }
const ROUTE_ULOHY = await nactiModul('app/api/uloha/rezervace-choice/route.ts', [
  ['next/server', js('export class NextResponse { static json(telo, i) { return { telo, status: (i && i.status) || 200 } } }')],
  ['@/lib/supabase/uloha', js('export function tajemstviSedi() { return true }\nexport async function uzBezi() { return null }')],
  ['@/lib/rezervace-choice-sync', js(`
export const REZERVA_DOTAZU_MS = globalThis.__uloha.SYNC.REZERVA_DOTAZU_MS
export function opakovatTestChoice(m) { return globalThis.__uloha.SYNC.opakovatTestChoice({ ...m, prostredi: globalThis.__uloha.prostredi }) }
export function choiceKSynchronizaci() { return globalThis.__uloha.SYNC.choiceKSynchronizaci() }
export function synchronizovatChoice(id, m) { return globalThis.__uloha.SYNC.synchronizovatChoice(id, { ...m, prostredi: globalThis.__uloha.prostredi }) }`)],
])

async function simulovatUlohu({ pripojeniRadky, behu, pred = () => {}, choice429 = null, odmita = null }) {
  const s = svetSynchronizace({
    pripojeniRadky,
    sifry: Object.fromEntries(pripojeniRadky.map((p) => [p.id, `tok-${p.id}`])),
  })
  const puvodniRozsifrovat = globalThis.__choiceTest.rozsifrovat
  globalThis.__choiceTest.rozsifrovat = (sifra) => ({ token: sifra })
  const zaznam = []
  const mistni = []
  s.prostredi.fetch = async (url, init) => {
    const u = new URL(url)
    const kdo = init.headers.authorization.slice('Bearer tok-'.length)
    // Seznam míst jde mimo frontu: zvlášť, ať se nepočítá do rozestupů.
    if (jeSeznamMist(url)) {
      mistni.push({ cas: s.h.ted, kdo })
      s.h.ted += 400
      return odpovedMist(String(url)) ?? odpoved(404, {})
    }
    const okno = u.searchParams.get('periodField') === 'bookingDt' && Date.parse(u.searchParams.get('till')) - s.h.ted > 100 * 86_400_000
    const druh = u.searchParams.get('periodField') === 'createdDt' ? 'nove' : okno ? 'okno' : 'blizko'
    const stranka = Number(u.searchParams.get('page'))
    zaznam.push({ cas: s.h.ted, kdo, druh, stranka, test: String(url) === ADRESA_TESTU })
    s.h.ted += 400
    if (choice429 && choice429(zaznam.length)) return odpoved(429, {})
    // Napojení, kterému Choice odmítá přístup (oddíl 12).
    if (odmita && odmita(kdo)) return odpoved(403, {})
    const celkem = druh === 'okno' ? 250 : 3
    const n = Math.max(0, Math.min(100, celkem - (stranka - 1) * 100))
    return odpoved(200, Array.from({ length: n }, (_, i) => rezervace(`${kdo.slice(0, 2)}${stranka}${i}`, { locationPoints: stolyPatra(1 + (i % 12)) })))
  }
  globalThis.__uloha = { SYNC, prostredi: s.prostredi }
  const puvodniNow = Date.now
  Date.now = () => s.h.ted
  const behy = []
  try {
    for (let b = 0; b < behu; b++) {
      s.h.ted = s.START + b * 15 * 60_000
      pred(s, b)
      const zacatek = s.h.ted
      const odZaznamu = zaznam.length
      const odMist = mistni.length
      const odZapisu = s.db.rpcVolani.length
      const r = await ROUTE_ULOHY.GET(new Request('https://x/api/uloha/rezervace-choice', { headers: { authorization: 'Bearer x' } }))
      const tento = zaznam.slice(odZaznamu)
      const radkyBehu = s.db.rpcVolani.slice(odZapisu).filter((x) => x.jmeno === 'rezervace_importovat_zdroj')
      behy.push({
        zacatek, trval: s.h.ted - zacatek, telo: r.telo, dotazy: tento,
        mistni: mistni.slice(odMist),
        po: Object.fromEntries(pripojeniRadky.map((p) => [p.id, tento.filter((d) => d.kdo === p.id).map((d) => d.druh)])),
        /** Připojení, které v běhu něco zapsalo: načetlo seznam míst a má stoly u všech řádků? */
        stoly: Object.fromEntries(pripojeniRadky.map((p) => {
          const radky = radkyBehu.filter((x) => x.args.p_pripojeni === p.id).flatMap((x) => x.args.p_radky)
          const mapa = mistni.slice(odMist).filter((d) => d.kdo === p.id).length
          return [p.id, radky.length === 0 ? null : mapa === 1 + OBLASTI_CHOICE.length && radky.every((x) => /^Patro: S\d+$/.test(x.misto_zdroje ?? ''))]
        })),
      })
    }
  } finally {
    Date.now = puvodniNow
    globalThis.__choiceTest.rozsifrovat = puvodniRozsifrovat
  }
  const rozestupy = zaznam.slice(1).map((d, i) => d.cas - zaznam[i].cas).filter((x) => x < 60_000)
  return { s, behy, zaznam, nejmensiRozestup: Math.min(...rozestupy) }
}

const idPripojeni = (i) => `${String(i + 1).repeat(8)}-2222-3333-4444-555555555555`
const pripojeniUlohy = (n, x = () => ({})) => Array.from({ length: n }, (_, i) => pripojeni(idPripojeni(i), {
  branch_id: `bbbbbbbb-0000-0000-0000-0000000001${String(i).padStart(2, '0')}`,
  externi_ucet: { var_symbol: String(500 + i) }, vytvoreno_kdy: `2026-10-0${1 + (i % 9)}T10:00:00Z`, ...x(i),
}))
const plnyPruchod = (druhy) => druhy.includes('blizko') && druhy.includes('nove') && druhy.includes('okno')
const oknoHotovo = (s, id) => Boolean(s.db.tabulky.integrace_pripojeni.find((p) => p.id === id)?.externi_ucet?.kurzor?.okno_hotovo_kdy)
// Do kdy smí ZAČÍT seznam míst (mimo frontu), tady zkoušet nejde: začne
// hned po první stránce, vždy dlouho před koncem — kontrola na to spadnout
// nemohla (2. kolo kontroly kódu), je pryč. Zkouší to oddíl 11 („úloha:
// díl připojení končí …“, „server: poslední dotaz běhu …“).
const vCase = (b) => b.trval <= 57_000 && b.dotazy.every((d) => d.cas <= b.zacatek + 37_000)
/** Každé připojení, které v běhu něco zapsalo, načetlo seznam míst a má stoly u všech řádků (a aspoň jedno zapsalo). */
const stolyVsude = (b) => Object.values(b.stoly).every((x) => x !== false) && Object.values(b.stoly).some((x) => x === true)

{
  // Dvě pobočky: dřív první v každém běhu jen „blízko, nové“ a okno nikdy.
  const { s, behy, nejmensiRozestup } = await simulovatUlohu({ pripojeniRadky: pripojeniUlohy(2), behu: 4 })
  const popis = behy.map((b, i) => `běh ${i + 1}: ${Object.values(b.po).map((d) => d.join(',')).join(' | ')}`).join('; ')
  ok(`2 pobočky: v KAŽDÉM běhu obě blízko, nové i okno (${popis})`, behy.every((b) => Object.values(b.po).every(plnyPruchod)))
  ok('… obě prošly celé okno 180 dní do 3 běhů', [0, 1].every((i) => oknoHotovo(s, idPripojeni(i))))
  ok(`… každý běh do 57 s a žádný dotaz po 37. s (${behy.map((b) => (b.trval / 1000).toFixed(1)).join(', ')} s)`, behy.every(vCase))
  ok(`… rozestup mezi všemi dotazy ≥ 5 s (nejmenší ${nejmensiRozestup} ms)`, nejmensiRozestup >= 5000)
  ok(`… obě v každém běhu načtou seznam míst a VŠECHNY zapsané řádky mají stoly (${behy.map((b) => Object.values(b.stoly).map((x) => (x ? '■' : x === null ? '·' : '✗')).join('')).join(' ')})`,
    behy.every(stolyVsude))
}

for (const [n, behu, nejdelePauza] of [[3, 6, 2], [5, 10, 3]]) {
  // Víc poboček, než se vejde do jednoho běhu: střídají se, nikdo natrvalo nehladoví.
  const { s, behy } = await simulovatUlohu({ pripojeniRadky: pripojeniUlohy(n), behu })
  const ids = Array.from({ length: n }, (_, i) => idPripojeni(i))
  const obslouzeno = (id) => behy.map((b) => b.po[id].length > 0)
  const pauza = (id) => Math.max(...obslouzeno(id).join('').split('true').map((x) => x.split('false').length - 1))
  ok(`${n} poboček: kdo v běhu přijde na řadu, dostane blízko, nové i okno`,
    behy.every((b) => Object.values(b.po).every((d) => d.length === 0 || plnyPruchod(d))))
  ok(`… každá přijde na řadu nejpozději po ${nejdelePauza} bězích (${ids.map((id) => obslouzeno(id).map((x) => (x ? '■' : '·')).join('')).join(' ')})`,
    ids.every((id) => pauza(id) < nejdelePauza))
  ok(`… každá do ${behu} běhů prošla celé okno 180 dní`, ids.every((id) => oknoHotovo(s, id)))
  ok('… každý běh do 57 s a žádný dotaz po 37. s', behy.every(vCase))
  ok(`… kdo v běhu přijde na řadu, načte i stoly ke všem řádkům (${behy.map((b) => Object.values(b.stoly).map((x) => (x ? '■' : x === null ? '·' : '✗')).join('')).join(' ')})`,
    behy.every(stolyVsude))
}

{
  // Firmy se střídají: firma se 4 pobočkami (a kopií téhož podniku
  // založenou přímým zápisem) nevezme čas firmě s jednou pobočkou — ani
  // když si v registru maže posledni_sync_kdy, aby šla první.
  const A = pripojeniUlohy(4, () => ({ tenant_id: CIZI_FIRMA }))
  const kopie = pripojeni('77777777-2222-3333-4444-555555555555', {
    tenant_id: CIZI_FIRMA, branch_id: A[0].branch_id, externi_ucet: { var_symbol: A[0].externi_ucet.var_symbol }, vytvoreno_kdy: '2026-10-20T10:00:00Z',
  })
  const B = pripojeni('66666666-2222-3333-4444-555555555555', { externi_ucet: { var_symbol: '900' }, vytvoreno_kdy: '2026-10-09T10:00:00Z' })
  const { behy } = await simulovatUlohu({
    pripojeniRadky: [...A, kopie, B], behu: 6,
    pred: (s) => { for (const p of s.db.tabulky.integrace_pripojeni) if (p.tenant_id === CIZI_FIRMA) p.posledni_sync_kdy = null },
  })
  ok(`firma s 1 pobočkou se načte v KAŽDÉM běhu, i když jiná firma má 4 (${behy.map((b) => (plnyPruchod(b.po[B.id]) ? '■' : '·')).join('')})`,
    behy.every((b) => plnyPruchod(b.po[B.id])))
  ok('… kopie téhož podniku u firmy se nenačítá nikdy (bere se nejstarší připojení)', behy.every((b) => b.po[kopie.id].length === 0))
  ok('… pobočky velké firmy se mezi sebou střídají', A.every((p) => behy.some((b) => b.po[p.id].length > 0)))
}

{
  // Úloha má přednost: kliky jiných firem posunuly frontu o tři rozestupy
  // (~16,5 s, víc tlačítka nesmí) těsně před během. Úloha (`uloha: true`)
  // na volný dotaz počká a načte celý průchod — tlačítko by v téže chvíli
  // dostalo „zkuste za chvíli“.
  const { s, behy } = await simulovatUlohu({
    pripojeniRadky: pripojeniUlohy(1), behu: 1,
    pred: (svet) => { svet.h.dalsi = svet.h.ted + TRI_ROZESTUPY },
  })
  const druhy = Object.values(behy[0].po)[0]
  ok(`úloha po klikách jiných firem (fronta o 16,5 s dál) načte blízko, nové i okno (${druhy.join(',')})`, plnyPruchod(druhy))
  ok('… jde do fronty vlastním vstupem úlohy a smí čekat déle než tlačítko (route předává uloha: true)',
    zabraniUlohy(s).some((r) => r.args.p_nejdele_cekat_ms > 2 * ROZESTUP_DOTAZU_MS))
  ok('… a frontu tlačítek za firmu nezabírá vůbec (tlačítku firmy dotaz nevezme ani ho nezastaví)',
    zabraniFronty(s).length === 0 && zabraniUlohy(s).length >= 3)
}

{
  // 4. kolo kontroly kódu (A): úloha řekne synchronizaci, které připojení
  // je opravdu poslední (`posledniPripojeni`) — jen tomu smí seznam míst
  // začít i pozdě (`smiSeznamMist`). Ostatní hlídají hranici, za kterou
  // by další připojení už nezačalo. Synchronizace je tu podstrčená: jde
  // jen o to, co úloha předá.
  const volani = []
  const puvodniNow = Date.now
  const T0 = Date.parse('2026-11-06T10:00:00Z')
  Date.now = () => T0
  try {
    for (const ids of [['a', 'b', 'c'], ['jen']]) {
      globalThis.__uloha = {
        SYNC: {
          ...SYNC,
          // Bez podstrčeného prostředí by test šel na opravdový Choice.
          opakovatTestChoice: async () => ({ stav: 'nic', omezeno: false, dotazu: 0 }),
          choiceKSynchronizaci: async () => ids,
          synchronizovatChoice: async (id, m) => {
            volani.push(`${id}:${m.posledniPripojeni === true ? 'poslední' : m.posledniPripojeni === false ? 'další' : String(m.posledniPripojeni)}`)
            return { stav: 'ok', duvod: null, omezeno: false, pokracovani: false, dotazu: 3, nacteno: 0, konecDiluMs: null }
          },
        },
        prostredi: undefined,
      }
      await ROUTE_ULOHY.GET(new Request('https://x/api/uloha/rezervace-choice', { headers: { authorization: 'Bearer x' } }))
    }
  } finally {
    Date.now = puvodniNow
    globalThis.__uloha = { SYNC }
  }
  ok(`úloha: „poslední připojení“ dostane jen poslední připojení v úloze (a:další, b:další, c:poslední, jen:poslední — vyšlo ${volani.join(', ')})`,
    volani.join(', ') === 'a:další, b:další, c:poslední, jen:poslední')
}

/**
 * SKUTEČNÁ úloha (route.ts) v plánovači virtuálního času z oddílu 6a,
 * vedle ní tlačítka (`{ p, druh, za }`: připojení, druh jako
 * `zmacknout`, kolik ms po začátku). Pořadí připojení úlohy je dané
 * (`choiceKSynchronizaci` vrací `ulohaP` popořadě) — o pořadí tu nejde
 * a „tlačítko téže firmy jako 1. připojení“ musí být opravdu první.
 * `obsazenoMs`: fronta je na začátku obsazená do tolika ms po začátku
 * (jiní si ji zabrali těsně předtím).
 */
async function ulohaSTlacitky(ulohaP, odpovedMs, tlacitka, ulohaZa = 0, obsazenoMs = 0, mistaMs = odpovedMs) {
  const s = svetSoubehu([...ulohaP, ...tlacitka.map((t) => t.p)], odpovedMs, mistaMs)
  if (obsazenoMs > 0) s.h.dalsi = s.START + obsazenoMs
  const puvodniRozsifrovat = globalThis.__choiceTest.rozsifrovat
  globalThis.__choiceTest.rozsifrovat = (sifra) => ({ token: sifra })
  // Kdy route začala které připojení (ms po začátku světa).
  const zacatky = []
  globalThis.__uloha = {
    SYNC: {
      ...SYNC,
      choiceKSynchronizaci: async () => ulohaP.map((p) => p.id),
      synchronizovatChoice: (id, m) => { zacatky.push(s.h.ted - s.START); return SYNC.synchronizovatChoice(id, m) },
    },
    prostredi: s.prostredi,
  }
  const puvodniNow = Date.now
  Date.now = () => s.h.ted
  try {
    const [r, ...t] = await dobehnout(s, [
      s.spat(ulohaZa).then(() => ROUTE_ULOHY.GET(new Request('https://x/api/uloha/rezervace-choice', { headers: { authorization: 'Bearer x' } }))),
      ...tlacitka.map(({ p, druh, za }) => s.spat(za).then(() => zmacknout(s, druh, p))),
    ])
    const tokenyUlohy = new Set(ulohaP.map((p) => p.token))
    return {
      telo: r.telo,
      tlacitka: t,
      ulohaDotazu: s.dotazy.filter((d) => tokenyUlohy.has(d.token)).length,
      tlacitkaDotazu: s.dotazy.filter((d) => !tokenyUlohy.has(d.token)).length,
      rozpis: r.telo.vysledky.map((v) => v.dotazu).join('+'),
      nejmensiRozestup: Math.min(...s.dotazy.slice(1).map((d, i) => d.cas - s.dotazy[i].cas)),
      zacatky,
      /**
       * Načetlo každé připojení úlohy, které v běhu něco zapsalo, seznam
       * míst a má stoly u všech řádků (a zapsalo aspoň jedno)? Se třemi
       * a víc připojeními se na poslední v běhu nedostane.
       */
      stolyVsude: ulohaP.some((p) => s.radkyPripojeni(p.id).length > 0)
        && ulohaP.every((p) => s.radkyPripojeni(p.id).length === 0 || maStolyVsude(s, p)),
      /** Načetlo připojení `p` seznam míst a má stoly u všech zapsaných řádků? */
      stolyPripojeni: (p) => maStolyVsude(s, p),
      /** Šel za připojení `p` aspoň jeden dotaz na seznam míst? */
      zkouselMapu: (p) => s.mistni.some((d) => d.token === p.token),
    }
  } finally {
    Date.now = puvodniNow
    globalThis.__choiceTest.rozsifrovat = puvodniRozsifrovat
  }
}

{
  /* Nezávislé ověření PR #163 (nález 1): oddíl 6a zkouší úlohu s JEDNÍM
     připojením a dílem 80 s. Skutečná úloha dělí 37 s mezi připojení
     (každému nejméně 16,5 s) a díl dalšího připojení se počítal od
     chvíle, kdy předchozí SKONČILO — ne od místa, které mu fronta dala.
     Tlačítko, které vzalo poslední místo dílu 1. připojení, tak nechalo
     2. připojení čekat na frontu ~11 s z jeho dílu: místo 3 dotazů 2,
     a na 3. připojení už díl nezbyl. Úloha přišla o dotaz VÍC, než
     kolik jich tlačítko samo udělalo (se 3 připojeními ~15 % okamžiků,
     u 1 a 2 připojení nikdy). Tady skutečná úloha se 2 až 4 připojeními
     a jedno tlačítko v každém okamžiku jejího běhu. */
  const firmaUlohy = (i) => `e${i}eeeeee-0000-0000-0000-000000000000`
  const ulohaN = (n) => Array.from({ length: n }, (_, i) => ({ id: idPripojeni(i), firma: firmaUlohy(i), pobocka: pobocka(30 + i), token: `tok-u${i}`, vs: String(700 + i), okno: 100_000 }))
  const jina = { id: 'f2000000-0000-0000-0000-0000000000f2', firma: FF, pobocka: pobocka(40), token: 'tok-tj', vs: '790', okno: 20 }
  const tataz = { id: 'f3000000-0000-0000-0000-0000000000f3', firma: firmaUlohy(0), pobocka: pobocka(41), token: 'tok-tt', vs: '791', okno: 20 }
  for (const n of [2, 3, 4]) {
    const neproslo = []
    const prisla = []
    let pokusu = 0
    let rozestup = Infinity
    let sama = ''
    for (const odpovedMs of [250, 2_500]) {
      const bez = await ulohaSTlacitky(ulohaN(n), odpovedMs, [])
      sama += `${sama ? ', ' : ''}${bez.rozpis}`
      for (const [ci, tl] of [['jiná', jina], ['tatáž', tataz]]) {
        for (const druh of ['callback', 'overit']) {
          for (let za = 0; za < 37_000; za += 500) {
            const r = await ulohaSTlacitky(ulohaN(n), odpovedMs, [{ p: tl, druh, za }])
            pokusu++
            rozestup = Math.min(rozestup, r.nejmensiRozestup)
            const kde = `${odpovedMs}/${ci}/${druh}/${za / 1000} s`
            if (!r.tlacitka[0].proslo) neproslo.push(kde)
            if (bez.ulohaDotazu - r.ulohaDotazu > r.tlacitkaDotazu) prisla.push(`${kde}: ${r.rozpis} (sama ${bez.rozpis})`)
          }
        }
      }
    }
    ok(`úloha s ${n} připojeními (sama ${sama} dotazů) a tlačítko jiné i téže firmy v kterémkoli okamžiku: úloha přijde nejvýš o dotazy, které tlačítko samo udělalo (${pokusu} okamžiků; víc ${prisla.length}×${priklady(prisla)})`,
      prisla.length === 0)
    ok(`… tlačítko vedle ní prošlo vždy (neprošlo ${neproslo.length}×${priklady(neproslo)}) a rozestup dotazů na Choice nikdy pod 5 s (nejmenší ${rozestup} ms)`,
      neproslo.length === 0 && rozestup >= 5_000)
  }

  /* Totéž bez tlačítka v simulaci: fronta je obsazená do X ms po začátku
     úlohy (jiné firmy si ji zabraly těsně před ní), X po 250 ms přes
     čtyři rozestupy. Jiní tak vzali nejvýš ⌈X / rozestup⌉ míst a úloha
     nesmí přijít o víc. Hlídá hlavně škvíru mezi koncem dílu a koncem
     připojení: kdyby route počítala zbývající čas od chvíle, kdy
     připojení doběhlo (o odpověď na poslední dotaz později), a ne od
     konce jeho dílu, propadne zbytek úlohy — se 3 připojeními a frontou
     do ~4 s 4 dotazy místo 7. Tlačítka výš (krok 500 ms) se do té
     škvíry netrefí. */
  for (const n of [1, 2, 3, 4]) {
    const vic = []
    let pokusu = 0
    let sama = ''
    for (const odpovedMs of [250, 2_500, 5_000]) {
      const bez = await ulohaSTlacitky(ulohaN(n), odpovedMs, [])
      sama += `${sama ? ', ' : ''}${bez.rozpis}`
      for (let X = 250; X <= 4 * ROZESTUP_DOTAZU_MS; X += 250) {
        const r = await ulohaSTlacitky(ulohaN(n), odpovedMs, [], 0, X)
        pokusu++
        if (bez.ulohaDotazu - r.ulohaDotazu > Math.ceil(X / ROZESTUP_DOTAZU_MS)) vic.push(`${odpovedMs}/${X / 1000} s: ${r.rozpis} (sama ${bez.rozpis})`)
      }
    }
    ok(`úloha s ${n} ${n === 1 ? 'připojením' : 'připojeními'} (sama ${sama}) a fronta obsazená do 0,25–22 s: přijde nejvýš o místa, která vzali jiní (${pokusu} okamžiků; víc ${vic.length}×${priklady(vic)})`,
      vic.length === 0)
  }

  /* Pomalé odpovědi Choice (8 s, víc než rozestup): připojení pak může
     doběhnout dlouho po konci svého dílu. Route počítá zbývající čas od
     konce dílu, takže by další připojení začala i ve chvíli, kdy se do
     konce úlohy nevejdou ani tři místa ve frontě — a běh bez okna by
     připojení odsunul v pořadí. Proto druhá podmínka v route: od teď
     aspoň dva rozestupy (první dotaz hned). U odpovědí do 5,5 s nezabere
     nikdy, tady ano (3 připojení, fronta do 2,5 s: 2. připojení by
     začalo 26,5 s po začátku, 10,5 s před posledním dotazem úlohy). */
  const pozde = []
  let zacatych = 0
  for (const n of [2, 3, 4]) {
    for (let X = 0; X <= 4 * ROZESTUP_DOTAZU_MS; X += 250) {
      const r = await ulohaSTlacitky(ulohaN(n), 8_000, [], 0, X)
      zacatych += r.zacatky.length
      for (const z of r.zacatky) if (z > 37_000 - 2 * ROZESTUP_DOTAZU_MS) pozde.push(`${n} připojení, fronta do ${X / 1000} s: začalo v ${z / 1000} s`)
    }
  }
  ok(`odpovědi Choice po 8 s: žádné připojení úlohy nezačne později než dva rozestupy před jejím posledním dotazem (${zacatych} začatých; pozdě ${pozde.length}×${priklady(pozde)})`,
    pozde.length === 0 && zacatych > 0)

  /* Dávka kliků: opakování z #163 vrací tlačítko přesně na konec dílu
     připojení, takže tenhle stav dřív vyvolalo pokaždé (8× „Ověřit
     znovu“ jedné firmy, úloha se 3 připojeními: úloha 1+2 místo 4+3,
     kliky přitom udělaly 3 dotazy). */
  const kliky = Array.from({ length: 8 }, (_, i) => ({ p: { id: `c${i}000000-0000-0000-0000-0000000000c${i}`, firma: FF, pobocka: pobocka(50 + i), token: `tok-k${i}`, vs: String(800 + i), okno: 20 }, druh: 'overit', za: 0 }))
  const davka = []
  let davek = 0
  for (const odpovedMs of [250, 2_500]) {
    const bez = await ulohaSTlacitky(ulohaN(3), odpovedMs, [])
    for (let ulohaZa = 0; ulohaZa <= 11_000; ulohaZa += 500) {
      const r = await ulohaSTlacitky(ulohaN(3), odpovedMs, kliky, ulohaZa)
      davek++
      if (bez.ulohaDotazu - r.ulohaDotazu > r.tlacitkaDotazu) davka.push(`${odpovedMs}/úloha za ${ulohaZa / 1000} s: ${r.rozpis} (sama ${bez.rozpis}), kliky ${r.tlacitkaDotazu}`)
    }
  }
  ok(`dávka 8 kliků jedné firmy a úloha se 3 připojeními (začne 0–11 s po nich): úloha přijde nejvýš o dotazy kliků (${davek} okamžiků; víc ${davka.length}×${priklady(davka)})`,
    davka.length === 0)
}

{
  /* Pomalý seznam míst (kontrola kódu 4. 11., 2. kolo). Dokud na něj
     čekal další dotaz na rezervace, vzal pomalý Choice (od ~3,7 s na
     dotaz) nebo seznam, který visí do časového limitu, úloze místa ve
     frontě — druhé pobočce se nenačetlo okno. Teď se seznam načítá
     souběžně a čeká na něj jen zápis: každé připojení udělá STEJNĚ
     dotazů jako s rychlým seznamem (a aspoň tři: blízko, nové, okno). */
  const firmaUlohy = (i) => `e${i}eeeeee-0000-0000-0000-000000000000`
  const ulohaN = (n) => Array.from({ length: n }, (_, i) => ({ id: idPripojeni(i), firma: firmaUlohy(i), pobocka: pobocka(30 + i), token: `tok-u${i}`, vs: String(700 + i), okno: 100_000 }))
  for (const n of [2, 3]) {
    const horsi = []
    const bezStolu = []
    let pokusu = 0
    let rychle = ''
    for (const odpovedMs of [250, 2_500]) {
      const r0 = await ulohaSTlacitky(ulohaN(n), odpovedMs, [], 0, 0, 250)
      rychle += `${rychle ? ', ' : ''}${r0.rozpis}`
      for (const mistaMs of [4_000, 5_000, 'visi']) {
        const r = await ulohaSTlacitky(ulohaN(n), odpovedMs, [], 0, 0, mistaMs)
        pokusu++
        const kde = `odpověď ${odpovedMs} ms, seznam míst ${mistaMs}`
        if (r.rozpis !== r0.rozpis || r.rozpis.split('+').some((x) => Number(x) < 3)) horsi.push(`${kde}: ${r.rozpis} (s rychlým seznamem ${r0.rozpis})`)
        if (mistaMs !== 'visi' && !r.stolyVsude) bezStolu.push(kde)
      }
    }
    ok(`úloha s ${n} připojeními a pomalým seznamem míst (4 s, 5 s, visí ${CASOVY_LIMIT_MIST_MS / 1000} s): kdo přijde na řadu, udělá stejně dotazů jako s rychlým seznamem (${rychle}) a aspoň 3 (${pokusu} běhů; jinak ${horsi.length}×${priklady(horsi)})`,
      horsi.length === 0)
    ok(`… se seznamem, který odpoví (4 s, 5 s), má každé připojení, které zapisovalo, stoly u všech řádků (bez stolů ${bezStolu.length}×${priklady(bezStolu)})`,
      bezStolu.length === 0)
  }
}

{
  /* 3. kolo kontroly kódu (nález 1): seznam míst směl ZAČÍT kdykoli do
     konce dílu připojení. Když měl stoly až průchod „okno“ (třetí dotaz,
     ~11 s po začátku dílu) a Choice odpovídal pomalu, konec běhu čekal
     na seznam (2 dotazy po 5,9 s) dlouho přes konec dílu — druhé
     připojení úlohy začalo pozdě s méně dotazy, nebo ho route vynechala.
     Teď v dílu, po kterém přijde další připojení, začne seznam jen tehdy,
     když se celý (NEJDELE_MAPA_MS) vejde do dílu. */
  const prvni = { id: idPripojeni(0), firma: 'e7eeeeee-0000-0000-0000-000000000000', pobocka: pobocka(40), token: 'tok-o0', vs: '810', okno: 100_000, stolyJenVOkne: true }
  const druhe = { id: idPripojeni(1), firma: 'e8eeeeee-0000-0000-0000-000000000000', pobocka: pobocka(41), token: 'tok-o1', vs: '811', okno: 100_000 }
  for (const odpovedMs of [2_500, 3_700]) {
    const r0 = await ulohaSTlacitky([prvni, druhe], odpovedMs, [], 0, 0, 250)
    const r = await ulohaSTlacitky([prvni, druhe], odpovedMs, [], 0, 0, 5_900)
    ok(`úloha, u 1. připojení stoly až v okně, odpověď ${odpovedMs} ms: s pomalým seznamem míst (5,9 s na dotaz) začne 2. připojení stejně jako s rychlým (${r.zacatky.join('/')} ms, s rychlým ${r0.zacatky.join('/')}) a udělá stejně dotazů (${r.rozpis}, s rychlým ${r0.rozpis})`,
      r.zacatky.length === 2 && r.zacatky[1] === r0.zacatky[1] && r.rozpis === r0.rozpis && Number(r.rozpis.split('+')[1]) >= 3)
    ok(`… 2. připojení má stoly u všech řádků; 1. připojení seznam míst v okně nezačalo (nevešel by se do dílu) a skončilo bez chyby (${r.telo.vysledky.map((v) => v.stav).join('/')})`,
      r.stolyPripojeni(druhe) && !r.zkouselMapu(prvni) && r.telo.vysledky[0]?.stav === 'ok')
  }
}

{
  // Databáze PŘED migrací 20261102100000 (kód se nasazuje dřív než db
  // push): funkce úlohy chybí (PGRST202) → úloha čeká jako dřív, frontou
  // za firmu, a načte. Bez toho by úloha do db push nenačetla nic.
  const radky = pripojeniUlohy(1)
  const s = svetSynchronizace({ pripojeniRadky: radky, sifry: { [radky[0].id]: 'sifra-ok' }, uloha: false, choice: () => odpoved(200, [rezervace(1)]) })
  const v = await SYNC.synchronizovatChoice(radky[0].id, { konecMs: s.START + 57_000, posledniDotazMs: s.START + 30_000, uloha: true, prostredi: s.prostredi })
  ok(`databáze před 20261102100000: úloha bez své funkce čeká frontou za firmu a načte (${v.stav}, ${v.dotazu} dotazy)`,
    v.stav === 'ok' && v.dotazu === 3 && s.dotazy.length === 3
    && zabraniUlohy(s).length === 3 && zabraniFronty(s).length === 3
    && zabraniFronty(s).every((r) => r.args.p_tenant === FIRMA && r.args.p_nejdele_cekat_ms > 2 * ROZESTUP_DOTAZU_MS))
  const bez = svetSynchronizace({ fronta: false })
  const v2 = await SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: bez.START + 57_000, uloha: true, prostredi: bez.prostredi })
  ok('… a bez front vůbec (před 20261031100000) úloha na Choice nesáhne a čeká na migraci',
    bez.dotazy.length === 0 && v2.stav === 'chyba' && /20261031100000/.test(bez.db.tabulky.integrace_pripojeni[0].posledni_chyba ?? ''))
}

{
  // 429 → úloha skončí a další připojení v tomhle běhu nezkouší.
  const { behy } = await simulovatUlohu({ pripojeniRadky: pripojeniUlohy(2), behu: 1, choice429: (n) => n === 1 })
  const [b] = behy
  ok('429 u prvního připojení → úloha skončí („omezeno“), druhé se v tomhle běhu nezkouší',
    b.telo.omezeno === true && b.dotazy.length === 1 && b.telo.zpracovano === 1)
  ok('… v odpovědi úlohy (veřejný log GitHubu) nejsou id připojení', !JSON.stringify(b.telo).includes(idPripojeni(0)))
}

{
  // Pořadí čistě: firmy se střídají, nejdéle nenačtené první, kopie podniku pryč.
  const k = (id, tenantId, varSymbol, posledniBeh, zalozeno = '2026-10-01T00:00:00Z') => ({ id, tenantId, varSymbol, posledniBeh, zalozeno })
  const poradi = poradiSynchronizace([
    k('a1', 'A', '1', '2026-10-25T10:00:00Z'), k('a2', 'A', '2', null), k('a3', 'A', '3', '2026-10-25T09:00:00Z'),
    k('a1-kopie', 'A', '1', null, '2026-10-02T00:00:00Z'),
    k('b1', 'B', '9', '2026-10-25T09:30:00Z'),
  ])
  ok(`pořadí: firma B (naposledy dřív) první, pak střídavě; uvnitř firmy nenačtené první; kopie podniku vynechaná (${poradi.join(' ')})`,
    poradi.join(' ') === 'b1 a2 a3 a1')
  ok('prázdný seznam → prázdné pořadí', poradiSynchronizace([]).length === 0)
}

/* ===================================================================== */
console.log('\n== 7. Callback /api/rezervace/choice/callback ==\n')

process.env.INTEGRACE_KLIC_SIFRY = 'ab'.repeat(32)
process.env.CHOICE_CLIENT_ID = 'klient-foodtab'
process.env.CHOICE_CLIENT_SECRET = 'tajne-foodtab'

const KLICE = adresaModulu('lib/integrace-klice.ts', [['server-only', PRAZDNY]])
const { podepsatText, rozsifrovat } = await import(KLICE)

globalThis.__callback = {}
const NEXT = js(`
export function after(fn) { globalThis.__callback.after.push(fn) }
export class NextResponse extends Response {
  static redirect(url) { return new Response(null, { status: 307, headers: { location: String(url) } }) }
}`)
const CALLBACK_ROUTE = await nactiModul('app/api/rezervace/choice/callback/route.ts', [
  ['next/server', NEXT],
  ['@/lib/integrace-klice', KLICE],
  ['@/lib/authz', js('export async function hasAccess(t, p, b) { globalThis.__callback.pravo.push([t, p, b]); return globalThis.__callback.smi }')],
  ['@/lib/supabase/server', js('export async function getServerSupabase() { return globalThis.__callback.klient }')],
  ['@/lib/rezervace-choice-sync', js(`
export async function otestovatToken(token, firma) { globalThis.__callback.testy.push(token); globalThis.__callback.firmyTestu.push(firma); return globalThis.__callback.test }
export async function zapsatVysledekTestu(_k, id, test) { globalThis.__callback.zapsaneTesty.push([id, test]); return true }
export async function jinePripojeniTehozPodniku(t, id, vs) { return globalThis.__callback.jinde }
export async function synchronizovatChoice(id, m) { globalThis.__callback.synchronizace.push({ id, m }) }`)],
])

const NONCE = 'Pokus012345678901234_-'
function svetCallbacku({ uzivatel = UZIVATEL, smi = true, test = { stav: 'ok' }, jinde = false, choice, stav = 'pripojuje_se', nonce = NONCE } = {}) {
  const db = databaze({
    integrace_pripojeni: [pripojeni(ID_PRIPOJENI, { stav, externi_ucet: { domena_zadana: 'cerna-perla.choiceqr.com', pokus: otiskPokusu(nonce) } })],
  })
  db.rpc.integrace_uloz_tajemstvi = (args) => ({ data: null, error: null, args })
  db.klient.auth = { getUser: async () => ({ data: { user: uzivatel ? { id: uzivatel } : null }, error: null }) }
  const sit = []
  globalThis.fetch = async (url, init) => {
    sit.push({ url: String(url), init })
    return choice ? choice(String(url), init) : odpoved(200, { varSymbol: '12345', domain: 'cerna-perla.choiceqr.com', token: TOKEN })
  }
  Object.assign(globalThis.__callback, { klient: db.klient, smi, test, jinde, pravo: [], testy: [], firmyTestu: [], zapsaneTesty: [], synchronizace: [], after: [] })
  return { db, sit }
}

function adresaNavratu({ platnostDo = Math.floor(Date.now() / 1000) + 300, rozsah = 'cerna-perla', vazba = {}, code = 'KOD-Z-CHOICE', nonce = NONCE, navic = '' } = {}) {
  const pokus = slozitPokus({ pripojeniId: ID_PRIPOJENI, platnostDo, nonce, rozsah },
    { tenantId: FIRMA, branchId: POBOCKA, userId: UZIVATEL, ...vazba }, podepsatText)
  return `https://foodtab-rizeni.vercel.app/api/rezervace/choice/callback?code=${code}&customAttribute=${pokus}${navic}`
}

async function zavolat(adresa) {
  const r = await CALLBACK_ROUTE.GET(new Request(adresa))
  const kam = new URL(r.headers.get('location'))
  return { status: r.status, kam, cesta: kam.pathname + kam.search }
}

{
  const s = svetCallbacku()
  const r = await zavolat(adresaNavratu())
  const p = s.db.tabulky.integrace_pripojeni[0]
  ok(`šťastná cesta → ${r.cesta}`, r.cesta === '/cerna-perla/rezervace/napojeni?stav=choice-pripojeno')
  ok('ČISTÁ ADRESA: v přesměrování není kód, token ani pokus', !r.kam.href.includes('KOD-Z-CHOICE') && !r.kam.href.includes(TOKEN) && !r.kam.href.includes(NONCE))
  ok('kód se vyměnil u Choice s clientId a secret z prostředí', s.sit.length === 1 && s.sit[0].url === `${API_CHOICE}/auth/connect/token`
    && JSON.parse(s.sit[0].init.body).secret === 'tajne-foodtab' && JSON.parse(s.sit[0].init.body).code === 'KOD-Z-CHOICE')
  const ulozeni = s.db.rpcVolani.find((x) => x.jmeno === 'integrace_uloz_tajemstvi')
  ok('token uložen JEN ZAŠIFROVANÝ (přes RPC, která sama ověří právo)', ulozeni && !ulozeni.args.p_sifra.includes(TOKEN) && rozsifrovat(ulozeni.args.p_sifra).token === TOKEN)
  ok('u připojení: varSymbol a doména, pokus spotřebovaný, token v registru není',
    p.externi_ucet.var_symbol === '12345' && p.externi_ucet.domena === 'cerna-perla.choiceqr.com' && !p.externi_ucet.pokus && !JSON.stringify(p).includes(TOKEN))
  const pravo = globalThis.__callback.pravo
  ok('právo integrace.manage se ověřilo ZNOVU na pobočce připojení', pravo.length === 1 && pravo[0][1] === 'integrace.manage' && pravo[0][2] === POBOCKA)
  ok('„připojeno“ až z výsledku živého testu (fronta za firmu připojení)', globalThis.__callback.testy[0] === TOKEN && globalThis.__callback.firmyTestu[0] === FIRMA && globalThis.__callback.zapsaneTesty[0]?.[1]?.stav === 'ok'
    && !s.db.zmeny.some((z) => z.data?.stav === 'pripojeno'))
  ok('první načtení až po odpovědi (after)', globalThis.__callback.after.length === 1 && globalThis.__callback.synchronizace.length === 0)
  await globalThis.__callback.after[0]()
  ok('… a jako tlačítko: bez `uloha: true` (přednost ve frontě má jen naplánovaná úloha)',
    globalThis.__callback.synchronizace.length === 1 && globalThis.__callback.synchronizace[0].id === ID_PRIPOJENI
    && globalThis.__callback.synchronizace[0].m?.uloha !== true)

  const znovu = await zavolat(adresaNavratu())
  ok('TENTÝŽ ODKAZ PODRUHÉ → odmítnut, Choice se znovu neptá', znovu.cesta.endsWith('chyba=choice-pokus') && s.sit.length === 1)
}

{
  const s = svetCallbacku({ uzivatel: 'dddddddd-0000-0000-0000-000000000004' })
  const r = await zavolat(adresaNavratu())
  ok('JINÝ PŘIHLÁŠENÝ s cizím odkazem → odmítnut, nic se nevyměnilo ani nespotřebovalo',
    r.cesta.endsWith('chyba=choice-pokus') && s.sit.length === 0 && s.db.tabulky.integrace_pripojeni[0].stav === 'pripojuje_se')
}

{
  const s = svetCallbacku()
  const r = await zavolat(adresaNavratu({ platnostDo: Math.floor(Date.now() / 1000) - 5 }))
  ok('prošlý odkaz → choice-propadly, nic se nevyměnilo', r.cesta.endsWith('chyba=choice-propadly') && s.sit.length === 0)
}

{
  const s = svetCallbacku({ smi: false })
  const r = await zavolat(adresaNavratu())
  ok('bez práva integrace.manage (mezitím odebráno) → pravo, nic se nevyměnilo ani nespotřebovalo',
    r.cesta.endsWith('chyba=pravo') && s.sit.length === 0 && s.db.tabulky.integrace_pripojeni[0].stav === 'pripojuje_se')
}

{
  const s = svetCallbacku({ uzivatel: null })
  const r = await zavolat(adresaNavratu())
  ok('nepřihlášený → choice-prihlaseni, nic se nevyměnilo', r.cesta.endsWith('chyba=choice-prihlaseni') && s.sit.length === 0)
}

{
  const s = svetCallbacku({ nonce: 'JinyPokus2345678901234' })
  const r = await zavolat(adresaNavratu())
  ok('starší odkaz (u připojení už je novější pokus) → odmítnut', r.cesta.endsWith('chyba=choice-pokus') && s.sit.length === 0)
}

{
  const s = svetCallbacku()
  const pokazeny = adresaNavratu().replace('.cerna-perla.', '.cizi-pobocka.')
  const r = await zavolat(pokazeny)
  ok('přepsaný rozsah v odkazu → odmítnut', r.cesta === '/cizi-pobocka/rezervace/napojeni?chyba=choice-pokus' && s.sit.length === 0)
  const nesmysl = await zavolat('https://foodtab-rizeni.vercel.app/api/rezervace/choice/callback?code=x&customAttribute=../../evil')
  ok('nesmyslný pokus → na úvod (/) a nic se nezpracuje', nesmysl.cesta === '/' && s.sit.length === 0 && s.db.zmeny.length === 0)
}

{
  const ulozeneId = process.env.CHOICE_CLIENT_ID
  delete process.env.CHOICE_CLIENT_ID
  const s = svetCallbacku()
  const r = await zavolat(adresaNavratu())
  process.env.CHOICE_CLIENT_ID = ulozeneId
  ok('bez CHOICE_CLIENT_ID na serveru → choice-nenastaveno, nic se nevyměnilo', r.cesta.endsWith('chyba=choice-nenastaveno') && s.sit.length === 0)
}

{
  const s = svetCallbacku({ choice: () => odpoved(400, { error: true, message: 'code KOD-Z-CHOICE invalid' }) })
  const r = await zavolat(adresaNavratu())
  const p = s.db.tabulky.integrace_pripojeni[0]
  ok('Choice kód nepřijal → chyba u připojení (bez kódu v textu) a choice-kod',
    r.cesta.endsWith('chyba=choice-kod') && p.stav === 'chyba' && !p.posledni_chyba.includes('KOD-Z-CHOICE'))
  ok('… token se neukládal', !s.db.rpcVolani.some((x) => x.jmeno === 'integrace_uloz_tajemstvi'))
}

{
  const s = svetCallbacku({ jinde: true })
  const r = await zavolat(adresaNavratu())
  ok('tentýž podnik u jiné pobočky → choice-jinde, token se neuložil',
    r.cesta.endsWith('chyba=choice-jinde') && !s.db.rpcVolani.some((x) => x.jmeno === 'integrace_uloz_tajemstvi'))
}

{
  const s = svetCallbacku({ test: { stav: 'chyba', druh: 'pristup', duvod: 'Choice odmítl přístup (403).' } })
  const r = await zavolat(adresaNavratu())
  ok('živý test neprošel → choice-test, žádné první načtení', r.cesta.endsWith('chyba=choice-test') && globalThis.__callback.after.length === 0)
  const s2 = svetCallbacku({ test: { stav: 'chyba', druh: 'limit', duvod: '429' } })
  const r2 = await zavolat(adresaNavratu())
  ok('test narazil na 429 → token uložený, „Ověřit znovu“ později', r2.cesta.endsWith('chyba=choice-test-pozdeji')
    && s2.db.rpcVolani.some((x) => x.jmeno === 'integrace_uloz_tajemstvi'))
  void s
}

{
  const s = svetCallbacku()
  const r = await zavolat(adresaNavratu({ navic: '&error=access_denied' }))
  ok('majitel v Choice nepovolil → choice-zamitnuto, Choice se neptá', r.cesta.endsWith('chyba=choice-zamitnuto') && s.sit.length === 0
    && s.db.tabulky.integrace_pripojeni[0].stav === 'chyba')
}

/* ===================================================================== */
console.log('\n== 7b. Serverové akce Choice (app/[rozsah]/rezervace/akce.ts) ==\n')

/**
 * SKUTEČNÉ akce „Připojit podnik“, „Ověřit znovu“ a „Načíst teď“.
 * Podstrčené je jen to pod nimi: přístup (kdo co smí), databáze a server
 * (lib/rezervace-choice-sync — ten má vlastní testy výš). Kontrola práva
 * v akci je jediná linie před prací pod service_role, proto se zkouší
 * spuštěním.
 */
globalThis.__akce = {}
const AKCE = await nactiModul('app/[rozsah]/rezervace/akce.ts', [
  ['next/cache', js('export function revalidatePath() {}')],
  ['next/navigation', js('export function redirect(kam) { const e = new Error("NEXT_REDIRECT"); e.kam = kam; throw e }')],
  ['@/lib/authz', js(`export function canSee() { return globalThis.__akce.spravce }
export async function hasAccess(t, p, b) { globalThis.__akce.pravo.push([t, p, b]); return p === 'integrace.manage' ? globalThis.__akce.spravce : false }`)],
  ['@/lib/firma', js('export async function getCurrentTenantId() { return globalThis.__akce.firma }')],
  ['@/lib/integrace-adresa', js("export async function zakladniAdresaAplikace() { return 'https://foodtab-rizeni.vercel.app' }")],
  ['@/lib/integrace-klice', KLICE],
  ['@/lib/komunikace/push-hned', js('export function naplanovatPushKeZdroji() {}')],
  ['@/lib/rezervace-choice-sync', js(`
export async function otestovatToken(token, firma, konecMs) { globalThis.__akce.testyBezOdstupu.push({ token, firma, konecMs }); return { stav: 'ok' } }
export async function overitZnovu(token, firma, pripojeniId, konecMs) { globalThis.__akce.testy.push({ token, firma, pripojeniId, konecMs }); return globalThis.__akce.overeni }
export async function zapsatVysledekTestu(_k, id, test) { globalThis.__akce.zapsane.push([id, test]); return true }
export async function synchronizovatChoice(id, m) { globalThis.__akce.synchronizace.push({ id, m }); return globalThis.__akce.vysledekSync }
export const KONEC_NACIST_TED_MS = globalThis.__uloha.SYNC.KONEC_NACIST_TED_MS`)],
  ['@/lib/rezervace-import', js('export const MAX_RADKU_IMPORTU = 1\nexport function naparsovatCsvRezervaci() {}')],
  ['@/lib/rezervace-prijem-api', js("export const POSKYTOVATEL_PRIJMU = 'prijem-api'\nexport function slozitKlicRezervaci() {}")],
  ['@/lib/rezervace-poskytovatele', js('export function poskytovatelSouboru() {}\nexport function systemyKPriprave() { return [] }')],
  ['@/lib/rezervace-prilohy', js("export const KBELIK_REZERVACI = 'x'\nexport const MAX_BAJTU = 1\nexport const MAX_PRILOH_REZERVACE = 1\nexport function jeTypPriloh() { return false }")],
  ['@/lib/rezervace-typy', js('export const STAVY = []\n' + ['bezpecnaZpatky', 'hlaskaZDatabaze', 'jePlatneDatum', 'precistFormular', 'zkontrolovatPoznamku'].map((f) => `export function ${f}() {}`).join('\n'))],
  ['@/lib/supabase/server', js('export async function getServerSupabase() { return globalThis.__akce.klient }')],
  // Skutečný dotaz.ts (sloupecNeexistuje u místa konání akce, 20261206100000),
  // jen bez `server-only` — mimo Next by import spadl.
  ['@/lib/supabase/dotaz', adresaModulu('lib/supabase/dotaz.ts', [['server-only', js('')]])],
  ['./pristup', js(
    'export function pobockaKZapisu() { return null }\nexport async function zkusPristupRezervacim() { return globalThis.__akce.pristup }\n' +
      // Změna v Choice (20261202100000) — tady se netestuje, jen ať se akce.ts načte.
      "export const PRAVA_HOTOVO_ZMENY = [], PRAVA_ODVOLAT_ZMENU = []\nexport async function zkusPristupKeZmene() { return { stav: 'odepren' } }\nexport async function smiNaPobocceZmeny() { return false }",
  )],
])

const { zasifrovat: zasifrovatKlicem } = await import(KLICE)

async function akce(fn, pole, { spravce = false, zapis = false, stav = 'pripojeno', napojeni = true, vysledekSync = { stav: 'ok', pokracovani: false, dotazu: 3 }, overeni = { stav: 'ok' } } = {}) {
  const db = databaze({ integrace_pripojeni: napojeni ? [pripojeni(ID_PRIPOJENI, { stav })] : [] })
  db.rpc.rezervace_napojeni = () => ({ data: db.tabulky.integrace_pripojeni.map((p) => ({ id: p.id, branch_id: p.branch_id, poskytovatel: p.poskytovatel, stav: p.stav })), error: null })
  db.rpc.integrace_precti_tajemstvi = () => ({ data: zasifrovatKlicem({ token: TOKEN }).sifra, error: null })
  db.klient.auth = { getUser: async () => ({ data: { user: { id: UZIVATEL } }, error: null }) }
  globalThis.__akce = {
    firma: FIRMA, spravce, klient: db.klient, pravo: [], testy: [], testyBezOdstupu: [], zapsane: [], synchronizace: [], vysledekSync, overeni,
    pristup: { stav: 'ok', ctx: {}, scope: {}, pobocky: [{ id: POBOCKA, nazev: 'Černá Perla', slug: 'cerna-perla', zona: 'Europe/Prague', zapis }] },
  }
  const fd = new FormData()
  for (const [k, v] of Object.entries({ rozsah: 'cerna-perla', ...pole })) fd.append(k, v)
  let kam = null
  try {
    await fn(fd)
  } catch (e) {
    if (!e.kam) throw e
    kam = e.kam
  }
  return { kam, db, a: globalThis.__akce }
}

{
  const ctenar = await akce(AKCE.nacistChoiceTed, { id: ID_PRIPOJENI })
  ok('„Načíst teď“ od toho, kdo jen čte → pravo a ŽÁDNÉ načítání pod service_role',
    ctenar.kam?.endsWith('chyba=pravo') && ctenar.a.synchronizace.length === 0)
  const obsluha = await akce(AKCE.nacistChoiceTed, { id: ID_PRIPOJENI }, { zapis: true })
  ok('… kdo na pobočce zapisuje rezervace → načte (s minutovým odstupem od minulého běhu, ve frontě jako tlačítko)',
    obsluha.kam?.endsWith('stav=choice-nacteno') && obsluha.a.synchronizace.length === 1
    && obsluha.a.synchronizace[0].id === ID_PRIPOJENI && obsluha.a.synchronizace[0].m.nejmeneOdMinulehoMs === 60_000
    && obsluha.a.synchronizace[0].m.uloha !== true)
  // Kolik času na tři dotazy vedle běžícího načítání stačí, zkouší 6a
  // (s tímhle KONEC_NACIST_TED_MS); tady, že ho akce opravdu předává
  // a že po něm zbude 5 s do stropu stránky (maxDuration 60).
  const konec = obsluha.a.synchronizace[0]?.m.konecMs - Date.now()
  ok(`… s koncem KONEC_NACIST_TED_MS po kliku (${Math.round(konec / 1000)} s; strop stránky 60 s, 5 s na vykreslení)`,
    konec <= SYNC.KONEC_NACIST_TED_MS && konec > SYNC.KONEC_NACIST_TED_MS - 5_000 && SYNC.KONEC_NACIST_TED_MS <= 55_000)
  const spravce = await akce(AKCE.nacistChoiceTed, { id: ID_PRIPOJENI }, { spravce: true })
  ok('… správce napojení taky', spravce.a.synchronizace.length === 1)
  const obsazeno = await akce(AKCE.nacistChoiceTed, { id: ID_PRIPOJENI }, { zapis: true, vysledekSync: { stav: 'ok', pokracovani: true, dotazu: 0 } })
  ok('… fronta firmy zabraná jiným během (0 dotazů) → „zkuste za minutu“, ne „část načtená“', obsazeno.kam?.endsWith('chyba=choice-chvili'))
  const cast = await akce(AKCE.nacistChoiceTed, { id: ID_PRIPOJENI }, { zapis: true, vysledekSync: { stav: 'ok', pokracovani: true, dotazu: 4 } })
  ok('… načtená část (došel čas) → „část načtená“', cast.kam?.endsWith('stav=choice-nacteno-cast'))
  const neovereny = await akce(AKCE.nacistChoiceTed, { id: ID_PRIPOJENI }, { zapis: true, stav: 'chyba' })
  ok('… neověřené připojení se nenačítá', neovereny.kam?.endsWith('chyba=choice-neovereno') && neovereny.a.synchronizace.length === 0)
}

{
  const bez = await akce(AKCE.overitChoice, { id: ID_PRIPOJENI }, { zapis: true })
  ok('„Ověřit znovu“ bez správy napojení → pravo, žádný test', bez.kam?.endsWith('chyba=pravo') && bez.a.testy.length === 0)
  const s = await akce(AKCE.overitChoice, { id: ID_PRIPOJENI }, { spravce: true })
  ok('… správce: test uloženým tokenem, ve frontě ZA FIRMU (souběžné kliky si frontu nezaberou)',
    s.kam?.endsWith('stav=choice-overeno') && s.a.testy.length === 1 && s.a.testy[0].token === TOKEN && s.a.testy[0].firma === FIRMA)
  ok('… přes odstup na připojení (overitZnovu s id připojení, ne test napřímo) a s koncem do 50 s',
    s.a.testy[0]?.pripojeniId === ID_PRIPOJENI && s.a.testyBezOdstupu.length === 0
    && s.a.testy[0].konecMs <= Date.now() + 50_000 && s.a.testy[0].konecMs > Date.now() + 40_000
    && s.a.zapsane.length === 1 && s.a.zapsane[0][1]?.stav === 'ok')
  const brzy = await akce(AKCE.overitChoice, { id: ID_PRIPOJENI }, { spravce: true, overeni: 'brzy' })
  ok('„Ověřit znovu“ před uplynutím minuty → „znovu za minutu“, u napojení se nic nezapíše',
    brzy.kam?.endsWith('chyba=choice-overeno-chvili') && brzy.a.zapsane.length === 0)
}

{
  const ODKAZ = `https://cernaperlatabor.choiceqr.com/admin/open-api/connect?clientId=klient-foodtab&redirectUrl=${encodeURIComponent(CALLBACK)}&scope=all&response_type=code&digit=8378`
  const adresa = await akce(AKCE.pripojitChoice, { pobocka: POBOCKA, podnik: 'cernaperlatabor.choiceqr.com' }, { spravce: true, napojeni: false })
  ok('„Připojit podnik“ jen s adresou podniku → „vložte celý odkaz“, na Choice se NEPŘESMĚRUJE a nic se nezaloží',
    adresa.kam?.endsWith('chyba=choice-odkaz-chybi') && adresa.db.zmeny.length === 0)
  const s = await akce(AKCE.pripojitChoice, { pobocka: POBOCKA, podnik: ODKAZ }, { spravce: true, napojeni: false })
  const kam = s.kam ? new URL(s.kam) : null
  ok('s odkazem z Choice → na stránku připojení podniku s digit od Choice, naším callbackem a podepsaným pokusem',
    kam?.origin === 'https://cernaperlatabor.choiceqr.com' && kam.pathname === '/admin/open-api/connect'
    && kam.searchParams.get('digit') === '8378' && kam.searchParams.get('redirectUrl') === CALLBACK
    && kam.searchParams.get('clientId') === 'klient-foodtab' && rozebratPokus(kam.searchParams.get('customAttribute')) !== null)
  ok('… připojení založené jako „připojuje se“ (ne připojeno)',
    s.db.tabulky.integrace_pripojeni.length === 1 && s.db.tabulky.integrace_pripojeni[0].stav === 'pripojuje_se')
  const jinam = await akce(AKCE.pripojitChoice, { pobocka: POBOCKA, podnik: ODKAZ.replace(encodeURIComponent(CALLBACK), encodeURIComponent('https://jinde.example.com/cb')) }, { spravce: true, napojeni: false })
  ok('odkaz z Choice s jiným callbackem → choice-odkaz-callback', jinam.kam?.endsWith('chyba=choice-odkaz-callback') && jinam.db.zmeny.length === 0)
  const cizi = await akce(AKCE.pripojitChoice, { pobocka: POBOCKA, podnik: ODKAZ.replace('clientId=klient-foodtab', 'clientId=jina') }, { spravce: true, napojeni: false })
  ok('odkaz jiné aplikace → choice-odkaz-aplikace', cizi.kam?.endsWith('chyba=choice-odkaz-aplikace'))
  const bezPrava = await akce(AKCE.pripojitChoice, { pobocka: POBOCKA, podnik: ODKAZ }, { zapis: true, napojeni: false })
  ok('bez správy napojení → pravo, nic se nezaloží', bezPrava.kam?.endsWith('chyba=pravo') && bezPrava.db.zmeny.length === 0)
}

/* ===================================================================== */
console.log('\n== 8. Do Choice se nezapisuje; nastavení ==\n')
{
  const soubory = ['lib/rezervace-choice.ts', 'lib/rezervace-choice-sync.ts', 'app/api/rezervace/choice/callback/route.ts', 'app/api/uloha/rezervace-choice/route.ts', 'app/[rozsah]/rezervace/akce.ts']
  // Bez komentářů — hlavička modulu o confirm/cancel schválně mluví.
  const bezKomentaru = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const kod = soubory.map((f) => bezKomentaru(cti(f))).join('\n')
  ok('vyříznutí komentářů něco nechalo (kontrola nečte prázdno)', kod.length > 20000 && kod.includes('bookings/list'))
  ok('žádné PUT ani confirm/cancel na Choice', !/method:\s*['"](PUT|PATCH|DELETE)['"]/.test(kod) && !/\/bookings\/[^'"`]*\/(confirm|cancel)/.test(kod))
  ok('jediný POST na Choice je výměna kódu', (cti('lib/rezervace-choice.ts').match(/method:\s*'POST'/g) ?? []).length === 1
    && /auth\/connect\/token`,\s*\{\s*method: 'POST'/.test(cti('lib/rezervace-choice.ts')))
  const env = cti('.env.example')
  ok('.env.example má CHOICE_CLIENT_ID a CHOICE_CLIENT_SECRET (bez NEXT_PUBLIC_)', /^CHOICE_CLIENT_ID=$/m.test(env) && /^CHOICE_CLIENT_SECRET=$/m.test(env) && !/NEXT_PUBLIC_CHOICE/.test(env))
  ok('karta prostředí nečte (klíče a secret zná jen server)', !/process\.env|nastaveniChoice/.test(cti('app/[rozsah]/rezervace/napojeni/choice-karta.tsx')))
  ok('karta bez nastavení řekne „čeká na nastavení“ a připojit nenabídne',
    /!nastaveno \?[\s\S]*Čeká na nastavení/.test(cti('app/[rozsah]/rezervace/napojeni/choice-karta.tsx'))
    && /\{nastaveno && kPripojeni\.length > 0 \?/.test(cti('app/[rozsah]/rezervace/napojeni/choice-karta.tsx')))
  ok('stránka Napojení si přístup ověřuje sama a má čas na frontu (maxDuration 60)',
    /zkusPristupRezervacim\(/.test(cti('app/[rozsah]/rezervace/napojeni/page.tsx')) && /export const maxDuration = 60/.test(cti('app/[rozsah]/rezervace/napojeni/page.tsx')))
}

/* ===================================================================== */
console.log('\n== 8b. Fronta v migraci: zámky řádků firmy a fronty ==\n')
{
  // Souběh dvou spojení zkouší krok105 (oddíl 2b, dblink) — jen proti
  // PostgreSQL v CI, PGlite má jediné spojení. Tady aspoň text funkce:
  // `zabrano_do` se čte JEDNÍM příkazem, který zamyká řádek firmy, a to
  // dřív, než se zamkne fronta a změří čas. Bez zámku by dvě souběžná
  // volání téže firmy přečetla starý `zabrano_do` a dotaz dostala obě.
  // Platná definice je ta POSLEDNÍ (20261102100000 ji nahradila).
  const sql = cti('supabase/migrations/20261102100000_rezervace_choice_fronta_tlacitka.sql').replace(/--[^\n]*/g, '')
  const zacatek = sql.indexOf('create or replace function public.rezervace_choice_zabrat_dotaz(')
  const telo = zacatek < 0 ? '' : sql.slice(zacatek, sql.indexOf('end $$;', zacatek))
  const pozdejsi = fs.readdirSync(path.join(KOREN, 'supabase/migrations'))
    .filter((f) => f.slice(0, 14) > '20261102100000' && /function public\.rezervace_choice_zabrat_dotaz(_ulohy)?\(/.test(cti(`supabase/migrations/${f}`)))
  ok(`žádná pozdější migrace funkci fronty znovu nedefinuje (jinak čte tahle kontrola starou verzi)${pozdejsi.length ? ': ' + pozdejsi.join(', ') : ''}`,
    pozdejsi.length === 0)
  ok('vyříznutí funkce fronty z migrace něco našlo (kontrola nečte prázdno)',
    telo.length > 500 && telo.includes('zabrano_do') && telo.includes('v_ted := clock_timestamp()'))
  const cteni = telo.split(';').map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => /^select\b/i.test(p) && /\bzabrano_do\b/.test(p))
  ok(`zabrano_do se čte jediným příkazem a ten zamyká řádek firmy: „${cteni[0] ?? '—'}“`,
    cteni.length === 1 && /^select f\.zabrano_do into v_firma from app\.rezervace_choice_fronta_firmy f where f\.tenant_id = p_tenant for update$/i.test(cteni[0]))
  const iFirma = telo.indexOf('from app.rezervace_choice_fronta_firmy f')
  const iFronta = telo.indexOf('from app.rezervace_choice_fronta q')
  const iTed = telo.indexOf('v_ted := clock_timestamp()')
  const iPorovnani = telo.indexOf('if v_firma > v_ted')
  ok('pořadí: zámek firmy, zámek fronty, teprve pak čas a porovnání (zámky vždy ve stejném pořadí)',
    iFirma > 0 && iFirma < iFronta && iFronta < iTed && iTed < iPorovnani)

  // Vstup úlohy (nezávislé ověření PR #163, nález 3): firmu nebere, takže
  // zámek řádku fronty je JEDINÉ, co ji řadí za souběžné tlačítko — bez
  // něj by obě dostaly tentýž čas. Souběh zkouší krok105 (2b, jen CI),
  // tady text, který jde pustit všude.
  const zUlohy = sql.indexOf('create function public.rezervace_choice_zabrat_dotaz_ulohy(')
  const teloUlohy = zUlohy < 0 ? '' : sql.slice(zUlohy, sql.indexOf('end $$;', zUlohy))
  ok('vyříznutí vstupu úlohy z migrace něco našlo (kontrola nečte prázdno)',
    teloUlohy.length > 300 && teloUlohy.includes('dalsi_volny') && teloUlohy.includes('v_ted := clock_timestamp()'))
  const cteniFronty = teloUlohy.split(';').map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => /^select\b/i.test(p) && /\bdalsi_volny\b/.test(p))
  ok(`vstup úlohy čte dalsi_volny jediným příkazem a ten zamyká řádek fronty: „${cteniFronty[0] ?? '—'}“`,
    cteniFronty.length === 1 && /^select q\.dalsi_volny into v_volny from app\.rezervace_choice_fronta q where q\.jediny for update$/i.test(cteniFronty[0]))
  ok('… a čas měří až po tom zámku',
    teloUlohy.indexOf('from app.rezervace_choice_fronta q') > 0
    && teloUlohy.indexOf('from app.rezervace_choice_fronta q') < teloUlohy.indexOf('v_ted := clock_timestamp()'))
}

/* ===================================================================== */
console.log('\n== 9. Karta Choice (vykreslená komponenta) ==\n')
{
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const REACT = JSON.stringify(import.meta.resolve('react'))
  const Karta = (await nactiModul('app/[rozsah]/rezervace/napojeni/choice-karta.tsx', [
    ['next/link', js(`import { createElement } from ${REACT}\nexport default function Link({ href, children, ...z }) { return createElement("a", { href, ...z }, children) }`)],
    ['../akce', js('export async function nacistChoiceTed() {}\nexport async function odpojitNapojeni() {}\nexport async function overitChoice() {}\nexport async function pripojitChoice() {}')],
    ['../../vzkazy/tlacitko-odeslat', js(`import { createElement } from ${REACT}\nexport default function T({ children, className }) { return createElement("button", { type: "submit", className }, children) }`)],
  ])).ChoiceKarta

  const P1 = { id: POBOCKA, nazev: 'Černá Perla', slug: 'cerna-perla', zona: 'Europe/Prague', zapis: true }
  const P2 = { id: 'bbbbbbbb-0000-0000-0000-000000000077', nazev: 'Bernard', slug: 'bernard', zona: 'Europe/Prague', zapis: false }
  const napojeni = (x) => ({ id: ID_PRIPOJENI, branch_id: POBOCKA, poskytovatel: 'choice', stav: 'pripojeno', nazev: 'Choice — cerna-perla.choiceqr.com',
    posledni_test_kdy: '2026-10-25T19:00:00Z', posledni_sync_kdy: '2026-10-25T19:30:00Z', posledni_sync_pocet_radku: 37, posledni_chyba: null, ...x })
  const vykreslit = (props) => renderToStaticMarkup(createElement(Karta, { rozsah: 'cerna-perla', pobocky: [P1, P2], napojeni: [], nastaveno: true, spravaPobocek: [POBOCKA, P2.id], ...props }))
  const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

  const nenastaveno = vykreslit({ nastaveno: false })
  ok('bez klíčů na serveru: „Čeká na nastavení“ s názvy proměnných, žádné připojení',
    text(nenastaveno).includes('Čeká na nastavení') && nenastaveno.includes('CHOICE_CLIENT_ID') && !nenastaveno.includes('name="podnik"') && !text(nenastaveno).includes('Připojit podnik'))
  ok('… a nikde „Připojeno“', !text(nenastaveno).includes('Připojeno'))

  const formular = vykreslit({})
  ok('správce: formulář s adresou podniku, výběrem pobočky a tlačítkem „Připojit podnik v Choice“',
    formular.includes('name="podnik"') && formular.includes('name="pobocka"') && formular.includes('name="rozsah" value="cerna-perla"')
    && text(formular).includes('Připojit podnik v Choice') && text(formular).includes('api@choiceqr.com'))

  const pripojeno = vykreslit({ napojeni: [napojeni({})] })
  ok('připojený Choice: „Připojeno“, čas a počet posledního načtení, Načíst teď, Ověřit znovu, Odpojit',
    text(pripojeno).includes('Připojeno') && text(pripojeno).includes('naposledy načteno') && text(pripojeno).includes('37 rezervací')
    && text(pripojeno).includes('Načíst teď') && text(pripojeno).includes('Ověřit znovu') && text(pripojeno).includes('Odpojit'))
  ok('… pobočku s připojeným Choice formulář znovu nenabízí (zbyde Bernard)',
    (pripojeno.match(/<option /g) ?? []).length === 0 && pripojeno.includes(`name="pobocka" value="${P2.id}"`))

  const chyba = vykreslit({ napojeni: [napojeni({ stav: 'vyzaduje_pozornost', posledni_chyba: 'Choice odmítl přístup (401). Připojte podnik znovu.' })] })
  ok('chyba u napojení se ukáže a „Načíst teď“ ne (neověřené)', text(chyba).includes('Choice odmítl přístup (401)') && !text(chyba).includes('Načíst teď')
    && !text(chyba).includes('Připojeno') && text(chyba).includes('Vyžaduje pozornost'))

  const ceka = vykreslit({ napojeni: [napojeni({ stav: 'pripojuje_se', posledni_sync_kdy: null, posledni_test_kdy: null })] })
  ok('rozjeté připojení: „Čeká na povolení v Choice“, bez Ověřit znovu', text(ceka).includes('Čeká na povolení v Choice') && !text(ceka).includes('Ověřit znovu'))

  const obsluha = vykreslit({ napojeni: [napojeni({})], spravaPobocek: [] })
  ok('kdo jen zapisuje rezervace: Načíst teď ano, Ověřit/Odpojit/připojit ne',
    text(obsluha).includes('Načíst teď') && !text(obsluha).includes('Ověřit znovu') && !text(obsluha).includes('Odpojit') && !obsluha.includes('name="podnik"'))
  const ctenar = vykreslit({ napojeni: [napojeni({})], spravaPobocek: [], pobocky: [{ ...P1, zapis: false }] })
  ok('kdo jen čte: žádné tlačítko', !text(ctenar).includes('Načíst teď') && !ctenar.includes('<form'))

  // Celá obrazovka Napojení: karta Choice je v ní a obecné „Připravit
  // napojení“ Choice nenabízí (vlastní karta, jinak by vznikla druhá,
  // nikdy neověřitelná karta téhož systému).
  const AKCE_NAPOJENI = js([
    'nacistChoiceTed', 'odpojitNapojeni', 'overitChoice', 'pripojitChoice', 'pripravitNapojeni', 'vydatKlicPrijmuRezervaci', 'importovatSoubor',
  ].map((f) => `export async function ${f}() {}`).join('\n'))
  const NapojeniObsah = (await nactiModul('app/[rozsah]/rezervace/napojeni/obsah.tsx', [
    ['next/link', js(`import { createElement } from ${REACT}\nexport default function Link({ href, children, ...z }) { return createElement("a", { href, ...z }, children) }`)],
    ['../akce', AKCE_NAPOJENI],
    ['../prvky', js('export function HlaskaAkce() { return null }\nexport function ZalozkyRezervaci() { return null }')],
    ['../../vzkazy/tlacitko-odeslat', js(`import { createElement } from ${REACT}\nexport default function T({ children, className }) { return createElement("button", { type: "submit", className }, children) }`)],
  ])).NapojeniObsah
  const obrazovka = renderToStaticMarkup(createElement(NapojeniObsah, {
    rozsah: 'cerna-perla', pobocky: [P1], napojeni: [napojeni({})], smiSpravovat: true, spravaPobocek: [POBOCKA], choiceNastaveno: true,
    adresaPrijmu: 'https://foodtab-rizeni.vercel.app/api/rezervace/prijem',
  }))
  const vyber = obrazovka.slice(obrazovka.indexOf('name="system"'), obrazovka.indexOf('</select>', obrazovka.indexOf('name="system"')))
  ok('obrazovka Napojení má kartu Choice s připojeným podnikem', text(obrazovka).includes('Choice — rezervace načítané přímo') && text(obrazovka).includes('Choice — cerna-perla.choiceqr.com'))
  ok('„Připravit napojení“ Choice nenabízí (jiné systémy ano)', vyber.length > 0 && !vyber.includes('value="choice"') && vyber.includes('value="thefork"'))
  ok('v přehledu systémů má Choice „napojení hotové“', /Choice<\/h3>[\s\S]{0,400}napojení hotové/.test(obrazovka))
  const prime = obrazovka.slice(obrazovka.indexOf('Přímé napojení na rezervační systém'), obrazovka.indexOf('Které systémy jde napojit'))
  ok('připojený Choice se v „Přímém napojení“ neukazuje podruhé',
    prime.includes('Zatím žádné napojení') && !prime.includes('<strong>Choice</strong>') && (text(obrazovka).match(/Choice — cerna-perla\.choiceqr\.com/g) ?? []).length === 1)
}

/* ===================================================================== */
console.log('\n== 10. Každý kód hlášky má text ==\n')
{
  const prvky = cti('app/[rozsah]/rezervace/prvky.tsx')
  const hlasky = prvky.slice(prvky.indexOf('export function HlaskaAkce'))
  const kody = new Set()
  for (const f of ['app/[rozsah]/rezervace/akce.ts', 'app/api/rezervace/choice/callback/route.ts']) {
    for (const m of cti(f).matchAll(/'(choice-[a-z-]+)'/g)) kody.add(m[1])
    for (const m of cti(f).matchAll(/\?\s*'(choice-[a-z-]+)'\s*:\s*'(choice-[a-z-]+)'/g)) { kody.add(m[1]); kody.add(m[2]) }
  }
  ok(`našly se kódy hlášek Choice (${kody.size})`, kody.size >= 15)
  const bezTextu = [...kody].filter((k) => !hlasky.includes(`'${k}':`))
  ok(`každý kód z akcí a callbacku má v HlaskaAkce text${bezTextu.length ? ' — chybí: ' + bezTextu.join(', ') : ''}`, bezTextu.length === 0)
  // „choice-test-pozdeji“ dostane test, který nedoběhl z KTERÉHOKOLI
  // dočasného důvodu — i plná fronta (Foodtab zrovna načítá jinde).
  // Nezávislé ověření 26. 10.: text uváděl jen „Choice neodpovídá nebo
  // omezuje dotazy“, takže člověk hledal chybu u Choice.
  const pozdeji = /'choice-test-pozdeji':\s*'([^']+)'/.exec(hlasky)?.[1] ?? ''
  ok(`„choice-test-pozdeji“ uvádí i plnou frontu, nejen výpadek Choice: „${pozdeji.slice(0, 90)}…“`,
    /neodpovídá/.test(pozdeji) && /omezuje/.test(pozdeji) && /Foodtab z Choice zrovna načítá/.test(pozdeji) && /Ověřit znovu/.test(pozdeji))
}

/* ===================================================================== */
console.log('\n== 11. Stoly z Choice (locationPoints → „Patro: S1–S12“) ==\n')

/** Hodnota pro oddíl. Výjimka shodí jednu jmenovanou kontrolu, ne celý soubor (2. kolo kontroly kódu). */
const nebo = (popis, fn, nahrada) => {
  try { return fn() } catch (e) { ok(`${popis} (výjimka: ${e?.message})`, false); return nahrada }
}
const PRAZDNA_MAPA = { oblasti: [], mista: new Map(), uplna: true }
const MAPA = nebo('mapa míst z oblastí a stolů Choice se postaví', () => mapaMist(oblastiZOdpovedi(OBLASTI_CHOICE), [MISTA_CHOICE[PATRO], MISTA_CHOICE[TERASA], MISTA_CHOICE[BAR], MISTA_CHOICE[S_SEBOU]]), PRAZDNA_MAPA)

/** Podstrčené Choice API: rezervace po průchodech, oblasti a místa; počítá volání. */
function apiSeStoly({ rezervace: seznam, oblasti = () => ({ stav: 'ok', oblasti: OBLASTI_CHOICE }), mista = (id) => ({ stav: 'ok', mista: MISTA_CHOICE[id] ?? [] }) }) {
  const volani = { stranky: 0, oblasti: 0, mista: [] }
  return {
    volani,
    api: {
      async nacistStranku() { volani.stranky += 1; return { stav: 'ok', rezervace: seznam } },
      async nacistOblasti() { volani.oblasti += 1; return oblasti() },
      async nacistMistaOblasti(_t, id) { volani.mista.push(id); return mista(id) },
    },
  }
}
const pockatVzdy = () => {
  const p = { n: 0 }
  p.fn = async () => { p.n += 1; return true }
  return p
}
const TED_STOLY = Date.UTC(2026, 10, 4, 15, 0, 0)

const LICHA_POLOVINA = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
const VSE12 = Array.from({ length: 12 }, (_, i) => i + 1)

/**
 * Jedna kontrola = jedno volání: výjimka shodí jen tuhle kontrolu, ne
 * zbytek oddílu (dřív jedna výjimka v `zkus` schovala dalších 13).
 * Jméno je pevné, naměřené jde za něj („vyšlo …“) — rozbití kontrolu
 * nepřejmenuje a skript s rozbitími ji najde.
 */
const kontrola = (popis, fn) => {
  let x
  try { x = fn() } catch (e) { ok(`${popis} (výjimka: ${e?.message})`, false); return }
  const [podminka, namereno] = Array.isArray(x) ? x : [x, undefined]
  ok(namereno === undefined ? popis : `${popis} (vyšlo ${namereno})`, Boolean(podminka))
}
/** Jeden běh a víc kontrol nad ním. Spadne-li sám běh, spadne každá kontrola svým jménem. */
async function beh(popis, spustit, kontroly) {
  let v
  let vyjimka = null
  try { v = await spustit() } catch (e) { vyjimka = e }
  for (const [nazev, fn] of kontroly) {
    if (vyjimka) ok(`${nazev} (běh „${popis}“ spadl: ${vyjimka?.message})`, false)
    else kontrola(nazev, () => fn(v))
  }
}

{
  // --- převod jednoho seznamu stolů na text
  kontrola('rezervace #105 (S1–S12 na patře) → „Patro: S1–S12“', () => {
    const x = mistoZChoice(stolyPatra(...VSE12), MAPA)
    return [x === 'Patro: S1–S12', x]
  })
  kontrola('dvě oblasti v pořadí z Choice, ne z rezervace → „Patro: S1, S2 · Terasa: L7“', () => {
    const x = mistoZChoice([idS(TERASA, 'L7'), ...stolyPatra(2, 1)], MAPA)
    return [x === 'Patro: S1, S2 · Terasa: L7', x]
  })
  kontrola('tři po sobě rozsahem, osamělý zvlášť → „Patro: S1–S3, S5“', () => {
    const x = mistoZChoice(stolyPatra(5, 1, 2, 3), MAPA)
    return [x === 'Patro: S1–S3, S5', x]
  })
  kontrola('řazení podle čísla, ne podle písmen (S2 před S9 před S10) → „Patro: S2, S9, S10“', () => {
    const x = mistoZChoice(stolyPatra(10, 2, 9), MAPA)
    return [x === 'Patro: S2, S9, S10', x]
  })
  kontrola('rozsah přes desítky (S9, S10, S11) → „Patro: S9–S11“', () => {
    const x = mistoZChoice(stolyPatra(11, 9, 10), MAPA)
    return [x === 'Patro: S9–S11', x]
  })
  kontrola('čísla bez písmen → „Bar/Restaurace: 1–7“', () => {
    const x = mistoZChoice(['1', '2', '3', '4', '5', '6', '7'].map((n) => idS(BAR, n)), MAPA)
    return [x === 'Bar/Restaurace: 1–7', x]
  })
  const oblastJmen = (nazev, jmena) => mapaMist([{ id: 'o1', nazev }], [jmena.map((name, i) => ({ _id: `c${i}`, name }))])
  const vsechnyZ = (jmena) => jmena.map((_, i) => `c${i}`)
  kontrola('společné slovo se v rozsahu podruhé nepíše → „Sál: Stůl 1–3“', () => {
    const jmena = ['Stůl 1', 'Stůl 2', 'Stůl 3']
    const x = mistoZChoice(vsechnyZ(jmena), oblastJmen('Sál', jmena))
    return [x === 'Sál: Stůl 1–3', x]
  })
  // Rozsah jen přes stoly, které jdou po sobě v oblasti I JMÉNEM (kontrola kódu 4. 11.).
  kontrola('jiná písmena se do rozsahu nespojí: L10, P1, P2 na terase → „Terasa: L10, P1, P2“ (ne „L10–P2“)', () => {
    const x = mistoZChoice([idS(TERASA, 'L10'), idS(TERASA, 'P1'), idS(TERASA, 'P2')], MAPA)
    return [x === 'Terasa: L10, P1, P2', x]
  })
  kontrola('stoly vedle sebe v oblasti, ale ne jménem: S3, S10, Salonek → „Sál: S3, S10, Salonek“ (ne „S3–Salonek“)', () => {
    const jmena = ['S3', 'S10', 'Salonek']
    const x = mistoZChoice(vsechnyZ(jmena), oblastJmen('Sál', jmena))
    return [x === 'Sál: S3, S10, Salonek', x]
  })
  kontrola('číslo navazuje, písmeno ne: A1, B2, C3 → „Sál: A1, B2, C3“ (ne „A1–C3“)', () => {
    const jmena = ['A1', 'B2', 'C3']
    const x = mistoZChoice(vsechnyZ(jmena), oblastJmen('Sál', jmena))
    return [x === 'Sál: A1, B2, C3', x]
  })
  kontrola('číslo vynechané v oblasti (S3 v Choice není): S1, S2, S4 → „Sál: S1, S2, S4“ (ne „S1–S4“)', () => {
    const jmena = ['S1', 'S2', 'S4']
    const x = mistoZChoice(vsechnyZ(jmena), oblastJmen('Sál', jmena))
    return [x === 'Sál: S1, S2, S4', x]
  })
  kontrola('rozsah skončí u stolu s jiným jménem: Bar 1–3 a Okno → „Bar: Bar 1–3, Okno“', () => {
    const jmena = ['Bar 1', 'Bar 2', 'Bar 3', 'Okno']
    const x = mistoZChoice(vsechnyZ(jmena), oblastJmen('Bar', jmena))
    return [x === 'Bar: Bar 1–3, Okno', x]
  })

  kontrola('jeden neznámý stůl se započítá, jméno se nevymýšlí → „Patro: S1 · 1 stůl bez názvu“', () => {
    const x = mistoZChoice([...stolyPatra(1), 'f00000000000000000000099'], MAPA)
    return [x === 'Patro: S1 · 1 stůl bez názvu', x]
  })
  kontrola('… dva → „2 stoly bez názvu“, pět → „5 stolů bez názvu“', () => {
    const a = mistoZChoice(['f1', 'f2'], MAPA)
    const b = mistoZChoice(['f1', 'f2', 'f3', 'f4', 'f5'], MAPA)
    return [a === '2 stoly bez názvu' && b === '5 stolů bez názvu', `${a} / ${b}`]
  })
  // 3. kolo kontroly kódu: stůl bez jména ze ZNÁMÉ oblasti šel na konec
  // bez oblasti a kalendář pak neukázal ani část podniku.
  kontrola('stůl, který Choice zná bez jména, je v mapě (není „mimo seznam míst“) a píše se „bez názvu“ U SVÉ OBLASTI', () => {
    const m = mapaMist([{ id: 'o1', nazev: 'Patro' }], [[{ _id: 'm1', name: 'S1' }, { _id: 'm2', name: '' }, { _id: 'm3' }]])
    const x = mistoZChoice(['m1', 'm2', 'm3'], m)
    return [m.mista.has('m2') && m.mista.has('m3') && x === 'Patro: S1, 2 stoly bez názvu', x]
  })
  kontrola('jen stoly bez jména ze známé oblasti → „Patro: 2 stoly bez názvu“; s neznámým stolem navíc → „… · 1 stůl bez názvu“ na konci', () => {
    const m = mapaMist([{ id: 'o1', nazev: 'Patro' }, { id: 'o2', nazev: 'Terasa' }], [[{ _id: 'm2', name: '' }, { _id: 'm3' }], [{ _id: 't1', name: 'L1' }]])
    const a = mistoZChoice(['m2', 'm3'], m)
    const b = mistoZChoice(['t1', 'm2', 'f00000000000000000000099'], m)
    return [a === 'Patro: 2 stoly bez názvu' && b === 'Patro: 1 stůl bez názvu · Terasa: L1 · 1 stůl bez názvu', `${a} | ${b}`]
  })
  kontrola('NEcelá mapa (víc oblastí, než se načetlo): neznámý stůl → undefined (uložené zůstane), ne „bez názvu“', () => {
    const m = mapaMist([{ id: 'o1', nazev: 'Patro' }], [[{ _id: 'm1', name: 'S1' }]], false)
    const x = mistoZChoice(['m1', 'f00000000000000000000099'], m)
    return [x === undefined, String(x)]
  })
  kontrola('… stoly z načtené části necelé mapy se zapíšou normálně („Patro: S1“)', () => {
    const m = mapaMist([{ id: 'o1', nazev: 'Patro' }], [[{ _id: 'm1', name: 'S1' }]], false)
    const x = mistoZChoice(['m1'], m)
    return [x === 'Patro: S1', x]
  })
  kontrola('prázdné pole = žádné stoly → \'\' (uložené stoly se smažou)', () => mistoZChoice([], MAPA) === '' && mistoZChoice([], null) === '')
  kontrola('pole chybí / null / není pole → undefined (uložené zůstane)',
    () => mistoZChoice(undefined, MAPA) === undefined && mistoZChoice(null, MAPA) === undefined && mistoZChoice('S1', MAPA) === undefined)
  kontrola('stoly jsou, ale seznam míst ne → undefined (uložené zůstane, nic se nehádá)', () => mistoZChoice(stolyPatra(1), null) === undefined)
  kontrola('pole jen s nečitelnými id → undefined', () => mistoZChoice([null, 5, '', 'a/b', '../x'], MAPA) === undefined)
  kontrola('id jako objekt s _id se bere taky', () => mistoZChoice([{ _id: idS(PATRO, 'S3') }], MAPA) === 'Patro: S3')
  kontrola('opakované id se počítá jednou', () => mistoZChoice(stolyPatra(4, 4, 4), MAPA) === 'Patro: S4')
  kontrola('řídicí znaky ve jméně stolu pryč', () => mistoZChoice(['m1'], mapaMist([{ id: 'o1', nazev: 'Patro' }], [[{ _id: 'm1', name: 'S1\u0000\u0007' }]])) === 'Patro: S1')

  // Dlouhý text: useknutý ZA celým stolem, ne uprostřed jména.
  const dlouhaJmena = Array.from({ length: 20 }, (_, i) => ({ id: `o${i}`, nazev: `Oblast s dlouhým jménem ${i}` }))
  const mnoho = nebo('mapa s dlouhými jmény oblastí se postaví', () => mapaMist(dlouhaJmena, Array.from({ length: 20 }, (_, i) => [{ _id: `m${i}a`, name: `Stůl A${i}` }, { _id: `m${i}b`, name: `Stůl C${i}` }])), PRAZDNA_MAPA)
  const cely = dlouhaJmena.map((o, i) => `${o.nazev}: Stůl A${i}, Stůl C${i}`).join(' · ')
  kontrola(`text stolů nejvýš ${MAX_MISTO} znaků, useknutí je vidět („ …“) a je ZA celým stolem — přesně tolik celých stolů, kolik se s „ …“ vejde`, () => {
    const x = mistoZChoice(Array.from({ length: 20 }, (_, i) => [`m${i}a`, `m${i}b`]).flat(), mnoho)
    // Nezávisle: kousky textu po celých stolech, dokud se s „ …“ vejdou.
    const kousky = dlouhaJmena.flatMap((o, i) => [`${i ? ' · ' : ''}${o.nazev}: Stůl A${i}`, `, Stůl C${i}`])
    let cekam = ''
    for (const k of kousky) {
      if ((cekam + k).length + 2 > MAX_MISTO) break
      cekam += k
    }
    cekam += ' …'
    return [cely.length > MAX_MISTO && x === cekam, `${x.length} znaků, končí „${x.slice(-14)}“ (čekám ${cekam.length}, „${cekam.slice(-14)}“)`]
  })
  // Čárka může být i VE JMÉNU stolu: řez hledající poslední „, “ v hotovém
  // textu by vzal půl jména (2. kolo kontroly kódu, nález A4).
  kontrola('čárka ve jménu stolu („Stůl 17, u velkého okna do zahrady“): useknutí je za CELÝM jménem, ne za „Stůl 17“', () => {
    const jmena = Array.from({ length: 30 }, (_, i) => `Stůl ${i + 1}, u velkého okna do zahrady`)
    const x = mistoZChoice(jmena.map((_, i) => `w${i}`), mapaMist([{ id: 'o1', nazev: 'Sál' }], [jmena.map((name, i) => ({ _id: `w${i}`, name }))]))
    return [typeof x === 'string' && x.length <= MAX_MISTO && x.endsWith(', u velkého okna do zahrady …'), `${x?.length} znaků, končí „${x?.slice(-20)}“`]
  })
  // 3. kolo kontroly kódu (nález 18): hrany useknutí nikdo nezkoušel —
  // kontrola výš počítá očekávání vlastní smyčkou a v jejích datech žádný
  // celý stůl nekončí 1–2 znaky před hranicí; místo pro „ …“ a stoly mimo
  // seznam míst na konci (useknuté) šlo rozbít bez povšimnutí.
  // 12znaková jména bez čísla na konci (žádný rozsah): „Patro: “ + k jmen
  // = 5 + 14·k znaků → 21 jmen = 299, tedy těsně nad hranicí pro „ …“.
  const jmena12 = Array.from({ length: 26 }, (_, i) => `Stul_${'abcdefghijklmnopqrstuvwxyz'[i]}xxxxxx`)
  const mapa12 = mapaMist([{ id: 'o1', nazev: 'Patro' }], [jmena12.map((name, i) => ({ _id: `q${i}`, name }))])
  const prvnich = (k) => `Patro: ${jmena12.slice(0, k).join(', ')}`
  kontrola(`useknutí, když by celý stůl skončil 1 znak pod hranicí (${MAX_MISTO - 1}): „ …“ se už nevejde, končí o stůl dřív — přesně, nejvýš ${MAX_MISTO} znaků`, () => {
    const x = mistoZChoice(jmena12.map((_, i) => `q${i}`), mapa12)
    return [prvnich(21).length === MAX_MISTO - 1 && x === `${prvnich(20)} …` && x.length <= MAX_MISTO, `${x?.length} znaků, končí „${x?.slice(-16)}“`]
  })
  kontrola('stoly mimo seznam míst na konci se nevejdou: useknutí je vidět („ …“), nezmizí potichu', () => {
    // 20 jmen = 285 znaků, „ · 2 stoly bez názvu“ = 20 → 305 > 300.
    const x = mistoZChoice([...jmena12.slice(0, 20).map((_, i) => `q${i}`), 'f00000000000000000000098', 'f00000000000000000000099'], mapa12)
    return [x === `${prvnich(20)} …`, `${x?.length} znaků, končí „${x?.slice(-16)}“`]
  })
  kontrola('… a když se vejdou, jsou na konci celé („… · 2 stoly bez názvu“)', () => {
    const x = mistoZChoice([...jmena12.slice(0, 19).map((_, i) => `q${i}`), 'f00000000000000000000098', 'f00000000000000000000099'], mapa12)
    return [x === `${prvnich(19)} · 2 stoly bez názvu`, `${x?.length} znaků, končí „${x?.slice(-24)}“`]
  })

  // Půlznaky (lone surrogates): PostgREST takové tělo odmítne celé (PGRST102).
  kontrola('jméno stolu s emoji přes hranici 40 znaků se zkrátí PŘED emoji, ne na půl, a dostane „…“', () => {
    const x = mistoZChoice(['m1'], mapaMist([{ id: 'o1', nazev: 'Patro' }], [[{ _id: 'm1', name: `${'A'.repeat(38)}😀B` }]]))
    return [x === `Patro: ${'A'.repeat(38)}…` && !LICHA_POLOVINA.test(x), x]
  })
  // Dlouhé jméno se zkrátí VIDITELNĚ (2. kolo kontroly kódu): useknuté
  // „stolek 123“ → „stolek 12“ by byl jiný stůl.
  kontrola(`jméno stolu delší než ${MAX_JMENO_STOLU} znaků končí „…“, ne useknutým číslem (…123 ≠ …12)`, () => {
    const jmeno = `${'Stolek u okna s výhledem na řeku '.padEnd(MAX_JMENO_STOLU - 2, 'x')}123`
    const x = mistoZChoice(['m1'], mapaMist([{ id: 'o1', nazev: 'Sál' }], [[{ _id: 'm1', name: jmeno }]]))
    return [x === `Sál: ${jmeno.slice(0, MAX_JMENO_STOLU - 1)}…` && x.endsWith('1…'), x]
  })
  kontrola(`jméno oblasti delší než ${MAX_JMENO_OBLASTI} znaků končí „…“`, () => {
    const oblast = `Zahrádka${' za domem'.repeat(8)}`
    const x = mistoZChoice(['m1'], mapaMist(oblastiZOdpovedi([{ _id: 'o1', name: oblast }]), [[{ _id: 'm1', name: 'S1' }]]))
    return [x === `${oblast.slice(0, MAX_JMENO_OBLASTI - 1).trimEnd()}…: S1`, x]
  })
  kontrola('jména zkrácená uprostřed čísla se do rozsahu NESPOJÍ (…121, …131, …141 nejsou „…12–14“)', () => {
    const jmena = ['121', '131', '141'].map((n) => `${'X'.repeat(MAX_JMENO_STOLU - 2)}${n}`)
    const x = mistoZChoice(['c0', 'c1', 'c2'], mapaMist([{ id: 'o1', nazev: 'Sál' }], [jmena.map((name, i) => ({ _id: `c${i}`, name }))]))
    const jedno = `${'X'.repeat(MAX_JMENO_STOLU - 2)}1…`
    return [x === `Sál: ${jedno}, ${jedno}, ${jedno}`, x]
  })
  kontrola('osamělá půlka znaku ve jméně z Choice → náhradní znak U+FFFD', () => {
    const x = mistoZChoice(['m1'], mapaMist([{ id: 'o1', nazev: 'Patro' }], [[{ _id: 'm1', name: 'S1\uD800' }]]))
    return [x === 'Patro: S1\uFFFD', JSON.stringify(x)]
  })
  kontrola('zkratit: emoji na hranici se nerozpůlí, osamělé půlky se nahradí', () => {
    const a = zkratit('ab😀', 3)
    const b = zkratit('a\uDC00b\uD83D', 10)
    return [a === 'ab' && b === 'a\uFFFDb\uFFFD', `${JSON.stringify(a)} ${JSON.stringify(b)}`]
  })
  kontrola('poznámka hosta s emoji přes hranici 2000 znaků nemá půlznak', () => {
    const x = poznamkaZChoice({ comment: `${'x'.repeat(1999)}😀 konec` })
    return [x === 'x'.repeat(1999) && !LICHA_POLOVINA.test(x), `${x.length} znaků`]
  })
  // Totéž ve společné cestě všech zdrojů a v souboru (CSV) — každé
  // zkrácené pole má emoji přesně přes svou hranici.
  const naHranici = (n) => `${'x'.repeat(n - 1)}😀`
  kontrola('řádek ze zdroje (zRadkuZdroje): žádné z 9 zkrácených polí nemá půlznak ani není delší než jeho hranice', () => {
    const s = zRadkuZdroje({
      externiId: 'z1', stav: 'potvrzeno', stavZdroje: naHranici(60), pocetHostu: 2, cas: '2026-11-20T18:00:00.000Z', konec: null, zmenenoKdy: null,
      externiProvozovna: '1', jmenoHosta: naHranici(120), telefonHosta: naHranici(40), emailHosta: naHranici(254), poznamka: naHranici(4000),
      prostor: naHranici(120), misto: naHranici(300), cisloZdroje: naHranici(40), praniZdroje: naHranici(120),
    })
    // naHranici(n) má n + 1 jednotek UTF-16: bez zkrácení je pole o jednu delší.
    const HRANICE = { stav_zdroje: 60, jmeno_hosta: 120, telefon: 40, email: 254, poznamka: 4000, prostor: 120, misto_zdroje: 300, cislo_zdroje: 40, prani_zdroje: 120 }
    const spatne = Object.entries(HRANICE)
      .filter(([k, max]) => typeof s.radek?.[k] !== 'string' || s.radek[k].length === 0 || s.radek[k].length > max || LICHA_POLOVINA.test(s.radek[k]))
      .map(([k]) => `${k} (${s.radek?.[k]?.length})`)
    return [s.stav === 'ok' && spatne.length === 0, spatne.join(', ') || 'všech 9 bez půlznaku a v hranici']
  })
  kontrola('soubor (CSV): jméno, telefon, e-mail, poznámka a prostor bez půlznaku', () => {
    const v = naparsovatCsvRezervaci(`id;datum;čas;jméno;telefon;email;poznámka;prostor\n1;30.10.2026;19:00;${naHranici(120)};${naHranici(40)};${naHranici(254)};${naHranici(4000)};${naHranici(120)}\n`)
    const r = v.radky[0]
    const spatne = ['jmeno_hosta', 'telefon', 'email', 'poznamka', 'prostor'].filter((k) => typeof r?.[k] !== 'string' || r[k].length === 0 || LICHA_POLOVINA.test(r[k]))
    return [v.chyby.length === 0 && v.radky.length === 1 && spatne.length === 0, spatne.join(', ') || `${v.radky.length} řádek, ${v.chyby.length} chyb`]
  })
}

{
  // --- oblasti a mapa
  kontrola('oblasti v pořadí Choice VČETNĚ „S sebou“ (itemCount 0 počítá Choice sám — přeskočit ji by udělalo ze stolu „bez názvu“); opakovaná, bez id a se zlým id pryč', () => {
    const o = oblastiZOdpovedi([...OBLASTI_CHOICE, OBLASTI_CHOICE[0], { name: 'bez id' }, { _id: '../x', name: 'zlé id' }, null, 'text'])
    const jmena = o.map((x) => x.nazev).join('|')
    return [jmena === 'Patro|Terasa|Bar/Restaurace|S sebou', jmena]
  })
  kontrola(`oblastiZOdpovedi nic nepřeskočí ani neusekne (${MAX_OBLASTI + 5} oblastí → ${MAX_OBLASTI + 5}); kolik se načte, řeší nacistMapuMist`, () => {
    const o = oblastiZOdpovedi(Array.from({ length: MAX_OBLASTI + 5 }, (_, i) => ({ _id: `o${i}`, name: `O${i}`, itemCount: 0 })))
    return [o.length === MAX_OBLASTI + 5, o.length]
  })
  await beh('mapa z odpovědí Choice', () => nacistMapuMist(apiSeStoly({ rezervace: [] }).api, TOKEN), [
    ['mapa načtená ze všech oblastí podniku (nacistMapuMist) je „celá“ (uplna) a zná všech 29 stolů', (m) =>
      [m.stav === 'ok' && m.mapa.uplna === true && m.mapa.mista.size === 29, `${m.stav}, celá ${m.mapa?.uplna}, stolů ${m.mapa?.mista.size}`]],
  ])

  const casti = (n) => Array.from({ length: n }, (_, i) => ({ _id: `d${String(i).padStart(23, '0')}`, name: `Část ${i + 1}`, itemCount: 1 }))
  const apiCasti = (oblasti) => {
    const volani = { mista: [] }
    return {
      volani,
      api: {
        async nacistOblasti() { return { stav: 'ok', oblasti } },
        async nacistMistaOblasti(_t, id) {
          volani.mista.push(id)
          const i = oblasti.findIndex((o) => o._id === id)
          return { stav: 'ok', mista: [{ _id: `e${String(i).padStart(23, '0')}`, name: `T${i + 1}` }] }
        },
      },
    }
  }
  for (const [n, celaCekam] of [[MAX_OBLASTI, true], [MAX_OBLASTI + 5, false]]) {
    const c = apiCasti(casti(n))
    await beh(`mapa z ${n} oblastí`, () => nacistMapuMist(c.api, TOKEN), [
      [`${n} oblastí: stoly se načtou z nejvýš ${MAX_OBLASTI} (1 + ${Math.min(n, MAX_OBLASTI)} dotazů), mapa ${celaCekam ? 'JE celá' : 'NENÍ celá'}`,
        (m) => [m.stav === 'ok' && c.volani.mista.length === Math.min(n, MAX_OBLASTI) && m.dotazu === 1 + Math.min(n, MAX_OBLASTI) && m.mapa.uplna === celaCekam,
          `${m.stav}, ${c.volani.mista.length} oblastí, ${m.dotazu} dotazů, celá ${m.mapa?.uplna}`]],
    ])
  }
}

{
  // --- číslo rezervace, poznámka, řádek
  kontrola('num → číslo rezervace jako text („105“)', () => cisloZChoice(105) === '105' && cisloZChoice(' 105 ') === '105')
  kontrola('nula, záporné, desetinné, text, chybějící → undefined (uložené zůstane)',
    () => [0, -1, 1.5, 'abc', '', null, undefined, NaN, Infinity, 2 ** 60].every((x) => cisloZChoice(x) === undefined))
  kontrola('důvod zrušení z Choice jde do poznámky ze zdroje', () => {
    const x = poznamkaZChoice({ comment: 'u okna', note: 'VIP', cancelReason: 'Host onemocněl' })
    return [x === 'u okna\n\nPoznámka restaurace v Choice: VIP\n\nDůvod zrušení v Choice: Host onemocněl', `„${x.replace(/\n/g, ' ⏎ ')}“`]
  })
  kontrola('bez důvodu zrušení se nic nepřidá', () => poznamkaZChoice({ comment: 'u okna', cancelReason: '' }) === 'u okna')
  kontrola('rezervace přes Google (source.type PARTNER_GOOGLE) → „Rezervace přišla přes Google.“', () => {
    const x = poznamkaZChoice({ comment: 'u okna', source: { type: 'PARTNER_GOOGLE' } })
    return [x === 'u okna\n\nRezervace přišla přes Google.', `„${x.replace(/\n/g, ' ⏎ ')}“`]
  })
  kontrola('jiný zdroj (INTERNAL, OPEN_API, nic) se nepíše — dokumentace ho nevysvětluje',
    () => ['INTERNAL', 'OPEN_API', undefined, 5].every((type) => poznamkaZChoice({ source: { type } }) === '') && poznamkaZChoice({ source: 'PARTNER_GOOGLE' }) === '')
  kontrola('jazyk rezervace jiný než čeština → jméno jazyka česky („Jazyk rezervace: angličtina.“)', () => {
    const x = poznamkaZChoice({ langCode: ' en ' })
    return [x === 'Jazyk rezervace: angličtina.', x]
  })
  // „UK“ se četlo jako Británie (2. kolo kontroly kódu).
  kontrola('„uk“ je ukrajinština, „en-GB“ a „de_AT“ podle jazyka, neznámý kód zůstane kódem', () => {
    const x = ['uk', 'en-GB', 'de_AT', 'xx'].map((langCode) => poznamkaZChoice({ langCode })).join('|')
    return [x === 'Jazyk rezervace: ukrajinština.|Jazyk rezervace: angličtina.|Jazyk rezervace: němčina.|Jazyk rezervace: kód XX.', x]
  })
  // 3. kolo kontroly kódu: dokumentace slibovala „kód XX“, ale značka
  // s písmem nebo regionem z čísel a třípísmenný kód zmizely beze stopy.
  kontrola('celá jazyková značka (zh-Hant-TW, es-419, en-GBR) i třípísmenný kód (ukr) podle prvního kousku; neznámý třípísmenný zůstane kódem', () => {
    const x = ['zh-Hant-TW', 'es-419', 'en-GBR', 'ukr', 'xxx'].map((langCode) => poznamkaZChoice({ langCode })).join('|')
    return [x === 'Jazyk rezervace: čínština.|Jazyk rezervace: španělština.|Jazyk rezervace: angličtina.|Jazyk rezervace: ukrajinština.|Jazyk rezervace: kód XXX.', x]
  })
  kontrola('čeština (cs, CZ, cs-CZ, ces, cze) a nesmysl (e1, e, příliš dlouhý kousek, mezera uvnitř, prázdné, číslo) se nepíše', () => {
    const x = ['cs', 'CZ', 'cs-CZ', 'ces', 'cze-CZ', 'e1', 'e', 'en-abcdefghi', 'en GB', 'engl', '', 5, null].map((langCode) => poznamkaZChoice({ langCode }))
    return [x.every((s) => s === ''), JSON.stringify(x)]
  })

  const preferPatro = { _id: PATRO, i18n: { cs: { name: 'Patro' } } }
  kontrola('řádek nese stoly a číslo rezervace (misto_zdroje „Patro: S1–S12“, cislo_zdroje „105“)', () => {
    const s = radekZChoice(rezervace(105, { locationPoints: stolyPatra(...VSE12), preferArea: preferPatro }), '12345', MAPA)
    return [s.stav === 'ok' && s.radek.misto_zdroje === 'Patro: S1–S12' && s.radek.cislo_zdroje === '105', `${s.radek?.misto_zdroje} / ${s.radek?.cislo_zdroje}`]
  })
  // 3. kolo kontroly kódu: prostor se u rezervace se stoly nedoplnil — kde
  // se stoly nenačetly (nebo před db push) host neměl žádné místo, a když
  // Choice stoly odebral, doplnil se až pak a u akce to poslalo upozornění.
  // Vedle stolů ho schová kalendář podle `prostor_ze_zdroje`.
  kontrola('rezervace SE STOLY: přání hosta (preferArea) jde do „prostor“ i tak (kalendář ho vedle stolů schová podle příznaku)', () => {
    const s = radekZChoice(rezervace(106, { locationPoints: [idS(TERASA, 'L7')], preferArea: preferPatro }), '12345', MAPA)
    return [s.stav === 'ok' && s.radek.prostor === 'Patro' && s.radek.prani_zdroje === 'Patro' && s.radek.misto_zdroje === 'Terasa: L7', `prostor „${s.radek?.prostor}“`]
  })
  kontrola('rezervace BEZ stolů (žádné i prázdné pole): přání hosta jde do „prostor“', () => {
    const p = [{}, { locationPoints: [] }].map((x) => radekZChoice(rezervace(107, { ...x, preferArea: preferPatro }), '12345', MAPA).radek?.prostor)
    return [p.every((x) => x === 'Patro'), p.join(', ')]
  })
  kontrola('stoly BEZ seznamu míst (nenačetl se): přání v „prostor“ je jediné místo hosta, misto_zdroje klíč nemá', () => {
    const s = radekZChoice(rezervace(108, { locationPoints: stolyPatra(1), preferArea: preferPatro }), '12345', null)
    return [s.stav === 'ok' && s.radek.prostor === 'Patro' && !('misto_zdroje' in s.radek), `prostor „${s.radek?.prostor}“`]
  })
  // Klíč i bez přání: chybějící klíč by v databázi nechal staré přání
  // (host ho v Choice zrušil, ve Foodtabu by viselo dál).
  kontrola('přání hosta jde VŽDY do prani_zdroje (se stoly, bez nich, bez seznamu míst); bez přání \'\' a klíč tam JE', () => {
    const p = [
      radekZChoice(rezervace(106, { locationPoints: [idS(TERASA, 'L7')], preferArea: preferPatro }), '12345', MAPA),
      radekZChoice(rezervace(107, { preferArea: preferPatro }), '12345', MAPA),
      radekZChoice(rezervace(108, { locationPoints: stolyPatra(1), preferArea: preferPatro }), '12345', null),
      radekZChoice(rezervace(109), '12345', MAPA),
    ].map((s) => (s.radek && 'prani_zdroje' in s.radek ? `„${s.radek.prani_zdroje}“` : 'CHYBÍ'))
    return [p.join('|') === '„Patro“|„Patro“|„Patro“|„“', p.join('|')]
  })
  kontrola('bez seznamu míst řádek KLÍČ misto_zdroje NEMÁ (databáze nechá uložené), ostatní údaje ano', () => {
    const s = radekZChoice(rezervace(105, { locationPoints: stolyPatra(1) }), '12345')
    return s.stav === 'ok' && !('misto_zdroje' in s.radek) && s.radek.cislo_zdroje === '105' && s.radek.jmeno_hosta === 'Host 105'
  })
  kontrola('prázdné locationPoints → misto_zdroje \'\' i bez seznamu míst', () => {
    const s = radekZChoice(rezervace(7, { locationPoints: [] }), '12345')
    return s.stav === 'ok' && s.radek.misto_zdroje === ''
  })
  kontrola('bez num a bez locationPoints → žádný z klíčů (staré rezervace se nepřepíšou prázdnem)', () => {
    const s = radekZChoice(rezervace(8, { num: undefined }), '12345')
    return s.stav === 'ok' && !('cislo_zdroje' in s.radek) && !('misto_zdroje' in s.radek)
  })
  kontrola('visitDuration se na konec rezervace nepřevádí (jednotka v dokumentaci není)', () => {
    const s = radekZChoice(rezervace(9, { visitDuration: 120 }), '12345')
    return [s.stav === 'ok' && s.radek.konec === '', `konec „${s.radek?.konec}“`]
  })
}

const r105 = rezervace(105, { locationPoints: stolyPatra(...VSE12) })
const r106 = rezervace(106, { locationPoints: [idS(TERASA, 'L7'), 'f00000000000000000000099'] })
const r107 = rezervace(107)
const behStoly = (ch, x = {}) => ({ api: ch.api, token: TOKEN, varSymbol: '12345', kurzor: {}, tedMs: TED_STOLY, pockatNaDotaz: pockatVzdy().fn, smiMimoFrontu: () => true, zapsat: zapisDoPameti().fn, ...x })
const zapsaneId = (z, id) => z.zapsane.filter((x) => x.externi_id === id)

{
  // --- průchod: seznam míst nejvýš jednou, jen když je potřeba, MIMO frontu
  const ch = apiSeStoly({ rezervace: [r105, r106, r107] })
  const p = pockatVzdy()
  const z = zapisDoPameti()
  let ptalSe = 0
  await beh('průchod se stoly', () => probehnoutChoice(behStoly(ch, { pockatNaDotaz: p.fn, zapsat: z.fn, smiMimoFrontu: () => { ptalSe += 1; return true } })), [
    ['běh doběhl „hotovo“, tři průchody = tři dotazy na rezervace', (v) => [v.konec === 'hotovo' && v.dotazu === 3 && ch.volani.stranky === 3, `${v.konec}, ${v.dotazu} dotazy`]],
    ['seznam míst JEDNOU za běh: oblasti 1×, stoly všech 4 oblastí včetně „S sebou“ s itemCount 0', () =>
      [ch.volani.oblasti === 1 && ch.volani.mista.length === 4 && ch.volani.mista.includes(S_SEBOU), `oblasti ${ch.volani.oblasti}×, místa ${ch.volani.mista.length}×`]],
    ['seznam míst šel MIMO frontu: na frontu se čekalo jen před dotazy na rezervace a na čas se jednou zeptal smiMimoFrontu', (v) =>
      [p.n === v.dotazu && ptalSe === 1, `čekání ${p.n}, dotazů ${v.dotazu}, smiMimoFrontu ${ptalSe}×`]],
    ['výsledek běhu: mista ok, 5 dotazů na místa, seznam celý', (v) => [v.mista.stav === 'ok' && v.mista.dotazu === 5 && v.mista.neuplny === false, `${v.mista.stav}, ${v.mista.dotazu}, neúplný ${v.mista.neuplny}`]],
    ['#105 se zapsala se stoly „Patro: S1–S12“ ve všech třech průchodech', () => {
      const x = zapsaneId(z, r105._id)
      return [x.length === 3 && x.every((r) => r.misto_zdroje === 'Patro: S1–S12'), `${x.length}× ${x.map((r) => r.misto_zdroje).join(' | ')}`]
    }],
    ['#106 se stolem, který v seznamu není, ve všech třech průchodech → „Terasa: L7 · 1 stůl bez názvu“', () => {
      const x = zapsaneId(z, r106._id)
      return [x.length === 3 && x.every((r) => r.misto_zdroje === 'Terasa: L7 · 1 stůl bez názvu'), `${x.length}× ${x.map((r) => r.misto_zdroje).join(' | ')}`]
    }],
    ['#107 bez locationPoints → klíč misto_zdroje nemá (ve všech třech průchodech)', () => {
      const x = zapsaneId(z, r107._id)
      return [x.length === 3 && x.every((r) => !('misto_zdroje' in r)), `${x.length}×`]
    }],
    ['žádná rezervace se nepřeskočila', (v) => [v.preskocene.pocet === 0, v.preskocene.pocet]],
    ['neznámý stůl se počítá jednou na rezervaci, i když přišla ve třech průchodech', (v) => [v.mista.nezname === 1 && v.mista.bezStolu === 0, `neznámé ${v.mista.nezname}, bez stolů ${v.mista.bezStolu}`]],
    ['u napojení se ukáže, že Choice poslal stůl mimo seznam míst', (v) => {
      const c = chybaBehu(v) ?? ''
      return [/U 1 rezervace poslal Choice stůl, který v seznamu míst/.test(c), `„${c.slice(0, 80)}…“`]
    }],
  ])
}

{
  // Stůl, který Choice zná, ale bez jména: „bez názvu“, ale NE „stůl mimo seznam míst“.
  const BEZ_JMENA = 'b000000000000000000bezjm'
  const ch = apiSeStoly({
    rezervace: [rezervace(120, { locationPoints: [...stolyPatra(1), BEZ_JMENA] })],
    mista: (id) => ({ stav: 'ok', mista: id === PATRO ? [...MISTA_CHOICE[PATRO], { _id: BEZ_JMENA, name: '', active: true }] : (MISTA_CHOICE[id] ?? []) }),
  })
  const z = zapsaneId
  const zapis = zapisDoPameti()
  await beh('stůl bez jména', () => probehnoutChoice(behStoly(ch, { zapsat: zapis.fn })), [
    ['stůl bez jména → „Patro: S1, 1 stůl bez názvu“ (u své oblasti)', () => {
      const x = z(zapis, rezervace(120)._id)
      return [x.length === 3 && x.every((r) => r.misto_zdroje === 'Patro: S1, 1 stůl bez názvu'), x.map((r) => r.misto_zdroje).join(' | ')]
    }],
    ['… a není to „stůl mimo seznam míst“: u napojení žádná hláška', (v) => [v.mista.nezname === 0 && chybaBehu(v) === null, `${v.mista.nezname}, „${chybaBehu(v)}“`]],
  ])
}

{
  // Podnik s víc než MAX_OBLASTI částmi: načte se jich MAX_OBLASTI, mapa není celá.
  const N = MAX_OBLASTI + 5
  const oblasti = Array.from({ length: N }, (_, i) => ({ _id: `d${String(i).padStart(23, '0')}`, name: `Část ${i + 1}`, itemCount: 1 }))
  const stulCasti = (i) => `e${String(i).padStart(23, '0')}`
  const ch = apiSeStoly({
    rezervace: [rezervace(301, { locationPoints: [stulCasti(0)] }), rezervace(302, { locationPoints: [stulCasti(N - 1)] })],
    oblasti: () => ({ stav: 'ok', oblasti }),
    mista: (id) => {
      const i = oblasti.findIndex((o) => o._id === id)
      return { stav: 'ok', mista: i < 0 ? [] : [{ _id: stulCasti(i), name: `T${i + 1}` }] }
    },
  })
  const z = zapisDoPameti()
  await beh('víc než MAX_OBLASTI oblastí', () => probehnoutChoice(behStoly(ch, { zapsat: z.fn })), [
    [`načte se jen ${MAX_OBLASTI} oblastí a běh ví, že seznam míst není celý`, (v) =>
      [ch.volani.mista.length === MAX_OBLASTI && v.mista.stav === 'ok' && v.mista.neuplny === true, `${ch.volani.mista.length} oblastí, ${v.mista.stav}, neúplný ${v.mista.neuplny}`]],
    ['stůl z načtené oblasti se zapíše („Část 1: T1“)', () => {
      const x = zapsaneId(z, rezervace(301)._id)
      return [x.length === 3 && x.every((r) => r.misto_zdroje === 'Část 1: T1'), x.map((r) => r.misto_zdroje).join(' | ')]
    }],
    ['stůl z NEnačtené oblasti není „bez názvu“: klíč misto_zdroje chybí (uložené stoly zůstanou)', () => {
      const x = zapsaneId(z, rezervace(302)._id)
      return [x.length === 3 && x.every((r) => !('misto_zdroje' in r)), `${x.length}× ${x.map((r) => r.misto_zdroje).join(' | ')}`]
    }],
    ['nic se nepočítá jako „stůl mimo seznam míst“, jedna rezervace je bez stolů', (v) => [v.mista.nezname === 0 && v.mista.bezStolu === 1, `neznámé ${v.mista.nezname}, bez stolů ${v.mista.bezStolu}`]],
    [`u napojení hláška „Stoly z Choice se nenačetly celé (… víc než ${MAX_OBLASTI} částí …) … Pošlete prosím tu hlášku vývojáři.“`, (v) => {
      const c = chybaBehu(v) ?? ''
      return [c.startsWith(`Stoly z Choice se nenačetly celé (podnik má v Choice víc než ${MAX_OBLASTI} částí`) && /u 1 rezervace zůstávají naposledy načtené/.test(c) && c.endsWith('Pošlete prosím tu hlášku vývojáři.'), `„${c}“`]
    }],
  ])
}

{
  // visitDuration: nepřevádí se, jen pár ukázek s číslem rezervace k napojení.
  const ch = apiSeStoly({
    rezervace: [
      rezervace(201, { visitDuration: 120 }), rezervace(202, { visitDuration: 7_200_000 }), rezervace(203, { visitDuration: '90' }),
      rezervace(204), rezervace(205, { num: undefined, visitDuration: 30 }), rezervace(206, { visitDuration: Infinity }),
      ...Array.from({ length: 6 }, (_, i) => rezervace(210 + i, { visitDuration: 60 + i })),
    ],
  })
  const z = zapisDoPameti()
  await beh('ukázka délky', () => probehnoutChoice(behStoly(ch, { zapsat: z.fn })), [
    [`ukázka délky: nejvýš ${UKAZEK_DELKY} hodnot visitDuration s číslem rezervace — jen čísla, jen s číslem, každá rezervace jednou i přes tři průchody`, (v) => {
      const cekam = [{ cislo: '201', hodnota: 120 }, { cislo: '202', hodnota: 7_200_000 }, { cislo: '210', hodnota: 60 }, { cislo: '211', hodnota: 61 }, { cislo: '212', hodnota: 62 }]
      return [UKAZEK_DELKY === 5 && JSON.stringify(v.ukazkaDelky) === JSON.stringify(cekam), JSON.stringify(v.ukazkaDelky)]
    }],
    ['… a žádná rezervace nedostala konec (délka se nedomýšlí)', () => [z.zapsane.length > 0 && z.zapsane.every((r) => r.konec === ''), `${z.zapsane.length} řádků`]],
  ])
}

{
  const ch = apiSeStoly({ rezervace: [r107, rezervace(108, { locationPoints: [] })] })
  const p = pockatVzdy()
  let ptalSe = 0
  await beh('průchod bez stolů', () => probehnoutChoice(behStoly(ch, { pockatNaDotaz: p.fn, smiMimoFrontu: () => { ptalSe += 1; return true } })), [
    ['bez rezervací se stoly se seznam míst VŮBEC nenačte (ani se neptá na čas)', (v) => [ch.volani.oblasti === 0 && ch.volani.mista.length === 0 && ptalSe === 0 && p.n === v.dotazu, `oblasti ${ch.volani.oblasti}×, smiMimoFrontu ${ptalSe}×`]],
    ['… a běh nemá u stolů co hlásit', (v) => [v.mista.stav === 'nezkouseno' && chybaBehu(v) === null, v.mista.stav]],
  ])
}

for (const [popis, nastaveni] of [
  ['Choice seznam oblastí odmítne (403)', { oblasti: () => ({ stav: 'chyba', druh: 'pristup', duvod: 'Choice odmítl přístup (403).', http: 403 }) }],
  ['jedna oblast stolů selže (5xx) — celá mapa se zahodí, žádné „bez názvu“', { mista: (id) => (id === TERASA ? { stav: 'chyba', druh: 'docasna', duvod: 'Choice hlásí chybu na své straně (502).', http: 502 } : { stav: 'ok', mista: MISTA_CHOICE[id] }) }],
  ['seznam míst spadne výjimkou', { oblasti: () => { throw new Error('rozbito') } }],
]) {
  const ch = apiSeStoly({ rezervace: [r105, r107], ...nastaveni })
  const z = zapisDoPameti()
  await beh(popis, () => probehnoutChoice(behStoly(ch, { zapsat: z.fn })), [
    [`${popis}: rezervace se načetly dál (konec „hotovo“, ne „pristup“), kurzor posunutý`, (v) => [v.konec === 'hotovo' && v.oknoDokonceno === true && z.zapsane.length === 6, `${v.konec}, ${z.zapsane.length} řádků`]],
    [`${popis}: stoly se NEZAPSALY (klíč chybí → zůstanou z minula), zbytek řádku ano`, () => {
      const x = zapsaneId(z, r105._id)
      return x.length === 3 && z.zapsane.every((r) => !('misto_zdroje' in r)) && x.every((r) => r.cislo_zdroje === '105' && r.jmeno_hosta === 'Host 105')
    }],
    [`${popis}: seznam míst se v běhu zkusil jen jednou`, () => [ch.volani.oblasti === 1, `${ch.volani.oblasti}×`]],
    [`${popis}: u napojení měkká hláška „Stoly z Choice se nenačetly … rezervace se načítají dál“`, (v) => {
      const c = chybaBehu(v) ?? ''
      return [v.mista.stav === 'chyba' && v.mista.bezStolu === 1 && /^Stoly z Choice se nenačetly \(.+\) — u 1 rezervace zůstávají naposledy načtené, rezervace se načítají dál\.$/.test(c), `„${c.slice(0, 70)}…“`]
    }],
  ])
}

{
  // Na seznam míst už nezbyl čas (smiMimoFrontu ne): nenačítá se, dotazy na rezervace ale běží dál.
  const ch = apiSeStoly({ rezervace: [r105] })
  const z = zapisDoPameti()
  await beh('stoly bez času', () => probehnoutChoice(behStoly(ch, { zapsat: z.fn, smiMimoFrontu: () => false })), [
    ['na seznam míst nezbyl čas → nenačítá se, rezervace se zapíšou bez klíče misto_zdroje a běh doběhne', (v) =>
      [ch.volani.oblasti === 0 && v.mista.stav === 'cas' && v.konec === 'hotovo' && z.zapsane.length === 3 && z.zapsane.every((r) => !('misto_zdroje' in r)), `oblasti ${ch.volani.oblasti}×, ${v.mista.stav}, ${v.konec}`]],
    ['došlý čas u stolů chyba není (příští běh je načte)', (v) => [chybaBehu(v) === null, String(chybaBehu(v))]],
    // 4. kolo: server si podle toho u napojení zapamatuje, že stoly používá.
    ['… stoly v rezervacích běh viděl (videnyStoly), i když se seznam míst nenačetl', (v) => [v.mista.videnyStoly === true, String(v.mista.videnyStoly)]],
  ])
}

{
  // Fronta pustí jen první dotaz — seznam míst (mimo frontu) se načte i tak.
  const ch = apiSeStoly({ rezervace: [r105] })
  const z = zapisDoPameti()
  let n = 0
  await beh('fronta jen na jeden dotaz', () => probehnoutChoice(behStoly(ch, { zapsat: z.fn, pockatNaDotaz: async () => (++n === 1) })), [
    ['fronta plná po prvním dotazu: seznam míst se načte (mimo frontu) a první stránka má stoly; běh skončí „cas“', (v) =>
      [ch.volani.oblasti === 1 && v.mista.stav === 'ok' && v.konec === 'cas' && z.zapsane.length === 1 && z.zapsane[0].misto_zdroje === 'Patro: S1–S12', `${v.mista.stav}, ${v.konec}, ${z.zapsane.length} řádků`]],
  ])
}

{
  // --- skutečné volání (podstrčený fetch): adresy, metoda, token, časový limit
  const puvodniTimeout = AbortSignal.timeout
  const limity = new WeakMap()
  AbortSignal.timeout = (ms) => {
    const signal = puvodniTimeout.call(AbortSignal, ms)
    limity.set(signal, ms)
    return signal
  }
  try {
    const s = sit((url) => odpovedMist(url) ?? odpoved(404, {}))
    await beh('seznam míst přes fetch', () => nacistMapuMist(vytvoritChoice(s.fetchFn), TOKEN), [
      ['seznam míst přes fetch: 29 stolů ze 4 oblastí (i prázdné „S sebou“), 5 dotazů, celý', (m) =>
        [m.stav === 'ok' && m.mapa.mista.size === 29 && m.dotazu === 5 && m.mapa.uplna === true, `${m.stav}, ${m.mapa?.mista.size} stolů, ${m.dotazu} dotazů`]],
      ['oblasti z GET https://open-api.choiceqr.com/location/cs/areas/list', () => s.pozadavky[0]?.url === `${API_CHOICE}/location/cs/areas/list`],
      ['stoly z GET …/location/cs/points/list/:areaId (všech 4 oblastí)', () =>
        s.pozadavky.slice(1).map((p) => p.url).sort().join('|') === [PATRO, TERASA, BAR, S_SEBOU].map((id) => `${API_CHOICE}/location/cs/points/list/${id}`).sort().join('|')
        && adresaMistOblasti(PATRO).endsWith(`/points/list/${PATRO}`)],
      ['všechno GET s Bearer tokenem a bez těla (do Choice se nic nezapisuje)', () =>
        s.pozadavky.length === 5 && s.pozadavky.every((p) => (p.init.method ?? 'GET') === 'GET' && p.init.headers.authorization === `Bearer ${TOKEN}` && !p.init.body)],
      [`každý dotaz na seznam míst má OPRAVDU časový limit ${CASOVY_LIMIT_MIST_MS} ms (AbortSignal.timeout), ne ${CASOVY_LIMIT_MS} ms jako rezervace`, () =>
        [s.pozadavky.length === 5 && s.pozadavky.every((p) => limity.get(p.init.signal) === CASOVY_LIMIT_MIST_MS), s.pozadavky.map((p) => limity.get(p.init.signal)).join(', ')]],
    ])
    const sr = sit(() => odpoved(200, []))
    await beh('dotaz na rezervace přes fetch', () => vytvoritChoice(sr.fetchFn).nacistStranku(TOKEN, { od: '2026-11-01T00:00:00.000Z', do: '2026-11-02T00:00:00.000Z', podle: 'bookingDt', stranka: 1, naStranku: NA_STRANKU }), [
      [`dotaz na rezervace má časový limit ${CASOVY_LIMIT_MS} ms`, () => [limity.get(sr.pozadavky[0]?.init.signal) === CASOVY_LIMIT_MS, String(limity.get(sr.pozadavky[0]?.init.signal))]],
    ])
  } finally {
    AbortSignal.timeout = puvodniTimeout
  }
  kontrola(`oblasti a po nich stoly (dva dotazy za sebou, každý nejvýš ${CASOVY_LIMIT_MIST_MS} ms) se vejdou do rezervy běhu (${SYNC.REZERVA_DOTAZU_MS} ms po posledním dotazu)`,
    () => [2 * CASOVY_LIMIT_MIST_MS < SYNC.REZERVA_DOTAZU_MS, `${2 * CASOVY_LIMIT_MIST_MS} < ${SYNC.REZERVA_DOTAZU_MS}`])
  const zleId = sit(() => odpoved(200, []))
  await beh('zlé id oblasti', () => vytvoritChoice(zleId.fetchFn).nacistMistaOblasti(TOKEN, '../bookings/x/cancel'), [
    ['id oblasti s lomítkem se do adresy nedostane (bez dotazu, chyba)', (x) => [x.stav === 'chyba' && zleId.pozadavky.length === 0, `${x.stav}, ${zleId.pozadavky.length} dotazů`]],
  ])
  await beh('nečekaný tvar', () => vytvoritChoice(sit(() => odpoved(200, { neco: 1 })).fetchFn).nacistOblasti(TOKEN), [
    ['nečekaný tvar odpovědi → chyba, ne prázdný seznam', (x) => x.stav === 'chyba' && x.druh === 'data'],
  ])
  await beh('403 u oblastí', () => vytvoritChoice(sit(() => odpoved(403, {})).fetchFn).nacistOblasti(TOKEN), [
    ['403 u seznamu míst → chyba „pristup“ (běh ji jen ohlásí, viz výš)', (x) => x.stav === 'chyba' && x.druh === 'pristup'],
  ])
}

{
  // --- seznam míst až na DRUHÉ stránce (první je bez stolů): načte se tam, jednou
  const stranky = [[r107], [r105], [r105, r106]]
  const volani = { stranky: 0, oblasti: 0 }
  const api = {
    async nacistStranku() { volani.stranky += 1; return { stav: 'ok', rezervace: stranky[volani.stranky - 1] ?? [] } },
    async nacistOblasti() { volani.oblasti += 1; return { stav: 'ok', oblasti: OBLASTI_CHOICE } },
    async nacistMistaOblasti(_t, id) { return { stav: 'ok', mista: MISTA_CHOICE[id] ?? [] } },
  }
  const z = zapisDoPameti()
  await beh('seznam míst na druhé stránce', () => probehnoutChoice(behStoly({ api }, { zapsat: z.fn })), [
    ['první stránka bez stolů seznam míst nenačte, druhá ano — jednou za běh, celý', (v) =>
      [volani.oblasti === 1 && v.mista.stav === 'ok' && v.mista.dotazu === 5 && v.konec === 'hotovo', `oblasti ${volani.oblasti}×, ${v.mista.stav}, ${v.mista.dotazu} dotazů, ${v.konec}`]],
    ['#107 bez stolů klíč misto_zdroje nemá; #105 ze 2. a 3. stránky „Patro: S1–S12“; #106 „Terasa: L7 · 1 stůl bez názvu“', () => {
      const a = zapsaneId(z, r107._id)
      const b = zapsaneId(z, r105._id)
      const c = zapsaneId(z, r106._id)
      return [a.length === 1 && !('misto_zdroje' in a[0]) && b.length === 2 && b.every((x) => x.misto_zdroje === 'Patro: S1–S12') && c.length === 1 && c[0].misto_zdroje === 'Terasa: L7 · 1 stůl bez názvu',
        `${a.length}/${b.length}/${c.length}, ${b.map((x) => x.misto_zdroje).join(' | ')} | ${c[0]?.misto_zdroje}`]
    }],
  ])
}

{
  // --- seznam míst se načítá SOUBĚŽNĚ: další dotazy na rezervace na něj
  //     nečekají, zápisy ano (2. kolo kontroly kódu: čekal-li na něj další
  //     dotaz, pomalý Choice vzal úloze okno druhé pobočky)
  const deje = []
  let pustit
  const brana = new Promise((hotovo) => { pustit = hotovo })
  // Pojistka: kdyby běh na seznam čekal (chyba), pustí ho čas, ať test neuvázne.
  const pojistka = setTimeout(() => pustit(), 300)
  let stranek = 0
  const api = {
    async nacistStranku() {
      stranek += 1
      deje.push(`stránka ${stranek}`)
      if (stranek === 3) pustit()
      return { stav: 'ok', rezervace: [r105] }
    },
    async nacistOblasti() {
      deje.push('oblasti')
      await brana
      deje.push('oblasti hotové')
      return { stav: 'ok', oblasti: OBLASTI_CHOICE }
    },
    async nacistMistaOblasti(_t, id) { return { stav: 'ok', mista: MISTA_CHOICE[id] ?? [] } },
  }
  const zapsat = async (radky) => {
    deje.push(`zápis ${radky.map((r) => r.misto_zdroje).join(',')}`)
    return { stav: 'ok', souhrn: { nove: radky.length, zmenene: 0, bezeZmeny: 0, zastarale: 0, odmitnute: [] } }
  }
  await beh('seznam míst souběžně', () => probehnoutChoice(behStoly({ api }, { zapsat })), [
    ['další dotazy na rezervace (stránka 2 a 3) odešly, ZATÍMCO se seznam míst načítal', () =>
      [deje.indexOf('oblasti') >= 0 && deje.indexOf('oblasti') < deje.indexOf('stránka 2') && deje.indexOf('stránka 3') < deje.indexOf('oblasti hotové'), deje.join(' → ')]],
    ['zápisy až po seznamu míst, všechny tři popořadě a se stoly „Patro: S1–S12“', () => {
      const zapisy = deje.map((d, i) => [d, i]).filter(([d]) => d.startsWith('zápis'))
      return [zapisy.length === 3 && zapisy.every(([d, i]) => d === 'zápis Patro: S1–S12' && i > deje.indexOf('oblasti hotové')), deje.join(' → ')]
    }],
    ['běh „hotovo“: 3 stránky zapsané, kurzor nových posunutý, okno dokončené', (v) =>
      [v.konec === 'hotovo' && v.uspesnych === 3 && v.kurzor.nove_od === new Date(TED_STOLY).toISOString() && v.oknoDokonceno === true,
        `${v.konec}, ${v.uspesnych} stránky, nové od ${v.kurzor.nove_od}, okno ${v.oknoDokonceno}`]],
  ])
  clearTimeout(pojistka)
}

{
  // --- zápis 1. stránky selže, zatímco se seznam míst načítal a další
  //     stránky už odešly: nic za ní se nezapíše, kurzor stojí, běh „chyba“
  let pustit
  const brana = new Promise((hotovo) => { pustit = hotovo })
  const pojistka = setTimeout(() => pustit(), 300)
  let stranek = 0
  const api = {
    async nacistStranku() { stranek += 1; if (stranek === 3) pustit(); return { stav: 'ok', rezervace: [r105] } },
    async nacistOblasti() { await brana; return { stav: 'ok', oblasti: OBLASTI_CHOICE } },
    async nacistMistaOblasti(_t, id) { return { stav: 'ok', mista: MISTA_CHOICE[id] ?? [] } },
  }
  let zapisu = 0
  const zapsat = async () => { zapisu += 1; return { stav: 'chyba', duvod: 'Databáze řádky nepřijala.' } }
  const PRED = '2026-11-04T10:00:00.000Z'
  await beh('zápis selže při souběžném seznamu míst', () => probehnoutChoice(behStoly({ api }, { zapsat, kurzor: { nove_od: PRED } })), [
    ['běh „chyba“ s důvodem zápisu (ne „hotovo“), zapisovalo se jen jednou, žádná stránka zapsaná', (v) =>
      [v.konec === 'chyba' && v.duvod === 'Databáze řádky nepřijala.' && zapisu === 1 && v.uspesnych === 0, `${v.konec}, „${v.duvod}“, zápisů ${zapisu}, zapsaných stránek ${v.uspesnych}`]],
    ['kurzor nových zůstal, okno nedokončené a neposunuté', (v) =>
      [v.kurzor.nove_od === PRED && v.oknoDokonceno === false && !v.kurzor.okno_hotovo_kdy && (v.kurzor.okno?.stranka ?? 1) === 1, JSON.stringify(v.kurzor)]],
  ])
  clearTimeout(pojistka)
}

{
  // --- zápis 1. stránky selže a seznam míst se NEnačítá (rezervace bez
  //     stolů): další dotaz na rezervace už neodejde — chyba zápisu
  //     zastaví běh dřív, než vezme z fronty další dotaz
  let stranek = 0
  const api = {
    async nacistStranku() { stranek += 1; return { stav: 'ok', rezervace: [r107] } },
    async nacistOblasti() { return { stav: 'ok', oblasti: OBLASTI_CHOICE } },
    async nacistMistaOblasti(_t, id) { return { stav: 'ok', mista: MISTA_CHOICE[id] ?? [] } },
  }
  const zapsat = async () => ({ stav: 'chyba', duvod: 'Databáze řádky nepřijala.' })
  const fronta = pockatVzdy()
  await beh('zápis selže bez seznamu míst', () => probehnoutChoice(behStoly({ api }, { zapsat, pockatNaDotaz: fronta.fn })), [
    ['chyba zápisu bez seznamu míst: po 1. stránce už žádný další dotaz na rezervace, běh „chyba“', (v) =>
      [stranek === 1 && v.konec === 'chyba' && v.dotazu === 1, `${stranek} dotazů na stránky, ${v.konec}, dotazu ${v.dotazu}`]],
    // V úloze čekání na frontu bere místo (5,5 s) jiné pobočce. Pojistka
    // je dvakrát (před čekáním a po něm); bez té první by se dotaz sice
    // neposlal, ale fronta by místo spotřebovala (schválné rozbití 7. kola).
    ['… a na frontu dotazů už nečeká — čekal jen 1. dotaz', () => [fronta.n === 1, `čekání na frontu ${fronta.n}×`]],
  ])
}

for (const druh of ['limit', 'pristup']) {
  // --- 3. kolo kontroly kódu (nález 2): zápis 1. stránky selže, zatímco se
  //     načítá seznam míst, a 2. dotaz vrátí 429 / 401. Chyba zápisu dřív
  //     přebila „limit“ i „pristup“ — úloha pak Choice zatěžovala dál
  //     a napojení se neoznačilo k opravě.
  let pustit
  const brana = new Promise((hotovo) => { pustit = hotovo })
  const pojistka = setTimeout(() => pustit(), 300)
  let stranek = 0
  const odmitnuti = druh === 'limit'
    ? { stav: 'chyba', druh, duvod: 'Choice omezil počet dotazů.', http: 429 }
    : { stav: 'chyba', druh, duvod: 'Choice odmítl přístup (401).', http: 401 }
  const api = {
    async nacistStranku() {
      stranek += 1
      if (stranek === 1) return { stav: 'ok', rezervace: [r105] }
      pustit()
      return odmitnuti
    },
    async nacistOblasti() { await brana; return { stav: 'ok', oblasti: OBLASTI_CHOICE } },
    async nacistMistaOblasti(_t, id) { return { stav: 'ok', mista: MISTA_CHOICE[id] ?? [] } },
  }
  const zapsat = async () => ({ stav: 'chyba', duvod: 'Databáze řádky nepřijala.' })
  await beh(`zápis selže a Choice vrátí ${druh}`, () => probehnoutChoice(behStoly({ api }, { zapsat })), [
    [`chyba zápisu nepřebije „${druh}“ z dotazu, který opravdu odešel; v chybaZapisu zůstane`, (v) =>
      [stranek === 2 && v.konec === druh && v.chybaZapisu === 'Databáze řádky nepřijala.' && v.uspesnych === 0, `${stranek} dotazy, ${v.konec}, chyba zápisu „${v.chybaZapisu}“`]],
    [`… hláška u napojení má obojí (${druh === 'limit' ? '429' : 'odmítnutý přístup'} i chybu zápisu)`, (v) => {
      const c = chybaBehu(v) ?? ''
      const choice = druh === 'limit' ? c.startsWith('Choice omezil počet dotazů (429)') : c.startsWith('Choice odmítl přístup (401). Načítání stojí') && c.includes(VETA_OPAKOVANI)
      return [choice && c.includes('Databáze řádky nepřijala.'), `„${c}“`]
    }],
  ])
  clearTimeout(pojistka)
}

{
  // --- 3. kolo kontroly kódu (nález 3): výjimka z fronty dotazů
  //     (pockatNaDotaz), zatímco se načítá seznam míst a stránky čekají na
  //     zápis. Běh spadl hned, volající ho zapsal jako spadlý a pustil
  //     zámek — a zápisy stránek doběhly až potom. Teď běh spadne až po
  //     tom, co doběhne, co rozběhl, a nic dalšího se nezapíše.
  const deje = []
  let pustit
  const brana = new Promise((hotovo) => { pustit = hotovo })
  const pojistka = setTimeout(() => pustit(), 300)
  let cekani = 0
  const api = {
    async nacistStranku() { return { stav: 'ok', rezervace: [r105] } },
    async nacistOblasti() { await brana; deje.push('seznam míst hotový'); return { stav: 'ok', oblasti: OBLASTI_CHOICE } },
    async nacistMistaOblasti(_t, id) { return { stav: 'ok', mista: MISTA_CHOICE[id] ?? [] } },
  }
  const pockatNaDotaz = async () => {
    cekani += 1
    if (cekani === 3) {
      setTimeout(() => pustit(), 20)
      throw new Error('Fronta dotazů spadla.')
    }
    return true
  }
  const zapsat = async (radky) => {
    deje.push('zápis')
    return { stav: 'ok', souhrn: { nove: radky.length, zmenene: 0, bezeZmeny: 0, zastarale: 0, odmitnute: [] } }
  }
  let chyba = null
  await probehnoutChoice(behStoly({ api }, { zapsat, pockatNaDotaz })).then(
    () => deje.push('běh doběhl'),
    (e) => { chyba = e; deje.push('běh spadl') },
  )
  // Kdyby něco běželo dál, mělo by teď čas se ozvat.
  await new Promise((hotovo) => setTimeout(hotovo, 100))
  clearTimeout(pojistka)
  ok(`výjimka z fronty při načítání seznamu míst: běh spadne s ní, ale až když doběhne seznam, na který čekaly zápisy (${deje.join(' → ')})`,
    chyba?.message === 'Fronta dotazů spadla.' && deje.includes('seznam míst hotový') && deje.indexOf('seznam míst hotový') < deje.indexOf('běh spadl'))
  ok(`… a po výjimce se už žádná stránka nezapíše — ani ta, která na seznam čekala (${deje.join(' → ')})`,
    chyba !== null && !deje.includes('zápis'))
}

{
  // --- 3. kolo kontroly kódu (nález 15): výjimka ZE ZÁPISU (ne chyba,
  //     kterou zápis vrátí), zatímco se načítá seznam míst. Běh ji musí
  //     pustit ven — doběhnout jako „hotovo“ by znamenalo posunout kurzor
  //     přes stránky, které se nezapsaly.
  let pustit
  const brana = new Promise((hotovo) => { pustit = hotovo })
  const pojistka = setTimeout(() => pustit(), 300)
  let stranek = 0
  const api = {
    async nacistStranku() { stranek += 1; if (stranek === 3) pustit(); return { stav: 'ok', rezervace: [r105] } },
    async nacistOblasti() { await brana; return { stav: 'ok', oblasti: OBLASTI_CHOICE } },
    async nacistMistaOblasti(_t, id) { return { stav: 'ok', mista: MISTA_CHOICE[id] ?? [] } },
  }
  let zapisu = 0
  const zapsat = async () => { zapisu += 1; throw new Error('Spojení s databází spadlo.') }
  let chyba = null
  let vysledek = null
  await probehnoutChoice(behStoly({ api }, { zapsat })).then((v) => { vysledek = v }, (e) => { chyba = e })
  clearTimeout(pojistka)
  ok(`výjimka ze zápisu při načítání seznamu míst: běh s ní spadne, nedoběhne (${chyba ? `„${chyba.message}“` : `doběhl „${vysledek?.konec}“`}), zápis zkusil jen 1. stránku (${zapisu}×)`,
    chyba?.message === 'Spojení s databází spadlo.' && vysledek === null && zapisu === 1)
}

{
  // --- 3. kolo kontroly kódu (nález 17): když se seznam míst dočte, další
  //     dotaz zase čeká na zápisy (`mapaSeNacita` zpátky na false) — chyba
  //     zápisu pak zastaví běh dřív, než odejde další dotaz. Seznam míst
  //     se dočte během čekání na 2. dotaz, zápis 1. stránky trvá déle.
  let stranek = 0
  const api = {
    async nacistStranku() { stranek += 1; return { stav: 'ok', rezervace: [r105] } },
    async nacistOblasti() { await new Promise((hotovo) => setImmediate(hotovo)); return { stav: 'ok', oblasti: OBLASTI_CHOICE } },
    async nacistMistaOblasti(_t, id) { return { stav: 'ok', mista: MISTA_CHOICE[id] ?? [] } },
  }
  const pockatNaDotaz = async () => { await new Promise((hotovo) => setTimeout(hotovo, 10)); return true }
  const zapsat = async () => { await new Promise((hotovo) => setTimeout(hotovo, 60)); return { stav: 'chyba', duvod: 'Databáze řádky nepřijala.' } }
  await beh('seznam míst dočtený, pak chyba zápisu', () => probehnoutChoice(behStoly({ api }, { zapsat, pockatNaDotaz })), [
    ['po dočtení seznamu míst čeká další dotaz zase na zápis: chyba zápisu 1. stránky zastaví 3. dotaz (2. odešel, dokud se seznam načítal)', (v) =>
      [stranek === 2 && v.konec === 'chyba' && v.duvod === 'Databáze řádky nepřijala.', `${stranek} dotazů, ${v.konec}, „${v.duvod}“`]],
  ])
}

// --- 4. kolo kontroly kódu (4. 11.) ----------------------------------

/** Choice ze `apiSeStoly`, který si zapisuje pořadí dotazů do `deje`. */
const apiSDeji = (ch, deje) => ({
  async nacistStranku(...a) { deje.push('stránka'); return ch.api.nacistStranku(...a) },
  async nacistOblasti() { deje.push('oblasti'); return ch.api.nacistOblasti() },
  nacistMistaOblasti: (...a) => ch.api.nacistMistaOblasti(...a),
})

{
  // (B) Napojení, které stoly používá (`mapaHned`): seznam míst se začne
  // načítat hned na začátku běhu, ne až u první stránky se stoly. Úloha
  // se dvěma pobočkami dává první pobočce pořád díl, do kterého se seznam
  // u stránek „nové“ a „okno“ nevešel nikdy — stoly dál než 48 h by
  // nedostala.
  const deje = []
  const ch = apiSeStoly({ rezervace: [r107] })
  await beh('seznam míst hned', () => probehnoutChoice(behStoly({ api: apiSDeji(ch, deje) }, { mapaHned: true })), [
    ['mapaHned: seznam míst se začne načítat dřív než první dotaz na rezervace — i když žádná rezervace stoly nemá', (v) =>
      [deje[0] === 'oblasti' && ch.volani.oblasti === 1 && v.mista.stav === 'ok' && v.konec === 'hotovo', `${deje.join(' → ')}; ${v.mista.stav}, ${v.konec}`]],
    ['… běh bez rezervací se stoly hlásí, že stoly neviděl (videnyStoly ne)', (v) => [v.mista.videnyStoly === false, String(v.mista.videnyStoly)]],
  ])
}

{
  // (B) Bez `mapaHned` se seznam míst nenačítá dopředu (rezervace bez stolů).
  const deje = []
  const ch = apiSeStoly({ rezervace: [r107] })
  await beh('seznam míst ne hned', () => probehnoutChoice(behStoly({ api: apiSDeji(ch, deje) })), [
    ['bez mapaHned a bez stolů se seznam míst nenačte vůbec', () => [ch.volani.oblasti === 0 && !deje.includes('oblasti'), deje.join(' → ')]],
  ])
}

{
  // (B) Na začátku běhu se seznam míst nevešel (smiMimoFrontu ne) — zkusí
  // ho první stránka se stoly. Že se „cas“ z pokusu na začátku nehlásí,
  // hlídá až další blok: tady by stav stejně přepsalo „ok“.
  const deje = []
  const ch = apiSeStoly({ rezervace: [r105] })
  const z = zapisDoPameti()
  let ptalSe = 0
  await beh('seznam míst hned se nevešel', () => probehnoutChoice(behStoly({ api: apiSDeji(ch, deje) }, { mapaHned: true, zapsat: z.fn, smiMimoFrontu: () => { ptalSe += 1; return ptalSe > 1 } })), [
    ['mapaHned bez času na začátku: seznam míst se načte u první stránky se stoly, stoly se zapíšou, stav „ok“', (v) =>
      [deje[0] === 'stránka' && deje[1] === 'oblasti' && ch.volani.oblasti === 1 && v.mista.stav === 'ok'
        && z.zapsane.length === 3 && z.zapsane.every((r) => r.misto_zdroje === 'Patro: S1–S12'), `${deje.join(' → ')}; ${v.mista.stav}, ${z.zapsane.length} řádků`]],
    ['… stoly v rezervacích běh viděl (videnyStoly)', (v) => [v.mista.videnyStoly === true, String(v.mista.videnyStoly)]],
  ])
}

{
  // (7. kolo) Pokus na začátku (mapaHned) se nevešel a žádná rezervace
  // stoly nemá: stav zůstane „nezkouseno“ — „cas“ by tvrdilo, že stoly
  // nějaká stránka potřebovala. Dřív (6. kolo) se „cas“ nastavilo
  // i tady a kontrola výš to nepoznala, protože stav přepsalo „ok“.
  const deje = []
  const ch = apiSeStoly({ rezervace: [r107] })
  await beh('seznam míst hned se nevešel, stoly nikde', () => probehnoutChoice(behStoly({ api: apiSDeji(ch, deje) }, { mapaHned: true, smiMimoFrontu: () => false })), [
    ['mapaHned bez času a rezervace bez stolů: stav „nezkouseno“, ne „cas“, a seznam míst se nenačte', (v) =>
      [v.mista.stav === 'nezkouseno' && ch.volani.oblasti === 0 && v.mista.bezStolu === 0 && chybaBehu(v) === null, `${v.mista.stav}, oblasti ${ch.volani.oblasti}×, bez stolů ${v.mista.bezStolu}`]],
  ])
}

{
  // (6. kolo) Odmítnutí u stránky nic nezamyká: smiSeznamMist s časem
  // i povoluje (díl, který dočítá úlohu, je za hranicí dalšího připojení).
  // Dřív první odmítnutá stránka se stoly zamkla seznam na celý běh.
  const deje = []
  const ch = apiSeStoly({ rezervace: [r105] })
  const z = zapisDoPameti()
  let ptalSe = 0
  await beh('seznam míst u stránky se nevešel, u další ano', () => probehnoutChoice(behStoly({ api: apiSDeji(ch, deje) }, { zapsat: z.fn, smiMimoFrontu: () => { ptalSe += 1; return ptalSe > 2 } })), [
    ['odmítnutí u 1. a 2. stránky se stoly seznam nezamkne: 3. stránka (smí) ho načte — jednou, stoly má jen ona, stav „ok“', (v) =>
      [ptalSe === 3 && ch.volani.oblasti === 1 && v.mista.stav === 'ok' && z.zapsane.length === 3
        && !('misto_zdroje' in z.zapsane[0]) && !('misto_zdroje' in z.zapsane[1]) && z.zapsane[2].misto_zdroje === 'Patro: S1–S12',
      `smiMimoFrontu ${ptalSe}×, oblasti ${ch.volani.oblasti}×, ${v.mista.stav}, stoly ${z.zapsane.map((r) => r.misto_zdroje ?? '—').join(' | ')}`]],
    ['… rezervace, která stoly dostala na pozdější stránce, se do „bez stolů“ nepočítá (rozhoduje poslední zápis)', (v) =>
      [v.mista.bezStolu === 0 && v.mista.chybiVSeznamu === 0 && chybaBehu(v) === null, `bez stolů ${v.mista.bezStolu}, chybí v seznamu ${v.mista.chybiVSeznamu}, hláška „${chybaBehu(v)}“`]],
  ])
}

{
  // (7. kolo) „Stůl mimo seznam míst“ se taky řídí posledním zápisem:
  // #501 má na 2. stránce stůl, který v (celém) seznamu není, na 3. už
  // stůl, který tam je — v databázi zůstane ten známý, hláška nesmí nic
  // počítat. #502 má neznámý stůl v obou, ten se počítá (jednou).
  const r501a = rezervace(501, { locationPoints: ['f00000000000000000000077'] })
  const r501b = rezervace(501, { locationPoints: stolyPatra(1) })
  const r502 = rezervace(502, { locationPoints: ['f00000000000000000000078'] })
  const poStrankach = [[r107], [r501a, r502], [r501b, r502]]
  let dotaz = 0
  const ch = apiSeStoly({ rezervace: [] })
  const api = { ...ch.api, async nacistStranku() { dotaz += 1; return { stav: 'ok', rezervace: poStrankach[dotaz - 1] ?? [] } } }
  const z = zapisDoPameti()
  await beh('neznámý stůl jen v dřívějším zápisu', () => probehnoutChoice(behStoly({ api }, { zapsat: z.fn })), [
    ['stůl mimo seznam míst podle posledního zápisu: #501 (naposledy známý stůl) se nepočítá, #502 ano — „U 1 rezervace poslal Choice stůl…“', (v) => {
      const c = chybaBehu(v) ?? ''
      const posledni501 = zapsaneId(z, r501a._id).at(-1)?.misto_zdroje
      return [dotaz === 3 && posledni501 === 'Patro: S1' && v.mista.nezname === 1 && /^U 1 rezervace poslal Choice stůl/.test(c),
        `${dotaz} dotazů, #501 naposledy „${posledni501}“, neznámé ${v.mista.nezname}, „${c}“`]
    }],
  ])
}

{
  // (7. kolo) Necelý seznam míst (víc než MAX_OBLASTI částí) a 1. stránka
  // odmítnutá kvůli času. Blízko, nové a okno vracejí různé rezervace:
  //   * #401 je ve všech třech — 1. zápis bez stolů, další se stoly,
  //   * #402 jen na odmítnuté 1. stránce — stoly z minula kvůli ČASU,
  //   * #403 jen na 3. stránce, stůl v nenačtené části — chybí v SEZNAMU.
  // Hláška „nenačetly celé“ smí počítat jen #403. Dřív (6. kolo) počítala
  // #401 i #402 a svedla je na víc než MAX_OBLASTI částí.
  const N = MAX_OBLASTI + 1
  const oblasti = Array.from({ length: N }, (_, i) => ({ _id: `d${String(i).padStart(23, '0')}`, name: `Část ${i + 1}`, itemCount: 1 }))
  const stulCasti = (i) => `e${String(i).padStart(23, '0')}`
  const r401 = rezervace(401, { locationPoints: [stulCasti(0)] })
  const r402 = rezervace(402, { locationPoints: [stulCasti(1)] })
  const r403 = rezervace(403, { locationPoints: [stulCasti(N - 1)] })
  const poStrankach = [[r401, r402], [r401], [r401, r403]]
  let dotaz = 0
  const ch = apiSeStoly({
    rezervace: [],
    oblasti: () => ({ stav: 'ok', oblasti }),
    mista: (id) => {
      const i = oblasti.findIndex((o) => o._id === id)
      return { stav: 'ok', mista: i < 0 ? [] : [{ _id: stulCasti(i), name: `T${i + 1}` }] }
    },
  })
  const api = { ...ch.api, async nacistStranku() { dotaz += 1; return { stav: 'ok', rezervace: poStrankach[dotaz - 1] ?? [] } } }
  const z = zapisDoPameti()
  let ptalSe = 0
  await beh('necelý seznam míst načtený až u 2. stránky', () => probehnoutChoice(behStoly({ api }, { zapsat: z.fn, smiMimoFrontu: () => { ptalSe += 1; return ptalSe > 1 } })), [
    ['necelý seznam až u 2. stránky: #401 má v posledním zápisu stoly, #402 (jen odmítnutá stránka) a #403 (stůl mimo načtené části) ne', () => {
      const posledni = (r) => zapsaneId(z, r._id).at(-1)
      return [dotaz === 3 && ch.volani.oblasti === 1 && posledni(r401)?.misto_zdroje === 'Část 1: T1' && !('misto_zdroje' in (posledni(r402) ?? { misto_zdroje: 'nezapsáno' })) && !('misto_zdroje' in (posledni(r403) ?? { misto_zdroje: 'nezapsáno' })),
        `${dotaz} dotazů, oblasti ${ch.volani.oblasti}×, #401 ${zapsaneId(z, r401._id).map((r) => r.misto_zdroje ?? '—').join(' | ')}, #402 ${posledni(r402)?.misto_zdroje ?? '—'}, #403 ${posledni(r403)?.misto_zdroje ?? '—'}`]
    }],
    ['… „bez stolů“ jsou dvě (#402 čas, #403 seznam), #401 ne; v necelém seznamu chybí jen #403', (v) =>
      [v.mista.stav === 'ok' && v.mista.neuplny === true && v.mista.bezStolu === 2 && v.mista.chybiVSeznamu === 1, `${v.mista.stav}, neúplný ${v.mista.neuplny}, bez stolů ${v.mista.bezStolu}, chybí v seznamu ${v.mista.chybiVSeznamu}`]],
    [`… hláška „nenačetly celé“ počítá jen rezervaci, které stůl chyběl v seznamu: „u 1 rezervace“`, (v) => {
      const c = chybaBehu(v) ?? ''
      return [c.startsWith(`Stoly z Choice se nenačetly celé (podnik má v Choice víc než ${MAX_OBLASTI} částí`) && /u 1 rezervace zůstávají naposledy načtené/.test(c), `„${c}“`]
    }],
  ])
}

{
  // (C) Zápis selže, ZATÍMCO se čeká na frontu: seznam míst se dočte během
  // čekání na 2. dotaz a zápis 1. stránky po něm selže. Kontrola chyby
  // zápisu PŘED čekáním ji ještě neviděla — dotaz, na který se čekalo,
  // pak nesmí odejít.
  let pustit
  const brana = new Promise((hotovo) => { pustit = hotovo })
  const pojistka = setTimeout(() => pustit(), 300)
  let stranek = 0
  let zapisu = 0
  let cekani = 0
  const api = {
    async nacistStranku() { stranek += 1; return { stav: 'ok', rezervace: [r105] } },
    async nacistOblasti() { await brana; return { stav: 'ok', oblasti: OBLASTI_CHOICE } },
    async nacistMistaOblasti(_t, id) { return { stav: 'ok', mista: MISTA_CHOICE[id] ?? [] } },
  }
  const pockatNaDotaz = async () => {
    cekani += 1
    if (cekani === 2) {
      pustit()
      // Seznam míst se dočte a zápis 1. stránky po něm selže — fronta
      // pustí dotaz až potom.
      for (let i = 0; i < 60 && zapisu === 0; i++) await new Promise((hotovo) => setTimeout(hotovo, 5))
      await new Promise((hotovo) => setTimeout(hotovo, 5))
    }
    return true
  }
  const zapsat = async () => { zapisu += 1; return { stav: 'chyba', duvod: 'Databáze řádky nepřijala.' } }
  await beh('zápis selže během čekání na frontu', () => probehnoutChoice(behStoly({ api }, { zapsat, pockatNaDotaz })), [
    ['chyba zápisu, která přišla během čekání na frontu, zastaví dotaz, na který se čekalo: jen 1 dotaz na rezervace, běh „chyba“', (v) =>
      [stranek === 1 && v.dotazu === 1 && zapisu === 1 && v.konec === 'chyba' && v.duvod === 'Databáze řádky nepřijala.', `${stranek} dotazů, ${zapisu} zápisů, ${v.konec}, „${v.duvod}“`]],
  ])
  clearTimeout(pojistka)
}

{
  // (J) Výjimka z fronty, zatímco BĚŽÍ zápis stránky (ne jen čeká na
  // seznam míst): běh spadne až po tom, co ten zápis doběhne. Dřívější
  // test měl zápis rychlý — čekání na seznam místo na zápisy prošlo.
  // Za běžícím zápisem čeká ve frontě zápis DRUHÉ stránky: ten už začít
  // nesmí (jinak by „další zápis nezačne“ nemohlo spadnout — schválné
  // rozbití to ukázalo).
  const deje = []
  let pustit
  const brana = new Promise((hotovo) => { pustit = hotovo })
  const pojistka = setTimeout(() => pustit(), 300)
  let zapisBezi
  const zapisZacal = new Promise((hotovo) => { zapisBezi = hotovo })
  let cekani = 0
  let stranek = 0
  const api = {
    async nacistStranku() { stranek += 1; return { stav: 'ok', rezervace: [r105] } },
    async nacistOblasti() { await brana; return { stav: 'ok', oblasti: OBLASTI_CHOICE } },
    async nacistMistaOblasti(_t, id) { return { stav: 'ok', mista: MISTA_CHOICE[id] ?? [] } },
  }
  const pockatNaDotaz = async () => {
    cekani += 1
    if (cekani === 3) {
      pustit()
      await zapisZacal
      throw new Error('Fronta dotazů spadla.')
    }
    return true
  }
  const zapsat = async (radky) => {
    deje.push('zápis začal')
    zapisBezi()
    await new Promise((hotovo) => setTimeout(hotovo, 50))
    deje.push('zápis doběhl')
    return { stav: 'ok', souhrn: { nove: radky.length, zmenene: 0, bezeZmeny: 0, zastarale: 0, odmitnute: [] } }
  }
  let chyba = null
  await probehnoutChoice(behStoly({ api }, { zapsat, pockatNaDotaz })).then(
    () => deje.push('běh doběhl'),
    (e) => { chyba = e; deje.push('běh spadl') },
  )
  // Kdyby něco běželo dál, mělo by teď čas se ozvat.
  await new Promise((hotovo) => setTimeout(hotovo, 100))
  clearTimeout(pojistka)
  kontrola('výjimka z fronty, zatímco běží zápis stránky: běh spadne s ní až po tom, co ten zápis doběhne, a další zápis nezačne', () =>
    [chyba?.message === 'Fronta dotazů spadla.' && deje.join(' → ') === 'zápis začal → zápis doběhl → běh spadl', deje.join(' → ')])
  kontrola('… ve frontě zápisů opravdu čekala druhá stránka (načtené 2 stránky se stoly, výjimka u 3. dotazu)', () =>
    [stranek === 2 && cekani === 3, `${stranek} stránek, ${cekani}. čekání na frontu`])
}

{
  // --- server se skutečným kódem: seznam míst MIMO frontu, stoly do zápisu, ukázka délky k napojení
  const r = rezervace(105, { locationPoints: stolyPatra(...VSE12), visitDuration: 120 })
  const s = svetSynchronizace({ choice: (url) => odpovedMist(url) ?? odpoved(200, [r, rezervace(2)]) })
  const rezervacni = () => s.dotazy.filter((d) => d.url.startsWith(`${API_CHOICE}/bookings/list?`))
  const mistni = () => s.dotazy.filter((d) => jeSeznamMist(d.url))
  await beh('server se stoly', () => SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi }), [
    ['server: běh doběhl „ok“, 3 dotazy na rezervace a 5 na seznam míst', (v) => [v.stav === 'ok' && rezervacni().length === 3 && mistni().length === 5, `${v.stav}, ${rezervacni().length} + ${mistni().length}`]],
    ['server: seznam míst šel MIMO frontu — frontu si zabraly jen dotazy na rezervace a seznam míst odešel hned po prvním z nich, bez místa ve frontě', () => {
      const prvni = s.dotazy.indexOf(mistni()[0])
      const zabrano = zabraniFronty(s).length
      return [zabrano === rezervacni().length && prvni === 1 && mistni()[0].frontaPred === s.dotazy[0].frontaPred, `zabráno ${zabrano}, seznam míst jako ${prvni + 1}. dotaz`]
    }],
    ['server: dotazy na rezervace drží rozestup 5 s i se seznamem míst mezi nimi', () => rezervacni().every((d, i, a) => i === 0 || d.cas - a[i - 1].cas >= 5000)],
    ['server: do rezervace_importovat_zdroj jde #105 se stoly „Patro: S1–S12“ a číslem 105', () =>
      s.db.rpcVolani.filter((x) => x.jmeno === 'rezervace_importovat_zdroj').flatMap((x) => x.args.p_radky).some((x) => x.externi_id === r._id && x.misto_zdroje === 'Patro: S1–S12' && x.cislo_zdroje === '105')],
    ['server: ukázka délky (visitDuration) se uloží k napojení do externi_ucet.ukazka_delky a kurzor zůstane', () => {
      const u = s.db.tabulky.integrace_pripojeni[0].externi_ucet
      return [JSON.stringify(u.ukazka_delky) === JSON.stringify([{ cislo: '105', hodnota: 120 }]) && Boolean(u.kurzor) && u.var_symbol !== undefined, JSON.stringify(u.ukazka_delky)]
    }],
    ['server: u napojení žádná chyba', () => [s.db.tabulky.integrace_pripojeni[0].posledni_chyba === null, String(s.db.tabulky.integrace_pripojeni[0].posledni_chyba)]],
    ['server: všechno, co šlo do Choice, bylo GET', () => s.dotazy.every((d) => d.init.method === 'GET')],
    // 4. kolo: příští běh pak načte seznam míst hned na začátku (mapaHned).
    ['server: rezervace se stoly → u napojení externi_ucet.ma_stoly', () => {
      const u = s.db.tabulky.integrace_pripojeni[0].externi_ucet
      return [u.ma_stoly === true, JSON.stringify(u.ma_stoly)]
    }],
  ])
}

{
  // Bez ukázek délky se externi_ucet nemění o klíč ukazka_delky (nepřepíše se prázdným).
  const s = svetSynchronizace({ choice: () => odpoved(200, [rezervace(3)]) })
  s.db.tabulky.integrace_pripojeni[0].externi_ucet = { ...s.db.tabulky.integrace_pripojeni[0].externi_ucet, ukazka_delky: [{ cislo: '9', hodnota: 90 }] }
  await beh('server bez visitDuration', () => SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi }), [
    ['server: běh bez visitDuration nechá dřívější ukázku délky, jak byla', () => {
      const u = s.db.tabulky.integrace_pripojeni[0].externi_ucet
      return [JSON.stringify(u.ukazka_delky) === JSON.stringify([{ cislo: '9', hodnota: 90 }]), JSON.stringify(u.ukazka_delky)]
    }],
  ])
}

for (const [posledniPo, smi] of [[100, false], [300, true]]) {
  // Seznam míst smí ZAČÍT jen do posledního dotazu běhu (posledniDotazMs).
  // První dotaz odejde v 0 ms a odpoví ve 250 ms; seznam míst je hned po něm.
  const s = svetSynchronizace({ choice: (url) => odpovedMist(url) ?? odpoved(200, [r105]) })
  await beh(`server, poslední dotaz do ${posledniPo} ms`, () => SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, posledniDotazMs: s.START + posledniPo, prostredi: s.prostredi }), [
    [`server: poslední dotaz běhu ${posledniPo} ms po začátku, seznam míst by začal ve 250 ms → ${smi ? 'ještě SMÍ (načte se)' : 'už NESMÍ (nenačte se, stoly zůstanou z minula)'}`, (v) => {
      const radky = s.db.rpcVolani.filter((x) => x.jmeno === 'rezervace_importovat_zdroj').flatMap((x) => x.args.p_radky)
      const mist = s.dotazy.filter((d) => jeSeznamMist(d.url))
      const ok1 = smi
        ? mist.length === 5 && radky.length > 0 && radky.every((x) => x.misto_zdroje === 'Patro: S1–S12')
        : mist.length === 0 && radky.length > 0 && radky.every((x) => !('misto_zdroje' in x))
      return [ok1 && v.stav === 'ok', `${mist.length} dotazů na místa, ${radky.length} řádků, ${v.stav}`]
    }],
    ['server: došlý čas na seznam míst chyba u napojení není', () => [s.db.tabulky.integrace_pripojeni[0].posledni_chyba === null, String(s.db.tabulky.integrace_pripojeni[0].posledni_chyba)]],
  ])
}

// Nejdelší seznam míst = DVA časové limity za sebou: oblasti, a teprve po
// nich stoly všech oblastí (souběžně). Hranice se tu počítá z časového
// limitu dotazu, ne z NEJDELE_MAPA_MS — kdyby se počítala z ní, test by
// s chybnou konstantou (třeba jen jeden limit) posunul hranici s ní
// a prošel (schválné rozbití „nejdelší mapa = jeden dotaz“, 3. kolo).
const NEJDELE_MAPA_OCEKAVANO_MS = 2 * CASOVY_LIMIT_MIST_MS
for (const [dilMs, smi] of [[250 + CASOVY_LIMIT_MIST_MS + 1, false], [250 + NEJDELE_MAPA_OCEKAVANO_MS - 1, false], [250 + NEJDELE_MAPA_OCEKAVANO_MS, true]]) {
  // Úloha: seznam míst smí začít jen tehdy, když se CELÝ (oblasti + stoly)
  // vejde do DÍLU připojení (dil.konecMs), i když poslední dotaz běhu je až
  // ve 30 s — na jeho konec čeká konec běhu, a pozdě začatý pomalý seznam
  // ukousl čas dalšímu připojení (3. kolo kontroly kódu; dřív stačilo, aby
  // ZAČAL před koncem dílu). První dotaz odejde v 0 ms a odpoví ve 250 ms;
  // seznam míst je hned po něm. (Do posledního dotazu zbývá po dílu víc
  // než NEJMENE_NA_PRIPOJENI_MS, takže konec dílu opravdu platí.)
  const s = svetSynchronizace({ choice: (url) => odpovedMist(url) ?? odpoved(200, [r105]) })
  await beh(`úloha, díl ${dilMs} ms`, () => SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, posledniDotazMs: s.START + 30_000, dilMs, uloha: true, prostredi: s.prostredi }), [
    [`úloha: díl připojení končí ${dilMs} ms po prvním dotazu (poslední dotaz běhu až ve 30 s), seznam míst (oblasti + stoly, nejvýš 2 × ${CASOVY_LIMIT_MIST_MS} ms) by začal ve 250 ms → ${smi ? 'vejde se celý, SMÍ (načte se)' : 'nevejde se celý, NESMÍ (nenačte se, stoly zůstanou z minula)'}`, (v) => {
      const radky = s.db.rpcVolani.filter((x) => x.jmeno === 'rezervace_importovat_zdroj').flatMap((x) => x.args.p_radky)
      const mist = s.dotazy.filter((d) => jeSeznamMist(d.url))
      const ok1 = smi
        ? mist.length === 5 && radky.length > 0 && radky.every((x) => x.misto_zdroje === 'Patro: S1–S12')
        : mist.length === 0 && radky.length > 0 && radky.every((x) => !('misto_zdroje' in x))
      const konecDilu = v.konecDiluMs === null ? null : v.konecDiluMs - s.START
      return [ok1 && v.stav !== 'chyba' && konecDilu === dilMs, `${mist.length} dotazů na místa, ${radky.length} řádků, ${v.stav}, konec dílu ${konecDilu} ms`]
    }],
    ['úloha: došlý díl na seznam míst chyba u napojení není', () => [s.db.tabulky.integrace_pripojeni[0].posledni_chyba === null, String(s.db.tabulky.integrace_pripojeni[0].posledni_chyba)]],
  ])
}

{
  // Díl, který dočítá do posledního dotazu (`konecDiluUlohy`), nemá
  // pravidlo „celý se vejde do dílu“ (3. kolo): po posledním dotazu je
  // rezerva REZERVA_DOTAZU_MS — seznam míst smí začít, i když se do zbytku
  // dílu celý nevejde. Kdyby pravidlo platilo i tady, připojení, které
  // dočítá, by stoly z pozdějších stránek nedostalo nikdy. Tady je úloha
  // tak krátká, že je už za hranicí dalšího připojení (5 s − nejmenší díl
  // < 0) — smí i bez „posledního připojení“; tu větev hlídá (A) níž
  // (5. kolo: komentář dřív tvrdil, že tady jde o poslední připojení).
  const s = svetSynchronizace({ choice: (url) => odpovedMist(url) ?? odpoved(200, [r105]) })
  await beh('úloha, díl dočítá a je za hranicí', () => SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, posledniDotazMs: s.START + 5_000, dilMs: 4_000, uloha: true, prostredi: s.prostredi }), [
    [`úloha: díl dočítá do posledního dotazu v 5 s a už je za hranicí dalšího připojení — seznam míst ve 250 ms SMÍ, i když ${NEJDELE_MAPA_MS} ms do 5 s nevejde`, (v) => {
      const radky = s.db.rpcVolani.filter((x) => x.jmeno === 'rezervace_importovat_zdroj').flatMap((x) => x.args.p_radky)
      const mist = s.dotazy.filter((d) => jeSeznamMist(d.url))
      const konecDilu = v.konecDiluMs === null ? null : v.konecDiluMs - s.START
      return [konecDilu === 5_000 && mist.length === 5 && radky.length > 0 && radky.every((x) => x.misto_zdroje === 'Patro: S1–S12'), `konec dílu ${konecDilu} ms, ${mist.length} dotazů na místa, ${radky.length} řádků`]
    }],
  ])
}

// --- 4. kolo kontroly kódu (4. 11.) ----------------------------------

// Zápis stránek, které na seznam míst čekaly — rezerva, kterou si seznam
// míst nechává před hranicí dalšího připojení. Hranice se tu počítají
// z očekávaných čísel, ne z konstant v kódu (3. kolo: test, který bral
// hranici z testované konstanty, se s ní posunul a prošel).
const ZAPIS_PO_SEZNAMU_OCEKAVANO_MS = 3_000

{
  // smiSeznamMist po větvích. P = poslední dotaz úlohy, T = nejdelší
  // seznam míst, Z = zápis po něm, N = nejmenší díl připojení.
  const P = 100_000
  const T = NEJDELE_MAPA_OCEKAVANO_MS
  const Z = ZAPIS_PO_SEZNAMU_OCEKAVANO_MS
  const prah = P - NEJMENE_NA_PRIPOJENI_MS
  const smi = SYNC.smiSeznamMist
  const dalsi = { ms: 1, konecMs: P }
  kontrola('smiSeznamMist: po posledním dotazu úlohy nikdy (ani tlačítko, ani poslední připojení), přesně v něm ještě ano', () =>
    smi(P + 1, 0, P, undefined) === false && smi(P + 1, 0, P, { ms: 1, konecMs: P, posledni: true }) === false && smi(P, 0, P, undefined) === true)
  kontrola('smiSeznamMist: bez dílu (tlačítko) ano, i dlouhý', () =>
    smi(0, 10 * T, P, undefined) === true)
  // 5. kolo: před prvním dotazem úlohy (`mapaHned`, konec dílu ještě není)
  // dřív „ano“ vždy — i desetkrát delší seznam s dílem 1 ms. Teď se konec
  // dílu odhadne od `ted` a platí tatáž pravidla jako potom.
  kontrola('smiSeznamMist: před prvním dotazem úlohy (konec dílu ještě není) — díl končí před koncem úlohy: jen když se seznam celý vejde do dílu od teď', () =>
    smi(1000, T, P, { ms: T, konecMs: null }) === true && smi(1000, T, P, { ms: T - 1, konecMs: null }) === false && smi(0, 10 * T, P, { ms: 1, konecMs: null }) === false)
  kontrola('smiSeznamMist: před prvním dotazem úlohy — díl dočte konec úlohy: hranice dalšího připojení jako potom, poslední připojení smí', () =>
    smi(prah - T - Z, T, P, { ms: P, konecMs: null }) === true && smi(prah - T - Z + 1, T, P, { ms: P, konecMs: null }) === false
    && smi(prah - T - Z + 1, T, P, { ms: P, konecMs: null, posledni: true }) === true)
  // 6. kolo: díl sám do konce úlohy nesahá, ale po něm by nezbyl nejmenší
  // díl — `konecDiluUlohy` ho natáhne do posledního dotazu a platí hranice
  // dalšího připojení. (Odhad jen `ted + díl` by tu seznam pustil.)
  kontrola('smiSeznamMist: před prvním dotazem úlohy — díl končí méně než nejmenší díl před koncem úlohy: dočte ji, hranice dalšího připojení', () =>
    smi(prah - T - Z + 1, T, P, { ms: NEJMENE_NA_PRIPOJENI_MS, konecMs: null }) === false
    && smi(prah - T - Z, T, P, { ms: NEJMENE_NA_PRIPOJENI_MS, konecMs: null }) === true)
  kontrola('smiSeznamMist: díl končí před koncem úlohy — jen když se seznam celý vejde do dílu', () =>
    smi(1000, T, P, { ms: 1, konecMs: 1000 + T }) === true && smi(1001, T, P, { ms: 1, konecMs: 1000 + T }) === false)
  // 5. kolo: těsně před posledním dotazem je i jiné připojení za hranicí
  // a smí — větev „poslední“ hlídá jen čas PŘED hranicí.
  kontrola('smiSeznamMist: díl dočítá konec úlohy a je to poslední připojení — ano i před hranicí dalšího připojení, kde jiné nesmí, a těsně před posledním dotazem', () =>
    smi(prah - T - Z + 1, T, P, { ms: 1, konecMs: P, posledni: true }) === true && smi(prah - T - Z + 1, T, P, dalsi) === false
    && smi(P - 1, T, P, { ms: 1, konecMs: P, posledni: true }) === true)
  kontrola('smiSeznamMist: díl dočítá konec úlohy a za ním je další připojení — ano, jen když se seznam i se zápisem (3 s) vejde před poslední dotaz − nejmenší díl', () =>
    smi(prah - T - Z, T, P, dalsi) === true && smi(prah - T - Z + 1, T, P, dalsi) === false && smi(prah - T - Z + 1, T, P, { ...dalsi, posledni: false }) === false)
  kontrola('smiSeznamMist: … a ano, když už je za tou hranicí (další připojení by nezačalo tak jako tak), těsně před ní ne', () =>
    smi(prah, T, P, dalsi) === true && smi(prah - 1, T, P, dalsi) === false)
}

{
  // 6. kolo: odhad konce dílu před prvním dotazem (`konecMs: null`) nesmí
  // pustit seznam, který by skutečný konec zakázal. Skutečný konec je
  // stejný nebo pozdější (první dotaz čeká na frontu) a pozdější konec umí
  // díl přepnout do přísnější větve „dočítá úlohu“. Dnes to drží jen
  // nerovnost díl ≥ NEJMENE_NA_PRIPOJENI_MS ≥ seznam + zápis — tahle
  // kontrola ji hlídá s konstantami z KÓDU, ne s očekávanými (kdyby někdo
  // časový limit seznamu zvedl, musí spadnout tady).
  // Celé hledání je uvnitř `kontrola`: výjimka (přejmenovaná funkce,
  // null tam, kde se čeká číslo) shodí jen tuhle kontrolu, ne dalších 13
  // za ní (kontrola kódu 6. 11., 7. kolo). Název je pevný, konstanty jdou
  // do naměřeného — rozbití konstanty kontrolu nepřejmenuje.
  kontrola('smiSeznamMist: odhad konce dílu před prvním dotazem nepustí nic, co by skutečný (stejný nebo pozdější) konec zakázal — díl ≥ nejmenší díl ≥ seznam + zápis', () => {
    const smi = SYNC.smiSeznamMist
    const N = NEJMENE_NA_PRIPOJENI_MS
    const T = NEJDELE_MAPA_MS
    let protipriklad = null
    let zkouseno = 0
    for (const P of [37_000, 60_000]) {
      for (let ms = N; ms <= P && !protipriklad; ms += 500) {
        // Větev „končí dřív“ platí do `ted = P − N − díl`; tam je rezerva
        // nejmenší a okno, kde porušená nerovnost pustí víc, je široké jen
        // o tolik, o kolik je porušená. S dnešními konstantami leží ten
        // kraj na násobku 500 ms a mřížka ho trefí sama; krajní body jsou
        // tu pro případ, že se nejmenší díl nebo konec úlohy změní na
        // číslo mimo mřížku. První dotaz o 1 ms později už díl přepne.
        const kraj = P - N - ms
        const casy = [...Array.from({ length: Math.floor(P / 500) + 1 }, (_, i) => i * 500), kraj - 1, kraj].filter((t) => t >= 0 && t <= P)
        for (const ted of casy) {
          if (protipriklad) break
          if (!smi(ted, T, P, { ms, konecMs: null })) continue
          const prvniCasy = [ted, ted + 1, ...Array.from({ length: Math.floor((P - ted) / 500) + 1 }, (_, i) => ted + i * 500)].filter((t) => t <= P)
          for (const prvni of prvniCasy) {
            zkouseno += 1
            const konecMs = SYNC.konecDiluUlohy(prvni, ms, P)
            if (!smi(ted, T, P, { ms, konecMs })) {
              protipriklad = `P ${P}, teď ${ted}, díl ${ms}, první dotaz ${prvni}, skutečný konec ${konecMs}`
              break
            }
          }
        }
      }
    }
    return [protipriklad === null && zkouseno > 1000 && N >= T + SYNC.ZAPIS_PO_SEZNAMU_MS,
      `${protipriklad ?? 'bez protipříkladu'}, zkoušeno ${zkouseno}, ${N} ≥ ${T} + ${SYNC.ZAPIS_PO_SEZNAMU_MS}`]
  })
}

// (A) Díl dočítá zbytek úlohy (`konecDiluUlohy` ho natáhl do posledního
// dotazu), ale za připojením je ještě další. Route další připojení začne,
// když tohle doběhne brzy — pozdě začatý seznam míst by konec běhu
// posunul tak, že by na další připojení nezbylo a v úloze by nebylo vůbec.
const HRANICE_A = 250 + NEJDELE_MAPA_OCEKAVANO_MS + ZAPIS_PO_SEZNAMU_OCEKAVANO_MS + NEJMENE_NA_PRIPOJENI_MS
for (const [posledniMs, posledniPripojeni, smi] of [[HRANICE_A - 1, false, false], [HRANICE_A, false, true], [HRANICE_A - 1, true, true]]) {
  const s = svetSynchronizace({ choice: (url) => odpovedMist(url) ?? odpoved(200, [r105]) })
  const nazev = posledniPripojeni
    ? `úloha: díl dočítá do posledního dotazu (${posledniMs - HRANICE_A} ms od hranice) a je to POSLEDNÍ připojení → seznam míst SMÍ`
    : `úloha: díl dočítá do posledního dotazu (${posledniMs - HRANICE_A} ms od hranice), za ním další připojení → seznam míst ve 250 ms ${smi ? 'se i se zápisem vejde před poslední dotaz − nejmenší díl, SMÍ' : 'by konec běhu posunul za poslední dotaz − nejmenší díl, NESMÍ'}`
  await beh(nazev, () => SYNC.synchronizovatChoice(ID_PRIPOJENI, {
    konecMs: s.START + 57_000, posledniDotazMs: s.START + posledniMs, dilMs: posledniMs, posledniPripojeni, uloha: true, prostredi: s.prostredi,
  }), [
    [nazev, (v) => {
      const radky = s.db.rpcVolani.filter((x) => x.jmeno === 'rezervace_importovat_zdroj').flatMap((x) => x.args.p_radky)
      const mist = s.dotazy.filter((d) => jeSeznamMist(d.url))
      const ok1 = smi
        ? mist.length === 5 && radky.every((x) => x.misto_zdroje === 'Patro: S1–S12')
        : mist.length === 0 && radky.every((x) => !('misto_zdroje' in x))
      const konecDilu = v.konecDiluMs === null ? null : v.konecDiluMs - s.START
      return [ok1 && radky.length > 0 && konecDilu === posledniMs && v.stav !== 'chyba', `${mist.length} dotazů na místa, ${radky.length} řádků, ${v.stav}, konec dílu ${konecDilu} ms`]
    }],
  ])
}

// (5. kolo) Totéž se seznamem míst hned na začátku běhu (`mapaHned`,
// napojení s `externi_ucet.ma_stoly`). Před prvním dotazem připojení konec
// dílu ještě není a dřív to stačilo na „smí“ — seznam načtený hned obešel
// pravidlo (A) a posunul konec běhu za hranici dalšího připojení. Teď se
// konec dílu odhadne od chvíle, kdy se ptá (0 ms): hranice je o 250 ms
// dřív než u stránky. Tady se, když se hned nevejde, nevejde ani u žádné
// stránky (všechny jsou před hranicí). Obecně to neplatí: stránka už za
// hranicí smí (test 6. kola níž).
const HRANICE_HNED = NEJDELE_MAPA_OCEKAVANO_MS + ZAPIS_PO_SEZNAMU_OCEKAVANO_MS + NEJMENE_NA_PRIPOJENI_MS
for (const [posledniMs, posledniPripojeni, smi] of [[HRANICE_HNED - 1, false, false], [HRANICE_HNED, false, true], [HRANICE_HNED - 1, true, true]]) {
  const s = svetSynchronizace({ choice: (url) => odpovedMist(url) ?? odpoved(200, [r105]) })
  const p0 = s.db.tabulky.integrace_pripojeni[0]
  p0.externi_ucet = { ...p0.externi_ucet, ma_stoly: true }
  const nazev = posledniPripojeni
    ? `úloha, mapaHned: díl dočte do posledního dotazu (${posledniMs - HRANICE_HNED} ms od hranice) a je to POSLEDNÍ připojení → seznam míst hned na začátku SMÍ`
    : `úloha, mapaHned: díl dočte do posledního dotazu (${posledniMs - HRANICE_HNED} ms od hranice), za ním další připojení → seznam míst hned na začátku ${smi ? 'se i se zápisem vejde, SMÍ' : 'by konec běhu posunul za hranici, NESMÍ (ani u stránky)'}`
  await beh(nazev, () => SYNC.synchronizovatChoice(ID_PRIPOJENI, {
    konecMs: s.START + 57_000, posledniDotazMs: s.START + posledniMs, dilMs: posledniMs, posledniPripojeni, uloha: true, prostredi: s.prostredi,
  }), [
    [nazev, (v) => {
      const radky = s.db.rpcVolani.filter((x) => x.jmeno === 'rezervace_importovat_zdroj').flatMap((x) => x.args.p_radky)
      const prvni = s.dotazy.findIndex((d) => jeSeznamMist(d.url))
      const mist = s.dotazy.filter((d) => jeSeznamMist(d.url)).length
      const ok1 = smi
        ? prvni === 0 && mist === 5 && radky.every((x) => x.misto_zdroje === 'Patro: S1–S12')
        : mist === 0 && radky.every((x) => !('misto_zdroje' in x))
      return [ok1 && radky.length > 0 && v.stav !== 'chyba', `seznam míst jako ${prvni + 1}. dotaz, ${mist}×, ${radky.length} řádků, ${v.stav}`]
    }],
  ])
}

{
  // (6. kolo) Prostřední připojení úlohy: díl dočítá zbytek úlohy, za ním
  // je další připojení. U 1. stránky (250 ms) je před hranicí a seznam se
  // i se zápisem nevejde → NESMÍ. U 2. stránky (po rozestupu fronty) už je za hranicí
  // (další připojení by nezačalo tak jako tak) → SMÍ. Dřív první odmítnutí
  // seznam zamklo a připojení nemělo stoly celý běh.
  const PRAH = 5_000
  const posledniMs = PRAH + NEJMENE_NA_PRIPOJENI_MS
  const s = svetSynchronizace({ choice: (url) => odpovedMist(url) ?? odpoved(200, [r105]) })
  const nazev = 'úloha, díl dočítá a za ním další připojení: seznam míst u 1. stránky před hranicí NESMÍ, u 2. stránky za hranicí SMÍ — odmítnutí nezamyká'
  await beh(nazev, () => SYNC.synchronizovatChoice(ID_PRIPOJENI, {
    konecMs: s.START + 57_000, posledniDotazMs: s.START + posledniMs, dilMs: posledniMs, posledniPripojeni: false, uloha: true, prostredi: s.prostredi,
  }), [
    [nazev, (v) => {
      const volani = s.db.rpcVolani.filter((x) => x.jmeno === 'rezervace_importovat_zdroj').map((x) => x.args.p_radky)
      const mist = s.dotazy.filter((d) => jeSeznamMist(d.url))
      const prvniMista = mist[0] ? mist[0].cas - s.START : null
      const ok1 = mist.length === 5 && prvniMista !== null && prvniMista >= PRAH
        && volani.length === 3 && volani[0].every((x) => !('misto_zdroje' in x))
        && volani.slice(1).every((radky) => radky.length > 0 && radky.every((x) => x.misto_zdroje === 'Patro: S1–S12'))
      return [ok1 && v.stav !== 'chyba', `${mist.length} dotazů na místa (první v ${prvniMista} ms), stoly po stránkách ${volani.map((r) => r.map((x) => x.misto_zdroje ?? '—').join(',')).join(' | ')}, ${v.stav}`]
    }],
  ])
}

{
  // (B) Napojení, které stoly používá (`externi_ucet.ma_stoly`): seznam
  // míst se načte hned na začátku běhu — jako první dotaz na Choice, i když
  // tentokrát žádná rezervace stoly nemá.
  const s = svetSynchronizace({ choice: (url) => odpovedMist(url) ?? odpoved(200, [rezervace(3)]) })
  const p0 = s.db.tabulky.integrace_pripojeni[0]
  p0.externi_ucet = { ...p0.externi_ucet, ma_stoly: true }
  await beh('server, napojení se stoly', () => SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi }), [
    ['server: napojení má ma_stoly → seznam míst jde jako první dotaz na Choice (před rezervacemi), i bez rezervací se stoly', (v) => {
      const prvni = s.dotazy.findIndex((d) => jeSeznamMist(d.url))
      const mist = s.dotazy.filter((d) => jeSeznamMist(d.url)).length
      return [v.stav === 'ok' && prvni === 0 && mist === 5, `seznam míst jako ${prvni + 1}. dotaz, ${mist}×, ${v.stav}`]
    }],
    ['server: ma_stoly u napojení zůstane, i když běh žádné stoly nepotkal', () => {
      const u = s.db.tabulky.integrace_pripojeni[0].externi_ucet
      return [u.ma_stoly === true, JSON.stringify(u.ma_stoly)]
    }],
  ])
}

{
  // … bez ma_stoly a bez stolů se seznam míst nenačte a ma_stoly se nezapíše.
  const s = svetSynchronizace({ choice: (url) => odpovedMist(url) ?? odpoved(200, [rezervace(3)]) })
  await beh('server, napojení bez stolů', () => SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi }), [
    ['server: bez ma_stoly a bez rezervací se stoly — seznam míst ne, ma_stoly se nezapíše', (v) => {
      const u = s.db.tabulky.integrace_pripojeni[0].externi_ucet
      return [v.stav === 'ok' && !s.dotazy.some((d) => jeSeznamMist(d.url)) && !('ma_stoly' in u), `${v.stav}, ma_stoly ${JSON.stringify(u.ma_stoly)}`]
    }],
  ])
}

{
  // Seznam míst odmítnutý (403) — připojení zůstává ověřené, stoly jen hláškou.
  const r = rezervace(105, { locationPoints: stolyPatra(1, 2, 3) })
  const s = svetSynchronizace({ choice: (url) => (jeSeznamMist(url) ? odpoved(403, {}) : odpoved(200, [r])) })
  await beh('server, seznam míst 403', () => SYNC.synchronizovatChoice(ID_PRIPOJENI, { konecMs: s.START + 57_000, prostredi: s.prostredi }), [
    ['403 u seznamu míst: běh „ok“, napojení dál „pripojeno“ (ne „vyžaduje pozornost“)', (v) => {
      const p = s.db.tabulky.integrace_pripojeni[0]
      return [v.stav === 'ok' && p.stav === 'pripojeno' && p.posledni_test_ok !== false, `${v.stav}, ${p.stav}`]
    }],
    ['… u napojení měkká hláška o stolech', () => {
      const c = s.db.tabulky.integrace_pripojeni[0].posledni_chyba ?? ''
      return [/^Stoly z Choice se nenačetly/.test(c), `„${c.slice(0, 60)}…“`]
    }],
    ['… a rezervace se zapsaly bez klíče misto_zdroje', () => {
      const radky = s.db.rpcVolani.filter((x) => x.jmeno === 'rezervace_importovat_zdroj').flatMap((x) => x.args.p_radky)
      return [radky.length > 0 && radky.every((x) => !('misto_zdroje' in x)), `${radky.length} řádků`]
    }],
  ])
}

/* ===================================================================== */
console.log('\n== 12. Napojení, které stojí: opakovaný test (7. 11. 2026) ==\n')

/*
 * 3. 11. 2026 v 19:41 odmítl Choice jedinkrát přístup (403) a obě
 * napojení pak stála čtyři dny: úloha napojení ve „vyžaduje pozornost“
 * přeskakovala a „Ověřit znovu“ nikdo nezmáčkl. Teď je úloha zkouší sama
 * (`opakovatTestChoice`, migrace 20261108100000). SKUTEČNÝ
 * lib/rezervace-choice-sync.ts; databáze podstrčená, funkce opakovaného
 * testu se stejnou aritmetikou jako SQL (`funkceFronty`; skutečné SQL
 * zkouší krok110).
 */
const STOJI = { stav: 'vyzaduje_pozornost', posledni_test_ok: false, posledni_test_kdy: '2026-11-03T18:41:00.000Z', posledni_chyba: 'Choice odmítl přístup (403). Načítání stojí.' }
const stojici = (id = ID_PRIPOJENI, x = {}) => pripojeni(id, { ...STOJI, ...x })
const zkusitZnovu = (s, x = {}) => SYNC.opakovatTestChoice({ posledniDotazMs: s.h.ted + 37_000, prostredi: s.prostredi, ...x })
const zabraniTestu = (s) => s.db.rpcVolani.filter((r) => r.jmeno === 'rezervace_choice_zabrat_opakovany_test')
const napojeniV = (s, id = ID_PRIPOJENI) => s.db.tabulky.integrace_pripojeni.find((p) => p.id === id)
const beze = (p) => `${p.stav}, test ${p.posledni_test_ok}, „${String(p.posledni_chyba).slice(0, 50)}“`

{
  kontrola('kazdychHodin: 1, 2, 4, 5, 6, 24 h česky', () => {
    const x = [1, 2, 4, 5, 6, 24].map((h) => kazdychHodin(h * 3_600_000)).join(' | ')
    return [x === 'každou hodinu | každé 2 hodiny | každé 4 hodiny | každých 5 hodin | každých 6 hodin | každých 24 hodin', x]
  })
  kontrola('věta u napojení říká, jak často (podle konstanty) a že hned to jde „Ověřit znovu“', () =>
    [VETA_OPAKOVANI.includes(`zkouší znovu sám ${kazdychHodin(OPAKOVAT_TEST_PO_MS)}`) && VETA_OPAKOVANI.includes('„Ověřit znovu“'), VETA_OPAKOVANI])
  kontrola('odstup v kódu je v mezích, které pustí databáze (migrace 20261108100000)', () => {
    const sql = cti('supabase/migrations/20261108100000_rezervace_choice_vypadek.sql')
    const m = /p_odstup_ms < (\d+) or p_odstup_ms > (\d+)/.exec(sql)
    return [Boolean(m) && OPAKOVAT_TEST_PO_MS >= Number(m[1]) && OPAKOVAT_TEST_PO_MS <= Number(m[2]),
      m ? `${m[1]}–${m[2]} ms, kód ${OPAKOVAT_TEST_PO_MS}` : 'meze v migraci nenalezeny']
  })
}

{
  // Choice zase pustí → „pripojeno“. Fronta zabraná 4 s dopředu: test na své místo počká.
  const s = svetSynchronizace({ pripojeniRadky: [stojici()], choice: () => odpoved(200, []) })
  s.h.dalsi = s.START + 4_000
  await beh('opakovaný test, Choice zase pustí', () => zkusitZnovu(s), [
    ['test prošel → „obnoveno“, jeden dotaz', (v) => [v.stav === 'obnoveno' && v.dotazu === 1 && !v.omezeno, JSON.stringify(v)]],
    ['… napojení zase „pripojeno“ s posledni_test_ok = true a bez chyby', () => {
      const p = napojeniV(s)
      return [p.stav === 'pripojeno' && p.posledni_test_ok === true && p.posledni_chyba === null, beze(p)]
    }],
    ['… tentýž dotaz jako „Ověřit znovu“: jediný GET ?page=1&perPage=1 s tokenem napojení', () => [
      s.dotazy.length === 1 && s.dotazy[0].url === ADRESA_TESTU && s.dotazy[0].init.method === 'GET' && s.dotazy[0].init.headers.authorization === `Bearer ${TOKEN}`,
      s.dotazy.map((d) => `${d.init.method} ${d.url}`).join(', ')]],
    ['… přes frontu: odstup OPAKOVAT_TEST_PO_MS, rozestup 5,5 s, čeká nejvýš jako tlačítko', () => {
      const z = zabraniTestu(s).map((x) => x.args)
      return [z.length === 1 && z[0].p_pripojeni === ID_PRIPOJENI && z[0].p_odstup_ms === OPAKOVAT_TEST_PO_MS
        && z[0].p_rozestup_ms === ROZESTUP_DOTAZU_MS && z[0].p_nejdele_cekat_ms === 2 * ROZESTUP_DOTAZU_MS, JSON.stringify(z)]
    }],
    ['… dotaz odešel až na svém místě ve frontě (za 4 s)', () => [s.dotazy[0]?.cas >= s.START + 4_000, `${(s.dotazy[0]?.cas ?? NaN) - s.START} ms`]],
  ])
}

{
  // Choice dál odmítá: stav se nemění, důvod s větou, odstup 2 h.
  const s = svetSynchronizace({ pripojeniRadky: [stojici()], choice: () => odpoved(403, {}) })
  await beh('opakovaný test, Choice dál odmítá', async () => {
    const prvni = await sVypisy(() => zkusitZnovu(s))
    const po1 = s.dotazy.length
    const hned = await zkusitZnovu(s)
    const po2 = s.dotazy.length
    s.h.ted = s.START + OPAKOVAT_TEST_PO_MS - 60_000
    const skoro = await zkusitZnovu(s)
    const po3 = s.dotazy.length
    s.h.ted = s.START + OPAKOVAT_TEST_PO_MS + 1
    const pak = await zkusitZnovu(s)
    return { prvni, hned, skoro, pak, dotazu: [po1, po2, po3, s.dotazy.length] }
  }, [
    ['Choice dál odmítá → „dal_nejde“', (r) => [r.prvni.vysledek.stav === 'dal_nejde' && r.dotazu[0] === 1, JSON.stringify(r.prvni.vysledek)]],
    ['… stav zůstane „vyžaduje pozornost“ (ne „chyba“), test false, čas testu nový', () => {
      const p = napojeniV(s)
      return [p.stav === 'vyzaduje_pozornost' && p.posledni_test_ok === false && p.posledni_test_kdy !== STOJI.posledni_test_kdy, `${beze(p)}, ${p.posledni_test_kdy}`]
    }],
    ['… u napojení důvod (403) a že to Foodtab zkusí znovu sám', () => {
      const c = napojeniV(s).posledni_chyba ?? ''
      return [/403/.test(c) && c.includes(VETA_OPAKOVANI), c]
    }],
    ['… token není ve výpisu ani u napojení', (r) => [!r.prvni.vypisy.some((x) => x.includes(TOKEN)) && !JSON.stringify(s.db.tabulky).includes(TOKEN), `${r.prvni.vypisy.length} výpisů`]],
    ['hned znovu → nic, žádný další dotaz (odstup)', (r) => [r.hned.stav === 'nic' && r.dotazu[1] === 1, `${r.hned.stav}, ${r.dotazu[1]} dotazů`]],
    ['za 1 h 59 min → pořád nic', (r) => [r.skoro.stav === 'nic' && r.dotazu[2] === 1, `${r.skoro.stav}, ${r.dotazu[2]} dotazů`]],
    ['po 2 h → test jde znovu', (r) => [r.pak.stav === 'dal_nejde' && r.dotazu[3] === 2, `${r.pak.stav}, ${r.dotazu[3]} dotazů`]],
  ])
}

{
  // Odstup se měří i od posledního běhu načítání a od ručního „Ověřit znovu“.
  const zkus = async (nastavit) => {
    const s = svetSynchronizace({ pripojeniRadky: [stojici()], choice: () => odpoved(200, []) })
    nastavit(s)
    const v = await zkusitZnovu(s)
    return { v, dotazu: s.dotazy.length }
  }
  const beh_ = (s, predMs) => s.db.tabulky.synchronizace_behy.push({ id: `b-${predMs}`, integrace_pripojeni_id: ID_PRIPOJENI, stav: 'chyba', zahajeno_kdy: new Date(s.h.ted - predMs).toISOString() })
  await beh('odstup od běhu a ručního ověření', async () => ({
    behPredHodinou: await zkus((s) => beh_(s, 3_600_000)),
    behPred3h: await zkus((s) => beh_(s, 3 * 3_600_000)),
    rucnePredHodinou: await zkus((s) => s.h.overeni.set(ID_PRIPOJENI, s.h.ted - 3_600_000)),
    cizi: await zkus((s) => s.db.tabulky.synchronizace_behy.push({ id: 'b-cizi', integrace_pripojeni_id: '99999999-2222-3333-4444-555555555555', stav: 'hotovo', zahajeno_kdy: new Date(s.h.ted - 60_000).toISOString() })),
  }), [
    ['běh načítání před hodinou (ten, kterému Choice odmítl) → test ještě ne', (r) => [r.behPredHodinou.v.stav === 'nic' && r.behPredHodinou.dotazu === 0, r.behPredHodinou.v.stav]],
    ['běh načítání před 3 h → test jde', (r) => [r.behPred3h.v.stav === 'obnoveno' && r.behPred3h.dotazu === 1, r.behPred3h.v.stav]],
    ['ruční „Ověřit znovu“ před hodinou → opakovaný test ještě ne (sdílený odstup)', (r) => [r.rucnePredHodinou.v.stav === 'nic' && r.rucnePredHodinou.dotazu === 0, r.rucnePredHodinou.v.stav]],
    ['běh JINÉHO napojení před minutou test nezdrží', (r) => [r.cizi.v.stav === 'obnoveno', r.cizi.v.stav]],
  ])
}

{
  // Co se NEZKOUŠÍ — každé zvlášť, ať rozbití jednoho filtru shodí svou kontrolu.
  const NEZKOUSI = [
    ['zdravé napojení („pripojeno“)', [pripojeni(ID_PRIPOJENI)]],
    ['odpojené napojení', [stojici(ID_PRIPOJENI, { odpojeno_kdy: '2026-11-04T10:00:00.000Z' })]],
    ['napojení pokladny ve „vyžaduje pozornost“', [stojici(ID_PRIPOJENI, { oblast: 'pokladna' })]],
    ['jiný poskytovatel rezervací', [stojici(ID_PRIPOJENI, { poskytovatel: 'jiny' })]],
    ['„pripojuje_se“ (člověk je zrovna v Choice)', [stojici(ID_PRIPOJENI, { stav: 'pripojuje_se' })]],
    ['„nepripojeno“', [stojici(ID_PRIPOJENI, { stav: 'nepripojeno' })]],
    ['bez uloženého tokenu', [stojici()], {}],
    ['bez var_symbol', [stojici(ID_PRIPOJENI, { externi_ucet: { domena: 'cerna-perla.choiceqr.com' } })]],
  ]
  for (const [popis, radky, sifry] of NEZKOUSI) {
    const s = svetSynchronizace({ pripojeniRadky: radky, sifry, choice: () => odpoved(200, []) })
    const pred = JSON.stringify(s.db.tabulky.integrace_pripojeni)
    await beh(popis, () => zkusitZnovu(s), [
      [`${popis} se nezkouší (žádné zabrání fronty, žádný dotaz, beze změny)`, (v) => [
        v.stav === 'nic' && zabraniTestu(s).length === 0 && s.dotazy.length === 0 && JSON.stringify(s.db.tabulky.integrace_pripojeni) === pred,
        `${v.stav}, ${zabraniTestu(s).length} zabrání, ${s.dotazy.length} dotazů`]],
    ])
  }
  const s = svetSynchronizace({ pripojeniRadky: [stojici(ID_PRIPOJENI, { stav: 'chyba' })], choice: () => odpoved(200, []) })
  await beh('„chyba“', () => zkusitZnovu(s), [
    ['„chyba“ (neprošlo „Ověřit znovu“) se zkouší taky', (v) => [v.stav === 'obnoveno' && napojeniV(s).stav === 'pripojeno', `${v.stav}, ${napojeniV(s).stav}`]],
  ])
}

{
  // Jeden test za volání; nejdéle nezkoušené první; napojení v odstupu nezdrží další.
  const DRUHE = '99999999-2222-3333-4444-555555555555'
  const s = svetSynchronizace({
    pripojeniRadky: [stojici(ID_PRIPOJENI), stojici(DRUHE, { posledni_test_kdy: null, branch_id: 'bbbbbbbb-0000-0000-0000-000000000099', externi_ucet: { var_symbol: '777' } })],
    sifry: { [ID_PRIPOJENI]: 'sifra-ok', [DRUHE]: 'sifra-ok-2' },
    choice: () => odpoved(403, {}),
  })
  await beh('dvě stojící napojení', async () => {
    const v1 = await zkusitZnovu(s)
    const t1 = s.dotazy.map((d) => d.init.headers.authorization)
    const v2 = await zkusitZnovu(s)
    const t2 = s.dotazy.map((d) => d.init.headers.authorization)
    const v3 = await zkusitZnovu(s)
    return { v1, v2, v3, t1, t2, po3: s.dotazy.length }
  }, [
    ['jeden test za volání (dvě stojící napojení, jeden dotaz)', (r) => [r.v1.dotazu === 1 && r.t1.length === 1, `${r.t1.length} dotazů`]],
    ['… nejdéle nezkoušené první (bez testu před testem z 3. 11.)', (r) => [r.t1[0] === `Bearer ${TOKEN}-2`, r.t1[0] === `Bearer ${TOKEN}` ? 'to s testem z 3. 11.' : String(r.t1[0]).slice(0, 12)]],
    ['… druhé volání zkusí to druhé (první má teď čerstvý test)', (r) => [r.t2.length === 2 && r.t2[1] === `Bearer ${TOKEN}`, `${r.t2.length} dotazů`]],
    ['… obě v odstupu → nic', (r) => [r.v3.stav === 'nic' && r.po3 === 2, `${r.v3.stav}, ${r.po3} dotazů`]],
  ])
}

{
  // Napojení, které je první na řadě (bez testu), ale v odstupu: běh
  // načítání před hodinou — ten, kterému Choice odmítl; posledni_test_kdy
  // ten běh nepíše, takže řazení o odstupu neví. Nesmí zdržet další:
  // v TOMTÉŽ volání se zkusí to druhé. (Rozbití 7. 11.: s „return“ místo
  // „continue“ výš uvedené kontroly prošly — tahle ne.)
  const DRUHE = '99999999-2222-3333-4444-555555555555'
  const s = svetSynchronizace({
    pripojeniRadky: [stojici(ID_PRIPOJENI), stojici(DRUHE, { posledni_test_kdy: null, branch_id: 'bbbbbbbb-0000-0000-0000-000000000099', externi_ucet: { var_symbol: '777' } })],
    sifry: { [ID_PRIPOJENI]: 'sifra-ok', [DRUHE]: 'sifra-ok-2' },
    choice: () => odpoved(403, {}),
  })
  s.db.tabulky.synchronizace_behy.push({ id: 'b-druhe', integrace_pripojeni_id: DRUHE, stav: 'chyba', zahajeno_kdy: new Date(s.h.ted - 3_600_000).toISOString() })
  await beh('první na řadě je v odstupu', () => zkusitZnovu(s), [
    ['první na řadě v odstupu (běh před hodinou) → v tomtéž volání se zkusí další', (v) => [
      v.stav === 'dal_nejde' && s.dotazy.length === 1 && s.dotazy[0].init.headers.authorization === `Bearer ${TOKEN}`
        && zabraniTestu(s).map((z) => z.args.p_pripojeni).join() === `${DRUHE},${ID_PRIPOJENI}`,
      `${v.stav}, ${s.dotazy.length} dotazů, zabrání ${zabraniTestu(s).map((z) => z.args.p_pripojeni.slice(0, 4)).join()}`]],
  ])
}

{
  // Plná fronta: nic se neposlalo a odstup se nespotřeboval.
  const s = svetSynchronizace({ pripojeniRadky: [stojici()], choice: () => odpoved(200, []) })
  s.h.dalsi = s.START + 60_000
  await beh('plná fronta', async () => {
    const plna = await zkusitZnovu(s)
    const dotazuPlna = s.dotazy.length
    s.h.ted = s.START + 60_000
    const volna = await zkusitZnovu(s)
    return { plna, dotazuPlna, volna }
  }, [
    ['fronta plná (místo za minutu) → nic, žádný dotaz', (r) => [r.plna.stav === 'nic' && r.dotazuPlna === 0, `${r.plna.stav}, ${r.dotazuPlna} dotazů`]],
    ['… odstup se nespotřeboval: když se fronta uvolní, test jde hned (ne za 2 h)', (r) => [r.volna.stav === 'obnoveno', r.volna.stav]],
  ])

  const s2 = svetSynchronizace({ pripojeniRadky: [stojici()], choice: () => odpoved(200, []) })
  await beh('úloze nezbývá čas', () => zkusitZnovu(s2, { posledniDotazMs: s2.h.ted - 1 }), [
    ['úloze nezbývá čas → frontu ani nezabere', (v) => [v.stav === 'nic' && zabraniTestu(s2).length === 0 && s2.dotazy.length === 0, `${v.stav}, ${zabraniTestu(s2).length} zabrání`]],
  ])
}

{
  // Databáze bez funkce, chyba funkce, nesmysl z funkce.
  const s = svetSynchronizace({ pripojeniRadky: [stojici()], opakovany: false })
  await beh('databáze před migrací', () => sVypisy(() => zkusitZnovu(s)), [
    ['databáze před migrací 20261108100000 → nic, žádný dotaz, nic do logu', (r) => [
      r.vysledek.stav === 'nic' && s.dotazy.length === 0 && r.vypisy.length === 0 && napojeniV(s).stav === 'vyzaduje_pozornost', `${r.vysledek.stav}, ${r.vypisy.length} výpisů`]],
  ])
  const s2 = svetSynchronizace({ pripojeniRadky: [stojici()] })
  s2.db.rpc.rezervace_choice_zabrat_opakovany_test = () => ({ data: null, error: { code: 'XX000', message: `spadlo ${TOKEN}` } })
  await beh('chyba funkce', () => sVypisy(() => zkusitZnovu(s2)), [
    ['chyba fronty → nic, žádný dotaz; do logu jen kód, ne text chyby', (r) => [
      r.vysledek.stav === 'nic' && s2.dotazy.length === 0 && r.vypisy.length === 1 && r.vypisy[0].includes('XX000') && !r.vypisy[0].includes('spadlo'),
      r.vypisy.join(' | ')]],
  ])
  const nesmysly = []
  for (const data of [-5, 'x', 1.5]) {
    const s3 = svetSynchronizace({ pripojeniRadky: [stojici()] })
    s3.db.rpc.rezervace_choice_zabrat_opakovany_test = () => ({ data, error: null })
    const v = await zkusitZnovu(s3)
    nesmysly.push(`${JSON.stringify(data)}→${v.stav}/${s3.dotazy.length}`)
  }
  kontrola('nesmysl z databáze (-5, „x“, 1,5) → nic, žádný dotaz (ne „pošli hned“)', () => [nesmysly.every((x) => x.endsWith('→nic/0')), nesmysly.join(', ')])
}

{
  // 429 a výpadek Choice: nic se nezapíše (důvod výpadku zůstane).
  for (const [kod, omezeno] of [[429, true], [502, false]]) {
    const s = svetSynchronizace({ pripojeniRadky: [stojici()], choice: () => odpoved(kod, {}) })
    const pred = JSON.stringify(napojeniV(s))
    await beh(`opakovaný test, ${kod}`, () => zkusitZnovu(s), [
      [`${kod} → „nevyslo“${omezeno ? ' a omezeno' : ' bez omezení'}; u napojení nic nezměněno`, (v) => [
        v.stav === 'nevyslo' && v.omezeno === omezeno && JSON.stringify(napojeniV(s)) === pred, `${v.stav}, omezeno ${v.omezeno}, ${beze(napojeniV(s))}`]],
    ])
  }
}

{
  // Souběh: mezi zabráním fronty a zápisem se napojení změnilo.
  const s = svetSynchronizace({
    pripojeniRadky: [stojici()],
    choice: () => { Object.assign(napojeniV(s), { stav: 'pripojeno', posledni_test_ok: true, posledni_chyba: null }); return odpoved(403, {}) },
  })
  await beh('souběh s ručním ověřením', () => zkusitZnovu(s), [
    ['souběžné ruční ověření (už „pripojeno“) opakovaný test s 403 nepřepíše', () => {
      const p = napojeniV(s)
      return [p.stav === 'pripojeno' && p.posledni_test_ok === true && p.posledni_chyba === null, beze(p)]
    }],
  ])
  const s2 = svetSynchronizace({
    pripojeniRadky: [stojici()],
    choice: () => { napojeniV(s2).externi_ucet = { var_symbol: '999' }; return odpoved(200, []) },
  })
  await beh('souběh s jiným podnikem', () => zkusitZnovu(s2), [
    ['mezitím jiný podnik Choice (jiný var_symbol): úspěch starého tokenu ho na „pripojeno“ nepřepne', () => [napojeniV(s2).stav === 'vyzaduje_pozornost', beze(napojeniV(s2))]],
  ])
}

{
  // SKUTEČNÁ úloha: test na začátku běhu, obnovené se načte hned.
  // Jako 7. 11.: zdravé napojení se načetlo před čtvrt hodinou, stojící
  // naposledy 3. 11. — nejdéle nenačtené jde v pořadí dopředu
  // (`poradiSynchronizace`), a tak se načte hned v tomtéž běhu.
  const STOJICI_ID = idPripojeni(1)
  const radky = () => pripojeniUlohy(2, (i) => (i === 1 ? STOJI : {}))
  const jako7listopadu = (s, b) => {
    if (b > 0) return
    s.db.tabulky.synchronizace_behy.push(
      { id: 'b-zdrave', integrace_pripojeni_id: idPripojeni(0), stav: 'hotovo', pocet_novych_radku: 3, zahajeno_kdy: new Date(s.START - 15 * 60_000).toISOString() },
      { id: 'b-stoji', integrace_pripojeni_id: STOJICI_ID, stav: 'chyba', pocet_novych_radku: 0, zahajeno_kdy: new Date(s.START - 4 * 86_400_000).toISOString() },
    )
  }
  await beh('úloha, Choice zase pustí', () => simulovatUlohu({ pripojeniRadky: radky(), behu: 1, pred: jako7listopadu }), [
    ['úloha: opakovaný test prošel („obnoveno“)', (r) => [r.behy[0].telo.opakovany_test === 'obnoveno', r.behy[0].telo.opakovany_test]],
    ['… test šel první, jediný a za stojící napojení', (r) => {
      const t = r.behy[0].dotazy.filter((d) => d.test)
      return [t.length === 1 && r.behy[0].dotazy[0].test && t[0].kdo === STOJICI_ID, `${t.length} testů`]
    }],
    ['… obnovené napojení se načetlo HNED v tomtéž běhu (i „nové“)', (r) => [r.behy[0].telo.pripojeni === 2 && r.behy[0].po[STOJICI_ID].filter((x) => x === 'nove').length === 1,
      r.behy[0].po[STOJICI_ID].join(',')]],
    ['… rozestup mezi všemi dotazy ≥ 5 s', (r) => [r.nejmensiRozestup >= 5000, `${r.nejmensiRozestup} ms`]],
    ['… běh se vešel do času úlohy', (r) => [vCase(r.behy[0]), `${r.behy[0].trval} ms`]],
    ['… v odpovědi úlohy (veřejný log) není id napojení', (r) => [!JSON.stringify(r.behy[0].telo).includes(STOJICI_ID), JSON.stringify(r.behy[0].telo).slice(0, 80)]],
  ])

  await beh('úloha, Choice dál odmítá', () => simulovatUlohu({ pripojeniRadky: radky(), behu: 10, odmita: (kdo) => kdo === STOJICI_ID }), [
    ['úloha: test jen v běhu 0 a 8 (jednou za 2 h, běh po 15 min)', (r) => {
      const kde = r.behy.map((b, i) => (b.dotazy.some((d) => d.test) ? i : null)).filter((x) => x !== null)
      return [kde.join(',') === '0,8', kde.join(',')]
    }],
    ['… výsledek „dal_nejde“ a napojení dál „vyžaduje pozornost“', (r) => [r.behy[0].telo.opakovany_test === 'dal_nejde' && napojeniV(r.s, STOJICI_ID).stav === 'vyzaduje_pozornost',
      `${r.behy[0].telo.opakovany_test}, ${napojeniV(r.s, STOJICI_ID).stav}`]],
    ['… stojící napojení se mimo test na nic neptá', (r) => [r.zaznam.filter((d) => d.kdo === STOJICI_ID && !d.test).length === 0, `${r.zaznam.filter((d) => d.kdo === STOJICI_ID && !d.test).length} dotazů`]],
    ['… zdravé napojení se načítá v každém běhu', (r) => [r.behy.every((b) => b.po[idPripojeni(0)].length > 0), r.behy.map((b) => b.po[idPripojeni(0)].length).join(',')]],
    ['… rozestup mezi všemi dotazy ≥ 5 s', (r) => [r.nejmensiRozestup >= 5000, `${r.nejmensiRozestup} ms`]],
  ])

  await beh('úloha, 429 na opakovaný test', () => simulovatUlohu({ pripojeniRadky: radky(), behu: 1, choice429: (n) => n === 1 }), [
    ['úloha: 429 na opakovaný test → běh končí, na Choice už nic dalšího', (r) => [
      r.behy[0].telo.omezeno === true && r.behy[0].telo.opakovany_test === 'nevyslo' && r.behy[0].dotazy.length === 1, `${r.behy[0].telo.opakovany_test}, ${r.behy[0].dotazy.length} dotazů`]],
  ])

  await beh('úloha, nic nestojí', () => simulovatUlohu({ pripojeniRadky: pripojeniUlohy(2), behu: 1 }), [
    ['úloha bez stojících napojení: opakovaný test „nic“, frontu nezabírá', (r) => [r.behy[0].telo.opakovany_test === 'nic' && zabraniTestu(r.s).length === 0,
      `${r.behy[0].telo.opakovany_test}, ${zabraniTestu(r.s).length} zabrání`]],
  ])
}

console.log(chyb === 0 ? '\nVŠECHNY KONTROLY PROŠLY\n' : `\n${chyb} KONTROL SPADLO\n`)
process.exit(chyb === 0 ? 0 : 1)
