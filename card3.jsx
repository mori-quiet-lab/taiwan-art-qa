const { useState, useEffect, useMemo, useRef } = React;

const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
  "accent": "#b5532a",
  "sort": "by-reviewer"
} /*EDITMODE-END*/;

const ACCENTS = [
["#b5532a", "#8a3f20", "#f6efe2"],
["#5b6b3a", "#3f4a28", "#f4f1e6"],
["#2f3b4a", "#1c2530", "#f1efe9"]];


const URL_KEY = "gs-url";
const HARDCODED_GS_URL = "https://script.google.com/macros/s/AKfycbyT00cVSV32rJs-_XLLfbSy_5Lj6KIgYy3ms3O6KllUq7OUiNt1OisePU_ns07fvmc/exec";
const HEARTBEAT_MS = 5000; // 編輯中時，每 5 秒送一次心跳
const EDIT_FRESH_MS = 15000; // 15 秒內收到對方心跳視為「正在編輯」
const POLL_MS = 6000; // 每 6 秒拉一次遠端狀態
const SESSION_ID = crypto.randomUUID && crypto.randomUUID() || Math.random().toString(36).slice(2) + Date.now();

function timeAgo(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 30) return "剛剛";
  if (diff < 60) return `${Math.floor(diff)} 秒前`;
  if (diff < 3600) return `${Math.floor(diff / 60)} 分鐘前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小時前`;
  return d.toLocaleString("zh-Hant", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function buildQuestionList(reviewers) {
  const out = [];
  reviewers.forEach((r) => {
    r.questions.forEach((q, qi) => {
      out.push({
        id: `${r.no}-${qi}`,
        text: q,
        reviewerNo: r.no,
        reviewerName: r.name,
        reviewerSid: r.sid,
        qIndex: qi,
        qTotal: r.questions.length
      });
    });
  });
  return out;
}

window.ACCENTS = ACCENTS;
window.TWEAK_DEFAULTS = TWEAK_DEFAULTS;

// ===== Setup modal — 只剩網址 =====
function SetupModal({ open, initialUrl, onSave, onClose, canClose }) {
  const [url, setUrl] = useState(initialUrl || "");
  useEffect(() => {setUrl(initialUrl || "");}, [initialUrl, open]);
  if (!open) return null;
  const valid = /^https:\/\/script\.google\.com\/macros\/.+\/exec/.test(url.trim());
  return (
    <div className="modal-back" onClick={canClose ? onClose : null}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <span className="modal-eyebrow">SETUP</span>
          <h2>連線設定</h2>
          <p>填入 Apps Script 部署網址即可開始。此資訊只存在你的瀏覽器（localStorage）。</p>
        </header>
        <div className="modal-body">
          <label className="field">
            <span className="field-label">Apps Script Web App 網址</span>
            <input
              type="text"
              placeholder="https://script.google.com/macros/s/AKfycb…/exec"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              spellCheck={false} />
            
            <span className="field-hint">在試算表「擴充功能 → Apps Script」貼上 apps-script.gs 並部署為 Web App 後取得。</span>
          </label>
        </div>
        <footer className="modal-foot">
          {canClose && <button className="btn-ghost-light" onClick={onClose}>取消</button>}
          <button
            className={"btn-primary" + (!valid ? " is-disabled" : "")}
            disabled={!valid}
            onClick={() => onSave({ url: url.trim() })}>
            
            儲存設定
          </button>
        </footer>
      </div>
    </div>);

}

// ===== Question Card =====
function QuestionCard({ q, index, value, onChange, onFocus, status, remoteEntry, isLockedByOther, onSave }) {
  const [shake, setShake] = useState(false);
  const filled = (value || "").trim().length > 0;
  const isSaved = status === "saved";
  const isSaving = status === "saving";
  const isEdited = status === "edited";

  function handleSave() {
    if (!filled) {
      setShake(true);
      setTimeout(() => setShake(false), 500);
      return;
    }
    onSave();
  }

  let btnLabel;
  if (isSaving) btnLabel = "同步中…";else
  if (isSaved) btnLabel = "✓ 已記錄";else
  if (isEdited) btnLabel = "更新並同步";else
  btnLabel = "儲存並同步";

  return (
    <article
      className={"q-card" + (isSaved ? " is-saved" : "") + (shake ? " shake" : "") + (isLockedByOther ? " is-locked" : "")}
      data-screen-label={`Question ${index + 1} / ${q.reviewerName}-${q.qIndex + 1}`}>
      
      <div className="q-index-col">
        <span className="q-index-num">{String(index + 1).padStart(2, "0")}</span>
        <span className="q-index-line"></span>
        {isSaved && <span className="q-index-check">✓</span>}
      </div>

      <div className="q-body">
        <header className="q-attrib">
          <span className="q-attrib-no">編號 {q.reviewerNo}</span>
          <span className="q-attrib-dot">·</span>
          <span className="q-attrib-name">{q.reviewerName}</span>
          <span className="q-attrib-sid">[{q.reviewerSid}]</span>
          <span className="q-attrib-spacer"></span>
          <span className="q-attrib-which">
            提問 {q.qIndex + 1} <span className="q-attrib-slash">/</span> {q.qTotal}
          </span>
        </header>

        {isLockedByOther &&
        <div className="q-lock-banner">
            <span className="q-lock-icon">🔒</span>
            <span>此題正在被編輯，建議稍後再回。</span>
          </div>
        }

        <p className="q-text">{q.text}</p>

        <div className="q-response">
          <div className="q-resp-label">
            <span className="q-resp-tag">回覆</span>
            <span className="q-resp-meta">
              {filled ? `${(value || "").length} 字` : "尚未填寫"}
              {remoteEntry && remoteEntry["更新時間"] &&
              <span className="q-resp-time">・上次同步 {timeAgo(remoteEntry["更新時間"])}</span>
              }
            </span>
          </div>
          <textarea
            className="q-ta"
            placeholder="輸入回覆內容…儲存後將同步至 Google Sheets"
            value={value || ""}
            rows={4}
            onFocus={onFocus}
            onChange={(e) => onChange(e.target.value)} />
          
          <div className="q-actions">
            <span className={"q-sync-state s-" + status}>
              {status === "idle" && "尚未同步"}
              {status === "edited" && "● 有未儲存變更"}
              {status === "saving" && "同步中…"}
              {status === "saved" && "✓ 已同步"}
            </span>
            <button
              className={"q-save" + (isSaved ? " is-saved" : "") + (isSaving ? " is-saving" : "") + (!filled ? " is-disabled" : "")}
              onClick={handleSave}
              disabled={isSaving}>
              
              {btnLabel}
            </button>
          </div>
        </div>
      </div>
    </article>);

}

function ProgressDial({ done, total }) {
  const pct = total > 0 ? done / total : 0;
  const r = 38;
  const c = 2 * Math.PI * r;
  return (
    <div className="dial">
      <svg viewBox="0 0 100 100" width="96" height="96">
        <circle cx="50" cy="50" r={r} className="dial-bg" />
        <circle cx="50" cy="50" r={r} className="dial-fg" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} transform="rotate(-90 50 50)" />
      </svg>
      <div className="dial-label" style={{ fontWeight: "500" }}>
        <span className="dial-num">{done}</span>
        <span className="dial-total">/ {total}</span>
        <span className="dial-cap">已記錄</span>
      </div>
    </div>);

}

window.SetupModal = SetupModal;
window.QuestionCard = QuestionCard;
window.ProgressDial = ProgressDial;
window.buildQuestionList = buildQuestionList;
window.timeAgo = timeAgo;
window.URL_KEY = URL_KEY;
window.HARDCODED_GS_URL = HARDCODED_GS_URL;
window.SESSION_ID = SESSION_ID;
window.HEARTBEAT_MS = HEARTBEAT_MS;
window.EDIT_FRESH_MS = EDIT_FRESH_MS;
window.POLL_MS = POLL_MS;