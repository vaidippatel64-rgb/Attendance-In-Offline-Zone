(function () {
  const loginCard = document.getElementById('loginCard');
  const loginForm = document.getElementById('loginForm');
  const loginError = document.getElementById('loginError');
  const pinInput = document.getElementById('pinInput');
  const dashboard = document.getElementById('dashboard');

  const startSessionCard = document.getElementById('startSessionCard');
  const startSessionForm = document.getElementById('startSessionForm');
  const startError = document.getElementById('startError');
  const subjectInput = document.getElementById('subjectInput');
  const dateInput = document.getElementById('dateInput');
  const roomInput = document.getElementById('roomInput');
  const facultyInput = document.getElementById('facultyInput');

  const activeSessionCard = document.getElementById('activeSessionCard');
  const activeSubject = document.getElementById('activeSubject');
  const activeMeta = document.getElementById('activeMeta');
  const boardCodeDisplay = document.getElementById('boardCodeDisplay');
  const regenCodeBtn = document.getElementById('regenCodeBtn');
  const customCodeInput = document.getElementById('customCodeInput');
  const setCustomCodeBtn = document.getElementById('setCustomCodeBtn');
  const closeSessionBtn = document.getElementById('closeSessionBtn');
  const portalQrImg = document.getElementById('portalQrImg');
  const portalUrlText = document.getElementById('portalUrlText');
  const zoomQrBtn = document.getElementById('zoomQrBtn');
  const qrModal = document.getElementById('qrModal');
  const qrModalImg = document.getElementById('qrModalImg');
  const qrModalUrl = document.getElementById('qrModalUrl');
  const qrModalCode = document.getElementById('qrModalCode');
  const closeQrModalBtn = document.getElementById('closeQrModalBtn');
  const presentCounter = document.getElementById('presentCounter');
  const presentProgress = document.getElementById('presentProgress');

  const pdfAllBtn = document.getElementById('pdfAllBtn');
  const pdfPresentBtn = document.getElementById('pdfPresentBtn');
  const csvBtn = document.getElementById('csvBtn');

  const toggleManualBtn = document.getElementById('toggleManualBtn');
  const manualCard = document.getElementById('manualCard');
  const manualError = document.getElementById('manualError');
  const manualSearch = document.getElementById('manualSearch');
  const manualSuggestions = document.getElementById('manualSuggestions');
  const manualSelected = document.getElementById('manualSelected');
  const manualClearSig = document.getElementById('manualClearSig');
  const manualSubmitBtn = document.getElementById('manualSubmitBtn');
  const manualCancelBtn = document.getElementById('manualCancelBtn');

  const liveTableCard = document.getElementById('liveTableCard');
  const liveFilter = document.getElementById('liveFilter');
  const liveTableBody = document.getElementById('liveTableBody');
  const historyTableBody = document.getElementById('historyTableBody');

  const rosterTextarea = document.getElementById('rosterTextarea');
  const importRosterBtn = document.getElementById('importRosterBtn');
  const rosterMsg = document.getElementById('rosterMsg');
  const rosterCount = document.getElementById('rosterCount');
  const rosterTabCount = document.getElementById('rosterTabCount');
  const pdfAllCount = document.getElementById('pdfAllCount');
  const rosterTableBody = document.getElementById('rosterTableBody');

  const teacherHeaderSub = document.getElementById('teacherHeaderSub');
  const subjectChips = document.getElementById('subjectChips');
  const brandingForm = document.getElementById('brandingForm');
  const brandingMsg = document.getElementById('brandingMsg');
  const portalTitleInput = document.getElementById('portalTitleInput');
  const collegeNameInput = document.getElementById('collegeNameInput');
  const departmentNameInput = document.getElementById('departmentNameInput');
  const buildingNameInput = document.getElementById('buildingNameInput');
  const defaultSubjectsInput = document.getElementById('defaultSubjectsInput');

  const manualSigPad = window.createSignaturePad(document.getElementById('manualSigCanvas'));

  let teacherPin = sessionStorage.getItem('nneb_teacher_pin') || '';
  let state = { activeSession: null, sessions: [], roster: [], settings: null };
  let manualStudent = null;
  let pollTimer = null;
  let brandingFormLoaded = false;
  let lastBuildingDefault = '';

  dateInput.value = new Date().toISOString().slice(0, 10);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function api(url, options = {}) {
    const headers = Object.assign(
      { 'Content-Type': 'application/json', 'x-teacher-pin': teacherPin },
      options.headers || {}
    );
    const res = await fetch(url, Object.assign({}, options, { headers }));
    if (res.status === 401) {
      sessionStorage.removeItem('nneb_teacher_pin');
      teacherPin = '';
      showLogin('Session locked or PIN invalid.');
      throw new Error('Unauthorized');
    }
    return res;
  }

  function showLogin(msg) {
    if (pollTimer) clearInterval(pollTimer);
    dashboard.classList.add('hidden');
    loginCard.classList.remove('hidden');
    if (msg) {
      loginError.textContent = msg;
      loginError.classList.remove('hidden');
    } else {
      loginError.classList.add('hidden');
    }
  }

  function downloadExport(url) {
    const sep = url.includes('?') ? '&' : '?';
    window.open(`${url}${sep}pin=${encodeURIComponent(teacherPin)}`, '_blank');
  }

  function renderActiveSession() {
    const active = state.activeSession;
    const total = state.roster.length || 80;

    if (!active) {
      startSessionCard.classList.remove('hidden');
      activeSessionCard.classList.add('hidden');
      manualCard.classList.add('hidden');
      liveTableCard.classList.add('hidden');
      return;
    }

    startSessionCard.classList.add('hidden');
    activeSessionCard.classList.remove('hidden');
    liveTableCard.classList.remove('hidden');

    activeSubject.textContent = active.subjectName;
    activeMeta.textContent = `Date: ${active.date}  •  Room: ${active.room || state.settings?.buildingName || 'Main Building'}${
      active.facultyName ? '  •  ' + active.facultyName : ''
    }`;
    boardCodeDisplay.textContent = active.boardCode;

    const hasLan = Array.isArray(state.lanUrls) && state.lanUrls.length > 0;
    if (state.qrDataUrl) {
      portalQrImg.src = state.qrDataUrl;
      qrModalImg.src = state.qrDataUrl;
    }
    const urlText = hasLan
      ? state.primaryUrl
      : 'No Wi-Fi / Hotspot detected! Connect to router Wi-Fi first.';
    portalUrlText.textContent = urlText;
    qrModalUrl.textContent = urlText;
    qrModalCode.textContent = `Board Code: ${active.boardCode}`;

    const count = active.entries.length;
    presentCounter.textContent = `${count} / ${total}`;
    const pct = total > 0 ? Math.min(100, Math.round((count / total) * 100)) : 0;
    presentProgress.style.width = `${pct}%`;

    renderLiveTable();
  }

  function renderLiveTable() {
    const active = state.activeSession;
    if (!active) return;

    const q = liveFilter.value.trim().toLowerCase();
    const entries = [...active.entries]
      .filter(
        (e) =>
          !q ||
          e.rollNo.toLowerCase().includes(q) ||
          e.enrollmentNo.toLowerCase().includes(q) ||
          e.name.toLowerCase().includes(q)
      )
      .reverse();

    if (entries.length === 0) {
      liveTableBody.innerHTML =
        '<tr><td colspan="6" class="muted">No students marked yet.</td></tr>';
      return;
    }

    liveTableBody.innerHTML = entries
      .map((e) => {
        const timeStr = new Date(e.markedAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit'
        });
        const sigHtml = e.signatureDataUrl
          ? `<img class="sig-thumb" src="${e.signatureDataUrl}" alt="Sign" />`
          : '<span class="muted">Manual</span>';
        return `
          <tr>
            <td>${escapeHtml(e.enrollmentNo)}</td>
            <td><strong>${escapeHtml(e.rollNo)}</strong></td>
            <td>${escapeHtml(e.name)}</td>
            <td>${sigHtml}</td>
            <td class="muted">${escapeHtml(timeStr)}</td>
            <td>
              <button class="btn btn-outline btn-sm del-entry-btn" data-enroll="${escapeHtml(
                e.enrollmentNo
              )}" type="button">Remove</button>
            </td>
          </tr>
        `;
      })
      .join('');

    liveTableBody.querySelectorAll('.del-entry-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const enroll = btn.getAttribute('data-enroll');
        if (!confirm(`Remove attendance for ${enroll}?`)) return;
        await api(`/api/teacher/attendance/${active.id}/${encodeURIComponent(enroll)}`, {
          method: 'DELETE'
        });
        fetchState();
      });
    });
  }

  function renderHistory() {
    if (!state.sessions || state.sessions.length === 0) {
      historyTableBody.innerHTML = '<tr><td colspan="5" class="muted">No sessions recorded yet.</td></tr>';
      return;
    }

    historyTableBody.innerHTML = state.sessions
      .map((s) => {
        const badge =
          s.status === 'open'
            ? '<span class="badge badge-open">Open</span>'
            : '<span class="badge badge-closed">Closed</span>';
        return `
          <tr>
            <td>${escapeHtml(s.date)}</td>
            <td><strong>${escapeHtml(s.subjectName)}</strong><div class="muted">${escapeHtml(s.room || '')}</div></td>
            <td>${s.presentCount} / ${s.totalStudents}</td>
            <td>${badge}</td>
            <td>
              <div class="btn-row">
                <button class="btn btn-outline btn-sm hist-pdf" data-id="${escapeHtml(s.id)}" type="button">PDF</button>
                <button class="btn btn-outline btn-sm hist-csv" data-id="${escapeHtml(s.id)}" type="button">CSV</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    historyTableBody.querySelectorAll('.hist-pdf').forEach((btn) => {
      btn.addEventListener('click', () =>
        downloadExport(`/api/teacher/export/pdf/${btn.dataset.id}?mode=all`)
      );
    });
    historyTableBody.querySelectorAll('.hist-csv').forEach((btn) => {
      btn.addEventListener('click', () =>
        downloadExport(`/api/teacher/export/csv/${btn.dataset.id}?mode=all`)
      );
    });
  }

  function renderRoster() {
    rosterCount.textContent = state.roster.length;
    if (rosterTabCount) rosterTabCount.textContent = state.roster.length;
    if (pdfAllCount) pdfAllCount.textContent = state.roster.length;
    rosterTableBody.innerHTML = state.roster
      .map(
        (s) => `
        <tr>
          <td>${escapeHtml(s.enrollmentNo)}</td>
          <td><strong>${escapeHtml(s.rollNo)}</strong></td>
          <td>${escapeHtml(s.name)}</td>
        </tr>
      `
      )
      .join('');

    if (!rosterTextarea.value.trim()) {
      rosterTextarea.value = state.roster
        .map((s) => `${s.enrollmentNo}, ${s.rollNo}, ${s.name}`)
        .join('\n');
    }
  }

  function renderSettings() {
    const s = state.settings;
    if (!s) return;
    document.title = `Teacher / CR Panel — ${s.portalTitle || 'Offline Attendance'}`;
    if (teacherHeaderSub) {
      teacherHeaderSub.textContent = [s.collegeName, s.buildingName].filter(Boolean).join(' • ') || s.portalTitle;
    }

    if (roomInput && (!roomInput.value.trim() || roomInput.value === lastBuildingDefault) && document.activeElement !== roomInput) {
      roomInput.value = s.buildingName || 'Main Building';
      lastBuildingDefault = roomInput.value;
    }

    if (subjectChips) {
      subjectChips.innerHTML = '';
      const subjects = Array.isArray(s.defaultSubjects) ? s.defaultSubjects : [];
      for (const subj of subjects) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.textContent = subj;
        chip.addEventListener('click', () => {
          subjectInput.value = subj;
        });
        subjectChips.appendChild(chip);
      }
    }

    if (!brandingFormLoaded && brandingForm) {
      portalTitleInput.value = s.portalTitle || '';
      collegeNameInput.value = s.collegeName || '';
      departmentNameInput.value = s.departmentName || '';
      buildingNameInput.value = s.buildingName || '';
      defaultSubjectsInput.value = Array.isArray(s.defaultSubjects) ? s.defaultSubjects.join(', ') : '';
      brandingFormLoaded = true;
    }
  }

  async function fetchState() {
    try {
      const res = await api('/api/teacher/state');
      state = await res.json();
      renderSettings();
      renderActiveSession();
      renderHistory();
      renderRoster();
    } catch {
      // handled in api()
    }
  }

  function unlockDashboard() {
    loginCard.classList.add('hidden');
    dashboard.classList.remove('hidden');
    fetchState();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(fetchState, 2500);
  }

  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.getAttribute('data-tab');
      ['liveTab', 'historyTab', 'rosterTab', 'settingsTab'].forEach((id) => {
        document.getElementById(id).classList.toggle('hidden', id !== target);
      });
    });
  });

  // Subject quick chips are rendered dynamically in renderSettings()

  // Login
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.classList.add('hidden');
    const pin = pinInput.value.trim();
    const res = await fetch('/api/teacher/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin })
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      loginError.textContent = errData.error || 'Incorrect PIN.';
      loginError.classList.remove('hidden');
      return;
    }
    teacherPin = pin;
    sessionStorage.setItem('nneb_teacher_pin', pin);
    unlockDashboard();
  });

  // Start Session
  startSessionForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    startError.classList.add('hidden');
    try {
      const res = await api('/api/teacher/session/start', {
        method: 'POST',
        body: JSON.stringify({
          subjectName: subjectInput.value.trim(),
          date: dateInput.value,
          room: roomInput.value.trim(),
          facultyName: facultyInput.value.trim()
        })
      });
      const data = await res.json();
      if (!res.ok) {
        startError.textContent = data.error || 'Could not start session.';
        startError.classList.remove('hidden');
        return;
      }
      fetchState();
    } catch {
      // handled
    }
  });

  regenCodeBtn.addEventListener('click', async () => {
    if (!state.activeSession) return;
    await api('/api/teacher/session/code', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSession.id })
    });
    fetchState();
  });

  setCustomCodeBtn.addEventListener('click', async () => {
    if (!state.activeSession) return;
    const code = customCodeInput.value.trim();
    if (!/^\d{3}$/.test(code)) {
      alert('Enter a 3-digit code like 111, 222, or 000.');
      return;
    }
    await api('/api/teacher/session/code', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSession.id, customCode: code })
    });
    customCodeInput.value = '';
    fetchState();
  });

  closeSessionBtn.addEventListener('click', async () => {
    if (!state.activeSession) return;
    if (!confirm('Close attendance for this lecture?')) return;
    await api('/api/teacher/session/close', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSession.id })
    });
    fetchState();
  });

  pdfAllBtn.addEventListener('click', () => {
    if (state.activeSession) {
      downloadExport(`/api/teacher/export/pdf/${state.activeSession.id}?mode=all`);
    }
  });

  pdfPresentBtn.addEventListener('click', () => {
    if (state.activeSession) {
      downloadExport(`/api/teacher/export/pdf/${state.activeSession.id}?mode=present`);
    }
  });

  csvBtn.addEventListener('click', () => {
    if (state.activeSession) {
      downloadExport(`/api/teacher/export/csv/${state.activeSession.id}?mode=all`);
    }
  });

  liveFilter.addEventListener('input', renderLiveTable);

  function openQrModal() {
    qrModal.classList.remove('hidden');
  }
  portalQrImg.addEventListener('click', openQrModal);
  zoomQrBtn.addEventListener('click', openQrModal);
  closeQrModalBtn.addEventListener('click', () => qrModal.classList.add('hidden'));
  qrModal.addEventListener('click', (e) => {
    if (e.target === qrModal) qrModal.classList.add('hidden');
  });

  // Manual fallback
  toggleManualBtn.addEventListener('click', () => {
    manualCard.classList.toggle('hidden');
    if (!manualCard.classList.contains('hidden')) {
      manualSigPad.resize();
      manualSearch.focus();
    }
  });

  manualCancelBtn.addEventListener('click', () => {
    manualCard.classList.add('hidden');
  });

  manualClearSig.addEventListener('click', () => manualSigPad.clear());

  manualSearch.addEventListener('input', () => {
    const q = manualSearch.value.trim().toLowerCase();
    manualStudent = null;
    manualSelected.classList.add('hidden');
    if (!q) {
      manualSuggestions.classList.add('hidden');
      return;
    }
    const matches = state.roster
      .filter(
        (s) =>
          s.rollNo.toLowerCase().includes(q) ||
          s.enrollmentNo.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q)
      )
      .slice(0, 6);

    manualSuggestions.innerHTML = '';
    for (const s of matches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'suggestion-item';
      btn.textContent = `Roll ${s.rollNo} — ${s.name} (${s.enrollmentNo})`;
      btn.addEventListener('click', () => {
        manualStudent = s;
        manualSelected.textContent = `Selected: Roll ${s.rollNo} — ${s.name} (${s.enrollmentNo})`;
        manualSelected.classList.remove('hidden');
        manualSuggestions.classList.add('hidden');
        manualSearch.value = `${s.rollNo} - ${s.name}`;
      });
      manualSuggestions.appendChild(btn);
    }
    manualSuggestions.classList.toggle('hidden', matches.length === 0);
  });

  manualSubmitBtn.addEventListener('click', async () => {
    manualError.classList.add('hidden');
    if (!state.activeSession) return;
    if (!manualStudent) {
      manualError.textContent = 'Please select a student first.';
      manualError.classList.remove('hidden');
      return;
    }

    const res = await api('/api/teacher/attendance/manual', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSession.id,
        enrollmentNo: manualStudent.enrollmentNo,
        rollNo: manualStudent.rollNo,
        signatureDataUrl: manualSigPad.isEmpty() ? '' : manualSigPad.toDataURL()
      })
    });
    const data = await res.json();
    if (!res.ok) {
      manualError.textContent = data.error || 'Could not add manual entry.';
      manualError.classList.remove('hidden');
      return;
    }

    manualStudent = null;
    manualSearch.value = '';
    manualSelected.classList.add('hidden');
    manualSigPad.clear();
    manualCard.classList.add('hidden');
    fetchState();
  });

  // Roster import
  importRosterBtn.addEventListener('click', async () => {
    rosterMsg.classList.add('hidden');
    const res = await api('/api/teacher/roster/import', {
      method: 'POST',
      body: JSON.stringify({ csvText: rosterTextarea.value })
    });
    const data = await res.json();
    if (!res.ok) {
      rosterMsg.textContent = data.error || 'Import failed.';
      rosterMsg.className = 'alert alert-error';
      return;
    }
    rosterMsg.textContent = `Saved ${data.count} students to class roster.`;
    rosterMsg.className = 'alert alert-success';
    fetchState();
  });

  // Save Branding & Customization
  if (brandingForm) {
    brandingForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      brandingMsg.classList.add('hidden');
      const res = await api('/api/teacher/settings', {
        method: 'POST',
        body: JSON.stringify({
          portalTitle: portalTitleInput.value.trim(),
          collegeName: collegeNameInput.value.trim(),
          departmentName: departmentNameInput.value.trim(),
          buildingName: buildingNameInput.value.trim(),
          defaultSubjects: defaultSubjectsInput.value
        })
      });
      const data = await res.json();
      if (!res.ok) {
        brandingMsg.textContent = data.error || 'Could not save branding settings.';
        brandingMsg.className = 'alert alert-error';
        return;
      }
      state.settings = data.settings;
      brandingFormLoaded = false;
      renderSettings();
      brandingMsg.textContent = 'Branding saved! Student portal and PDF exports now use these details.';
      brandingMsg.className = 'alert alert-success';
    });
  }

  // Change PIN
  const changePinForm = document.getElementById('changePinForm');
  const newPinInput = document.getElementById('newPinInput');
  const pinMsg = document.getElementById('pinMsg');
  if (changePinForm) {
    changePinForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      pinMsg.classList.add('hidden');
      const newPin = newPinInput.value.trim();
      const res = await api('/api/teacher/pin', {
        method: 'POST',
        body: JSON.stringify({ newPin })
      });
      const data = await res.json();
      if (!res.ok) {
        pinMsg.textContent = data.error || 'Could not update PIN.';
        pinMsg.className = 'alert alert-error';
        return;
      }
      teacherPin = newPin;
      sessionStorage.setItem('nneb_teacher_pin', newPin);
      newPinInput.value = '';
      pinMsg.textContent = 'PIN updated! Remember your new PIN for future logins.';
      pinMsg.className = 'alert alert-success';
    });
  }

  if (teacherPin) {
    unlockDashboard();
  }
})();
