const os = require('os');
const path = require('path');
const express = require('express');
const QRCode = require('qrcode');
const { AttendanceStore } = require('./src/store');
const { streamAttendancePdf, buildRows } = require('./src/pdf');

const PORT = Number(process.env.PORT || 4040);

function scoreInterface(name, ip) {
  const n = name.toLowerCase();
  let score = 0;
  if (/^(wlan|swlan|wi-fi|wifi|ap|en|eth)/.test(n)) score += 100;
  if (/virtual|vmware|vbox|hyper-v|wsl|veth|docker/.test(n)) score -= 150;
  if (ip.startsWith('192.168.')) score += 50;
  else if (ip.startsWith('10.')) score += 20;
  return score;
}

function getLocalLanUrls(port) {
  const interfaces = os.networkInterfaces();
  const urls = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    // Never advertise cellular SIM (rmnet/ccmni/pdp) or VPN (tun/tap) interfaces on the LAN QR
    if (/rmnet|ccmni|pdp|cellular|wwan|tun|tap|dummy/i.test(name)) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push({
          interface: name,
          ip: addr.address,
          url: `http://${addr.address}:${port}`,
          score: scoreInterface(name, addr.address)
        });
      }
    }
  }
  urls.sort((a, b) => b.score - a.score);
  return urls.map(({ interface: iface, ip, url }) => ({ interface: iface, ip, url }));
}

