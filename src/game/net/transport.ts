import type { ClientMessage, ServerMessage } from "./protocol";

export type TransportStatus = "idle" | "connecting" | "open" | "closed";

/** The only thing the game knows about networking. */
export interface Transport {
  readonly status: TransportStatus;
  connect(): Promise<void>;
  send(message: ClientMessage): void;
  onMessage(listener: (message: ServerMessage) => void): () => void;
  close(): void;
}

/**
 * Single-player transport: acts like a server with nobody else on it.
 * Swapping this for `WebSocketTransport` is all multiplayer needs on the
 * client side.
 */
export class OfflineTransport implements Transport {
  status: TransportStatus = "idle";
  private listeners = new Set<(message: ServerMessage) => void>();
  private selfId: string | null = null;

  async connect() {
    this.status = "open";
  }

  send(message: ClientMessage) {
    if (message.t === "hello") {
      this.selfId = message.profile.id;
      queueMicrotask(() => this.emit({ t: "welcome", selfId: this.selfId!, riders: [] }));
    }
  }

  onMessage(listener: (message: ServerMessage) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close() {
    this.status = "closed";
    this.listeners.clear();
  }

  private emit(message: ServerMessage) {
    this.listeners.forEach((l) => l(message));
  }
}

/** JSON-over-WebSocket transport for a future relay server. */
export class WebSocketTransport implements Transport {
  status: TransportStatus = "idle";
  private socket: WebSocket | null = null;
  private listeners = new Set<(message: ServerMessage) => void>();

  constructor(private url: string) {}

  connect() {
    this.status = "connecting";
    return new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(this.url);
      this.socket = socket;
      socket.onopen = () => {
        this.status = "open";
        resolve();
      };
      socket.onerror = (e) => reject(e);
      socket.onclose = () => {
        this.status = "closed";
      };
      socket.onmessage = (e) => {
        try {
          const message = JSON.parse(e.data) as ServerMessage;
          this.listeners.forEach((l) => l(message));
        } catch {
          // ignore malformed frames
        }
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

  close() {
    this.send({ t: "bye" });
    this.socket?.close();
    this.status = "closed";
  }
}
