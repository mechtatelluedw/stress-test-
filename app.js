// app.js — Максимально насыщенный визуалами, но с предохранителями.
// Эффекты: GPU-партиклы (GPGPU), bloom (multi-pass), volumetric light shafts,
// chromatic aberration, film grain, усиленные всплески объектов, dynamic shadows.
// Сохраняются предохранители: авто-стоп при низком FPS, скрытии вкладки, низком заряде, max runtime.

const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const emergencyBtn = document.getElementById('emergencyBtn');
const shapeSelect = document.getElementById('shapeSelect');
const workSelect = document.getElementById('workSelect');
const countInput = document.getElementById('countInput');
const aggCheckbox = document.getElementById('aggMode');
const maxTimeInput = document.getElementById('maxTime');
const fpsDisplay = document.getElementById('fpsDisplay');
const estTempEl = document.getElementById('estTemp');

const container = document.getElementById('canvasContainer');

// Renderer, scene, camera
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(3.0, window.devicePixelRatio || 1));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x03040a);

const camera = new THREE.PerspectiveCamera(60, container.clientWidth / container.clientHeight, 0.1, 10000);
camera.position.set(0, 150, 900);
camera.lookAt(0, 0, 0);

window.addEventListener('resize', onResize);
function onResize() {
  renderer.setSize(container.clientWidth, container.clientHeight);
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  // update any render target sizes (done lazily on next start)
}

// Basic lights with shadows
const dirLight = new THREE.DirectionalLight(0xffffff, 0.95);
dirLight.position.set(300, 600, 300);
dirLight.castShadow = true;
dirLight.shadow.mapSize.width = 2048;
dirLight.shadow.mapSize.height = 2048;
dirLight.shadow.camera.left = -1200;
dirLight.shadow.camera.right = 1200;
dirLight.shadow.camera.top = 1200;
dirLight.shadow.camera.bottom = -1200;
scene.add(dirLight);

const hemi = new THREE.HemisphereLight(0x8888ff, 0x222222, 0.35);
scene.add(hemi);

// ground
const groundMat = new THREE.MeshStandardMaterial({ color: 0x07101a, roughness: 0.95, metalness: 0.0 });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(10000, 10000), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -260;
ground.receiveShadow = true;
scene.add(ground);

// status bar
const statusBar = document.createElement('div');
Object.assign(statusBar.style, {
  position: 'fixed', left: '10px', bottom: '10px', padding: '8px 12px',
  background: 'rgba(0,0,0,0.6)', color: '#fff', borderRadius: '6px',
  fontFamily: 'monospace', zIndex: 9999
});
statusBar.textContent = 'Status: idle';
document.body.appendChild(statusBar);
function setStatus(s) { statusBar.textContent = 'Status: ' + s; console.info('[Stress] ' + s); }

// Charts (existing canvases)
const fpsCtx = document.getElementById('fpsChart').getContext('2d');
const tempCtx = document.getElementById('tempChart').getContext('2d');
const fpsData = { labels: [], datasets: [{ data: [], borderColor: '#66ff99', backgroundColor: 'rgba(102,255,153,0.08)' }] };
const tempData = { labels: [], datasets: [{ data: [], borderColor: '#ff7766', backgroundColor: 'rgba(255,119,102,0.08)' }] };
const fpsChart = new Chart(fpsCtx, { type: 'line', data: fpsData, options: { animation: false, plugins: { legend: { display: false } } } });
const tempChart = new Chart(tempCtx, { type: 'line', data: tempData, options: { animation: false, plugins: { legend: { display: false } } } });

// FPS monitor
let lastFrame = performance.now(), frameCount = 0, fps = 0;
function tickFPS() {
  const now = performance.now();
  frameCount++;
  if (now - lastFrame >= 500) {
    fps = (frameCount * 1000) / (now - lastFrame);
    frameCount = 0; lastFrame = now;
    fpsDisplay.textContent = 'FPS: ' + fps.toFixed(1);
    fpsData.labels.push(new Date().toLocaleTimeString());
    fpsData.datasets[0].data.push(Number(fps.toFixed(1)));
    if (fpsData.labels.length > 120) { fpsData.labels.shift(); fpsData.datasets[0].data.shift(); }
    fpsChart.update('none');
  }
  requestAnimationFrame(tickFPS);
}
tickFPS();

// safety and runtime
let running = false;
let startTime = 0;
let safetyInterval = null;
let burstInterval = null;
let animReq = null;
let battery = null;
if (navigator.getBattery) navigator.getBattery().then(b => { battery = b; });

const LOW_FPS_THRESHOLD = 12;
const LOW_FPS_SECONDS = 5;
let lowFPSCounter = 0;

