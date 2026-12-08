const grid = document.querySelector("#seat-grid");
const selectionLabel = document.querySelector("#selection");
const selectionCount = document.querySelector("#selection-count");
const timerLabel = document.querySelector("#timer");
const timerPanel = document.querySelector("#timer-panel");
const timerProgress = document.querySelector("#timer-progress");
const notice = document.querySelector("#notice");
const holdButton = document.querySelector("#hold-button");
const confirmButton = document.querySelector("#confirm-button");
const statusChip = document.querySelector("#status-chip");
const userId = getUserId();

const rows = ["A", "B", "C", "D"];
const selected = new Set();
let seats = [];
let currentHold = null;
let expiryPerformanceTime = null;
let holdDurationSeconds = 120;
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

function seatById(id) {
  return seats.find((seat) => seat.id === id);
}

function render() {
  grid.replaceChildren();
  for (const row of rows) {
    const rowElement = document.createElement("div");
    rowElement.className = "seat-row";

    const label = document.createElement("span");
    label.className = "row-label";
    label.textContent = row;
    rowElement.append(label);

    for (let number = 1; number <= 8; number += 1) {
      const seat = seatById(`${row}${number}`);
      if (!seat) continue;

      const button = document.createElement("button");
      button.type = "button";
      button.className = "seat";
      button.dataset.seatId = seat.id;
      button.textContent = String(number);
      button.setAttribute("aria-label", `Seat ${seat.id}, ${seat.status.toLowerCase()}${selected.has(seat.id) ? ", selected" : ""}`);
      button.setAttribute("aria-pressed", String(selected.has(seat.id)));

      const available = seat.status === "AVAILABLE";
      const disabled = busy || Boolean(currentHold) || (!available && !seat.heldByCurrentUser);
      button.disabled = disabled;

      if (seat.heldByCurrentUser) button.classList.add("mine");
      else if (seat.status === "HELD") button.classList.add("held");
      else if (seat.status === "BOOKED" || seat.status === "BLOCKED") button.classList.add("booked");
      else if (selected.has(seat.id)) button.classList.add("selected");
      else button.classList.add("available");

      button.addEventListener("click", () => toggleSeat(seat.id));
      button.addEventListener("keydown", moveSeatFocus);
      rowElement.append(button);
    }
    grid.append(rowElement);
  }

  const names = [...selected].sort();
  selectionLabel.textContent = names.length ? names.join(", ") : "No seats selected";
  selectionCount.textContent = `${names.length} of 4`;
  holdButton.disabled = busy || names.length === 0 || Boolean(currentHold);
  confirmButton.hidden = !currentHold;
  confirmButton.disabled = busy || !currentHold;
  updateLonelyWarning();
}

function moveSeatFocus(event) {
  const movement = {
    ArrowLeft: -1,
    ArrowRight: 1,
  };
  if (!Object.hasOwn(movement, event.key)) return;
  event.preventDefault();
  const seatsInGrid = [...grid.querySelectorAll(".seat:not(:disabled)")];
  const index = seatsInGrid.indexOf(event.currentTarget);
  const next = seatsInGrid[index + movement[event.key]];
  if (next) next.focus();
}

function occupied(id) {
  const seat = seatById(id);
  return !seat || seat.status !== "AVAILABLE";
}

function findNewLonelySeat() {
  for (const row of rows) {
    for (let number = 1; number <= 8; number += 1) {
      const id = `${row}${number}`;
      if (selected.has(id) || occupied(id)) continue;

      const beforeLeft = number === 1 || occupied(`${row}${number - 1}`);
      const beforeRight = number === 8 || occupied(`${row}${number + 1}`);
      const afterLeft = number === 1 || beforeLeft || selected.has(`${row}${number - 1}`);
      const afterRight = number === 8 || beforeRight || selected.has(`${row}${number + 1}`);
      if (afterLeft && afterRight && !(beforeLeft && beforeRight)) return id;
    }
  }
  return null;
}

