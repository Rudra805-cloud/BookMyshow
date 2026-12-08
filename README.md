# SeatHold

A small seat-booking app for Rangmanch Studio Theatre. It uses Node.js built-ins only; no dependency install or build step is required.

## Run it

Requires Node.js 20 or newer.

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). Bookings are stored in `data/state.json`; keep that file with the app if you want bookings to survive a restart.

## Run tests and the concurrency demonstration

```sh
npm test
npm run race
```

The test suite covers data normalization, all-or-nothing holds, the lonely-seat rule, concurrent requests, expiry, user ownership, idempotent confirmation, and persisted bookings. `npm run race` sends 50 simultaneous requests for one seat and should report one success and 49 conflicts.

## API

- `GET /seats` returns the canonical 32-seat layout and current statuses.
- `POST /holds` accepts `{"seatIds":["A1","A2"]}` and returns a `holdId` and `expiresAt`.
- `POST /holds/{holdId}/confirm` books the held seats.
- `DELETE /holds/{holdId}` cancels a hold.

Send a stable browser identifier in `X-User-Id`. The UI creates and persists one in `localStorage`.

## Concurrency and expiry

Mutations are serialized through a single in-process promise queue. A request checks and reserves all requested seats while holding its turn in that queue, so another request cannot pass the same availability check before the first reservation is recorded. In-memory indexes map seats and users directly to active holds, avoiding a scan of every hold during seat refreshes and availability checks. Booking state is synchronously written to a temporary file and renamed into place before a confirmation succeeds. This protects concurrent requests handled by one app process; run a single server instance when using the JSON-file store.

Each hold has a server-side timer and is also checked against the server clock whenever the API is used. It is removed at expiry even if no request arrives. Active holds intentionally do not survive a process restart; confirmed bookings do.

## Booking choices

The choices made for the unspecified product behavior are documented in [DECISIONS.md](./DECISIONS.md). Source seat-data repairs are listed in [DATA_ISSUES.md](./DATA_ISSUES.md), and AI assistance is disclosed in [AI_USAGE.md](./AI_USAGE.md).

## Known scope limitation

This is a small single-process demo. The file-backed queue does not coordinate multiple Node processes or machines. A production deployment with multiple instances should move seat and hold mutations into a transactional database with an appropriate row lock or unique constraint.
