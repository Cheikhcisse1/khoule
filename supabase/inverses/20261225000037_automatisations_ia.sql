-- Annule la migration 37. Efface les réglages et l'historique des automatisations, et les totaux d'usage de l'assistant.
select cron.unschedule('automations-daily');
CREATE OR REPLACE FUNCTION public.difficulty_rule()
 RETURNS TABLE(min_works integer, last_works integer, threshold numeric)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select 3, 5, 10::numeric $function$;

CREATE OR REPLACE FUNCTION public.ai_cleanup()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from public.ai_messages where created_at < now() - interval '90 days';
  delete from public.ai_usage where day < current_date - 30;
$function$;

drop function public.support_contents(uuid, smallint), public.crm_ai(date, date), public.ai_usage_rollup(), public.crm_automations(), public.automation_preview(text),
  public.automation_run_now(text), public.automation_set(text, boolean, jsonb), public.run_automations(), public.automation_execute(text, boolean), public.automation_targets(text, boolean);
drop table public.ai_usage_daily, public.automation_sent, public.automation_runs, public.automation_rules;
