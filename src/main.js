import './styles.css';
import {
  IS_DEMO_MODE,
  supabase,
  loginDemoRole,
  loginWithGoogle,
  loginWithLine,
  completeLineLoginCallback,
  logout,
  getBootstrap,
  getSignedImageUrl,
  listTickets,
  createTicket,
  getTicketDetail,
  updateTicketStatus,
  reassignTicket,
  addComment,
  deleteTicket,
  previewOldClosedTickets,
  purgeOldClosedTickets,
  updateMyProfile,
  generateLinkCode,
  addLocationToConfig,
  getDashboardStats,
  getMonthlyReport,
  getAdminAllData,
  adminSaveUser,
  adminSaveCategory,
  adminSaveConfig,
  adminResolveError,
  subscribeTicketsRealtime,
  unsubscribeRealtime
} from './lib/api.js';
import { compressImageFile } from './lib/imageCompressor.js';
import { drawQrPosterToCanvas, buildLocationQrUrl, ensureQrLogoLoaded } from './lib/qr.js';
import { formatBangkokDateTime } from './lib/sla.js';

const STATE = {
  bootstrap: null,
  user: null,
  tickets: [],
  createImages: [],
  resolveImages: [],
  ratingValue: 5,
  realtimeChannel: null,
  searchTimer: null,
  isInitializing: false,
  pendingReinit: false,
  loadingBarCount: 0,
  loadingOverlayCount: 0,
  loadingMsgStack: [],
  currentTicket: null,
  pendingDeleteAction: null,
  lastMonthlyReport: null,
  reportSelectorsReady: false,
  adminData: { users: [], categories: [], configs: [], errorLogs: [] }
};

/* ================= HELPERS ================= */
const $ = (id) => document.getElementById(id);

function syncLoadingUi() {
  const showBar = STATE.loadingBarCount > 0;
  const showOverlay = STATE.loadingOverlayCount > 0;
  $('loadingBar').classList.toggle('hidden', !showBar);
  $('loadingOverlay').classList.toggle('hidden', !showOverlay);
  if (showOverlay && STATE.loadingMsgStack.length > 0) {
    $('loadingMessage').textContent = STATE.loadingMsgStack[STATE.loadingMsgStack.length - 1];
  }
}

function pushLoading(message = 'กำลังโหลดข้อมูล...', overlay = true) {
  STATE.loadingBarCount += 1;
  if (overlay) {
    STATE.loadingOverlayCount += 1;
    STATE.loadingMsgStack.push(message);
  }
  syncLoadingUi();
}

function popLoading(overlay = true) {
  STATE.loadingBarCount = Math.max(0, STATE.loadingBarCount - 1);
  if (overlay) {
    STATE.loadingOverlayCount = Math.max(0, STATE.loadingOverlayCount - 1);
    STATE.loadingMsgStack.pop();
  }
  syncLoadingUi();
}

function showToast(msg, type = '') {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast' + (type ? ` ${type}` : '');
  el.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 3800);
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const STATUS_LABELS = {
  New: 'ใหม่',
  'In Progress': 'กำลังซ่อม',
  Pending: 'พักงาน',
  Resolved: 'รอตรวจรับ',
  Reopened: 'เปิดใหม่',
  Closed: 'ปิดงานแล้ว',
  Cancelled: 'ยกเลิก'
};

const PRIORITY_LABELS = {
  Critical: 'ฉุกเฉิน',
  High: 'เร่งด่วน',
  Medium: 'ปกติ',
  Low: 'ไม่เร่งด่วน'
};

function statusClass(st) {
  return 'st-' + String(st || '').replace(/\s+/g, '-');
}

function statusLabel(st) {
  return STATUS_LABELS[st] || String(st || '-');
}

function priorityLabel(pr) {
  return PRIORITY_LABELS[pr] || String(pr || '-');
}

function sanitizeFileName(str) {
  return String(str || 'location').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
}

async function runWithLoading(fn, message = 'กำลังโหลดข้อมูล...', opts = {}) {
  const overlay = opts.overlay !== false;
  pushLoading(message, overlay);
  try {
    return await fn();
  } catch (err) {
    showToast(err?.message || String(err), 'error');
    throw err;
  } finally {
    popLoading(overlay);
  }
}

/* ================= DEEP-LINK PRESERVATION ACROSS AUTH ================= */
function captureUrlDeepLink() {
  const qs = new URLSearchParams(window.location.search);
  const params = {
    ticketId: (qs.get('ticketId') || '').trim(),
    action: (qs.get('action') || '').trim(),
    location: (qs.get('location') || '').trim(),
    category: (qs.get('category') || '').trim(),
    assetId: (qs.get('assetId') || '').trim()
  };
  if (params.ticketId || params.action || params.location || params.category || params.assetId) {
    sessionStorage.setItem('HD_PENDING_DEEPLINK', JSON.stringify(params));
  }
}

function consumePendingDeepLink() {
  const raw = sessionStorage.getItem('HD_PENDING_DEEPLINK');
  if (!raw) return null;
  sessionStorage.removeItem('HD_PENDING_DEEPLINK');
  if (window.location.search) {
    window.history.replaceState({}, '', window.location.pathname);
  }
  try { return JSON.parse(raw); } catch { return null; }
}

function cleanAuthUrl() {
  const qs = new URLSearchParams(window.location.search);
  const hasAuthQuery = qs.has('code') || qs.has('error') || qs.has('error_description') || qs.has('error_code');
  const hasHash = Boolean(window.location.hash) || window.location.href.endsWith('#');
  if (hasAuthQuery || hasHash) {
    qs.delete('code');
    qs.delete('error');
    qs.delete('error_description');
    qs.delete('error_code');
    const cleanQuery = qs.toString();
    const cleanUrl = window.location.pathname + (cleanQuery ? `?${cleanQuery}` : '');
    window.history.replaceState({}, '', cleanUrl);
  }
}

function checkOAuthUrlError() {
  const qs = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const errDesc = qs.get('error_description') || hash.get('error_description') || qs.get('error') || hash.get('error');
  if (errDesc) {
    showToast(`เข้าสู่ระบบ SSO ไม่สำเร็จ: ${errDesc}`, 'error');
    cleanAuthUrl();
  }
}

async function handleLineOAuthCallbackIfPresent() {
  if (window.location.pathname !== '/auth/line/callback') return;
  const qs = new URLSearchParams(window.location.search);
  const code = (qs.get('code') || '').trim();
  const state = (qs.get('state') || '').trim();
  const errDesc = qs.get('error_description') || qs.get('error') || '';

  // Clean callback URL immediately so refreshing won't reuse a spent code
  window.history.replaceState({}, '', '/');

  if (errDesc) {
    showToast(`ยกเลิกหรือเข้าสู่ระบบด้วย LINE ไม่สำเร็จ: ${errDesc}`, 'error');
    return;
  }
  if (!code || !state) return;

  try {
    await runWithLoading(() => completeLineLoginCallback(code, state), 'กำลังเข้าสู่ระบบด้วย LINE...');
    showToast('เข้าสู่ระบบด้วย LINE สำเร็จ', 'success');
  } catch {
    // Error toast is already displayed by runWithLoading
  }
}

/* ================= BOOTSTRAP & AUTH ================= */
async function initApp() {
  if (STATE.isInitializing) {
    STATE.pendingReinit = true;
    return;
  }
  STATE.isInitializing = true;
  STATE.pendingReinit = false;

  await handleLineOAuthCallbackIfPresent();
  checkOAuthUrlError();
  captureUrlDeepLink();
  if ('serviceWorker' in navigator && !IS_DEMO_MODE) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  try {
    const data = await runWithLoading(() => getBootstrap(), 'กำลังเชื่อมต่อระบบ...');
    STATE.bootstrap = data;
    $('loginAppName').textContent = data.appName;
    $('appTitle').textContent = data.appName;

    if (IS_DEMO_MODE) {
      $('demoNotice').classList.remove('hidden');
      $('demoRoleBar').classList.remove('hidden');
      $('demoBannerTop').classList.remove('hidden');
      $('realtimeBadge').textContent = 'Demo Mode';
    }

    if (!data.authenticated) {
      STATE.user = null;
      const dl = consumePendingDeepLink();
      if (dl && (dl.action === 'create' || dl.location || dl.category || dl.assetId)) {
        openGuestCreateView(dl);
        return;
      }
      if (dl?.ticketId) {
        sessionStorage.setItem('HD_PENDING_DEEPLINK', JSON.stringify(dl));
      }
      showLoginView();
      return;
    }

    STATE.user = data.user;
    cleanAuthUrl();
    renderAuthenticatedShell(data);

    if (!STATE.realtimeChannel) {
      STATE.realtimeChannel = subscribeTicketsRealtime(() => {
        if (!$('sec-tickets').classList.contains('hidden')) loadTickets(true);
      });
    }

    const dl = consumePendingDeepLink();
    if (dl && (dl.action === 'create' || dl.location || dl.category || dl.assetId)) {
      applyQrPrefill(dl);
      switchTab('create');
      loadTickets(true);
      return;
    }

    switchTab('tickets');
    if (dl?.ticketId) {
      openTicketDetail(dl.ticketId);
    }
  } catch {
    STATE.user = null;
    showLoginView();
  } finally {
    STATE.isInitializing = false;
    syncLoadingUi();
    if (STATE.pendingReinit) {
      STATE.pendingReinit = false;
      setTimeout(() => initApp(), 0);
    }
  }
}

function showLoginView() {
  $('appView').classList.add('hidden');
  $('loginView').classList.remove('hidden');
}

function populateCreateFormOptions(data, user) {
  const catHtml = (data.categories || []).map((c) => `<option value="${esc(c.category_id)}">${esc(c.category_name)}</option>`).join('');
  $('fCategory').innerHTML = '<option value="">-- เลือกหมวดหมู่ --</option>' + catHtml;
  $('qrCategorySelect').innerHTML = '<option value="">-- ให้ผู้แจ้งเลือกเอง --</option>' + catHtml;

  const depts = [...(data.departments || [])];
  if (user?.department && !depts.includes(user.department)) depts.unshift(user.department);
  if (!user && !depts.includes('บุคคลทั่วไป')) depts.unshift('บุคคลทั่วไป');
  $('fDepartment').innerHTML = depts.map((d) => {
    const selected = user ? d === user.department : d === 'บุคคลทั่วไป';
    return `<option value="${esc(d)}"${selected ? ' selected' : ''}>${esc(d)}</option>`;
  }).join('');

  $('fContactPhone').value = user?.phone || '';
  refreshLocationSuggestions(data.locations || []);
}

