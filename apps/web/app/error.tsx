'use client'
export default function Failure({ reset }: { reset: () => void }) { return <main className="inside"><h1>This page could not load</h1><p>The server did not answer. Your data is safe.</p><p><button className="button" onClick={reset}>Try again</button></p></main> }