// CPU workers (unchanged worker.js)
let workers = [];
function startWorkers(num, intensity) {
  stopWorkers();
  for (let i = 0; i < num; i++) {
    try {
      const w = new Worker('worker.js');
      w.onmessage = () => { /* ignore for now */ };
      w.postMessage({ cmd: 'start', intensity });
      workers.push(w);
    } catch (e) { console.warn('Worker spawn fail', e); break; }
  }
}
function stopWorkers() { workers.forEach(w => { try { w.postMessage({ cmd: 'stop' }); w.terminate(); } catch (e) {} }); workers = []; }

// estimated temperature
let estTemp = 30;
function updateEstimatedTemp() {
  const cpuLoad = Math.min(1, workers.length / Math.max(1, navigator.hardwareConcurrency || 4));
  const fpsFactor = Math.max(0, Math.min(1, fps / 60));
  const target = 30 + cpuLoad * 65 + (1 - fpsFactor) * 40;
  estTemp += (target - estTemp) * 0.06;
  estTempEl.textContent = 'Est. Temp: ' + estTemp.toFixed(1) + ' °C';
  tempData.labels.push(new Date().toLocaleTimeString());
  tempData.datasets[0].data.push(Number(estTemp.toFixed(1)));
  if (tempData.labels.length > 120) { tempData.labels.shift(); tempData.datasets[0].data.shift(); }
  tempChart.update('none');
}
setInterval(updateEstimatedTemp, 1000);

function safetyCheck() {
  if (!running) return;
  if (battery && !battery.charging && battery.level !== undefined && battery.level < 0.12) {
    setStatus('Battery low — stopping.');
    stopRendering(); return;
  }
  if (fps < LOW_FPS_THRESHOLD) lowFPSCounter += 0.5; else lowFPSCounter = Math.max(0, lowFPSCounter - 0.5);
  if (lowFPSCounter >= LOW_FPS_SECONDS) {
    setStatus('Sustained low FPS — auto stop.');
    stopRendering(); return;
  }
  if (document.hidden) { setStatus('Tab hidden — stopping.'); stopRendering(); return; }
  const maxTime = Math.max(10, Number(maxTimeInput.value) || 120);
  if (Date.now() - startTime > maxTime * 1000) { setStatus('Max runtime reached — stopping.'); stopRendering(); return; }
}

// ---------- Heavy visual systems ----------

// 1) GPU Particles (GPGPU simulation)
// We'll store positions and velocities in RGBA float textures (if float textures not supported, falls back to half-float)
/* Implementation notes:
 - textures: posTexA, posTexB, velTexA, velTexB
 - ping-pong between them using fragment shader compute pass
 - render particles as points, sampling position texture in vertex shader
 - textures sized N x N, particleCount = N*N
*/
let gpuParticle = {
  enabled: true,
  size: 1024, // will compute based on requested count
  count: 0,
  rtA: null, rtB: null,
  velA: null, velB: null,
  simScene: null, simCamera: null, simQuad: null,
  renderMesh: null,
  pingPong: 0
};

function supportFloatRT() {
  const gl = renderer.getContext();
  return !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('WEBGL_color_buffer_float'));
}

