import qrcode from 'qrcode-generator';

let cachedLogoImg = null;
let logoLoadPromise = null;

export function ensureQrLogoLoaded(src = '/logo-mark.png') {
  if (cachedLogoImg && cachedLogoImg.complete && cachedLogoImg.naturalWidth > 0) {
    return Promise.resolve(cachedLogoImg);
  }
  if (!logoLoadPromise) {
    logoLoadPromise = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        cachedLogoImg = img;
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }
  return logoLoadPromise;
}

// Start preloading immediately when module loads in browser
if (typeof window !== 'undefined') {
  ensureQrLogoLoaded();
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Draws a crisp 800x1040 print-ready QR code poster with embedded system logo
 */
export function drawQrPosterToCanvas(canvas, opts) {
  // Error Correction 'H' (30%) ensures reliable scanning even with center logo
  const qr = qrcode(0, 'H');
  qr.addData(opts.url, 'Byte');
  qr.make();

  const W = 800;
  const H = 1040;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, W - 36, H - 36);

  // Header banner
  ctx.fillStyle = '#1e3a8a';
  ctx.fillRect(18, 18, W - 36, 152);

  const logoReady = cachedLogoImg && cachedLogoImg.complete && cachedLogoImg.naturalWidth > 0;
  if (logoReady) {
    // Logo badge on left of header
    const lx = 54;
    const ly = 44;
    const ls = 100;
    ctx.save();
    drawRoundedRect(ctx, lx, ly, ls, ls, 18);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(cachedLogoImg, lx + 6, ly + 6, ls - 12, ls - 12);
    ctx.restore();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 34px Prompt, sans-serif';
    ctx.fillText(opts.appName || 'ระบบแจ้งซ่อม-ทันที', 176, 86, W - 220);
    ctx.font = '500 21px Prompt, sans-serif';
    ctx.fillStyle = '#dbeafe';
    ctx.fillText(opts.headerLabel || 'สแกน QR Code เพื่อแจ้งซ่อมประจำจุด', 176, 130, W - 220);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = '700 34px Prompt, sans-serif';
    ctx.fillText(opts.appName || 'ระบบแจ้งซ่อม-ทันที', W / 2, 82);
    ctx.font = '500 22px Prompt, sans-serif';
    ctx.fillStyle = '#dbeafe';
    ctx.fillText(opts.headerLabel || 'สแกน QR Code เพื่อแจ้งซ่อมประจำจุด', W / 2, 130);
    // Automatically redraw once logo finishes loading
    ensureQrLogoLoaded().then((img) => {
      if (img) drawQrPosterToCanvas(canvas, opts);
    });
  }

  // Location block
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(54, 194, W - 108, 108);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.strokeRect(54, 194, W - 108, 108);

  ctx.fillStyle = '#64748b';
  ctx.font = '500 18px Prompt, sans-serif';
  ctx.fillText('สถานที่ / จุดบริการ', W / 2, 226);

  ctx.fillStyle = '#0f172a';
  const locText = String(opts.location || '-');
  ctx.font = locText.length > 28 ? '700 24px Prompt, sans-serif' : '700 30px Prompt, sans-serif';
  ctx.fillText(locText, W / 2, 276, W - 136);

  // QR matrix with quiet zone
  const count = qr.getModuleCount();
  const qrBox = 460;
  const quiet = 24;
  const cell = (qrBox - quiet * 2) / count;
  const startX = (W - qrBox) / 2;
  const startY = 330;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(startX, startY, qrBox, qrBox);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.strokeRect(startX, startY, qrBox, qrBox);

  ctx.fillStyle = '#0f172a';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        const x = Math.floor(startX + quiet + c * cell);
        const y = Math.floor(startY + quiet + r * cell);
        const w = Math.ceil(startX + quiet + (c + 1) * cell) - x;
        const h = Math.ceil(startY + quiet + (r + 1) * cell) - y;
        ctx.fillRect(x, y, w, h);
      }
    }
  }

  // Center logo badge inside QR code (<= 20% of QR width, safe with EC Level 'H')
  if (logoReady) {
    const badgeSize = 86;
    const bx = Math.round(startX + (qrBox - badgeSize) / 2);
    const by = Math.round(startY + (qrBox - badgeSize) / 2);
    ctx.save();
    drawRoundedRect(ctx, bx, by, badgeSize, badgeSize, 16);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#1e3a8a';
    ctx.stroke();
    ctx.clip();
    ctx.drawImage(cachedLogoImg, bx + 7, by + 7, badgeSize - 14, badgeSize - 14);
    ctx.restore();
  }

  // Optional category / asset metadata
  const metaLines = [];
  if (opts.categoryName) metaLines.push(`หมวดหมู่: ${opts.categoryName}`);
  if (opts.assetId) metaLines.push(`รหัสครุภัณฑ์: ${opts.assetId}`);

  ctx.fillStyle = '#1e3a8a';
  ctx.font = '600 22px Prompt, sans-serif';
  ctx.fillText(
    metaLines.length > 0 ? metaLines.join('   |   ') : 'สแกนด้วยกล้องมือถือหรือแอป LINE เพื่อเปิดฟอร์มแจ้งซ่อมทันที',
    W / 2, 838, W - 100
  );

  // 3-step instructions footer
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(54, 870, W - 108, 120);
  ctx.strokeStyle = '#e2e8f0';
  ctx.strokeRect(54, 870, W - 108, 120);

  ctx.fillStyle = '#334155';
  ctx.font = '600 19px Prompt, sans-serif';
  ctx.fillText('ขั้นตอนการแจ้งซ่อมด่วน', W / 2, 904);
  ctx.font = '400 18px Prompt, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('1. สแกน QR Code   →   2. ถ่ายรูปอาการเสีย   →   3. กดส่งแจ้งซ่อม', W / 2, 940, W - 130);
  ctx.font = '400 15px Prompt, sans-serif';
  ctx.fillStyle = '#64748b';
  ctx.fillText('ระบบกรอกชื่อสถานที่ให้อัตโนมัติ พร้อมแจ้งเตือนสถานะตลอด 24 ชม. (SLA 24/7)', W / 2, 972, W - 130);

  return canvas;
}

export function buildLocationQrUrl(baseUrl, location, categoryId, assetId) {
  const base = String(baseUrl || '').trim().replace(/\?.*$/, '').replace(/\/$/, '');
  if (!base) return '';
  const params = new URLSearchParams();
  params.set('action', 'create');
  if (location) params.set('location', location);
  if (categoryId) params.set('category', categoryId);
  if (assetId) params.set('assetId', assetId);
  return `${base}/?${params.toString()}`;
}
