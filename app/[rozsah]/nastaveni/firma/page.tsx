import { redirect } from 'next/navigation'

import { getCurrentTenantId, zkusPristup } from '@/lib/firma'
import { provozniDen } from '@/lib/provozni-den'
import {
  predmetPrehledu,
  textPrehledu,
  type PrehledPobocky,
} from '@/lib/ranni-prehled'
import { posunDatum } from '@/lib/provozni-den'
import { naSazbyJsou } from '@/lib/sazby-mzdy'
import { DotazSelhal, funkceNeexistuje, sloupecNeexistuje } from '@/lib/supabase/dotaz'
import { getServerSupabase } from '@/lib/supabase/server'
import Sdeleni from '@/app/sdeleni'
import Nadpis from '../../nadpis'
import {
  ulozitDulezitouZmenu,
  ulozitPrestavku,
  ulozitRanniEmail,
  ulozitSazby,
  ulozitZapomenutyOdchod,
} from './akce'

export const dynamic = 'force-dynamic'

/**
 * Nastavení → Firma
 *
 * Zatím jen ranní přehled (docs/kiosek-pin-zalohy-zadani.md, oddíl 8).
 * Ostatní nastavení firmy sem přibudou.
 *
 * VÝCHOZÍ HODNOTY JSOU PRÁZDNÉ. Žádnou adresu ani hodinu si aplikace
 * nevymýšlí — prázdný seznam znamená, že se neposílá, ne že se posílá
 * někam, kam si to nikdo nepřál.
 */

type Pobocka = {
  id: string
  name: string
  ranni_email_komu: string[] | null
}