function updateLonelyWarning() {
  if (selected.size === 0 || currentHold) return;
  const lonelySeat = findNewLonelySeat();
  if (lonelySeat) showNotice(`This selection would leave seat ${lonelySeat} alone.`, "warning");
  else if (notice.classList.contains("warning")) showNotice("This selection keeps all remaining seats usable.");
}

function toggleSeat(id) {
  if (busy || currentHold) return;
  if (selected.has(id)) {
    selected.delete(id);
  } else if (selected.size >= 4) {
    showNotice("You can select a maximum of 4 seats.", "warning");
    return;
  } else {
    selected.add(id);
  }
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
      timerPanel.hidden = true;
      if (!expiryMessageShown) {
        showNotice("Your time ran out. The seats are free again.", "error");
        expiryMessageShown = true;
      }
    } else if (ownHoldSeat && !currentHold) {
      currentHold = ownHoldSeat.holdId;
      const remainingMs = Date.parse(ownHoldSeat.expiresAt) - Date.parse(body.serverNow);
      holdDurationSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
      expiryPerformanceTime = performance.now() + remainingMs;
      expiryMessageShown = false;
    }

    for (const id of [...selected]) {
      if (!seats.some((seat) => seat.id === id && seat.status === "AVAILABLE")) selected.delete(id);
    }
    statusChip.innerHTML = `<span></span> ${ownHoldSeat ? "Hold active" : "Booking open"}`;
    render();
  } catch {
    showNotice("Can't connect to the server.", "error");
  }
}

async function createHold() {
  if (!selected.size || busy) return;
  busy = true;
  holdButton.querySelector("span").textContent = "Holding...";
  render();
  try {
    const { response, body } = await api("/holds", {
      method: "POST",
      body: JSON.stringify({ seatIds: [...selected].sort() }),
    });
    if (response.status === 409) {
      const match = body.error.match(/Seat ([A-D][1-8])/i);
      showNotice(match
        ? `Sorry, seat ${match[1].toUpperCase()} was just taken by someone else.`
        : body.error, "error");
    } else if (!response.ok) {
      showNotice(body.error || "Unable to hold those seats.", "error");
    } else {
      currentHold = body.holdId;
      holdDurationSeconds = 120;
      expiryPerformanceTime = performance.now() + (Date.parse(body.expiresAt) - Date.parse(body.serverNow));
      selected.clear();
      expiryMessageShown = false;
      timerPanel.hidden = false;
      showNotice("Seats held. Confirm before the timer runs out.", "success");
      tickTimer();
      await refreshSeats();
    }
  } catch {
    showNotice("Can't connect to the server.", "error");
  } finally {
    busy = false;
    holdButton.querySelector("span").textContent = "Hold seats";
    render();
  }
}

async function confirmBooking() {
  if (!currentHold || busy) return;
  busy = true;
  confirmButton.textContent = "Confirming...";
  render();
  try {
    const { response, body } = await api(`/holds/${encodeURIComponent(currentHold)}/confirm`, { method: "POST" });
    if (response.status === 410) {
      currentHold = null;
      expiryPerformanceTime = null;
      timerPanel.hidden = true;
      showNotice("Your time ran out. The seats are free again.", "error");
    } else if (!response.ok) {
      showNotice(body.error || "Unable to confirm this booking.", "error");
    } else {
      currentHold = null;
      expiryPerformanceTime = null;
      timerPanel.hidden = true;
      showNotice("Booking confirmed!", "success");
      await refreshSeats();
    }
  } catch {
    showNotice("Can't connect to the server.", "error");
  } finally {
    busy = false;
    confirmButton.textContent = "Confirm booking";
    render();
  }
}

function tickTimer() {
  if (!currentHold || expiryPerformanceTime === null) return;
  timerPanel.hidden = false;
  const milliseconds = Math.max(0, expiryPerformanceTime - performance.now());
  const seconds = Math.ceil(milliseconds / 1000);
  timerLabel.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  timerProgress.style.width = `${Math.max(0, Math.min(100, milliseconds / (holdDurationSeconds * 1000) * 100))}%`;

  if (seconds === 0) {
    currentHold = null;
    expiryPerformanceTime = null;
    timerPanel.hidden = true;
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
