import { createClient } from '@supabase/supabase-js';
import { computeSlaState } from './sla.js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
export const APP_PUBLIC_URL = (import.meta.env.VITE_APP_URL || window.location.origin).replace(/\/$/, '');

export const IS_DEMO_MODE = !SUPABASE_URL || !SUPABASE_ANON_KEY || SUPABASE_URL.includes('YOUR_PROJECT_REF');

export const supabase = IS_DEMO_MODE
  ? null
  : createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });

/* ================= IN-MEMORY DEMO STORE (Active only when .env is unset) ================= */
const DEMO = {
  currentUser: null,
  users: [
    { user_id: 'USR-001', email: 'admin@example.com', full_name: 'ผู้ดูแลระบบ (Admin)', role: 'Admin', department: 'ฝ่ายเทคโนโลยีสารสนเทศ', phone: '1000', telegram_chat_id: '', line_user_id: '', status: 'Active' },
    { user_id: 'USR-002', email: 'tech1@example.com', full_name: 'วิศวกร ชัยชนะ (ช่างหลัก)', role: 'Technician', department: 'ฝ่ายเทคโนโลยีสารสนเทศ', phone: '1001', telegram_chat_id: '', line_user_id: '', status: 'Active' },
    { user_id: 'USR-003', email: 'tech2@example.com', full_name: 'ช่าง สมศักดิ์ (ช่างสำรอง)', role: 'Technician', department: 'ฝ่ายอาคารสถานที่', phone: '1002', telegram_chat_id: '', line_user_id: '', status: 'Active' },
    { user_id: 'USR-004', email: 'user1@example.com', full_name: 'คุณสมชาย ใจดี (ผู้แจ้งตัวอย่าง)', role: 'User', department: 'ฝ่ายการเงิน', phone: '1204', telegram_chat_id: '', line_user_id: '', status: 'Active' }
  ],
  categories: [
    { category_id: 'CAT-HW', category_name: 'Hardware (คอมพิวเตอร์/อุปกรณ์)', sla_critical_hrs: 2, sla_high_hrs: 4, sla_medium_hrs: 12, sla_low_hrs: 24, default_tech_id: 'USR-002', backup_tech_id: 'USR-003', active: true },
    { category_id: 'CAT-SW', category_name: 'Software (โปรแกรม/ระบบงาน)', sla_critical_hrs: 2, sla_high_hrs: 4, sla_medium_hrs: 12, sla_low_hrs: 24, default_tech_id: 'USR-002', backup_tech_id: 'USR-003', active: true },
    { category_id: 'CAT-NET', category_name: 'Network & Internet (เครือข่าย/Wi-Fi)', sla_critical_hrs: 1, sla_high_hrs: 2, sla_medium_hrs: 8, sla_low_hrs: 16, default_tech_id: 'USR-002', backup_tech_id: 'USR-003', active: true },
    { category_id: 'CAT-PRN', category_name: 'Printer & Peripheral (เครื่องพิมพ์)', sla_critical_hrs: 4, sla_high_hrs: 8, sla_medium_hrs: 24, sla_low_hrs: 48, default_tech_id: 'USR-002', backup_tech_id: 'USR-003', active: true },
    { category_id: 'CAT-FAC', category_name: 'Facility & Electrical (อาคาร/ไฟฟ้า/แอร์)', sla_critical_hrs: 2, sla_high_hrs: 4, sla_medium_hrs: 24, sla_low_hrs: 48, default_tech_id: 'USR-003', backup_tech_id: 'USR-002', active: true }
  ],
  configs: [
    { config_key: 'APP_NAME', config_value: 'ระบบแจ้งซ่อม-ทันที', description: 'ชื่อระบบที่แสดงบนเว็บแอปและป้าย QR' },
    { config_key: 'SLA_MODE', config_value: '24/7', description: 'โหมดคำนวณ SLA: 24/7 ตลอด 24 ชม. ทุกวัน' },
    { config_key: 'SLA_WARNING_PCT', config_value: '20', description: 'เตือนก่อนครบ SLA เมื่อเวลาเหลือ ≤ %' },
    { config_key: 'SLA_WARNING_MIN_HOURS', config_value: '1', description: 'เตือนก่อนครบ SLA เมื่อเวลาเหลือ ≤ ชั่วโมง' },
    { config_key: 'AUTO_CLOSE_DAYS', config_value: '3', description: 'ปิดใบงาน Resolved อัตโนมัติเมื่อครบกี่วัน' },
    { config_key: 'MAX_IMAGES_PER_UPLOAD', config_value: '5', description: 'จำนวนรูปภาพสูงสุดต่อการอัปโหลด 1 ครั้ง' },
    { config_key: 'MAX_IMAGE_KB', config_value: '500', description: 'ขนาดไฟล์รูปสูงสุดหลังบีบอัด (KB)' },
    { config_key: 'DEPARTMENTS', config_value: 'ฝ่ายเทคโนโลยีสารสนเทศ,ฝ่ายการเงิน,ฝ่ายทรัพยากรบุคคล,ฝ่ายปฏิบัติการ,ฝ่ายขายและการตลาด,ฝ่ายอาคารสถานที่', description: 'รายชื่อแผนก' },
    { config_key: 'LOCATIONS', config_value: 'อาคาร A ชั้น 1,อาคาร A ชั้น 2,อาคาร A ชั้น 3,อาคาร B ชั้น 1,อาคาร B ชั้น 2,คลังสินค้า', description: 'รายชื่อสถานที่สำหรับสร้าง QR Code' }
  ],
  tickets: [
    {
      ticket_id: 'TK-202612-0006',
      date_time: new Date(Date.now() - 15 * 60000).toISOString(),
      reporter_id: 'USR-GUEST',
      reporter_name: 'คุณวิภาดา ศรีสุข (บุคคลทั่วไป)',
      department: 'ฝ่ายปฏิบัติการ',
      contact_phone: '089-123-4567',
      location: 'อาคาร A ชั้น 1',
      asset_id: 'SW-CORE-01',
      category_id: 'CAT-NET',
      issue_category: 'Network & Internet (เครือข่าย/Wi-Fi)',
      description: 'อินเทอร์เน็ตและระบบ LAN ทั้งชั้น 1 ใช้งานไม่ได้ทั้งหมด',
      priority: 'Critical',
      status: 'New',
      assigned_tech_id: 'USR-002',
      sla_due_at: new Date(Date.now() + 45 * 60000).toISOString(),
      started_at: null,
      pending_reason: '',
      pending_minutes: 0,
      image_paths: [],
      completion_paths: [],
      resolution_notes: '',
      completed_at: null,
      closed_at: null,
      rating: null,
      feedback: '',
      updated_at: new Date(Date.now() - 15 * 60000).toISOString()
    },
    {
      ticket_id: 'TK-202612-0005',
      date_time: new Date(Date.now() - 25 * 60000).toISOString(),
      reporter_id: 'USR-004',
      reporter_name: 'คุณสมชาย ใจดี (ผู้แจ้งตัวอย่าง)',
      department: 'ฝ่ายทรัพยากรบุคคล',
      contact_phone: '1102',
      location: 'อาคาร B ชั้น 2',
      asset_id: 'PRN-HR-02',
      category_id: 'CAT-PRN',
      issue_category: 'Printer & Peripheral (เครื่องพิมพ์)',
      description: 'เครื่องพิมพ์กระดาษติดบ่อยและขึ้นแจ้งเตือนหมึกใกล้หมด',
      priority: 'Medium',
      status: 'New',
      assigned_tech_id: 'USR-002',
      sla_due_at: new Date(Date.now() + 1415 * 60000).toISOString(),
      started_at: null,
      pending_reason: '',
      pending_minutes: 0,
      image_paths: [],
      completion_paths: [],
      resolution_notes: '',
      completed_at: null,
      closed_at: null,
      rating: null,
      feedback: '',
      updated_at: new Date(Date.now() - 25 * 60000).toISOString()
    },
    {
      ticket_id: 'TK-202612-0004',
      date_time: new Date(Date.now() - 45 * 60000).toISOString(),
      reporter_id: 'USR-004',
      reporter_name: 'คุณสมชาย ใจดี (ผู้แจ้งตัวอย่าง)',
      department: 'ฝ่ายการเงิน',
      contact_phone: '1204',
      location: 'อาคาร A ชั้น 3',
      asset_id: 'PC-FIN-014',
      category_id: 'CAT-HW',
      issue_category: 'Hardware (คอมพิวเตอร์/อุปกรณ์)',
      description: 'จอภาพเปิดไม่ติด มีไฟสีส้มกระพริบหลังเปิดเครื่อง',
      priority: 'High',
      status: 'In Progress',
      assigned_tech_id: 'USR-002',
      sla_due_at: new Date(Date.now() + 195 * 60000).toISOString(),
      started_at: new Date(Date.now() - 30 * 60000).toISOString(),
      pending_reason: '',
      pending_minutes: 0,
      image_paths: [],
      completion_paths: [],
      resolution_notes: '',
      completed_at: null,
      closed_at: null,
      rating: null,
      feedback: '',
      updated_at: new Date(Date.now() - 30 * 60000).toISOString()
    },
    {
      ticket_id: 'TK-202612-0003',
      date_time: new Date(Date.now() - 240 * 60000).toISOString(),
      reporter_id: 'USR-004',
      reporter_name: 'คุณสมชาย ใจดี (ผู้แจ้งตัวอย่าง)',
      department: 'ฝ่ายขายและการตลาด',
      contact_phone: '1305',
      location: 'อาคาร B ชั้น 1',
      asset_id: 'AC-B1-03',
      category_id: 'CAT-FAC',
      issue_category: 'Facility & Electrical (อาคาร/ไฟฟ้า/แอร์)',
      description: 'แอร์ห้องประชุมเล็กมีเสียงดังเล็กน้อยเวลาเปิดใช้งาน',
      priority: 'Low',
      status: 'Pending',
      assigned_tech_id: 'USR-003',
      sla_due_at: new Date(Date.now() + 2400 * 60000).toISOString(),
      started_at: new Date(Date.now() - 200 * 60000).toISOString(),
      pending_reason: 'รอเบิกอะไหล่ลูกปืนพัดลมแอร์',
      pending_minutes: 40,
      image_paths: [],
      completion_paths: [],
      resolution_notes: '',
      completed_at: null,
      closed_at: null,
      rating: null,
      feedback: '',
      updated_at: new Date(Date.now() - 120 * 60000).toISOString()
    },
    {
      ticket_id: 'TK-202612-0002',
      date_time: new Date(Date.now() - 600 * 60000).toISOString(),
      reporter_id: 'USR-004',
      reporter_name: 'คุณสมชาย ใจดี (ผู้แจ้งตัวอย่าง)',
      department: 'ฝ่ายเทคโนโลยีสารสนเทศ',
      contact_phone: '1009',
      location: 'อาคาร A ชั้น 2',
      asset_id: 'SRV-APP-02',
      category_id: 'CAT-SW',
      issue_category: 'Software (โปรแกรม/ระบบงาน)',
      description: 'ระบบบัญชีค้างไม่สามารถออกใบแจ้งหนี้ได้',
      priority: 'Critical',
      status: 'Closed',
      assigned_tech_id: 'USR-002',
      sla_due_at: new Date(Date.now() - 480 * 60000).toISOString(),
      started_at: new Date(Date.now() - 590 * 60000).toISOString(),
      pending_reason: '',
      pending_minutes: 0,
      image_paths: [],
      completion_paths: [],
      resolution_notes: 'รีสตาร์ท service ฐานข้อมูลและเคลียร์ lock เรียบร้อยแล้ว',
      completed_at: new Date(Date.now() - 540 * 60000).toISOString(),
      closed_at: new Date(Date.now() - 510 * 60000).toISOString(),
      rating: 5,
      feedback: 'แก้ไขรวดเร็วมากครับ',
      updated_at: new Date(Date.now() - 510 * 60000).toISOString()
    },
    {
      ticket_id: 'TK-202612-0001',
      date_time: new Date(Date.now() - 720 * 60000).toISOString(),
      reporter_id: 'USR-004',
      reporter_name: 'คุณสมชาย ใจดี (ผู้แจ้งตัวอย่าง)',
      department: 'ฝ่ายการเงิน',
      contact_phone: '1204',
      location: 'อาคาร A ชั้น 3',
      asset_id: 'PC-FIN-011',
      category_id: 'CAT-HW',
      issue_category: 'Hardware (คอมพิวเตอร์/อุปกรณ์)',
      description: 'แจ้งซ่อมเมาส์ซ้ำซ้อน (เปลี่ยนแบตเตอรี่แล้วใช้งานได้ปกติ)',
      priority: 'High',
      status: 'Cancelled',
      assigned_tech_id: 'USR-002',
      sla_due_at: new Date(Date.now() - 480 * 60000).toISOString(),
      started_at: null,
      pending_reason: '',
      pending_minutes: 0,
      image_paths: [],
      completion_paths: [],
      resolution_notes: '',
      completed_at: null,
      closed_at: null,
      rating: null,
      feedback: '',
      updated_at: new Date(Date.now() - 700 * 60000).toISOString()
    }
  ],
  logs: [
    { log_id: 1, ticket_id: 'TK-202612-0004', action_by_id: 'USR-004', action_by_name: 'คุณสมชาย ใจดี', action_type: 'Created', old_status: '', new_status: 'New', timestamp: new Date(Date.now() - 45 * 60000).toISOString(), remark: 'มอบหมายอัตโนมัติให้ วิศวกร ชัยชนะ' },
    { log_id: 2, ticket_id: 'TK-202612-0004', action_by_id: 'USR-002', action_by_name: 'วิศวกร ชัยชนะ', action_type: 'Status Update', old_status: 'New', new_status: 'In Progress', timestamp: new Date(Date.now() - 30 * 60000).toISOString(), remark: 'รับงานและกำลังเข้าตรวจสอบ' }
  ],
  comments: [
    { comment_id: 1, ticket_id: 'TK-202612-0004', author_id: 'USR-002', message: 'กำลังนำสาย DisplayPort สำรองขึ้นไปทดสอบที่ชั้น 3 ครับ', is_internal: false, created_at: new Date(Date.now() - 25 * 60000).toISOString() }
  ],
  errorLogs: [],
  imageBlobUrls: {}
};

