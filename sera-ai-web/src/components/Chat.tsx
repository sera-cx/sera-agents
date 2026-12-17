"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type Block, cardsFrom, TOOL_LABELS, visibleText } from "@/lib/cards";
import { useSession } from "@/lib/session";
import { ASK_KEY, type Turn, useTasks } from "@/lib/tasks";
import { ToolCards } from "./ToolCards";

/** Quick starts on the home screen. Each one opens a task with this first message. */
const QUICK_STARTS = [
  { label: "Pay a bill", ask: "I need to pay a bill." },
  { label: "Send money", ask: "I want to send money to someone." },
  { label: "Top up", ask: "How do I add money to my Sera wallet?" },
  { label: "Cash out", ask: "I want to cash out to my bank." },
  { label: "Subscribe", ask: "Help me set up a monthly payment." },
  { label: "Buy", ask: "I want to buy something." },
];

/** Ready-made tasks from the Sera apps. */
const APP_TASKS = [
  { label: "Pay my team (Gaji)", ask: "Help me pay my team with Gaji." },
  {
    label: "Get paid at my shop (Kedai Pay)",
    ask: "Help me set up Kedai Pay so my shop can get paid.",
  },
  {
    label: "Send home every month (Pulang)",
    ask: "Help me send money home every month with Pulang.",
  },
  { label: "Split a bill (Kongsi)", ask: "Help me split a bill with friends using Kongsi." },
  { label: "Send an invoice (Invois)", ask: "Help me send an invoice with Invois." },
];

export function Chat() {
  const { ready, authenticated, login, account, accountError, token, refreshActivity } =
    useSession();
  const { current, create, setTurns } = useTasks();
  const [draft, setDraft] = useState("");
  const [streamText, setStreamText] = useState("");
  const [activity, setActivity] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const turns = current?.turns ?? [];

  // biome-ignore lint/correctness/useExhaustiveDependencies: also scroll while a reply streams in.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [turns.length, streamText]);

  // A fresh draft and no stale error when the person switches tasks.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run only when the open task changes.
  useEffect(() => {
    setError(undefined);
    setDraft("");
  }, [current?.id]);

  const send = useCallback(
    async (text: string, fresh = false) => {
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
      const id = (!fresh && current?.id) || create(msg);
      const prior = fresh ? [] : (current?.turns ?? []);
      // Drop a dangling user turn (a failed request) so turns keep alternating.
      const base = prior.at(-1)?.role === "user" ? prior.slice(0, -1) : prior;
      const next: Turn[] = [...base, { role: "user", content: msg }];
      setTurns(id, next);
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
            } else if (ev.type === "tool") setActivity(TOOL_LABELS[ev.name] ?? "Working on it");
            else if (ev.type === "done") done = ev.content;
            else if (ev.type === "error") setError(ev.message);
          }
        }
        if (done) {
          setTurns(id, [...next, { role: "assistant", content: done }]);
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
    [busy, authenticated, login, account, current, create, setTurns, token, refreshActivity],
  );

  // Send the question the person typed before signing in, once their wallet is ready.
  useEffect(() => {
    if (!account || busy) return;
    const ask = sessionStorage.getItem(ASK_KEY);
    if (!ask) return;
    sessionStorage.removeItem(ASK_KEY);
    void send(ask, true);
  }, [account, busy, send]);

  const locked = !ready || (authenticated && !account);
  const composer = (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void send(draft);
      }}
    >
      <label htmlFor="ask" className="sr-only">
        Tell Sera what you need
      </label>
      <textarea
        id="ask"
        rows={current ? 1 : 2}
        value={draft}
        maxLength={2000}
        placeholder={
          authenticated && !account
            ? "Getting your account ready…"
            : current
              ? "Reply to Sera…"
              : "Pay my phone bill, send RM 200 to Mum, cancel my gym…"
        }
        disabled={locked}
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
        disabled={locked || busy || !draft.trim()}
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 19V5" />
          <path d="m5 12 7-7 7 7" />
        </svg>
      </button>
    </form>
  );

  if (!current)
    return (
      <section className="home" aria-labelledby="home-h">
        <h1 id="home-h" className="home-title">
          What do you need done?
        </h1>
        {accountError && (
          <div className="error-box">We couldn't open your account: {accountError}</div>
        )}
        {composer}
        <div className="quick">
          {QUICK_STARTS.map((q) => (
            <button
              key={q.label}
              type="button"
              className="quick-btn"
              onClick={() => send(q.ask)}
              disabled={locked}
            >
              {q.label}
            </button>
          ))}
        </div>
        <div className="ready">
          <h2 className="ready-h">Ready-made tasks</h2>
          <div className="ready-list">
            {APP_TASKS.map((a) => (
              <button
                key={a.label}
                type="button"
                className="ready-btn"
                onClick={() => send(a.ask)}
                disabled={locked}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
        {error && (
          <div className="error-box" role="alert">
            {error}
          </div>
        )}
      </section>
    );

  return (
    <section className="task" aria-label={current.title}>
      <h1 className="task-title">{current.title}</h1>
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
      {composer}
    </section>
  );
}
