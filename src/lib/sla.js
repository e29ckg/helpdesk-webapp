export function formatBangkokDateTime(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(d);
}

export function formatDurationMins(mins) {
  const m = Math.max(0, Math.round(mins));
  const days = Math.floor(m / 1440);
  const hrs = Math.floor((m % 1440) / 60);
  const remM = m % 60;
  if (days > 0) return `${days} วัน ${hrs} ชม.`;
  if (hrs > 0) return `${hrs} ชม. ${remM} นาที`;
  return `${remM} นาที`;
}

export function computeSlaState(ticket, cfg = {}, nowDate = new Date()) {
  const status = ticket.status;
  if (status === 'Cancelled') return { state: 'NA', label: 'ยกเลิก', remainingMinutes: 0 };

  const created = ticket.date_time ? new Date(ticket.date_time) : null;
  const due = ticket.sla_due_at ? new Date(ticket.sla_due_at) : null;
  if (!created || !due) return { state: 'NA', label: 'ไม่กำหนด', remainingMinutes: 0 };

  if (status === 'Resolved' || status === 'Closed') {
    const completed = ticket.completed_at ? new Date(ticket.completed_at) : nowDate;
    const met = completed.getTime() <= due.getTime();
    return {
      state: met ? 'MET' : 'BREACHED',
      label: met ? 'ตามกำหนด SLA' : 'เกินกำหนด SLA',
      remainingMinutes: Math.round((due.getTime() - completed.getTime()) / 60000)
    };
  }

  if (status === 'Pending') {
    return {
      state: 'PAUSED',
      label: 'หยุดนับ SLA ชั่วคราว',
      remainingMinutes: Math.max(0, Math.round((due.getTime() - nowDate.getTime()) / 60000))
    };
  }

  const totalMs = Math.max(60000, due.getTime() - created.getTime());
  const remMs = due.getTime() - nowDate.getTime();
  const remMins = Math.round(remMs / 60000);
  const pctRem = Math.round((remMs / totalMs) * 100);

  if (remMs <= 0) {
    return { state: 'OVERDUE', label: `เกินกำหนด SLA (${formatDurationMins(Math.abs(remMins))})`, remainingMinutes: remMins };
  }

  const warnPct = Number(cfg.SLA_WARNING_PCT || 20);
  const warnMinHrs = Number(cfg.SLA_WARNING_MIN_HOURS || 1);
  if (pctRem <= warnPct || remMins <= warnMinHrs * 60) {
    return { state: 'WARNING', label: `ใกล้ครบ SLA (เหลือ ${formatDurationMins(remMins)})`, remainingMinutes: remMins };
  }

  return { state: 'OK', label: `เหลือ ${formatDurationMins(remMins)}`, remainingMinutes: remMins };
}
