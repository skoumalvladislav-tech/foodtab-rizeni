import Link from 'next/link'
import { redirect } from 'next/navigation'

import { getCurrentTenantId } from '@/lib/firma'
import { smiSpravovatUctyFirmy, zkusPristupFinanci } from '@/lib/finance-pristup'
import { canSee, TENANT_SCOPE_SEGMENT } from '@/lib/authz'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { getServerSupabase } from '@/lib/supabase/server'
import { nactiFinanceKpi, type DvojiceTrendu, type FinanceKpi } from '@/lib/finance-kpi'
import { popisZdrojeTrzeb, zmenaTrendu } from '@/lib/finance-kpi-vypocet'
import { nactiKombinovanyCashflowGraf } from '@/lib/finance-rolling-prehled'
import { nactiPolozkyKPozornosti, type PolozkaPozornosti } from '@/lib/finance-pozornost'
import { prazdnoPozornosti } from '@/lib/faktury-brana'
import { pobockaFinanci, POZNAMKA_FIREMNI } from '@/lib/finance-rozsah'
import {
  hlaskaBezUctuPobocky,
  KRATCE_PRES_FIREMNI_UCET,
  nactiFiremniUcet,
  nactiPobockyBezUctu,
  nactiUctyMimoPobocek,
  platiPresFiremniUcet,
  pobockyProKpi,
  type PobockyBezUctu as VysledekBezUctu,
} from '@/lib/finance-ucty-pobocek'
import { hraniceMesice, popisRozsahu, predchoziMesic, srovnaniMesice } from '@/lib/finance-obdobi'
import { ZONA_VYCHOZI } from '@/lib/cas'
import { provozniDen } from '@/lib/pokladna-cas'
import { pokladnaPatriPobocce } from '@/lib/pokladna-trzby'
import { koruny } from '@/lib/mzdy'
import Sdeleni from '@/app/sdeleni'
import SdeleniPobockyBezFirmy from './pobocka-bez-firmy'
import PobockyBezUctu from './pobocky-bez-uctu'
import DataTable from '@/components/ui/DataTable'
import StatusIndicator from '@/components/ui/StatusIndicator'
import Badge from '@/components/ui/Badge'
import LineChart from '@/components/ui/LineChart'
import HorizontalBarChart from '@/components/ui/HorizontalBarChart'
import Nadpis from '../nadpis'
import Navigace from './navigace'
import FinanceKpiKarta, { type TrendKpi, type JednotkaTrendu } from './kpi-karta'

export const dynamic = 'force-dynamic'

/**
 * Finance — Přehled.
 *
 * Dashboard podle rozvržení, které Šéfík poslal 3. 10. 2026 (KPI karty
 * s trendem, graf vývoje zůstatku, graf nákladů podle kategorie,
 * „co vyžaduje pozornost", stav integrací) — layout a grafy, barvy
 * beze změny (`app/_tokeny.css`, zadání appky). Čísla jsou pořád
 * jen to, co appka SKUTEČNĚ spočítala (`lib/finance-kpi.ts`,
 * `lib/finance-rolling-prehled.ts`, `lib/finance-pozornost.ts`) —
 * žádná ukázková/vymyšlená hodnota.
 *
 * Karty SE NESCHOVÁVAJÍ, když appka nemá číslo — zobrazí „–" (stejný
 * vzor jako „Neúplné"/„–" u receptur). Jediná výjimka je „Náklady
 * práce": tu appka vynechá úplně, protože její nepřítomnost je dána
 * chybějícím oprávněním `payroll.read` (`finance.read` ho nezaručuje),
 * ne chybějícími daty — schovaná karta tu znamená „na tohle nemáte
 * právo", ne „appka nemá co počítat".
 *
 * POBOČKA (Šéfík 13. 10. 2026: „mám otevřený Bernard Bar, budou vidět
 * finance, které se týkají jen Bernard Baru"): na rozsahu pobočky je
 * každé číslo jen za ni (`pobockaFinanci`, lib/finance-kpi.ts) — nadpis
 * nese její jméno, firemní řádky (společný účet, faktury) tu nejsou
 * a nerozpočítávají se, odkazy na obrazovky jen pro celou firmu
 * (Kontakty, Faktury, Import, AI analytik) se nekreslí. Stav integrací
 * ukazuje jen pokladny, které posílají tržby TÉHLE pobočky. Kdo sem smí,
 * hlídá finance/layout.tsx (finance.read za celou firmu).
 */