export default async function NastaveniFirma({
  params,
  searchParams,
}: {
  params: Promise<{ rozsah: string }>
  searchParams: Promise<{ chyba?: string; ulozeno?: string; nahled?: string }>
}) {
  const { rozsah } = await params
  const { chyba, ulozeno, nahled } = await searchParams

  const tenantId = await getCurrentTenantId()
  if (!tenantId) {
    return (
      <Sdeleni nadpis="Účet zatím nepatří k žádné firmě">
        Požádejte o pozvánku někoho, kdo firmu ve Foodtabu spravuje.
      </Sdeleni>
    )
  }

  const pristup = await zkusPristup(tenantId, 'settings.manage', rozsah)
  if (pristup.stav === 'neprihlasen') redirect('/prihlaseni')
  if (pristup.stav === 'odepren') {
    return (
      <Sdeleni nadpis="Sem nemáte přístup">
        Nastavení firmy spravuje ten, kdo má právo <code>settings.manage</code>.
      </Sdeleni>
    )
  }

  const supabase = await getServerSupabase()

  /*
    Dotaz se schválně nedělá přes `seznam()`: ten chybu zabalí do
    DotazSelhal a kód se dostane na `kod`, ne na `code`. Rozpoznávání
    nenasazené migrace by tím tiše přestalo fungovat a obrazovka by
    místo „čeká na nasazení“ padala na 500 — právě to se stalo.
  */
  const { data: pobockyData, error: chybaPobocek } = await supabase
    .from('branches')
    .select('id, name, ranni_email_komu')
    .eq('tenant_id', tenantId)
    .is('deleted_at', null)
    .eq('active', true)
    .order('name')

  if (chybaPobocek && !sloupecNeexistuje(chybaPobocek)) {
    throw new DotazSelhal('pobočky firmy', chybaPobocek)
  }
  const pobocky = chybaPobocek ? null : ((pobockyData ?? []) as Pobocka[])

  const { data: nastaveni } = await supabase
    .from('tenant_settings')
    .select('ranni_email_kdy, zapomenuty_odchod_hodin, zapomenuty_odchod_kdy, prestavka_minut, prestavka_od_minut, prestavka_platna_od')
    .eq('tenant_id', tenantId)
    .maybeSingle()

  /*
    „Důležitá změna směny“ (migrace 20260919120000). ČTE SE ZVLÁŠŤ a
    tolerantně, ne přidáním do výběru výše: kód se nasazuje sám, migrace
    ručně, a sloupec bez nasazené migrace (nebo bez grantu) by shodil
    celou stránku Firma na 500 — přesně to se 19. 9. stalo se sloupci
    pobočky. Chybí-li, formulář se neukáže a stránka funguje dál.
  */
  const { data: dulezitaData, error: chybaDulezita } = await supabase
    .from('tenant_settings')
    .select('smeny_dulezita_hodin')
    .eq('tenant_id', tenantId)
    .maybeSingle()
  const maDulezitou = !chybaDulezita
  const dulezitaHodin =
    (dulezitaData as { smeny_dulezita_hodin?: number | null } | null)?.smeny_dulezita_hodin ?? null

  /*
    Hodinové sazby v čistém / v hrubém (migrace 20261205100000). Taky
    zvlášť: bez nasazené migrace se oddíl neukáže a stránka běží dál.
    Jiná chyba padá — tichý výchozí „v hrubém“ by tu vypadal jako
    uložená volba.
  */
  const { data: sazbyData, error: chybaSazeb } = await supabase
    .from('tenant_settings')
    .select('sazby_jsou')
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (chybaSazeb && !sloupecNeexistuje(chybaSazeb)) {
    throw new DotazSelhal('nastavení sazeb', chybaSazeb)
  }
  const maSazby = !chybaSazeb
  const sazby = naSazbyJsou((sazbyData as { sazby_jsou?: unknown } | null)?.sazby_jsou)

  if (pobocky === null) {
    return (
      <>
        <Nadpis oci="Nastavení" popis="Co platí pro celou firmu.">
          Firma
        </Nadpis>
        <div style={{ padding: '16px' }}>
          <p style={ramecek}>
            <strong>Tahle obrazovka čeká na nasazení databáze.</strong>{' '}
            Ranní přehled přibude migrací{' '}
            <code>20260901230000_ranni_prehled</code>.
          </p>
        </div>
      </>
    )
  }

  const cas = (nastaveni?.ranni_email_kdy as string | null) ?? ''

  /*
    Hranice a hodina pro zapomenutý odchod. Sloupce přibývají migrací
    20260902080000; než projde, dotaz je nevrátí a berou se výchozí
    hodnoty ze zadání.
  */
  const zapomenutyHodin =
    (nastaveni as { zapomenuty_odchod_hodin?: number } | null)?.zapomenuty_odchod_hodin ?? 20
  const zapomenutyKdy =
    (nastaveni as { zapomenuty_odchod_kdy?: string } | null)?.zapomenuty_odchod_kdy ?? '09:00'

  // Přestávky — výchozí hodnoty viz prestavky-pausalem.md, oddíl 1.
  const nastaveniTyped = nastaveni as {
    prestavka_minut?: number
    prestavka_od_minut?: number
    prestavka_platna_od?: string | null
  } | null
  const prestavkaMinut = nastaveniTyped?.prestavka_minut ?? 30
  const prestavkaOdHodin = ((nastaveniTyped?.prestavka_od_minut ?? 360) / 60).toString()
  // Předvyplnit dneškem, jak nařizuje zadání.
  const dnesIso = new Date().toISOString().slice(0, 10)
  const prestavkaPlatnaOd = nastaveniTyped?.prestavka_platna_od ?? dnesIso

  /* --- náhled -------------------------------------------------------
     Ukazuje, co by ráno odešlo za VČEREJŠÍ provozní den. Neposílá nic.
     Bez náhledu se dá jediné: nastavit adresu a čekat do rána, jestli
     něco přijde a jestli to bude dávat smysl.
  */
  let nahledText: string | null = null
  if (nahled === 'ano' && pobocky.length > 0) {
    const dnes = await provozniDen(pobocky[0].id)
    const vcera = dnes ? posunDatum(dnes, -1) : null
    if (vcera) {
      const { data, error } = await supabase.rpc('ranni_prehled', {
        p_tenant: tenantId,
        p_den: vcera,
      })
      if (error && !funkceNeexistuje(error)) throw error
      if (!error) {
        const radky = (data ?? []) as PrehledPobocky[]
        nahledText =
          radky.length === 0
            ? 'Za včerejšek není co poslat.'
            : `Předmět: ${predmetPrehledu(vcera, radky)}\n\n${textPrehledu(vcera, radky)}`
      }
    }
  }

  return (
    <>
      <Nadpis
        oci="Nastavení"
        popis="Co platí pro celou firmu. Zatím ranní přehled; ostatní přibude."
      >
        Firma
      </Nadpis>

      <div style={{ padding: '16px', paddingBottom: '32px', maxWidth: '720px' }}>
        {chyba ? <p className="hlaska-chyba">{chyba}</p> : null}
        {ulozeno === 'email' ||
        ulozeno === 'zapomenuty' ||
        ulozeno === 'prestavka' ||
        ulozeno === 'dulezita' ||
        ulozeno === 'sazby' ? (
          <p style={{ margin: '0 0 16px', fontSize: '14px', color: 'var(--dobre)' }}>
            Uloženo.
          </p>
        ) : null}

        <h2 style={nadpis}>Ranní přehled</h2>
        <p style={popis}>
          Souhrn za <strong>minulý provozní den</strong> — kdo skončil ve
          2:15, patří do včerejška. Jsou v něm jen počty a částky za
          pobočku; jména, příchody a částky po lidech zůstávají
          v aplikaci. E-mail leží v cizí schránce a osobní údaje by tím
          z aplikace odešly nadobro.
        </p>
        <p style={popis}>
          Dokud není vyplněný čas a aspoň jedna adresa,{' '}
          <strong>neposílá se nic</strong>.
        </p>

        {pobocky.map((p) => (
          <form
            key={p.id}
            action={ulozitRanniEmail}
            style={{ ...karta, marginBottom: '12px' }}
          >
            <input type="hidden" name="rozsah" value={rozsah} />
            <input type="hidden" name="pobocka" value={p.id} />

            <h3 style={{ margin: '0 0 10px', fontSize: '15px' }}>{p.name}</h3>

            <div style={mrizka}>
              <label style={poleLabel}>
                <span>Komu</span>
                <input
                  name="komu"
                  defaultValue={(p.ranni_email_komu ?? []).join(', ')}
                  placeholder="zatím nikomu"
                  style={pole}
                />
                <span style={vysvetlivka}>
                  Víc adres oddělte čárkou. Prázdné = za tuhle pobočku se
                  neposílá.
                </span>
              </label>

              <label style={poleLabel}>
                <span>V kolik (platí pro celou firmu)</span>
                <input
                  name="cas"
                  type="time"
                  defaultValue={cas ? cas.slice(0, 5) : ''}
                  style={pole}
                />
              </label>
            </div>

            <button
              type="submit"
              className="ft-tl ft-tl-hlavni ft-tl-male"
              style={{ marginTop: '12px' }}
            >
              Uložit
            </button>
          </form>
        ))}

        <h2 style={{ ...nadpis, marginTop: '28px' }}>Zapomenutý odchod</h2>
        <p style={popis}>
          Kdo si zapomene odpíchnout odchod, se to dozví — a s ním i ten,
          kdo na pobočce spravuje docházku. <strong>Jednou za záznam</strong>,
          ne každé ráno; dál stačí seznam nedokončených na Docházce.
        </p>
        <p style={popis}>
          {/*
            Ať je to řečené nahlas, ne objevené za měsíc. U noční směny
            se zapomenutý odchod chytí až druhé ráno — a mění se kvůli
            tomu číslo tady, ne kód (zadání, oddíl 1).
          */}
          Při dvaceti hodinách sedí denní směny přesně: příchod v 11:27,
          hranice padne v 7:27 druhý den, ozve se v 9:00 téhož rána.
          U noční směny od 22:00 padne hranice až v 18:00 druhý den, takže
          se ozve až ráno potom. Když je to moc, zkraťte hranici.
        </p>

        <form action={ulozitZapomenutyOdchod} style={karta}>
          <input type="hidden" name="rozsah" value={rozsah} />
          <div style={mrizka}>
            <label style={poleLabel}>
              <span>Po kolika hodinách</span>
              <input
                name="hodin"
                type="number"
                min={1}
                max={168}
                defaultValue={zapomenutyHodin}
                style={pole}
              />
              <span style={vysvetlivka}>
                Od příchodu, ke kterému nepřišel odchod. Výchozí 20.
              </span>
            </label>

            <label style={poleLabel}>
              <span>V kolik se ozve</span>
              <input
                name="kdy"
                type="time"
                defaultValue={String(zapomenutyKdy).slice(0, 5)}
                style={pole}
              />
              <span style={vysvetlivka}>
                Místního času. Ne ve chvíli, kdy hranice padne — to by
                zvonilo uprostřed noci.
              </span>
            </label>
          </div>

          <button
            type="submit"
            className="ft-tl ft-tl-hlavni ft-tl-male"
            style={{ marginTop: '12px' }}
          >
            Uložit
          </button>
        </form>

        {/*
          Důležitá změna směny. Pravidlo NENÍ zapsané v kódu — firma si ho
          zapne, jak potřebuje (Směny 2.0, oddíl 23). Prázdné = nikdy.

          TEXT ŘÍKÁ PRAVDU (27. 9.). Do té doby sliboval, že se důležitá
          změna „dostane k člověku i mimo pracovní dobu“. Nedostane:
          „důležitá“ se doručuje jako běžná a na telefon mimo směnu
          nepípne (mimo směnu vyruší jen naléhavá zpráva a majitele
          cokoli). Jestli má pípnout, je otázka 20 pro Šéfíka
          (docs/hlaseni/otazky.md); chování se tu nemění.
        */}
        {maDulezitou ? (
          <>
            <h2 style={{ ...nadpis, marginTop: '28px' }}>Důležité změny směn</h2>
            <p style={popis}>
              Změna směny, která začíná <strong>do několika hodin</strong>,
              se označí jako důležitá — v aplikaci je zvýrazněná. Na telefon
              mimo směnu zatím nepřijde: tam upozornění počká, až člověk
              píchne příchod, stejně jako běžná změna. Necháte-li pole
              prázdné, žádná změna se za důležitou nepovažuje.
            </p>

            <form action={ulozitDulezitouZmenu} style={karta}>
              <input type="hidden" name="rozsah" value={rozsah} />
              <label style={poleLabel}>
                <span>Do kolika hodin před začátkem</span>
                <input
                  name="hodin"
                  type="number"
                  min={1}
                  max={720}
                  defaultValue={dulezitaHodin ?? ''}
                  placeholder="nepovinné"
                  style={pole}
                />
                <span style={vysvetlivka}>
                  Například 24: změna směny, která začíná do 24 hodin, je
                  důležitá. Kanál „v aplikaci“ funguje vždycky; tohle jen
                  rozhoduje, jak naléhavě se změna ukáže.
                </span>
              </label>
              <button
                type="submit"
                className="ft-tl ft-tl-hlavni ft-tl-male"
                style={{ marginTop: '12px' }}
              >
                Uložit
              </button>
            </form>
          </>
        ) : null}

        <h2 style={{ ...nadpis, marginTop: '28px' }}>Přestávky</h2>
        <p style={popis}>
          Přestávky se nepíchají — odečítají se paušálem. Zapsaná přestávka
          (vedoucí ji může doplnit ručně) má vždy přednost a paušál se
          nepoužije, i kdyby byl delší. Starší směny se mění jen od data
          &bdquo;Platí od&ldquo;.
        </p>
        <p style={popis}>
          <em>
            Příklad: Směna 8:00–16:00 se spočítá jako 7 hodin 30 minut.
            Směna 8:00–12:00 se nezkracuje.
          </em>
        </p>

        <form action={ulozitPrestavku} style={karta}>
          <input type="hidden" name="rozsah" value={rozsah} />
          <div style={mrizka}>
            <label style={poleLabel}>
              <span>Odečíst (minut)</span>
              <input
                name="prestavka_minut"
                type="number"
                min={0}
                max={240}
                defaultValue={prestavkaMinut}
                style={pole}
              />
              <span style={vysvetlivka}>0 = paušál vypnutý.</span>
            </label>

            <label style={poleLabel}>
              <span>Ze směny delší než (hodiny)</span>
              <input
                name="prestavka_od_hodin"
                type="number"
                min={0}
                max={24}
                step={0.5}
                defaultValue={prestavkaOdHodin}
                style={pole}
              />
              <span style={vysvetlivka}>
                Srovnává se s hrubou délkou před odečtením.
              </span>
            </label>

            <label style={poleLabel}>
              <span>Platí od</span>
              <input
                name="prestavka_platna_od"
                type="date"
                defaultValue={String(prestavkaPlatnaOd)}
                style={pole}
              />
              <span style={vysvetlivka}>
                Starší směny se nemění. Předvyplněno dneškem.
              </span>
            </label>
          </div>

          <button
            type="submit"
            className="ft-tl ft-tl-hlavni ft-tl-male"
            style={{ marginTop: '12px' }}
          >
            Uložit
          </button>
        </form>

        {maSazby ? (
          <>
            <h2 style={{ ...nadpis, marginTop: '28px' }} id="sazby">
              Hodinové sazby
            </h2>
            <p style={popis}>
              Co znamená hodinová sazba u lidí. Mění to jen, jak se částky ve
              Výdělcích a na Mém výdělku jmenují a co z nich osobní karta
              dopočítá — <strong>samotné částky (hodiny × sazba) zůstávají
              stejné</strong>. Náklady na lidi ve Financích s tím zatím
              nepočítají.
            </p>

            <form action={ulozitSazby} style={karta}>
              <input type="hidden" name="rozsah" value={rozsah} />
              <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'grid', gap: '10px' }}>
                <legend style={{ ...poleLabel, marginBottom: '8px' }}>Sazby zadáváme</legend>
                {(
                  [
                    [
                      'cista',
                      'V čistém (na ruku)',
                      'Výdělky ukazují čistou mzdu. Osobní karta dopočítá hrubou a náklady firmy.',
                    ],
                    [
                      'hruba',
                      'V hrubém',
                      'Výdělky ukazují hrubou mzdu. Osobní karta dopočítá čistou.',
                    ],
                  ] as const
                ).map(([klic, nazev, popisek]) => (
                  <label key={klic} style={volbaSazeb}>
                    <input
                      type="radio"
                      name="sazby_jsou"
                      value={klic}
                      defaultChecked={sazby === klic}
                      style={{ marginTop: '3px' }}
                    />
                    <span>
                      <strong style={{ color: 'var(--ink)' }}>{nazev}</strong>
                      <br />
                      <span style={vysvetlivka}>{popisek}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <button
                type="submit"
                className="ft-tl ft-tl-hlavni ft-tl-male"
                style={{ marginTop: '12px' }}
              >
                Uložit
              </button>
            </form>
          </>
        ) : null}

        <h2 style={{ ...nadpis, marginTop: '28px' }}>Jak to bude vypadat</h2>
        <p style={popis}>
          Náhled za včerejší provozní den. <strong>Nic neodesílá</strong> —
          jen ukáže text, který by ráno odešel.
        </p>
        <a
          href={`/${rozsah}/nastaveni/firma?nahled=ano`}
          className="ft-tl ft-tl-vedlejsi"
        >
          Ukázat náhled
        </a>

        {nahledText ? (
          <pre style={nahledStyl}>{nahledText}</pre>
        ) : null}

        <p style={{ ...popis, marginTop: '24px' }}>
          <strong>Odesílání zatím nikdo nespouští.</strong> Text i nastavení
          jsou hotové, ale úlohu, která přehled ráno pošle, je potřeba
          nastavit na serveru — spolu s klíčem k Resendu. Do té doby
          poslouží náhled.
        </p>
      </div>
    </>
  )
}

const karta = {
  background: 'var(--card)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-lg)',
  padding: '16px 18px',
} as const

const nadpis = { margin: '0 0 8px', fontSize: '17px', color: 'var(--ink)' } as const

const popis = {
  margin: '0 0 14px',
  fontSize: '13px',
  color: 'var(--muted)',
  maxWidth: '62ch',
  lineHeight: 1.55,
} as const

const mrizka = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: '12px',
  alignItems: 'start',
} as const

