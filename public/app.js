let MODEL_BUNDLE = null;
let LAST_RUN = null;
let HISTORY = [];
let ACTIVE_HISTORY_ID = null;
let MODAL_LOCKED = false;
let SINGLE_FOCUS_MODE = false;
let CHART_FILTER_MODE = "all"; // "all" | "top3" | "custom"

const HISTORY_KEY = "epias_yuk_tahmin_history_v5";
const THEME_KEY = "epias_yuk_tahmin_theme";
const MAX_HISTORY = 3;

const MODEL_META = {
  cnn_lstm: { name: "1D-CNN + LSTM", color: "#dc2626", dash: "dash", group: 0, order: 1 },
  tcn: { name: "TCN", color: "#2563eb", dash: "solid", group: 0, order: 2 },
  dlinear: { name: "DLinear", color: "#16a34a", dash: "solid", group: 0, order: 3 },
  mlp: { name: "MLP", color: "#9333ea", dash: "dashdot", group: 0, order: 4 },
  cnn_only: { name: "Tekil 1D-CNN", color: "#db2777", dash: "dash", group: 0, order: 5 },
  transformer: { name: "Hafif Transformer", color: "#ea580c", dash: "solid", group: 0, order: 6 },
  gru: { name: "Masking + GRU", color: "#7c3aed", dash: "dashdot", group: 0, order: 7 },
  lstm_only: { name: "Tekil LSTM", color: "#b45309", dash: "dash", group: 0, order: 8 },
  bilstm: { name: "Bi-LSTM", color: "#4f46e5", dash: "dashdot", group: 0, order: 9 },
  svr: { name: "Doğrusal SVR", color: "#059669", dash: "solid", group: 1, order: 10 },
  ridge: { name: "Ridge Regresyon", color: "#0d9488", dash: "dash", group: 1, order: 11 },
  holt_winters: { name: "Holt-Winters", color: "#0891b2", dash: "dot", group: 1, order: 12 },
  wma: { name: "WMA (Ağırlıklı Ort.)", color: "#475569", dash: "dot", group: 1, order: 13 },
  seasonal_naive: { name: "Mevsimsel Naif", color: "#94a3b8", dash: "dot", group: 1, order: 14 },
};

const WINDOW_LABELS = {
  24: "24 Saat (1 Gün)",
  48: "48 Saat (2 Gün)",
  72: "72 Saat (3 Gün)",
  168: "168 Saat (1 Hafta)",
  720: "720 Saat (1 Ay)",
};

// ---------------------------------------------------------
// 0. TEMA, SAYI BİÇİMLENDİRME VE MODAL SİSTEMİ
// ---------------------------------------------------------
function isDarkTheme() {
  return document.documentElement.getAttribute("data-theme") === "dark";
}

function applyTheme(theme) {
  const dark = theme === "dark";
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  const icon = document.getElementById("theme-icon");
  const lbl = document.getElementById("theme-label");
  if (icon) icon.textContent = dark ? "☀️" : "🌙";
  if (lbl) lbl.textContent = dark ? "Açık Tema" : "Koyu Tema";
  try {
    localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
  } catch {}
  const view = getActiveView();
  if (view) drawChart(view, getVisibleChartModels());
}

function setupThemeToggle() {
  let saved = "light";
  try {
    saved = localStorage.getItem(THEME_KEY) || "light";
  } catch {}
  applyTheme(saved);

  document.getElementById("theme-toggle-btn")?.addEventListener("click", () => {
    applyTheme(isDarkTheme() ? "light" : "dark");
  });
}

function setEpiasDateMaxToday() {
  const dateEl = document.getElementById("epias-date");
  if (!dateEl) return;
  const nowTR = new Date(Date.now() + 3 * 3600 * 1000);
  const yyyy = nowTR.getUTCFullYear();
  const mm = String(nowTR.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(nowTR.getUTCDate()).padStart(2, "0");
  dateEl.max = `${yyyy}-${mm}-${dd}`;
}

function fmtTR(val, decimals = 2) {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return Number(val).toLocaleString("tr-TR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function openModal({ icon = "ℹ️", title = "Bilgi", bodyHtml = "", actions = [], lock = false }) {
  MODAL_LOCKED = lock;
  document.getElementById("modal-icon").textContent = icon;
  document.getElementById("modal-title").textContent = title;
  document.getElementById("modal-body").innerHTML = bodyHtml;

  const closeX = document.getElementById("modal-close-x");
  closeX.classList.toggle("hidden", lock);

  const actionsEl = document.getElementById("modal-actions");
  actionsEl.innerHTML = "";

  const btnList = actions.length
    ? actions
    : [{ label: "Tamam", className: "btn", onClick: closeModal }];

  btnList.forEach((act) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = act.className || "btn";
    b.textContent = act.label;
    b.addEventListener("click", () => {
      if (act.onClick) act.onClick();
      else closeModal();
    });
    actionsEl.appendChild(b);
  });

  document.getElementById("app-modal").classList.remove("hidden");
}

function closeModal() {
  if (MODAL_LOCKED) return;
  document.getElementById("app-modal").classList.add("hidden");
}

function showCompositeInfoModal() {
  openModal({
    icon: "📊",
    title: "Bileşik Performans Skoru (OWA Yaklaşımı)",
    bodyHtml: `
      <p>Tek bir hata ölçütüne bağlı kalmadan (ör. MAPE'nin gece taban yüküne aşırı duyarlılığı veya RMSE'nin yalnızca uç sapmalara odaklanması) modelleri dengeli kıyaslamak için uluslararası M4 zaman serisi yarışmalarındaki <strong>OWA (Overall Weighted Average)</strong> yaklaşımından uyarlanmıştır.</p>
      <div class="formula-box">
        Bileşik Skor = (1 / 3) × [ (MAPE / MAPE<sub>naif</sub>) + (RMSE / RMSE<sub>naif</sub>) + (MAE / MAE<sub>naif</sub>) ]
      </div>
      <ul>
        <li><strong>3 Bağımsız Hata Ekseni:</strong> Yüzdesel hata (MAPE), büyük sapma cezası (RMSE) ve doğrusal mutlak hata (MAE) eşit ağırlıkla birleştirilir.</li>
        <li><strong>Referans Eşiği:</strong> <strong>1,00</strong> değeri <em>Mevsimsel Naif</em> referansına eşittir.</li>
        <li><strong>Nasıl Okunur?</strong> Skor 1,00'den ne kadar küçükse model o kadar başarılıdır. Örneğin <strong>0,45</strong> skoru, üç eksende naif referansa göre ortalama <strong>%55 hata azalması</strong> anlamına gelir.</li>
      </ul>
    `,
    actions: [{ label: "Anladım", className: "btn", onClick: closeModal }],
  });
}

// ---------------------------------------------------------
// 1. BAŞLATMA, ÇOKLU AÇILIR LİSTELER VE GEÇMİŞ
// ---------------------------------------------------------
async function initModels() {
  setupThemeToggle();
  setEpiasDateMaxToday();
  setupDropdowns();
  setupModalListeners();
  setupSortListeners();
  loadHistory();
  renderHistory();

  const statusText = document.getElementById("model-status-text");
  const statusDot = document.getElementById("model-status-dot");
  try {
    const res = await fetch("models_weights.json");
    if (!res.ok) throw new Error("models_weights.json bulunamadı.");
    MODEL_BUNDLE = await res.json();
    statusText.textContent = "14 Model Hazır";
    statusDot.classList.add("ready");
  } catch (err) {
    statusText.textContent = "Model yükleme hatası";
    statusDot.classList.add("error");
    showError("Model ağırlıkları yüklenemedi: " + err.message);
  }
}

function setupModalListeners() {
  document.getElementById("modal-close-x").addEventListener("click", closeModal);
  document.getElementById("app-modal").addEventListener("click", (e) => {
    if (e.target.id === "app-modal") closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });
}

function setupSortListeners() {
  const sortSel = document.getElementById("metrics-sort-select");
  const infoBtn = document.getElementById("btn-composite-info");

  sortSel.addEventListener("change", () => {
    updateCompositeInfoVisibility();
    const view = getActiveView();
    if (view) renderMetricsTable(view);
  });

  infoBtn.addEventListener("click", showCompositeInfoModal);
  updateCompositeInfoVisibility();
}

function updateCompositeInfoVisibility() {
  const mode = document.getElementById("metrics-sort-select").value;
  const isComp = mode === "composite_asc" || mode === "composite_desc";
  document.getElementById("btn-composite-info").classList.toggle("hidden", !isComp);
}

function setupDropdowns() {
  const configs = [
    {
      id: "dd-models",
      fallback: "Yöntem seçin...",
      allBtn: "btn-models-all",
      clearBtn: "btn-models-clear",
      format: (vals) => (vals.length <= 2 ? vals.map((v) => MODEL_META[v]?.name || v).join(", ") : `${vals.length} adet seçildi`),
    },
    {
      id: "dd-metrics",
      fallback: "Ölçüt seçin...",
      allBtn: "btn-metrics-all",
      clearBtn: "btn-metrics-clear",
      format: (vals) => (vals.length <= 2 ? vals.join(", ") : `${vals.length} adet seçildi`),
    },
    {
      id: "dd-windows",
      fallback: "Pencere seçin...",
      allBtn: "btn-windows-all",
      clearBtn: "btn-windows-clear",
      format: (vals) => {
        if (vals.length === 1) return `${vals[0]} Saat`;
        if (vals.length <= 3) return vals.map((v) => `${v}s`).join(", ");
        return `${vals.length} pencere seçildi`;
      },
    },
    {
      id: "dd-horizons",
      fallback: "Ufuk seçin...",
      allBtn: "btn-horizons-all",
      clearBtn: "btn-horizons-clear",
      format: (vals) => {
        if (vals.length === 1) return `${vals[0]} Saat`;
        if (vals.length <= 3) return vals.map((v) => `${v}s`).join(", ");
        return `${vals.length} ufuk seçildi`;
      },
    },
  ];

  configs.forEach(({ id, fallback, allBtn, clearBtn, format }) => {
    const el = document.getElementById(id);
    const btn = el.querySelector(".dropdown-toggle");
    const txt = el.querySelector(".dd-text");

    const updateLabel = () => {
      const checked = Array.from(el.querySelectorAll("input[type='checkbox']:checked")).map((c) => c.value);
      txt.textContent = checked.length ? format(checked) : fallback;
    };

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      document.querySelectorAll(".dropdown").forEach((d) => {
        if (d !== el) d.classList.remove("open");
      });
      el.classList.toggle("open");
    });

    el.querySelectorAll("input[type='checkbox']").forEach((cb) => cb.addEventListener("change", updateLabel));

    document.getElementById(allBtn)?.addEventListener("click", (e) => {
      e.stopPropagation();
      el.querySelectorAll("input[type='checkbox']").forEach((cb) => (cb.checked = true));
      updateLabel();
    });

    document.getElementById(clearBtn)?.addEventListener("click", (e) => {
      e.stopPropagation();
      el.querySelectorAll("input[type='checkbox']").forEach((cb) => (cb.checked = false));
      updateLabel();
    });

    updateLabel();
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".dropdown")) {
      document.querySelectorAll(".dropdown").forEach((d) => d.classList.remove("open"));
    }
  });
}

function getSelectedModels() {
  return Array.from(document.querySelectorAll("#dd-models input:checked")).map((c) => c.value);
}

function getSelectedMetrics() {
  return Array.from(document.querySelectorAll("#dd-metrics input:checked")).map((c) => c.value);
}

function getSelectedWindows() {
  return Array.from(document.querySelectorAll("#dd-windows input:checked"))
    .map((c) => Number(c.value))
    .sort((a, b) => a - b);
}

function getSelectedHorizons() {
  return Array.from(document.querySelectorAll("#dd-horizons input:checked"))
    .map((c) => Number(c.value))
    .sort((a, b) => a - b);
}

function getActiveView() {
  if (!LAST_RUN) return null;
  return LAST_RUN.views[`${LAST_RUN.activeInput}_${LAST_RUN.activeHorizon}`] || null;
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) HISTORY = parsed.slice(0, MAX_HISTORY);
  } catch {
    HISTORY = [];
  }
}

function saveHistory() {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(HISTORY.slice(0, MAX_HISTORY)));
  } catch {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(HISTORY.slice(0, 1)));
    } catch {}
  }
}

function addToHistory(run) {
  HISTORY = [run, ...HISTORY].slice(0, MAX_HISTORY);
  ACTIVE_HISTORY_ID = run.id;
  saveHistory();
  renderHistory();
}

