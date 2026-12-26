import type { GameState } from "./game";

export const GUEST_RECORD = "black-midnight:guest-results-v1";
export const GUEST_LIMIT = 100;

type Finish = { id: string; won: boolean };
type Result = Pick<GameState, "phase" | "phase_id" | "winner"> & {
  me: Pick<GameState["me"], "role" | "ranked">;
};

export function parseGuestRecord(value: string | null): Finish[] {
  try {
    const rows: unknown = JSON.parse(value || "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter(row => typeof row?.id === "string" && typeof row.won === "boolean").slice(-GUEST_LIMIT);
  } catch {
    return [];
  }
}

export function guestFinish({ phase, phase_id: id, winner, me }: Result): Finish | null {
  if (phase !== "gameover" || !id || !winner || me.ranked !== false || me.role === "spectator") return null;
  const side = me.role === "mafia" || me.role === "trickster" ? me.role : "citizen";
  return { id, won: winner === side };
}

export function appendFinish(rows: Finish[], finish: Finish) {
  if (rows.some(row => row.id === finish.id)) return rows;
  return [...rows, finish].slice(-GUEST_LIMIT);
}

// The pre-v1 counters included members and spectators. They cannot be attributed to guests.
export async function recordGuestFinish(game: Result) {
  const finish = guestFinish(game);
  if (!finish) return;
  const save = () => {
    const rows = parseGuestRecord(localStorage.getItem(GUEST_RECORD));
    const next = appendFinish(rows, finish);
    if (next === rows) return;
    localStorage.setItem(GUEST_RECORD, JSON.stringify(next));
    window.dispatchEvent(new Event(GUEST_RECORD));
  };
  try {
    if (navigator.locks) await navigator.locks.request(GUEST_RECORD, save);
    else save();
  } catch {
    // Storage can be unavailable or full. Never interrupt the end-of-game review.
    window.dispatchEvent(new Event(GUEST_RECORD + ":unavailable"));
  }
}
