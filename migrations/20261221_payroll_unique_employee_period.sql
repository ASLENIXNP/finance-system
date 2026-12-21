-- Run once against existing databases after confirming there are no duplicate
-- employee/month/year rows. New installations receive this through database_setup.sql.
ALTER TABLE payroll_records
  ADD CONSTRAINT payroll_records_employee_month_year_key
  UNIQUE (employee_id, month, year);
