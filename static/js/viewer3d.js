/**
 * viewer3d.js — Three.js 3D Scene Manager
 * =========================================
 * Renders the armrest assembly (armrest + console + rear bracket)
 * with stress colour mapping and headform trajectory visualisation.
 *
 * Coordinate system:
 *   X → lateral (width)
 *   Y → height (up)
 *   Z → fore-aft (length)
 *
 * Components are positioned relative to each other realistically.
 */

/* ─── Scene globals ─────────────────────────────────────────────────── */
let renderer, scene, camera, controls;
let meshArmrest, meshConsole, meshBracket;
let headformSphere, headformArrow;
let impactMarker;
let stressMode = false;
let currentStressData = null;  // {armrest, console, bracket} grid arrays
let animationId;

// Colour scale: blue → cyan → green → yellow → red
const STRESS_COLOURS = [
  new THREE.Color(0x0000ff),
  new THREE.Color(0x0088ff),
  new THREE.Color(0x00ffff),
  new THREE.Color(0x00ff88),
  new THREE.Color(0x00ff00),
  new THREE.Color(0xaaff00),
  new THREE.Color(0xffff00),
  new THREE.Color(0xff8800),
  new THREE.Color(0xff0000),
];

/* ─── Initialise ────────────────────────────────────────────────────── */
function initViewer() {
  const container = document.getElementById('viewport');
  const W = container.clientWidth;
  const H = container.clientHeight;

  // Renderer
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(W, H);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputEncoding = THREE.sRGBEncoding;
  container.appendChild(renderer.domElement);

  // Scene
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x080a12);
  scene.fog = new THREE.Fog(0x080a12, 8, 30);

  // Camera
  camera = new THREE.PerspectiveCamera(45, W / H, 0.01, 100);
  camera.position.set(0.6, 0.5, 0.9);
  camera.lookAt(0, 0, 0);

  // Controls
  controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.2;
  controls.maxDistance = 5;
  controls.target.set(0, 0, 0);

  // Lights
  _setupLights();

  // Ground grid
  const gridHelper = new THREE.GridHelper(2, 20, 0x1a1d27, 0x1a1d27);
  gridHelper.position.y = -0.22;
  scene.add(gridHelper);

  // Build assembly
  _buildAssembly();

  // Start render loop
  _animate();

  // Resize
  window.addEventListener('resize', _onResize);
}