function cfgArrayToMap(rows) {
  const m = {};
  (rows || []).forEach((r) => { m[r.config_key] = r.config_value; });
  return m;
}

async function triggerNotifyEdge(payload) {
  if (IS_DEMO_MODE) return;
  try {
    await supabase.functions.invoke('notify-dispatch', { body: payload });
  } catch (e) {
    console.warn('notify-dispatch skipped:', e);
  }
}

/* ================= AUTH ================= */
export async function loginDemoRole(role) {
  const found = DEMO.users.find((u) => u.role === role) || DEMO.users[0];
  DEMO.currentUser = { ...found };
  sessionStorage.setItem('HD_DEMO_ROLE', role);
  return DEMO.currentUser;
}

export async function loginWithGoogle() {
  if (IS_DEMO_MODE) return loginDemoRole('Admin');
  const redirectTo = `${window.location.origin}/`;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: {
        prompt: 'select_account'
      }
    }
  });
  if (error) throw error;
}

function getLineCallbackUrl() {
  return `${window.location.origin}/auth/line/callback`;
}

async function callLineAuthEdge(body) {
  const resp = await fetch(`${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/line-auth`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`
    },
    body: JSON.stringify(body)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `เข้าสู่ระบบด้วย LINE ไม่สำเร็จ (HTTP ${resp.status})`);
  }
  return data;
}

export async function loginWithLine() {
  if (IS_DEMO_MODE) return loginDemoRole('Admin');
  const data = await callLineAuthEdge({
    action: 'authorize',
    redirect_uri: getLineCallbackUrl()
  });
  if (!data?.url) throw new Error('ไม่สามารถสร้างลิงก์เข้าสู่ระบบ LINE ได้');
  if (data.state) sessionStorage.setItem('HD_LINE_OAUTH_STATE', data.state);
  window.location.assign(data.url);
}

export async function completeLineLoginCallback(code, state) {
  if (IS_DEMO_MODE) return loginDemoRole('Admin');
  const savedState = sessionStorage.getItem('HD_LINE_OAUTH_STATE');
  sessionStorage.removeItem('HD_LINE_OAUTH_STATE');
  if (savedState && state !== savedState) {
    throw new Error('รหัสยืนยันความปลอดภัย (state) ไม่ตรงกัน กรุณาลองเข้าสู่ระบบด้วย LINE ใหม่อีกครั้ง');
  }
  const data = await callLineAuthEdge({
    action: 'callback',
    code,
    state,
    redirect_uri: getLineCallbackUrl()
  });
  if (!data?.token_hash) throw new Error('ไม่ได้รับโทเค็นสำหรับสร้างเซสชัน');
  const { error } = await supabase.auth.verifyOtp({
    token_hash: data.token_hash,
    type: data.verification_type || 'magiclink'
  });
  if (error) throw error;
  return true;
}

export async function requestEmailOtp(email) {
  if (IS_DEMO_MODE) {
    return { message: `โหมดทดลอง: กรอกรหัส 123456 เพื่อเข้าสู่ระบบด้วย ${email}` };
  }
  const { error } = await supabase.auth.signInWithOtp({
    email: email.trim().toLowerCase(),
    options: { emailRedirectTo: `${window.location.origin}/`, shouldCreateUser: true }
  });
  if (error) throw error;
  return { message: `ส่งรหัส OTP / ลิงก์เข้าสู่ระบบไปยัง ${email} เรียบร้อยแล้ว` };
}

export async function verifyEmailOtp(email, token) {
  if (IS_DEMO_MODE) {
    const found = DEMO.users.find((u) => u.email.toLowerCase() === email.toLowerCase()) || DEMO.users[0];
    DEMO.currentUser = { ...found };
    sessionStorage.setItem('HD_DEMO_ROLE', found.role);
    return DEMO.currentUser;
  }
  const { error } = await supabase.auth.verifyOtp({
    email: email.trim().toLowerCase(),
    token: token.trim(),
    type: 'email'
  });
  if (error) throw error;
  return true;
}

export async function logout() {
  if (IS_DEMO_MODE) {
    DEMO.currentUser = null;
    sessionStorage.removeItem('HD_DEMO_ROLE');
    return;
  }
  try {
    const { error } = await supabase.auth.signOut({ scope: 'global' });
    if (error) {
      await supabase.auth.signOut({ scope: 'local' });
    }
  } catch {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  }
}

/* ================= BOOTSTRAP ================= */
export async function getBootstrap() {
  if (IS_DEMO_MODE) {
    const savedRole = sessionStorage.getItem('HD_DEMO_ROLE');
    if (savedRole && !DEMO.currentUser) {
      DEMO.currentUser = { ...(DEMO.users.find((u) => u.role === savedRole) || DEMO.users[0]) };
    }
    const cfg = cfgArrayToMap(DEMO.configs);
    const shared = {
      appName: cfg.APP_NAME,
      webAppUrl: APP_PUBLIC_URL,
      maxImages: Number(cfg.MAX_IMAGES_PER_UPLOAD || 5),
      maxImageKb: Number(cfg.MAX_IMAGE_KB || 500),
      cfg,
      categories: DEMO.categories.filter((c) => c.active),
      departments: cfg.DEPARTMENTS.split(',').map((s) => s.trim()).filter(Boolean),
      locations: cfg.LOCATIONS.split(',').map((s) => s.trim()).filter(Boolean)
    };
    if (!DEMO.currentUser) {
      return { authenticated: false, ...shared };
    }
    return {
      authenticated: true,
      ...shared,
      user: DEMO.currentUser,
      technicians: DEMO.users.filter((u) => (u.role === 'Technician' || u.role === 'Admin') && u.status === 'Active')
    };
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    const [{ data: cfgRows }, { data: cats }] = await Promise.all([
      supabase.from('system_config').select('*'),
      supabase.from('master_data').select('*').eq('active', true).order('category_id')
    ]);
    const cfg = cfgArrayToMap(cfgRows);
    return {
      authenticated: false,
      appName: cfg.APP_NAME || 'ระบบแจ้งซ่อม-ทันที',
      webAppUrl: APP_PUBLIC_URL,
      maxImages: Number(cfg.MAX_IMAGES_PER_UPLOAD || 5),
      maxImageKb: Number(cfg.MAX_IMAGE_KB || 500),
      cfg,
      categories: cats || [],
      departments: String(cfg.DEPARTMENTS || '').split(',').map((s) => s.trim()).filter(Boolean),
      locations: String(cfg.LOCATIONS || '').split(',').map((s) => s.trim()).filter(Boolean)
    };
  }

  // Sync auth_uid & verify user exists in public.users
  const { data: appUser, error: userErr } = await supabase.rpc('sync_my_auth_uid');
  if (userErr || !appUser) {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    throw new Error(userErr?.message || 'ไม่พบอีเมลนี้ในระบบ กรุณาติดต่อผู้ดูแลระบบ (Admin)');
  }

  const [{ data: cfgRows }, { data: cats }, { data: techs }] = await Promise.all([
    supabase.from('system_config').select('*'),
    supabase.from('master_data').select('*').eq('active', true).order('category_id'),
    supabase.from('users').select('user_id, full_name, role, status').in('role', ['Technician', 'Admin']).eq('status', 'Active')
  ]);

  const cfg = cfgArrayToMap(cfgRows);
  return {
    authenticated: true,
    appName: cfg.APP_NAME || 'ระบบแจ้งซ่อม-ทันที',
    webAppUrl: APP_PUBLIC_URL,
    maxImages: Number(cfg.MAX_IMAGES_PER_UPLOAD || 5),
    maxImageKb: Number(cfg.MAX_IMAGE_KB || 500),
    cfg,
    user: appUser,
    categories: cats || [],
    technicians: techs || [],
    departments: String(cfg.DEPARTMENTS || '').split(',').map((s) => s.trim()).filter(Boolean),
    locations: String(cfg.LOCATIONS || '').split(',').map((s) => s.trim()).filter(Boolean)
  };
}

/* ================= PRIVATE STORAGE IMAGES ================= */
export async function uploadImagesToPrivateStorage(prefix, files) {
  if (!files || files.length === 0) return [];
  const paths = [];
  const ym = new Date().toISOString().slice(0, 7);

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const filePath = `${ym}/${prefix}_${Date.now()}_${i + 1}.jpg`;
    if (IS_DEMO_MODE) {
      DEMO.imageBlobUrls[filePath] = f.previewUrl;
      paths.push(filePath);
    } else {
      const { error } = await supabase.storage.from('ticket-images').upload(filePath, f.blob, {
        contentType: 'image/jpeg',
        upsert: false
      });
      if (error) throw new Error(`อัปโหลดรูปไม่สำเร็จ: ${error.message}`);
      paths.push(filePath);
    }
  }
  return paths;
}

export async function getSignedImageUrl(path) {
  if (IS_DEMO_MODE) return DEMO.imageBlobUrls[path] || '';
  const { data, error } = await supabase.storage.from('ticket-images').createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

/* ================= TICKETS ================= */
export async function listTickets(filters = {}, user, cfg = {}) {
  let rows = [];
  let usersMap = {};

  if (IS_DEMO_MODE) {
    DEMO.users.forEach((u) => { usersMap[u.user_id] = u; });
    rows = DEMO.tickets.filter((t) => user.role !== 'User' || t.reporter_id === user.user_id);
  } else {
    const [{ data: tRows, error }, { data: uRows }] = await Promise.all([
      supabase.from('tickets').select('*').order('date_time', { ascending: false }),
      supabase.from('users').select('user_id, full_name')
    ]);
    if (error) throw error;
    rows = tRows || [];
    (uRows || []).forEach((u) => { usersMap[u.user_id] = u; });
  }

  return rows
    .filter((t) => {
      if (filters.scope === 'mine') {
        if (user.role === 'Technician' && t.assigned_tech_id !== user.user_id) return false;
        if (user.role === 'User' && t.reporter_id !== user.user_id) return false;
      }
      if (filters.status && filters.status !== 'ALL' && t.status !== filters.status) return false;
      if (filters.priority && filters.priority !== 'ALL' && t.priority !== filters.priority) return false;
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const hay = [t.ticket_id, t.description, t.reporter_name, t.location, t.asset_id, t.issue_category].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .map((t) => ({
      ...t,
      assigned_tech_name: usersMap[t.assigned_tech_id]?.full_name || 'รอรับงาน',
      sla: computeSlaState(t, cfg)
    }));
}

export async function createTicket(payload, user) {
  const imagePaths = await uploadImagesToPrivateStorage('before', payload.images || []);
  const isGuest = !user;
  const reporterId = isGuest ? 'USR-GUEST' : user.user_id;
  const reporterName = isGuest
    ? ((payload.reporter_name || '').trim() || 'ผู้แจ้งภายนอก (บุคคลทั่วไป)')
    : user.full_name;

  if (IS_DEMO_MODE) {
    const cat = DEMO.categories.find((c) => c.category_id === payload.category_id);
    if (!cat) throw new Error('กรุณาเลือกหมวดหมู่งานซ่อม');
    const hrs = { Critical: cat.sla_critical_hrs, High: cat.sla_high_hrs, Medium: cat.sla_medium_hrs, Low: cat.sla_low_hrs }[payload.priority] || 12;
    const tid = `TK-${new Date().toISOString().slice(0, 7).replace('-', '')}-${String(DEMO.tickets.length + 1).padStart(4, '0')}`;
    const techUser = DEMO.users.find((u) => u.user_id === cat.default_tech_id);
    const rec = {
      ticket_id: tid,
      date_time: new Date().toISOString(),
      reporter_id: reporterId,
      reporter_name: reporterName,
      department: payload.department,
      contact_phone: payload.contact_phone,
      location: payload.location,
      asset_id: payload.asset_id,
      category_id: cat.category_id,
      issue_category: cat.category_name,
      description: payload.description,
      priority: payload.priority,
      status: 'New',
      assigned_tech_id: cat.default_tech_id,
      assigned_tech_name: techUser?.full_name || 'รอรับงาน',
      sla_due_at: new Date(Date.now() + hrs * 3600000).toISOString(),
      started_at: null,
      pending_reason: '',
      pending_minutes: 0,
      image_paths: imagePaths,
      completion_paths: [],
      resolution_notes: '',
      completed_at: null,
      closed_at: null,
      rating: null,
      feedback: '',
      updated_at: new Date().toISOString()
    };
    DEMO.tickets.unshift(rec);
    DEMO.logs.push({
      log_id: DEMO.logs.length + 1,
      ticket_id: tid,
      action_by_id: reporterId,
      action_by_name: reporterName,
      action_type: 'Created',
      old_status: '',
      new_status: 'New',
      timestamp: new Date().toISOString(),
      remark: isGuest ? 'แจ้งซ่อมโดยบุคคลทั่วไป (ไม่ต้องเข้าสู่ระบบ)' : 'สร้างใบแจ้งซ่อมใหม่ (Demo)'
    });
    return rec;
  }

  if (isGuest) {
    const { data, error } = await supabase.rpc('create_public_ticket_with_sla', {
      p_reporter_name: reporterName,
      p_category_id: payload.category_id,
      p_priority: payload.priority,
      p_department: payload.department,
      p_contact_phone: payload.contact_phone,
      p_location: payload.location,
      p_asset_id: payload.asset_id,
      p_description: payload.description,
      p_image_paths: imagePaths
    });
    if (error) throw error;
    await triggerNotifyEdge({ event: 'CREATED', ticketId: data.ticket_id });
    return data;
  }

  const { data, error } = await supabase.rpc('create_ticket_with_sla', {
    p_category_id: payload.category_id,
    p_priority: payload.priority,
    p_department: payload.department,
    p_contact_phone: payload.contact_phone,
    p_location: payload.location,
    p_asset_id: payload.asset_id,
    p_description: payload.description,
    p_image_paths: imagePaths
  });
  if (error) throw error;
  await triggerNotifyEdge({ event: 'CREATED', ticketId: data.ticket_id });
  return data;
}

export async function getTicketDetail(ticketId, user, cfg = {}) {
  if (IS_DEMO_MODE) {
    const t = DEMO.tickets.find((x) => x.ticket_id === ticketId);
    if (!t) throw new Error('ไม่พบใบแจ้งซ่อม');
    const usersMap = {};
    DEMO.users.forEach((u) => { usersMap[u.user_id] = u; });
    const isPriv = user.role === 'Admin' || user.role === 'Technician';
    return {
      ticket: { ...t, assigned_tech_name: usersMap[t.assigned_tech_id]?.full_name || 'รอรับงาน', sla: computeSlaState(t, cfg) },
      logs: DEMO.logs.filter((l) => l.ticket_id === ticketId),
      comments: DEMO.comments
        .filter((c) => c.ticket_id === ticketId && (isPriv || !c.is_internal))
        .map((c) => ({ ...c, author_name: usersMap[c.author_id]?.full_name || c.author_id, author_role: usersMap[c.author_id]?.role || '' }))
    };
  }

  const [{ data: t, error }, { data: logs }, { data: comments }, { data: users }] = await Promise.all([
    supabase.from('tickets').select('*').eq('ticket_id', ticketId).single(),
    supabase.from('log_history').select('*').eq('ticket_id', ticketId).order('timestamp'),
    supabase.from('ticket_comments').select('*').eq('ticket_id', ticketId).order('created_at'),
    supabase.from('users').select('user_id, full_name, role')
  ]);
  if (error) throw error;
  const usersMap = {};
  (users || []).forEach((u) => { usersMap[u.user_id] = u; });

  return {
    ticket: { ...t, assigned_tech_name: usersMap[t.assigned_tech_id]?.full_name || 'รอรับงาน', sla: computeSlaState(t, cfg) },
    logs: logs || [],
    comments: (comments || []).map((c) => ({
      ...c,
      author_name: usersMap[c.author_id]?.full_name || c.author_id,
      author_role: usersMap[c.author_id]?.role || ''
    }))
  };
}

export async function updateTicketStatus(payload, user) {
  const completionPaths = payload.images?.length ? await uploadImagesToPrivateStorage('after', payload.images) : [];

  if (IS_DEMO_MODE) {
    const t = DEMO.tickets.find((x) => x.ticket_id === payload.ticket_id);
    if (!t) throw new Error('ไม่พบใบงาน');
    const oldStatus = t.status;
    t.status = payload.new_status;
    if (payload.new_status === 'In Progress' && !t.started_at) t.started_at = new Date().toISOString();
    if (payload.new_status === 'Pending') t.pending_reason = payload.remark;
    if (payload.new_status === 'Resolved') {
      t.resolution_notes = payload.resolution_notes;
      t.completion_paths = [...(t.completion_paths || []), ...completionPaths];
      t.completed_at = new Date().toISOString();
    }
    if (payload.new_status === 'Closed') {
      t.closed_at = new Date().toISOString();
      t.rating = payload.rating || null;
      t.feedback = payload.feedback || '';
    }
    t.updated_at = new Date().toISOString();
    DEMO.logs.push({ log_id: DEMO.logs.length + 1, ticket_id: t.ticket_id, action_by_id: user.user_id, action_by_name: user.full_name, action_type: 'Status Update', old_status: oldStatus, new_status: t.status, timestamp: new Date().toISOString(), remark: payload.remark || payload.resolution_notes || '' });
    return t;
  }

  const { data: before } = await supabase.from('tickets').select('status').eq('ticket_id', payload.ticket_id).single();
  const { data, error } = await supabase.rpc('update_ticket_status_tx', {
    p_ticket_id: payload.ticket_id,
    p_new_status: payload.new_status,
    p_remark: payload.remark || '',
    p_resolution_notes: payload.resolution_notes || '',
    p_completion_paths: completionPaths,
    p_rating: payload.rating || null,
    p_feedback: payload.feedback || ''
  });
  if (error) throw error;
  await triggerNotifyEdge({ event: 'STATUS_CHANGED', ticketId: payload.ticket_id, oldStatus: before?.status, remark: payload.remark || payload.resolution_notes || '' });
  return data;
}

export async function reassignTicket(payload, adminUser) {
  if (IS_DEMO_MODE) {
    const t = DEMO.tickets.find((x) => x.ticket_id === payload.ticket_id);
    if (!t) throw new Error('ไม่พบใบงาน');
    t.assigned_tech_id = payload.assigned_tech_id;
    t.priority = payload.priority;
    t.updated_at = new Date().toISOString();
    DEMO.logs.push({ log_id: DEMO.logs.length + 1, ticket_id: t.ticket_id, action_by_id: adminUser.user_id, action_by_name: adminUser.full_name, action_type: 'Reassigned', old_status: t.status, new_status: t.status, timestamp: new Date().toISOString(), remark: `โอนงานให้ ${payload.assigned_tech_id} (${payload.priority})` });
    return t;
  }

  const { data, error } = await supabase
    .from('tickets')
    .update({ assigned_tech_id: payload.assigned_tech_id, priority: payload.priority, updated_at: new Date().toISOString() })
    .eq('ticket_id', payload.ticket_id)
    .select()
    .single();
  if (error) throw error;
  await supabase.from('log_history').insert({
    ticket_id: payload.ticket_id,
    action_by_id: adminUser.user_id,
    action_by_name: adminUser.full_name,
    action_type: 'Reassigned',
    old_status: data.status,
    new_status: data.status,
    remark: `ปรับการมอบหมาย (${payload.assigned_tech_id} / ${payload.priority})`
  });
  return data;
}

export async function addComment(ticketId, message, isInternal, user) {
  if (IS_DEMO_MODE) {
    const c = { comment_id: DEMO.comments.length + 1, ticket_id: ticketId, author_id: user.user_id, message, is_internal: !!isInternal, created_at: new Date().toISOString() };
    DEMO.comments.push(c);
    return c;
  }
  const { data, error } = await supabase
    .from('ticket_comments')
    .insert({ ticket_id: ticketId, author_id: user.user_id, message, is_internal: !!isInternal })
    .select()
    .single();
  if (error) throw error;
  await triggerNotifyEdge({ event: 'COMMENT', ticketId, remark: message, authorName: user.full_name, isInternal: !!isInternal });
  return data;
}

function collectTicketImagePaths(tickets) {
  const set = new Set();
  (tickets || []).forEach((t) => {
    (Array.isArray(t.image_paths) ? t.image_paths : []).forEach((p) => { if (p) set.add(String(p)); });
    (Array.isArray(t.completion_paths) ? t.completion_paths : []).forEach((p) => { if (p) set.add(String(p)); });
  });
  return Array.from(set);
}

async function removeStorageImages(paths) {
  if (!paths || paths.length === 0) return 0;
  if (IS_DEMO_MODE) {
    paths.forEach((p) => { delete DEMO.imageBlobUrls[p]; });
    return paths.length;
  }
  let removed = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    const { error } = await supabase.storage.from('ticket-images').remove(batch);
    if (!error) removed += batch.length;
    else console.warn('ticket-images remove warning:', error.message);
  }
  return removed;
}

export async function deleteTicket(ticket, adminUser) {
  if (!adminUser || adminUser.role !== 'Admin') {
    throw new Error('FORBIDDEN: เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถลบใบแจ้งซ่อมได้');
  }
  if (!ticket || !['Closed', 'Cancelled'].includes(ticket.status)) {
    throw new Error('ลบได้เฉพาะใบแจ้งซ่อมที่สถานะ "ปิดงานแล้ว" หรือ "ยกเลิก" เท่านั้น');
  }

  const imagePaths = collectTicketImagePaths([ticket]);

  if (IS_DEMO_MODE) {
    const idx = DEMO.tickets.findIndex((x) => x.ticket_id === ticket.ticket_id);
    if (idx < 0) throw new Error('ไม่พบใบแจ้งซ่อมที่ต้องการลบ');
    DEMO.tickets.splice(idx, 1);
    DEMO.logs = DEMO.logs.filter((l) => l.ticket_id !== ticket.ticket_id);
    DEMO.comments = DEMO.comments.filter((c) => c.ticket_id !== ticket.ticket_id);
    const removedImages = await removeStorageImages(imagePaths);
    return { ticket_id: ticket.ticket_id, removedImages };
  }

  const { data: deletedRows, error } = await supabase
    .from('tickets')
    .delete()
    .eq('ticket_id', ticket.ticket_id)
    .in('status', ['Closed', 'Cancelled'])
    .select('ticket_id');

  if (error) throw error;
  if (!deletedRows || deletedRows.length === 0) {
    throw new Error('ไม่สามารถลบใบงานได้ (กรุณาตรวจสอบว่ารันไฟล์ 003_admin_delete_tickets.sql ใน Supabase แล้ว)');
  }

  const removedImages = await removeStorageImages(imagePaths);
  return { ticket_id: ticket.ticket_id, removedImages };
}

export async function previewOldClosedTickets(days = 180) {
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
  let rows = [];

  if (IS_DEMO_MODE) {
    rows = DEMO.tickets.filter((t) => ['Closed', 'Cancelled'].includes(t.status));
  } else {
    const { data, error } = await supabase
      .from('tickets')
      .select('ticket_id, status, closed_at, updated_at, date_time, image_paths, completion_paths')
      .in('status', ['Closed', 'Cancelled']);
    if (error) throw error;
    rows = data || [];
  }

  const expired = rows.filter((t) => {
    const refTime = new Date(t.closed_at || t.updated_at || t.date_time).getTime();
    return Number.isFinite(refTime) && refTime < cutoffMs;
  });

  const imagePaths = collectTicketImagePaths(expired);
  return {
    days,
    count: expired.length,
    tickets: expired,
    imagePaths,
    totalImages: imagePaths.length
  };
}

export async function purgeOldClosedTickets(days = 180, adminUser) {
  if (!adminUser || adminUser.role !== 'Admin') {
    throw new Error('FORBIDDEN: เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถล้างใบแจ้งซ่อมเก่าได้');
  }

  const preview = await previewOldClosedTickets(days);
  if (preview.count === 0) {
    return { deletedCount: 0, removedImages: 0 };
  }

  const ids = preview.tickets.map((t) => t.ticket_id);

  if (IS_DEMO_MODE) {
    const idSet = new Set(ids);
    DEMO.tickets = DEMO.tickets.filter((t) => !idSet.has(t.ticket_id));
    DEMO.logs = DEMO.logs.filter((l) => !idSet.has(l.ticket_id));
    DEMO.comments = DEMO.comments.filter((c) => !idSet.has(c.ticket_id));
    const removedImages = await removeStorageImages(preview.imagePaths);
    return { deletedCount: ids.length, removedImages };
  }

  let deletedCount = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const { data: deletedRows, error } = await supabase
      .from('tickets')
      .delete()
      .in('ticket_id', batch)
      .in('status', ['Closed', 'Cancelled'])
      .select('ticket_id');
    if (error) throw error;
    deletedCount += (deletedRows || []).length;
  }

  if (deletedCount === 0) {
    throw new Error('ไม่สามารถลบใบงานเก่าได้ (กรุณาตรวจสอบว่ารันไฟล์ 003_admin_delete_tickets.sql ใน Supabase แล้ว)');
  }

  const removedImages = await removeStorageImages(preview.imagePaths);
  return { deletedCount, removedImages };
}

/* ================= PROFILE, LINKING & LOCATIONS ================= */
export async function updateMyProfile(userId, patch) {
  if (IS_DEMO_MODE) {
    Object.assign(DEMO.currentUser, patch);
    const idx = DEMO.users.findIndex((u) => u.user_id === userId);
    if (idx >= 0) Object.assign(DEMO.users[idx], patch);
    return DEMO.currentUser;
  }
  const { data, error } = await supabase
    .from('users')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function generateLinkCode() {
  if (IS_DEMO_MODE) {
    return { code: 'LINK-' + Math.floor(100000 + Math.random() * 900000), expires_minutes: 15 };
  }
  const { data, error } = await supabase.rpc('generate_account_link_code');
  if (error) throw error;
  return Array.isArray(data) ? data[0] : data;
}

export async function addLocationToConfig(locationName, currentList) {
  const clean = locationName.trim().replace(/,/g, ' ');
  const list = [...(currentList || [])];
  if (!list.includes(clean)) list.push(clean);
  const val = list.join(',');

  if (IS_DEMO_MODE) {
    const row = DEMO.configs.find((c) => c.config_key === 'LOCATIONS');
    if (row) row.config_value = val;
    return list;
  }
  const { error } = await supabase.from('system_config').upsert({ config_key: 'LOCATIONS', config_value: val, description: 'รายชื่อสถานที่สำหรับสร้าง QR Code' });
  if (error) throw error;
  return list;
}

/* ================= DASHBOARD & ADMIN ================= */
export async function getDashboardStats(cfg = {}) {
  const tickets = IS_DEMO_MODE
    ? DEMO.tickets
    : (await supabase.from('tickets').select('*')).data || [];
  const users = IS_DEMO_MODE
    ? DEMO.users
    : (await supabase.from('users').select('user_id, full_name')).data || [];

  const usersMap = {};
  users.forEach((u) => { usersMap[u.user_id] = u; });

  const byStatus = {};
  const byCategory = {};
  const techWorkload = {};
  let overdueCount = 0, slaEligible = 0, slaMet = 0, mttaSum = 0, mttaCount = 0, mttrSum = 0, mttrCount = 0, ratingSum = 0, ratingCount = 0;

  tickets.forEach((t) => {
    byStatus[t.status] = (byStatus[t.status] || 0) + 1;
    byCategory[t.issue_category || 'อื่นๆ'] = (byCategory[t.issue_category || 'อื่นๆ'] || 0) + 1;
    const sla = computeSlaState(t, cfg);
    if (sla.state === 'OVERDUE') overdueCount++;
    if (sla.state === 'MET' || sla.state === 'BREACHED') { slaEligible++; if (sla.state === 'MET') slaMet++; }

    if (t.date_time && t.started_at) { mttaSum += Math.max(0, (new Date(t.started_at) - new Date(t.date_time)) / 60000); mttaCount++; }
    if (t.date_time && t.completed_at) { mttrSum += Math.max(0, (new Date(t.completed_at) - new Date(t.date_time)) / 3600000); mttrCount++; }
    if (Number(t.rating) >= 1 && Number(t.rating) <= 5) { ratingSum += Number(t.rating); ratingCount++; }

    if (t.assigned_tech_id) {
      const name = usersMap[t.assigned_tech_id]?.full_name || t.assigned_tech_id;
      if (!techWorkload[name]) techWorkload[name] = { open: 0, closed: 0 };
      if (['Resolved', 'Closed', 'Cancelled'].includes(t.status)) techWorkload[name].closed++;
      else techWorkload[name].open++;
    }
  });

  return {
    total: tickets.length,
    openCount: (byStatus.New || 0) + (byStatus['In Progress'] || 0) + (byStatus.Pending || 0) + (byStatus.Reopened || 0),
    overdueCount,
    slaCompliancePct: slaEligible > 0 ? Math.round((slaMet / slaEligible) * 100) : 100,
    avgMttaMinutes: mttaCount > 0 ? Math.round(mttaSum / mttaCount) : 0,
    avgMttrHours: mttrCount > 0 ? Number((mttrSum / mttrCount).toFixed(1)) : 0,
    avgCsat: ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(2)) : 0,
    ratingCount,
    byCategory,
    techWorkload
  };
}

export async function getMonthlyReport(year, month, cfg = {}) {
  const y = Number(year);
  const m = Number(month); // 1..12
  const pad2 = (n) => String(n).padStart(2, '0');
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const startIso = `${y}-${pad2(m)}-01T00:00:00+07:00`;
  const endIso = `${nextY}-${pad2(nextM)}-01T00:00:00+07:00`;
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();

  let rawTickets = [];
  let users = [];

  if (IS_DEMO_MODE) {
    rawTickets = DEMO.tickets.filter((t) => {
      const ts = new Date(t.date_time).getTime();
      return ts >= startMs && ts < endMs;
    });
    users = DEMO.users;
  } else {
    const [{ data: tRows, error: tErr }, { data: uRows }] = await Promise.all([
      supabase
        .from('tickets')
        .select('*')
        .gte('date_time', startIso)
        .lt('date_time', endIso)
        .order('date_time', { ascending: false }),
      supabase.from('users').select('user_id, full_name, role')
    ]);
    if (tErr) throw tErr;
    rawTickets = tRows || [];
    users = uRows || [];
  }

  const usersMap = {};
  (users || []).forEach((u) => { usersMap[u.user_id] = u; });

  const byStatus = { New: 0, 'In Progress': 0, Pending: 0, Resolved: 0, Reopened: 0, Closed: 0, Cancelled: 0 };
  const byPriority = { Critical: 0, High: 0, Medium: 0, Low: 0 };
  const byCategory = {};
  const byDepartment = {};
  const byLocation = {};
  const techPerf = {};

  let overdueCount = 0;
  let slaEligible = 0;
  let slaMet = 0;
  let slaBreached = 0;
  let mttaSum = 0;
  let mttaCount = 0;
  let mttrSum = 0;
  let mttrCount = 0;
  let ratingSum = 0;
  let ratingCount = 0;

  const tickets = rawTickets.map((t) => {
    const sla = computeSlaState(t, cfg);
    const techName = usersMap[t.assigned_tech_id]?.full_name || 'รอรับงาน';
    const catName = t.issue_category || 'อื่นๆ';
    const deptName = t.department || 'ไม่ระบุแผนก';
    const locName = t.location || 'ไม่ระบุสถานที่';

    if (Object.prototype.hasOwnProperty.call(byStatus, t.status)) byStatus[t.status] += 1;
    if (Object.prototype.hasOwnProperty.call(byPriority, t.priority)) byPriority[t.priority] += 1;

    if (!byCategory[catName]) byCategory[catName] = { total: 0, closed: 0, slaMet: 0, slaEligible: 0 };
    byCategory[catName].total += 1;
    if (['Resolved', 'Closed'].includes(t.status)) byCategory[catName].closed += 1;

    byDepartment[deptName] = (byDepartment[deptName] || 0) + 1;
    byLocation[locName] = (byLocation[locName] || 0) + 1;

    if (sla.state === 'OVERDUE') overdueCount += 1;
    if (sla.state === 'MET' || sla.state === 'BREACHED') {
      slaEligible += 1;
      byCategory[catName].slaEligible += 1;
      if (sla.state === 'MET') {
        slaMet += 1;
        byCategory[catName].slaMet += 1;
      } else {
        slaBreached += 1;
      }
    }

    if (t.date_time && t.started_at) {
      mttaSum += Math.max(0, (new Date(t.started_at) - new Date(t.date_time)) / 60000);
      mttaCount += 1;
    }
    let mttrHrs = null;
    if (t.date_time && t.completed_at) {
      mttrHrs = Math.max(0, (new Date(t.completed_at) - new Date(t.date_time)) / 3600000);
      mttrSum += mttrHrs;
      mttrCount += 1;
    }
    if (Number(t.rating) >= 1 && Number(t.rating) <= 5) {
      ratingSum += Number(t.rating);
      ratingCount += 1;
    }

    if (t.assigned_tech_id) {
      if (!techPerf[techName]) {
        techPerf[techName] = {
          name: techName,
          total: 0,
          completed: 0,
          open: 0,
          slaMet: 0,
          slaEligible: 0,
          mttrSum: 0,
          mttrCount: 0,
          ratingSum: 0,
          ratingCount: 0
        };
      }
      const tp = techPerf[techName];
      tp.total += 1;
      if (['Resolved', 'Closed'].includes(t.status)) tp.completed += 1;
      else if (t.status !== 'Cancelled') tp.open += 1;
      if (sla.state === 'MET' || sla.state === 'BREACHED') {
        tp.slaEligible += 1;
        if (sla.state === 'MET') tp.slaMet += 1;
      }
      if (mttrHrs !== null) {
        tp.mttrSum += mttrHrs;
        tp.mttrCount += 1;
      }
      if (Number(t.rating) >= 1 && Number(t.rating) <= 5) {
        tp.ratingSum += Number(t.rating);
        tp.ratingCount += 1;
      }
    }

    return { ...t, assigned_tech_name: techName, sla };
  });

  const total = tickets.length;
  const completedCount = byStatus.Resolved + byStatus.Closed;
  const openCount = byStatus.New + byStatus['In Progress'] + byStatus.Pending + byStatus.Reopened;
  const cancelledCount = byStatus.Cancelled;
  const effectiveTotal = Math.max(0, total - cancelledCount);
  const completionRatePct = effectiveTotal > 0 ? Math.round((completedCount / effectiveTotal) * 100) : 0;

  const techPerformance = Object.values(techPerf)
    .map((tp) => ({
      name: tp.name,
      total: tp.total,
      completed: tp.completed,
      open: tp.open,
      slaPct: tp.slaEligible > 0 ? Math.round((tp.slaMet / tp.slaEligible) * 100) : null,
      avgMttrHours: tp.mttrCount > 0 ? Number((tp.mttrSum / tp.mttrCount).toFixed(1)) : null,
      avgCsat: tp.ratingCount > 0 ? Number((tp.ratingSum / tp.ratingCount).toFixed(2)) : null,
      ratingCount: tp.ratingCount
    }))
    .sort((a, b) => b.total - a.total);

  return {
    year: y,
    month: m,
    total,
    completedCount,
    openCount,
    cancelledCount,
    completionRatePct,
    overdueCount,
    slaEligible,
    slaMet,
    slaBreached,
    slaCompliancePct: slaEligible > 0 ? Math.round((slaMet / slaEligible) * 100) : 100,
    avgMttaMinutes: mttaCount > 0 ? Math.round(mttaSum / mttaCount) : 0,
    avgMttrHours: mttrCount > 0 ? Number((mttrSum / mttrCount).toFixed(1)) : 0,
    avgCsat: ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(2)) : 0,
    ratingCount,
    byStatus,
    byPriority,
    byCategory,
    byDepartment,
    byLocation,
    techPerformance,
    tickets
  };
}

export async function getAdminAllData() {
  if (IS_DEMO_MODE) {
    return { users: DEMO.users, categories: DEMO.categories, configs: DEMO.configs, errorLogs: DEMO.errorLogs };
  }
  const [{ data: users }, { data: categories }, { data: configs }, { data: errorLogs }] = await Promise.all([
    supabase.from('users').select('*').order('user_id'),
    supabase.from('master_data').select('*').order('category_id'),
    supabase.from('system_config').select('*').order('config_key'),
    supabase.from('error_logs').select('*').order('timestamp', { ascending: false }).limit(50)
  ]);
  return { users: users || [], categories: categories || [], configs: configs || [], errorLogs: errorLogs || [] };
}

export async function adminSaveUser(u) {
  if (IS_DEMO_MODE) {
    if (u.user_id) {
      const idx = DEMO.users.findIndex((x) => x.user_id === u.user_id);
      if (idx >= 0) DEMO.users[idx] = { ...DEMO.users[idx], ...u };
    } else {
      DEMO.users.push({ ...u, user_id: 'USR-' + String(DEMO.users.length + 1).padStart(3, '0') });
    }
    return;
  }
  if (u.user_id) {
    const { error } = await supabase.from('users').update({ ...u, updated_at: new Date().toISOString() }).eq('user_id', u.user_id);
    if (error) throw error;
  } else {
    const { data: nextId, error: idErr } = await supabase.rpc('next_user_id');
    if (idErr) throw idErr;
    const { error } = await supabase.from('users').insert({ ...u, user_id: nextId });
    if (error) throw error;
  }
}

export async function adminSaveCategory(c) {
  const rec = {
    category_id: c.category_id.trim().toUpperCase(),
    category_name: c.category_name.trim(),
    sla_critical_hrs: Number(c.sla_critical_hrs) || 2,
    sla_high_hrs: Number(c.sla_high_hrs) || 4,
    sla_medium_hrs: Number(c.sla_medium_hrs) || 12,
    sla_low_hrs: Number(c.sla_low_hrs) || 24,
    default_tech_id: c.default_tech_id || null,
    backup_tech_id: c.backup_tech_id || null,
    active: true
  };
  if (IS_DEMO_MODE) {
    const idx = DEMO.categories.findIndex((x) => x.category_id === rec.category_id);
    if (idx >= 0) DEMO.categories[idx] = rec;
    else DEMO.categories.push(rec);
    return;
  }
  const { error } = await supabase.from('master_data').upsert(rec);
  if (error) throw error;
}

export async function adminSaveConfig(configKey, configValue) {
  if (IS_DEMO_MODE) {
    const row = DEMO.configs.find((c) => c.config_key === configKey);
    if (row) row.config_value = configValue;
    return;
  }
  const { error } = await supabase.from('system_config').update({ config_value: configValue }).eq('config_key', configKey);
  if (error) throw error;
}

export async function adminResolveError(logId) {
  if (IS_DEMO_MODE) return;
  const { error } = await supabase.from('error_logs').update({ resolved: true }).eq('log_id', logId);
  if (error) throw error;
}

export function subscribeTicketsRealtime(onChange) {
  if (IS_DEMO_MODE || !supabase) return null;
  return supabase
    .channel('tickets-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tickets' }, onChange)
    .subscribe();
}

export function unsubscribeRealtime(channel) {
  if (!supabase || !channel) return;
  try {
    supabase.removeChannel(channel);
  } catch {
    // ignore cleanup errors
  }
}
