'use client'
import { checkMargin, type CommissionPolicy, formatMoney, parseMoney, parsePercent } from '@app/domain'
import { useEffect, useRef, useState } from 'react'

interface Rules { minMarginBps: number; gatewayAllowanceBps: number }
type Split = { error: string } | { currency: string; price: bigint; cost: bigint; commission: bigint; fee: bigint; profit: bigint; required: bigint; ok: boolean }

/** Reads the form around it while someone types. The API repeats the same calculation before it saves anything. */
function read(form: HTMLFormElement, rules: Rules): Split | null {
  const data = new FormData(form), get = (k: string) => String(data.get(k) ?? '').trim()
  const currency = get('supply.currency').toUpperCase(), kind = get('commission.0.kind')
  if (!/^[A-Z]{3}$/.test(currency) || !get('price') || !get('supply.netPrice')) return null
  try {
    const price = parseMoney(get('price'), currency), triggers = data.getAll('commission.0.triggers:many').map(String)
    const rate = (k: string) => parsePercent(get(k))
    const base = { key: 'main', triggers, maxPeriods: null, capMinor: null }
    const components: unknown[] = []
    if (kind === 'fixed') { if (get('commission.0.amount')) components.push({ ...base, kind, amountMinor: parseMoney(get('commission.0.amount'), currency) }) }
    else {
      const rates = [rate('commission.0.rateBps:percent'), ...(kind === 'tiered' ? [0, 1].map((n) => rate(`commission.0.tiers.${n}.rateBps:percent`)) : [])].filter((r): r is number => r !== undefined)
      if (rates.length) components.push({ ...base, kind: 'percent', rateBps: Math.max(...rates) })
    }
    if (get('commission.1.amount')) components.push({ key: 'step', kind: 'milestone', stage: 'demo', amountMinor: parseMoney(get('commission.1.amount'), currency), triggers: [], maxPeriods: 1, capMinor: null })
    const r = checkMargin(price, { model: 'net', netPriceMinor: parseMoney(get('supply.netPrice'), currency) }, { components } as unknown as CommissionPolicy, rules)
    return { currency, price, cost: r.supplierMinor, commission: r.commissionMinor, fee: r.gatewayMinor, profit: r.marginMinor, required: r.requiredMarginMinor, ok: r.ok }
  } catch (e) { return { error: (e as Error).message } }
}

export function Profit({ rules }: { rules: Rules }) {
  const box = useRef<HTMLDivElement>(null)
  const [s, set] = useState<Split | null>(null)
  useEffect(() => {
    const form = box.current?.closest('form')
    if (!form) return
    const update = () => set(read(form, rules))
    update()
    form.addEventListener('input', update); form.addEventListener('change', update)
    return () => { form.removeEventListener('input', update); form.removeEventListener('change', update) }
  }, [rules])
  const line = (label: string, v: bigint, c: string, main?: boolean) => <div className={main ? 'main' : undefined}><dt>{label}</dt><dd className={v < 0n ? 'money minus' : 'money'}>{formatMoney(v, c)}</dd></div>
  return <div ref={box} className="wide profit" aria-live="polite"><h3>Your profit on one payment</h3>
    {!s ? <p className="empty">Enter the currency, what you pay and your price to see it.</p> : 'error' in s ? <p className="empty">{s.error}</p> : <div className="totals"><dl>
      {line('Customer pays, before tax', s.price, s.currency)}{line('You pay the supplier', -s.cost, s.currency)}{line('Partner earns at most', -s.commission, s.currency)}{line('Payment fee, estimated', -s.fee, s.currency)}
      {line(`You keep${s.price > 0n ? `, ${(Number(s.profit * 1000n / s.price) / 10).toFixed(1)}%` : ''}`, s.profit, s.currency, true)}</dl></div>}
    {s && !('error' in s) && !s.ok && <p className="notice">This is below your minimum of {formatMoney(s.required, s.currency)}. Raise the price or lower the commission. An admin or finance can also give a reason below.</p>}</div>
}
