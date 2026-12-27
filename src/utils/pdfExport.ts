import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { buildCsvString } from '../domain/reports';

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>
): void {
  const csv = buildCsvString(headers, rows);
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadPdfReport(params: {
  filename: string;
  title: string;
  subtitle: string;
  storeLabel?: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  summaryLines?: string[];
}): void {
  const { filename, title, subtitle, storeLabel, headers, rows, summaryLines } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFontSize(15);
  doc.setTextColor(30, 77, 59);
  doc.text(
    storeLabel ? `Gestor de Estoque de Sumos · ${storeLabel}` : 'Gestor de Estoque de Sumos',
    14,
    16
  );

  doc.setFontSize(12);
  doc.setTextColor(26, 36, 30);
  doc.text(title, 14, 24);

  doc.setFontSize(9);
  doc.setTextColor(91, 102, 95);
  doc.text(subtitle, 14, 30);

  let startY = 36;
  if (summaryLines && summaryLines.length > 0) {
    doc.setFontSize(9);
    doc.setTextColor(26, 36, 30);
    summaryLines.forEach((line, idx) => {
      doc.text(line, 14, startY + idx * 5);
    });
    startY += summaryLines.length * 5 + 4;
  }

  autoTable(doc, {
    startY,
    head: [headers],
    body: rows.map((r) => r.map((c) => String(c))),
    styles: {
      fontSize: 8.5,
      cellPadding: 2.5,
      textColor: [26, 36, 30],
    },
    headStyles: {
      fillColor: [30, 77, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [246, 245, 240],
    },
  });

  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setFontSize(8);
  doc.setTextColor(120, 125, 120);
  doc.text(
    'Ferramenta operacional independente — Não é um produto oficial da Honest Greens.',
    14,
    pageHeight - 10
  );

  doc.save(filename);
}