function renderHistory() {
  const card = document.getElementById("history-card");
  const list = document.getElementById("history-list");

  if (!HISTORY.length) {
    card.classList.add("hidden");
    list.innerHTML = "";
    return;
  }

  card.classList.remove("hidden");

  list.innerHTML = HISTORY.map((run) => {
    const view = run.views[`${run.activeInput}_${run.activeHorizon}`];
    const firstKey = run.selectedModels[0];
    const pts = view?.predictions?.[firstKey] || [];
    const peak = pts.length ? Math.max(...pts) : 0;
    const isActive = run.id === ACTIVE_HISTORY_ID ? "active" : "";
    const comboTag =
      run.inputWindows.length === 1 && run.horizons.length === 1
        ? `Girdi:${run.inputWindows[0]}s → ${run.horizons[0]}s`
        : `${run.inputWindows.length} Girdi × ${run.horizons.length} Ufuk`;

    return `
      <button type="button" class="history-item ${isActive}" data-id="${run.id}">
        <div class="h-top">
          <span class="h-tag">${run.modeTag} · ${comboTag}</span>
          <span class="h-time">${run.savedAt || ""}</span>
        </div>
        <div class="h-source" title="${run.source}">${run.source}</div>
        <div class="h-meta">${run.selectedModels.length} Yöntem · Puant: <strong>${fmtTR(peak, 0)} ${run.unit}</strong></div>
      </button>`;
  }).join("");

  list.querySelectorAll(".history-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const found = HISTORY.find((h) => h.id === btn.dataset.id);
      if (found) {
        ACTIVE_HISTORY_ID = found.id;
        renderHistory();
        renderRun(found, false);
      }
    });
  });
}

// ---------------------------------------------------------
// 2. SİNİR AĞI VE GELENEKSEL MODEL MOTORLARI (14 MODEL × 5 PENCERE)
// ---------------------------------------------------------
function actFn(v, name) {
  if (name === "relu") return v > 0 ? v : 0;
  if (name === "tanh") return Math.tanh(v);
  if (name === "sigmoid") {
    const c = Math.max(-50, Math.min(50, v));
    return 1.0 / (1.0 + Math.exp(-c));
  }
  if (name === "hard_sigmoid") return Math.max(0.0, Math.min(1.0, 0.2 * v + 0.5));
  return v;
}

function runLayer(x, layer) {
  if (layer.type === "Conv1D") {
    const { W, b } = layer;
    const K = W.length, Cin = W[0].length, Cout = b.length, T = x.length;
    const d = layer.dilation_rate || 1;
    const isCausal = layer.padding === "causal";
    const isSame = layer.padding === "same";
    const padLeft = isCausal ? (K - 1) * d : isSame ? Math.floor(((K - 1) * d) / 2) : 0;
    const outT = isCausal || isSame ? T : T - (K - 1) * d;
    const out = new Array(outT);
    for (let t = 0; t < outT; t++) {
      const row = new Float64Array(Cout);
      for (let co = 0; co < Cout; co++) row[co] = b[co];
      for (let k = 0; k < K; k++) {
        const idx = t + k * d - padLeft;
        if (idx >= 0 && idx < T) {
          const xRow = x[idx], wk = W[k];
          for (let ci = 0; ci < Cin; ci++) {
            const xVal = xRow[ci], wci = wk[ci];
            for (let co = 0; co < Cout; co++) row[co] += xVal * wci[co];
          }
        }
      }
      for (let co = 0; co < Cout; co++) row[co] = actFn(row[co], layer.activation);
      out[t] = row;
    }
    return out;
  }

  if (layer.type === "MaxPooling1D") {
    const p = layer.pool_size, s = layer.strides, C = x[0].length;
    const outT = Math.floor((x.length - p) / s) + 1;
    const out = new Array(outT);
    for (let t = 0; t < outT; t++) {
      const row = new Float64Array(C);
      for (let c = 0; c < C; c++) {
        let m = -Infinity;
        for (let j = 0; j < p; j++) {
          const val = x[t * s + j][c];
          if (val > m) m = val;
        }
        row[c] = m;
      }
      out[t] = row;
    }
    return out;
  }

  if (layer.type === "LSTM") {
    const { W, U, b, units } = layer;
    const gates = 4 * units, Cin = W.length;
    const h = new Float64Array(units), c = new Float64Array(units), z = new Float64Array(gates);
    const seqOut = layer.return_sequences ? new Array(x.length) : null;
    for (let t = 0; t < x.length; t++) {
      for (let g = 0; g < gates; g++) z[g] = b[g];
      const xt = x[t];
      for (let ci = 0; ci < Cin; ci++) {
        const xv = xt[ci], wRow = W[ci];
        for (let g = 0; g < gates; g++) z[g] += xv * wRow[g];
      }
      for (let u = 0; u < units; u++) {
        const hv = h[u], uRow = U[u];
        for (let g = 0; g < gates; g++) z[g] += hv * uRow[g];
      }
      for (let u = 0; u < units; u++) {
        const ig = actFn(z[u], layer.recurrent_activation);
        const fg = actFn(z[units + u], layer.recurrent_activation);
        const gg = actFn(z[2 * units + u], layer.activation);
        const og = actFn(z[3 * units + u], layer.recurrent_activation);
        c[u] = fg * c[u] + ig * gg;
        h[u] = og * actFn(c[u], layer.activation);
      }
      if (seqOut) seqOut[t] = Float64Array.from(h);
    }
    return seqOut || h;
  }

  if (layer.type === "GRU") {
    const { W, U, b, units } = layer;
    const Cin = W.length;
    const h = new Float64Array(units);
    const zGate = new Float64Array(units);
    const rGate = new Float64Array(units);
    const hCand = new Float64Array(units);

    for (let t = 0; t < x.length; t++) {
      const xt = x[t];
      if (xt[0] === -1.0) continue;

      for (let u = 0; u < units; u++) {
        let zv = b[u], rv = b[units + u];
        for (let ci = 0; ci < Cin; ci++) {
          zv += xt[ci] * W[ci][u];
          rv += xt[ci] * W[ci][units + u];
        }
        for (let j = 0; j < units; j++) {
          zv += h[j] * U[j][u];
          rv += h[j] * U[j][units + u];
        }
        zGate[u] = actFn(zv, layer.recurrent_activation);
        rGate[u] = actFn(rv, layer.recurrent_activation);
      }
      for (let u = 0; u < units; u++) {
        let hv = b[2 * units + u];
        for (let ci = 0; ci < Cin; ci++) hv += xt[ci] * W[ci][2 * units + u];
        for (let j = 0; j < units; j++) hv += (rGate[j] * h[j]) * U[j][2 * units + u];
        hCand[u] = actFn(hv, layer.activation);
      }
      for (let u = 0; u < units; u++) {
        h[u] = zGate[u] * h[u] + (1.0 - zGate[u]) * hCand[u];
      }
    }
    return h;
  }

  if (layer.type === "Flatten") {
    const flat = [];
    for (let t = 0; t < x.length; t++) {
      for (let c = 0; c < x[t].length; c++) flat.push(x[t][c]);
    }
    return Float64Array.from(flat);
  }

  if (layer.type === "Dense") {
    const { W, b } = layer;
    const outDim = b.length;
    const out = new Float64Array(outDim);
    for (let o = 0; o < outDim; o++) out[o] = b[o];
    for (let i = 0; i < x.length; i++) {
      const xv = x[i], wRow = W[i];
      for (let o = 0; o < outDim; o++) out[o] += xv * wRow[o];
    }
    for (let o = 0; o < outDim; o++) out[o] = actFn(out[o], layer.activation);
    return out;
  }

  throw new Error("Desteklenmeyen katman: " + layer.type);
}

function runTrunk(input, trunk) {
  let h = input;
  for (const layer of trunk) h = runLayer(h, layer);
  return h;
}

function runLinear(vec, model) {
  const { W, b } = model;
  const out = new Float64Array(b.length);
  for (let o = 0; o < b.length; o++) {
    let s = b[o];
    for (let i = 0; i < vec.length; i++) s += vec[i] * W[i][o];
    out[o] = s;
  }
  return out;
}

function runDLinear(scaledIn, dl) {
  const half = Math.floor((dl.kernel_size || 25) / 2);
  const T = scaledIn.length;
  const trend = new Float64Array(T);
  const seasonal = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const s = Math.max(0, t - half);
    const e = Math.min(T - 1, t + half);
    let sum = 0;
    for (let i = s; i <= e; i++) sum += scaledIn[i];
    trend[t] = sum / (e - s + 1);
    seasonal[t] = scaledIn[t] - trend[t];
  }
  const outT = runLinear(trend, dl.trend);
  const outS = runLinear(seasonal, dl.seasonal);
  const out = new Float64Array(outT.length);
  for (let i = 0; i < out.length; i++) out[i] = outT[i] + outS[i];
  return out;
}

function layerNorm2D(mat, gamma, beta, eps = 1e-5) {
  const T = mat.length, D = gamma.length;
  const out = new Array(T);
  for (let t = 0; t < T; t++) {
    const row = mat[t];
    let mean = 0;
    for (let d = 0; d < D; d++) mean += row[d];
    mean /= D;
    let vr = 0;
    for (let d = 0; d < D; d++) vr += (row[d] - mean) ** 2;
    const invStd = 1 / Math.sqrt(vr / D + eps);
    const oRow = new Float64Array(D);
    for (let d = 0; d < D; d++) oRow[d] = ((row[d] - mean) * invStd) * gamma[d] + beta[d];
    out[t] = oRow;
  }
  return out;
}

function runTransformer(scaledIn, tr) {
  const { W: pcW, b: pcB, strides } = tr.patch_conv;
  const T = Math.floor(scaledIn.length / strides);
  const D = pcB.length;
  const x = new Array(T);
  for (let t = 0; t < T; t++) {
    const row = new Float64Array(D);
    for (let d = 0; d < D; d++) {
      let s = pcB[d];
      for (let k = 0; k < strides; k++) s += scaledIn[t * strides + k] * pcW[k][0][d];
      row[d] = s + tr.pos_emb[t][d];
    }
    x[t] = row;
  }

  const { num_heads: H, key_dim: Kd, Wq, bq, Wk, bk, Wv, bv, Wo, bo } = tr.mha;
  const scaleAtt = 1 / Math.sqrt(Kd);
  const headOuts = Array.from({ length: H }, () => new Array(T));

  for (let h = 0; h < H; h++) {
    const Q = new Array(T), K = new Array(T), V = new Array(T);
    for (let t = 0; t < T; t++) {
      const qt = new Float64Array(Kd), kt = new Float64Array(Kd), vt = new Float64Array(Kd);
      const xt = x[t];
      for (let k = 0; k < Kd; k++) {
        let sq = bq[h][k], sk = bk[h][k], sv = bv[h][k];
        for (let d = 0; d < D; d++) {
          const xv = xt[d];
          sq += xv * Wq[d][h][k];
          sk += xv * Wk[d][h][k];
          sv += xv * Wv[d][h][k];
        }
        qt[k] = sq; kt[k] = sk; vt[k] = sv;
      }
      Q[t] = qt; K[t] = kt; V[t] = vt;
    }

    for (let i = 0; i < T; i++) {
      const scores = new Float64Array(T);
      let maxS = -Infinity;
      for (let j = 0; j < T; j++) {
        let dot = 0;
        for (let k = 0; k < Kd; k++) dot += Q[i][k] * K[j][k];
        scores[j] = dot * scaleAtt;
        if (scores[j] > maxS) maxS = scores[j];
      }
      let sumExp = 0;
      for (let j = 0; j < T; j++) {
        scores[j] = Math.exp(scores[j] - maxS);
        sumExp += scores[j];
      }
      const oVec = new Float64Array(Kd);
      for (let j = 0; j < T; j++) {
        const w = scores[j] / sumExp;
        for (let k = 0; k < Kd; k++) oVec[k] += w * V[j][k];
      }
      headOuts[h][i] = oVec;
    }
  }

  const res1 = new Array(T);
  for (let t = 0; t < T; t++) {
    const row = new Float64Array(D);
    for (let d = 0; d < D; d++) {
      let s = bo[d];
      for (let h = 0; h < H; h++) {
        const hv = headOuts[h][t];
        for (let k = 0; k < Kd; k++) s += hv[k] * Wo[h][k][d];
      }
      row[d] = x[t][d] + s;
    }
    res1[t] = row;
  }
  const x1 = layerNorm2D(res1, tr.ln1.gamma, tr.ln1.beta);

  const res2 = new Array(T);
  for (let t = 0; t < T; t++) {
    const h1 = runLayer(x1[t], { type: "Dense", activation: "relu", ...tr.ffn1 });
    const h2 = runLayer(h1, { type: "Dense", activation: "linear", ...tr.ffn2 });
    const row = new Float64Array(D);
    for (let d = 0; d < D; d++) row[d] = x1[t][d] + h2[d];
    res2[t] = row;
  }
  const x2 = layerNorm2D(res2, tr.ln2.gamma, tr.ln2.beta);

  const flat = [];
  for (let t = 0; t < T; t++) {
    const p = runLayer(x2[t], { type: "Dense", activation: "relu", ...tr.tr_proj });
    for (let j = 0; j < p.length; j++) flat.push(p[j]);
  }
  return runLayer(Float64Array.from(flat), { type: "Dense", activation: "linear", ...tr.out });
}

