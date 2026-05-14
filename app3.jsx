const { useState, useEffect, useMemo, useRef, useCallback } = React;

function App() {
  const [t, setTweak] = useTweaks(window.TWEAK_DEFAULTS);
  const [reviewers, setReviewers] = useState(() => {
    try {
      const raw = localStorage.getItem("custom-reviewers");
      if (raw) return JSON.parse(raw);
    } catch {}
    return window.REVIEWERS;
  });
  // 從遠端 rows 重建 reviewers（保留 sheet 中的 qid）
  function rebuildReviewersFromRemote(rows) {
    const map = new Map();
    const order = [];
    rows.forEach((row) => {
      const name = String(row["評分者姓名"] || "").trim();
      const no = String(row["評分者編號"] || "—").trim();
      const sid = String(row["學號"] || "—").trim();
      if (!name) return;
      const key = `${no}|${name}`;
      if (!map.has(key)) {
        map.set(key, { no, name, sid, questions: [], _qids: [] });
        order.push(key);
      }
      const r = map.get(key);
      r.questions.push(String(row["題目"] || ""));
      r._qids.push(row.qid);
    });
    return order.map(k => map.get(k)).filter(r => r.questions.some(q => q));
  }

  const allQuestions = useMemo(() => {
    // 若有 _qids（從 sheet 重建來），用真實 qid；否則用 buildQuestionList 預設
    if (reviewers[0] && reviewers[0]._qids) {
      const out = [];
      reviewers.forEach((r) => {
        r.questions.forEach((q, qi) => {
          out.push({
            id: r._qids[qi],
            text: q,
            reviewerNo: r.no,
            reviewerName: r.name,
            reviewerSid: r.sid,
            qIndex: qi,
            qTotal: r.questions.length,
          });
        });
      });
      return out;
    }
    return window.buildQuestionList(reviewers);
  }, [reviewers]);
  const totalQ = allQuestions.length;
  const totalReviewers = reviewers.length;

  // GS URL is hardcoded — no setup needed
  const gsUrl = window.HARDCODED_GS_URL;
  const [uploadOpen, setUploadOpen] = useState(false);

  function handleUploaded(parsed) {
    // 新增成功後不直接動本地，靠下次輪詢自動帶回。
    // 但為了使用者體感即時，先提示，輪詢會在 ~6 秒內到達。
  }

  // Local state
  const [answers, setAnswers] = useState({});
  const [statusMap, setStatusMap] = useState({});      // idle | edited | saving | saved
  const [remote, setRemote] = useState({});            // raw row from sheet, keyed by qid
  const [lastSync, setLastSync] = useState(null);
  const [syncErr, setSyncErr] = useState(null);
  const [, setTick] = useState(0);                     // refresh "X 分鐘前"
  useEffect(() => {
    const id = setInterval(() => setTick(x => x + 1), 5000);
    return () => clearInterval(id);
  }, []);

  // ----- 心跳 (editing heartbeat) -----
  // 當任一 textarea 在輸入狀態，每 5 秒對該 qid 送 action="edit"
  const editingQidRef = useRef(null);
  const heartbeatTimerRef = useRef(null);

  const sendHeartbeat = useCallback(async (qid) => {
    if (!gsUrl || !qid) return;
    const q = allQuestions.find(x => x.id === qid);
    if (!q) return;
    try {
      await fetch(gsUrl, {
        method: "POST",
        body: JSON.stringify({
          qid,
          action: "edit",
          session: window.SESSION_ID,
          reviewerNo: q.reviewerNo,
          reviewerName: q.reviewerName,
          reviewerSid: q.reviewerSid,
          qIndex: q.qIndex,
          text: q.text,
        }),
      });
    } catch {}
  }, [gsUrl, allQuestions]);

  function startEditing(qid) {
    if (editingQidRef.current === qid) return;
    if (heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
    editingQidRef.current = qid;
    sendHeartbeat(qid); // 馬上送一次
    heartbeatTimerRef.current = setInterval(() => {
      if (editingQidRef.current) sendHeartbeat(editingQidRef.current);
    }, window.HEARTBEAT_MS);
  }

  // 失焦或儲存後停止心跳
  useEffect(() => {
    const onBlur = (e) => {
      if (e.target.tagName === "TEXTAREA") {
        if (heartbeatTimerRef.current) {
          clearInterval(heartbeatTimerRef.current);
          heartbeatTimerRef.current = null;
        }
        editingQidRef.current = null;
      }
    };
    document.addEventListener("focusout", onBlur);
    return () => document.removeEventListener("focusout", onBlur);
  }, []);

  // ----- 輪詢 -----
  useEffect(() => {
    if (!gsUrl) return;
    let cancelled = false;
    async function pull() {
      try {
        const res = await fetch(gsUrl, { method: "GET" });
        const data = await res.json();
        if (cancelled || !data.ok) return;
        const r = {};
        data.rows.forEach((row) => { r[row.qid] = row; });
        setRemote(r);
        setLastSync(new Date());
        setSyncErr(null);

        // 從遠端 rows 重建 reviewers（讓 sheet 後台的編輯能即時反映到網頁）
        if (data.rows.length > 0) {
          const newReviewers = rebuildReviewersFromRemote(data.rows);
          if (newReviewers.length > 0) {
            setReviewers(newReviewers);
            localStorage.setItem("custom-reviewers", JSON.stringify(newReviewers));
          }
        }

        // Merge: 把遠端的 answer 合進本地（不會覆蓋正在編輯的）
        setAnswers((prevA) => {
          const nextA = { ...prevA };
          setStatusMap((prevS) => {
            const nextS = { ...prevS };
            Object.entries(r).forEach(([qid, row]) => {
              const st = prevS[qid];
              if (st === "edited" || st === "saving") return;
              const ans = row["回覆內容"];
              if (ans != null && ans !== "") {
                nextA[qid] = ans;
                nextS[qid] = "saved";
              }
            });
            return nextS;
          });
          return nextA;
        });
      } catch (e) {
        if (!cancelled) setSyncErr(String(e.message || e));
      }
    }
    pull();
    const id = setInterval(pull, window.POLL_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, [gsUrl]);

  function setAnswerFor(qid, v) {
    setAnswers(prev => ({ ...prev, [qid]: v }));
    setStatusMap(prev => {
      if (prev[qid] === "saving") return prev;
      return { ...prev, [qid]: "edited" };
    });
    startEditing(qid);
  }

  async function saveOne(qid) {
    const q = allQuestions.find(x => x.id === qid);
    if (!q) return;
    if (!gsUrl) return;
    setStatusMap(prev => ({ ...prev, [qid]: "saving" }));

    // 停止心跳
    if (editingQidRef.current === qid && heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
      editingQidRef.current = null;
    }

    const payload = {
      qid,
      action: "save",
      reviewerNo: q.reviewerNo,
      reviewerName: q.reviewerName,
      reviewerSid: q.reviewerSid,
      qIndex: q.qIndex,
      text: q.text,
      answer: answers[qid] || "",
    };

    try {
      const res = await fetch(gsUrl, { method: "POST", body: JSON.stringify(payload) });
      let ok = true;
      try { const d = await res.json(); if (d && d.ok === false) ok = false; } catch {}
      if (!ok) throw new Error("server rejected");
      setStatusMap(prev => ({ ...prev, [qid]: "saved" }));
      setRemote(prev => ({ ...prev, [qid]: { ...(prev[qid] || {}), "回覆內容": payload.answer, "更新時間": new Date().toISOString(), "編輯中session": "", "編輯中時間": "" } }));
    } catch (e) {
      setStatusMap(prev => ({ ...prev, [qid]: "edited" }));
      alert("同步失敗：" + (e.message || e) + "\n請檢查 Apps Script 網址與部署設定。");
    }
  }

  // 判斷某題是否「正在被別人編輯」
  function isLockedByOther(qid) {
    const r = remote[qid];
    if (!r) return false;
    const ts = r["編輯中時間"];
    const session = r["編輯中session"];
    if (!ts || !session) return false;
    if (session === window.SESSION_ID) return false;
    const age = Date.now() - new Date(ts).getTime();
    return age < window.EDIT_FRESH_MS;
  }

  // 篩選
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");

  const sortedQs = useMemo(() => {
    const arr = allQuestions.slice();
    if (t.sort === "by-question-count") arr.sort((a, b) => a.text.length - b.text.length);
    return arr;
  }, [allQuestions, t.sort]);

  // 「已記錄」依遠端回覆是否存在判定，與本地編輯狀態解耦
  // → 編輯他人已存的題目時，不會因 status 變成 "edited" 而從「已記錄」消失
  function isRecorded(qid) {
    const r = remote[qid];
    return !!(r && String(r["回覆內容"] || "").trim().length > 0);
  }
  const savedCount = allQuestions.filter(q => isRecorded(q.id)).length;
  const pendingCount = totalQ - savedCount;

  const visibleQs = useMemo(() => sortedQs.filter((q) => {
    const recorded = isRecorded(q.id);
    if (filter === "pending" && recorded) return false;
    if (filter === "saved" && !recorded) return false;
    if (search.trim()) {
      const s = search.trim().toLowerCase();
      const hay = (q.text + " " + q.reviewerName + " " + q.reviewerNo).toLowerCase();
      if (!hay.includes(s)) return false;
    }
    return true;
  }), [sortedQs, filter, search, remote]);

  const accentArr = window.ACCENTS.find(a => a[0] === t.accent) || window.ACCENTS[0];
  const cssVars = {
    "--accent": accentArr[0],
    "--accent-dk": accentArr[1],
    "--accent-soft": accentArr[2],
  };

  const isConnected = !!gsUrl && !syncErr && lastSync;

  return (
    <div className="page" style={cssVars}>
      <header className="site-head">
        <div className="head-inner">
          <div className="head-left">
            <div className="course-tag">
              <span className="course-dot"></span>
              <span className="course-name">課程・臺灣美術史</span>
              <span className="course-bullet">●</span>
              <span className="course-section">簡報組｜評分者提問回覆</span>
            </div>
            <h1 className="site-title">
              <span className="topic-line">外交困境中的<em>鄉土寫實</em>風潮</span>
            </h1>
            <p className="site-desc">
              共 <b>{totalReviewers}</b> 位評分者・<b>{totalQ}</b> 道問題。組員可自由挑選有把握或感興趣的題目作答，<b>單題填寫後即可儲存</b>，回覆內容會即時同步至 Google Sheets。同一題若有人正在編輯，會顯示鎖定提示避免覆蓋。
            </p>
          </div>
          <div className="head-right">
            <window.ProgressDial done={savedCount} total={totalQ} />
          </div>
        </div>
      </header>

      <div className="toolbar-wrap">
        <div className="toolbar">
          <div className="tb-filters">
            <button className={"tb-pill" + (filter === "all" ? " is-active" : "")} onClick={() => setFilter("all")}>
              全部 <span className="tb-count">{totalQ}</span>
            </button>
            <button className={"tb-pill" + (filter === "pending" ? " is-active" : "")} onClick={() => setFilter("pending")}>
              待回覆 <span className="tb-count">{pendingCount}</span>
            </button>
            <button className={"tb-pill" + (filter === "saved" ? " is-active" : "")} onClick={() => setFilter("saved")}>
              已記錄 <span className="tb-count">{savedCount}</span>
            </button>
          </div>
          <div className="tb-search">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.5"/>
              <path d="M11 11l3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
            <input type="text" placeholder="搜尋題目、評分者…" value={search} onChange={(e) => setSearch(e.target.value)} />
            {search && <button className="tb-clear" onClick={() => setSearch("")}>×</button>}
          </div>
          <button className="tb-settings" onClick={() => setUploadOpen(true)} title="新增題目">新增題目</button>
        </div>
      </div>

      <main className="qlist-wrap">
        <div className="qlist">
          {visibleQs.length === 0 && (
            <div className="empty"><div className="empty-icon">⌕</div><p>沒有符合條件的題目</p></div>
          )}
          {visibleQs.map((q) => {
            const realIdx = allQuestions.findIndex(x => x.id === q.id);
            return (
              <window.QuestionCard
                key={q.id}
                q={q}
                index={realIdx}
                value={answers[q.id]}
                status={statusMap[q.id] || "idle"}
                remoteEntry={remote[q.id]}
                isLockedByOther={isLockedByOther(q.id)}
                onChange={(v) => setAnswerFor(q.id, v)}
                onFocus={() => startEditing(q.id)}
                onSave={() => saveOne(q.id)}
              />
            );
          })}
        </div>
      </main>

      <footer className="status-bar">
        <div className="sb-inner">
          <div className="sb-left">
            <span className={"sb-dot" + (isConnected ? " is-live" : (syncErr ? " is-err" : ""))}></span>
            <span className="sb-text">
              {isConnected && <><b>即時同步中</b>・上次更新 {window.timeAgo(lastSync?.toISOString())}</>}
              {!isConnected && !syncErr && <span>連線中…</span>}
              {syncErr && <><b>連線異常</b>・{syncErr}</>}
            </span>
          </div>
          <div className="sb-mid">
            <div className="sb-bar"><div className="sb-bar-fill" style={{ width: `${(savedCount/totalQ)*100}%` }}></div></div>
            <span className="sb-progress"><b>{savedCount}</b> <span className="sb-slash">/</span> {totalQ} 題已記錄</span>
          </div>
        </div>
      </footer>

      <window.UploadModal
        open={uploadOpen}
        gsUrl={gsUrl}
        onClose={() => setUploadOpen(false)}
        onAdded={handleUploaded}
      />

      <TweaksPanel title="Tweaks">
        <TweakSection label="主題色">
          <TweakColor label="Accent" value={t.accent} options={window.ACCENTS.map(a => a[0])} onChange={(v) => setTweak("accent", v)} />
        </TweakSection>
        <TweakSection label="排序">
          <TweakRadio label="Order" value={t.sort} options={[
            { value: "by-reviewer", label: "依評分者" },
            { value: "by-question-count", label: "依長度" },
          ]} onChange={(v) => setTweak("sort", v)} />
        </TweakSection>
      </TweaksPanel>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
