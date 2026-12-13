import type { ClientMessage, ServerMessage } from "./protocol";

export type TransportStatus = "idle" | "connecting" | "open" | "closed";

/** The only thing the game knows about networking. */
export interface Transport {
  readonly status: TransportStatus;
  /** The server simulates the AI riders (else the session runs them in the browser). */
  readonly hostsNpcs: boolean;
  /** Open (or re-open, after `closed`) the connection. */
  connect(): Promise<void>;
  send(message: ClientMessage): void;
  onMessage(listener: (message: ServerMessage) => void): () => void;
  /** Binary state frames (`codec.ts`). */
  onFrame(listener: (frame: Uint8Array) => void): () => void;
  /** The connection opened or dropped. */
  onStatus(listener: (status: TransportStatus) => void): () => void;
  close(): void;
}

/**
 * Single-player transport: acts like a server with nobody else on it.
 * Swapping this for `WebSocketTransport` is all multiplayer needs on the
 * client side.
 */
export class OfflineTransport implements Transport {
  status: TransportStatus = "idle";
  readonly hostsNpcs = false;
  private listeners = new Set<(message: ServerMessage) => void>();

  async connect() {
    this.status = "open";
  }

  send(message: ClientMessage) {
    if (message.t === "hello") {
      const selfId = message.profile.id;
      queueMicrotask(() => this.listeners.forEach((l) => l({ t: "welcome", selfId, riders: [], time: 0, resume: "" })));
    }
  }

  onMessage(listener: (message: ServerMessage) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onFrame() {
    return () => {};
  }

  onStatus() {
    return () => {};
  }

  close() {
    this.status = "closed";
    this.listeners.clear();
  }
}

/** JSON (control) + binary (state frames) over WebSocket to the game server (`server/index.ts`). */
export class WebSocketTransport implements Transport {
  status: TransportStatus = "idle";
  readonly hostsNpcs = true;
  private socket: WebSocket | null = null;
  private listeners = new Set<(message: ServerMessage) => void>();
  private frameListeners = new Set<(frame: Uint8Array) => void>();
  private statusListeners = new Set<(status: TransportStatus) => void>();
  private closing = false;

  constructor(private url: string) {}

  connect() {
    this.closing = false;
    this.setStatus("connecting");
    return new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(this.url);
      socket.binaryType = "arraybuffer";
      this.socket = socket;
      let opened = false;
      socket.onopen = () => {
        opened = true;
        this.setStatus("open");
        resolve();
      };
      socket.onerror = () => {
        if (!opened) reject(new Error(`Can't reach ${this.url}`));
      };
      socket.onclose = () => {
        if (this.socket !== socket) return;
        if (!opened) reject(new Error(`Can't reach ${this.url}`));
        this.setStatus("closed");
      };
      socket.onmessage = (e) => {
        if (e.data instanceof ArrayBuffer) {
          const frame = new Uint8Array(e.data);
          this.frameListeners.forEach((l) => l(frame));
          return;
        }
        let message: ServerMessage;
        try {
          message = JSON.parse(e.data) as ServerMessage;
        } catch {
          return; // ignore malformed frames
        }
        this.listeners.forEach((l) => l(message));
      };
    });
  }

  send(message: ClientMessage) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  onMessage(listener: (message: ServerMessage) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onFrame(listener: (frame: Uint8Array) => void) {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  onStatus(listener: (status: TransportStatus) => void) {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  close() {
    this.closing = true;
    this.send({ t: "bye" });
    this.socket?.close();
    this.socket = null;
    this.setStatus("closed");
  }

  /** Closed on purpose (vs dropped)? */
  get closedByUs() {
    return this.closing;
  }

  private setStatus(status: TransportStatus) {
    if (status === this.status) return;
    this.status = status;
    this.statusListeners.forEach((l) => l(status));
  }
}
