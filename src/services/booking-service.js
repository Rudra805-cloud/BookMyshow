const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { ROWS, SEATS_PER_ROW } = require("../data/seat-layout");

function createBookingService(seats, options = {}) {
  const statePath = options.statePath || path.join(process.cwd(), "data", "state.json");
  const holdDurationMs = options.holdDurationMs ?? 120_000;
  const seatsById = new Map(seats.map((seat) => [seat.id, { ...seat }]));
  const holds = new Map();
  const holdBySeat = new Map();
  const holdByUser = new Map();
  const timers = new Map();
  const confirmed = new Map();
  let queue = Promise.resolve();

  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  let persisted;
  if (fs.existsSync(statePath)) {
    persisted = JSON.parse(fs.readFileSync(statePath, "utf8"));
    if (!persisted || !Array.isArray(persisted.booked) || !persisted.confirmed || typeof persisted.confirmed !== "object") {
      throw new Error(`Invalid booking state file: ${statePath}`);
    }
  } else {
    persisted = { booked: [], confirmed: {} };
  }

  const booked = new Set(persisted.booked);
  for (const seat of seats) {
    if (seat.status === "BOOKED") booked.add(seat.id);
  }
  for (const [holdId, result] of Object.entries(persisted.confirmed)) {
    confirmed.set(holdId, result);
  }
  saveState();

  function saveState() {
    const tmpPath = `${statePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify({
      booked: [...booked].sort(),
      confirmed: Object.fromEntries(confirmed),
    }, null, 2));
    fs.renameSync(tmpPath, statePath);
  }

  function runExclusive(operation) {
    const result = queue.then(operation, operation);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  function expireHold(holdId) {
    const hold = holds.get(holdId);
    if (!hold) return;
    holds.delete(holdId);
    holdByUser.delete(hold.userId);
    for (const seatId of hold.seatIds) holdBySeat.delete(seatId);
    const timer = timers.get(holdId);
    if (timer) clearTimeout(timer);
    timers.delete(holdId);
  }

  function cleanExpired() {
    const now = Date.now();
    for (const [holdId, hold] of holds) {
      if (hold.expiresAt <= now) expireHold(holdId);
    }
  }

  function isOccupied(seatId) {
    const seat = seatsById.get(seatId);
    if (!seat || seat.status === "BLOCKED" || booked.has(seatId)) return true;
    return holdBySeat.has(seatId);
  }

  function createsLonelySeat(candidateIds) {
    const candidateSet = new Set(candidateIds);
    for (const row of ROWS) {
      for (let number = 1; number <= SEATS_PER_ROW; number += 1) {
        const id = `${row}${number}`;
        if (isOccupied(id) || candidateSet.has(id)) continue;

        const beforeLeft = number === 1 || isOccupied(`${row}${number - 1}`);
        const beforeRight = number === SEATS_PER_ROW || isOccupied(`${row}${number + 1}`);
        const afterLeft = number === 1 || beforeLeft || candidateSet.has(`${row}${number - 1}`);
        const afterRight = number === SEATS_PER_ROW || beforeRight || candidateSet.has(`${row}${number + 1}`);
        if (afterLeft && afterRight && !(beforeLeft && beforeRight)) return id;
      }
    }
    return null;
  }

  function getSeats(userId) {
    cleanExpired();
    const result = [];
    for (const seat of seatsById.values()) {
      const ownerHold = holdBySeat.get(seat.id);
      result.push({
        id: seat.id,
        row: seat.row,
        number: seat.number,
        status: booked.has(seat.id) ? "BOOKED"
          : seat.status === "BLOCKED" ? "BLOCKED"
            : ownerHold ? "HELD" : "AVAILABLE",
        heldByCurrentUser: Boolean(ownerHold && ownerHold.userId === userId),
        ...(ownerHold && ownerHold.userId === userId
          ? { holdId: ownerHold.id, expiresAt: new Date(ownerHold.expiresAt).toISOString() }
          : {}),
      });
    }
    return result;
  }

  function holdSeats(userId, seatIds) {
    cleanExpired();
    if (!Array.isArray(seatIds) || seatIds.length < 1 || seatIds.length > 4
        || seatIds.some((id) => typeof id !== "string")
        || new Set(seatIds).size !== seatIds.length) {
      return { status: 400, body: { error: "Select between 1 and 4 distinct seat IDs." } };
    }
    if (holdByUser.has(userId)) {
      return { status: 400, body: { error: "Cancel or confirm your existing hold before holding more seats." } };
    }
    for (const id of seatIds) {
      const seat = seatsById.get(id);
      if (!seat || seat.status === "BLOCKED") {
        return { status: 400, body: { error: `Seat ${id} is not available for booking.` } };
      }
      if (isOccupied(id)) {
        return { status: 409, body: { error: `Seat ${id} is already held or booked.` } };
      }
    }
    const lonelySeat = createsLonelySeat(seatIds);
    if (lonelySeat) {
      return { status: 400, body: { error: `This would leave seat ${lonelySeat} alone.` } };
    }

    const id = crypto.randomUUID();
    const expiresAt = Date.now() + holdDurationMs;
    const hold = { id, userId, seatIds: [...seatIds], expiresAt };
    holds.set(id, hold);
    holdByUser.set(userId, hold);
    for (const seatId of seatIds) holdBySeat.set(seatId, hold);
    const timer = setTimeout(() => expireHold(id), holdDurationMs);
    if (typeof timer.unref === "function") timer.unref();
    timers.set(id, timer);
    return {
      status: 201,
      body: { holdId: id, expiresAt: new Date(expiresAt).toISOString(), serverNow: new Date().toISOString() },
    };
  }

  function confirmHold(userId, holdId) {
    cleanExpired();
    const prior = confirmed.get(holdId);
    if (prior) {
      if (prior.userId !== userId) return { status: 403, body: { error: "This hold belongs to another user." } };
      return { status: 200, body: { status: "BOOKED", seatIds: prior.seatIds } };
    }

    const hold = holds.get(holdId);
    if (!hold) return { status: 410, body: { error: "This hold has expired or no longer exists." } };
    if (hold.userId !== userId) return { status: 403, body: { error: "This hold belongs to another user." } };
    for (const id of hold.seatIds) booked.add(id);
    confirmed.set(holdId, { userId, seatIds: [...hold.seatIds] });
    expireHold(holdId);
    saveState();
    return { status: 200, body: { status: "BOOKED", seatIds: hold.seatIds } };
  }

  function cancelHold(userId, holdId) {
    cleanExpired();
    const hold = holds.get(holdId);
    if (!hold) return { status: 410, body: { error: "This hold has expired or no longer exists." } };
    if (hold.userId !== userId) return { status: 403, body: { error: "This hold belongs to another user." } };
    expireHold(holdId);
    return { status: 204 };
  }

  return {
    getSeats,
    holdSeats: (userId, seatIds) => runExclusive(() => holdSeats(userId, seatIds)),
    confirmHold: (userId, holdId) => runExclusive(() => confirmHold(userId, holdId)),
    cancelHold: (userId, holdId) => runExclusive(() => cancelHold(userId, holdId)),
  };
}

module.exports = { createBookingService };
