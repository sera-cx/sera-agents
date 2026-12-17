"use client";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { readHashState } from "./link";
import { listPayments, publicClient } from "./pay";
import type { Plan } from "./plans";
import { useSera } from "./react";
import { Button } from "./ui";

/** A link with a QR code, plus native share or copy. */
export function ShareLink({
  url,
  title,
  qr = true,
}: {
  url: string;
  title?: string;
  qr?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="sa-pay">
      {qr ? (
        <div className="sa-qr">
          <QRCodeSVG
            value={url}
            size={200}
            marginSize={2}
            fgColor="#0b0b0f"
            aria-label="QR code for the link"
          />
        </div>
      ) : null}
      <input
        className="sa-input"
        readOnly
        value={url}
        aria-label="Link"
        onFocus={(e) => e.target.select()}
      />
      <Button
        variant="ghost"
        className="sa-btn-block"
        onClick={async () => {
          if (navigator.share) {
            await navigator.share({ title, url }).catch(() => {});
          } else {
            await navigator.clipboard?.writeText(url);
            setCopied(true);
          }
        }}
      >
        {copied ? "Copied" : "Share link"}
      </Button>
    </div>
  );
}

/** The plan in the URL fragment, if it is of the given kind. Re-reads on hash change. */
export function useHashPlan<K extends Plan["kind"]>(kind: K) {
  const [plan, setPlan] = useState<Extract<Plan, { kind: K }> | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const read = () => {
      const s = readHashState<Plan>();
      setPlan(s?.kind === kind ? (s as Extract<Plan, { kind: K }>) : null);
      setLoaded(true);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [kind]);
  return { plan, loaded };
}

/** JSON kept in localStorage under one key. */
export function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) setValue(JSON.parse(raw));
    } catch {}
  }, [key]);
  return [
    value,
    (v: T) => {
      setValue(v);
      localStorage.setItem(key, JSON.stringify(v));
    },
  ];
}

/** Payments received by `payTo` in `symbol` since `fromBlock`, refreshed every 20s. */
export function useReceipts(
  symbol: string | undefined,
  payTo: string | undefined,
  fromBlock?: string,
) {
  const { tokens, network } = useSera();
  const [items, setItems] = useState<Awaited<ReturnType<typeof listPayments>>>([]);
  const token = tokens.find((t) => t.symbol === symbol);
  useEffect(() => {
    if (!token || !payTo || !fromBlock) return;
    let live = true;
    const load = () =>
      listPayments(network, token.address, payTo as `0x${string}`, BigInt(fromBlock))
        .then((x) => live && setItems(x))
        .catch(() => {});
    load();
    const t = setInterval(load, 20_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [token, payTo, fromBlock, network]);
  return { items, token };
}

/** Current block, for stamping a new link so receipts can be found later. */
export async function currentBlock(network: Parameters<typeof publicClient>[0]) {
  return publicClient(network)
    .getBlockNumber()
    .then((b) => b.toString())
    .catch(() => undefined);
}
