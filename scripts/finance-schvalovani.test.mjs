#!/usr/bin/env node
/**
 * Právo „Schvalovat nákupy a platby" (finance.approve) — Finance Fáze 0,
 * krok 4: lib/schvalovani.ts, katalog práv v lib/authz.ts, migrace
 * 20261122100000_pravo_schvalovat_platby.sql a to, že appka stav faktury
 * do schváleného stavu sama nezapisuje.
 *
 * Pusť `node scripts/finance-schvalovani.test.mjs`.
 *
 * Nejcennější kontroly:
 *   1. Nové právo je v katalogu aplikace (PERMISSIONS), v katalogu
 *      databáze (migrace) se stejným názvem a modulem finance a v pevném
 *      seznamu scénáře krok3 — jinak by neznámý klíč tiše odmítal.
 *   2. smiSchvalitVice je „při nejistotě NE": chyba, výjimka, jiná délka
 *      nebo jiný tvar odpovědi = všechno zamčené. 0 a null jsou neznámá
 *      částka (NULL do databáze), prázdná měna je Kč.
 *   3. smiUdelitSchvalovani pustí jen při `true` bez chyby.
 *   4. Žádná stránka ani akce nezapisuje schválený stav faktury napřímo
 *      (zdrojové kontroly dole) — schválení jde jen přes RPC.
 *
 * Databázovou stranu (app.smi_schvalit, limity, spoušť, RPC, záznam)
 * zkouší supabase/tests/krok114_scenar.sql.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const {
  PRAVO_SCHVALOVAT, NAZEV_PRAVA_SCHVALOVAT, PROC_NESMI_SCHVALIT, PROC_NESMI_RUCNE,
  smiSchvalitVice, smiSchvalit, smiUdelitSchvalovani, limitDoPole,
} = await import('../lib/schvalovani.ts')

let chyb = 0
/** Kontrola s pevným jménem; výjimka v ní je selhání TÉTO kontroly, ne konec běhu. */
const ok = (popis, podminka, namereno = '') => {
  let vysledek = false
  let duvod = ''
  try {
    vysledek = typeof podminka === 'function' ? Boolean(podminka()) : Boolean(podminka)
  } catch (e) {
    duvod = ` — výjimka: ${e?.message ?? e}`
  }
  if (!vysledek) chyb++
  console.log(`  ${vysledek ? 'OK   ' : 'CHYBA'} ${popis}${namereno ? ` — naměřeno: ${namereno}` : ''}${duvod}`)
}
const okAsync = async (popis, fn) => {
  let vysledek = false
  let duvod = ''
  let namereno = ''
  try {
    const r = await fn()
    vysledek = Boolean(r?.ok ?? r)
    namereno = r?.namereno ?? ''
  } catch (e) {
    duvod = ` — výjimka: ${e?.message ?? e}`
  }
  if (!vysledek) chyb++
  console.log(`  ${vysledek ? 'OK   ' : 'CHYBA'} ${popis}${namereno ? ` — naměřeno: ${namereno}` : ''}${duvod}`)
}

const cist = (soubor) => readFileSync(soubor, 'utf8').split('\r\n').join('\n')
const bezKomentaru = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

// ---------------------------------------------------------------------
console.log('\n== Katalog práv ==')

