import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const bundle = readdirSync(new URL("../dist/assets/", import.meta.url))
  .find((name) => name.endsWith(".js"));
const source = readFileSync(new URL("../dist/assets/" + bundle, import.meta.url), "utf8");

async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(check(), "UI did not reach expected state");
}

async function harness(t) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "http://localhost/", runScripts: "outside-only",
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  const requests = [];
  let socket;
  class MockSocket {
    static OPEN = 1;
    readyState = 1;
    constructor() {
      socket = this;
      queueMicrotask(() => this.onopen?.({}));
    }
    send(body) {
      requests.push(JSON.parse(body));
    }
    close() {
      this.readyState = 3;
      this.onclose?.({});
    }
  }
  w.WebSocket = MockSocket;
  const rpcTimeouts = new Map();
  const setTimeoutOriginal = w.setTimeout.bind(w);
  const clearTimeoutOriginal = w.clearTimeout.bind(w);
  let nextTimeout = -1;
  w.setTimeout = (fn, delay, ...args) => {
    if (delay !== 10000) return setTimeoutOriginal(fn, delay, ...args);
    const id = nextTimeout--;
    rpcTimeouts.set(id, () => fn(...args));
    return id;
  };
  w.clearTimeout = (id) => {
    if (!rpcTimeouts.delete(id)) clearTimeoutOriginal(id);
  };
  function expireNextRequest() {
    const next = rpcTimeouts.entries().next();
    assert.ok(!next.done, "expected a pending timeout");
    const [id, expire] = next.value;
    rpcTimeouts.delete(id);
    expire();
  }
  function expireRequests() {
    for (const [id, expire] of rpcTimeouts) {
      rpcTimeouts.delete(id);
      expire();
    }
  }
  w.eval(source);
  const doc = w.document;
  const button = (name) => [...doc.querySelectorAll("button")].find((b) => b.textContent === name);
  const input = () => doc.querySelector('.composer input');
  const row = (text) => [...doc.querySelectorAll(".msg")].find((m) => m.querySelector(".text")?.textContent === text);
  function change(el, value) {
    Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new w.Event("input", { bubbles: true }));
  }
  async function send(text) {
    const before = requests.length;
    change(input(), text);
    await until(() => input().value === text);
    button("Send").click();
    await until(() => requests.length > before);
    return requests.at(-1);
  }
  function respond(req, result) {
    socket.onmessage({ data: JSON.stringify({ id: req.id, ...result }) });
  }
  await until(() => button("Connect"));
  button("Connect").click();
  await until(() => button("Send") && !button("Send").disabled);
  return { doc, button, input, row, change, send, respond, requests, expireRequests, expireNextRequest };
}

test("shows pending and acknowledged while success keeps the text", async (t) => {
  const h = await harness(t);
  const req = await h.send("hello");
  await until(() => h.row("hello")?.textContent.includes("Pending"));
  h.respond(req, { ok: true });
  await until(() => h.row("hello")?.textContent.includes("Acknowledged"));
  assert.equal(h.row("hello").querySelector(".text").textContent, "hello");
});

test("resolved RPC failure preserves text and never overwrites a newer draft", async (t) => {
  const h = await harness(t);
  const req = await h.send("original");
  h.change(h.input(), "new draft");
  h.respond(req, { ok: false, error: { message: "rejected" } });
  await until(() => h.row("original")?.textContent.includes("Delivery unconfirmed"));
  const restore = h.row("original").querySelector("button");
  assert.ok(restore.disabled);
  assert.equal(h.input().value, "new draft");
  h.change(h.input(), "");
  await until(() => !restore.disabled);
  restore.click();
  await until(() => h.input().value === "original");
  assert.equal(h.requests.filter((r) => r.method === "chat.send").length, 1);
});

