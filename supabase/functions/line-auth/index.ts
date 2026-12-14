// Supabase Edge Function: line-auth
// Handles LINE Login v2.1 OAuth2 (authorize + callback) on Supabase Free Tier
// Required Secrets (`npx supabase secrets set`):
//   LINE_LOGIN_CHANNEL_ID, LINE_LOGIN_CHANNEL_SECRET
// Auto-provided by Supabase:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const LINE_CHANNEL_ID = (Deno.env.get('LINE_LOGIN_CHANNEL_ID') ?? '').trim();
const LINE_CHANNEL_SECRET = (Deno.env.get('LINE_LOGIN_CHANNEL_SECRET') ?? '').trim();

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmacSign(payload: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return toBase64Url(new Uint8Array(sig));
}

async function createSignedState(): Promise<string> {
  const ts = Date.now().toString(36);
  const rand = new Uint8Array(12);
  crypto.getRandomValues(rand);
  const nonce = toBase64Url(rand);
  const body = `line.${ts}.${nonce}`;
  const sig = await hmacSign(body, LINE_CHANNEL_SECRET);
  return `${body}.${sig}`;
}

async function verifySignedState(state: string): Promise<boolean> {
  const parts = String(state || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'line') return false;
  const [, tsStr, nonce, sig] = parts;
  const ts = parseInt(tsStr, 36);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 10 * 60 * 1000) return false;
  const expected = await hmacSign(`line.${tsStr}.${nonce}`, LINE_CHANNEL_SECRET);
  return sig === expected;
}

function isValidHttpUrl(str: string): boolean {
  try {
    const u = new URL(str);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  if (!LINE_CHANNEL_ID || !LINE_CHANNEL_SECRET) {
    return json(
      {
        error:
          'ยังไม่ได้ตั้งค่า LINE_LOGIN_CHANNEL_ID หรือ LINE_LOGIN_CHANNEL_SECRET ใน Supabase Secrets กรุณาติดต่อผู้ดูแลระบบ',
      },
      500
    );
  }

  try {
    const body = await req.json();
    const action = String(body.action || '');
    const redirectUri = String(body.redirect_uri || '').trim();

    if (!isValidHttpUrl(redirectUri)) {
      return json({ error: 'redirect_uri ไม่ถูกต้อง' }, 400);
    }

    // 1) Generate LINE Login OAuth2 authorization URL
    if (action === 'authorize') {
      const state = await createSignedState();
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: LINE_CHANNEL_ID,
        redirect_uri: redirectUri,
        state,
        scope: 'profile openid email',
        bot_prompt: 'normal',
      });
      return json({
        url: `https://access.line.me/oauth2/v2.1/authorize?${params.toString()}`,
        state,
      });
    }

    // 2) Handle LINE callback: exchange code -> verify user -> issue Supabase magiclink token_hash
    if (action === 'callback') {
      const code = String(body.code || '').trim();
      const state = String(body.state || '').trim();

      if (!code || !state) {
        return json({ error: 'ไม่พบรหัสยืนยันจาก LINE (code/state)' }, 400);
      }
      if (!(await verifySignedState(state))) {
        return json({ error: 'เซสชันการเข้าสู่ระบบ LINE หมดอายุหรือไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง' }, 400);
      }

      // Exchange authorization code for LINE tokens
      const tokenResp = await fetch('https://api.line.me/oauth2/v2.1/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: LINE_CHANNEL_ID,
          client_secret: LINE_CHANNEL_SECRET,
        }),
      });

      const tokenData = await tokenResp.json();
      if (!tokenResp.ok || !tokenData.access_token) {
        return json(
          { error: `ยืนยันตัวตนกับ LINE ไม่สำเร็จ: ${tokenData.error_description || tokenData.error || tokenResp.status}` },
          401
        );
      }

      let lineUserId = '';
      let lineEmail = '';
      let displayName = '';

      // Verify ID token to extract trusted sub + email (if granted)
      if (tokenData.id_token) {
        const verifyResp = await fetch('https://api.line.me/oauth2/v2.1/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            id_token: tokenData.id_token,
            client_id: LINE_CHANNEL_ID,
          }),
        });
        if (verifyResp.ok) {
          const verified = await verifyResp.json();
          lineUserId = String(verified.sub || '');
          lineEmail = String(verified.email || '').trim().toLowerCase();
          displayName = String(verified.name || '');
        }
      }

      // Fallback to LINE Profile API if sub wasn't extracted
      if (!lineUserId) {
        const profResp = await fetch('https://api.line.me/v2/profile', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (profResp.ok) {
          const prof = await profResp.json();
          lineUserId = String(prof.userId || '');
          displayName = displayName || String(prof.displayName || '');
        }
      }

      if (!lineUserId) {
        return json({ error: 'ไม่สามารถอ่านข้อมูล LINE User ID ได้' }, 401);
      }

      // Look up active user in public.users:
      // Priority 1: already bound by line_user_id
      let { data: appUser } = await supabase
        .from('users')
        .select('*')
        .eq('line_user_id', lineUserId)
        .eq('status', 'Active')
        .maybeSingle();

      // Priority 2: match by email from LINE ID token & auto-bind line_user_id
      if (!appUser && lineEmail) {
        const { data: byEmail } = await supabase
          .from('users')
          .select('*')
          .ilike('email', lineEmail)
          .eq('status', 'Active')
          .maybeSingle();

        if (byEmail) {
          appUser = byEmail;
          if (!byEmail.line_user_id) {
            await supabase
              .from('users')
              .update({ line_user_id: lineUserId, updated_at: new Date().toISOString() })
              .eq('user_id', byEmail.user_id);
          }
        }
      }

      if (!appUser) {
        const hint = lineEmail
          ? `ไม่พบบัญชี LINE หรืออีเมล (${lineEmail}) ในระบบ กรุณาติดต่อผู้ดูแลระบบ (Admin) เพื่อเพิ่มรายชื่อก่อนใช้งาน`
          : `ยังไม่ได้ผูกบัญชี LINE (${displayName || lineUserId}) กับผู้ใช้งานในระบบ กรุณาเข้าสู่ระบบด้วย Google หรือ Email OTP แล้วผูกบัญชี LINE ในหน้าโปรไฟล์ก่อน หรือติดต่อ Admin`;
        return json({ error: hint }, 403);
      }

      // Issue one-time Supabase Auth magiclink token_hash (creates auth.users row automatically if needed)
      const { data: linkData, error: linkErr } = await supabase.auth.admin.generateLink({
        type: 'magiclink',
        email: appUser.email.trim().toLowerCase(),
        options: {
          data: {
            full_name: appUser.full_name,
            line_user_id: lineUserId,
          },
        },
      });

      if (linkErr || !linkData?.properties?.hashed_token) {
        return json({ error: `สร้างเซสชันไม่สำเร็จ: ${linkErr?.message || 'missing token'}` }, 500);
      }

      // Keep public.users.auth_uid synced
      if (linkData.user?.id && appUser.auth_uid !== linkData.user.id) {
        await supabase
          .from('users')
          .update({ auth_uid: linkData.user.id, updated_at: new Date().toISOString() })
          .eq('user_id', appUser.user_id);
      }

      return json({
        token_hash: linkData.properties.hashed_token,
        verification_type: linkData.properties.verification_type || 'magiclink',
        email: appUser.email,
      });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (err) {
    return json({ error: String(err) }, 500);
  }
});
