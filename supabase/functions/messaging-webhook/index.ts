// Supabase Edge Function: messaging-webhook
// Handles LINE Webhook (Reply Message) and Telegram Webhook for LINK-XXXXXX Account Binding

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
);

async function consumeLinkCode(code: string, channel: 'LINE' | 'TELEGRAM', externalId: string) {
  const { data: row } = await supabase
    .from('account_link_codes')
    .select('code, user_id, expires_at')
    .eq('code', code.toUpperCase())
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();

  if (!row) return null;

  const patch: Record<string, string> = { updated_at: new Date().toISOString() };
  if (channel === 'LINE') patch.line_user_id = externalId;
  if (channel === 'TELEGRAM') patch.telegram_chat_id = externalId;

  const { data: user } = await supabase
    .from('users')
    .update(patch)
    .eq('user_id', row.user_id)
    .select('full_name')
    .single();

  await supabase.from('account_link_codes').delete().eq('code', row.code);
  return user;
}

async function replyLine(replyToken: string, text: string) {
  const token = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN');
  if (!token || !replyToken) return;
  await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ replyToken, messages: [{ type: 'text', text }] }),
  });
}

async function replyTelegram(chatId: string, text: string) {
  const token = Deno.env.get('TELEGRAM_BOT_TOKEN');
  if (!token || !chatId) return;
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
}

Deno.serve(async (req) => {
  try {
    const body = await req.json();

    // 1) LINE Webhook Event (proper Reply Message with replyToken)
    if (Array.isArray(body.events)) {
      for (const ev of body.events) {
        if (ev.type === 'message' && ev.message?.type === 'text') {
          const text = String(ev.message.text || '').trim().toUpperCase();
          const lineUserId = ev.source?.userId;
          if (/^LINK-\d{6}$/.test(text) && lineUserId) {
            const linked = await consumeLinkCode(text, 'LINE', lineUserId);
            await replyLine(
              ev.replyToken,
              linked
                ? `✅ ผูกบัญชี LINE กับคุณ ${linked.full_name} เรียบร้อยแล้ว! ระบบจะแจ้งเตือนสถานะงานซ่อมผ่านช่องทางนี้`
                : '❌ รหัสเชื่อมต่อไม่ถูกต้องหรือหมดอายุ กรุณาสร้างรหัสใหม่บนหน้าเว็บ'
            );
          }
        }
      }
      return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
    }

    // 2) Telegram Webhook Event (/link LINK-XXXXXX)
    if (body.message?.chat?.id && body.message?.text) {
      const chatId = String(body.message.chat.id);
      const match = String(body.message.text).match(/LINK-\d{6}/i);
      if (match) {
        const linked = await consumeLinkCode(match[0].toUpperCase(), 'TELEGRAM', chatId);
        await replyTelegram(
          chatId,
          linked
            ? `✅ ผูกบัญชี Telegram กับคุณ ${linked.full_name} เรียบร้อยแล้ว (Chat ID: ${chatId})`
            : '❌ รหัสเชื่อมต่อไม่ถูกต้องหรือหมดอายุ กรุณาสร้างรหัสใหม่บนหน้าเว็บ'
        );
      }
    }

    return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
