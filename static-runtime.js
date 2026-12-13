/* Pure-browser runtime shim for GitHub Pages static deployment of Doc Quiz Studio */
(() => {
  "use strict";
  const realFetch = window.fetch.bind(window);
  let demoCache = null;
  let tplCache = null;

  async function loadDemo() {
    if (demoCache) return demoCache;
    const r = await realFetch("./demo.json");
    demoCache = await r.json();
    return demoCache;
  }

  async function loadTemplate() {
    if (tplCache !== null) return tplCache;
    const r = await realFetch("./offline-template.html");
    tplCache = await r.text();
    return tplCache;
  }

  function cleanText(s) {
    return String(s ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  }

  function sha1Short(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }

  function normalizeQuizData(raw, fallbackTitle = "未命名题库") {
    const obj = typeof raw === "string" ? JSON.parse(raw) : (raw || {});
    const title = cleanText(obj.title || obj.name) || fallbackTitle;
    const rawSubs = Array.isArray(obj.subjects) && obj.subjects.length
      ? obj.subjects
      : [{ name: title, questions: obj.questions || [], flashcards: obj.flashcards || [] }];

    const topFlashcards = [];
    for (const fc of (obj.flashcards || [])) {
      const front = cleanText(fc.front || fc.q || fc.question || fc.term);
      const back = cleanText(fc.back || fc.a || fc.answer || fc.definition);
      if (front && back) {
        topFlashcards.push({
          id: fc.id || `fc_top_${topFlashcards.length + 1}`,
          subject: cleanText(fc.subject || fc.tag || title),
          front,
          back,
        });
      }
    }

    const subjects = rawSubs.map((s, idx) => {
      const name = cleanText(s.name || s.title) || `章节 ${idx + 1}`;
      const qs = [];

      for (const fc of (s.flashcards || [])) {
        const front = cleanText(fc.front || fc.q || fc.question || fc.term);
        const back = cleanText(fc.back || fc.a || fc.answer || fc.definition);
        if (front && back) {
          topFlashcards.push({
            id: fc.id || `fc_${idx + 1}_${topFlashcards.length + 1}`,
            subject: cleanText(fc.subject || fc.tag || name),
            front,
            back,
          });
        }
      }

      for (const q of (s.questions || [])) {
        if (q.type === "flashcard") {
          const front = cleanText(q.q || q.front);
          const back = cleanText(q.a || q.back || q.answer || q.explain);
          if (front && back) {
            topFlashcards.push({
              id: q.id || `fc_${idx + 1}_${topFlashcards.length + 1}`,
              subject: name,
              front,
              back,
            });
          }
          continue;
        }
        const stem = cleanText(q.q || q.question || q.stem);
        if (!stem) continue;
        let qtype = (q.type || "single").toLowerCase();
        if (qtype === "tf" || qtype === "true_false") qtype = "judge";
        if (qtype === "multi") qtype = "multiple";
        if (!["single", "multiple", "judge"].includes(qtype)) qtype = "single";

        const opts = Array.isArray(q.options) ? q.options.map((x) => cleanText(x)).filter(Boolean) : [];
        let ans = cleanText(q.answer || q.ans);
        if (qtype === "judge") {
          ans = /对|正确|true|√|t|yes/i.test(ans) ? "对" : "错";
        } else {
          ans = ans.toUpperCase().replace(/[^A-I]/g, "");
          if (!ans) ans = "A";
          if (ans.length > 1) qtype = "multiple";
        }
        qs.push({
          id: q.id || `q_${idx + 1}_${qs.length + 1}`,
          type: qtype,
          q: stem,
          options: qtype === "judge" ? [] : opts,
          answer: ans,
          explain: cleanText(q.explain || q.explanation || q.analysis || ""),
        });
      }

      return { id: s.id || `sub_${idx + 1}`, name, questions: qs };
    }).filter((s) => s.questions.length > 0);

    if (!subjects.length && !topFlashcards.length) {
      throw new Error("未识别到有效题目或闪卡，请检查输入格式。");
    }
    return {
      title,
      subtitle: cleanText(obj.subtitle || obj.description || ""),
      subjects,
      flashcards: topFlashcards,
    };
  }

  function parseMarkdownExam(text, fallbackTitle = "导入试卷") {
    const src = cleanText(text);
    const lines = src.split("\n");
    let title = fallbackTitle;
    let curSub = "默认章节";
    const subMap = new Map();
    const ensureSub = (n) => {
      if (!subMap.has(n)) subMap.set(n, { name: n, questions: [], flashcards: [] });
      return subMap.get(n);
    };

    let curQ = null;
    const flushQ = () => {
      if (!curQ || !curQ.q) return;
      if (!curQ.answer) {
        curQ.answer = curQ.options.length >= 2 ? "A" : "对";
      }
      if (curQ.options.length === 0) curQ.type = "judge";
      else if (curQ.answer.length > 1 && /^[A-I]+$/.test(curQ.answer)) curQ.type = "multiple";
      else curQ.type = "single";
      ensureSub(curSub).questions.push(curQ);
      curQ = null;
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const h1 = line.match(/^#\s+(.+)$/);
      if (h1 && !curQ) { title = h1[1].trim(); continue; }
      const h2 = line.match(/^#{2,3}\s+(.+)$/);
      if (h2) { flushQ(); curSub = h2[1].trim(); continue; }

      const qStart = line.match(/^(?:####\s*)?(?:\d+[.、)）]\s*|\*\*题目\*\*[：:]\s*)(.+)$/);
      if (qStart && !/^[A-I][.、)）]/.test(line)) {
        flushQ();
        const stem = qStart[1].replace(/^\*\*题目\*\*[：:]\s*/, "").trim();
        curQ = { type: "single", q: stem, options: [], answer: "", explain: "" };
        continue;
      }
      if (!curQ) continue;

      const optM = line.match(/^(?:[-*]\s*)?([A-I])[.、)）:：\s]+(.+)$/);
      if (optM) {
        curQ.options.push(optM[2].trim());
        continue;
      }
      const ansM = line.match(/^(?:[-*]\s*)?(?:\*\*)?(?:正确)?答案(?:\*\*)?[：:]\s*(.+)$/);
      if (ansM) {
        const a = ansM[1].trim();
        curQ.answer = /对|正确|true|√/i.test(a) ? "对" : /错|错误|false|×/i.test(a) ? "错" : a.toUpperCase().replace(/[^A-I]/g, "");
        continue;
      }
      const expM = line.match(/^(?:[-*]\s*)?(?:\*\*)?解析(?:\*\*)?[：:]\s*(.+)$/);
      if (expM) {
        curQ.explain = expM[1].trim();
        continue;
      }
      if (curQ.options.length === 0 && !curQ.answer) {
        curQ.q += " " + line;
      } else if (curQ.explain) {
        curQ.explain += " " + line;
      }
    }
    flushQ();
    return normalizeQuizData({ title, subjects: Array.from(subMap.values()) }, fallbackTitle);
  }

  function convertPlainDocument(body) {
    const src = cleanText(body.text);
    const title = cleanText(body.title) || "资料转题练习";
    const incFc = body.includeFlashcards !== false;
    const incSingle = body.includeSingle !== false;
    const incMulti = body.includeMultiple !== false;
    const incJudge = body.includeJudge !== false;

    const lines = src.split("\n");
    const sections = [];
    let cur = { name: "核心知识点", pairs: [], bullets: [] };
    const pushCur = () => {
      if (cur.pairs.length || cur.bullets.length) sections.push(cur);
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const hm = line.match(/^#{1,4}\s+(.+)$/);
      if (hm) {
        pushCur();
        cur = { name: hm[1].trim(), pairs: [], bullets: [] };
        continue;
      }
      // Markdown table row
      if (line.startsWith("|") && line.endsWith("|")) {
        const cells = line.slice(1, -1).split("|").map((c) => c.trim());
        if (cells.length >= 2 && !cells.every((c) => /^[-:\s]+$/.test(c))) {
          if (!/^(术语|概念|项目|名称|字段|指标|条款|Question|Term)$/i.test(cells[0])) {
            cur.pairs.push([cells[0], cells.slice(1).join("；")]);
          }
        }
        continue;
      }
      // CSV / TSV 2-column row
      if (line.includes("\t")) {
        const cols = line.split("\t").map((c) => c.trim()).filter(Boolean);
        if (cols.length >= 2) { cur.pairs.push([cols[0], cols.slice(1).join("；")]); continue; }
      }
      // Key: Value or bullet
      const cleaned = line.replace(/^[-*•]\s+/, "").replace(/^\d+[.、)）]\s+/, "");
      const kv = cleaned.match(/^([^：:]{2,28})[：:]\s*(.{4,})$/);
      if (kv) {
        cur.pairs.push([kv[1].replace(/\*\*/g, "").trim(), kv[2].replace(/\*\*/g, "").trim()]);
      } else if (cleaned.length >= 8) {
        cur.bullets.push(cleaned.replace(/\*\*/g, ""));
      }
    }
    pushCur();

    if (!sections.length) {
      throw new Error("未从资料中提取到足够要点，请尝试用「概念：说明」或 Markdown 表格/标题分节粘贴。");
    }

    const allAnswers = [];
    sections.forEach((s) => {
      s.pairs.forEach(([, v]) => allAnswers.push(v));
      s.bullets.forEach((b) => allAnswers.push(b));
    });

    const subjects = sections.map((sec) => {
      const flashcards = [];
      const questions = [];

      sec.pairs.forEach(([k, v], idx) => {
        if (incFc) flashcards.push({ front: k, back: v, tag: sec.name });
        if (incSingle && allAnswers.length >= 2) {
          const distractors = allAnswers.filter((x) => x !== v).slice(0, 3);
          const pool = [v, ...distractors];
          const rot = idx % pool.length;
          const opts = pool.slice(rot).concat(pool.slice(0, rot));
          const ansIdx = opts.indexOf(v);
          questions.push({
            type: "single",
            q: `关于「${k}」，下列描述哪一项正确？`,
            options: opts,
            answer: String.fromCharCode(65 + ansIdx),
            explain: `${k}：${v}`,
          });
        }
        if (incJudge) {
          questions.push({
            type: "judge",
            q: `判断：「${k}」的核心要点是“${v}”。`,
            options: [],
            answer: "对",
            explain: `原文要点：${k}：${v}`,
          });
        }
      });

      if (incMulti && sec.pairs.length >= 3) {
        const picked = sec.pairs.slice(0, 3).map(([k]) => k);
        const decoy = "以上与本节完全无关的干扰项";
        questions.push({
          type: "multiple",
          q: `在「${sec.name}」章节中，下列哪些属于核心概念要点？（多选）`,
          options: [...picked, decoy],
          answer: "ABC",
          explain: `本节核心要点包含：${picked.join("、")}。`,
        });
      }

      sec.bullets.forEach((b, bi) => {
        if (incFc) flashcards.push({ front: `${sec.name} · 要点 ${bi + 1}`, back: b, tag: sec.name });
        if (incJudge) {
          questions.push({
            type: "judge",
            q: `根据「${sec.name}」资料：${b}`,
            options: [],
            answer: "对",
            explain: `原文摘录：${b}`,
          });
        }
      });

      return { name: sec.name, questions, flashcards };
    });

    return normalizeQuizData({ title, subjects }, title);
  }

  function makeJsonResp(obj, status = 200) {
    return new Response(JSON.stringify(obj), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  window.fetch = async (input, init) => {
    const urlStr = typeof input === "string" ? input : (input && input.url) || "";
    const path = urlStr.replace(/^https?:\/\/[^/]+/, "").split("?")[0];

    if (path === "/api/demo") {
      return makeJsonResp(await loadDemo());
    }
    if (path === "/api/import" || path === "/api/convert" || path === "/api/normalize" || path === "/api/export") {
      try {
        const body = init && init.body ? JSON.parse(String(init.body)) : {};
        if (path === "/api/import") {
          const text = String(body.text || "");
          const filename = String(body.filename || "");
          const trimmed = text.trim();
          let data;
          let detectedMode = "markdown_exam";
          if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            data = normalizeQuizData(JSON.parse(trimmed), filename.replace(/\.json$/i, "") || "导入题库");
            detectedMode = "json";
          } else {
            try {
              data = parseMarkdownExam(trimmed, filename.replace(/\.(md|txt)$/i, "") || "导入试卷");
            } catch {
              data = convertPlainDocument({ text: trimmed, title: filename.replace(/\.(md|txt)$/i, "") || "资料转题" });
              detectedMode = "plain_doc";
            }
          }
          return makeJsonResp({ ok: true, detectedMode, data });
        }
        if (path === "/api/convert") {
          const data = convertPlainDocument(body);
          return makeJsonResp({ ok: true, data });
        }
        if (path === "/api/normalize") {
          const data = normalizeQuizData(body.data);
          return makeJsonResp({ ok: true, data });
        }
        if (path === "/api/export") {
          const data = normalizeQuizData(body.data, "离线刷题练习");
          const tpl = await loadTemplate();
          const escTitle = data.title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
          const safeJson = JSON.stringify(data).replace(/<\//g, "<\\/");
          const hash = sha1Short(data.title);
          const html = tpl
            .replace("__PAGE_TITLE__", escTitle)
            .replace("__ALL_DATA_JSON__", safeJson)
            .replace("__QUIZ_HASH__", hash);
          const safeName = (data.title || "离线刷题").replace(/[\\/:*?"<>|\s]+/g, "_") + "-离线刷题.html";
          return makeJsonResp({ ok: true, filename: safeName, html });
        }
      } catch (err) {
        return makeJsonResp({ ok: false, error: err && err.message ? err.message : "处理失败" }, 400);
      }
    }
    return realFetch(input, init);
  };
})();
