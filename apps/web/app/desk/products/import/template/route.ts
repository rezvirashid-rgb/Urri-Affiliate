import { load, type Row } from '@/lib/api.ts'

const EXAMPLE: Record<string, string> = { Product: 'Stock Desk', Summary: 'Know your stock in every branch', Description: 'Stock counts, transfers and reports for shops with several branches.', Type: 'saas', Billing: 'monthly', Currency: 'USD', Cost: '50', Price: '100', 'Commission %': '20', 'Renewal commission %': '10', Brand: 'own', Features: 'Stock counts; Transfers; Reports' }
export async function GET() {
  const [columns, { suppliers, categories }] = await Promise.all([load<Row[]>('/desk/import/columns'), load('/desk/products')])
  const cell = (v: string) => `"${v.replace(/"/g, '""')}"`, values: Record<string, string> = { ...EXAMPLE, Supplier: suppliers[0]?.name ?? 'Your supplier', Category: categories.find((c: Row) => c.slug === 'software')?.name ?? categories[0]?.name ?? '' }
  const csv = [columns.map((c) => cell(c.title)), columns.map((c) => cell(values[c.title] ?? ''))].map((r) => r.join(',')).join('\r\n')
  return new Response(`\uFEFF${csv}\r\n`, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="products.csv"', 'cache-control': 'private, no-store' } })
}
