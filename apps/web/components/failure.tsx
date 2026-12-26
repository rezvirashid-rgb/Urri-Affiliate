'use client'
import Link from 'next/link'
import { useEffect } from 'react'

/** What a person sees when a page cannot load: what happened, what they can do, and a reference to quote. */
export function Failure({ error, reset, home = '/' }: { error: Error & { digest?: string }; reset: () => void; home?: string }) {
  useEffect(() => { console.warn(error.message) }, [error])
  const offline = error.digest === 'OFFLINE', reference = offline ? '' : error.digest?.replace(/^REF-/, '')
  return <section role="alert">
    <h1>This page could not load</h1>
    <p>{offline ? 'The server cannot be reached. Check your connection, wait a moment and try again.' : 'Something went wrong on our side. Your data is safe.'}</p>
    {reference && <p><small>If you report this, give the reference <code>{reference}</code>.</small></p>}
    {/* A full reload asks the server again. Resetting alone would show the same failed answer. */}
    <p className="form-end"><button className="button" onClick={() => { reset(); location.reload() }}>Try again</button><Link className="button quiet" href={home}>Go to the home page</Link></p>
  </section>
}
