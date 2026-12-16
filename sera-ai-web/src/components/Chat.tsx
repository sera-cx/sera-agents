"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type Block, cardsFrom, TOOL_LABELS, visibleText } from "@/lib/cards";
import { useSession } from "@/lib/session";
import { ToolCards } from "./ToolCards";

/** A turn as the API sees it. Assistant content is kept exactly as returned. */
type Turn = { role: "user"; content: string } | { role: "assistant"; content: Block[] };

const SUGGESTIONS = [
  "What's in my wallet?",
  "Quote 100 USDT to MYRT",
  "Request RM 80 from Sarah",
  "Show my recent payments",
];

const ASK_KEY = "sera-ai:ask-after-sign-in";
const storeKey = (user: string) => `sera-ai:chat:${user}`;

export function Chat({ prefill }: { prefill?: string }) {
  const { ready, authenticated, login, account, accountError, token, refreshActivity } =
    useSession();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState(prefill ?? "");
  const [streamText, setStreamText] = useState("");
  const [activity, setActivity] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!account) return;
    try {
      const saved = sessionStorage.getItem(storeKey(account.user_id));
      if (saved) setTurns(JSON.parse(saved) as Turn[]);
    } catch {
      // A broken saved chat just starts fresh.
    }
  }, [account]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: also scroll while a reply streams in.
  useEffect(() => {
    if (account) sessionStorage.setItem(storeKey(account.user_id), JSON.stringify(turns));
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [turns, account, streamText]);

  const send = useCallback(
    async (text: string) => {
      const msg = text.trim();
      if (!msg || busy) return;
      // Browsing is open to everyone; asking needs an account. Keep the question and send it after sign-in.
      if (!authenticated) {
        sessionStorage.setItem(ASK_KEY, msg);
        login();
        return;
      }
      if (!account) return;
      setError(undefined);
      setDraft("");
      // Drop a dangling user turn (a failed request) so turns keep alternating.
      const base =
        turns.length && turns[turns.length - 1].role === "user" ? turns.slice(0, -1) : turns;
      const next: Turn[] = [...base, { role: "user", content: msg }];
      setTurns(next);
      setBusy(true);
      setStreamText("");
      setActivity(undefined);
      abort.current = new AbortController();
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${await token()}` },
          body: JSON.stringify({ messages: next }),
          signal: abort.current.signal,
        });
        if (!res.ok || !res.body) {
          const b = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(b.error ?? "Sera is unavailable right now.");
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let done: Block[] | undefined;
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          buf += decoder.decode(value, { stream: true });
          for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const ev = JSON.parse(line) as
              | { type: "text"; text: string }
              | { type: "tool"; name: string }
              | { type: "done"; content: Block[] }
              | { type: "error"; message: string };
            if (ev.type === "text") {
              setActivity(undefined);
              setStreamText((t) => t + ev.text);
            } else if (ev.type === "tool") setActivity(TOOL_LABELS[ev.name] ?? "Working");
            else if (ev.type === "done") done = ev.content;
            else if (ev.type === "error") setError(ev.message);
          }
        }
        if (done) {
          setTurns([...next, { role: "assistant", content: done }]);
          void refreshActivity();
        }
      } catch (e) {
        if (!(e instanceof Error && e.name === "AbortError"))
          setError(e instanceof Error ? e.message : "Something went wrong.");
      } finally {
        setBusy(false);
        setStreamText("");
        setActivity(undefined);
      }
    },
    [busy, turns, token, refreshActivity, authenticated, account, login],
  );

  // Send the question the person typed before signing in, once their wallet is ready.
  useEffect(() => {
    if (!account || busy) return;
    const ask = sessionStorage.getItem(ASK_KEY);
    if (!ask) return;
    sessionStorage.removeItem(ASK_KEY);
    void send(ask);
  }, [account, busy, send]);

  function newChat() {
    abort.current?.abort();
    setTurns([]);
    setError(undefined);
  }

  const empty = turns.length === 0 && !busy;
  return (
    <section className="chat-col" aria-label="Chat with Sera">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div className="stack" style={{ gap: 8 }}>
          <h1 className="display">{empty ? "Hi, I'm Sera. What do you need moved?" : "Sera"}</h1>
          {empty && (
            <p className="lede">
              Ask in plain words. I check rates, send, request and convert stablecoins. Anything
              outside your limits waits for you to approve.
            </p>
          )}
        </div>
        {!empty && (
          <button type="button" className="btn btn-sm" onClick={newChat}>
            New chat
          </button>
        )}
      </div>

      {accountError && (
        <div className="error-box">Couldn't set up your Sera wallet: {accountError}</div>
      )}

      <div className="thread" aria-live="polite">
        {turns.map((t, i) =>
          t.role === "user" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: turns are append-only and have no id.
            <div key={i} className="bubble-user">
              {t.content}
            </div>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: turns are append-only and have no id.
            <div key={i} className="turn">
              <div className="avatar" aria-hidden="true">
                S
              </div>
              <div className="turn-body">
                {visibleText(t.content) && (
                  <div className="turn-text">{visibleText(t.content)}</div>
                )}
                <ToolCards cards={cardsFrom(t.content)} />
              </div>
            </div>
          ),
        )}
        {busy && (
          <div className="turn">
            <div className="avatar" aria-hidden="true">
              S
            </div>
            <div className="turn-body">
              {streamText && <div className="turn-text">{streamText}</div>}
              {(activity || !streamText) && (
                <div className="working">
                  <span className="dots">{activity ?? "Thinking"}</span>
                </div>
              )}
            </div>
          </div>
        )}
        {error && (
          <div className="error-box" role="alert">
            {error}
          </div>
        )}
        <div ref={endRef} />
      </div>

      {empty && (
        <div className="chips">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              className="btn btn-sm"
              onClick={() => send(s)}
              disabled={!ready || (authenticated && !account)}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <label htmlFor="ask" className="sr-only">
          Ask Sera
        </label>
        <textarea
          id="ask"
          rows={1}
          value={draft}
          maxLength={2000}
          placeholder={
            authenticated && !account
              ? "Setting up your wallet…"
              : "Ask Sera to send, request, convert or check…"
          }
          disabled={!ready || (authenticated && !account)}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(draft);
            }
          }}
        />
        <button
          type="submit"
          className="send-btn"
          aria-label="Send"
          disabled={!ready || (authenticated && !account) || busy || !draft.trim()}
        >
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 19V5" />
            <path d="m5 12 7-7 7 7" />
          </svg>
        </button>
      </form>
    </section>
  );
}
