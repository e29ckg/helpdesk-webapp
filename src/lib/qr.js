import qrcode from 'qrcode-generator';

/**
 * Draws a crisp 800x1040 print-ready QR code poster onto an HTMLCanvasElement
 */
export function drawQrPosterToCanvas(canvas, opts) {
  const qr = qrcode(0, 'M');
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
  ctx.fillRect(18, 18, W - 36, 150);

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = '700 34px Prompt, sans-serif';
  ctx.fillText(opts.appName || 'ระบบแจ้งซ่อม-ทันที', W / 2, 82);
  ctx.font = '500 22px Prompt, sans-serif';
  ctx.fillStyle = '#dbeafe';
  ctx.fillText(opts.headerLabel || 'สแกน QR Code เพื่อแจ้งซ่อมประจำจุด', W / 2, 130);

  // Location block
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
