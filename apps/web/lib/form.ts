/**
 * Turns a form into a JSON body. Names use dots for nesting and an optional type:
 *   "evidence.demoDate"   "taxBps:percent"   "quantity:int"   "consent:bool"   "industries:list"   "commission.0.triggers:many"
 * Empty fields are left out.
 */
export function toBody(form: FormData): Record<string, unknown> {
  const body: Record<string, any> = {}
  for (const name of new Set(form.keys())) {
    if (name.startsWith('$')) continue
    const [path, type] = name.split(':') as [string, string?]
    const raw = String(form.get(name)).trim()
    if (raw === '') continue
    const value =
      type === 'percent' ? Math.round(Number(raw) * 100)
      : type === 'int' ? Number(raw)
      : type === 'bool' ? raw === 'on' || raw === 'true'
      : type === 'list' ? raw.split(',').map((s) => s.trim()).filter(Boolean)
      : type === 'many' ? form.getAll(name).map(String)
      : raw
    const keys = path.split('.')
    if (keys.some((k) => k === '__proto__' || k === 'constructor' || k === 'prototype')) continue
    let at: any = body
    keys.forEach((key, i) => {
      if (i === keys.length - 1) at[key] = value
      else at = at[key] ??= /^\d+$/.test(keys[i + 1]!) ? [] : {}
    })
  }
  // Unused rows of a repeated group leave gaps.
  for (const key of Object.keys(body)) if (Array.isArray(body[key])) body[key] = body[key].filter(Boolean)
  return body
}
