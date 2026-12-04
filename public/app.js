let MODEL_BUNDLE = null;
let LAST_RESULT = null;
let HISTORY = [];
let ACTIVE_HISTORY_ID = null;

const HISTORY_KEY = "epias_yuk_tahmin_history_v1";
const MAX_HISTORY = 3;

// ---------------------------------------------------------
// 1. EĞİTİLMİŞ AĞIRLIKLARI VE GEÇMİŞİ YÜKLEME
// ---------------------------------------------------------
async function initModels() {
  loadHistory();
  renderHistory();

  const statusEl = document.getElementById("model-status");
  try {
    const res = await fetch("models_weights.json");
    if (!res.ok) throw new Error("models_weights.json bulunamadı.");
    MODEL_BUNDLE = await res.json();
    statusEl.textContent = "Model Hazır (EPİAŞ · MWh)";
    statusEl.style.background = "rgba(34, 197, 94, 0.25)";
  } catch (err) {
    statusEl.textContent = "Model yükleme hatası";
    showError("Model ağırlıkları yüklenemedi: " + err.message);
  }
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
    // Gizli sekme veya depolama kısıtı varsa sessizce geç
  }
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
  const fmtNum = (n) =>
    n.toLocaleString("tr-TR", { minimumFractionDigits: 0, maximumFractionDigits: 0 });

  list.innerHTML = HISTORY.map((item) => {
    const peak = Math.max(...item.point);
    const mean = item.point.reduce((a, b) => a + b, 0) / item.point.length;
    const isActive = item.id === ACTIVE_HISTORY_ID ? "active" : "";
    return `
      <button type="button" class="history-item ${isActive}" data-id="${item.id}">
        <div class="h-top">
          <span class="h-tag">${item.modeTag || "Tahmin"}</span>
          <span class="h-time">${item.savedAt || ""}</span>
        </div>
        <div class="h-source" title="${item.source}">${item.source}</div>
        <div class="h-meta">Puant: <strong>${fmtNum(peak)}</strong> · Ort: ${fmtNum(mean)} ${item.unit}</div>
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
// 2. GERÇEK 1D-CNN + LSTM İLERİ BESLEME (FORWARD PASS)
// ---------------------------------------------------------
function actFn(v, name) {
  if (name === "relu") return v > 0 ? v : 0;
  if (name === "tanh") return Math.tanh(v);
  if (name === "sigmoid") {
    const c = Math.max(-50, Math.min(50, v));
    return 1.0 / (1.0 + Math.exp(-c));
  }
  if (name === "hard_sigmoid") {
    return Math.max(0.0, Math.min(1.0, 0.2 * v + 0.5));
  }
  return v;
}

function runLayer(x, layer) {
  if (layer.type === "Conv1D") {
    const W = layer.W;
    const b = layer.b;
    const K = W.length;
    const Cin = W[0].length;
    const Cout = b.length;
    const T = x.length;
    const isSame = layer.padding === "same";
    const padLeft = isSame ? Math.floor((K - 1) / 2) : 0;
    const outT = isSame ? T : T - K + 1;
    const out = new Array(outT);

    for (let t = 0; t < outT; t++) {
      const row = new Float64Array(Cout);
      for (let co = 0; co < Cout; co++) row[co] = b[co];
      for (let k = 0; k < K; k++) {
        const idx = t + k - padLeft;
        if (idx >= 0 && idx < T) {
          const xRow = x[idx];
          const wk = W[k];
          for (let ci = 0; ci < Cin; ci++) {
            const xVal = xRow[ci];
            const wci = wk[ci];
            for (let co = 0; co < Cout; co++) {
              row[co] += xVal * wci[co];
            }
          }
        }
      }
      for (let co = 0; co < Cout; co++) {
        row[co] = actFn(row[co], layer.activation);
      }
      out[t] = row;
    }
    return out;
  }

  if (layer.type === "MaxPooling1D") {
    const p = layer.pool_size;
    const s = layer.strides;
    const C = x[0].length;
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
    const W = layer.W;
    const U = layer.U;
    const b = layer.b;
    const units = layer.units;
    const gates = 4 * units;
    const Cin = W.length;
    const h = new Float64Array(units);
    const c = new Float64Array(units);
    const z = new Float64Array(gates);
    const seqOut = layer.return_sequences ? new Array(x.length) : null;

    for (let t = 0; t < x.length; t++) {
      for (let g = 0; g < gates; g++) z[g] = b[g];
      const xt = x[t];
      for (let ci = 0; ci < Cin; ci++) {
        const xv = xt[ci];
        const wRow = W[ci];
        for (let g = 0; g < gates; g++) z[g] += xv * wRow[g];
      }
      for (let u = 0; u < units; u++) {
        const hv = h[u];
        const uRow = U[u];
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

  if (layer.type === "Flatten") {
    const flat = [];
    for (let t = 0; t < x.length; t++) {
      for (let c = 0; c < x[t].length; c++) flat.push(x[t][c]);
    }
    return Float64Array.from(flat);
  }

  if (layer.type === "Dense") {
    const W = layer.W;
    const b = layer.b;
    const outDim = b.length;
    const out = new Float64Array(outDim);
    for (let o = 0; o < outDim; o++) out[o] = b[o];
    for (let i = 0; i < x.length; i++) {
      const xv = x[i];
      const wRow = W[i];
      for (let o = 0; o < outDim; o++) out[o] += xv * wRow[o];
    }
    for (let o = 0; o < outDim; o++) {
      out[o] = actFn(out[o], layer.activation);
    }
    return out;
  }

  throw new Error("Desteklenmeyen katman: " + layer.type);
}

function runTrunk(input2D, trunk) {
  let h = input2D;
  for (const layer of trunk) {
    h = runLayer(h, layer);
  }
  return h;
}

function formatNowTR() {
  const d = new Date(Date.now() + 3 * 3600 * 1000);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  return `${dd}.${mm} ${hh}:${min}`;
}

function predictAll(raw168, sourceText, modeTag, lastDateIso = null) {
  if (!MODEL_BUNDLE || !MODEL_BUNDLE.epias) {
    throw new Error("Model henüz yüklenmedi. Lütfen birkaç saniye bekleyip tekrar deneyin.");
  }

  const t0 = performance.now();
  const bundle = MODEL_BUNDLE.epias;
  const sc = bundle.scaler;
  const warnings = [];

  const arr = raw168.map((v) => (Number.isFinite(v) ? v : NaN));
  const nanCount = arr.filter((v) => Number.isNaN(v)).length;
  if (nanCount > 0) {
    for (let i = 0; i < arr.length; i++) {
      if (Number.isNaN(arr[i])) {
        let prev = i - 1;
        while (prev >= 0 && Number.isNaN(arr[prev])) prev--;
        let next = i + 1;
        while (next < arr.length && Number.isNaN(arr[next])) next++;
        if (prev >= 0 && next < arr.length) {
          arr[i] = arr[prev] + ((arr[next] - arr[prev]) * (i - prev)) / (next - prev);
        } else if (prev >= 0) {
          arr[i] = arr[prev];
        } else if (next < arr.length) {
          arr[i] = arr[next];
        } else {
          arr[i] = sc.data_min;
        }
      }
    }
    warnings.push(
      `Son 168 saatte ${nanCount} adet eksik veri tespit edildi ve doğrusal enterpolasyonla tamamlandı.`
    );
  }

  const zeroCount = arr.filter((v) => v === 0).length;
  if (zeroCount > 0) {
    warnings.push(
      `Son 168 saatte ${zeroCount} adet 0 ${bundle.unit} gözlemi (olası veri kesintisi/anomali) tespit edildi; bu durum tahmin kararlılığını etkileyebilir.`
    );
  }

  const xInput = arr.map((v) => Float64Array.from([v * sc.scale + sc.min]));
  const inv = (vec) => Array.from(vec, (v) => Number(((v - sc.min) / sc.scale).toFixed(2)));

  const pointScaled = runTrunk(xInput, bundle.point.trunk);
  const pointPred = inv(pointScaled);

  const qTrunkOut = runTrunk(xInput, bundle.quantile.trunk);
  const q10Pred = inv(runLayer(qTrunkOut, bundle.quantile.heads.q10));
  const q50Pred = inv(runLayer(qTrunkOut, bundle.quantile.heads.q50));
  const q90Pred = inv(runLayer(qTrunkOut, bundle.quantile.heads.q90));

  const elapsedMs = Math.round(performance.now() - t0);

  let histLabels, predLabels;
  if (lastDateIso && !Number.isNaN(Date.parse(lastDateIso))) {
    const baseMs = Date.parse(lastDateIso);
    const fmt = (ms) => {
      const d = new Date(ms + 3 * 3600 * 1000);
      const dd = String(d.getUTCDate()).padStart(2, "0");
      const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
      const hh = String(d.getUTCHours()).padStart(2, "0");
      return `${dd}.${mm} ${hh}:00`;
    };
    histLabels = Array.from({ length: 24 }, (_, i) => fmt(baseMs - (23 - i) * 3600 * 1000));
    predLabels = Array.from({ length: 24 }, (_, i) => fmt(baseMs + (i + 1) * 3600 * 1000));
  } else {
    histLabels = Array.from({ length: 24 }, (_, i) => `-${24 - i}s`);
    predLabels = Array.from({ length: 24 }, (_, i) => `+${i + 1}s`);
  }

  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    savedAt: formatNowTR(),
    modeTag,
    unit: bundle.unit,
    source: sourceText,
    elapsedMs,
    zeroCount,
    warnings,
    histLabels,
    histValues: arr.slice(-24).map((v) => Number(v.toFixed(2))),
    predLabels,
    point: pointPred,
    q10: q10Pred,
    q50: q50Pred,
    q90: q90Pred,
  };
}

// ---------------------------------------------------------
// 3. SONUÇLARI EKRANA ÇİZME (PLOTLY + KPI + TABLO)
// ---------------------------------------------------------
function formatTickLabel(lbl) {
  const parts = lbl.split(" ");
  if (parts.length === 2) {
    return `<b>${parts[1]}</b><br><span style="color:#64748b;font-size:10px">${parts[0]}</span>`;
  }
  return `<b>${lbl}</b>`;
}

function drawChart(res) {
  const isMobile = window.innerWidth < 640;
  const allLabels = [...res.histLabels, ...res.predLabels];
  const lastHistX = res.histLabels[res.histLabels.length - 1];
  const lastHistY = res.histValues[res.histValues.length - 1];

  // Düzenli, çakışmayan, yatay (0 derece) etiket aralıkları
  const tickIndices = isMobile
    ? [0, 12, 23, 35, 47]
    : [0, 6, 12, 18, 23, 29, 35, 41, 47];
  const tickVals = tickIndices.map((i) => allLabels[i]);
  const tickText = tickVals.map(formatTickLabel);

  const traces = [
    {
      x: res.histLabels,
      y: res.histValues,
      mode: "lines+markers",
      name: "Son 24 Saat (Gerçekleşen)",
      line: { color: "#1d4ed8", width: 2.3 },
      marker: { size: isMobile ? 3 : 4 },
    },
    {
      x: res.predLabels,
      y: res.q90,
      mode: "lines",
      line: { width: 0 },
      name: "Üst Sınır (q90)",
      showlegend: false,
      hoverinfo: "skip",
    },
    {
      x: res.predLabels,
      y: res.q10,
      mode: "lines",
      fill: "tonexty",
      fillcolor: "rgba(245, 158, 11, 0.25)",
      line: { width: 0 },
      name: "%80 Güven Koridoru (q10 - q90)",
      hoverinfo: "skip",
    },
    {
      x: [lastHistX, ...res.predLabels],
      y: [lastHistY, ...res.point],
      mode: "lines+markers",
      name: "Noktasal Tahmin",
      line: { color: "#dc2626", width: 2.4, dash: "dash" },
      marker: { size: isMobile ? 3 : 5 },
    },
    {
      x: res.predLabels,
      y: res.q50,
      mode: "lines",
      name: "Medyan (q50)",
      line: { color: "#7c3aed", width: 1.8, dash: "dot" },
    },
  ];

  Plotly.newPlot(
    "chart",
    traces,
    {
      margin: {
        t: 32,
        r: isMobile ? 12 : 20,
        b: isMobile ? 86 : 78,
        l: isMobile ? 48 : 66,
      },
      hovermode: isMobile ? "closest" : "x unified",
      legend: {
        orientation: "h",
        x: 0.5,
        xanchor: "center",
        y: isMobile ? -0.34 : -0.26,
        font: { size: isMobile ? 10 : 12 },
      },
      xaxis: {
        type: "category",
        categoryorder: "array",
        categoryarray: allLabels,
        tickmode: "array",
        tickvals: tickVals,
        ticktext: tickText,
        tickangle: 0,
        tickfont: { size: isMobile ? 10 : 11, color: "#1e293b" },
        gridcolor: "#eef2f6",
      },
      yaxis: {
        title: isMobile ? "" : `Tüketim (${res.unit})`,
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
          x: 0.24,
          y: 1.07,
          text: "← Gerçekleşen (Son 24s)",
          showarrow: false,
          font: { size: isMobile ? 10 : 12, color: "#1d4ed8" },
        },
        {
          xref: "paper",
          yref: "paper",
          x: 0.76,
          y: 1.07,
          text: "Tahmin (Gelecek 24s) →",
          showarrow: false,
          font: { size: isMobile ? 10 : 12, color: "#dc2626" },
        },
      ],
      paper_bgcolor: "#ffffff",
      plot_bgcolor: "#ffffff",
    },
    { responsive: true, displayModeBar: false }
  );
}

function renderResult(res, saveToHistory = true) {
  LAST_RESULT = res;
  if (saveToHistory) addToHistory(res);

  document.getElementById("results-card").classList.remove("hidden");
  document.getElementById("res-title").textContent = `EPİAŞ — 24 Saatlik Yük Tahmini (${res.unit})`;
  document.getElementById("res-source").textContent = `Kaynak: ${res.source} · ${res.savedAt || ""}`;

  const warnBox = document.getElementById("warn-box");
  if (res.warnings.length > 0) {
    warnBox.className = "alert warn";
    warnBox.innerHTML = res.warnings.map((w) => `• ${w}`).join("<br>");
  } else {
    warnBox.className = "alert";
    warnBox.innerHTML = "";
  }

  const maxVal = Math.max(...res.point);
  const minVal = Math.min(...res.point);
  const meanVal = res.point.reduce((a, b) => a + b, 0) / res.point.length;
  const meanWidth = res.q90.reduce((acc, v, i) => acc + (v - res.q10[i]), 0) / res.q90.length;

  const fmtNum = (n) => n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  document.getElementById("kpi-peak").textContent = `${fmtNum(maxVal)} ${res.unit}`;
  document.getElementById("kpi-peak-hr").textContent = `Saat: ${res.predLabels[res.point.indexOf(maxVal)]}`;
  document.getElementById("kpi-min").textContent = `${fmtNum(minVal)} ${res.unit}`;
  document.getElementById("kpi-min-hr").textContent = `Saat: ${res.predLabels[res.point.indexOf(minVal)]}`;
  document.getElementById("kpi-mean").textContent = `${fmtNum(meanVal)} ${res.unit}`;
  document.getElementById("kpi-band").textContent = `Ort. %80 Bant: ±${fmtNum(meanWidth / 2)} ${res.unit}`;
  document.getElementById("kpi-zero").textContent = res.zeroCount === 0 ? "Temiz (0)" : `${res.zeroCount} Anomali`;
  document.getElementById("kpi-time").textContent = `Hesaplama: ${res.elapsedMs} ms`;

  drawChart(res);

  const tbody = document.getElementById("res-tbody");
  tbody.innerHTML = res.predLabels
    .map(
      (lbl, i) => `
      <tr>
        <td>${lbl}</td>
        <td><strong>${fmtNum(res.point[i])}</strong></td>
        <td>${fmtNum(res.q10[i])}</td>
        <td>${fmtNum(res.q50[i])}</td>
        <td>${fmtNum(res.q90[i])}</td>
      </tr>`
    )
    .join("");

  document.getElementById("results-card").scrollIntoView({ behavior: "smooth" });
}

window.addEventListener("resize", () => {
  if (LAST_RESULT) drawChart(LAST_RESULT);
});

// ---------------------------------------------------------
// 4. DOSYA OKUMA (CSV / EXCEL) YARDIMCILARI
// ---------------------------------------------------------
function parseTurkishNumber(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : NaN;
  if (val === null || val === undefined) return NaN;
  let s = String(val).trim();
  if (!s) return NaN;
  if (/^-?\d{1,3}(\.\d{3})*(,\d+)?$/.test(s)) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d+,\d+$/.test(s)) {
    s = s.replace(",", ".");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

async function parseUploadedFile(file) {
  const name = file.name.toLowerCase();
  let rows = [];

  if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true });
  } else {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw new Error("Dosyada yeterli satır bulunamadı.");
    const first = lines[0];
    const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ";" : ",";
    rows = lines.map((line) =>
      line.split(sep).map((cell) => cell.replace(/^"|"$/g, "").trim())
    );
  }

  if (rows.length < 168) {
    throw new Error(`Dosyada en az 168 saatlik veri olmalıdır (Okunan satır: ${rows.length}).`);
  }

  const header = rows[0].map((c) => String(c || "").toLowerCase());
  const dataRows = header.some((h) => Number.isNaN(parseTurkishNumber(h))) ? rows.slice(1) : rows;
  const colCount = Math.max(...dataRows.slice(0, 20).map((r) => r.length));

  const keywords = ["tüketim", "tuketim", "consumption", "aktif", "güç", "guc", "load", "mw", "yuk", "yük"];
  let targetCol = header.findIndex((h) => keywords.some((k) => h.includes(k)));

  const extractCol = (ci) => dataRows.map((r) => parseTurkishNumber(r[ci]));

  let series = null;
  if (targetCol >= 0) {
    const cand = extractCol(targetCol);
    if (cand.filter((v) => !Number.isNaN(v)).length >= 168) series = cand;
  }

  if (!series) {
    for (let ci = colCount - 1; ci >= 0; ci--) {
      const cand = extractCol(ci);
      if (cand.filter((v) => !Number.isNaN(v)).length >= 168) {
        series = cand;
        break;
      }
    }
  }

  if (!series || series.length < 168) {
    throw new Error("Dosyada en az 168 saatlik geçerli sayısal yük sütunu bulunamadı.");
  }

  return series.slice(-168);
}

// ---------------------------------------------------------
// 5. OLAY DİNLEYİCİLERİ VE ARAYÜZ BAĞLANTILARI
// ---------------------------------------------------------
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

function makeDemoSeries(baseMs = Date.now()) {
  const out = [];
  for (let t = 0; t < 168; t++) {
    const ms = baseMs - (167 - t) * 3600 * 1000;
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

// Geçmişi Temizle
document.getElementById("btn-clear-history").addEventListener("click", () => {
  HISTORY = [];
  ACTIVE_HISTORY_ID = null;
  saveHistory();
  renderHistory();
});

// EPİAŞ Canlı Butonu
document.getElementById("btn-epias").addEventListener("click", async () => {
  showError("");
  const username = document.getElementById("epias-user").value.trim();
  const password = document.getElementById("epias-pass").value;
  const endDate = document.getElementById("epias-date").value;

  if (!username || !password) {
    showError("Lütfen EPİAŞ kullanıcı adı ve şifrenizi girin.");
    return;
  }

  const btn = document.getElementById("btn-epias");
  btn.disabled = true;
  btn.textContent = "EPİAŞ'tan veri çekiliyor ve hesaplanıyor...";

  try {
    const resp = await fetch("/.netlify/functions/epias", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, endDate }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || "EPİAŞ verisi alınamadı.");

    const label = endDate
      ? `EPİAŞ Canlı API (${endDate})`
      : "EPİAŞ Şeffaflık Platformu (Canlı API)";
    const result = predictAll(data.values, label, "Canlı API", data.lastDate);
    renderResult(result, true);
  } catch (err) {
    showError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "EPİAŞ'tan Son 168 Saati Çek ve 24 Saat Tahmin Et";
  }
});

// CSV / Excel Butonu
document.getElementById("btn-csv").addEventListener("click", async () => {
  showError("");
  const file = document.getElementById("csv-file").files[0];
  if (!file) {
    showError("Lütfen önce bir .csv veya .xlsx dosyası seçin.");
    return;
  }

  try {
    const values168 = await parseUploadedFile(file);
    const result = predictAll(values168, `Dosya: ${file.name}`, "CSV/Excel");
    renderResult(result, true);
  } catch (err) {
    showError(err.message);
  }
});

// Demo ve Örnek İndirme Butonları
document.getElementById("btn-demo-epias").addEventListener("click", () => {
  showError("");
  try {
    const nowMs = Date.now();
    const result = predictAll(
      makeDemoSeries(nowMs),
      "Hızlı Demo (Temsili EPİAŞ Profili)",
      "Demo",
      new Date(nowMs).toISOString()
    );
    renderResult(result, true);
  } catch (err) {
    showError(err.message);
  }
});

document.getElementById("btn-sample-epias").addEventListener("click", () => {
  const values = makeDemoSeries();
  const lines = ["Saat_Indeks,Tuketim_MWh"];
  values.forEach((v, idx) => lines.push(`${idx + 1},${v}`));
  triggerDownload(lines.join("\n"), "ornek_epias_168saat.csv");
});

document.getElementById("btn-download-csv").addEventListener("click", () => {
  if (!LAST_RESULT) return;
  const r = LAST_RESULT;
  const lines = [`Saat,Noktasal_${r.unit},Alt_q10_${r.unit},Medyan_q50_${r.unit},Ust_q90_${r.unit}`];
  r.predLabels.forEach((lbl, i) => {
    lines.push(`${lbl},${r.point[i]},${r.q10[i]},${r.q50[i]},${r.q90[i]}`);
  });
  triggerDownload(lines.join("\n"), "epias_tahmin_sonuclari.csv");
});

initModels();