test("out-of-order replies update only the matching row", async (t) => {
  const h = await harness(t);
  const first = await h.send("first");
  const second = await h.send("second");
  h.respond(second, { ok: true });
  await until(() => h.row("second")?.textContent.includes("Acknowledged"));
  assert.match(h.row("first").textContent, /Pending/);
  h.respond(first, { ok: false });
  await until(() => h.row("first")?.textContent.includes("Delivery unconfirmed"));
  assert.match(h.row("second").textContent, /Acknowledged/);
});

test("switching sessions hides local rows and retains unconfirmed text", async (t) => {
  const h = await harness(t);
  const first = await h.send("main outgoing");
  const sessionInput = [...h.doc.querySelectorAll(".row")].find((r) => r.querySelector("label")?.textContent === "Session Key").querySelector("input");
  h.change(sessionInput, "other");
  await until(() => h.requests.some((r) => r.method === "chat.history" && r.params.sessionKey === "other"));
  h.respond(h.requests.find((r) => r.method === "chat.history"), { ok: true, result: { messages: [] } });
  h.respond(first, { ok: false });
  await until(() => !h.row("main outgoing"));
  const second = await h.send("other outgoing");
  h.respond(second, { ok: true });
  await until(() => h.row("other outgoing")?.textContent.includes("Acknowledged"));
  h.change(sessionInput, "main");
  await until(() => h.requests.some((r) => r.method === "chat.history" && r.params.sessionKey === "main"));
  h.respond(h.requests.find((r) => r.method === "chat.history" && r.params.sessionKey === "main"), { ok: true, result: { messages: [] } });
  await until(() => h.row("main outgoing")?.textContent.includes("Delivery unconfirmed"));
  assert.equal(h.row("other outgoing"), undefined);
});

test("a timed-out send stays unconfirmed and is never automatically retried", async (t) => {
  const h = await harness(t);
  await h.send("possibly delivered");
  await until(() => h.row("possibly delivered")?.textContent.includes("Pending"));
  h.expireRequests();
  await until(() => h.row("possibly delivered")?.textContent.includes("Delivery unconfirmed"));
  assert.match(h.row("possibly delivered").textContent, /Check history before sending again/);
  assert.equal(h.requests.filter((r) => r.method === "chat.send").length, 1);
});


for (const historyFirst of [true, false]) {
  test(`history refresh and send timeout preserve recovery (${historyFirst ? "history first" : "timeout first"})`, async (t) => {
    const h = await harness(t);
    const send = await h.send("original");
    assert.equal(send.params.sessionKey, "main");
    await until(() => h.row("original")?.textContent.includes("Pending"));
    h.change(h.input(), "new draft");
    await until(() => h.input().value === "new draft");

    h.button("Load History").click();
    await until(() => h.requests.some((r) => r.method === "chat.history"));
    const history = h.requests.find((r) => r.method === "chat.history");
    assert.equal(history.params.sessionKey, "main");
    const deliverHistory = () => h.respond(history, {
      ok: true, result: { messages: [{ role: "assistant", text: "history marker" }] },
    });
    const waitForHistory = () => until(() => h.row("history marker"));
    const waitForTimeout = () => until(() => h.row("original")?.textContent.includes("Delivery unconfirmed"));

    if (historyFirst) {
      deliverHistory();
      await waitForHistory();
      assert.match(h.row("original")?.textContent ?? "", /Pending/);
      h.expireNextRequest();
      await waitForTimeout();
    } else {
      // The send was registered before the history request. Expire only its timer.
      h.expireNextRequest();
      await waitForTimeout();
      deliverHistory();
      await waitForHistory();
    }

    assert.match(h.row("original")?.textContent ?? "", /Delivery unconfirmed/);
    assert.equal(h.input().value, "new draft");
    const restore = h.row("original").querySelector("button");
    assert.ok(restore.disabled);
    h.change(h.input(), "");
    await until(() => !restore.disabled);
    restore.click();
    await until(() => h.input().value === "original");
    assert.equal(h.requests.filter((r) => r.method === "chat.send").length, 1);
  });
}
