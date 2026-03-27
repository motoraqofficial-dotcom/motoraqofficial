/**
 * app.js — Main Application Logic
 * ================================
 * Handles:
 *  - UI controls (tabs, sliders, angle diagram, impact picker)
 *  - STP file upload
 *  - Simulation API calls
 *  - Results display (G-gauge, charts, component cards, stress map)
 */

'use strict';

/* ─── State ─────────────────────────────────────────────────────────── */
const state = {
  impactX: 0.0,
  impactY: 0.0,
  angleDeg: 0,
  massKg: 6.8,
  velocityMs: 6.7,
  materials: [],
  charts: { g: null, force: null },
  lastResults: null,
  isRunning: false,
};

/* ─── Init ──────────────────────────────────────────────────────────── */
window.addEventListener('DOMContentLoaded', async () => {
  initViewer();
  await loadMaterials();
  initImpactCanvas();
  updateAngle();
  updateAssemblyFromInputs();

  // Sync geometry inputs to 3D view on change
  const geoInputs = ['arm-L','arm-W','arm-H','arm-T','con-L','con-W','con-H','con-T','brk-L','brk-W','brk-T'];
  geoInputs.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', updateAssemblyFromInputs);
  });
});

/* ─── Tabs ──────────────────────────────────────────────────────────── */
function switchTab(name) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(el => el.classList.remove('active'));
  document.getElementById('tab-' + name).classList.add('active');
  document.querySelector(`[data-tab="${name}"]`).classList.add('active');
}

/* ─── Sliders ───────────────────────────────────────────────────────── */
function updateSlider(inputId, displayId, suffix) {
  const val = document.getElementById(inputId).value;
  document.getElementById(displayId).textContent = parseFloat(val).toFixed(1) + suffix;
  state.massKg = parseFloat(document.getElementById('hf-mass').value);
  state.velocityMs = parseFloat(document.getElementById('hf-vel').value);
  updateHeadform(state.angleDeg, state.impactX, state.impactY);
}

/* ─── Angle diagram ─────────────────────────────────────────────────── */
function updateAngle() {
  const deg = parseInt(document.getElementById('hf-angle').value);
  state.angleDeg = deg;
  document.getElementById('hf-angle-val').textContent = deg + '°';

  // Update SVG arrow direction
  const rad = deg * Math.PI / 180;
  const cx = 90, cy = 38;  // tip of arrow (armrest surface)
  const arrowLen = 28;
  const ox = cx + Math.sin(rad) * arrowLen;
  const oy = cy - Math.cos(rad) * arrowLen;

  const arrow = document.getElementById('angle-arrow');
  if (arrow) {
    arrow.setAttribute('x1', ox);
    arrow.setAttribute('y1', oy);
    arrow.setAttribute('x2', cx);
    arrow.setAttribute('y2', cy);
  }

  // Draw arc
  const arc = document.getElementById('angle-arc');
  const arcLabel = document.getElementById('angle-arc-label');
  if (arc && deg > 3) {
    const r = 20;
    const endX = cx + Math.sin(rad) * r;
    const endY = cy - Math.cos(rad) * r;
    const largeArc = deg > 180 ? 1 : 0;
    arc.setAttribute('d',
      `M ${cx},${cy - r} A ${r},${r} 0 ${largeArc},1 ${endX},${endY}`
    );
    const midRad = rad / 2;
    arcLabel.setAttribute('x', cx + Math.sin(midRad) * (r + 8));
    arcLabel.setAttribute('y', cy - Math.cos(midRad) * (r + 8));
    arcLabel.textContent = deg + '°';
  } else if (arc) {
    arc.setAttribute('d', '');
    if (arcLabel) arcLabel.textContent = '';
  }

  updateHeadform(deg, state.impactX, state.impactY);
}

