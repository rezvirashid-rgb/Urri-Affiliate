import QRCode from 'qrcode'

export type Format = 'square' | 'story' | 'landscape' | 'a4'
export type Layout = 'statement' | 'picture' | 'frame'
export const FORMATS: Record<Format, { name: string; w: number; h: number }> = {
  square: { name: 'Square post', w: 1080, h: 1080 }, story: { name: 'Story', w: 1080, h: 1920 }, landscape: { name: 'Wide post', w: 1200, h: 628 }, a4: { name: 'A4 flyer', w: 2480, h: 3508 },
}
export const LAYOUTS: Array<[Layout, string]> = [['statement', 'Big statement on colour'], ['picture', 'Picture with text'], ['frame', 'White page in a coloured frame']]
export interface Side { name: string; logo?: string; colour?: string; contact?: string }
export interface Spec { format: Format; layout: Layout; colour: string; picture?: string; headline: string; body: string; action: string; brand: Side; partner?: Side; link: string }

const HEAD = "'Anek Bangla Variable', 'Hind Siliguri', sans-serif", BODY = "'Hind Siliguri', sans-serif", DARK = '#1a1a2e'
const images = new Map<string, Promise<HTMLImageElement | undefined>>()
function image(src?: string): Promise<HTMLImageElement | undefined> {
  if (!src) return Promise.resolve(undefined)
  if (!images.has(src)) images.set(src, new Promise((done) => { const i = new Image(); i.onload = () => done(i); i.onerror = () => done(undefined); i.src = src }))
  return images.get(src)!
}
/** White or dark, whichever reads better on this colour. */
function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }) as [number, number, number]
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return 1.05 / (light + 0.05) >= (light + 0.05) / 0.07 ? '#ffffff' : DARK
}
interface Box { x: number; y: number; w: number; h: number }
interface Block { lines: string[]; size: number; height: number; font: string }
type Pen = CanvasRenderingContext2D

function wrap(c: Pen, text: string, width: number): string[] {
  return text.split('\n').flatMap((part) => {
    const lines: string[] = []; let line = ''
    for (const word of part.split(/\s+/)) { const next = line ? `${line} ${word}` : word; if (line && c.measureText(next).width > width) { lines.push(line); line = word } else line = next }
    return [...lines, line]
  })
}
/** The largest size at which the whole text fits. */
function fit(c: Pen, text: string, weight: number, family: string, width: number, height: number, most: number, least: number, leading: number): Block {
  if (!text.trim()) return { lines: [], size: 0, height: 0, font: '' }
  for (let size = most; ; size *= 0.94) {
    const font = `${weight} ${size}px ${family}`
    c.font = font
    const lines = wrap(c, text, width), all = lines.length * size * leading
    if (size <= least || (all <= height && lines.every((l) => c.measureText(l).width <= width))) return { lines, size, height: all, font }
  }
}
function write(c: Pen, b: Block, x: number, y: number, colour: string, leading: number): void {
  c.font = b.font; c.fillStyle = colour; c.textBaseline = 'alphabetic'; c.textAlign = 'left'
  b.lines.forEach((l, i) => c.fillText(l, x, y + b.size * (leading * i + 0.5 + leading * 0.5 - 0.12)))
}
function cover(c: Pen, i: HTMLImageElement, b: Box): void {
  const s = Math.max(b.w / i.naturalWidth, b.h / i.naturalHeight), w = b.w / s, h = b.h / s
  c.drawImage(i, (i.naturalWidth - w) / 2, (i.naturalHeight - h) / 2, w, h, b.x, b.y, b.w, b.h)
}
/** A logo if there is one, otherwise the name. Returns how wide it became. */
function mark(c: Pen, name: string, logo: HTMLImageElement | undefined, b: Box, ink: string, plate?: string): number {
  if (logo) {
    const s = Math.min(b.w / logo.naturalWidth, b.h / logo.naturalHeight), w = logo.naturalWidth * s, h = logo.naturalHeight * s
    // A logo made for white paper stays readable on any colour.
    if (plate) { const p = b.h * 0.18; c.fillStyle = plate; c.beginPath(); c.roundRect(b.x - p, b.y - p, w + 2 * p, b.h + 2 * p, p); c.fill() }
    c.drawImage(logo, b.x, b.y + (b.h - h) / 2, w, h)
    return w
  }
  const t = fit(c, name, 700, HEAD, b.w, b.h, b.h * 0.72, b.h * 0.3, 1.1)
  write(c, t, b.x, b.y + (b.h - t.height) / 2, ink, 1.1)
  c.font = t.font
  return Math.max(0, ...t.lines.map((l) => c.measureText(l).width))
}

