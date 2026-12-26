import { createRequire } from 'node:module'
import PDFDocument from 'pdfkit'

const find = createRequire(import.meta.url).resolve
const font = (script: string, weight: number) => find(`@fontsource/hind-siliguri/files/hind-siliguri-${script}-${weight}-normal.woff`)
/** Bangla letters and the taka sign come from one font file, everything else from another. */
const BANGLA = /([\u0964-\u0965\u0980-\u09FF\u200C\u200D]+)/

/** A table as a landscape A4 document. The first row is the heading, repeated on every page. */
export function toPdf(table: Array<Array<string | number>>, title: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, info: { Title: title } }), parts: Buffer[] = []
  for (const weight of [400, 600]) { doc.registerFont(`latin${weight}`, font('latin', weight)); doc.registerFont(`bangla${weight}`, font('bengali', weight)) }
  const done = new Promise<Buffer>((resolve, reject) => { doc.on('data', (d: Buffer) => parts.push(d)); doc.on('end', () => resolve(Buffer.concat(parts))); doc.on('error', reject) })

  const write = (text: string, x: number, y: number, width: number, weight: number) => {
    const runs = (text || ' ').split(BANGLA).filter(Boolean)
    runs.forEach((run, i) => {
      doc.font(`${BANGLA.test(run) ? 'bangla' : 'latin'}${weight}`)
      const options = { width, continued: i < runs.length - 1 }
      if (i === 0) doc.text(run, x, y, options); else doc.text(run, options)
    })
  }
  const left = doc.page.margins.left, across = doc.page.width - left - doc.page.margins.right, bottom = () => doc.page.height - doc.page.margins.bottom
  const [head = [], ...rows] = table, columns = Math.max(1, head.length), width = across / columns
  const size = columns > 8 ? 7 : 8.5
  let y = left
  const height = (row: Array<string | number>, weight: number) => { doc.font(`latin${weight}`).fontSize(size); return Math.max(...row.map((v) => doc.heightOfString(String(v) || ' ', { width: width - 6 }))) + 6 }
  const draw = (row: Array<string | number>, weight: number) => {
    const h = height(row, weight)
    row.forEach((v, i) => write(String(v), left + i * width, y, width - 6, weight))
    y += h
    doc.moveTo(left, y - 3).lineTo(left + across, y - 3).lineWidth(0.3).strokeColor('#c9c9d6').stroke()
  }
  const top = () => { doc.fontSize(13); write(title, left, y, across, 600); y += 24; doc.fontSize(size); draw(head, 600) }
  top()
  for (const row of rows) {
    if (y + height(row, 400) > bottom()) { doc.addPage(); y = left; top() }
    draw(row, 400)
  }
  if (!rows.length) write('Nothing in these dates.', left, y, across, 400)
  doc.end()
  return done
}