function openGuestCreateView(prefillParams = null) {
  const data = STATE.bootstrap || { categories: [], departments: [], locations: [] };
  STATE.user = null;

  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');

  $('navUserName').textContent = '';
  $('navUserRole').textContent = 'บุคคลทั่วไป (ไม่ต้องเข้าสู่ระบบ)';
  $('btnOpenProfile').classList.add('hidden');
  $('btnLogout').classList.add('hidden');
  $('btnOpenLogin').classList.remove('hidden');

  $('tabTickets').classList.add('hidden');
  $('tabDashboard').classList.add('hidden');
  $('tabReport').classList.add('hidden');
  $('tabQrCode').classList.add('hidden');
  $('tabAdmin').classList.add('hidden');
  $('tabCreate').classList.remove('hidden');

  $('guestReporterGroup').classList.remove('hidden');
  $('fReporterName').required = true;
  $('guestSuccessBox').classList.add('hidden');
  $('createTicketForm').classList.remove('hidden');
  $('btnCancelCreate').textContent = 'กลับหน้าเข้าสู่ระบบ';

  populateCreateFormOptions(data, null);
  switchTab('create');
  if (prefillParams) applyQrPrefill(prefillParams);
  else setTimeout(() => $('fReporterName').focus(), 100);
}

function renderAuthenticatedShell(data) {
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');

  const u = data.user;
  $('navUserName').textContent = u.full_name;
  $('navUserRole').textContent = u.role;
  $('btnOpenProfile').classList.remove('hidden');
  $('btnLogout').classList.remove('hidden');
  $('btnOpenLogin').classList.add('hidden');

  const isTechOrAdmin = u.role === 'Technician' || u.role === 'Admin';
  const isAdmin = u.role === 'Admin';
  $('tabTickets').classList.remove('hidden');
  $('tabCreate').classList.remove('hidden');
  $('tabDashboard').classList.toggle('hidden', !isTechOrAdmin);
  $('tabReport').classList.toggle('hidden', !isTechOrAdmin);
  $('tabQrCode').classList.toggle('hidden', !isTechOrAdmin);
  $('tabAdmin').classList.toggle('hidden', !isAdmin);
  $('filterScope').classList.toggle('hidden', !isTechOrAdmin);

  $('guestReporterGroup').classList.add('hidden');
  $('fReporterName').required = false;
  $('fReporterName').value = '';
  $('guestSuccessBox').classList.add('hidden');
  $('createTicketForm').classList.remove('hidden');
  $('btnCancelCreate').textContent = 'ยกเลิก';

  populateCreateFormOptions(data, u);

  if (!$('qrBaseUrl').value) $('qrBaseUrl').value = data.webAppUrl;
  if (!$('qrLocationInput').value && data.locations?.length) $('qrLocationInput').value = data.locations[0];
}

function refreshLocationSuggestions(locations) {
  $('locationSuggestions').innerHTML = (locations || []).map((loc) => `<option value="${esc(loc)}">`).join('');
}

function applyQrPrefill(params) {
  if (params.location) $('fLocation').value = params.location;
  if (params.assetId) $('fAssetId').value = params.assetId;
  if (params.category) $('fCategory').value = params.category;

  const parts = [];
  if (params.location) parts.push(`สถานที่: ${params.location}`);
  if (params.assetId) parts.push(`ครุภัณฑ์: ${params.assetId}`);
  if (params.category) {
    const found = (STATE.bootstrap.categories || []).find((c) => c.category_id === params.category);
    if (found) parts.push(`หมวดหมู่: ${found.category_name}`);
  }
  if (parts.length > 0) {
    $('qrScanBannerText').innerHTML = `📍 <b>สแกนแจ้งซ่อมจาก QR Code</b> — ${esc(parts.join(' | '))}`;
    $('qrScanBanner').classList.remove('hidden');
    setTimeout(() => $('fDescription').focus(), 150);
  }
}

function clearQrPrefill() {
  $('fLocation').value = '';
  $('fAssetId').value = '';
  $('fCategory').value = '';
  $('qrScanBanner').classList.add('hidden');
}

/* ================= NAVIGATION ================= */
function switchTab(tab) {
  if (!STATE.user && tab !== 'create') {
    showLoginView();
    return;
  }
  ['tickets', 'create', 'dashboard', 'report', 'qrcode', 'admin'].forEach((name) => {
    $('sec-' + name).classList.toggle('hidden', name !== tab);
  });
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  if (tab === 'tickets') loadTickets();
  if (tab === 'dashboard') loadDashboard();
  if (tab === 'report') {
    initMonthlyReportSelectors();
    loadMonthlyReport();
  }
  if (tab === 'qrcode') initQrStudioView();
  if (tab === 'admin') loadAdminData();
}

/* ================= TICKETS LIST & CREATE ================= */
async function loadTickets(silent = false, light = false) {
  const filters = {
    search: $('filterSearch').value.trim(),
    scope: $('filterScope').value,
    status: $('filterStatus').value,
    priority: $('filterPriority').value
  };
  const fn = () => listTickets(filters, STATE.user, STATE.bootstrap.cfg);
  STATE.tickets = silent
    ? await fn()
    : await runWithLoading(fn, 'กำลังโหลดรายการใบแจ้งซ่อม...', { overlay: !light });
  renderTicketList();
}

function renderTicketList() {
  const el = $('ticketList');
  const countEl = $('ticketCountBadge');
  if (countEl) countEl.textContent = `${STATE.tickets.length} รายการ`;
  if (STATE.tickets.length === 0) {
    el.innerHTML = '<div style="text-align:center;padding:32px;color:var(--ink-soft);">ไม่พบรายการใบแจ้งซ่อมตามเงื่อนไขที่เลือก</div>';
    return;
  }
  el.innerHTML = STATE.tickets.map((t) => {
    const isNeutral = t.status === 'Closed' || t.status === 'Cancelled';
    const isCriticalAnim = !isNeutral && t.priority === 'Critical';
    const isNewAnim = !isNeutral && t.status === 'New';
    const cardClasses = [
      'ticket-item',
      isNeutral ? 'card-neutral' : `prio-${esc(t.priority)}`,
      isCriticalAnim ? 'anim-critical' : (isNewAnim ? 'anim-new' : '')
    ].filter(Boolean).join(' ');
    const statusBeacon = isNewAnim ? '<span class="badge-beacon badge-beacon-new" aria-hidden="true"></span>' : '';
    const prioBeacon = isCriticalAnim ? '<span class="badge-beacon badge-beacon-critical" aria-hidden="true"></span>' : '';
    return `
    <div class="${cardClasses}" data-open-ticket="${esc(t.ticket_id)}">
      <div class="ticket-top">
        <div class="ticket-badges">
          <span class="ticket-id">${esc(t.ticket_id)}</span>
          <span class="badge ${statusClass(t.status)}">${statusBeacon}${esc(statusLabel(t.status))}</span>
          <span class="badge pr-${esc(t.priority)}">${prioBeacon}${esc(priorityLabel(t.priority))}</span>
        </div>
        <span class="badge sla-${esc(t.sla?.state || 'NA')}">${esc(t.sla?.label || '-')}</span>
      </div>
      <div class="ticket-desc">${esc(t.description)}</div>
      <div class="ticket-meta">
        <span>หมวด: <b>${esc(t.issue_category)}</b></span>
        <span>สถานที่: ${esc(t.location || '-')}</span>
        <span>ผู้แจ้ง: ${esc(t.reporter_name)}</span>
        <span>ช่าง: ${esc(t.assigned_tech_name)}</span>
        <span>แจ้งเมื่อ: ${esc(formatBangkokDateTime(t.date_time))}</span>
      </div>
    </div>
  `;
  }).join('');
}

async function handleImageSelection(inputEl, target) {
  const files = Array.from(inputEl.files || []);
  const maxImages = STATE.bootstrap?.maxImages || 5;
  const maxKb = STATE.bootstrap?.maxImageKb || 500;
  const list = target === 'create' ? STATE.createImages : STATE.resolveImages;

  if (list.length + files.length > maxImages) {
    showToast(`แนบรูปได้สูงสุด ${maxImages} รูปต่อครั้ง`, 'error');
    inputEl.value = '';
    return;
  }

  await runWithLoading(async () => {
    for (const file of files) {
      const compressed = await compressImageFile(file, 1280, maxKb);
      list.push(compressed);
    }
    renderThumbnails(target);
  }, 'กำลังย่อขนาดรูปภาพ...');
  inputEl.value = '';
}

function renderThumbnails(target) {
  const list = target === 'create' ? STATE.createImages : STATE.resolveImages;
  const el = $(target === 'create' ? 'createThumbGrid' : 'resolveThumbGrid');
  if (!el) return;
  el.innerHTML = list.map((img, idx) => `
    <div class="thumb-item">
      <img src="${img.previewUrl}" alt="preview">
      <button type="button" class="thumb-remove" data-rm-img="${target}:${idx}">×</button>
    </div>
  `).join('');
}

async function handleCreateTicket(ev) {
  ev.preventDefault();
  const isGuest = !STATE.user;
  const reporterName = $('fReporterName').value.trim();
  if (isGuest && !reporterName) {
    showToast('กรุณาระบุชื่อ-นามสกุลผู้แจ้ง', 'error');
    $('fReporterName').focus();
    return;
  }
  const payload = {
    reporter_name: reporterName,
    category_id: $('fCategory').value,
    priority: $('fPriority').value,
    department: $('fDepartment').value,
    contact_phone: $('fContactPhone').value.trim(),
    location: $('fLocation').value.trim(),
    asset_id: $('fAssetId').value.trim(),
    description: $('fDescription').value.trim(),
    images: STATE.createImages
  };
  const created = await runWithLoading(() => createTicket(payload, STATE.user), 'กำลังส่งใบแจ้งซ่อม...');
  showToast(`สร้างใบแจ้งซ่อม ${created.ticket_id} เรียบร้อยแล้ว`, 'success');
  $('createTicketForm').reset();
  clearQrPrefill();
  STATE.createImages = [];
  renderThumbnails('create');

  if (isGuest) {
    $('guestSuccessTicketId').textContent = created.ticket_id;
    $('guestSuccessMeta').innerHTML = `
      <div>ผู้แจ้ง: <b>${esc(created.reporter_name)}</b> • แผนก: ${esc(created.department || '-')}</div>
      <div>หมวดหมู่: <b>${esc(created.issue_category || '-')}</b> • ระดับความสำคัญ: <span class="badge pr-${esc(created.priority)}">${esc(priorityLabel(created.priority))}</span></div>
      <div>สถานที่: ${esc(created.location || '-')} • สถานะ: <span class="badge ${statusClass(created.status)}">${esc(statusLabel(created.status))}</span></div>
      <div>กำหนดเสร็จตาม SLA (24/7): <b>${esc(formatBangkokDateTime(created.sla_due_at))}</b></div>
    `;
    $('createTicketForm').classList.add('hidden');
    $('guestSuccessBox').classList.remove('hidden');
    return;
  }

  $('fContactPhone').value = STATE.user.phone || '';
  switchTab('tickets');
}

/* ================= TICKET DETAIL MODAL ================= */
async function openTicketDetail(ticketId) {
  STATE.resolveImages = [];
  STATE.ratingValue = 5;
  const detail = await runWithLoading(() => getTicketDetail(ticketId, STATE.user, STATE.bootstrap.cfg), 'กำลังโหลดรายละเอียดใบงาน...');
  renderTicketModal(detail);
  $('ticketModal').classList.remove('hidden');
  loadPrivateGalleries(detail.ticket);
}

