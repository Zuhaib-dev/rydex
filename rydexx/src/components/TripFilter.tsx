export default function TripFilter({ value, change }: { value: string; change: (group: string) => void }) {
  return <label className="flex items-center gap-3 text-sm font-semibold">
    Show
    <select className="min-h-11 min-w-0 rounded-lg border bg-background px-3" value={value} onChange={e => change(e.target.value)}>
      <option value="all">All trips</option>
      <option value="active">Active &amp; scheduled</option>
      <option value="completed">Completed</option>
      <option value="cancelled">Cancelled, rejected &amp; expired</option>
    </select>
  </label>;
}

export function TripPages({ page, pages, change }: { page: number; pages?: number; change: (page: number) => void }) {
  if (page === 1 && (!pages || pages <= 1)) return null;
  return <nav aria-label="Trip pages" className="mt-4 flex items-center justify-between text-sm">
    <button className="min-h-11 px-3 disabled:opacity-40" disabled={page === 1} onClick={() => change(page - 1)}>Newer</button>
    <span>Page {page}{pages ? " of " + pages : ""}</span>
    <button className="min-h-11 px-3 disabled:opacity-40" disabled={!pages || page >= pages} onClick={() => change(page + 1)}>Older</button>
  </nav>;
}
