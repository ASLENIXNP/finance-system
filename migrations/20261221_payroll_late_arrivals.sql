ALTER TABLE payroll_records ADD COLUMN IF NOT EXISTS late_arrivals INTEGER NOT NULL DEFAULT 0;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payroll_records_late_arrivals_nonnegative'
  ) THEN
    ALTER TABLE payroll_records
      ADD CONSTRAINT payroll_records_late_arrivals_nonnegative CHECK (late_arrivals >= 0);
  END IF;
END $$;

-- The retired half_days field represented the same 0.5-day deduction per
-- entry. Preserve historic payroll values by moving it into late_arrivals.
UPDATE payroll_records
SET late_arrivals = half_days::INTEGER
WHERE late_arrivals = 0 AND half_days > 0;
