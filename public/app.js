let MODEL_BUNDLE = null;
let LAST_RESULT = null;
let HISTORY = [];
let ACTIVE_HISTORY_ID = null;

const HISTORY_KEY = "epias_yuk_tahmin_history_v4";
const MAX_HISTORY = 3;

const MODEL_META = {
  cnn_lstm: { name: "1D-CNN + LSTM", color: "#dc2626", dash: "dash" },
  tcn: { name: "TCN", color: "#2563eb", dash: "solid" },
  dlinear: { name: "DLinear", color: "#16a34a", dash: "solid" },
  mlp: { name: "MLP", color: "#9333ea", dash: "dashdot" },
  cnn_only: { name: "Tekil 1D-CNN", color: "#db2777", dash: "dash" },
  transformer: { name: "Hafif Transformer", color: "#ea580c", dash: "solid" },
  gru: { name: "Masking + GRU", color: "#7c3aed", dash: "dashdot" },
  lstm_only: { name: "Tekil LSTM", color: "#b45309", dash: "dash" },
  bilstm: { name: "Bi-LSTM", color: "#4f46e5", dash: "dashdot" },
  svr: { name: "Doğrusal SVR", color: "#059669", dash: "solid" },
  ridge: { name: "Ridge Regresyon", color: "#0d9488", dash: "dash" },
  holt_winters: { name: "Holt-Winters", color: "#0891b2", dash: "dot" },
  wma: { name: "WMA (Ağırlıklı Ort.)", color: "#475569", dash: "dot" },
  seasonal_naive: { name: "Mevsimsel Naif", color: "#94a3b8", dash: "dot" },
};

// ---------------------------------------------------------
// 1. BAŞLATMA, AÇILIR LİSTELER VE GEÇMİŞ
// ---------------------------------------------------------
async function initModels() {
  setupDropdowns();
  loadHistory();
  renderHistory();

  const statusEl = document.getElementById("model-status");
  try {
    const res = await fetch("models_weights.json");
    if (!res.ok) throw new Error("models_weights.json bulunamadı.");
    MODEL_BUNDLE = await res.json();
    statusEl.textContent = "14 Model × 5 Pencere Hazır";
    statusEl.style.background = "rgba(34, 197, 94, 0.25)";
  } catch (err) {
    statusEl.textContent = "Model yükleme hatası";
    showError("Model ağırlıkları yüklenemedi: " + err.message);
  }
}

