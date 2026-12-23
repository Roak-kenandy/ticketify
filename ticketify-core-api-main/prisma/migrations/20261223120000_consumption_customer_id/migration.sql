-- Customer ID is stored on each consumption line so the report does not look up CRM or FMS.
ALTER TABLE "ticket_inventory_consumptions" ADD COLUMN "customer_id" TEXT;
