# Booking and payment rollout

The application and socket service share MongoDB, Redis and the booking event contract. Roll out the socket service first so personal booking events stay out of shared rooms. Keep the services on matching revisions once the rollout is complete.

## Before taking bookings

1. Use a MongoDB replica set or sharded cluster supporting transactions and partial indexes with `$in`. The tests use MongoDB 8.2. Verify existing active bookings and quote IDs for duplicates before building indexes. Resolve conflicts with operations and payment records. Never automatically delete conflicting rides.
2. Verify the `bookings` collection has unique partial indexes `one_active_user`, `one_active_driver` and `one_checkout_per_quote`. The checkout index covers new bookings with `checkoutVersion: 1`. Keep historical duplicate quotes unchanged and retain any existing unique `quoteId_1` index. Check `paymentorders` for unique indexes on `orderId`, `bookingId` and `paymentId`. The latter two are sparse. If the deployment disables Mongoose automatic indexing, provision the indexes from the schemas during migration.
3. Configure matching `SOCKET_INTERNAL_SECRET` and `CASCADE_INTERNAL_SECRET` values on both services. Use at least 32 random characters for the socket secret. Set `NEXT_BASE_URL` on the socket service to the web app origin. Verify signed dispatch, scheduled dispatch and payment expiry jobs in staging.
4. Configure `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `NEXT_PUBLIC_RAZORPAY_KEY` for the same account and mode. Register the web app endpoint `/api/payment/webhook` for `payment.captured` and set its separate signing secret as `RAZORPAY_WEBHOOK_SECRET`. Confirm capture settings in the [Razorpay integration guide](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) and [webhook validation guide](https://razorpay.com/docs/webhooks/validate-test/).
5. Drain old checkout orders before switching payment handlers. Orders created by the previous version lack a local payment record. Reconcile any outstanding captures against provider records. The new handlers acknowledge unknown webhook orders without granting value. A verified late capture for a closed ride goes to the rider's wallet. This is a wallet credit, not a reversal at the bank.
6. Rotate any ZEGOCLOUD server secret previously built into the browser. Remove `NEXT_PUBLIC_ZEGO_SERVER_SECRET` and configure the new 32-byte `ZEGO_SERVER_SECRET` on the web server only. Keep `NEXT_PUBLIC_ZEGO_APP_ID`. Rebuild the frontend, invalidate stale client bundles and test an authorized call using [ZEGOCLOUD production tokens](https://www.zegocloud.com/docs/uikit/callkit-web/authentication-and-kit-token).

## Staging checks

- Test a rider and two drivers on separate devices. Let the first offer time out, accept the second, verify the fare, and complete both OTP steps. Confirm the first driver receives no subsequent private events.
- Schedule a ride, reload checkout, reopen it from history and cancel it. Verify a second scheduled ride enters dispatch only when due.
- Exercise cash, pass, wallet, and online checkout. In Razorpay test mode, verify duplicate webhook delivery, browser closure after capture, wrong amounts, and late captures. Check the ledger for one settlement per payment.
- Check GPS and chat after reconnect and ride completion. Try a blocked account and a different rider's booking.
- Run `npm test` in both services. The Playwright booking seed uses configured MongoDB and Redis and changes data. Only run it against disposable test services.
