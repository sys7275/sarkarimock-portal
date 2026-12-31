const BOARD_UI = {
  SSC:      { title: 'SSC',           full: 'Staff Selection Commission',            tag: 'Central Govt',     color: '#2563eb', icon: 'SSC' },
  UPSSSC:   { title: 'UPSSSC',        full: 'UP Subordinate Services Selection',     tag: 'UP State Govt',    color: '#059669', icon: 'UP'  },
  RAILWAY:  { title: 'Railway (RRB)', full: 'Railway Recruitment Board',           tag: 'Indian Railways',  color: '#ea580c', icon: 'RRB' },
  GATE:     { title: 'GATE',          full: 'Graduate Aptitude Test in Engineering', tag: 'Engineering/PSU',  color: '#7c3aed', icon: 'GT'  },
  UPESSC:   { title: 'UPESSC',        full: 'UP Education Service Selection',        tag: 'Teaching Exams',   color: '#0284c7', icon: 'EDU' },
  CUET_PG:  { title: 'CUET PG',       full: 'Common University Entrance Test (PG)',  tag: 'NTA Postgraduate', color: '#e11d48', icon: 'CU'  }
};

const FALLBACK_META = {
  SSC:     { language: 'hi', setSize: 100, durationMin: 60,  subExams: ['CGL', 'CHSL', 'MTS', 'GD Constable'] },
  UPSSSC:  { language: 'hi', setSize: 100, durationMin: 120, subExams: ['PET', 'Lekhpal', 'VDO', 'Junior Assistant'] },
  UPESSC:  { language: 'hi', setSize: 100, durationMin: 120, subExams: ['TGT', 'PGT', 'Assistant Professor'] },
  RAILWAY: { language: 'hi', setSize: 100, durationMin: 90,  subExams: ['NTPC', 'Group D', 'ALP', 'JE'] },
  CUET_PG: { language: 'en', setSize: 75,  durationMin: 90,  subExams: ['CS/MCA', 'Economics', 'Mathematics', 'English'] },
  GATE:    { language: 'en', setSize: 65,  durationMin: 180, subExams: ['CS & IT', 'Mechanical', 'Electrical', 'Electronics'] }
};

let meta = {};
let allQuestions = [];

const searchInput = document.getElementById('search-input');
const heroStartBtn = document.getElementById('hero-start-btn');

async function init() {
  try {
    const metaRes = await fetch('/api/meta', { cache: 'no-store' });
    meta = metaRes.ok ? await metaRes.json() : FALLBACK_META;
  } catch {
    meta = FALLBACK_META;
  }

  try {
    const qRes = await fetch('/api/questions', { cache: 'no-store' });
    allQuestions = qRes.ok ? await qRes.json() : [];
  } catch {
    allQuestions = [];
  }

  if (!Array.isArray(allQuestions)) allQuestions = [];

  const totalSubExams = Object.values(meta).reduce((sum, c) => sum + (c.subExams?.length || 0), 0);
  const subEl = document.getElementById('stat-subexams');
  const qEl = document.getElementById('stat-questions');
  if (subEl) subEl.textContent = totalSubExams;
  if (qEl) qEl.textContent = allQuestions.length;

  renderCategories('');
}

function getExamQuestionCount(exam) {
  return allQuestions.filter(q => q.exam === exam).length;
}

function renderCategories(query) {
  const q = String(query || '').trim().toLowerCase();
  const grid = document.getElementById('category-grid');
  if (!grid) return;

  const keys = Object.keys(meta).filter(k => {
    if (!q) return true;
    const ui = BOARD_UI[k] || {};
    return (
      k.toLowerCase().includes(q) ||
      (ui.title || '').toLowerCase().includes(q) ||
      (ui.full || '').toLowerCase().includes(q) ||
      (meta[k].subExams || []).some(s => s.toLowerCase().includes(q))
    );
  });

  const badge = document.getElementById('active-filter-badge');
  if (badge) badge.textContent = q ? `Filter: "${query}"` : 'Showing All Boards';

  grid.innerHTML = keys.map(k => {
    const cfg = meta[k];
    const ui = BOARD_UI[k] || { title: k, full: k, tag: 'Exam', color: '#4f46e5', icon: k.slice(0, 2) };
    const count = getExamQuestionCount(k);
    const subs = cfg.subExams || [];
    const chips = subs.slice(0, 4).map(s => `<span class="chip">${s}</span>`).join('');
    const extra = subs.length > 4 ? `<span class="chip">+${subs.length - 4} more</span>` : '';
    const langLabel = cfg.language === 'hi' ? 'Hindi' : 'English';
    const setSize = cfg.setSize || 100;

    return `
      <article class="cat-card" data-exam="${k}">
        <div>
          <div class="cat-top">
            <div class="cat-icon" style="background:${ui.color}">${ui.icon}</div>
            <span class="tag-pill">${ui.tag} • ${langLabel} • ${setSize}/Set</span>
          </div>
          <h3>${ui.title}</h3>
          <div class="cat-sub">${ui.full}</div>
          <div class="chips">${chips}${extra}</div>
        </div>
        <div class="cat-foot">
          <span>${subs.length} Sub-Exams • 15 Sets (${count} Qs)</span>
          <span class="explore-link">Explore →</span>
        </div>
      </article>
    `;
  }).join('');

  grid.querySelectorAll('.cat-card').forEach(card => {
    card.addEventListener('click', () => {
      window.location.href = `/exam.html?exam=${encodeURIComponent(card.dataset.exam)}`;
    });
  });
}

if (searchInput) {
  searchInput.addEventListener('input', (e) => renderCategories(e.target.value));
}

if (heroStartBtn) {
  heroStartBtn.addEventListener('click', () => {
    document.getElementById('categories-section')?.scrollIntoView({ behavior: 'smooth' });
  });
}

init();