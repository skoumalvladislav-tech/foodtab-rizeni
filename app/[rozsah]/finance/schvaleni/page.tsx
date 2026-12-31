import Link from 'next/link'
import { redirect } from 'next/navigation'

import { datumACasSRokemVPasmu, ZONA_VYCHOZI } from '@/lib/cas'
import { getCurrentTenantId } from '@/lib/firma'
import { zkusPristupFinanci } from '@/lib/finance-pristup'
import { pobockaFinanci } from '@/lib/finance-rozsah'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { getServerSupabase } from '@/lib/supabase/server'
import { fakturyFirmy, pristupKFakturam } from '@/lib/faktury-pristup'
import { koruny } from '@/lib/mzdy'
import { jeVKorunach } from '@/lib/finance-parovani'
import { NAZEV_PRAVA_SCHVALOVAT } from '@/lib/schvalovani'
import Sdeleni from '@/app/sdeleni'
import SdeleniPobockyBezFirmy from '../pobocka-bez-firmy'
import Nadpis from '../../nadpis'
import Navigace from '../navigace'

export const dynamic = 'force-dynamic'

/**
 * Finance → Schválení (Finance Fáze 0, krok 4, rozhodnutí 6).
 *
 * Každé schválení peněz: kdo, kdy, kolik, co a podle čeho (majitel, právo
 * bez limitu, limit). Zapisuje databáze sama (spouště nad fakturami,
 * párováním, ručními úhradami a objednávkami) — appka tu jen čte.
 * Čte JEN MAJITEL: politika `schvalovaci_zaznamy_read` (app.is_owner).
 * Stránka to ověřuje sama hned na začátku (rám ji nezastaví).
 */

const NEJVIC = 300

const AKCE: Record<string, string> = {
  faktura_zalozena: 'Ručně založená faktura (rovnou schválená)',
  faktura_schvalena: 'Schválená faktura',
  faktura_obnovena: 'Faktura obnovená z archivu (znovu k úhradě)',
  parovani_potvrzeno: 'Spárovaná platba s fakturou',
  parovani_zruseno: 'Zrušené párování',
  rucni_uhrada: 'Ruční úhrada faktury',
  rucni_uhrada_zrusena: 'Zrušená ruční úhrada',
  objednavka_schvalena: 'Schválená objednávka',
}

type Zaznam = {
  id: string
  kdy: string
  kdo: string
  akce: string
  faktura_id: string | null
  predmet_id: string | null
  castka_haleru: number | null
  mena: string | null
  branch_id: string | null
  podle: string
  limit_haleru: number | null
  jen_pobocky: boolean
}

const karta = {
  background: 'var(--card)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-lg)',
  padding: '16px',
} as const

const th = { textAlign: 'left' as const, padding: '8px 10px', fontSize: '12px', color: 'var(--muted)', fontWeight: 500 }
const td = { padding: '10px', fontSize: '13.5px', verticalAlign: 'top' as const }

function castka(haleru: number | null, mena: string | null): string {
  if (haleru === null) return 'částka neznámá'
  return jeVKorunach(mena) ? koruny(haleru) : `${(haleru / 100).toFixed(2).replace('.', ',')} ${(mena ?? '').trim().toUpperCase()}`
}

function podle(z: Zaznam): string {
  if (z.podle === 'majitel') return 'jako majitel'
  if (z.podle === 'limit') return `limit ${z.limit_haleru === null ? '?' : koruny(Number(z.limit_haleru))}${z.jen_pobocky ? ', jen vybrané pobočky' : ''}`
  if (z.podle === 'bez_limitu') return `bez limitu${z.jen_pobocky ? ', jen vybrané pobočky' : ''}`
  if (z.podle === 'vypis_banky') return 'automaticky — platba z banky (synchronizace nebo výpis potvrzený bankou), právo se nevyžaduje'
  // Bez práva projde jen to, co právo nechce: zrušení (storno platby,
  // vrácení) — ne nové schválení.
  return z.akce.endsWith('_zruseno') || z.akce.endsWith('_zrusena')
    ? 'bez práva schvalovat — zrušení, které právo nevyžaduje (např. storno platby)'
    : 'bez práva schvalovat'
}

