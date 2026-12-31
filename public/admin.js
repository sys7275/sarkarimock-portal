let meta = {};
let currentQuestions = [];
let editingId = null;
const MAX_SETS = 15;
const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E'];

const admExam = document.getElementById('adm-exam');
const admSub = document.getElementById('adm-subexam');
const admSet = document.getElementById('adm-set');
const admSearch = document.getElementById('adm-search');
const langNote = document.getElementById('adm-lang-note');
const quotaBadge = document.getElementById('adm-set-quota');
const msg = document.getElementById('adm-msg');
const qForm = document.getElementById('q-form');
const submitBtn = document.getElementById('submit-btn') || qForm?.querySelector('button[type="submit"]');
const cancelEditBtn = document.getElementById('cancel-edit-btn');

const tabSingle = document.getElementById('tab-single');
const tabBulk = document.getElementById('tab-bulk');
const panelSingle = document.getElementById('panel-single');
const panelBulk = document.getElementById('panel-bulk');

const bulkFileEl = document.getElementById('bulk-file');
const bulkTextEl = document.getElementById('bulk-text');
const bulkBtnEl = document.getElementById('bulk-upload-btn');
const bulkMsgEl = document.getElementById('bulk-msg');

function setActiveTab(mode) {
  const isBulk = mode === 'bulk';
  panelSingle?.classList.toggle('hidden', isBulk);
  panelBulk?.classList.toggle('hidden', !isBulk);

  if (tabSingle) {
    tabSingle.className = isBulk
      ? 'px-4 py-2 rounded-xl text-sm font-bold bg-white border border-slate-200 text-slate-700'
      : 'px-4 py-2 rounded-xl text-sm font-bold bg-indigo-600 text-white';
  }
  if (tabBulk) {
    tabBulk.className = isBulk
      ? 'px-4 py-2 rounded-xl text-sm font-bold bg-indigo-600 text-white'
      : 'px-4 py-2 rounded-xl text-sm font-bold bg-white border border-slate-200 text-slate-700';
  }
}

tabSingle?.addEventListener('click', () => setActiveTab('single'));
tabBulk?.addEventListener('click', () => setActiveTab('bulk'));

function getAdminHeaders() {
  const pinEl = document.getElementById('admin-pin');
  const pin = pinEl ? pinEl.value.trim() : 'admin123';
  return {
    'Content-Type': 'application/json',
    'x-admin-key': pin
  };
}

function setStatus(el, text, isError = false) {
  if (!el) return;
  el.textContent = text;
  el.style.color = isError ? '#dc2626' : '#059669';
}

function normalizeSetNo(val) {
  const n = Number(val);
  return Number.isInteger(n) && n >= 1 && n <= MAX_SETS ? n : null;
}

function getSelectedSetNo() {
  return normalizeSetNo(admSet?.value) || 1;
}

function stripLeadingQPrefix(text) {
  return String(text || '').replace(/^\s*Q\s*\d+\s*[.):-]?\s*/i, '').trim();
}

async function refreshSetsSummary() {
  if (!admExam?.value || !admSub?.value) return;

  const prevSet = getSelectedSetNo();
  const res = await fetch(
    `/api/sets-summary?exam=${encodeURIComponent(admExam.value)}&subExam=${encodeURIComponent(admSub.value)}`,
    { cache: 'no-store' }
  );
  const summary = await res.json().catch(() => null);
  if (!res.ok || !summary?.sets) return;

  if (admSet) {
    admSet.innerHTML = summary.sets
      .map(s => `<option value="${s.setNo}">Set ${s.setNo} (${s.count}/${s.targetSize})</option>`)
      .join('');
    admSet.value = String(prevSet);
  }

  const currentSetObj = summary.sets.find(s => s.setNo === getSelectedSetNo()) || summary.sets[0];
  if (quotaBadge && currentSetObj) {
    quotaBadge.textContent = `Set ${currentSetObj.setNo}: ${currentSetObj.count}/${currentSetObj.targetSize} Qs (${summary.durationMin}m)`;
  }
}

