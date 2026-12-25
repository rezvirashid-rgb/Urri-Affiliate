import type { Row, Tx } from '@app/db'
import { z } from 'zod'

const word = z.string().trim().max(80).optional().transform((v) => v || undefined)
/** A number typed into a filter. Anything else is ignored. */
const figure = z.coerce.number().positive().max(1e12).optional().catch(undefined)
export const Search = z.object({ q: word, category: word, industry: word, country: word, type: word, sort: z.enum(['featured', 'name', 'rating']).catch('featured') })
export const PartnerSearch = Search.extend({ rate: figure, price: figure, availability: word, show: z.enum(['favourites', 'selling', 'open']).optional().catch(undefined) })
export type SearchInput = z.infer<typeof Search>

/** Filters published listings. `view` is the caller's own view, so a search can never reach more than the caller may see. */
export function searchProducts(tx: Tx, view: 'customer_api.products' | 'partner_api.products', s: SearchInput & { rate?: number; price?: number; availability?: string; show?: string }): Promise<Row[]> {
  // Commission, price and eligibility only exist in the partner's view.
  const partner = view === 'partner_api.products'
  const more = partner ? ` AND ($6::numeric IS NULL OR top_rate_bps >= $6 * 100) AND ($7::numeric IS NULL OR (NOT price_on_request AND price_minor <= $7 * 100)) AND ($8::text IS NULL OR availability = $8)
    AND ($9::text IS NULL OR ($9 = 'favourites' AND favourite) OR ($9 = 'selling' AND partnership_status = 'approved') OR ($9 = 'open' AND partnership_status IS DISTINCT FROM 'approved'))` : ''
  const order = { featured: 'featured DESC, stars DESC NULLS LAST, name', name: 'name', rating: 'stars DESC NULLS LAST, ratings DESC NULLS LAST, name' }[s.sort]
  return tx.rows(
    `SELECT * FROM ${view} WHERE ($1::text IS NULL OR concat_ws(' ', code, name, summary, description, category, brand_name, details->>'problems', details->>'features', array_to_string(industries, ' ')) ILIKE '%' || $1 || '%')
       AND ($2::text IS NULL OR category = $2) AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM unnest(industries) i WHERE lower(i) = lower($3))) AND ($4::text IS NULL OR countries = '{}' OR $4 = ANY (countries)) AND ($5::text IS NULL OR product_type = $5)${more} ORDER BY ${order} LIMIT 200`,
    [s.q?.replace(/[%_\\]/g, '\\$&') ?? null, s.category ?? null, s.industry ?? null, s.country ?? null, s.type ?? null, ...(partner ? [s.rate ?? null, s.price ?? null, s.availability ?? null, s.show ?? null] : [])])
}
/** Choices for the filters, taken from what is actually listed. */
export async function filterChoices(tx: Tx, view: 'customer_api.products' | 'partner_api.products'): Promise<{ categories: string[]; industries: string[] }> {
  const r = await tx.row(`SELECT coalesce(array_agg(DISTINCT category ORDER BY category), '{}') AS categories, (SELECT coalesce(array_agg(DISTINCT i ORDER BY i), '{}') FROM ${view}, unnest(industries) i) AS industries FROM ${view}`)
  return r as { categories: string[]; industries: string[] }
}
