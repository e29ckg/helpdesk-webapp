// Supabase Edge Function: notify-dispatch
// Sends Telegram Instant Alert, LINE Push Flex Message, and Resend Email Fallback
// Secrets (set via `supabase secrets set`):
//   TELEGRAM_BOT_TOKEN, TELEGRAM_GROUP_CHAT_ID, LINE_CHANNEL_ACCESS_TOKEN,
//   RESEND_API_KEY, RESEND_FROM_EMAIL, APP_URL

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const supabase = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
);

async function logError(moduleName: string, ticketId: string, msg: string, fallbackSent: boolean) {
  await supabase.from('error_logs').insert({
    module: moduleName,
    ticket_id: ticketId || '',
    error_message: String(msg).slice(0, 1000),
    fallback_sent: fallbackSent,
    resolved: false,
  });
}

async function sendTelegram(text: string, ticketId: string, overrideChatId?: string) {
  const token = Deno.env.get('TELEGRAM_BOT_TOKEN');
  const chatId = overrideChatId || Deno.env.get('TELEGRAM_GROUP_CHAT_ID');
  const appUrl = (Deno.env.get('APP_URL') || '').replace(/\/$/, '');
  if (!token || !chatId) return { ok: false, skipped: true };

  const body: Record<string, unknown> = { chat_id: chatId, text, parse_mode: 'HTML' };
  if (appUrl && ticketId) {
    body.reply_markup = {
      inline_keyboard: [[{ text: `🔗 เปิดใบงาน ${ticketId}`, url: `${appUrl}/?ticketId=${encodeURIComponent(ticketId)}` }]],
    };
  }

  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const err = await resp.text();
      await logError('Telegram', ticketId, `HTTP ${resp.status}: ${err}`, false);
      return { ok: false, error: err };
    }
    return { ok: true };
  } catch (e) {
    await logError('Telegram', ticketId, String(e), false);
    return { ok: false, error: String(e) };
  }
}

async function sendLinePushFlex(lineUserId: string, altText: string, bubble: unknown, ticketId: string) {
  const token = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN');
  if (!token || !lineUserId) return { ok: false, skipped: true };

  try {
    const resp = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ to: lineUserId, messages: [{ type: 'flex', altText, contents: bubble }] }),
    });
    if (!resp.ok) {
      const err = await resp.text();
      await logError('LINE_Push', ticketId, `HTTP ${resp.status}: ${err}`, false);
      return { ok: false, error: err };
    }
    return { ok: true };
  } catch (e) {
    await logError('LINE_Push', ticketId, String(e), false);
    return { ok: false, error: String(e) };
  }
}

async function sendResendEmail(to: string | string[], subject: string, html: string, ticketId: string) {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('RESEND_FROM_EMAIL') || 'Helpdesk <onboarding@resend.dev>';
  if (!apiKey || !to || (Array.isArray(to) && to.length === 0)) return false;

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from, to: Array.isArray(to) ? to : [to], subject, html }),
    });
    if (!resp.ok) {
      await logError('Resend_Email', ticketId, `HTTP ${resp.status}: ${await resp.text()}`, false);
      return false;
    }
    return true;
  } catch (e) {
    await logError('Resend_Email', ticketId, String(e), false);
    return false;
  }
}

