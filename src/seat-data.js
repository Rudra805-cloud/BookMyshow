const ROWS = ["A", "B", "C", "D"];
const SEATS_PER_ROW = 8;

function normalizedStatus(value, id, issues) {
  const status = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (typeof value === "string" && value !== status) {
    issues.push(`${id}: normalized status casing/whitespace from ${JSON.stringify(value)}.`);
  }
  if (status === "AVAILABLE") return "AVAILABLE";
  if (status === "SOLD" || status === "BOOKED") return "BOOKED";
  if (status === "BROKEN" || status === "BLOCKED") return "BLOCKED";
  if (status === "HOLD" || status === "HELD") {
    issues.push(`${id}: source hold has no recoverable owner; reset to AVAILABLE.`);
    return "AVAILABLE";
  }
  issues.push(`${id}: unrecognized status; marked BLOCKED to prevent sale.`);
  return "BLOCKED";
}

function loadSeatLayout(source, issues = []) {
  if (!source || !Array.isArray(source.rows)) {
    throw new Error("seats.json must contain a rows array.");
  }

  const rowsByName = new Map();
  for (const sourceRow of source.rows) {
    if (!sourceRow || typeof sourceRow.row !== "string") {
      issues.push("Ignored a row with a missing or invalid row name.");
      continue;
    }
    const name = sourceRow.row.trim().toUpperCase();
    if (!ROWS.includes(name)) {
      issues.push(`Ignored row ${name}: only rows A-D are part of this theatre.`);
      continue;
    }
    if (rowsByName.has(name)) {
      issues.push(`Ignored duplicate row ${name}.`);
      continue;
    }
    if (sourceRow.seatCount !== SEATS_PER_ROW) {
      issues.push(`Row ${name}: declared seatCount ${String(sourceRow.seatCount)} does not match the required ${SEATS_PER_ROW}.`);
    }
    if (Object.prototype.hasOwnProperty.call(sourceRow, "basePrice")
        && (typeof sourceRow.basePrice !== "number" || !Number.isFinite(sourceRow.basePrice) || sourceRow.basePrice < 0)) {
      issues.push(`Row ${name}: invalid basePrice ${JSON.stringify(sourceRow.basePrice)}; ignored.`);
    }
    if (Object.prototype.hasOwnProperty.call(sourceRow, "basePricePaise")
        && (typeof sourceRow.basePricePaise !== "number" || !Number.isFinite(sourceRow.basePricePaise) || sourceRow.basePricePaise < 0)) {
      issues.push(`Row ${name}: invalid basePricePaise ${JSON.stringify(sourceRow.basePricePaise)}; ignored.`);
    }
    rowsByName.set(name, sourceRow);
  }

  const seats = [];
  for (const row of ROWS) {
    const sourceRow = rowsByName.get(row);
    if (!sourceRow) {
      issues.push(`Row ${row} is missing; created its 8 canonical seats as AVAILABLE.`);
    }

    const sourceSeats = sourceRow && Array.isArray(sourceRow.seats) ? sourceRow.seats : [];
    if (sourceRow && sourceRow.seatCount !== undefined && sourceSeats.length !== sourceRow.seatCount) {
      issues.push(`Row ${row}: contains ${sourceSeats.length} entries but declares ${String(sourceRow.seatCount)} seats.`);
    }
    const accepted = new Map();
    for (const candidate of sourceSeats) {
      if (!candidate || typeof candidate !== "object") {
        issues.push(`Row ${row}: ignored a malformed seat entry.`);
        continue;
      }

      const number = typeof candidate.seat === "number"
        ? candidate.seat
        : typeof candidate.seat === "string" && /^\d+$/.test(candidate.seat.trim())
          ? Number(candidate.seat.trim())
          : NaN;
      if (!Number.isInteger(number) || number < 1 || number > SEATS_PER_ROW) {
        issues.push(`Row ${row}: ignored seat with invalid/out-of-range number ${String(candidate.seat)}.`);
        continue;
      }

      const id = `${row}${number}`;
      const sourceId = typeof candidate.id === "string" ? candidate.id.trim() : "";
      if (sourceId !== id) {
        issues.push(`${id}: source id ${JSON.stringify(candidate.id)} does not match its canonical position.`);
      }
      if (typeof candidate.seat === "string") {
        issues.push(`${id}: converted string seat number to integer.`);
      }
      if (Object.prototype.hasOwnProperty.call(candidate, "price")
          && (typeof candidate.price !== "number" || !Number.isFinite(candidate.price) || candidate.price < 0)) {
        issues.push(`${id}: invalid optional price ${JSON.stringify(candidate.price)}; ignored.`);
      }
      const status = normalizedStatus(candidate.status, id, issues);
      if (accepted.has(number)) {
        issues.push(`${id}: ignored a duplicate seat position; first valid entry wins.`);
        continue;
      }

      accepted.set(number, status);
    }

    for (let number = 1; number <= SEATS_PER_ROW; number += 1) {
      const id = `${row}${number}`;
      if (!accepted.has(number)) {
        issues.push(`${id}: missing from source data; created as AVAILABLE from the 4x8 theatre layout.`);
      }
      seats.push({
        id,
        row,
        number,
        status: accepted.get(number) || "AVAILABLE",
      });
    }
  }

  return seats;
}

module.exports = { ROWS, SEATS_PER_ROW, loadSeatLayout };
