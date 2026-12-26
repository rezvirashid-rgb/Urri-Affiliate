import type { Metadata } from 'next'
import { Front } from '@/components/front.tsx'
import { siteUrl } from '@/lib/api.ts'

export const metadata: Metadata = { title: 'Developer guide' }
const LEAD = `{
  "productId": "the id from the products list",
  "companyName": "Lotus Cafes",
  "country": "BD",
  "contactName": "Hana Rahman",
  "contactEmail": "hana@example.com",
  "requirement": "A till for three branches"
}`
export default async function Page() {
  const api = process.env.PUBLIC_API_URL ?? `${await siteUrl()}/api`
  return <Front plain><h1>Developer guide</h1>
    <p>Send referrals from your own software and read where they stand. Your plan must include API access.</p>
    <section><h2>1. Make a key</h2><p>Open Account, then Connect other software, then Create a key. Start with a test key. The key is shown once. A key never does more than the person who made it, and cannot change the team or the account.</p></section>
    <section><h2>2. Practise with a test key</h2><p>A test key works only on the addresses that start with <code>/test</code>. What it sends is kept apart: no lead, customer or payment is created.</p>
      <ul className="notes"><li><code>GET /test/products</code> <small>products you can name</small></li><li><code>POST /test/leads</code> <small>send a practice referral</small></li><li><code>GET /test/leads</code> <small>read them back</small></li><li><code>DELETE /test/leads</code> <small>clear them</small></li></ul>
      <pre className="code">{`curl -X POST ${api}/test/leads \\\n  -H "Authorization: Bearer key_test_..." \\\n  -H "Content-Type: application/json" \\\n  -d '${LEAD}'`}</pre></section>
    <section><h2>3. Go live</h2><p>Make an ordinary key and use these. The fields are the same, plus <code>consent: true</code> when the customer agreed that you share their details.</p>
      <ul className="notes"><li><code>GET /partner/products</code></li><li><code>POST /partner/leads</code> <small>register a referral</small></li><li><code>GET /partner/leads</code> <small>where your referrals stand</small></li></ul></section>
    <section><h2>Answers and limits</h2><p>Answers are JSON. 401 means the key is missing or withdrawn, 403 that it may not do this, 422 that something sent was not accepted (the <code>message</code> says what), 429 that you are sending too fast.</p></section>
    <section><h2>Hear about changes</h2><p>Add an address under Connect other software and we send updates to it, signed with your secret in the <code>x-signature</code> header (HMAC SHA-256 of the body).</p></section>
  </Front>
}
