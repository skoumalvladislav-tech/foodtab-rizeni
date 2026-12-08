/**
 * Kam vede klepnutí na upozornění ve zvonečku.
 *
 * Do 27. 9. vedla každá položka panelu zvonečku na obecnou stránku
 * Upozornění a tam se musel člověk proklikat znovu. Teď položka vede
 * rovnou na věc: směnu, úkol, checklist, zálohu, rozhovor, Nástěnku.
 *
 * ADRESA SE POČÍTÁ Z ULOŽENÉHO ŘÁDKU, NE Z FORMULÁŘE (pravidlo 4).
 * Serverová akce `app/[rozsah]/upozorneni/otevrit.ts` si řádek načte
 * sama (RLS pustí jen vlastní) a teprve z něj tahle funkce složí cíl.
 * Kdyby cíl posílal prohlížeč, dal by se podvrhnout odkaz kamkoli.
 *
 * Kvůli tomu se každá hodnota z `telo`, která jde do adresy, ještě
 * ověří tvarem (uuid, slug, datum). Co nesedí, spadne na obecnou
 * stránku Upozornění — nikdy na adresu mimo aplikaci.
 *
 * Kde se na upozornění musí něco POTVRDIT (změna a zrušení směny),
 * vede klepnutí na stránku Upozornění, kde je tlačítko „Potvrdit“.
 * Rozpis tlačítko nemá. Nepotvrzené upozornění akce klepnutím za
 * přečtené NEOZNAČÍ (28. 9., `otevrit.ts`): přečte se až potvrzením,
 * takže do té doby zůstane ve zvonečku jako připomínka. Stejně
 * pozvánky: jejich odkaz teď mění souběžná úloha, tak se tu nezdvojuje.
 *
 * „Nový vzkaz“ se slučuje za den (`app.notifikovat`): „3 nové zprávy“
 * můžou být ze tří rozhovorů, `zdroj_id` nese jen tu poslední. Sloučené
 * upozornění proto vede na seznam nepřečtených, do rozhovoru jen to
 * s jednou zprávou (28. 9.).
 *
 * Čistá funkce, test: scripts/upozorneni.test.mjs.
 */

import {
  jeUpozorneniKRezervaci,
  jeUpozorneniNapojeni,
  jeZmenaVeZdroji,
  odkazNaChecklist,
  odkazNaSmenu,
  odkazNaZalohu,
  pocetUpozorneni,
  vyzadujePotvrzeni,
  type TeloUpozorneni,
} from './upozorneni-text.ts'