const poleLabel = {
  display: 'grid' as const,
  gap: '6px',
  fontSize: '13px',
  color: 'var(--muted)',
  textTransform: 'uppercase' as const,
  letterSpacing: '.06em',
} as const

const pole = {
  width: '100%',
  padding: '10px 12px',
  fontSize: '16px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--line-2)',
  background: 'var(--paper)',
  color: 'var(--ink)',
  minHeight: '44px',
} as const

const vysvetlivka = {
  fontSize: '12.5px',
  color: 'var(--muted)',
  textTransform: 'none' as const,
  letterSpacing: 'normal',
  lineHeight: 1.45,
} as const

const volbaSazeb = {
  display: 'flex',
  gap: '10px',
  alignItems: 'flex-start',
  fontSize: '14px',
  lineHeight: 1.45,
  cursor: 'pointer',
} as const

const nahledStyl = {
  marginTop: '14px',
  padding: '14px 16px',
  background: 'var(--sunken)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-md)',
  fontSize: '13.5px',
  lineHeight: 1.55,
  whiteSpace: 'pre-wrap' as const,
  color: 'var(--ink)',
  fontFamily: 'inherit',
} as const

const ramecek = {
  margin: 0,
  padding: '10px 12px',
  border: '1px solid var(--pozor)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--pozor-bg)',
  color: 'var(--pozor)',
  fontSize: '14px',
} as const