function runHoltWinters(rawIn) {
  const m = 24;
  const alpha = 0.25, beta = 0.05, gamma = 0.25;
  let level = rawIn.slice(0, m).reduce((a, b) => a + b, 0) / m;
  let trend = 0;
  if (rawIn.length >= 2 * m) {
    const secondMean = rawIn.slice(m, 2 * m).reduce((a, b) => a + b, 0) / m;
    trend = (secondMean - level) / m;
  }
  const season = rawIn.slice(0, m).map((v) => v - level);

  for (let t = m; t < rawIn.length; t++) {
    const idx = t % m;
    const prevLevel = level;
    level = alpha * (rawIn[t] - season[idx]) + (1 - alpha) * (level + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
    season[idx] = gamma * (rawIn[t] - level) + (1 - gamma) * season[idx];
  }

  const out = [];
  for (let h = 1; h <= 24; h++) {
    const idx = (rawIn.length + h - 1) % m;
    out.push(Number((level + h * trend + season[idx]).toFixed(2)));
  }
  return out;
}

function runWMA(rawIn) {
  const numDays = Math.max(1, Math.floor(rawIn.length / 24));
  const out = [];
  for (let h = 0; h < 24; h++) {
    let wSum = 0, vSum = 0;
    for (let d = 0; d < numDays; d++) {
      const w = d + 1;
      vSum += w * rawIn[d * 24 + h];
      wSum += w;
    }
    out.push(Number((vSum / wSum).toFixed(2)));
  }
  return out;
}

function runSeasonalNaive(rawIn) {
  const ref = rawIn.length >= 168 ? rawIn.slice(-168, -144) : rawIn.slice(-24);
  return ref.map((v) => Number(v.toFixed(2)));
}

function runSingleModel(modelKey, rawIn, winBundle, sc) {
  const inv = (vec) => Array.from(vec, (v) => Number(((v - sc.min) / sc.scale).toFixed(2)));

  if (modelKey === "seasonal_naive") return runSeasonalNaive(rawIn);
  if (modelKey === "holt_winters") return runHoltWinters(rawIn);
  if (modelKey === "wma") return runWMA(rawIn);

  const scaledIn = rawIn.map((v) => v * sc.scale + sc.min);
  const x2D = scaledIn.map((v) => Float64Array.from([v]));

  if (modelKey === "ridge") return inv(runLinear(scaledIn, winBundle.ridge));
  if (modelKey === "svr") return inv(runLinear(scaledIn, winBundle.svr));
  if (modelKey === "mlp") return inv(runTrunk(Float64Array.from(scaledIn), winBundle.mlp.trunk));
  if (modelKey === "dlinear") return inv(runDLinear(scaledIn, winBundle.dlinear));
  if (modelKey === "cnn_only") return inv(runTrunk(x2D, winBundle.cnn_only.trunk));
  if (modelKey === "tcn") return inv(runTrunk(x2D, winBundle.tcn.trunk));
  if (modelKey === "lstm_only") return inv(runTrunk(x2D, winBundle.lstm_only.trunk));
  if (modelKey === "transformer") return inv(runTransformer(scaledIn, winBundle.transformer));

  if (modelKey === "gru") {
    const xMasked = rawIn.map((v, i) => Float64Array.from([v === 0 ? -1.0 : scaledIn[i]]));
    return inv(runTrunk(xMasked, winBundle.gru.trunk));
  }

  if (modelKey === "bilstm") {
    const fwd = runLayer(x2D, winBundle.bilstm.forward);
    const bwd = runLayer([...x2D].reverse(), winBundle.bilstm.backward);
    const concat = new Float64Array(fwd.length + bwd.length);
    concat.set(fwd, 0);
    concat.set(bwd, fwd.length);
    return inv(runTrunk(concat, winBundle.bilstm.head));
  }

  if (modelKey === "cnn_lstm") {
    const point = inv(runTrunk(x2D, winBundle.point.trunk));
    const qOut = runTrunk(x2D, winBundle.quantile.trunk);
    const raw10 = inv(runLayer(qOut, winBundle.quantile.heads.q10));
    const raw50 = inv(runLayer(qOut, winBundle.quantile.heads.q50));
    const raw90 = inv(runLayer(qOut, winBundle.quantile.heads.q90));
    const q10 = [], q50 = [], q90 = [];
    for (let i = 0; i < point.length; i++) {
      const s = [raw10[i], raw50[i], raw90[i]].sort((a, b) => a - b);
      q10.push(s[0]);
      q50.push(s[1]);
      q90.push(s[2]);
    }
    return { point, q10, q50, q90 };
  }
  throw new Error("Bilinmeyen model: " + modelKey);
}

// ---------------------------------------------------------
// 3. HATA ÖLÇÜTLERİ, BİLEŞİK SKOR (OWA) VE ÇOKLU TAHMİN MOTORU
// ---------------------------------------------------------
function cleanSeries(rawArr, fallbackMin) {
  const arr = rawArr.map((v) => (Number.isFinite(v) ? v : NaN));
  const nanCount = arr.filter((v) => Number.isNaN(v)).length;
  if (nanCount > 0) {
    for (let i = 0; i < arr.length; i++) {
      if (Number.isNaN(arr[i])) {
        let p = i - 1; while (p >= 0 && Number.isNaN(arr[p])) p--;
        let n = i + 1; while (n < arr.length && Number.isNaN(arr[n])) n++;
        if (p >= 0 && n < arr.length) arr[i] = arr[p] + ((arr[n] - arr[p]) * (i - p)) / (n - p);
        else if (p >= 0) arr[i] = arr[p];
        else if (n < arr.length) arr[i] = arr[n];
        else arr[i] = fallbackMin;
      }
    }
  }
  return { arr, nanCount, zeroCount: arr.filter((v) => v === 0).length };
}

function calcMetrics(yTrue, yPred, naiveMae, q10 = null, q90 = null) {
  const n = yTrue.length;
  let sumAbs = 0, sumSq = 0, sumMape = 0, sumSmape = 0, sumBias = 0;
  let mapeValidCount = 0;
  let zeroSkipped = 0;

  for (let i = 0; i < n; i++) {
    const diff = yPred[i] - yTrue[i];
    sumBias += diff;
    sumAbs += Math.abs(diff);
    sumSq += diff * diff;

    // Sıfır kesinti saatlerinde MAPE patlamasını önlemek için 0 değerleri hariç tut
    if (Math.abs(yTrue[i]) > 1e-6) {
      sumMape += Math.abs(diff) / Math.abs(yTrue[i]);
      mapeValidCount++;
    } else {
      zeroSkipped++;
    }

    const smapeDenom = Math.abs(yTrue[i]) + Math.abs(yPred[i]);
    sumSmape += smapeDenom > 1e-6 ? (2 * Math.abs(diff)) / smapeDenom : 0;
  }

  const mae = sumAbs / n;
  const rmse = Math.sqrt(sumSq / n);
  const mape = mapeValidCount > 0 ? (sumMape / mapeValidCount) * 100 : null;
  const smape = (sumSmape / n) * 100;
  const mbe = sumBias / n;

  let r2 = null;
  if (n > 1) {
    const meanY = yTrue.reduce((a, b) => a + b, 0) / n;
    const ssTot = yTrue.reduce((a, b) => a + (b - meanY) ** 2, 0);
    r2 = ssTot > 1e-6 ? 1 - sumSq / ssTot : null;
  }

  const mase = naiveMae > 1e-6 ? mae / naiveMae : null;
  const ple = Math.abs(Math.max(...yTrue) - Math.max(...yPred));

  let picp = null;
  if (q10 && q90) {
    let inside = 0;
    for (let i = 0; i < n; i++) {
      if (yTrue[i] >= q10[i] && yTrue[i] <= q90[i]) inside++;
    }
    picp = (inside / n) * 100;
  }

  return {
    MAE: Number(mae.toFixed(2)),
    RMSE: Number(rmse.toFixed(2)),
    MAPE: mape !== null ? Number(mape.toFixed(2)) : null,
    sMAPE: Number(smape.toFixed(2)),
    R2: r2 !== null ? Number(r2.toFixed(4)) : null,
    MBE: Number(mbe.toFixed(2)),
    MASE: mase !== null ? Number(mase.toFixed(3)) : null,
    PLE: Number(ple.toFixed(2)),
    PICP: picp !== null ? Number(picp.toFixed(1)) : null,
    _zeroSkipped: zeroSkipped,
  };
}

function calcCompositeScore(modelMetrics, naiveMetrics, fallbackRef = null) {
  const ratios = [];
  const pushAxis = (val, ref, fb) => {
    if (val === null || val === undefined || Number.isNaN(val)) return;
    const denom =
      ref !== null && ref !== undefined && ref > 1e-6
        ? ref
        : fb !== null && fb !== undefined && fb > 1e-6
          ? fb
          : null;
    if (denom !== null) ratios.push(val / denom);
    else ratios.push(val <= 1e-6 ? 1.0 : 99.0);
  };

  pushAxis(modelMetrics.MAPE, naiveMetrics.MAPE, fallbackRef?.MAPE);
  pushAxis(modelMetrics.RMSE, naiveMetrics.RMSE, fallbackRef?.RMSE);
  pushAxis(modelMetrics.MAE, naiveMetrics.MAE, fallbackRef?.MAE);

  if (!ratios.length) return 1.0;
  return Number((ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(3));
}

function formatNowTR() {
  const d = new Date(Date.now() + 3 * 3600 * 1000);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  return `${dd}.${mm} ${hh}:${min}`;
}

function buildEffectiveScaler(arr, baseScaler, allowDynamic = false) {
  if (!allowDynamic) return { sc: baseScaler, isDynamic: false };
  const sMin = Math.min(...arr);
  const sMax = Math.max(...arr);
  const inRange = sMin >= baseScaler.data_min * 0.75 && sMax <= baseScaler.data_max * 1.25;
  if (inRange) return { sc: baseScaler, isDynamic: false };

  const span = Math.max(sMax - sMin, 1e-3);
  const effMin = Math.max(0, sMin - 0.05 * span);
  const effMax = sMax + 0.05 * span;
  const scale = 1.0 / Math.max(effMax - effMin, 1e-6);
  const min = -effMin * scale;
  return { sc: { scale, min, data_min: effMin, data_max: effMax }, isDynamic: true };
}

function predictAllCombinations(rawSeries, sourceText, modeTag, options = {}) {
  if (!MODEL_BUNDLE || !MODEL_BUNDLE.epias) {
    throw new Error("Modeller henüz yüklenmedi. Lütfen birkaç saniye bekleyip tekrar deneyin.");
  }

  const selectedModels = getSelectedModels();
  if (!selectedModels.length) throw new Error("Lütfen en az bir tahmin yöntemi seçin.");

  const selectedMetrics = getSelectedMetrics();
  const inputWindows = options.overrideWindows || getSelectedWindows();
  const horizons = getSelectedHorizons();

  if (!inputWindows.length) throw new Error("Lütfen en az bir girdi penceresi seçin.");
  if (!horizons.length) throw new Error("Lütfen en az bir tahmin ufku seçin.");

  const unit = options.unit || MODEL_BUNDLE.epias.unit || "MWh";
  const t0 = performance.now();
  const bundle = MODEL_BUNDLE.epias;

  const { arr, nanCount, zeroCount } = cleanSeries(rawSeries, bundle.scaler.data_min);
  const { sc, isDynamic } = buildEffectiveScaler(arr, bundle.scaler, Boolean(options.allowDynamicScale));

  const globalWarnings = [];
  if (options.skippedWindows && options.skippedWindows.length > 0) {
    globalWarnings.push(
      `<strong>Eksik Veri Nedeniyle Atlanan Pencere:</strong> Dosyada ${arr.length} saatlik veri bulunduğu için <strong>${options.skippedWindows.map((w) => `${w}s`).join(", ")}</strong> girdi penceresi atlandı; yalnızca yeterli veriye sahip pencereler hesaplandı.`
    );
  }
  if (nanCount > 0) globalWarnings.push(`${nanCount} adet eksik veri doğrusal enterpolasyonla tamamlandı.`);
  if (zeroCount > 0) globalWarnings.push(`${zeroCount} adet 0 ${unit} kesinti/anomali tespit edildi (GRU Masking aktif).`);
  if (isDynamic) {
    globalWarnings.push(
      `<strong>Dinamik Ölçekleme Aktif:</strong> Harici tüketim verisi kendi min-maks aralığına göre standartlaştırıldı. Günlük ve haftalık periyodik döngüsü belirgin profillerde (bina, kampüs, dağıtım fideri) genellikle tutarlı sonuçlar alınırken, vardiya düzeni değişken sanayi yüklerinde hata payı artabilir; performansları aşağıdaki canlı doğrulama tablosundan karşılaştırabilirsiniz.`
    );
  }

  const buildLabels = (horizon) => {
    if (options.lastDateIso && !Number.isNaN(Date.parse(options.lastDateIso))) {
      const baseMs = Date.parse(options.lastDateIso);
      const fmt = (ms) => {
        const d = new Date(ms + 3 * 3600 * 1000);
        const dd = String(d.getUTCDate()).padStart(2, "0");
        const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
        const hh = String(d.getUTCHours()).padStart(2, "0");
        return `${dd}.${mm} ${hh}:00`;
      };
      return {
        histLabels: Array.from({ length: 24 }, (_, i) => fmt(baseMs - (23 - i) * 3600 * 1000)),
        predLabels: Array.from({ length: horizon }, (_, i) => fmt(baseMs + (i + 1) * 3600 * 1000)),
      };
    }
    return {
      histLabels: Array.from({ length: 24 }, (_, i) => `-${24 - i}s`),
      predLabels: Array.from({ length: horizon }, (_, i) => `+${i + 1}s`),
    };
  };

  const views = {};
  const allOverfitSummary = [];

  for (const inputLen of inputWindows) {
    const winBundle = bundle.windows[String(inputLen)];
    if (!winBundle) throw new Error(`${inputLen} saatlik model ağırlıkları bulunamadı.`);
    if (arr.length < inputLen) {
      throw new Error(`Seçilen ${inputLen} saatlik girdi penceresi için en az ${inputLen} satır veri bulunmalıdır (Mevcut: ${arr.length}).`);
    }

    const overfitNotes = [];
    for (const key of selectedModels) {
      const bm = winBundle.benchmarks?.[key];
      if (bm && typeof bm.gap === "number" && bm.gap >= 0.65) {
        overfitNotes.push(
          `${MODEL_META[key].name} (Eğitim: %${fmtTR(bm.train_MAPE, 2)} → Test: %${fmtTR(bm.MAPE, 2)}, Fark: +%${fmtTR(bm.gap, 2)})`
        );
      }
    }
    if (overfitNotes.length > 0) {
      allOverfitSummary.push({ inputLen, notes: overfitNotes });
    }

    const rawIn = arr.slice(-inputLen);
    const fullPreds = {};
    let fullQ10 = null, fullQ50 = null, fullQ90 = null;

    for (const key of selectedModels) {
      const out = runSingleModel(key, rawIn, winBundle, sc);
      if (key === "cnn_lstm") {
        fullPreds[key] = out.point;
        fullQ10 = out.q10;
        fullQ50 = out.q50;
        fullQ90 = out.q90;
      } else {
        fullPreds[key] = out;
      }
    }

    let fullBtPreds = null;
    let fullBtQ10 = null, fullBtQ90 = null;
    let fullBtTrue = null;
    let fullBtNaive = null;

    if (arr.length >= inputLen + 24) {
      const btIn = arr.slice(-(inputLen + 24), -24);
      fullBtTrue = arr.slice(-24);
      fullBtNaive = runSeasonalNaive(btIn);
      fullBtPreds = {};

      for (const key of selectedModels) {
        const btOut = runSingleModel(key, btIn, winBundle, sc);
        if (key === "cnn_lstm") {
          fullBtPreds[key] = btOut.point;
          fullBtQ10 = btOut.q10;
          fullBtQ90 = btOut.q90;
        } else {
          fullBtPreds[key] = btOut;
        }
      }
    }

    const histValues = rawIn.slice(-24).map((v) => Number(v.toFixed(2)));

    for (const horizon of horizons) {
      const { histLabels, predLabels } = buildLabels(horizon);
      const predictions = {};
      for (const key of selectedModels) {
        predictions[key] = fullPreds[key].slice(0, horizon);
      }

      const q10 = fullQ10 ? fullQ10.slice(0, horizon) : null;
      const q50 = fullQ50 ? fullQ50.slice(0, horizon) : null;
      const q90 = fullQ90 ? fullQ90.slice(0, horizon) : null;

      let liveMetrics = null;
      let compositeScores = null;
      let btZeroSkipped = 0;

      if (fullBtPreds) {
        const btTrueH = fullBtTrue.slice(0, horizon);
        const btNaiveH = fullBtNaive.slice(0, horizon);
        const naiveMae = btTrueH.reduce((acc, v, i) => acc + Math.abs(v - btNaiveH[i]), 0) / horizon;
        const naiveMetrics = calcMetrics(btTrueH, btNaiveH, naiveMae);
        btZeroSkipped = naiveMetrics._zeroSkipped || 0;

        liveMetrics = {};
        compositeScores = {};

        for (const key of selectedModels) {
          liveMetrics[key] =
            key === "cnn_lstm"
              ? calcMetrics(btTrueH, fullBtPreds[key].slice(0, horizon), naiveMae, fullBtQ10.slice(0, horizon), fullBtQ90.slice(0, horizon))
              : calcMetrics(btTrueH, fullBtPreds[key].slice(0, horizon), naiveMae);
        }

        const vals = Object.values(liveMetrics);
        const validMapes = vals.map((x) => x.MAPE).filter((v) => v !== null && !Number.isNaN(v));
        const fallbackRef = {
          MAPE: validMapes.length ? validMapes.reduce((s, x) => s + x, 0) / validMapes.length : null,
          RMSE: vals.reduce((s, x) => s + x.RMSE, 0) / vals.length,
          MAE: vals.reduce((s, x) => s + x.MAE, 0) / vals.length,
        };

        for (const key of selectedModels) {
          compositeScores[key] = calcCompositeScore(liveMetrics[key], naiveMetrics, fallbackRef);
        }
      }

      views[`${inputLen}_${horizon}`] = {
        inputLen,
        horizon,
        histLabels,
        histValues,
        predLabels,
        predictions,
        q10,
        q50,
        q90,
        liveMetrics,
        compositeScores,
        btZeroSkipped,
        overfitNotes,
      };
    }
  }

  const elapsedMs = Math.round(performance.now() - t0);

  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    savedAt: formatNowTR(),
    modeTag,
    source: sourceText,
    unit,
    elapsedMs,
    nanCount,
    zeroCount,
    totalInputRows: arr.length,
    selectedModels,
    selectedMetrics,
    inputWindows,
    horizons,
    activeInput: inputWindows[inputWindows.length - 1],
    activeHorizon: horizons[horizons.length - 1],
    globalWarnings,
    allOverfitSummary,
    views,
    overfitModalShown: false,
  };
}

// ---------------------------------------------------------
// 4. SIRALAMA VE EN İYİ 3 MODEL YARDIMCILARI
// ---------------------------------------------------------
function getSortedModels(view, sortMode) {
  const models = [...LAST_RUN.selectedModels];
  const m = view.liveMetrics;
  const c = view.compositeScores;

  if (!m) return models;

  return models.sort((a, b) => {
    if (sortMode === "composite_asc") return (c[a] ?? 999) - (c[b] ?? 999);
    if (sortMode === "composite_desc") return (c[b] ?? -1) - (c[a] ?? -1);
    if (sortMode === "mape_asc") return (m[a]?.MAPE ?? 999) - (m[b]?.MAPE ?? 999);
    if (sortMode === "rmse_asc") return (m[a]?.RMSE ?? 999999) - (m[b]?.RMSE ?? 999999);
    if (sortMode === "mae_asc") return (m[a]?.MAE ?? 999999) - (m[b]?.MAE ?? 999999);
    if (sortMode === "mbe_abs") return Math.abs(m[a]?.MBE ?? 999999) - Math.abs(m[b]?.MBE ?? 999999);
    if (sortMode === "group") {
      if (MODEL_META[a].group !== MODEL_META[b].group) return MODEL_META[a].group - MODEL_META[b].group;
      return MODEL_META[a].order - MODEL_META[b].order;
    }
    if (sortMode === "alpha") return MODEL_META[a].name.localeCompare(MODEL_META[b].name, "tr");
    return 0;
  });
}

function getTopModelsByComposite(view, count = 3) {
  if (!view.compositeScores) return LAST_RUN.selectedModels.slice(0, count);
  return [...LAST_RUN.selectedModels]
    .sort((a, b) => (view.compositeScores[a] ?? 999) - (view.compositeScores[b] ?? 999))
    .slice(0, count);
}

// ---------------------------------------------------------
// 5. GRAFİK ÇİZİMİ (TEMA UYUMLU, DİNAMİK BAŞLIK, TR HOVER, ÇAKIŞMASIZ EKSEN)
// ---------------------------------------------------------
function formatTickLabel(lbl, dark = false) {
  const subColor = dark ? "#94a3b8" : "#64748b";
  const parts = lbl.split(" ");
  if (parts.length === 2) {
    return `<b>${parts[1]}</b><br><span style="color:${subColor};font-size:10px">${parts[0]}</span>`;
  }
  return `<b>${lbl}</b>`;
}

function getVisibleChartModels() {
  const bar = document.getElementById("chart-filter-bar");
  if (!LAST_RUN) return [];
  if (!bar || bar.classList.contains("hidden")) return LAST_RUN.selectedModels;
  return Array.from(document.querySelectorAll("#dd-chart-models-menu input[type='checkbox']:checked")).map((c) => c.value);
}

function setupChartFilter(view, preserveSelection = false) {
  const bar = document.getElementById("chart-filter-bar");
  const dd = document.getElementById("dd-chart-models");
  const btn = document.getElementById("dd-chart-models-btn");
  const txt = btn.querySelector(".dd-text");
  const menu = document.getElementById("dd-chart-models-menu");
  const selectedModels = LAST_RUN.selectedModels;

  if (selectedModels.length <= 1) {
    CHART_FILTER_MODE = "all";
    bar.classList.add("hidden");
    return;
  }

  let prevChecked;
  if (!preserveSelection) {
    CHART_FILTER_MODE = "all";
    prevChecked = new Set(selectedModels);
  } else if (CHART_FILTER_MODE === "top3" && view.compositeScores && selectedModels.length > 3) {
    prevChecked = new Set(getTopModelsByComposite(view, 3));
  } else {
    prevChecked = new Set(getVisibleChartModels());
  }

  bar.classList.remove("hidden");
  const showTop3Btn = Boolean(view.compositeScores && selectedModels.length > 3);

  menu.innerHTML =
    `<div class="dd-actions">
       <button type="button" id="btn-chart-all" class="btn btn-secondary">Tümü</button>
       ${showTop3Btn ? `<button type="button" id="btn-chart-top3" class="btn btn-accent">En İyi 3</button>` : ""}
       <button type="button" id="btn-chart-none" class="btn btn-secondary">Temizle</button>
     </div>` +
    selectedModels
      .map(
        (k) =>
          `<label class="dd-item"><input type="checkbox" value="${k}" ${prevChecked.has(k) ? "checked" : ""} /> <span class="model-dot" style="background:${MODEL_META[k].color};margin-right:2px;"></span> ${MODEL_META[k].name}</label>`
      )
      .join("");

  const updateChartFromFilter = (explicitMode = null) => {
    const checked = getVisibleChartModels();
    const activeView = getActiveView();
    if (!activeView) return;

    const top3 = getTopModelsByComposite(activeView, 3);
    const isTop3 = showTop3Btn && checked.length === 3 && top3.every((k) => checked.includes(k));

    if (explicitMode) {
      CHART_FILTER_MODE = explicitMode;
    } else if (checked.length === selectedModels.length) {
      CHART_FILTER_MODE = "all";
    } else if (isTop3) {
      CHART_FILTER_MODE = "top3";
    } else {
      CHART_FILTER_MODE = "custom";
    }

    if (checked.length === selectedModels.length) txt.textContent = `Tümü (${checked.length} Model)`;
    else if (checked.length === 0) txt.textContent = "Sadece Gerçekleşen";
    else if (isTop3) txt.textContent = "En İyi 3 Model (Bileşik Skor)";
    else if (checked.length <= 2) txt.textContent = checked.map((k) => MODEL_META[k].name).join(", ");
    else txt.textContent = `${checked.length} / ${selectedModels.length} model seçili`;

    drawChart(activeView, checked);
  };

  btn.onclick = (e) => {
    e.stopPropagation();
    document.querySelectorAll(".dropdown").forEach((d) => {
      if (d !== dd) d.classList.remove("open");
    });
    dd.classList.toggle("open");
  };

  menu.querySelectorAll("input[type='checkbox']").forEach((cb) => cb.addEventListener("change", () => updateChartFromFilter(null)));

  document.getElementById("btn-chart-all").onclick = (e) => {
    e.stopPropagation();
    menu.querySelectorAll("input[type='checkbox']").forEach((cb) => (cb.checked = true));
    updateChartFromFilter("all");
  };

  document.getElementById("btn-chart-none").onclick = (e) => {
    e.stopPropagation();
    menu.querySelectorAll("input[type='checkbox']").forEach((cb) => (cb.checked = false));
    updateChartFromFilter("custom");
  };

  const top3Btn = document.getElementById("btn-chart-top3");
  if (top3Btn) {
    top3Btn.onclick = (e) => {
      e.stopPropagation();
      const activeView = getActiveView();
      const top3 = new Set(getTopModelsByComposite(activeView, 3));
      menu.querySelectorAll("input[type='checkbox']").forEach((cb) => (cb.checked = top3.has(cb.value)));
      updateChartFromFilter("top3");
    };
  }

  updateChartFromFilter(CHART_FILTER_MODE);
}

function buildChartSpec(view, visibleModels, isMobile, forceLight = false) {
  const dark = forceLight ? false : isDarkTheme();
  const unit = LAST_RUN.unit;
  const modelsToDraw = visibleModels !== null ? visibleModels : LAST_RUN.selectedModels;
  const hasForecast = modelsToDraw.length > 0;

  const allLabels = hasForecast ? [...view.histLabels, ...view.predLabels] : [...view.histLabels];
  const lastHistX = view.histLabels[view.histLabels.length - 1];
  const lastHistY = view.histValues[view.histValues.length - 1];

  const totalLen = allLabels.length;
  const step = isMobile ? Math.max(6, Math.floor(totalLen / 4)) : Math.max(4, Math.floor(totalLen / 8));
  const minGap = isMobile ? 4 : 3;

  let tickIndices = [];
  for (let i = 0; i < totalLen; i += step) tickIndices.push(i);

  if (hasForecast) {
    // 23. indeks (ayrım çizgisi) ve kısa ufuk (1s-3s) çakışma koruması
    const includeEnd = view.horizon >= (isMobile ? 4 : 3);
    tickIndices = tickIndices.filter(
      (i) => Math.abs(i - 23) >= minGap && (!includeEnd || Math.abs(i - (totalLen - 1)) >= 2)
    );
    tickIndices.push(23);
    if (includeEnd) tickIndices.push(totalLen - 1);
  } else {
    tickIndices = tickIndices.filter((i) => Math.abs(i - (totalLen - 1)) >= minGap);
    tickIndices.push(totalLen - 1);
  }
  tickIndices = [...new Set(tickIndices)].sort((a, b) => a - b);

  const tickVals = tickIndices.map((i) => allLabels[i]);
  const tickText = tickVals.map((lbl) => formatTickLabel(lbl, dark));

  const histColor = dark ? "#60a5fa" : "#1d4ed8";
  const forecastTitleColor = dark ? "#f87171" : "#dc2626";
  const textColor = dark ? "#e2e8f0" : "#1e293b";
  const gridColor = dark ? "#1e293b" : "#eef2f6";
  const yGridColor = dark ? "#263244" : "#e2e8f0";
  const bgColor = dark ? "#111827" : "#ffffff";

  const traces = [
    {
      x: view.histLabels,
      y: view.histValues,
      text: view.histValues.map((v) => fmtTR(v, 2)),
      hovertemplate: `%{fullData.name}: <b>%{text} ${unit}</b><extra></extra>`,
      mode: "lines+markers",
      name: "Gerçekleşen (Son 24s)",
      line: { color: histColor, width: 2.3 },
      marker: { size: isMobile ? 3 : 4 },
    },
  ];

  if (view.q10 && view.q90 && modelsToDraw.includes("cnn_lstm")) {
    traces.push(
      { x: view.predLabels, y: view.q90, mode: "lines", line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
      {
        x: view.predLabels,
        y: view.q10,
        mode: "lines",
        fill: "tonexty",
        fillcolor: dark ? "rgba(245, 158, 11, 0.20)" : "rgba(245, 158, 11, 0.22)",
        line: { width: 0 },
        name: "%80 Güven Koridoru",
        hoverinfo: "skip",
      }
    );
  }

  for (const key of modelsToDraw) {
    const meta = MODEL_META[key];
    const ySeries = [lastHistY, ...view.predictions[key]];
    traces.push({
      x: [lastHistX, ...view.predLabels],
      y: ySeries,
      text: ySeries.map((v) => fmtTR(v, 2)),
      hovertemplate: `%{fullData.name}: <b>%{text} ${unit}</b><extra></extra>`,
      mode: "lines+markers",
      name: meta.name,
      line: { color: meta.color, width: modelsToDraw.length <= 3 ? 2.4 : 2.0, dash: meta.dash },
      marker: { size: isMobile ? 3 : 4.5 },
    });
  }

  const shapes = hasForecast
    ? [
        {
          type: "line",
          x0: lastHistX,
          x1: lastHistX,
          y0: 0,
          y1: 1,
          yref: "paper",
          line: { color: dark ? "#94a3b8" : "#64748b", width: 1.5, dash: "dot" },
        },
      ]
    : [];

  // Kesikli çizgi konumuna göre başlıkların dinamik hizalanması (kısa ufukta taşma önlenir)
  const splitRatio = 23 / Math.max(totalLen - 1, 1);
  const shortHorizonLayout = splitRatio >= 0.72;

  const annotations = hasForecast
    ? [
        {
          xref: "paper",
          yref: "paper",
          x: isMobile ? 0.02 : Math.max(0.18, splitRatio / 2),
          xanchor: isMobile ? "left" : "center",
          y: 1.08,
          text: isMobile ? "← Gerçek (24s)" : "← Gerçekleşen (Son 24s)",
          showarrow: false,
          font: { size: isMobile ? 10 : 12, color: histColor },
        },
        {
          xref: "paper",
          yref: "paper",
          x: isMobile || shortHorizonLayout ? 1.0 : (splitRatio + 1) / 2,
          xanchor: isMobile || shortHorizonLayout ? "right" : "center",
          y: 1.08,
          text: isMobile || shortHorizonLayout ? `Tahmin (${view.horizon}s) →` : `Tahmin (Gelecek ${view.horizon}s) →`,
          showarrow: false,
          font: { size: isMobile ? 10 : 12, color: forecastTitleColor },
        },
      ]
    : [
        {
          xref: "paper",
          yref: "paper",
          x: 0.5,
          xanchor: "center",
          y: 1.08,
          text: "Gerçekleşen Tüketim Profili (Son 24 Saat)",
          showarrow: false,
          font: { size: isMobile ? 10.5 : 12, color: histColor },
        },
      ];

  const layout = {
    margin: { t: 38, r: isMobile ? 10 : 20, b: isMobile ? 112 : 94, l: isMobile ? 46 : 66 },
    hovermode: isMobile ? "closest" : "x unified",
    hoverlabel: {
      bgcolor: dark ? "#1e293b" : "#ffffff",
      bordercolor: dark ? "#475569" : "#cbd5e1",
      font: { color: textColor, size: 11.5, family: "Inter, Segoe UI, sans-serif" },
    },
    dragmode: false,
    legend: {
      orientation: "h",
      x: 0.5,
      xanchor: "center",
      y: isMobile ? -0.38 : -0.28,
      font: { size: isMobile ? 9.5 : 11, color: textColor },
    },
    xaxis: {
      type: "category",
      categoryorder: "array",
      categoryarray: allLabels,
      tickmode: "array",
      tickvals: tickVals,
      ticktext: tickText,
      tickangle: 0,
      fixedrange: true,
      tickfont: { size: isMobile ? 10 : 11, color: textColor },
      gridcolor: gridColor,
    },
    yaxis: {
      title: isMobile ? "" : { text: `Tüketim (${unit})`, font: { color: textColor, size: 12 } },
      fixedrange: true,
      tickfont: { size: isMobile ? 10 : 11, color: textColor },
      gridcolor: yGridColor,
    },
    shapes,
    annotations,
    paper_bgcolor: bgColor,
    plot_bgcolor: bgColor,
  };

  return { traces, layout };
}

function drawChart(view, visibleModels = null) {
  const isMobile = window.innerWidth < 640;
  const { traces, layout } = buildChartSpec(view, visibleModels, isMobile, false);
  Plotly.newPlot("chart", traces, layout, { responsive: true, displayModeBar: false, scrollZoom: false });
}

// ---------------------------------------------------------
// 6. SONUÇLARI, TEKİL ODAK MODUNU, MATRİSİ VE TABLOLARI RENDER ETME
// ---------------------------------------------------------
function updateFocusControls(run) {
  const totalCombos = run.inputWindows.length * run.horizons.length;
  const badge = document.getElementById("view-count-badge");
  const backBtn = document.getElementById("btn-exit-focus");

  if (totalCombos <= 1) {
    badge.classList.add("hidden");
    backBtn.classList.add("hidden");
    return;
  }

  if (SINGLE_FOCUS_MODE) {
    badge.classList.add("hidden");
    backBtn.classList.remove("hidden");
  } else {
    badge.textContent = `${totalCombos} Kombinasyon Hazır`;
    badge.classList.remove("hidden");
    backBtn.classList.add("hidden");
  }
}

function setupViewSwitcher(run) {
  const bar = document.getElementById("view-switcher-bar");
  const wSel = document.getElementById("view-window-select");
  const hSel = document.getElementById("view-horizon-select");
  const backBtn = document.getElementById("btn-exit-focus");

  const totalCombos = run.inputWindows.length * run.horizons.length;
  if (totalCombos <= 1) {
    bar.classList.add("hidden");
    return;
  }

  bar.classList.remove("hidden");
  wSel.innerHTML = run.inputWindows
    .map((w) => `<option value="${w}" ${w === run.activeInput ? "selected" : ""}>${WINDOW_LABELS[w] || `${w} Saat`}</option>`)
    .join("");
  hSel.innerHTML = run.horizons
    .map((h) => `<option value="${h}" ${h === run.activeHorizon ? "selected" : ""}>${h} Saat</option>`)
    .join("");

  updateFocusControls(run);

  // Üst seçiciden değiştirildiğinde tekil odak görünümüne geç (matrisi gizle, geri dön butonunu göster)
  wSel.onchange = () => {
    LAST_RUN.activeInput = Number(wSel.value);
    SINGLE_FOCUS_MODE = true;
    renderActiveView(true);
  };
  hSel.onchange = () => {
    LAST_RUN.activeHorizon = Number(hSel.value);
    SINGLE_FOCUS_MODE = true;
    renderActiveView(true);
  };
  backBtn.onclick = () => {
    SINGLE_FOCUS_MODE = false;
    renderActiveView(true);
  };
}

function renderCrossMatrix(run) {
  const sec = document.getElementById("matrix-section");
  const totalCombos = run.inputWindows.length * run.horizons.length;
  const hasAnyMetrics = Object.values(run.views).some((v) => v.compositeScores);

  if (SINGLE_FOCUS_MODE || totalCombos <= 1 || !hasAnyMetrics) {
    sec.classList.add("hidden");
    return;
  }

  sec.classList.remove("hidden");
  document.getElementById("matrix-thead").innerHTML =
    `<tr><th>Girdi Penceresi</th>${run.horizons.map((h) => `<th>Ufuk: ${h} Saat</th>`).join("")}</tr>`;

  document.getElementById("matrix-tbody").innerHTML = run.inputWindows
    .map((w) => {
      const cells = run.horizons
        .map((h) => {
          const v = run.views[`${w}_${h}`];
          const isActive = w === run.activeInput && h === run.activeHorizon ? "active-cell" : "";
          if (!v || !v.compositeScores) {
            return `<td class="matrix-cell ${isActive}" data-w="${w}" data-h="${h}"><div class="mc-sub">Doğrulama yok</div></td>`;
          }
          const bestKey = getTopModelsByComposite(v, 1)[0];
          const score = v.compositeScores[bestKey];
          const mape = v.liveMetrics[bestKey]?.MAPE;
          const mapeTxt = mape !== null && mape !== undefined ? `%${fmtTR(mape, 2)}` : "—";
          return `
            <td class="matrix-cell ${isActive}" data-w="${w}" data-h="${h}">
              <div class="mc-name">${MODEL_META[bestKey].name}</div>
              <div class="mc-sub">Skor: <strong>${fmtTR(score, 2)}</strong> · MAPE: ${mapeTxt}</div>
            </td>`;
        })
        .join("");
      return `<tr><td><strong>${w} Saat</strong></td>${cells}</tr>`;
    })
    .join("");

  document.querySelectorAll("#matrix-tbody .matrix-cell").forEach((td) => {
    td.addEventListener("click", () => {
      const w = Number(td.dataset.w);
      const h = Number(td.dataset.h);
      LAST_RUN.activeInput = w;
      LAST_RUN.activeHorizon = h;
      document.getElementById("view-window-select").value = String(w);
      document.getElementById("view-horizon-select").value = String(h);
      renderActiveView(true);
    });
  });
}

function renderMetricsTable(view) {
  const mSec = document.getElementById("metrics-section");
  const missingNote = document.getElementById("metrics-missing-note");
  const selectedMetrics = LAST_RUN.selectedMetrics;

  if (!selectedMetrics.length) {
    mSec.classList.add("hidden");
    missingNote.className = "alert";
    missingNote.innerHTML = "";
    return;
  }

  if (!view.liveMetrics) {
    mSec.classList.add("hidden");
    missingNote.className = "alert info";
    missingNote.innerHTML =
      `ℹ️ <strong>Canlı Doğrulama Bilgisi:</strong> ${view.inputLen} saatlik girdi penceresi için canlı hata ölçütlerinin hesaplanabilmesi adına dosyada en az <strong>${view.inputLen + 24} saatlik</strong> veri bulunmalıdır (seçilen pencereye ek +24 saat). İleriye dönük tahminler aşağıda üretilmiştir.`;
    return;
  }

  missingNote.className = "alert";
  missingNote.innerHTML = "";
  mSec.classList.remove("hidden");

  const sortMode = document.getElementById("metrics-sort-select").value;
  const showCompCol = sortMode === "composite_asc" || sortMode === "composite_desc";
  const sortedModels = getSortedModels(view, sortMode);

  document.getElementById("metrics-sub").textContent =
    `Girdi: ${view.inputLen}s · Son 24s üzerinde ${view.horizon}s canlı doğrulama (+MBE: fazla, −MBE: eksik tahmin)`;

  document.getElementById("metrics-thead").innerHTML =
    `<tr><th>Yöntem</th>${selectedMetrics.map((m) => `<th>${m}</th>`).join("")}${showCompCol ? "<th>Bileşik Skor</th>" : ""}</tr>`;

  document.getElementById("metrics-tbody").innerHTML = sortedModels
    .map((key, idx) => {
      const mObj = view.liveMetrics[key];
      const rankHtml =
        sortMode === "composite_asc" && sortedModels.length > 3 && idx < 3
          ? `<span class="rank-badge">${idx + 1}.</span>`
          : "";
      const dotHtml = `<span class="model-dot" style="background:${MODEL_META[key].color}"></span>`;

      const cells = selectedMetrics
        .map((m) => {
          const val = mObj[m];
          if (val === null || val === undefined) return "<td>—</td>";
          if (m === "MAPE" || m === "sMAPE") return `<td>%${fmtTR(val, 2)}</td>`;
          if (m === "PICP") return `<td>%${fmtTR(val, 1)}</td>`;
          if (m === "R2") return `<td>${fmtTR(val, 4)}</td>`;
          if (m === "MASE") return `<td>${fmtTR(val, 3)}</td>`;
          if (m === "MBE") return `<td>${val > 0 ? "+" : ""}${fmtTR(val, 2)}</td>`;
          return `<td>${fmtTR(val, 2)}</td>`;
        })
        .join("");

      const compCell = showCompCol ? `<td><strong>${fmtTR(view.compositeScores[key], 2)}</strong></td>` : "";
      return `<tr><td>${rankHtml}${dotHtml}<strong>${MODEL_META[key].name}</strong></td>${cells}${compCell}</tr>`;
    })
    .join("");
}

function renderActiveView(preserveChartSelection = false) {
  const run = LAST_RUN;
  const view = getActiveView();
  if (!run || !view) return;

  updateFocusControls(run);

  document.getElementById("res-title").textContent =
    `Girdi: ${view.inputLen}s → ${view.horizon} Saatlik Çoklu Yük Tahmini (${run.unit})`;
  document.getElementById("res-source").textContent = `Kaynak: ${run.source} · ${run.savedAt || ""}`;

  // Belirgin Aşırı Öğrenme / Genelleme Şeridi
  const overfitEl = document.getElementById("overfit-banner");
  if (view.overfitNotes && view.overfitNotes.length > 0) {
    overfitEl.className = "alert overfit";
    overfitEl.innerHTML =
      `⚠️ <strong>Genelleme / Aşırı Öğrenme Uyarısı (${view.inputLen}s Girdi):</strong> Yüksek boyutlu girdi penceresinde şu yöntemlerde eğitim–test genelleme farkı gözlenmiştir: ${view.overfitNotes.join("; ")}. Daha dengeli genelleme için 168 saatlik pencereyle kıyaslama yapabilirsiniz.`;
  } else {
    overfitEl.className = "alert";
    overfitEl.innerHTML = "";
  }

  // Veri / Sistem / Sıfır MAPE Uyarıları
  const combinedWarnings = [...(run.globalWarnings || [])];
  if (view.btZeroSkipped && view.btZeroSkipped > 0) {
    combinedWarnings.push(
      `<strong>MAPE Sıfır Kesinti Koruması:</strong> Canlı doğrulama penceresinde ${view.btZeroSkipped} adet 0 ${run.unit} kesinti saati bulunduğu için MAPE hesabı yalnızca sıfırdan büyük saatler üzerinden yapılmıştır.`
    );
  }

  const warnBox = document.getElementById("warn-box");
  if (combinedWarnings.length > 0) {
    warnBox.className = "alert warn";
    warnBox.innerHTML = combinedWarnings.map((w) => `• ${w}`).join("<br>");
  } else {
    warnBox.className = "alert";
    warnBox.innerHTML = "";
  }

  // KPI Kartları
  const primaryKey = view.compositeScores ? getTopModelsByComposite(view, 1)[0] : run.selectedModels[0];
  const primaryPts = view.predictions[primaryKey];
  const maxVal = Math.max(...primaryPts);
  const minVal = Math.min(...primaryPts);
  const meanVal = primaryPts.reduce((a, b) => a + b, 0) / primaryPts.length;

  document.getElementById("kpi-peak").textContent = `${fmtTR(maxVal, 2)} ${run.unit}`;
  document.getElementById("kpi-peak-hr").textContent = `${MODEL_META[primaryKey].name} · ${view.predLabels[primaryPts.indexOf(maxVal)]}`;
  document.getElementById("kpi-min").textContent = `${fmtTR(minVal, 2)} ${run.unit}`;
  document.getElementById("kpi-min-hr").textContent = `Saat: ${view.predLabels[primaryPts.indexOf(minVal)]}`;
  document.getElementById("kpi-mean").textContent = `${fmtTR(meanVal, 2)} ${run.unit}`;
  document.getElementById("kpi-band").textContent = view.q10
    ? `1D-CNN+LSTM %80 Bant: ±${fmtTR(view.q90.reduce((a, v, i) => a + (v - view.q10[i]), 0) / (2 * view.q90.length), 2)}`
    : `${run.selectedModels.length} Yöntem Kıyaslandı`;

  const nanCnt = run.nanCount || 0;
  const zeroCnt = run.zeroCount || 0;
  const qualityParts = [];
  if (nanCnt > 0) qualityParts.push(`${nanCnt} Eksik`);
  if (zeroCnt > 0) qualityParts.push(`${zeroCnt} Sıfır`);
  document.getElementById("kpi-zero").textContent = qualityParts.length ? qualityParts.join(" · ") : "Temiz (0)";
  document.getElementById("kpi-time").textContent = `Hesaplama: ${run.elapsedMs} ms`;

  // Grafik
  if (run.selectedModels.length > 1) {
    setupChartFilter(view, preserveChartSelection);
  } else {
    CHART_FILTER_MODE = "all";
    document.getElementById("chart-filter-bar").classList.add("hidden");
    drawChart(view, run.selectedModels);
  }

  // Çapraz Kıyaslama Matrisi & Hata Tablosu
  renderCrossMatrix(run);
  renderMetricsTable(view);

  // Saatlik Tahmin Tablosu
  document.getElementById("table-title").textContent = `Saatlik Tahmin Değerleri (${run.unit})`;
  document.getElementById("table-sub").textContent = `Girdi: ${view.inputLen}s · Ufuk: ${view.horizon}s`;
  document.getElementById("res-thead").innerHTML =
    `<tr><th>Saat</th>${run.selectedModels.map((k) => `<th>${MODEL_META[k].name}</th>`).join("")}${view.q10 ? "<th>q10</th><th>q90</th>" : ""}</tr>`;

  document.getElementById("res-tbody").innerHTML = view.predLabels
    .map((lbl, i) => {
      const cols = run.selectedModels.map((k) => `<td>${fmtTR(view.predictions[k][i], 2)}</td>`).join("");
      const qCols = view.q10 ? `<td>${fmtTR(view.q10[i], 2)}</td><td>${fmtTR(view.q90[i], 2)}</td>` : "";
      return `<tr><td>${lbl}</td>${cols}${qCols}</tr>`;
    })
    .join("");
}

function renderRun(run, saveToHistory = true) {
  LAST_RUN = run;
  SINGLE_FOCUS_MODE = false;
  CHART_FILTER_MODE = "all";
  if (saveToHistory) addToHistory(run);

  document.getElementById("results-card").classList.remove("hidden");
  setupViewSwitcher(run);
  renderActiveView(false);
  document.getElementById("results-card").scrollIntoView({ behavior: "smooth" });

  if (saveToHistory && run.allOverfitSummary && run.allOverfitSummary.length > 0 && !run.overfitModalShown) {
    run.overfitModalShown = true;
    const listHtml = run.allOverfitSummary
      .map((item) => `<li><strong>${item.inputLen} Saatlik Girdi:</strong> ${item.notes.join("; ")}</li>`)
      .join("");
    openModal({
      icon: "⚠️",
      title: "Genelleme / Aşırı Öğrenme Uyarısı",
      bodyHtml: `
        <p>Yüksek boyutlu girdi penceresinde bazı yöntemlerde eğitim ve test hatası arasında belirgin genelleme farkı (aşırı öğrenme) tespit edilmiştir:</p>
        <ul>${listHtml}</ul>
        <p style="margin-top:8px;">Bu uyarıyı onayladıktan sonra ilgili pencere seçili olduğu sürece sonuç ekranının üstünde kırmızı-bordo uyarı şeridi olarak görünmeye devam edecektir. Daha dengeli genelleme için <strong>168 saatlik</strong> pencereyle kıyaslama yapabilirsiniz.</p>
      `,
      actions: [{ label: "Anladım / Tamam", className: "btn btn-danger", onClick: closeModal }],
    });
  }
}

window.addEventListener("resize", () => {
  const view = getActiveView();
  if (view) drawChart(view, getVisibleChartModels());
});

// ---------------------------------------------------------
// 7. DOSYA OKUMA (BOŞ SATIR KIRPMA), DEMO VE EXCEL (.XLSX) / ZIP DIŞA AKTARMA
// ---------------------------------------------------------
function parseTurkishNumber(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : NaN;
  if (val === null || val === undefined) return NaN;
  let s = String(val).trim();
  if (!s) return NaN;
  if (/^-?\d{1,3}(\.\d{3})*(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d+,\d+$/.test(s)) s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

async function parseUploadedFileRaw(file) {
  const name = file.name.toLowerCase();
  let rows = [];
  if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
  } else {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw new Error("Dosyada yeterli satır bulunamadı.");
    const sep = (lines[0].match(/;/g) || []).length >= (lines[0].match(/,/g) || []).length ? ";" : ",";
    rows = lines.map((line) => line.split(sep).map((cell) => cell.replace(/^"|"$/g, "").trim()));
  }

  if (!rows.length) throw new Error("Dosya boş görünüyor.");

  const header = (rows[0] || []).map((c) => String(c || "").toLowerCase());
  const dataRows = header.some((h) => Number.isNaN(parseTurkishNumber(h))) ? rows.slice(1) : rows;
  const colCount = Math.max(0, ...dataRows.slice(0, 30).map((r) => (Array.isArray(r) ? r.length : 0)));
  const keywords = ["tüketim", "tuketim", "consumption", "aktif", "güç", "guc", "load", "mw", "kw", "yuk", "yük", "deger", "değer", "value"];
  const targetCol = header.findIndex((h) => keywords.some((k) => h.includes(k)));
  const extractCol = (ci) => dataRows.map((r) => (Array.isArray(r) ? parseTurkishNumber(r[ci]) : NaN));

  let bestSeries = [];
  if (targetCol >= 0) {
    const cand = extractCol(targetCol);
    if (cand.filter((v) => !Number.isNaN(v)).length > 0) bestSeries = cand;
  }
  if (!bestSeries.length) {
    let bestCount = 0;
    for (let ci = colCount - 1; ci >= 0; ci--) {
      const cand = extractCol(ci);
      const validCnt = cand.filter((v) => !Number.isNaN(v)).length;
      if (validCnt > bestCount) {
        bestCount = validCnt;
        bestSeries = cand;
      }
    }
  }

  // Baştaki ve sondaki tüm boş (NaN) satırları kırp; yalnızca ara eksikleri koru
  let firstValid = -1;
  let lastValid = -1;
  for (let i = 0; i < bestSeries.length; i++) {
    if (!Number.isNaN(bestSeries[i])) {
      if (firstValid === -1) firstValid = i;
      lastValid = i;
    }
  }
  if (firstValid === -1) return [];
  return bestSeries.slice(firstValid, lastValid + 1);
}

function showError(msg) {
  const box = document.getElementById("error-box");
  if (!msg) {
    box.className = "alert";
    box.textContent = "";
    return;
  }
  box.className = "alert error";
  box.textContent = msg;
}

function makeDemoSeries(baseMs = Date.now(), length = 744) {
  const out = [];
  for (let t = 0; t < length; t++) {
    const ms = baseMs - (length - 1 - t) * 3600 * 1000;
    const dTR = new Date(ms + 3 * 3600 * 1000);
    const h = dTR.getUTCHours();
    const dayOfWeek = dTR.getUTCDay();
    const daily = -Math.cos((2 * Math.PI * (h - 4)) / 24);
    const evening = 1400 * Math.exp(-Math.pow((h - 19) / 2.6, 2));
    const weekend = dayOfWeek === 0 || dayOfWeek === 6 ? -3200 : 0;
    const multiDayDrift = 1800 * Math.sin((2 * Math.PI * t) / 271);
    const pseudoNoise = (Math.sin(t * 12.9898 + 78.233) * 43758.5453) % 1;
    const hourlyVar = 800 * (pseudoNoise - (pseudoNoise >= 0 ? 0.5 : -0.5));
    const val = 40000 + 7000 * daily + evening + weekend + multiDayDrift + hourlyVar;
    out.push(Number(val.toFixed(2)));
  }
  return out;
}

function triggerDownloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fitSheetColumns(aoa) {
  if (!aoa.length) return [];
  const colCount = aoa[0].length;
  const widths = [];
  for (let c = 0; c < colCount; c++) {
    let maxLen = 10;
    for (let r = 0; r < aoa.length; r++) {
      const cell = aoa[r][c];
      const len = cell !== null && cell !== undefined ? String(cell).length : 0;
      if (len > maxLen) maxLen = len;
    }
    widths.push({ wch: Math.min(maxLen + 3, 28) });
  }
  return widths;
}

function appendSheetAoa(wb, name, aoa) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = fitSheetColumns(aoa);
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
}

function downloadSingleViewXlsx(view) {
  const run = LAST_RUN;
  const wb = XLSX.utils.book_new();

  // Sekme 1: Saatlik Tahminler
  const predHeaders = ["Saat", ...run.selectedModels.map((k) => `${MODEL_META[k].name} (${run.unit})`)];
  if (view.q10) predHeaders.push(`Alt_q10 (${run.unit})`, `Ust_q90 (${run.unit})`);
  const predRows = [predHeaders];
  view.predLabels.forEach((lbl, i) => {
    const row = [lbl, ...run.selectedModels.map((k) => Number(view.predictions[k][i]))];
    if (view.q10) row.push(Number(view.q10[i]), Number(view.q90[i]));
    predRows.push(row);
  });
  appendSheetAoa(wb, "Saatlik Tahminler", predRows);

  // Sekme 2: Hata Ölçütleri (varsa)
  if (view.liveMetrics && run.selectedMetrics.length) {
    const mHeaders = ["Yöntem", ...run.selectedMetrics, "Bileşik Skor (OWA)"];
    const sortMode = document.getElementById("metrics-sort-select").value;
    const sortedModels = getSortedModels(view, sortMode);
    const mRows = [mHeaders];
    sortedModels.forEach((key) => {
      const mObj = view.liveMetrics[key];
      const vals = run.selectedMetrics.map((m) => (mObj[m] !== null && mObj[m] !== undefined ? Number(mObj[m]) : "—"));
      mRows.push([MODEL_META[key].name, ...vals, Number(view.compositeScores[key])]);
    });
    appendSheetAoa(wb, "Hata Olcutleri", mRows);
  }

  XLSX.writeFile(wb, `yuk_tahmin_girdi${view.inputLen}s_ufuk${view.horizon}s.xlsx`);
}

function downloadAllViewsXlsx() {
  const run = LAST_RUN;
  const wb = XLSX.utils.book_new();
  const anyQ = Object.values(run.views).some((v) => Boolean(v.q10));

  // Sekme 1: Tüm Saatlik Tahminler
  const predHeaders = ["Girdi Penceresi", "Tahmin Ufku", "Saat", ...run.selectedModels.map((k) => `${MODEL_META[k].name} (${run.unit})`)];
  if (anyQ) predHeaders.push(`Alt_q10 (${run.unit})`, `Ust_q90 (${run.unit})`);
  const predRows = [predHeaders];

  for (const w of run.inputWindows) {
    for (const h of run.horizons) {
      const v = run.views[`${w}_${h}`];
      if (!v) continue;
      v.predLabels.forEach((lbl, i) => {
        const row = [`${w}s`, `${h}s`, lbl, ...run.selectedModels.map((k) => Number(v.predictions[k][i]))];
        if (anyQ) row.push(v.q10 ? Number(v.q10[i]) : "", v.q90 ? Number(v.q90[i]) : "");
        predRows.push(row);
      });
    }
  }
  appendSheetAoa(wb, "Saatlik Tahminler", predRows);

  // Sekme 2: Tüm Hata Ölçütleri
  const hasAnyMetrics = Object.values(run.views).some((v) => v.liveMetrics);
  if (hasAnyMetrics && run.selectedMetrics.length) {
    const mHeaders = ["Girdi Penceresi", "Tahmin Ufku", "Yöntem", ...run.selectedMetrics, "Bileşik Skor (OWA)"];
    const mRows = [mHeaders];
    for (const w of run.inputWindows) {
      for (const h of run.horizons) {
        const v = run.views[`${w}_${h}`];
        if (!v || !v.liveMetrics) continue;
        const sorted = getSortedModels(v, "composite_asc");
        sorted.forEach((key) => {
          const mObj = v.liveMetrics[key];
          const vals = run.selectedMetrics.map((m) => (mObj[m] !== null && mObj[m] !== undefined ? Number(mObj[m]) : "—"));
          mRows.push([`${w}s`, `${h}s`, MODEL_META[key].name, ...vals, Number(v.compositeScores[key])]);
        });
      }
    }
    appendSheetAoa(wb, "Hata Olcutleri", mRows);

    // Sekme 3: Çapraz Kıyaslama Özeti
    const matHeaders = ["Girdi Penceresi", ...run.horizons.map((h) => `Ufuk: ${h} Saat`)];
    const matRows = [matHeaders];
    for (const w of run.inputWindows) {
      const row = [`${w} Saat`];
      for (const h of run.horizons) {
        const v = run.views[`${w}_${h}`];
        if (!v || !v.compositeScores) {
          row.push("Doğrulama yok");
        } else {
          const bestKey = getTopModelsByComposite(v, 1)[0];
          const sc = fmtTR(v.compositeScores[bestKey], 2);
          const mp = v.liveMetrics[bestKey]?.MAPE;
          const mpTxt = mp !== null && mp !== undefined ? `%${fmtTR(mp, 2)}` : "—";
          row.push(`${MODEL_META[bestKey].name} (Skor: ${sc}, MAPE: ${mpTxt})`);
        }
      }
      matRows.push(row);
    }
    appendSheetAoa(wb, "Capraz Kiyasma Ozeti", matRows);
  }

  XLSX.writeFile(wb, `yuk_tahmin_tum_sonuclar_${run.inputWindows.length}x${run.horizons.length}.xlsx`);
}

async function downloadSingleViewPng(view, mode) {
  const isMob = mode === "mobile";
  const width = isMob ? 480 : 1280;
  const height = isMob ? 640 : 720;
  const visible = getVisibleChartModels();

  const tempDiv = document.createElement("div");
  tempDiv.style.cssText = `position:fixed;left:-9999px;top:0;width:${width}px;height:${height}px;`;
  document.body.appendChild(tempDiv);

  try {
    // Rapor/tez çıktısı için PNG her zaman temiz beyaz zeminde üretilir
    const { traces, layout } = buildChartSpec(view, visible, isMob, true);
    layout.width = width;
    layout.height = height;
    await Plotly.newPlot(tempDiv, traces, layout, { displayModeBar: false, staticPlot: true });
    await Plotly.downloadImage(tempDiv, {
      format: "png",
      width,
      height,
      scale: 2,
      filename: `yuk_tahmin_${isMob ? "mobil" : "masaustu"}_${view.inputLen}s_${view.horizon}s`,
    });
  } finally {
    Plotly.purge(tempDiv);
    tempDiv.remove();
  }
}

async function downloadAllViewsPngZip(mode) {
  if (typeof JSZip === "undefined") {
    showError("Toplu ZIP dışa aktarma kütüphanesi (JSZip) yüklenemedi. İnternet bağlantınızı kontrol edin.");
    return;
  }

  const run = LAST_RUN;
  const isMob = mode === "mobile";
  const width = isMob ? 480 : 1280;
  const height = isMob ? 640 : 720;
  const fallbackVisible = getVisibleChartModels();

  const combos = [];
  for (const w of run.inputWindows) {
    for (const h of run.horizons) {
      const v = run.views[`${w}_${h}`];
      if (v) combos.push(v);
    }
  }

  openModal({
    icon: "📦",
    title: "Grafikler Paketleniyor...",
    bodyHtml: `<p id="zip-progress-text">Toplam ${combos.length} grafik hazırlanıyor (0 / ${combos.length})...</p>`,
    actions: [],
    lock: true,
  });

  const zip = new JSZip();
  const tempDiv = document.createElement("div");
  tempDiv.style.cssText = `position:fixed;left:-9999px;top:0;width:${width}px;height:${height}px;`;
  document.body.appendChild(tempDiv);

  try {
    for (let i = 0; i < combos.length; i++) {
      const v = combos[i];
      const prog = document.getElementById("zip-progress-text");
      if (prog) prog.textContent = `Grafik hazırlanıyor (${i + 1} / ${combos.length}): Girdi ${v.inputLen}s → Ufuk ${v.horizon}s`;

      // "En İyi 3" modu aktifse her kombinasyon kendi en iyi 3 modelini çizer
      const modelsForThis =
        CHART_FILTER_MODE === "top3" && v.compositeScores && run.selectedModels.length > 3
          ? getTopModelsByComposite(v, 3)
          : fallbackVisible;

      const { traces, layout } = buildChartSpec(v, modelsForThis, isMob, true);
      layout.width = width;
      layout.height = height;
      await Plotly.newPlot(tempDiv, traces, layout, { displayModeBar: false, staticPlot: true });
      const dataUrl = await Plotly.toImage(tempDiv, { format: "png", width, height, scale: 2 });
      const base64Data = dataUrl.split(",")[1];
      zip.file(`yuk_tahmin_${isMob ? "mobil" : "masaustu"}_girdi${v.inputLen}s_ufuk${v.horizon}s.png`, base64Data, { base64: true });
      Plotly.purge(tempDiv);
    }

    const blob = await zip.generateAsync({ type: "blob" });
    triggerDownloadBlob(blob, `yuk_tahmin_grafikler_${isMob ? "mobil" : "masaustu"}_${combos.length}adet.zip`);
  } finally {
    tempDiv.remove();
    MODAL_LOCKED = false;
    closeModal();
  }
}

function handleExportRequest(type) {
  if (!LAST_RUN) return;
  const view = getActiveView();
  const totalCombos = LAST_RUN.inputWindows.length * LAST_RUN.horizons.length;

  if (totalCombos <= 1) {
    if (type === "xlsx") downloadSingleViewXlsx(view);
    else downloadSingleViewPng(view, type === "png_mobile" ? "mobile" : "desktop");
    return;
  }

  const isXlsx = type === "xlsx";
  const pngMode = type === "png_mobile" ? "mobile" : "desktop";
  const modeText = type === "png_mobile" ? "Mobil PNG" : "Masaüstü 16:9 PNG";
  const filterNote =
    !isXlsx && CHART_FILTER_MODE === "top3"
      ? " (Aktif <strong>En İyi 3</strong> filtresi nedeniyle her grafik kendi en iyi 3 modelini çizecektir.)"
      : "";

  openModal({
    icon: isXlsx ? "📊" : "🖼️",
    title: isXlsx ? "Excel (.xlsx) Dışa Aktarma Seçeneği" : `${modeText} Dışa Aktarma Seçeneği`,
    bodyHtml: `
      <p>Bu çalışmada <strong>${totalCombos} farklı Girdi × Ufuk kombinasyonu</strong> hesaplandı. Hangisini indirmek istersiniz?</p>
      <ul>
        <li><strong>Yalnızca Açık Olan:</strong> Girdi <strong>${view.inputLen}s</strong> → Ufuk <strong>${view.horizon}s</strong> ${
          isXlsx ? "tahmin ve hata ölçütleri çok sekmeli .xlsx olarak indirilir." : "grafiği indirilir."
        }</li>
        <li><strong>Tüm Sonuçlar (${totalCombos} Adet):</strong> ${
          isXlsx
            ? "Tüm kombinasyonların saatlik tahminleri, hata ölçütleri ve çapraz kıyaslama özeti tek bir çok sekmeli <strong>.xlsx</strong> çalışma kitabında indirilir."
            : `Tüm grafikler rapor/sunum kalitesinde beyaz zeminli tek bir <strong>.zip</strong> paketi olarak indirilir.${filterNote}`
        }</li>
      </ul>
    `,
    actions: [
      { label: "İptal", className: "btn btn-secondary", onClick: closeModal },
      {
        label: `Sadece Açık Olan (${view.inputLen}s → ${view.horizon}s)`,
        className: "btn btn-secondary",
        onClick: () => {
          closeModal();
          if (isXlsx) downloadSingleViewXlsx(view);
          else downloadSingleViewPng(view, pngMode);
        },
      },
      {
        label: `Tümünü İndir (${totalCombos} Adet)`,
        className: "btn",
        onClick: () => {
          closeModal();
          if (isXlsx) downloadAllViewsXlsx();
          else downloadAllViewsPngZip(pngMode);
        },
      },
    ],
  });
}

// ---------------------------------------------------------
// 8. OLAY DİNLEYİCİLERİ (SEKMELER, EPİAŞ, CSV, DEMO, İNDİRME)
// ---------------------------------------------------------
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    showError("");
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
  });
});

