#!/usr/bin/env node
/**
 * Bankovní strana připojení — co z ní zapisuje server (Finance Fáze 0,
 * krok 4, migrace 20261122100000, oddíly 14d a 14e; kontrola 2. 12.):
 * lib/banka/strana-pripojeni.ts a cesty appky, které ho volají.
 *
 * Pusť `node scripts/finance-banka-strana.test.mjs`.
 *
 * Nejcennější kontroly:
 *   1. Webhook Salt Edge spojení, které nezná žádné připojení, nepřidělí
 *      nikomu — ani jedinému čekajícímu připojení firmy (nálezy 0, 1, 3:
 *      přepsaný poskytovatel, přímé odpojení, přepnutí čekajícího
 *      připojení majitele na chybu). Spojení „zná" i odpojené připojení
 *      a připojení jiného poskytovatele.
 *   2. Zápis souhlasu jako služba nikdy nezmění vybraný bankovní účet ani
 *      spojení, firmu bere z databáze pod přihlášeným, ne od volajícího.
 *   3. Výběr účtu jde jen funkcí vybrat_bankovni_ucet; KB, Enable Banking
 *      i stránka Banka přímým zápisem účet nevybírají (nález 2).
 *
 * Databázovou stranu (spoušť, funkce výběru, obdoba ucetKbJinde) zkouší
 * supabase/tests/krok114_scenar.sql, oddíl 12h.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const {
  KLICE_UCTU_BANKY, hodnotaKlice, zapsatSouhlasBanky, vybratBankovniUcet, hlaskaVyberuUctu, zpracovatCallbackSaltEdge,
} = await import('../lib/banka/strana-pripojeni.ts')

let chyb = 0
/** Kontrola s pevným jménem; výjimka v ní je selhání TÉTO kontroly, ne konec běhu. */
const okAsync = async (popis, fn) => {
  let vysledek = false
  let duvod = ''
  let namereno = ''
  try {
    const r = await fn()
    vysledek = Boolean(r?.ok)
    namereno = r?.namereno ?? ''
  } catch (e) {
    duvod = ` — výjimka: ${e?.message ?? e}`
  }
  if (!vysledek) chyb++
  console.log(`  ${vysledek ? 'OK   ' : 'CHYBA'} ${popis}${namereno ? ` — naměřeno: ${namereno}` : ''}${duvod}`)
}
const ok = (popis, podminka, namereno = '') => {
  let vysledek = false
  let duvod = ''
  try {
    vysledek = Boolean(typeof podminka === 'function' ? podminka() : podminka)
  } catch (e) {
    duvod = ` — výjimka: ${e?.message ?? e}`
  }
  if (!vysledek) chyb++
  console.log(`  ${vysledek ? 'OK   ' : 'CHYBA'} ${popis}${namereno ? ` — naměřeno: ${namereno}` : ''}${duvod}`)
}

const cist = (soubor) => readFileSync(soubor, 'utf8').split('\r\n').join('\n')
const bezKomentaru = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

const FIRMA = '11111111-1111-4111-8111-111111111111'
const JINA_FIRMA = '22222222-2222-4222-8222-222222222222'
const BARA = '33333333-3333-4333-8333-333333333333'
const C_FIRMA = 'aaaaaaaa-0000-4000-8000-000000000001'
const C_BARA = 'aaaaaaaa-0000-4000-8000-000000000002'
const C_MAJ = 'aaaaaaaa-0000-4000-8000-000000000003'

