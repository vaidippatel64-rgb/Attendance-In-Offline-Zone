const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');

const SAMPLE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function withServer(fn) {
  const prevPin = process.env.TEACHER_PIN;
  delete process.env.TEACHER_PIN;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-attendance-api-'));
  const { app, store } = createApp({ dataDir, port: 0 });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn({ baseUrl, store, dataDir });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await store.flush();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (prevPin === undefined) delete process.env.TEACHER_PIN;
    else process.env.TEACHER_PIN = prevPin;
  }
}

function teacherHeaders(pin = '1234') {
  return {
    'Content-Type': 'application/json',
    'x-teacher-pin': pin
  };
}

test('health endpoint, static pages, and HTTP security headers', async () => {
  await withServer(async ({ baseUrl }) => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.equal(health.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(health.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(health.headers.get('x-powered-by'), null);

    const body = await health.json();
    assert.equal(body.ok, true);
    assert.equal(typeof body.uptimeSec, 'number');

    const studentHtml = await fetch(`${baseUrl}/`);
    assert.equal(studentHtml.status, 200);
    assert.match(studentHtml.headers.get('content-type'), /text\/html/);

    const teacherHtml = await fetch(`${baseUrl}/teacher`);
    assert.equal(teacherHtml.status, 200);
    assert.match(teacherHtml.headers.get('content-type'), /text\/html/);
  });
});

test('teacher auth requires PIN and locks out after 5 failed login attempts', async () => {
  await withServer(async ({ baseUrl }) => {
    const unauth = await fetch(`${baseUrl}/api/teacher/state`);
    assert.equal(unauth.status, 401);

    for (let i = 0; i < 4; i++) {
      const res = await fetch(`${baseUrl}/api/teacher/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '9999' })
      });
      assert.equal(res.status, 401);
    }

    const fifth = await fetch(`${baseUrl}/api/teacher/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '9999' })
    });
    assert.equal(fifth.status, 429);

    // Even valid PIN is blocked while locked out
    const whileLocked = await fetch(`${baseUrl}/api/teacher/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' })
    });
    assert.equal(whileLocked.status, 429);
  });
});

test('teacher can login, rotate PIN, update branding, and import CSV roster', async () => {
  await withServer(async ({ baseUrl }) => {
    const login = await fetch(`${baseUrl}/api/teacher/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' })
    });
    assert.equal(login.status, 200);

    const pinRes = await fetch(`${baseUrl}/api/teacher/pin`, {
      method: 'POST',
      headers: teacherHeaders('1234'),
      body: JSON.stringify({ newPin: '5678' })
    });
    assert.equal(pinRes.status, 200);

    const oldAuth = await fetch(`${baseUrl}/api/teacher/state`, {
      headers: { 'x-teacher-pin': '1234' }
    });
    assert.equal(oldAuth.status, 401);

    const newAuth = await fetch(`${baseUrl}/api/teacher/state`, {
      headers: { 'x-teacher-pin': '5678' }
    });
    assert.equal(newAuth.status, 200);

    const settingsRes = await fetch(`${baseUrl}/api/teacher/settings`, {
      method: 'POST',
      headers: teacherHeaders('5678'),
      body: JSON.stringify({
        portalTitle: 'Test Campus Portal',
        collegeName: 'Test Engineering Institute',
        departmentName: 'ECE Department',
        buildingName: 'Block A',
        defaultSubjects: 'Signals, VLSI, Embedded'
      })
    });
    assert.equal(settingsRes.status, 200);

    const info = await (await fetch(`${baseUrl}/api/info`)).json();
    assert.equal(info.portalTitle, 'Test Campus Portal');
    assert.equal(info.collegeName, 'Test Engineering Institute');
    assert.deepEqual(info.defaultSubjects, ['Signals', 'VLSI', 'Embedded']);
    assert.match(info.qrDataUrl, /^data:image\/png;base64,/);
    assert.equal('teacherPinHash' in info, false);

    const badImport = await fetch(`${baseUrl}/api/teacher/roster/import`, {
      method: 'POST',
      headers: teacherHeaders('5678'),
      body: JSON.stringify({ csvText: 'only-one-column' })
    });
    assert.equal(badImport.status, 400);

    const goodImport = await fetch(`${baseUrl}/api/teacher/roster/import`, {
      method: 'POST',
      headers: teacherHeaders('5678'),
      body: JSON.stringify({
        csvText: [
          'Enrollment, Roll, Name',
          'CS101, 001, Aarav Sharma',
          'CS102, 002, Diya Patel',
          'CS103, 003, Kabir Verma'
        ].join('\n')
      })
    });
    assert.equal(goodImport.status, 200);
    const importBody = await goodImport.json();
    assert.equal(importBody.count, 3);

    const rosterBody = await (await fetch(`${baseUrl}/api/roster`)).json();
    assert.equal(rosterBody.students.length, 3);
  });
});

