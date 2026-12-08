#!/usr/bin/env node
/**
 * Bankovní strana připojení — co z ní zapisuje server (Finance Fáze 0,
 * krok 4, migrace 20261122100000, oddíly 14d, 14e a 14f; kontroly 2. 12.):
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
 *   2. Návrat z banky přijme jen ten, kdo pokus zahájil, s posledním
 *      pokusem; zápis souhlasu jako služba nikdy nezmění vybraný bankovní
 *      účet ani spojení, souhlas_dal je vždy ten, kdo se vrátil, a firmu
 *      bere z databáze pod přihlášeným, ne od volajícího.
 *   3. Výběr účtu jde jen funkcí vybrat_bankovni_ucet; KB, Enable Banking
 *      i stránka Banka přímým zápisem účet nevybírají (nález 2).
 *   4. Fio a přístup k bance zapisuje jen služba funkcemi 14f; appka
 *      integrace_uloz_tajemstvi u banky nevolá (kolo 4, nález 0).
 *
 * Databázovou stranu (spoušť, funkce výběru, obdoba ucetKbJinde, Fio,
 * tajemství) zkouší supabase/tests/krok114_scenar.sql, oddíl 12h.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const {
  KLICE_UCTU_BANKY, KLICE_SOUHLASU_BANKY, hodnotaKlice, navratPatriZahajiteli, zahajitPokusBanky, zapsatSouhlasBanky,
  ulozitTajemstviPokusu, vybratBankovniUcet, dokoncitNavratZBanky, dokoncitPripojeniFio, zapisVyberuSaltEdge,
  hlaskaVyberuUctu, zpracovatCallbackSaltEdge,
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
const MAJ = '44444444-4444-4444-8444-444444444444'
const C_FIRMA = 'aaaaaaaa-0000-4000-8000-000000000001'
const C_BARA = 'aaaaaaaa-0000-4000-8000-000000000002'
const C_MAJ = 'aaaaaaaa-0000-4000-8000-000000000003'

/*
  Falešná tabulka integrace_pripojeni pro klienta služby: filtry eq/is
  (i `externi_ucet->>klic`) se opravdu použijí na řádky a každý zápis se
  zaznamená — kontrola se ptá, CO by služba zapsala a KAM. RPC služby
  (banka_uloz_tajemstvi, banka_dokoncit_fio) se zaznamenají taky.
*/
function hodnotaSloupce(radek, sloupec) {
  const m = sloupec.match(/^(\w+)->>(\w+)$/)
  if (m) {
    const v = radek[m[1]]?.[m[2]]
    return v === undefined || v === null ? null : String(v)
  }
  return radek[sloupec] ?? null
}
function falesnaSluzba(radky, { chybaCteni = null, chybaZapisu = null, rpc = {} } = {}) {
  const tabulka = radky.map((r) => structuredClone(r))
  const zapisy = []
  const cteni = []
  const volani = []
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
    tabulka, zapisy, cteni, volani,
    rpc(funkce, parametry) {
      volani.push({ funkce, parametry })
      const o = rpc[funkce] ?? { data: null, error: null }
      return Promise.resolve(typeof o === 'function' ? o(parametry) : o)
    },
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
await okAsync('webhook: známé živé připojení Salt Edge obnoví — konec = připojeno, jen ten řádek té firmy, bankovní stranu nemění', async () => {
  const zive = { ...firmaOdpojena, stav: 'chyba', odpojeno_kdy: null }
  const s = falesnaSluzba([zive, baryCeka])
  const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-FIRMA', customer_id: FIRMA, stage: 'finish', consent_id: 'JINY' })
  const z = s.zapisy[0]
  return {
    ok: v.zpracovano === true && s.zapisy.length === 1 && z.zmena.stav === 'pripojeno' && !('externi_ucet' in z.zmena)
      && JSON.stringify(z.filtry) === JSON.stringify([['eq', 'id', C_FIRMA], ['eq', 'tenant_id', FIRMA], ['is', 'odpojeno_kdy', null]])
      && baryNedotcena(s),
    namereno: JSON.stringify(z?.zmena ?? null),
  }
})
await okAsync('webhook: chyba banky nechá fungující připojení Salt Edge „připojeno" (dál se stahuje) a zapíše jen důvod; připojující se skončí chybou — kontrola 3. 12., nález 4', async () => {
  const po = async (stav) => {
    const s = falesnaSluzba([{ ...firmaOdpojena, stav, odpojeno_kdy: null }])
    const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-FIRMA', customer_id: FIRMA, error_class: 'InvalidCredentials' })
    return { v, r: s.tabulka[0] }
  }
  const ziva = await po('pripojeno')
  const pozornost = await po('vyzaduje_pozornost')
  const ceka = await po('pripojuje_se')
  return {
    ok: [ziva, pozornost, ceka].every((x) => x.v.zpracovano === true && x.r.posledni_chyba === 'InvalidCredentials' && x.r.posledni_test_ok === false)
      && ziva.r.stav === 'pripojeno' && pozornost.r.stav === 'vyzaduje_pozornost' && ceka.r.stav === 'chyba',
    namereno: [ziva, pozornost, ceka].map((x) => x.r.stav).join(' / '),
  }
})
await okAsync('webhook: připojení odpojené časem (stav chyba, odpojeno_kdy vyplněné) neobnoví a nic nezapíše', async () => {
  const s = falesnaSluzba([{ ...firmaOdpojena, stav: 'chyba' }])
  const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-FIRMA', customer_id: FIRMA, stage: 'finish' })
  return { ok: v.zpracovano === false && s.zapisy.length === 0, namereno: `zápisů ${s.zapisy.length}` }
})
await okAsync('webhook: připojení odpojené stavem (stav odpojeno, odpojeno_kdy prázdné) neobnoví a nic nezapíše — kolo 4, nález 13', async () => {
  const s = falesnaSluzba([{ ...firmaOdpojena, stav: 'odpojeno', odpojeno_kdy: null }])
  const v = await zpracovatCallbackSaltEdge(s, { connection_id: 'SE-FIRMA', customer_id: FIRMA, stage: 'finish' })
  return { ok: v.zpracovano === false && s.zapisy.length === 0 && s.tabulka[0].stav === 'odpojeno', namereno: `${JSON.stringify(v)}, zápisů ${s.zapisy.length}` }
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
console.log('\n== Zápis souhlasu jako služba — jen zahajitel posledního pokusu ==')

const kbCeka = { id: C_BARA, tenant_id: FIRMA, oblast: 'banka', poskytovatel: 'kb_adaa', stav: 'pripojuje_se', odpojeno_kdy: null, externi_ucet: { pokus: 'p1', zahajil: BARA } }
const zapisKb = (externi) => ({ externiUcet: externi, stav: 'vyzaduje_pozornost', posledniChyba: 'Vyberte', posledniTestKdy: '2026-12-02T09:00:00Z' })
const pravo = (firma = FIRMA) => falesnyPrihlaseny({ integrace_overit_spravu: { data: firma, error: null } })
const TAJ = { sifra: 'sifra-x', otisk: 'otisk-x' }

await okAsync('souhlas: uloží seznam účtů a kdo souhlas dal — jen řádek firmy, kterou vrátila databáze pod přihlášeným, bez vybraného účtu', async () => {
  const p = pravo()
  const s = falesnaSluzba([kbCeka, { ...kbCeka, tenant_id: JINA_FIRMA }])
  const v = await zapsatSouhlasBanky(p, s, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', ucty: [{ account_id: 'A' }, { account_id: 'FIRMA' }], account_id: undefined }))
  const z = s.zapisy[0]
  return {
    ok: v.stav === 'ok' && v.tenantId === FIRMA
      && p.volani.length === 1 && p.volani[0].funkce === 'integrace_overit_spravu' && p.volani[0].parametry.p_pripojeni === C_BARA
      && JSON.stringify(s.cteni[0].filtry) === JSON.stringify([['eq', 'id', C_BARA], ['eq', 'tenant_id', FIRMA]])
      && JSON.stringify(z.filtry) === JSON.stringify([['eq', 'id', C_BARA], ['eq', 'tenant_id', FIRMA], ['is', 'odpojeno_kdy', null]])
      && z.zmena.externi_ucet.souhlas_dal === BARA && z.zmena.externi_ucet.zahajil === BARA && hodnotaKlice(z.zmena.externi_ucet, 'account_id') === null
      && z.zmena.stav === 'vyzaduje_pozornost' && s.tabulka[1].externi_ucet.ucty === undefined && s.volani.length === 0,
    namereno: `${JSON.stringify(v)} / ${JSON.stringify(z?.zmena?.externi_ucet ?? null)}`,
  }
})
await okAsync('souhlas: starý souhlas_dal a zahajil jiného člověka v zápisu se nepřevezmou — souhlas dal ten, kdo se vrátil (kolo 4, nález 6)', async () => {
  const s = falesnaSluzba([kbCeka])
  const v = await zapsatSouhlasBanky(pravo(), s, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', souhlas_dal: MAJ, zahajil: MAJ, ucty: [{ account_id: 'A' }] }))
  const e = s.tabulka[0].externi_ucet
  return { ok: v.stav === 'ok' && e.souhlas_dal === BARA && e.zahajil === BARA, namereno: `souhlas_dal ${e.souhlas_dal}, zahajil ${e.zahajil}` }
})
await okAsync('souhlas: návrat z cizího nebo starého pokusu nezapíše nic — majitelka z Bářina pokusu, Bára se starým pokusem, bez pokusu, řádek bez zahajitele (kolo 4, nález 1)', async () => {
  const s1 = falesnaSluzba([kbCeka])
  const v1 = await zapsatSouhlasBanky(pravo(), s1, C_BARA, MAJ, 'p1', { ...zapisKb({ pokus: 'p1', ucty: [] }), tajemstvi: TAJ })
  const s2 = falesnaSluzba([kbCeka])
  const v2 = await zapsatSouhlasBanky(pravo(), s2, C_BARA, BARA, 'p0', { ...zapisKb({ pokus: 'p1', ucty: [] }), tajemstvi: TAJ })
  const s3 = falesnaSluzba([kbCeka])
  const v3 = await zapsatSouhlasBanky(pravo(), s3, C_BARA, BARA, undefined, zapisKb({ pokus: 'p1', ucty: [] }))
  const s4 = falesnaSluzba([{ ...kbCeka, externi_ucet: { pokus: 'p1' } }])
  const v4 = await zapsatSouhlasBanky(pravo(), s4, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', ucty: [] }))
  const vse = [v1, v2, v3, v4]
  const sluzby = [s1, s2, s3, s4]
  return {
    ok: vse.every((v) => v.stav === 'chyba') && sluzby.every((s) => s.zapisy.length === 0 && s.volani.length === 0),
    namereno: vse.map((v) => v.stav).join(','),
  }
})
await okAsync('souhlas: zahajitel s posledním pokusem projde — pomocník navratPatriZahajiteli vyžaduje obojí', async () => {
  const e = { pokus: 'p1', zahajil: BARA }
  return {
    ok: navratPatriZahajiteli(e, BARA, 'p1') && navratPatriZahajiteli(e, BARA, ' p1 ')
      && !navratPatriZahajiteli(e, MAJ, 'p1') && !navratPatriZahajiteli(e, BARA, 'p2') && !navratPatriZahajiteli(e, BARA, '')
      && !navratPatriZahajiteli({ zahajil: BARA }, BARA, 'p1') && !navratPatriZahajiteli({ pokus: 'p1' }, BARA, 'p1'),
    namereno: 'zahajitel+pokus',
  }
})
await okAsync('souhlas: nový přístup k bance uloží služba funkcí banka_uloz_tajemstvi — firma z databáze, kdo = zahajitel; selhání = nic se nezapíše', async () => {
  const s = falesnaSluzba([kbCeka])
  const v = await zapsatSouhlasBanky(pravo(), s, C_BARA, BARA, 'p1', { ...zapisKb({ pokus: 'p1', ucty: [] }), tajemstvi: TAJ })
  const s2 = falesnaSluzba([kbCeka], { rpc: { banka_uloz_tajemstvi: { data: null, error: { code: '23514', message: 'x' } } } })
  const v2 = await zapsatSouhlasBanky(pravo(), s2, C_BARA, BARA, 'p1', { ...zapisKb({ pokus: 'p1', ucty: [] }), tajemstvi: TAJ })
  return {
    ok: v.stav === 'ok'
      && JSON.stringify(s.volani) === JSON.stringify([{ funkce: 'banka_uloz_tajemstvi', parametry: { p_tenant: FIRMA, p_pripojeni: C_BARA, p_kdo: BARA, p_sifra: 'sifra-x', p_otisk: 'otisk-x' } }])
      && v2.stav === 'chyba' && s2.zapisy.length === 0,
    namereno: JSON.stringify(s.volani),
  }
})
await okAsync('souhlas: návrat z banky, který by vybral bankovní účet nebo změnil spojení či účet Fio, neuloží nic — vybírá jen výběr účtu', async () => {
  const s = falesnaSluzba([kbCeka])
  const v = await zapsatSouhlasBanky(pravo(), s, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', account_id: 'FIRMA' }))
  const s2 = falesnaSluzba([kbCeka])
  const v2 = await zapsatSouhlasBanky(pravo(), s2, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', account_uid: 'EB-FIRMA' }))
  const s3 = falesnaSluzba([{ ...kbCeka, poskytovatel: 'saltedge', externi_ucet: { connection_id: 'SE-1', pokus: 'p1', zahajil: BARA } }])
  const v3 = await zapsatSouhlasBanky(pravo(), s3, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', connection_id: 'SE-FIRMA' }))
  const s4 = falesnaSluzba([{ ...kbCeka, externi_ucet: { account_id: 'A', pokus: 'p1', zahajil: BARA } }])
  const v4 = await zapsatSouhlasBanky(pravo(), s4, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', account_id: undefined, ucty: [] }))
  const s5 = falesnaSluzba([kbCeka])
  const v5 = await zapsatSouhlasBanky(pravo(), s5, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', cislo_uctu: '19-2000145399', kod_banky: '0800' }))
  return {
    ok: [v, v2, v3, v4, v5].every((x) => x.stav === 'chyba')
      && [s, s2, s3, s4, s5].every((x) => x.zapisy.length === 0),
    namereno: [v, v2, v3, v4, v5].map((x) => x.stav).join(' / '),
  }
})
await okAsync('souhlas: návrat z banky, který by změnil bankovní účet, neuloží ani nový přístup k bance — kontrola 3. 12., nález 12', async () => {
  const s = falesnaSluzba([kbCeka])
  const v = await zapsatSouhlasBanky(pravo(), s, C_BARA, BARA, 'p1', { ...zapisKb({ pokus: 'p1', account_id: 'FIRMA' }), tajemstvi: TAJ })
  return { ok: v.stav === 'chyba' && s.volani.length === 0 && s.zapisy.length === 0, namereno: `volání služby ${s.volani.length}, zápisů ${s.zapisy.length}` }
})
await okAsync('souhlas: obnova se stejným účtem a spojením projde (klíče beze změny, i s mezerami)', async () => {
  const s = falesnaSluzba([{ ...kbCeka, stav: 'pripojeno', externi_ucet: { account_id: 'A', souhlas_dal: 'x', pokus: 'p2', zahajil: BARA } }])
  const v = await zapsatSouhlasBanky(pravo(), s, C_BARA, BARA, 'p2', { ...zapisKb({ account_id: ' A ', pokus: 'p2', ucty: [{ account_id: 'A' }] }), stav: 'pripojeno', posledniChyba: null })
  return { ok: v.stav === 'ok' && s.tabulka[0].externi_ucet.souhlas_dal === BARA, namereno: v.stav }
})
await okAsync('souhlas: odmítnutí databáze 23505 (dvojice z doby před migrací) vrátí větu databáze, systémová hláška obecnou — kolo 4, nález 3', async () => {
  const veta = 'Tenhle bankovní účet už čte jiné živé připojení firmy — dvě připojení by tytéž platby z banky zapsala na dva platební účty. Nejdřív odpojte to druhé.'
  const s = falesnaSluzba([kbCeka], { chybaZapisu: { code: '23505', message: veta } })
  const v = await zapsatSouhlasBanky(pravo(), s, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', ucty: [] }))
  const s2 = falesnaSluzba([kbCeka], { chybaZapisu: { code: '23505', message: 'duplicate key value violates unique constraint "x"' } })
  const v2 = await zapsatSouhlasBanky(pravo(), s2, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', ucty: [] }))
  return {
    ok: v.stav === 'chyba' && v.duvod === veta && v2.stav === 'chyba' && v2.duvod === 'Souhlas z banky se nepodařilo uložit — zkuste to znovu.',
    namereno: `${v.stav === 'chyba' ? v.duvod.slice(0, 40) : v.stav} / ${v2.stav === 'chyba' ? v2.duvod.slice(0, 30) : v2.stav}`,
  }
})
await okAsync('souhlas: bez práva, s divnou odpovědí, bez klíče služby, u odpojeného, jiné oblasti nebo když se nic nezmění — neuloží nic', async () => {
  const s = falesnaSluzba([kbCeka])
  const bez = falesnyPrihlaseny({ integrace_overit_spravu: { data: null, error: { code: '42501', message: 'x' } } })
  const v1 = await zapsatSouhlasBanky(bez, s, C_BARA, BARA, 'p1', zapisKb({}))
  const v2 = await zapsatSouhlasBanky(pravo('neni-uuid'), s, C_BARA, BARA, 'p1', zapisKb({}))
  const v3 = await zapsatSouhlasBanky(pravo(), null, C_BARA, BARA, 'p1', zapisKb({}))
  const v4 = await zapsatSouhlasBanky(pravo(), s, 'neni-uuid', BARA, 'p1', zapisKb({}))
  const v5 = await zapsatSouhlasBanky(pravo(), s, C_BARA, 'neni-uuid', 'p1', zapisKb({}))
  const so = falesnaSluzba([{ ...kbCeka, stav: 'odpojeno', odpojeno_kdy: '2026-12-01T00:00:00Z' }])
  const v6 = await zapsatSouhlasBanky(pravo(), so, C_BARA, BARA, 'p1', zapisKb({}))
  const sp = falesnaSluzba([{ ...kbCeka, oblast: 'pokladna' }])
  const v7 = await zapsatSouhlasBanky(pravo(), sp, C_BARA, BARA, 'p1', zapisKb({}))
  const sj = falesnaSluzba([{ ...kbCeka, tenant_id: JINA_FIRMA }])
  const v8 = await zapsatSouhlasBanky(pravo(), sj, C_BARA, BARA, 'p1', zapisKb({}))
  const sz = falesnaSluzba([kbCeka], { chybaZapisu: { message: 'x' } })
  const v9 = await zapsatSouhlasBanky(pravo(), sz, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1' }))
  const vse = [v1, v2, v3, v4, v5, v6, v7, v8, v9]
  return {
    ok: vse.every((v) => v.stav === 'chyba') && s.zapisy.length + so.zapisy.length + sp.zapisy.length + sj.zapisy.length === 0 && s.cteni.length === 0,
    namereno: vse.map((v) => v.stav).join(','),
  }
})
{
  const mig = cist('supabase/migrations/20261122100000_pravo_schvalovat_platby.sql')
  const spoust = mig.match(/create function app\.integrace_pripojeni_hlida_cil_schvalovani\(\)[\s\S]*?end \$\$;/)?.[0] ?? ''
  const pole = [...spoust.matchAll(/foreach v_klic in array array\[([^\]]*)\]/g)].map((m) => [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]))
  ok('souhlas: klíče účtu v appce = klíče spojení a účtu ve spoušti 14d',
    pole.length === 3 && JSON.stringify([...KLICE_UCTU_BANKY]) === JSON.stringify([...(pole[0] ?? []), ...(pole[1] ?? [])]),
    [...KLICE_UCTU_BANKY].join(','))
  ok('souhlas: klíče souhlasu v appce = údaje ze souhlasu ve spoušti 14d (i kdo pokus zahájil)',
    pole.length === 3 && JSON.stringify([...KLICE_SOUHLASU_BANKY]) === JSON.stringify(pole[2] ?? []) && KLICE_SOUHLASU_BANKY.includes('zahajil'),
    `${[...KLICE_SOUHLASU_BANKY].join(',')} / ${(pole[2] ?? []).join(',')}`)
}

// ---------------------------------------------------------------------
console.log('\n== Zahájení pokusu a registrace jako služba ==')

const ebPrazdne = { id: C_BARA, tenant_id: FIRMA, oblast: 'banka', poskytovatel: 'enablebanking', stav: 'pripojuje_se', odpojeno_kdy: null, externi_ucet: { aspsp: 'KB' } }

await okAsync('pokus: služba zapíše pokus a kdo ho zahájil (vždy přihlášený) — jen řádek firmy z databáze; přístup pro pokus přes banka_uloz_tajemstvi', async () => {
  const s = falesnaSluzba([{ ...ebPrazdne, externi_ucet: { aspsp: 'KB', zahajil: MAJ, pokus: 'stary' } }, { ...ebPrazdne, tenant_id: JINA_FIRMA }])
  const v = await zahajitPokusBanky(pravo(), s, C_BARA, BARA, { provoz: { pokus: 'p9', pokus_kdy: 'T' }, znovu: true, tajemstvi: TAJ })
  const z = s.zapisy[0]
  return {
    ok: v.stav === 'ok' && v.tenantId === FIRMA && s.zapisy.length === 1
      && JSON.stringify(z.filtry) === JSON.stringify([['eq', 'id', C_BARA], ['eq', 'tenant_id', FIRMA], ['is', 'odpojeno_kdy', null]])
      && JSON.stringify(s.tabulka[0].externi_ucet) === JSON.stringify({ aspsp: 'KB', zahajil: BARA, pokus: 'p9', pokus_kdy: 'T' })
      && s.tabulka[0].stav === 'pripojuje_se' && s.tabulka[0].posledni_chyba === null
      && s.tabulka[1].externi_ucet.zahajil === undefined
      && s.volani.length === 1 && s.volani[0].funkce === 'banka_uloz_tajemstvi' && s.volani[0].parametry.p_kdo === BARA && s.volani[0].parametry.p_tenant === FIRMA,
    namereno: JSON.stringify(s.tabulka[0].externi_ucet),
  }
})
await okAsync('pokus: obnova (bez „znovu") nechá fungující připojení „připojeno" i s jeho poznámkou — kontrola 3. 12., nález 12', async () => {
  const s = falesnaSluzba([{ ...ebPrazdne, stav: 'pripojeno', posledni_chyba: 'poznámka' }])
  const v = await zahajitPokusBanky(pravo(), s, C_BARA, BARA, { provoz: { pokus: 'p9' } })
  return { ok: v.stav === 'ok' && s.tabulka[0].stav === 'pripojeno' && s.tabulka[0].posledni_chyba === 'poznámka' && s.tabulka[0].externi_ucet.pokus === 'p9', namereno: s.tabulka[0].stav }
})
await okAsync('pokus: zahájení s klíčem účtu nebo souhlasu (zahajil, souhlas_dal, ucty, account_id, cislo_uctu) nebo bez pokusu neuloží nic', async () => {
  const pokusy = [
    { pokus: 'p', zahajil: MAJ }, { pokus: 'p', souhlas_dal: MAJ }, { pokus: 'p', ucty: [] },
    { pokus: 'p', account_id: 'A' }, { pokus: 'p', cislo_uctu: '1' }, { pokus_kdy: 'T' },
  ]
  const vysledky = []
  let zapisu = 0
  for (const provoz of pokusy) {
    const s = falesnaSluzba([ebPrazdne])
    vysledky.push(await zahajitPokusBanky(pravo(), s, C_BARA, BARA, { provoz }))
    zapisu += s.zapisy.length + s.volani.length
  }
  return { ok: vysledky.every((v) => v.stav === 'chyba') && zapisu === 0, namereno: vysledky.map((v) => v.stav).join(',') }
})
await okAsync('pokus: bez práva, bez služby nebo u odpojeného neuloží nic', async () => {
  const bez = falesnyPrihlaseny({ integrace_overit_spravu: { data: null, error: { code: '42501', message: 'x' } } })
  const s = falesnaSluzba([ebPrazdne])
  const v1 = await zahajitPokusBanky(bez, s, C_BARA, BARA, { provoz: { pokus: 'p' } })
  const v2 = await zahajitPokusBanky(pravo(), null, C_BARA, BARA, { provoz: { pokus: 'p' } })
  const so = falesnaSluzba([{ ...ebPrazdne, odpojeno_kdy: '2026-12-01T00:00:00Z' }])
  const v3 = await zahajitPokusBanky(pravo(), so, C_BARA, BARA, { provoz: { pokus: 'p' } })
  return { ok: [v1, v2, v3].every((v) => v.stav === 'chyba') && s.zapisy.length + so.zapisy.length === 0, namereno: [v1, v2, v3].map((v) => v.stav).join(',') }
})
await okAsync('registrace: přístup z registrace KB uloží služba jen zahajiteli posledního pokusu', async () => {
  const s = falesnaSluzba([kbCeka])
  const v = await ulozitTajemstviPokusu(pravo(), s, C_BARA, BARA, 'p1', TAJ)
  const s2 = falesnaSluzba([kbCeka])
  const v2 = await ulozitTajemstviPokusu(pravo(), s2, C_BARA, MAJ, 'p1', TAJ)
  const s3 = falesnaSluzba([kbCeka])
  const v3 = await ulozitTajemstviPokusu(pravo(), s3, C_BARA, BARA, 'p0', TAJ)
  return {
    ok: v.stav === 'ok' && s.volani.length === 1 && s.volani[0].parametry.p_kdo === BARA
      && v2.stav === 'chyba' && v3.stav === 'chyba' && s2.volani.length + s3.volani.length === 0,
    namereno: `${v.stav} / ${v2.stav} / ${v3.stav}`,
  }
})
await okAsync('registrace: zahajiteli, kterému mezitím zmizelo právo k připojení, služba přístup neuloží — kontrola 3. 12., nález 12', async () => {
  const bez = falesnyPrihlaseny({ integrace_overit_spravu: { data: null, error: { code: '42501', message: 'x' } } })
  const s = falesnaSluzba([kbCeka])
  const v = await ulozitTajemstviPokusu(bez, s, C_BARA, BARA, 'p1', TAJ)
  return { ok: v.stav === 'chyba' && s.volani.length === 0 && s.cteni.length === 0, namereno: `${v.stav}, volání služby ${s.volani.length}` }
})

// ---------------------------------------------------------------------
console.log('\n== Fio a výběr účtu ==')

const UDAJE_FIO = { cisloUctu: '2000145399', kodBanky: '2010', mena: 'CZK', tajemstvi: TAJ }
await okAsync('Fio: dokončí funkce banka_dokoncit_fio jako služba — firma z databáze pod přihlášeným, kdo = přihlášený, číslo účtu, token', async () => {
  const p = pravo()
  const s = falesnaSluzba([], { rpc: { banka_dokoncit_fio: { data: 'pripojeno', error: null } } })
  const v = await dokoncitPripojeniFio(p, s, C_BARA, BARA, UDAJE_FIO)
  return {
    ok: v.stav === 'ok' && p.volani.length === 1 && p.volani[0].funkce === 'integrace_overit_spravu'
      && JSON.stringify(s.volani) === JSON.stringify([{ funkce: 'banka_dokoncit_fio', parametry: {
        p_tenant: FIRMA, p_pripojeni: C_BARA, p_kdo: BARA, p_cislo_uctu: '2000145399', p_kod_banky: '2010', p_mena: 'CZK', p_sifra: 'sifra-x', p_otisk: 'otisk-x',
      } }]),
    namereno: JSON.stringify(s.volani),
  }
})
await okAsync('Fio: odmítnutí 23505 (účet čte jiné živé připojení) vrátí větu databáze; bez práva nebo služby se funkce nevolá; jiná odpověď = chyba', async () => {
  const veta = 'Tenhle bankovní účet už čte jiné živé připojení firmy — dvě připojení by tytéž platby z banky zapsala na dva platební účty. Nejdřív odpojte to druhé.'
  const s = falesnaSluzba([], { rpc: { banka_dokoncit_fio: { data: null, error: { code: '23505', message: veta } } } })
  const v = await dokoncitPripojeniFio(pravo(), s, C_BARA, BARA, UDAJE_FIO)
  const bez = falesnyPrihlaseny({ integrace_overit_spravu: { data: null, error: { code: '42501', message: 'x' } } })
  const s2 = falesnaSluzba([])
  const v2 = await dokoncitPripojeniFio(bez, s2, C_BARA, BARA, UDAJE_FIO)
  const v3 = await dokoncitPripojeniFio(pravo(), null, C_BARA, BARA, UDAJE_FIO)
  const s4 = falesnaSluzba([], { rpc: { banka_dokoncit_fio: { data: 'neco', error: null } } })
  const v4 = await dokoncitPripojeniFio(pravo(), s4, C_BARA, BARA, UDAJE_FIO)
  return {
    ok: v.stav === 'chyba' && v.duvod === veta && v2.stav === 'chyba' && s2.volani.length === 0 && v3.stav === 'chyba' && v4.stav === 'chyba',
    namereno: [v, v2, v3, v4].map((x) => x.stav).join(','),
  }
})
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
await okAsync('návrat v jednom kroku: souhlas uloží služba, pak výběr funkcí za firmu z databáze; odmítnutý výběr vrátí větu databáze s krokem „výběr"', async () => {
  const veta = 'Tenhle bankovní účet už čte jiné živé připojení firmy — …'
  const p = falesnyPrihlaseny({ integrace_overit_spravu: { data: FIRMA, error: null }, vybrat_bankovni_ucet: { data: null, error: { code: '23505', message: veta } } })
  const s = falesnaSluzba([kbCeka])
  const v = await dokoncitNavratZBanky(p, s, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', ucty: [{ account_uid: 'U' }] }), 'U')
  const p2 = falesnyPrihlaseny({ integrace_overit_spravu: { data: FIRMA, error: null }, vybrat_bankovni_ucet: { data: 'pripojeno', error: null } })
  const s2 = falesnaSluzba([kbCeka])
  const v2 = await dokoncitNavratZBanky(p2, s2, C_BARA, BARA, 'p1', zapisKb({ pokus: 'p1', ucty: [{ account_uid: 'U' }] }), 'U')
  return {
    ok: v.stav === 'chyba' && v.duvod === veta && v.krok === 'vyber' && s.zapisy.length === 1
      && v2.stav === 'ok' && JSON.stringify(p2.volani.map((x) => x.funkce)) === JSON.stringify(['integrace_overit_spravu', 'vybrat_bankovni_ucet'])
      && p2.volani[1].parametry.p_tenant === FIRMA && p2.volani[1].parametry.p_ucet === 'U',
    namereno: `${JSON.stringify(v)} / ${v2.stav}`,
  }
})
await okAsync('návrat v jednom kroku: neuložený souhlas (cizí pokus) výběr nezkusí — krok „souhlas"', async () => {
  const p = falesnyPrihlaseny({ integrace_overit_spravu: { data: FIRMA, error: null }, vybrat_bankovni_ucet: { data: 'pripojeno', error: null } })
  const s = falesnaSluzba([kbCeka])
  const v = await dokoncitNavratZBanky(p, s, C_BARA, MAJ, 'p1', zapisKb({ pokus: 'p1', ucty: [] }), 'U')
  return { ok: v.stav === 'chyba' && v.krok === 'souhlas' && !p.volani.some((x) => x.funkce === 'vybrat_bankovni_ucet') && s.zapisy.length === 0, namereno: JSON.stringify(v) }
})
await okAsync('Salt Edge: výběr zapíše account_id, IBAN a měnu VYBRANÉHO účtu ze seznamu — ne jiného, staré IBAN a měna pryč (kolo 4, nález 0)', async () => {
  const seznam = [{ providerAccountId: 'A1', iban: 'CZ65 0800 0000 1920 0014 5399', mena: 'czk' }, { providerAccountId: 'A2', iban: 'CZ00', mena: 'EUR' }]
  const v = zapisVyberuSaltEdge({ connection_id: 'SE', iban: 'STARY', mena: 'USD' }, ' A1 ', seznam)
  const v2 = zapisVyberuSaltEdge({ connection_id: 'SE' }, 'A2', [{ providerAccountId: 'A2', iban: null, mena: null }])
  return {
    ok: v.stav === 'ok' && JSON.stringify(v.externiUcet) === JSON.stringify({ connection_id: 'SE', account_id: 'A1', iban: 'CZ6508000000192000145399', mena: 'CZK' })
      && v2.stav === 'ok' && JSON.stringify(v2.externiUcet) === JSON.stringify({ connection_id: 'SE', account_id: 'A2' }),
    namereno: `${JSON.stringify(v.externiUcet ?? v)} / ${JSON.stringify(v2.externiUcet ?? v2)}`,
  }
})
await okAsync('Salt Edge: už vybraný účet, účet mimo seznam a prázdný výběr = chyba', async () => {
  const seznam = [{ providerAccountId: 'A1', iban: null, mena: 'CZK' }]
  const v1 = zapisVyberuSaltEdge({ connection_id: 'SE', account_id: 'A0' }, 'A1', seznam)
  const v2 = zapisVyberuSaltEdge({ connection_id: 'SE' }, 'CIZI', seznam)
  const v3 = zapisVyberuSaltEdge({ connection_id: 'SE' }, ' ', seznam)
  return { ok: [v1, v2, v3].every((v) => v.stav === 'chyba') && /už je/.test(v1.duvod) && /ze seznamu/.test(v2.duvod), namereno: [v1, v2, v3].map((v) => v.stav).join(',') }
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
  const iPravo = se.search(/if \(!\(await smiUdelitSchvalovani\(supabase, tenantId\)\)\) \{\s*redirect\(/)
  const iSeznam = se.indexOf('const seznam = await nactiUctySaltEdge(connectionId)')
  const iVyber = se.indexOf('const vyber = zapisVyberuSaltEdge(externiUcet, accountId, seznam.ucty)')
  const iVyberChyba = se.search(/if \(vyber\.stav === 'chyba'\) \{\s*redirect\([^\n]*vyber\.duvod/)
  const iZapis = se.indexOf('.update({ externi_ucet: vyber.externiUcet })')
  ok('stránka Banka, Salt Edge: účet vybere jen kdo smí udělovat schvalování (odmítnutí přesměruje), jen přes zapisVyberuSaltEdge ze seznamu Salt Edge — otázka 170',
    iPravo > 0 && iSeznam > iPravo && iVyber > iSeznam && iVyberChyba > iVyber && iZapis > iVyberChyba
    && (se.match(/\.update\(/g) ?? []).length === 1
    && /if \(error\) \{\s+redirect\([^\n]*hlaskaVyberuUctu\(error\)/.test(se),
    `právo ${iPravo}, seznam ${iSeznam}, výběr ${iVyber}/${iVyberChyba}, zápis ${iZapis}`)
}
{
  const zahajit = funkce('zahajitPripojeniSaltEdgeAkce')
  const iNabidka = zahajit.search(/if \(!REGISTR_BANK\.najit\('saltedge'\)\?\.nabizetPripojeni\(\)\) \{\s*redirect\(/)
  const iZalozeni = zahajit.indexOf('.insert({')
  ok('stránka Banka: nové připojení Salt Edge se nezaloží, dokud ho registr nenabízí (odmítnutí přesměruje) — otázka 169',
    iNabidka > 0 && iZalozeni > iNabidka, `nabídka ${iNabidka}, založení ${iZalozeni}`)
}
{
  const fio = funkce('pripojitFioUcet')
  const iInsert = fio.indexOf(".from('integrace_pripojeni')\n    .insert({")
  const telo = fio.slice(iInsert, fio.indexOf('.select(', iInsert))
  const iDokonceni = fio.indexOf('const dokonceni = await dokoncitPripojeniFio(supabase, sluzbaBanky(), pripojeni.id as string, prihlaseni.user.id, {')
  const iChyba = fio.search(/if \(dokonceni\.stav === 'chyba'\) \{\s*await odpojitRozdelane\(supabase, tenantId, pripojeni\.id as string, dokonceni\.duvod\)\s*redirect\([^\n]*dokonceni\.duvod/)
  const iZustatek = fio.indexOf("from('bankovni_zustatky')")
  ok('stránka Banka, Fio: připojení založí čekající s prázdnou bankovní stranou, číslo účtu a token zapíše služba; nedokončené odpojí dřív, než se zapíše zůstatek — kolo 4, nález 0',
    iInsert > 0 && /stav: 'pripojuje_se',/.test(telo) && /externi_ucet: \{\},/.test(telo) && !/cislo_uctu|kod_banky|mena:/.test(telo)
    && iDokonceni > iInsert && iChyba > iDokonceni && iZustatek > iChyba,
    `založení ${iInsert}, dokončení ${iDokonceni}, chyba ${iChyba}, zůstatek ${iZustatek}`)
}
{
  const eb = funkce('zahajitPripojeniEnableBanking')
  const iPokus = eb.indexOf('? await zahajitPokusBanky(supabase, sluzbaBanky(), pripojeni.id as string, prihlaseni.user.id, { provoz: { pokus, pokus_kdy: new Date().toISOString() } })')
  const iChyba = eb.search(/if \(zahajeni\.stav === 'chyba'\) \{[^{}]*\{[^{}]*\}[^{}]*\n    redirect\([^\n]*zahajeni\.duvod/)
  const iBanka = eb.indexOf("await enableBankingProvider.zahajitPripojeni!(navratovaAdresa, aspspNazev, vytvoritStavKb(pripojeni.id as string, rozsah, 'enablebanking', pokus))")
  ok('stránka Banka, Enable Banking: pokus a zahajitele zapíše služba dřív, než se jde do banky; id a pokus nese podepsaný state, ne adresa — kolo 4, nález 1',
    iPokus > 0 && iChyba > iPokus && iBanka > iChyba && !/pripojeni=/.test(eb),
    `pokus ${iPokus}, chyba ${iChyba}, banka ${iBanka}`)
}
{
  const kb = funkce('zahajitPripojeniKb')
  const obnova = funkce('obnovitSouhlasKb')
  const iPokus = kb.indexOf('const zahajeni = await zahajitPokusBanky(supabase, sluzbaBanky(), pripojeni.id, prihlaseni.user.id, {')
  const iChyba = kb.search(/if \(zahajeni\.stav === 'chyba'\) \{[^{}]*\{[^{}]*\}[^{}]*\n    redirect\([^\n]*zahajeni\.duvod/)
  const iObnovaChyba = obnova.indexOf("if (zahajeni.stav === 'chyba') redirect(cestaBanky(rozsah, { chyba: zahajeni.duvod }))")
  const iBanka = kb.indexOf("redirect(adresaRegistrace(konf, { klicSifrovani, navratUri, state: vytvoritStavKb(pripojeni.id as string, rozsah, 'registrace', pokus) }))")
  const iObnovaPokus = obnova.indexOf('const zahajeni = await zahajitPokusBanky(supabase, sluzbaBanky(), pripojeni.id as string, prihlaseni.user.id, {')
  const iObnovaBanka = obnova.indexOf("state: vytvoritStavKb(pripojeni.id as string, rozsah, 'souhlas', pokus)")
  ok('stránka Banka, KB: pokus, zahajitele a klíč registrace zapíše služba, i u obnovy souhlasu; přímo do připojení klíče nepíše — kolo 4, nález 1',
    iPokus > 0 && /tajemstvi: \{ sifra, otisk \}/.test(kb) && iChyba > iPokus && iBanka > iChyba
    && iObnovaPokus > 0 && iObnovaChyba > iObnovaPokus && iObnovaBanka > iObnovaChyba && !/\.update\(\{[^}]*externi_ucet/.test(kb),
    `pokus ${iPokus}, chyba ${iChyba}, banka ${iBanka}; obnova ${iObnovaPokus}/${iObnovaBanka}`)
}
{
  const soubory = ['app/[rozsah]/finance/integrace/banka/akce.ts', 'app/api/integrace/kb/vratit/route.ts', 'app/api/integrace/kb/registrace/route.ts', 'app/api/integrace/enablebanking/vratit/route.ts']
  const kde = soubory.filter((f) => /integrace_uloz_tajemstvi/.test(bezKomentaru(cist(f))))
  ok('banka: appka přístup k bance neukládá přes integrace_uloz_tajemstvi (databáze ho přihlášenému odmítne) — kolo 4, nález 0',
    kde.length === 0, kde.join(', ') || '—')
}
{
  const kb = bezKomentaru(cist('app/api/integrace/kb/vratit/route.ts'))
  const iVazba = kb.search(/if \(!navratPatriZahajiteli\(ucet, prihlaseni\.user\.id, stav\.k\)\) \{\s*return cil\(/)
  const iVymena = kb.indexOf('await vymenitKod(')
  const iZapis = kb.indexOf('const navrat = await dokoncitNavratZBanky(supabase, klientUlohy() as unknown as KlientSluzby | null, pripojeni.id as string, prihlaseni.user.id, stav.k, {')
  const iZapisChyba = kb.indexOf("if (navrat.stav === 'chyba') return navrat.krok === 'vyber' ? cil({ chyba: navrat.duvod }) : nahlasit(navrat.duvod)")
  const iSync = kb.indexOf('await synchronizovatKbPripojeni(')
  ok('KB návrat: jen zahajitel posledního pokusu (dřív, než se kód vymění); souhlas a přístup uloží služba, jediný účet vybere funkce, obojí se čte dřív, než appka ohlásí připojeno',
    iVazba > 0 && iVymena > iVazba && iZapis > iVymena && iZapisChyba > iZapis && iSync > iZapisChyba
    && /tajemstvi: \{ sifra: novaSifra, otisk \},/.test(kb) && /\}, jediny && !obsazeny \? jediny\.account_id : null\)/.test(kb)
    && !/update\(\{[^}]*externi_ucet/.test(kb) && !/account_id: vybrany/.test(kb),
    `vazba ${iVazba}, výměna ${iVymena}, zápis ${iZapis}/${iZapisChyba}, stažení ${iSync}`)
}
{
  const reg = bezKomentaru(cist('app/api/integrace/kb/registrace/route.ts'))
  ok('KB registrace: pokus jen zahajitele (i kandidáti bez state), přístup z registrace uloží služba',
    /const pokusSedi = \(s: StavKb, radek: Radek\) => navratPatriZahajiteli\(radek\.externi_ucet, uzivatel, s\.k\)/.test(reg)
    && /\.filter\(\(k\) => navratPatriZahajiteli\(k\.externi_ucet, uzivatel,/.test(reg)
    && /const ulozeni = await ulozitTajemstviPokusu\(supabase, klientUlohy\(\) as unknown as KlientSluzby \| null, pripojeni\.id, uzivatel, stav\.k, \{ sifra, otisk \}\)\n\s*if \(ulozeni\.stav === 'chyba'\) return oznacitChybu\(/.test(reg))
}
{
  const eb = bezKomentaru(cist('app/api/integrace/enablebanking/vratit/route.ts'))
  const iStav = eb.indexOf("if (!stav || stav.f !== 'enablebanking' || !stav.r) return NextResponse.redirect(new URL('/', request.url))")
  const iVazba = eb.search(/if \(!navratPatriZahajiteli\(pripojeni\.externi_ucet, prihlaseni\.user\.id, stav\.k\)\) \{\s*return cil\(/)
  const iBanka = eb.indexOf('await enableBankingProvider.dokoncitCallback!(request.url)')
  // Zápis souhlasu a výběr stojí PŘÍMO pod `if (ucet) {` — podmínka, která
  // by je přeskočila (`&& false`, `!ucet`), by nechala duvod prázdný
  // a appka by ohlásila „připojeno" u připojení bez účtu (kolo 4, nález 12).
  const iZapis = eb.indexOf('\n  if (ucet) {\n    const navrat = await dokoncitNavratZBanky(supabase, klientUlohy() as unknown as KlientSluzby | null, pripojeni.id as string, prihlaseni.user.id, stav.k, {')
  const iZapisChyba = eb.indexOf("\n    if (navrat.stav === 'chyba') duvod = navrat.duvod\n  }\n  if (duvod || !ucet) {")
  const iChyba = eb.search(/if \(duvod \|\| !ucet\) \{[\s\S]*?\.update\(\{ stav: 'chyba', posledni_chyba: chyba,[\s\S]*?return cil\(\{ chyba \}\)/)
  const iZustatek = eb.indexOf("from('bankovni_zustatky')")
  ok('Enable Banking návrat: id a pokus jen z podepsaného state, jen zahajitel; souhlas uloží služba, účet vybere funkce a odmítnutí skončí chybou dřív, než se zapíše zůstatek',
    iStav > 0 && iVazba > iStav && iBanka > iVazba && iZapis > iBanka && iZapisChyba > iZapis && iChyba > iZapisChyba && iZustatek > iChyba
    && /\}, ucet\.providerAccountId\)/.test(eb)
    && /let duvod: string \| null = ucet \? null : 'Enable Banking nevrátil žádný účet/.test(eb)
    && !/searchParams\.get\('pripojeni'\)/.test(eb) && !/searchParams\.get\('rozsah'\)/.test(eb)
    && !/update\(\{[^}]*externi_ucet/.test(eb) && !/account_uid: ucet/.test(eb),
    `state ${iStav}, vazba ${iVazba}, banka ${iBanka}, zápis ${iZapis}/${iZapisChyba}, chyba ${iChyba}, zůstatek ${iZustatek}`)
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
  // souhlas_dal a zahajil zapisuje jen server (lib/banka/strana-pripojeni.ts)
  // — nikde jinde v appce se nenastavují ani nekopírují z prohlížeče.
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
  const kdeZahajil = soubory.filter((f) => /zahajil/.test(bezKomentaru(cist(f))))
  ok('zahajil zapisuje jen lib/banka/strana-pripojeni.ts — nikde jinde v appce',
    kdeZahajil.join(',') === 'lib/banka/strana-pripojeni.ts', kdeZahajil.join(', ') || '—')
}

console.log(chyb === 0 ? '\nVŠECHNO PROŠLO' : `\nSELHALO: ${chyb}`)
process.exit(chyb === 0 ? 0 : 1)