const ACTION_TYPE_LABELS = {
  Created: 'สร้างใบงาน',
  'Status Update': 'อัปเดตสถานะ',
  Reassigned: 'มอบหมาย/ปรับความสำคัญ',
  Reopened: 'เปิดงานใหม่',
  Closed: 'ปิดงาน'
};

function renderTicketModal(detail) {
  const t = detail.ticket;
  STATE.currentTicket = t;
  const u = STATE.user;
  const isAdmin = u.role === 'Admin';
  const isTech = u.role === 'Technician';
  const isReporter = t.reporter_id === u.user_id;

  $('mdTicketId').textContent = t.ticket_id;
  $('mdStatusBadge').textContent = statusLabel(t.status);
  $('mdStatusBadge').className = `badge ${statusClass(t.status)}`;
  $('mdSlaBadge').textContent = t.sla?.label || '-';
  $('mdSlaBadge').className = `badge sla-${t.sla?.state || 'NA'}`;

  // Section 2: Workflow Actions
  let quickBtns = '';
  if ((isTech || isAdmin) && ['New', 'Pending', 'Reopened'].includes(t.status)) {
    quickBtns += `<button class="btn btn-primary btn-sm" data-quick-status="In Progress" data-tid="${esc(t.ticket_id)}">กดรับงาน / ดำเนินการต่อ</button>`;
  }
  const canCancel = (t.status === 'New' && (isReporter || isAdmin)) || (isAdmin && ['In Progress', 'Pending'].includes(t.status));
  if (canCancel && t.status !== 'In Progress') {
    quickBtns += `<button class="btn btn-danger-outline btn-sm" id="btnSubmitCancel" data-tid="${esc(t.ticket_id)}">ยกเลิกใบแจ้งซ่อม</button>`;
  }

  let actionsInner = quickBtns ? `<div class="tm-action-row">${quickBtns}</div>` : '';

  if ((isTech || isAdmin) && t.status === 'In Progress') {
    actionsInner += `
      <div class="form-group" style="margin-bottom:10px;">
        <label for="actNotes">เหตุผลพักงาน หรือสรุปการแก้ไขเมื่อซ่อมเสร็จ</label>
        <textarea id="actNotes" placeholder="กรอกรายละเอียดการแก้ไข หรือเหตุผลที่รออะไหล่/รอข้อมูล..."></textarea>
      </div>
      <div class="form-group" style="margin-bottom:12px;">
        <label for="fAfterImages">รูปภาพหลักฐานหลังซ่อมเสร็จ (บังคับอย่างน้อย 1 รูปเมื่อกดซ่อมเสร็จ)</label>
        <input type="file" id="fAfterImages" accept="image/jpeg,image/png,image/webp" multiple>
        <div id="resolveThumbGrid" class="thumb-grid"></div>
      </div>
      <div class="tm-action-row">
        <button class="btn btn-warning btn-sm" id="btnSubmitPending" data-tid="${esc(t.ticket_id)}">พักงานชั่วคราว</button>
        <button class="btn btn-success btn-sm" id="btnSubmitResolve" data-tid="${esc(t.ticket_id)}">ซ่อมเสร็จสิ้น (รอตรวจรับ)</button>
        ${canCancel ? `<button class="btn btn-danger-outline btn-sm" id="btnSubmitCancel" data-tid="${esc(t.ticket_id)}">ยกเลิกใบแจ้งซ่อม</button>` : ''}
      </div>`;
  }

  if ((isReporter || isAdmin) && t.status === 'Resolved') {
    actionsInner += `
      <div style="margin-top:${actionsInner ? '10px' : '0'};padding:12px;border:1px solid #bbf7d0;border-radius:8px;background:var(--success-soft);">
        <div style="font-weight:600;color:var(--success);margin-bottom:6px;">ตรวจรับงานซ่อมและประเมินความพึงพอใจ</div>
        <div class="stars" id="ratingStars">${[1, 2, 3, 4, 5].map((n) => `<span class="star on" data-star="${n}">★</span>`).join('')}</div>
        <div class="form-group" style="margin:8px 0 10px;">
          <input type="text" id="closeFeedback" placeholder="ข้อเสนอแนะเพิ่มเติม (หรือระบุเหตุผลหากต้องการเปิดงานใหม่)">
        </div>
        <div class="tm-action-row">
          <button class="btn btn-success btn-sm" id="btnSubmitClose" data-tid="${esc(t.ticket_id)}">ยืนยันปิดงาน</button>
          <button class="btn btn-danger btn-sm" id="btnSubmitReopen" data-tid="${esc(t.ticket_id)}">อาการเดิมยังไม่หาย (เปิดใหม่)</button>
        </div>
      </div>`;
  }

  const actionsSectionHtml = actionsInner ? `
    <section class="tm-section tm-section-action">
      <div class="tm-section-head">
        <h4 class="tm-section-title"><span class="tm-section-dot"></span>การดำเนินการใบงาน</h4>
      </div>
      <div class="tm-section-body">${actionsInner}</div>
    </section>` : '';

  // Section 3: Admin Reassignment
  let adminSectionHtml = '';
  if (isAdmin && !['Closed', 'Cancelled'].includes(t.status)) {
    const techOpts = (STATE.bootstrap.technicians || []).map((tech) => `<option value="${esc(tech.user_id)}"${tech.user_id === t.assigned_tech_id ? ' selected' : ''}>${esc(tech.full_name)}</option>`).join('');
    adminSectionHtml = `
      <section class="tm-section tm-section-admin">
        <div class="tm-section-head">
          <h4 class="tm-section-title"><span class="tm-section-dot"></span>การมอบหมายงานและปรับระดับความสำคัญ (Admin)</h4>
        </div>
        <div class="tm-section-body">
          <div class="tm-admin-grid">
            <div class="form-group">
              <label for="admReassignTech">โอนงานให้ช่าง</label>
              <select id="admReassignTech">${techOpts}</select>
            </div>
            <div class="form-group">
              <label for="admReassignPrio">ปรับระดับความสำคัญ</label>
              <select id="admReassignPrio">${['Low', 'Medium', 'High', 'Critical'].map((p) => `<option value="${p}"${p === t.priority ? ' selected' : ''}>${esc(priorityLabel(p))}</option>`).join('')}</select>
            </div>
            <button class="btn btn-primary btn-sm" id="btnSubmitReassign" data-tid="${esc(t.ticket_id)}">บันทึกการมอบหมาย</button>
          </div>
        </div>
      </section>`;
  }

  // Section 3b: Admin Permanent Delete (Closed / Cancelled only)
  let adminDeleteSectionHtml = '';
  if (isAdmin && ['Closed', 'Cancelled'].includes(t.status)) {
    const imgCount = (t.image_paths?.length || 0) + (t.completion_paths?.length || 0);
    adminDeleteSectionHtml = `
      <section class="tm-section tm-section-danger">
        <div class="tm-section-head">
          <h4 class="tm-section-title"><span class="tm-section-dot"></span>จัดการข้อมูลใบงาน (Admin)</h4>
        </div>
        <div class="tm-section-body">
          <p style="margin:0 0 10px;font-size:12.5px;color:var(--ink-muted);">
            ลบใบแจ้งซ่อมนี้ถาวรได้เฉพาะสถานะ <b>ปิดงานแล้ว</b> หรือ <b>ยกเลิก</b> โดยระบบจะลบประวัติการดำเนินการ ข้อความโต้ตอบ${imgCount > 0 ? ` และรูปภาพประกอบ (${imgCount} รูป)` : ''} ออกทั้งหมดและไม่สามารถกู้คืนได้
          </p>
          <button type="button" class="btn btn-danger btn-sm" id="btnRequestDeleteTicket" data-tid="${esc(t.ticket_id)}">ลบใบแจ้งซ่อมนี้ถาวร</button>
        </div>
      </section>`;
  }

  // Section 4: Comments
  const comments = detail.comments || [];
  const commentsHtml = comments.map((c) => `
    <div class="comment-item${c.is_internal ? ' internal' : ''}">
      <div class="comment-head">
        <span><b>${esc(c.author_name)}</b> (${esc(c.author_role)})${c.is_internal ? ' — <i>บันทึกภายในทีมช่าง</i>' : ''}</span>
        <span>${esc(formatBangkokDateTime(c.created_at))}</span>
      </div>
      <div>${esc(c.message)}</div>
    </div>
  `).join('') || '<div class="tm-empty">ยังไม่มีข้อความโต้ตอบในใบงานนี้</div>';

  // Section 5: Audit Log Timeline
  const logs = detail.logs || [];
  const logsHtml = logs.length > 0
    ? `<div class="tm-timeline">${logs.map((l) => `
        <div class="tm-timeline-item">
          <div class="tm-timeline-head">
            <span>
              <b>${esc(ACTION_TYPE_LABELS[l.action_type] || l.action_type)}</b>
              ${l.new_status ? ` <span class="badge ${statusClass(l.new_status)}" style="margin-left:4px;">${esc(l.old_status ? `${statusLabel(l.old_status)} → ` : '')}${esc(statusLabel(l.new_status))}</span>` : ''}
            </span>
            <span class="tm-timeline-time">${esc(formatBangkokDateTime(l.timestamp))}</span>
          </div>
          <div style="font-size:12px;color:var(--ink-soft);">โดย: <b style="color:var(--ink);">${esc(l.action_by_name)}</b></div>
          ${l.remark ? `<div class="tm-timeline-remark">${esc(l.remark)}</div>` : ''}
        </div>
      `).join('')}</div>`
    : '<div class="tm-empty">ยังไม่มีประวัติการดำเนินการ</div>';

  $('ticketModalBody').innerHTML = `
    <!-- 1. Ticket Information -->
    <section class="tm-section">
      <div class="tm-section-head">
        <h4 class="tm-section-title"><span class="tm-section-dot"></span>ข้อมูลใบแจ้งซ่อม</h4>
        <span class="badge pr-${esc(t.priority)}">${esc(priorityLabel(t.priority))}</span>
      </div>
      <div class="tm-section-body">
        <div class="detail-grid">
          <div class="tm-info-item"><div class="detail-label">ผู้แจ้งซ่อม</div><div class="detail-val">${esc(t.reporter_name)} (${esc(t.department || '-')})</div></div>
          <div class="tm-info-item"><div class="detail-label">เบอร์ติดต่อกลับ</div><div class="detail-val">${esc(t.contact_phone || '-')}</div></div>
          <div class="tm-info-item"><div class="detail-label">หมวดหมู่งานซ่อม</div><div class="detail-val">${esc(t.issue_category)}</div></div>
          <div class="tm-info-item"><div class="detail-label">สถานที่ / รหัสครุภัณฑ์</div><div class="detail-val">${esc(t.location || '-')}${t.asset_id ? ` (${esc(t.asset_id)})` : ''}</div></div>
          <div class="tm-info-item"><div class="detail-label">ช่างผู้รับผิดชอบ</div><div class="detail-val">${esc(t.assigned_tech_name)}</div></div>
          <div class="tm-info-item"><div class="detail-label">กำหนดเสร็จตาม SLA (24/7)</div><div class="detail-val">${esc(formatBangkokDateTime(t.sla_due_at))}</div></div>
        </div>
        <div class="tm-desc-box">
          <div class="detail-label">รายละเอียดปัญหา / อาการที่พบ</div>
          <div style="font-size:13.5px;color:var(--ink);">${esc(t.description)}</div>
        </div>
        ${t.resolution_notes ? `<div class="tm-resolve-box"><div class="detail-label" style="color:var(--success);">สรุปผลการซ่อม</div><div>${esc(t.resolution_notes)}</div></div>` : ''}
        ${t.rating ? `<div class="tm-rating-box">คะแนนประเมินความพึงพอใจ: <b style="color:#d97706;">${'★'.repeat(Number(t.rating))} (${t.rating}/5)</b>${t.feedback ? ` — ${esc(t.feedback)}` : ''}</div>` : ''}
        <div id="beforeGalleryWrap"></div>
        <div id="afterGalleryWrap"></div>
      </div>
    </section>

    <!-- 2. Workflow Actions -->
    ${actionsSectionHtml}

    <!-- 3. Admin Assignment -->
    ${adminSectionHtml}

    <!-- 4. Comments -->
    <section class="tm-section">
      <div class="tm-section-head">
        <h4 class="tm-section-title"><span class="tm-section-dot"></span>ข้อความโต้ตอบในใบงาน</h4>
        <span class="tm-section-count">${comments.length} ข้อความ</span>
      </div>
      <div class="tm-section-body">
        ${commentsHtml}
        <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:8px;">
          <textarea id="newCommentText" style="min-height:66px;" placeholder="พิมพ์ข้อความสอบถามหรือแจ้งอัปเดต..."></textarea>
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            ${(isTech || isAdmin) ? '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" id="newCommentInternal"> บันทึกภายในทีมช่างเท่านั้น</label>' : '<span></span>'}
            <button class="btn btn-primary btn-sm" id="btnSubmitComment" data-tid="${esc(t.ticket_id)}">ส่งข้อความ</button>
          </div>
        </div>
      </div>
    </section>

    <!-- 5. Audit Log Timeline -->
    <section class="tm-section">
      <div class="tm-section-head">
        <h4 class="tm-section-title"><span class="tm-section-dot"></span>ประวัติการดำเนินการ</h4>
        <span class="tm-section-count">${logs.length} รายการ</span>
      </div>
      <div class="tm-section-body">
        ${logsHtml}
      </div>
    </section>

    <!-- 6. Admin Danger Zone (Closed / Cancelled only) -->
    ${adminDeleteSectionHtml}
  `;

  const afterInput = $('fAfterImages');
  if (afterInput) afterInput.addEventListener('change', (e) => handleImageSelection(e.target, 'resolve'));
}

