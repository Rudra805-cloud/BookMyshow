const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { createApp } = require("../src/app");

const tempDirectories = [];
const servers = [];
const fixturePath = path.join(__dirname, "..", "seats.json");
const portFor = (server) => server.address().port;

async function startApp(options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "seathold-test-"));
  tempDirectories.push(directory);
  const app = createApp({
    seatsPath: options.seatsPath || fixturePath,
    statePath: options.statePath || path.join(directory, "state.json"),
    holdDurationMs: options.holdDurationMs,
  });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  servers.push(app.server);
  return { ...app, baseUrl: `http://127.0.0.1:${portFor(app.server)}` };
}

async function request(baseUrl, method, url, userId = "test-user", body) {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      "X-User-Id": userId,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { response, body: response.status === 204 ? null : await response.json() };
}

before(() => {
  console.warn = () => {};
});

after(async () => {
  await Promise.all(servers.filter((server) => server.listening)
    .map((server) => new Promise((resolve) => server.close(resolve))));
  for (const directory of tempDirectories) fs.rmSync(directory, { recursive: true, force: true });
});

test("normalizes the supplied data into exactly the 32 canonical theatre seats", async () => {
  const app = await startApp();
  const { body } = await request(app.baseUrl, "GET", "/seats", null);
  assert.equal(body.seats.length, 32);
  assert.equal(body.seats.some((seat) => seat.id === "E1" || seat.id === "D9"), false);
  assert.equal(body.seats.find((seat) => seat.id === "A7").status, "BOOKED");
  assert.equal(body.seats.find((seat) => seat.id === "B6").status, "BLOCKED");
  assert.equal(body.seats.find((seat) => seat.id === "C5").status, "AVAILABLE");
  assert.ok(body.seats.some((seat) => seat.id === "D6"));
});

test("serves the booking page and its client assets", async () => {
  const app = await startApp();
  const page = await fetch(app.baseUrl);
  const html = await page.text();
  const script = await fetch(`${app.baseUrl}/assets/app.js`);
  const styles = await fetch(`${app.baseUrl}/assets/styles.css`);
  assert.equal(page.status, 200);
  assert.match(html, /Rangmanch Studio Theatre/);
  assert.equal(script.status, 200);
  assert.equal(styles.status, 200);
});

test("validates request bodies and rejects oversized JSON with an error response", async () => {
  const app = await startApp();
  const missingUser = await fetch(`${app.baseUrl}/holds`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seatIds: ["A1"] }),
  });
  assert.equal(missingUser.status, 400);
  assert.match((await missingUser.json()).error, /X-User-Id/);

  const malformed = await fetch(`${app.baseUrl}/holds`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-User-Id": "alice" },
    body: "{invalid",
  });
  assert.equal(malformed.status, 400);
  assert.match((await malformed.json()).error, /valid JSON/);

  const oversized = await fetch(`${app.baseUrl}/holds`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-User-Id": "alice" },
    body: JSON.stringify({ padding: "x".repeat(17_000) }),
  });
  assert.equal(oversized.status, 413);
  assert.match((await oversized.json()).error, /too large/);
});

test("a conflicting multi-seat hold makes no partial reservation", async () => {
  const app = await startApp();
  const { response } = await request(app.baseUrl, "POST", "/holds", "alice", { seatIds: ["A1", "A7"] });
  assert.equal(response.status, 409);
  const { body } = await request(app.baseUrl, "GET", "/seats", "alice");
  assert.equal(body.seats.find((seat) => seat.id === "A1").status, "AVAILABLE");
});

test("seat refresh exposes hold ownership only to its owner", async () => {
  const app = await startApp();
  const held = await request(app.baseUrl, "POST", "/holds", "alice", { seatIds: ["C3"] });
  assert.equal(held.response.status, 201);

  const owner = await request(app.baseUrl, "GET", "/seats", "alice");
  const other = await request(app.baseUrl, "GET", "/seats", "bob");
  const ownerSeat = owner.body.seats.find((seat) => seat.id === "C3");
  const otherSeat = other.body.seats.find((seat) => seat.id === "C3");
  assert.equal(ownerSeat.status, "HELD");
  assert.equal(ownerSeat.heldByCurrentUser, true);
  assert.equal(ownerSeat.holdId, held.body.holdId);
  assert.equal(otherSeat.status, "HELD");
  assert.equal(otherSeat.heldByCurrentUser, false);
  assert.equal(Object.hasOwn(otherSeat, "holdId"), false);
});

