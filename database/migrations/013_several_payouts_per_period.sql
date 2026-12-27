-- A person can have more than one payout for a period: commission recorded
-- after the first one was prepared (a sale entered late) goes into another.
-- Commission already in a payout is never taken twice (salary_record_id).
ALTER TABLE salary_records
  ADD KEY idx_salary_employee_period (employee_id, period_start),
  DROP KEY uq_salary_employee_period;