function _setupLights() {
  // Ambient
  scene.add(new THREE.AmbientLight(0xffffff, 0.4));

  // Key light (front-top)
  const key = new THREE.DirectionalLight(0xffffff, 0.8);
  key.position.set(1, 2, 1.5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 0.1;
  key.shadow.camera.far = 10;
  scene.add(key);

  // Fill light
  const fill = new THREE.DirectionalLight(0x8888ff, 0.3);
  fill.position.set(-1, 0.5, -0.5);
  scene.add(fill);

  // Rim light
  const rim = new THREE.DirectionalLight(0x3b82f6, 0.2);
  rim.position.set(0, -1, -1);
  scene.add(rim);
}

/* ─── Assembly geometry ─────────────────────────────────────────────── */
function _buildAssembly(dims) {
  // Remove existing
  [meshArmrest, meshConsole, meshBracket, headformSphere, headformArrow, impactMarker]
    .forEach(m => m && scene.remove(m));

  const d = dims || {
    arm: { L: 0.40, W: 0.15, H: 0.06 },
    con: { L: 0.30, W: 0.14, H: 0.20 },
    brk: { L: 0.15, W: 0.10, H: 0.005 },
  };

  // ── ARMREST ──────────────────────────────────────────────────────────
  const armGeo = _makeFancyBox(d.arm.L, d.arm.H, d.arm.W, 0.008);
  const armMat = new THREE.MeshStandardMaterial({
    color: 0x2a2440,
    roughness: 0.6,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  meshArmrest = new THREE.Mesh(armGeo, armMat);
  meshArmrest.position.set(0, d.con.H / 2 + d.arm.H / 2 + 0.01, 0);
  meshArmrest.castShadow = true;
  meshArmrest.receiveShadow = true;
  meshArmrest.name = 'armrest';
  scene.add(meshArmrest);

  // ── CONSOLE ──────────────────────────────────────────────────────────
  const conGeo = _makeHollowBox(d.con.L, d.con.H, d.con.W, 0.004);
  const conMat = new THREE.MeshStandardMaterial({
    color: 0x1c1f2e,
    roughness: 0.7,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  meshConsole = new THREE.Mesh(conGeo, conMat);
  meshConsole.position.set(0, 0, 0);
  meshConsole.castShadow = true;
  meshConsole.receiveShadow = true;
  meshConsole.name = 'console';
  scene.add(meshConsole);

  // ── REAR BRACKET ─────────────────────────────────────────────────────
  const brkGeo = _makeBracketGeometry(d.brk.L, d.brk.H || 0.005, d.brk.W);
  const brkMat = new THREE.MeshStandardMaterial({
    color: 0x4a5568,
    roughness: 0.4,
    metalness: 0.8,
    side: THREE.DoubleSide,
  });
  meshBracket = new THREE.Mesh(brkGeo, brkMat);
  meshBracket.position.set(0, -d.con.H / 2 - 0.01, -d.con.L * 0.35);
  meshBracket.castShadow = true;
  meshBracket.receiveShadow = true;
  meshBracket.name = 'bracket';
  scene.add(meshBracket);

  // Bolt holes visual (bracket decoration)
  _addBoltHoles(meshBracket.position, d.brk);

  // ── HEADFORM ─────────────────────────────────────────────────────────
  _buildHeadform();

  // Store dims for later
  viewer3dDims = d;
}

let viewer3dDims = null;

function _makeFancyBox(L, H, W, r) {
  // Rounded box approximation using BoxGeometry with segments
  const geo = new THREE.BoxGeometry(L, H, W, 4, 2, 4);
  // Apply subtle rounding via vertex displacement
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const scale = 1.0 - r / Math.max(L, H, W) * 0.5;
    pos.setXYZ(i, x * scale, y * scale, z * scale);
  }
  geo.computeVertexNormals();
  return geo;
}

function _makeHollowBox(L, H, W, t) {
  // Create hollow box geometry by combining face panels
  const group = new THREE.BufferGeometry();
  const panels = [];

  // Front face
  panels.push(_makePlane(W, H, 0, 0, L/2, 0, 0, 0));
  // Back face
  panels.push(_makePlane(W, H, 0, 0, -L/2, 0, Math.PI, 0));
  // Left face
  panels.push(_makePlane(L, H, -W/2, 0, 0, 0, Math.PI/2, 0));
  // Right face
  panels.push(_makePlane(L, H, W/2, 0, 0, 0, -Math.PI/2, 0));
  // Bottom face
  panels.push(_makePlane(L, W, 0, -H/2, 0, Math.PI/2, 0, Math.PI/2));

  return _mergeGeometries(panels);
}

function _makePlane(w, h, tx, ty, tz, rx, ry, rz) {
  const geo = new THREE.PlaneGeometry(w, h, 2, 2);
  const matrix = new THREE.Matrix4();
  matrix.makeRotationFromEuler(new THREE.Euler(rx, ry, rz));
  matrix.setPosition(tx, ty, tz);
  geo.applyMatrix4(matrix);
  return geo;
}

function _mergeGeometries(geos) {
  // Simple merge of buffer geometries
  const merged = new THREE.BufferGeometry();
  const allVerts = [];
  const allNormals = [];

  let offset = 0;
  const indices = [];

  geos.forEach(geo => {
    geo.computeVertexNormals();
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;

    for (let i = 0; i < pos.count; i++) {
      allVerts.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      allNormals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
    }

    if (geo.index) {
      for (let i = 0; i < geo.index.count; i++) {
        indices.push(geo.index.getX(i) + offset);
      }
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices.push(i + offset);
      }
    }
    offset += pos.count;
  });

  merged.setAttribute('position', new THREE.Float32BufferAttribute(allVerts, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(allNormals, 3));
  merged.setIndex(indices);
  merged.computeVertexNormals();
  return merged;
}

function _makeBracketGeometry(L, H, W) {
  // L-bracket shape
  const shape = new THREE.Shape();
  const t = 0.005; // flange thickness

  shape.moveTo(-L/2, -H/2);
  shape.lineTo(L/2, -H/2);
  shape.lineTo(L/2, H/2);
  shape.lineTo(-L/2, H/2);
  shape.closePath();

  const geo = new THREE.BoxGeometry(L, t, W, 3, 1, 3);
  return geo;
}

function _addBoltHoles(basePos, dims) {
  const boltGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.01, 8);
  const boltMat = new THREE.MeshStandardMaterial({
    color: 0x888888, metalness: 0.9, roughness: 0.2
  });

  const positions = [
    [-dims.L * 0.35, 0, -dims.W * 0.35],
    [ dims.L * 0.35, 0, -dims.W * 0.35],
    [-dims.L * 0.35, 0,  dims.W * 0.35],
    [ dims.L * 0.35, 0,  dims.W * 0.35],
  ];

  positions.forEach(([dx, dy, dz]) => {
    const bolt = new THREE.Mesh(boltGeo, boltMat);
    bolt.position.set(
      basePos.x + dx,
      basePos.y + 0.005,
      basePos.z + dz
    );
    scene.add(bolt);
  });
}

/* ─── Headform ──────────────────────────────────────────────────────── */
function _buildHeadform() {
  // Sphere (headform)
  const geo = new THREE.SphereGeometry(0.082, 24, 16);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x3b82f6,
    roughness: 0.3,
    metalness: 0.1,
    transparent: true,
    opacity: 0.75,
    wireframe: false,
  });
  headformSphere = new THREE.Mesh(geo, mat);
  headformSphere.name = 'headform';

  _positionHeadform(0, 0, 0);  // angle=0, posX=0, posY=0
  scene.add(headformSphere);

  // Arrow showing trajectory
  _buildHeadformArrow();
}

function _buildHeadformArrow() {
  if (headformArrow) scene.remove(headformArrow);

  const dir = new THREE.Vector3(0, -1, 0);
  const origin = headformSphere.position.clone().addScaledVector(dir, -0.15);
  const length = 0.12;
  const hex = 0x3b82f6;

  headformArrow = new THREE.ArrowHelper(dir, origin, length, hex, 0.03, 0.02);
  scene.add(headformArrow);
}

function _positionHeadform(angleDeg, posXNorm, posYNorm) {
  if (!meshArmrest || !viewer3dDims) return;

  const d = viewer3dDims;
  const angleRad = THREE.MathUtils.degToRad(angleDeg);
  const armPos = meshArmrest.position;

  // Impact point on armrest top surface
  const ix = posXNorm * d.arm.W / 2;
  const iy = posYNorm * d.arm.L / 2;
  const iz = armPos.y + d.arm.H / 2;

  // Headform position: offset along impact direction
  const R = 0.082; // radius
  const standoff = R + 0.03; // initial standoff from surface

  // Direction: -Y rotated by angle toward Z (toward rear = 2nd row)
  const dx = 0;
  const dy = -Math.cos(angleRad);
  const dz = Math.sin(angleRad);

  if (headformSphere) {
    headformSphere.position.set(
      ix,
      iz - dy * standoff,
      iy - dz * standoff
    );
    _buildHeadformArrow();
  }

  // Update impact marker
  _updateImpactMarker(ix, iz, iy, posXNorm, posYNorm);

  // Update viewport info
  document.getElementById('vp-ix').textContent = posXNorm.toFixed(2);
  document.getElementById('vp-iy').textContent = posYNorm.toFixed(2);
  document.getElementById('vp-impact-info').style.display = 'flex';
}

function _updateImpactMarker(x, y, z, xn, yn) {
  if (impactMarker) scene.remove(impactMarker);

  const geo = new THREE.RingGeometry(0.005, 0.012, 16);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b, side: THREE.DoubleSide
  });
  impactMarker = new THREE.Mesh(geo, mat);
  impactMarker.rotation.x = -Math.PI / 2;
  impactMarker.position.set(x, y + 0.001, z);
  scene.add(impactMarker);
}

