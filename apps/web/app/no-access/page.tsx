import Link from 'next/link'

export default async function NoAccess({ searchParams }: { searchParams: Promise<{ why?: string }> }) {
  const { why } = await searchParams
  return <main className="inside"><h1>This page is not open to you</h1><p>{why?.slice(0, 300) || 'Your role does not include it.'}</p><p><Link href="/">Back to your home page</Link></p></main>
}