async function init() {
  const res = await fetch('/api/meta', { cache: 'no-store' });
  meta = await res.json();
  admExam.innerHTML = Object.keys(meta).map(k => `<option value="${k}">${k}</option>`).join('');
  syncSubExams();
  setActiveTab('single');
  await refreshSetsSummary();
  await Promise.all([loadQuestions(), loadChartRanges()]);
}

function syncSubExams() {
  const cfg = meta[admExam.value];
  if (!cfg) return;

  admSub.innerHTML = cfg.subExams.map(s => `<option value="${s}">${s}</option>`).join('');
  const langAttr = cfg.language;
  langNote.textContent = `Locked Language: ${langAttr === 'hi' ? 'Hindi (हिन्दी)' : 'English'}`;

  if (admSet && !admSet.options.length) {
    admSet.innerHTML = Array.from({ length: MAX_SETS }, (_, i) => `<option value="${i + 1}">Set ${i + 1}</option>`).join('');
  }

  ['q-text', 'opt-0', 'opt-1', 'opt-2', 'opt-3', 'opt-4', 'explanation', 'bulk-text'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.setAttribute('lang', langAttr);
  });
}

function resetFormState() {
  editingId = null;
  const editIdEl = document.getElementById('edit-id');
  const headingEl = document.getElementById('form-heading');
  if (editIdEl) editIdEl.value = '';
  if (headingEl) headingEl.textContent = 'Add New Question';
  cancelEditBtn?.classList.add('hidden');
  qForm.reset();
  document.getElementById('marks').value = 1;
  document.getElementById('neg-marks').value = 0.25;
  if (submitBtn) submitBtn.textContent = 'Save Question';
}

cancelEditBtn?.addEventListener('click', resetFormState);

admExam.addEventListener('change', async () => {
  resetFormState();
  syncSubExams();
  await refreshSetsSummary();
  await Promise.all([loadQuestions(), loadChartRanges()]);
});

admSub.addEventListener('change', async () => {
  resetFormState();
  await refreshSetsSummary();
  await Promise.all([loadQuestions(), loadChartRanges()]);
});

admSet?.addEventListener('change', async () => {
  resetFormState();
  await refreshSetsSummary();
  await Promise.all([loadQuestions(), loadChartRanges()]);
});

admSearch?.addEventListener('input', loadQuestions);

let uploadedRangeUrl = '';

async function loadChartRanges() {
  const scopeBadge = document.getElementById('range-scope-badge');
  const listEl = document.getElementById('rng-list');
  if (!scopeBadge || !listEl) return;

  const setNo = getSelectedSetNo();
  scopeBadge.textContent = `${admExam.value} • ${admSub.value} • Set ${setNo}`;
  const res = await fetch(
    `/api/chart-ranges?exam=${encodeURIComponent(admExam.value)}&subExam=${encodeURIComponent(admSub.value)}&set=${setNo}`,
    { cache: 'no-store' }
  );
  const ranges = await res.json();

  if (!Array.isArray(ranges) || !ranges.length) {
    listEl.innerHTML = '<p class="text-xs text-slate-500 col-span-full">Is set ke liye koi range chart set nahi hai.</p>';
    return;
  }

  listEl.innerHTML = ranges.map(r => `
    <div class="border border-slate-200 rounded-xl p-3 bg-white flex flex-col gap-2">
      <div class="flex items-center justify-between">
        <span class="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-xs font-bold">
          ${r.setNo ? `Set ${r.setNo} • ` : 'All Sets • '}Q ${r.fromQ} – ${r.toQ}
        </span>
        <button type="button" onclick="deleteChartRange('${r.id}')" class="text-xs font-bold text-rose-600 hover:underline">Delete</button>
      </div>
      <img src="${r.imageUrl}" alt="Range ${r.fromQ}-${r.toQ}" class="h-28 w-full object-contain rounded-lg bg-slate-50 border">
      ${r.caption ? `<div class="text-xs text-slate-600 truncate">${r.caption}</div>` : ''}
    </div>
  `).join('');
}

