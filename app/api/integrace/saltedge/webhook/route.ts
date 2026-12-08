import { NextResponse, type NextRequest } from 'next/server'

import { klientUlohy } from '@/lib/supabase/uloha'
import { overitPodpisWebhookuSaltEdge } from '@/lib/integrace-saltedge'
import { zpracovatCallbackSaltEdge, type CallbackSaltEdge, type KlientSluzby } from '@/lib/banka/strana-pripojeni'

/**
 * Webhook Salt Edge Partners API — AUTORITATIVNÍ zdroj stavu připojení.
 *
 * Dokumentace: „nejdůležitější části API (správa připojení) jsou
 * asynchronní" — appka se proto NIKDY nespoléhá na parametry v adrese,
 * na kterou se uživatel vrátí z banky (`.../vratit`, nepodepsané, dal
 * by se zfalšovat) — `stav='pripojeno'` zapisuje VÝHRADNĖ tahle
 * adresa, po ověřeném podpisu (zadání §11: „Ověřuj... podpisy
 * webhooků").
 *
 * Běží BEZ přihlášeného uživatele (`klientUlohy`, service_role) —
 * stejný důvod jako `app/api/uloha/*`. Spoušť bankovní strany
 * (migrace 20261122100000, 14d) službu nehlídá, proto co se zapíše,
 * rozhoduje `zpracovatCallbackSaltEdge` (lib/banka/strana-pripojeni.ts):
 * jen obnoví stav připojení, které spojení už zná. Čekajícímu připojení
 * spojení nepřidělí — ani jedinému čekajícímu připojení firmy (kontrola
 * 2. 12., otázka 169).
 *
 * `SALTEDGE_WEBHOOK_URL`/`SALTEDGE_WEBHOOK_PUBLIC_KEY` appka čte
 * z prostředí, NEHARDCODUJE ukázkový klíč z dokumentace (viz hlavička
 * `lib/integrace-saltedge.ts` — dokumentační mezera, co přesně se
 * podepisuje jako `callback_url`, se musí ověřit s partnerským
 * přístupem v ruce).
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const syroveTelo = await request.text()
  const podpis = request.headers.get('signature')
  const callbackUrl = process.env.SALTEDGE_WEBHOOK_URL
  const verejnyKlic = process.env.SALTEDGE_WEBHOOK_PUBLIC_KEY

  if (!callbackUrl || !verejnyKlic) {
    // Appka úlohu nemá nastavenou vůbec — 503, ne tiché 200 (Salt Edge pak ví, že má zkusit znovu).
    return NextResponse.json({ chyba: 'Webhook Salt Edge není nastaven.' }, { status: 503 })
  }
  if (!podpis || !overitPodpisWebhookuSaltEdge(callbackUrl, syroveTelo, podpis, verejnyKlic)) {
    return NextResponse.json({ chyba: 'Neplatný nebo chybějící podpis.' }, { status: 401 })
  }

  let telo: { data?: CallbackSaltEdge }
  try {
    telo = JSON.parse(syroveTelo)
  } catch {
    return NextResponse.json({ chyba: 'Tělo webhooku není platný JSON.' }, { status: 400 })
  }

  const supabase = klientUlohy()
  if (!supabase) return NextResponse.json({ chyba: 'service_role není nastavený.' }, { status: 503 })

  // Callback je PODEPSANÝ a appka mu věří — co appku nezajímá, hlásí 200,
  // ať Salt Edge neopakuje stejný callback donekonečna. Jen porucha
  // databáze je 503 (Salt Edge pak zkusí znovu).
  const vysledek = await zpracovatCallbackSaltEdge(supabase as unknown as KlientSluzby, telo?.data)
  if ('status' in vysledek) return NextResponse.json({ chyba: vysledek.chyba }, { status: vysledek.status })
  return NextResponse.json(vysledek)
}
