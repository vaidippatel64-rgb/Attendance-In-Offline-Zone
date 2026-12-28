const PDFDocument = require('pdfkit');

function decodePngDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix)) return null;
  try {
    return Buffer.from(dataUrl.slice(prefix.length), 'base64');
  } catch {
    return null;
  }
}

function sortByRoll(a, b) {
  const numA = parseInt(a.rollNo, 10);
  const numB = parseInt(b.rollNo, 10);
  if (!Number.isNaN(numA) && !Number.isNaN(numB) && numA !== numB) {
    return numA - numB;
  }
  return String(a.enrollmentNo).localeCompare(String(b.enrollmentNo));
}

function buildRows(session, roster, mode = 'all') {
  const entryMap = new Map(session.entries.map((e) => [e.enrollmentNo, e]));

  if (mode === 'present') {
    return [...session.entries].sort(sortByRoll).map((entry) => ({
      enrollmentNo: entry.enrollmentNo,
      rollNo: entry.rollNo,
      name: entry.name,
      signatureDataUrl: entry.signatureDataUrl,
      status: 'Present'
    }));
  }

  const rows = [...roster].sort(sortByRoll).map((student) => {
    const entry = entryMap.get(student.enrollmentNo);
    return {
      enrollmentNo: student.enrollmentNo,
      rollNo: student.rollNo,
      name: student.name,
      signatureDataUrl: entry ? entry.signatureDataUrl : '',
      status: entry ? 'Present' : 'Absent'
    };
  });

  // Include any marked student whose roster entry might have been edited later
  const rosterSet = new Set(roster.map((s) => s.enrollmentNo));
  for (const entry of session.entries) {
    if (!rosterSet.has(entry.enrollmentNo)) {
      rows.push({
        enrollmentNo: entry.enrollmentNo,
        rollNo: entry.rollNo,
        name: entry.name,
        signatureDataUrl: entry.signatureDataUrl,
        status: 'Present'
      });
    }
  }

  return rows;
}