/*
  Falešná tabulka integrace_pripojeni pro klienta služby: filtry eq/is
  (i `externi_ucet->>klic`) se opravdu použijí na řádky a každý zápis se
  zaznamená — kontrola se ptá, CO by služba zapsala a KAM.
*/
function hodnotaSloupce(radek, sloupec) {
  const m = sloupec.match(/^(\w+)->>(\w+)$/)
  if (m) {
    const v = radek[m[1]]?.[m[2]]
    return v === undefined || v === null ? null : String(v)
  }
  return radek[sloupec] ?? null
}
function falesnaSluzba(radky, { chybaCteni = null, chybaZapisu = null } = {}) {
  const tabulka = radky.map((r) => structuredClone(r))
  const zapisy = []
  const cteni = []
  const dotaz = (zaznam, provest) => {
    const q = {
      eq(s, h) { zaznam.filtry.push(['eq', s, h]); return q },
      is(s, h) { zaznam.filtry.push(['is', s, h]); return q },
      select(s) { zaznam.vratit = s; return q },
      maybeSingle() { return Promise.resolve(provest()).then((o) => ({ data: o.data?.[0] ?? null, error: o.error })) },
      then(res, rej) { return Promise.resolve(provest()).then(res, rej) },
    }
    return q
  }
  const vyhovuje = (r, filtry) => filtry.every(([op, s, h]) => (op === 'eq' ? hodnotaSloupce(r, s) === h : hodnotaSloupce(r, s) === null))
  return {
    tabulka, zapisy, cteni,
    from(jmeno) {
      if (jmeno !== 'integrace_pripojeni') throw new Error(`jiná tabulka: ${jmeno}`)
      return {
        select(sloupce) {
          const z = { sloupce, filtry: [] }
          cteni.push(z)
          return dotaz(z, () => (chybaCteni ? { data: null, error: chybaCteni } : { data: tabulka.filter((r) => vyhovuje(r, z.filtry)).map((r) => structuredClone(r)), error: null }))
        },
        update(zmena) {
          const z = { zmena, filtry: [], vratit: null }
          zapisy.push(z)
          return dotaz(z, () => {
            if (chybaZapisu) return { data: null, error: chybaZapisu }
            const zasazene = tabulka.filter((r) => vyhovuje(r, z.filtry))
            for (const r of zasazene) Object.assign(r, structuredClone(zmena))
            return { data: z.vratit ? zasazene.map((r) => ({ id: r.id })) : null, error: null }
          })
        },
      }
    },
  }
}
function falesnyPrihlaseny(odpovedi) {
  const volani = []
  return {
    volani,
    rpc(funkce, parametry) {
      volani.push({ funkce, parametry })
      const o = odpovedi[funkce]
      if (!o) return Promise.resolve({ data: null, error: { code: '42883', message: `funkce ${funkce} neexistuje` } })
      return Promise.resolve(typeof o === 'function' ? o(parametry) : o)
    },
  }
}

// Firemní Salt Edge, odpojené přímým zápisem (nález 1/3), a čekající
// připojení účtu pobočky, které si založila Bára.
const firmaOdpojena = { id: C_FIRMA, tenant_id: FIRMA, oblast: 'banka', poskytovatel: 'saltedge', stav: 'odpojeno', odpojeno_kdy: '2026-12-02T08:00:00Z', externi_ucet: { connection_id: 'SE-FIRMA', account_id: 'UCET-FIRMY' } }
const baryCeka = { id: C_BARA, tenant_id: FIRMA, oblast: 'banka', poskytovatel: 'saltedge', stav: 'pripojuje_se', odpojeno_kdy: null, externi_ucet: { provider_code: 'k' } }
const baryNedotcena = (s) => JSON.stringify(s.tabulka.find((r) => r.id === C_BARA)) === JSON.stringify(baryCeka)

// ---------------------------------------------------------------------
console.log('\n== Webhook Salt Edge: spojení se čekajícím nepřiděluje ==')

