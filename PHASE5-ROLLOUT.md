# Phase 5 rollout

## Before release

- Confirm the bookings collection has the partial index on driver ascending and completedAt descending for completed bookings. If automatic index creation is disabled, create this index through the normal database migration process. The earnings query works without the index but may scan more rows.
- Verify the socket endpoint allows HTTP polling as well as WebSocket. When scaling across workers, use sticky sessions for polling clients.
- Keep the existing /health endpoint for process liveness. Configure an external monitor to request GET /ready on the socket service. Expect HTTP 200 and a true ready flag. Investigate repeated HTTP 503 responses by checking MongoDB, the Redis connections and the Socket.IO adapter. The probe shares results for two seconds and does not verify end-to-end message delivery.

## Smoke test with staging accounts

1. Bring an approved driver online with an active vehicle and precise GPS. Use a nearby pickup and matching vehicle type on the customer account.
2. Restart one socket worker while another serves the driver. Verify the customer still sees availability and stale drivers expire.
3. Start a test trip, switch apps, interrupt networking, then restore it. Confirm both screens recover the current ride and a fresh location. The browser may suspend GPS while hidden. Check that expired locations disappear.
4. Finish the ride. Confirm the driver screen can sleep and that the shift shows the expected trip count, earnings and cash fares.