async function loadPrivateGalleries(ticket) {
  const renderGal = async (wrapId, title, paths) => {
    const wrap = $(wrapId);
    if (!wrap || !paths || paths.length === 0) return;
    wrap.innerHTML = `<div style="margin-bottom:10px;"><div class="detail-label" style="margin-bottom:4px;">${title} (${paths.length} รูป)</div><div class="thumb-grid" id="${wrapId}_grid"></div></div>`;
    const grid = $(`${wrapId}_grid`);
    for (const p of paths) {
      const box = document.createElement('div');
      box.className = 'thumb-item';
      box.innerHTML = '<div style="font-size:10px;padding:8px;color:var(--ink-soft);">กำลังโหลด...</div>';
      grid.appendChild(box);
      try {
        const url = await getSignedImageUrl(p);
        box.innerHTML = `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="${esc(title)}"></a>`;
      } catch {
        box.innerHTML = '<div style="font-size:10px;padding:8px;color:var(--danger);">โหลดไม่สำเร็จ</div>';
      }
    }
  };
  await Promise.all([
    renderGal('beforeGalleryWrap', 'รูปภาพก่อนซ่อม', ticket.image_paths),
    renderGal('afterGalleryWrap', 'รูปภาพหลักฐานหลังซ่อม', ticket.completion_paths)
  ]);
}

/* ================= DASHBOARD ================= */
async function loadDashboard() {
  const s = await runWithLoading(() => getDashboardStats(STATE.bootstrap.cfg), 'กำลังโหลดแดชบอร์ด KPI...');
  const card = (l, v, sub, color) => `<div class="kpi-card"><div class="kpi-label">${l}</div><div class="kpi-value"${color ? ` style="color:${color}"` : ''}>${v}</div><div class="kpi-sub">${sub}</div></div>`;
  $('kpiGrid').innerHTML = [
    card('ใบงานทั้งหมด', s.total, 'รายการสะสม'),
    card('กำลังเปิดอยู่', s.openCount, 'ใหม่ / กำลังซ่อม / พักงาน'),
    card('เกินกำหนด SLA', s.overdueCount, 'ต้องเร่งติดตาม', s.overdueCount > 0 ? 'var(--danger)' : ''),
    card('% SLA Compliance', `${s.slaCompliancePct}%`, 'ปิดงานตามกำหนด'),
    card('MTTA เฉลี่ย', `${s.avgMttaMinutes} นาที`, 'เวลารับงานเฉลี่ย'),
    card('MTTR เฉลี่ย', `${s.avgMttrHours} ชม.`, 'เวลาซ่อมเสร็จเฉลี่ย'),
    card('ความพึงพอใจ (CSAT)', `${s.avgCsat} / 5`, `จาก ${s.ratingCount} รีวิว`)
  ].join('');

  const cats = Object.keys(s.byCategory || {});
  $('dashByCategory').innerHTML = cats.length === 0
    ? '<div style="color:var(--ink-soft);">ยังไม่มีข้อมูล</div>'
    : cats.map((c) => {
        const pct = s.total > 0 ? Math.round((s.byCategory[c] / s.total) * 100) : 0;
        return `<div style="margin-bottom:10px;"><div style="display:flex;justify-content:space-between;font-size:13px;"><span>${esc(c)}</span><b>${s.byCategory[c]} (${pct}%)</b></div><div style="height:8px;background:var(--border);border-radius:999px;margin-top:4px;overflow:hidden;"><div style="height:100%;width:${pct}%;background:var(--primary);"></div></div></div>`;
      }).join('');

  const techs = Object.keys(s.techWorkload || {});
  $('dashWorkload').innerHTML = `<table class="data-table"><thead><tr><th>ช่างผู้รับผิดชอบ</th><th>งานค้าง</th><th>ปิดงานแล้ว</th></tr></thead><tbody>${
    techs.map((n) => `<tr><td>${esc(n)}</td><td><b>${s.techWorkload[n].open}</b></td><td>${s.techWorkload[n].closed}</td></tr>`).join('') || '<tr><td colspan="3" style="color:var(--ink-soft);">ยังไม่มีข้อมูล</td></tr>'
  }</tbody></table>`;
}

/* ================= MONTHLY SUMMARY REPORT ================= */
const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
];

function getBangkokNowParts() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit'
  }).formatToParts(new Date());
  const y = Number(parts.find((p) => p.type === 'year')?.value || new Date().getFullYear());
  const m = Number(parts.find((p) => p.type === 'month')?.value || (new Date().getMonth() + 1));
  return { year: y, month: m };
}

function initMonthlyReportSelectors() {
  if (STATE.reportSelectorsReady) return;
  const { year, month } = getBangkokNowParts();
  $('reportMonthSelect').innerHTML = THAI_MONTHS.map((name, idx) => `<option value="${idx + 1}"${idx + 1 === month ? ' selected' : ''}>${name}</option>`).join('');
  const years = [];
  for (let y = year + 1; y >= year - 4; y--) years.push(y);
  $('reportYearSelect').innerHTML = years.map((y) => `<option value="${y}"${y === year ? ' selected' : ''}>พ.ศ. ${y + 543} (${y})</option>`).join('');
  STATE.reportSelectorsReady = true;
}

function stepReportMonth(delta) {
  initMonthlyReportSelectors();
  let y = Number($('reportYearSelect').value);
  let m = Number($('reportMonthSelect').value) + delta;
  if (m < 1) { m = 12; y -= 1; }
  if (m > 12) { m = 1; y += 1; }
  const yearSel = $('reportYearSelect');
  if (!Array.from(yearSel.options).some((o) => Number(o.value) === y)) {
    const opt = document.createElement('option');
    opt.value = String(y);
    opt.textContent = `พ.ศ. ${y + 543} (${y})`;
    yearSel.appendChild(opt);
  }
  yearSel.value = String(y);
  $('reportMonthSelect').value = String(m);
  loadMonthlyReport();
}

async function loadMonthlyReport() {
  initMonthlyReportSelectors();
  const y = Number($('reportYearSelect').value);
  const m = Number($('reportMonthSelect').value);
  const report = await runWithLoading(
    () => getMonthlyReport(y, m, STATE.bootstrap.cfg),
    `กำลังสร้างรายงานประจำเดือน ${THAI_MONTHS[m - 1]} ${y + 543}...`
  );
  STATE.lastMonthlyReport = report;
  renderMonthlyReport(report);
}

function renderReportProgressRows(items, total) {
  if (!items.length) return '<div class="tm-empty">ไม่มีข้อมูลในเดือนที่เลือก</div>';
  return items.map((it) => {
    const pct = total > 0 ? Math.round((it.count / total) * 100) : 0;
    return `
      <div class="report-bar-row">
        <div class="report-bar-top">
          <span>${it.labelHtml}</span>
          <span><b>${it.count}</b> <span style="color:var(--ink-soft);">(${pct}%)${it.extra ? ` • ${it.extra}` : ''}</span></span>
        </div>
        <div class="report-bar-track">
          <div class="report-bar-fill" style="width:${pct}%;background:${it.color};"></div>
        </div>
      </div>`;
  }).join('');
}

