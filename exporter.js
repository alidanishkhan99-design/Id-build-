// ID - exports: CSV (opens in Excel / Numbers / Sheets) and PDF
import { csvNum, fmtDate, fmtDateTime, num, round2 } from './util.js';

// ---------- shared statement layout (used on screen and in exports) ----------
export function summaryLines(st) {
  const g = (k) => st.groups?.[k]?.total || 0;
  return [
    { t: 'row', label: 'Opening balance', value: st.opening, bold: true },
    { t: 'head', label: 'Credits (money in)' },
    { label: 'Sales', value: g('sales') },
    { label: 'Owner investment', value: g('investment') },
    { label: 'Business loans received', value: g('loan_in') },
    { label: 'Other income', value: g('other_income') },
    { t: 'sum', label: 'Total credits', value: st.credits, cls: 'credit' },
    { t: 'head', label: 'Debits (money out)' },
    { label: 'Labour expenses', value: g('labour') },
    { label: 'Material expenses', value: g('material') },
    { label: 'Fabric expenses', value: g('fabric') },
    { label: 'Other expenditure', value: g('expenditure') + g('other_expense') },
    { label: 'Loan repayments', value: g('loan_out') },
    { t: 'sum', label: 'Total debits', value: st.debits, cls: 'debit' },
    { t: 'final', label: 'Closing balance', value: st.closing }
  ];
}
/** items for the expense chart */
export function expenseBreakdown(st) {
  const g = (k) => st.groups?.[k]?.total || 0;
  return [
    { label: 'Labour', value: g('labour') },
    { label: 'Material', value: g('material') },
    { label: 'Fabric', value: g('fabric') },
    { label: 'Other expenditure', value: g('expenditure') + g('other_expense') },
    { label: 'Loan repayments', value: g('loan_out') }
  ];
}

// ---------- delivering a file to the user ----------
export async function deliverFile(blob, filename) {
  try {
    const file = new File([blob], filename, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPad|iPhone|iPod|Android/i.test(navigator.userAgent)) {
      await navigator.share({ files: [file], title: filename });
      return;
    }
  } catch (e) { if (e && e.name === 'AbortError') return; /* otherwise fall through to normal download */ }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

// ---------- CSV ----------
function cell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function toCSV(rows) { return rows.map((r) => r.map(cell).join(',')).join('\r\n'); }
export async function exportCSV(filename, rows) {
  const blob = new Blob(['\ufeff' + toCSV(rows)], { type: 'text/csv;charset=utf-8' });
  await deliverFile(blob, filename);
}

export function transactionRows(txns, helpers) {
  const head = ['Date', 'Time', 'Type', 'Amount', 'Category', 'Description', 'Payment method', 'Party', 'Status', 'Adjustment', 'Recorded by', 'Reversal reason'];
  const rows = txns.map((t) => [
    t.txn_date, fmtDateTime(t.txn_at, helpers.tz).split(', ').slice(-1)[0],
    t.direction === 'credit' ? 'Credit' : 'Debit',
    (t.direction === 'credit' ? '' : '-') + csvNum(t.amount),
    helpers.catName(t.category_id), t.description, helpers.methodLabel(t.payment_method), t.party_name || '',
    t.status === 'reversed' ? 'Reversed' : 'Active', t.is_adjustment ? (t.adjustment_reason || 'Yes') : '',
    helpers.userName(t.created_by), t.reversal_reason || ''
  ]);
  return [head, ...rows];
}

export function statementCSVRows({ business, title, st, txns, helpers }) {
  const rows = [[business], [title], [`Period: ${fmtDate(st.effective_from)} to ${fmtDate(st.to)}`], [], ['SUMMARY', 'Amount']];
  summaryLines(st).forEach((l) => { if (l.t === 'head') rows.push([l.label.toUpperCase()]); else rows.push([l.label, csvNum(l.value)]); });
  rows.push([], ['Closing cash', csvNum(st.closing_cash)], ['Closing bank / UPI', csvNum(st.closing_bank)], []);
  rows.push(['DAILY STATEMENT'], ['Date', 'Opening', 'Credits', 'Debits', 'Closing', 'Transactions']);
  st.daily.forEach((d) => rows.push([d.date, csvNum(d.opening), csvNum(d.credits), csvNum(d.debits), csvNum(d.closing), d.count]));
  rows.push([], ['TRANSACTIONS']);
  transactionRows(txns, helpers).forEach((r) => rows.push(r));
  return rows;
}

// ---------- PDF ----------
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load PDF library'));
    document.head.appendChild(s);
  });
}
async function loadPdfLibs() {
  if (!window.jspdf) await loadScript('vendor-jspdf.js');
  if (!window.jspdf.jsPDF.API.autoTable) await loadScript('vendor-jspdf-autotable.js');
}
const nfPdf = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pm = (n) => (num(n) < 0 ? '-' : '') + 'Rs. ' + nfPdf.format(Math.abs(round2(n)));   // standard PDF fonts have no rupee sign