function createDataTexture(size, fillFn) {
  const width = size, height = size;
  const data = new Float32Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const off = i * 4;
    const v = fillFn(i, width, height) || [0, 0, 0, 1];
    data[off] = v[0]; data[off + 1] = v[1]; data[off + 2] = v[2]; data[off + 3] = v[3] === undefined ? 1 : v[3];
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  tex.minFilter = THREE.NearestFilter; tex.magFilter = THREE.NearestFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function initGPUParticles(desiredCount, aggressive) {
  // pick size as smallest power square >= count
  let size = Math.ceil(Math.sqrt(desiredCount));
  if (size <= 0) size = 1;
  // limit size to 2048 to avoid insane memory
  size = Math.min(2048, size);
  gpuParticle.size = size; gpuParticle.count = size * size;

  const supportFloat = supportFloatRT();
  const rtOptions = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, format: THREE.RGBAFormat, type: supportFloat ? THREE.FloatType : THREE.HalfFloatType };

  // dispose old
  if (gpuParticle.rtA) { gpuParticle.rtA.dispose(); gpuParticle.rtB.dispose(); gpuParticle.velA.dispose(); gpuParticle.velB.dispose(); }

  gpuParticle.rtA = new THREE.WebGLRenderTarget(size, size, rtOptions);
  gpuParticle.rtB = new THREE.WebGLRenderTarget(size, size, rtOptions);
  gpuParticle.velA = new THREE.WebGLRenderTarget(size, size, rtOptions);
  gpuParticle.velB = new THREE.WebGLRenderTarget(size, size, rtOptions);

  // initial data textures
  const posInit = createDataTexture(size, (i, w, h) => {
    // spread in a sphere-ish volume
    const cx = (Math.random() - 0.5) * 1200;
    const cy = (Math.random() - 0.2) * 600;
    const cz = (Math.random() - 0.5) * 1200;
    return [cx, cy, cz, 1];
  });
  const velInit = createDataTexture(size, (i, w, h) => {
    return [(Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, 1];
  });

  // We will render the init textures into rtA/velA once using copy shader
  const copyMat = new THREE.ShaderMaterial({
    uniforms: { src: { value: posInit } },
    vertexShader: `void main(){ gl_Position = vec4(position,1.0); }`,
    fragmentShader: `uniform sampler2D src; void main(){ vec4 c = texture2D(src, gl_FragCoord.xy / vec2(${size}.0, ${size}.0)); gl_FragColor = c; }`
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2), copyMat);
  const sscene = new THREE.Scene();
  sscene.add(quad);
  const scamera = new THREE.Camera();
  // render posInit -> rtA
  renderer.setRenderTarget(gpuParticle.rtA);
  renderer.render(sscene, scamera);
  // render velInit -> velA (swap uniform)
  copyMat.uniforms.src.value = velInit;
  renderer.setRenderTarget(gpuParticle.velA);
  renderer.render(sscene, scamera);
  renderer.setRenderTarget(null);
  copyMat.dispose(); quad.geometry.dispose();

  // simulation quad and material
  const simMat = new THREE.ShaderMaterial({
    uniforms: {
      positions: { value: gpuParticle.rtA.texture },
      velocities: { value: gpuParticle.velA.texture },
      time: { value: 0 },
      dt: { value: 0.016 },
      noiseScale: { value: aggressive ? 0.6 : 0.3 },
      attraction: { value: aggressive ? 0.6 : 0.25 },
      bounds: { value: new THREE.Vector3(1600, 900, 1600) }
    },
    vertexShader: `void main(){ gl_Position = vec4(position,1.0); }`,
    fragmentShader: `
      precision highp float;
      uniform sampler2D positions;
      uniform sampler2D velocities;
      uniform float time;
      uniform float dt;
      uniform float noiseScale;
      uniform float attraction;
      uniform vec3 bounds;

      // simple hash noise
      float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123); }
      float noise(vec3 x){
        vec3 p = floor(x);
        vec3 f = fract(x);
        f = f*f*(3.0-2.0*f);
        float n = mix(mix(mix(hash(p.xy), hash((p+vec3(1.0,0.0,0.0)).xy), f.x),
                          mix(hash((p+vec3(0.0,1.0,0.0)).xy), hash((p+vec3(1.0,1.0,0.0)).xy), f.x), f.y),
                      mix(mix(hash((p+vec3(0.0,0.0,1.0)).xy), hash((p+vec3(1.0,0.0,1.0)).xy), f.x),
                          mix(hash((p+vec3(0.0,1.0,1.0)).xy), hash((p+vec3(1.0,1.0,1.0)).xy), f.x), f.y), f.z);
        return n;
      }

      void main(){
        vec2 uv = gl_FragCoord.xy / vec2(${gpuParticle.size}.0, ${gpuParticle.size}.0);
        vec4 pos = texture2D(positions, uv);
        vec4 vel = texture2D(velocities, uv);

        vec3 p = pos.xyz;
        vec3 v = vel.xyz;

        // noise-based acceleration
        vec3 n = vec3(
          noise(vec3(p.xz * noiseScale + time * 0.02)),
          noise(vec3(p.yx * noiseScale + time * 0.01)),
          noise(vec3(p.zy * noiseScale + time * 0.015))
        ) - 0.5;

        v += (n * 2.0) * dt * 40.0;

        // attraction to center for cohesion
        v += -p * (attraction * dt * 0.02);

        // simple damping
        v *= 0.995;

        // integrate
        p += v * dt;

        // boundary wrap
        if (p.x > bounds.x * 0.5) p.x = -bounds.x * 0.5;
        if (p.x < -bounds.x * 0.5) p.x = bounds.x * 0.5;
        if (p.y > bounds.y * 0.6) p.y = -bounds.y * 0.6;
        if (p.y < -bounds.y * 0.6) p.y = bounds.y * 0.6;
        if (p.z > bounds.z * 0.5) p.z = -bounds.z * 0.5;
        if (p.z < -bounds.z * 0.5) p.z = bounds.z * 0.5;

        gl_FragColor = vec4(p, 1.0);
      }
    `
  });

  gpuParticle.simScene = new THREE.Scene();
  gpuParticle.simQuad = new THREE.Mesh(new THREE.PlaneGeometry(2,2), simMat);
  gpuParticle.simScene.add(gpuParticle.simQuad);
  gpuParticle.simCamera = new THREE.Camera();

  // velocity update material (adds small per-particle velocity changes)
  const velMat = new THREE.ShaderMaterial({
    uniforms: {
      velocities: { value: gpuParticle.velA.texture },
      positions: { value: gpuParticle.rtA.texture },
      time: { value: 0 },
      dt: { value: 0.016 }
    },
    vertexShader: `void main(){ gl_Position = vec4(position,1.0); }`,
    fragmentShader: `
      precision highp float;
      uniform sampler2D velocities;
      uniform sampler2D positions;
      uniform float dt;
      uniform float time;
      void main(){
        vec2 uv = gl_FragCoord.xy / vec2(${gpuParticle.size}.0, ${gpuParticle.size}.0);
        vec3 v = texture2D(velocities, uv).xyz;
        vec3 p = texture2D(positions, uv).xyz;
        // centripetal correction to keep particles in motion
        v *= 0.998;
        v += -normalize(p + 0.001) * 0.0008;
        gl_FragColor = vec4(v, 1.0);
      }
    `
  });
  gpuParticle.velQuad = new THREE.Mesh(new THREE.PlaneGeometry(2,2), velMat);
  gpuParticle.velScene = new THREE.Scene(); gpuParticle.velScene.add(gpuParticle.velQuad);

  // render mesh for particles (points) - custom shader reading position texture
  const particleGeom = new THREE.BufferGeometry();
  const total = gpuParticle.count;
  const uvs = new Float32Array(total * 2);
  for (let i = 0; i < total; i++) {
    const x = (i % gpuParticle.size) / gpuParticle.size;
    const y = Math.floor(i / gpuParticle.size) / gpuParticle.size;
    uvs[i * 2] = x; uvs[i * 2 + 1] = y;
  }
  particleGeom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  particleGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3)); // placeholder

  const particleMat = new THREE.ShaderMaterial({
    uniforms: {
      positions: { value: gpuParticle.rtA.texture },
      pointSize: { value: aggressive ? 6.0 : 3.0 },
      colorShift: { value: Math.random() * 10.0 },
      cameraPos: { value: camera.position }
    },
    vertexShader: `
      precision highp float;
      uniform sampler2D positions;
      uniform float pointSize;
      attribute vec2 uv;
      varying vec3 vColor;
      void main(){
        vec4 p = texture2D(positions, uv);
        vec3 pos = p.xyz;
        vColor = normalize(pos) * 0.5 + 0.5;
        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = pointSize * (300.0 / -mvPosition.z);
      }
    `,
    fragmentShader: `
      precision highp float;
      varying vec3 vColor;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        vec3 col = vColor;
        gl_FragColor = vec4(col, 1.0 - d*0.8);
      }
    `,
    transparent: true,
    depthWrite: false
  });

  const points = new THREE.Points(particleGeom, particleMat);
  points.frustumCulled = false;
  gpuParticle.renderMesh = points;
  scene.add(points);
  // mark pingPong to 0 (rtA is read)
  gpuParticle.pingPong = 0;
}

