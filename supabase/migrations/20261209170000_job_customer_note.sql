-- A message from the customer to the cleaners for one specific visit (shown on the employee's shift).
alter table public.jobs add column if not exists customer_note text;
alter table public.jobs add column if not exists customer_note_at timestamptz;
