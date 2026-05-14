// 新增題目 — 表單式追加，不影響既有題目
const { useState, useEffect, useRef } = React;

function makeBlankReviewer() {
  return { no: "", name: "", sid: "", questions: [""] };
}

function AddQuestionsModal({ open, gsUrl, onClose, onAdded }) {
  const [reviewers, setReviewers] = useState([]);
  const [stage, setStage] = useState("edit"); // edit | confirm | uploading | done | error
  const [error, setError] = useState(null);
  const confirmRef = useRef(null);

  useEffect(() => {
    if (open) {
      setReviewers([makeBlankReviewer()]);
      setStage("edit");
      setError(null);
    }
  }, [open]);

  function updateReviewer(i, patch) {
    setReviewers(prev => prev.map((r, idx) => idx === i ? { ...r, ...patch } : r));
  }
  function updateQ(i, qi, text) {
    setReviewers(prev => prev.map((r, idx) => {
      if (idx !== i) return r;
      const qs = r.questions.slice();
      qs[qi] = text;
      return { ...r, questions: qs };
    }));
  }
  function addQ(i) {
    setReviewers(prev => prev.map((r, idx) => idx === i
      ? { ...r, questions: [...r.questions, ""] } : r));
  }
  function removeQ(i, qi) {
    setReviewers(prev => prev.map((r, idx) => {
      if (idx !== i) return r;
      const qs = r.questions.filter((_, k) => k !== qi);
      return { ...r, questions: qs.length > 0 ? qs : [""] };
    }));
  }
  function addReviewer() {
    setReviewers(prev => [...prev, makeBlankReviewer()]);
  }
  function removeReviewer(i) {
    if (reviewers.length === 1) {
      setReviewers([makeBlankReviewer()]);
      return;
    }
    setReviewers(prev => prev.filter((_, idx) => idx !== i));
  }

  function validate() {
    const cleaned = reviewers.map(r => ({
      no: (r.no || "").trim() || "—",
      name: (r.name || "").trim(),
      sid: (r.sid || "").trim() || "—",
      questions: (r.questions || []).map(q => (q || "").trim()).filter(q => q.length > 0),
    })).filter(r => r.name || r.questions.length > 0);

    if (cleaned.length === 0) throw new Error("請至少填寫 1 位評分者的題目");
    const missing = cleaned.find(r => !r.name);
    if (missing) throw new Error("有評分者尚未填寫姓名");
    const noQ = cleaned.find(r => r.questions.length === 0);
    if (noQ) throw new Error(`評分者「${noQ.name}」尚未填寫任何題目`);

    const questions = [];
    cleaned.forEach((r) => {
      r.questions.forEach((q, qi) => {
        questions.push({
          qid: "", // 後端會自動分配避免衝突
          reviewerNo: r.no,
          reviewerName: r.name,
          reviewerSid: r.sid,
          qIndex: qi,
          text: q,
        });
      });
    });
    return { reviewers: cleaned, questions };
  }

  function handleNext() {
    try {
      const parsed = validate();
      setError(null);
      confirmRef.current = parsed;
      setStage("confirm");
    } catch (e) {
      setError(e.message);
    }
  }

  async function submit() {
    const parsed = confirmRef.current;
    if (!parsed || !gsUrl) return;
    setStage("uploading");
    try {
      const res = await fetch(gsUrl, {
        method: "POST",
        body: JSON.stringify({
          action: "appendQuestions",
          questions: parsed.questions,
        }),
      });
      let ok = true;
      try { const d = await res.json(); if (d && d.ok === false) ok = false; } catch {}
      if (!ok) throw new Error("server rejected");
      setStage("done");
      onAdded && onAdded(parsed);
      setTimeout(onClose, 1200);
    } catch (e) {
      setError(e.message || String(e));
      setStage("error");
    }
  }

  if (!open) return null;
  const totalQ = reviewers.reduce((s, r) => s + r.questions.filter(q => q.trim()).length, 0);

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <span className="modal-eyebrow">ADD QUESTIONS</span>
          <h2>新增題目</h2>
          <p>新增評分者與其題目，送出後會<b>追加</b>到試算表，不影響既有題目與回覆。如需修改或刪除既有題目，請直接到 Google Sheets 後台編輯。</p>
        </header>

        {stage === "edit" && (
          <>
            <div className="modal-body editor-body">
              <div className="editor-stats">
                <span>本次新增 <b>{reviewers.length}</b> 位評分者</span>
                <span className="ed-sep">·</span>
                <span><b>{totalQ}</b> 道題目</span>
              </div>

              <div className="editor-list">
                {reviewers.map((r, i) => (
                  <div key={i} className="ed-rev">
                    <div className="ed-rev-head">
                      <span className="ed-rev-tag">評分者 {i + 1}</span>
                      <span className="ed-rev-spacer"></span>
                      <button className="ed-icon-btn ed-del" onClick={() => removeReviewer(i)} title="移除此評分者">移除</button>
                    </div>
                    <div className="ed-rev-fields">
                      <label className="ed-field ed-field-sm">
                        <span>編號</span>
                        <input type="text" value={r.no} onChange={(e) => updateReviewer(i, { no: e.target.value })} placeholder="例：80" />
                      </label>
                      <label className="ed-field ed-field-md">
                        <span>姓名 <em>*</em></span>
                        <input type="text" value={r.name} onChange={(e) => updateReviewer(i, { name: e.target.value })} placeholder="例：張小美" />
                      </label>
                      <label className="ed-field ed-field-md">
                        <span>學號</span>
                        <input type="text" value={r.sid} onChange={(e) => updateReviewer(i, { sid: e.target.value })} placeholder="例：B34111099" />
                      </label>
                    </div>
                    <div className="ed-qs">
                      {r.questions.map((q, qi) => (
                        <div key={qi} className="ed-q">
                          <div className="ed-q-label">
                            <span className="ed-q-num">提問 {qi + 1}</span>
                            {r.questions.length > 1 && (
                              <button className="ed-icon-btn ed-del-sm" onClick={() => removeQ(i, qi)}>移除</button>
                            )}
                          </div>
                          <textarea
                            value={q}
                            onChange={(e) => updateQ(i, qi, e.target.value)}
                            placeholder="輸入提問內容…"
                            rows={2}
                          />
                        </div>
                      ))}
                      <button className="ed-add-q" onClick={() => addQ(i)}>＋ 新增此評分者的題目</button>
                    </div>
                  </div>
                ))}
              </div>

              <button className="ed-add-rev" onClick={addReviewer}>＋ 新增評分者</button>

              {error && <div className="ed-error">{error}</div>}
            </div>
            <footer className="modal-foot">
              <button className="btn-ghost-light" onClick={onClose}>取消</button>
              <button className="btn-primary" onClick={handleNext}>下一步：預覽</button>
            </footer>
          </>
        )}

        {stage === "confirm" && confirmRef.current && (
          <>
            <div className="modal-body status-body">
              <p style={{ fontFamily: "var(--serif)", fontSize: 22, fontWeight: 700, marginBottom: 8 }}>
                即將新增
              </p>
              <p style={{ fontFamily: "var(--sans)", fontSize: 14, color: "var(--ink-3)", marginBottom: 24 }}>
                <b>{confirmRef.current.reviewers.length}</b> 位評分者・<b>{confirmRef.current.questions.length}</b> 道題目
              </p>
              <p style={{ color: "var(--ink-3)", fontSize: 13 }}>
                新增的題目會立即出現在所有組員的網頁上，現有的回覆不會被影響。
              </p>
            </div>
            <footer className="modal-foot">
              <button className="btn-ghost-light" onClick={() => setStage("edit")}>返回修改</button>
              <button className="btn-primary" onClick={submit}>確認新增</button>
            </footer>
          </>
        )}

        {stage === "uploading" && (
          <div className="modal-body status-body">
            <div className="status-spinner"></div>
            <p>正在寫入試算表…</p>
          </div>
        )}

        {stage === "done" && (
          <div className="modal-body status-body">
            <div className="status-icon ok">✓</div>
            <p><b>新增完成</b></p>
          </div>
        )}

        {stage === "error" && (
          <>
            <div className="modal-body status-body">
              <div className="status-icon err">!</div>
              <p><b>失敗</b></p>
              <pre className="err-msg">{error}</pre>
            </div>
            <footer className="modal-foot">
              <button className="btn-ghost-light" onClick={onClose}>關閉</button>
              <button className="btn-primary" onClick={() => setStage("edit")}>返回修改</button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}

window.UploadModal = AddQuestionsModal;
