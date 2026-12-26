'use client'
import { CircleCheck } from 'lucide-react'
import { useEffect, useState } from 'react'

export const toast = (text: string) => window.dispatchEvent(new CustomEvent('toast', { detail: text }))

/** Says what just happened, after the panel that did it has closed. */
export function Toaster() {
  const [text, setText] = useState('')
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const show = (e: Event) => { setText((e as CustomEvent<string>).detail); clearTimeout(timer); timer = setTimeout(() => setText(''), 6000) }
    addEventListener('toast', show)
    return () => { removeEventListener('toast', show); clearTimeout(timer) }
  }, [])
  return <p role="status" className={text ? 'toast' : 'sr'}>{text && <CircleCheck aria-hidden="true" />}{text}</p>
}
