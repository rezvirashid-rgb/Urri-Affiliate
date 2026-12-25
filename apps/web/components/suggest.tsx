'use client'
import { useEffect, useRef, useState } from 'react'

/** Shows matching help answers under the box above it, as the person types. */
export function Suggestions({ field, who = 'partner' }: { field: string; who?: 'partner' | 'customer' }) {
  const here = useRef<HTMLDivElement>(null)
  const [found, setFound] = useState<Array<{ id: string; title: string; body: string }>>([])
  useEffect(() => {
    const box = here.current?.closest('form')?.elements.namedItem(field) as HTMLInputElement | null
    let timer: ReturnType<typeof setTimeout>, latest = ''
    const look = () => {
      clearTimeout(timer)
      timer = setTimeout(async () => {
        const q = (latest = box!.value)
        const r = await fetch(`/help/suggest?for=${who}&q=${encodeURIComponent(q)}`).then((x) => x.json()).catch(() => ({ articles: [] }))
        if (q === latest) setFound(r.articles)
      }, 400)
    }
    box?.addEventListener('input', look)
    return () => { clearTimeout(timer); box?.removeEventListener('input', look) }
  }, [field, who])
  return <div ref={here} className="wide" aria-live="polite">{found.length > 0 && <><p><small>These may answer it:</small></p>{found.map((a) => <details className="open" key={a.id}><summary>{a.title}</summary><div><p className="pre">{a.body}</p></div></details>)}</>}</div>
}
