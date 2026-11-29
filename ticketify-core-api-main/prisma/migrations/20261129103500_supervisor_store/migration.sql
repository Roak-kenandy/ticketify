-- Supervisors issue stock from the store themselves, and still hand it out to technicians.
UPDATE "roles" SET "store" = true WHERE lower("name") = 'supervisor';
