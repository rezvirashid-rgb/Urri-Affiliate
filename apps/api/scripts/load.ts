/**
 * Asks a running platform many things at once and says how long the answers took.
 * API_URL=http://localhost:4000 pnpm load   (start the API with RATE_LIMITS=off, on demo or test data only)
 */
const url = process.env.API_URL ?? 'http://localhost:4000'
const users = Number(process.env.USERS ?? 50), seconds = Number(process.env.SECONDS ?? 30), target = Number(process.env.P95_MS ?? 1000)
const password = process.env.LOAD_PASSWORD ?? 'demo-password-1'
const login = async (email: string): Promise<string> => {
  const r = await fetch(`${url}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })
  if (!r.ok) throw new Error(`Cannot sign in as ${email}: ${r.status} ${await r.text()}`)
  return ((await r.json()) as { token: string }).token
}
const desk = await login(process.env.LOAD_DESK ?? 'desk@demo.test'), partner = await login(process.env.LOAD_PARTNER ?? 'maya@demo.test')
const mix: Array<[string, string?]> = [
  ['/public/products'], ['/public/products'], ['/public/partners'],
  ['/partner/home', partner], ['/partner/products', partner], ['/partner/leads', partner], ['/partner/deals', partner],
  ['/desk/home', desk], ['/desk/leads', desk], ['/desk/money', desk],
]
const times = new Map<string, number[]>()
let failed = 0
const until = Date.now() + seconds * 1000
await Promise.all(Array.from({ length: users }, async (_, u) => {
  for (let i = u; Date.now() < until; i++) {
    const [path, token] = mix[i % mix.length]!, from = performance.now()
    const r = await fetch(url + path, { headers: token ? { authorization: `Bearer ${token}` } : {} }).catch(() => undefined)
    await r?.arrayBuffer()
    if (!r?.ok) failed++
    else times.set(path, [...(times.get(path) ?? []), performance.now() - from])
  }
}))
const at = (list: number[], share: number) => Math.round(list[Math.min(list.length - 1, Math.floor(list.length * share))]!)
const all: number[] = []
console.log('path'.padEnd(20), 'answers', 'middle ms', '95% ms')
for (const [path, list] of times) { list.sort((a, b) => a - b); all.push(...list); console.log(path.padEnd(20), String(list.length).padEnd(7), String(at(list, 0.5)).padEnd(9), at(list, 0.95)) }
all.sort((a, b) => a - b)
console.log(`\n${users} at once for ${seconds}s: ${all.length} answers (${Math.round(all.length / seconds)} a second), ${failed} failed, 95% within ${all.length ? at(all, 0.95) : '-'} ms. Target ${target} ms.`)
process.exit(failed || !all.length || at(all, 0.95) > target ? 1 : 0)