function streamAttendancePdf(res, { session, roster, settings, mode = 'all' }) {
  const rows = buildRows(session, roster, mode);
  const presentCount = session.entries.length;
  const totalCount = roster.length;

  const doc = new PDFDocument({
    size: 'A4',
    margin: 36,
    bufferPages: true
  });

  const safeSubject = session.subjectName.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const filename = `Attendance_${safeSubject}_${session.date}.pdf`;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);

  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right; // ~523pt
  const leftX = doc.page.margins.left;
  const cols = [
    { key: 'enrollmentNo', label: 'Enrollment Number', width: 115, align: 'left' },
    { key: 'rollNo', label: 'Roll No.', width: 55, align: 'center' },
    { key: 'name', label: 'Name', width: 220, align: 'left' },
    { key: 'sign', label: 'Sign', width: pageWidth - 115 - 55 - 220, align: 'center' }
  ];

  const rowHeight = 28;
  const headerRowHeight = 24;
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 26;

  function drawHeader() {
    doc
      .font('Helvetica-Bold')
      .fontSize(13)
      .fillColor('#0f172a')
      .text(settings.collegeName || 'L.D. College of Engineering, Ahmedabad', leftX, 32, {
        width: pageWidth,
        align: 'center'
      });

    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#475569')
      .text(settings.departmentName || 'B.Tech Electrical Engineering (Anexee Building)', leftX, 49, {
        width: pageWidth,
        align: 'center'
      });

    const boxY = 68;
    doc
      .roundedRect(leftX, boxY, pageWidth, 44, 4)
      .fillAndStroke('#f8fafc', '#cbd5e1');

    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9.5);
    doc.text(`Subject: `, leftX + 10, boxY + 9, { continued: true });
    doc.font('Helvetica').text(session.subjectName, { width: 250 });

    doc.font('Helvetica-Bold').text(`Date: `, leftX + 320, boxY + 9, { continued: true });
    doc.font('Helvetica').text(session.date);

    doc.font('Helvetica-Bold').text(`Room / Faculty: `, leftX + 10, boxY + 25, { continued: true });
    const roomFaculty = [session.room || 'Anexee Building', session.facultyName].filter(Boolean).join(' • ');
    doc.font('Helvetica').text(roomFaculty);

    doc.font('Helvetica-Bold').text(`Present: `, leftX + 320, boxY + 25, { continued: true });
    doc.font('Helvetica').text(`${presentCount} / ${totalCount} (${mode === 'present' ? 'Present Only' : 'Full Register'})`);

    return boxY + 54;
  }

  function drawTableHeader(y) {
    let x = leftX;
    doc.rect(leftX, y, pageWidth, headerRowHeight).fillAndStroke('#1e293b', '#1e293b');
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#ffffff');

    for (const col of cols) {
      doc.text(col.label, x + 6, y + 7, {
        width: col.width - 12,
        align: col.align
      });
      x += col.width;
    }
    return y + headerRowHeight;
  }

  let y = drawHeader();
  y = drawTableHeader(y);

  for (let i = 0; i < rows.length; i++) {
    if (y + rowHeight > bottomLimit) {
      doc.addPage();
      y = drawTableHeader(doc.page.margins.top);
    }

    const row = rows[i];
    const bgColor = i % 2 === 0 ? '#ffffff' : '#f8fafc';
    doc.rect(leftX, y, pageWidth, rowHeight).fillAndStroke(bgColor, '#cbd5e1');

    let x = leftX;
    // Vertical column borders
    for (let c = 0; c < cols.length - 1; c++) {
      x += cols[c].width;
      doc
        .moveTo(x, y)
        .lineTo(x, y + rowHeight)
        .strokeColor('#cbd5e1')
        .lineWidth(0.6)
        .stroke();
    }

    x = leftX;
    doc.font('Helvetica').fontSize(9).fillColor('#0f172a');
    doc.text(row.enrollmentNo, x + 6, y + 9, {
      width: cols[0].width - 12,
      align: cols[0].align,
      ellipsis: true,
      lineBreak: false
    });
    x += cols[0].width;

    doc.font('Helvetica-Bold').text(row.rollNo, x + 4, y + 9, {
      width: cols[1].width - 8,
      align: cols[1].align,
      lineBreak: false
    });
    x += cols[1].width;

    doc.font('Helvetica').text(row.name, x + 6, y + 9, {
      width: cols[2].width - 12,
      align: cols[2].align,
      ellipsis: true,
      lineBreak: false
    });
    x += cols[2].width;

    const imgBuf = decodePngDataUrl(row.signatureDataUrl);
    if (imgBuf) {
      try {
        doc.image(imgBuf, x + 8, y + 3, {
          fit: [cols[3].width - 16, rowHeight - 6],
          align: 'center',
          valign: 'center'
        });
      } catch {
        doc.fontSize(8).fillColor('#0f766e').text('Signed', x + 6, y + 9, {
          width: cols[3].width - 12,
          align: 'center'
        });
      }
    } else if (row.status === 'Present') {
      doc.fontSize(8).fillColor('#0f766e').text('Marked (Manual)', x + 6, y + 9, {
        width: cols[3].width - 12,
        align: 'center'
      });
    } else {
      doc.fontSize(8).fillColor('#94a3b8').text('Absent', x + 6, y + 9, {
        width: cols[3].width - 12,
        align: 'center'
      });
    }

    y += rowHeight;
  }

  // Add page numbers & footer
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#64748b')
      .text(
        `Generated offline via Anexee Attendance Portal  |  Page ${i + 1} of ${range.count}`,
        leftX,
        doc.page.height - 26,
        { width: pageWidth, align: 'center' }
      );
  }

  doc.end();
}

module.exports = { streamAttendancePdf, buildRows };
