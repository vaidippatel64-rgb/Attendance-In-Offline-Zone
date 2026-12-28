const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_PUBLIC_SETTINGS = {
  portalTitle: 'Offline Attendance Portal',
  collegeName: 'Your Institution Name',
  departmentName: 'Department / Branch / Batch',
  buildingName: 'Main Building',
  defaultSubjects: ['Subject 1', 'Subject 2', 'Subject 3', 'Subject 4']
};

function hashPin(pin, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(pin), saltHex, 32).toString('hex');
  return `scrypt$${saltHex}$${derived}`;
}

function verifyPinHash(pin, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt$')) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3 || !parts[1] || !parts[2]) {
    return false;
  }
  try {
    const expectedBuf = Buffer.from(parts[2], 'hex');
    const actualBuf = crypto.scryptSync(String(pin || '').trim(), parts[1], expectedBuf.length);
    if (actualBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

function buildDefaultRoster(count = 30) {
  const roster = [];
  for (let i = 0; i < count; i++) {
    const rollNo = String(i + 1).padStart(3, '0');
    const enrollmentNo = `ENR${1001 + i}`;
    roster.push({
      enrollmentNo,
      rollNo,
      name: `Student ${rollNo}`
    });
  }
  return roster;
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.error(`Failed reading ${filePath}:`, err.message);
    return fallback;
  }
}

class AttendanceStore {
  constructor({ dataDir } = {}) {
    this.dataDir = dataDir || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
    this.rosterFile = path.join(this.dataDir, 'roster.json');
    this.sessionsFile = path.join(this.dataDir, 'sessions.json');
    this.settingsFile = path.join(this.dataDir, 'settings.json');
    this._writeChain = Promise.resolve();

    this._ensureDir();
    this.roster = readJsonSafe(this.rosterFile, null);
    if (!Array.isArray(this.roster) || this.roster.length === 0) {
      this.roster = buildDefaultRoster();
      this._atomicWriteJson(this.rosterFile, this.roster);
    }
    this.rosterMtimeMs = fs.existsSync(this.rosterFile) ? fs.statSync(this.rosterFile).mtimeMs : 0;

    this.sessions = readJsonSafe(this.sessionsFile, []);
    if (!Array.isArray(this.sessions)) {
      this.sessions = [];
    }

    const savedSettings = readJsonSafe(this.settingsFile, null);
    const merged = {
      ...DEFAULT_PUBLIC_SETTINGS,
      ...(savedSettings && typeof savedSettings === 'object' ? savedSettings : {})
    };
    if (!Array.isArray(merged.defaultSubjects)) {
      merged.defaultSubjects = [...DEFAULT_PUBLIC_SETTINGS.defaultSubjects];
    }

    let shouldPersistSettings = !fs.existsSync(this.settingsFile);
    if (typeof merged.teacherPinHash === 'string' && merged.teacherPinHash.startsWith('scrypt$')) {
      if ('teacherPin' in merged) {
        delete merged.teacherPin;
        shouldPersistSettings = true;
      }
    } else if (savedSettings && savedSettings.teacherPin !== undefined && String(savedSettings.teacherPin).trim() !== '') {
      merged.teacherPinHash = hashPin(String(savedSettings.teacherPin).trim());
      delete merged.teacherPin;
      shouldPersistSettings = true;
    } else {
      const initialPin = String(process.env.TEACHER_PIN || '1234').trim();
      merged.teacherPinHash = hashPin(initialPin);
      delete merged.teacherPin;
      shouldPersistSettings = true;
    }

    this.settings = merged;
    if (shouldPersistSettings) {
      this._atomicWriteJson(this.settingsFile, this.settings);
    }
  }

  _ensureDir() {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
  }

  _atomicWriteJson(filePath, data) {
    const payload = JSON.stringify(data, null, 2);
    this._writeChain = this._writeChain.then(() => {
      this._ensureDir();
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
      try {
        fs.writeFileSync(tmpPath, payload, 'utf8');
        fs.renameSync(tmpPath, filePath);
        if (filePath === this.rosterFile) {
          this.rosterMtimeMs = fs.statSync(filePath).mtimeMs;
        }
      } catch (err) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup failure
        }
        throw err;
      }
    }).catch((err) => {
      console.error(`Failed writing ${filePath}:`, err.message);
    });
    return this._writeChain;
  }

  async flush() {
    await this._writeChain;
  }

  getPublicSettings() {
    return {
      portalTitle: this.settings.portalTitle || DEFAULT_PUBLIC_SETTINGS.portalTitle,
      collegeName: this.settings.collegeName || DEFAULT_PUBLIC_SETTINGS.collegeName,
      departmentName: this.settings.departmentName || '',
      buildingName: this.settings.buildingName || DEFAULT_PUBLIC_SETTINGS.buildingName,
      defaultSubjects: Array.isArray(this.settings.defaultSubjects)
        ? this.settings.defaultSubjects
        : [...DEFAULT_PUBLIC_SETTINGS.defaultSubjects]
    };
  }

  updateBrandingSettings(input = {}) {
    const cleanText = (val, maxLen, fallback) => {
      if (val === undefined || val === null) return fallback;
      return String(val).trim().slice(0, maxLen);
    };

    const portalTitle = cleanText(input.portalTitle, 80, this.settings.portalTitle);
    const collegeName = cleanText(input.collegeName, 120, this.settings.collegeName);
    const departmentName = cleanText(input.departmentName, 120, this.settings.departmentName);
    const buildingName = cleanText(input.buildingName, 80, this.settings.buildingName);

    if (!portalTitle) {
      throw new Error('Portal Title cannot be empty.');
    }
    if (!collegeName) {
      throw new Error('Institution / College Name cannot be empty.');
    }

    let defaultSubjects = this.settings.defaultSubjects;
    if (input.defaultSubjects !== undefined) {
      const rawList = Array.isArray(input.defaultSubjects)
        ? input.defaultSubjects
        : String(input.defaultSubjects || '').split(/[\r\n,]+/);
      const seen = new Set();
      defaultSubjects = [];
      for (const item of rawList) {
        const clean = String(item || '').trim().slice(0, 60);
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        defaultSubjects.push(clean);
        if (defaultSubjects.length >= 12) break;
      }
    }

    this.settings = {
      ...this.settings,
      portalTitle,
      collegeName,
      departmentName,
      buildingName: buildingName || DEFAULT_PUBLIC_SETTINGS.buildingName,
      defaultSubjects
    };
    this._atomicWriteJson(this.settingsFile, this.settings);
    return this.getPublicSettings();
  }

  getRoster() {
    try {
      if (fs.existsSync(this.rosterFile)) {
        const mtime = fs.statSync(this.rosterFile).mtimeMs;
        if (mtime !== this.rosterMtimeMs) {
          const fresh = readJsonSafe(this.rosterFile, null);
          if (Array.isArray(fresh) && fresh.length > 0) {
            this.roster = fresh;
            this.rosterMtimeMs = mtime;
          }
        }
      }
    } catch {
      // keep cached roster on transient read error
    }
    return this.roster;
  }

  findStudent(enrollmentNo, rollNo) {
    const roster = this.getRoster();
    if (enrollmentNo) {
      const cleanEnroll = String(enrollmentNo).trim();
      const byEnroll = roster.find((s) => s.enrollmentNo === cleanEnroll);
      if (byEnroll) return byEnroll;
    }
    if (rollNo) {
      const cleanRoll = String(rollNo).trim().toLowerCase();
      return roster.find((s) => s.rollNo.toLowerCase() === cleanRoll);
    }
    return null;
  }

  importRosterCsv(csvText) {
    const lines = String(csvText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      throw new Error('Roster input is empty.');
    }

    const parsed = [];
    const seenEnroll = new Set();

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const parts = line.split(/[,\t|]/).map((p) => p.trim());
      if (parts.length < 3) {
        throw new Error(`Line ${idx + 1} needs 3 columns: Enrollment No, Roll No, Name`);
      }
      const [enrollmentNo, rollNo, ...nameParts] = parts;
      const name = nameParts.join(' ').trim();

      if (
        idx === 0 &&
        /enroll/i.test(enrollmentNo) &&
        /roll/i.test(rollNo) &&
        /name/i.test(name)
      ) {
        continue;
      }

      if (!enrollmentNo || !rollNo || !name) {
        throw new Error(`Line ${idx + 1} has blank fields.`);
      }
      if (seenEnroll.has(enrollmentNo)) {
        throw new Error(`Duplicate Enrollment Number on line ${idx + 1}: ${enrollmentNo}`);
      }
      seenEnroll.add(enrollmentNo);
      parsed.push({ enrollmentNo, rollNo, name });
    }

    if (parsed.length === 0) {
      throw new Error('No valid student rows found.');
    }

    this.roster = parsed;
    this._atomicWriteJson(this.rosterFile, this.roster);
    return this.roster;
  }

  getActiveSession() {
    return this.sessions.find((s) => s.status === 'open') || null;
  }

  getSessionById(sessionId) {
    return this.sessions.find((s) => s.id === sessionId) || null;
  }

  listSessions() {
    const total = this.getRoster().length;
    return this.sessions.map((s) => ({
      id: s.id,
      subjectName: s.subjectName,
      date: s.date,
      room: s.room,
      facultyName: s.facultyName,
      boardCode: s.boardCode,
      status: s.status,
      createdAt: s.createdAt,
      closedAt: s.closedAt,
      presentCount: s.entries.length,
      totalStudents: total
    }));
  }

  generateBoardCode(excludeCode = '') {
    const easyCodes = [
      '000', '111', '222', '333', '444', '555', '666', '777', '888', '999',
      '100', '200', '300', '400', '500', '600', '700', '800', '900',
      '101', '202', '303', '404', '505', '606', '707', '808', '909',
      '123', '234', '345', '456', '567', '678', '789',
      '110', '220', '330', '440', '550', '660', '770', '880', '990',
      '112', '223', '334', '445', '556', '667', '778', '889'
    ];
    const pool = easyCodes.filter((c) => c !== excludeCode);
    return pool[crypto.randomInt(0, pool.length)];
  }

  startSession({ subjectName, date, room, facultyName = '' }) {
    const cleanSubject = String(subjectName || '').trim();
    if (!cleanSubject) {
      throw new Error('Subject Name is required.');
    }

    const cleanDate = String(date || '').trim() || new Date().toISOString().slice(0, 10);
    const defaultRoom = this.settings.buildingName || DEFAULT_PUBLIC_SETTINGS.buildingName;

    const now = new Date().toISOString();
    for (const s of this.sessions) {
      if (s.status === 'open') {
        s.status = 'closed';
        s.closedAt = now;
      }
    }

    const session = {
      id: `sess_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      subjectName: cleanSubject,
      date: cleanDate,
      room: String(room || defaultRoom).trim(),
      facultyName: String(facultyName || '').trim(),
      boardCode: this.generateBoardCode(),
      status: 'open',
      createdAt: now,
      closedAt: null,
      entries: []
    };

    this.sessions.unshift(session);
    this._atomicWriteJson(this.sessionsFile, this.sessions);
    return session;
  }

  regenerateCode(sessionId, customCode) {
    const session = sessionId ? this.getSessionById(sessionId) : this.getActiveSession();
    if (!session || session.status !== 'open') {
      throw new Error('No open session found.');
    }
    if (customCode !== undefined && customCode !== null && String(customCode).trim() !== '') {
      const clean = String(customCode).trim();
      if (!/^\d{3}$/.test(clean)) {
        throw new Error('Code must be exactly 3 digits (e.g. 111, 222, 000).');
      }
      session.boardCode = clean;
    } else {
      session.boardCode = this.generateBoardCode(session.boardCode);
    }
    this._atomicWriteJson(this.sessionsFile, this.sessions);
    return session;
  }

  closeSession(sessionId) {
    const session = sessionId ? this.getSessionById(sessionId) : this.getActiveSession();
    if (!session) {
      throw new Error('Session not found.');
    }
    session.status = 'closed';
    session.closedAt = new Date().toISOString();
    this._atomicWriteJson(this.sessionsFile, this.sessions);
    return session;
  }

  validateSignature(signatureDataUrl, required = true) {
    if (!signatureDataUrl) {
      if (required) throw new Error('Please draw your signature before submitting.');
      return '';
    }
    const clean = String(signatureDataUrl).trim();
    if (!clean.startsWith('data:image/png;base64,')) {
      throw new Error('Invalid signature format.');
    }
    if (clean.length > 350000) {
      throw new Error('Signature image is too large.');
    }
    return clean;
  }

  submitStudentAttendance({ enrollmentNo, rollNo, boardCode, signatureDataUrl, deviceId }) {
    const session = this.getActiveSession();
    if (!session) {
      return { ok: false, status: 400, error: 'Attendance is currently closed.' };
    }

    const cleanCode = String(boardCode || '').trim();
    if (cleanCode !== session.boardCode) {
      return { ok: false, status: 403, error: 'Wrong Blackboard Code. Check the code on the board.' };
    }

    const student = this.findStudent(enrollmentNo, rollNo);
    if (!student) {
      return { ok: false, status: 404, error: 'Student not found in class roster.' };
    }

    const existingStudent = session.entries.find(
      (e) => e.enrollmentNo === student.enrollmentNo
    );
    if (existingStudent) {
      return {
        ok: false,
        status: 409,
        error: `Attendance already marked for ${student.name} (${student.rollNo}).`,
        entry: existingStudent
      };
    }

    const cleanDeviceId = String(deviceId || '').trim();
    if (cleanDeviceId) {
      const existingDevice = session.entries.find(
        (e) => e.deviceId && e.deviceId === cleanDeviceId
      );
      if (existingDevice) {
        return {
          ok: false,
          status: 409,
          error: `This phone already marked attendance for Roll ${existingDevice.rollNo} (${existingDevice.name}).`
        };
      }
    }

    let validSig;
    try {
      validSig = this.validateSignature(signatureDataUrl, true);
    } catch (err) {
      return { ok: false, status: 400, error: err.message };
    }

    const entry = {
      enrollmentNo: student.enrollmentNo,
      rollNo: student.rollNo,
      name: student.name,
      signatureDataUrl: validSig,
      deviceId: cleanDeviceId,
      markedAt: new Date().toISOString(),
      source: 'student'
    };

    session.entries.push(entry);
    this._atomicWriteJson(this.sessionsFile, this.sessions);

    return { ok: true, status: 201, entry, session };
  }

  submitManualAttendance({ sessionId, enrollmentNo, rollNo, signatureDataUrl }) {
    const session = sessionId ? this.getSessionById(sessionId) : this.getActiveSession();
    if (!session) {
      return { ok: false, status: 404, error: 'Session not found.' };
    }

    const student = this.findStudent(enrollmentNo, rollNo);
    if (!student) {
      return { ok: false, status: 404, error: 'Student not found in class roster.' };
    }

    const existing = session.entries.find((e) => e.enrollmentNo === student.enrollmentNo);
    if (existing) {
      return { ok: false, status: 409, error: `${student.name} is already marked present.` };
    }

    let validSig = '';
    try {
      validSig = this.validateSignature(signatureDataUrl, false);
    } catch (err) {
      return { ok: false, status: 400, error: err.message };
    }

    const entry = {
      enrollmentNo: student.enrollmentNo,
      rollNo: student.rollNo,
      name: student.name,
      signatureDataUrl: validSig,
      deviceId: 'teacher-manual',
      markedAt: new Date().toISOString(),
      source: 'manual'
    };

    session.entries.push(entry);
    this._atomicWriteJson(this.sessionsFile, this.sessions);
    return { ok: true, status: 201, entry };
  }

  removeEntry(sessionId, enrollmentNo) {
    const session = this.getSessionById(sessionId);
    if (!session) return false;
    const before = session.entries.length;
    session.entries = session.entries.filter((e) => e.enrollmentNo !== enrollmentNo);
    if (session.entries.length !== before) {
      this._atomicWriteJson(this.sessionsFile, this.sessions);
      return true;
    }
    return false;
  }

  verifyTeacherPin(pin) {
    return verifyPinHash(pin, this.settings.teacherPinHash);
  }

  updateTeacherPin(newPin) {
    const clean = String(newPin || '').trim();
    if (clean.length < 4 || clean.length > 12) {
      throw new Error('PIN must be 4 to 12 characters.');
    }
    this.settings.teacherPinHash = hashPin(clean);
    delete this.settings.teacherPin;
    this._atomicWriteJson(this.settingsFile, this.settings);
    return true;
  }
}

module.exports = { AttendanceStore, hashPin, verifyPinHash };
