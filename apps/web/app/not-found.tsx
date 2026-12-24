import Link from 'next/link'
export default function NotFound() { return <main className="inside"><h1>This page does not exist</h1><p>The link may be old, or it may belong to another account.</p><p><Link href="/">Go to the start page</Link></p></main> }
