import type { ClientWsMsg, ServerWsMsg } from '@mol/shared/protocol';

type Handler = (msg: ServerWsMsg) => void;

/** Reconnecting WebSocket. Calls onOpen after every (re)connect so the app can resync. */
export class Socket {
  private ws: WebSocket | null = null;
  private stopped = false;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ping: ReturnType<typeof setInterval> | null = null;

  constructor(
    private onMessage: Handler,
    private onOpen: () => void,
    private onState: (connected: boolean, closeCode?: number) => void,
  ) {}

  start(): void {
    this.stopped = false;
    this.connect();
    window.addEventListener('online', this.nudge);
    document.addEventListener('visibilitychange', this.nudge);
  }

  /** Back on screen or back online: reconnect now instead of waiting out the backoff. */
  private nudge = () => {
    if (this.stopped || this.ws || document.visibilityState === 'hidden') return;
    if (this.timer) clearTimeout(this.timer);
    this.retry = 0;
    this.connect();
  };

  private connect(): void {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.onState(true);
      this.ping = setInterval(() => this.send({ t: 'ping' }), 25_000);
    };
    ws.onmessage = (e) => {
      let msg: ServerWsMsg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.t === 'hello') this.onOpen();
      this.onMessage(msg);
    };
    ws.onclose = (e) => {
      if (this.ping) clearInterval(this.ping);
      this.ws = null;
      this.onState(false, e.code);
      // 4001: signed out, 4002: kicked, 4003: disabled. Don't hammer the server in those cases.
      if (this.stopped || (e.code >= 4001 && e.code <= 4003)) return;
      const delay = Math.min(30_000, 1000 * 2 ** this.retry++) * (0.75 + Math.random() * 0.5);
      this.timer = setTimeout(() => this.connect(), delay);
    };
  }

  send(msg: ClientWsMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  stop(): void {
    this.stopped = true;
    window.removeEventListener('online', this.nudge);
    document.removeEventListener('visibilitychange', this.nudge);
    if (this.timer) clearTimeout(this.timer);
    if (this.ping) clearInterval(this.ping);
    this.ws?.close(1000);
    this.ws = null;
  }
}
