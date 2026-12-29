import assert from "node:assert/strict";
import test from "node:test";
import { filterSessions } from "../src/filterSessions.ts";

const sessions = [
  { key: "alpha" },
  { key: "beta", label: "Weekly Notes" },
  { key: "gamma", label: "Weekly  Notes" },
  { key: "delta" },
];

test("trims a key search and tolerates missing labels", () => {
  const { visible, emptyMessage } = filterSessions(sessions, "  ALPHA\t", []);
  assert.deepEqual(visible, [sessions[0]]);
  assert.equal(emptyMessage, null);
});

test("trims a label search without collapsing spaces inside it", () => {
  assert.deepEqual(filterSessions(sessions, " Weekly notes ", []).visible, [sessions[1]]);
  assert.deepEqual(filterSessions(sessions, "weekly  NOTES", []).visible, [sessions[2]]);
});

test("blank input keeps every session and pins first without changing the source", () => {
  const source = [...sessions];
  const { visible } = filterSessions(source, " \n\t ", ["gamma", "beta"]);
  assert.deepEqual(visible.map((item) => item.key), ["beta", "gamma", "alpha", "delta"]);
  assert.deepEqual(source, sessions);
});

test("filtering keeps matching pins first and excludes other pins", () => {
  assert.deepEqual(filterSessions(sessions, "weekly", ["alpha", "gamma"]).visible, [
    sessions[2],
    sessions[1],
  ]);
});

test("an empty list and an unsuccessful search have distinct messages", () => {
  assert.equal(filterSessions([], "unknown", []).emptyMessage, "No sessions loaded");
  assert.equal(filterSessions(sessions, "unknown", []).emptyMessage, "No matching sessions");
});