test('attendance workflow, anti-proxy protections, manual entry, delete, and CSV/PDF exports', async () => {
  await withServer(async ({ baseUrl }) => {
    // Seed 4-student roster
    const importRes = await fetch(`${baseUrl}/api/teacher/roster/import`, {
      method: 'POST',
      headers: teacherHeaders(),
      body: JSON.stringify({
        csvText: [
          'CS201, 001, Aarav Sharma',
          'CS202, 002, Diya Patel',
          'CS203, 003, Kabir Verma',
          'CS204, 004, Meera Iyer'
        ].join('\n')
      })
    });
    assert.equal(importRes.status, 200);

    // Closed session rejects submit
    const closedSubmit = await fetch(`${baseUrl}/api/attendance/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrollmentNo: 'CS201',
        boardCode: '404',
        signatureDataUrl: SAMPLE_PNG,
        deviceId: 'phone-A'
      })
    });
    assert.equal(closedSubmit.status, 400);

    // Start session & set custom board code
    const startRes = await fetch(`${baseUrl}/api/teacher/session/start`, {
      method: 'POST',
      headers: teacherHeaders(),
      body: JSON.stringify({
        subjectName: 'Data Structures',
        date: '2026-12-29',
        room: 'LH-204',
        facultyName: 'Prof. R. Sharma'
      })
    });
    assert.equal(startRes.status, 201);
    const { session } = await startRes.json();

    const codeRes = await fetch(`${baseUrl}/api/teacher/session/code`, {
      method: 'POST',
      headers: teacherHeaders(),
      body: JSON.stringify({ sessionId: session.id, customCode: '404' })
    });
    assert.equal(codeRes.status, 200);

    // Wrong code -> 403
    const wrongCode = await fetch(`${baseUrl}/api/attendance/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrollmentNo: 'CS201',
        boardCode: '123',
        signatureDataUrl: SAMPLE_PNG,
        deviceId: 'phone-A'
      })
    });
    assert.equal(wrongCode.status, 403);

    // Valid student 1 on phone-A -> 201
    const sub1 = await fetch(`${baseUrl}/api/attendance/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrollmentNo: 'CS201',
        boardCode: '404',
        signatureDataUrl: SAMPLE_PNG,
        deviceId: 'phone-A'
      })
    });
    assert.equal(sub1.status, 201);

    // Duplicate student from phone-B -> 409
    const dupStudent = await fetch(`${baseUrl}/api/attendance/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrollmentNo: 'CS201',
        boardCode: '404',
        signatureDataUrl: SAMPLE_PNG,
        deviceId: 'phone-B'
      })
    });
    assert.equal(dupStudent.status, 409);

    // Proxy attempt: phone-A for student 2 -> 409
    const proxyAttempt = await fetch(`${baseUrl}/api/attendance/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrollmentNo: 'CS202',
        boardCode: '404',
        signatureDataUrl: SAMPLE_PNG,
        deviceId: 'phone-A'
      })
    });
    assert.equal(proxyAttempt.status, 409);

    // Valid student 2 on phone-B -> 201
    const sub2 = await fetch(`${baseUrl}/api/attendance/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrollmentNo: 'CS202',
        boardCode: '404',
        signatureDataUrl: SAMPLE_PNG,
        deviceId: 'phone-B'
      })
    });
    assert.equal(sub2.status, 201);

    // Manual entry for student 3 -> 201, delete -> 200, second delete -> 404, re-add -> 201
    const manualAdd = await fetch(`${baseUrl}/api/teacher/attendance/manual`, {
      method: 'POST',
      headers: teacherHeaders(),
      body: JSON.stringify({ sessionId: session.id, enrollmentNo: 'CS203' })
    });
    assert.equal(manualAdd.status, 201);

    const del1 = await fetch(`${baseUrl}/api/teacher/attendance/${session.id}/CS203`, {
      method: 'DELETE',
      headers: { 'x-teacher-pin': '1234' }
    });
    assert.equal(del1.status, 200);

    const del2 = await fetch(`${baseUrl}/api/teacher/attendance/${session.id}/CS203`, {
      method: 'DELETE',
      headers: { 'x-teacher-pin': '1234' }
    });
    assert.equal(del2.status, 404);

    const manualReAdd = await fetch(`${baseUrl}/api/teacher/attendance/manual`, {
      method: 'POST',
      headers: teacherHeaders(),
      body: JSON.stringify({ sessionId: session.id, enrollmentNo: 'CS203' })
    });
    assert.equal(manualReAdd.status, 201);

    // Exports require auth and valid sessionId
    const exportNoPin = await fetch(`${baseUrl}/api/teacher/export/csv/${session.id}`);
    assert.equal(exportNoPin.status, 401);

    const exportMissing = await fetch(`${baseUrl}/api/teacher/export/pdf/missing_id`, {
      headers: { 'x-teacher-pin': '1234' }
    });
    assert.equal(exportMissing.status, 404);

    // CSV export (mode=all via header and via ?pin= query)
    const csvHeaderRes = await fetch(
      `${baseUrl}/api/teacher/export/csv/${session.id}?mode=all`,
      { headers: { 'x-teacher-pin': '1234' } }
    );
    assert.equal(csvHeaderRes.status, 200);
    assert.match(csvHeaderRes.headers.get('content-type'), /text\/csv/);
    const csvRaw = Buffer.from(await csvHeaderRes.arrayBuffer());
    assert.deepEqual([...csvRaw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    const csvAll = csvRaw.toString('utf8');
    assert.equal(csvAll.startsWith('\uFEFF'), true);
    assert.match(csvAll, /Signed \(Present\)/);
    assert.match(csvAll, /Present \(Manual\)/);
    assert.match(csvAll, /Absent/);

    const csvQueryRes = await fetch(
      `${baseUrl}/api/teacher/export/csv/${session.id}?mode=present&pin=1234`
    );
    assert.equal(csvQueryRes.status, 200);
    const csvPresent = await csvQueryRes.text();
    assert.match(csvPresent, /Signed \(Present\)/);
    assert.match(csvPresent, /Present \(Manual\)/);
    assert.doesNotMatch(csvPresent, /"Absent"/);

    // PDF export (mode=all and mode=present)
    for (const mode of ['all', 'present']) {
      const pdfRes = await fetch(
        `${baseUrl}/api/teacher/export/pdf/${session.id}?mode=${mode}&pin=1234`
      );
      assert.equal(pdfRes.status, 200);
      assert.match(pdfRes.headers.get('content-type'), /application\/pdf/);
      const buf = Buffer.from(await pdfRes.arrayBuffer());
      assert.ok(buf.length > 1000, `Expected PDF > 1000 bytes, got ${buf.length}`);
      assert.equal(buf.subarray(0, 5).toString('latin1'), '%PDF-');
      assert.match(buf.subarray(-32).toString('latin1'), /%%EOF/);
    }
  });
});
