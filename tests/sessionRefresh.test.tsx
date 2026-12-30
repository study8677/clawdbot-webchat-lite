// @vitest-environment jsdom
import { act, fireEvent, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderSessionList } from "./sessionList";

async function refresh() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Load Sessions" }));
  });
}

test("a rejected refresh preserves the selected, filtered and pinned sessions until recovery", async () => {
  const request = await renderSessionList();
  fireEvent.click(screen.getByText("session-a"));
  fireEvent.change(screen.getByPlaceholderText("Search by key/label"), { target: { value: "session" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Pin" })[1]);

  request.mockResolvedValueOnce({ id: "failed", ok: false, error: { message: "Unavailable" } });
  await refresh();
  expect(screen.getByDisplayValue("session-a")).toBeTruthy();
  expect(screen.getByDisplayValue("session")).toBeTruthy();
  expect(screen.queryByText("other")).toBeNull();
  expect(screen.getAllByText(/^session-/).map((item) => item.textContent)).toEqual([
    "session-b", "session-a",
  ]);
  expect(screen.getByRole("button", { name: "Unpin" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toMatch(/refresh sessions/i);

  request.mockResolvedValueOnce({ id: "retry", result: { sessions: [{ key: "session-c" }] } });
  await refresh();
  expect(screen.getByText("session-c")).toBeTruthy();
  expect(screen.queryByText("session-a")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

test.each([
  { ok: false, result: { sessions: [] } },
  { error: "Unavailable", result: { sessions: [] } },
  { ok: true, result: {} },
  { result: { sessions: "invalid" } },
  { result: { sessions: [{ label: "Missing key" }] } },
])("keeps the previous list for an unsuccessful or malformed response %j", async (response) => {
  const request = await renderSessionList();
  request.mockResolvedValueOnce({ id: "bad", ...response });
  await refresh();
  expect(screen.getByText("session-a")).toBeTruthy();
  expect(screen.getByText("session-b")).toBeTruthy();
  expect(screen.getByRole("alert")).toBeTruthy();
});

test("a successful empty list clears both the old sessions and a timeout warning", async () => {
  const request = await renderSessionList();
  request.mockRejectedValueOnce(new Error("RPC timeout"));
  await refresh();
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.getByText("session-a")).toBeTruthy();

  request.mockResolvedValueOnce({ id: "empty", ok: true, result: { sessions: [] } });
  await refresh();
  expect(screen.getByText("No sessions loaded")).toBeTruthy();
  expect(screen.queryByText("session-a")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});