function stepGPUParticles(dt, time) {
  if (!gpuParticle.simScene) return;
  const simMat = gpuParticle.simQuad.material;
  const velMat = gpuParticle.velQuad.material;
  simMat.uniforms.positions.value = gpuParticle.pingPong === 0 ? gpuParticle.rtA.texture : gpuParticle.rtB.texture;
  simMat.uniforms.velocities.value = gpuParticle.pingPong === 0 ? gpuParticle.velA.texture : gpuParticle.velB.texture;
  simMat.uniforms.time.value = time * 0.001;
  simMat.uniforms.dt.value = dt * 0.001;

  velMat.uniforms.velocities.value = gpuParticle.pingPong === 0 ? gpuParticle.velA.texture : gpuParticle.velB.texture;
  velMat.uniforms.positions.value = gpuParticle.pingPong === 0 ? gpuParticle.rtA.texture : gpuParticle.rtB.texture;
  velMat.uniforms.time.value = time * 0.001;
  velMat.uniforms.dt.value = dt * 0.001;

  // compute new positions -> write to other RT
  const writePos = gpuParticle.pingPong === 0 ? gpuParticle.rtB : gpuParticle.rtA;
  const writeVel = gpuParticle.pingPong === 0 ? gpuParticle.velB : gpuParticle.velA;
  renderer.setRenderTarget(writePos);
  renderer.render(gpuParticle.simScene, gpuParticle.simCamera);

  renderer.setRenderTarget(writeVel);
  renderer.render(gpuParticle.velScene, gpuParticle.simCamera);

  renderer.setRenderTarget(null);

  // swap pingpong
  gpuParticle.pingPong = 1 - gpuParticle.pingPong;

  // update render uniform to the newly written positions
  gpuParticle.renderMesh.material.uniforms.positions.value = gpuParticle.pingPong === 0 ? gpuParticle.rtA.texture : gpuParticle.rtB.texture;
}

// 2) Bloom and postprocessing pipeline (multi-pass)
// We'll render scene to a render target, extract bright regions, blur (multi-pass separable), then additively composite.
// Also we add volumetric radial blur (light shafts) and chromatic aberration + grain as a final full-screen pass.