document.getElementById('rng-file')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  const rngMsg = document.getElementById('rng-msg');
  if (!file) return;

  const fd = new FormData();
  fd.append('chart', file);

  setStatus(rngMsg, 'Uploading image...');
  const res = await fetch('/api/admin/upload-chart', {
    method: 'POST',
    headers: { 'x-admin-key': document.getElementById('admin-pin')?.value.trim() || 'admin123' },
    body: fd
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setStatus(rngMsg, data.error || 'Image upload failed.', true);
    return;
  }

  uploadedRangeUrl = data.imageUrl;
  document.getElementById('rng-preview-img').src = uploadedRangeUrl;
  document.getElementById('rng-uploaded-url').textContent = uploadedRangeUrl;
  document.getElementById('rng-preview-wrap').classList.remove('hidden');
  setStatus(rngMsg, 'Image uploaded. Now click "+ Add Range Chart".');
});

document.getElementById('rng-save-btn')?.addEventListener('click', async () => {
  const rngMsg = document.getElementById('rng-msg');
  if (!uploadedRangeUrl) {
    setStatus(rngMsg, 'Pehle chart image upload complete hone dein.', true);
    return;
  }

  const fromQ = Number(document.getElementById('rng-from').value);
  const toQ = Number(document.getElementById('rng-to').value);
  const caption = document.getElementById('rng-caption').value.trim();
  const setNo = getSelectedSetNo();

  const res = await fetch('/api/admin/chart-ranges', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({
      exam: admExam.value,
      subExam: admSub.value,
      setNo,
      fromQ,
      toQ,
      imageUrl: uploadedRangeUrl,
      caption
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setStatus(rngMsg, data.error || 'Could not save range.', true);
    return;
  }

  uploadedRangeUrl = '';
  document.getElementById('rng-file').value = '';
  document.getElementById('rng-from').value = '';
  document.getElementById('rng-to').value = '';
  document.getElementById('rng-caption').value = '';
  document.getElementById('rng-preview-wrap').classList.add('hidden');
  setStatus(rngMsg, `Set ${setNo} Range Q${data.fromQ}–Q${data.toQ} saved!`);
  loadChartRanges();
});

async function deleteChartRange(id) {
  const res = await fetch(`/api/admin/chart-ranges/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAdminHeaders()
  });
  if (res.ok) loadChartRanges();
}

qForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const setNo = getSelectedSetNo();
  const optE = document.getElementById('opt-4')?.value.trim() || '';
  const options = [0, 1, 2, 3].map(i => document.getElementById(`opt-${i}`).value.trim());
  if (optE) options.push(optE);

  const payload = {
    exam: admExam.value,
    subExam: admSub.value,
    setNo,
    question: stripLeadingQPrefix(document.getElementById('q-text').value.trim()),
    options,
    correctIndex: Number(document.getElementById('correct-idx').value),
    marks: Number(document.getElementById('marks').value),
    negativeMarks: Number(document.getElementById('neg-marks').value),
    explanation: document.getElementById('explanation').value.trim()
  };

  const url = editingId
    ? `/api/admin/questions/${encodeURIComponent(editingId)}`
    : '/api/admin/questions';
  const method = editingId ? 'PUT' : 'POST';

  const res = await fetch(url, {
    method,
    headers: getAdminHeaders(),
    body: JSON.stringify(payload)
  });

  const data = await res.json().catch(() => ({}));
  if (res.ok) {
    setStatus(msg, editingId ? `Question updated (Set ${setNo})!` : `Question saved to Set ${setNo}!`);
    resetFormState();
    await refreshSetsSummary();
    loadQuestions();
  } else {
    setStatus(msg, data.error || 'Error saving question.', true);
  }
});

function splitDelimitedLine(line, delimiter) {
  const out = [];
  let cur = '';
  let quoted = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];
    if (ch === '"' && quoted && next === '"') {
      cur += '"';
      i++;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if (ch === delimiter && !quoted) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseAnswerIndex(val) {
  const v = String(val ?? '').trim().toUpperCase();
  const letterIdx = OPTION_LETTERS.indexOf(v);
  if (letterIdx !== -1) return letterIdx;
  const n = Number(v);
  if (Number.isInteger(n) && n >= 0 && n <= 4) return n;
  if (Number.isInteger(n) && n >= 1 && n <= 5) return n - 1;
  return -1;
}

function parseBulkInput(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '').trim();
  if (!text) throw new Error('Please paste CSV/JSON or select a file.');

  const selectedSet = getSelectedSetNo();

  // 1. JSON format
  if (text.startsWith('[') || text.startsWith('{')) {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : parsed.questions;
    if (!Array.isArray(list) || !list.length) throw new Error('JSON array is empty.');
    return list.map((q, idx) => {
      const opts = Array.isArray(q.options)
        ? q.options
        : [q.optionA ?? q.optA, q.optionB ?? q.optB, q.optionC ?? q.optC, q.optionD ?? q.optD, q.optionE ?? q.optE]
            .filter(v => v !== undefined);
      const ansIdx = q.correctIndex !== undefined
        ? parseAnswerIndex(q.correctIndex)
        : parseAnswerIndex(q.correctLetter ?? q.answer);
      return {
        exam: q.exam || admExam.value,
        subExam: q.subExam || admSub.value,
        setNo: normalizeSetNo(q.setNo) || selectedSet,
        order: Number(q.order ?? idx + 1),
        question: stripLeadingQPrefix(q.question),
        options: opts,
        correctIndex: ansIdx,
        marks: Number(q.marks ?? 1),
        negativeMarks: Number(q.negativeMarks ?? q.neg ?? 0.25),
        explanation: q.explanation || ''
      };
    });
  }

  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) throw new Error('No question rows found.');

  const firstLower = lines[0].toLowerCase();
  const hasCsvHeader =
    (firstLower.includes('question') && firstLower.includes('optiona')) ||
    firstLower.startsWith('question|') ||
    firstLower.startsWith('question,');
  const rows = hasCsvHeader ? lines.slice(1) : lines;
  if (!rows.length) throw new Error('No question rows found.');

  return rows.map((line, idx) => {
    const cleanLine = line.replace(/\|+$/, '');
    const pipeCols = splitDelimitedLine(cleanLine, '|');
    const isPipe = pipeCols.length >= 6;
    const cols = isPipe ? pipeCols : splitDelimitedLine(cleanLine, ',');

    // CSV exported with header: order,setNo,exam,subExam,question,optionA,optionB,optionC,optionD,optionE,correctIndex,correctLetter,marks,negativeMarks,explanation
    if (hasCsvHeader && !isPipe && cols.length >= 12) {
      const orderVal = Number(cols[0]) || (idx + 1);
      const setVal = normalizeSetNo(cols[1]) || selectedSet;
      const examVal = cols[2] || admExam.value;
      const subVal = cols[3] || admSub.value;
      const qText = stripLeadingQPrefix(cols[4] || '');
      const optE = cols[9] || '';
      const options = optE
        ? [cols[5] || '', cols[6] || '', cols[7] || '', cols[8] || '', optE]
        : [cols[5] || '', cols[6] || '', cols[7] || '', cols[8] || ''];
      const ansIdx = cols[11] ? parseAnswerIndex(cols[11]) : parseAnswerIndex(cols[10]);

      return {
        exam: examVal,
        subExam: subVal,
        setNo: setVal,
        order: orderVal,
        question: qText,
        options,
        correctIndex: ansIdx,
        marks: Number(cols[12] || 1),
        negativeMarks: Number(cols[13] || 0.25),
        explanation: cols[14] || ''
      };
    }

    // Pipe / simple CSV format (4 or 5 options)
    const hasOptE =
      cols.length >= 10 ||
      (cols.length >= 7 && parseAnswerIndex(cols[5]) === -1 && parseAnswerIndex(cols[6]) !== -1);

    const options = hasOptE
      ? [cols[1] || '', cols[2] || '', cols[3] || '', cols[4] || '', cols[5] || '']
      : [cols[1] || '', cols[2] || '', cols[3] || '', cols[4] || ''];

    const ansCol = hasOptE ? cols[6] : cols[5];
    const marksCol = hasOptE ? cols[7] : cols[6];
    const negCol = hasOptE ? cols[8] : cols[7];
    const expCol = hasOptE ? cols[9] : cols[8];
    const setCol = hasOptE ? cols[10] : cols[9];

    return {
      exam: admExam.value,
      subExam: admSub.value,
      setNo: normalizeSetNo(setCol) || selectedSet,
      order: idx + 1,
      question: stripLeadingQPrefix(cols[0] || ''),
      options,
      correctIndex: parseAnswerIndex(ansCol),
      marks: Number(marksCol || 1),
      negativeMarks: Number(negCol || 0.25),
      explanation: expCol || ''
    };
  });
}

bulkFileEl?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file || !bulkTextEl) return;
  bulkTextEl.value = await file.text();
  setStatus(bulkMsgEl, `Loaded ${file.name}. Click Import All.`);
});

bulkBtnEl?.addEventListener('click', async () => {
  if (!bulkTextEl) return;
  bulkBtnEl.disabled = true;
  setStatus(bulkMsgEl, 'Importing...');
  try {
    const setNo = getSelectedSetNo();
    const questions = parseBulkInput(bulkTextEl.value);
    const res = await fetch('/api/admin/questions/bulk', {
      method: 'POST',
      headers: getAdminHeaders(),
      body: JSON.stringify({ setNo, questions })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Bulk import failed.');

    const skipped = data.errors?.length || 0;
    setStatus(
      bulkMsgEl,
      `Imported ${data.addedCount} question(s) into Set ${setNo}${skipped ? `, ${skipped} invalid row(s) skipped` : ''}.`,
      skipped > 0 && data.addedCount === 0
    );
    if (data.addedCount > 0) {
      await refreshSetsSummary();
      loadQuestions();
    }
  } catch (err) {
    setStatus(bulkMsgEl, err.message || 'Bulk import error.', true);
  } finally {
    bulkBtnEl.disabled = false;
  }
});

async function loadQuestions() {
  const setNo = getSelectedSetNo();
  const params = new URLSearchParams({
    exam: admExam.value,
    subExam: admSub.value,
    set: String(setNo),
    search: admSearch?.value.trim() || ''
  });
  const res = await fetch(`/api/questions?${params.toString()}`, { cache: 'no-store' });
  const list = await res.json();
  currentQuestions = Array.isArray(list) ? list : [];

  const totalBadge = document.getElementById('q-total-badge');
  if (totalBadge) totalBadge.textContent = `Set ${setNo}: ${currentQuestions.length} Qs`;

  const container = document.getElementById('q-list');
  if (!currentQuestions.length) {
    container.innerHTML = `<p class="text-sm text-slate-500">Set ${setNo} mein abhi koi question nahi hai.</p>`;
    return;
  }

  container.innerHTML = currentQuestions.map((q, i) => {
    const qNo = q.order || (i + 1);
    const cleanQ = stripLeadingQPrefix(q.question);
    const ansLetter = OPTION_LETTERS[q.correctIndex] || '?';
    const ansText = q.options[q.correctIndex] ?? '';
    return `
      <div class="border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4" lang="${q.language}">
        <div class="flex items-start gap-3">
          <input type="checkbox" class="q-select-cb mt-1 rounded border-slate-300" value="${q.id}">
          <div class="space-y-1">
            <div class="font-bold text-slate-900">Q${qNo}. ${cleanQ}</div>
            <div class="text-xs text-slate-600">Set ${q.setNo || setNo} • Ans: ${ansLetter}. ${ansText} | +${q.marks} / -${q.negativeMarks}</div>
          </div>
        </div>
        <div class="flex gap-2 shrink-0">
          <button type="button" class="px-3 py-1.5 rounded-lg bg-amber-500 text-white text-xs font-bold" onclick="editQ('${q.id}')">Edit</button>
          <button type="button" class="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold" onclick="deleteQ('${q.id}')">Delete</button>
        </div>
      </div>
    `;
  }).join('');
}

function getSelectedQuestionIds() {
  return Array.from(document.querySelectorAll('.q-select-cb:checked')).map(cb => cb.value);
}

async function deleteSelectedQuestions() {
  const ids = getSelectedQuestionIds();
  if (!ids.length) {
    setStatus(msg, 'Pehle kam se kam ek question select karein.', true);
    return;
  }
  if (!confirm(`${ids.length} selected question(s) delete karein?`)) return;

  const res = await fetch('/api/admin/questions/bulk-delete', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({ ids })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setStatus(msg, data.error || 'Bulk delete failed.', true);
    return;
  }
  if (ids.includes(editingId)) resetFormState();
  setStatus(msg, `${data.deletedCount} question(s) deleted.`);
  await refreshSetsSummary();
  loadQuestions();
}

async function deleteSetQuestions() {
  const exam = admExam.value;
  const subExam = admSub.value;
  const setNo = getSelectedSetNo();
  if (!confirm(`${exam} — ${subExam} — Set ${setNo} ke SABHI questions delete karne hain?`)) return;

  const params = new URLSearchParams({ exam, subExam, set: String(setNo) });
  const res = await fetch(`/api/admin/questions?${params.toString()}`, {
    method: 'DELETE',
    headers: getAdminHeaders()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setStatus(msg, data.error || 'Delete set failed.', true);
    return;
  }
  resetFormState();
  setStatus(msg, `${data.deletedCount} question(s) deleted from Set ${setNo}.`);
  await refreshSetsSummary();
  loadQuestions();
}

async function deleteAllForSubExam() {
  const exam = admExam.value;
  const subExam = admSub.value;
  if (!confirm(`${exam} — ${subExam} ke SABHI sets ke questions delete karne hain?`)) return;

  const params = new URLSearchParams({ exam, subExam });
  const res = await fetch(`/api/admin/questions?${params.toString()}`, {
    method: 'DELETE',
    headers: getAdminHeaders()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setStatus(msg, data.error || 'Delete all failed.', true);
    return;
  }
  resetFormState();
  setStatus(msg, `${data.deletedCount} question(s) deleted from ${exam} — ${subExam}.`);
  await refreshSetsSummary();
  loadQuestions();
}

function editQ(id) {
  const q = currentQuestions.find(item => item.id === id);
  if (!q) return;

  setActiveTab('single');
  editingId = q.id;
  if (admSet && q.setNo) admSet.value = String(q.setNo);
  const editIdEl = document.getElementById('edit-id');
  const headingEl = document.getElementById('form-heading');
  if (editIdEl) editIdEl.value = q.id;
  if (headingEl) headingEl.textContent = 'Edit Question';
  cancelEditBtn?.classList.remove('hidden');

  document.getElementById('q-text').value = stripLeadingQPrefix(q.question);
  [0, 1, 2, 3, 4].forEach(i => {
    const el = document.getElementById(`opt-${i}`);
    if (el) el.value = q.options[i] || '';
  });
  document.getElementById('correct-idx').value = String(q.correctIndex);
  document.getElementById('marks').value = q.marks ?? 1;
  document.getElementById('neg-marks').value = q.negativeMarks ?? 0.25;
  document.getElementById('explanation').value = q.explanation || '';
  if (submitBtn) submitBtn.textContent = 'Update Question';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function deleteQ(id) {
  const res = await fetch(`/api/admin/questions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAdminHeaders()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setStatus(msg, data.error || 'Delete failed.', true);
    return;
  }
  if (editingId === id) resetFormState();
  await refreshSetsSummary();
  loadQuestions();
}

init();