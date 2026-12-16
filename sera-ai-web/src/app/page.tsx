"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Chat } from "@/components/Chat";
import { SidePanel } from "@/components/SidePanel";

function Home() {
  const ask = useSearchParams()?.get("ask") ?? undefined;
  return (
    <div className="chat-layout">
      <Chat prefill={ask?.slice(0, 2000)} />
      <SidePanel />
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Home />
    </Suspense>
  );
}
