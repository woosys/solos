// 팀 세션 묶기: <메인>-claude / <메인>-codex / <메인>-gemini(-…)를 메인 세션 아래에 접어 둔다.

export type SessionState = "waiting" | "busy" | "idle";
export type Filter = "all" | SessionState;

export type GroupableSession = {
  name: string;
  state?: SessionState;
};

export type SessionGroup<T extends GroupableSession> = {
  main: T;
  children: T[];
  childBusy: number;
  childWaiting: number;
};

const CHILD_RE = /^(.+?)-(claude|codex|gemini)(?:-.+)?$/i;

// 부모 세션이 목록에 실제로 있을 때만 하위 팀원으로 본다(고아 세션은 메인으로 노출).
export function parentOf(
  name: string,
  names: ReadonlySet<string>,
): string | null {
  const m = CHILD_RE.exec(name);
  if (!m) return null;
  const base = m[1];
  return base !== name && names.has(base) ? base : null;
}

export function groupSessions<T extends GroupableSession>(
  list: readonly T[],
): SessionGroup<T>[] {
  const names = new Set(list.map((s) => s.name));
  const byParent = new Map<string, T[]>();
  const mains: T[] = [];

  for (const s of list) {
    const p = parentOf(s.name, names);
    if (p) {
      let arr = byParent.get(p);
      if (!arr) {
        arr = [];
        byParent.set(p, arr);
      }
      arr.push(s);
    } else {
      mains.push(s);
    }
  }

  return mains.map((main) => {
    const children = byParent.get(main.name) || [];
    let childBusy = 0;
    let childWaiting = 0;
    for (const c of children) {
      if (c.state === "busy") childBusy++;
      else if (c.state === "waiting") childWaiting++;
    }
    return { main, children, childBusy, childWaiting };
  });
}

// 필터 일치 여부: waiting·busy 필터는 하위 팀원이 해당 상태인 메인 그룹도 포함해 놓치지 않게 한다.
export function groupMatches<T extends GroupableSession>(
  g: SessionGroup<T>,
  filter: Filter,
): boolean {
  if (filter === "all") return true;
  const ms = g.main.state || "idle";
  if (ms === filter) return true;
  if (filter === "busy") return g.childBusy > 0;
  if (filter === "waiting") return g.childWaiting > 0;
  return false;
}

export function groupCounts<T extends GroupableSession>(
  groups: readonly SessionGroup<T>[],
): Record<Filter, number> {
  return {
    all: groups.length,
    waiting: groups.filter((g) => groupMatches(g, "waiting")).length,
    busy: groups.filter((g) => groupMatches(g, "busy")).length,
    idle: groups.filter((g) => groupMatches(g, "idle")).length,
  };
}
