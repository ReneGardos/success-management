-- Speed: indexes on the columns the app filters by, and access rules that look up the signed-in user once per query instead of once per row.
-- Who may see what is unchanged.
create index if not exists jobs_location_idx on public.jobs (location_id, scheduled_start desc);
create index if not exists jobs_customer_idx on public.jobs (customer_id) where customer_id is not null;
create index if not exists invoices_customer_idx on public.invoices (customer_id);
create index if not exists cleaning_reports_employee_idx on public.cleaning_reports (employee_id);
create index if not exists cleaning_reports_entry_idx on public.cleaning_reports (time_entry_id);
create index if not exists cleaning_report_items_task_idx on public.cleaning_report_items (task_id);
create index if not exists photos_item_idx on public.photos (item_id) where item_id is not null;
create index if not exists photos_location_idx on public.photos (location_id);
create index if not exists photos_message_idx on public.photos (message_id) where message_id is not null;
create index if not exists customer_feedback_location_idx on public.customer_feedback (location_id);
create index if not exists customer_feedback_report_idx on public.customer_feedback (report_id);
create index if not exists supply_requests_location_idx on public.supply_requests (location_id);
create index if not exists supply_requests_employee_idx on public.supply_requests (employee_id);
create index if not exists quality_inspections_location_idx on public.quality_inspections (location_id);
create index if not exists org_documents_customer_idx on public.org_documents (customer_id) where customer_id is not null;
create index if not exists org_documents_employee_idx on public.org_documents (employee_id) where employee_id is not null;
create index if not exists chat_threads_customer_idx on public.chat_threads (customer_id) where customer_id is not null;
create index if not exists chat_threads_employee_idx on public.chat_threads (employee_id) where employee_id is not null;
create index if not exists visit_requests_customer_idx on public.visit_requests (customer_id);
create index if not exists ai_usage_user_idx on public.ai_usage (user_id, created_at desc);

alter policy calendar_feeds_own on public.calendar_feeds using (user_id = (select auth.uid()));
alter policy notifications_own on public.notifications using (user_id = (select auth.uid()));
alter policy push_subscriptions_own on public.push_subscriptions using (user_id = (select auth.uid()));
alter policy chat_threads_employee on public.chat_threads using (employee_id = (select auth.uid()));
alter policy chat_messages_employee on public.chat_messages using (exists (select 1 from public.chat_threads t where t.id = chat_messages.thread_id and t.employee_id = (select auth.uid())));
alter policy employee_pay_self on public.employee_pay using (employee_id = (select auth.uid()));
alter policy org_documents_employee on public.org_documents using (employee_id = (select auth.uid()));
alter policy course_completions_self on public.course_completions using (employee_id = (select auth.uid()));
