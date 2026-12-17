"use client";

/**
 * Tasks: every request to Sera is its own chat. Saved in this browser per
 * signed-in user (no server copy yet), newest first, at most 50.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type Block, cardsFrom } from "./cards";
import { useSession } from "./session";

export type Turn = { role: "user"; content: string } | { role: "assistant"; content: Block[] };

export interface Task {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  turns: Turn[];
}

export type TaskGroup = "needs_you" | "in_progress" | "done";

const MAX_TASKS = 50;

/** A question waiting to become a new task (after sign-in, or from another page). */
export const ASK_KEY = "sera-ai:ask";

/** Starts a new task with this message from any page: the home screen picks it up. */
export function askSera(text: string) {
  sessionStorage.setItem(ASK_KEY, text.slice(0, 2000));
}
const key = (user: string) => `sera-ai:tasks:${user}`;

interface Tasks {
  tasks: Task[];
  currentId?: string;
  current?: Task;
  open(id?: string): void;
  /** Starts a new task with its first message and returns its id. */
  create(firstMessage: string): string;
  setTurns(id: string, turns: Turn[]): void;
  remove(id: string): void;
  groupOf(t: Task): TaskGroup;
}

const Ctx = createContext<Tasks | null>(null);

export function useTasks(): Tasks {
  const t = useContext(Ctx);
  if (!t) throw new Error("useTasks outside TasksProvider");
  return t;
}

const titleFrom = (msg: string) => {
  const t = msg.replace(/\s+/g, " ").trim();
  return t.length > 48 ? `${t.slice(0, 47)}…` : t;
};

export function TasksProvider({ children }: { children: React.ReactNode }) {
  const { account, pending, queued } = useSession();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [currentId, setCurrentId] = useState<string>();
  const user = account?.user_id;

  useEffect(() => {
    setCurrentId(undefined);
    if (!user) return setTasks([]);
    try {
      const saved = localStorage.getItem(key(user));
      setTasks(saved ? (JSON.parse(saved) as Task[]) : []);
    } catch {
      setTasks([]);
    }
  }, [user]);

  useEffect(() => {
    if (user) localStorage.setItem(key(user), JSON.stringify(tasks.slice(0, MAX_TASKS)));
  }, [tasks, user]);

  const create = useCallback((firstMessage: string) => {
    const now = Date.now();
    const id = `t${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    setTasks((ts) => [
      { id, title: titleFrom(firstMessage), createdAt: now, updatedAt: now, turns: [] },
      ...ts,
    ]);
    setCurrentId(id);
    return id;
  }, []);

  const setTurns = useCallback((id: string, turns: Turn[]) => {
    setTasks((ts) => {
      const t = ts.find((x) => x.id === id);
      if (!t) return ts;
      const next = { ...t, turns, updatedAt: Date.now() };
      return [next, ...ts.filter((x) => x.id !== id)];
    });
  }, []);

  const remove = useCallback((id: string) => {
    setTasks((ts) => ts.filter((t) => t.id !== id));
    setCurrentId((c) => (c === id ? undefined : c));
  }, []);

  const groupOf = useCallback(
    (t: Task): TaskGroup => {
      const cards = t.turns.flatMap((x) => (x.role === "assistant" ? cardsFrom(x.content) : []));
      const waiting = new Set(pending.map((p) => p.id));
      const going = new Set(queued.map((q) => q.id));
      if (cards.some((c) => c.kind === "approval" && waiting.has(c.id))) return "needs_you";
      if (cards.some((c) => c.kind === "queued" && going.has(c.paymentId))) return "in_progress";
      // A question still waiting for Sera's answer counts as in progress.
      if (t.turns.at(-1)?.role === "user") return "in_progress";
      return "done";
    },
    [pending, queued],
  );

  const value = useMemo<Tasks>(
    () => ({
      tasks,
      currentId,
      current: tasks.find((t) => t.id === currentId),
      open: setCurrentId,
      create,
      setTurns,
      remove,
      groupOf,
    }),
    [tasks, currentId, create, setTurns, remove, groupOf],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
