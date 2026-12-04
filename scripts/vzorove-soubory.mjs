/**
 * Vzorové soubory pro testy tisku příloh: PDF a Word (.docx) sestavené
 * tady, žádný skutečný dokument (repozitář je veřejný).
 *
 * Používá scripts/rezervace-tisk.test.mjs a scripts/rezervace-tisk-prilohy.test.mjs.
 */

import { crc32, deflateRawSync } from 'node:zlib'

/**
 * PDF se zadanými stránkami (rozměry v bodech, text jen ASCII). `zamcene`
 * = soubor si řekne o heslo: značka šifrování s otisky, které prázdnému
 * heslu nesedí.
 */
export function vzorPdf(strany, { zamcene = false } = {}) {
  const objekty = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${strany.length} /Kids [${strany.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  strany.forEach(({ sirka = 595, vyska = 842, text = 'Vzor' }, i) => {
    // Text a pod ním plný černý pruh — kontrola podle něj pozná, že se kreslilo.
    const kresba = `BT /F1 24 Tf 60 ${vyska - 80} Td (${text}) Tj ET 60 ${vyska - 140} ${sirka - 120} 30 re f`
    objekty.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${sirka} ${vyska}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${kresba.length} >>\nstream\n${kresba}\nendstream`,
    )
  })
  if (zamcene) {
    const otisk = 'ab'.repeat(32)
    objekty.push(`<< /Filter /Standard /V 1 /R 2 /P -4 /O <${otisk}> /U <${otisk}> >>`)
  }
  let telo = '%PDF-1.4\n'
  const mista = objekty.map((o, i) => {
    const misto = telo.length
    telo += `${i + 1} 0 obj\n${o}\nendobj\n`
    return misto
  })
  const xref = telo.length
  telo += `xref\n0 ${objekty.length + 1}\n0000000000 65535 f \n${mista.map((m) => `${String(m).padStart(10, '0')} 00000 n \n`).join('')}`
  telo += `trailer\n<< /Size ${objekty.length + 1} /Root 1 0 R${zamcene ? ` /Encrypt ${objekty.length} 0 R /ID [<00><00>]` : ''} >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(telo, 'latin1'))
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

/** Word s odstavci (`text`) a tabulkami (pole řádků). */
export function vzorDocx(bloky) {
  const odstavec = (t) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`
  const telo = bloky
    .map((b) =>
      typeof b === 'string'
        ? odstavec(b)
        : `<w:tbl>${b.map((r) => `<w:tr>${r.map((c) => `<w:tc>${odstavec(c)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`,
    )
    .join('')
  return zip({ 'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${telo}</w:body></w:document>` })
}

function zip(soubory) {
  const casti = []
  const adresar = []
  let misto = 0
  for (const [nazev, obsah] of Object.entries(soubory)) {
    const jmeno = Buffer.from(nazev)
    const data = Buffer.from(obsah)
    const ulozeno = deflateRawSync(data)
    const spolecne = Buffer.alloc(26)
    spolecne.writeUInt16LE(20, 0)
    spolecne.writeUInt16LE(8, 4)
    spolecne.writeUInt32LE(crc32(data), 10)
    spolecne.writeUInt32LE(ulozeno.length, 14)
    spolecne.writeUInt32LE(data.length, 18)
    spolecne.writeUInt16LE(jmeno.length, 22)
    const konec = Buffer.alloc(14)
    konec.writeUInt32LE(misto, 10)
    const mistni = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), spolecne, jmeno, ulozeno])
    casti.push(mistni)
    adresar.push(Buffer.concat([Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([20, 0]), spolecne, konec, jmeno]))
    misto += mistni.length
  }
  const rejstrik = Buffer.concat(adresar)
  const zaver = Buffer.alloc(22)
  zaver.writeUInt32LE(0x06054b50, 0)
  zaver.writeUInt16LE(adresar.length, 8)
  zaver.writeUInt16LE(adresar.length, 10)
  zaver.writeUInt32LE(rejstrik.length, 12)
  zaver.writeUInt32LE(misto, 16)
  return new Uint8Array(Buffer.concat([...casti, rejstrik, zaver]))
}
