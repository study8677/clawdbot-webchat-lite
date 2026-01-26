export type RpcRequest<T = unknown> = {
  id: string;
  method: string;
  params?: T;
};

export type RpcResponse<T = unknown> = {
  id: string;
  ok?: boolean;
  result?: T;
  error?: { message?: string } | string;
};

export type RpcNotification<T = unknown> = {
  method: string;
  params?: T;
};

type MessageHandler = (msg: RpcNotification) => void;

type StatusHandler = (state: "open" | "close" | "error", event?: Event) => void;

type Pending = {
  resolve: (value: RpcResponse) => void;
  reject: (reason?: unknown) => void;
  timeoutId: number;
};

export class WsRpcClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private onMessageHandlers: MessageHandler[] = [];
  private onStatusHandlers: StatusHandler[] = [];

  connect(url: string) {
    this.ws?.close();
    this.ws = new WebSocket(url);

    this.ws.onopen = (event) => {
      this.onStatusHandlers.forEach((handler) => handler("open", event));
    };

    this.ws.onclose = (event) => {
      this.onStatusHandlers.forEach((handler) => handler("close", event));
    };

    this.ws.onerror = (event) => {
      this.onStatusHandlers.forEach((handler) => handler("error", event));
    };

    this.ws.onmessage = (event) => {
      let data: unknown;
      try {
        data = JSON.parse(event.data as string);
      } catch {
        return;
      }

      const payload = data as RpcResponse | RpcNotification;
      if (typeof (payload as RpcResponse).id === "string") {
        const res = payload as RpcResponse;
        const entry = this.pending.get(res.id);
        if (entry) {
          clearTimeout(entry.timeoutId);
          this.pending.delete(res.id);
          entry.resolve(res);
        }
        return;
      }

      if (typeof (payload as RpcNotification).method === "string") {
        this.onMessageHandlers.forEach((handler) => handler(payload as RpcNotification));
      }
    };
  }

  disconnect() {
    this.ws?.close();
    this.ws = null;
    this.pending.clear();
  }

  isOpen() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  onMessage(handler: MessageHandler) {
    this.onMessageHandlers.push(handler);
    return () => {
      this.onMessageHandlers = this.onMessageHandlers.filter((h) => h !== handler);
    };
  }

  onStatus(handler: StatusHandler) {
    this.onStatusHandlers.push(handler);
    return () => {
      this.onStatusHandlers = this.onStatusHandlers.filter((h) => h !== handler);
    };
  }

  async request<T = unknown>(method: string, params?: T, timeoutMs = 10000) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("WebSocket is not connected");
    }

    const id = crypto.randomUUID();
    const req: RpcRequest = { id, method, params };

    const response = new Promise<RpcResponse>((resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("RPC timeout"));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timeoutId });
    });

    this.ws.send(JSON.stringify(req));
    return response;
  }
}
