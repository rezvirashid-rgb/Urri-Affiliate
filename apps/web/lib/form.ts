const TYPES: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', txt: 'text/plain', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
/** The API recognises files by their content. The name only tells it what to look for. */
async function upload(file: File) {
  return { label: file.name.slice(0, 200), mime: TYPES[file.name.split('.').pop()!.toLowerCase()] ?? (file.type || 'application/octet-stream'), data: Buffer.from(await file.arrayBuffer()).toString('base64') }
}
const split = (raw: string, by: string) => raw.split(by).map((s) => s.trim()).filter(Boolean)

/**
 * Turns a form into a JSON body. Names use dots for nesting and an optional type:
 *   "taxBps:percent"  "quantity:int"  "consent:bool"  "industries:list" (commas)  "features:lines"  "triggers:many"
 *   "options.0.id:if" (kept only when another field of the same row is filled in; whole numbers become numbers)
 *   "startsAt:utc" (date and time)  "endsAt:date" (end of that day)  "until:null"  "rows:json"  "file:file", or "_:file" for a body that is the file itself
 * Empty fields are left out.
 */
export async function toBody(form: FormData): Promise<Record<string, unknown>> {
  const body: Record<string, any> = {}
  const names = [...new Set(form.keys())]
  for (const name of [...names.filter((n) => !n.endsWith(':if')), ...names.filter((n) => n.endsWith(':if'))]) {
    if (name.startsWith('$')) continue
    const [path, type] = name.split(':') as [string, string?]
    const first = form.get(name)
    if (first instanceof File) {
      if (!first.size) continue
      // A name chosen in the form, such as the kind of document, is kept over the file's own name.
      if (path === '_') Object.assign(body, await upload(first), body.label ? { label: body.label } : {})
      else body[path] = await upload(first)
      continue
    }
    const raw = String(first).trim()
    if (raw === '' && type !== 'null') continue
    const value =
      type === 'percent' ? Math.round(Number(raw) * 100)
      : type === 'int' ? Number(raw)
      : type === 'bool' ? raw === 'on' || raw === 'true'
      : type === 'list' ? split(raw, ',')
      : type === 'lines' ? split(raw, '\n')
      : type === 'many' ? form.getAll(name).map(String).filter(Boolean)
      : type === 'utc' ? `${raw}:00Z`
      : type === 'date' ? `${raw}T23:59:59Z`
      : type === 'null' ? null
      : type === 'json' ? JSON.parse(raw)
      : type === 'if' && /^\d+$/.test(raw) ? Number(raw)
      : raw
    const keys = path.split('.')
    if (keys.some((k) => k === '__proto__' || k === 'constructor' || k === 'prototype')) continue
    if (type === 'if' && keys.slice(0, -1).reduce<any>((at, k) => at?.[k], body) === undefined) continue
    let at: any = body
    keys.forEach((key, i) => {
      if (i === keys.length - 1) at[key] = value
      else at = at[key] ??= /^\d+$/.test(keys[i + 1]!) ? [] : {}
    })
  }
  // Unused rows of a repeated group leave gaps.
  for (const key of Object.keys(body)) if (Array.isArray(body[key])) body[key] = body[key].filter((x: unknown) => x !== undefined && x !== null)
  return body
}
