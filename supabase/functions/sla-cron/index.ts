// Supabase Edge Function: sla-cron
// Runs every 15 minutes via GitHub Actions (free!) or pg_cron:
// 1) Keeps Supabase Free Tier awake (prevents 7-day auto-pause)
// 2) Checks 24/7 SLA Warning & Overdue Escalation
// 3) Auto-closes Resolved tickets past AUTO_CLOSE_DAYS

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

async function dispatchNotify(payload: Record<string, unknown>) {
  await fetch(`${SUPABASE_URL}/functions/v1/notify-dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE_KEY}` },
    body: JSON.stringify(payload),
  });
}

Deno.serve(async (req) => {
  if (CRON_SECRET && req.headers.get('x-cron-secret') !== CRON_SECRET) {
    return new Response('Unauthorized', { status: 401 });
  }

  const now = new Date();
  const { data: cfgRows } = await supabase.from('system_config').select('config_key, config_value');
  const cfg: Record<string, string> = {};
  (cfgRows || []).forEach((r) => { cfg[r.config_key] = r.config_value; });

  const autoCloseDays = Number(cfg.AUTO_CLOSE_DAYS || 3);
  const warnPct = Number(cfg.SLA_WARNING_PCT || 20);
  const warnMinHrs = Number(cfg.SLA_WARNING_MIN_HOURS || 1);

  const summary = { checked: 0, autoClosed: 0, warned: 0, escalated: 0 };

  // 1) Auto-close Resolved tickets
  const { data: resolvedTickets } = await supabase
    .from('tickets')
    .select('*')
    .eq('status', 'Resolved');

  for (const t of resolvedTickets || []) {
    if (!t.completed_at) continue;
    const diffDays = (now.getTime() - new Date(t.completed_at).getTime()) / (24 * 3600 * 1000);
    if (diffDays >= autoCloseDays) {
      await supabase.from('tickets').update({
        status: 'Closed',
        closed_at: now.toISOString(),
        updated_at: now.toISOString(),
      }).eq('ticket_id', t.ticket_id);

      await supabase.from('log_history').insert({
        ticket_id: t.ticket_id,
        action_by_id: 'SYSTEM',
        action_by_name: 'System SLA Cron',
        action_type: 'Closed',
        old_status: 'Resolved',
        new_status: 'Closed',
        remark: `ปิดงานอัตโนมัติ (ครบ ${autoCloseDays} วันหลังซ่อมเสร็จ)`,
      });

      await dispatchNotify({
        event: 'STATUS_CHANGED',
        ticketId: t.ticket_id,
        oldStatus: 'Resolved',
        remark: `ปิดใบงานอัตโนมัติเนื่องจากครบกำหนด ${autoCloseDays} วันหลังซ่อมเสร็จ`,
      });
      summary.autoClosed += 1;
    }
  }

  // 2) Monitor active tickets for SLA Warning & Overdue Escalation
  const { data: activeTickets } = await supabase
    .from('tickets')
    .select('*')
    .in('status', ['New', 'In Progress', 'Reopened']);

  for (const t of activeTickets || []) {
    summary.checked += 1;
    const created = new Date(t.date_time).getTime();
    const due = new Date(t.sla_due_at).getTime();
    const totalMs = Math.max(60000, due - created);
    const remMs = due - now.getTime();
    const remMins = Math.round(remMs / 60000);
    const pctRem = Math.round((remMs / totalMs) * 100);

    if (remMs <= 0 && !t.sla_escalated_at) {
      await supabase.from('tickets').update({ sla_escalated_at: now.toISOString() }).eq('ticket_id', t.ticket_id);
      await supabase.from('log_history').insert({
        ticket_id: t.ticket_id,
        action_by_id: 'SYSTEM',
        action_by_name: 'System SLA Cron',
        action_type: 'SLA Escalated',
        old_status: t.status,
        new_status: t.status,
        remark: `เกินกำหนด SLA (${Math.abs(remMins)} นาที)`,
      });
      await dispatchNotify({ event: 'SLA_OVERDUE', ticketId: t.ticket_id, remark: `เกินกำหนด SLA แล้ว ${Math.abs(remMins)} นาที` });
      summary.escalated += 1;
    } else if (remMs > 0 && !t.sla_warned_at && (pctRem <= warnPct || remMins <= warnMinHrs * 60)) {
      await supabase.from('tickets').update({ sla_warned_at: now.toISOString() }).eq('ticket_id', t.ticket_id);
      await dispatchNotify({ event: 'SLA_WARNING', ticketId: t.ticket_id, remark: `ใกล้ครบกำหนด SLA (เหลือ ${remMins} นาที)` });
      summary.warned += 1;
    }
  }

  return new Response(JSON.stringify({ ok: true, timestamp: now.toISOString(), summary }), {
    headers: { 'Content-Type': 'application/json' },
  });
});