/* ─── Impact position canvas ────────────────────────────────────────── */
function initImpactCanvas() {
  const canvas = document.getElementById('impact-canvas');
  if (!canvas) return;

  drawImpactCanvas(0, 0);

  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const cx = (e.clientX - rect.left) * scaleX;
    const cy = (e.clientY - rect.top) * scaleY;

    // Normalise to -1..1
    const nx = (cx / canvas.width) * 2 - 1;
    const ny = -((cy / canvas.height) * 2 - 1);  // flip Y

    state.impactX = Math.max(-1, Math.min(1, nx));
    state.impactY = Math.max(-1, Math.min(1, ny));

    drawImpactCanvas(state.impactX, state.impactY);
    document.getElementById('impact-pos-display').textContent =
      `위치: (${state.impactX.toFixed(2)}, ${state.impactY.toFixed(2)})`;

    updateHeadform(state.angleDeg, state.impactX, state.impactY);
  });
}

function drawImpactCanvas(nx, ny) {
  const canvas = document.getElementById('impact-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  ctx.clearRect(0, 0, W, H);

  // Armrest top surface background
  const grad = ctx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#2a2440');
  grad.addColorStop(1, '#1c1f2e');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(4, 4, W - 8, H - 8, 6);
  ctx.fill();

  // Grid
  ctx.strokeStyle = '#2d3452';
  ctx.lineWidth = 0.5;
  for (let i = 1; i < 4; i++) {
    const x = 4 + (W - 8) * i / 4;
    ctx.beginPath(); ctx.moveTo(x, 4); ctx.lineTo(x, H - 4); ctx.stroke();
  }
  for (let i = 1; i < 3; i++) {
    const y = 4 + (H - 8) * i / 3;
    ctx.beginPath(); ctx.moveTo(4, y); ctx.lineTo(W - 4, y); ctx.stroke();
  }

  // Center crosshair
  ctx.strokeStyle = '#3b82f640';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(W/2, 4); ctx.lineTo(W/2, H - 4); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(4, H/2); ctx.lineTo(W - 4, H/2); ctx.stroke();
  ctx.setLineDash([]);

  // Border
  ctx.strokeStyle = '#3b82f6';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(4, 4, W - 8, H - 8, 6);
  ctx.stroke();

  // Impact marker
  const px = 4 + (nx + 1) / 2 * (W - 8);
  const py = 4 + (1 - (ny + 1) / 2) * (H - 8);

  // Ripple
  ctx.beginPath();
  ctx.arc(px, py, 14, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(245,158,11,0.1)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(px, py, 9, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(245,158,11,0.2)';
  ctx.fill();

  // Centre dot
  ctx.beginPath();
  ctx.arc(px, py, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#f59e0b';
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Coordinates
  ctx.fillStyle = '#f59e0b';
  ctx.font = '10px Inter, monospace';
  ctx.fillText(`(${nx.toFixed(2)}, ${ny.toFixed(2)})`, px + 8, py - 8);
}

/* ─── Materials ─────────────────────────────────────────────────────── */
async function loadMaterials() {
  try {
    const res = await fetch('/api/materials');
    const data = await res.json();
    state.materials = data.materials;
    _populateMaterialSelects(data.materials);
  } catch (e) {
    showNotification('재질 데이터 로드 실패: ' + e.message, 'error');
  }
}

function _populateMaterialSelects(materials) {
  const selects = {
    'mat-armrest': 'PP+GF20',
    'mat-console': 'PP+GF30',
    'mat-bracket': 'STEEL_DC04',
  };

  Object.entries(selects).forEach(([id, defaultVal]) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.innerHTML = '';
    materials.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.name;
      if (m.id === defaultVal) opt.selected = true;
      sel.appendChild(opt);
    });
  });
}

/* ─── STP Upload ────────────────────────────────────────────────────── */
function triggerFileInput(id) {
  document.getElementById(id).click();
}

function handleDragOver(e, dropId) {
  e.preventDefault();
  document.getElementById(dropId).classList.add('dragover');
}

function handleDragLeave(e, dropId) {
  document.getElementById(dropId).classList.remove('dragover');
}

function handleDrop(e, part) {
  e.preventDefault();
  document.getElementById('drop-' + part).classList.remove('dragover');
  const file = e.dataTransfer.files[0];
  if (file) _doUploadSTP(file, part);
}

function uploadSTP(input, part) {
  const file = input.files[0];
  if (file) _doUploadSTP(file, part);
}

async function _doUploadSTP(file, part) {
  const statusEl = document.getElementById('status-' + part);
  statusEl.innerHTML = '<span class="spinner" style="width:14px;height:14px;border-width:2px;margin:0"></span> 업로드 중...';
  statusEl.className = 'upload-status';

  const formData = new FormData();
  formData.append('file', file);

  try {
    const res = await fetch(`/api/upload-stp/${part}`, { method: 'POST', body: formData });
    const data = await res.json();

    if (data.status === 'ok' && data.mesh) {
      statusEl.innerHTML = `✓ ${file.name} (STP 파싱 완료)`;
      statusEl.className = 'upload-status ok';

      // Update 3D geometry if mesh data available
      const dims = data.mesh.dimensions;
      if (dims) _updateGeometryInputs(part, dims);

      showNotification(`${part} STP 파일이 성공적으로 파싱되었습니다.`, 'success');
    } else {
      statusEl.innerHTML = `✓ ${file.name} (업로드 완료 — 기본 파라메트릭 모델 사용)`;
      statusEl.className = 'upload-status ok';
      if (data.message) showNotification(data.message, 'info');
    }
  } catch (e) {
    statusEl.innerHTML = `✗ 업로드 실패: ${e.message}`;
    statusEl.className = 'upload-status err';
  }
}

function _updateGeometryInputs(part, dims) {
  const prefix = { armrest: 'arm', console: 'con', bracket: 'brk' }[part];
  if (!prefix) return;
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = Math.round(val);
  };
  set(`${prefix}-L`, dims.length);
  set(`${prefix}-W`, dims.width);
  set(`${prefix}-H`, dims.height);
  updateAssemblyFromInputs();
}

