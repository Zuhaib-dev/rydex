const stages = ["Matched", "Payment", "Pickup", "On trip"];
const indices: Record<string, number> = {
  requested: 0, awaiting_payment: 1, confirmed: 2, arriving: 2, arrived: 2, started: 3,
};

export default function TripProgress({ status }: { status: string }) {
  const current = indices[status];
  if (current == null) return null;
  return <ol aria-label="Trip progress" className="mx-5 grid grid-cols-4 gap-1.5 lg:mx-6">
    {stages.map((label, index) => <li key={label} aria-current={index === current ? "step" : undefined}
      className={index > current ? "text-zinc-500" : "font-semibold text-zinc-900"}>
      <div className={`mb-1 h-1 rounded-full ${index > current ? "bg-zinc-200" : index === current ? "bg-emerald-600" : "bg-zinc-900"}`}/>
      <span className="text-[11px]">{index === 0 && current === 0 ? "Matching" : label}</span>
    </li>)}
  </ol>;
}
