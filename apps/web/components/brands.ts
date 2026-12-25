import type { Row } from '@/lib/api.ts'
import type { Side } from './paint.ts'

const side = (b: Row): Side => ({ name: b.name, logo: b.logo_file_id ? `/download/partner/marketing/files/${b.logo_file_id}` : undefined, colour: b.colour ?? '#17263a', contact: b.contact ?? undefined })
/** The platform's brand and the partner's own, ready to draw. */
export const sidesOf = (brands: Row[]): { brand: Side; partner: Side } => ({ brand: side(brands.find((b) => !b.mine)!), partner: side(brands.find((b) => b.mine)!) })
