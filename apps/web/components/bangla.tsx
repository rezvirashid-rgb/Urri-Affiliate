'use client'
import { toBangla } from '@app/domain/bangla'
import { useEffect } from 'react'

const NAMED = ['placeholder', 'aria-label', 'title', 'data-label']

/** Puts the page into Bangla, and keeps it so as it changes. What people typed, and fields, are left alone. */
export function Bangla() {
  useEffect(() => {
    const skip = (e: Element | null) => !e || !!e.closest('script,style,textarea,[translate=no]')
    const text = (n: Node) => { if (!skip(n.parentElement)) { const bn = toBangla(n.nodeValue ?? ''); if (bn !== n.nodeValue) n.nodeValue = bn } }
    const named = (e: Element) => { for (const a of NAMED) { const v = e.getAttribute(a); if (v) { const bn = toBangla(v); if (bn !== v) e.setAttribute(a, bn) } } }
    const walk = (root: Node) => {
      if (root.nodeType === Node.TEXT_NODE) return text(root)
      if (!(root instanceof Element)) return
      named(root)
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeType === Node.TEXT_NODE) text(n); else named(n as Element)
    }
    const watch = new MutationObserver((changes) => {
      for (const c of changes) {
        if (c.type === 'characterData') text(c.target)
        else if (c.type === 'attributes') named(c.target as Element)
        else c.addedNodes.forEach(walk)
      }
    })
    walk(document.body)
    watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: NAMED })
    return () => watch.disconnect()
  }, [])
  return null
}
