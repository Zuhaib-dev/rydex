import { MessageCircle, Phone } from "lucide-react";

export default function QuickContact({ phone, name, unread, openChat, detail }: {
  phone?: string; name: string; unread: number; openChat?: () => void; detail?: string;
}) {
  return <div className="flex min-h-14 items-center gap-2 px-5 text-zinc-950 lg:hidden">
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-bold">{name}</p>
      {detail && <p className="truncate text-xs text-zinc-600">{detail}</p>}
    </div>
    {phone && <a aria-label={"Call " + name} href={"tel:" + phone}
      className="grid size-11 place-items-center rounded-full bg-zinc-100"><Phone size={18}/></a>}
    {openChat && <button onClick={openChat} aria-label={"Message " + name + (unread ? ", " + unread + " unread" : "")}
      className="relative grid size-11 place-items-center rounded-full bg-zinc-950 text-white">
      <MessageCircle size={18}/>
      {unread > 0 && <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-emerald-700 px-1 text-xs font-bold">{unread}</span>}
    </button>}
  </div>;
}