/* ─── Geometry sync to 3D ───────────────────────────────────────────── */
function updateAssemblyFromInputs() {
  const g = (id) => parseFloat(document.getElementById(id).value) / 1000;
  updateAssemblyDims(
    { L: g('arm-L'), W: g('arm-W'), H: g('arm-H') },
    { L: g('con-L'), W: g('con-W'), H: g('con-H') },
    { L: g('brk-L'), W: g('brk-W'), H: g('brk-T') * 2 },
  );
  updateHeadform(state.angleDeg, state.impactX, state.impactY);
}

/* ─── Simulation ────────────────────────────────────────────────────── */
async function runSimulation() {
  if (state.isRunning) return;
  state.isRunning = true;

  const btn = document.getElementById('run-btn');
  btn.disabled = true;
  btn.textContent = '⟳ 시뮬레이션 실행 중...';

  // Switch to results tab
  switchTab('results');

  // Show loading
  document.getElementById('results-loading').style.display = 'block';
  document.getElementById('verdict-banner').style.display = 'none';
  document.getElementById('g-gauge-wrap').style.display = 'none';
  document.getElementById('metrics-grid').style.display = 'none';
  document.getElementById('chart-wrap-g').style.display = 'none';
  document.getElementById('comp-results-wrap').style.display = 'none';
  document.getElementById('chart-wrap-force').style.display = 'none';

  const body = _buildSimRequest();

  try {
    const res = await fetch('/api/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.detail || '서버 오류');
    }

    const data = await res.json();
    state.lastResults = data;
    _displayResults(data);

    // Apply stress to 3D model
    applyStressMap(data.stress);
    document.getElementById('stress-toggle').style.display = 'inline-block';

    // Auto-show stress
    stressMode = false;
    toggleStressView();

    // Animate headform impact
    animateImpact(
      data.impact.time_ms,
      data.impact.displacement_mm,
      body.angle_deg,
      body.impact_pos_x,
      body.impact_pos_y,
    );

    showNotification(
      data.summary.overall_pass
        ? `시뮬레이션 완료 — PASS (Peak G: ${data.summary.peak_G.toFixed(1)}G)`
        : `시뮬레이션 완료 — FAIL (Peak G: ${data.summary.peak_G.toFixed(1)}G)`,
      data.summary.overall_pass ? 'success' : 'error'
    );

  } catch (e) {
    showNotification('시뮬레이션 오류: ' + e.message, 'error');
    document.getElementById('verdict-banner').style.display = 'block';
    document.getElementById('verdict-banner').className = 'verdict-banner fail';
    document.getElementById('verdict-banner').textContent = '시뮬레이션 오류: ' + e.message;
  } finally {
    document.getElementById('results-loading').style.display = 'none';
    btn.disabled = false;
    btn.textContent = '▶ 시뮬레이션 실행';
    state.isRunning = false;
  }
}

