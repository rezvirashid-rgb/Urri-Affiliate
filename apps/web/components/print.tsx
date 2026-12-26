'use client'
/** Opens the browser's own printing, where the page can be saved as a PDF. */
export function Print() { return <button type="button" className="button quiet screen-only" onClick={() => window.print()}>Print or save as PDF</button> }
