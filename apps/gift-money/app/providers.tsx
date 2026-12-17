"use client";
import { SeraProvider } from "@sera-apps/kit/react";
import type { ReactNode } from "react";

export function Providers({ children }: { children: ReactNode }) {
  return <SeraProvider>{children}</SeraProvider>;
}