function _buildSimRequest() {
  const g = (id) => parseFloat(document.getElementById(id).value);
  const mat = (id, def) => document.getElementById(id).value || def;
  return {
    mass_kg: g('hf-mass'),
    velocity_ms: g('hf-vel'),
    angle_deg: g('hf-angle'),
    impact_pos_x: state.impactX,
    impact_pos_y: state.impactY,
    material_armrest: mat('mat-armrest', 'PP+GF20'),
    material_console: mat('mat-console', 'PP+GF30'),
    material_bracket: mat('mat-bracket', 'STEEL_DC04'),
    armrest: {
      length_mm: g('arm-L'), width_mm: g('arm-W'),
      height_mm: g('arm-H'), thickness_mm: g('arm-T'),
    },
    console: {
      length_mm: g('con-L'), width_mm: g('con-W'),
      height_mm: g('con-H'), thickness_mm: g('con-T'),
    },
    bracket: {
      length_mm: g('brk-L'), width_mm: g('brk-W'),
      height_mm: g('brk-T'), thickness_mm: g('brk-T'),
    },
  };
}

/* ─── Results display ───────────────────────────────────────────────── */
function _displayResults(data) {
  const s = data.summary;
  const imp = data.impact;

  // ── Verdict banner ──
  const banner = document.getElementById('verdict-banner');
  banner.style.display = 'block';
  if (s.overall_pass) {
    banner.className = 'verdict-banner pass';
    banner.innerHTML = `PASS ✓<div style="font-size:12px;font-weight:400;margin-top:4px">법규 요건 만족 — Peak G: ${s.peak_G.toFixed(1)}G / HIC₁₅: ${s.HIC15.toFixed(0)}</div>`;
  } else {
    banner.className = 'verdict-banner fail';
    const reasons = [];
    if (!s.pass_G) reasons.push(`Peak G ${s.peak_G.toFixed(1)}G > 64G`);
    if (!s.pass_HIC) reasons.push(`HIC₁₅ ${s.HIC15.toFixed(0)} > 1000`);
    if (!s.structural_pass) reasons.push('구조 파손 발생');
    banner.innerHTML = `FAIL ✗<div style="font-size:12px;font-weight:400;margin-top:4px">${reasons.join(' | ')}</div>`;
  }

  // ── G-value gauge ──
  const gMax = Math.max(s.peak_G * 1.4, 80);
  const limitPct = (64 / gMax) * 100;
  const valuePct = Math.min(100, (s.peak_G / gMax) * 100);

  document.getElementById('g-gauge-wrap').style.display = 'block';
  document.getElementById('peak-g-val').textContent = s.peak_G.toFixed(1);
  document.getElementById('g-bar-max-label').textContent = gMax.toFixed(0) + 'G';

  const gBar = document.getElementById('g-bar');
  gBar.style.width = valuePct + '%';
  gBar.style.background = s.pass_G
    ? 'linear-gradient(to right,#22c55e,#86efac)'
    : 'linear-gradient(to right,#f59e0b,#ef4444)';

  const marker = document.getElementById('g-limit-marker');
  marker.style.left = limitPct + '%';

  // ── Metrics grid ──
  document.getElementById('metrics-grid').style.display = 'grid';

  const hicEl = document.getElementById('hic-val');
  hicEl.textContent = s.HIC15.toFixed(0);
  hicEl.closest('.metric-card').className = 'metric-card ' + (s.pass_HIC ? 'pass' : 'fail');

  document.getElementById('force-val').textContent = (imp.peak_force_N / 1000).toFixed(2);
  document.getElementById('dur-val').textContent = imp.contact_duration_ms.toFixed(1);
  document.getElementById('energy-val').textContent = (
    0.5 * data.headform.mass_kg * data.headform.velocity_ms ** 2
  ).toFixed(1);

  // ── G-value chart ──
  document.getElementById('chart-wrap-g').style.display = 'block';
  _drawGChart(imp.time_ms, imp.G_value, s.G_limit);

  // ── Component result cards ──
  document.getElementById('comp-results-wrap').style.display = 'block';
  _drawComponentCards(data.stress);

  // ── Force chart ──
  document.getElementById('chart-wrap-force').style.display = 'block';
  _drawForceChart(imp.time_ms, imp.force_N);
}