await okAsync('webhook: spojení odpojeného firemního připojení nepřidělí čekajícímu připojení pobočky a nic nezapíše — nález 1/3', async () => {
  const s = falesnaSluzba([firmaOdpojena, baryCeka])
  const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-FIRMA', customer_id: FIRMA, stage: 'finish', consent_id: 'S' })
  return { ok: v.zpracovano === false && s.zapisy.length === 0 && baryNedotcena(s), namereno: `${JSON.stringify(v)}, zápisů ${s.zapisy.length}` }
})
await okAsync('webhook: spojení připojení s přepsaným poskytovatelem nepřidělí čekajícímu a nic nezapíše — nález 0', async () => {
  const prepsane = { ...firmaOdpojena, poskytovatel: 'kb_adaa', stav: 'pripojeno', odpojeno_kdy: null }
  const s = falesnaSluzba([prepsane, baryCeka])
  const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-FIRMA', customer_id: FIRMA, stage: 'finish' })
  return { ok: v.zpracovano === false && s.zapisy.length === 0 && baryNedotcena(s), namereno: `${JSON.stringify(v)}, zápisů ${s.zapisy.length}` }
})
await okAsync('webhook: neznámé spojení nepřidělí ani jedinému čekajícímu připojení firmy — otázka 169', async () => {
  const s = falesnaSluzba([baryCeka])
  const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-NOVE', customer_id: FIRMA, stage: 'finish', consent_id: 'S2' })
  return { ok: v.zpracovano === false && s.zapisy.length === 0 && baryNedotcena(s), namereno: `${JSON.stringify(v)}, zápisů ${s.zapisy.length}` }
})
await okAsync('webhook: chybový callback k neznámému spojení nepřepne čekající připojení majitele na chybu — nález 0', async () => {
  const majCeka = { ...baryCeka, id: C_MAJ }
  const s = falesnaSluzba([majCeka, baryCeka])
  const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-NOVE', customer_id: FIRMA, error_class: 'X', error_message: 'chyba' })
  return { ok: v.zpracovano === false && s.zapisy.length === 0, namereno: `zápisů ${s.zapisy.length}` }
})
await okAsync('webhook: spojení hledá napříč poskytovateli i stavy — jen firma, banka a connection_id', async () => {
  const s = falesnaSluzba([])
  await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-X', customer_id: FIRMA, stage: 'finish' })
  const f = JSON.stringify(s.cteni[0]?.filtry ?? [])
  return {
    ok: s.cteni.length === 1
      && f === JSON.stringify([['eq', 'tenant_id', FIRMA], ['eq', 'oblast', 'banka'], ['eq', 'externi_ucet->>connection_id', 'SE-X']]),
    namereno: f,
  }
})
await okAsync('webhook: známé živé připojení Salt Edge obnoví — konec = připojeno, chyba = chyba, jen ten řádek té firmy, bankovní stranu nemění', async () => {
  const zive = { ...firmaOdpojena, stav: 'chyba', odpojeno_kdy: null }
  const s = falesnaSluzba([zive, baryCeka])
  const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-FIRMA', customer_id: FIRMA, stage: 'finish', consent_id: 'JINY' })
  const z = s.zapisy[0]
  const s2 = falesnaSluzba([{ ...zive, stav: 'pripojeno' }])
  const v2 = await zpracovatCallbackSaltEdge(s2, { connection_id: 'SE-FIRMA', customer_id: FIRMA, error_class: 'InvalidCredentials' })
  return {
    ok: v.zpracovano === true && s.zapisy.length === 1 && z.zmena.stav === 'pripojeno' && !('externi_ucet' in z.zmena)
      && JSON.stringify(z.filtry) === JSON.stringify([['eq', 'id', C_FIRMA], ['eq', 'tenant_id', FIRMA], ['is', 'odpojeno_kdy', null]])
      && baryNedotcena(s)
      && v2.zpracovano === true && s2.tabulka[0].stav === 'chyba' && s2.tabulka[0].posledni_chyba === 'InvalidCredentials',
    namereno: `${JSON.stringify(z?.zmena ?? null)} / ${s2.tabulka[0].stav}`,
  }
})
await okAsync('webhook: připojení odpojené časem (stav chyba, odpojeno_kdy vyplněné) neobnoví a nic nezapíše', async () => {
  const s = falesnaSluzba([{ ...firmaOdpojena, stav: 'chyba' }])
  const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-FIRMA', customer_id: FIRMA, stage: 'finish' })
  return { ok: v.zpracovano === false && s.zapisy.length === 0, namereno: `zápisů ${s.zapisy.length}` }
})
await okAsync('webhook: spojení, které znají dvě připojení, nemění nic; porucha čtení = 503; bez ids nebo s cizím customer_id nic', async () => {
  const zive = { ...firmaOdpojena, stav: 'pripojeno', odpojeno_kdy: null }
  const s = falesnaSluzba([zive, { ...zive, id: C_MAJ }])
  const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-FIRMA', customer_id: FIRMA, stage: 'finish' })
  const s2 = falesnaSluzba([zive], { chybaCteni: { message: 'x' } })
  const v2 = await zpracovatCallbackSaltEdge(s2, { connection_id: 'SE-FIRMA', customer_id: FIRMA, stage: 'finish' })
  const s3 = falesnaSluzba([zive])
  const v3 = await zpracovatCallbackSaltEdge(s3, { customer_id: FIRMA, stage: 'finish' })
  const v4 = await zpracovatCallbackSaltEdge(s3, { connection_id: 'SE-FIRMA', customer_id: 'neni-uuid', stage: 'finish' })
  return {
    ok: v.zpracovano === false && s.zapisy.length === 0 && v2.status === 503 && s2.zapisy.length === 0
      && v3.zpracovano === false && v4.zpracovano === false && s3.zapisy.length === 0 && s3.cteni.length === 0,
    namereno: `${JSON.stringify(v)} / ${JSON.stringify(v2)}`,
  }
})