/** Draws one piece. `width` makes a small preview from the same code as the download. */
export async function paint(canvas: HTMLCanvasElement, s: Spec, width?: number): Promise<void> {
  const all = [s.headline, s.body, s.action, s.brand.name, s.partner?.name, s.partner?.contact].join(' ')
  // The Bengali letters are a separate font file, so the browser must be told which letters are coming.
  const [picture, logo, own] = await Promise.all([image(s.picture), image(s.brand.logo), image(s.partner?.logo), ...['700 40px "Anek Bangla Variable"', '400 40px "Hind Siliguri"', '600 40px "Hind Siliguri"'].map((f) => document.fonts.load(f, all).catch(() => []))])
  // Without a picture that layout would leave a hole.
  const layout = s.layout === 'picture' && !picture ? 'statement' : s.layout
  const { w: W, h: H } = FORMATS[s.format], scale = (width ?? W) / W
  canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale)
  const c = canvas.getContext('2d')!
  c.scale(scale, scale); c.imageSmoothingQuality = 'high'
  const u = Math.sqrt(W * H) / 1000, m = Math.min(W, H) * 0.075, wide = W > H * 1.3
  const footer: Box = { x: 0, y: H - 190 * u, w: W, h: 190 * u }
  let paper = s.colour, ink = inkOn(s.colour), area: Box = { x: m, y: m, w: W - 2 * m, h: footer.y - 2 * m }, headInk = ink

  c.fillStyle = paper; c.fillRect(0, 0, W, H)
  if (layout === 'statement' && picture) { cover(c, picture, { x: 0, y: 0, w: W, h: H }); c.globalAlpha = 0.86; c.fillRect(0, 0, W, H); c.globalAlpha = 1 }
  if (layout === 'frame') {
    const edge = 26 * u
    paper = '#ffffff'; ink = DARK; headInk = inkOn(s.colour) === '#ffffff' ? s.colour : DARK
    c.fillStyle = paper; c.fillRect(edge, edge, W - 2 * edge, H - 2 * edge)
    area = { x: m + edge, y: m + edge, w: W - 2 * (m + edge), h: footer.y - 2 * m - edge }
    if (picture) { const p = wide ? { x: W * 0.6, y: edge, w: W * 0.4 - edge, h: footer.y - edge } : { x: edge, y: footer.y - H * 0.3, w: W - 2 * edge, h: H * 0.3 }; cover(c, picture, p); if (wide) area.w = p.x - area.x - m * 0.6; else area.h = p.y - area.y - m * 0.6 }
  }
  if (layout === 'picture') {
    const p: Box = wide ? { x: W * 0.54, y: 0, w: W * 0.46, h: footer.y } : { x: 0, y: 0, w: W, h: H * (s.format === 'square' ? 0.36 : 0.42) }
    cover(c, picture!, p)
    area = wide ? { x: m, y: m, w: p.x - 1.7 * m, h: footer.y - 2 * m } : { x: m, y: p.h + m * 0.8, w: W - 2 * m, h: footer.y - p.h - 1.5 * m }
  }

  // The platform's own mark always stands first. A partner cannot move or remove it.
  const over = layout === 'picture' && !wide
  const top: Box = { x: over ? m : area.x, y: over ? m * 0.8 : area.y, w: Math.min(area.w, 420 * u), h: 62 * u }
  if (over && !logo) { c.font = `700 ${top.h * 0.72}px ${HEAD}`; const n = Math.min(top.w, c.measureText(s.brand.name).width); c.fillStyle = paper; c.fillRect(0, top.y - 14 * u, top.x + n + 28 * u, top.h + 28 * u) }
  mark(c, s.brand.name, logo, top, over ? inkOn(paper) : headInk, layout === 'frame' ? undefined : '#ffffff')
  if (!over) { area.y += top.h + 34 * u; area.h -= top.h + 34 * u }

  const button = s.action.trim() ? 74 * u : 0, gap = 24 * u
  const body = fit(c, s.body, 400, BODY, area.w, area.h * 0.34, 40 * u, 20 * u, 1.38)
  const head = fit(c, s.headline, 700, HEAD, area.w, area.h - body.height - button - gap * 2, (wide ? 88 : 112) * u, 30 * u, 1.08)
  const used = head.height + (body.height && body.height + gap) + (button && button + gap)
  let y = area.y + Math.max(0, (area.h - used) * (s.format === 'story' || s.format === 'a4' ? 0.42 : 0.5))
  write(c, head, area.x, y, headInk, 1.08); y += head.height + gap
  if (body.height) { write(c, body, area.x, y, ink, 1.38); y += body.height + gap }
  if (button) {
    const back = layout === 'frame' ? s.colour : ink, t = fit(c, s.action, 600, BODY, area.w - 60 * u, button, 34 * u, 18 * u, 1.2)
    c.font = t.font; const bw = Math.min(area.w, Math.max(...t.lines.map((l) => c.measureText(l).width)) + 60 * u)
    c.fillStyle = back; c.beginPath(); c.roundRect(area.x, y, bw, button, 8 * u); c.fill()
    write(c, t, area.x + 30 * u, y + (button - t.height) / 2, inkOn(back), 1.2)
  }

  // Footer: who to talk to, and the code that leads to this partner's page.
  const foot = s.partner?.colour ?? DARK, on = inkOn(foot), pad = 24 * u, code = footer.h - 2 * pad
  c.fillStyle = foot; c.fillRect(footer.x, footer.y, footer.w, footer.h)
  const q = { x: W - m - code, y: footer.y + pad, w: code }
  if (s.link) {
    c.fillStyle = '#ffffff'; c.fillRect(q.x, q.y, q.w, q.w)
    const { modules } = QRCode.create(s.link, { errorCorrectionLevel: 'M' }), cell = q.w / (modules.size + 4)
    c.fillStyle = '#000000'
    for (let r = 0; r < modules.size; r++) for (let k = 0; k < modules.size; k++) if (modules.get(r, k)) c.fillRect(q.x + (k + 2) * cell, q.y + (r + 2) * cell, cell + 0.4 * u, cell + 0.4 * u)
  }
  const text: Box = { x: m, y: footer.y + pad, w: q.x - m - 30 * u, h: code }, short = s.link.replace(/^https?:\/\//, '')
  if (s.partner) {
    if (own) text.x += mark(c, '', own, { x: m + 12 * u, y: text.y + 14 * u, w: 230 * u, h: text.h - 28 * u }, on, '#ffffff') + 52 * u
    const room = q.x - text.x - 30 * u, lines: Array<[string, number, number]> = [[s.partner.name, 600, 38], ...(s.partner.contact ? [[s.partner.contact, 400, 27] as [string, number, number]] : []), [short, 400, 24]]
    const set = lines.map(([t, weight, size]) => fit(c, t, weight, BODY, room, size * u * 1.3, size * u, 13 * u, 1.3)), total = set.reduce((n, b) => n + b.height, 0)
    let at = text.y + (text.h - total) / 2
    for (const b of set) { write(c, b, text.x, at, on, 1.3); at += b.height }
  } else {
    const a = fit(c, 'Scan the code or visit', 400, BODY, text.w, 40 * u, 27 * u, 14 * u, 1.3), b = fit(c, short, 600, BODY, text.w, 60 * u, 34 * u, 14 * u, 1.3)
    const at = text.y + (text.h - a.height - b.height) / 2
    write(c, a, text.x, at, on, 1.3); write(c, b, text.x, at + a.height, on, 1.3)
  }
}