function _drawGChart(timeMs, gVals, limit) {
  const ctx = document.getElementById('chart-g').getContext('2d');
  if (state.charts.g) state.charts.g.destroy();

  // Downsample for performance
  const step = Math.max(1, Math.floor(timeMs.length / 200));
  const tSub = timeMs.filter((_, i) => i % step === 0);
  const gSub = gVals.filter((_, i) => i % step === 0);

  state.charts.g = new Chart(ctx, {
    type: 'line',
    data: {
      labels: tSub.map(t => t.toFixed(2)),
      datasets: [
        {
          label: 'G-value',
          data: gSub,
          borderColor: '#3b82f6',
          backgroundColor: 'rgba(59,130,246,0.1)',
          borderWidth: 1.5,
          pointRadius: 0,
          fill: true,
          tension: 0.3,
        },
        {
          label: `한계 (${limit}G)`,
          data: tSub.map(() => limit),
          borderColor: '#ef4444',
          borderWidth: 1,
          borderDash: [5, 3],
          pointRadius: 0,
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      animation: { duration: 400 },
      plugins: {
        legend: {
          labels: { color: '#94a3b8', font: { size: 10 }, boxWidth: 12 }
        },
      },
      scales: {
        x: {
          ticks: { color: '#94a3b8', font: { size: 9 }, maxTicksLimit: 8 },
          grid: { color: '#2d3452' },
          title: { display: true, text: 'Time (ms)', color: '#94a3b8', font: { size: 9 } },
        },
        y: {
          ticks: { color: '#94a3b8', font: { size: 9 } },
          grid: { color: '#2d3452' },
          title: { display: true, text: 'G', color: '#94a3b8', font: { size: 9 } },
        },
      },
    },
  });
}

function _drawForceChart(timeMs, forceN) {
  const ctx = document.getElementById('chart-force').getContext('2d');
  if (state.charts.force) state.charts.force.destroy();

  const step = Math.max(1, Math.floor(timeMs.length / 200));
  const tSub = timeMs.filter((_, i) => i % step === 0);
  const fSub = forceN.filter((_, i) => i % step === 0).map(f => f / 1000);

  state.charts.force = new Chart(ctx, {
    type: 'line',
    data: {
      labels: tSub.map(t => t.toFixed(2)),
      datasets: [{
        label: '충격력 (kN)',
        data: fSub,
        borderColor: '#f59e0b',
        backgroundColor: 'rgba(245,158,11,0.08)',
        borderWidth: 1.5,
        pointRadius: 0,
        fill: true,
        tension: 0.3,
      }],
    },
    options: {
      responsive: true,
      animation: { duration: 400 },
      plugins: {
        legend: { labels: { color: '#94a3b8', font: { size: 10 }, boxWidth: 12 } },
      },
      scales: {
        x: {
          ticks: { color: '#94a3b8', font: { size: 9 }, maxTicksLimit: 8 },
          grid: { color: '#2d3452' },
          title: { display: true, text: 'Time (ms)', color: '#94a3b8', font: { size: 9 } },
        },
        y: {
          ticks: { color: '#94a3b8', font: { size: 9 } },
          grid: { color: '#2d3452' },
          title: { display: true, text: 'kN', color: '#94a3b8', font: { size: 9 } },
        },
      },
    },
  });
}

function _drawComponentCards(stressResults) {
  const wrap = document.getElementById('comp-cards');
  wrap.innerHTML = '';

  stressResults.forEach((r, idx) => {
    const sf = r.safety_factor;
    let status, badgeClass;
    if (r.failed) { status = '파손'; badgeClass = 'fail'; }
    else if (sf < 1.5) { status = '주의'; badgeClass = 'warn'; }
    else { status = '안전'; badgeClass = 'pass'; }

    const maxMPa = r.sigma_vm_max_MPa.toFixed(1);
    const yieldMPa = r.sigma_y_MPa.toFixed(0);
    const sfStr = sf >= 999 ? '∞' : sf.toFixed(2);
    const sfColor = r.failed ? 'red' : (sf < 1.5 ? 'orange' : 'green');

    const card = document.createElement('div');
    card.className = `comp-card ${badgeClass}`;
    card.innerHTML = `
      <div class="comp-card-header">
        <div class="comp-name">${r.name}</div>
        <div class="comp-badge ${badgeClass}">${status}</div>
      </div>
      <div class="comp-stats">
        <div>
          <div style="color:var(--text-muted);font-size:10px">최대 응력</div>
          <div class="comp-stat-val ${r.failed ? 'red' : ''}">${maxMPa} MPa</div>
        </div>
        <div>
          <div style="color:var(--text-muted);font-size:10px">항복 강도</div>
          <div class="comp-stat-val">${yieldMPa} MPa</div>
        </div>
        <div>
          <div style="color:var(--text-muted);font-size:10px">안전계수</div>
          <div class="comp-stat-val ${sfColor}">${sfStr}</div>
        </div>
      </div>
      <canvas class="stress-heatmap-mini" id="heatmap-${idx}" width="320" height="60"
              onclick="focusComponent('${r.name}')"></canvas>
      <div class="comp-description">${r.description}</div>
    `;
    wrap.appendChild(card);

    // Draw mini stress heatmap
    requestAnimationFrame(() => _drawMiniHeatmap(`heatmap-${idx}`, r.sigma_vm_grid, r.sigma_vm_max_MPa));
  });
}

function _drawMiniHeatmap(canvasId, grid, maxMPa) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const nRows = grid.length, nCols = grid[0].length;

  const cellW = W / nCols;
  const cellH = H / nRows;

  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const norm = Math.max(0, Math.min(1, grid[r][c] / (maxMPa || 1)));
      ctx.fillStyle = _normToHeatColour(norm);
      ctx.fillRect(c * cellW, r * cellH, cellW + 1, cellH + 1);
    }
  }

  // Border
  ctx.strokeStyle = '#2d3452';
  ctx.lineWidth = 1;
  ctx.strokeRect(0, 0, W, H);
}

function _normToHeatColour(t) {
  // blue → green → yellow → red gradient
  t = Math.max(0, Math.min(1, t));
  let r, g, b;
  if (t < 0.25) {
    r = 0; g = Math.round(t * 4 * 255); b = 255;
  } else if (t < 0.5) {
    r = 0; g = 255; b = Math.round((1 - (t - 0.25) * 4) * 255);
  } else if (t < 0.75) {
    r = Math.round((t - 0.5) * 4 * 255); g = 255; b = 0;
  } else {
    r = 255; g = Math.round((1 - (t - 0.75) * 4) * 255); b = 0;
  }
  return `rgb(${r},${g},${b})`;
}

function focusComponent(name) {
  // Click on heatmap focuses camera on that component
  if (name.includes('암레스트')) setView('top');
  else if (name.includes('콘솔')) setView('side');
  else setView('front');
}

/* ─── Notifications ─────────────────────────────────────────────────── */
function showNotification(msg, type = 'info') {
  const el = document.getElementById('notification');
  el.textContent = msg;
  el.className = `notification ${type} show`;
  setTimeout(() => el.classList.remove('show'), 4000);
}