// ---------------------------------------------------------------------
console.log('\n== Zápis souhlasu jako služba ==')

const kbCeka = { id: C_BARA, tenant_id: FIRMA, oblast: 'banka', poskytovatel: 'kb_adaa', stav: 'pripojuje_se', odpojeno_kdy: null, externi_ucet: { pokus: 'p1' } }
const zapisKb = (externi) => ({ externiUcet: externi, stav: 'vyzaduje_pozornost', posledniChyba: 'Vyberte', posledniTestKdy: '2026-12-02T09:00:00Z' })
const pravo = (firma = FIRMA) => falesnyPrihlaseny({ integrace_overit_spravu: { data: firma, error: null } })

await okAsync('souhlas: uloží seznam účtů a kdo souhlas dal — jen řádek firmy, kterou vrátila databáze pod přihlášeným, bez vybraného účtu', async () => {
  const p = pravo()
  const s = falesnaSluzba([kbCeka, { ...kbCeka, tenant_id: JINA_FIRMA }])
  const v = await zapsatSouhlasBanky(p, s, C_BARA, BARA, zapisKb({ pokus: 'p1', ucty: [{ account_id: 'A' }, { account_id: 'FIRMA' }], account_id: undefined }))
  const z = s.zapisy[0]
  return {
    ok: v.stav === 'ok' && v.tenantId === FIRMA
      && p.volani.length === 1 && p.volani[0].funkce === 'integrace_overit_spravu' && p.volani[0].parametry.p_pripojeni === C_BARA
      && JSON.stringify(s.cteni[0].filtry) === JSON.stringify([['eq', 'id', C_BARA], ['eq', 'tenant_id', FIRMA]])
      && JSON.stringify(z.filtry) === JSON.stringify([['eq', 'id', C_BARA], ['eq', 'tenant_id', FIRMA], ['is', 'odpojeno_kdy', null]])
      && z.zmena.externi_ucet.souhlas_dal === BARA && hodnotaKlice(z.zmena.externi_ucet, 'account_id') === null
      && z.zmena.stav === 'vyzaduje_pozornost' && s.tabulka[1].externi_ucet.ucty === undefined,
    namereno: `${JSON.stringify(v)} / ${JSON.stringify(z?.zmena?.externi_ucet ?? null)}`,
  }
})
await okAsync('souhlas: návrat z banky, který by vybral bankovní účet nebo změnil spojení, neuloží nic — vybírá jen výběr účtu', async () => {
  const s = falesnaSluzba([kbCeka])
  const v = await zapsatSouhlasBanky(pravo(), s, C_BARA, BARA, zapisKb({ pokus: 'p1', account_id: 'FIRMA' }))
  const s2 = falesnaSluzba([kbCeka])
  const v2 = await zapsatSouhlasBanky(pravo(), s2, C_BARA, BARA, zapisKb({ pokus: 'p1', account_uid: 'EB-FIRMA' }))
  const s3 = falesnaSluzba([{ ...kbCeka, poskytovatel: 'saltedge', externi_ucet: { connection_id: 'SE-1' } }])
  const v3 = await zapsatSouhlasBanky(pravo(), s3, C_BARA, BARA, zapisKb({ connection_id: 'SE-FIRMA' }))
  const s4 = falesnaSluzba([{ ...kbCeka, externi_ucet: { account_id: 'A' } }])
  const v4 = await zapsatSouhlasBanky(pravo(), s4, C_BARA, BARA, zapisKb({ account_id: undefined, ucty: [] }))
  return {
    ok: v.stav === 'chyba' && v2.stav === 'chyba' && v3.stav === 'chyba' && v4.stav === 'chyba'
      && s.zapisy.length + s2.zapisy.length + s3.zapisy.length + s4.zapisy.length === 0,
    namereno: `${v.stav} / ${v2.stav} / ${v3.stav} / ${v4.stav}`,
  }
})
await okAsync('souhlas: obnova se stejným účtem a spojením projde (klíče beze změny, i s mezerami)', async () => {
  const s = falesnaSluzba([{ ...kbCeka, stav: 'pripojeno', externi_ucet: { account_id: 'A', souhlas_dal: 'x' } }])
  const v = await zapsatSouhlasBanky(pravo(), s, C_BARA, BARA, { ...zapisKb({ account_id: ' A ', ucty: [{ account_id: 'A' }] }), stav: 'pripojeno', posledniChyba: null })
  return { ok: v.stav === 'ok' && s.tabulka[0].externi_ucet.souhlas_dal === BARA, namereno: v.stav }
})
await okAsync('souhlas: bez práva, s divnou odpovědí, bez klíče služby, u odpojeného, jiné oblasti nebo když se nic nezmění — neuloží nic', async () => {
  const s = falesnaSluzba([kbCeka])
  const bez = falesnyPrihlaseny({ integrace_overit_spravu: { data: null, error: { code: '42501', message: 'x' } } })
  const v1 = await zapsatSouhlasBanky(bez, s, C_BARA, BARA, zapisKb({}))
  const v2 = await zapsatSouhlasBanky(pravo('neni-uuid'), s, C_BARA, BARA, zapisKb({}))
  const v3 = await zapsatSouhlasBanky(pravo(), null, C_BARA, BARA, zapisKb({}))
  const v4 = await zapsatSouhlasBanky(pravo(), s, 'neni-uuid', BARA, zapisKb({}))
  const v5 = await zapsatSouhlasBanky(pravo(), s, C_BARA, 'neni-uuid', zapisKb({}))
  const so = falesnaSluzba([{ ...kbCeka, stav: 'odpojeno', odpojeno_kdy: '2026-12-01T00:00:00Z' }])
  const v6 = await zapsatSouhlasBanky(pravo(), so, C_BARA, BARA, zapisKb({}))
  const sp = falesnaSluzba([{ ...kbCeka, oblast: 'pokladna' }])
  const v7 = await zapsatSouhlasBanky(pravo(), sp, C_BARA, BARA, zapisKb({}))
  const sj = falesnaSluzba([{ ...kbCeka, tenant_id: JINA_FIRMA }])
  const v8 = await zapsatSouhlasBanky(pravo(), sj, C_BARA, BARA, zapisKb({}))
  const sz = falesnaSluzba([kbCeka], { chybaZapisu: { message: 'x' } })
  const v9 = await zapsatSouhlasBanky(pravo(), sz, C_BARA, BARA, zapisKb({}))
  const vse = [v1, v2, v3, v4, v5, v6, v7, v8, v9]
  return {
    ok: vse.every((v) => v.stav === 'chyba') && s.zapisy.length + so.zapisy.length + sp.zapisy.length + sj.zapisy.length === 0 && s.cteni.length === 0,
    namereno: vse.map((v) => v.stav).join(','),
  }
})
ok('souhlas: klíče účtu v appce = klíče spojení a účtu ve spoušti 14d',
  (() => {
    const mig = cist('supabase/migrations/20261122100000_pravo_schvalovat_platby.sql')
    const spoust = mig.match(/create function app\.integrace_pripojeni_hlida_cil_schvalovani\(\)[\s\S]*?end \$\$;/)?.[0] ?? ''
    const pole = [...spoust.matchAll(/foreach v_klic in array array\[([^\]]*)\]/g)].map((m) => [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]))
    return JSON.stringify([...KLICE_UCTU_BANKY]) === JSON.stringify([...(pole[0] ?? []), ...(pole[1] ?? [])])
  })(),
  [...KLICE_UCTU_BANKY].join(','))