export default async function SchvaleniFinanci({ params }: { params: Promise<{ rozsah: string }> }) {
  const { rozsah } = await params
  const tenantId = await getCurrentTenantId()
  if (!tenantId) return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku.</Sdeleni>
  const pristup = await zkusPristupFinanci(tenantId, 'finance.read', rozsah)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'pobocka_bez_firmy') return <SdeleniPobockyBezFirmy rozsah={rozsah} />
  if (pristup.stav === 'odepren' || !pristup.ctx.jeMajitel) {
    return (
      <Sdeleni nadpis="Na tohle nemáte oprávnění">
        Seznam schválení plateb a nákupů vidí jen majitel firmy.
      </Sdeleni>
    )
  }
  // Pobočka z rozsahu: seznam je jen za celou firmu (faktury pobočku nemají,
  // schválení se zapisují za firmu) — na pobočce se nic nenačte.
  if (pobockaFinanci(pristup.scope)) {
    return (
      <Sdeleni nadpis="Schválení jsou jen za celou firmu">
        Seznam schválení plateb a nákupů je za celou firmu — otevřete pohled Celá firma.
      </Sdeleni>
    )
  }

  const supabase = await getServerSupabase()
  const { data, error } = await supabase
    .from('schvalovaci_zaznamy')
    .select('id, kdy, kdo, akce, faktura_id, predmet_id, castka_haleru, mena, branch_id, podle, limit_haleru, jen_pobocky')
    .eq('tenant_id', tenantId)
    .order('kdy', { ascending: false })
    .limit(NEJVIC)
  const zaznamy = (data ?? []) as Zaznam[]

  // Jména lidí, poboček, faktur a objednávek — jen pro zobrazení.
  const idLidi = [...new Set(zaznamy.map((z) => z.kdo))]
  const idFaktur = [...new Set(zaznamy.map((z) => z.faktura_id).filter((f): f is string => Boolean(f)))]
  const idObjednavek = [...new Set(zaznamy.filter((z) => z.akce === 'objednavka_schvalena').map((z) => z.predmet_id).filter((f): f is string => Boolean(f)))]
  const pristupFaktury = idFaktur.length > 0 ? await pristupKFakturam(tenantId) : null
  const [lideRes, pobockyRes, fakturyRes, objednavkyRes] = await Promise.all([
    idLidi.length > 0
      ? supabase.from('employees').select('user_id, full_name').eq('tenant_id', tenantId).in('user_id', idLidi)
      : Promise.resolve({ data: [], error: null }),
    supabase.from('branches').select('id, name').eq('tenant_id', tenantId),
    pristupFaktury?.stav === 'ok'
      ? fakturyFirmy(pristupFaktury, 'id, dodavatel, cislo_faktury').in('id', idFaktur)
      : Promise.resolve({ data: [], error: null }),
    idObjednavek.length > 0
      ? supabase.from('objednavky_dodavatelum').select('id, cislo').eq('tenant_id', tenantId).in('id', idObjednavek)
      : Promise.resolve({ data: [], error: null }),
  ])
  const jmena = new Map(((lideRes.data ?? []) as { user_id: string; full_name: string }[]).map((l) => [l.user_id, l.full_name]))
  const pobocky = new Map(((pobockyRes.data ?? []) as { id: string; name: string }[]).map((b) => [b.id, b.name]))
  const faktury = new Map(((fakturyRes.data ?? []) as unknown as { id: string; dodavatel: string | null; cislo_faktury: string | null }[])
    .map((f) => [f.id, [f.dodavatel, f.cislo_faktury].filter(Boolean).join(' · ') || 'faktura']))
  const objednavky = new Map(((objednavkyRes.data ?? []) as { id: string; cislo: string }[]).map((o) => [o.id, `objednávka ${o.cislo}`]))

  return (
    <Navigace rozsah={rozsah}>
      <Nadpis
        oci="Finance"
        popis={`Kdo kdy pustil peníze z firmy: schválené faktury, spárované a ručně zapsané platby, schválené objednávky — s částkou a s tím, podle čeho to smel (právo „${NAZEV_PRAVA_SCHVALOVAT}“, limit). Vidí jen majitel.`}
      >
        Schválení
      </Nadpis>
      <div style={{ padding: '16px', paddingBottom: '32px', display: 'grid', gap: '12px', maxWidth: '1100px' }}>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <Link href={`/${rozsah}/finance/platby`} className="ft-tl ft-tl-male">← Platby</Link>
        </div>
        {error ? (
          <p role="alert" style={{ margin: 0, fontSize: '13px', color: 'var(--bad)' }}>Seznam se nepodařilo načíst — zkuste stránku obnovit.</p>
        ) : zaznamy.length === 0 ? (
          <div style={karta}>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted)' }}>
              Zatím nikdo nic neschválil. Záznam vzniká při každém schválení faktury, párování platby, ruční úhradě
              a schválení objednávky (automatika banky bez přihlášeného a příjem faktur se nezapisují — to není schválení člověkem).
            </p>
          </div>
        ) : (
          <div style={{ ...karta, padding: 0, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--line)' }}>
                  <th style={th}>Kdy</th>
                  <th style={th}>Kdo</th>
                  <th style={th}>Co</th>
                  <th style={{ ...th, textAlign: 'right' }}>Částka</th>
                  <th style={th}>Podle čeho</th>
                  <th style={th}>Pobočka účtu</th>
                </tr>
              </thead>
              <tbody>
                {zaznamy.map((z) => (
                  <tr key={z.id} style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>
                      {datumACasSRokemVPasmu(z.kdy, pristup.ctx.tenant.timezone || ZONA_VYCHOZI)}
                    </td>
                    <td style={td}>{jmena.get(z.kdo) ?? 'člověk mimo firmu'}</td>
                    <td style={td}>
                      {AKCE[z.akce] ?? z.akce}
                      <br />
                      <small style={{ color: 'var(--muted)' }}>
                        {z.faktura_id ? faktury.get(z.faktura_id) ?? 'faktura' : z.predmet_id ? objednavky.get(z.predmet_id) ?? '' : ''}
                      </small>
                    </td>
                    <td style={{ ...td, textAlign: 'right', fontFamily: 'ui-monospace, monospace', whiteSpace: 'nowrap' }}>
                      {castka(z.castka_haleru === null ? null : Number(z.castka_haleru), z.mena)}
                    </td>
                    <td style={td}>{podle(z)}</td>
                    <td style={td}>{z.branch_id ? pobocky.get(z.branch_id) ?? 'pobočka' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {zaznamy.length >= NEJVIC ? (
          <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)' }}>Ukázáno {NEJVIC} nejnovějších schválení.</p>
        ) : null}
      </div>
    </Navigace>
  )
}