function renderMonthlyReport(r) {
  const periodThai = `${THAI_MONTHS[r.month - 1]} พ.ศ. ${r.year + 543}`;
  const appName = STATE.bootstrap?.appName || 'ระบบแจ้งซ่อม-ทันที';
  $('reportPeriodLabel').textContent = `สรุปผลการดำเนินงานประจำเดือน ${periodThai}`;
  $('reportPrintTitle').textContent = `${appName} — รายงานสรุปประจำเดือน ${periodThai}`;
  $('reportPrintMeta').textContent = `พิมพ์เมื่อ: ${formatBangkokDateTime(new Date().toISOString())} • ผู้จัดทำ: ${STATE.user?.full_name || '-'}`;
  $('reportTotalBadge').textContent = `${r.total} รายการ`;
  $('reportListCount').textContent = `${r.tickets.length} รายการ`;

  // 1. Monthly KPI cards
  const card = (l, v, sub, color) => `<div class="kpi-card"><div class="kpi-label">${l}</div><div class="kpi-value"${color ? ` style="color:${color}"` : ''}>${v}</div><div class="kpi-sub">${sub}</div></div>`;
  $('reportKpiGrid').innerHTML = [
    card('ใบแจ้งซ่อมทั้งหมด', r.total, `ประจำเดือน ${THAI_MONTHS[r.month - 1]}`),
    card('ซ่อมเสร็จ / ปิดงาน', r.completedCount, `อัตราสำเร็จ ${r.completionRatePct}%`, 'var(--success)'),
    card('กำลังดำเนินการ / ค้าง', r.openCount, `เกินกำหนด SLA ${r.overdueCount} รายการ`, r.overdueCount > 0 ? 'var(--danger)' : ''),
    card('ยกเลิกใบงาน', r.cancelledCount, 'รายการที่ถูกยกเลิก'),
    card('% ผ่านเกณฑ์ SLA', `${r.slaCompliancePct}%`, `ผ่าน ${r.slaMet} / เกิน ${r.slaBreached}`, r.slaCompliancePct < 80 ? 'var(--danger)' : 'var(--primary)'),
    card('MTTA เฉลี่ย', `${r.avgMttaMinutes} นาที`, 'เวลารับงานเฉลี่ย'),
    card('MTTR เฉลี่ย', `${r.avgMttrHours} ชม.`, 'เวลาซ่อมเสร็จเฉลี่ย'),
    card('ความพึงพอใจ (CSAT)', r.ratingCount > 0 ? `${r.avgCsat} / 5` : '-', r.ratingCount > 0 ? `จาก ${r.ratingCount} รีวิว` : 'ยังไม่มีคะแนนประเมิน', '#d97706')
  ].join('');

  // 2. Status breakdown
  const statusPalette = {
    New: '#2563eb',
    'In Progress': '#0284c7',
    Pending: '#d97706',
    Resolved: '#16a34a',
    Reopened: '#dc2626',
    Closed: '#475569',
    Cancelled: '#94a3b8'
  };
  const statusItems = Object.keys(statusPalette)
    .map((k) => ({
      labelHtml: `<span class="badge ${statusClass(k)}">${esc(statusLabel(k))}</span>`,
      count: r.byStatus[k] || 0,
      color: statusPalette[k]
    }))
    .filter((x) => x.count > 0);
  $('reportByStatus').innerHTML = renderReportProgressRows(statusItems, r.total);

  // 3. Priority breakdown
  const prioPalette = {
    Critical: '#dc2626',
    High: '#ea580c',
    Medium: '#0284c7',
    Low: '#16a34a'
  };
  const prioItems = ['Critical', 'High', 'Medium', 'Low']
    .map((p) => ({
      labelHtml: `<span class="badge pr-${p}">${esc(priorityLabel(p))}</span>`,
      count: r.byPriority[p] || 0,
      color: prioPalette[p]
    }))
    .filter((x) => x.count > 0);
  $('reportByPriority').innerHTML = renderReportProgressRows(prioItems, r.total);

  // 4. Category breakdown
  const catItems = Object.entries(r.byCategory || {})
    .sort((a, b) => b[1].total - a[1].total)
    .map(([name, st]) => ({
      labelHtml: esc(name),
      count: st.total,
      color: '#1e3a8a',
      extra: st.slaEligible > 0 ? `SLA ${Math.round((st.slaMet / st.slaEligible) * 100)}%` : ''
    }));
  $('reportByCategory').innerHTML = renderReportProgressRows(catItems, r.total);

  // 5. Department breakdown
  const deptItems = Object.entries(r.byDepartment || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, count]) => ({
      labelHtml: esc(name),
      count,
      color: '#f97316'
    }));
  $('reportByDepartment').innerHTML = renderReportProgressRows(deptItems, r.total);

  // 6. Technician performance table
  $('reportTechTable').innerHTML = r.techPerformance.length === 0
    ? '<div class="tm-empty">ยังไม่มีข้อมูลการมอบหมายช่างในเดือนที่เลือก</div>'
    : `<table class="data-table">
        <thead>
          <tr>
            <th>ช่างผู้รับผิดชอบ</th>
            <th>งานทั้งหมด</th>
            <th>เสร็จ/ปิดงาน</th>
            <th>งานค้าง</th>
            <th>ผ่าน SLA</th>
            <th>MTTR เฉลี่ย</th>
            <th>CSAT</th>
          </tr>
        </thead>
        <tbody>
          ${r.techPerformance.map((tp) => `
            <tr>
              <td><b>${esc(tp.name)}</b></td>
              <td>${tp.total}</td>
              <td style="color:var(--success);font-weight:600;">${tp.completed}</td>
              <td>${tp.open}</td>
              <td>${tp.slaPct !== null ? `${tp.slaPct}%` : '-'}</td>
              <td>${tp.avgMttrHours !== null ? `${tp.avgMttrHours} ชม.` : '-'}</td>
              <td>${tp.avgCsat !== null ? `★ ${tp.avgCsat} (${tp.ratingCount})` : '-'}</td>
            </tr>`).join('')}
        </tbody>
      </table>`;

  // 7. Monthly ticket details table
  $('reportTicketTable').innerHTML = r.tickets.length === 0
    ? '<div class="tm-empty">ไม่พบรายการใบแจ้งซ่อมในเดือนที่เลือก</div>'
    : `<table class="data-table">
        <thead>
          <tr>
            <th>เลขที่ใบงาน</th>
            <th>วันที่แจ้ง</th>
            <th>ผู้แจ้ง / แผนก</th>
            <th>หมวดหมู่ / สถานที่</th>
            <th>ความสำคัญ</th>
            <th>สถานะ</th>
            <th>ช่างผู้รับผิดชอบ</th>
            <th>SLA</th>
          </tr>
        </thead>
        <tbody>
          ${r.tickets.map((t) => `
            <tr class="report-row-clickable" data-open-ticket="${esc(t.ticket_id)}">
              <td><b style="color:var(--primary);">${esc(t.ticket_id)}</b></td>
              <td style="white-space:nowrap;">${esc(formatBangkokDateTime(t.date_time))}</td>
              <td>${esc(t.reporter_name)}<div style="font-size:11.5px;color:var(--ink-soft);">${esc(t.department || '-')}</div></td>
              <td>${esc(t.issue_category)}<div style="font-size:11.5px;color:var(--ink-soft);">${esc(t.location || '-')}</div></td>
              <td><span class="badge pr-${esc(t.priority)}">${esc(priorityLabel(t.priority))}</span></td>
              <td><span class="badge ${statusClass(t.status)}">${esc(statusLabel(t.status))}</span></td>
              <td>${esc(t.assigned_tech_name)}</td>
              <td><span class="badge sla-${esc(t.sla?.state || 'NA')}">${esc(t.sla?.label || '-')}</span></td>
            </tr>`).join('')}
        </tbody>
      </table>`;
}

function csvCell(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  return `"${s.replace(/"/g, '""')}"`;
}

function exportMonthlyReportCsv() {
  const r = STATE.lastMonthlyReport;
  if (!r || r.tickets.length === 0) {
    showToast('ไม่มีรายการใบแจ้งซ่อมให้ส่งออกในเดือนนี้', 'error');
    return;
  }
  const headers = [
    'เลขที่ใบงาน', 'วันที่แจ้ง', 'ผู้แจ้งซ่อม', 'แผนก', 'เบอร์ติดต่อ',
    'สถานที่', 'รหัสครุภัณฑ์', 'หมวดหมู่', 'รายละเอียดปัญหา',
    'ระดับความสำคัญ', 'สถานะ', 'ช่างผู้รับผิดชอบ', 'ผล SLA',
    'กำหนดเสร็จ SLA', 'วันที่ซ่อมเสร็จ', 'วันที่ปิดงาน', 'คะแนนประเมิน', 'สรุปผลการซ่อม'
  ];
  const rows = r.tickets.map((t) => [
    t.ticket_id,
    formatBangkokDateTime(t.date_time),
    t.reporter_name,
    t.department,
    t.contact_phone,
    t.location,
    t.asset_id,
    t.issue_category,
    t.description,
    priorityLabel(t.priority),
    statusLabel(t.status),
    t.assigned_tech_name,
    t.sla?.label || '-',
    formatBangkokDateTime(t.sla_due_at),
    t.completed_at ? formatBangkokDateTime(t.completed_at) : '',
    t.closed_at ? formatBangkokDateTime(t.closed_at) : '',
    t.rating || '',
    t.resolution_notes || ''
  ].map(csvCell).join(','));

  const csvContent = '\uFEFF' + [headers.map(csvCell).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Helpdesk_Report_${r.year}-${String(r.month).padStart(2, '0')}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`ส่งออกไฟล์รายงาน CSV เดือน ${THAI_MONTHS[r.month - 1]} ${r.year + 543} แล้ว`, 'success');
}

function printMonthlyReport() {
  document.body.classList.add('printing-report');
  const cleanup = () => document.body.classList.remove('printing-report');
  window.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1200);
  }, 120);
}

/* ================= QR CODE STUDIO ================= */
function initQrStudioView() {
  renderSingleQrPoster();
  if ($('qrBatchGrid').children.length === 0) generateAllLocationQrs();
}

function getSelectedQrOptions() {
  const location = $('qrLocationInput').value.trim();
  const catId = $('qrCategorySelect').value || '';
  const assetId = $('qrAssetInput').value.trim();
  const headerLabel = $('qrHeaderLabel').value.trim();
  const catObj = (STATE.bootstrap?.categories || []).find((c) => c.category_id === catId);
  return {
    appName: STATE.bootstrap?.appName || 'ระบบแจ้งซ่อม-ทันที',
    headerLabel: headerLabel || 'สแกน QR Code เพื่อแจ้งซ่อมประจำจุด',
    location: location || 'กรุณาระบุชื่อสถานที่',
    categoryName: catObj?.category_name || '',
    assetId,
    url: buildLocationQrUrl($('qrBaseUrl').value, location, catId, assetId)
  };
}

function renderSingleQrPoster() {
  const opts = getSelectedQrOptions();
  if (!opts.url) {
    $('singleQrUrlText').textContent = 'กรุณากรอก URL หลักของเว็บแอปก่อนสร้าง QR Code';
    return;
  }
  drawQrPosterToCanvas($('singleQrCanvas'), opts);
  $('singleQrUrlText').textContent = opts.url;
}

