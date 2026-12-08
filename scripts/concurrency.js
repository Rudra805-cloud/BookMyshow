const { once } = require("node:events");
const { spawn } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

async function main() {
  const port = 3141;
  const statePath = path.join(os.tmpdir(), `seathold-race-${process.pid}.json`);
  const server = spawn(process.execPath, ["src/server.js"], {
    env: { ...process.env, PORT: String(port), SEATHOLD_STATE_PATH: statePath },
    stdio: "inherit",
  });
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 50 && !ready; attempt += 1) {
      try {
        const response = await fetch(`${baseUrl}/seats`);
        ready = response.ok;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    if (!ready) throw new Error("SeatHold server did not start.");

    const results = await Promise.all(Array.from({ length: 50 }, (_, index) =>
      fetch(`${baseUrl}/holds`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-User-Id": `race-${index}` },
        body: JSON.stringify({ seatIds: ["C1"] }),
      })));
    const successes = results.filter((response) => response.status === 201).length;
    const conflicts = results.filter((response) => response.status === 409).length;
    console.log(`50 simultaneous requests: ${successes} succeeded, ${conflicts} conflicted.`);
    if (successes !== 1 || conflicts !== 49) process.exitCode = 1;
  } finally {
    const exited = once(server, "exit");
    server.kill();
    await exited;
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
