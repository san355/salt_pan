const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');

/**
 * Generate an Excel (.xlsx) Buffer with SBM Group header, metadata, columns, rows, totals, and sign-off footer.
 */
async function generateExcelBuffer({
  orgName = 'SBM Group',
  reportTitle,
  dateRangeText,
  saltpanScopeText = 'All Saltpans',
  columns = [],
  rows = [],
  totals = {},
  preparedBy = 'System User',
  verifiedBy = 'Operations Manager',
  approvedBy = 'Managing Director',
}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = orgName;
  wb.created = new Date();

  const sheet = wb.addWorksheet(reportTitle.slice(0, 31));

  const colCount = Math.max(columns.length, 4);
  sheet.mergeCells(1, 1, 1, colCount);
  sheet.getCell(1, 1).value = `${orgName.toUpperCase()} — SBM SALTPAN ERP`;
  sheet.getCell(1, 1).font = { size: 14, bold: true, color: { argb: 'FF0F2942' } };

  sheet.mergeCells(2, 1, 2, colCount);
  sheet.getCell(2, 1).value = reportTitle;
  sheet.getCell(2, 1).font = { size: 12, bold: true, color: { argb: 'FF0D6E6E' } };

  sheet.mergeCells(3, 1, 3, colCount);
  sheet.getCell(3, 1).value = `Period: ${dateRangeText}   |   Scope: ${saltpanScopeText}   |   Generated: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`;
  sheet.getCell(3, 1).font = { size: 9, color: { argb: 'FF475569' } };

  const headerRowIdx = 5;
  const headerRow = sheet.getRow(headerRowIdx);
  columns.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = col.label;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2942' } };
    cell.alignment = { vertical: 'middle', horizontal: col.align || 'left' };
    sheet.getColumn(i + 1).width = col.width || 18;
  });
  headerRow.height = 24;

  let currentRow = headerRowIdx + 1;
  rows.forEach((r, idx) => {
    const rowObj = sheet.getRow(currentRow++);
    columns.forEach((col, i) => {
      const val = r[col.key];
      const cell = rowObj.getCell(i + 1);
      cell.value = val !== undefined && val !== null ? val : '-';
      cell.alignment = { horizontal: col.align || 'left', vertical: 'middle' };
      if (idx % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
    });
  });

  if (Object.keys(totals).length > 0) {
    const totalRow = sheet.getRow(currentRow++);
    columns.forEach((col, i) => {
      const cell = totalRow.getCell(i + 1);
      if (i === 0) {
        cell.value = 'TOTAL';
      } else if (totals[col.key] !== undefined) {
        cell.value = totals[col.key];
      } else {
        cell.value = '';
      }
      cell.font = { bold: true, color: { argb: 'FF0F2942' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      cell.alignment = { horizontal: col.align || 'left' };
    });
  }

  currentRow += 2;
  sheet.getCell(currentRow, 1).value = `Prepared by: ${preparedBy}`;
  sheet.getCell(currentRow, 2).value = `Verified by: ${verifiedBy}`;
  sheet.getCell(currentRow, 3).value = `Approved by: ${approvedBy}`;
  sheet.getRow(currentRow).font = { bold: true, size: 10 };

  return wb.xlsx.writeBuffer();
}

/**
 * Generate a clean landscape PDF Buffer using PDFKit.
 */
function generatePdfBuffer({
  orgName = 'SBM Group',
  reportTitle,
  dateRangeText,
  saltpanScopeText = 'All Saltpans',
  columns = [],
  rows = [],
  totals = {},
  preparedBy = 'System User',
  verifiedBy = 'Operations Manager',
  approvedBy = 'Managing Director',
}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 32 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 64;

    // Header
    doc.fillColor('#0F2942').fontSize(15).font('Helvetica-Bold').text(`${orgName.toUpperCase()} — SBM SALTPAN ERP`);
    doc.fillColor('#0D6E6E').fontSize(12).text(reportTitle);
    doc.fillColor('#475569').fontSize(8.5).font('Helvetica')
      .text(`Period: ${dateRangeText}   |   Scope: ${saltpanScopeText}   |   Generated: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`);
    doc.moveDown(0.7);

    const colCount = Math.max(columns.length, 1);
    const colWidth = pageWidth / colCount;

    const drawHeader = (yPos) => {
      doc.rect(32, yPos, pageWidth, 20).fill('#0F2942');
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5);
      columns.forEach((col, idx) => {
        doc.text(String(col.label), 35 + idx * colWidth, yPos + 6, {
          width: colWidth - 6,
          align: col.align || 'left',
          ellipsis: true,
        });
      });
      return yPos + 20;
    };

    let y = drawHeader(doc.y);

    const drawRow = (rowObj, isTotal = false, rowIndex = 0) => {
      if (y > doc.page.height - 65) {
        doc.addPage();
        y = drawHeader(32);
      }
      if (isTotal) {
        doc.rect(32, y, pageWidth, 18).fill('#E2E8F0');
        doc.fillColor('#0F2942').font('Helvetica-Bold').fontSize(7.5);
      } else {
        if (rowIndex % 2 === 1) {
          doc.rect(32, y, pageWidth, 17).fill('#F8FAFC');
        }
        doc.fillColor('#1E293B').font('Helvetica').fontSize(7.2);
      }

      columns.forEach((col, idx) => {
        const val = isTotal ? (idx === 0 ? 'TOTAL' : (totals[col.key] ?? '')) : (rowObj[col.key] ?? '-');
        doc.text(String(val), 35 + idx * colWidth, y + 5, {
          width: colWidth - 6,
          align: col.align || 'left',
          ellipsis: true,
        });
      });
      y += isTotal ? 18 : 17;
    };

    if (rows.length === 0) {
      doc.fillColor('#64748B').fontSize(9).text('No records found for selected filters.', 35, y + 10);
      y += 28;
    } else {
      rows.forEach((r, idx) => drawRow(r, false, idx));
      if (Object.keys(totals).length > 0) {
        drawRow(totals, true, 0);
      }
    }

    if (y > doc.page.height - 55) {
      doc.addPage();
      y = 40;
    } else {
      y += 18;
    }

    doc.fillColor('#0F2942').font('Helvetica-Bold').fontSize(8.5);
    doc.text(`Prepared by: ${preparedBy}`, 32, y);
    doc.text(`Verified by: ${verifiedBy}`, 280, y);
    doc.text(`Approved by: ${approvedBy}`, 540, y);

    doc.end();
  });
}

module.exports = { generateExcelBuffer, generatePdfBuffer };
