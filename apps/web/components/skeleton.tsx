/** Grey shapes where the title, the figures and the list of a page will appear. */
export function Skeleton() {
  return <div className="skeleton" role="status" aria-label="Loading">
    <div className="bone title" />
    <div className="kpis" aria-hidden="true">{[0, 1, 2, 3].map((n) => <section key={n}><div className="bone short" /><div className="bone tall" /></section>)}</div>
    <section aria-hidden="true">{[0, 1, 2, 3, 4].map((n) => <div className="bone line" key={n} />)}</section>
  </div>
}