const karta = {
  background: 'var(--card)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-lg)',
  padding: '16px',
} as const

function sousedniMesic(mesic: string, posun: 1 | -1): string {
  const [y, m] = mesic.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + posun, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function nazevMesice(mesic: string): string {
  const d = new Date(`${mesic}-01T00:00:00Z`)
  const popis = new Intl.DateTimeFormat('cs-CZ', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d)
  return popis.charAt(0).toUpperCase() + popis.slice(1)
}

/** Zkrácený tvar pro osu grafu — „1,2 mil. Kč" / „600 tis. Kč", ne celé číslo. */
function zkratka(haleru: number): string {
  const kc = haleru / 100
  if (Math.abs(kc) >= 1_000_000) return `${(kc / 1_000_000).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} mil. Kč`
  if (Math.abs(kc) >= 1_000) return `${(kc / 1_000).toLocaleString('cs-CZ', { maximumFractionDigits: 0 })} tis. Kč`
  return koruny(haleru)
}

function kratkyDen(isoDatum: string): string {
  const [, m, d] = isoDatum.split('-')
  return `${Number(d)}. ${Number(m)}.`
}

/** Zobrazitelná hodnota KPI procenta — „–", když appka nemá podklad (ne 0 %, to by byla lež). */
function procentoNeboPomlcka(hodnota: number | null): string {
  return hodnota !== null ? `${hodnota.toFixed(1).replace('.', ',')} %` : '–'
}

/**
 * Procentuální/bodová změna aktuálního okna trendu vůči předchozímu —
 * `null`, když se nesrovnává (`lib/finance-kpi-vypocet.ts`) nebo je
 * nulový základ.
 */
function trend(dvojice: DvojiceTrendu | null, jednotka: JednotkaTrendu, rustJeDobre: boolean): TrendKpi {
  const zmena = zmenaTrendu(dvojice, jednotka)
  return zmena === null ? null : { zmena, jednotka, rustJeDobre }
}

/** Dnešní PROVOZNÍ den (od 05:00, jako tržby z pokladen) — podle něj výchozí a rozběhnutý měsíc. */
function provozniDnes(): string {
  return provozniDen(Date.now(), '05:00', ZONA_VYCHOZI)
}

const STAV_INTEGRACE: Record<string, { stav: 'aktivni' | 'neaktivni' | 'cekajici' | 'chyba'; text: string }> = {
  pripojeno: { stav: 'aktivni', text: 'Připojeno' },
  pripojuje_se: { stav: 'cekajici', text: 'Připojuje se' },
  vyzaduje_pozornost: { stav: 'cekajici', text: 'Vyžaduje pozornost' },
  chyba: { stav: 'chyba', text: 'Chyba' },
  nepripojeno: { stav: 'neaktivni', text: 'Čeká na připojení' },
  odpojeno: { stav: 'neaktivni', text: 'Odpojeno' },
}

export default async function FinancePrehled({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ mesic?: string }>
}) {
  const { rozsah } = await params
  const { mesic: mesicParam } = await searchParams

  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>

  const pristup = await zkusPristupFinanci(tenantId, 'finance.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'pobocka_bez_firmy') return <SdeleniPobockyBezFirmy rozsah={rozsah} />
  if (pristup.stav === 'odepren') {
    return <Sdeleni nadpis="Na tohle nemáte oprávnění">Finance vidí ten, kdo má právo „Vidět finanční přehled“.</Sdeleni>
  }

  // `null` = celá firma; jinak id pobočky z adresy — každé číslo jen za ni.
  const pobocka = pobockaFinanci(pristup.scope)
  const naPobocce = pobocka !== null
  const nazevPobocky = pristup.scope.branchName ?? 'Pobočka'
  // Odkaz na obrazovku celé firmy jen tomu, kdo na „Celou firmu" smí (jako JenProFirmu).
  const smiNaFirmu = pristup.ctx.membership.scope === 'tenant'

  // Provozní den v pásmu appky (ne UTC, ne kalendářní) — kolem půlnoci by
  // jinak výchozí i „rozběhnutý" měsíc ujely o den proti tržbám z pokladen.
  const dnes = provozniDnes()
  const mesic = mesicParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(mesicParam) ? mesicParam : dnes.slice(0, 7)
  const mesicPredchozi = predchoziMesic(mesic)
  // Hodnoty karet za celý měsíc; trend u rozběhnutého měsíce srovnává
  // 1. až včerejšek s týmiž dny minulého (1.–13. 10. proti 1.–13. 9.),
  // uzavřený celý s celým, první den měsíce nic — lib/finance-obdobi.ts.
  // Do 14. 10. 2026 se půlka měsíce srovnávala s celým minulým a tržby
  // vždycky „padaly" (v produkci −47 % u Bernard Baru, −56,5 % za firmu).
  const srovnani = srovnaniMesice(mesic, dnes)
  const srovnaniS = srovnani.druh === 'stejne_dny' ? popisRozsahu(srovnani.predchozi) : nazevMesice(mesicPredchozi)

  const supabase = await getServerSupabase()
  const branchesRes = await supabase
    .from('branches')
    .select('id, name')
    .eq('tenant_id', tenantId)
    .eq('active', true)
    .is('deleted_at', null)
  // Chyba dotazu NENÍ „firma nemá pobočky" (dodatek 3d, jako Rozpočty):
  // KPI nad prázdným seznamem by tiše ukázaly nuly. `null` = KPI se
  // nepočítají a stránka řekne „Přehled se nepodařilo načíst.".
  const branches = pobockyProKpi(branchesRes)

  const [kpi, bodyGrafu, pozornost, integraceRes, bezUctu, smiSpravovatUcty, mimoPobocky, firemni] = await Promise.all([
    branches === null
      ? Promise.resolve<FinanceKpi | null>(null)
      : nactiFinanceKpi(tenantId, pristup.ctx, branches, hraniceMesice(mesic), hraniceMesice(mesicPredchozi), srovnani, pobocka).catch((): FinanceKpi | null => null),
    nactiKombinovanyCashflowGraf(tenantId, 'zakladni', pobocka).catch(() => []),
    nactiPolozkyKPozornosti(tenantId, rozsah, canSee(pristup.ctx, 'faktury.read'), pobocka)
      .catch(() => ({ polozky: [] as PolozkaPozornosti[], hlaska: prazdnoPozornosti({ stav: 'chyba_dotazu' }) })),
    supabase.from('integrace_pripojeni').select('id, oblast, poskytovatel, nazev, stav, branch_id, externi_ucet').eq('tenant_id', tenantId).is('odpojeno_kdy', null).order('oblast'),
    // Celá firma: aktivní pobočky bez aktivního účtu — jedna definice pro
    // všechny Finance (pobocky_bez_aktivniho_uctu, krok 3). Na pobočce to
    // řeší KPI (`pobockaBezUctu`) touž funkcí.
    naPobocce
      ? Promise.resolve<VysledekBezUctu | null>(null)
      : nactiPobockyBezUctu((fn, argumenty) => supabase.rpc(fn, argumenty), tenantId),
    smiSpravovatUctyFirmy(tenantId, pristup.ctx),
    // Celá firma: účty na vypnuté nebo smazané pobočce — jejich platby
    // nejsou v Cashflow ani v součtech po pobočkách (krok 3).
    naPobocce ? Promise.resolve(null) : nactiUctyMimoPobocek(supabase, tenantId),
    // Platí firma přes firemní účet (dodatek 3d)? Celá firma: vysvětlení
    // místo varování; pobočka: „platby můžou chodit přes firemní účet".
    nactiFiremniUcet((fn, argumenty) => supabase.rpc(fn, argumenty), tenantId),
  ])
  const presFiremni = platiPresFiremniUcet(firemni)

  type Pripojeni = { id: string; oblast: string; poskytovatel: string; nazev: string; stav: string; branch_id: string | null; externi_ucet: unknown }
  // Na pobočce jen pokladny, které posílají JEJÍ tržby (vlastní připojení,
  // nebo firemní s provozovnou přiřazenou téhle pobočce). Banka, účetnictví
  // a e-mail dokladů jsou napojení celé firmy — pod pobočkou nemají co dělat.
  const integrace = ((integraceRes.data ?? []) as Pripojeni[])
    .filter((i) => pobocka === null || (i.oblast === 'pokladna' && pokladnaPatriPobocce(i, pobocka)))
  const zaklad = `/${rozsah}/finance`
  const smiVidetMzdy = canSee(pristup.ctx, 'payroll.read')

  return (
    <Navigace rozsah={rozsah}>
      <Nadpis
        oci="Finance"
        popis={
          naPobocce
            ? `Jen ${nazevPobocky}: tržby z její pokladny, peníze z jejích účtů — appka počítá, nikdy neodhaduje.`
            : 'Tržby z pokladen, peníze ze zapsaných plateb a výsledovky — appka počítá, nikdy neodhaduje.'
        }
        vpravo={
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <Link href={`${zaklad}?mesic=${mesicPredchozi}`} className="ft-tl">← Dřívější</Link>
            <span style={{ fontSize: '13.5px', fontWeight: 600 }}>{nazevMesice(mesic)}</span>
            <Link href={`${zaklad}?mesic=${sousedniMesic(mesic, 1)}`} className="ft-tl">Pozdější →</Link>
          </div>
        }
      >
        {naPobocce ? `Přehled — ${nazevPobocky}` : 'Přehled'}
      </Nadpis>

      {/* containerType: karty `.ds-kpi-mrizka` se skládají podle šířky obsahu (@container) — bez kontejneru zůstaly na telefonu čtyři vedle sebe. */}
      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '16px', containerType: 'inline-size' }}>
        {naPobocce ? <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>{POZNAMKA_FIREMNI}</p> : null}

        {/* Celá firma: které aktivní pobočky nemají aktivní účet a že jejich platby v součtech po pobočkách nejsou (krok 3, bod 1). */}
        {bezUctu ? <PobockyBezUctu vysledek={bezUctu} firemni={firemni} smiPrirazovat={smiSpravovatUcty} mimoPobocky={mimoPobocky} /> : null}
        {/* Pobočka bez účtu: kde se účet přiřazuje, jen tomu, kdo to smí (krok 3, bod 5); u firmy s firemním účtem jen klidná věta (dodatek 3d). */}
        {naPobocce && kpi?.pobockaBezUctu ? (
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>{hlaskaBezUctuPobocky(smiSpravovatUcty, firemni)}</p>
        ) : null}

        {kpi ? (
          <div className="ds-kpi-mrizka">
            {/* Trendy všech karet ze stejných oken (lib/finance-kpi-vypocet.ts) — `null` (první den měsíce, budoucí měsíc…) = bez šipky i popisku „vs.". */}
            {/* Tržby bez dat „–" s důvodem, ne 0 Kč — to by tvrdilo, že se nic neprodalo. */}
            <FinanceKpiKarta
              ikona="mince" titulek="Tržby" hodnota={kpi.trzbyMajiData ? koruny(kpi.trzbyHaleru) : '–'}
              zdroj={popisZdrojeTrzeb(kpi, naPobocce)}
              trend={trend(kpi.trendTrzby, '%', true)}
              srovnaniS={srovnaniS}
            />
            {/* Pobočka bez vlastního účtu cashflow NEMÁ — „0 Kč" by tvrdilo, že se nic nepohnulo. Platí-li přes firemní účet, řekne se to (dodatek 3d). */}
            <FinanceKpiKarta
              ikona="blesk" titulek="Cashflow" hodnota={kpi.pobockaBezUctu ? '–' : koruny(kpi.cashflowHaleru)}
              zdroj={
                kpi.pobockaBezUctu
                  ? (presFiremni ? KRATCE_PRES_FIREMNI_UCET : 'pobočka nemá aktivní platební účet')
                  : naPobocce ? 'příjmy − výdaje z účtů pobočky' : 'příjmy − výdaje z plateb'
              }
              trend={trend(kpi.trendCashflow, '%', true)}
              srovnaniS={srovnaniS}
            />
            <FinanceKpiKarta
              ikona="vidlicka" titulek="Foodcost" hodnota={procentoNeboPomlcka(kpi.foodcostProcento)}
              // Na pobočce „–" s důvodem (za celou firmu beze změny).
              zdroj={naPobocce && kpi.foodcostProcento === null ? 'bez prodejů jídel se spárovanou recepturou' : undefined}
              trend={trend(kpi.trendFoodcost, 'p. b.', false)}
              srovnaniS={srovnaniS}
            />
            <FinanceKpiKarta
              ikona="napoj" titulek="Beverage cost" hodnota={procentoNeboPomlcka(kpi.beverageCostProcento)}
              zdroj={naPobocce && kpi.beverageCostProcento === null ? 'bez prodejů nápojů se spárovanou recepturou' : undefined}
              trend={trend(kpi.trendBeverageCost, 'p. b.', false)}
              srovnaniS={srovnaniS}
            />
            {smiVidetMzdy ? (
              <FinanceKpiKarta
                ikona="lide" titulek="Náklady práce" hodnota={procentoNeboPomlcka(kpi.nakladyPraceProcento)}
                // Náklad na člověka = to větší z vyděláno a záloh (lib/naklady-lidi.ts, otázka 290) —
                // tak jsou v nákladech i zálohy majitele a vedení bez sazby.
                // Na pobočce lidé s DOMOVSKOU pobočkou (vydelky_prehled) — viz ROZHODNOUT v lib/finance-kpi.ts.
                // „–" musí říct proč, jinak by popisek vedle pomlčky vypadal jako výše mezd.
                zdroj={
                  !naPobocce
                    ? 'mzdy podle docházky, nebo zálohy, když jsou vyšší'
                    : kpi.nakladyPraceProcento !== null
                      ? `lidé s domovskou pobočkou „${nazevPobocky}“: mzdy, nebo zálohy, když jsou vyšší`
                      : !kpi.trzbyMajiData
                        ? 'bez tržeb pobočky to nejde spočítat'
                        : 'tržby pobočky za tento měsíc chybí nebo nejsou úplné'
                }
                // Mzdy jsou jen po celých měsících — trend jen u uzavřeného měsíce.
                trend={trend(kpi.trendNakladyPrace, 'p. b.', false)}
                srovnaniS={srovnaniS}
              />
            ) : null}
          </div>
        ) : (
          <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>Přehled se nepodařilo načíst.</p>
        )}

        <div style={{ display: 'grid', gap: '16px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))' }}>
          <div style={{ ...karta, minWidth: 0 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: '15px' }}>Vývoj zůstatku</h2>
            <LineChart
              body={bodyGrafu.map((b) => ({ popisek: kratkyDen(b.tydenOd), hodnotaHaleru: b.zustatekHaleru, budouci: b.budouci }))}
              formatovatOsu={zkratka}
              formatovatHodnotu={koruny}
              prazdno={
                naPobocce
                  ? kpi?.pobockaBezUctu && presFiremni
                    ? 'Pobočka nemá vlastní aktivní účet a platí přes firemní účet, takže appka její zůstatek nezná — zůstatek firemního účtu je v přehledu za celou firmu.'
                    : 'Pobočka zatím nemá vlastní aktivní platební účet, takže appka její zůstatek nezná. Účty celé firmy jsou v pohledu Celá firma.'
                  : 'Zatím bez platebních účtů nebo transakcí.'
              }
            />
          </div>
          <div style={{ ...karta, minWidth: 0 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: '15px' }}>Náklady podle kategorie</h2>
            <HorizontalBarChart
              radky={(kpi?.nakladyPodleKategorie ?? []).map((r) => ({
                klic: r.kategorie, popisek: r.nazev, hodnota: r.castkaHaleru, zformatovanaHodnota: koruny(r.castkaHaleru),
              }))}
              prazdno={
                kpi?.pobockaBezUctu
                  ? presFiremni
                    ? 'Pobočka platí přes firemní účet — náklady z jeho plateb jsou v přehledu za celou firmu.'
                    : 'Pobočka zatím nemá aktivní platební účet — náklady z plateb za ni appka nemá.'
                  : 'Zatím žádné kategorizované náklady za tohle období.'
              }
            />
            {/* Fáze 0, krok 5: náklady z přijatých faktur po kategoriích jsou ve Fakturách (jen za celou firmu).
                ROZHODNOUT (otázka 187): karta tady dál třídí PLATBY pevným výčtem (transakce.kategorie, Rozpočty);
                sjednocení s číselníkem kategorií nákladů je samostatný krok. */}
            {!naPobocce ? (
              <p style={{ margin: '12px 0 0', fontSize: '13px', color: 'var(--muted)', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <span>Tady jsou náklady z plateb.</span>
                {canSee(pristup.ctx, 'faktury.read') ? (
                  <Link href={`/${rozsah}/finance/faktury/prehledy/kategorie`}>Náklady z faktur podle kategorie →</Link>
                ) : null}
                <Link href={`/${rozsah}/finance/kategorie-nakladu`}>Kategorie nákladů →</Link>
              </p>
            ) : null}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
          <div style={{ ...karta, flex: '2 1 420px', minWidth: 0 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: '15px' }}>Co vyžaduje pozornost</h2>
            <DataTable<PolozkaPozornosti>
              zebra
              klicRadku={(r) => r.klic}
              // Na pobočce se seznam nenačítá (faktury pobočku nemají) — neříkat „nic", když se nehledalo.
              // Zavřené Faktury nebo chyba dotazu: říct proč, ne „nic" (kontrola 19. 10.).
              prazdno={naPobocce ? 'Párování plateb s fakturami a kontrola faktur jsou v pohledu Celá firma.' : (pozornost.hlaska ?? 'Nic nevyžaduje pozornost.')}
              sloupce={[
                { klic: 'popis', hlavicka: 'Popis', vykresli: (r) => r.popis },
                { klic: 'stredisko', hlavicka: 'Středisko', vykresli: (r) => r.stredisko },
                { klic: 'castka', hlavicka: 'Částka', zarovnaniVpravo: true, vykresli: (r) => <span style={{ fontFamily: 'ui-monospace, monospace' }}>{koruny(r.castkaHaleru)}</span> },
                { klic: 'stav', hlavicka: 'Stav', vykresli: (r) => <Badge tone={r.stav === 'nutne' ? 'danger' : 'warning'}>{r.stav === 'nutne' ? 'Nutné' : 'Ke zpracování'}</Badge> },
                { klic: 'akce', hlavicka: '', vykresli: (r) => <Link href={r.akceHref} className="ft-tl ft-tl-male">{r.akceText}</Link> },
              ]}
              radky={pozornost.polozky}
            />
          </div>

          <div style={{ ...karta, flex: '1 1 260px', minWidth: 0 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: '15px' }}>{naPobocce ? 'Pokladny pobočky' : 'Stav integrací'}</h2>
            {integrace.length === 0 ? (
              <p style={{ margin: 0, fontSize: '13.5px', color: 'var(--muted)' }}>
                {naPobocce ? 'K téhle pobočce zatím není připojená ani přiřazená žádná pokladna.' : 'Zatím žádná připojení.'}
              </p>
            ) : (
              <div style={{ display: 'grid', gap: '10px' }}>
                {integrace.map((i) => {
                  const popis = STAV_INTEGRACE[i.stav] ?? { stav: 'neaktivni' as const, text: i.stav }
                  return (
                    <StatusIndicator key={i.id} stav={popis.stav}>
                      {(i.nazev || i.poskytovatel)} — {popis.text}
                    </StatusIndicator>
                  )
                })}
              </div>
            )}
            {/* Integrace patří celé firmě (JenProFirmu) — z pobočky rovnou na firemní správu. */}
            {naPobocce ? (
              smiNaFirmu ? (
                <div style={{ marginTop: '14px' }}>
                  <Link href={`/${TENANT_SCOPE_SEGMENT}/finance/integrace`} className="ft-tl">Správa integrací (celá firma) →</Link>
                </div>
              ) : null
            ) : (
              <div style={{ marginTop: '14px' }}>
                <Link href={`${zaklad}/integrace`} className="ft-tl">Správa integrací →</Link>
              </div>
            )}
          </div>
        </div>

        {/* Na pobočce jen to, co pobočka má: import výpisů, Kontakty, Faktury a AI analytik patří celé firmě. */}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <Link href={`${zaklad}/platby`} className="ft-tl">Zapsat platbu</Link>
          {naPobocce ? null : (
            <>
              <Link href={`${zaklad}/platby/import`} className="ft-tl">Importovat výpis (CSV)</Link>
              <Link href={`${zaklad}/kontakty`} className="ft-tl">Kontakty</Link>
              <Link href={`${zaklad}/faktury`} className="ft-tl">Faktury</Link>
              <Link href={`${zaklad}/analytik`} className="ft-tl">Zeptat se AI analytika</Link>
            </>
          )}
        </div>
      </div>
    </Navigace>
  )
}
