-- Enforce at most one PENDING delivery offer per order at the database level
-- while allowing historical REJECTED, EXPIRED, CANCELLED, and ACCEPTED offers.
CREATE UNIQUE INDEX "delivery_offers_one_pending_per_order"
ON "delivery_offers" ("orderId")
WHERE "status" = 'PENDING';
