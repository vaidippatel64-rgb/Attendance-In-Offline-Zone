(function () {
  const studentHeaderTitle = document.getElementById('studentHeaderTitle');
  const studentHeaderSub = document.getElementById('studentHeaderSub');
  const subjectText = document.getElementById('subjectText');
  const metaText = document.getElementById('metaText');
  const statusBadge = document.getElementById('statusBadge');
  const closedState = document.getElementById('closedState');
  const receiptCard = document.getElementById('receiptCard');
  const receiptDetails = document.getElementById('receiptDetails');
  const attendanceForm = document.getElementById('attendanceForm');
  const formError = document.getElementById('formError');

  const studentSearch = document.getElementById('studentSearch');
  const suggestionsBox = document.getElementById('suggestions');
  const selectedStudentBox = document.getElementById('selectedStudentBox');
  const selName = document.getElementById('selName');
  const selEnroll = document.getElementById('selEnroll');
  const selRoll = document.getElementById('selRoll');
  const clearStudentBtn = document.getElementById('clearStudentBtn');
  const boardCodeInput = document.getElementById('boardCode');
  const clearSigBtn = document.getElementById('clearSigBtn');
  const submitBtn = document.getElementById('submitBtn');
  const refreshBtn = document.getElementById('refreshBtn');

  const sigPad = window.createSignaturePad(document.getElementById('studentSigCanvas'));

  let roster = [];
  let activeSession = null;
  let selectedStudent = null;
  let portalSettings = {
    portalTitle: 'Offline Attendance Portal',
    collegeName: '',
    departmentName: '',
    buildingName: 'Main Building'
  };

  function getDeviceId() {
    let id = localStorage.getItem('nneb_device_id');
    if (!id) {
      id = 'dev_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem('nneb_device_id', id);
    }
    return id;
  }

  function getReceipt(sessionId) {
    try {
      const raw = localStorage.getItem(`nneb_receipt_${sessionId}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveReceipt(sessionId, payload) {
    try {
      localStorage.setItem(`nneb_receipt_${sessionId}`, JSON.stringify(payload));
    } catch {
      // ignore storage full
    }
  }

  function showError(msg) {
    formError.textContent = msg;
    formError.classList.remove('hidden');
  }

  function clearError() {
    formError.classList.add('hidden');
    formError.textContent = '';
  }

  function selectStudent(student) {
    selectedStudent = student;
    selName.textContent = student.name;
    selEnroll.textContent = student.enrollmentNo;
    selRoll.textContent = student.rollNo;
    selectedStudentBox.classList.remove('hidden');
    suggestionsBox.classList.add('hidden');
    studentSearch.value = `${student.rollNo} - ${student.name}`;
    clearError();
  }

  function clearSelectedStudent() {
    selectedStudent = null;
    selectedStudentBox.classList.add('hidden');
    studentSearch.value = '';
    studentSearch.focus();
  }

  function renderSuggestions(query) {
    const q = query.trim().toLowerCase();
    if (!q) {
      suggestionsBox.classList.add('hidden');
      suggestionsBox.innerHTML = '';
      return;
    }

    const matches = roster
      .filter(
        (s) =>
          s.rollNo.toLowerCase().includes(q) ||
          s.enrollmentNo.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        const aExact = a.rollNo.toLowerCase() === q || a.rollNo.replace(/^0+/, '') === q.replace(/^0+/, '');
        const bExact = b.rollNo.toLowerCase() === q || b.rollNo.replace(/^0+/, '') === q.replace(/^0+/, '');
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;
        return a.rollNo.localeCompare(b.rollNo, undefined, { numeric: true });
      })
      .slice(0, 8);

    if (matches.length === 0) {
      suggestionsBox.innerHTML = '<div class="suggestion-item muted">No matching student found</div>';
      suggestionsBox.classList.remove('hidden');
      return;
    }

    suggestionsBox.innerHTML = '';
    for (const s of matches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'suggestion-item';
      btn.innerHTML = `<span><strong>Roll ${s.rollNo}</strong> — ${escapeHtml(s.name)}</span><span class="muted">${escapeHtml(s.enrollmentNo)}</span>`;
      btn.addEventListener('click', () => selectStudent(s));
      suggestionsBox.appendChild(btn);
    }
    suggestionsBox.classList.remove('hidden');
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showReceipt(receipt) {
    attendanceForm.classList.add('hidden');
    closedState.classList.add('hidden');
    receiptCard.classList.remove('hidden');

    const timeStr = new Date(receipt.entry.markedAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });

    receiptDetails.innerHTML = `
      <div><strong>Subject:</strong> ${escapeHtml(receipt.session.subjectName)}</div>
      <div><strong>Date:</strong> ${escapeHtml(receipt.session.date)}</div>
      <div><strong>Enrollment No:</strong> ${escapeHtml(receipt.entry.enrollmentNo)}</div>
      <div><strong>Roll No:</strong> ${escapeHtml(receipt.entry.rollNo)}</div>
      <div><strong>Name:</strong> ${escapeHtml(receipt.entry.name)}</div>
      <div><strong>Marked At:</strong> ${escapeHtml(timeStr)}</div>
    `;
  }

  function renderSessionUI() {
    if (!activeSession) {
      subjectText.textContent = 'No Active Lecture';
      metaText.textContent = 'Waiting for Teacher / CR';
      statusBadge.textContent = 'Closed';
      statusBadge.className = 'badge badge-closed';
      attendanceForm.classList.add('hidden');
      receiptCard.classList.add('hidden');
      closedState.classList.remove('hidden');
      return;
    }

    subjectText.textContent = activeSession.subjectName;
    metaText.textContent = `Date: ${activeSession.date}  •  Room: ${activeSession.room || portalSettings.buildingName || 'Main Building'}${
      activeSession.facultyName ? '  •  ' + activeSession.facultyName : ''
    }`;
    statusBadge.textContent = `Open (${activeSession.presentCount} marked)`;
    statusBadge.className = 'badge badge-open';

    const existingReceipt = getReceipt(activeSession.id);
    if (existingReceipt) {
      showReceipt(existingReceipt);
      return;
    }

    closedState.classList.add('hidden');
    receiptCard.classList.add('hidden');
    attendanceForm.classList.remove('hidden');
    sigPad.resize();
  }

  function applyBranding(data) {
    const s = data.settings || data;
    portalSettings = {
      portalTitle: s.portalTitle || 'Offline Attendance Portal',
      collegeName: s.collegeName || '',
      departmentName: s.departmentName || '',
      buildingName: s.buildingName || 'Main Building'
    };
    document.title = portalSettings.portalTitle;
    if (studentHeaderTitle) {
      studentHeaderTitle.textContent = portalSettings.collegeName
        ? `${portalSettings.collegeName}${portalSettings.buildingName ? ' — ' + portalSettings.buildingName : ''}`
        : portalSettings.portalTitle;
    }
    if (studentHeaderSub) {
      studentHeaderSub.textContent = portalSettings.departmentName || portalSettings.portalTitle;
    }
  }

  async function loadInfo() {
    try {
      const res = await fetch('/api/info');
      const data = await res.json();
      applyBranding(data);
      const prevId = activeSession ? activeSession.id : null;
      activeSession = data.activeSession;
      if ((activeSession && activeSession.id !== prevId) || roster.length !== data.totalStudents) {
        await loadRoster();
      }
      renderSessionUI();
    } catch {
      metaText.textContent = 'Unable to reach local server. Check classroom Wi-Fi connection.';
    }
  }

  async function loadRoster() {
    try {
      const res = await fetch('/api/roster');
      const data = await res.json();
      roster = data.students || [];
    } catch {
      roster = [];
    }
  }

  studentSearch.addEventListener('input', () => {
    selectedStudent = null;
    selectedStudentBox.classList.add('hidden');
    renderSuggestions(studentSearch.value);
  });

  clearStudentBtn.addEventListener('click', clearSelectedStudent);
  clearSigBtn.addEventListener('click', () => sigPad.clear());
  refreshBtn.addEventListener('click', loadInfo);

  attendanceForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError();

    if (!selectedStudent) {
      return showError('Please search and tap your Name / Roll Number from the list.');
    }
    const boardCode = boardCodeInput.value.trim();
    if (!/^\d{3}$/.test(boardCode)) {
      return showError('Please enter the 3-digit Blackboard Code.');
    }
    if (sigPad.isEmpty()) {
      return showError('Please draw your signature in the box.');
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Submitting...';

    try {
      const res = await fetch('/api/attendance/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enrollmentNo: selectedStudent.enrollmentNo,
          rollNo: selectedStudent.rollNo,
          boardCode,
          signatureDataUrl: sigPad.toDataURL(),
          deviceId: getDeviceId()
        })
      });

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && data.entry && activeSession) {
          const payload = { entry: data.entry, session: activeSession };
          saveReceipt(activeSession.id, payload);
          showReceipt(payload);
          return;
        }
        return showError(data.error || 'Could not submit attendance.');
      }

      saveReceipt(data.session.id, data);
      showReceipt(data);
    } catch {
      showError('Network error. Make sure you are connected to the classroom Wi-Fi.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit Attendance';
    }
  });

  loadRoster();
  loadInfo();
  setInterval(loadInfo, 4000);
})();