export const pictureOf = (canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> => new Promise((done, no) => canvas.toBlob((b) => (b ? done(b) : no(new Error('No picture'))), type, 0.92))

/** One page that holds the picture. Enough for a print shop, and no library is needed. */
export async function pdfOf(canvas: HTMLCanvasElement, format: Format): Promise<Blob> {
  const jpeg = new Uint8Array(await (await pictureOf(canvas, 'image/jpeg')).arrayBuffer()), { w, h } = FORMATS[format], page = format === 'a4' ? [595.28, 841.89] : [w * 0.75, h * 0.75]
  const draw = `q ${page[0]} 0 0 ${page[1]} 0 0 cm /P Do Q`, parts: Array<string | Uint8Array> = ['%PDF-1.4\n'], at: number[] = []
  const size = () => parts.reduce((n, p) => n + p.length, 0)
  const add = (...body: Array<string | Uint8Array>) => { at.push(size()); parts.push(`${at.length} 0 obj\n`, ...body, '\nendobj\n') }
  add('<< /Type /Catalog /Pages 2 0 R >>'); add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.join(' ')}] /Resources << /XObject << /P 5 0 R >> >> /Contents 4 0 R >>`)
  add(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`)
  add(`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream')
  const xref = size()
  parts.push(`xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}