document.getElementById("btn-clear-history").addEventListener("click", () => {
  HISTORY = [];
  ACTIVE_HISTORY_ID = null;
  saveHistory();
  renderHistory();
});

document.getElementById("btn-epias").addEventListener("click", async () => {
  showError("");
  const username = document.getElementById("epias-user").value.trim();
  const password = document.getElementById("epias-pass").value;
  const endDate = document.getElementById("epias-date").value;
  const selectedWindows = getSelectedWindows();
  const selectedHorizons = getSelectedHorizons();

  if (!username || !password) { showError("Lütfen EPİAŞ kullanıcı adı ve şifrenizi girin."); return; }
  if (!selectedWindows.length) { showError("Lütfen en az bir girdi penceresi seçin."); return; }
  if (!selectedHorizons.length) { showError("Lütfen en az bir tahmin ufku seçin."); return; }

  const maxInputHours = Math.max(...selectedWindows);
  const btn = document.getElementById("btn-epias");
  btn.disabled = true;
  btn.textContent = `EPİAŞ'tan ${maxInputHours + 24} saatlik veri çekiliyor...`;

  try {
    const resp = await fetch("/.netlify/functions/epias", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, endDate, inputHours: maxInputHours }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || "EPİAŞ verisi alınamadı.");
    const label = endDate ? `EPİAŞ Canlı API (${endDate})` : "EPİAŞ Şeffaflık Platformu (Canlı API)";
    const run = predictAllCombinations(data.values, label, "Canlı API", {
      lastDateIso: data.lastDate,
      unit: "MWh",
      allowDynamicScale: false,
    });
    renderRun(run, true);
  } catch (err) {
    showError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "EPİAŞ'tan Veriyi Çek ve Seçili Yöntemlerle Tahmin Et";
  }
});

