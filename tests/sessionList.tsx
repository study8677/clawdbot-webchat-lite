import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import App from "../src/App";
import { WsRpcClient } from "../src/api/wsClient";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

export async function renderSessionList() {
  vi.spyOn(WsRpcClient.prototype, "onStatus").mockImplementationOnce((notify) => {
    notify("open");
    return () => {};
  });
  const request = vi.spyOn(WsRpcClient.prototype, "request")
    .mockResolvedValue({ id: "history", result: { messages: [] } })
    .mockResolvedValueOnce({
      id: "list",
      result: { sessions: [{ key: "session-a" }, { key: "session-b" }, { key: "other" }] },
    });

  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Load Sessions" }));
  await screen.findByText("session-a");
  return request;
}
