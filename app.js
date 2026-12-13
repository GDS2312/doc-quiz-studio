/* Doc Quiz Studio frontend (100% offline local API + localStorage) */

const STUDIO_DRAFT_KEY = "dqs_studio_active_bank_v1";
const STUDIO_THEME_KEY = "dqs_theme_v1";
const LETTERS = "ABCDEFGHIJ".split("");

function setThemeMode(mode) {
  const valid = ["light", "warm", "dark"].includes(mode) ? mode : "light";
  if (valid === "light") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.setAttribute("data-theme", valid);
  }
  document.querySelectorAll("[data-theme-btn]").forEach(btn => {
    btn.classList.toggle("on", btn.dataset.themeBtn === valid);
  });
  try { localStorage.setItem(STUDIO_THEME_KEY, valid); } catch (e) {}
}

let activeBank = null;       // Normalized quiz object
let activeView = "import";   // import | edit | quiz | flashcard | wrongbook
let editorSubTab = "questions"; // questions | flashcards
let editSearchQuery = "";
let editVisibleLimit = 40;

// Quiz state
let selSubjects = [];
let selMode = "random";
let quizSession = null;

// Flashcard state
let fcIdx = 0;
let fcFlipped = false;
let fcShuffledIds = null;

function esc(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function hashTitle(str) {
  const s = String(str || "default");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function wrongStorageKey() {
  return "dqs_studio_wrong_" + hashTitle(activeBank ? activeBank.title : "empty");
}
function fcMasterStorageKey() {
  return "dqs_studio_fcmaster_" + hashTitle(activeBank ? activeBank.title : "empty");
}
function quizSessionStorageKey() {
  return "dqs_studio_session_" + hashTitle(activeBank ? activeBank.title : "empty");
}
function saveQuizSessionSnapshot() {
  if (!activeBank) return;
  try {
    if (!quizSession || quizSession.idx >= quizSession.queue.length) {
      localStorage.removeItem(quizSessionStorageKey());
      return;
    }
    const snap = {
      idx: quizSession.idx,
      correct: quizSession.correct,
      wrong: quizSession.wrong,
      queueIds: quizSession.queue.map(x => x.q.id),
      wrongIds: quizSession.wrongList.map(x => x.q.id),
      mode: selMode,
      savedAt: Date.now()
    };
    localStorage.setItem(quizSessionStorageKey(), JSON.stringify(snap));
  } catch (e) {}
}
function loadSavedQuizSession() {
  if (!activeBank) return null;
  try {
    const raw = localStorage.getItem(quizSessionStorageKey());
    if (!raw) return null;
    const snap = JSON.parse(raw);
    if (!snap || !Array.isArray(snap.queueIds) || snap.idx >= snap.queueIds.length) return null;
    const byId = new Map();
    (activeBank.subjects || []).forEach(sub => {
      (sub.questions || []).forEach(q => byId.set(q.id, { sub, q }));
    });
    const queue = snap.queueIds.map(id => byId.get(id)).filter(Boolean);
    if (queue.length === 0 || snap.idx >= queue.length) return null;
    const wrongList = (snap.wrongIds || []).map(id => byId.get(id)).filter(Boolean);
    return {
      idx: Math.max(0, Number(snap.idx) || 0),
      correct: Number(snap.correct) || 0,
      wrong: Number(snap.wrong) || 0,
      queue,
      wrongList,
      answeredCurrent: false
    };
  } catch (e) {
    return null;
  }
}

function getWrongIds() {
  try { return JSON.parse(localStorage.getItem(wrongStorageKey()) || "[]"); }
  catch (e) { return []; }
}
function saveWrongIds(arr) {
  localStorage.setItem(wrongStorageKey(), JSON.stringify(arr));
  refreshGlobalBar();
}
function getMasteredFcIds() {
  try { return JSON.parse(localStorage.getItem(fcMasterStorageKey()) || "[]"); }
  catch (e) { return []; }
}
function saveMasteredFcIds(arr) {
  localStorage.setItem(fcMasterStorageKey(), JSON.stringify(arr));
}

function showToast(msg, kind = "info", actionsHtml = "") {
  const el = document.getElementById("toastBanner");
  el.className = "toast-banner" + (kind === "error" ? " error" : kind === "success" ? " success" : "");
  const closeBtn = `<button type="button" class="btn btn-ghost btn-sm" onclick="hideToast()" aria-label="关闭提示" style="padding:3px 8px">×</button>`;
  el.innerHTML = `<div>${esc(msg)}</div><div class="btn-row" style="margin-top:0;align-items:center">${actionsHtml}${closeBtn}</div>`;
  el.style.display = "flex";
}
function hideToast() {
  document.getElementById("toastBanner").style.display = "none";
}

function computeStats(bank) {
  const subs = bank.subjects || [];
  let totalQ = 0;
  const counts = { single: 0, multiple: 0, judge: 0 };
  subs.forEach(s => {
    (s.questions || []).forEach(q => {
      totalQ++;
      if (counts[q.type] != null) counts[q.type]++;
    });
  });
  return {
    subjectCount: subs.length,
    totalQuestions: totalQ,
    totalFlashcards: (bank.flashcards || []).length,
    counts
  };
}

function setActiveBank(bank, persist = true) {
  activeBank = bank;
  if (!activeBank.subjects) activeBank.subjects = [];
  if (!activeBank.flashcards) activeBank.flashcards = [];
  if (activeBank._meta) activeBank._meta.name = activeBank.title;

  selSubjects = activeBank.subjects
    .filter(s => (s.questions || []).length > 0)
    .map(s => s.id);
  if (selSubjects.length === 0 && activeBank.subjects.length > 0) {
    selSubjects = [activeBank.subjects[0].id];
  }
  quizSession = null;
  editVisibleLimit = 40;
  fcIdx = 0;
  fcFlipped = false;
  fcShuffledIds = null;

  if (persist) {
    try { localStorage.setItem(STUDIO_DRAFT_KEY, JSON.stringify(activeBank)); } catch (e) {}
  }
  refreshGlobalBar();
  renderActiveBankBar();
}

function refreshGlobalBar() {
  const hasBank = Boolean(activeBank);
  document.getElementById("btnExportHtml").disabled = !hasBank;
  document.getElementById("btnDownloadJson").disabled = !hasBank;

  if (!hasBank) {
    document.getElementById("globalSummary").textContent =
      "本地离线运行 · 请先放入资料或导入题库";
    document.getElementById("navWrongCount").textContent = "0";
    return;
  }
  const st = computeStats(activeBank);
  const wrongCnt = getWrongIds().length;
  document.getElementById("globalSummary").textContent =
    `当前题库：「${activeBank.title}」 · ${st.totalQuestions} 题 · ${st.totalFlashcards} 张闪卡`;
  document.getElementById("navWrongCount").textContent = String(wrongCnt);
}

function renderActiveBankBar() {
  const bar = document.getElementById("activeBankBar");
  if (!activeBank) {
    bar.style.display = "none";
    bar.innerHTML = "";
    return;
  }
  const st = computeStats(activeBank);
  bar.style.display = "flex";
  bar.innerHTML = `
    <div class="active-bank-meta">
      <div class="active-bank-title-row">
        <span class="active-bank-pill">当前题库已就绪</span>
        <strong style="font-size:15px">${esc(activeBank.title)}</strong>
      </div>
      <div class="active-bank-stats">
        <span>共 ${st.subjectCount} 个章节</span>
        <span>·</span>
        <span>${st.totalQuestions} 道题目（单选 ${st.counts.single} / 多选 ${st.counts.multiple} / 判断 ${st.counts.judge}）</span>
        <span>·</span>
        <span>${st.totalFlashcards} 张闪卡</span>
      </div>
    </div>
    <div class="btn-row" style="margin-top:0">
      <button class="btn btn-ghost btn-sm" onclick="switchView('edit')">核对编辑</button>
      <button class="btn btn-secondary btn-sm" onclick="switchView('flashcard')">背闪卡</button>
      <button class="btn btn-primary btn-sm" onclick="switchView('quiz')">开始刷题 →</button>
    </div>
  `;
}

function switchImportTab(mode) {
  const isPlain = mode !== "standard";
  const panePlain = document.getElementById("panePlainDoc");
  const paneStd = document.getElementById("paneStandard");
  const tabDoc = document.getElementById("tabModeDoc");
  const tabExam = document.getElementById("tabModeExam");
  if (panePlain) panePlain.style.display = isPlain ? "block" : "none";
  if (paneStd) paneStd.style.display = isPlain ? "none" : "block";
  if (tabDoc) {
    tabDoc.classList.toggle("on", isPlain);
    tabDoc.setAttribute("aria-selected", String(isPlain));
  }
  if (tabExam) {
    tabExam.classList.toggle("on", !isPlain);
    tabExam.setAttribute("aria-selected", String(!isPlain));
  }
}

function updateWorkflowBar(view) {
  const stepNum = view === "import" ? "1" : view === "edit" ? "2" : "3";
  document.querySelectorAll("#workflowBar .wf-step").forEach(el => {
    el.classList.toggle("is-active", el.dataset.step === stepNum);
  });
}

function switchView(view) {
  if (view !== activeView) hideToast();
  activeView = view;
  document.querySelectorAll(".nav-pill").forEach(b => {
    b.classList.toggle("on", b.dataset.view === view);
  });
  updateWorkflowBar(view);
  document.getElementById("viewImport").style.display = view === "import" ? "block" : "none";
  document.getElementById("viewEdit").style.display = view === "edit" ? "block" : "none";
  document.getElementById("viewQuiz").style.display = view === "quiz" ? "block" : "none";
  document.getElementById("viewFlashcard").style.display = view === "flashcard" ? "block" : "none";
  document.getElementById("viewWrongbook").style.display = view === "wrongbook" ? "block" : "none";

  if (view === "edit") renderEditor();
  else if (view === "quiz") {
    if (quizSession) {
      document.getElementById("quizHomeCard").style.display = "none";
      document.getElementById("quizResultCard").style.display = quizSession.idx >= quizSession.queue.length ? "block" : "none";
      document.getElementById("quizRunCard").style.display = quizSession.idx < quizSession.queue.length ? "block" : "none";
    } else {
      exitQuizRun(false);
      renderQuizHome();
    }
  }
  else if (view === "flashcard") renderFlashcardView();
  else if (view === "wrongbook") renderWrongBook();
}

async function postJson(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `请求失败（HTTP ${res.status}）`);
  }
  return data;
}

