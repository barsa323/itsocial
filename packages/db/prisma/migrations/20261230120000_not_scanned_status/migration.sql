-- AlterEnum: the state of a GitHub link. Its own migration, because PostgreSQL does not let a new
-- enum value be used in the transaction that adds it.
ALTER TYPE "file_scan_status" ADD VALUE 'not_scanned';
