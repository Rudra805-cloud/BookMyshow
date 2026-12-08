# Seat data issues

The app treats the assignment's required theatre layout (rows A-D, seats 1-8) as authoritative. It always exposes exactly those 32 canonical seat IDs. Repairs are deterministic and reported to the server console during startup.

| Source issue | Handling |
| --- | --- |
| Row A contains both `A3` and lowercase `a3` for seat 3. | Record the noncanonical ID and duplicate-position issues; keep the first position as canonical `A3` and ignore the duplicate. |
| Row A has 9 seat entries despite declaring 8 seats. | The extra entry is the duplicate A3 above; only the 8 canonical positions are exposed. |
| `A2.price` is the formatted string `"₹550"`. | Flag as invalid price data; pricing is outside the required booking flow, so it is not used. |
| `A5.price` is `-500`. | Flag as an invalid negative price; ignore the optional price. |
| Row B `basePrice` is the string `"400"`. | Flag as invalid typed price data; pricing is not used by booking. |
| `B4.seat` is the string `"4"`. | Safely parse the unambiguous integer and keep the seat as canonical `B4`. |
| `B6` is marked `BROKEN`. | Keep canonical `B6` but mark it `BLOCKED`, so it cannot be held or sold. |
| The final entry in row B claims ID `C2`, seat 2, and lowercase `sold`. | The position duplicates the earlier B2 record and the ID disagrees with row B. Ignore this duplicate; row C's own C2 is retained. The unrepresented B8 is created as AVAILABLE from the declared 4x8 layout. Status casing is normalized for valid entries. |
| Row C contains C4 twice; the duplicate supplies a conflicting optional price. | Keep the first C4 record and ignore the later duplicate. |
| Row C has 9 seat entries despite declaring 8 seats. | The extra entry is the duplicate C4 above; only the 8 canonical positions are exposed. |
| `C5` is a source `HOLD` with an old expiry timestamp and no owner identity. | Reset to AVAILABLE. The app cannot safely restore a hold without its owner. |
| Row D uses `basePricePaise` rather than `basePrice`. | Price fields are not used in the required flow; no conversion is needed. |
| Row D ID `D-1` does not match canonical `D1`. | Repair the ID from the trusted row and seat position. |
| Row D ID `" D3 "` has whitespace. | Trim and repair to canonical `D3`. |
| Row D seat 6 has a null ID. | Repair from its valid row and seat position to `D6`. |
| Row D contains `D9`, outside the declared eight-seat row. | Ignore it; it cannot be selected or sold. |
| Row D has 9 seat entries despite declaring 8 seats. | D9 is outside the canonical layout and is ignored. |
| Row E has two seats, but the assignment specifies only rows A-D. | Ignore row E; neither E1 nor E2 is part of this theatre. |
| The source omits valid layout positions B8 and any other unrepresented canonical position. | Create missing positions as AVAILABLE from the explicit 4x8 assignment layout. |

Duplicate positions use first-valid-entry-wins. IDs are reconstructed from row and seat number rather than trusted from the old source. Invalid statuses fail closed as BLOCKED. This prevents malformed entries and out-of-layout seats from becoming sellable.
