"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Address } from "viem";
import { NETWORK } from "@/lib/config";
import { groupByCurrency, holdings } from "@/lib/sera";
import { useSession } from "@/lib/session";
import { type TaskGroup, useTasks } from "@/lib/tasks";

export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="Sera home">
      {/* biome-ignore lint/performance/noImgElement: a small static SVG wordmark. */}
      <img src="/sera-logo.svg" alt="sera" width={92} height={9} />
    </Link>
  );
}

/** Shown in place of personal data until the person signs in. Browsing needs no account. */
export function SignInCard({ title, text }: { title: string; text: string }) {
  const { login, ready } = useSession();
  return (
    <section className="card stack" style={{ gap: 10, maxWidth: 520 }}>
      <div style={{ fontWeight: 700, fontSize: 18 }}>{title}</div>
      <p className="sub" style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
        {text}
      </p>
      <div className="row" style={{ gap: 10 }}>
        <button type="button" className="btn btn-primary" onClick={login} disabled={!ready}>
          Sign in
        </button>
      </div>
    </section>
  );
}

const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** The balance, small: the biggest currency, and how many others. Opens "Your money". */
function Balance() {
  const { account } = useSession();
  const [text, setText] = useState<string>();
  useEffect(() => {
    if (!account) return;
    holdings(account.wallet_address as Address)
      .then((hs) => {
        const g = groupByCurrency(hs);
        if (g.length === 0) return setText("No money yet");
        const first = g[0];
        const more = g.length - 1;
        setText(
          `${first.currency === "USD" ? "$" : `${first.currency} `}${fmt(first.total)}${more ? ` + ${more} more` : ""}`,
        );
      })
      .catch(() => setText(undefined));
  }, [account]);
  if (!account) return null;
  return (
    <Link href="/wallet" className="balance" aria-label="Your money">
      <span className="balance-label">Your money</span>
      <span className="balance-value">{text ?? "…"}</span>
    </Link>
  );
}

const GROUPS: { id: TaskGroup; label: string }[] = [
  { id: "needs_you", label: "Needs you" },
  { id: "in_progress", label: "In progress" },
  { id: "done", label: "Done" },
];

function TaskList({ onPick }: { onPick(): void }) {
  const { tasks, currentId, open, groupOf } = useTasks();
  const router = useRouter();
  const path = usePathname();
  if (tasks.length === 0) return <p className="tasks-empty">Your tasks will show up here.</p>;
  return (
    <>
      {GROUPS.map((g) => {
        const list = tasks.filter((t) => groupOf(t) === g.id);
        if (list.length === 0) return null;
        return (
          <section key={g.id} className="task-group" aria-label={g.label}>
            <h2 className={`task-group-h ${g.id}`}>
              {g.label}
              <span className="count">{list.length}</span>
            </h2>
            {list.map((t) => (
              <button
                key={t.id}
                type="button"
                className="task-link"
                aria-current={t.id === currentId && path === "/" ? "page" : undefined}
                onClick={() => {
                  open(t.id);
                  if (path !== "/") router.push("/");
                  onPick();
                }}
              >
                {t.title}
              </button>
            ))}
          </section>
        );
      })}
    </>
  );
}

function Account() {
  const { ready, authenticated, login, logout, email } = useSession();
  if (!ready) return null;
  if (!authenticated)
    return (
      <button type="button" className="btn btn-primary" onClick={login}>
        Sign in
      </button>
    );
  return (
    <div className="account">
      <span className="account-name">{email ?? "Signed in"}</span>
      <button type="button" className="link-btn" onClick={() => void logout()}>
        Sign out
      </button>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { open } = useTasks();
  const router = useRouter();
  const path = usePathname();
  const [drawer, setDrawer] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: close the drawer on every navigation.
  useEffect(() => setDrawer(false), [path]);

  function newTask() {
    open(undefined);
    setDrawer(false);
    if (path !== "/") router.push("/");
  }

  return (
    <div className="shell">
      <header className="topbar">
        <button
          type="button"
          className="icon-btn"
          aria-label="Your tasks"
          aria-expanded={drawer}
          onClick={() => setDrawer(!drawer)}
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M4 7h16M4 12h16M4 17h10" />
          </svg>
        </button>
        <Brand />
        <button type="button" className="icon-btn" aria-label="New task" onClick={newTask}>
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </header>
      <nav className={`side${drawer ? " open" : ""}`} aria-label="Tasks">
        <div className="side-top">
          <Brand />
          {NETWORK !== "mainnet" && <span className="test-pill">Test mode</span>}
        </div>
        <Balance />
        <button type="button" className="btn btn-primary new-task" onClick={newTask}>
          New task
        </button>
        <div className="tasks">
          <TaskList onPick={() => setDrawer(false)} />
        </div>
        <div className="side-bottom">
          <Account />
        </div>
      </nav>
      {drawer && (
        <button
          type="button"
          className="scrim"
          aria-label="Close"
          onClick={() => setDrawer(false)}
        />
      )}
      <main className="main">{children}</main>
    </div>
  );
}