function buildFlexBubble(ticket: Record<string, string>, title: string, color: string, techName: string, note: string) {
  const appUrl = (Deno.env.get('APP_URL') || '').replace(/\/$/, '');
  const bubble: Record<string, unknown> = {
    type: 'bubble',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: color,
      contents: [{ type: 'text', text: title, color: '#FFFFFF', weight: 'bold', size: 'sm' }],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [
        { type: 'text', text: ticket.ticket_id, weight: 'bold', size: 'xl', color: '#0F172A' },
        {
          type: 'box', layout: 'baseline', margin: 'md',
          contents: [
            { type: 'text', text: 'สถานะ:', color: '#64748B', size: 'sm', flex: 2 },
            { type: 'text', text: ticket.status, color: '#1E3A8A', weight: 'bold', size: 'sm', flex: 5 },
          ],
        },
        {
          type: 'box', layout: 'baseline', margin: 'sm',
          contents: [
            { type: 'text', text: 'ช่างผู้ดูแล:', color: '#64748B', size: 'sm', flex: 2 },
            { type: 'text', text: techName || 'รอรับงาน', color: '#334155', size: 'sm', flex: 5, wrap: true },
          ],
        },
        ...(note ? [{ type: 'text', text: `หมายเหตุ: ${note}`, size: 'xs', color: '#475569', wrap: true, margin: 'md' }] : []),
      ],
    },
  };
  if (appUrl) {
    bubble.footer = {
      type: 'box', layout: 'vertical',
      contents: [{
        type: 'button', style: 'primary', color: '#1E3A8A',
        action: {
          type: 'uri',
          label: ticket.status === 'Resolved' ? 'ตรวจรับงานและให้คะแนน' : 'เปิดดูใบงาน',
          uri: `${appUrl}/?ticketId=${encodeURIComponent(ticket.ticket_id)}`,
        },
      }],
    };
  }
  return bubble;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const { event, ticketId, oldStatus, remark, authorName, isInternal } = await req.json();
    if (!ticketId) throw new Error('Missing ticketId');

    const { data: ticket } = await supabase.from('tickets').select('*').eq('ticket_id', ticketId).single();
    if (!ticket) throw new Error('Ticket not found');

    const { data: reporter } = await supabase.from('users').select('*').eq('user_id', ticket.reporter_id).maybeSingle();
    const { data: tech } = ticket.assigned_tech_id
      ? await supabase.from('users').select('*').eq('user_id', ticket.assigned_tech_id).maybeSingle()
      : { data: null };
    const techName = tech?.full_name || 'รอทีมช่างกดรับ';

    if (event === 'CREATED') {
      const icon = ticket.priority === 'Critical' ? '🚨' : (ticket.priority === 'High' ? '⚠️' : '🔔');
      const tgText = [
        `${icon} <b>มีการแจ้งซ่อมใหม่! [${ticket.ticket_id}]</b>`,
        `📌 หมวดหมู่: ${ticket.issue_category} | ความสำคัญ: <b>${ticket.priority}</b>`,
        `📍 สถานที่: ${ticket.location || '-'}${ticket.asset_id ? ` (Asset: ${ticket.asset_id})` : ''}`,
        `📝 อาการ: ${ticket.description}`,
        `👤 ผู้แจ้ง: ${ticket.reporter_name} (${ticket.department}) โทร. ${ticket.contact_phone || '-'}`,
        `🔧 มอบหมายให้: ${techName}`,
      ].join('\n');

      const tg = await sendTelegram(tgText, ticket.ticket_id);
      if (!tg.ok && tech?.email) {
        await sendResendEmail(tech.email, `[แจ้งซ่อมใหม่] ${ticket.ticket_id}`, `<p>${tgText.replace(/\n/g, '<br>')}</p>`, ticket.ticket_id);
      }

      if (reporter) {
        const flex = buildFlexBubble(ticket, 'รับเรื่องแจ้งซ่อมแล้ว', '#1E3A8A', techName, `สถานที่: ${ticket.location || '-'}`);
        const ln = await sendLinePushFlex(reporter.line_user_id, `รับแจ้งซ่อม ${ticket.ticket_id}`, flex, ticket.ticket_id);
        if (!ln.ok && reporter.email) {
          await sendResendEmail(reporter.email, `[รับแจ้งซ่อม] ${ticket.ticket_id}`, `<p>ระบบได้รับเรื่อง <b>${ticket.ticket_id}</b> แล้ว ผู้รับผิดชอบ: ${techName}</p>`, ticket.ticket_id);
        }
      }
    }

    if (event === 'STATUS_CHANGED') {
      if (reporter) {
        const color = ticket.status === 'Resolved' ? '#15803D' : (ticket.status === 'Pending' ? '#D97706' : '#1E3A8A');
        const flex = buildFlexBubble(ticket, 'อัปเดตสถานะการแจ้งซ่อม', color, techName, remark || '');
        const ln = await sendLinePushFlex(reporter.line_user_id, `อัปเดต ${ticket.ticket_id}: ${ticket.status}`, flex, ticket.ticket_id);
        if (!ln.ok && reporter.email) {
          await sendResendEmail(
            reporter.email,
            `[อัปเดตสถานะ ${ticket.status}] ${ticket.ticket_id}`,
            `<p>ใบแจ้งซ่อม <b>${ticket.ticket_id}</b> เปลี่ยนสถานะจาก ${oldStatus || '-'} เป็น <b>${ticket.status}</b><br>หมายเหตุ: ${remark || '-'}</p>`,
            ticket.ticket_id
          );
        }
      }
      if (ticket.status === 'Reopened') {
        await sendTelegram(`🔄 <b>เปิดใบงานใหม่ (Reopened): [${ticket.ticket_id}]</b>\n👤 ผู้แจ้ง: ${ticket.reporter_name}\n📝 เหตุผล: ${remark || '-'}`, ticket.ticket_id);
      }
    }

    if (event === 'COMMENT' && !isInternal) {
      const fromReporter = authorName === ticket.reporter_name;
      if (fromReporter) {
        await sendTelegram(`💬 <b>ผู้แจ้งตอบกลับ [${ticket.ticket_id}]</b>\n👤 ${authorName}: ${remark || ''}`, ticket.ticket_id);
      } else if (reporter) {
        const flex = buildFlexBubble(ticket, 'ข้อความใหม่จากทีมช่าง', '#0284C7', authorName || techName, remark || '');
        const ln = await sendLinePushFlex(reporter.line_user_id, `ข้อความใหม่ใน ${ticket.ticket_id}`, flex, ticket.ticket_id);
        if (!ln.ok && reporter.email) {
          await sendResendEmail(reporter.email, `[ข้อความใหม่] ${ticket.ticket_id}`, `<p><b>${authorName || techName}</b>: ${remark || ''}</p>`, ticket.ticket_id);
        }
      }
    }

    if (event === 'SLA_WARNING' || event === 'SLA_OVERDUE') {
      const isOverdue = event === 'SLA_OVERDUE';
      const tgText = [
        isOverdue ? '🚨 <b>[SLA OVERDUE] งานซ่อมเกินกำหนดเวลา!</b>' : '⏰ <b>[SLA WARNING] งานซ่อมใกล้ครบกำหนด</b>',
        `🎫 ใบงาน: <b>${ticket.ticket_id}</b> (${ticket.priority})`,
        `📍 สถานที่: ${ticket.location || '-'} | ช่าง: ${techName}`,
        `⏱ ${remark || ''}`,
      ].join('\n');
      await sendTelegram(tgText, ticket.ticket_id);

      if (isOverdue) {
        const { data: admins } = await supabase.from('users').select('email').eq('role', 'Admin').eq('status', 'Active');
        const emails = (admins || []).map((a) => a.email).filter(Boolean);
        if (tech?.email && !emails.includes(tech.email)) emails.push(tech.email);
        await sendResendEmail(emails, `[SLA OVERDUE] ${ticket.ticket_id}`, `<p>${tgText.replace(/\n/g, '<br>')}</p>`, ticket.ticket_id);
      }
    }

    return new Response(JSON.stringify({ ok: true }), { headers: { ...CORS, 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 400,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});