const authz = cist('lib/authz.ts')
const blokPrav = authz.match(/export const PERMISSIONS = \[([\s\S]*?)\] as const/)
const prava = blokPrav ? [...bezKomentaru(blokPrav[1]).matchAll(/'([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]) : []
ok('PERMISSIONS v lib/authz.ts se našel a není prázdný', prava.length > 10, String(prava.length))
ok('PERMISSIONS obsahuje finance.approve', prava.includes('finance.approve'))
ok('PRAVO_SCHVALOVAT je finance.approve', PRAVO_SCHVALOVAT === 'finance.approve', PRAVO_SCHVALOVAT)

const migrace = cist('supabase/migrations/20261122100000_pravo_schvalovat_platby.sql')
const katalog = migrace.match(/insert into public\.permissions \(key, module_key, label, sensitive, sort_order\) values\s*\(\s*'finance\.approve',\s*'([^']*)',\s*'([^']*)',\s*(true|false),\s*(\d+)\s*\)/)
ok('migrace vkládá finance.approve do katalogu', Boolean(katalog))
ok('modul práva v katalogu je finance', katalog?.[1] === 'finance', katalog?.[1] ?? '—')
ok('název práva v katalogu je „Schvalovat nákupy a platby"', katalog?.[2] === 'Schvalovat nákupy a platby', katalog?.[2] ?? '—')
ok('NAZEV_PRAVA_SCHVALOVAT je stejný jako název v katalogu', NAZEV_PRAVA_SCHVALOVAT === katalog?.[2], NAZEV_PRAVA_SCHVALOVAT)
ok('právo je v katalogu citlivé', katalog?.[3] === 'true', katalog?.[3] ?? '—')
ok('migrace nedosazuje právo zpětně — žádný insert do position_permissions ani employee_permissions',
  !/insert into public\.(position_permissions|employee_permissions)/i.test(migrace))

const krok3 = cist('supabase/tests/krok3_scenar.sql')
const seznamKrok3 = krok3.match(/select pg_temp\.check\('seznam oprávnění odpovídá lib\/authz\.ts',[\s\S]*?array\[([\s\S]*?)\]/)
const pravaKrok3 = seznamKrok3 ? [...seznamKrok3[1].matchAll(/'([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]) : []
ok('krok3: pevný seznam oprávnění obsahuje finance.approve', pravaKrok3.includes('finance.approve'), String(pravaKrok3.length))
ok('krok3 a lib/authz.ts mají stejnou množinu práv',
  pravaKrok3.length > 0 && pravaKrok3.length === prava.length && pravaKrok3.every((k) => prava.includes(k)),
  `${pravaKrok3.length} vs ${prava.length}`)

ok('PROC_NESMI_SCHVALIT jmenuje právo', PROC_NESMI_SCHVALIT.includes(`„${NAZEV_PRAVA_SCHVALOVAT}`))
ok('PROC_NESMI_RUCNE jmenuje právo a „bez limitu"', PROC_NESMI_RUCNE.includes(NAZEV_PRAVA_SCHVALOVAT) && PROC_NESMI_RUCNE.includes('bez limitu'))

// ---------------------------------------------------------------------
console.log('\n== smiSchvalitVice: při nejistotě NE ==')

/** Podstrčený klient: zapíše volání, vrátí připravenou odpověď (nebo vyhodí). */
const klient = (odpoved) => {
  const volani = []
  return {
    volani,
    rpc: async (jmeno, argumenty) => {
      volani.push({ jmeno, argumenty })
      if (odpoved instanceof Error) throw odpoved
      return odpoved
    },
  }
}
const tri = [
  { castkaHaleru: 0, mena: '', pobockaId: null },
  { castkaHaleru: null, mena: null, pobockaId: 'b-pa' },
  { castkaHaleru: 12345.7, mena: ' eur ', pobockaId: 'b-pb' },
]

await okAsync('chyba dotazu → všechno false', async () => {
  const k = klient({ data: [true, true, true], error: { message: 'x' } })
  const r = await smiSchvalitVice(k, 't', tri)
  return { ok: r.length === 3 && r.every((x) => x === false), namereno: JSON.stringify(r) }
})
await okAsync('výjimka klienta → všechno false', async () => {
  const r = await smiSchvalitVice(klient(new Error('síť')), 't', tri)
  return { ok: r.length === 3 && r.every((x) => x === false), namereno: JSON.stringify(r) }
})
await okAsync('odpověď jiné délky → všechno false', async () => {
  const r = await smiSchvalitVice(klient({ data: [true, true], error: null }), 't', tri)
  return { ok: r.length === 3 && r.every((x) => x === false), namereno: JSON.stringify(r) }
})
await okAsync('odpověď, která není pole → všechno false', async () => {
  const r = await smiSchvalitVice(klient({ data: true, error: null }), 't', tri)
  return { ok: r.length === 3 && r.every((x) => x === false), namereno: JSON.stringify(r) }
})
await okAsync('jen true je ano — „true", 1 a null jsou ne', async () => {
  const r = await smiSchvalitVice(klient({ data: [true, 'true', 1], error: null }), 't', tri)
  return { ok: JSON.stringify(r) === '[true,false,false]', namereno: JSON.stringify(r) }
})
await okAsync('volá smi_schvalit_vice s firmou', async () => {
  const k = klient({ data: [true, true, true], error: null })
  await smiSchvalitVice(k, 't-firma', tri)
  return { ok: k.volani.length === 1 && k.volani[0].jmeno === 'smi_schvalit_vice' && k.volani[0].argumenty.p_tenant === 't-firma', namereno: JSON.stringify(k.volani.map((v) => v.jmeno)) }
})
await okAsync('částka 0 a null jdou jako NULL, desetinná se usekne', async () => {
  const k = klient({ data: [true, true, true], error: null })
  await smiSchvalitVice(k, 't', tri)
  const c = k.volani[0]?.argumenty.p_castky
  return { ok: JSON.stringify(c) === '[null,null,12345]', namereno: JSON.stringify(c) }
})
await okAsync('prázdná měna je CZK, neznámá NULL, ostatní velkými bez mezer', async () => {
  const k = klient({ data: [true, true, true], error: null })
  await smiSchvalitVice(k, 't', tri)
  const m = k.volani[0]?.argumenty.p_meny
  return { ok: JSON.stringify(m) === '["CZK",null,"EUR"]', namereno: JSON.stringify(m) }
})
await okAsync('pobočky jdou beze změny a ve stejném pořadí', async () => {
  const k = klient({ data: [true, true, true], error: null })
  await smiSchvalitVice(k, 't', tri)
  const p = k.volani[0]?.argumenty.p_pobocky
  return { ok: JSON.stringify(p) === '[null,"b-pa","b-pb"]', namereno: JSON.stringify(p) }
})
await okAsync('prázdný seznam → [] bez dotazu', async () => {
  const k = klient({ data: [], error: null })
  const r = await smiSchvalitVice(k, 't', [])
  return { ok: r.length === 0 && k.volani.length === 0, namereno: `${r.length}/${k.volani.length}` }
})
await okAsync('smiSchvalit: jedna položka, true → true', async () => {
  const r = await smiSchvalit(klient({ data: [true], error: null }), 't', tri[0])
  return { ok: r === true, namereno: String(r) }
})
await okAsync('smiSchvalit: chyba → false', async () => {
  const r = await smiSchvalit(klient({ data: [true], error: { message: 'x' } }), 't', tri[0])
  return { ok: r === false, namereno: String(r) }
})

// ---------------------------------------------------------------------
console.log('\n== smiUdelitSchvalovani ==')

await okAsync('smiUdelitSchvalovani: true bez chyby → true, volá smi_udelit_schvalovani', async () => {
  const k = klient({ data: true, error: null })
  const r = await smiUdelitSchvalovani(k, 't-firma')
  return { ok: r === true && k.volani[0]?.jmeno === 'smi_udelit_schvalovani' && k.volani[0]?.argumenty.p_tenant === 't-firma', namereno: String(r) }
})
await okAsync('smiUdelitSchvalovani: chyba → false', async () => {
  const r = await smiUdelitSchvalovani(klient({ data: true, error: { message: 'x' } }), 't')
  return { ok: r === false, namereno: String(r) }
})
await okAsync('smiUdelitSchvalovani: „true" jako text → false', async () => {
  const r = await smiUdelitSchvalovani(klient({ data: 'true', error: null }), 't')
  return { ok: r === false, namereno: String(r) }
})
await okAsync('smiUdelitSchvalovani: výjimka → false', async () => {
  const r = await smiUdelitSchvalovani(klient(new Error('síť')), 't')
  return { ok: r === false, namereno: String(r) }
})

console.log('\n== limitDoPole ==')
ok('limitDoPole: null → prázdné', limitDoPole(null) === '', JSON.stringify(limitDoPole(null)))
ok('limitDoPole: 1 000 000 hal → 10000', limitDoPole(1000000) === '10000', limitDoPole(1000000))
ok('limitDoPole: 12 345 hal → 123,45', limitDoPole(12345) === '123,45', limitDoPole(12345))
ok('limitDoPole: 5 hal → 0,05', limitDoPole(5) === '0,05', limitDoPole(5))

// ---------------------------------------------------------------------
console.log('\n== Appka schválený stav faktury napřímo nezapisuje ==')

const SCHVALENE = ['Ke kontrole úhrady', 'Neuhrazeno', 'Částečně uhrazeno', 'Uhrazeno']
const souboryAppky = (adr) => readdirSync(adr).flatMap((j) => {
  const cesta = join(adr, j)
  if (statSync(cesta).isDirectory()) return souboryAppky(cesta)
  return /\.(ts|tsx)$/.test(j) ? [cesta] : []
})
const zapisy = []
for (const soubor of souboryAppky('app')) {
  const t = bezKomentaru(cist(soubor))
  for (const m of t.matchAll(/from\('faktury'\)/g)) {
    const usek = t.slice(m.index, m.index + 400)
    const zapis = usek.match(/^from\('faktury'\)\s*\.(insert|upsert|update)\(\s*\{([^}]*)\}/)
    if (zapis) zapisy.push({ soubor, druh: zapis[1], telo: zapis[2] })
  }
}
const vlozeni = zapisy.filter((z) => z.druh !== 'update')
ok('žádná stránka ani akce nevkládá fakturu napřímo — založení jen přes rpc zalozit_fakturu',
  vlozeni.length === 0, vlozeni.map((z) => z.soubor).join(', '))
const stavy = zapisy.flatMap((z) => [...z.telo.matchAll(/\bstav:\s*('([^']*)'|[A-Za-z_]+)/g)].map((s) => ({ soubor: z.soubor, hodnota: s[2] ?? s[1] })))
const povolene = new Set(['Upomínka - zkontrolovat', 'Odmítnuto'])
const spatne = stavy.filter((s) => !povolene.has(s.hodnota))
ok('přímé změny stavu faktury jen na upomínku nebo odmítnuto — nic ze schválených stavů',
  stavy.length > 0 && spatne.length === 0, `${stavy.length} zápisů, mimo povolené: ${spatne.map((s) => s.hodnota).join(', ') || 'žádný'}`)
ok('schválené stavy nejsou mezi povolenými přímými zápisy', SCHVALENE.every((s) => !povolene.has(s)))

const akce = bezKomentaru(cist('app/[rozsah]/finance/faktury/akce.ts'))
const potvrdit = akce.match(/export async function potvrditFakturu\([\s\S]*?\n\}/)?.[0] ?? ''
ok('potvrditFakturu schvaluje přes rpc schvalit_fakturu', /\.rpc\('schvalit_fakturu'/.test(potvrdit))
ok('potvrditFakturu nemění stav faktury přímým zápisem', potvrdit.length > 0 && !/from\('faktury'\)/.test(potvrdit))
const zalozit = akce.match(/export async function zalozitFakturu\([\s\S]*?\n\}/)?.[0] ?? ''
ok('zalozitFakturu zakládá přes rpc zalozit_fakturu', /\.rpc\('zalozit_fakturu'/.test(zalozit))
ok('zalozitFakturu neposílá stav z formuláře', zalozit.length > 0 && !/formData\.get\('stav'\)/.test(zalozit) && !/p_stav/.test(zalozit))

const navrhy = bezKomentaru(cist('app/[rozsah]/finance/platby/navrhy/page.tsx'))
ok('Návrhy: „Zapsat úhradu" u jiné měny zamyká vlastní odpověď s neznámou měnou',
  /disabled=\{!smiUhraditJinak\.get\(n\.id\)\}>Zapsat úhradu/.test(navrhy)
  && /vJineMene\.map\(\(n\) => \(\{ castkaHaleru: null, mena: null,/.test(navrhy))
const lide = bezKomentaru(cist('app/[rozsah]/nastaveni/lide/page.tsx'))
ok('Lidé: limit schvalování se u sebe neukazuje', /limityProPanel && !prideluje\.je_majitel && prideluje\.user_id !== uzivatel\?\.id/.test(lide))

// Akce limitů ověřují přístup za celou firmu, rozsah z formuláře jde jen
// do adresy návratu — smí to být jen slug, jinak „firma".
const akceLimitu = bezKomentaru(cist('app/[rozsah]/nastaveni/schvalovani-akce.ts'))
const vzorRozsahu = akceLimitu.match(/const VZOR_ROZSAHU = \/(.+)\/i\n/)?.[1]
ok('akce limitů: rozsah z formuláře se do adresy návratu dostane jen jako slug, jinak firma',
  /const rozsah = VZOR_ROZSAHU\.test\(zFormulare\) \? zFormulare : TENANT_SCOPE_SEGMENT/.test(akceLimitu)
  && !/formData\.get\('rozsah'\)[^\n]*\n[^\n]*redirect/.test(akceLimitu) && Boolean(vzorRozsahu))
ok('akce limitů: vzor rozsahu pustí firma a slug pobočky, ne /cizi.example, .. ani firma/x', () => {
  const r = new RegExp(vzorRozsahu, 'i')
  return r.test('firma') && r.test('krok114-pa') && !r.test('/cizi.example') && !r.test('..') && !r.test('firma/x') && !r.test('')
}, vzorRozsahu ?? '—')

console.log(chyb === 0 ? '\nVŠECHNO PROŠLO' : `\nSELHALO: ${chyb}`)
process.exit(chyb === 0 ? 0 : 1)
