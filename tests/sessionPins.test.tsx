// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { renderSessionList } from "./sessionList";

const pinKey = "clawdbot.webchat.pins";

function toggle(key: string, action: "Pin" | "Unpin") {
  const row = screen.getByText(key).closest<HTMLElement>(".session")!;
  fireEvent.click(within(row).getByRole("button", { name: action }));
}

function failWrite() {
  throw new DOMException("Storage full", "QuotaExceededError");
}

test("a failed pin still sorts first and the next write saves both pins", async () => {
  await renderSessionList();
  fireEvent.click(screen.getByText("session-a"));
  fireEvent.change(screen.getByPlaceholderText("Search by key/label"), { target: { value: "session" } });
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(failWrite);

  toggle("session-b", "Pin");
  expect(screen.getAllByText(/^session-/).map((item) => item.textContent)).toEqual([
    "session-b", "session-a",
  ]);
  expect(screen.queryByText("other")).toBeNull();
  expect(screen.getByDisplayValue("session-a")).toBeTruthy();
  expect(localStorage.getItem(pinKey)).toBeNull();
  expect(screen.getByRole("status").textContent).toMatch(/refresh/i);

  toggle("session-a", "Pin");
  expect(localStorage.getItem(pinKey)).toBe(JSON.stringify(["session-a", "session-b"]));
  expect(screen.queryByRole("status")).toBeNull();
});

test("a failed unpin stays in effect until the full list can be saved", async () => {
  localStorage.setItem(pinKey, JSON.stringify(["session-a", "session-b"]));
  await renderSessionList();
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(failWrite);

  toggle("session-a", "Unpin");
  expect(screen.getByRole("status").textContent).toMatch(/refresh/i);
  expect(localStorage.getItem(pinKey)).toBe(JSON.stringify(["session-a", "session-b"]));

  toggle("session-b", "Unpin");
  expect(localStorage.getItem(pinKey)).toBe("[]");
  expect(screen.queryByRole("status")).toBeNull();
});
