# Decisions

## Holding again
Reject a user's new hold while they already have an active hold. This keeps the UI and expiry behavior simple and avoids silently replacing seats someone may be preparing to confirm. The user can confirm or cancel the current hold, then request another.

## Impossible request
Reject any request that would create a newly lonely available seat, even if another selection of the requested size might be valid. This makes the rule deterministic for each exact request and lets the user adjust their selection; the UI warns before sending it.

## Server restart
Confirmed bookings are saved and restored from `data/state.json`. Active holds are discarded on restart because a hold is temporary and there is no durable owner session to safely restore; seats therefore become available again.

## Confirmation retries
Keep a small confirmation record with the booking state. Repeating Confirm for the same hold and owner returns success without adding another booking; a different user still receives 403.
