import {money,type TripEntry} from "@/lib/settlement";

export default function TripStatement({rows}:{rows:TripEntry[]}) {
  if(!rows.length)return <p className="py-6 text-sm text-zinc-600">No completed paid trips for this day.</p>;
  return <ul className="divide-y divide-zinc-200 text-sm">
    {rows.map(row=><li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-4">
      <div><strong className="capitalize">{row.method}</strong> · {new Date(row.completedAt).toLocaleTimeString("en-IN",{timeZone:"Asia/Kolkata",hour:"2-digit",minute:"2-digit"})}
        <p className="text-xs text-zinc-500">Trip #{row.id.slice(-8)}</p></div>
      <div className="ml-auto text-right"><strong>{money(row.earned)} earned</strong>
        <p className="text-xs text-zinc-600">{money(row.gross)} fare · {money(row.commission)} fee</p></div>
    </li>)}
  </ul>;
}