function setupDropdowns() {
  const configs = [
    { id: "dd-models", fallback: "Yöntem seçin...", allBtn: "btn-models-all", clearBtn: "btn-models-clear" },
    { id: "dd-metrics", fallback: "Ölçüt seçin...", allBtn: "btn-metrics-all", clearBtn: "btn-metrics-clear" },
  ];

  configs.forEach(({ id, fallback, allBtn, clearBtn }) => {
    const el = document.getElementById(id);
    const btn = el.querySelector(".dropdown-toggle");
    const txt = el.querySelector(".dd-text");

    const updateLabel = () => {
      const checked = Array.from(el.querySelectorAll("input[type='checkbox']:checked"));
      if (!checked.length) txt.textContent = fallback;
      else if (checked.length <= 2) txt.textContent = checked.map((c) => MODEL_META[c.value]?.name || c.value).join(", ");
      else txt.textContent = `${checked.length} adet seçildi`;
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

function getInputWindow() {
  return Number(document.getElementById("input-window-select").value) || 168;
}

function getHorizon() {
  return Number(document.getElementById("horizon-select").value) || 24;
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
  } catch {}
}

function addToHistory(res) {
  HISTORY = [res, ...HISTORY].slice(0, MAX_HISTORY);
  ACTIVE_HISTORY_ID = res.id;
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
  const fmtNum = (n) => n.toLocaleString("tr-TR", { maximumFractionDigits: 0 });

  list.innerHTML = HISTORY.map((item) => {
    const firstKey = item.selectedModels[0];
    const pts = item.predictions[firstKey] || [];
    const peak = pts.length ? Math.max(...pts) : 0;
    const isActive = item.id === ACTIVE_HISTORY_ID ? "active" : "";
    return `
      <button type="button" class="history-item ${isActive}" data-id="${item.id}">
        <div class="h-top">
          <span class="h-tag">${item.modeTag} · Girdi:${item.inputLen}s → ${item.horizon}s</span>
          <span class="h-time">${item.savedAt || ""}</span>
        </div>
        <div class="h-source" title="${item.source}">${item.source}</div>
        <div class="h-meta">${item.selectedModels.length} Yöntem · Puant: <strong>${fmtNum(peak)} ${item.unit}</strong></div>
      </button>`;
  }).join("");

  list.querySelectorAll(".history-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const found = HISTORY.find((h) => h.id === btn.dataset.id);
      if (found) {
        ACTIVE_HISTORY_ID = found.id;
        renderHistory();
        renderResult(found, false);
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
// 3. HATA ÖLÇÜTLERİ (9 ÖLÇÜT - MBE DAHİL) VE TAHMİN YÖNETİCİSİ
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
  for (let i = 0; i < n; i++) {
    const diff = yPred[i] - yTrue[i];
    sumBias += diff;
    sumAbs += Math.abs(diff);
    sumSq += diff * diff;
    sumMape += Math.abs(diff) / Math.max(Math.abs(yTrue[i]), 1e-6);
    sumSmape += (2 * Math.abs(diff)) / Math.max(Math.abs(yTrue[i]) + Math.abs(yPred[i]), 1e-6);
  }
  const mae = sumAbs / n;
  const rmse = Math.sqrt(sumSq / n);
  const mape = (sumMape / n) * 100;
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
    MAPE: Number(mape.toFixed(2)),
    sMAPE: Number(smape.toFixed(2)),
    R2: r2 !== null ? Number(r2.toFixed(4)) : null,
    MBE: Number(mbe.toFixed(2)),
    MASE: mase !== null ? Number(mase.toFixed(3)) : null,
    PLE: Number(ple.toFixed(2)),
    PICP: picp !== null ? Number(picp.toFixed(1)) : null,
  };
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

function predictAll(rawSeries, sourceText, modeTag, options = {}) {
  if (!MODEL_BUNDLE || !MODEL_BUNDLE.epias) {
    throw new Error("Modeller henüz yüklenmedi. Lütfen birkaç saniye bekleyip tekrar deneyin.");
  }

  const selectedModels = getSelectedModels();
  if (!selectedModels.length) throw new Error("Lütfen en az bir tahmin yöntemi seçin.");

  const selectedMetrics = getSelectedMetrics();
  const inputLen = getInputWindow();
  const horizon = getHorizon();
  const unit = options.unit || MODEL_BUNDLE.epias.unit || "MWh";

  const t0 = performance.now();
  const bundle = MODEL_BUNDLE.epias;
  const winBundle = bundle.windows[String(inputLen)];
  if (!winBundle) throw new Error(`${inputLen} saatlik model ağırlıkları bulunamadı.`);

  const { arr, nanCount, zeroCount } = cleanSeries(rawSeries, bundle.scaler.data_min);
  if (arr.length < inputLen) {
    throw new Error(`Seçilen ${inputLen} saatlik girdi penceresi için dosyada en az ${inputLen} satır veri bulunmalıdır (Mevcut: ${arr.length}).`);
  }

  const { sc, isDynamic } = buildEffectiveScaler(arr, bundle.scaler, Boolean(options.allowDynamicScale));

  const warnings = [];
  if (nanCount > 0) warnings.push(`${nanCount} adet eksik veri doğrusal enterpolasyonla tamamlandı.`);
  if (zeroCount > 0) warnings.push(`${zeroCount} adet 0 ${unit} kesinti/anomali tespit edildi (GRU Masking aktif).`);
  if (isDynamic) {
    warnings.push(
      `<strong>Dinamik Ölçekleme Aktif:</strong> Harici tüketim verisi kendi min-maks aralığına göre standartlaştırıldı. Günlük ve haftalık periyodik döngüsü belirgin profillerde (bina, kampüs, dağıtım fideri) genellikle tutarlı sonuçlar alınırken, vardiya düzeni değişken sanayi yüklerinde hata payı artabilir; performansları aşağıdaki canlı doğrulama tablosundan karşılaştırabilirsiniz.`
    );
  }

  // Aşırı Öğrenme / Genelleme Farkı Analizi
  const overfitNotes = [];
  for (const key of selectedModels) {
    const bm = winBundle.benchmarks?.[key];
    if (bm && typeof bm.gap === "number" && bm.gap >= 0.65) {
      overfitNotes.push(`${MODEL_META[key].name} (Eğitim: %${bm.train_MAPE} → Test: %${bm.MAPE}, Fark: +%${bm.gap})`);
    }
  }
  if (overfitNotes.length > 0) {
    warnings.push(
      `<strong>Genelleme / Aşırı Öğrenme Notu (${inputLen}s Girdi):</strong> Yüksek boyutlu girdi penceresinde şu yöntemlerde eğitim–test genelleme farkı gözlenmiştir: ${overfitNotes.join("; ")}. Daha dengeli genelleme için 168 saatlik pencereyle kıyaslama yapabilirsiniz.`
    );
  }

  const rawIn = arr.slice(-inputLen);
  const predictions = {};
  let q10 = null, q50 = null, q90 = null;

  for (const key of selectedModels) {
    const out = runSingleModel(key, rawIn, winBundle, sc);
    if (key === "cnn_lstm") {
      predictions[key] = out.point.slice(0, horizon);
      q10 = out.q10.slice(0, horizon);
      q50 = out.q50.slice(0, horizon);
      q90 = out.q90.slice(0, horizon);
    } else {
      predictions[key] = out.slice(0, horizon);
    }
  }

  let liveMetrics = null;
  if (arr.length >= inputLen + 24 && selectedMetrics.length > 0) {
    const btIn = arr.slice(-(inputLen + 24), -24);
    const btTrue = arr.slice(-24).slice(0, horizon);
    const btNaive = btIn.slice(-24).slice(0, horizon);
    const naiveMae = btTrue.reduce((acc, v, i) => acc + Math.abs(v - btNaive[i]), 0) / horizon;

    liveMetrics = {};
    for (const key of selectedModels) {
      const btOut = runSingleModel(key, btIn, winBundle, sc);
      if (key === "cnn_lstm") {
        liveMetrics[key] = calcMetrics(
          btTrue,
          btOut.point.slice(0, horizon),
          naiveMae,
          btOut.q10.slice(0, horizon),
          btOut.q90.slice(0, horizon)
        );
      } else {
        liveMetrics[key] = calcMetrics(btTrue, btOut.slice(0, horizon), naiveMae);
      }
    }
  }

  const elapsedMs = Math.round(performance.now() - t0);

  let histLabels, predLabels;
  if (options.lastDateIso && !Number.isNaN(Date.parse(options.lastDateIso))) {
    const baseMs = Date.parse(options.lastDateIso);
    const fmt = (ms) => {
      const d = new Date(ms + 3 * 3600 * 1000);
      const dd = String(d.getUTCDate()).padStart(2, "0");
      const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
      const hh = String(d.getUTCHours()).padStart(2, "0");
      return `${dd}.${mm} ${hh}:00`;
    };
    histLabels = Array.from({ length: 24 }, (_, i) => fmt(baseMs - (23 - i) * 3600 * 1000));
    predLabels = Array.from({ length: horizon }, (_, i) => fmt(baseMs + (i + 1) * 3600 * 1000));
  } else {
    histLabels = Array.from({ length: 24 }, (_, i) => `-${24 - i}s`);
    predLabels = Array.from({ length: horizon }, (_, i) => `+${i + 1}s`);
  }

  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    savedAt: formatNowTR(),
    modeTag,
    inputLen,
    horizon,
    selectedModels,
    selectedMetrics,
    unit,
    source: sourceText,
    elapsedMs,
    zeroCount,
    warnings,
    histLabels,
    histValues: rawIn.slice(-24).map((v) => Number(v.toFixed(2))),
    predLabels,
    predictions,
    q10,
    q50,
    q90,
    liveMetrics,
  };
}

// ---------------------------------------------------------
// 4. GRAFİK ÇİZİMİ (ÇOKLU FİLTRE + ZOOM KİLİTLİ + TEMİZ EKSEN)
// ---------------------------------------------------------
function formatTickLabel(lbl) {
  const parts = lbl.split(" ");
  if (parts.length === 2) {
    return `<b>${parts[1]}</b><br><span style="color:#64748b;font-size:10px">${parts[0]}</span>`;
  }
  return `<b>${lbl}</b>`;
}

function getVisibleChartModels() {
  const bar = document.getElementById("chart-filter-bar");
  if (!LAST_RESULT) return [];
  if (!bar || bar.classList.contains("hidden")) return LAST_RESULT.selectedModels;
  return Array.from(document.querySelectorAll("#dd-chart-models-menu input[type='checkbox']:checked")).map((c) => c.value);
}

function setupChartFilter(res) {
  const bar = document.getElementById("chart-filter-bar");
  const dd = document.getElementById("dd-chart-models");
  const btn = document.getElementById("dd-chart-models-btn");
  const txt = btn.querySelector(".dd-text");
  const menu = document.getElementById("dd-chart-models-menu");

  if (res.selectedModels.length <= 1) {
    bar.classList.add("hidden");
    return;
  }

  bar.classList.remove("hidden");
  menu.innerHTML =
    `<div class="dd-actions">
       <button type="button" id="btn-chart-all" class="btn btn-secondary">Tümünü Seç</button>
       <button type="button" id="btn-chart-none" class="btn btn-secondary">Temizle</button>
     </div>` +
    res.selectedModels
      .map((k) => `<label class="dd-item"><input type="checkbox" value="${k}" checked /> ${MODEL_META[k].name}</label>`)
      .join("");

  const updateChartFromFilter = () => {
    const checked = getVisibleChartModels();
    if (checked.length === res.selectedModels.length) txt.textContent = `Tümü (${checked.length} Model)`;
    else if (checked.length === 0) txt.textContent = "Sadece Gerçekleşen";
    else if (checked.length <= 2) txt.textContent = checked.map((k) => MODEL_META[k].name).join(", ");
    else txt.textContent = `${checked.length} / ${res.selectedModels.length} model seçili`;
    drawChart(LAST_RESULT, checked);
  };

  btn.onclick = (e) => {
    e.stopPropagation();
    document.querySelectorAll(".dropdown").forEach((d) => {
      if (d !== dd) d.classList.remove("open");
    });
    dd.classList.toggle("open");
  };

  menu.querySelectorAll("input[type='checkbox']").forEach((cb) => cb.addEventListener("change", updateChartFromFilter));

  document.getElementById("btn-chart-all").onclick = (e) => {
    e.stopPropagation();
    menu.querySelectorAll("input[type='checkbox']").forEach((cb) => (cb.checked = true));
    updateChartFromFilter();
  };

  document.getElementById("btn-chart-none").onclick = (e) => {
    e.stopPropagation();
    menu.querySelectorAll("input[type='checkbox']").forEach((cb) => (cb.checked = false));
    updateChartFromFilter();
  };

  txt.textContent = `Tümü (${res.selectedModels.length} Model)`;
}

function drawChart(res, visibleModels = null) {
  const isMobile = window.innerWidth < 640;
  const allLabels = [...res.histLabels, ...res.predLabels];
  const lastHistX = res.histLabels[res.histLabels.length - 1];
  const lastHistY = res.histValues[res.histValues.length - 1];

  const totalLen = allLabels.length;
  const step = isMobile ? Math.max(8, Math.floor(totalLen / 4)) : Math.max(4, Math.floor(totalLen / 8));
  const minGap = isMobile ? 4 : 3;

  let tickIndices = [];
  for (let i = 0; i < totalLen; i += step) tickIndices.push(i);
  tickIndices = tickIndices.filter((i) => Math.abs(i - 23) >= minGap && Math.abs(i - (totalLen - 1)) >= 2);
  tickIndices.push(23, totalLen - 1);
  tickIndices = [...new Set(tickIndices)].sort((a, b) => a - b);

  const tickVals = tickIndices.map((i) => allLabels[i]);
  const tickText = tickVals.map(formatTickLabel);
  const modelsToDraw = visibleModels !== null ? visibleModels : res.selectedModels;

  const traces = [
    {
      x: res.histLabels,
      y: res.histValues,
      mode: "lines+markers",
      name: "Gerçekleşen (Son 24s)",
      line: { color: "#1d4ed8", width: 2.3 },
      marker: { size: isMobile ? 3 : 4 },
    },
  ];

  if (res.q10 && res.q90 && modelsToDraw.includes("cnn_lstm")) {
    traces.push(
      { x: res.predLabels, y: res.q90, mode: "lines", line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
      {
        x: res.predLabels,
        y: res.q10,
        mode: "lines",
        fill: "tonexty",
        fillcolor: "rgba(245, 158, 11, 0.22)",
        line: { width: 0 },
        name: "%80 Güven Koridoru",
        hoverinfo: "skip",
      }
    );
  }

  for (const key of modelsToDraw) {
    const meta = MODEL_META[key];
    traces.push({
      x: [lastHistX, ...res.predLabels],
      y: [lastHistY, ...res.predictions[key]],
      mode: "lines+markers",
      name: meta.name,
      line: { color: meta.color, width: modelsToDraw.length <= 3 ? 2.4 : 2.0, dash: meta.dash },
      marker: { size: isMobile ? 3 : 4.5 },
    });
  }

  Plotly.newPlot(
    "chart",
    traces,
    {
      margin: { t: 34, r: isMobile ? 10 : 20, b: isMobile ? 105 : 88, l: isMobile ? 46 : 64 },
      hovermode: isMobile ? "closest" : "x unified",
      dragmode: false,
      legend: {
        orientation: "h",
        x: 0.5,
        xanchor: "center",
        y: isMobile ? -0.38 : -0.28,
        font: { size: isMobile ? 9.5 : 11 },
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
        tickfont: { size: isMobile ? 10 : 11, color: "#1e293b" },
        gridcolor: "#eef2f6",
      },
      yaxis: {
        title: isMobile ? "" : `Tüketim (${res.unit})`,
        fixedrange: true,
        tickfont: { size: isMobile ? 10 : 11 },
        gridcolor: "#e2e8f0",
      },
      shapes: [
        {
          type: "line",
          x0: lastHistX,
          x1: lastHistX,
          y0: 0,
          y1: 1,
          yref: "paper",
          line: { color: "#64748b", width: 1.5, dash: "dot" },
        },
      ],
      annotations: [
        {
          xref: "paper",
          yref: "paper",
          x: isMobile ? 0.02 : 0.22,
          xanchor: isMobile ? "left" : "center",
          y: 1.08,
          text: isMobile ? "← Gerçek (24s)" : "← Gerçekleşen (Son 24s)",
          showarrow: false,
          font: { size: isMobile ? 10 : 12, color: "#1d4ed8" },
        },
        {
          xref: "paper",
          yref: "paper",
          x: isMobile ? 0.98 : 0.78,
          xanchor: isMobile ? "right" : "center",
          y: 1.08,
          text: isMobile ? `Tahmin (${res.horizon}s) →` : `Tahmin (Gelecek ${res.horizon}s) →`,
          showarrow: false,
          font: { size: isMobile ? 10 : 12, color: "#dc2626" },
        },
      ],
      paper_bgcolor: "#ffffff",
      plot_bgcolor: "#ffffff",
    },
    { responsive: true, displayModeBar: false, scrollZoom: false }
  );
}

// ---------------------------------------------------------
// 5. SONUÇLARI, METRİKLERİ VE TABLOLARI RENDER ETME
// ---------------------------------------------------------
function renderResult(res, saveToHistory = true) {
  LAST_RESULT = res;
  if (saveToHistory) addToHistory(res);

  document.getElementById("results-card").classList.remove("hidden");
  document.getElementById("res-title").textContent = `Girdi: ${res.inputLen}s → ${res.horizon} Saatlik Çoklu Yük Tahmini (${res.unit})`;
  document.getElementById("res-source").textContent = `Kaynak: ${res.source} · ${res.savedAt || ""}`;

  const warnBox = document.getElementById("warn-box");
  if (res.warnings.length > 0) {
    warnBox.className = "alert warn";
    warnBox.innerHTML = res.warnings.map((w) => `• ${w}`).join("<br>");
  } else {
    warnBox.className = "alert";
    warnBox.innerHTML = "";
  }

  const primaryKey = res.selectedModels[0];
  const primaryPts = res.predictions[primaryKey];
  const maxVal = Math.max(...primaryPts);
  const minVal = Math.min(...primaryPts);
  const meanVal = primaryPts.reduce((a, b) => a + b, 0) / primaryPts.length;
  const fmtNum = (n) => n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  document.getElementById("kpi-peak").textContent = `${fmtNum(maxVal)} ${res.unit}`;
  document.getElementById("kpi-peak-hr").textContent = `${MODEL_META[primaryKey].name} · ${res.predLabels[primaryPts.indexOf(maxVal)]}`;
  document.getElementById("kpi-min").textContent = `${fmtNum(minVal)} ${res.unit}`;
  document.getElementById("kpi-min-hr").textContent = `Saat: ${res.predLabels[primaryPts.indexOf(minVal)]}`;
  document.getElementById("kpi-mean").textContent = `${fmtNum(meanVal)} ${res.unit}`;
  document.getElementById("kpi-band").textContent = res.q10
    ? `Ort. %80 Bant: ±${fmtNum(res.q90.reduce((a, v, i) => a + (v - res.q10[i]), 0) / (2 * res.q90.length))}`
    : `${res.selectedModels.length} Yöntem Kıyaslandı`;
  document.getElementById("kpi-zero").textContent = res.zeroCount === 0 ? "Temiz (0)" : `${res.zeroCount} Anomali`;
  document.getElementById("kpi-time").textContent = `Hesaplama: ${res.elapsedMs} ms`;

  setupChartFilter(res);
  drawChart(res, res.selectedModels);

  const mSec = document.getElementById("metrics-section");
  if (res.liveMetrics && res.selectedMetrics.length > 0) {
    mSec.classList.remove("hidden");
    document.getElementById("metrics-sub").textContent = `Girdi: ${res.inputLen}s · Son 24s üzerinde ${res.horizon}s canlı doğrulama (+MBE: fazla, −MBE: eksik tahmin)`;
    document.getElementById("metrics-thead").innerHTML =
      `<tr><th>Yöntem</th>${res.selectedMetrics.map((m) => `<th>${m}</th>`).join("")}</tr>`;
    document.getElementById("metrics-tbody").innerHTML = res.selectedModels
      .map((key) => {
        const mObj = res.liveMetrics[key];
        const cells = res.selectedMetrics
          .map((m) => {
            const val = mObj[m];
            if (val === null || val === undefined) return "<td>—</td>";
            if (m === "MAPE" || m === "sMAPE" || m === "PICP") return `<td>%${val}</td>`;
            if (m === "MBE") return `<td>${val > 0 ? "+" : ""}${val}</td>`;
            return `<td>${val}</td>`;
          })
          .join("");
        return `<tr><td><strong>${MODEL_META[key].name}</strong></td>${cells}</tr>`;
      })
      .join("");
  } else {
    mSec.classList.add("hidden");
  }

  document.getElementById("table-title").textContent = `Saatlik Tahmin Değerleri (${res.unit})`;
  document.getElementById("table-sub").textContent = `Girdi: ${res.inputLen}s · Ufuk: ${res.horizon}s`;
  document.getElementById("res-thead").innerHTML =
    `<tr><th>Saat</th>${res.selectedModels.map((k) => `<th>${MODEL_META[k].name}</th>`).join("")}${res.q10 ? "<th>q10</th><th>q90</th>" : ""}</tr>`;

  document.getElementById("res-tbody").innerHTML = res.predLabels
    .map((lbl, i) => {
      const cols = res.selectedModels.map((k) => `<td>${fmtNum(res.predictions[k][i])}</td>`).join("");
      const qCols = res.q10 ? `<td>${fmtNum(res.q10[i])}</td><td>${fmtNum(res.q90[i])}</td>` : "";
      return `<tr><td>${lbl}</td>${cols}${qCols}</tr>`;
    })
    .join("");

  document.getElementById("results-card").scrollIntoView({ behavior: "smooth" });
}

window.addEventListener("resize", () => {
  if (LAST_RESULT) drawChart(LAST_RESULT, getVisibleChartModels());
});

// ---------------------------------------------------------
// 6. DOSYA OKUMA, DEMO VE DIŞA AKTARMA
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

async function parseUploadedFile(file, minNeeded) {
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

  const header = rows[0].map((c) => String(c || "").toLowerCase());
  const dataRows = header.some((h) => Number.isNaN(parseTurkishNumber(h))) ? rows.slice(1) : rows;
  const colCount = Math.max(...dataRows.slice(0, 20).map((r) => r.length));
  const keywords = ["tüketim", "tuketim", "consumption", "aktif", "güç", "guc", "load", "mw", "kw", "yuk", "yük", "deger", "değer", "value"];
  const targetCol = header.findIndex((h) => keywords.some((k) => h.includes(k)));
  const extractCol = (ci) => dataRows.map((r) => parseTurkishNumber(r[ci]));

  let series = null;
  if (targetCol >= 0) {
    const cand = extractCol(targetCol);
    if (cand.filter((v) => !Number.isNaN(v)).length >= minNeeded) series = cand;
  }
  if (!series) {
    for (let ci = colCount - 1; ci >= 0; ci--) {
      const cand = extractCol(ci);
      if (cand.filter((v) => !Number.isNaN(v)).length >= minNeeded) {
        series = cand;
        break;
      }
    }
  }
  if (!series || series.length < minNeeded) {
    throw new Error(`Seçilen ${minNeeded} saatlik girdi için dosyada yeterli sayısal tüketim verisi bulunamadı (Bulunan: ${series ? series.length : 0}).`);
  }
  return series.slice(-(minNeeded + 24));
}

function showError(msg) {
  const box = document.getElementById("error-box");
  if (!msg) { box.className = "alert"; box.textContent = ""; return; }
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
    const val = 40000 + 7000 * daily + evening + weekend;
    out.push(Number(val.toFixed(2)));
  }
  return out;
}

function triggerDownload(content, filename) {
  const blob = new Blob(["\uFEFF" + content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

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
  const inputHours = getInputWindow();
  if (!username || !password) { showError("Lütfen EPİAŞ kullanıcı adı ve şifrenizi girin."); return; }

  const btn = document.getElementById("btn-epias");
  btn.disabled = true;
  btn.textContent = `EPİAŞ'tan ${inputHours + 24} saatlik veri çekiliyor...`;
  try {
    const resp = await fetch("/.netlify/functions/epias", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, endDate, inputHours }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || "EPİAŞ verisi alınamadı.");
    const label = endDate ? `EPİAŞ Canlı API (${endDate})` : "EPİAŞ Şeffaflık Platformu (Canlı API)";
    renderResult(predictAll(data.values, label, "Canlı API", { lastDateIso: data.lastDate, unit: "MWh", allowDynamicScale: false }), true);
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
  const inputHours = getInputWindow();
  const unit = document.getElementById("csv-unit").value || "MWh";
  try {
    const values = await parseUploadedFile(file, inputHours);
    renderResult(predictAll(values, `Dosya: ${file.name}`, "CSV/Excel", { unit, allowDynamicScale: true }), true);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById("btn-demo-epias").addEventListener("click", () => {
  showError("");
  try {
    const nowMs = Date.now();
    const inputHours = getInputWindow();
    const series = makeDemoSeries(nowMs, inputHours + 24);
    renderResult(
      predictAll(series, `Hızlı Demo (${inputHours}s Girdi Profili)`, "Demo", {
        lastDateIso: new Date(nowMs).toISOString(),
        unit: "MWh",
        allowDynamicScale: false,
      }),
      true
    );
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById("btn-sample-epias").addEventListener("click", () => {
  const inputHours = getInputWindow();
  const values = makeDemoSeries(Date.now(), inputHours + 24);
  const lines = ["Saat_Indeks,Tuketim_MWh"];
  values.forEach((v, idx) => lines.push(`${idx + 1},${v}`));
  triggerDownload(lines.join("\n"), `ornek_tuketim_${inputHours + 24}saat.csv`);
});

document.getElementById("btn-download-csv").addEventListener("click", () => {
  if (!LAST_RESULT) return;
  const r = LAST_RESULT;
  const headers = ["Saat", ...r.selectedModels.map((k) => `${MODEL_META[k].name} (${r.unit})`)];
  if (r.q10) headers.push(`Alt_q10 (${r.unit})`, `Ust_q90 (${r.unit})`);
  const lines = [headers.join(",")];
  r.predLabels.forEach((lbl, i) => {
    const row = [lbl, ...r.selectedModels.map((k) => r.predictions[k][i])];
    if (r.q10) row.push(r.q10[i], r.q90[i]);
    lines.push(row.join(","));
  });
  triggerDownload(lines.join("\n"), `yuk_tahmin_girdi${r.inputLen}s_ufuk${r.horizon}s.csv`);
});

document.getElementById("btn-png-desktop").addEventListener("click", () => {
  if (!LAST_RESULT) return;
  Plotly.downloadImage("chart", {
    format: "png",
    width: 1280,
    height: 720,
    scale: 2,
    filename: `yuk_tahmin_masaustu_${LAST_RESULT.inputLen}s_${LAST_RESULT.horizon}s`,
  });
});

document.getElementById("btn-png-mobile").addEventListener("click", () => {
  if (!LAST_RESULT) return;
  Plotly.downloadImage("chart", {
    format: "png",
    width: 480,
    height: 640,
    scale: 2,
    filename: `yuk_tahmin_mobil_${LAST_RESULT.inputLen}s_${LAST_RESULT.horizon}s`,
  });
});

initModels();