function requireUser(validUserId, userId, sendJson, response) {
  if (validUserId(userId)) return true;
  sendJson(response, 400, { error: "X-User-Id header is required." });
  return false;
}

async function getSeats(request, response, url, service, sendJson, validUserId) {
  const userId = request.headers["x-user-id"];
  sendJson(response, 200, {
    seats: service.getSeats(validUserId(userId) ? userId : null),
    serverNow: new Date().toISOString(),
  });
  return true;
}

async function holdSeats(request, response, service, sendJson, readJson, validUserId) {
  const userId = request.headers["x-user-id"];
  if (!requireUser(validUserId, userId, sendJson, response)) return true;
  const body = await readJson(request);
  const result = await service.holdSeats(userId, body && body.seatIds);
  sendJson(response, result.status, result.body);
  return true;
}

async function confirmHold(request, response, holdId, service, sendJson, validUserId, decodeHoldId) {
  const userId = request.headers["x-user-id"];
  if (!requireUser(validUserId, userId, sendJson, response)) return true;
  const result = await service.confirmHold(userId, decodeHoldId(holdId));
  sendJson(response, result.status, result.body);
  return true;
}

async function cancelHold(request, response, holdId, service, sendJson, validUserId, decodeHoldId) {
  const userId = request.headers["x-user-id"];
  if (!requireUser(validUserId, userId, sendJson, response)) return true;
  const result = await service.cancelHold(userId, decodeHoldId(holdId));
  sendJson(response, result.status, result.body);
  return true;
}

module.exports = { getSeats, holdSeats, confirmHold, cancelHold };
