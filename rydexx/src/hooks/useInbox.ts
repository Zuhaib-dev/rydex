"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import useSWR, { useSWRConfig } from "swr";
import { getSocket } from "@/lib/socket";

type Item = {
  _id: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  type: string;
};

export function useInbox(page = 1) {
  const account = useSession().data?.user.id;
  const { mutate: refresh } = useSWRConfig();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { data, error, isLoading, mutate } = useSWR<{
    notifications: Item[]; unreadCount: number; hasMore: boolean;
  }>(account ? ["inbox", account, page] : null, async () => {
    const res = await fetch("/api/notifications?page=" + page, { cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error();
    return res.json();
  });

  useEffect(() => {
    if (!account) return;
    const socket = getSocket();
    const sync = () => { void mutate(); };
    socket.on("new-notification", sync);
    socket.on("connect", sync);
    return () => {
      socket.off("new-notification", sync);
      socket.off("connect", sync);
    };
  }, [account, mutate]);

  async function markRead(notificationId: string) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch("/api/notifications", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notificationId }), signal: AbortSignal.timeout(10000),
      });
      if (!res.ok || !(await res.json()).success) throw new Error();
      await refresh(key => Array.isArray(key) && key[0] === "inbox" && key[1] === account);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return {
    notifications: data?.notifications ?? [], unreadCount: data?.unreadCount ?? 0,
    hasMore: data?.hasMore, loading: isLoading, busy, markRead,
    message: error ? "Inbox unavailable." : failed ? "Read status unconfirmed." : "",
    retry: () => { setFailed(false); void mutate(); },
  };
}
