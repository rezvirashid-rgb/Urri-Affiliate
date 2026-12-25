'use client'
import { createContext, type ReactNode, useContext } from 'react'

const Closed = createContext<string[]>([])
/** Changes the signed-in member of staff may not make. Their buttons are not shown. */
export function ClosedToMe({ list, children }: { list: string[]; children: ReactNode }) { return <Closed value={list}>{children}</Closed> }
export function useClosed() {
  const list = useContext(Closed)
  return (to?: { method?: string; path: string }) => !!to && list.some((rule) => {
    const [method, pattern] = rule.split(' ')
    return method === (to.method ?? 'POST') && new RegExp(pattern!).test(to.path)
  })
}