test("rejects a hold that would leave a newly isolated seat", async () => {
  const app = await startApp();
  await request(app.baseUrl, "POST", "/holds", "bob", { seatIds: ["A1"] });
  const { response, body } = await request(app.baseUrl, "POST", "/holds", "alice", { seatIds: ["A3"] });
  assert.equal(response.status, 400);
  assert.match(body.error, /seat A2 alone/i);
});

test("simultaneous holds for one seat have exactly one winner", async () => {
  const app = await startApp();
  const results = await Promise.all(Array.from({ length: 50 }, (_, index) =>
    request(app.baseUrl, "POST", "/holds", `user-${index}`, { seatIds: ["C1"] })));
  assert.equal(results.filter((item) => item.response.status === 201).length, 1);
  assert.equal(results.filter((item) => item.response.status === 409).length, 49);
});

test("expired holds cannot be confirmed and release their seats", async () => {
  const app = await startApp({ holdDurationMs: 30 });
  const held = await request(app.baseUrl, "POST", "/holds", "alice", { seatIds: ["B1"] });
  await new Promise((resolve) => setTimeout(resolve, 60));
  const confirmed = await request(app.baseUrl, "POST", `/holds/${held.body.holdId}/confirm`, "alice");
  assert.equal(confirmed.response.status, 410);
  const { body } = await request(app.baseUrl, "GET", "/seats", "alice");
  assert.equal(body.seats.find((seat) => seat.id === "B1").status, "AVAILABLE");
});

test("confirmation is idempotent and bookings survive server restart", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "seathold-restart-"));
  tempDirectories.push(directory);
  const statePath = path.join(directory, "state.json");
  const first = await startApp({ statePath });
  const held = await request(first.baseUrl, "POST", "/holds", "alice", { seatIds: ["C8"] });
  const confirmUrl = `/holds/${held.body.holdId}/confirm`;
  assert.equal((await request(first.baseUrl, "POST", confirmUrl, "alice")).response.status, 200);
  assert.equal((await request(first.baseUrl, "POST", confirmUrl, "alice")).response.status, 200);
  await new Promise((resolve) => first.server.close(resolve));
  const second = await startApp({ statePath });
  const { body } = await request(second.baseUrl, "GET", "/seats", "alice");
  assert.equal(body.seats.find((seat) => seat.id === "C8").status, "BOOKED");
});

test("a hold cannot be confirmed or cancelled by another user", async () => {
  const app = await startApp();
  const held = await request(app.baseUrl, "POST", "/holds", "alice", { seatIds: ["D1"] });
  const confirm = await request(app.baseUrl, "POST", `/holds/${held.body.holdId}/confirm`, "bob");
  const cancel = await request(app.baseUrl, "DELETE", `/holds/${held.body.holdId}`, "bob");
  assert.equal(confirm.response.status, 403);
  assert.equal(cancel.response.status, 403);
});

test("a valid cancellation returns no content and releases the seats", async () => {
  const app = await startApp();
  const held = await request(app.baseUrl, "POST", "/holds", "alice", { seatIds: ["D1"] });
  const cancelled = await request(app.baseUrl, "DELETE", `/holds/${held.body.holdId}`, "alice");
  assert.equal(cancelled.response.status, 204);
  assert.equal(cancelled.body, null);
  const { body } = await request(app.baseUrl, "GET", "/seats", "alice");
  assert.equal(body.seats.find((seat) => seat.id === "D1").status, "AVAILABLE");
});

test("rejects duplicate seats and holds for blocked seats", async () => {
  const app = await startApp();
  const duplicate = await request(app.baseUrl, "POST", "/holds", "alice", { seatIds: ["D1", "D1"] });
  const blocked = await request(app.baseUrl, "POST", "/holds", "alice", { seatIds: ["B6"] });
  assert.equal(duplicate.response.status, 400);
  assert.equal(blocked.response.status, 400);
});
