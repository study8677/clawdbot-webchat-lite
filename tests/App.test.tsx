import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { requestMock, statusHandlers } = vi.hoisted(() => ({
  requestMock: vi.fn(),
  statusHandlers: [] as Array<(state: "open" | "close" | "error") => void>,
}));

vi.mock("../src/api/wsClient", () => ({
  WsRpcClient: class {
    connect() {
      statusHandlers.forEach((handler) => handler("open"));
    }
    disconnect() {}
    isOpen() {
      return true;
    }
    onMessage() {
      return () => {};
    }
    onStatus(handler: (state: "open" | "close" | "error") => void) {
      statusHandlers.push(handler);
      return () => {};
    }
    request(method: string, params?: unknown) {
      return requestMock(method, params);
    }
  },
}));

import App from "../src/App";

function sentMessages() {
  return requestMock.mock.calls
    .filter(([method]) => method === "chat.send")
    .map(([, params]) => params);
}

function composer() {
  return screen.getByPlaceholderText("Type a message...") as HTMLInputElement;
}

function type(text: string) {
  fireEvent.change(composer(), { target: { value: text } });
}

function connect(): HTMLInputElement {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  return composer();
}

describe("composer Enter to send", () => {
  beforeEach(() => {
    requestMock.mockReset();
    requestMock.mockResolvedValue({ id: "1", ok: true, result: {} });
    statusHandlers.length = 0;
    localStorage.clear();
  });

  afterEach(cleanup);

  it("sends the typed text once on a plain Enter while connected", () => {
    const input = connect();
    type("hello");
    const notCancelled = fireEvent.keyDown(input, { key: "Enter" });
    expect(sentMessages()).toEqual([{ sessionKey: "main", text: "hello" }]);
    expect(input.value).toBe("");
    expect(notCancelled).toBe(false);
  });

  it("ignores an Enter that confirms IME composition", () => {
    const input = connect();
    type("你好");
    // Composition Enter is left to the IME, so the default is not prevented.
    expect(fireEvent.keyDown(input, { key: "Enter", isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(input, { key: "Enter", keyCode: 229 })).toBe(true);
    expect(sentMessages()).toEqual([]);
    expect(input.value).toBe("你好");
  });

  it("ignores repeated Enter keys", () => {
    const input = connect();
    type("hello");
    fireEvent.keyDown(input, { key: "Enter", repeat: true });
    expect(sentMessages()).toEqual([]);
    expect(input.value).toBe("hello");
  });

  it("ignores modified Enter keys", () => {
    const input = connect();
    type("hello");
    for (const modifier of ["shiftKey", "ctrlKey", "altKey", "metaKey"]) {
      fireEvent.keyDown(input, { key: "Enter", [modifier]: true });
    }
    expect(sentMessages()).toEqual([]);
    expect(input.value).toBe("hello");
  });

  it("ignores Enter for whitespace-only input", () => {
    const input = connect();
    type("   ");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(sentMessages()).toEqual([]);
    expect(input.value).toBe("   ");
  });

  it("ignores Enter for other keys and while disconnected", () => {
    render(<App />);
    const input = composer();
    type("hello");
    fireEvent.keyDown(input, { key: "a" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(sentMessages()).toEqual([]);
    expect(input.value).toBe("hello");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the Send button working", () => {
    const input = connect();
    type("from button");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(sentMessages()).toEqual([{ sessionKey: "main", text: "from button" }]);
    expect(input.value).toBe("");
  });
});
