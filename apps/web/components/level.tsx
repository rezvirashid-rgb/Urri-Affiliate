import { load, type Row } from '@/lib/api.ts'

export async function Level() {
  const { level, levels } = await load('/partner/level')
  return <section><h2>Your level: {level.name}</h2>
    <p>{level.benefit}. Paid sales so far: {level.sales}.{level.next ? ` ${level.next.name} starts at ${level.next.min_sales}.` : ''}</p>
    <ul className="notes">{levels.map((l: Row) => <li key={l.position}><strong>{l.name}</strong> <small>from {l.min_sales} sales: {l.benefit}</small></li>)}</ul>
    <p><small>A level never changes commission you have agreed or earned.</small></p></section>
}
