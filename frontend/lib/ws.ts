"use client";

/** Reconnect the same seat; gameplay commands are never queued or replayed. */

export type ConnStatus = "connecting" | "open" | "reconnecting" | "failed";

const PING_INTERVAL_MS = 20_000;
const HEARTBEAT_TIMEOUT_MS = 45_000;
const BACKOFF_BASE_MS = 500;
const BACKOFF_CAP_MS = 8_000;
// A cold-started API can take roughly 30 seconds to accept its first socket.
// Keep the initial window generous, but never leave the lobby spinner waiting
// forever when a proxy or websocket upgrade is genuinely unavailable.
const CONNECT_TIMEOUT_MS = 45_000;

export function gameSocketUrl(room: string, nick: string, key: string, joinOnly = false, mode: "first" | "solo" | "party" = "party"): string {
  const query = new URLSearchParams({ room, nick, key, strict: "true", [joinOnly ? "join_only" : "create_only"]: "true" });
  if (!joinOnly && mode !== "party") query.set("start_ai", mode);
  // `next dev` can't proxy WebSockets (PLATFORM.md), so in local dev we
  // hit the backend's published port directly. In production nginx
  // proxies /api/ws on this same origin with Upgrade headers.
  if (process.env.NODE_ENV === "development") {
    return `ws://${location.hostname}:8000/api/ws?${query}`;
  }
  if (location.hostname === "localhost") {
    return `wss://black-midnight.coders.kr/api/ws?${query}`;
  }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/api/ws?${query}`;
}

const fatalCodes = {
  4001: "session_replaced", 4003: "removed_by_host", 4004: "room_full",
  4005: "solo_room", 4006: "server_busy", 4007: "room_not_found", 4009: "seat_unauthorized",
  4010: "invalid_room", 4011: "invalid_nick", 4012: "duplicate_nick",
  4013: "in_progress", 4014: "expired", 4015: "already_exists",
} as const;

type Handlers = {
  onMessage: (msg: unknown) => void;
  onStatus: (status: ConnStatus) => void;
  onFatal?: (reason: typeof fatalCodes[keyof typeof fatalCodes]) => void;
};

export class GameSocket {
  private ws: WebSocket | null = null;
  private attempts = 0;
  private closed = false;
  private connectedOnce = false;
  private lastReceivedAt = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private url: string,
    private readonly handlers: Handlers
  ) {
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.wake);
      window.addEventListener("offline", this.offline);
    }
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.wake);
    this.connect();
  }

  /** Returns false when the caller needs to keep the user's input visible
   *  and ask them to retry after the connection recovers. */
  send(msg: object): boolean {
    if (this.closed || this.ws?.readyState !== WebSocket.OPEN) return false;
    try { this.ws.send(JSON.stringify(msg)); return true; }
    catch { this.restart(); return false; }
  }

  retry(): void { if (!this.closed) this.restart(); }

  close(leaveSeat = false): void {
    this.closed = true;
    this.clearTimers();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.wake);
      window.removeEventListener("offline", this.offline);
    }
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.wake);
    const old = this.ws;
    this.ws = null;
    if (leaveSeat && old?.readyState === WebSocket.OPEN) old.close(3000, "leave");
    else old?.close();
  }

  private networkOnline(): boolean { return typeof navigator === "undefined" || navigator.onLine !== false; }

  private offline = (): void => {
    if (this.closed) return;
    this.handlers.onStatus("reconnecting");
    this.clearTimers();
    const old = this.ws;
    this.ws = null;
    old?.close();
  };

  private wake = (): void => {
    if (this.closed || !this.networkOnline() || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
    if (this.ws?.readyState === WebSocket.OPEN && Date.now() - this.lastReceivedAt < PING_INTERVAL_MS) {
      this.send({ t: "ping" });
      return;
    }
    this.restart();
  };

  private clearTimers(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.pingTimer = this.reconnectTimer = this.connectTimer = null;
  }

  private restart(): void {
    if (this.closed) return;
    this.clearTimers();
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.handlers.onStatus("reconnecting");
    this.connect();
  }

  private connect(): void {
    if (this.closed) return;
    this.handlers.onStatus(this.connectedOnce || this.attempts > 0 ? "reconnecting" : "connecting");
    if (!this.networkOnline()) return;
    const ws = (this.ws = new WebSocket(this.url));
    this.connectTimer = setTimeout(() => {
      if (!this.closed && this.ws === ws) this.restart();
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.closed || this.ws !== ws) return;
      this.lastReceivedAt = Date.now();
      // An upgraded TCP connection is not yet an authoritative recovered game.
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (this.closed || this.ws !== ws) return;
        if (Date.now() - this.lastReceivedAt >= HEARTBEAT_TIMEOUT_MS) this.restart();
        else this.send({ t: "ping" });
      }, PING_INTERVAL_MS);
    };

    ws.onmessage = (ev) => {
      if (this.closed || this.ws !== ws) return;
      let message: unknown;
      try { message = JSON.parse(ev.data); } catch { return; }
      this.lastReceivedAt = Date.now();
      if (message && typeof message === "object" && "t" in message && message.t === "welcome") {
        // Never recreate an expired room while trying to recover a seat.
        const resume = new URL(this.url);
        resume.searchParams.delete("create_only");
        resume.searchParams.delete("start_ai");
        resume.searchParams.set("join_only", "true");
        this.url = resume.href;
      }
      if (message && typeof message === "object" && "t" in message && message.t === "state") {
        if (this.connectTimer) clearTimeout(this.connectTimer);
        this.connectTimer = null;
        this.attempts = 0;
        this.connectedOnce = true;
        this.handlers.onStatus("open");
      }
      this.handlers.onMessage(message);
    };

    // onerror always precedes onclose; reconnect logic lives in one place.
    ws.onclose = (event) => {
      if (this.closed || this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      const fatal = fatalCodes[event.code as keyof typeof fatalCodes];
      if (fatal) {
        this.close();
        this.handlers.onStatus("failed");
        this.handlers.onFatal?.(fatal);
        return;
      }
      this.handlers.onStatus("reconnecting");
      if (!this.networkOnline()) return;
      // Exponential backoff with jitter so a fleet of clients doesn't
      // stampede the pod that just came back.
      const delay =
        Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.min(this.attempts, 10)) *
        (0.5 + Math.random() / 2);
      this.attempts += 1;
      // 4008 is a retryable durable-runtime/room handoff, not a missing room.
      this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.connect(); }, delay);
    };
  }
}
