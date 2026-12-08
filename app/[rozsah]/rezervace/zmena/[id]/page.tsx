import Link from 'next/link'
import { redirect } from 'next/navigation'

import Sdeleni from '@/app/sdeleni'
import { getUser } from '@/lib/authz'
import { getCurrentTenantId } from '@/lib/firma'
import { odkazNaPrihlaseni } from '@/lib/prihlaseni-adresa'
import { nadpisZmeny, precistZmenu } from '@/lib/rezervace-zmena-zdroje'
import { funkceNeexistuje } from '@/lib/supabase/dotaz'
import { getServerSupabase } from '@/lib/supabase/server'

import Nadpis from '../../../nadpis'
import { HlaskaAkce } from '../../prvky'
import { PRAVA_CIST_ZMENU, smiNaPobocceZmeny, zkusPristupKeZmene } from '../../pristup'
import { KartaZmenyVeZdroji } from '../../zmena-karta'

export const dynamic = 'force-dynamic'

const VZOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Stránka jedné změny, kterou má obsluha udělat v Choice — sem vede
 * upozornění ve zvonečku i klepnutí na push („při rozkliknutí notifikace
 * otevřít apku, kde bude vidět zpráva se změnou“, Šéfík 30. 11. 2026).
 *
 * Schválně NE přes zkusPristupRezervacim: obsluha s právem „Dostávat úkoly
 * změnit rezervaci v Choice“ rezervace vidět nemusí. Vstup je proto
 * zkusPristupKeZmene (obsluha s právem, kdo rezervace čte nebo zapisuje)
 * a po načtení totéž znovu na pobočce TÉ změny — pobočka z adresy je jen
 * návrh. Druhá linie je databáze (`rezervace_zmena_zdroje`): komu změnu
 * vidět nedovolí, tomu vrátí prázdno a stránka řekne totéž, co
 * u neexistující změny.
 */
export default async function ZmenaVeZdroji({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string; id: string }>
  searchParams: Promise<{ stav?: string; chyba?: string }>
}) {
  const { rozsah, id } = await params
  const { stav, chyba } = await searchParams

  const user = await getUser()
  if (!user) redirect(await odkazNaPrihlaseni())
  const tenantId = await getCurrentTenantId()
  if (!tenantId) {
    return <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">Požádejte o pozvánku někoho, kdo firmu ve Foodtabu spravuje.</Sdeleni>
  }

  const nenalezeno = (
    <Sdeleni nadpis="Změna tu není">
      Buď neexistuje, nebo patří pobočce, kde ji vidět nemůžete. <Link href={`/${rozsah}/upozorneni`}>Zpět na upozornění</Link>
    </Sdeleni>
  )
  if (!VZOR_ID.test(id)) return nenalezeno

  const pristup = await zkusPristupKeZmene(tenantId, rozsah, PRAVA_CIST_ZMENU)
  if (pristup.stav === 'neprihlasen') redirect(await odkazNaPrihlaseni())
  if (pristup.stav === 'odepren') return nenalezeno

  const supabase = await getServerSupabase()
  const { data, error } = await supabase.rpc('rezervace_zmena_zdroje', { p_tenant: tenantId, p_zmena: id })
  if (error) {
    return funkceNeexistuje(error) ? (
      <Sdeleni nadpis="Tahle část ještě není spuštěná">
        Databáze o změnách v Choice zatím neví — čeká se na nasazení (migrace 20261202100000).
      </Sdeleni>
    ) : (
      <Sdeleni nadpis="Změnu se nepodařilo načíst">Zkuste stránku obnovit.</Sdeleni>
    )
  }
  const z = precistZmenu(data)
  if (!z || !(await smiNaPobocceZmeny(tenantId, pristup.scope, z.branchId, PRAVA_CIST_ZMENU))) return nenalezeno

  return (
    <>
      <Nadpis oci={`Provoz · Rezervace · ${z.pobocka}`} popis="Úkol pro obsluhu u tabletu rezervačního systému.">
        {nadpisZmeny(z)}
      </Nadpis>
      <div className="ds-rez" style={{ padding: '0 16px 32px' }}>
        <HlaskaAkce stav={stav} chyba={chyba} />
        <div className="ds-dnes-hlavni" style={{ maxWidth: '760px' }}>
          <KartaZmenyVeZdroji z={z} navrat="zmena" rozsah={rozsah} />
        </div>
      </div>
    </>
  )
}