/* 1. Import & Convert */
async function importStandardText(filename = "") {
  const text = document.getElementById("inputStandard").value;
  if (!text.trim()) {
    showToast("请先选择文件，或将题目内容粘贴到左侧输入框。", "error");
    return;
  }
  try {
    const res = await postJson("/api/import", { text, filename, mode: "auto" });
    setActiveBank(res.data);
    const st = computeStats(res.data);
    showToast(
      `导入完成：「${res.data.title}」共 ${st.totalQuestions} 道题目、${st.totalFlashcards} 张闪卡。`,
      "success",
      `<button class="btn btn-ghost btn-sm" onclick="switchView('edit')">核对题目</button>
       <button class="btn btn-primary btn-sm" onclick="switchView('quiz')">开始刷题</button>`
    );
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function convertPlainDoc() {
  const text = document.getElementById("inputPlainDoc").value;
  const title = document.getElementById("plainDocTitle").value.trim();
  if (!text.trim()) {
    showToast("请先选择资料文件，或将培训资料正文粘贴到右侧输入框。", "error");
    return;
  }
  try {
    const res = await postJson("/api/convert", {
      text,
      title,
      includeFlashcards: document.getElementById("optGenFc").checked,
      includeSingle: document.getElementById("optGenSingle").checked,
      includeMultiple: document.getElementById("optGenMulti") ? document.getElementById("optGenMulti").checked : true,
      includeJudge: document.getElementById("optGenJudge").checked
    });
    setActiveBank(res.data);
    const st = computeStats(res.data);
    showToast(
      `已生成「${res.data.title}」：${st.totalQuestions} 道题目、${st.totalFlashcards} 张闪卡，建议先核对一遍再练习。`,
      "success",
      `<button class="btn btn-ghost btn-sm" onclick="switchView('edit')">核对题目与闪卡</button>
       <button class="btn btn-secondary btn-sm" onclick="switchView('flashcard')">看闪卡</button>
       <button class="btn btn-primary btn-sm" onclick="switchView('quiz')">开始刷题</button>`
    );
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function loadDemoJson() {
  try {
    switchImportTab("standard");
    const res = await fetch("/api/demo");
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "加载示例失败");
    document.getElementById("inputStandard").value = JSON.stringify(data.quiz, null, 2);
    setActiveBank(data.quiz);
    const st = computeStats(data.quiz);
    showToast(
      `已载入示例题库「${data.quiz.title}」（${st.totalQuestions} 题 + ${st.totalFlashcards} 张闪卡）。`,
      "success",
      `<button class="btn btn-ghost btn-sm" onclick="switchView('edit')">核对内容</button>
       <button class="btn btn-secondary btn-sm" onclick="switchView('flashcard')">体验闪卡</button>
       <button class="btn btn-primary btn-sm" onclick="switchView('quiz')">开始刷题</button>`
    );
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function loadDemoMdExam() {
  try {
    switchImportTab("standard");
    const res = await fetch("/api/demo");
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "加载示例失败");
    document.getElementById("inputStandard").value = data.markdownExam;
    await importStandardText("demo-exam.md");
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function loadDemoPlainDoc() {
  try {
    switchImportTab("plain");
    const res = await fetch("/api/demo");
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "加载示例失败");
    document.getElementById("inputPlainDoc").value = data.plainDoc;
    document.getElementById("plainDocTitle").value = "";
    await convertPlainDoc();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function wireDropZone(dropId, fileInputId, textareaId, onLoaded) {
  const zone = document.getElementById(dropId);
  const input = document.getElementById(fileInputId);

  const readFileObj = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      document.getElementById(textareaId).value = String(reader.result || "");
      onLoaded(file.name);
    };
    reader.readAsText(file, "utf-8");
  };

  input.addEventListener("change", () => {
    if (input.files && input.files[0]) readFileObj(input.files[0]);
    input.value = "";
  });

  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("dragover");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("dragover");
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
      readFileObj(e.dataTransfer.files[0]);
    }
  });
}

/* 2. Editor */
function switchEditorSubTab(tab) {
  editorSubTab = tab;
  document.getElementById("btnEditTabQ").classList.toggle("on", tab === "questions");
  document.getElementById("btnEditTabFc").classList.toggle("on", tab === "flashcards");
  renderEditor();
}

function updateBankTitle(val) {
  if (!activeBank) return;
  activeBank.title = val;
  if (activeBank._meta) activeBank._meta.name = val;
  try { localStorage.setItem(STUDIO_DRAFT_KEY, JSON.stringify(activeBank)); } catch (e) {}
  refreshGlobalBar();
}

function renderEditor() {
  const body = document.getElementById("editorBody");
  const titleInput = document.getElementById("editBankTitle");
  const subFilter = document.getElementById("editSubjectFilter");

  if (!activeBank) {
    titleInput.value = "";
    subFilter.innerHTML = `<option value="ALL">暂无章节</option>`;
    body.innerHTML = `<div class="empty-state">尚未载入题库。请先前往「导入与转题」上传文件或载入示例。</div>`;
    return;
  }

  titleInput.value = activeBank.title || "";
  const prevSub = subFilter.value || "ALL";
  let subOpts = `<option value="ALL">全部章节 / 科目</option>`;
  activeBank.subjects.forEach(s => {
    subOpts += `<option value="${esc(s.id)}">${esc(s.name)}</option>`;
  });
  subFilter.innerHTML = subOpts;
  if (Array.from(subFilter.options).some(o => o.value === prevSub)) {
    subFilter.value = prevSub;
  }

  const chosenSub = subFilter.value;
  const kw = (editSearchQuery || "").trim().toLowerCase();
  if (editorSubTab === "questions") {
    const matched = [];
    activeBank.subjects.forEach((s, si) => {
      if (chosenSub !== "ALL" && s.id !== chosenSub) return;
      (s.questions || []).forEach((q, qi) => {
        if (kw) {
          const hay = [s.name, q.q, q.answer, q.explain || "", ...(q.options || [])].join(" ").toLowerCase();
          if (!hay.includes(kw)) return;
        }
        matched.push({ s, si, q, qi });
      });
    });

    const visible = matched.slice(0, editVisibleLimit);
    let html = `<div class="btn-row" style="margin-top:0;margin-bottom:12px;align-items:center">
      <button class="btn btn-primary btn-sm" onclick="addNewQuestion()">+ 新增一题</button>
      <span style="font-size:12.5px;color:var(--text-2)">共命中 ${matched.length} 题，当前展示 ${visible.length} 题</span>
    </div>`;

    visible.forEach(({ s, si, q, qi }, idx) => {
      const count = idx + 1;
      const optsHtml = q.type === "judge" ? "" : `
        <div style="margin-top:8px">
          <label class="field-label" style="margin-top:4px">选项内容</label>
          ${(q.options || []).map((opt, oi) => `
            <div class="opt-edit-row">
              <span class="opt-letter-badge">${LETTERS[oi] || (oi + 1)}</span>
              <input type="text" class="text-input" value="${esc(opt)}" onchange="updateQuestionOption(${si},${qi},${oi},this.value)">
            </div>
          `).join("")}
        </div>`;

      html += `<div class="edit-item">
        <div class="edit-item-head">
          <div><span class="tag sub">${esc(s.name)}</span> <span class="tag idx">#${count}</span></div>
          <button class="btn btn-danger btn-sm" onclick="deleteQuestion(${si},${qi})">删除</button>
        </div>
        <div class="edit-grid">
          <div>
            <label class="field-label" style="margin-top:0">题型</label>
            <select class="text-input" onchange="updateQuestionType(${si},${qi},this.value)">
              <option value="single" ${q.type === "single" ? "selected" : ""}>单选</option>
              <option value="multiple" ${q.type === "multiple" ? "selected" : ""}>多选</option>
              <option value="judge" ${q.type === "judge" ? "selected" : ""}>判断</option>
            </select>
          </div>
          <div>
            <label class="field-label" style="margin-top:0">正确答案（单选填 A-D，多选填 ABC，判断填 对/错）</label>
            <input type="text" class="text-input" value="${esc(q.answer)}" onchange="updateQuestionField(${si},${qi},'answer',this.value)">
          </div>
        </div>
        <label class="field-label">题干</label>
        <textarea class="code-area" rows="2" onchange="updateQuestionField(${si},${qi},'q',this.value)">${esc(q.q)}</textarea>
        ${optsHtml}
        <label class="field-label">答案解析</label>
        <textarea class="code-area" rows="2" onchange="updateQuestionField(${si},${qi},'explain',this.value)">${esc(q.explain || "")}</textarea>
      </div>`;
    });

    if (matched.length === 0) {
      html += `<div class="empty-state">当前筛选下暂无题目，可点击「+ 新增一题」或清空筛选条件。</div>`;
    } else if (matched.length > visible.length) {
      const rem = matched.length - visible.length;
      html += `<div class="btn-row" style="justify-content:center;margin-top:14px">
        <button class="btn btn-secondary" onclick="editVisibleLimit+=40;renderEditor()">再加载 40 题（还剩 ${rem} 题）</button>
        <button class="btn btn-ghost" onclick="editVisibleLimit=${matched.length};renderEditor()">一次展开全部 ${matched.length} 题</button>
      </div>`;
    }
    body.innerHTML = html;
  } else {
    const matchedFc = [];
    (activeBank.flashcards || []).forEach((fc, fi) => {
      if (chosenSub !== "ALL" && fc.subjectId !== chosenSub) return;
      if (kw) {
        const hay = [fc.subjectName || "", fc.front, fc.back, fc.tag || ""].join(" ").toLowerCase();
        if (!hay.includes(kw)) return;
      }
      matchedFc.push({ fc, fi });
    });

    const visibleFc = matchedFc.slice(0, editVisibleLimit);
    let html = `<div class="btn-row" style="margin-top:0;margin-bottom:12px;align-items:center">
      <button class="btn btn-primary btn-sm" onclick="addNewFlashcard()">+ 新增一张闪卡</button>
      <span style="font-size:12.5px;color:var(--text-2)">共命中 ${matchedFc.length} 张，当前展示 ${visibleFc.length} 张</span>
    </div>`;
    visibleFc.forEach(({ fc, fi }, idx) => {
      const count = idx + 1;
      html += `<div class="edit-item">
        <div class="edit-item-head">
          <div><span class="tag sub">${esc(fc.subjectName || "知识点")}</span> <span class="tag idx">闪卡 #${count}</span></div>
          <button class="btn btn-danger btn-sm" onclick="deleteFlashcard(${fi})">删除</button>
        </div>
        <label class="field-label" style="margin-top:0">正面（提问 / 关键词）</label>
        <textarea class="code-area" rows="2" onchange="updateFlashcardField(${fi},'front',this.value)">${esc(fc.front)}</textarea>
        <label class="field-label">背面（答案 / 核心要点）</label>
        <textarea class="code-area" rows="3" onchange="updateFlashcardField(${fi},'back',this.value)">${esc(fc.back)}</textarea>
      </div>`;
    });
    if (matchedFc.length === 0) {
      html += `<div class="empty-state">当前筛选下暂无闪卡，可点击「+ 新增一张闪卡」。</div>`;
    } else if (matchedFc.length > visibleFc.length) {
      const rem = matchedFc.length - visibleFc.length;
      html += `<div class="btn-row" style="justify-content:center;margin-top:14px">
        <button class="btn btn-secondary" onclick="editVisibleLimit+=40;renderEditor()">再加载 40 张（还剩 ${rem} 张）</button>
        <button class="btn btn-ghost" onclick="editVisibleLimit=${matchedFc.length};renderEditor()">一次展开全部 ${matchedFc.length} 张</button>
      </div>`;
    }
    body.innerHTML = html;
  }
}

function saveDraft() {
  try { localStorage.setItem(STUDIO_DRAFT_KEY, JSON.stringify(activeBank)); } catch (e) {}
  refreshGlobalBar();
  renderActiveBankBar();
}

function updateQuestionField(si, qi, field, val) {
  const q = activeBank.subjects[si].questions[qi];
  q[field] = field === "answer" && q.type !== "judge" ? val.trim().toUpperCase() : val;
  saveDraft();
}
function updateQuestionOption(si, qi, oi, val) {
  activeBank.subjects[si].questions[qi].options[oi] = val;
  saveDraft();
}
function updateQuestionType(si, qi, newType) {
  const q = activeBank.subjects[si].questions[qi];
  q.type = newType;
  if (newType === "judge") {
    q.options = [];
    if (q.answer !== "对" && q.answer !== "错") q.answer = "对";
  } else {
    if (!q.options || q.options.length === 0) {
      q.options = ["选项 A", "选项 B", "选项 C", "选项 D"];
    }
    if (!/^[A-J]+$/.test(q.answer || "")) q.answer = "A";
  }
  saveDraft();
  renderEditor();
}
function deleteQuestion(si, qi) {
  activeBank.subjects[si].questions.splice(qi, 1);
  saveDraft();
  renderEditor();
}
function addNewQuestion() {
  if (!activeBank.subjects.length) {
    activeBank.subjects.push({ id: "sub_1", name: "自定义题目", note: "", questions: [] });
  }
  const subFilter = document.getElementById("editSubjectFilter").value;
  let targetIdx = activeBank.subjects.findIndex(s => s.id === subFilter);
  if (targetIdx < 0) targetIdx = 0;
  const sub = activeBank.subjects[targetIdx];
  sub.questions.unshift({
    id: `${sub.id}_custom_${Date.now()}`,
    type: "single",
    q: "请在此输入新题干（可在下方编辑选项与答案）",
    options: ["选项 A", "选项 B", "选项 C", "选项 D"],
    answer: "A",
    explain: ""
  });
  saveDraft();
  renderEditor();
}

function updateFlashcardField(fi, field, val) {
  activeBank.flashcards[fi][field] = val;
  saveDraft();
}
function deleteFlashcard(fi) {
  activeBank.flashcards.splice(fi, 1);
  saveDraft();
  renderEditor();
}
function addNewFlashcard() {
  if (!activeBank.subjects.length) {
    activeBank.subjects.push({ id: "sub_1", name: "自定义闪卡", note: "", questions: [] });
  }
  const sub = activeBank.subjects[0];
  activeBank.flashcards.unshift({
    id: `fc_custom_${Date.now()}`,
    subjectId: sub.id,
    subjectName: sub.name,
    front: "新闪卡正面问题",
    back: "新闪卡背面答案",
    tag: "自定义"
  });
  saveDraft();
  renderEditor();
}

/* 3. Quiz Mode */
function renderQuizHome() {
  const list = document.getElementById("quizSubjectList");
  const modeList = document.getElementById("quizModeList");

  const resumeBox = document.getElementById("quizResumeBanner");
  if (!activeBank) {
    if (resumeBox) resumeBox.style.display = "none";
    list.innerHTML = `<div class="empty-state" style="grid-column:1/-1">尚未载入题库，请先前往「导入与转题」上传文件或载入示例。</div>`;
    modeList.innerHTML = "";
    document.getElementById("btnStartQuiz").disabled = true;
    return;
  }

  const savedSess = loadSavedQuizSession();
  if (resumeBox) {
    if (savedSess) {
      resumeBox.style.display = "block";
      resumeBox.innerHTML = `<div class="toast-banner" style="margin-bottom:0">
        <div><strong>检测到上次未完成的练习</strong>：进行到第 ${savedSess.idx + 1} / ${savedSess.queue.length} 题（已答对 ${savedSess.correct}，答错 ${savedSess.wrong}）</div>
        <div class="btn-row" style="margin-top:0">
          <button class="btn btn-primary btn-sm" onclick="resumeSavedQuiz()">继续上次练习</button>
          <button class="btn btn-ghost btn-sm" onclick="discardSavedQuiz()">放弃重开</button>
        </div>
      </div>`;
    } else {
      resumeBox.style.display = "none";
      resumeBox.innerHTML = "";
    }
  }

  const quizSubs = activeBank.subjects.filter(s => (s.questions || []).length > 0);
  document.getElementById("btnStartQuiz").disabled = quizSubs.length === 0;
  if (quizSubs.length === 0) {
    list.innerHTML = `<div class="empty-state" style="grid-column:1/-1">当前题库暂无选择题或判断题，可前往「闪卡记忆」练习卡片。</div>`;
  } else {
    list.innerHTML = "";
    quizSubs.forEach(s => {
      const card = document.createElement("div");
      card.className = "schip" + (selSubjects.includes(s.id) ? " on" : "");
      card.innerHTML = `<div class="sname">${esc(s.name)}</div>
        <div class="cnt">${s.questions.length} 题</div>
        <div class="snote">${esc(s.note || "")}</div>`;
      card.onclick = () => {
        if (selSubjects.includes(s.id)) {
          if (selSubjects.length > 1) selSubjects = selSubjects.filter(x => x !== s.id);
        } else {
          selSubjects.push(s.id);
        }
        renderQuizHome();
      };
      list.appendChild(card);
    });
  }

  const wrongCnt = getWrongIds().length;
  const modes = [
    { id: "random", name: "随机出题" },
    { id: "order", name: "顺序练习" },
    { id: "wrong", name: `只刷错题 (${wrongCnt})` }
  ];
  modeList.innerHTML = "";
  modes.forEach(m => {
    const btn = document.createElement("div");
    btn.className = "mode-btn" + (selMode === m.id ? " on" : "");
    btn.textContent = m.name;
    btn.onclick = () => { selMode = m.id; renderQuizHome(); };
    modeList.appendChild(btn);
  });
}

function shuffleArr(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function resumeSavedQuiz() {
  const saved = loadSavedQuizSession();
  if (!saved) {
    renderQuizHome();
    return;
  }
  hideToast();
  quizSession = saved;
  document.getElementById("quizHomeCard").style.display = "none";
  document.getElementById("quizResultCard").style.display = "none";
  document.getElementById("quizRunCard").style.display = "block";
  renderCurrentQuestion();
}

function discardSavedQuiz() {
  try { localStorage.removeItem(quizSessionStorageKey()); } catch (e) {}
  renderQuizHome();
}

function startQuiz(overrideMode = null) {
  if (!activeBank) return;
  if (overrideMode) selMode = overrideMode;

  const wrongSet = new Set(getWrongIds());
  let queue = [];
  selSubjects.forEach(sid => {
    const sub = activeBank.subjects.find(s => s.id === sid);
    if (!sub) return;
    (sub.questions || []).forEach(q => {
      if (selMode === "wrong") {
        if (wrongSet.has(q.id)) queue.push({ sub, q });
      } else {
        queue.push({ sub, q });
      }
    });
  });
  if (selMode === "random") queue = shuffleArr(queue);

  if (queue.length === 0) {
    showToast(selMode === "wrong" ? "当前没有错题记录，可以先用随机或顺序模式练习。" : "所选章节暂无题目。", "info");
    return;
  }

  hideToast();
  quizSession = { queue, idx: 0, correct: 0, wrong: 0, wrongList: [], answeredCurrent: false };
  saveQuizSessionSnapshot();
  document.getElementById("quizHomeCard").style.display = "none";
  document.getElementById("quizResultCard").style.display = "none";
  document.getElementById("quizRunCard").style.display = "block";
  renderCurrentQuestion();
}

function exitQuizRun(rerenderHome = true) {
  quizSession = null;
  document.getElementById("quizRunCard").style.display = "none";
  document.getElementById("quizResultCard").style.display = "none";
  document.getElementById("quizHomeCard").style.display = "block";
  if (rerenderHome) renderQuizHome();
}

function renderCurrentQuestion() {
  if (!quizSession || quizSession.idx >= quizSession.queue.length) {
    finishQuiz();
    return;
  }
  const { sub, q } = quizSession.queue[quizSession.idx];
  const typeText = q.type === "single" ? "单选" : q.type === "multiple" ? "多选" : "判断";

  document.getElementById("quizProgressBar").style.width =
    Math.round(((quizSession.idx + 1) / quizSession.queue.length) * 100) + "%";
  document.getElementById("quizQMeta").innerHTML =
    `<span class="tag sub">${esc(sub.name)}</span>
     <span class="tag type">${typeText}</span>
     <span class="tag idx">第 ${quizSession.idx + 1} / ${quizSession.queue.length} 题</span>`;
  document.getElementById("quizQStem").textContent = q.q;

  const fb = document.getElementById("quizFeedback");
  fb.className = "quiz-feedback";
  fb.innerHTML = "";
  document.getElementById("quizNextBtn").style.display = "none";

  const optsBox = document.getElementById("quizOptsBox");
  const judgeBox = document.getElementById("quizJudgeBox");
  const confirmBtn = document.getElementById("quizConfirmBtn");

  if (q.type === "judge") {
    optsBox.style.display = "none";
    judgeBox.style.display = "flex";
    confirmBtn.style.display = "none";
    judgeBox.innerHTML = "";
    ["对", "错"].forEach(val => {
      const b = document.createElement("button");
      b.className = "jbtn";
      b.textContent = val;
      b.onclick = () => submitJudge(val, b);
      judgeBox.appendChild(b);
    });
  } else {
    optsBox.style.display = "flex";
    judgeBox.style.display = "none";
    optsBox.innerHTML = "";
    (q.options || []).forEach((opt, i) => {
      const letter = LETTERS[i] || String(i + 1);
      const b = document.createElement("button");
      b.className = "opt";
      b.dataset.letter = letter;
      b.innerHTML = `<span class="letter">${letter}</span><span>${esc(opt)}</span>`;
      if (q.type === "single") {
        b.onclick = () => submitSingle(letter);
      } else {
        b.classList.add("multi");
        b.onclick = () => {
          b.classList.toggle("sel");
          confirmBtn.disabled = selectedMultiLetters().length === 0;
        };
      }
      optsBox.appendChild(b);
    });
    confirmBtn.style.display = q.type === "multiple" ? "block" : "none";
    confirmBtn.disabled = true;
  }
  updateQuizStatsBar();
}

function selectedMultiLetters() {
  const arr = [];
  document.querySelectorAll("#quizOptsBox .opt.multi.sel").forEach(b => arr.push(b.dataset.letter));
  return arr.sort().join("");
}

function lockQuizOptions() {
  document.querySelectorAll("#quizOptsBox .opt").forEach(b => { b.style.pointerEvents = "none"; });
}

function highlightQuizOptions(sel, ans) {
  const ansSet = new Set(String(ans).split(""));
  const selSet = new Set(String(sel).split(""));
  document.querySelectorAll("#quizOptsBox .opt").forEach(b => {
    const L = b.dataset.letter;
    if (ansSet.has(L)) b.classList.add("correct");
    else if (selSet.has(L)) b.classList.add("wrong");
    else b.classList.add("dim");
  });
}

function submitSingle(letter) {
  const { q } = quizSession.queue[quizSession.idx];
  lockQuizOptions();
  highlightQuizOptions(letter, q.answer);
  showQuizFeedback(letter === q.answer, letter, q);
}

function confirmMulti() {
  const { q } = quizSession.queue[quizSession.idx];
  const sel = selectedMultiLetters();
  if (!sel) return;
  lockQuizOptions();
  document.getElementById("quizConfirmBtn").disabled = true;
  highlightQuizOptions(sel, q.answer);
  showQuizFeedback(sel === q.answer, sel.split("").join("、"), q);
}

function submitJudge(val, btn) {
  const { q } = quizSession.queue[quizSession.idx];
  document.querySelectorAll("#quizJudgeBox .jbtn").forEach(b => {
    b.style.pointerEvents = "none";
    if (b.textContent === q.answer) b.classList.add("correct");
  });
  const ok = val === q.answer;
  if (!ok) btn.classList.add("wrong");
  showQuizFeedback(ok, val, q);
}

function showQuizFeedback(ok, userAns, q) {
  const fb = document.getElementById("quizFeedback");
  const ansText = q.type === "judge" ? q.answer : String(q.answer).split("").join("、");
  const wrongArr = getWrongIds();
  const inWrong = wrongArr.includes(q.id);

  let removeBtn = "";
  if (ok && inWrong) {
    removeBtn = `<div style="margin-top:8px"><button class="btn btn-ghost btn-sm" id="btnRmInQuiz" onclick="removeWrongById('${esc(q.id)}', true)">已掌握，移出错题本</button></div>`;
  }

  fb.className = "quiz-feedback show " + (ok ? "good" : "bad");
  fb.innerHTML = `<div class="fb-title">${ok ? "回答正确" : "回答有误（已自动记入错题本）"}</div>
    <div>正确答案：<b>${esc(ansText)}</b>${ok ? "" : `（你选了 ${esc(userAns)}）`}</div>
    ${q.explain ? `<div class="fb-explain">解析：${esc(q.explain)}</div>` : ""}
    ${removeBtn}`;

  const nextBtn = document.getElementById("quizNextBtn");
  nextBtn.style.display = "block";
  nextBtn.textContent = quizSession.idx + 1 >= quizSession.queue.length ? "查看本轮成绩" : "下一题 →";

  if (ok) {
    quizSession.correct++;
  } else {
    quizSession.wrong++;
    quizSession.wrongList.push(quizSession.queue[quizSession.idx]);
    if (!inWrong) {
      wrongArr.push(q.id);
      saveWrongIds(wrongArr);
    }
  }
  quizSession.answeredCurrent = true;
  updateQuizStatsBar();
  saveQuizSessionSnapshot();
}

function removeWrongById(qid, fromQuiz = false) {
  saveWrongIds(getWrongIds().filter(x => x !== qid));
  if (fromQuiz) {
    const b = document.getElementById("btnRmInQuiz");
    if (b) { b.textContent = "已移出错题本"; b.disabled = true; }
  } else {
    renderWrongBook();
  }
}

function updateQuizStatsBar() {
  const s = quizSession;
  const answered = s.correct + s.wrong;
  const rate = answered > 0 ? Math.round((s.correct / answered) * 100) : 0;
  document.getElementById("quizStatsBar").innerHTML =
    `<span class="stat-pill">第 ${Math.min(s.idx + 1, s.queue.length)} / ${s.queue.length} 题</span>
     <span class="stat-pill ok">答对 ${s.correct}</span>
     <span class="stat-pill bad">答错 ${s.wrong}</span>
     <span class="stat-pill rate">正确率 ${rate}%</span>`;
}

function nextQuestion() {
  quizSession.idx++;
  quizSession.answeredCurrent = false;
  saveQuizSessionSnapshot();
  if (quizSession.idx < quizSession.queue.length) renderCurrentQuestion();
  else finishQuiz();
}

function finishQuiz() {
  try { localStorage.removeItem(quizSessionStorageKey()); } catch (e) {}
  const s = quizSession;
  const total = s.correct + s.wrong;
  const rate = total > 0 ? Math.round((s.correct / total) * 100) : 0;
  const el = document.getElementById("quizResultCard");

  let html = `<div class="res-summary">
    <div class="big">${rate}%</div>
    <div class="res-metrics">
      <span class="stat-pill ok">答对 ${s.correct} 题</span>
      <span class="stat-pill bad">答错 ${s.wrong} 题</span>
      <span class="stat-pill rate">共完成 ${total} 题</span>
    </div>
  </div>`;

  if (s.wrongList.length > 0) {
    html += `<h3 class="sub-heading">本轮错题回顾（${s.wrongList.length}）</h3>`;
    s.wrongList.forEach(({ sub, q }) => {
      const ansText = q.type === "judge" ? q.answer : String(q.answer).split("").join("、");
      html += `<div class="wrong-card">
        <div class="wrong-q">[${esc(sub.name)}] ${esc(q.q)}</div>
        <div class="wrong-a">正确答案：${esc(ansText)}</div>
        ${q.explain ? `<div class="wrong-e">解析：${esc(q.explain)}</div>` : ""}
      </div>`;
    });
  }

  html += `<div class="btn-row" style="margin-top:14px">
    ${s.wrong > 0 ? `<button class="btn btn-primary" onclick="startQuiz('wrong')">重练错题</button>` : ""}
    <button class="btn btn-secondary" onclick="startQuiz()">再来一轮</button>
    <button class="btn btn-ghost" onclick="exitQuizRun()">返回选科</button>
  </div>`;

  el.innerHTML = html;
  document.getElementById("quizRunCard").style.display = "none";
  el.style.display = "block";
}

/* 4. Flashcards */
function fcResetAndRender() {
  fcIdx = 0;
  fcFlipped = false;
  renderFlashcardView();
}

function getFilteredFlashcards() {
  if (!activeBank) return [];
  let cards = (activeBank.flashcards || []).slice();
  if (fcShuffledIds) {
    const pos = new Map(fcShuffledIds.map((id, idx) => [id, idx]));
    cards.sort((a, b) => (pos.get(a.id) ?? 9999) - (pos.get(b.id) ?? 9999));
  }
  const subVal = document.getElementById("fcSubjectSelect").value || "ALL";
  const unmasteredOnly = document.getElementById("fcOnlyUnmastered").checked;
  const masteredSet = new Set(getMasteredFcIds());

  if (subVal !== "ALL") cards = cards.filter(c => c.subjectId === subVal);
  if (unmasteredOnly) cards = cards.filter(c => !masteredSet.has(c.id));
  return cards;
}

function renderFlashcardView() {
  const stage = document.getElementById("fcStage");
  const sel = document.getElementById("fcSubjectSelect");

  if (!activeBank || (activeBank.flashcards || []).length === 0) {
    sel.innerHTML = `<option value="ALL">全部章节 (0)</option>`;
    document.getElementById("fcProgressPill").textContent = "已掌握 0 / 0";
    stage.innerHTML = `<div class="empty-state">当前题库暂无闪卡，可在「导入与转题」放入普通培训资料自动生成，或在「核对题目与闪卡」中新增。</div>`;
    return;
  }

  const prev = sel.value || "ALL";
  let opts = `<option value="ALL">全部章节 (${activeBank.flashcards.length})</option>`;
  activeBank.subjects.forEach(s => {
    const cnt = activeBank.flashcards.filter(c => c.subjectId === s.id).length;
    if (cnt > 0) opts += `<option value="${esc(s.id)}">${esc(s.name)} (${cnt})</option>`;
  });
  sel.innerHTML = opts;
  if (Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;

  const masteredSet = new Set(getMasteredFcIds());
  const totalMastered = activeBank.flashcards.filter(c => masteredSet.has(c.id)).length;
  document.getElementById("fcProgressPill").textContent = `已掌握 ${totalMastered} / ${activeBank.flashcards.length}`;

  const list = getFilteredFlashcards();
  if (list.length === 0) {
    stage.innerHTML = `<div class="empty-state">当前筛选下的闪卡已全部掌握。<br><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="document.getElementById('fcOnlyUnmastered').checked=false;fcResetAndRender()">查看全部闪卡</button></div>`;
    return;
  }

  if (fcIdx >= list.length) fcIdx = 0;
  if (fcIdx < 0) fcIdx = list.length - 1;
  const card = list[fcIdx];
  const isMastered = masteredSet.has(card.id);

  stage.innerHTML = `
    <div class="q-meta" style="margin-bottom:10px">
      <span class="tag sub">${esc(card.subjectName || "知识点")}</span>
      ${card.tag ? `<span class="tag type">${esc(card.tag)}</span>` : ""}
      <span class="tag idx">第 ${fcIdx + 1} / ${list.length} 张</span>
      ${isMastered ? `<span class="tag type">已掌握</span>` : ""}
    </div>
    <div class="fc-card ${fcFlipped ? "flipped" : ""}" id="fcCardBox" onclick="flipFlashcard()">
      <div class="fc-side-tag">${fcFlipped ? "背面 · 答案与要点" : "正面 · 提问（点击翻转）"}</div>
      <div class="fc-text">${esc(fcFlipped ? card.back : card.front)}</div>
      <div class="fc-tip">点击卡片或按空格翻转 · 左右方向键切卡 · 按 1 已掌握 / 按 2 需再练</div>
    </div>
    <div class="fc-controls">
      <button class="btn btn-ghost" onclick="prevFlashcard()">← 上一张</button>
      <button class="btn btn-ok" onclick="markFlashcard('${esc(card.id)}', true)">已掌握</button>
      <button class="btn btn-warn" onclick="markFlashcard('${esc(card.id)}', false)">需再练</button>
      <button class="btn btn-ghost" onclick="nextFlashcard()">下一张 →</button>
    </div>
  `;
}

function flipFlashcard() { fcFlipped = !fcFlipped; renderFlashcardView(); }
function prevFlashcard() { fcIdx--; fcFlipped = false; renderFlashcardView(); }
function nextFlashcard() { fcIdx++; fcFlipped = false; renderFlashcardView(); }
function shuffleFlashcards() {
  if (!activeBank) return;
  fcShuffledIds = shuffleArr(activeBank.flashcards.map(c => c.id));
  fcResetAndRender();
}
function resetFlashcardMastery() {
  saveMasteredFcIds([]);
  fcResetAndRender();
}
function markFlashcard(id, mastered) {
  let arr = getMasteredFcIds();
  if (mastered) {
    if (!arr.includes(id)) arr.push(id);
  } else {
    arr = arr.filter(x => x !== id);
  }
  saveMasteredFcIds(arr);
  fcIdx++;
  fcFlipped = false;
  renderFlashcardView();
}

/* 5. Wrong Book */
function renderWrongBook() {
  const panel = document.getElementById("wrongBookPanel");
  if (!activeBank) {
    panel.innerHTML = `<div class="empty-state">请先载入题库。</div>`;
    return;
  }
  const wrongIds = getWrongIds();
  const items = [];
  wrongIds.forEach(wid => {
    for (const s of activeBank.subjects) {
      const q = (s.questions || []).find(item => item.id === wid);
      if (q) { items.push({ sub: s, q }); break; }
    }
  });

  if (items.length === 0) {
    panel.innerHTML = `<div class="empty-state">当前题库暂无错题记录。<br>练习时答错的题目会自动收进这里，方便集中复盘。</div>`;
    return;
  }

  let html = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px">
    <h2 class="sub-heading" style="margin:0">错题本（共 ${items.length} 题）</h2>
    <div class="btn-row" style="margin-top:0">
      <button class="btn btn-secondary btn-sm" id="btnExportWrongMd" onclick="exportWrongBookMarkdown()">导出错题清单 (.md)</button>
      <button class="btn btn-primary btn-sm" onclick="practiceWrongFromBook()">集中刷错题</button>
      <button class="btn btn-danger btn-sm" onclick="clearWrongBook()">清空错题本</button>
    </div>
  </div>`;

  items.forEach(({ sub, q }) => {
    const ansText = q.type === "judge" ? q.answer : String(q.answer).split("").join("、");
    html += `<div class="wrong-card">
      <div class="q-meta" style="margin-bottom:6px">
        <span class="tag sub">${esc(sub.name)}</span>
        <span class="tag type">${q.type === "single" ? "单选" : q.type === "multiple" ? "多选" : "判断"}</span>
      </div>
      <div class="wrong-q">${esc(q.q)}</div>
      <div class="wrong-a">正确答案：${esc(ansText)}</div>
      ${q.explain ? `<div class="wrong-e">解析：${esc(q.explain)}</div>` : ""}
      <div class="btn-row" style="margin-top:8px">
        <button class="btn btn-ghost btn-sm" onclick="removeWrongById('${esc(q.id)}', false)">已掌握，移出错题本</button>
      </div>
    </div>`;
  });
  panel.innerHTML = html;
}

function practiceWrongFromBook() {
  selSubjects = activeBank.subjects.filter(s => (s.questions || []).length > 0).map(s => s.id);
  switchView("quiz");
  startQuiz("wrong");
}

function clearWrongBook() {
  saveWrongIds([]);
  renderWrongBook();
}

function exportWrongBookMarkdown() {
  if (!activeBank) return;
  const wrongIds = getWrongIds();
  const items = [];
  wrongIds.forEach(wid => {
    for (const s of activeBank.subjects) {
      const q = (s.questions || []).find(item => item.id === wid);
      if (q) { items.push({ sub: s, q }); break; }
    }
  });
  if (items.length === 0) {
    showToast("当前没有可导出的错题记录。", "info");
    return;
  }
  const nowStr = new Date().toISOString().slice(0, 10);
  const lines = [
    `# ${activeBank.title || "题库"} · 错题复习清单（${nowStr}）`,
    "",
    `> 共收录 **${items.length}** 道错题，可导入 Obsidian 或直接复习。`,
    ""
  ];
  items.forEach(({ sub, q }, idx) => {
    const tName = q.type === "single" ? "单选" : q.type === "multiple" ? "多选" : "判断";
    const ansText = q.type === "judge" ? q.answer : String(q.answer).split("").join("、");
    lines.push(`## ${idx + 1}. [${sub.name} · ${tName}] ${q.q}`);
    (q.options || []).forEach((opt, oi) => {
      lines.push(`- ${LETTERS[oi] || oi + 1}. ${opt}`);
    });
    lines.push(`- **正确答案**：${ansText}`);
    if (q.explain) lines.push(`- **解析**：${q.explain}`);
    lines.push("");
  });
  const mdText = lines.join("\n");
  const blob = new Blob([mdText], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(activeBank.title || "题库").replace(/[\\/:*?"<>|\s]+/g, "_")}-错题清单.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`已导出 ${items.length} 道错题复习清单 (.md)。`, "success");
}

/* Export & Download */
async function exportSingleHtml() {
  if (!activeBank) return;
  try {
    const res = await postJson("/api/export", { data: activeBank });
    const blob = new Blob([res.html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`已导出单文件「${res.filename}」，直接发给同事或学员用浏览器双击即可离线练习。`, "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

function downloadNormalizedJson() {
  if (!activeBank) return;
  const blob = new Blob([JSON.stringify(activeBank, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(activeBank.title || "题库").replace(/[\\/:*?"<>|\s]+/g, "_")}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* Keyboard shortcuts */
document.addEventListener("keydown", (e) => {
  const inField = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
  if (inField) return;

  if (activeView === "quiz" && document.getElementById("quizRunCard").style.display === "block") {
    if (e.key === "Enter") {
      e.preventDefault();
      const nb = document.getElementById("quizNextBtn");
      const cb = document.getElementById("quizConfirmBtn");
      if (nb.style.display !== "none") nextQuestion();
      else if (cb.style.display !== "none" && !cb.disabled) cb.click();
      return;
    }
    let choiceIdx = -1;
    const num = parseInt(e.key, 10);
    if (num >= 1 && num <= 9) {
      choiceIdx = num - 1;
    } else if (/^[a-iA-I]$/.test(e.key)) {
      choiceIdx = e.key.toUpperCase().charCodeAt(0) - 65;
    }
    if (choiceIdx >= 0) {
      const btns = document.querySelectorAll("#quizRunCard .opt, #quizRunCard .jbtn");
      if (btns[choiceIdx]) btns[choiceIdx].click();
    }
  } else if (activeView === "flashcard") {
    if (e.code === "Space") {
      e.preventDefault();
      flipFlashcard();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      prevFlashcard();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      nextFlashcard();
    } else if (e.key === "1") {
      const b = document.querySelector("#fcStage .btn-ok");
      if (b) b.click();
    } else if (e.key === "2") {
      const b = document.querySelector("#fcStage .btn-warn");
      if (b) b.click();
    }
  }
});

/* Init */
(function init() {
  wireDropZone("dropStandard", "fileStandard", "inputStandard", (name) => importStandardText(name));
  wireDropZone("dropPlainDoc", "filePlainDoc", "inputPlainDoc", (name) => {
    const titleEl = document.getElementById("plainDocTitle");
    if (!titleEl.value.trim()) titleEl.value = name.replace(/\.(md|txt)$/i, "");
    convertPlainDoc();
  });

  try {
    setThemeMode(localStorage.getItem(STUDIO_THEME_KEY) || "light");
  } catch (e) {}

  try {
    const saved = localStorage.getItem(STUDIO_DRAFT_KEY);
    if (saved) {
      setActiveBank(JSON.parse(saved), false);
    } else {
      refreshGlobalBar();
      renderActiveBankBar();
    }
  } catch (e) {
    refreshGlobalBar();
    renderActiveBankBar();
  }
})();
