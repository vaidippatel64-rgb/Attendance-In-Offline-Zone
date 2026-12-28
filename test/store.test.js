const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AttendanceStore, hashPin, verifyPinHash } = require('../src/store');

const SAMPLE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'offline-attendance-store-'));
}

async function cleanup(dir, store) {
  if (store) {
    await store.flush();
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

test('default bootstrap creates 30 students, default settings, and hashed default PIN', async () => {
  const prevPin = process.env.TEACHER_PIN;
  delete process.env.TEACHER_PIN;
  const dir = makeTempDir();
  let store;
  try {
    store = new AttendanceStore({ dataDir: dir });
    await store.flush();

    assert.equal(store.getRoster().length, 30);
    assert.equal(store.verifyTeacherPin('1234'), true);
    assert.equal(store.verifyTeacherPin('0000'), false);

    const publicSettings = store.getPublicSettings();
    assert.equal(publicSettings.portalTitle, 'Offline Attendance Portal');
    assert.equal('teacherPinHash' in publicSettings, false);
    assert.equal('teacherPin' in publicSettings, false);

    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert.match(saved.teacherPinHash, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
    assert.equal('teacherPin' in saved, false);
  } finally {
    if (prevPin === undefined) delete process.env.TEACHER_PIN;
    else process.env.TEACHER_PIN = prevPin;
    await cleanup(dir, store);
  }
});

test('bootstrap respects TEACHER_PIN environment variable on fresh dataDir', async () => {
  const prevPin = process.env.TEACHER_PIN;
  process.env.TEACHER_PIN = '987654';
  const dir = makeTempDir();
  let store;
  try {
    store = new AttendanceStore({ dataDir: dir });
    await store.flush();

    assert.equal(store.verifyTeacherPin('987654'), true);
    assert.equal(store.verifyTeacherPin('1234'), false);
  } finally {
    if (prevPin === undefined) delete process.env.TEACHER_PIN;
    else process.env.TEACHER_PIN = prevPin;
    await cleanup(dir, store);
  }
});

test('hashPin and verifyPinHash use random salts and reject invalid hashes', () => {
  const h1 = hashPin('2468');
  const h2 = hashPin('2468');
  assert.notEqual(h1, h2);
  assert.match(h1, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.equal(verifyPinHash('2468', h1), true);
  assert.equal(verifyPinHash(' 2468 ', h1), true);
  assert.equal(verifyPinHash('1357', h1), false);
  assert.equal(verifyPinHash('', h1), false);
  assert.equal(verifyPinHash('2468', 'plaintext'), false);
  assert.equal(verifyPinHash('2468', 'scrypt$onlytwo'), false);
  assert.equal(verifyPinHash('2468', 'scrypt$$'), false);
  assert.equal(verifyPinHash('2468', null), false);
});

test('migrates legacy plaintext teacherPin to scrypt hash and removes plaintext field', async () => {
  const dir = makeTempDir();
  let store;
  try {
    fs.writeFileSync(
      path.join(dir, 'settings.json'),
      JSON.stringify({
        portalTitle: 'Legacy Portal',
        collegeName: 'Legacy College',
        teacherPin: '5678'
      }),
      'utf8'
    );

    store = new AttendanceStore({ dataDir: dir });
    await store.flush();

    assert.equal(store.verifyTeacherPin('5678'), true);
    assert.equal(store.verifyTeacherPin('1234'), false);
    assert.equal(store.getPublicSettings().portalTitle, 'Legacy Portal');

    const persisted = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert.match(persisted.teacherPinHash, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
    assert.equal('teacherPin' in persisted, false);
  } finally {
    await cleanup(dir, store);
  }
});

test('updateTeacherPin validates length and persists across reload', async () => {
  const dir = makeTempDir();
  let store;
  let reloaded;
  try {
    store = new AttendanceStore({ dataDir: dir });
    assert.throws(() => store.updateTeacherPin('123'), /4 to 12/);
    assert.throws(() => store.updateTeacherPin('1234567890123'), /4 to 12/);

    store.updateTeacherPin('43210');
    await store.flush();

    assert.equal(store.verifyTeacherPin('43210'), true);
    assert.equal(store.verifyTeacherPin('1234'), false);

    reloaded = new AttendanceStore({ dataDir: dir });
    assert.equal(reloaded.verifyTeacherPin('43210'), true);
  } finally {
    await cleanup(dir, reloaded || store);
  }
});

test('updateBrandingSettings validates required fields and deduplicates/caps subjects', async () => {
  const dir = makeTempDir();
  let store;
  try {
    store = new AttendanceStore({ dataDir: dir });

    assert.throws(() => store.updateBrandingSettings({ portalTitle: '   ' }), /Portal Title/);
    assert.throws(() => store.updateBrandingSettings({ collegeName: '' }), /Institution/);

    const updated = store.updateBrandingSettings({
      portalTitle: ' Demo Portal ',
      collegeName: 'Demo Engineering College',
      departmentName: 'Computer Science',
      buildingName: 'Block C',
      defaultSubjects:
        'Algo, OS, algo, Networks, DBMS, Math, AI, ML, Cloud, Security, IoT, NLP, Compilers, Graphics, Extra'
    });

    await store.flush();

    assert.equal(updated.portalTitle, 'Demo Portal');
    assert.equal(updated.collegeName, 'Demo Engineering College');
    assert.equal(updated.departmentName, 'Computer Science');
    assert.equal(updated.buildingName, 'Block C');
    assert.equal(updated.defaultSubjects.length, 12);
    assert.equal(updated.defaultSubjects[0], 'Algo');
    assert.equal(updated.defaultSubjects[1], 'OS');
    assert.equal(updated.defaultSubjects.filter((s) => s.toLowerCase() === 'algo').length, 1);
    assert.equal('teacherPinHash' in updated, false);
  } finally {
    await cleanup(dir, store);
  }
});

test('importRosterCsv parses comma, tab, and pipe delimiters and rejects malformed input', async () => {
  const dir = makeTempDir();
  let store;
  let reloaded;
  try {
    store = new AttendanceStore({ dataDir: dir });

    const imported = store.importRosterCsv(
      [
        'Enrollment Number, Roll Number, Name',
        'EN001, 001, Alice Smith',
        'EN002\t002\tBob Jones',
        'EN003 | 003 | Carol Lee'
      ].join('\n')
    );
    await store.flush();

    assert.equal(imported.length, 3);
    assert.deepEqual(imported[0], { enrollmentNo: 'EN001', rollNo: '001', name: 'Alice Smith' });
    assert.deepEqual(imported[1], { enrollmentNo: 'EN002', rollNo: '002', name: 'Bob Jones' });
    assert.deepEqual(imported[2], { enrollmentNo: 'EN003', rollNo: '003', name: 'Carol Lee' });

    reloaded = new AttendanceStore({ dataDir: dir });
    assert.equal(reloaded.getRoster().length, 3);

    assert.throws(() => reloaded.importRosterCsv(''), /empty/i);
    assert.throws(() => reloaded.importRosterCsv('Enrollment, Roll, Name'), /No valid/i);
    assert.throws(() => reloaded.importRosterCsv('EN001, 001'), /3 columns/i);
    assert.throws(() => reloaded.importRosterCsv('EN001, , Alice'), /blank/i);
    assert.throws(
      () => reloaded.importRosterCsv('EN001, 001, Alice\nEN001, 002, Bob'),
      /Duplicate/i
    );
  } finally {
    await cleanup(dir, reloaded || store);
  }
});

test('session lifecycle and anti-proxy checks enforce code, student, device, and signature rules', async () => {
  const dir = makeTempDir();
  let store;
  try {
    store = new AttendanceStore({ dataDir: dir });
    store.importRosterCsv('EN101, 001, Asha Patel\nEN102, 002, Rohan Mehta\nEN103, 003, Priya Nair');

    // No open session
    const closedAttempt = store.submitStudentAttendance({
      enrollmentNo: 'EN101',
      boardCode: '111',
      signatureDataUrl: SAMPLE_PNG,
      deviceId: 'dev-1'
    });
    assert.equal(closedAttempt.ok, false);
    assert.equal(closedAttempt.status, 400);

    assert.throws(() => store.startSession({ subjectName: '  ' }), /required/i);

    const first = store.startSession({ subjectName: 'Physics', date: '2026-12-29', room: 'R101' });
    assert.match(first.boardCode, /^\d{3}$/);
    assert.equal(first.status, 'open');

    // Starting a second session auto-closes the first
    const second = store.startSession({ subjectName: 'Chemistry', date: '2026-12-29', room: 'R102' });
    assert.equal(store.getSessionById(first.id).status, 'closed');
    assert.equal(store.getActiveSession().id, second.id);

    // Regenerate / custom board code
    const rotated = store.regenerateCode(second.id);
    assert.match(rotated.boardCode, /^\d{3}$/);
    assert.throws(() => store.regenerateCode(second.id, '12'), /3 digits/i);
    assert.throws(() => store.regenerateCode(second.id, 'abc'), /3 digits/i);
    store.regenerateCode(second.id, '707');
    assert.equal(store.getActiveSession().boardCode, '707');

    // Wrong code
    const wrongCode = store.submitStudentAttendance({
      enrollmentNo: 'EN101',
      boardCode: '000',
      signatureDataUrl: SAMPLE_PNG,
      deviceId: 'dev-1'
    });
    assert.equal(wrongCode.ok, false);
    assert.equal(wrongCode.status, 403);

    // Unknown student
    const unknown = store.submitStudentAttendance({
      enrollmentNo: 'NOPE',
      boardCode: '707',
      signatureDataUrl: SAMPLE_PNG,
      deviceId: 'dev-1'
    });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.status, 404);

    // Invalid / missing / oversized signature
    const missingSig = store.submitStudentAttendance({
      enrollmentNo: 'EN101',
      boardCode: '707',
      signatureDataUrl: '',
      deviceId: 'dev-1'
    });
    assert.equal(missingSig.ok, false);
    assert.equal(missingSig.status, 400);

    const badSig = store.submitStudentAttendance({
      enrollmentNo: 'EN101',
      boardCode: '707',
      signatureDataUrl: 'data:image/jpeg;base64,AAAA',
      deviceId: 'dev-1'
    });
    assert.equal(badSig.ok, false);
    assert.equal(badSig.status, 400);

    const hugeSig = store.submitStudentAttendance({
      enrollmentNo: 'EN101',
      boardCode: '707',
      signatureDataUrl: 'data:image/png;base64,' + 'A'.repeat(350001),
      deviceId: 'dev-1'
    });
    assert.equal(hugeSig.ok, false);
    assert.equal(hugeSig.status, 400);

    // Valid submission
    const ok1 = store.submitStudentAttendance({
      enrollmentNo: 'EN101',
      boardCode: '707',
      signatureDataUrl: SAMPLE_PNG,
      deviceId: 'dev-1'
    });
    assert.equal(ok1.ok, true);
    assert.equal(ok1.status, 201);

    // Duplicate student returns 409 + existing entry
    const dupStudent = store.submitStudentAttendance({
      enrollmentNo: 'EN101',
      boardCode: '707',
      signatureDataUrl: SAMPLE_PNG,
      deviceId: 'dev-2'
    });
    assert.equal(dupStudent.ok, false);
    assert.equal(dupStudent.status, 409);
    assert.equal(dupStudent.entry.enrollmentNo, 'EN101');

    // Same device proxy attempt returns 409
    const dupDevice = store.submitStudentAttendance({
      enrollmentNo: 'EN102',
      boardCode: '707',
      signatureDataUrl: SAMPLE_PNG,
      deviceId: 'dev-1'
    });
    assert.equal(dupDevice.ok, false);
    assert.equal(dupDevice.status, 409);
    assert.match(dupDevice.error, /already marked/i);

    // Manual attendance (no signature) & duplicate rejection
    const manual1 = store.submitManualAttendance({
      sessionId: second.id,
      enrollmentNo: 'EN103'
    });
    assert.equal(manual1.ok, true);
    assert.equal(manual1.status, 201);
    assert.equal(manual1.entry.signatureDataUrl, '');

    const manualDup = store.submitManualAttendance({
      sessionId: second.id,
      enrollmentNo: 'EN103'
    });
    assert.equal(manualDup.ok, false);
    assert.equal(manualDup.status, 409);

    // Remove entry & close session
    assert.equal(store.removeEntry(second.id, 'EN103'), true);
    assert.equal(store.removeEntry(second.id, 'EN103'), false);

    const closed = store.closeSession(second.id);
    assert.equal(closed.status, 'closed');
    assert.equal(store.getActiveSession(), null);

    await store.flush();
  } finally {
    await cleanup(dir, store);
  }
});
