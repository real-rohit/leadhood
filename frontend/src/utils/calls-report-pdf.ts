import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  formatCallDuration,
  formatCallLocalDateTime,
  resolveCallDisplayDate,
  type CallLogItem,
} from '@/services/calls.service';

export type CallsReportPdfInput = {
  title: string;
  rangeLabel: string;
  rows: Array<{ label: string; value: string | number }>;
  logs: CallLogItem[];
};

function statusLabel(call: CallLogItem) {
  if (call.disposition === 'missed') return 'Missed';
  if (call.disposition === 'declined') return 'Declined';
  if (call.isConnected === false) return 'Not connected';
  return 'Connected';
}

function directionLabel(direction?: string | null) {
  const d = (direction || '').toLowerCase();
  if (d === 'incoming') return 'IN';
  if (d === 'outgoing') return 'OUT';
  if (d === 'missed') return 'MISSED';
  if (d === 'declined') return 'DECLINED';
  return direction ? direction.toUpperCase() : '—';
}

export function downloadCallsReportPdf(input: CallsReportPdfInput) {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
  }) as jsPDF & { lastAutoTable?: { finalY: number } };
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(79, 70, 229);
  doc.text('LEADHOOD', 32, 32);
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(16);
  doc.text(input.title, 32, 52);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(input.rangeLabel, 32, 68);

  autoTable(doc, {
    startY: 82,
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 4 },
    head: [['Metric', 'Count', 'Metric', 'Count']],
    body: chunkPairs(input.rows),
  });

  const afterKpis = doc.lastAutoTable?.finalY ?? 82;
  const groups = groupLogsByAgent(input.logs);
  let cursorY = afterKpis + 22;

  if (groups.length === 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('Call logs', 32, cursorY);
    autoTable(doc, {
      startY: cursorY + 8,
      head: [LOG_HEAD],
      body: [['No call logs in this date range.', '', '', '', '', '', '', '', '']],
      styles: { fontSize: 8 },
    });
  }

  groups.forEach(([agentName, logs]) => {
    if (cursorY > 500) {
      doc.addPage();
      cursorY = 36;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `${agentName} · ${logs.length} log${logs.length === 1 ? '' : 's'}`,
      32,
      cursorY,
    );
    autoTable(doc, {
      startY: cursorY + 8,
      theme: 'striped',
      styles: { fontSize: 8, cellPadding: 3, overflow: 'linebreak' },
      headStyles: { fillColor: [79, 70, 229] },
      head: [LOG_HEAD],
      body: logs.map(logRow),
    });
    cursorY = (doc.lastAutoTable?.finalY ?? cursorY) + 22;
  });

  const slug =
    input.rangeLabel.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') ||
    'report';
  doc.save(`Leadhood-calls-${slug}.pdf`);
}

const LOG_HEAD = [
  'Time',
  'Phone',
  'Name',
  'Dir',
  'Status',
  'Lead',
  'Unique',
  'Audio',
  'Duration',
];

function callTime(call: CallLogItem) {
  const raw = call.calledAt || call.createdAt;
  const t = raw ? new Date(raw).getTime() : 0;
  return Number.isNaN(t) ? 0 : t;
}

function groupLogsByAgent(logs: CallLogItem[]) {
  const groups = new Map<string, CallLogItem[]>();
  const sorted = [...logs].sort((a, b) => callTime(a) - callTime(b));
  for (const call of sorted) {
    const name = call.agentName || 'Unknown agent';
    const list = groups.get(name) || [];
    list.push(call);
    groups.set(name, list);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function logRow(call: CallLogItem) {
  return [
    formatCallLocalDateTime(resolveCallDisplayDate(call)),
    call.phone || call.leadPhone || '—',
    call.leadName && call.leadName !== 'Non-CRM' && call.leadName !== 'Not a lead' ? call.leadName : '—',
    directionLabel(call.callDirection),
    statusLabel(call),
    call.isCrm === false ? 'Non-lead' : 'Lead',
    call.isUnique ? 'Yes' : '—',
    call.hasRecording ? 'Yes' : 'No',
    formatCallDuration(call.durationSeconds),
  ];
}

function chunkPairs(rows: Array<{ label: string; value: string | number }>) {
  const body: string[][] = [];
  for (let i = 0; i < rows.length; i += 2) {
    const a = rows[i];
    const b = rows[i + 1];
    body.push([
      a.label,
      String(a.value),
      b?.label ?? '',
      b ? String(b.value) : '',
    ]);
  }
  return body;
}