// ---------------------------------------------------------------------
console.log('\n== Výběr účtu funkcí vybrat_bankovni_ucet ==')

await okAsync('výběr: volá vybrat_bankovni_ucet s firmou, připojením a účtem; „pripojeno" = hotovo', async () => {
  const p = falesnyPrihlaseny({ vybrat_bankovni_ucet: { data: 'pripojeno', error: null } })
  const v = await vybratBankovniUcet(p, FIRMA, C_BARA, 'A')
  return {
    ok: v.stav === 'ok' && JSON.stringify(p.volani) === JSON.stringify([{ funkce: 'vybrat_bankovni_ucet', parametry: { p_tenant: FIRMA, p_pripojeni: C_BARA, p_ucet: 'A' } }]),
    namereno: JSON.stringify(p.volani),
  }
})
await okAsync('výběr: odmítnutí se řekne větou — jen pobočky vlastní větou, věty databáze dál, systémové hlášky ne; jiná odpověď = chyba', async () => {
  const jenPobocky = { code: '42501', message: 'Kdo schvaluje platby jen na vybraných pobočkách, banku k platebnímu účtu nepřipojuje, …' }
  const cizi = { code: '42501', message: 'Bankovní účet vybere ten, kdo připojení sám potvrdil v bance, … — souhlas v bance tu dal někdo jiný.' }
  const obsazeny = { code: '23505', message: 'Tenhle bankovní účet už čte jiné živé připojení firmy — …' }
  const system = { code: '42501', message: 'permission denied for function vybrat_bankovni_ucet' }
  const index = { code: '23505', message: 'duplicate key value violates unique constraint "x"' }
  const p = falesnyPrihlaseny({ vybrat_bankovni_ucet: { data: null, error: cizi } })
  const v = await vybratBankovniUcet(p, FIRMA, C_BARA, 'A')
  const p2 = falesnyPrihlaseny({ vybrat_bankovni_ucet: { data: 'neco', error: null } })
  const v2 = await vybratBankovniUcet(p2, FIRMA, C_BARA, 'A')
  return {
    ok: /nepřipojujete/.test(hlaskaVyberuUctu(jenPobocky)) && hlaskaVyberuUctu(cizi) === cizi.message
      && hlaskaVyberuUctu(obsazeny) === obsazeny.message
      && hlaskaVyberuUctu(system) === 'Výběr účtu se nepodařilo uložit.' && hlaskaVyberuUctu(index) === 'Výběr účtu se nepodařilo uložit.'
      && hlaskaVyberuUctu(null) === 'Výběr účtu se nepodařilo uložit.'
      && v.stav === 'chyba' && v.duvod === cizi.message && v2.stav === 'chyba',
    namereno: `${v.stav} / ${v2.stav}`,
  }
})