/* ─── Stress colour mapping ─────────────────────────────────────────── */
function applyStressMap(stressResults) {
  if (!stressResults) return;
  currentStressData = {};
  stressResults.forEach(r => {
    const key = _componentKey(r.name);
    currentStressData[key] = {
      grid: r.sigma_vm_grid,
      maxMPa: r.sigma_vm_max_MPa,
      sigmaY: r.sigma_y_MPa,
      failed: r.failed,
    };
  });
  if (stressMode) _renderStress();
}

function _componentKey(name) {
  if (name.includes('암레스트') || name.includes('Armrest')) return 'armrest';
  if (name.includes('콘솔') || name.includes('Console')) return 'console';
  return 'bracket';
}

function _stressColour(normValue) {
  // normValue 0..1
  const n = Math.max(0, Math.min(1, normValue));
  const idx = n * (STRESS_COLOURS.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(lo + 1, STRESS_COLOURS.length - 1);
  const t = idx - lo;
  const c = new THREE.Color();
  c.lerpColors(STRESS_COLOURS[lo], STRESS_COLOURS[hi], t);
  return c;
}

function _renderStress() {
  if (!currentStressData) return;

  const meshMap = {
    armrest: meshArmrest,
    console: meshConsole,
    bracket: meshBracket,
  };

  let globalMax = 0;
  Object.values(currentStressData).forEach(d => {
    if (d.maxMPa > globalMax) globalMax = d.maxMPa;
  });

  Object.entries(meshMap).forEach(([key, mesh]) => {
    if (!mesh || !currentStressData[key]) return;
    const data = currentStressData[key];
    const grid = data.grid;
    const nRows = grid.length;
    const nCols = grid[0].length;
    const geo = mesh.geometry;
    const pos = geo.attributes.position;
    const n = pos.count;

    // Create colour attribute if needed
    if (!geo.attributes.color) {
      const colours = new Float32Array(n * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    }

    const colAttr = geo.attributes.color;

    for (let i = 0; i < n; i++) {
      // Map vertex position to grid using UV-like normalisation
      const x = pos.getX(i);
      const z = pos.getZ(i);

      // Normalise to 0..1 based on bounding box
      const bbox = geo.boundingBox || (geo.computeBoundingBox(), geo.boundingBox);
      const u = (x - bbox.min.x) / (bbox.max.x - bbox.min.x + 1e-9);
      const v = (z - bbox.min.z) / (bbox.max.z - bbox.min.z + 1e-9);

      const ri = Math.min(nRows - 1, Math.floor(v * nRows));
      const ci = Math.min(nCols - 1, Math.floor(u * nCols));

      const stressMPa = grid[ri][ci];
      const norm = stressMPa / (globalMax || 1);
      const col = _stressColour(norm);

      colAttr.setXYZ(i, col.r, col.g, col.b);
    }
    colAttr.needsUpdate = true;
    geo.computeBoundingBox();

    // Switch material to vertex colour
    mesh.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.5,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
  });

  // Update legend
  _updateLegend(0, globalMax);
  document.getElementById('color-legend').classList.add('visible');
}

function _resetStressColours() {
  const defaultColours = {
    armrest: 0x2a2440,
    console: 0x1c1f2e,
    bracket: 0x4a5568,
  };
  const metalness = { armrest: 0.0, console: 0.05, bracket: 0.8 };

  [['armrest', meshArmrest], ['console', meshConsole], ['bracket', meshBracket]]
    .forEach(([key, mesh]) => {
      if (!mesh) return;
      mesh.material = new THREE.MeshStandardMaterial({
        color: defaultColours[key],
        roughness: 0.6,
        metalness: metalness[key],
        side: THREE.DoubleSide,
      });
    });

  document.getElementById('color-legend').classList.remove('visible');
}

function _updateLegend(minMPa, maxMPa) {
  document.getElementById('legend-max').textContent = maxMPa.toFixed(1);
  document.getElementById('legend-min').textContent = minMPa.toFixed(1);

  const ticks = document.getElementById('legend-ticks');
  ticks.innerHTML = '';
  for (let i = 4; i >= 0; i--) {
    const val = minMPa + (maxMPa - minMPa) * (i / 4);
    const span = document.createElement('span');
    span.textContent = val.toFixed(0);
    ticks.appendChild(span);
  }
}

/* ─── Public API ────────────────────────────────────────────────────── */
function updateHeadform(angleDeg, posXNorm, posYNorm) {
  _positionHeadform(angleDeg, posXNorm, posYNorm);
}

function updateAssemblyDims(armDims, conDims, brkDims) {
  _buildAssembly({
    arm: armDims,
    con: conDims,
    brk: brkDims,
  });
}

function toggleStressView() {
  stressMode = !stressMode;
  const btn = document.getElementById('stress-toggle');
  if (stressMode) {
    _renderStress();
    btn.classList.add('active');
    btn.textContent = '기본 보기';
  } else {
    _resetStressColours();
    btn.classList.remove('active');
    btn.textContent = '응력 보기';
  }
}

function setView(type) {
  const dist = 1.2;
  document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));

  if (type === 'perspective') {
    camera.position.set(0.6, 0.5, 0.9);
    document.querySelector('.view-btn').classList.add('active');
  } else if (type === 'front') {
    camera.position.set(0, 0, dist);
    document.querySelectorAll('.view-btn')[1].classList.add('active');
  } else if (type === 'top') {
    camera.position.set(0, dist, 0);
    document.querySelectorAll('.view-btn')[2].classList.add('active');
  } else if (type === 'side') {
    camera.position.set(dist, 0, 0);
    document.querySelectorAll('.view-btn')[3].classList.add('active');
  }

  camera.lookAt(controls.target);
  document.getElementById('vp-mode-text').textContent =
    { perspective:'투시', front:'정면', top:'상면', side:'측면' }[type] || type;
}