document.getElementById("btn-csv").addEventListener("click", async () => {
  showError("");
  const file = document.getElementById("csv-file").files[0];
  if (!file) { showError("Lütfen önce bir .csv veya .xlsx dosyası seçin."); return; }

  const selectedWindows = getSelectedWindows();
  const selectedHorizons = getSelectedHorizons();
  if (!selectedWindows.length) { showError("Lütfen en az bir girdi penceresi seçin."); return; }
  if (!selectedHorizons.length) { showError("Lütfen en az bir tahmin ufku seçin."); return; }

  const unit = document.getElementById("csv-unit").value || "MWh";

  try {
    const rawValues = await parseUploadedFileRaw(file);
    const totalRows = rawValues.length;

    if (totalRows === 0) {
      openModal({
        icon: "⚠️",
        title: "Geçerli Sayısal Veri Bulunamadı",
        bodyHtml: `<p>Yüklediğiniz dosyada geçerli bir saatlik tüketim sütunu tespit edilemedi. Lütfen dosya yapısını kontrol edip tekrar deneyin.</p>`,
        actions: [{ label: "Tamam", className: "btn", onClick: closeModal }],
      });
      return;
    }

    // Veri bütünlüğü kontrolleri: %30+ eksik veri veya tamamen sabit düz seri koruması
    const validNums = rawValues.filter((v) => !Number.isNaN(v));
    const missingCount = totalRows - validNums.length;
    const missingRatio = missingCount / totalRows;

    if (missingRatio > 0.3) {
      openModal({
        icon: "⚠️",
        title: "Yüksek Oranda Eksik Veri Tespit Edildi",
        bodyHtml: `
          <p>Yüklediğiniz dosyada toplam <strong>${totalRows} satır</strong> içinde <strong>${missingCount} adet (%${fmtTR(missingRatio * 100, 1)})</strong> eksik/boş değer bulunuyor.</p>
          <p style="margin-top:8px;">%30'dan fazla eksik veri enterpolasyonla doldurulduğunda yapay ve yanıltıcı tahminler üretileceğinden işlem durduruldu. Lütfen eksik satırları tamamlayıp tekrar yükleyin.</p>
        `,
        actions: [{ label: "Tamam", className: "btn", onClick: closeModal }],
      });
      return;
    }

    const sMin = Math.min(...validNums);
    const sMax = Math.max(...validNums);
    if (sMax - sMin < 1e-6) {
      openModal({
        icon: "⚠️",
        title: "Sabit Veri Serisi (Değişkenlik Yok)",
        bodyHtml: `
          <p>Dosyadaki tüm geçerli değerler aynı sabit sayıdan (<strong>${fmtTR(sMin, 2)} ${unit}</strong>) oluşuyor.</p>
          <p style="margin-top:8px;">Hiç saatlik değişim içermeyen düz bir seri üzerinde anlamlı yük tahmini ve hata kıyaslaması yapılamayacağından işlem durduruldu.</p>
        `,
        actions: [{ label: "Tamam", className: "btn", onClick: closeModal }],
      });
      return;
    }

    const validWindows = selectedWindows.filter((w) => totalRows >= w);
    const skippedWindows = selectedWindows.filter((w) => totalRows < w);

    if (validWindows.length === 0) {
      openModal({
        icon: "⚠️",
        title: "Yetersiz Veri Uzunluğu",
        bodyHtml: `
          <p>Yüklediğiniz dosyada (baş/son boş satırlar temizlendikten sonra) toplam <strong>${totalRows} saatlik</strong> tüketim verisi bulundu.</p>
          <p style="margin-top:8px;">Seçili girdi pencerelerinin (<strong>${selectedWindows.map((w) => `${w}s`).join(", ")}</strong>) hiçbiri için yeterli satır yok. Lütfen yukarıdaki <strong>Girdi Penceresi</strong> seçimini veri uzunluğunuza uygun olacak şekilde düzeltip tekrar deneyin.</p>
        `,
        actions: [{ label: "Seçimi Düzelt", className: "btn", onClick: closeModal }],
      });
      return;
    }

    const executeCsvRun = (windowsToUse, skipped) => {
      try {
        const maxNeeded = Math.max(...windowsToUse) + 24;
        const sliced = rawValues.slice(-maxNeeded);
        const run = predictAllCombinations(sliced, `Dosya: ${file.name}`, "CSV/Excel", {
          unit,
          allowDynamicScale: true,
          overrideWindows: windowsToUse,
          skippedWindows: skipped,
        });
        renderRun(run, true);
      } catch (e) {
        showError(e.message);
      }
    };

    if (skippedWindows.length > 0) {
      openModal({
        icon: "⚠️",
        title: "Bazı Girdi Pencereleri İçin Veri Yetersiz",
        bodyHtml: `
          <p>Yüklediğiniz dosyada toplam <strong>${totalRows} saatlik</strong> tüketim verisi bulundu.</p>
          <ul>
            <li><strong>Yetersiz kalan (atlanacak):</strong> ${skippedWindows.map((w) => `${w} Saat`).join(", ")}</li>
            <li><strong>Hesaplanabilecek geçerli pencereler:</strong> ${validWindows.map((w) => `${w} Saat`).join(", ")}</li>
          </ul>
          <p style="margin-top:8px;">Seçiminizi düzeltmek mi istersiniz, yoksa yalnızca geçerli pencerelerle devam edelim mi?</p>
        `,
        actions: [
          { label: "Seçimi Düzelt", className: "btn btn-secondary", onClick: closeModal },
          {
            label: `Geçerli Olanlarla Devam Et (${validWindows.map((w) => `${w}s`).join(", ")})`,
            className: "btn",
            onClick: () => {
              closeModal();
              executeCsvRun(validWindows, skippedWindows);
            },
          },
        ],
      });
      return;
    }

    executeCsvRun(validWindows, []);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById("btn-demo-epias").addEventListener("click", () => {
  showError("");
  try {
    const selectedWindows = getSelectedWindows();
    const selectedHorizons = getSelectedHorizons();
    if (!selectedWindows.length) throw new Error("Lütfen en az bir girdi penceresi seçin.");
    if (!selectedHorizons.length) throw new Error("Lütfen en az bir tahmin ufku seçin.");

    const nowMs = Date.now();
    const maxInputHours = Math.max(...selectedWindows);
    const series = makeDemoSeries(nowMs, maxInputHours + 24);
    const label =
      selectedWindows.length === 1
        ? `Hızlı Demo (${selectedWindows[0]}s Girdi Profili)`
        : `Hızlı Demo (${selectedWindows.map((w) => `${w}s`).join(" / ")})`;

    const run = predictAllCombinations(series, label, "Demo", {
      lastDateIso: new Date(nowMs).toISOString(),
      unit: "MWh",
      allowDynamicScale: false,
    });
    renderRun(run, true);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById("btn-sample-epias").addEventListener("click", () => {
  const selectedWindows = getSelectedWindows();
  const maxInputHours = selectedWindows.length ? Math.max(...selectedWindows) : 168;
  const totalLen = maxInputHours + 24;
  const values = makeDemoSeries(Date.now(), totalLen);
  const aoa = [["Saat_Indeks", "Tuketim_MWh"]];
  values.forEach((v, idx) => aoa.push([idx + 1, Number(v)]));
  const wb = XLSX.utils.book_new();
  appendSheetAoa(wb, "Ornek Tuketim", aoa);
  XLSX.writeFile(wb, `ornek_tuketim_${totalLen}saat.xlsx`);
});

document.getElementById("btn-download-xlsx").addEventListener("click", () => handleExportRequest("xlsx"));
document.getElementById("btn-png-desktop").addEventListener("click", () => handleExportRequest("png_desktop"));
document.getElementById("btn-png-mobile").addEventListener("click", () => handleExportRequest("png_mobile"));

initModels();