export type RadekUpozorneni = {
  druh: string
  telo: TeloUpozorneni
  shift_id?: string | null
  zdroj_typ?: string | null
  zdroj_id?: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/
const DEN = /^\d{4}-\d{2}-\d{2}$/

const jeUuid = (x: unknown): x is string => typeof x === 'string' && UUID.test(x)
const jeSlug = (x: unknown): x is string => typeof x === 'string' && SLUG.test(x)
const jeDen = (x: unknown): x is string => typeof x === 'string' && DEN.test(x)

/**
 * Stránka změny, kterou má obsluha udělat v Choice — pro zvoneček i pro
 * push (lib/komunikace/push-zprava.ts; push nemá rozsah, tak jen podle
 * pobočky z těla). NULL, když id změny nebo pobočka nemají tvar.
 */
export function odkazZmenyVeZdroji(telo: TeloUpozorneni, rozsah?: string): string | null {
  const kde = jeSlug(telo.pobocka_slug) ? telo.pobocka_slug : jeSlug(rozsah) ? rozsah : null
  if (!kde || !jeUuid(telo.zmena_id)) return null
  return `/${kde}/rezervace/zmena/${telo.zmena_id}`
}

/**
 * Cíl klepnutí na upozornění.
 *
 * `konverzace` je rozhovor, do kterého patří zpráva ze `zdroj_id`
 * u „nového vzkazu“ — dohledá ho akce (RLS pustí jen účastníka).
 * Bez něj vede „nový vzkaz“ na seznam rozhovorů.
 */
export function odkazUpozorneni(rozsah: string, z: RadekUpozorneni, konverzace?: string | null): string {
  const vychozi = `/${rozsah}/upozorneni`
  if (!jeSlug(rozsah)) return '/'
  const telo = z.telo ?? {}

  if (vyzadujePotvrzeni(z.druh)) return vychozi

  if (z.druh === 'smena.nova' || z.druh === 'smena.zmenena') {
    if (!jeDen(telo.den)) return vychozi
    return odkazNaSmenu(rozsah, { den: telo.den }, jeUuid(z.shift_id) ? z.shift_id : null)
  }

  /*
    Odmítnutí (29. 9. 2026): jde jen vedoucímu, který na tuhle konkrétní
    směnu nemusí ani plánovat na svém rozsahu (dostal ji podle práva na
    pobočce SMĚNY, ne podle toho, kde zrovna je) — proto NE odkazNaSmenu
    (ta by čekala „moje směny“), ale rovnou přehled Potvrzení směn, kde
    je vidět kdo/kdy/proč.
  */
  if (z.druh === 'smena.odmitnuta') return `/${rozsah}/smeny/potvrzeni`

  if (z.druh === 'ukol.pridelen') {
    return jeUuid(telo.ukol) ? `/${rozsah}/ukoly/ukol/${telo.ukol}` : `/${rozsah}/ukoly`
  }

  if (z.druh.startsWith('checklist.')) {
    if (!jeUuid(telo.beh)) return vychozi
    if (telo.pobocka_slug !== undefined && !jeSlug(telo.pobocka_slug)) return vychozi
    if (telo.polozka !== undefined && !jeUuid(telo.polozka)) return vychozi
    return odkazNaChecklist(rozsah, telo) ?? vychozi
  }

  if (z.druh.startsWith('zaloha.')) {
    return odkazNaZalohu(rozsah, z.druh)?.href ?? vychozi
  }

  if (z.druh === 'dochazka.zapomenuty_odchod') {
    if (jeSlug(telo.pobocka_slug) && jeUuid(telo.zamestnanec) && jeDen(telo.den)) {
      // Schválně Moje docházka, ne Zaměstnanci (29. 11. 2026): upozornění
      // dostává i sám zaměstnanec. Kdo vidí docházku ostatních, toho
      // stránka přepošle k formuláři v Zaměstnanci → Docházka.
      return `/${telo.pobocka_slug}/dochazka?doplnit=${telo.zamestnanec}&den=${telo.den}`
    }
    return vychozi
  }

  if (z.druh === 'marketing.zadost') return `/${rozsah}/marketing/schvalovani`
  if (z.druh.startsWith('marketing.')) {
    return jeUuid(telo.prispevek) ? `/${rozsah}/marketing/${telo.prispevek}` : vychozi
  }

  /*
    Ranní souhrn rezervací: na den v kalendáři. Jedna pobočka → rozsah TÉ
    pobočky (člověk ho čte třeba z jiné, kde rezervace nevidí). Víc poboček
    → rozsah, ve kterém člověk je: na firemním uvidí všechny, na pobočce
    tu svou.
  */
  if (z.druh === 'rezervace.souhrn_dne') {
    const pobocky = Array.isArray(telo.souhrn) ? telo.souhrn : []
    const jedna = pobocky.length === 1 ? pobocky[0]?.slug : undefined
    const kde = jeSlug(jedna) ? jedna : rozsah
    return jeDen(telo.den) ? `/${kde}/rezervace/den/${telo.den}` : `/${kde}/rezervace`
  }

  /*
    Změna v Choice (30. 11. 2026): na stránku TÉ změny v rozsahu pobočky
    rezervace — tam je, co a jak změnit, a tlačítko „Hotovo v Choice“.
    Bez platného id změny na rezervace pobočky (ne na detail: obsluha
    rezervace vidět nemusí, stránku změny ano).
  */
  if (jeZmenaVeZdroji(z.druh)) return odkazZmenyVeZdroji(telo, rozsah) ?? vychozi

  /*
    Akce a rezervace (2. 11. 2026): na detail v rozsahu POBOČKY té
    rezervace (stejný důvod jako u souhrnu). Sloučené „3 nové rezervace“
    nesou id jen té poslední — vedou proto na kalendář, ne do detailu.
  */
  if (jeUpozorneniKRezervaci(z.druh)) {
    const kde = jeSlug(telo.pobocka_slug) ? telo.pobocka_slug : rozsah
    if (z.druh === 'rezervace.nova' && pocetUpozorneni(telo) > 1) return `/${kde}/rezervace`
    return jeUuid(telo.rezervace_id) ? `/${kde}/rezervace/${telo.rezervace_id}` : `/${kde}/rezervace`
  }

  /*
    Výpadek a obnovení napojení (7. 11. 2026): na Napojení v rozsahu
    POBOČKY napojení — tam je „Ověřit znovu“. Jiná oblast než rezervace
    zatím upozornění neposílá; kdyby přišla, vede na obecnou stránku.
  */
  if (jeUpozorneniNapojeni(z.druh)) {
    if (telo.oblast !== 'rezervace') return vychozi
    const kde = jeSlug(telo.pobocka_slug) ? telo.pobocka_slug : rozsah
    return `/${kde}/rezervace/napojeni`
  }

  if (z.druh === 'oznameni.nova') return `/${rozsah}/vzkazy?zalozka=nastenka`

  if (z.druh === 'vzkaz.novy') {
    if (pocetUpozorneni(telo) > 1) return `/${rozsah}/vzkazy?filtr=neprectene`
    return jeUuid(konverzace) ? `/${rozsah}/vzkazy/${konverzace}` : `/${rozsah}/vzkazy`
  }

  return vychozi
}
