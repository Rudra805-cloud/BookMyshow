const grid = document.querySelector("#seat-grid");
const selectionLabel = document.querySelector("#selection");
const timerLabel = document.querySelector("#timer");
const notice = document.querySelector("#notice");
const holdButton = document.querySelector("#hold-button");
const confirmButton = document.querySelector("#confirm-button");
const userId = getUserId();
const selected = new Set();
let seats = [];
let currentHold = null;
let expiryPerformanceTime = null;
let busy = false;
let expiryMessageShown = false;

function getUserId() {
  let id = localStorage.getItem("seathold-user-id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("seathold-user-id", id);
  }
  return id;
}

function showNotice(message, kind = "") {
  notice.textContent = message;
  notice.className = `notice ${kind}`;
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "X-User-Id": userId,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  const body = response.status === 204 ? null : await response.json();
  return { response, body };
}

function render() {
  grid.replaceChildren();
  for (const row of ["A", "B", "C", "D"]) {
    const rowSeats = seats.filter((seat) => seat.row === row).sort((a, b) => a.number - b.number);
    const line = document.createElement("div");
    line.className = "seat-row";
    const label = document.createElement("span");
    label.className = "row-label";
    label.textContent = row;
    line.append(label);
    for (const seat of rowSeats) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "seat";
      button.textContent = seat.number;
      button.setAttribute("aria-label", `Seat ${seat.id}: ${seat.status.toLowerCase()}`);
      button.setAttribute("aria-pressed", String(selected.has(seat.id)));
      const available = seat.status === "AVAILABLE";
      button.disabled = busy || Boolean(currentHold) || (!available && !seat.heldByCurrentUser);
      if (seat.heldByCurrentUser) button.classList.add("mine");
      else if (seat.status === "HELD") button.classList.add("other");
      else if (seat.status === "BOOKED") button.classList.add("booked");
      else if (seat.status === "BLOCKED") button.classList.add("blocked");
      else if (selected.has(seat.id)) button.classList.add("selected");
      else button.classList.add("available");
      button.addEventListener("click", () => toggleSeat(seat.id));
      line.append(button);
    }
    grid.append(line);
  }
  const names = [...selected].sort();
  selectionLabel.textContent = names.length ? `Selected: ${names.join(", ")}` : "No seats selected";
  holdButton.disabled = busy || names.length === 0 || Boolean(currentHold);
  confirmButton.disabled = busy || !currentHold;
  updateLonelyWarning();
}

function occupied(id) {
  const seat = seats.find((item) => item.id === id);
  return !seat || seat.status !== "AVAILABLE";
}

function newLonelySeat() {
  for (const row of ["A", "B", "C", "D"]) {
    for (let number = 1; number <= 8; number += 1) {
      const id = `${row}${number}`;
      if (selected.has(id) || occupied(id)) continue;
      const left = number === 1 || occupied(`${row}${number - 1}`) || selected.has(`${row}${number - 1}`);
      const right = number === 8 || occupied(`${row}${number + 1}`) || selected.has(`${row}${number + 1}`);
      const wasLonely = number === 1 || occupied(`${row}${number - 1}`);
      const wasLonelyRight = number === 8 || occupied(`${row}${number + 1}`);
      if (left && right && !(wasLonely && wasLonelyRight)) return id;
    }
  }
  return null;
}

function updateLonelyWarning() {
  if (selected.size === 0 || currentHold) return;
  const id = newLonelySeat();
  if (id) showNotice(`This would leave seat ${id} alone.`, "error");
  else if (notice.textContent.startsWith("This would leave seat ")) showNotice("");
}

function toggleSeat(id) {
  if (selected.has(id)) selected.delete(id);
  else if (selected.size >= 4) {
    showNotice("You can select a maximum of 4 seats.", "error");
    return;
  } else selected.add(id);
  showNotice("");
  render();
}

async function refreshSeats() {
  try {
    const { response, body } = await api("/seats");
    if (!response.ok) throw new Error("Seat refresh failed.");
    seats = body.seats;
    const ownHoldSeat = seats.find((seat) => seat.heldByCurrentUser);
    if (!ownHoldSeat && currentHold) {
      currentHold = null;
      expiryPerformanceTime = null;
      timerLabel.textContent = "";
      if (!expiryMessageShown) {
        showNotice("Your time ran out. The seats are free again.", "error");
        expiryMessageShown = true;
      }
    } else if (ownHoldSeat && !currentHold) {
      currentHold = ownHoldSeat.holdId;
      expiryPerformanceTime = performance.now() + (Date.parse(ownHoldSeat.expiresAt) - Date.parse(body.serverNow));
      expiryMessageShown = false;
    }
    for (const id of [...selected]) {
      if (!seats.some((seat) => seat.id === id && seat.status === "AVAILABLE")) selected.delete(id);
    }
    render();
  } catch {
    showNotice("Can't connect to the server.", "error");
  }
}

async function createHold() {
  busy = true;
  render();
  try {
    const { response, body } = await api("/holds", {
      method: "POST",
      body: JSON.stringify({ seatIds: [...selected] }),
    });
    if (response.status === 409) {
      const seat = body.error.match(/Seat ([A-D][1-8])/i);
      showNotice(seat ? `Sorry, seat ${seat[1].toUpperCase()} was just taken by someone else.` : body.error, "error");
    } else if (!response.ok) {
      showNotice(body.error || "Unable to hold those seats.", "error");
    } else {
      currentHold = body.holdId;
      expiryPerformanceTime = performance.now() + (Date.parse(body.expiresAt) - Date.parse(body.serverNow));
      selected.clear();
      expiryMessageShown = false;
      showNotice("Seats held. Confirm before the timer runs out.", "success");
      tickTimer();
      await refreshSeats();
    }
  } catch {
    showNotice("Can't connect to the server.", "error");
  } finally {
    busy = false;
    render();
  }
}

async function confirmBooking() {
  if (!currentHold || busy) return;
  busy = true;
  render();
  try {
    const { response, body } = await api(`/holds/${encodeURIComponent(currentHold)}/confirm`, { method: "POST" });
    if (response.status === 410) {
      currentHold = null;
      expiryPerformanceTime = null;
      showNotice("Your time ran out. The seats are free again.", "error");
    } else if (!response.ok) {
      showNotice(body.error || "Unable to confirm this booking.", "error");
    } else {
      currentHold = null;
      expiryPerformanceTime = null;
      timerLabel.textContent = "";
      showNotice("Booking confirmed!", "success");
      await refreshSeats();
    }
  } catch {
    showNotice("Can't connect to the server.", "error");
  } finally {
    busy = false;
    render();
  }
}

function tickTimer() {
  if (!currentHold || expiryPerformanceTime === null) return;
  const seconds = Math.max(0, Math.ceil((expiryPerformanceTime - performance.now()) / 1000));
  timerLabel.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} left`;
  if (seconds === 0) {
    currentHold = null;
    expiryPerformanceTime = null;
    if (!expiryMessageShown) showNotice("Your time ran out. The seats are free again.", "error");
    expiryMessageShown = true;
    refreshSeats();
  }
}

holdButton.addEventListener("click", createHold);
confirmButton.addEventListener("click", confirmBooking);
setInterval(refreshSeats, 2000);
setInterval(tickTimer, 250);
refreshSeats();