function createApp({ store, dataDir, port = PORT } = {}) {
  const attendanceStore = store || new AttendanceStore({ dataDir });
  const app = express();

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    next();
  });

  app.use(express.json({ limit: '512kb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  function requireTeacher(req, res, next) {
    const pin = req.headers['x-teacher-pin'] || req.query.pin;
    if (!attendanceStore.verifyTeacherPin(pin)) {
      return res.status(401).json({ error: 'Invalid Teacher PIN.' });
    }
    next();
  }

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, uptimeSec: Math.floor(process.uptime()) });
  });

  // Public Student APIs
  app.get('/api/info', async (req, res) => {
    const active = attendanceStore.getActiveSession();
    const lanUrls = getLocalLanUrls(port);
    const primaryUrl = lanUrls[0]?.url || `http://localhost:${port}`;
    let qrDataUrl = '';
    try {
      qrDataUrl = await QRCode.toDataURL(primaryUrl, { margin: 1, width: 220 });
    } catch {
      qrDataUrl = '';
    }

    const publicSettings = attendanceStore.getPublicSettings();
    res.json({
      ...publicSettings,
      settings: publicSettings,
      totalStudents: attendanceStore.getRoster().length,
      lanUrls,
      primaryUrl,
      qrDataUrl,
      activeSession: active
        ? {
            id: active.id,
            subjectName: active.subjectName,
            date: active.date,
            room: active.room,
            facultyName: active.facultyName,
            status: active.status,
            presentCount: active.entries.length
          }
        : null
    });
  });

  app.get('/api/roster', (req, res) => {
    res.json({ students: attendanceStore.getRoster() });
  });

  app.post('/api/attendance/submit', (req, res) => {
    const result = attendanceStore.submitStudentAttendance(req.body || {});
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error, entry: result.entry });
    }
    return res.status(201).json({
      message: 'Attendance marked successfully!',
      entry: {
        enrollmentNo: result.entry.enrollmentNo,
        rollNo: result.entry.rollNo,
        name: result.entry.name,
        markedAt: result.entry.markedAt
      },
      session: {
        id: result.session.id,
        subjectName: result.session.subjectName,
        date: result.session.date
      }
    });
  });

  // Teacher / CR APIs (with brute-force protection)
  const loginAttempts = new Map();
  const MAX_LOGIN_FAILS = 5;
  const LOCK_MS = 60 * 1000;

  app.post('/api/teacher/login', (req, res) => {
    const ip = req.ip || 'unknown';
    const rec = loginAttempts.get(ip);
    if (rec && rec.lockedUntil > Date.now()) {
      const secs = Math.ceil((rec.lockedUntil - Date.now()) / 1000);
      return res.status(429).json({ error: `Too many wrong attempts. Try again in ${secs}s.` });
    }

    const { pin } = req.body || {};
    if (!attendanceStore.verifyTeacherPin(pin)) {
      const isExpiredLock = rec && rec.lockedUntil > 0 && rec.lockedUntil <= Date.now();
      const nextCount = (isExpiredLock ? 0 : rec?.count || 0) + 1;
      if (nextCount >= MAX_LOGIN_FAILS) {
        loginAttempts.set(ip, { count: nextCount, lockedUntil: Date.now() + LOCK_MS });
        return res.status(429).json({ error: 'Too many wrong attempts. Locked for 60s.' });
      }
      loginAttempts.set(ip, { count: nextCount, lockedUntil: 0 });
      return res.status(401).json({ error: 'Incorrect PIN.' });
    }

    loginAttempts.delete(ip);
    res.json({ ok: true });
  });

  app.post('/api/teacher/pin', requireTeacher, (req, res) => {
    try {
      attendanceStore.updateTeacherPin(req.body?.newPin);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/teacher/settings', requireTeacher, (req, res) => {
    try {
      const settings = attendanceStore.updateBrandingSettings(req.body || {});
      res.json({ ok: true, settings });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/teacher/state', requireTeacher, async (req, res) => {
    const active = attendanceStore.getActiveSession();
    const lanUrls = getLocalLanUrls(port);
    const primaryUrl = lanUrls[0]?.url || `http://localhost:${port}`;
    let qrDataUrl = '';
    try {
      qrDataUrl = await QRCode.toDataURL(primaryUrl, { margin: 1, width: 240 });
    } catch {
      qrDataUrl = '';
    }

    res.json({
      activeSession: active,
      sessions: attendanceStore.listSessions(),
      roster: attendanceStore.getRoster(),
      settings: attendanceStore.getPublicSettings(),
      lanUrls,
      primaryUrl,
      qrDataUrl
    });
  });

  app.get('/api/teacher/session/:id', requireTeacher, (req, res) => {
    const session = attendanceStore.getSessionById(req.params.id);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    res.json({ session });
  });

  app.post('/api/teacher/session/start', requireTeacher, (req, res) => {
    try {
      const session = attendanceStore.startSession(req.body || {});
      res.status(201).json({ session });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/teacher/session/code', requireTeacher, (req, res) => {
    try {
      const session = attendanceStore.regenerateCode(req.body?.sessionId, req.body?.customCode);
      res.json({ session });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/teacher/session/close', requireTeacher, (req, res) => {
    try {
      const session = attendanceStore.closeSession(req.body?.sessionId);
      res.json({ session });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/teacher/attendance/manual', requireTeacher, (req, res) => {
    const result = attendanceStore.submitManualAttendance(req.body || {});
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    res.status(201).json({ entry: result.entry });
  });

  app.delete('/api/teacher/attendance/:sessionId/:enrollmentNo', requireTeacher, (req, res) => {
    const removed = attendanceStore.removeEntry(req.params.sessionId, req.params.enrollmentNo);
    if (!removed) return res.status(404).json({ error: 'Entry not found.' });
    res.json({ ok: true });
  });

  app.post('/api/teacher/roster/import', requireTeacher, (req, res) => {
    try {
      const roster = attendanceStore.importRosterCsv(req.body?.csvText);
      res.json({ count: roster.length, roster });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/teacher/export/pdf/:sessionId', requireTeacher, (req, res) => {
    const session = attendanceStore.getSessionById(req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    const mode = req.query.mode === 'present' ? 'present' : 'all';
    streamAttendancePdf(res, {
      session,
      roster: attendanceStore.getRoster(),
      settings: attendanceStore.getPublicSettings(),
      mode
    });
  });

  app.get('/api/teacher/export/csv/:sessionId', requireTeacher, (req, res) => {
    const session = attendanceStore.getSessionById(req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });

    const mode = req.query.mode === 'present' ? 'present' : 'all';
    const rows = buildRows(session, attendanceStore.getRoster(), mode);
    const entryMap = new Map(session.entries.map((e) => [e.enrollmentNo, e]));

    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Enrollment Number', 'Roll Number', 'Name', 'Sign/Status', 'Subject Name', 'Date', 'Marked At'];
    const csvLines = [header.map(esc).join(',')];

    for (const r of rows) {
      const entry = entryMap.get(r.enrollmentNo);
      const signStatus = entry
        ? entry.signatureDataUrl
          ? 'Signed (Present)'
          : 'Present (Manual)'
        : 'Absent';
      csvLines.push(
        [
          r.enrollmentNo,
          r.rollNo,
          r.name,
          signStatus,
          session.subjectName,
          session.date,
          entry ? entry.markedAt : ''
        ]
          .map(esc)
          .join(',')
      );
    }

    const safeSubject = session.subjectName.replace(/[^a-zA-Z0-9_-]+/g, '_');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Attendance_${safeSubject}_${session.date}.csv"`);
    res.send('\uFEFF' + csvLines.join('\n'));
  });

  app.get('/teacher', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'teacher.html'));
  });

  return { app, store: attendanceStore };
}

if (require.main === module) {
  const { app, store } = createApp({ port: PORT });
  const server = app.listen(PORT, '0.0.0.0', () => {
    const lanUrls = getLocalLanUrls(PORT);
    console.log(`\n=== ${store.settings.portalTitle || 'Offline Attendance Portal'} Running ===`);
    console.log(`Local PC:       http://localhost:${PORT}`);
    console.log(`Teacher Panel:  http://localhost:${PORT}/teacher (Default PIN on first run: 1234)`);
    if (lanUrls.length > 0) {
      for (const u of lanUrls) {
        console.log(`LAN (${u.interface}): ${u.url}  |  Teacher: ${u.url}/teacher`);
      }
    }
    console.log('==============================================\n');
  });

  const shutdown = async () => {
    server.close(async () => {
      await store.flush();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createApp, getLocalLanUrls };
