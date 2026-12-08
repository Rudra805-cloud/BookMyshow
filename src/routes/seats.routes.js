const controller = require("../controllers/seats.controller");

async function registerApiRoutes(context) {
  const { request, response, url } = context;
  if (request.method === "GET" && url.pathname === "/seats") {
    return controller.getSeats(
      request,
      response,
      url,
      context.service,
      context.sendJson,
      context.validUserId,
    );
  }
  if (request.method === "POST" && url.pathname === "/holds") {
    return controller.holdSeats(
      request,
      response,
      context.service,
      context.sendJson,
      context.readJson,
      context.validUserId,
    );
  }

  const confirmMatch = url.pathname.match(/^\/holds\/([^/]+)\/confirm$/);
  if (request.method === "POST" && confirmMatch) {
    return controller.confirmHold(
      request,
      response,
      confirmMatch[1],
      context.service,
      context.sendJson,
      context.validUserId,
      context.decodeHoldId,
    );
  }

  const cancelMatch = url.pathname.match(/^\/holds\/([^/]+)$/);
  if (request.method === "DELETE" && cancelMatch) {
    return controller.cancelHold(
      request,
      response,
      cancelMatch[1],
      context.service,
      context.sendJson,
      context.validUserId,
      context.decodeHoldId,
    );
  }
  return false;
}

module.exports = { registerApiRoutes };
