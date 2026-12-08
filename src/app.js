const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { loadSeatLayout } = require("./data/seat-layout");
const { createBookingService } = require("./services/booking-service");
const { registerApiRoutes } = require("./routes/seats.routes");

const ROOT = __dirname;
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function sendJson(response, status, body) {
  response.writeHead(status, { "Content-Type": MIME_TYPES[".json"], "Cache-Control": "no-store" });
  response.end(body === undefined ? "" : JSON.stringify(body));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let data = "";
    let tooLarge = false;
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      if (tooLarge) return;
      data += chunk;
      if (data.length > 16_384) {
        tooLarge = true;
        reject(Object.assign(new Error("Request body is too large."), { status: 413 }));
        request.resume();
      }
    });
    request.on("end", () => {
      if (tooLarge) return;
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(Object.assign(new Error("Request body must be valid JSON."), { status: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function decodeHoldId(encodedId) {
  try {
    return decodeURIComponent(encodedId);
  } catch {
    throw Object.assign(new Error("Hold ID is malformed."), { status: 400 });
  }
}

function validUserId(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 128;
}

function createApp(options = {}) {
  const dataPath = options.seatsPath || path.join(ROOT, "..", "seats.json");
  const issues = [];
  const seats = loadSeatLayout(JSON.parse(fs.readFileSync(dataPath, "utf8")), issues);
  if (issues.length) {
    for (const issue of issues) console.warn(`[seats.json] ${issue}`);
  }
  const service = createBookingService(seats, {
    statePath: options.statePath || process.env.SEATHOLD_STATE_PATH || path.join(ROOT, "..", "data", "state.json"),
    holdDurationMs: options.holdDurationMs,
  });

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const userId = request.headers["x-user-id"];
    try {
      const handled = await registerApiRoutes({
        request,
        response,
        url,
        service,
        sendJson,
        readJson,
        decodeHoldId,
        validUserId,
      });
      if (handled) return;

      if (request.method === "GET" && url.pathname === "/") {
        response.writeHead(200, { "Content-Type": MIME_TYPES[".html"] });
        response.end(fs.readFileSync(path.join(ROOT, "..", "public", "index.html")));
        return;
      }
      if (request.method === "GET" && url.pathname.startsWith("/assets/")) {
        const publicRoot = path.join(ROOT, "..", "public");
        const assetsRoot = path.join(publicRoot, "assets");
        const filePath = path.resolve(assetsRoot, url.pathname.slice("/assets/".length));
        if (!filePath.startsWith(assetsRoot + path.sep) || !fs.existsSync(filePath)) {
          sendJson(response, 404, { error: "Not found." });
          return;
        }
        response.writeHead(200, { "Content-Type": MIME_TYPES[path.extname(filePath)] || "application/octet-stream" });
        response.end(fs.readFileSync(filePath));
        return;
      }
      sendJson(response, 404, { error: "Not found." });
    } catch (error) {
      if (response.headersSent || response.destroyed) return;
      const status = Number.isInteger(error.status) ? error.status : 500;
      if (status === 500) console.error(error);
      sendJson(response, status, { error: status === 500 ? "An unexpected server error occurred." : error.message });
    }
  });

  return { server, service, issues };
}

module.exports = { createApp };