let composeRT = null;
let brightRT = null;
let blurRTs = [];
let finalQuadScene = null;
let finalQuadMat = null;

function ensurePostTargets() {
  const dpr = renderer.getPixelRatio();
  const w = Math.max(32, Math.floor(container.clientWidth * dpr));
  const h = Math.max(32, Math.floor(container.clientHeight * dpr));
  if (composeRT && composeRT.width === w && composeRT.height === h) return;
  // dispose old
  if (composeRT) { composeRT.dispose(); brightRT.dispose(); blurRTs.forEach(rt => rt.dispose()); blurRTs = []; }
  const rtOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat };
  composeRT = new THREE.WebGLRenderTarget(w, h, rtOpts);
  brightRT = new THREE.WebGLRenderTarget(Math.floor(w / 2), Math.floor(h / 2), rtOpts);
  blurRTs.push(new THREE.WebGLRenderTarget(Math.floor(w / 4), Math.floor(h / 4), rtOpts));
  blurRTs.push(new THREE.WebGLRenderTarget(Math.floor(w / 4), Math.floor(h / 4), rtOpts));
  // final quad
  if (finalQuadScene) {
    finalQuadScene.traverse(c => { if (c.material) c.material.dispose(); if (c.geometry) c.geometry.dispose(); });
  }
  finalQuadScene = new THREE.Scene();
  finalQuadMat = new THREE.ShaderMaterial({
    uniforms: {
      sceneTex: { value: null },
      bloomTex: { value: null },
      shaftsTex: { value: null },
      time: { value: 0 },
      chroma: { value: 0.012 },
      grainAmount: { value: 0.04 }
    },
    vertexShader: `void main(){ gl_Position = vec4(position,1.0); }`,
    fragmentShader: `
      precision highp float;
      uniform sampler2D sceneTex;
      uniform sampler2D bloomTex;
      uniform sampler2D shaftsTex;
      uniform float time;
      uniform float chroma;
      uniform float grainAmount;
      vec3 toneMap(vec3 c){
        return c / (c + vec3(1.0));
      }
      float rand(vec2 co){ return fract(sin(dot(co.xy,vec2(12.9898,78.233))) * 43758.5453 + time); }
      void main(){
        vec2 uv = gl_FragCoord.xy / vec2(${container.clientWidth}.0, ${container.clientHeight}.0);
        vec3 scene = texture2D(sceneTex, uv).rgb;
        vec3 bloom = texture2D(bloomTex, uv).rgb;
        vec3 shafts = texture2D(shaftsTex, uv).rgb;
        // chromatic aberration
        float ca = chroma;
        vec2 dir = (uv - 0.5) * 1.0;
        vec3 col;
        col.r = texture2D(sceneTex, uv + dir * ca).r;
        col.g = texture2D(sceneTex, uv).g;
        col.b = texture2D(sceneTex, uv - dir * ca).b;
        // add bloom and shafts
        col += bloom * 1.6 + shafts * 0.9;
        // tone mapping + slight gamma
        col = pow(toneMap(col), vec3(0.95));
        // film grain
        float g = (rand(uv * 123.0) - 0.5) * grainAmount;
        col += g;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthTest: false, depthWrite: false
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), finalQuadMat);
  quad.frustumCulled = false;
  finalQuadScene.add(quad);
}

// bright extract shader (simple threshold)
const brightMat = new THREE.ShaderMaterial({
  uniforms: { t: { value: null }, threshold: { value: 0.6 } },
  vertexShader: `void main(){ gl_Position = vec4(position,1.0); }`,
  fragmentShader: `
    precision highp float;
    uniform sampler2D t;
    uniform float threshold;
    void main(){
      vec2 uv = gl_FragCoord.xy / vec2(${container.clientWidth}.0, ${container.clientHeight}.0);
      vec3 c = texture2D(t, uv).rgb;
      float lum = dot(c, vec3(0.299, 0.587, 0.114));
      vec3 outc = max(vec3(0.0), (c - threshold));
      gl_FragColor = vec4(outc, 1.0);
    }
  `,
  depthTest: false, depthWrite: false
});

// separable gaussian blur (horizontal/vertical)
function makeBlurMat(dir) {
  return new THREE.ShaderMaterial({
    uniforms: { t: { value: null }, texelSize: { value: new THREE.Vector2(1.0 / 256.0, 1.0 / 256.0) }, dir: { value: dir } },
    vertexShader: `void main(){ gl_Position = vec4(position,1.0); }`,
    fragmentShader: `
      precision highp float;
      uniform sampler2D t;
      uniform vec2 texelSize;
      uniform vec2 dir;
      void main(){
        vec2 uv = gl_FragCoord.xy * texelSize;
        vec3 sum = vec3(0.0);
        float w[5];
        w[0] = 0.204164;
        w[1] = 0.304005;
        w[2] = 0.093913;
        w[3] = 0.010381;
        w[4] = 0.000560;
        for(int i=-4;i<=4;i++){
          float ww = w[abs(i)];
          sum += texture2D(t, uv + dir * float(i) * texelSize).rgb * ww;
        }
        gl_FragColor = vec4(sum, 1.0);
      }
    `,
    depthTest: false, depthWrite: false
  });
}
const blurMatH = makeBlurMat(new THREE.Vector2(1, 0));
const blurMatV = makeBlurMat(new THREE.Vector2(0, 1));

// volumetric shafts shader: radial blur from light screen pos
const shaftsMat = new THREE.ShaderMaterial({
  uniforms: { t: { value: null }, lightPos: { value: new THREE.Vector2(0.5, 0.5) }, exposure: { value: 0.5 }, decay: { value: 0.95 }, density: { value: 0.9 }, weight: { value: 0.6 }, samples: { value: 64 } },
  vertexShader: `void main(){ gl_Position = vec4(position,1.0); }`,
  fragmentShader: `
    precision highp float;
    uniform sampler2D t;
    uniform vec2 lightPos;
    uniform float exposure;
    uniform float decay;
    uniform float density;
    uniform float weight;
    uniform int samples;
    void main(){
      vec2 uv = gl_FragCoord.xy / vec2(${container.clientWidth}.0, ${container.clientHeight}.0);
      vec2 delta = (uv - lightPos) * density / float(samples);
      vec3 color = vec3(0.0);
      vec2 cur = uv;
      float illum = 1.0;
      for (int i = 0; i < 200; i++){ if(i>=samples) break;
        cur -= delta;
        vec3 sample = texture2D(t, cur).rgb;
        color += sample * illum * weight;
        illum *= decay;
      }
      color *= exposure;
      gl_FragColor = vec4(color, 1.0);
    }
  `,
  depthTest: false, depthWrite: false
});

// Full-screen quad helper scene for post passes
const passScene = new THREE.Scene();
const passCamera = new THREE.Camera();
const passQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ color: 0xff00ff }));
passQuad.frustumCulled = false;
passScene.add(passQuad);

// ---------- Scene content: base cluster + bursts (enhanced visuals) ----------
let meshGroup = null;
let liveObjects = []; // dynamic flashy objects
let burstTimer = null;

function createBaseCluster(shape, count, aggressive) {
  if (meshGroup) {
    meshGroup.traverse(c => { if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose(); });
    scene.remove(meshGroup);
    meshGroup = null;
  }
  meshGroup = new THREE.Group();
  for (let i = 0; i < count; i++) {
    let geom;
    if (Math.random() < 0.4) {
      geom = (shape === 'cube') ? new THREE.BoxGeometry(1, 1, 1, aggressive ? 6 : 1, aggressive ? 6 : 1, aggressive ? 6 : 1) : new THREE.SphereGeometry(1.4, aggressive ? 64 : 12, aggressive ? 64 : 12);
    } else {
      geom = new THREE.IcosahedronGeometry(1.0 + Math.random() * 3.6, aggressive ? 2 : 1);
    }
    const hue = Math.random();
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setHSL(hue, 0.6, 0.45),
      emissive: new THREE.Color().setHSL(hue, 0.9, 0.02),
      roughness: 0.45,
      metalness: 0.3
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.position.set((Math.random() - 0.5) * 1400, (Math.random() - 0.2) * 700 - 40, (Math.random() - 0.5) * 1400);
    const s = aggressive ? (0.6 + Math.random() * 6.0) : (0.6 + Math.random() * 2.4);
    mesh.scale.setScalar(s);
    mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    mesh.userData = { rotSpeed: (Math.random() - 0.5) * 0.02 };
    meshGroup.add(mesh);
  }
  scene.add(meshGroup);
}

// bursts add flashy geometries and also inject particles in GPU system
function spawnBurst(aggressive) {
  const burstSize = aggressive ? Math.min(8000, Math.max(400, Number(countInput.value) || 5000) / 2) : Math.max(60, Math.floor((Number(countInput.value) || 1000) / 8));
  for (let i = 0; i < burstSize && liveObjects.length < 60000; i++) {
    const geomType = Math.random();
    const geo = geomType < 0.3 ? new THREE.TorusGeometry(Math.random() * 6 + 4, Math.random() * 2 + 1.0, 32, 128) : (geomType < 0.7 ? new THREE.SphereGeometry(Math.random() * 4 + 3, 48, 48) : new THREE.IcosahedronGeometry(Math.random() * 4 + 2, 2));
    const hue = Math.random();
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setHSL(hue, 0.75, 0.55),
      emissive: new THREE.Color().setHSL(hue, 1.0, 0.03),
      roughness: 0.25,
      metalness: 0.6,
      transparent: true
    });
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true; m.receiveShadow = true;
    m.position.set((Math.random() - 0.5) * 1600, (Math.random() - 0.2) * 800, (Math.random() - 0.5) * 1600);
    const s = aggressive ? (0.6 + Math.random() * 7.0) : (0.6 + Math.random() * 3.0);
    m.scale.setScalar(s);
    m.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    scene.add(m);
    liveObjects.push({ mesh: m, birth: performance.now(), life: (aggressive ? 8000 + Math.random() * 22000 : 10000 + Math.random() * 14000), hue, rotSpeed: (Math.random() - 0.5) * 0.03 });
  }

  // inject some randomness into particle velocities by rendering a small disturbance into velocity RT (not implemented as separate pass here to keep code concise)
}

// update live objects
function updateLiveObjects(dt) {
  const now = performance.now();
  for (let i = liveObjects.length - 1; i >= 0; i--) {
    const e = liveObjects[i];
    const age = now - e.birth;
    const lifeRatio = age / e.life;
    e.mesh.rotation.x += 0.0015 * e.rotSpeed * dt;
    e.mesh.rotation.y += 0.0018 * -e.rotSpeed * dt;
    // color shift
    const hue = (e.hue + now * 0.00008) % 1.0;
    e.mesh.material.color.setHSL(hue, 0.75, 0.52);
    e.mesh.material.emissive.setHSL(hue, 1.0, 0.03 + (1 - lifeRatio) * 0.08);
    if (lifeRatio > 0.85) {
      e.mesh.material.opacity = Math.max(0, 1 - (lifeRatio - 0.85) / 0.15);
      e.mesh.material.transparent = true;
    }
    if (age > e.life) {
      scene.remove(e.mesh);
      if (e.mesh.geometry) e.mesh.geometry.dispose();
      if (e.mesh.material) e.mesh.material.dispose();
      liveObjects.splice(i, 1);
    }
  }
}

// ---------- Main animation loop with post-processing flow ----------
let prevTime = performance.now();

function renderFrame(now) {
  if (!running) return;
  animReq = requestAnimationFrame(renderFrame);
  const dt = Math.min(60, now - prevTime);
  prevTime = now;

  // rotate base group
  if (meshGroup) meshGroup.rotation.y += 0.0006 * dt;

  // update live objects
  updateLiveObjects(dt);

  // step GPU particles
  if (gpuParticle && gpuParticle.simScene) {
    stepGPUParticles(dt, now);
  }

  // render scene to composeRT
  ensurePostTargets();
  renderer.setRenderTarget(composeRT);
  renderer.clear();
  renderer.render(scene, camera);

  // extract bright -> brightRT
  passQuad.material = brightMat;
  brightMat.uniforms.t.value = composeRT.texture;
  renderer.setRenderTarget(brightRT);
  renderer.render(passScene, passCamera);

  // blur brightRT -> blurRTs[0] (downsample first)
  passQuad.material = blurMatH;
  blurMatH.uniforms.t.value = brightRT.texture;
  blurMatH.uniforms.texelSize.value.set(1.0 / brightRT.width, 1.0 / brightRT.height);
  renderer.setRenderTarget(blurRTs[0]);
  renderer.render(passScene, passCamera);

  passQuad.material = blurMatV;
  blurMatV.uniforms.t.value = blurRTs[0].texture;
  blurMatV.uniforms.texelSize.value.set(1.0 / blurRTs[0].width, 1.0 / blurRTs[0].height);
  renderer.setRenderTarget(blurRTs[1]);
  renderer.render(passScene, passCamera);

  // volumetric shafts: use composeRT as source, compute shafts into a temp RT (reuse brightRT)
  passQuad.material = shaftsMat;
  // light screen pos
  const lightScreen = new THREE.Vector3();
  lightScreen.copy(dirLight.position).project(camera);
  shaftsMat.uniforms.t.value = composeRT.texture;
  shaftsMat.uniforms.lightPos.value.set((lightScreen.x * 0.5 + 0.5), (lightScreen.y * 0.5 + 0.5));
  renderer.setRenderTarget(brightRT);
  renderer.render(passScene, passCamera);

  // final composite: scene + blurRTs[1] (bloom) + brightRT (shafts)
  finalQuadMat.uniforms.sceneTex.value = composeRT.texture;
  finalQuadMat.uniforms.bloomTex.value = blurRTs[1].texture;
  finalQuadMat.uniforms.shaftsTex.value = brightRT.texture;
  finalQuadMat.uniforms.time.value = now * 0.001;
  renderer.setRenderTarget(null);
  renderer.render(finalQuadScene, passCamera);

  // update charts/monitoring happens separately
}

// ---------- Start / Stop life-cycle ----------
function startRendering() {
  if (running) return;
  const agg = aggCheckbox.checked;
  running = true;
  startBtn.disabled = true; stopBtn.disabled = false;
  setStatus('Initializing...');

  // base cluster (bigger if aggressive)
  const baseCount = Math.max(200, Math.min(30000, Number(countInput.value) || 5000));
  createBaseCluster(shapeSelect.value, agg ? Math.floor(baseCount * 0.6) : Math.floor(baseCount * 0.25), agg);

  // GPU particles init with requested count proportional to instances
  const particleCount = Math.min(131072, Math.max(4096, Math.floor((Number(countInput.value) || 5000) * (agg ? 2.0 : 0.6))));
  initGPUParticles(particleCount, agg);

  // spawn initial bursts and set interval
  spawnBurst(agg);
  burstInterval = setInterval(() => spawnBurst(agg), agg ? 900 : 3500);

  // CPU workers
  if (workSelect.value === 'cpu' || workSelect.value === 'both') {
    const logical = navigator.hardwareConcurrency || 4;
    const spawn = Math.min(32, Math.max(1, Math.floor(logical * (agg ? 1.6 : 1.0))));
    const intensity = agg ? 5 : 1;
    startWorkers(spawn, intensity);
  } else {
    stopWorkers();
  }

  // safety monitor
  startTime = Date.now();
  safetyInterval = setInterval(safetyCheck, 1000);

  // begin render loop
  prevTime = performance.now();
  requestAnimationFrame(renderFrame);
  setStatus('Running' + (agg ? ' (AGGRESSIVE visuals)' : ''));
}

function stopRendering() {
  if (!running) return;
  running = false;
  startBtn.disabled = false; stopBtn.disabled = true;
  setStatus('Stopping...');
  if (burstInterval) { clearInterval(burstInterval); burstInterval = null; }
  if (safetyInterval) { clearInterval(safetyInterval); safetyInterval = null; }
  if (animReq) { cancelAnimationFrame(animReq); animReq = null; }
  stopWorkers();

  // remove GPU particles
  if (gpuParticle && gpuParticle.renderMesh) {
    scene.remove(gpuParticle.renderMesh);
    gpuParticle.renderMesh.geometry.dispose();
    gpuParticle.renderMesh.material.dispose();
    // dispose RTs
    if (gpuParticle.rtA) gpuParticle.rtA.dispose();
    if (gpuParticle.rtB) gpuParticle.rtB.dispose();
    if (gpuParticle.velA) gpuParticle.velA.dispose();
    if (gpuParticle.velB) gpuParticle.velB.dispose();
    gpuParticle = { enabled: true, size: 0, count: 0, rtA: null, rtB: null, velA: null, velB: null, simScene: null, simCamera: null, simQuad: null, renderMesh: null, pingPong: 0 };
  }

  // remove live objects
  for (let i = liveObjects.length - 1; i >= 0; i--) {
    const e = liveObjects[i];
    scene.remove(e.mesh);
    if (e.mesh.geometry) e.mesh.geometry.dispose();
    if (e.mesh.material) e.mesh.material.dispose();
    liveObjects.splice(i, 1);
  }

  // remove base cluster
  if (meshGroup) {
    meshGroup.traverse(c => { if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose(); });
    scene.remove(meshGroup);
    meshGroup = null;
  }

  // dispose post targets
  if (composeRT) { composeRT.dispose(); composeRT = null; }
  if (brightRT) { brightRT.dispose(); brightRT = null; }
  blurRTs.forEach(rt => rt.dispose()); blurRTs = [];
  if (finalQuadScene) { finalQuadScene.traverse(c => { if (c.material) c.material.dispose(); if (c.geometry) c.geometry.dispose(); }); finalQuadScene = null; finalQuadMat = null; }

  setStatus('Stopped');
}

// emergency
emergencyBtn.addEventListener('click', () => { setStatus('Emergency stop pressed'); stopRendering(); });

// UI hooks
startBtn.addEventListener('click', () => startRendering());
stopBtn.addEventListener('click', () => stopRendering());
workSelect.addEventListener('change', () => {
  if (running) {
    if (workSelect.value === 'cpu' || workSelect.value === 'both') {
      startWorkers(Math.min(32, navigator.hardwareConcurrency || 4), aggCheckbox.checked ? 5 : 1);
    } else stopWorkers();
  }
});
countInput.addEventListener('change', () => {
  if (running) {
    // regenerate base cluster carefully
    createBaseCluster(shapeSelect.value, Math.max(200, Math.min(30000, Number(countInput.value) || 5000)), aggCheckbox.checked);
  }
});
shapeSelect.addEventListener('change', () => { if (running) createBaseCluster(shapeSelect.value, Math.max(200, Math.min(30000, Number(countInput.value) || 5000)), aggCheckbox.checked); });

// visibility safety
document.addEventListener('visibilitychange', () => { if (document.hidden && running) { setStatus('Tab hidden — stopping.'); stopRendering(); } });

setStatus('Ready — heavy visuals available.');
console.info('Ultra-visual app.js loaded. Be careful: aggressive visuals are GPU/CPU intensive; pre-safety checks active.');