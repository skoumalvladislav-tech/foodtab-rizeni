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
  STAVY_SCHVALENE, PROC_NESMI_OBNOVIT, hlaskaPresunuUctu, hlaskaPripojeniBanky, popisLimitu,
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

// ---------------------------------------------------------------------
// Opravy po kontrole kroku 4 (schválení oklikou).
console.log('\n== Schválení oklikou: appka měří a hlásí stejně jako databáze ==')

// Schválené stavy v appce = v migraci (spoušť, schválení, obnova z archivu).
const poleSchvalenych = [...migrace.matchAll(/v_schvalene\s+constant text\[\] := array\[([^\]]*)\]/g)]
  .map((m) => [...m[1].matchAll(/'([^']*)'/g)].map((s) => s[1]).join('|'))
ok('STAVY_SCHVALENE = každé pole v_schvalene v migraci, pořadí i obsah',
  poleSchvalenych.length >= 4 && poleSchvalenych.every((p) => p === STAVY_SCHVALENE.join('|'))
  && STAVY_SCHVALENE.join('|') === SCHVALENE.join('|'),
  `${poleSchvalenych.length} polí: ${[...new Set(poleSchvalenych)].join(' ; ')}`)

// Obnova z archivu jen funkcí; přímé archivovano: false jen spolu se
// stavem mimo schválené (upomínka) — u schválené faktury by ji spoušť odmítla.
const obnovit = akce.match(/export async function obnovitFakturu\([\s\S]*?\n\}/)?.[0] ?? ''
ok('obnovitFakturu obnovuje přes rpc obnovit_fakturu_z_archivu, ne přímým zápisem',
  /\.rpc\('obnovit_fakturu_z_archivu', \{ p_tenant: p\.tenantId, p_faktura: id \}\)/.test(obnovit)
  && !/from\('faktury'\)/.test(obnovit) && !/archivovano/.test(obnovit))
const obnovy = zapisy.filter((z) => /\barchivovano:\s*false\b/.test(z.telo))
ok('přímé archivovano: false jen se stavem upomínky — nikdy u schválené faktury',
  obnovy.length > 0 && obnovy.every((z) => /\bstav:\s*'Upomínka - zkontrolovat'/.test(z.telo)),
  obnovy.map((z) => `${z.soubor}: ${z.telo.trim()}`).join(' ; ') || 'žádný')
const seznam = bezKomentaru(cist('app/[rozsah]/finance/faktury/seznam/page.tsx'))
ok('Seznam faktur: Obnovit je u schválené archivované zamčené bez práva na částku',
  /disabled=\{obnovitNejde\(f\)\}/.test(seznam)
  && /f\.is_archived && STAVY_SCHVALENE\.includes\(f\.status \?\? ''\) && !smiObnovit\.get\(f\.id\)/.test(seznam)
  && /smiSchvalitVice\(/.test(seznam))
ok('PROC_NESMI_OBNOVIT říká, proč a kdo', /obnovou se k úhradě vrací/.test(PROC_NESMI_OBNOVIT) && PROC_NESMI_OBNOVIT.includes(NAZEV_PRAVA_SCHVALOVAT))

// Limit u párování = CELÁ platba (jako app.sparovat_platbu_s_fakturou).
const navrhyPlatba = bezKomentaru(cist('app/[rozsah]/finance/platby/navrhy/page.tsx'))
ok('Návrhy: tlačítko se ptá na částku celé platby, ne návrhu',
  /return \{ castkaHaleru: p \? p\.castka_haleru : null, mena: p \? \(p\.mena \?\? ''\) : null, pobockaId: pobockaNavrhu\(n\) \}/.test(navrhyPlatba)
  && !/castkaHaleru: n\.castka_haleru/.test(navrhyPlatba))
const platby = bezKomentaru(cist('app/[rozsah]/finance/platby/page.tsx'))
ok('Platby: zrušení párování se ptá na částku celé platby, ne alokace',
  /castkaHaleru: t \? Math\.abs\(Number\(t\.castka_haleru\)\) : null/.test(platby)
  && /\.from\('transakce'\)\.select\('id, castka_haleru, mena, ucet_id'\)/.test(platby)
  && !/castkaHaleru: a\.castkaHaleru, mena/.test(platby))
ok('migrace: párování, rušení, návrh i odmítnutí měří celou platbu',
  /app\.smi_potvrdit_parovani\(p_tenant, v_t\.branch_id, abs\(v_t\.castka_haleru\)::bigint, app\.mena_nebo_czk\(v_t\.mena\)\)/.test(migrace)
  && (migrace.match(/app\.smi_potvrdit_parovani\(p_tenant, v_branch, v_platba, app\.mena_nebo_czk\(v_mena\)\)/g) ?? []).length === 2
  && /abs\(t\.castka_haleru\)::bigint, t\.mena into v_branch, v_parovani, v_castka, v_mena/.test(migrace))

// Přesun účtu: hláška databáze → věta pro člověka.
const presunPobocky = hlaskaPresunuUctu({ code: '42501', message: 'Kdo schvaluje platby jen na vybraných pobočkách, platební účty mezi pobočkami nepřesouvá — účet přesune majitel.' })
const presunPlatby = hlaskaPresunuUctu({ code: '42501', message: 'Účet už má platby — přesunem by se změnilo, které pobočce patří.' })
ok('hlaskaPresunuUctu: omezení na pobočky i účet s platbami mají vlastní větu',
  /jen na vybraných pobočkách/.test(presunPobocky ?? '') && /Účet už má platby/.test(presunPlatby ?? '') && presunPobocky !== presunPlatby,
  `${presunPobocky} / ${presunPlatby}`)
ok('hlaskaPresunuUctu: jiný kód, jiná hláška a nic → null',
  hlaskaPresunuUctu({ code: '23514', message: 'Účet už má platby' }) === null
  && hlaskaPresunuUctu({ code: '42501', message: 'new row violates row-level security policy' }) === null
  && hlaskaPresunuUctu(null) === null && hlaskaPresunuUctu(undefined) === null)
const spoustUctu = migrace.match(/create function app\.platebni_ucty_hlida_presun_schvalovani\(\)[\s\S]*?end \$\$;/)?.[0] ?? ''
ok('hlaskaPresunuUctu: obě věty, na které se ptá, databáze opravdu říká',
  /raise exception 'Kdo schvaluje platby jen na vybraných pobočkách/.test(spoustUctu) && /raise exception 'Účet už má platby/.test(spoustUctu))
const akcePlateb = bezKomentaru(cist('app/[rozsah]/finance/platby/akce.ts'))
{
  // Věta o schvalování musí přijít DŘÍV než obecná (hlaskaUpravyUctu by
  // řekla jen „Účet upravuje jen…“), a jen když hlaskaPresunuUctu něco vrátí.
  const odmitnuti = akcePlateb.match(/if \(error \|\| \(zmenene \?\? \[\]\)\.length !== 1\) \{[\s\S]*?\n {2}\}/)?.[0] ?? ''
  const iPresun = odmitnuti.indexOf('if (presunSchvalovani) zpetNaUcty(rozsah, presunSchvalovani, ucet.id)')
  const iObecna = odmitnuti.indexOf('zpetNaUcty(rozsah, hlaskaUpravyUctu(error), ucet.id)')
  ok('úprava účtu: odmítnutý přesun hlásí větou o schvalování',
    /const presunSchvalovani = hlaskaPresunuUctu\(error\)\n/.test(odmitnuti) && iPresun >= 0 && iObecna > iPresun,
    `přesun na ${iPresun}, obecná na ${iObecna}`)
}

// Přesun účtu s živým připojením banky (14a) a cíl připojení (14d).
ok('hlaskaPresunuUctu: věta o účtu s platbami říká i připojení banky, stejně jako databáze',
  /na něj míří připojení banky/.test(presunPlatby ?? '')
  && /raise exception 'Účet už má platby nebo na něj míří připojení banky/.test(spoustUctu)
  && /app\.schvalovani_ucet_ma_platby\(old\.tenant_id, old\.id\)\s+or app\.schvalovani_ucet_ma_zive_pripojeni\(old\.tenant_id, old\.id\) then/.test(spoustUctu),
  presunPlatby ?? '—')
const spoustCile = migrace.match(/create function app\.integrace_pripojeni_hlida_cil_schvalovani\(\)[\s\S]*?end \$\$;/)?.[0] ?? ''
const pripojeniPobocky = hlaskaPripojeniBanky({ code: '42501', message: 'Kdo schvaluje platby jen na vybraných pobočkách, banku k platebnímu účtu nepřipojuje, připojení nepřesměruje, nevybírá v něm bankovní účet ani ho znovu nezapíná — banku připojí majitel.' })
ok('hlaskaPripojeniBanky: schvalovatel jen na pobočkách dostane vlastní větu, databáze ji opravdu říká',
  /jen na vybraných pobočkách/.test(pripojeniPobocky ?? '') && /nepřipojujete/.test(pripojeniPobocky ?? '')
  && /raise exception 'Kdo schvaluje platby jen na vybraných pobočkách, banku k platebnímu účtu nepřipojuje/.test(spoustCile),
  pripojeniPobocky ?? '—')
ok('hlaskaPripojeniBanky: jiný kód, jiná hláška a nic → null',
  hlaskaPripojeniBanky({ code: '23514', message: 'banku k platebnímu účtu nepřipojuje' }) === null
  && hlaskaPripojeniBanky({ code: '42501', message: 'Připojení banky nejde přesměrovat na jiný platební účet' }) === null
  && hlaskaPripojeniBanky(null) === null && hlaskaPripojeniBanky(undefined) === null)
{
  const banka = bezKomentaru(cist('app/[rozsah]/finance/integrace/banka/akce.ts'))
  const sVetou = banka.match(/hlaskaPripojeniBanky\((chybaPripojeni|error)\) \?\? hlaskaZalozeniPripojeni\(\1\)/g) ?? []
  ok('Integrace banky: všechna 4 založení připojení řeknou odmítnutí kvůli schvalování vlastní větou',
    sVetou.length === 4 && (banka.match(/hlaskaZalozeniPripojeni\((chybaPripojeni|error)\)/g) ?? []).length === 4,
    `${sVetou.length}`)

  // Bankovní strana připojení (14d, kontrola 1. 12.): účet se vybírá
  // jednou, z prázdného, a odmítnutí databáze se řekne větou.
  const se = banka.match(/export async function vybratUcetSaltEdge[\s\S]*?\n\}/)?.[0] ?? ''
  const iKontrola = se.indexOf('if (externiUcet.account_id) {')
  const iZapis = se.indexOf('.update({ externi_ucet: { ...externiUcet, account_id: accountId } })')
  ok('Salt Edge: vybraný účet se znovu nevybírá a odmítnutý zápis se řekne větou',
    iKontrola >= 0 && iZapis > iKontrola
    && /const \{ error \} = await supabase\s+\.from\('integrace_pripojeni'\)\s+\.update\(\{ externi_ucet: \{ \.\.\.externiUcet, account_id: accountId \} \}\)/.test(se)
    && /if \(error\) \{\s+redirect\([^\n]*hlaskaPripojeniBanky\(error\) \?\? 'Výběr účtu se nepodařilo uložit\.'/.test(se),
    `kontrola na ${iKontrola}, zápis na ${iZapis}`)
  const kb = banka.match(/export async function vybratUcetKb[\s\S]*?\n\}/)?.[0] ?? ''
  ok('KB: odmítnutý výběr účtu se řekne větou o schvalování',
    /if \(error\) redirect\(cestaBanky\(rozsah, \{ chyba: hlaskaPripojeniBanky\(error\) \?\? 'Výběr účtu se nepodařilo uložit\.' \}\)\)/.test(kb))
}
{
  // Webhook Salt Edge běží jako služba (spoušť ho nehlídá): spojení, které
  // už čte jiné neodpojené připojení firmy, nesmí přidělit čekajícímu.
  const webhook = bezKomentaru(cist('app/api/integrace/saltedge/webhook/route.ts'))
  const iZname = webhook.indexOf(".eq('externi_ucet->>connection_id', connectionId)")
  const iParovani = webhook.indexOf(".eq('stav', 'pripojuje_se')")
  ok('webhook Salt Edge: spojení, které už čte jiné neodpojené připojení firmy, nepřidělí čekajícímu',
    iZname >= 0 && iParovani > iZname
    && /\.eq\('tenant_id', tenantId\)\s+\.eq\('oblast', 'banka'\)\s+\.eq\('poskytovatel', 'saltedge'\)\s+\.eq\('externi_ucet->>connection_id', connectionId\)\s+\.is\('odpojeno_kdy', null\)/.test(webhook)
    && /if \(chybaZnamych\) return NextResponse\.json\(/.test(webhook)
    && /if \(\(znamaSpojeni \?\? \[\]\)\.length > 0\) \{\s+return NextResponse\.json\(\{ zpracovano: false/.test(webhook),
    `ověření na ${iZname}, párování na ${iParovani}`)
}
{
  // Návraty z banky zapisují pod přihlášeným (spoušť 14d je hlídá): zápis
  // bankovního účtu se čte a odmítnutí se řekne dřív, než appka ohlásí
  // „připojeno" nebo začne stahovat.
  const kb = bezKomentaru(cist('app/api/integrace/kb/vratit/route.ts'))
  const iZapisKb = kb.search(/const \{ error: chybaZapisu \} = await supabase\.from\('integrace_pripojeni'\)\.update\(\{\s+stav: vybrany \? 'pripojeno'/)
  const iChybaKb = kb.indexOf("if (chybaZapisu) return nahlasit(hlaskaPripojeniBanky(chybaZapisu) ?? 'Připojení se nepodařilo uložit")
  const iDalKb = Math.min(...[kb.indexOf('if (obsazeny) return cil('), kb.indexOf('await synchronizovatKbPripojeni(')].map((i) => (i < 0 ? Infinity : i)))
  ok('KB návrat: odmítnutý zápis bankovního účtu se řekne větou dřív, než appka ohlásí připojeno',
    iZapisKb >= 0 && iChybaKb > iZapisKb && iDalKb > iChybaKb && iDalKb !== Infinity,
    `zápis na ${iZapisKb}, kontrola na ${iChybaKb}, pokračování na ${iDalKb}`)
  const eb = bezKomentaru(cist('app/api/integrace/enablebanking/vratit/route.ts'))
  const iZapisEb = eb.search(/const \{ error: chybaZapisu \} = await supabase\s+\.from\('integrace_pripojeni'\)\s+\.update\(\{\s+stav: 'pripojeno',/)
  const iChybaEb = eb.search(/if \(chybaZapisu\) \{\s+const duvod = hlaskaPripojeniBanky\(chybaZapisu\) \?\? 'Připojení se nepodařilo uložit[^']*'\s+await supabase\s+\.from\('integrace_pripojeni'\)\s+\.update\(\{ stav: 'chyba', posledni_chyba: duvod,[^\n]*\s+\.eq\('id', pripojeni\.id\)\s+return cil\(\{ chyba: duvod \}\)/)
  const iDalEb = eb.indexOf("from('bankovni_zustatky')")
  ok('Enable Banking návrat: odmítnutý zápis bankovního účtu se řekne větou a připojení skončí chybou dřív, než se zapíše zůstatek',
    iZapisEb >= 0 && iChybaEb > iZapisEb && iDalEb > iChybaEb,
    `zápis na ${iZapisEb}, kontrola na ${iChybaEb}, zůstatek na ${iDalEb}`)
}

// Formulář limitu: předvyplní platné, prázdné pole jen s „Bez limitu“.
const formLimitu = bezKomentaru(cist('app/[rozsah]/nastaveni/limit-schvalovani.tsx'))
ok('formulář limitu: předvyplní platný limit a pobočky, u člověka i ze zařazení',
  /const platne = radek \?\? \(kam === 'zamestnanec' \? zeZarazeni \?\? null : null\)/.test(formLimitu)
  && /defaultValue=\{limitDoPole\(platne\?\.limit_haleru \?\? null\)\}/.test(formLimitu)
  && /name="jen_pobocky" value="ano" defaultChecked=\{platne\?\.jen_pobocky \?\? false\}/.test(formLimitu)
  && /defaultChecked=\{platne\?\.pobocky\.includes\(b\.id\) \?\? false\}/.test(formLimitu)
  && !/defaultValue=\{limitDoPole\(radek/.test(formLimitu))
ok('formulář limitu: zaškrtávátko Bez limitu, zaškrtnuté jen když žádný limit neplatí',
  /name="bez_limitu" value="ano" defaultChecked=\{bezLimitu\}/.test(formLimitu)
  && /const bezLimitu = \(platne\?\.limit_haleru \?\? null\) === null/.test(formLimitu))
ok('akce limitu: prázdná částka bez zaškrtnutého Bez limitu se neuloží',
  /if \(text === '' && formData\.get\('bez_limitu'\) !== 'ano'\) chyba\(/.test(akceLimitu)
  && akceLimitu.indexOf("formData.get('bez_limitu')") < akceLimitu.indexOf('nastavit_schvalovaci_limit'))

// Role: limit vlastního zařazení mění jen majitel (databáze to jinak odmítne).
const role = bezKomentaru(cist('app/[rozsah]/nastaveni/role/page.tsx'))
ok('Role: formulář limitu u vlastního zařazení jen majiteli, jinak popis',
  /limity && moje\.has\(PRAVO_SCHVALOVAT\) && \(ctx\.jeMajitel \|\| ctx\.zarazeni\?\.id !== r\.id\) \? \(\s*<LimitSchvalovani/.test(role)
  && /limity && moje\.has\(PRAVO_SCHVALOVAT\) && !ctx\.jeMajitel && ctx\.zarazeni\?\.id === r\.id \? \(/.test(role)
  && (role.match(/<LimitSchvalovani/g) ?? []).length === 1)
ok('popisLimitu: bez řádku, s limitem a jen na pobočkách',
  popisLimitu(null, []) === 'bez limitu, všechny pobočky'
  && popisLimitu({ limit_haleru: 500000, jen_pobocky: true, pobocky: ['b1'] }, [{ id: 'b1', name: 'Perla' }]) === 'do 5000 Kč, jen Perla'
  && popisLimitu({ limit_haleru: null, jen_pobocky: false, pobocky: [] }, []) === 'bez limitu, všechny pobočky',
  popisLimitu({ limit_haleru: 500000, jen_pobocky: true, pobocky: ['b1'] }, [{ id: 'b1', name: 'Perla' }]))

// Schválení: každá hodnota akce a „podle“ z databáze má popis.
const schvaleni = bezKomentaru(cist('app/[rozsah]/finance/schvaleni/page.tsx'))
const hodnoty = (jmeno) => [...(migrace.match(new RegExp(`constraint ${jmeno} check \\((?:akce|podle) in \\(([^)]*)\\)`))?.[1] ?? '').matchAll(/'([^']*)'/g)].map((m) => m[1])
const akceDb = hodnoty('schvalovaci_zaznamy_akce')
const podleDb = hodnoty('schvalovaci_zaznamy_podle')
const blokAkci = schvaleni.match(/const AKCE: Record<string, string> = \{([\s\S]*?)\n\}/)?.[1] ?? ''
ok('Schválení: každá akce z databáze má popis, i faktura_obnovena',
  akceDb.length >= 8 && akceDb.includes('faktura_obnovena') && akceDb.every((a) => new RegExp(`\\n  ${a}: '`).test(blokAkci)),
  akceDb.filter((a) => !new RegExp(`\\n  ${a}: '`).test(blokAkci)).join(', ') || `${akceDb.length} akcí`)
const telo = schvaleni.match(/function podle\(z: Zaznam\): string \{([\s\S]*?)\n\}/)?.[1] ?? ''
ok('Schválení: každé „podle“ z databáze má popis, výpis z banky jinak než bez práva',
  podleDb.includes('vypis_banky') && podleDb.filter((p) => p !== 'bez_prava').every((p) => telo.includes(`z.podle === '${p}'`))
  && /z\.podle === 'vypis_banky'\) return 'automaticky — platba z banky/.test(telo),
  podleDb.join(', '))

console.log(chyb === 0 ? '\nVŠECHNO PROŠLO' : `\nSELHALO: ${chyb}`)
process.exit(chyb === 0 ? 0 : 1)