export async function statementPDF({ business, title, st, txns, helpers }) {
  await loadPdfLibs();
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const navy = [10, 19, 48];

  doc.setFillColor(...navy); doc.rect(0, 0, W, 78, 'F');
  doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text(business || 'ID', 36, 34);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(169, 196, 228);
  doc.text(title, 36, 52);
  doc.text(`Period: ${fmtDate(st.effective_from)} to ${fmtDate(st.to)}`, 36, 67);
  doc.setFontSize(9); doc.text('Generated ' + fmtDateTime(new Date().toISOString(), helpers.tz), W - 36, 67, { align: 'right' });

  const body = summaryLines(st).map((l) => (l.t === 'head'
    ? [{ content: l.label, colSpan: 2, styles: { fontStyle: 'bold', fillColor: [234, 239, 246], textColor: navy } }]
    : [l.label, { content: pm(l.value), styles: { halign: 'right' } }]));
  doc.autoTable({
    startY: 96, head: [['Summary', 'Amount']], body, theme: 'plain',
    headStyles: { fillColor: navy, textColor: 255, fontStyle: 'bold' },
    styles: { fontSize: 10, cellPadding: 4 },
    columnStyles: { 1: { halign: 'right' } },
    didParseCell: (d) => {
      if (d.section !== 'body') return;
      const line = summaryLines(st)[d.row.index];
      if (line && (line.t === 'sum' || line.t === 'row')) d.cell.styles.fontStyle = 'bold';
      if (line && line.t === 'final') { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = navy; d.cell.styles.textColor = 255; }
      if (line && line.cls === 'credit' && d.column.index === 1) d.cell.styles.textColor = [11, 125, 85];
      if (line && line.cls === 'debit' && d.column.index === 1) d.cell.styles.textColor = [196, 48, 58];
    }
  });
  doc.setFontSize(9); doc.setTextColor(90);
  doc.text(`Closing balance = Opening balance + Credits - Debits.   Closing cash ${pm(st.closing_cash)}   |   Closing bank/UPI ${pm(st.closing_bank)}`, 36, doc.lastAutoTable.finalY + 14);

  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 28, head: [['Date', 'Opening', 'Credits', 'Debits', 'Closing']],
    body: st.daily.map((d) => [fmtDate(d.date), pm(d.opening), d.credits ? pm(d.credits) : '-', d.debits ? pm(d.debits) : '-', pm(d.closing)]),
    headStyles: { fillColor: navy }, styles: { fontSize: 9, cellPadding: 3 },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right', textColor: [11, 125, 85] }, 3: { halign: 'right', textColor: [196, 48, 58] }, 4: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 36, right: 36 }
  });

  if (txns && txns.length) {
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 24, head: [['Date & time', 'Category', 'Description', 'Method', 'Party', 'Amount']],
      body: txns.map((t) => [
        fmtDateTime(t.txn_at, helpers.tz), helpers.catName(t.category_id) + (t.status === 'reversed' ? ' (reversed)' : ''),
        t.description || '', helpers.methodLabel(t.payment_method), t.party_name || '',
        (t.direction === 'credit' ? '+' : '-') + pm(t.amount).replace('-', '')
      ]),
      headStyles: { fillColor: navy }, styles: { fontSize: 8, cellPadding: 3 },
      columnStyles: { 5: { halign: 'right', fontStyle: 'bold' } }, margin: { left: 36, right: 36 },
      didParseCell: (d) => {
        if (d.section !== 'body') return;
        const t = txns[d.row.index];
        if (d.column.index === 5) d.cell.styles.textColor = t.direction === 'credit' ? [11, 125, 85] : [196, 48, 58];
        if (t.status === 'reversed') d.cell.styles.textColor = [150, 150, 150];
      }
    });
  }
  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setFontSize(8); doc.setTextColor(130);
    doc.text(`${business || 'ID'}  -  page ${i} of ${pages}`, W / 2, doc.internal.pageSize.getHeight() - 18, { align: 'center' });
  }
  return doc.output('blob');
}