// ---------------------------------------------------------------------
console.log('\n== Cesty appky ==')

const akce = bezKomentaru(cist('app/[rozsah]/finance/integrace/banka/akce.ts'))
const funkce = (jmeno) => akce.match(new RegExp(`export async function ${jmeno}[\\s\\S]*?\\n\\}`))?.[0] ?? ''
{
  const kb = funkce('vybratUcetKb')
  const iVyber = kb.indexOf('const vyber = await vybratBankovniUcet(supabase, tenantId, pripojeni.id as string, vybrany.account_id)')
  const iChyba = kb.indexOf("if (vyber.stav === 'chyba') redirect(cestaBanky(rozsah, { chyba: vyber.duvod }))")
  const iSync = kb.indexOf('await synchronizovatKbPripojeni(')
  ok('stránka Banka, KB: účet vybírá funkce, nic nezapisuje přímo; odmítnutí se řekne větou dřív, než se stahuje — nález 2',
    iVyber > 0 && iChyba > iVyber && iSync > iChyba && !/\.update\(/.test(kb),
    `výběr na ${iVyber}, kontrola na ${iChyba}, stažení na ${iSync}`)
}
{
  const se = funkce('vybratUcetSaltEdge')
  const iPravo = se.indexOf('if (!(await smiUdelitSchvalovani(supabase, tenantId))) {')
  const iSeznam = se.indexOf('const seznam = await nactiUctySaltEdge(connectionId)')
  const iVSeznamu = se.indexOf('if (!seznam.ucty.some((u) => u.providerAccountId === accountId)) {')
  const iJednou = se.indexOf('if (externiUcet.account_id) {')
  const iZapis = se.indexOf('.update({ externi_ucet: { ...externiUcet, account_id: accountId } })')
  ok('stránka Banka, Salt Edge: účet vybere jen kdo smí udělovat schvalování, jednou, jen ze seznamu Salt Edge — otázka 170',
    iPravo > 0 && iJednou > iPravo && iSeznam > iJednou && iVSeznamu > iSeznam && iZapis > iVSeznamu
    && /if \(error\) \{\s+redirect\([^\n]*hlaskaVyberuUctu\(error\)/.test(se),
    `právo ${iPravo}, jednou ${iJednou}, seznam ${iSeznam}/${iVSeznamu}, zápis ${iZapis}`)
}
{
  const zahajit = funkce('zahajitPripojeniSaltEdgeAkce')
  const iNabidka = zahajit.indexOf("if (!REGISTR_BANK.najit('saltedge')?.nabizetPripojeni()) {")
  const iZalozeni = zahajit.indexOf('.insert({')
  ok('stránka Banka: nové připojení Salt Edge se nezaloží, dokud ho registr nenabízí — otázka 169',
    iNabidka > 0 && iZalozeni > iNabidka, `nabídka ${iNabidka}, založení ${iZalozeni}`)
}
{
  const kb = bezKomentaru(cist('app/api/integrace/kb/vratit/route.ts'))
  const iZapis = kb.indexOf('const zapis = await zapsatSouhlasBanky(supabase, klientUlohy() as unknown as KlientSluzby | null, pripojeni.id as string, prihlaseni.user.id, {')
  const iZapisChyba = kb.indexOf("if (zapis.stav === 'chyba') return nahlasit(zapis.duvod)")
  const iVyber = kb.indexOf('const vyber = await vybratBankovniUcet(supabase, zapis.tenantId, pripojeni.id as string, jediny.account_id)')
  const iVyberChyba = kb.indexOf("if (vyber.stav === 'chyba') return cil({ chyba: vyber.duvod })")
  const iSync = kb.indexOf('await synchronizovatKbPripojeni(')
  ok('KB návrat: souhlas uloží služba, účet vybere funkce, obojí se čte dřív, než appka ohlásí připojeno; přímo do připojení nezapisuje bankovní stranu',
    iZapis > 0 && iZapisChyba > iZapis && iVyber > iZapisChyba && iVyberChyba > iVyber && iSync > iVyberChyba
    && !/update\(\{[^}]*externi_ucet/.test(kb) && !/account_id: vybrany/.test(kb),
    `zápis ${iZapis}/${iZapisChyba}, výběr ${iVyber}/${iVyberChyba}, stažení ${iSync}`)
}
{
  const eb = bezKomentaru(cist('app/api/integrace/enablebanking/vratit/route.ts'))
  const iZapis = eb.indexOf('const zapis = await zapsatSouhlasBanky(supabase, klientUlohy() as unknown as KlientSluzby | null, pripojeni.id as string, prihlaseni.user.id, {')
  const iZapisChyba = eb.indexOf("if (zapis.stav === 'chyba') duvod = zapis.duvod")
  const iVyber = eb.indexOf('const vyber = await vybratBankovniUcet(supabase, tenantId, pripojeni.id as string, ucet.providerAccountId)')
  const iVyberChyba = eb.indexOf("if (vyber.stav === 'chyba') duvod = vyber.duvod")
  const iChyba = eb.search(/if \(duvod \|\| !ucet\) \{[\s\S]*?\.update\(\{ stav: 'chyba', posledni_chyba: chyba,[\s\S]*?return cil\(\{ chyba \}\)/)
  const iZustatek = eb.indexOf("from('bankovni_zustatky')")
  ok('Enable Banking návrat: souhlas uloží služba, účet vybere funkce a odmítnutí skončí chybou dřív, než se zapíše zůstatek; prázdný seznam účtů nespadne',
    iZapis > 0 && iZapisChyba > iZapis && iVyber > iZapisChyba && iVyberChyba > iVyber && iChyba > iVyberChyba && iZustatek > iChyba
    && /let duvod: string \| null = ucet \? null : 'Enable Banking nevrátil žádný účet/.test(eb)
    && !/update\(\{[^}]*externi_ucet/.test(eb) && !/account_uid: ucet/.test(eb),
    `zápis ${iZapis}/${iZapisChyba}, výběr ${iVyber}/${iVyberChyba}, chyba ${iChyba}, zůstatek ${iZustatek}`)
}
{
  const webhook = bezKomentaru(cist('app/api/integrace/saltedge/webhook/route.ts'))
  ok('webhook Salt Edge: zpracuje jen zpracovatCallbackSaltEdge až po ověřeném podpisu, sám do připojení nezapisuje',
    webhook.indexOf('const vysledek = await zpracovatCallbackSaltEdge(supabase as unknown as KlientSluzby, telo?.data)')
      > webhook.indexOf('if (!podpis || !overitPodpisWebhookuSaltEdge(callbackUrl, syroveTelo, podpis, verejnyKlic)) {')
    && webhook.indexOf('if (!podpis || !overitPodpisWebhookuSaltEdge(') > 0
    && !/\.from\(/.test(webhook) && !/pripojuje_se/.test(webhook))
}
{
  // souhlas_dal zapisuje jen zápis souhlasu (služba) — nikde jinde
  // v appce se nenastavuje ani nekopíruje z prohlížeče.
  const soubory = []
  const projit = (adr) => {
    for (const j of readdirSync(adr)) {
      const cesta = join(adr, j)
      if (statSync(cesta).isDirectory()) projit(cesta)
      else if (/\.(ts|tsx)$/.test(j)) soubory.push(cesta.split('\\').join('/'))
    }
  }
  projit('app')
  projit('lib')
  const kde = soubory.filter((f) => /souhlas_dal/.test(bezKomentaru(cist(f))))
  const vTypu = (bezKomentaru(cist('lib/kb-adaa.ts')).match(/souhlas_dal/g) ?? []).length
  ok('souhlas_dal zapisuje jen lib/banka/strana-pripojeni.ts — jinde v appce jen typ v lib/kb-adaa.ts',
    kde.join(',') === 'lib/banka/strana-pripojeni.ts,lib/kb-adaa.ts' && vTypu === 1
    && /\n  souhlas_dal\?: string\n/.test(bezKomentaru(cist('lib/kb-adaa.ts'))),
    `${kde.join(', ') || '—'}; v typu ${vTypu}×`)
}

console.log(chyb === 0 ? '\nVŠECHNO PROŠLO' : `\nSELHALO: ${chyb}`)
process.exit(chyb === 0 ? 0 : 1)
