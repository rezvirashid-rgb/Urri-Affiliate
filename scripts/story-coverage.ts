/** Fails if any story has no test. A test belongs to a story when its title names the number, as in "US-042". */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const LAST = 262
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
  f.name === 'node_modules' || f.name.startsWith('.') ? [] : f.isDirectory() ? files(join(dir, f.name)) : /\.(spec|test)\.ts$/.test(f.name) ? [join(dir, f.name)] : [])
const found = new Set<number>()
for (const file of [...files('apps'), ...files('packages')])
  for (const [, , title] of readFileSync(file, 'utf8').matchAll(/^\s*(?:it|test)\((['`"])((?:\\.|(?!\1).)*)\1/gm))
    // "US-046 to US-048" counts every number from the first to the last.
    for (const [, from, to] of title!.matchAll(/US-(\d{3})(?: to US-(\d{3}))?/g))
      for (let n = Number(from); n <= Number(to ?? from); n++) found.add(n)
const missing = Array.from({ length: LAST }, (_, i) => i + 1).filter((n) => !found.has(n))
console.log(`${LAST - missing.length} of ${LAST} stories have a test.`)
if (missing.length) {
  console.error(`No test: ${missing.map((n) => `US-${String(n).padStart(3, '0')}`).join(', ')}`)
  process.exit(1)
}