function resetView() {
  controls.reset();
  camera.position.set(0.6, 0.5, 0.9);
  camera.lookAt(0, 0, 0);
}

/* ─── Impact animation ──────────────────────────────────────────────── */
function animateImpact(timeArr, dispArr, angleDeg, posXNorm, posYNorm) {
  if (!headformSphere || !viewer3dDims) return;

  const d = viewer3dDims;
  const angleRad = THREE.MathUtils.degToRad(angleDeg);
  const armPos = meshArmrest.position;

  const ix = posXNorm * d.arm.W / 2;
  const iz = armPos.y + d.arm.H / 2;
  const iy = posYNorm * d.arm.L / 2;

  const R = 0.082;
  const baseY = iz + R;
  const dy_dir = -Math.cos(angleRad);
  const dz_dir = Math.sin(angleRad);

  let frame = 0;
  const totalFrames = Math.min(timeArr.length, 200);

  function step() {
    if (frame >= totalFrames) {
      // Return to initial position
      headformSphere.position.set(
        ix, baseY - dy_dir * 0.03, iy - dz_dir * 0.03
      );
      _buildHeadformArrow();
      return;
    }

    const disp = dispArr[frame] / 1000; // mm to m
    headformSphere.position.set(
      ix,
      baseY + dy_dir * disp,
      iy + dz_dir * disp
    );
    _buildHeadformArrow();

    frame++;
    setTimeout(step, 8);  // ~30fps playback of ~200ms
  }

  step();
}

/* ─── Render loop ───────────────────────────────────────────────────── */
function _animate() {
  animationId = requestAnimationFrame(_animate);
  controls.update();
  renderer.render(scene, camera);
}

function _onResize() {
  const container = document.getElementById('viewport');
  const W = container.clientWidth;
  const H = container.clientHeight;
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  renderer.setSize(W, H);
}