function triggerPngDownload(canvas, filename) {
  const a = document.createElement('a');
  a.download = filename;
  a.href = canvas.toDataURL('image/png');
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function generateAllLocationQrs() {
  const grid = $('qrBatchGrid');
  const locations = STATE.bootstrap?.locations || [];
  const base = $('qrBaseUrl').value.trim();
  if (!base || locations.length === 0) {
    grid.innerHTML = '<div style="color:var(--ink-soft);">กรุณากรอก URL หลักและมีรายชื่อสถานที่ใน system_config.LOCATIONS</div>';
    return;
  }

  const appName = STATE.bootstrap?.appName || 'ระบบแจ้งซ่อม-ทันที';
  const headerLabel = $('qrHeaderLabel').value.trim() || 'สแกน QR Code เพื่อแจ้งซ่อมประจำจุด';
  grid.innerHTML = '';

  locations.forEach((loc, idx) => {
    const url = buildLocationQrUrl(base, loc, '', '');
    const card = document.createElement('div');
    card.className = 'qr-batch-card';
    const cv = document.createElement('canvas');
    cv.id = `batchQrCanvas_${idx}`;
    drawQrPosterToCanvas(cv, { appName, headerLabel, location: loc, url });

    const title = document.createElement('div');
    title.className = 'qr-batch-title';
    title.textContent = loc;

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;justify-content:center;';
    const btnPng = document.createElement('button');
    btnPng.type = 'button';
    btnPng.className = 'btn btn-primary btn-sm';
    btnPng.textContent = 'PNG';
    btnPng.onclick = () => { triggerPngDownload(cv, `QR_${sanitizeFileName(loc)}.png`); showToast(`ดาวน์โหลดป้าย "${loc}" แล้ว`, 'success'); };

    const btnCopy = document.createElement('button');
    btnCopy.type = 'button';
    btnCopy.className = 'btn btn-secondary btn-sm';
    btnCopy.textContent = 'คัดลอกลิงก์';
    btnCopy.onclick = () => navigator.clipboard.writeText(url).then(() => showToast('คัดลอกลิงก์แล้ว', 'success'));

    actions.append(btnPng, btnCopy);
    card.append(cv, title, actions);
    grid.appendChild(card);
  });
}

/* ================= ADMIN CONSOLE ================= */
async function loadAdminData() {
  const data = await runWithLoading(() => getAdminAllData(), 'กำลังโหลดข้อมูลผู้ดูแลระบบ...');
  STATE.adminData = data;
  renderAdminUsers(data.users);
  renderAdminCategories(data.categories);
  renderAdminConfigs(data.configs);
  renderAdminErrors(data.errorLogs);
}

function populateAdminTechSelects() {
  const techs = (STATE.adminData.users || []).filter((u) => (u.role === 'Technician' || u.role === 'Admin') && u.status === 'Active');
  const opts = '<option value="">-- ไม่ระบุ --</option>' +
    techs.map((t) => `<option value="${esc(t.user_id)}">${esc(t.user_id)} — ${esc(t.full_name)}</option>`).join('');
  $('admDefTech').innerHTML = opts;
  $('admBakTech').innerHTML = opts;
}

function openAdminUserModal(user = null) {
  const isEdit = Boolean(user);
  $('admUserModalTitle').textContent = isEdit ? `แก้ไขข้อมูลผู้ใช้งาน (${user.user_id})` : 'เพิ่มผู้ใช้งานใหม่';
  $('admUserId').value = user?.user_id || '';
  $('admUserEmail').value = user?.email || '';
  $('admUserName').value = user?.full_name || '';
  $('admUserRole').value = user?.role || 'User';
  $('admUserStatus').value = user?.status || 'Active';
  $('admUserDept').value = user?.department || '';
  $('admUserPhone').value = user?.phone || '';
  $('admUserLineId').value = user?.line_user_id || '';
  $('admUserTgId').value = user?.telegram_chat_id || '';
  $('adminUserModal').classList.remove('hidden');
  setTimeout(() => $('admUserEmail').focus(), 60);
}

function openAdminCategoryModal(cat = null) {
  const isEdit = Boolean(cat);
  populateAdminTechSelects();
  $('admCatModalTitle').textContent = isEdit ? `แก้ไขหมวดหมู่ (${cat.category_id})` : 'เพิ่มหมวดหมู่งานซ่อมใหม่';
  $('admCatId').value = cat?.category_id || '';
  $('admCatId').readOnly = isEdit;
  $('admCatId').style.background = isEdit ? 'var(--surface-subtle)' : '';
  $('admCatName').value = cat?.category_name || '';
  $('admSlaCrit').value = cat?.sla_critical_hrs ?? 2;
  $('admSlaHigh').value = cat?.sla_high_hrs ?? 4;
  $('admSlaMed').value = cat?.sla_medium_hrs ?? 12;
  $('admSlaLow').value = cat?.sla_low_hrs ?? 24;
  $('admDefTech').value = cat?.default_tech_id || '';
  $('admBakTech').value = cat?.backup_tech_id || '';
  $('adminCategoryModal').classList.remove('hidden');
  setTimeout(() => (isEdit ? $('admCatName') : $('admCatId')).focus(), 60);
}

function openConfirmDeleteModal({ title, bodyHtml, confirmLabel = 'ยืนยันลบถาวร', onConfirm }) {
  $('confirmDeleteTitle').textContent = title || 'ยืนยันการลบข้อมูล';
  $('confirmDeleteBody').innerHTML = bodyHtml || '';
  $('btnConfirmDeleteSubmit').textContent = confirmLabel;
  STATE.pendingDeleteAction = onConfirm || null;
  $('confirmDeleteModal').classList.remove('hidden');
}

function openAdminConfigModal(cfg) {
  $('admCfgKey').value = cfg.config_key || '';
  $('admCfgDesc').textContent = cfg.description || '-';
  $('admCfgValue').value = cfg.config_value ?? '';
  $('adminConfigModal').classList.remove('hidden');
  setTimeout(() => $('admCfgValue').focus(), 60);
}

function renderAdminUsers(users) {
  $('adminUsersPane').innerHTML = `
    <div class="admin-pane-bar">
      <div class="admin-pane-hint">ผู้ใช้งานทั้งหมด ${users.length} บัญชี</div>
      <button type="button" class="btn btn-primary btn-sm" id="btnOpenAddUserModal">+ เพิ่มผู้ใช้งาน</button>
    </div>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>ชื่อ-นามสกุล</th><th>อีเมล</th><th>สิทธิ์</th><th>แผนก</th><th>สถานะ</th><th></th></tr></thead><tbody>
      ${users.map((u) => `<tr><td>${esc(u.user_id)}</td><td>${esc(u.full_name)}</td><td>${esc(u.email)}</td><td>${esc(u.role)}</td><td>${esc(u.department)}</td><td>${esc(u.status)}</td><td><button type="button" class="btn btn-secondary btn-sm" data-edit-user='${esc(JSON.stringify(u))}'>แก้ไข</button></td></tr>`).join('')}
    </tbody></table></div>`;
}

function renderAdminCategories(cats) {
  const usersMap = {};
  (STATE.adminData.users || []).forEach((u) => { usersMap[u.user_id] = u.full_name; });
  $('adminCategoriesPane').innerHTML = `
    <div class="admin-pane-bar">
      <div class="admin-pane-hint">หมวดหมู่งานซ่อมและเกณฑ์ SLA 24/7 (ฉุกเฉิน / เร่งด่วน / ปกติ / ไม่เร่งด่วน — หน่วยชั่วโมง)</div>
      <button type="button" class="btn btn-primary btn-sm" id="btnOpenAddCatModal">+ เพิ่มหมวดหมู่</button>
    </div>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>หมวดหมู่</th><th>SLA (ชม.)</th><th>ช่างหลัก / สำรอง</th><th></th></tr></thead><tbody>
      ${cats.map((c) => `<tr><td>${esc(c.category_id)}</td><td>${esc(c.category_name)}</td><td>${c.sla_critical_hrs}/${c.sla_high_hrs}/${c.sla_medium_hrs}/${c.sla_low_hrs}</td><td>${esc(usersMap[c.default_tech_id] || c.default_tech_id || '-')} / ${esc(usersMap[c.backup_tech_id] || c.backup_tech_id || '-')}</td><td><button type="button" class="btn btn-secondary btn-sm" data-edit-cat='${esc(JSON.stringify(c))}'>แก้ไข</button></td></tr>`).join('')}
    </tbody></table></div>`;
}

function renderAdminConfigs(configs) {
  $('adminConfigPane').innerHTML = `
    <div class="admin-pane-bar">
      <div class="admin-pane-hint">คลิก "แก้ไข" ในรายการที่ต้องการเพื่อปรับค่าตั้งค่าระบบ</div>
    </div>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Config Key</th><th>ค่าตั้งค่าปัจจุบัน</th><th>คำอธิบาย</th><th></th></tr></thead><tbody>
      ${configs.map((c) => `<tr><td><code>${esc(c.config_key)}</code></td><td style="max-width:300px;word-break:break-word;">${esc(c.config_value)}</td><td style="font-size:12px;color:var(--ink-soft);">${esc(c.description)}</td><td><button type="button" class="btn btn-secondary btn-sm" data-edit-cfg='${esc(JSON.stringify(c))}'>แก้ไข</button></td></tr>`).join('')}
    </tbody></table></div>`;
}

function renderAdminErrors(logs) {
  $('adminErrorsPane').innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>เวลา</th><th>Module</th><th>Ticket</th><th>ข้อความผิดพลาด</th><th>สถานะ</th><th></th></tr></thead><tbody>
    ${logs.map((l) => `<tr><td>${esc(formatBangkokDateTime(l.timestamp))}</td><td>${esc(l.module)}</td><td>${esc(l.ticket_id || '-')}</td><td style="max-width:300px;word-break:break-word;">${esc(l.error_message)}</td><td>${l.resolved ? '<span class="badge sla-MET">แก้ไขแล้ว</span>' : '<span class="badge sla-OVERDUE">ยังไม่แก้ไข</span>'}</td><td>${!l.resolved ? `<button class="btn btn-secondary btn-sm" data-resolve-err="${l.log_id}">ปิดเคส</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" style="color:var(--ink-soft);">ไม่พบข้อผิดพลาดในระบบ</td></tr>'}
  </tbody></table></div>`;
}

/* ================= EVENT LISTENERS ================= */
function bindEvents() {
  // Auth
  $('btnGoogleLogin').onclick = async () => {
    const btn = $('btnGoogleLogin');
    btn.disabled = true;
    pushLoading('กำลังเปลี่ยนหน้าไปเข้าสู่ระบบด้วย Google...', true);
    try {
      cleanAuthUrl();
      await loginWithGoogle();
      if (IS_DEMO_MODE) {
        popLoading(true);
        btn.disabled = false;
        initApp();
      }
    } catch (err) {
      popLoading(true);
      btn.disabled = false;
      showToast(err?.message || String(err), 'error');
    }
  };
  $('btnLineLogin').onclick = async () => {
    const btn = $('btnLineLogin');
    btn.disabled = true;
    pushLoading('กำลังเปลี่ยนหน้าไปเข้าสู่ระบบด้วย LINE...', true);
    try {
      cleanAuthUrl();
      await loginWithLine();
      if (IS_DEMO_MODE) {
        popLoading(true);
        btn.disabled = false;
        initApp();
      }
    } catch (err) {
      popLoading(true);
      btn.disabled = false;
      showToast(err?.message || String(err), 'error');
    }
  };
  document.querySelectorAll('[data-demo-role]').forEach((btn) => {
    btn.onclick = async () => { await loginDemoRole(btn.dataset.demoRole); initApp(); };
  });
  $('btnGuestCreate').onclick = () => openGuestCreateView();
  $('btnOpenLogin').onclick = () => showLoginView();
  $('btnGuestGoLogin').onclick = () => showLoginView();
  $('btnGuestNewAnother').onclick = () => {
    $('guestSuccessBox').classList.add('hidden');
    $('createTicketForm').classList.remove('hidden');
    populateCreateFormOptions(STATE.bootstrap || {}, null);
    setTimeout(() => $('fReporterName').focus(), 100);
  };
  $('btnLogout').onclick = async () => {
    await runWithLoading(async () => {
      if (STATE.realtimeChannel) {
        unsubscribeRealtime(STATE.realtimeChannel);
        STATE.realtimeChannel = null;
      }
      await logout();
      STATE.user = null;
      STATE.tickets = [];
      $('btnGoogleLogin').disabled = false;
      $('btnLineLogin').disabled = false;
      cleanAuthUrl();
      showLoginView();
    }, 'กำลังออกจากระบบ...').catch(() => {
      STATE.user = null;
      $('btnGoogleLogin').disabled = false;
      $('btnLineLogin').disabled = false;
      cleanAuthUrl();
      showLoginView();
    });
  };

  // Nav tabs
  document.querySelectorAll('.nav-tab').forEach((btn) => { btn.onclick = () => switchTab(btn.dataset.tab); });
  $('btnRefreshTickets').onclick = () => loadTickets();
  $('btnGoCreate').onclick = () => switchTab('create');
  $('btnCancelCreate').onclick = () => {
    if (STATE.user) switchTab('tickets');
    else showLoginView();
  };
  $('btnClearQr').onclick = clearQrPrefill;

  // Filters (lightweight top shimmer bar so typing isn't blocked)
  $('filterSearch').oninput = () => { clearTimeout(STATE.searchTimer); STATE.searchTimer = setTimeout(() => loadTickets(false, true), 250); };
  $('filterScope').onchange = () => loadTickets(false, true);
  $('filterStatus').onchange = () => loadTickets(false, true);
  $('filterPriority').onchange = () => loadTickets(false, true);

  // Create ticket
  $('fBeforeImages').onchange = (e) => handleImageSelection(e.target, 'create');
  $('createTicketForm').onsubmit = handleCreateTicket;

  // Monthly Report controls
  $('reportMonthSelect').onchange = () => loadMonthlyReport();
  $('reportYearSelect').onchange = () => loadMonthlyReport();
  $('btnReportPrevMonth').onclick = () => stepReportMonth(-1);
  $('btnReportNextMonth').onclick = () => stepReportMonth(1);
  $('btnReportCurrentMonth').onclick = () => {
    const { year, month } = getBangkokNowParts();
    $('reportYearSelect').value = String(year);
    $('reportMonthSelect').value = String(month);
    loadMonthlyReport();
  };
  $('btnExportReportCsv').onclick = exportMonthlyReportCsv;
  $('btnPrintReport').onclick = printMonthlyReport;

  // QR Studio
  ['qrBaseUrl', 'qrLocationInput', 'qrAssetInput', 'qrHeaderLabel'].forEach((id) => { $(id).oninput = renderSingleQrPoster; });
  $('qrCategorySelect').onchange = renderSingleQrPoster;
  $('btnDownloadQrPng').onclick = async () => {
    const opts = getSelectedQrOptions();
    if (!opts.url) return showToast('กรุณากรอก URL หลักก่อน', 'error');
    await ensureQrLogoLoaded();
    drawQrPosterToCanvas($('singleQrCanvas'), opts);
    triggerPngDownload($('singleQrCanvas'), `QR_${sanitizeFileName(opts.location)}.png`);
    showToast('ดาวน์โหลดป้าย QR Code แล้ว', 'success');
  };
  $('btnPrintSingleQr').onclick = async () => {
    const opts = getSelectedQrOptions();
    if (!opts.url) return showToast('กรุณากรอก URL หลักก่อน', 'error');
    await ensureQrLogoLoaded();
    drawQrPosterToCanvas($('singleQrCanvas'), opts);
    $('qrPrintArea').className = 'print-single';
    $('qrPrintArea').innerHTML = `<div class="print-poster-item"><img src="${$('singleQrCanvas').toDataURL('image/png')}" alt="QR Poster"></div>`;
    setTimeout(() => window.print(), 150);
  };
  $('btnCopyQrLink').onclick = () => {
    const opts = getSelectedQrOptions();
    if (!opts.url) return;
    navigator.clipboard.writeText(opts.url).then(() => showToast('คัดลอกลิงก์แจ้งซ่อมแล้ว', 'success'));
  };
  $('btnAddQrLocation').onclick = async () => {
    const loc = $('qrLocationInput').value.trim();
    if (!loc) return showToast('กรุณาระบุชื่อสถานที่', 'error');
    const list = await runWithLoading(() => addLocationToConfig(loc, STATE.bootstrap.locations));
    STATE.bootstrap.locations = list;
    refreshLocationSuggestions(list);
    generateAllLocationQrs();
    showToast(`บันทึกสถานที่ "${loc}" แล้ว`, 'success');
  };
  $('btnGenBatchQr').onclick = generateAllLocationQrs;
  $('btnPrintAllQr').onclick = async () => {
    const locations = STATE.bootstrap?.locations || [];
    if (locations.length === 0) return showToast('ยังไม่มีรายชื่อสถานที่', 'error');
    await ensureQrLogoLoaded();
    generateAllLocationQrs();
    $('qrPrintArea').className = '';
    $('qrPrintArea').innerHTML = locations.map((loc, idx) => {
      const cv = $(`batchQrCanvas_${idx}`);
      return cv ? `<div class="print-poster-item"><img src="${cv.toDataURL('image/png')}" alt="${esc(loc)}"></div>` : '';
    }).join('');
    setTimeout(() => window.print(), 180);
  };

  // Profile modal
  $('btnOpenProfile').onclick = () => {
    $('profPhone').value = STATE.user.phone || '';
    $('profDept').value = STATE.user.department || '';
    $('profLineId').value = STATE.user.line_user_id || '';
    $('profTgId').value = STATE.user.telegram_chat_id || '';
    $('linkCodeBox').classList.add('hidden');
    $('profileModal').classList.remove('hidden');
  };
  $('btnCloseProfileModal').onclick = () => $('profileModal').classList.add('hidden');
  $('btnSaveProfile').onclick = async () => {
    STATE.user = await runWithLoading(() => updateMyProfile(STATE.user.user_id, {
      phone: $('profPhone').value.trim(),
      department: $('profDept').value.trim(),
      line_user_id: $('profLineId').value.trim(),
      telegram_chat_id: $('profTgId').value.trim()
    }));
    showToast('บันทึกโปรไฟล์แล้ว', 'success');
    $('profileModal').classList.add('hidden');
  };
  $('btnGenLinkCode').onclick = async () => {
    const res = await runWithLoading(() => generateLinkCode());
    $('linkCodeText').textContent = res.code;
    $('linkCodeBox').classList.remove('hidden');
    showToast(`สร้างรหัสเชื่อมต่อแล้ว (มีอายุ ${res.expires_minutes} นาที)`, 'success');
  };

  // Modals close (backdrop, buttons & Escape key)
  $('btnCloseTicketModal').onclick = () => $('ticketModal').classList.add('hidden');
  ['ticketModal', 'profileModal', 'adminUserModal', 'adminCategoryModal', 'adminConfigModal', 'confirmDeleteModal'].forEach((id) => {
    $(id).onclick = (e) => { if (e.target === $(id)) $(id).classList.add('hidden'); };
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      ['ticketModal', 'profileModal', 'adminUserModal', 'adminCategoryModal', 'adminConfigModal', 'confirmDeleteModal'].forEach((id) => {
        $(id).classList.add('hidden');
      });
    }
  });

  $('btnConfirmDeleteSubmit').onclick = async () => {
    const fn = STATE.pendingDeleteAction;
    if (!fn) return;
    $('confirmDeleteModal').classList.add('hidden');
    STATE.pendingDeleteAction = null;
    await fn();
  };

  $('btnPurgeOldTickets').onclick = async () => {
    const preview = await runWithLoading(() => previewOldClosedTickets(180), 'กำลังตรวจสอบใบงานเก่าเกิน 6 เดือน...');
    if (preview.count === 0) {
      showToast('ไม่พบใบงานที่ปิดงานแล้วหรือยกเลิกซึ่งมีอายุเกิน 6 เดือน', 'success');
      return;
    }
    const sampleIds = preview.tickets.slice(0, 6).map((x) => `<code>${esc(x.ticket_id)}</code>`).join(', ');
    const moreText = preview.count > 6 ? ` และอีก ${preview.count - 6} รายการ` : '';
    openConfirmDeleteModal({
      title: 'ยืนยันล้างใบงานเก่าเกิน 6 เดือน',
      confirmLabel: `ยืนยันลบทั้งหมด (${preview.count} ใบงาน)`,
      bodyHtml: `
        <p style="margin:0 0 8px;">พบใบแจ้งซ่อมสถานะ <b>ปิดงานแล้ว / ยกเลิก</b> ที่เก่าเกิน 6 เดือน (180 วัน) จำนวน <b style="color:var(--danger);">${preview.count} รายการ</b>${preview.totalImages > 0 ? ` และรูปภาพประกอบ <b>${preview.totalImages} รูป</b>` : ''}</p>
        <div style="font-size:12.5px;color:var(--ink-muted);background:var(--surface-subtle);border:1px solid var(--border);border-radius:8px;padding:8px 10px;margin-bottom:8px;">
          รายการตัวอย่าง: ${sampleIds}${moreText}
        </div>
        <p style="margin:0;font-size:12.5px;color:var(--danger);">การลบนี้ไม่สามารถย้อนกลับได้ และข้อมูล KPI สะสมจะลดลงตามจำนวนที่ลบ</p>
      `,
      onConfirm: async () => {
        const res = await runWithLoading(() => purgeOldClosedTickets(180, STATE.user), 'กำลังลบใบงานเก่าและรูปภาพประกอบ...');
        showToast(`ล้างใบงานเก่าแล้ว ${res.deletedCount} รายการ${res.removedImages > 0 ? ` (ลบรูป ${res.removedImages} รูป)` : ''}`, 'success');
        await loadTickets(true);
      }
    });
  };

  // Admin modal form submits
  $('adminUserForm').onsubmit = async (ev) => {
    ev.preventDefault();
    await runWithLoading(() => adminSaveUser({
      user_id: $('admUserId').value || undefined,
      email: $('admUserEmail').value.trim().toLowerCase(),
      full_name: $('admUserName').value.trim(),
      role: $('admUserRole').value,
      department: $('admUserDept').value.trim(),
      phone: $('admUserPhone').value.trim(),
      line_user_id: $('admUserLineId').value.trim(),
      telegram_chat_id: $('admUserTgId').value.trim(),
      status: $('admUserStatus').value
    }), 'กำลังบันทึกข้อมูลผู้ใช้...');
    $('adminUserModal').classList.add('hidden');
    showToast('บันทึกข้อมูลผู้ใช้แล้ว', 'success');
    await loadAdminData();
  };

  $('adminCategoryForm').onsubmit = async (ev) => {
    ev.preventDefault();
    await runWithLoading(() => adminSaveCategory({
      category_id: $('admCatId').value,
      category_name: $('admCatName').value,
      sla_critical_hrs: $('admSlaCrit').value,
      sla_high_hrs: $('admSlaHigh').value,
      sla_medium_hrs: $('admSlaMed').value,
      sla_low_hrs: $('admSlaLow').value,
      default_tech_id: $('admDefTech').value,
      backup_tech_id: $('admBakTech').value
    }), 'กำลังบันทึกหมวดหมู่และเกณฑ์ SLA...');
    $('adminCategoryModal').classList.add('hidden');
    showToast('บันทึกหมวดหมู่และเกณฑ์ SLA แล้ว', 'success');
    await loadAdminData();
  };

  $('adminConfigForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const key = $('admCfgKey').value;
    const val = $('admCfgValue').value;
    await runWithLoading(() => adminSaveConfig(key, val), 'กำลังบันทึกการตั้งค่าระบบ...');
    $('adminConfigModal').classList.add('hidden');
    showToast(`บันทึกค่า ${key} แล้ว`, 'success');
    await loadAdminData();
  };

  // Admin sub-tabs
  $('btnReloadAdmin').onclick = loadAdminData;
  document.querySelectorAll('.sub-tab').forEach((btn) => {
    btn.onclick = () => {
      const tab = btn.dataset.admtab;
      ['users', 'categories', 'config', 'errors'].forEach((t) => {
        $('admin' + t[0].toUpperCase() + t.slice(1) + 'Pane').classList.toggle('hidden', t !== tab);
      });
      document.querySelectorAll('.sub-tab').forEach((b) => b.classList.toggle('active', b.dataset.admtab === tab));
    };
  });

  // Delegated dynamic clicks
  document.addEventListener('click', async (e) => {
    const openCard = e.target.closest('[data-open-ticket]');
    if (openCard) return openTicketDetail(openCard.dataset.openTicket);

    const rmImg = e.target.closest('[data-rm-img]');
    if (rmImg) {
      const [target, idx] = rmImg.dataset.rmImg.split(':');
      (target === 'create' ? STATE.createImages : STATE.resolveImages).splice(Number(idx), 1);
      return renderThumbnails(target);
    }

    const star = e.target.closest('[data-star]');
    if (star) {
      STATE.ratingValue = Number(star.dataset.star);
      document.querySelectorAll('#ratingStars .star').forEach((s, i) => s.classList.toggle('on', i < STATE.ratingValue));
      return;
    }

    const qSt = e.target.closest('[data-quick-status]');
    if (qSt) {
      await runWithLoading(() => updateTicketStatus({ ticket_id: qSt.dataset.tid, new_status: qSt.dataset.quickStatus }, STATE.user), 'กำลังอัปเดตสถานะ...');
      showToast(`อัปเดตสถานะเป็น ${statusLabel(qSt.dataset.quickStatus)} แล้ว`, 'success');
      openTicketDetail(qSt.dataset.tid);
      return loadTickets(true);
    }

    if (e.target.id === 'btnSubmitPending') {
      const reason = ($('actNotes')?.value || '').trim();
      if (!reason) return showToast('กรุณาระบุเหตุผลในการพักงาน', 'error');
      await runWithLoading(() => updateTicketStatus({ ticket_id: e.target.dataset.tid, new_status: 'Pending', remark: reason }, STATE.user), 'กำลังบันทึกการพักงาน...');
      showToast('พักงาน (หยุดนับ SLA ชั่วคราว) เรียบร้อยแล้ว', 'success');
      openTicketDetail(e.target.dataset.tid);
      return loadTickets(true);
    }

    if (e.target.id === 'btnSubmitResolve') {
      const notes = ($('actNotes')?.value || '').trim();
      if (!notes) return showToast('กรุณาระบุรายละเอียดการแก้ไขปัญหา', 'error');
      if (STATE.resolveImages.length === 0) return showToast('กรุณาแนบรูปหลักฐานหลังซ่อมอย่างน้อย 1 รูป', 'error');
      await runWithLoading(() => updateTicketStatus({ ticket_id: e.target.dataset.tid, new_status: 'Resolved', resolution_notes: notes, images: STATE.resolveImages }, STATE.user), 'กำลังอัปโหลดรูปและบันทึกผลซ่อม...');
      STATE.resolveImages = [];
      showToast('บันทึกการซ่อมเสร็จเรียบร้อยแล้ว', 'success');
      openTicketDetail(e.target.dataset.tid);
      return loadTickets(true);
    }

    if (e.target.id === 'btnSubmitClose') {
      await runWithLoading(() => updateTicketStatus({ ticket_id: e.target.dataset.tid, new_status: 'Closed', rating: STATE.ratingValue, feedback: ($('closeFeedback')?.value || '').trim() }, STATE.user), 'กำลังยืนยันปิดงาน...');
      showToast('ยืนยันปิดงานและบันทึกคะแนนประเมินแล้ว', 'success');
      openTicketDetail(e.target.dataset.tid);
      return loadTickets(true);
    }

    if (e.target.id === 'btnSubmitReopen') {
      const reason = ($('closeFeedback')?.value || '').trim();
      if (!reason) return showToast('กรุณาระบุเหตุผลที่ต้องการเปิดงานใหม่', 'error');
      await runWithLoading(() => updateTicketStatus({ ticket_id: e.target.dataset.tid, new_status: 'Reopened', remark: reason }, STATE.user), 'กำลังเปิดใบงานใหม่...');
      showToast('เปิดงานใหม่ (Reopened) และแจ้งทีมช่างแล้ว', 'success');
      openTicketDetail(e.target.dataset.tid);
      return loadTickets(true);
    }

    if (e.target.id === 'btnSubmitCancel') {
      const reason = prompt('กรุณาระบุเหตุผลในการยกเลิกใบแจ้งซ่อม:');
      if (!reason?.trim()) return;
      await runWithLoading(() => updateTicketStatus({ ticket_id: e.target.dataset.tid, new_status: 'Cancelled', remark: reason.trim() }, STATE.user), 'กำลังยกเลิกใบแจ้งซ่อม...');
      showToast('ยกเลิกใบแจ้งซ่อมเรียบร้อยแล้ว', 'success');
      openTicketDetail(e.target.dataset.tid);
      return loadTickets(true);
    }

    if (e.target.id === 'btnRequestDeleteTicket') {
      const t = STATE.currentTicket;
      if (!t || t.ticket_id !== e.target.dataset.tid) return;
      const imgCount = (t.image_paths?.length || 0) + (t.completion_paths?.length || 0);
      openConfirmDeleteModal({
        title: `ยืนยันลบใบแจ้งซ่อม ${t.ticket_id}`,
        confirmLabel: 'ยืนยันลบถาวร',
        bodyHtml: `
          <p style="margin:0 0 8px;">คุณต้องการลบใบแจ้งซ่อม <b>${esc(t.ticket_id)}</b> (สถานะ: <span class="badge ${statusClass(t.status)}">${esc(statusLabel(t.status))}</span>) ออกจากระบบอย่างถาวรใช่หรือไม่?</p>
          <div style="font-size:12.5px;color:var(--ink-muted);background:var(--surface-subtle);border:1px solid var(--border);border-radius:8px;padding:8px 10px;margin-bottom:8px;">
            <div><b>ผู้แจ้ง:</b> ${esc(t.reporter_name)}</div>
            <div><b>อาการ:</b> ${esc(t.description)}</div>
            ${imgCount > 0 ? `<div><b>รูปภาพที่จะถูกลบ:</b> ${imgCount} รูป</div>` : ''}
          </div>
          <p style="margin:0;font-size:12.5px;color:var(--danger);">ประวัติการดำเนินการ ข้อความโต้ตอบ และรูปภาพทั้งหมดของใบงานนี้จะถูกลบถาวรและไม่สามารถกู้คืนได้</p>
        `,
        onConfirm: async () => {
          const res = await runWithLoading(() => deleteTicket(t, STATE.user), 'กำลังลบใบแจ้งซ่อมและรูปภาพประกอบ...');
          $('ticketModal').classList.add('hidden');
          STATE.currentTicket = null;
          showToast(`ลบใบแจ้งซ่อม ${res.ticket_id} เรียบร้อยแล้ว${res.removedImages > 0 ? ` (ลบรูป ${res.removedImages} รูป)` : ''}`, 'success');
          await loadTickets(true);
        }
      });
      return;
    }

    if (e.target.id === 'btnSubmitReassign') {
      await runWithLoading(() => reassignTicket({ ticket_id: e.target.dataset.tid, assigned_tech_id: $('admReassignTech').value, priority: $('admReassignPrio').value }, STATE.user), 'กำลังบันทึกการมอบหมาย...');
      showToast('บันทึกการมอบหมายแล้ว', 'success');
      openTicketDetail(e.target.dataset.tid);
      return loadTickets(true);
    }

    if (e.target.id === 'btnSubmitComment') {
      const msg = ($('newCommentText')?.value || '').trim();
      if (!msg) return showToast('กรุณากรอกข้อความ', 'error');
      await runWithLoading(() => addComment(e.target.dataset.tid, msg, !!$('newCommentInternal')?.checked, STATE.user), 'กำลังส่งข้อความ...');
      showToast('ส่งข้อความเรียบร้อยแล้ว', 'success');
      return openTicketDetail(e.target.dataset.tid);
    }

    // Admin modal open/close & actions
    const closeModalBtn = e.target.closest('[data-close-modal]');
    if (closeModalBtn) {
      $(closeModalBtn.dataset.closeModal)?.classList.add('hidden');
      return;
    }
    if (e.target.id === 'btnOpenAddUserModal') {
      openAdminUserModal(null);
      return;
    }
    const editUserBtn = e.target.closest('[data-edit-user]');
    if (editUserBtn) {
      openAdminUserModal(JSON.parse(editUserBtn.dataset.editUser));
      return;
    }
    if (e.target.id === 'btnOpenAddCatModal') {
      openAdminCategoryModal(null);
      return;
    }
    const editCatBtn = e.target.closest('[data-edit-cat]');
    if (editCatBtn) {
      openAdminCategoryModal(JSON.parse(editCatBtn.dataset.editCat));
      return;
    }
    const editCfgBtn = e.target.closest('[data-edit-cfg]');
    if (editCfgBtn) {
      openAdminConfigModal(JSON.parse(editCfgBtn.dataset.editCfg));
      return;
    }
    const resErrBtn = e.target.closest('[data-resolve-err]');
    if (resErrBtn) {
      await runWithLoading(() => adminResolveError(Number(resErrBtn.dataset.resolveErr)));
      showToast('ปิดเคส Error Log แล้ว', 'success');
      return loadAdminData();
    }
  });

  if (supabase) {
    supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') {
        // Defer outside Supabase's internal auth Web Lock to prevent getSession/rpc deadlock
        setTimeout(() => {
          if (!STATE.user) initApp();
        }, 0);
      } else if (event === 'SIGNED_OUT') {
        setTimeout(() => {
          if (STATE.realtimeChannel) {
            unsubscribeRealtime(STATE.realtimeChannel);
            STATE.realtimeChannel = null;
          }
          STATE.user = null;
          $('btnGoogleLogin').disabled = false;
          $('btnLineLogin').disabled = false;
        }, 0);
      }
    });
  }
}

bindEvents();
initApp();
