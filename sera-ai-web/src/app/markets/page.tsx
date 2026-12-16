"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { assetClass, type SeraToken, seraTokens } from "@/lib/sera";

const MARKETS = {
  fx: {
    label: "FX",
    blurb:
      "Swap between stablecoins at Sera's rates, with no gas. Sera quotes first and you confirm.",
    pairs: [
      ["USDT", "MYRT", "US dollar to ringgit"],
      ["USDC", "MYRT", "US dollar to ringgit"],
      ["MYRT", "USDT", "Ringgit to US dollar"],
      ["USDC", "USDT", "Dollar to dollar"],
    ],
  },
  gold: {
    label: "Gold & commodities",
    blurb: "Buy and sell tokenised gold (XAUT) with stablecoins.",
    pairs: [],
  },
  stocks: {
    label: "Stocks",
    blurb: "Tokenised US stocks and ETFs from Ondo Global Markets, paid for in stablecoins.",
    pairs: [],
  },
} as const;

type Key = keyof typeof MARKETS;

export default function MarketsPage() {
  const [tab, setTab] = useState<Key>("fx");
  const [listed, setListed] = useState<SeraToken[]>([]);
  useEffect(() => {
    seraTokens()
      .then(setListed)
      .catch(() => undefined);
  }, []);
  const m = MARKETS[tab];
  // Gold and stock tokens appear here as soon as Sera lists them.
  const assets = listed.filter((t) => assetClass(t) === tab);
  return (
    <div className="page">
      <div className="page-head">
        <span className="eyebrow">Markets</span>
        <h1 className="display">FX, gold and stocks</h1>
        <p className="lede">
          Ask Sera for a rate, or tap a pair. Every trade shows you the quote before anything moves.
        </p>
      </div>
      <fieldset className="seg" aria-label="Market">
        {(Object.keys(MARKETS) as Key[]).map((k) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
            {MARKETS[k].label}
          </button>
        ))}
      </fieldset>
      <p className="muted" style={{ margin: 0 }}>
        {m.blurb}
      </p>
      {tab === "fx" ? (
        <div className="list">
          {MARKETS.fx.pairs.map(([from, to, desc]) => (
            <Link
              key={`${from}${to}`}
              className="list-row"
              href={`/?ask=${encodeURIComponent(`What's the rate for 100 ${from} to ${to} right now?`)}`}
            >
              <div className="badge" aria-hidden="true">
                {from.slice(0, 3)}
              </div>
              <div className="grow">
                <div style={{ fontWeight: 600 }}>
                  {from} → {to}
                </div>
                <div className="sub">{desc}</div>
              </div>
              <span className="btn btn-sm">Get rate</span>
            </Link>
          ))}
        </div>
      ) : assets.length > 0 ? (
        <>
          <div className="list">
            {assets.map((t) => (
              <Link
                key={t.address}
                className="list-row"
                href={`/?ask=${encodeURIComponent(`How is ${t.symbol} doing, and what would 100 USDT buy?`)}`}
              >
                <div className="badge" aria-hidden="true">
                  {t.symbol.slice(0, 4)}
                </div>
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{t.symbol}</div>
                  <div className="sub">
                    {tab === "gold" ? "Tokenised gold" : "Ondo tokenised stock"} · priced in
                    stablecoins
                  </div>
                </div>
                <span className="btn btn-sm">Ask Sera</span>
              </Link>
            ))}
          </div>
          <p className="sub" style={{ margin: 0 }}>
            Every trade needs your approval. Sera's analysis is information, not financial advice.
            {tab === "stocks" ? " Ondo stocks are not available to US or UK persons." : ""}
          </p>
        </>
      ) : (
        <div className="card stack" style={{ gap: 10 }}>
          <div className="tcard-flag">Listing now</div>
          <div style={{ fontWeight: 600 }}>
            {tab === "gold"
              ? "XAUT gold is being listed on Sera."
              : "Ondo stocks are being listed on Sera."}
          </div>
          <p className="sub" style={{ margin: 0 }}>
            They'll show up here as soon as Sera lists them. You'll be able to ask Sera what's
            moving the price and buy or sell with your stablecoins. Every trade needs your approval.
            Sera's analysis is information, not financial advice.
            {tab === "stocks" ? " Ondo stocks are not available to US or UK persons." : ""}
          </p>
        </div>
      )}
    </div>
  );
}
